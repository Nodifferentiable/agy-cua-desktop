import type { DesktopPolicyConfig, McpToolDefinition } from "./types.js";

export const BUILTIN_TOOL_NAMES = new Set<string>([
  "desktop_doctor",
  "desktop_fast_context",
  "desktop_panic_stop",
]);

export const EAGER_TOOL_NAMES = new Set<string>([
  "desktop_doctor",
  "desktop_fast_context",
  "list_windows",
  "get_window_state",
  "run_steps",
  "run_script",
  "verify_state",
]);

export const HARD_BLOCKED_TOOLS = new Set<string>([
  "shell_execute",
  "install_extension",
]);

export const DEPRECATED_TOOLS = new Set<string>([
  "replay_trajectory",
  "install_ffmpeg",
]);

export const FOREGROUND_HIJACK_TOOLS = new Set<string>(["bring_to_front"]);

export const NOISY_MAINTENANCE_TOOLS = new Set<string>([
  "set_config",
  "get_config",
  "check_for_update",
  "start_recording",
  "stop_recording",
  "get_recording_state",
  "set_agent_cursor_motion",
  "set_agent_cursor_theme",
  "set_agent_cursor_badge",
  "get_agent_cursor_state",
]);

export const BROWSER_TOOL_NAMES = new Set<string>([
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
  "browser_download",
]);

export const MACOS_ONLY_TOOLS = new Set<string>(["agent_display"]);

export const LINUX_ONLY_TOOLS = new Set<string>([
  "mouse_button_down",
  "mouse_button_up",
  "mouse_drag",
  "parallel_mouse_drag",
]);

export const WINDOWS_ONLY_TOOLS = new Set<string>(["debug_window_info"]);

/**
 * Compact, high-signal descriptions for Eager tools so every declaration stays
 * well under Gemini's 4,096-character limit (fixing upstream get_window_state's
 * 4,656-char drop) and avoids wasting ~1,800 Schema tokens per turn.
 */
export const COMPACT_EAGER_DESCRIPTIONS: Record<string, string> = {
  list_windows:
    "List open top-level desktop windows with pid, window_id (HWND), app_name, title, bounds, z_index, is_on_screen, and minimized. Filter with app (substring) or on_screen_only:true.",
  get_window_state:
    "Read a window's UIA accessibility tree (compact Markdown with [N] -> element_token '<snapshot_id>:N') and optional grounding screenshot. Pass include_screenshot:false for fast zero-image token refreshes, since:'latest' (or prior snapshot_id) for diff-only reads, and query:'kw1|kw2' to filter large trees.",
  run_steps:
    "Execute 1..64 desktop actions sequentially in ONE call, stop on first failure, and optionally observe updated state (`observe:{}`). Supports element_token OR target-by-name (`{click:{app, role, name}}`), wait_for/expect checks, and `foreground_fallback:true` for apps that reject background input.",
  run_script:
    "Run an async JavaScript body inside Cua Driver's sandbox in ONE call (loops, conditionals, retries). API: `const app = await cua.getApp(nameOrPidWindow)`, `app.query({role?, name?, text?})` (zero-screenshot UIA search), `app.click(t)`, `app.setValue(t, val)`, `app.waitFor(...)`, `return jsonValue`.",
  verify_state:
    "Deterministically verify 1..8 window or element predicates (`expect`) against (pid, window_id) without needing a screenshot unless include_screenshot:true is set.",
};

export const DESKTOP_DOCTOR_TOOL: McpToolDefinition = {
  name: "desktop_doctor",
  title: "Desktop Driver Doctor",
  description:
    "Diagnose local Cua Driver binary discovery, daemon/autostart health, active agy-cua-desktop policyMode/hooks/audit status, and Antigravity permission posture.",
  inputSchema: {
    type: "object",
    properties: {},
  },
};

export const DESKTOP_FAST_CONTEXT_TOOL: McpToolDefinition = {
  name: "desktop_fast_context",
  title: "Desktop Fast Context",
  description:
    "Zero-screenshot (<100ms) desktop introspection: returns visible windows (with self/vault protection flags), open Windows File Explorer folder paths & selected file paths via Shell.Application COM, active Excel/Word/PowerPoint document names, and safe clipboard format metadata. Call this FIRST before screenshots or UIA walks.",
  inputSchema: {
    type: "object",
    properties: {
      include_office: {
        type: "boolean",
        description:
          "Probe already-running Excel/Word/PowerPoint COM active documents (default true on Windows).",
      },
    },
  },
};

export const DESKTOP_PANIC_STOP_TOOL: McpToolDefinition = {
  name: "desktop_panic_stop",
  title: "Desktop Panic Stop",
  description:
    "Emergency kill-switch: immediately revokes all active Cua Driver sessions (`cua-driver revoke --all`), clears agent cursor overlays, and resets the bridge connection.",
  inputSchema: {
    type: "object",
    properties: {},
  },
};

export const OFFLINE_FALLBACK_EAGER_TOOLS: McpToolDefinition[] = [
  {
    name: "list_windows",
    title: "List Desktop Windows",
    description: COMPACT_EAGER_DESCRIPTIONS.list_windows!,
    inputSchema: {
      type: "object",
      properties: {
        pid: { type: "integer", description: "Optional process ID filter." },
        app: { type: "string", description: "Optional app name substring filter." },
        on_screen_only: {
          type: "boolean",
          description: "When true, return only currently visible on-screen windows.",
        },
        session: { type: "string", description: "Optional session label." },
      },
    },
  },
  {
    name: "get_window_state",
    title: "Get Window Accessibility State",
    description: COMPACT_EAGER_DESCRIPTIONS.get_window_state!,
    inputSchema: {
      type: "object",
      properties: {
        pid: { type: "integer", description: "Target process ID from list_windows." },
        window_id: { type: "integer", description: "Target window_id from list_windows." },
        include_screenshot: {
          type: "boolean",
          description: "Set false to skip PNG capture and return only the accessibility tree.",
        },
        since: { type: "string", description: "Pass 'latest' or prior snapshot_id for diff-only read." },
        query: { type: "string", description: "Case-insensitive substring or a|b filter." },
        session: { type: "string", description: "Optional session label." },
      },
      required: ["pid", "window_id"],
    },
  },
  {
    name: "run_steps",
    title: "Run Batched Desktop Steps",
    description: COMPACT_EAGER_DESCRIPTIONS.run_steps!,
    inputSchema: {
      type: "object",
      properties: {
        steps: {
          type: "array",
          description: "Ordered list of Cua Driver action objects.",
          items: { type: "object" },
        },
        observe: {
          type: "object",
          description: "Optional observation after steps complete.",
        },
        foreground_fallback: {
          type: "boolean",
          description: "Retry once in foreground mode if target ignores background input.",
        },
        session: { type: "string", description: "Optional session label." },
      },
      required: ["steps"],
    },
  },
  {
    name: "run_script",
    title: "Run Headless Cua Script",
    description: COMPACT_EAGER_DESCRIPTIONS.run_script!,
    inputSchema: {
      type: "object",
      properties: {
        script: { type: "string", description: "JavaScript source executed by Cua Driver." },
        session: { type: "string", description: "Optional session label." },
      },
      required: ["script"],
    },
  },
  {
    name: "verify_state",
    title: "Verify Window or Element State",
    description: COMPACT_EAGER_DESCRIPTIONS.verify_state!,
    inputSchema: {
      type: "object",
      properties: {
        pid: { type: "integer", description: "Target process ID from list_windows." },
        window_id: { type: "integer", description: "Target window_id from list_windows." },
        expect: {
          type: "array",
          description: "1..8 window or element predicates combined with logical AND.",
          items: { type: "object" },
        },
        include_screenshot: {
          type: "boolean",
          description: "Include final verification screenshot in response.",
        },
        session: { type: "string", description: "Optional session label." },
      },
      required: ["pid", "window_id", "expect"],
    },
  },
];

export function sanitizeToolSchema(
  rawSchema: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const cloned = rawSchema
    ? (JSON.parse(JSON.stringify(rawSchema)) as Record<string, unknown>)
    : { type: "object", properties: {} };

  if (typeof cloned.type !== "string") {
    cloned.type = "object";
  }
  if (!cloned.properties || typeof cloned.properties !== "object") {
    cloned.properties = {};
  }
  // Antigravity eager tool invocation injects a host-managed `toolSummary` field;
  // stripping top-level `additionalProperties: false` avoids client-side schema rejection.
  if (cloned.additionalProperties === false) {
    delete cloned.additionalProperties;
  }
  return cloned;
}

export function compactDescription(name: string, rawDescription: string): string {
  const compact = COMPACT_EAGER_DESCRIPTIONS[name];
  if (compact) return compact;
  const trimmed = String(rawDescription || "").trim();
  if (trimmed.length <= 2000) return trimmed;
  return `${trimmed.slice(0, 1800).trimEnd()} (See get_guide for full reference.)`;
}

export function isToolAllowedInCatalog(
  toolName: string,
  policy: DesktopPolicyConfig,
  platform: NodeJS.Platform = process.platform,
): boolean {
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

const EAGER_ORDER = [
  "desktop_doctor",
  "desktop_fast_context",
  "list_windows",
  "get_window_state",
  "run_steps",
  "run_script",
  "verify_state",
];

export function curateTools(
  upstreamTools: McpToolDefinition[] | null,
  policy: DesktopPolicyConfig,
  platform: NodeJS.Platform = process.platform,
): McpToolDefinition[] {
  const source = upstreamTools ?? OFFLINE_FALLBACK_EAGER_TOOLS;
  const curated: McpToolDefinition[] = [
    DESKTOP_DOCTOR_TOOL,
    DESKTOP_FAST_CONTEXT_TOOL,
  ];
  const seen = new Set<string>(BUILTIN_TOOL_NAMES);

  const eagerBuffer: McpToolDefinition[] = [];
  const lazyBuffer: McpToolDefinition[] = [DESKTOP_PANIC_STOP_TOOL];

  for (const tool of source) {
    if (!tool || typeof tool.name !== "string" || seen.has(tool.name)) continue;
    if (!isToolAllowedInCatalog(tool.name, policy, platform)) continue;
    seen.add(tool.name);

    const normalized: McpToolDefinition = {
      ...tool,
      description: compactDescription(tool.name, tool.description),
      inputSchema: sanitizeToolSchema(tool.inputSchema),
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
