#!/usr/bin/env node
// agy-cua-desktop MCP Bridge (bundled zero-dependency ESM)


// src/mcp-server.ts
import { execFile as execFile3 } from "node:child_process";
import { promisify as promisify3 } from "node:util";

// src/doctor.ts
import fs3 from "node:fs";
import path3 from "node:path";
import { fileURLToPath } from "node:url";

// src/driver-locator.ts
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
var execFileAsync = promisify(execFile);
function getHomeDir(env = process.env) {
  if (process.platform === "win32") {
    const driveHome = env.HOMEDRIVE && env.HOMEPATH ? `${env.HOMEDRIVE}${env.HOMEPATH}` : "";
    return env.USERPROFILE || driveHome || env.HOME || os.homedir();
  }
  return env.HOME || env.USERPROFILE || os.homedir();
}
function isRegularExecutable(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}
function isNodeScriptBinary(binPath) {
  const lower = binPath.toLowerCase();
  return lower.endsWith(".mjs") || lower.endsWith(".js");
}
function readDriverVersion(binPath) {
  try {
    const cmd = isNodeScriptBinary(binPath) ? process.execPath : binPath;
    const args = isNodeScriptBinary(binPath) ? [binPath, "--version"] : ["--version"];
    const out = execFileSync(cmd, args, {
      timeout: 2500,
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    const trimmed = String(out || "").trim();
    return trimmed || null;
  } catch {
    return null;
  }
}
function locateCuaDriver(explicitPath, env = process.env, platform = process.platform) {
  const checkedPaths = [];
  const home = getHomeDir(env);
  const exeName = platform === "win32" ? "cua-driver.exe" : "cua-driver";
  const candidates = [];
  const envBin = (explicitPath || env.AGY_CUA_DRIVER_BIN || "").trim();
  if (envBin) {
    candidates.push({ source: "override", filePath: envBin });
  }
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA?.trim() || path.join(home, "AppData", "Local");
    candidates.push(
      {
        source: "win32:localappdata",
        filePath: path.join(
          localAppData,
          "Programs",
          "Cua",
          "cua-driver",
          "bin",
          "cua-driver.exe"
        )
      },
      {
        source: "win32:cua-current",
        filePath: path.join(home, ".cua-driver", "packages", "current", "cua-driver.exe")
      },
      {
        source: "win32:local-bin",
        filePath: path.join(home, ".local", "bin", "cua-driver.exe")
      }
    );
  } else if (platform === "darwin") {
    candidates.push(
      {
        source: "darwin:app",
        filePath: "/Applications/CuaDriver.app/Contents/MacOS/cua-driver"
      },
      {
        source: "darwin:local-bin",
        filePath: path.join(home, ".local", "bin", "cua-driver")
      },
      {
        source: "darwin:homebrew",
        filePath: "/opt/homebrew/bin/cua-driver"
      },
      {
        source: "darwin:usr-local",
        filePath: "/usr/local/bin/cua-driver"
      }
    );
  } else {
    candidates.push(
      {
        source: "posix:local-bin",
        filePath: path.join(home, ".local", "bin", "cua-driver")
      },
      {
        source: "posix:usr-local",
        filePath: "/usr/local/bin/cua-driver"
      },
      {
        source: "posix:usr-bin",
        filePath: "/usr/bin/cua-driver"
      }
    );
  }
  const rawPath = env.PATH || env.Path || "";
  for (const dir of rawPath.split(path.delimiter)) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    candidates.push({
      source: "PATH",
      filePath: path.join(trimmed, exeName)
    });
  }
  const seen = /* @__PURE__ */ new Set();
  for (const candidate of candidates) {
    const normalized = path.normalize(candidate.filePath);
    const dedupeKey = platform === "win32" ? normalized.toLowerCase() : normalized;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    checkedPaths.push(normalized);
    if (isRegularExecutable(normalized)) {
      return {
        found: true,
        path: normalized,
        source: candidate.source,
        version: readDriverVersion(normalized),
        checkedPaths
      };
    }
  }
  return {
    found: false,
    path: null,
    source: "none",
    version: null,
    checkedPaths
  };
}
async function runQuickCliProbe(binPath, args) {
  try {
    const cmd = isNodeScriptBinary(binPath) ? process.execPath : binPath;
    const finalArgs = isNodeScriptBinary(binPath) ? [binPath, ...args] : args;
    const { stdout, stderr } = await execFileAsync(cmd, finalArgs, {
      timeout: 2500,
      encoding: "utf8",
      windowsHide: true
    });
    const combined = `${stdout || ""}
${stderr || ""}`.trim();
    return combined || null;
  } catch (err) {
    const e = err;
    const combined = `${e.stdout || ""}
${e.stderr || ""}`.trim();
    return combined || e.message || null;
  }
}
async function probeDriverRuntime(binPath, platform = process.platform) {
  const statusPromise = runQuickCliProbe(binPath, ["status"]);
  const autostartPromise = platform === "win32" ? runQuickCliProbe(binPath, ["autostart", "status"]) : Promise.resolve(null);
  const permsPromise = platform === "darwin" ? runQuickCliProbe(binPath, ["permissions", "status"]) : Promise.resolve(null);
  const [daemonStatus, autostartStatus, permissionsStatus] = await Promise.all([
    statusPromise,
    autostartPromise,
    permsPromise
  ]);
  return {
    daemonStatus,
    autostartStatus,
    permissionsStatus
  };
}
function parseDaemonSocketFromStatus(statusText) {
  if (!statusText) return null;
  if (!/daemon is running/i.test(statusText)) return null;
  const match = /^\s*socket:\s*(.+?)\s*$/im.exec(statusText);
  return match?.[1]?.trim() || null;
}
async function detectRunningDaemonSocket(binPath) {
  const statusText = await runQuickCliProbe(binPath, ["status"]);
  return parseDaemonSocketFromStatus(statusText);
}

// src/policy.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/tool-catalog.ts
var BUILTIN_TOOL_NAMES = /* @__PURE__ */ new Set([
  "desktop_doctor",
  "desktop_fast_context",
  "desktop_panic_stop"
]);
var EAGER_TOOL_NAMES = /* @__PURE__ */ new Set([
  "desktop_doctor",
  "desktop_fast_context",
  "list_windows",
  "get_window_state",
  "run_steps",
  "run_script",
  "verify_state"
]);
var HARD_BLOCKED_TOOLS = /* @__PURE__ */ new Set([
  "shell_execute",
  "install_extension"
]);
var DEPRECATED_TOOLS = /* @__PURE__ */ new Set([
  "replay_trajectory",
  "install_ffmpeg"
]);
var FOREGROUND_HIJACK_TOOLS = /* @__PURE__ */ new Set(["bring_to_front"]);
var NOISY_MAINTENANCE_TOOLS = /* @__PURE__ */ new Set([
  "set_config",
  "get_config",
  "check_for_update",
  "start_recording",
  "stop_recording",
  "get_recording_state",
  "set_agent_cursor_motion",
  "set_agent_cursor_theme",
  "set_agent_cursor_badge",
  "get_agent_cursor_state"
]);
var BROWSER_TOOL_NAMES = /* @__PURE__ */ new Set([
  "page",
  "get_browser_state",
  "browser_prepare",
  "browser_navigate",
  "browser_motion_policy",
  "browser_click",
  "browser_type",
  "browser_select",
  "browser_pointer",
  "browser_dialog",
  "browser_set_input_files",
  "browser_download"
]);
var MACOS_ONLY_TOOLS = /* @__PURE__ */ new Set(["agent_display"]);
var LINUX_ONLY_TOOLS = /* @__PURE__ */ new Set([
  "mouse_button_down",
  "mouse_button_up",
  "mouse_drag",
  "parallel_mouse_drag"
]);
var WINDOWS_ONLY_TOOLS = /* @__PURE__ */ new Set(["debug_window_info"]);
var COMPACT_EAGER_DESCRIPTIONS = {
  list_windows: "List open top-level desktop windows with pid, window_id (HWND), app_name, title, bounds, z_index, is_on_screen, and minimized. Filter with app (substring) or on_screen_only:true.",
  get_window_state: "Read a window's UIA accessibility tree (compact Markdown with [N] -> element_token '<snapshot_id>:N') and optional grounding screenshot. Pass include_screenshot:false for fast zero-image token refreshes, since:'latest' (or prior snapshot_id) for diff-only reads, and query:'kw1|kw2' to filter large trees.",
  run_steps: "Execute 1..64 desktop actions sequentially in ONE call, stop on first failure, and optionally observe updated state (`observe:{}`). Supports element_token OR target-by-name (`{click:{app, role, name}}`), wait_for/expect checks, and `foreground_fallback:true` for apps that reject background input.",
  run_script: "Run an async JavaScript body inside Cua Driver's sandbox in ONE call (loops, conditionals, retries). API: `const app = await cua.getApp(nameOrPidWindow)`, `app.query({role?, name?, text?})` (zero-screenshot UIA search), `app.click(t)`, `app.setValue(t, val)`, `app.waitFor(...)`, `return jsonValue`.",
  verify_state: "Deterministically verify 1..8 window or element predicates (`expect`) against (pid, window_id) without needing a screenshot unless include_screenshot:true is set."
};
var DESKTOP_DOCTOR_TOOL = {
  name: "desktop_doctor",
  title: "Desktop Driver Doctor",
  description: "Diagnose local Cua Driver binary discovery, daemon/autostart health, active agy-cua-desktop policyMode/hooks/audit status, and Antigravity permission posture.",
  inputSchema: {
    type: "object",
    properties: {}
  }
};
var DESKTOP_FAST_CONTEXT_TOOL = {
  name: "desktop_fast_context",
  title: "Desktop Fast Context",
  description: "Zero-screenshot (<100ms) desktop introspection: returns visible windows (with self/vault protection flags), open Windows File Explorer folder paths & selected file paths via Shell.Application COM, active Excel/Word/PowerPoint document names, and safe clipboard format metadata. Call this FIRST before screenshots or UIA walks.",
  inputSchema: {
    type: "object",
    properties: {
      include_office: {
        type: "boolean",
        description: "Probe already-running Excel/Word/PowerPoint COM active documents (default true on Windows)."
      }
    }
  }
};
var DESKTOP_PANIC_STOP_TOOL = {
  name: "desktop_panic_stop",
  title: "Desktop Panic Stop",
  description: "Emergency kill-switch: immediately revokes all active Cua Driver sessions (`cua-driver revoke --all`), clears agent cursor overlays, and resets the bridge connection.",
  inputSchema: {
    type: "object",
    properties: {}
  }
};
var OFFLINE_FALLBACK_EAGER_TOOLS = [
  {
    name: "list_windows",
    title: "List Desktop Windows",
    description: COMPACT_EAGER_DESCRIPTIONS.list_windows,
    inputSchema: {
      type: "object",
      properties: {
        pid: { type: "integer", description: "Optional process ID filter." },
        app: { type: "string", description: "Optional app name substring filter." },
        on_screen_only: {
          type: "boolean",
          description: "When true, return only currently visible on-screen windows."
        },
        session: { type: "string", description: "Optional session label." }
      }
    }
  },
  {
    name: "get_window_state",
    title: "Get Window Accessibility State",
    description: COMPACT_EAGER_DESCRIPTIONS.get_window_state,
    inputSchema: {
      type: "object",
      properties: {
        pid: { type: "integer", description: "Target process ID from list_windows." },
        window_id: { type: "integer", description: "Target window_id from list_windows." },
        include_screenshot: {
          type: "boolean",
          description: "Set false to skip PNG capture and return only the accessibility tree."
        },
        since: { type: "string", description: "Pass 'latest' or prior snapshot_id for diff-only read." },
        query: { type: "string", description: "Case-insensitive substring or a|b filter." },
        session: { type: "string", description: "Optional session label." }
      },
      required: ["pid", "window_id"]
    }
  },
  {
    name: "run_steps",
    title: "Run Batched Desktop Steps",
    description: COMPACT_EAGER_DESCRIPTIONS.run_steps,
    inputSchema: {
      type: "object",
      properties: {
        steps: {
          type: "array",
          description: "Ordered list of Cua Driver action objects.",
          items: { type: "object" }
        },
        observe: {
          type: "object",
          description: "Optional observation after steps complete."
        },
        foreground_fallback: {
          type: "boolean",
          description: "Retry once in foreground mode if target ignores background input."
        },
        session: { type: "string", description: "Optional session label." }
      },
      required: ["steps"]
    }
  },
  {
    name: "run_script",
    title: "Run Headless Cua Script",
    description: COMPACT_EAGER_DESCRIPTIONS.run_script,
    inputSchema: {
      type: "object",
      properties: {
        script: { type: "string", description: "JavaScript source executed by Cua Driver." },
        session: { type: "string", description: "Optional session label." }
      },
      required: ["script"]
    }
  },
  {
    name: "verify_state",
    title: "Verify Window or Element State",
    description: COMPACT_EAGER_DESCRIPTIONS.verify_state,
    inputSchema: {
      type: "object",
      properties: {
        pid: { type: "integer", description: "Target process ID from list_windows." },
        window_id: { type: "integer", description: "Target window_id from list_windows." },
        expect: {
          type: "array",
          description: "1..8 window or element predicates combined with logical AND.",
          items: { type: "object" }
        },
        include_screenshot: {
          type: "boolean",
          description: "Include final verification screenshot in response."
        },
        session: { type: "string", description: "Optional session label." }
      },
      required: ["pid", "window_id", "expect"]
    }
  }
];
function sanitizeToolSchema(rawSchema) {
  const cloned = rawSchema ? JSON.parse(JSON.stringify(rawSchema)) : { type: "object", properties: {} };
  if (typeof cloned.type !== "string") {
    cloned.type = "object";
  }
  if (!cloned.properties || typeof cloned.properties !== "object") {
    cloned.properties = {};
  }
  if (cloned.additionalProperties === false) {
    delete cloned.additionalProperties;
  }
  return cloned;
}
function compactDescription(name, rawDescription) {
  const compact = COMPACT_EAGER_DESCRIPTIONS[name];
  if (compact) return compact;
  const trimmed = String(rawDescription || "").trim();
  if (trimmed.length <= 2e3) return trimmed;
  return `${trimmed.slice(0, 1800).trimEnd()} (See get_guide for full reference.)`;
}
function isToolAllowedInCatalog(toolName, policy, platform = process.platform) {
  if (BUILTIN_TOOL_NAMES.has(toolName)) return false;
  if (HARD_BLOCKED_TOOLS.has(toolName)) return false;
  if (platform !== "darwin" && MACOS_ONLY_TOOLS.has(toolName)) return false;
  if (platform !== "linux" && LINUX_ONLY_TOOLS.has(toolName)) return false;
  if (platform !== "win32" && WINDOWS_ONLY_TOOLS.has(toolName)) return false;
  if (policy.policyMode !== "unrestricted" && FOREGROUND_HIJACK_TOOLS.has(toolName)) {
    return false;
  }
  if (policy.exposeAllTools) {
    return true;
  }
  if (DEPRECATED_TOOLS.has(toolName)) return false;
  if (NOISY_MAINTENANCE_TOOLS.has(toolName)) return false;
  if (!policy.enableBrowserTools && BROWSER_TOOL_NAMES.has(toolName)) {
    return false;
  }
  return true;
}
var EAGER_ORDER = [
  "desktop_doctor",
  "desktop_fast_context",
  "list_windows",
  "get_window_state",
  "run_steps",
  "run_script",
  "verify_state"
];
function curateTools(upstreamTools, policy, platform = process.platform) {
  const source = upstreamTools ?? OFFLINE_FALLBACK_EAGER_TOOLS;
  const curated = [
    DESKTOP_DOCTOR_TOOL,
    DESKTOP_FAST_CONTEXT_TOOL
  ];
  const seen = new Set(BUILTIN_TOOL_NAMES);
  const eagerBuffer = [];
  const lazyBuffer = [DESKTOP_PANIC_STOP_TOOL];
  for (const tool of source) {
    if (!tool || typeof tool.name !== "string" || seen.has(tool.name)) continue;
    if (!isToolAllowedInCatalog(tool.name, policy, platform)) continue;
    seen.add(tool.name);
    const normalized = {
      ...tool,
      description: compactDescription(tool.name, tool.description),
      inputSchema: sanitizeToolSchema(tool.inputSchema)
    };
    if (EAGER_TOOL_NAMES.has(tool.name)) {
      eagerBuffer.push(normalized);
    } else {
      lazyBuffer.push(normalized);
    }
  }
  eagerBuffer.sort((a, b) => {
    const ia = EAGER_ORDER.indexOf(a.name);
    const ib = EAGER_ORDER.indexOf(b.name);
    return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
  });
  curated.push(...eagerBuffer, ...lazyBuffer);
  return curated;
}

// src/policy.ts
var DEFAULT_MAX_TEXT_BYTES = 28672;
var MIN_MAX_TEXT_BYTES = 2048;
var MAX_MAX_TEXT_BYTES = 262144;
var AUDIT_MAX_BYTES = 524288;
var AUDIT_KEEP_BYTES = 262144;
var READ_ONLY_SCREEN_TOOLS = /* @__PURE__ */ new Set([
  "get_desktop_state",
  "get_screen_size",
  "get_cursor_position"
]);
var READ_ONLY_DESKTOP_TOOLS = /* @__PURE__ */ new Set([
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
  "get_browser_state"
]);
var SELF_APP_RE = /^(antigravity|cua-driver|cua-driver-uia)(\.exe)?$/i;
var SELF_NAME_TEXT_RE = /\b(antigravity(\.exe)?|cua-driver(-uia)?(\.exe)?)\b/i;
var VAULT_APP_RE = /^(1password|bitwarden|keepass|keepassxc|dashlane|enpass|lastpass|consent|credentialuibroker|lsass)(\.exe)?$/i;
var VAULT_TEXT_RE = /(1password|bitwarden|keepassxc|keepass|dashlane|enpass|credentialuibroker|consent\.exe|windows 安全中心|windows security|user account control|用户账户控制)/i;
function parseBoolFlag(raw) {
  if (typeof raw === "boolean") return raw;
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v === "1" || v === "true" || v === "yes" || v === "on") return true;
  if (v === "0" || v === "false" || v === "no" || v === "off") return false;
  return null;
}
function parsePolicyMode(raw) {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v === "smart" || v === "strict-background" || v === "unrestricted") {
    return v;
  }
  return null;
}
function clampInt(raw, min, max) {
  if (raw === void 0 || raw === null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}
function resolveUserConfigPath(env = process.env) {
  const geminiHome = env.GEMINI_HOME?.trim();
  const base = geminiHome ? path2.join(path2.resolve(geminiHome), "config") : path2.join(getHomeDir(env), ".gemini", "config");
  return path2.join(base, "agy-cua-desktop.json");
}
function resolveAuditLogPath(env = process.env) {
  const explicitDir = env.AGY_CUA_DATA_DIR?.trim();
  if (explicitDir) {
    return path2.join(path2.resolve(explicitDir), "audit.jsonl");
  }
  const pluginData = env.PLUGIN_DATA?.trim();
  if (pluginData) {
    const resolved = path2.resolve(pluginData);
    const parentName = path2.basename(path2.dirname(resolved)).toLowerCase();
    const dirName = path2.basename(resolved).toLowerCase();
    if (parentName !== "plugin_data" || dirName === "agy-cua-desktop") {
      return path2.join(resolved, "audit.jsonl");
    }
  }
  const geminiHome = env.GEMINI_HOME?.trim();
  const base = geminiHome ? path2.join(path2.resolve(geminiHome), "antigravity") : path2.join(getHomeDir(env), ".gemini", "antigravity");
  return path2.join(base, "plugin_data", "agy-cua-desktop", "audit.jsonl");
}
function loadPolicyConfig(env = process.env) {
  const configPath = resolveUserConfigPath(env);
  let fileCfg = {};
  let configLoaded = false;
  try {
    if (fs2.existsSync(configPath)) {
      const raw = fs2.readFileSync(configPath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        fileCfg = parsed;
        configLoaded = true;
      }
    }
  } catch {
    configLoaded = false;
  }
  const explicitMode = parsePolicyMode(env.AGY_CUA_POLICY_MODE) ?? parsePolicyMode(fileCfg.policyMode);
  const legacyAllowFg = parseBoolFlag(env.AGY_CUA_ALLOW_FOREGROUND) ?? parseBoolFlag(fileCfg.allowForeground);
  let policyMode = "smart";
  if (explicitMode) {
    policyMode = explicitMode;
  } else if (legacyAllowFg === true) {
    policyMode = "unrestricted";
  } else if (legacyAllowFg === false) {
    policyMode = "strict-background";
  }
  const allowForeground = policyMode === "unrestricted";
  const enableBrowserTools = parseBoolFlag(env.AGY_CUA_ENABLE_BROWSER_TOOLS) ?? parseBoolFlag(fileCfg.enableBrowserTools) ?? policyMode !== "strict-background";
  const exposeAllTools = parseBoolFlag(env.AGY_CUA_ALL_TOOLS) ?? parseBoolFlag(fileCfg.exposeAllTools) ?? false;
  const textOnly = parseBoolFlag(env.AGY_CUA_TEXT_ONLY) ?? parseBoolFlag(fileCfg.textOnly) ?? false;
  const maxTextBytes = clampInt(env.AGY_CUA_MAX_TEXT_BYTES, MIN_MAX_TEXT_BYTES, MAX_MAX_TEXT_BYTES) ?? clampInt(fileCfg.maxTextBytes, MIN_MAX_TEXT_BYTES, MAX_MAX_TEXT_BYTES) ?? DEFAULT_MAX_TEXT_BYTES;
  const collisionCheckMs = clampInt(env.AGY_CUA_COLLISION_CHECK_MS, 0, 1e3) ?? clampInt(fileCfg.collisionCheckMs, 0, 1e3) ?? 120;
  const socketRaw = env.AGY_CUA_SOCKET?.trim() || (typeof fileCfg.socket === "string" ? fileCfg.socket.trim() : "");
  const driverBinRaw = env.AGY_CUA_DRIVER_BIN?.trim() || (typeof fileCfg.driverBin === "string" ? fileCfg.driverBin.trim() : "");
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
    configLoaded
  };
}
function classifyTargetProtection(appName, title, pid) {
  const cleanApp = path2.basename((appName || "").trim());
  const cleanTitle = (title || "").trim();
  if (VAULT_APP_RE.test(cleanApp) || VAULT_TEXT_RE.test(cleanTitle)) {
    return "vault";
  }
  if (SELF_APP_RE.test(cleanApp) || pid !== void 0 && (pid === process.pid || pid === process.ppid)) {
    return "self";
  }
  return "none";
}
var WindowTargetRegistry = class {
  byPid = /* @__PURE__ */ new Map();
  lastUpdatedMs = 0;
  ingestWindows(windows) {
    const now = Date.now();
    for (const item of windows) {
      if (!item || typeof item !== "object") continue;
      const rec = item;
      const pid = typeof rec.pid === "number" ? rec.pid : 0;
      if (pid <= 0) continue;
      const windowId = typeof rec.window_id === "number" ? rec.window_id : void 0;
      const appName = typeof rec.app_name === "string" ? rec.app_name : "";
      const title = typeof rec.title === "string" ? rec.title : "";
      const protection = classifyTargetProtection(appName, title, pid);
      const existing = this.byPid.get(pid);
      const rank = (p) => p === "vault" ? 2 : p === "self" ? 1 : 0;
      if (!existing || rank(protection) >= rank(existing.protection)) {
        this.byPid.set(pid, {
          pid,
          ...windowId !== void 0 ? { windowId } : {},
          appName,
          title,
          protection
        });
      }
    }
    this.lastUpdatedMs = now;
  }
  resolvePid(pid) {
    return this.byPid.get(pid);
  }
  shouldRefreshPid(pid) {
    if (!this.byPid.has(pid)) return true;
    return Date.now() - this.lastUpdatedMs > 2e4;
  }
};
function extractTargetPids(toolName, args) {
  const pids = /* @__PURE__ */ new Set();
  const addPid = (val) => {
    if (typeof val === "number" && Number.isInteger(val) && val > 0) {
      pids.add(val);
    }
  };
  addPid(args.pid);
  if (args.target && typeof args.target === "object" && !Array.isArray(args.target)) {
    addPid(args.target.pid);
  }
  if (toolName === "run_steps" && Array.isArray(args.steps)) {
    for (const step of args.steps) {
      if (!step || typeof step !== "object" || Array.isArray(step)) continue;
      const stepObj = step;
      addPid(stepObj.pid);
      for (const nestedKey of ["arguments", "args"]) {
        const sub = stepObj[nestedKey];
        if (sub && typeof sub === "object" && !Array.isArray(sub)) {
          addPid(sub.pid);
        }
      }
      for (const [k, v] of Object.entries(stepObj)) {
        if (k !== "arguments" && k !== "args" && k !== "expect" && k !== "wait_for" && v && typeof v === "object" && !Array.isArray(v)) {
          addPid(v.pid);
        }
      }
    }
  }
  return [...pids];
}
function stripToolSummaryValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => stripToolSummaryValue(item));
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  const src = value;
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    if (k === "toolSummary") continue;
    out[k] = stripToolSummaryValue(v);
  }
  return out;
}
var TARGET_STRING_KEYS = [
  "app",
  "window",
  "title",
  "bundle_id",
  "path",
  "launch_path",
  "aumid"
];
function checkStringTargetProtection(toolName, args) {
  const candidates = [];
  const collectKeys = (obj) => {
    for (const key of TARGET_STRING_KEYS) {
      const val = obj[key];
      if (typeof val === "string" && val.trim()) {
        candidates.push(val.trim());
      }
    }
  };
  collectKeys(args);
  if (args.target && typeof args.target === "object" && !Array.isArray(args.target)) {
    collectKeys(args.target);
  }
  if (typeof args.script === "string" && args.script.trim()) {
    candidates.push(args.script);
  }
  for (const text of candidates) {
    if (VAULT_TEXT_RE.test(text)) {
      return {
        code: "policy_vault_protected",
        error: "Access to password managers and Windows UAC/Credential prompts is strictly blocked by agy-cua-desktop policy to protect sensitive credentials."
      };
    }
    if (!READ_ONLY_DESKTOP_TOOLS.has(toolName) && SELF_NAME_TEXT_RE.test(text)) {
      return {
        code: "policy_self_target_blocked",
        error: "Self-targeting Antigravity or Cua Driver processes with mutating/input actions is blocked by agy-cua-desktop policy."
      };
    }
  }
  return null;
}
function checkPidProtection(toolName, args, registry) {
  if (!registry) return null;
  const pids = extractTargetPids(toolName, args);
  for (const pid of pids) {
    const info = registry.resolvePid(pid);
    if (!info) continue;
    if (info.protection === "vault") {
      return {
        code: "policy_vault_protected",
        error: `Target PID ${pid} (${info.appName || info.title}) is a protected password vault or security prompt; read and input access are blocked.`
      };
    }
    if (info.protection === "self" && (!READ_ONLY_DESKTOP_TOOLS.has(toolName) || BROWSER_TOOL_NAMES.has(toolName))) {
      if (toolName !== "page" && toolName !== "get_browser_state") {
        return {
          code: "policy_self_target_blocked",
          error: `Target PID ${pid} (${info.appName || "Antigravity"}) is self-protected; mutating/input/termination calls are blocked.`
        };
      }
    }
  }
  return null;
}
function checkStepForegroundRules(toolName, args, policy) {
  if (HARD_BLOCKED_TOOLS.has(toolName)) {
    return {
      usesForeground: false,
      blocked: {
        code: "policy_blocked_tool",
        error: `Tool '${toolName}' is blocked by agy-cua-desktop policy. Use Antigravity built-in shell/tools instead.`
      }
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
          error: "Tool 'bring_to_front' permanently steals window focus and is blocked in 'smart' and 'strict-background' modes. Use background actions or `run_steps` with `foreground_fallback: true`."
        }
      };
    }
  }
  const deliveryMode = typeof args.delivery_mode === "string" ? args.delivery_mode.trim().toLowerCase() : "";
  if (deliveryMode === "foreground") {
    usesForeground = true;
    if (policy.policyMode === "strict-background") {
      return {
        usesForeground: true,
        blocked: {
          code: "policy_foreground_blocked",
          error: "delivery_mode='foreground' is blocked in 'strict-background' mode. Keep background delivery or switch policyMode to 'smart' in ~/.gemini/config/agy-cua-desktop.json."
        }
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
          error: "foreground_fallback=true is blocked in 'strict-background' mode. Keep background delivery or switch policyMode to 'smart'."
        }
      };
    }
  }
  if (!READ_ONLY_SCREEN_TOOLS.has(toolName)) {
    const scope = typeof args.scope === "string" ? args.scope.trim().toLowerCase() : "";
    if (scope === "desktop") {
      usesForeground = true;
      if (policy.policyMode === "strict-background") {
        return {
          usesForeground: true,
          blocked: {
            code: "policy_desktop_scope_blocked",
            error: "scope='desktop' forces foreground input and is blocked in 'strict-background' mode. Target a window via target: { kind: 'window', pid, window_id }."
          }
        };
      }
    }
    const target = args.target;
    if (target && typeof target === "object" && !Array.isArray(target)) {
      const kind = target.kind;
      if (typeof kind === "string" && kind.trim().toLowerCase() === "desktop") {
        usesForeground = true;
        if (policy.policyMode === "strict-background") {
          return {
            usesForeground: true,
            blocked: {
              code: "policy_desktop_scope_blocked",
              error: "target.kind='desktop' forces foreground input and is blocked in 'strict-background' mode."
            }
          };
        }
      }
    }
  }
  return { usesForeground };
}
function extractStepEntries(stepObj) {
  const entries = [];
  if (typeof stepObj.tool === "string" || typeof stepObj.name === "string") {
    const stepTool = typeof stepObj.tool === "string" && stepObj.tool || typeof stepObj.name === "string" && stepObj.name || "click";
    const nested = stepObj.arguments && typeof stepObj.arguments === "object" && !Array.isArray(stepObj.arguments) ? stepObj.arguments : stepObj.args && typeof stepObj.args === "object" && !Array.isArray(stepObj.args) ? stepObj.args : stepObj;
    entries.push({ stepTool, stepArgs: nested });
    return entries;
  }
  for (const [k, v] of Object.entries(stepObj)) {
    if (k === "wait_for" || k === "expect" || k === "timeout_ms") continue;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      entries.push({ stepTool: k, stepArgs: v });
    }
  }
  if (entries.length === 0) {
    entries.push({ stepTool: "click", stepArgs: stepObj });
  }
  return entries;
}
function sanitizeAndValidateCall(toolName, rawArgs, policy, registry) {
  if (rawArgs !== void 0 && rawArgs !== null && (typeof rawArgs !== "object" || Array.isArray(rawArgs))) {
    return {
      ok: false,
      code: "invalid_arguments",
      error: "Tool arguments must be a JSON object."
    };
  }
  const sanitized = stripToolSummaryValue(rawArgs ?? {});
  if (HARD_BLOCKED_TOOLS.has(toolName)) {
    return {
      ok: false,
      code: "policy_blocked_tool",
      error: `Tool '${toolName}' is unconditionally blocked by agy-cua-desktop policy.`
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
      const stepObj = step;
      for (const { stepTool, stepArgs } of extractStepEntries(stepObj)) {
        const sStrErr = checkStringTargetProtection(stepTool, stepArgs);
        if (sStrErr) {
          return {
            ok: false,
            code: sStrErr.code,
            error: `run_steps.steps[${i}]: ${sStrErr.error}`
          };
        }
        const sPidErr = checkPidProtection(stepTool, stepArgs, registry);
        if (sPidErr) {
          return {
            ok: false,
            code: sPidErr.code,
            error: `run_steps.steps[${i}]: ${sPidErr.error}`
          };
        }
        const sFg = checkStepForegroundRules(stepTool, stepArgs, policy);
        if (sFg.blocked) {
          return {
            ok: false,
            code: sFg.blocked.code,
            error: `run_steps.steps[${i}]: ${sFg.blocked.error}`
          };
        }
        if (sFg.usesForeground) {
          requiresCollisionCheck = true;
        }
      }
    }
  }
  const targetPids = extractTargetPids(toolName, sanitized);
  const firstResolved = targetPids.length > 0 ? registry?.resolvePid(targetPids[0]) : void 0;
  return {
    ok: true,
    sanitizedArgs: sanitized,
    requiresCollisionCheck,
    targetPids,
    resolvedTargetLabel: firstResolved?.appName || firstResolved?.title || void 0
  };
}
function maskPasswordValues(text) {
  let masked = text.split("\n").map((line) => {
    if (/\bpassword\b/i.test(line) && /value="[^"]*"/i.test(line)) {
      return line.replace(/value="[^"]*"/gi, 'value="[REDACTED_PASSWORD]"');
    }
    return line;
  }).join("\n");
  masked = masked.replace(
    /(\{[^{}]*"is_password"\s*:\s*true[^{}]*?"value"\s*:\s*)"(?:[^"\\]|\\.)*"/gi,
    '$1"[REDACTED_PASSWORD]"'
  );
  masked = masked.replace(
    /(\{[^{}]*"value"\s*:\s*)"(?:[^"\\]|\\.)*"([^{}]*"is_password"\s*:\s*true)/gi,
    '$1"[REDACTED_PASSWORD]"$2'
  );
  return masked;
}
function sliceUtf8Head(buf, maxBytes) {
  if (maxBytes <= 0) return "";
  if (buf.length <= maxBytes) return buf.toString("utf8");
  let end = maxBytes;
  while (end > 0 && (buf[end] & 192) === 128) {
    end--;
  }
  if (end > 0) {
    const lead = buf[end - 1];
    let seqLen = 1;
    if ((lead & 224) === 192) seqLen = 2;
    else if ((lead & 240) === 224) seqLen = 3;
    else if ((lead & 248) === 240) seqLen = 4;
    if (end - 1 + seqLen > maxBytes) {
      end--;
    }
  }
  return buf.subarray(0, end).toString("utf8");
}
function sliceUtf8Tail(buf, maxBytes) {
  if (maxBytes <= 0) return "";
  if (buf.length <= maxBytes) return buf.toString("utf8");
  let start = buf.length - maxBytes;
  while (start < buf.length && (buf[start] & 192) === 128) {
    start++;
  }
  return buf.subarray(start).toString("utf8");
}
function truncateUtf8Middle(text, maxBytes) {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  const markerReserve = 240;
  const usable = Math.max(512, maxBytes - markerReserve);
  const headBudget = Math.min(20480, Math.floor(usable * 0.8));
  const tailBudget = Math.max(256, Math.min(4096, usable - headBudget));
  const head = sliceUtf8Head(buf, headBudget);
  const tail = sliceUtf8Tail(buf, tailBudget);
  const omittedBytes = Math.max(
    0,
    buf.length - Buffer.byteLength(head, "utf8") - Buffer.byteLength(tail, "utf8")
  );
  return `${head}

[... truncated ${omittedBytes} bytes by agy-cua-desktop (total ${buf.length} bytes > ${maxBytes} byte cap); pass include_screenshot:false or target narrower elements/subtrees ...]

${tail}`;
}
function boundToolResult(result, policy) {
  const content = [];
  for (const block of result.content || []) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "image") {
      if (policy.textOnly) {
        content.push({
          type: "text",
          text: "[image omitted by agy-cua-desktop textOnly policy]"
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
        text: truncateUtf8Middle(sanitizedText, policy.maxTextBytes)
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
        if (el && typeof el === "object" && el.is_password === true) {
          return {
            ...el,
            value: "[REDACTED_PASSWORD]"
          };
        }
        return el;
      })
    };
  }
  return {
    ...result,
    ...structuredContent !== void 0 ? { structuredContent } : {},
    content
  };
}
function appendAuditLog(entry, env = process.env) {
  try {
    const auditPath = resolveAuditLogPath(env);
    fs2.mkdirSync(path2.dirname(auditPath), { recursive: true });
    try {
      const st = fs2.statSync(auditPath);
      if (st.size > AUDIT_MAX_BYTES) {
        const fd = fs2.openSync(auditPath, "r");
        try {
          const readLen = Math.min(st.size, AUDIT_KEEP_BYTES);
          const buf = Buffer.alloc(readLen);
          fs2.readSync(fd, buf, 0, readLen, st.size - readLen);
          let tail = buf.toString("utf8");
          const firstNl = tail.indexOf("\n");
          if (firstNl !== -1) {
            tail = tail.slice(firstNl + 1);
          }
          fs2.writeFileSync(auditPath, tail, "utf8");
        } finally {
          fs2.closeSync(fd);
        }
      }
    } catch {
    }
    const line = `${JSON.stringify({
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      ...entry
    })}
`;
    fs2.appendFileSync(auditPath, line, "utf8");
  } catch {
  }
}

// src/doctor.ts
function detectHooksInstalled() {
  try {
    const dir = path3.dirname(fileURLToPath(import.meta.url));
    const candidates = [
      path3.resolve(dir, "..", "hooks.json"),
      path3.resolve(dir, "hooks.json"),
      process.env.PLUGIN_ROOT ? path3.join(process.env.PLUGIN_ROOT, "hooks.json") : ""
    ].filter(Boolean);
    return candidates.some((p) => fs3.existsSync(p));
  } catch {
    return false;
  }
}
async function runDesktopDoctor(policy, platform = process.platform) {
  const binInfo = locateCuaDriver(policy.driverBin, process.env, platform);
  const rawRuntime = binInfo.found && binInfo.path ? await probeDriverRuntime(binInfo.path, platform) : null;
  const runtime = rawRuntime ? {
    ...rawRuntime,
    detectedDaemonSocket: parseDaemonSocketFromStatus(rawRuntime.daemonStatus)
  } : null;
  const hooksActive = detectHooksInstalled();
  const auditLogPath = resolveAuditLogPath();
  const nextSteps = [];
  if (!binInfo.found) {
    if (platform === "win32") {
      nextSteps.push(
        "Install Cua Driver on Windows PowerShell: irm https://cua.ai/driver/install.ps1 | iex"
      );
      nextSteps.push(
        "Enable Windows background autostart: cua-driver autostart enable ; cua-driver autostart kick"
      );
    } else if (platform === "darwin") {
      nextSteps.push(
        'Install Cua Driver on macOS: /bin/bash -c "$(curl -fsSL https://cua.ai/driver/install.sh)"'
      );
      nextSteps.push("Grant Accessibility & Screen Recording: cua-driver permissions grant");
    } else {
      nextSteps.push(
        'Install Cua Driver on Linux: /bin/bash -c "$(curl -fsSL https://cua.ai/driver/install.sh)"'
      );
      nextSteps.push("Start daemon inside X11/XWayland desktop session: cua-driver serve");
    }
  } else {
    if (platform === "win32" && runtime?.autostartStatus && /not|disabled|stopped|missing/i.test(runtime.autostartStatus)) {
      nextSteps.push(
        "Windows autostart does not look active yet. Recommended: cua-driver autostart enable ; cua-driver autostart kick"
      );
    }
    if (platform === "darwin" && runtime?.permissionsStatus && /denied|missing|not granted|false/i.test(runtime.permissionsStatus)) {
      nextSteps.push(
        "Grant macOS Accessibility & Screen Recording permissions: cua-driver permissions grant"
      );
    }
  }
  nextSteps.push(
    "If you use Antigravity Desktop Turbo mode, zero manual Tool permissions setup is required: built-in PreToolUse hook + Bridge policy handle force_ask confirmations and self/vault protection automatically."
  );
  const summary = binInfo.found ? `Cua Driver ready (${binInfo.version || "unknown version"}) at ${binInfo.path}. policyMode=${policy.policyMode}, hooks=${hooksActive}, maxTextBytes=${policy.maxTextBytes}.` : "Cua Driver binary was NOT found on this machine. Run the install command in nextSteps.";
  return {
    ok: binInfo.found,
    summary,
    report: {
      platform,
      nodeVersion: process.version,
      driver: binInfo,
      runtime,
      policy: {
        policyMode: policy.policyMode,
        allowForeground: policy.allowForeground,
        enableBrowserTools: policy.enableBrowserTools,
        exposeAllTools: policy.exposeAllTools,
        textOnly: policy.textOnly,
        maxTextBytes: policy.maxTextBytes,
        collisionCheckMs: policy.collisionCheckMs,
        socket: policy.socket,
        configPath: policy.configPath,
        configLoaded: policy.configLoaded,
        auditLogPath,
        hooksActive
      },
      turboPosture: "Turbo-ready: PreToolUse hook enforces force_ask on kill_app & irreversible financial/destructive labels, while MCP bridge enforces self/vault isolation, password redaction, cursor-collision guard, and audit logging.",
      antigravityDesktopPermissions: {
        allow: ["mcp(agy-cua-desktop_cua/*)"],
        ask: ["mcp(agy-cua-desktop_cua/kill_app)"],
        deny: [
          "mcp(agy-cua-desktop_cua/shell_execute)",
          "mcp(agy-cua-desktop_cua/install_extension)"
        ],
        whereToSet: "Optional if NOT using Turbo mode: Antigravity Desktop -> Settings -> General -> Permissions -> Advanced -> Tool permissions"
      },
      nextSteps
    }
  };
}

// src/fast-context.ts
import { execFile as execFile2 } from "node:child_process";
import { promisify as promisify2 } from "node:util";
var execFileAsync2 = promisify2(execFile2);
function encodePowerShellScript(script) {
  return Buffer.from(script, "utf16le").toString("base64");
}
function buildWindowsProbeScript(includeOffice) {
  return `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$explorers = @()
try {
  $shell = New-Object -ComObject Shell.Application
  foreach ($w in $shell.Windows()) {
    try {
      $fullName = [string]$w.FullName
      if ($fullName -and ($fullName -notmatch 'explorer\\.exe$')) { continue }
      $doc = $w.Document
      if ($null -eq $doc -or $null -eq $doc.Folder) { continue }
      $folderPath = [string]$doc.Folder.Self.Path
      if (-not $folderPath) { continue }
      $sel = @()
      foreach ($item in ($doc.SelectedItems() | Select-Object -First 50)) {
        if ($item.Path) { $sel += [string]$item.Path }
      }
      $explorers += [PSCustomObject]@{
        title = [string]$w.LocationName
        path = $folderPath
        selectedItems = @($sel)
      }
    } catch {}
  }
} catch {}

$officeDocs = @()
${includeOffice ? `
try {
  $excel = [Runtime.InteropServices.Marshal]::GetActiveObject('Excel.Application')
  if ($excel) {
    $sheetName = $null
    try { $sheetName = [string]$excel.ActiveSheet.Name } catch {}
    foreach ($wb in $excel.Workbooks) {
      $officeDocs += [PSCustomObject]@{
        app = 'Excel'
        name = [string]$wb.Name
        fullName = [string]$wb.FullName
        activeSheet = $sheetName
      }
    }
  }
} catch {}

try {
  $word = [Runtime.InteropServices.Marshal]::GetActiveObject('Word.Application')
  if ($word) {
    foreach ($d in $word.Documents) {
      $officeDocs += [PSCustomObject]@{
        app = 'Word'
        name = [string]$d.Name
        fullName = [string]$d.FullName
      }
    }
  }
} catch {}

try {
  $ppt = [Runtime.InteropServices.Marshal]::GetActiveObject('PowerPoint.Application')
  if ($ppt) {
    foreach ($p in $ppt.Presentations) {
      $officeDocs += [PSCustomObject]@{
        app = 'PowerPoint'
        name = [string]$p.Name
        fullName = [string]$p.FullName
      }
    }
  }
} catch {}
` : ""}

$clipMeta = $null
try {
  Add-Type -AssemblyName System.Windows.Forms
  $hasText = [bool][System.Windows.Forms.Clipboard]::ContainsText()
  $hasImg = [bool][System.Windows.Forms.Clipboard]::ContainsImage()
  $hasFiles = [bool][System.Windows.Forms.Clipboard]::ContainsFileDropList()
  $dropPaths = @()
  if ($hasFiles) {
    foreach ($fp in ([System.Windows.Forms.Clipboard]::GetFileDropList() | Select-Object -First 30)) {
      $dropPaths += [string]$fp
    }
  }
  $clipMeta = [PSCustomObject]@{
    hasText = $hasText
    hasImage = $hasImg
    hasFileDrop = $hasFiles
    fileDropPaths = @($dropPaths)
  }
} catch {}

[PSCustomObject]@{
  explorerWindows = @($explorers)
  officeDocuments = @($officeDocs)
  clipboardMeta = $clipMeta
} | ConvertTo-Json -Depth 5 -Compress
`;
}
function summarizeWindows(windowsFromDriver) {
  const summaries = [];
  for (const item of windowsFromDriver) {
    if (!item || typeof item !== "object") continue;
    const rec = item;
    const pid = typeof rec.pid === "number" ? rec.pid : 0;
    const windowId = typeof rec.window_id === "number" ? rec.window_id : void 0;
    const appName = typeof rec.app_name === "string" ? rec.app_name : "";
    const title = typeof rec.title === "string" ? rec.title : "";
    const isOnScreen = typeof rec.is_on_screen === "boolean" ? rec.is_on_screen : void 0;
    const minimized = typeof rec.minimized === "boolean" ? rec.minimized : void 0;
    if (!pid && !appName && !title) continue;
    summaries.push({
      pid,
      ...windowId !== void 0 ? { window_id: windowId } : {},
      app_name: appName,
      title,
      ...isOnScreen !== void 0 ? { is_on_screen: isOnScreen } : {},
      ...minimized !== void 0 ? { minimized } : {},
      protection: classifyTargetProtection(appName, title)
    });
  }
  return summaries;
}
async function collectDesktopFastContext(options) {
  const startedAt = Date.now();
  const platform = options.platform ?? process.platform;
  const includeOffice = options.includeOffice !== false;
  const windows = summarizeWindows(options.windowsFromDriver ?? []);
  if (platform !== "win32") {
    return {
      platform,
      elapsedMs: Date.now() - startedAt,
      driverConnected: Boolean(options.driverConnected),
      windows,
      explorerWindows: [],
      officeDocuments: [],
      clipboardMeta: null,
      note: "COM Explorer/Office introspection is Windows-only; on macOS/Linux use list_windows + get_window_state(include_screenshot:false) or shell/osascript."
    };
  }
  let explorerWindows = [];
  let officeDocuments = [];
  let clipboardMeta = null;
  let note;
  try {
    const encoded = encodePowerShellScript(buildWindowsProbeScript(includeOffice));
    const { stdout } = await execFileAsync2(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Sta",
        "-WindowStyle",
        "Hidden",
        "-EncodedCommand",
        encoded
      ],
      {
        timeout: 4e3,
        encoding: "utf8",
        windowsHide: true,
        maxBuffer: 1024 * 1024
      }
    );
    const raw = String(stdout || "").trim();
    if (raw) {
      const parsed = JSON.parse(raw);
      explorerWindows = Array.isArray(parsed.explorerWindows) ? parsed.explorerWindows : [];
      officeDocuments = Array.isArray(parsed.officeDocuments) ? parsed.officeDocuments : [];
      clipboardMeta = parsed.clipboardMeta ?? null;
    }
  } catch (err) {
    note = `Windows COM fast probe returned partial data: ${err instanceof Error ? err.message : String(err)}`;
  }
  return {
    platform,
    elapsedMs: Date.now() - startedAt,
    driverConnected: Boolean(options.driverConnected),
    windows,
    explorerWindows,
    officeDocuments,
    clipboardMeta,
    ...note ? { note } : {}
  };
}

// src/upstream-client.ts
import { spawn } from "node:child_process";

// src/version.ts
var PLUGIN_VERSION = "0.2.0";

// src/upstream-client.ts
var MAX_UPSTREAM_FRAME_BYTES = 64 * 1024 * 1024;
var INIT_TIMEOUT_MS = 12e3;
var LIST_TOOLS_TIMEOUT_MS = 15e3;
var DEFAULT_CALL_TIMEOUT_MS = 24e4;
var UpstreamCuaClient = class {
  getPolicy;
  onToolsListChanged;
  child = null;
  connectPromise = null;
  initialized = false;
  nextId = 1;
  pending = /* @__PURE__ */ new Map();
  cachedTools = null;
  wasEverOffline = false;
  closed = false;
  activeBinPath = null;
  lastStderrLines = [];
  constructor(options) {
    this.getPolicy = options.getPolicy;
    this.onToolsListChanged = options.onToolsListChanged;
  }
  getActiveBinaryPath() {
    return this.activeBinPath;
  }
  isConnected() {
    return Boolean(this.child && this.initialized && !this.child.killed);
  }
  async ensureConnected() {
    if (this.closed) return false;
    if (this.isConnected()) return true;
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = this.connectInternal().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }
  async connectInternal() {
    const policy = this.getPolicy();
    const binInfo = locateCuaDriver(policy.driverBin);
    if (!binInfo.found || !binInfo.path) {
      this.wasEverOffline = true;
      this.activeBinPath = null;
      return false;
    }
    const args = ["mcp"];
    const effectiveSocket = policy.socket || (process.env.AGY_CUA_DIRECT === "1" ? null : await detectRunningDaemonSocket(binInfo.path));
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
      env: { ...process.env }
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
            version: PLUGIN_VERSION
          }
        },
        INIT_TIMEOUT_MS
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
  attachChildListeners(child) {
    let buffer = Buffer.alloc(0);
    const handleFrame = (rawJson) => {
      let msg;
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
    const drain = () => {
      while (buffer.length > 0) {
        let offset = 0;
        while (offset < buffer.length && (buffer[offset] === 10 || buffer[offset] === 13)) {
          offset++;
        }
        if (offset > 0) {
          buffer = buffer.subarray(offset);
          if (buffer.length === 0) break;
        }
        const headerProbe = buffer.subarray(0, 16).toString("latin1").toLowerCase();
        if (headerProbe.startsWith("content-length:") || headerProbe.startsWith("content-type:")) {
          const headerScan = buffer.subarray(0, Math.min(buffer.length, 16384)).toString("latin1");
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
          if (!Number.isSafeInteger(contentLength) || contentLength < 0 || contentLength > MAX_UPSTREAM_FRAME_BYTES) {
            buffer = Buffer.alloc(0);
            break;
          }
          const bodyStart = sepIdx + sepLen;
          if (buffer.length < bodyStart + contentLength) break;
          const bodyText = buffer.subarray(bodyStart, bodyStart + contentLength).toString("utf8");
          buffer = buffer.subarray(bodyStart + contentLength);
          handleFrame(bodyText);
          continue;
        }
        const nlIdx = buffer.indexOf(10);
        if (nlIdx === -1) break;
        const line = buffer.subarray(0, nlIdx).toString("utf8").trim();
        buffer = buffer.subarray(nlIdx + 1);
        if (line.length > 0) {
          handleFrame(line);
        }
      }
    };
    child.stdout.on("data", (chunk) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      buffer = buffer.length === 0 ? buf : Buffer.concat([buffer, buf]);
      drain();
    });
    child.stderr.on("data", (chunk) => {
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
    const onTermination = (reason) => {
      if (this.child !== child) return;
      this.child = null;
      this.initialized = false;
      this.cachedTools = null;
      const tail = this.lastStderrLines.length > 0 ? ` (stderr: ${this.lastStderrLines.slice(-4).join(" | ")})` : "";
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
  handleParsedMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    const obj = msg;
    if (obj.id !== void 0 && obj.id !== null && typeof obj.id === "number") {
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
  sendNotification(method, params) {
    if (!this.child || !this.child.stdin.writable) return;
    const payload = {
      jsonrpc: "2.0",
      method,
      ...params !== void 0 ? { params } : {}
    };
    this.child.stdin.write(`${JSON.stringify(payload)}
`, "utf8");
  }
  sendRequest(method, params, timeoutMs) {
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
        params
      };
      try {
        this.child.stdin.write(`${JSON.stringify(payload)}
`, "utf8");
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }
  async listTools(forceRefresh = false) {
    const ok = await this.ensureConnected();
    if (!ok) return null;
    if (this.cachedTools && !forceRefresh) {
      return this.cachedTools;
    }
    const res = await this.sendRequest(
      "tools/list",
      {},
      LIST_TOOLS_TIMEOUT_MS
    );
    const tools = Array.isArray(res?.tools) ? res.tools : [];
    this.cachedTools = tools;
    return tools;
  }
  async callTool(name, args, timeoutMs = DEFAULT_CALL_TIMEOUT_MS) {
    const ok = await this.ensureConnected();
    if (!ok) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: 'cua-driver binary not found on this machine. Run `desktop_doctor` or install it:\n- Windows: `irm https://cua.ai/driver/install.ps1 | iex`\n- macOS/Linux: `/bin/bash -c "$(curl -fsSL https://cua.ai/driver/install.sh)"`'
          }
        ]
      };
    }
    const raw = await this.sendRequest(
      "tools/call",
      { name, arguments: args },
      timeoutMs
    );
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.content)) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Invalid response payload returned from upstream cua-driver for tool '${name}'.`
          }
        ]
      };
    }
    return raw;
  }
  teardownChild() {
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
      }
      try {
        if (!child.killed) child.kill();
      } catch {
      }
    }
  }
  resetConnection() {
    this.teardownChild();
  }
  close() {
    this.closed = true;
    this.teardownChild();
  }
};

// src/mcp-server.ts
var execFileAsync3 = promisify3(execFile3);
var SERVER_NAME = "agy-cua-desktop-cua";
var SERVER_VERSION = PLUGIN_VERSION;
var MAX_FRAME_BYTES = 64 * 1024 * 1024;
var SUPPORTED_PROTOCOLS = /* @__PURE__ */ new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05"
]);
var DEFAULT_PROTOCOL = "2025-03-26";
function writeFrame(payload, useContentLength) {
  const json = JSON.stringify(payload);
  if (useContentLength) {
    const body = Buffer.from(json, "utf8");
    const header = Buffer.from(`Content-Length: ${body.length}\r
\r
`, "ascii");
    process.stdout.write(Buffer.concat([header, body]));
  } else {
    process.stdout.write(`${json}
`, "utf8");
  }
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function extractCursorPosition(res) {
  const sc = res.structuredContent;
  if (sc && typeof sc.x === "number" && typeof sc.y === "number") {
    return { x: sc.x, y: sc.y };
  }
  const firstText = res.content.find(
    (b) => b?.type === "text" && typeof b.text === "string"
  )?.text;
  if (!firstText) return null;
  try {
    const parsed = JSON.parse(firstText);
    if (typeof parsed.x === "number" && typeof parsed.y === "number") {
      return { x: parsed.x, y: parsed.y };
    }
  } catch {
    const m = /x\s*[:=]\s*(-?\d+(?:\.\d+)?)[\s,;]+y\s*[:=]\s*(-?\d+(?:\.\d+)?)/i.exec(
      firstText
    );
    if (m) {
      return { x: Number(m[1]), y: Number(m[2]) };
    }
  }
  return null;
}
async function waitIfUserCursorActive(upstream, policy) {
  if (policy.collisionCheckMs <= 0 || !upstream.isConnected()) {
    return { ok: true };
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const p1Res = await upstream.callTool("get_cursor_position", {}, 3e3);
      const p1 = extractCursorPosition(p1Res);
      if (!p1) return { ok: true };
      await sleep(policy.collisionCheckMs);
      const p2Res = await upstream.callTool("get_cursor_position", {}, 3e3);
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
    error: "User's physical mouse cursor is actively moving; deferred foreground escalation to prevent input collision. Retry once the user stops moving the mouse, or keep background-only delivery."
  };
}
function extractWindowsArray(res) {
  const sc = res.structuredContent;
  if (sc && Array.isArray(sc.windows)) {
    return sc.windows;
  }
  const firstText = res.content.find(
    (b) => b?.type === "text" && typeof b.text === "string"
  )?.text;
  if (firstText) {
    try {
      const parsed = JSON.parse(firstText);
      if (Array.isArray(parsed.windows)) return parsed.windows;
    } catch {
    }
  }
  return [];
}
async function handleDoctorCall() {
  const policy = loadPolicyConfig();
  const res = await runDesktopDoctor(policy);
  return {
    content: [
      {
        type: "text",
        text: `${res.summary}

${JSON.stringify(res.report, null, 2)}`
      }
    ]
  };
}
async function handleFastContextCall(rawArgs, upstream, registry) {
  const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
  const includeOffice = args.include_office !== false;
  let windowsFromDriver = [];
  let driverConnected = false;
  try {
    driverConnected = await upstream.ensureConnected();
    if (driverConnected) {
      const lwRes = await upstream.callTool(
        "list_windows",
        { on_screen_only: true },
        5e3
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
    windowsFromDriver
  });
  const policy = loadPolicyConfig();
  return boundToolResult(
    {
      content: [
        {
          type: "text",
          text: JSON.stringify(fastRes, null, 2)
        }
      ],
      structuredContent: fastRes
    },
    policy
  );
}
async function handlePanicStopCall(upstream, policy) {
  const binInfo = locateCuaDriver(policy.driverBin);
  let revokeOutput = "driver not found";
  let revoked = false;
  if (binInfo.found && binInfo.path) {
    try {
      const useNode = isNodeScriptBinary(binInfo.path);
      const cmd = useNode ? process.execPath : binInfo.path;
      const args = useNode ? [binInfo.path, "revoke", "--all"] : ["revoke", "--all"];
      const { stdout, stderr } = await execFileAsync3(cmd, args, {
        timeout: 3e3,
        encoding: "utf8",
        windowsHide: true
      });
      revokeOutput = `${stdout || ""}
${stderr || ""}`.trim() || "ok";
      revoked = true;
    } catch (err) {
      revokeOutput = err instanceof Error ? err.message : String(err);
    }
  }
  upstream.resetConnection();
  appendAuditLog({
    tool: "desktop_panic_stop",
    decision: "panic",
    code: revoked ? "revoked_all" : "reset_only"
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
            message: "All active Cua Driver sessions and cursor overlays have been halted/reset."
          },
          null,
          2
        )
      }
    ]
  };
}
async function executeCuratedToolCall(name, rawArgs, upstream, registry) {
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
            error: `Tool '${name}' is hidden by agy-cua-desktop curation policy. Check policyMode or enableBrowserTools in ~/.gemini/config/agy-cua-desktop.json.`
          })
        }
      ]
    };
  }
  const prelimObj = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
  const candidatePids = extractTargetPids(name, prelimObj);
  if (candidatePids.some((pid) => registry.shouldRefreshPid(pid)) && name !== "list_windows") {
    try {
      if (await upstream.ensureConnected()) {
        const lwRes = await upstream.callTool("list_windows", {}, 4e3);
        const wins = extractWindowsArray(lwRes);
        if (wins.length > 0) registry.ingestWindows(wins);
      }
    } catch {
    }
  }
  const check = sanitizeAndValidateCall(name, rawArgs, policy, registry);
  if (!check.ok) {
    appendAuditLog({
      tool: name,
      decision: "deny",
      code: check.code,
      pids: candidatePids
    });
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            ok: false,
            code: check.code,
            error: check.error
          })
        }
      ]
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
        target: check.resolvedTargetLabel
      });
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: false,
              code: collision.code,
              error: collision.error
            })
          }
        ]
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
        elapsedMs: Date.now() - startedAt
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
      elapsedMs: Date.now() - startedAt
    });
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `cua-driver call '${name}' failed: ${err instanceof Error ? err.message : String(err)}`
        }
      ]
    };
  }
}
async function runCliMode(argv) {
  const cmd = argv[0] || "help";
  const registry = new WindowTargetRegistry();
  const upstream = new UpstreamCuaClient({
    getPolicy: () => loadPolicyConfig()
  });
  try {
    if (cmd === "doctor") {
      const policy = loadPolicyConfig();
      const res = await runDesktopDoctor(policy);
      process.stdout.write(`${JSON.stringify(res, null, 2)}
`);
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
        eager: curated.filter((t) => EAGER_TOOL_NAMES.has(t.name)).map((t) => ({ name: t.name, descLen: t.description.length })),
        lazy: curated.filter((t) => !EAGER_TOOL_NAMES.has(t.name)).map((t) => t.name)
      };
      process.stdout.write(`${JSON.stringify(summary, null, 2)}
`);
      return 0;
    }
    if (cmd === "call") {
      const toolName = argv[1];
      if (!toolName) {
        process.stderr.write(
          "Usage: agy-cua-desktop-mcp --cli call <toolName> [<jsonArgs>]\n"
        );
        return 1;
      }
      let parsedArgs = {};
      if (argv[2] !== void 0) {
        try {
          parsedArgs = JSON.parse(argv[2]);
        } catch (err) {
          process.stderr.write(
            `Invalid JSON arguments: ${err instanceof Error ? err.message : String(err)}
`
          );
          return 1;
        }
      }
      const res = await executeCuratedToolCall(
        toolName,
        parsedArgs,
        upstream,
        registry
      );
      process.stdout.write(`${JSON.stringify(res, null, 2)}
`);
      return res.isError ? 1 : 0;
    }
    process.stdout.write(
      [
        "agy-cua-desktop MCP Bridge CLI",
        "Commands:",
        "  --cli doctor [--strict]            Check cua-driver, hooks & policy setup",
        "  --cli list-tools                   Show curated eager & lazy tools",
        "  --cli call <tool> [<jsonArgs>]     Invoke a tool through policy guardrails"
      ].join("\n") + "\n"
    );
    return cmd === "help" || cmd === "--help" || cmd === "-h" ? 0 : 1;
  } finally {
    upstream.close();
  }
}
function startMcpServer() {
  let lastClientUseContentLength = false;
  let inFlight = 0;
  let stdinEnded = false;
  let flushing = false;
  let buffer = Buffer.alloc(0);
  const registry = new WindowTargetRegistry();
  const upstream = new UpstreamCuaClient({
    getPolicy: () => loadPolicyConfig(),
    onToolsListChanged: () => {
      if (flushing || stdinEnded) return;
      try {
        writeFrame(
          {
            jsonrpc: "2.0",
            method: "notifications/tools/list_changed"
          },
          lastClientUseContentLength
        );
      } catch {
      }
    }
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
  process.stdout.on("error", (err) => {
    if (flushing || err.code === "EPIPE" || err.code === "EOF" || err.code === "ECONNRESET" || err.code === "ERR_STREAM_DESTROYED" || err.code === "ERR_STREAM_WRITE_AFTER_END") {
      exitImmediately();
    }
  });
  process.on("SIGINT", exitImmediately);
  process.on("SIGTERM", exitImmediately);
  if (process.platform === "win32") {
    process.on("SIGBREAK", exitImmediately);
  }
  const handleRequest = async (req) => {
    const id = req.id;
    const isNotification = id === void 0;
    if (!req || typeof req !== "object" || typeof req.method !== "string") {
      if (isNotification) return null;
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        error: { code: -32600, message: "Invalid Request" }
      };
    }
    const method = req.method;
    const params = req.params ?? {};
    if (method === "notifications/initialized" || method.startsWith("notifications/")) {
      return null;
    }
    if (method === "initialize") {
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = SUPPORTED_PROTOCOLS.has(requested) ? requested : DEFAULT_PROTOCOL;
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        result: {
          protocolVersion,
          capabilities: {
            tools: { listChanged: true }
          },
          serverInfo: {
            name: SERVER_NAME,
            version: SERVER_VERSION
          },
          instructions: "Script-first, background-first desktop automation bridge powered by Cua Driver. Call desktop_fast_context before screenshots; prefer headless run_script / run_steps / get_window_state(include_screenshot:false, since:'latest'); keep foreground_fallback:true only as fallback after background refusal."
        }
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
          result: { tools }
        };
      } catch (err) {
        return {
          jsonrpc: "2.0",
          id: id ?? null,
          error: {
            code: -32603,
            message: `Failed to list tools: ${err instanceof Error ? err.message : String(err)}`
          }
        };
      }
    }
    if (method === "tools/call") {
      const toolName = typeof params.name === "string" ? params.name : "";
      if (!toolName) {
        return {
          jsonrpc: "2.0",
          id: id ?? null,
          error: { code: -32602, message: "Missing tool name" }
        };
      }
      const res = await executeCuratedToolCall(
        toolName,
        params.arguments,
        upstream,
        registry
      );
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        result: res
      };
    }
    if (isNotification) return null;
    return {
      jsonrpc: "2.0",
      id: id ?? null,
      error: { code: -32601, message: `Method not found: ${method}` }
    };
  };
  const dispatchRawJson = (rawJson, useContentLength) => {
    lastClientUseContentLength = useContentLength;
    let parsed;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      writeFrame(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" }
        },
        useContentLength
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
            error: { code: -32600, message: "Invalid Request" }
          },
          useContentLength
        );
        finish();
        return;
      }
      void Promise.all(parsed.map((item) => handleRequest(item))).then((responses) => {
        const nonNull = responses.filter((r) => r !== null);
        if (nonNull.length > 0) {
          writeFrame(nonNull, useContentLength);
        }
      }).catch(() => {
      }).finally(finish);
      return;
    }
    void handleRequest(parsed).then((response) => {
      if (response !== null) {
        writeFrame(response, useContentLength);
      }
    }).catch(() => {
    }).finally(finish);
  };
  const drainBuffer = () => {
    while (buffer.length > 0) {
      let offset = 0;
      while (offset < buffer.length && (buffer[offset] === 10 || buffer[offset] === 13)) {
        offset++;
      }
      if (offset > 0) {
        buffer = buffer.subarray(offset);
        if (buffer.length === 0) break;
      }
      const headerProbe = buffer.subarray(0, 16).toString("latin1").toLowerCase();
      if (headerProbe.startsWith("content-length:") || headerProbe.startsWith("content-type:")) {
        const headerScan = buffer.subarray(0, Math.min(buffer.length, 16384)).toString("latin1");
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
              error: { code: -32600, message: "Invalid Content-Length header" }
            },
            true
          );
          buffer = buffer.subarray(sepIdx + sepLen);
          continue;
        }
        const contentLength = Number(clMatches[0][1]);
        if (!Number.isSafeInteger(contentLength) || contentLength < 0 || contentLength > MAX_FRAME_BYTES) {
          buffer = Buffer.alloc(0);
          break;
        }
        const bodyStart = sepIdx + sepLen;
        if (buffer.length < bodyStart + contentLength) break;
        const bodyText = buffer.subarray(bodyStart, bodyStart + contentLength).toString("utf8");
        buffer = buffer.subarray(bodyStart + contentLength);
        dispatchRawJson(bodyText, true);
        continue;
      }
      const nlIdx = buffer.indexOf(10);
      if (nlIdx === -1) break;
      const line = buffer.subarray(0, nlIdx).toString("utf8").trim();
      buffer = buffer.subarray(nlIdx + 1);
      if (line.length > 0) {
        dispatchRawJson(line, false);
      }
    }
  };
  process.stdin.on("data", (chunk) => {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    buffer = buffer.length === 0 ? buf : Buffer.concat([buffer, buf]);
    drainBuffer();
  });
  const closeInput = (flushTrailing) => {
    if (stdinEnded) return;
    const remaining = flushTrailing ? buffer.toString("utf8").trim() : "";
    buffer = Buffer.alloc(0);
    stdinEnded = true;
    if (flushTrailing && remaining.length > 0 && !remaining.toLowerCase().startsWith("content-length:") && !remaining.toLowerCase().startsWith("content-type:")) {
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
function main() {
  if (process.argv[2] === "--cli") {
    void runCliMode(process.argv.slice(3)).then((code) => {
      process.exitCode = code;
    }).catch((err) => {
      process.stderr.write(
        `Error: ${err instanceof Error ? err.message : String(err)}
`
      );
      process.exitCode = 1;
    });
    return;
  }
  startMcpServer();
}
main();
