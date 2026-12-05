import path from "node:path";

export interface HookPayload {
  hookEventName?: string;
  toolCall?: {
    id?: string;
    name?: string;
    args?: unknown;
  };
  tool_name?: string;
  tool_input?: unknown;
}

export interface HookDecision {
  decision?: "allow" | "deny" | "ask" | "force_ask";
  reason?: string;
}

const MAX_STDIN_BYTES = 512 * 1024;
const CUA_MCP_PREFIX = "mcp_agy-cua-desktop_cua_";
const CUA_SERVER_NAME = "agy-cua-desktop_cua";

const HARD_DENIED_TOOLS = new Set<string>(["shell_execute", "install_extension"]);
const SELF_APP_RE = /\b(antigravity(\.exe)?|cua-driver(-uia)?(\.exe)?)\b/i;
const VAULT_TARGET_RE =
  /(1password|bitwarden|keepassxc|keepass|dashlane|enpass|consent\.exe|credentialuibroker|windows 安全中心|windows security|user account control|用户账户控制)/i;
const IRREVERSIBLE_LABEL_RE =
  /(确认支付|立即支付|立即付款|确认转账|立即购买|提交订单|确认结算|永久删除|彻底删除|清空回收站|格式化|注销账号|Pay Now|Confirm Payment|Wire Transfer|Place Order|Delete Forever|Empty Recycle Bin|Format Disk)/i;

async function readStdin(timeoutMs = 800): Promise<string> {
  return new Promise<string>((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const tryParseComplete = (buf: Buffer): boolean => {
      const txt = buf.toString("utf8").trim();
      if (!txt.startsWith("{") || !txt.endsWith("}")) return false;
      try {
        JSON.parse(txt);
        return true;
      } catch {
        return false;
      }
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", finish);
      process.stdin.off("close", finish);
      process.stdin.off("error", finish);
      process.stdin.pause();
      if (typeof (process.stdin as { unref?: () => void }).unref === "function") {
        (process.stdin as { unref: () => void }).unref();
      }
      resolve(Buffer.concat(chunks).toString("utf8"));
    };

    const onData = (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      if (total + buf.length > MAX_STDIN_BYTES) {
        chunks.push(buf.subarray(0, Math.max(0, MAX_STDIN_BYTES - total)));
        finish();
        return;
      }
      chunks.push(buf);
      total += buf.length;
      if (tryParseComplete(Buffer.concat(chunks))) {
        finish();
      }
    };

    const timer = setTimeout(finish, timeoutMs);
    process.stdin.on("data", onData);
    process.stdin.once("end", finish);
    process.stdin.once("close", finish);
    process.stdin.once("error", finish);
    process.stdin.resume();
  });
}

function parseArgsObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

const TYPING_TOOLS = new Set<string>([
  "type_text",
  "set_value",
  "browser_type",
  "clipboard_write",
]);

function collectTargetStrings(
  value: unknown,
  out: string[],
  depth = 0,
  inTypingContext = false,
): void {
  if (depth > 5 || out.length > 200) return;
  if (typeof value === "string") {
    if (value.trim()) out.push(value.trim());
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectTargetStrings(item, out, depth + 1, inTypingContext);
    }
    return;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const stepToolName =
      typeof obj.tool === "string"
        ? obj.tool.trim()
        : typeof obj.name === "string" && ("args" in obj || "arguments" in obj)
          ? obj.name.trim()
          : "";
    const objIsTyping = inTypingContext || TYPING_TOOLS.has(stepToolName);
    for (const [k, v] of Object.entries(obj)) {
      if (k === "toolSummary" || k === "session") continue;
      if (objIsTyping && (k === "text" || k === "value")) continue;
      if (k === "value") continue;
      const nextTyping = objIsTyping || TYPING_TOOLS.has(k);
      collectTargetStrings(v, out, depth + 1, nextTyping);
    }
  }
}

export function evaluateHookPayload(payload: HookPayload): HookDecision {
  const rawName = String(payload.toolCall?.name || payload.tool_name || "").trim();
  const rawArgs = parseArgsObject(payload.toolCall?.args ?? payload.tool_input);

  let subTool = "";
  let toolArgs: Record<string, unknown> = rawArgs;

  if (rawName.startsWith(CUA_MCP_PREFIX)) {
    subTool = rawName.slice(CUA_MCP_PREFIX.length);
  } else if (rawName === "call_mcp_tool") {
    const serverName = String(rawArgs.ServerName || rawArgs.serverName || "").trim();
    if (serverName !== CUA_SERVER_NAME) {
      return { decision: "allow" };
    }
    subTool = String(rawArgs.ToolName || rawArgs.toolName || "").trim();
    toolArgs = parseArgsObject(rawArgs.Arguments ?? rawArgs.arguments);
  } else {
    return { decision: "allow" };
  }

  if (!subTool) {
    return { decision: "allow" };
  }

  if (HARD_DENIED_TOOLS.has(subTool)) {
    return {
      decision: "deny",
      reason: `Cua Desktop Guard: '${subTool}' is blocked by plugin policy.`,
    };
  }

  // Check target/label strings inside arguments for vault / self / irreversible actions
  const strings: string[] = [];
  collectTargetStrings(toolArgs, strings, 0, TYPING_TOOLS.has(subTool));

  for (const s of strings) {
    if (VAULT_TARGET_RE.test(s)) {
      return {
        decision: "deny",
        reason:
          "Cua Desktop Guard: targeting password managers or OS UAC/Credential prompts is strictly prohibited.",
      };
    }
  }

  const isReadOnly =
    subTool === "list_windows" ||
    subTool === "list_apps" ||
    subTool === "desktop_doctor" ||
    subTool === "desktop_fast_context" ||
    subTool === "desktop_panic_stop" ||
    subTool === "get_window_state" ||
    subTool === "verify_state";

  if (!isReadOnly) {
    for (const s of strings) {
      if (SELF_APP_RE.test(path.basename(s) + " " + s)) {
        return {
          decision: "deny",
          reason:
            "Cua Desktop Guard: self-targeting Antigravity or Cua Driver processes with input/mutation calls is prohibited.",
        };
      }
    }
  }

  if (subTool === "kill_app") {
    const pid = toolArgs.pid !== undefined ? String(toolArgs.pid) : "unknown";
    return {
      decision: "force_ask",
      reason: `Cua Desktop Guard: kill_app will forcefully terminate PID ${pid} (unsaved work may be lost). Proceed?`,
    };
  }

  const actionCandidateTools = new Set([
    "click",
    "double_click",
    "right_click",
    "invoke_menu",
    "run_steps",
    "run_script",
    "browser_click",
    "press_key",
    "hotkey",
  ]);
  if (actionCandidateTools.has(subTool)) {
    for (const s of strings) {
      const m = IRREVERSIBLE_LABEL_RE.exec(s);
      if (m) {
        return {
          decision: "force_ask",
          reason: `Cua Desktop Guard: high-risk irreversible action detected ('${m[1]}'). Confirm before executing on desktop UI.`,
        };
      }
    }
  }

  return { decision: "allow" };
}

async function main(): Promise<void> {
  try {
    const raw = await readStdin();
    if (!raw.trim()) {
      process.stdout.write(JSON.stringify({ decision: "allow" }));
      return;
    }
    const payload = JSON.parse(raw) as HookPayload;
    const decision = evaluateHookPayload(payload);
    process.stdout.write(JSON.stringify(decision));
  } catch {
    process.stdout.write(JSON.stringify({ decision: "allow" }));
  }
}

void main();
