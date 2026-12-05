import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  detectRunningDaemonSocket,
  isNodeScriptBinary,
  locateCuaDriver,
} from "./driver-locator.js";
import type {
  DesktopPolicyConfig,
  JsonRpcNotification,
  JsonRpcRequest,
  JsonRpcResponse,
  McpToolCallResult,
  McpToolDefinition,
} from "./types.js";
import { PLUGIN_VERSION } from "./version.js";

const MAX_UPSTREAM_FRAME_BYTES = 64 * 1024 * 1024;
const INIT_TIMEOUT_MS = 12_000;
const LIST_TOOLS_TIMEOUT_MS = 15_000;
const DEFAULT_CALL_TIMEOUT_MS = 240_000;

interface PendingRpc {
  method: string;
  timer: NodeJS.Timeout;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

export interface UpstreamClientOptions {
  getPolicy: () => DesktopPolicyConfig;
  onToolsListChanged?: () => void;
}

export class UpstreamCuaClient {
  private readonly getPolicy: () => DesktopPolicyConfig;
  private readonly onToolsListChanged?: () => void;

  private child: ChildProcessWithoutNullStreams | null = null;
  private connectPromise: Promise<boolean> | null = null;
  private initialized = false;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRpc>();
  private cachedTools: McpToolDefinition[] | null = null;
  private wasEverOffline = false;
  private closed = false;
  private activeBinPath: string | null = null;
  private lastStderrLines: string[] = [];

  constructor(options: UpstreamClientOptions) {
    this.getPolicy = options.getPolicy;
    this.onToolsListChanged = options.onToolsListChanged;
  }

  public getActiveBinaryPath(): string | null {
    return this.activeBinPath;
  }

  public isConnected(): boolean {
    return Boolean(this.child && this.initialized && !this.child.killed);
  }

  public async ensureConnected(): Promise<boolean> {
    if (this.closed) return false;
    if (this.isConnected()) return true;
    if (this.connectPromise) return this.connectPromise;

    this.connectPromise = this.connectInternal().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private async connectInternal(): Promise<boolean> {
    const policy = this.getPolicy();
    const binInfo = locateCuaDriver(policy.driverBin);
    if (!binInfo.found || !binInfo.path) {
      this.wasEverOffline = true;
      this.activeBinPath = null;
      return false;
    }

    const args = ["mcp"];
    const effectiveSocket =
      policy.socket ||
      (process.env.AGY_CUA_DIRECT === "1"
        ? null
        : await detectRunningDaemonSocket(binInfo.path));
    if (effectiveSocket) {
      args.push("--socket", effectiveSocket);
    }
    if (policy.textOnly) {
      args.push("--text-only");
    }

    this.lastStderrLines = [];
    const useNodeRunner = isNodeScriptBinary(binInfo.path);
    const spawnCmd = useNodeRunner ? process.execPath : binInfo.path;
    const spawnArgs = useNodeRunner ? [binInfo.path, ...args] : args;
    const child = spawn(spawnCmd, spawnArgs, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env },
    });

    this.child = child;
    this.activeBinPath = binInfo.path;
    this.initialized = false;
    this.attachChildListeners(child);

    try {
      await this.sendRequest(
        "initialize",
        {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: {
            name: "agy-cua-desktop",
            version: PLUGIN_VERSION,
          },
        },
        INIT_TIMEOUT_MS,
      );
      this.sendNotification("notifications/initialized", {});
      this.initialized = true;

      if (this.wasEverOffline) {
        this.wasEverOffline = false;
        this.cachedTools = null;
        this.onToolsListChanged?.();
      }
      return true;
    } catch (err) {
      this.teardownChild();
      throw err;
    }
  }

  private attachChildListeners(child: ChildProcessWithoutNullStreams): void {
    let buffer: Buffer = Buffer.alloc(0);

    const handleFrame = (rawJson: string): void => {
      let msg: unknown;
      try {
        msg = JSON.parse(rawJson);
      } catch {
        return;
      }
      if (Array.isArray(msg)) {
        for (const item of msg) {
          this.handleParsedMessage(item);
        }
        return;
      }
      this.handleParsedMessage(msg);
    };

    const drain = (): void => {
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
          const clMatch = /^content-length:[ \t]*(\d+)[ \t]*\r?$/im.exec(headerText);
          if (!clMatch) {
            buffer = buffer.subarray(sepIdx + sepLen);
            continue;
          }
          const contentLength = Number(clMatch[1]);
          if (
            !Number.isSafeInteger(contentLength) ||
            contentLength < 0 ||
            contentLength > MAX_UPSTREAM_FRAME_BYTES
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
          handleFrame(bodyText);
          continue;
        }

        const nlIdx = buffer.indexOf(0x0a);
        if (nlIdx === -1) break;
        const line = buffer.subarray(0, nlIdx).toString("utf8").trim();
        buffer = buffer.subarray(nlIdx + 1);
        if (line.length > 0) {
          handleFrame(line);
        }
      }
    };

    child.stdout.on("data", (chunk: Buffer | string) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      buffer = buffer.length === 0 ? buf : Buffer.concat([buffer, buf]);
      drain();
    });

    child.stderr.on("data", (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        this.lastStderrLines.push(trimmed);
        if (this.lastStderrLines.length > 20) {
          this.lastStderrLines.shift();
        }
      }
    });

    const onTermination = (reason: string): void => {
      if (this.child !== child) return;
      this.child = null;
      this.initialized = false;
      this.cachedTools = null;
      const tail =
        this.lastStderrLines.length > 0
          ? ` (stderr: ${this.lastStderrLines.slice(-4).join(" | ")})`
          : "";
      const err = new Error(`cua-driver upstream exited (${reason})${tail}`);
      for (const [id, pending] of this.pending) {
        clearTimeout(pending.timer);
        this.pending.delete(id);
        pending.reject(err);
      }
    };

    child.on("error", (err) => {
      onTermination(err.message);
    });
    child.on("exit", (code, signal) => {
      onTermination(`code=${String(code)}, signal=${String(signal)}`);
    });
  }

  private handleParsedMessage(msg: unknown): void {
    if (!msg || typeof msg !== "object") return;
    const obj = msg as Partial<JsonRpcResponse & JsonRpcNotification & JsonRpcRequest>;

    if (obj.id !== undefined && obj.id !== null && typeof obj.id === "number") {
      const entry = this.pending.get(obj.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(obj.id);
      if (obj.error) {
        entry.reject(new Error(obj.error.message || "Upstream MCP JSON-RPC error"));
      } else {
        entry.resolve(obj.result);
      }
      return;
    }

    if (obj.method === "notifications/tools/list_changed") {
      this.cachedTools = null;
      this.onToolsListChanged?.();
    }
  }

  private sendNotification(method: string, params?: Record<string, unknown>): void {
    if (!this.child || !this.child.stdin.writable) return;
    const payload: JsonRpcNotification = {
      jsonrpc: "2.0",
      method,
      ...(params !== undefined ? { params } : {}),
    };
    this.child.stdin.write(`${JSON.stringify(payload)}\n`, "utf8");
  }

  private sendRequest(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.child || !this.child.stdin.writable) {
        reject(new Error("cua-driver upstream process is not writable."));
        return;
      }
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Upstream MCP '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, { method, timer, resolve, reject });
      const payload = {
        jsonrpc: "2.0",
        id,
        method,
        params,
      };
      try {
        this.child.stdin.write(`${JSON.stringify(payload)}\n`, "utf8");
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  public async listTools(forceRefresh = false): Promise<McpToolDefinition[] | null> {
    const ok = await this.ensureConnected();
    if (!ok) return null;

    if (this.cachedTools && !forceRefresh) {
      return this.cachedTools;
    }

    const res = (await this.sendRequest(
      "tools/list",
      {},
      LIST_TOOLS_TIMEOUT_MS,
    )) as { tools?: McpToolDefinition[] } | undefined;

    const tools = Array.isArray(res?.tools) ? res.tools : [];
    this.cachedTools = tools;
    return tools;
  }

  public async callTool(
    name: string,
    args: Record<string, unknown>,
    timeoutMs: number = DEFAULT_CALL_TIMEOUT_MS,
  ): Promise<McpToolCallResult> {
    const ok = await this.ensureConnected();
    if (!ok) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text:
              "cua-driver binary not found on this machine. Run `desktop_doctor` or install it:\n" +
              "- Windows: `irm https://cua.ai/driver/install.ps1 | iex`\n" +
              "- macOS/Linux: `/bin/bash -c \"$(curl -fsSL https://cua.ai/driver/install.sh)\"`",
          },
        ],
      };
    }

    const raw = (await this.sendRequest(
      "tools/call",
      { name, arguments: args },
      timeoutMs,
    )) as McpToolCallResult | undefined;

    if (!raw || typeof raw !== "object" || !Array.isArray(raw.content)) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Invalid response payload returned from upstream cua-driver for tool '${name}'.`,
          },
        ],
      };
    }

    return raw;
  }

  private teardownChild(): void {
    const child = this.child;
    this.child = null;
    this.initialized = false;
    this.cachedTools = null;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      this.pending.delete(id);
      pending.reject(new Error("Upstream cua-driver client closed."));
    }
    if (child) {
      try {
        child.stdin.end();
      } catch {
        // Ignore pipe errors during shutdown
      }
      try {
        if (!child.killed) child.kill();
      } catch {
        // Ignore kill errors during shutdown
      }
    }
  }

  public resetConnection(): void {
    this.teardownChild();
  }

  public close(): void {
    this.closed = true;
    this.teardownChild();
  }
}
