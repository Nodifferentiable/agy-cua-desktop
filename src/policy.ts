import fs from "node:fs";
import path from "node:path";
import { getHomeDir } from "./driver-locator.js";
import {
  BROWSER_TOOL_NAMES,
  FOREGROUND_HIJACK_TOOLS,
  HARD_BLOCKED_TOOLS,
} from "./tool-catalog.js";
import type {
  CallPolicyCheckResult,
  DesktopPolicyConfig,
  McpContentBlock,
  McpToolCallResult,
  PolicyMode,
  TargetProtection,
  TrackedWindowInfo,
} from "./types.js";

export const DEFAULT_MAX_TEXT_BYTES = 28_672;
const MIN_MAX_TEXT_BYTES = 2_048;
const MAX_MAX_TEXT_BYTES = 262_144;
const AUDIT_MAX_BYTES = 524_288;
const AUDIT_KEEP_BYTES = 262_144;

const READ_ONLY_SCREEN_TOOLS = new Set<string>([
  "get_desktop_state",
  "get_screen_size",
  "get_cursor_position",
]);

export const READ_ONLY_DESKTOP_TOOLS = new Set<string>([
  "desktop_doctor",
  "desktop_fast_context",
  "desktop_panic_stop",
  "list_windows",
  "list_apps",
  "get_window_state",
  "get_accessibility_tree",
  "verify_state",
  "zoom",
  "get_desktop_state",
  "get_screen_size",
  "get_cursor_position",
  "get_session",
  "list_sessions",
  "check_permissions",
  "health_report",
  "get_guide",
  "parse_visual_regions",
  "page",
  "get_browser_state",
]);

const SELF_APP_RE = /^(antigravity|cua-driver|cua-driver-uia)(\.exe)?$/i;
const SELF_NAME_TEXT_RE = /\b(antigravity(\.exe)?|cua-driver(-uia)?(\.exe)?)\b/i;
const VAULT_APP_RE =
  /^(1password|bitwarden|keepass|keepassxc|dashlane|enpass|lastpass|consent|credentialuibroker|lsass)(\.exe)?$/i;
const VAULT_TEXT_RE =
  /(1password|bitwarden|keepassxc|keepass|dashlane|enpass|credentialuibroker|consent\.exe|windows 安全中心|windows security|user account control|用户账户控制)/i;

function parseBoolFlag(raw: unknown): boolean | null {
  if (typeof raw === "boolean") return raw;
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v === "1" || v === "true" || v === "yes" || v === "on") return true;
  if (v === "0" || v === "false" || v === "no" || v === "off") return false;
  return null;
}

function parsePolicyMode(raw: unknown): PolicyMode | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v === "smart" || v === "strict-background" || v === "unrestricted") {
    return v;
  }
  return null;
}

function clampInt(raw: unknown, min: number, max: number): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

export function resolveUserConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  const geminiHome = env.GEMINI_HOME?.trim();
  const base = geminiHome
    ? path.join(path.resolve(geminiHome), "config")
    : path.join(getHomeDir(env), ".gemini", "config");
  return path.join(base, "agy-cua-desktop.json");
}

export function resolveAuditLogPath(env: NodeJS.ProcessEnv = process.env): string {
  const explicitDir = env.AGY_CUA_DATA_DIR?.trim();
  if (explicitDir) {
    return path.join(path.resolve(explicitDir), "audit.jsonl");
  }
  const pluginData = env.PLUGIN_DATA?.trim();
  if (pluginData) {
    const resolved = path.resolve(pluginData);
    const parentName = path.basename(path.dirname(resolved)).toLowerCase();
    const dirName = path.basename(resolved).toLowerCase();
    // Ignore PLUGIN_DATA inherited from a sibling plugin (e.g. plugin_data/agy-fast)
    if (parentName !== "plugin_data" || dirName === "agy-cua-desktop") {
      return path.join(resolved, "audit.jsonl");
    }
  }
  const geminiHome = env.GEMINI_HOME?.trim();
  const base = geminiHome
    ? path.join(path.resolve(geminiHome), "antigravity")
    : path.join(getHomeDir(env), ".gemini", "antigravity");
  return path.join(base, "plugin_data", "agy-cua-desktop", "audit.jsonl");
}

export function loadPolicyConfig(
  env: NodeJS.ProcessEnv = process.env,
): DesktopPolicyConfig {
  const configPath = resolveUserConfigPath(env);
  let fileCfg: Record<string, unknown> = {};
  let configLoaded = false;

  try {
    if (fs.existsSync(configPath)) {
      const raw = fs.readFileSync(configPath, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        fileCfg = parsed as Record<string, unknown>;
        configLoaded = true;
      }
    }
  } catch {
    configLoaded = false;
  }

  const explicitMode =
    parsePolicyMode(env.AGY_CUA_POLICY_MODE) ?? parsePolicyMode(fileCfg.policyMode);
  const legacyAllowFg =
    parseBoolFlag(env.AGY_CUA_ALLOW_FOREGROUND) ??
    parseBoolFlag(fileCfg.allowForeground);

  let policyMode: PolicyMode = "smart";
  if (explicitMode) {
    policyMode = explicitMode;
  } else if (legacyAllowFg === true) {
    policyMode = "unrestricted";
  } else if (legacyAllowFg === false) {
    policyMode = "strict-background";
  }

  const allowForeground = policyMode === "unrestricted";

  const enableBrowserTools =
    parseBoolFlag(env.AGY_CUA_ENABLE_BROWSER_TOOLS) ??
    parseBoolFlag(fileCfg.enableBrowserTools) ??
    policyMode !== "strict-background";

  const exposeAllTools =
    parseBoolFlag(env.AGY_CUA_ALL_TOOLS) ??
    parseBoolFlag(fileCfg.exposeAllTools) ??
    false;

  const textOnly =
    parseBoolFlag(env.AGY_CUA_TEXT_ONLY) ??
    parseBoolFlag(fileCfg.textOnly) ??
    false;

  const maxTextBytes =
    clampInt(env.AGY_CUA_MAX_TEXT_BYTES, MIN_MAX_TEXT_BYTES, MAX_MAX_TEXT_BYTES) ??
    clampInt(fileCfg.maxTextBytes, MIN_MAX_TEXT_BYTES, MAX_MAX_TEXT_BYTES) ??
    DEFAULT_MAX_TEXT_BYTES;

  const collisionCheckMs =
    clampInt(env.AGY_CUA_COLLISION_CHECK_MS, 0, 1000) ??
    clampInt(fileCfg.collisionCheckMs, 0, 1000) ??
    120;

  const socketRaw =
    env.AGY_CUA_SOCKET?.trim() ||
    (typeof fileCfg.socket === "string" ? fileCfg.socket.trim() : "");
  const driverBinRaw =
    env.AGY_CUA_DRIVER_BIN?.trim() ||
    (typeof fileCfg.driverBin === "string" ? fileCfg.driverBin.trim() : "");

  return {
    policyMode,
    allowForeground,
    enableBrowserTools,
    exposeAllTools,
    textOnly,
    maxTextBytes,
    collisionCheckMs,
    socket: socketRaw || null,
    driverBin: driverBinRaw || null,
    configPath,
    configLoaded,
  };
}

export function classifyTargetProtection(
  appName?: string | null,
  title?: string | null,
  pid?: number,
): TargetProtection {
  const cleanApp = path.basename((appName || "").trim());
  const cleanTitle = (title || "").trim();

  if (VAULT_APP_RE.test(cleanApp) || VAULT_TEXT_RE.test(cleanTitle)) {
    return "vault";
  }
  if (
    SELF_APP_RE.test(cleanApp) ||
    (pid !== undefined && (pid === process.pid || pid === process.ppid))
  ) {
    return "self";
  }
  return "none";
}

export class WindowTargetRegistry {
  private readonly byPid = new Map<number, TrackedWindowInfo>();
  private lastUpdatedMs = 0;

  public ingestWindows(windows: unknown[]): void {
    const now = Date.now();
    for (const item of windows) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const pid = typeof rec.pid === "number" ? rec.pid : 0;
      if (pid <= 0) continue;
      const windowId =
        typeof rec.window_id === "number" ? rec.window_id : undefined;
      const appName = typeof rec.app_name === "string" ? rec.app_name : "";
      const title = typeof rec.title === "string" ? rec.title : "";
      const protection = classifyTargetProtection(appName, title, pid);
      const existing = this.byPid.get(pid);
      // Preserve strongest protection rank if a PID owns multiple windows
      const rank = (p: TargetProtection) => (p === "vault" ? 2 : p === "self" ? 1 : 0);
      if (!existing || rank(protection) >= rank(existing.protection)) {
        this.byPid.set(pid, {
          pid,
          ...(windowId !== undefined ? { windowId } : {}),
          appName,
          title,
          protection,
        });
      }
    }
    this.lastUpdatedMs = now;
  }

  public resolvePid(pid: number): TrackedWindowInfo | undefined {
    return this.byPid.get(pid);
  }

  public shouldRefreshPid(pid: number): boolean {
    if (!this.byPid.has(pid)) return true;
    return Date.now() - this.lastUpdatedMs > 20_000;
  }
}

export function extractTargetPids(
  toolName: string,
  args: Record<string, unknown>,
): number[] {
  const pids = new Set<number>();
  const addPid = (val: unknown) => {
    if (typeof val === "number" && Number.isInteger(val) && val > 0) {
      pids.add(val);
    }
  };

  addPid(args.pid);
  if (args.target && typeof args.target === "object" && !Array.isArray(args.target)) {
    addPid((args.target as Record<string, unknown>).pid);
  }

  if (toolName === "run_steps" && Array.isArray(args.steps)) {
    for (const step of args.steps) {
      if (!step || typeof step !== "object" || Array.isArray(step)) continue;
      const stepObj = step as Record<string, unknown>;
      addPid(stepObj.pid);
      for (const nestedKey of ["arguments", "args"]) {
        const sub = stepObj[nestedKey];
        if (sub && typeof sub === "object" && !Array.isArray(sub)) {
          addPid((sub as Record<string, unknown>).pid);
        }
      }
      for (const [k, v] of Object.entries(stepObj)) {
        if (
          k !== "arguments" &&
          k !== "args" &&
          k !== "expect" &&
          k !== "wait_for" &&
          v &&
          typeof v === "object" &&
          !Array.isArray(v)
        ) {
          addPid((v as Record<string, unknown>).pid);
        }
      }
    }
  }

  return [...pids];
}

function stripToolSummaryValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripToolSummaryValue(item));
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  const src = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (k === "toolSummary") continue;
    out[k] = stripToolSummaryValue(v);
  }
  return out;
}

const TARGET_STRING_KEYS = [
  "app",
  "window",
  "title",
  "bundle_id",
  "path",
  "launch_path",
  "aumid",
] as const;

function checkStringTargetProtection(
  toolName: string,
  args: Record<string, unknown>,
): { code: string; error: string } | null {
  const candidates: string[] = [];
  const collectKeys = (obj: Record<string, unknown>) => {
    for (const key of TARGET_STRING_KEYS) {
      const val = obj[key];
      if (typeof val === "string" && val.trim()) {
        candidates.push(val.trim());
      }
    }
  };
  collectKeys(args);
  if (args.target && typeof args.target === "object" && !Array.isArray(args.target)) {
    collectKeys(args.target as Record<string, unknown>);
  }
  if (typeof args.script === "string" && args.script.trim()) {
    candidates.push(args.script);
  }

  for (const text of candidates) {
    if (VAULT_TEXT_RE.test(text)) {
      return {
        code: "policy_vault_protected",
        error:
          "Access to password managers and Windows UAC/Credential prompts is strictly blocked by agy-cua-desktop policy to protect sensitive credentials.",
      };
    }
    if (!READ_ONLY_DESKTOP_TOOLS.has(toolName) && SELF_NAME_TEXT_RE.test(text)) {
      return {
        code: "policy_self_target_blocked",
        error:
          "Self-targeting Antigravity or Cua Driver processes with mutating/input actions is blocked by agy-cua-desktop policy.",
      };
    }
  }
  return null;
}

function checkPidProtection(
  toolName: string,
  args: Record<string, unknown>,
  registry?: WindowTargetRegistry,
): { code: string; error: string } | null {
  if (!registry) return null;
  const pids = extractTargetPids(toolName, args);
  for (const pid of pids) {
    const info = registry.resolvePid(pid);
    if (!info) continue;
    if (info.protection === "vault") {
      return {
        code: "policy_vault_protected",
        error: `Target PID ${pid} (${info.appName || info.title}) is a protected password vault or security prompt; read and input access are blocked.`,
      };
    }
    if (
      info.protection === "self" &&
      (!READ_ONLY_DESKTOP_TOOLS.has(toolName) || BROWSER_TOOL_NAMES.has(toolName))
    ) {
      if (toolName !== "page" && toolName !== "get_browser_state") {
        return {
          code: "policy_self_target_blocked",
          error: `Target PID ${pid} (${info.appName || "Antigravity"}) is self-protected; mutating/input/termination calls are blocked.`,
        };
      }
    }
  }
  return null;
}

function checkStepForegroundRules(
  toolName: string,
  args: Record<string, unknown>,
  policy: DesktopPolicyConfig,
): { blocked?: { code: string; error: string }; usesForeground: boolean } {
  if (HARD_BLOCKED_TOOLS.has(toolName)) {
    return {
      usesForeground: false,
      blocked: {
        code: "policy_blocked_tool",
        error: `Tool '${toolName}' is blocked by agy-cua-desktop policy. Use Antigravity built-in shell/tools instead.`,
      },
    };
  }

  let usesForeground = false;

  if (FOREGROUND_HIJACK_TOOLS.has(toolName)) {
    usesForeground = true;
    if (policy.policyMode !== "unrestricted") {
      return {
        usesForeground: true,
        blocked: {
          code: "policy_foreground_blocked",
          error:
            "Tool 'bring_to_front' permanently steals window focus and is blocked in 'smart' and 'strict-background' modes. Use background actions or `run_steps` with `foreground_fallback: true`.",
        },
      };
    }
  }

  const deliveryMode =
    typeof args.delivery_mode === "string"
      ? args.delivery_mode.trim().toLowerCase()
      : "";
  if (deliveryMode === "foreground") {
    usesForeground = true;
    if (policy.policyMode === "strict-background") {
      return {
        usesForeground: true,
        blocked: {
          code: "policy_foreground_blocked",
          error:
            "delivery_mode='foreground' is blocked in 'strict-background' mode. Keep background delivery or switch policyMode to 'smart' in ~/.gemini/config/agy-cua-desktop.json.",
        },
      };
    }
  }

  if (args.foreground_fallback === true) {
    usesForeground = true;
    if (policy.policyMode === "strict-background") {
      return {
        usesForeground: true,
        blocked: {
          code: "policy_foreground_blocked",
          error:
            "foreground_fallback=true is blocked in 'strict-background' mode. Keep background delivery or switch policyMode to 'smart'.",
        },
      };
    }
  }

  if (!READ_ONLY_SCREEN_TOOLS.has(toolName)) {
    const scope =
      typeof args.scope === "string" ? args.scope.trim().toLowerCase() : "";
    if (scope === "desktop") {
      usesForeground = true;
      if (policy.policyMode === "strict-background") {
        return {
          usesForeground: true,
          blocked: {
            code: "policy_desktop_scope_blocked",
            error:
              "scope='desktop' forces foreground input and is blocked in 'strict-background' mode. Target a window via target: { kind: 'window', pid, window_id }.",
          },
        };
      }
    }

    const target = args.target;
    if (target && typeof target === "object" && !Array.isArray(target)) {
      const kind = (target as Record<string, unknown>).kind;
      if (typeof kind === "string" && kind.trim().toLowerCase() === "desktop") {
        usesForeground = true;
        if (policy.policyMode === "strict-background") {
          return {
            usesForeground: true,
            blocked: {
              code: "policy_desktop_scope_blocked",
              error:
                "target.kind='desktop' forces foreground input and is blocked in 'strict-background' mode.",
            },
          };
        }
      }
    }
  }

  return { usesForeground };
}

function extractStepEntries(
  stepObj: Record<string, unknown>,
): Array<{ stepTool: string; stepArgs: Record<string, unknown> }> {
  const entries: Array<{ stepTool: string; stepArgs: Record<string, unknown> }> = [];

  if (typeof stepObj.tool === "string" || typeof stepObj.name === "string") {
    const stepTool =
      (typeof stepObj.tool === "string" && stepObj.tool) ||
      (typeof stepObj.name === "string" && stepObj.name) ||
      "click";
    const nested =
      stepObj.arguments && typeof stepObj.arguments === "object" && !Array.isArray(stepObj.arguments)
        ? (stepObj.arguments as Record<string, unknown>)
        : stepObj.args && typeof stepObj.args === "object" && !Array.isArray(stepObj.args)
          ? (stepObj.args as Record<string, unknown>)
          : stepObj;
    entries.push({ stepTool, stepArgs: nested });
    return entries;
  }

  // Also support shorthand form: { "click": { ...args } }
  for (const [k, v] of Object.entries(stepObj)) {
    if (k === "wait_for" || k === "expect" || k === "timeout_ms") continue;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      entries.push({ stepTool: k, stepArgs: v as Record<string, unknown> });
    }
  }

  if (entries.length === 0) {
    entries.push({ stepTool: "click", stepArgs: stepObj });
  }
  return entries;
}

export function sanitizeAndValidateCall(
  toolName: string,
  rawArgs: unknown,
  policy: DesktopPolicyConfig,
  registry?: WindowTargetRegistry,
): CallPolicyCheckResult {
  if (
    rawArgs !== undefined &&
    rawArgs !== null &&
    (typeof rawArgs !== "object" || Array.isArray(rawArgs))
  ) {
    return {
      ok: false,
      code: "invalid_arguments",
      error: "Tool arguments must be a JSON object.",
    };
  }

  const sanitized = stripToolSummaryValue(rawArgs ?? {}) as Record<string, unknown>;

  if (HARD_BLOCKED_TOOLS.has(toolName)) {
    return {
      ok: false,
      code: "policy_blocked_tool",
      error: `Tool '${toolName}' is unconditionally blocked by agy-cua-desktop policy.`,
    };
  }

  const topStrErr = checkStringTargetProtection(toolName, sanitized);
  if (topStrErr) {
    return { ok: false, ...topStrErr };
  }

  const pidErr = checkPidProtection(toolName, sanitized, registry);
  if (pidErr) {
    return { ok: false, ...pidErr };
  }

  const topFg = checkStepForegroundRules(toolName, sanitized, policy);
  if (topFg.blocked) {
    return { ok: false, ...topFg.blocked };
  }
  let requiresCollisionCheck = topFg.usesForeground;

  if (toolName === "run_steps" && Array.isArray(sanitized.steps)) {
    for (let i = 0; i < sanitized.steps.length; i++) {
      const step = sanitized.steps[i];
      if (!step || typeof step !== "object" || Array.isArray(step)) continue;
      const stepObj = step as Record<string, unknown>;

      for (const { stepTool, stepArgs } of extractStepEntries(stepObj)) {
        const sStrErr = checkStringTargetProtection(stepTool, stepArgs);
        if (sStrErr) {
          return {
            ok: false,
            code: sStrErr.code,
            error: `run_steps.steps[${i}]: ${sStrErr.error}`,
          };
        }
        const sPidErr = checkPidProtection(stepTool, stepArgs, registry);
        if (sPidErr) {
          return {
            ok: false,
            code: sPidErr.code,
            error: `run_steps.steps[${i}]: ${sPidErr.error}`,
          };
        }
        const sFg = checkStepForegroundRules(stepTool, stepArgs, policy);
        if (sFg.blocked) {
          return {
            ok: false,
            code: sFg.blocked.code,
            error: `run_steps.steps[${i}]: ${sFg.blocked.error}`,
          };
        }
        if (sFg.usesForeground) {
          requiresCollisionCheck = true;
        }
      }
    }
  }

  const targetPids = extractTargetPids(toolName, sanitized);
  const firstResolved =
    targetPids.length > 0 ? registry?.resolvePid(targetPids[0]!) : undefined;

  return {
    ok: true,
    sanitizedArgs: sanitized,
    requiresCollisionCheck,
    targetPids,
    resolvedTargetLabel: firstResolved?.appName || firstResolved?.title || undefined,
  };
}

export function maskPasswordValues(text: string): string {
  // Mask UIA Markdown password rows: e.g. `- [7] Edit "Password" [value="secret123" password]`
  let masked = text
    .split("\n")
    .map((line) => {
      if (/\bpassword\b/i.test(line) && /value="[^"]*"/i.test(line)) {
        return line.replace(/value="[^"]*"/gi, 'value="[REDACTED_PASSWORD]"');
      }
      return line;
    })
    .join("\n");

  // Mask JSON elements with `"is_password": true` (order-independent common shapes)
  masked = masked.replace(
    /(\{[^{}]*"is_password"\s*:\s*true[^{}]*?"value"\s*:\s*)"(?:[^"\\]|\\.)*"/gi,
    '$1"[REDACTED_PASSWORD]"',
  );
  masked = masked.replace(
    /(\{[^{}]*"value"\s*:\s*)"(?:[^"\\]|\\.)*"([^{}]*"is_password"\s*:\s*true)/gi,
    '$1"[REDACTED_PASSWORD]"$2',
  );
  return masked;
}

function sliceUtf8Head(buf: Buffer, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (buf.length <= maxBytes) return buf.toString("utf8");
  let end = maxBytes;
  while (end > 0 && (buf[end]! & 0b1100_0000) === 0b1000_0000) {
    end--;
  }
  if (end > 0) {
    const lead = buf[end - 1]!;
    let seqLen = 1;
    if ((lead & 0b1110_0000) === 0b1100_0000) seqLen = 2;
    else if ((lead & 0b1111_0000) === 0b1110_0000) seqLen = 3;
    else if ((lead & 0b1111_1000) === 0b1111_0000) seqLen = 4;
    if (end - 1 + seqLen > maxBytes) {
      end--;
    }
  }
  return buf.subarray(0, end).toString("utf8");
}

function sliceUtf8Tail(buf: Buffer, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (buf.length <= maxBytes) return buf.toString("utf8");
  let start = buf.length - maxBytes;
  while (start < buf.length && (buf[start]! & 0b1100_0000) === 0b1000_0000) {
    start++;
  }
  return buf.subarray(start).toString("utf8");
}

export function truncateUtf8Middle(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;

  const markerReserve = 240;
  const usable = Math.max(512, maxBytes - markerReserve);
  const headBudget = Math.min(20_480, Math.floor(usable * 0.8));
  const tailBudget = Math.max(256, Math.min(4_096, usable - headBudget));

  const head = sliceUtf8Head(buf, headBudget);
  const tail = sliceUtf8Tail(buf, tailBudget);
  const omittedBytes = Math.max(
    0,
    buf.length - Buffer.byteLength(head, "utf8") - Buffer.byteLength(tail, "utf8"),
  );

  return (
    `${head}\n\n` +
    `[... truncated ${omittedBytes} bytes by agy-cua-desktop (total ${buf.length} bytes > ${maxBytes} byte cap); ` +
    `pass include_screenshot:false or target narrower elements/subtrees ...]\n\n` +
    `${tail}`
  );
}

export function boundToolResult(
  result: McpToolCallResult,
  policy: DesktopPolicyConfig,
): McpToolCallResult {
  const content: McpContentBlock[] = [];
  for (const block of result.content || []) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "image") {
      if (policy.textOnly) {
        content.push({
          type: "text",
          text: "[image omitted by agy-cua-desktop textOnly policy]",
        });
      } else {
        content.push(block);
      }
      continue;
    }

    if (block.type === "text" && typeof block.text === "string") {
      const sanitizedText = maskPasswordValues(block.text);
      content.push({
        type: "text",
        text: truncateUtf8Middle(sanitizedText, policy.maxTextBytes),
      });
      continue;
    }

    content.push(block);
  }

  let structuredContent = result.structuredContent;
  if (structuredContent && Array.isArray(structuredContent.elements)) {
    structuredContent = {
      ...structuredContent,
      elements: structuredContent.elements.map((el) => {
        if (
          el &&
          typeof el === "object" &&
          (el as Record<string, unknown>).is_password === true
        ) {
          return {
            ...(el as Record<string, unknown>),
            value: "[REDACTED_PASSWORD]",
          };
        }
        return el;
      }),
    };
  }

  return {
    ...result,
    ...(structuredContent !== undefined ? { structuredContent } : {}),
    content,
  };
}

export function appendAuditLog(
  entry: {
    tool: string;
    decision: "allow" | "deny" | "error" | "panic";
    code?: string;
    pids?: number[];
    target?: string;
    elapsedMs?: number;
  },
  env: NodeJS.ProcessEnv = process.env,
): void {
  try {
    const auditPath = resolveAuditLogPath(env);
    fs.mkdirSync(path.dirname(auditPath), { recursive: true });

    try {
      const st = fs.statSync(auditPath);
      if (st.size > AUDIT_MAX_BYTES) {
        const fd = fs.openSync(auditPath, "r");
        try {
          const readLen = Math.min(st.size, AUDIT_KEEP_BYTES);
          const buf = Buffer.alloc(readLen);
          fs.readSync(fd, buf, 0, readLen, st.size - readLen);
          let tail = buf.toString("utf8");
          const firstNl = tail.indexOf("\n");
          if (firstNl !== -1) {
            tail = tail.slice(firstNl + 1);
          }
          fs.writeFileSync(auditPath, tail, "utf8");
        } finally {
          fs.closeSync(fd);
        }
      }
    } catch {
      // File may not exist yet
    }

    const line = `${JSON.stringify({
      ts: new Date().toISOString(),
      ...entry,
    })}\n`;
    fs.appendFileSync(auditPath, line, "utf8");
  } catch {
    // Audit logging must never crash tool execution
  }
}
