import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runDesktopDoctor } from "./doctor.js";
import { isNodeScriptBinary, locateCuaDriver } from "./driver-locator.js";
import { collectDesktopFastContext } from "./fast-context.js";
import {
  appendAuditLog,
  boundToolResult,
  extractTargetPids,
  loadPolicyConfig,
  READ_ONLY_DESKTOP_TOOLS,
  sanitizeAndValidateCall,
  WindowTargetRegistry,
} from "./policy.js";
import { curateTools, EAGER_TOOL_NAMES, isToolAllowedInCatalog } from "./tool-catalog.js";
import type {
  DesktopPolicyConfig,
  JsonRpcNotification,
  JsonRpcRequest,
  JsonRpcResponse,
  McpToolCallResult,
} from "./types.js";
import { UpstreamCuaClient } from "./upstream-client.js";
import { PLUGIN_VERSION } from "./version.js";

const execFileAsync = promisify(execFile);

const SERVER_NAME = "agy-cua-desktop-cua";
const SERVER_VERSION = PLUGIN_VERSION;
const MAX_FRAME_BYTES = 64 * 1024 * 1024;
const SUPPORTED_PROTOCOLS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);
const DEFAULT_PROTOCOL = "2025-03-26";

function writeFrame(
  payload: JsonRpcResponse | JsonRpcResponse[] | JsonRpcNotification,
  useContentLength: boolean,
): void {
  const json = JSON.stringify(payload);
  if (useContentLength) {
    const body = Buffer.from(json, "utf8");
    const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii");
    process.stdout.write(Buffer.concat([header, body]));
  } else {
    process.stdout.write(`${json}\n`, "utf8");
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractCursorPosition(
  res: McpToolCallResult,
): { x: number; y: number } | null {
  const sc = res.structuredContent;
  if (sc && typeof sc.x === "number" && typeof sc.y === "number") {
    return { x: sc.x, y: sc.y };
  }
  const firstText = res.content.find(
    (b): b is { type: "text"; text: string } =>
      b?.type === "text" && typeof b.text === "string",
  )?.text;
  if (!firstText) return null;
  try {
    const parsed = JSON.parse(firstText) as Record<string, unknown>;
    if (typeof parsed.x === "number" && typeof parsed.y === "number") {
      return { x: parsed.x, y: parsed.y };
    }
  } catch {
    const m = /x\s*[:=]\s*(-?\d+(?:\.\d+)?)[\s,;]+y\s*[:=]\s*(-?\d+(?:\.\d+)?)/i.exec(
      firstText,
    );
    if (m) {
      return { x: Number(m[1]), y: Number(m[2]) };
    }
  }
  return null;
}

async function waitIfUserCursorActive(
  upstream: UpstreamCuaClient,
  policy: DesktopPolicyConfig,
): Promise<{ ok: true } | { ok: false; code: string; error: string }> {
  if (policy.collisionCheckMs <= 0 || !upstream.isConnected()) {
    return { ok: true };
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const p1Res = await upstream.callTool("get_cursor_position", {}, 3000);
      const p1 = extractCursorPosition(p1Res);
      if (!p1) return { ok: true };

      await sleep(policy.collisionCheckMs);

      const p2Res = await upstream.callTool("get_cursor_position", {}, 3000);
      const p2 = extractCursorPosition(p2Res);
      if (!p2) return { ok: true };

      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (dist <= 4) {
        return { ok: true };
      }

      if (attempt < 2) {
        await sleep(300);
      }
    } catch {
      return { ok: true };
    }
  }

  return {
    ok: false,
    code: "user_cursor_active_deferred",
    error:
      "User's physical mouse cursor is actively moving; deferred foreground escalation to prevent input collision. Retry once the user stops moving the mouse, or keep background-only delivery.",
  };
}

function extractWindowsArray(res: McpToolCallResult): unknown[] {
  const sc = res.structuredContent;
  if (sc && Array.isArray(sc.windows)) {
    return sc.windows;
  }
  const firstText = res.content.find(
    (b): b is { type: "text"; text: string } =>
      b?.type === "text" && typeof b.text === "string",
  )?.text;
  if (firstText) {
    try {
      const parsed = JSON.parse(firstText) as Record<string, unknown>;
      if (Array.isArray(parsed.windows)) return parsed.windows;
    } catch {
      // ignore non-json summary text
    }
  }
  return [];
}

async function handleDoctorCall(): Promise<McpToolCallResult> {
  const policy = loadPolicyConfig();
  const res = await runDesktopDoctor(policy);
  return {
    content: [
      {
        type: "text",
        text: `${res.summary}\n\n${JSON.stringify(res.report, null, 2)}`,
      },
    ],
  };
}

async function handleFastContextCall(
  rawArgs: unknown,
  upstream: UpstreamCuaClient,
  registry: WindowTargetRegistry,
): Promise<McpToolCallResult> {
  const args =
    rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
      ? (rawArgs as Record<string, unknown>)
      : {};
  const includeOffice = args.include_office !== false;

  let windowsFromDriver: unknown[] = [];
  let driverConnected = false;

  try {
    driverConnected = await upstream.ensureConnected();
    if (driverConnected) {
      const lwRes = await upstream.callTool(
        "list_windows",
        { on_screen_only: true },
        5000,
      );
      windowsFromDriver = extractWindowsArray(lwRes);
      if (windowsFromDriver.length > 0) {
        registry.ingestWindows(windowsFromDriver);
      }
    }
  } catch {
    driverConnected = false;
  }

  const fastRes = await collectDesktopFastContext({
    includeOffice,
    driverConnected,
    windowsFromDriver,
  });

  const policy = loadPolicyConfig();
  return boundToolResult(
    {
      content: [
        {
          type: "text",
          text: JSON.stringify(fastRes, null, 2),
        },
      ],
      structuredContent: fastRes as unknown as Record<string, unknown>,
    },
    policy,
  );
}

async function handlePanicStopCall(
  upstream: UpstreamCuaClient,
  policy: DesktopPolicyConfig,
): Promise<McpToolCallResult> {
  const binInfo = locateCuaDriver(policy.driverBin);
  let revokeOutput = "driver not found";
  let revoked = false;

  if (binInfo.found && binInfo.path) {
    try {
      const useNode = isNodeScriptBinary(binInfo.path);
      const cmd = useNode ? process.execPath : binInfo.path;
      const args = useNode
        ? [binInfo.path, "revoke", "--all"]
        : ["revoke", "--all"];
      const { stdout, stderr } = await execFileAsync(cmd, args, {
        timeout: 3000,
        encoding: "utf8",
        windowsHide: true,
      });
      revokeOutput = `${stdout || ""}\n${stderr || ""}`.trim() || "ok";
      revoked = true;
    } catch (err) {
      revokeOutput = err instanceof Error ? err.message : String(err);
    }
  }

  upstream.resetConnection();
  appendAuditLog({
    tool: "desktop_panic_stop",
    decision: "panic",
    code: revoked ? "revoked_all" : "reset_only",
  });

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            ok: true,
            revokedAll: revoked,
            driverOutput: revokeOutput,
            message:
              "All active Cua Driver sessions and cursor overlays have been halted/reset.",
          },
          null,
          2,
        ),
      },
    ],
  };
}

async function executeCuratedToolCall(
  name: string,
  rawArgs: unknown,
  upstream: UpstreamCuaClient,
  registry: WindowTargetRegistry,
): Promise<McpToolCallResult> {
  if (name === "desktop_doctor") {
    return handleDoctorCall();
  }
  if (name === "desktop_fast_context") {
    return handleFastContextCall(rawArgs, upstream, registry);
  }

  const policy = loadPolicyConfig();
  if (name === "desktop_panic_stop") {
    return handlePanicStopCall(upstream, policy);
  }

  if (!isToolAllowedInCatalog(name, policy)) {
    appendAuditLog({ tool: name, decision: "deny", code: "tool_hidden_by_policy" });
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            ok: false,
            code: "tool_hidden_by_policy",
            error:
              `Tool '${name}' is hidden by agy-cua-desktop curation policy. ` +
              `Check policyMode or enableBrowserTools in ~/.gemini/config/agy-cua-desktop.json.`,
          }),
        },
      ],
    };
  }

  // Refresh PID -> app registry before mutating/sensitive checks if any target PID is unknown
  const prelimObj =
    rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
      ? (rawArgs as Record<string, unknown>)
      : {};
  const candidatePids = extractTargetPids(name, prelimObj);
  if (
    candidatePids.some((pid) => registry.shouldRefreshPid(pid)) &&
    name !== "list_windows"
  ) {
    try {
      if (await upstream.ensureConnected()) {
        const lwRes = await upstream.callTool("list_windows", {}, 4000);
        const wins = extractWindowsArray(lwRes);
        if (wins.length > 0) registry.ingestWindows(wins);
      }
    } catch {
      // Proceed even if window refresh fails
    }
  }

  const check = sanitizeAndValidateCall(name, rawArgs, policy, registry);
  if (!check.ok) {
    appendAuditLog({
      tool: name,
      decision: "deny",
      code: check.code,
      pids: candidatePids,
    });
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            ok: false,
            code: check.code,
            error: check.error,
          }),
        },
      ],
    };
  }

  if (check.requiresCollisionCheck) {
    const collision = await waitIfUserCursorActive(upstream, policy);
    if (!collision.ok) {
      appendAuditLog({
        tool: name,
        decision: "deny",
        code: collision.code,
        pids: check.targetPids,
        target: check.resolvedTargetLabel,
      });
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: false,
              code: collision.code,
              error: collision.error,
            }),
          },
        ],
      };
    }
  }

  const startedAt = Date.now();
  try {
    const rawResult = await upstream.callTool(name, check.sanitizedArgs);
    if (name === "list_windows" && !rawResult.isError) {
      const wins = extractWindowsArray(rawResult);
      if (wins.length > 0) registry.ingestWindows(wins);
    }
    if (!READ_ONLY_DESKTOP_TOOLS.has(name)) {
      appendAuditLog({
        tool: name,
        decision: rawResult.isError ? "error" : "allow",
        pids: check.targetPids,
        target: check.resolvedTargetLabel,
        elapsedMs: Date.now() - startedAt,
      });
    }
    return boundToolResult(rawResult, policy);
  } catch (err) {
    appendAuditLog({
      tool: name,
      decision: "error",
      code: "upstream_exception",
      pids: check.targetPids,
      target: check.resolvedTargetLabel,
      elapsedMs: Date.now() - startedAt,
    });
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `cua-driver call '${name}' failed: ${err instanceof Error ? err.message : String(err)}`,
        },
      ],
    };
  }
}

async function runCliMode(argv: string[]): Promise<number> {
  const cmd = argv[0] || "help";
  const registry = new WindowTargetRegistry();
  const upstream = new UpstreamCuaClient({
    getPolicy: () => loadPolicyConfig(),
  });

  try {
    if (cmd === "doctor") {
      const policy = loadPolicyConfig();
      const res = await runDesktopDoctor(policy);
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return res.ok || !argv.includes("--strict") ? 0 : 1;
    }

    if (cmd === "list-tools") {
      const policy = loadPolicyConfig();
      const upstreamTools = await upstream.listTools();
      const curated = curateTools(upstreamTools, policy);
      const summary = {
        mode: upstreamTools ? "live" : "offline-fallback",
        policyMode: policy.policyMode,
        total: curated.length,
        eager: curated
          .filter((t) => EAGER_TOOL_NAMES.has(t.name))
          .map((t) => ({ name: t.name, descLen: t.description.length })),
        lazy: curated
          .filter((t) => !EAGER_TOOL_NAMES.has(t.name))
          .map((t) => t.name),
      };
      process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
      return 0;
    }

    if (cmd === "call") {
      const toolName = argv[1];
      if (!toolName) {
        process.stderr.write(
          "Usage: agy-cua-desktop-mcp --cli call <toolName> [<jsonArgs>]\n",
        );
        return 1;
      }
      let parsedArgs: unknown = {};
      if (argv[2] !== undefined) {
        try {
          parsedArgs = JSON.parse(argv[2]);
        } catch (err) {
          process.stderr.write(
            `Invalid JSON arguments: ${err instanceof Error ? err.message : String(err)}\n`,
          );
          return 1;
        }
      }
      const res = await executeCuratedToolCall(
        toolName,
        parsedArgs,
        upstream,
        registry,
      );
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return res.isError ? 1 : 0;
    }

    process.stdout.write(
      [
        "agy-cua-desktop MCP Bridge CLI",
        "Commands:",
        "  --cli doctor [--strict]            Check cua-driver, hooks & policy setup",
        "  --cli list-tools                   Show curated eager & lazy tools",
        "  --cli call <tool> [<jsonArgs>]     Invoke a tool through policy guardrails",
      ].join("\n") + "\n",
    );
    return cmd === "help" || cmd === "--help" || cmd === "-h" ? 0 : 1;
  } finally {
    upstream.close();
  }
}

function startMcpServer(): void {
  let lastClientUseContentLength = false;
  let inFlight = 0;
  let stdinEnded = false;
  let flushing = false;
  let buffer: Buffer = Buffer.alloc(0);
  const registry = new WindowTargetRegistry();

  const upstream = new UpstreamCuaClient({
    getPolicy: () => loadPolicyConfig(),
    onToolsListChanged: () => {
      if (flushing || stdinEnded) return;
      try {
        writeFrame(
          {
            jsonrpc: "2.0",
            method: "notifications/tools/list_changed",
          },
          lastClientUseContentLength,
        );
      } catch {
        // Ignore closed stdout
      }
    },
  });

  const exitImmediately = () => {
    upstream.close();
    process.exit(0);
  };

  const flushAndExit = () => {
    if (flushing) return;
    flushing = true;
    upstream.close();
    const failsafe = setTimeout(() => {
      process.exit(0);
    }, 150);
    failsafe.unref();
    try {
      process.stdout.end(() => {
        process.exit(0);
      });
    } catch {
      process.exit(0);
    }
  };

  process.stdout.on("error", (err: NodeJS.ErrnoException) => {
    if (
      flushing ||
      err.code === "EPIPE" ||
      err.code === "EOF" ||
      err.code === "ECONNRESET" ||
      err.code === "ERR_STREAM_DESTROYED" ||
      err.code === "ERR_STREAM_WRITE_AFTER_END"
    ) {
      exitImmediately();
    }
  });
  process.on("SIGINT", exitImmediately);
  process.on("SIGTERM", exitImmediately);
  if (process.platform === "win32") {
    process.on("SIGBREAK", exitImmediately);
  }

  const handleRequest = async (
    req: JsonRpcRequest,
  ): Promise<JsonRpcResponse | null> => {
    const id = req.id;
    const isNotification = id === undefined;

    if (!req || typeof req !== "object" || typeof req.method !== "string") {
      if (isNotification) return null;
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        error: { code: -32600, message: "Invalid Request" },
      };
    }

    const method = req.method;
    const params = req.params ?? {};

    if (method === "notifications/initialized" || method.startsWith("notifications/")) {
      return null;
    }

    if (method === "initialize") {
      const requested =
        typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = SUPPORTED_PROTOCOLS.has(requested)
        ? requested
        : DEFAULT_PROTOCOL;

      return {
        jsonrpc: "2.0",
        id: id ?? null,
        result: {
          protocolVersion,
          capabilities: {
            tools: { listChanged: true },
          },
          serverInfo: {
            name: SERVER_NAME,
            version: SERVER_VERSION,
          },
          instructions:
            "Script-first, background-first desktop automation bridge powered by Cua Driver. " +
            "Call desktop_fast_context before screenshots; prefer headless run_script / run_steps / get_window_state(include_screenshot:false, since:'latest'); " +
            "keep foreground_fallback:true only as fallback after background refusal.",
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id: id ?? null, result: {} };
    }

    if (method === "resources/list") {
      return { jsonrpc: "2.0", id: id ?? null, result: { resources: [] } };
    }

    if (method === "resources/templates/list") {
      return { jsonrpc: "2.0", id: id ?? null, result: { resourceTemplates: [] } };
    }

    if (method === "prompts/list") {
      return { jsonrpc: "2.0", id: id ?? null, result: { prompts: [] } };
    }

    if (method === "tools/list") {
      try {
        const policy = loadPolicyConfig();
        const upstreamTools = await upstream.listTools();
        const tools = curateTools(upstreamTools, policy);
        return {
          jsonrpc: "2.0",
          id: id ?? null,
          result: { tools },
        };
      } catch (err) {
        return {
          jsonrpc: "2.0",
          id: id ?? null,
          error: {
            code: -32603,
            message: `Failed to list tools: ${err instanceof Error ? err.message : String(err)}`,
          },
        };
      }
    }

    if (method === "tools/call") {
      const toolName = typeof params.name === "string" ? params.name : "";
      if (!toolName) {
        return {
          jsonrpc: "2.0",
          id: id ?? null,
          error: { code: -32602, message: "Missing tool name" },
        };
      }
      const res = await executeCuratedToolCall(
        toolName,
        params.arguments,
        upstream,
        registry,
      );
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        result: res,
      };
    }

    if (isNotification) return null;
    return {
      jsonrpc: "2.0",
      id: id ?? null,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  };

  const dispatchRawJson = (rawJson: string, useContentLength: boolean): void => {
    lastClientUseContentLength = useContentLength;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      writeFrame(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        },
        useContentLength,
      );
      return;
    }

    inFlight += 1;
    const finish = () => {
      inFlight -= 1;
      if (stdinEnded && inFlight === 0) {
        flushAndExit();
      }
    };

    if (Array.isArray(parsed)) {
      if (parsed.length === 0) {
        writeFrame(
          {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32600, message: "Invalid Request" },
          },
          useContentLength,
        );
        finish();
        return;
      }
      void Promise.all(parsed.map((item) => handleRequest(item as JsonRpcRequest)))
        .then((responses) => {
          const nonNull = responses.filter((r): r is JsonRpcResponse => r !== null);
          if (nonNull.length > 0) {
            writeFrame(nonNull, useContentLength);
          }
        })
        .catch(() => {})
        .finally(finish);
      return;
    }

    void handleRequest(parsed as JsonRpcRequest)
      .then((response) => {
        if (response !== null) {
          writeFrame(response, useContentLength);
        }
      })
      .catch(() => {})
      .finally(finish);
  };

  const drainBuffer = (): void => {
    while (buffer.length > 0) {
      let offset = 0;
      while (
        offset < buffer.length &&
        (buffer[offset] === 0x0a || buffer[offset] === 0x0d)
      ) {
        offset++;
      }
      if (offset > 0) {
        buffer = buffer.subarray(offset);
        if (buffer.length === 0) break;
      }

      const headerProbe = buffer.subarray(0, 16).toString("latin1").toLowerCase();
      if (
        headerProbe.startsWith("content-length:") ||
        headerProbe.startsWith("content-type:")
      ) {
        const headerScan = buffer
          .subarray(0, Math.min(buffer.length, 16_384))
          .toString("latin1");
        const sepMatch = /\r?\n\r?\n/.exec(headerScan);
        if (!sepMatch) break;
        const sepIdx = sepMatch.index;
        const sepLen = sepMatch[0].length;
        const headerText = headerScan.slice(0, sepIdx);
        const clMatches = [...headerText.matchAll(/^content-length:[ \t]*(\d+)[ \t]*\r?$/gim)];
        if (clMatches.length !== 1) {
          writeFrame(
            {
              jsonrpc: "2.0",
              id: null,
              error: { code: -32600, message: "Invalid Content-Length header" },
            },
            true,
          );
          buffer = buffer.subarray(sepIdx + sepLen);
          continue;
        }
        const contentLength = Number(clMatches[0]![1]!);
        if (
          !Number.isSafeInteger(contentLength) ||
          contentLength < 0 ||
          contentLength > MAX_FRAME_BYTES
        ) {
          buffer = Buffer.alloc(0);
          break;
        }
        const bodyStart = sepIdx + sepLen;
        if (buffer.length < bodyStart + contentLength) break;
        const bodyText = buffer
          .subarray(bodyStart, bodyStart + contentLength)
          .toString("utf8");
        buffer = buffer.subarray(bodyStart + contentLength);
        dispatchRawJson(bodyText, true);
        continue;
      }

      const nlIdx = buffer.indexOf(0x0a);
      if (nlIdx === -1) break;
      const line = buffer.subarray(0, nlIdx).toString("utf8").trim();
      buffer = buffer.subarray(nlIdx + 1);
      if (line.length > 0) {
        dispatchRawJson(line, false);
      }
    }
  };

  process.stdin.on("data", (chunk: Buffer | string) => {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    buffer = buffer.length === 0 ? buf : Buffer.concat([buffer, buf]);
    drainBuffer();
  });

  const closeInput = (flushTrailing: boolean): void => {
    if (stdinEnded) return;
    const remaining = flushTrailing ? buffer.toString("utf8").trim() : "";
    buffer = Buffer.alloc(0);
    stdinEnded = true;
    if (
      flushTrailing &&
      remaining.length > 0 &&
      !remaining.toLowerCase().startsWith("content-length:") &&
      !remaining.toLowerCase().startsWith("content-type:")
    ) {
      dispatchRawJson(remaining, false);
    }
    if (inFlight === 0) {
      flushAndExit();
    }
  };

  process.stdin.on("end", () => closeInput(true));
  process.stdin.on("close", () => closeInput(false));
  process.stdin.on("error", () => closeInput(false));
  process.stdin.resume();
}

function main(): void {
  if (process.argv[2] === "--cli") {
    void runCliMode(process.argv.slice(3))
      .then((code) => {
        process.exitCode = code;
      })
      .catch((err) => {
        process.stderr.write(
          `Error: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        process.exitCode = 1;
      });
    return;
  }

  startMcpServer();
}

main();
