import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST_SERVER = path.join(ROOT, "dist", "mcp-server.mjs");
const DIST_GUARD = path.join(ROOT, "dist", "pre-tool-guard.mjs");

function createMockDriverScript(dir) {
  const scriptPath = path.join(dir, "mock-cua-driver.mjs");
  const pidMarker = path.join(dir, "boot-count.txt");
  const source = `
import fs from "node:fs";
const marker = ${JSON.stringify(pidMarker)};

if (process.argv[2] === "--version") {
  process.stdout.write("cua-driver 0.73.1\\n");
  process.exit(0);
}
if (process.argv[2] === "status") {
  const statusOut = process.env.MOCK_DAEMON_STATUS || "daemon: running\\n";
  process.stdout.write(statusOut);
  process.exit(0);
}
if (process.argv[2] === "autostart" && process.argv[3] === "status") {
  process.stdout.write("autostart: registered (running)\\n");
  process.exit(0);
}
if (process.argv[2] === "permissions" && process.argv[3] === "status") {
  process.stdout.write("accessibility: granted, screen_recording: granted\\n");
  process.exit(0);
}
if (process.argv[2] === "revoke" && process.argv[3] === "--all") {
  process.stdout.write("revoked all sessions\\n");
  process.exit(0);
}

let boots = 0;
try { boots = Number(fs.readFileSync(marker, "utf8")) || 0; } catch {}
boots += 1;
fs.writeFileSync(marker, String(boots), "utf8");

let cursorCalls = 0;

const toolNames = [
  "list_apps", "list_windows", "launch_app", "kill_app", "bring_to_front",
  "set_window_frame", "invoke_menu", "debug_window_info",
  "get_window_state", "get_accessibility_tree", "verify_state", "parse_visual_regions",
  "get_desktop_state", "get_screen_size", "get_cursor_position", "zoom", "agent_display",
  "click", "double_click", "right_click", "drag", "scroll", "move_cursor",
  "mouse_button_down", "mouse_button_up", "mouse_drag", "parallel_mouse_drag",
  "type_text", "press_key", "hotkey", "set_value", "clipboard_read", "clipboard_write",
  "run_steps", "run_script",
  "page", "get_browser_state", "browser_prepare", "browser_navigate", "browser_motion_policy",
  "browser_click", "browser_type", "browser_select", "browser_pointer", "browser_dialog",
  "browser_set_input_files", "browser_download",
  "start_session", "get_session", "list_sessions", "end_session",
  "set_agent_cursor_enabled", "set_agent_cursor_motion", "set_agent_cursor_theme",
  "set_agent_cursor_badge", "get_agent_cursor_state",
  "start_recording", "stop_recording", "get_recording_state",
  "replay_trajectory", "install_ffmpeg",
  "get_config", "set_config", "check_permissions", "health_report",
  "check_for_update", "install_extension", "get_guide", "shell_execute"
];

const tools = toolNames.map((name) => ({
  name,
  description:
    name === "get_window_state"
      ? "VERBOSE_4800_" + "x".repeat(4800)
      : "Mock tool " + name,
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      pid: { type: "integer" },
      window_id: { type: "integer" },
      include_screenshot: { type: "boolean" },
      steps: { type: "array", items: { type: "object" } },
      script: { type: "string" }
    }
  }
}));

const mockWindows = [
  { pid: 9001, window_id: 1, app_name: "Antigravity.exe", title: "Antigravity IDE", is_on_screen: true },
  { pid: 9002, window_id: 2, app_name: "1Password.exe", title: "1Password", is_on_screen: true },
  { pid: 9003, window_id: 3, app_name: "consent.exe", title: "User Account Control", is_on_screen: true },
  { pid: 9004, window_id: 4, app_name: "notepad.exe", title: "notes.txt", is_on_screen: true }
];

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  while (true) {
    const idx = buf.indexOf("\\n");
    if (idx === -1) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "notifications/initialized") continue;
    if (msg.method === "initialize") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: "2025-03-26",
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: "mock-cua-driver", version: "0.73.1" }
        }
      }) + "\\n");
      continue;
    }
    if (msg.method === "tools/list") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: { tools }
      }) + "\\n");
      continue;
    }
    if (msg.method === "tools/call") {
      const { name, arguments: args } = msg.params;
      if (name === "click" && args && args.simulateCrash) {
        process.exit(2);
      }
      if (name === "list_windows") {
        process.stdout.write(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [{ type: "text", text: "Found 4 windows" }],
            structuredContent: { windows: mockWindows }
          }
        }) + "\\n");
        continue;
      }
      if (name === "get_cursor_position") {
        cursorCalls += 1;
        const x = process.env.MOCK_CURSOR_MOVING === "1" ? 500 + cursorCalls * 60 : 500;
        process.stdout.write(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [{ type: "text", text: JSON.stringify({ x, y: 500 }) }],
            structuredContent: { x, y: 500 }
          }
        }) + "\\n");
        continue;
      }
      if (name === "get_window_state" && args && args.passwordTest) {
        process.stdout.write(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [
              {
                type: "text",
                text: '- [1] Edit "Username" [value="alice"]\\n- [2] Edit "Password" [value="MySecret999!" password]'
              }
            ],
            structuredContent: {
              elements: [
                { element_token: "s1:1", role: "Edit", label: "Username", value: "alice", is_password: false },
                { element_token: "s1:2", role: "Edit", label: "Password", value: "MySecret999!", is_password: true }
              ]
            }
          }
        }) + "\\n");
        continue;
      }
      if (name === "get_window_state" && args && args.hugeDump) {
        const block = "窗口节点[测试Button🚀] ".repeat(2200);
        process.stdout.write(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [
              { type: "text", text: block },
              { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" }
            ]
          }
        }) + "\\n");
        continue;
      }
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify({ echoedTool: name, boot: boots, argv: process.argv.slice(2), args })
            }
          ]
        }
      }) + "\\n");
      continue;
    }
  }
});
`;
  fs.writeFileSync(scriptPath, source, "utf8");
  return scriptPath;
}

class McpTestHarness {
  constructor(envOverrides = {}, useContentLength = false) {
    this.useContentLength = useContentLength;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = Buffer.alloc(0);

    const isolatedTmp = os.tmpdir();
    const env = {
      ...process.env,
      GEMINI_HOME: path.join(isolatedTmp, "agy-cua-no-home"),
      PLUGIN_DATA: path.join(isolatedTmp, "agy-cua-no-data"),
      AGY_CUA_COLLISION_CHECK_MS: "0",
      ...envOverrides,
    };

    this.child = spawn(process.execPath, [DIST_SERVER], {
      stdio: ["pipe", "pipe", "pipe"],
      env,
      windowsHide: true,
    });

    this.child.stdout.on("data", (chunk) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      this.buffer = this.buffer.length === 0 ? buf : Buffer.concat([this.buffer, buf]);
      this.drain();
    });
  }

  drain() {
    while (this.buffer.length > 0) {
      let off = 0;
      while (off < this.buffer.length && (this.buffer[off] === 10 || this.buffer[off] === 13)) {
        off++;
      }
      if (off > 0) {
        this.buffer = this.buffer.subarray(off);
        if (this.buffer.length === 0) break;
      }

      const probe = this.buffer.subarray(0, 16).toString("latin1").toLowerCase();
      if (probe.startsWith("content-length:")) {
        const scan = this.buffer.subarray(0, Math.min(this.buffer.length, 4096)).toString("latin1");
        const sep = /\r?\n\r?\n/.exec(scan);
        if (!sep) break;
        const cl = Number(/content-length:\s*(\d+)/i.exec(scan.slice(0, sep.index))[1]);
        const start = sep.index + sep[0].length;
        if (this.buffer.length < start + cl) break;
        const body = this.buffer.subarray(start, start + cl).toString("utf8");
        this.buffer = this.buffer.subarray(start + cl);
        this.handleMessage(JSON.parse(body));
        continue;
      }

      const nl = this.buffer.indexOf(10);
      if (nl === -1) break;
      const line = this.buffer.subarray(0, nl).toString("utf8").trim();
      this.buffer = this.buffer.subarray(nl + 1);
      if (line) this.handleMessage(JSON.parse(line));
    }
  }

  handleMessage(msg) {
    if (msg.id !== undefined && msg.id !== null) {
      const p = this.pending.get(msg.id);
      if (p) {
        this.pending.delete(msg.id);
        p.resolve(msg);
      }
    }
  }

  request(method, params = {}) {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    const frame = this.useContentLength
      ? `Content-Length: ${Buffer.byteLength(payload, "utf8")}\r\n\r\n${payload}`
      : `${payload}\n`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout waiting for ${method}`));
      }, 6000);
      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
      });
      this.child.stdin.write(frame, "utf8");
    });
  }

  async close() {
    this.child.stdin.end();
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try { this.child.kill(); } catch {}
        resolve();
      }, 1000);
      this.child.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
  }
}

async function runPreToolHook(payload) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [DIST_GUARD], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let out = "";
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      reject(new Error("PreToolUse hook timed out"));
    }, 3000);
    child.stdout.on("data", (d) => { out += String(d); });
    child.on("exit", () => {
      clearTimeout(timer);
      resolve(JSON.parse(out.trim() || "{}"));
    });
    child.stdin.write(JSON.stringify(payload), "utf8");
    child.stdin.end();
  });
}

test("1. Degraded startup returns 7 core eager tools cleanly when cua-driver is absent", async () => {
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "cua-empty-"));
  const client = new McpTestHarness({
    AGY_CUA_DRIVER_BIN: path.join(emptyDir, "missing-cua-driver"),
    GEMINI_HOME: path.join(emptyDir, "gem"),
    PLUGIN_DATA: path.join(emptyDir, "pdata"),
    LOCALAPPDATA: emptyDir,
    USERPROFILE: emptyDir,
    HOME: emptyDir,
    PATH: "",
    Path: "",
  });

  try {
    const init = await client.request("initialize", { protocolVersion: "2025-03-26" });
    assert.equal(init.result.protocolVersion, "2025-03-26");

    const ping = await client.request("ping");
    assert.deepEqual(ping.result, {});
    const resList = await client.request("resources/list");
    assert.deepEqual(resList.result, { resources: [] });
    const tplList = await client.request("resources/templates/list");
    assert.deepEqual(tplList.result, { resourceTemplates: [] });
    const promptList = await client.request("prompts/list");
    assert.deepEqual(promptList.result, { prompts: [] });

    const list = await client.request("tools/list");
    const names = list.result.tools.map((t) => t.name);
    for (const tool of list.result.tools) {
      assert.ok(tool.title && tool.description, `Missing title/description on ${tool.name}`);
    }
    assert.deepEqual(names, [
      "desktop_doctor",
      "desktop_fast_context",
      "list_windows",
      "get_window_state",
      "run_steps",
      "run_script",
      "verify_state",
      "desktop_panic_stop",
    ]);

    const doc = await client.request("tools/call", {
      name: "desktop_doctor",
      arguments: { toolSummary: "Check setup" },
    });
    assert.ok(!doc.result.isError);
    assert.match(doc.result.content[0].text, /NOT found/i);
  } finally {
    await client.close();
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
});

test("2. Live curation compacts >4096-char descriptions (<1024), keeps 7 eager + lazy browser/panic tools in smart mode", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cua-curate-"));
  const mockBin = createMockDriverScript(tmpDir);
  const client = new McpTestHarness({
    AGY_CUA_DRIVER_BIN: mockBin,
    PLUGIN_DATA: path.join(tmpDir, "pdata"),
  });

  try {
    await client.request("initialize", { protocolVersion: "2025-03-26" });
    const list = await client.request("tools/list");
    const tools = list.result.tools;
    const names = new Set(tools.map((t) => t.name));

    for (const eagerName of [
      "desktop_doctor",
      "desktop_fast_context",
      "list_windows",
      "get_window_state",
      "run_steps",
      "run_script",
      "verify_state",
    ]) {
      const found = tools.find((t) => t.name === eagerName);
      assert.ok(found, `Missing eager tool ${eagerName}`);
      assert.ok(
        found.description.length < 1024,
        `${eagerName} description too long: ${found.description.length}`,
      );
    }

    // Smart mode keeps lazy desktop, panic stop, and local browser_* tools
    assert.ok(names.has("desktop_panic_stop"));
    assert.ok(names.has("double_click"));
    assert.ok(names.has("browser_navigate"));

    // Still hides unsafe/bloat tools
    assert.ok(!names.has("shell_execute"));
    assert.ok(!names.has("bring_to_front"));
    assert.ok(!names.has("install_extension"));
    assert.ok(!names.has("replay_trajectory"));
    assert.ok(!names.has("set_config"));

    const lw = tools.find((t) => t.name === "list_windows");
    assert.notEqual(lw.inputSchema.additionalProperties, false);
  } finally {
    await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("3. Strips toolSummary top-level and nested inside run_steps before forwarding", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cua-strip-"));
  const mockBin = createMockDriverScript(tmpDir);
  const client = new McpTestHarness({
    AGY_CUA_DRIVER_BIN: mockBin,
    PLUGIN_DATA: path.join(tmpDir, "pdata"),
  });

  try {
    await client.request("initialize", { protocolVersion: "2025-03-26" });
    const callRes = await client.request("tools/call", {
      name: "run_steps",
      arguments: {
        toolSummary: "Batch fill form",
        steps: [
          {
            tool: "click",
            toolSummary: "Nested summary",
            arguments: {
              pid: 9004,
              window_id: 4,
              element_token: "tok1",
              toolSummary: "Deep summary",
            },
          },
        ],
      },
    });
    assert.ok(!callRes.result.isError);
    const echoed = JSON.parse(callRes.result.content[0].text);
    assert.equal(echoed.echoedTool, "run_steps");
    assert.equal(echoed.args.toolSummary, undefined);
    assert.equal(echoed.args.steps[0].toolSummary, undefined);
    assert.equal(echoed.args.steps[0].arguments.toolSummary, undefined);
    assert.equal(echoed.args.steps[0].arguments.element_token, "tok1");
  } finally {
    await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("4. Policy modes (strict-background vs smart vs unrestricted) enforce expected boundaries", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cua-modes-"));
  const mockBin = createMockDriverScript(tmpDir);

  // strict-background: blocks foreground_fallback, delivery_mode:foreground, desktop scope, bring_to_front, and hides browser_*
  const strictClient = new McpTestHarness({
    AGY_CUA_DRIVER_BIN: mockBin,
    AGY_CUA_POLICY_MODE: "strict-background",
    PLUGIN_DATA: path.join(tmpDir, "pdata"),
  });
  try {
    await strictClient.request("initialize", { protocolVersion: "2025-03-26" });
    const rFg = await strictClient.request("tools/call", {
      name: "click",
      arguments: { pid: 9004, window_id: 4, delivery_mode: "foreground" },
    });
    assert.equal(rFg.result.isError, true);
    assert.match(rFg.result.content[0].text, /policy_foreground_blocked/);

    const rFallback = await strictClient.request("tools/call", {
      name: "run_steps",
      arguments: {
        foreground_fallback: true,
        steps: [{ tool: "click", arguments: { pid: 9004, window_id: 4, element_token: "e1" } }],
      },
    });
    assert.equal(rFallback.result.isError, true);

    const rDesk = await strictClient.request("tools/call", {
      name: "click",
      arguments: { target: { kind: "desktop", display_id: "primary" }, x: 10, y: 10 },
    });
    assert.equal(rDesk.result.isError, true);

    const rBrowserHidden = await strictClient.request("tools/call", {
      name: "browser_navigate",
      arguments: { url: "https://example.com" },
    });
    assert.equal(rBrowserHidden.result.isError, true);
  } finally {
    await strictClient.close();
  }

  // smart (default): allows foreground_fallback and browser_navigate, still blocks bring_to_front and shell_execute
  const smartClient = new McpTestHarness({
    AGY_CUA_DRIVER_BIN: mockBin,
    PLUGIN_DATA: path.join(tmpDir, "pdata"),
  });
  try {
    await smartClient.request("initialize", { protocolVersion: "2025-03-26" });
    const rFallbackOk = await smartClient.request("tools/call", {
      name: "run_steps",
      arguments: {
        foreground_fallback: true,
        steps: [{ tool: "click", arguments: { pid: 9004, window_id: 4, element_token: "e1" } }],
      },
    });
    assert.ok(!rFallbackOk.result.isError);

    const rBrowserOk = await smartClient.request("tools/call", {
      name: "browser_navigate",
      arguments: { url: "https://example.com" },
    });
    assert.ok(!rBrowserOk.result.isError);

    const rBringBlocked = await smartClient.request("tools/call", {
      name: "bring_to_front",
      arguments: { pid: 9004 },
    });
    assert.equal(rBringBlocked.result.isError, true);
  } finally {
    await smartClient.close();
  }

  // unrestricted: allows bring_to_front, still hard-blocks shell_execute
  const unresClient = new McpTestHarness({
    AGY_CUA_DRIVER_BIN: mockBin,
    AGY_CUA_POLICY_MODE: "unrestricted",
    PLUGIN_DATA: path.join(tmpDir, "pdata"),
  });
  try {
    await unresClient.request("initialize", { protocolVersion: "2025-03-26" });
    const rBringOk = await unresClient.request("tools/call", {
      name: "bring_to_front",
      arguments: { pid: 9004 },
    });
    assert.ok(!rBringOk.result.isError);

    const rShellBlocked = await unresClient.request("tools/call", {
      name: "shell_execute",
      arguments: { command: "whoami" },
    });
    assert.equal(rShellBlocked.result.isError, true);
  } finally {
    await unresClient.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("5. Self-targeting protection blocks mutations/kill_app on Antigravity.exe while allowing list_windows", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cua-self-"));
  const mockBin = createMockDriverScript(tmpDir);
  const client = new McpTestHarness({
    AGY_CUA_DRIVER_BIN: mockBin,
    PLUGIN_DATA: path.join(tmpDir, "pdata"),
  });

  try {
    await client.request("initialize", { protocolVersion: "2025-03-26" });

    // Read-only list_windows works and populates pid=9001 -> Antigravity.exe
    const lw = await client.request("tools/call", { name: "list_windows", arguments: {} });
    assert.ok(!lw.result.isError);

    for (const [tool, args] of [
      ["click", { pid: 9001, window_id: 1, element_token: "e1" }],
      ["hotkey", { pid: 9001, window_id: 1, keys: ["ctrl", "w"] }],
      ["kill_app", { pid: 9001 }],
      ["click", { target: { kind: "window", app: "Antigravity.exe" }, element_token: "e1" }],
      ["run_steps", { steps: [{ click: { app: "Antigravity", role: "button", name: "Allow" } }] }],
      ["run_script", { script: "const a = await cua.getApp('Antigravity'); return true;" }],
    ]) {
      const res = await client.request("tools/call", { name: tool, arguments: args });
      assert.equal(res.result.isError, true, `Expected ${tool} on self to fail`);
      assert.match(res.result.content[0].text, /policy_self_target_blocked/);
    }
  } finally {
    await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("6. Vault & UAC protection blocks read and input on 1Password.exe/consent.exe and masks password values", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cua-vault-"));
  const mockBin = createMockDriverScript(tmpDir);
  const client = new McpTestHarness({
    AGY_CUA_DRIVER_BIN: mockBin,
    PLUGIN_DATA: path.join(tmpDir, "pdata"),
  });

  try {
    await client.request("initialize", { protocolVersion: "2025-03-26" });

    // Even without calling list_windows first, bridge auto-discovers pid 9002 (1Password) & 9003 (consent.exe)
    const rVaultRead = await client.request("tools/call", {
      name: "get_window_state",
      arguments: { pid: 9002, window_id: 2 },
    });
    assert.equal(rVaultRead.result.isError, true);
    assert.match(rVaultRead.result.content[0].text, /policy_vault_protected/);

    const rVaultTargetRead = await client.request("tools/call", {
      name: "get_window_state",
      arguments: { target: { title: "1Password - Locked" } },
    });
    assert.equal(rVaultTargetRead.result.isError, true);
    assert.match(rVaultTargetRead.result.content[0].text, /policy_vault_protected/);

    const rUacClick = await client.request("tools/call", {
      name: "click",
      arguments: { pid: 9003, window_id: 3, element_token: "yes" },
    });
    assert.equal(rUacClick.result.isError, true);
    assert.match(rUacClick.result.content[0].text, /policy_vault_protected/);

    // Regular app password fields are redacted in both markdown text and structuredContent
    const rPwd = await client.request("tools/call", {
      name: "get_window_state",
      arguments: { pid: 9004, window_id: 4, passwordTest: true },
    });
    assert.ok(!rPwd.result.isError);
    assert.ok(!rPwd.result.content[0].text.includes("MySecret999!"));
    assert.match(rPwd.result.content[0].text, /\[REDACTED_PASSWORD\]/);
    assert.equal(rPwd.result.structuredContent.elements[0].value, "alice");
    assert.equal(rPwd.result.structuredContent.elements[1].value, "[REDACTED_PASSWORD]");
  } finally {
    await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("7. Smart foreground collision guard permits stationary cursor and defers moving physical cursor", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cua-col-"));
  const mockBin = createMockDriverScript(tmpDir);

  const clientStationary = new McpTestHarness({
    AGY_CUA_DRIVER_BIN: mockBin,
    AGY_CUA_COLLISION_CHECK_MS: "40",
    MOCK_CURSOR_MOVING: "0",
    PLUGIN_DATA: path.join(tmpDir, "pdata"),
  });
  try {
    await clientStationary.request("initialize", { protocolVersion: "2025-03-26" });
    const res = await clientStationary.request("tools/call", {
      name: "click",
      arguments: { pid: 9004, window_id: 4, element_token: "e1", delivery_mode: "foreground" },
    });
    assert.ok(!res.result.isError);
  } finally {
    await clientStationary.close();
  }

  const clientMoving = new McpTestHarness({
    AGY_CUA_DRIVER_BIN: mockBin,
    AGY_CUA_COLLISION_CHECK_MS: "40",
    MOCK_CURSOR_MOVING: "1",
    PLUGIN_DATA: path.join(tmpDir, "pdata"),
  });
  try {
    await clientMoving.request("initialize", { protocolVersion: "2025-03-26" });
    const res = await clientMoving.request("tools/call", {
      name: "click",
      arguments: { pid: 9004, window_id: 4, element_token: "e1", delivery_mode: "foreground" },
    });
    assert.equal(res.result.isError, true);
    assert.match(res.result.content[0].text, /user_cursor_active_deferred/);
  } finally {
    await clientMoving.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("8. PreToolUse hook guard enforces allow / force_ask / deny for Turbo mode", async () => {
  const allowRes = await runPreToolHook({
    hookEventName: "PreToolUse",
    toolCall: {
      name: "mcp_agy-cua-desktop_cua_run_steps",
      args: { steps: [{ click: { app: "Notepad", role: "button", name: "Save" } }] },
    },
  });
  assert.equal(allowRes.decision, "allow");

  const allowTextTyping = await runPreToolHook({
    hookEventName: "PreToolUse",
    toolCall: {
      name: "call_mcp_tool",
      args: {
        ServerName: "agy-cua-desktop_cua",
        ToolName: "type_text",
        Arguments: { pid: 9004, text: "Antigravity 立即支付 笔记" },
      },
    },
  });
  assert.equal(allowTextTyping.decision, "allow");

  const askKill = await runPreToolHook({
    hookEventName: "PreToolUse",
    toolCall: {
      name: "call_mcp_tool",
      args: {
        ServerName: "agy-cua-desktop_cua",
        ToolName: "kill_app",
        Arguments: { pid: 9004 },
      },
    },
  });
  assert.equal(askKill.decision, "force_ask");

  const askPay = await runPreToolHook({
    hookEventName: "PreToolUse",
    toolCall: {
      name: "mcp_agy-cua-desktop_cua_run_steps",
      args: { steps: [{ click: { role: "button", name: "确认支付 ¥199" } }] },
    },
  });
  assert.equal(askPay.decision, "force_ask");

  const askPayByText = await runPreToolHook({
    hookEventName: "PreToolUse",
    toolCall: {
      name: "mcp_agy-cua-desktop_cua_run_steps",
      args: { steps: [{ click: { role: "button", text: "立即支付" } }] },
    },
  });
  assert.equal(askPayByText.decision, "force_ask");

  const allowStepTyping = await runPreToolHook({
    hookEventName: "PreToolUse",
    toolCall: {
      name: "mcp_agy-cua-desktop_cua_run_steps",
      args: { steps: [{ type_text: { text: "立即支付 Antigravity" } }] },
    },
  });
  assert.equal(allowStepTyping.decision, "allow");

  const denySelf = await runPreToolHook({
    hookEventName: "PreToolUse",
    toolCall: {
      name: "mcp_agy-cua-desktop_cua_run_steps",
      args: { steps: [{ click: { app: "Antigravity", role: "button", name: "Allow" } }] },
    },
  });
  assert.equal(denySelf.decision, "deny");

  const denyVault = await runPreToolHook({
    hookEventName: "PreToolUse",
    toolCall: {
      name: "mcp_agy-cua-desktop_cua_get_window_state",
      args: { window: "1Password" },
    },
  });
  assert.equal(denyVault.decision, "deny");

  const allowOtherMcp = await runPreToolHook({
    hookEventName: "PreToolUse",
    toolCall: {
      name: "call_mcp_tool",
      args: {
        ServerName: "agy-github_github",
        ToolName: "get_me",
        Arguments: {},
      },
    },
  });
  assert.equal(allowOtherMcp.decision, "allow");

  const allowUnrelatedTool = await runPreToolHook({
    hookEventName: "PreToolUse",
    toolCall: {
      name: "read_file",
      args: { Path: "README.md" },
    },
  });
  assert.equal(allowUnrelatedTool.decision, "allow");

  const hooksCfg = JSON.parse(fs.readFileSync(path.join(ROOT, "hooks.json"), "utf8"));
  const hookCmd = hooksCfg["cua-desktop-safety-guard"].PreToolUse[0].hooks[0].command;
  assert.doesNotMatch(hookCmd, /[$%!<>|&`\\]/);

  const unrelatedDir = fs.mkdtempSync(path.join(os.tmpdir(), "cua-hook-cwd-"));
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "cua-hook-home-"));
  try {
    const hookEnv = {
      ...process.env,
      PLUGIN_ROOT: ROOT,
      AGY_PLUGIN_ROOT: "",
      GEMINI_HOME: "",
      HOME: fakeHome,
      USERPROFILE: fakeHome,
    };
    const shellAllow = spawnSync(hookCmd, {
      cwd: unrelatedDir,
      env: hookEnv,
      shell: true,
      input: JSON.stringify({
        hookEventName: "PreToolUse",
        toolCall: {
          name: "call_mcp_tool",
          args: { ServerName: "agy-github_github", ToolName: "get_me", Arguments: {} },
        },
      }),
      encoding: "utf8",
      windowsHide: true,
      timeout: 5000,
    });
    assert.equal(shellAllow.status, 0, `shell hook allow failed: ${shellAllow.stderr}`);
    assert.equal(JSON.parse(shellAllow.stdout.trim()).decision, "allow");

    const shellDeny = spawnSync(hookCmd, {
      cwd: unrelatedDir,
      env: hookEnv,
      shell: true,
      input: JSON.stringify({
        hookEventName: "PreToolUse",
        toolCall: {
          name: "mcp_agy-cua-desktop_cua_get_window_state",
          args: { window: "1Password" },
        },
      }),
      encoding: "utf8",
      windowsHide: true,
      timeout: 5000,
    });
    assert.equal(shellDeny.status, 0, `shell hook deny failed: ${shellDeny.stderr}`);
    assert.equal(JSON.parse(shellDeny.stdout.trim()).decision, "deny");
  } finally {
    fs.rmSync(unrelatedDir, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test("9. Oversized UTF-8 truncation, textOnly, desktop_fast_context, desktop_panic_stop, and audit.jsonl", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cua-feat-"));
  const mockBin = createMockDriverScript(tmpDir);
  const pdataDir = path.join(tmpDir, "pdata");
  const client = new McpTestHarness({
    AGY_CUA_DRIVER_BIN: mockBin,
    PLUGIN_DATA: pdataDir,
  });

  try {
    await client.request("initialize", { protocolVersion: "2025-03-26" });

    // Oversized UTF-8 + image preserved
    const truncRes = await client.request("tools/call", {
      name: "get_window_state",
      arguments: { pid: 9004, window_id: 4, hugeDump: true },
    });
    assert.ok(!truncRes.result.isError);
    assert.ok(Buffer.byteLength(truncRes.result.content[0].text, "utf8") <= 28_672);
    assert.ok(!truncRes.result.content[0].text.includes("\uFFFD"));
    assert.equal(truncRes.result.content[1].type, "image");

    // desktop_fast_context works and classifies self/vault windows
    const fastRes = await client.request("tools/call", {
      name: "desktop_fast_context",
      arguments: { include_office: false },
    });
    assert.ok(!fastRes.result.isError);
    const fastParsed = JSON.parse(fastRes.result.content[0].text);
    assert.equal(fastParsed.driverConnected, true);
    assert.ok(fastParsed.windows.some((w) => w.app_name === "Antigravity.exe" && w.protection === "self"));
    assert.ok(fastParsed.windows.some((w) => w.app_name === "1Password.exe" && w.protection === "vault"));

    // Mutating click writes audit.jsonl
    await client.request("tools/call", {
      name: "click",
      arguments: { pid: 9004, window_id: 4, element_token: "e1" },
    });

    // desktop_panic_stop invokes revoke --all and writes panic entry
    const panicRes = await client.request("tools/call", {
      name: "desktop_panic_stop",
      arguments: {},
    });
    assert.ok(!panicRes.result.isError);
    const panicJson = JSON.parse(panicRes.result.content[0].text);
    assert.equal(panicJson.revokedAll, true);

    const auditFile = path.join(pdataDir, "audit.jsonl");
    assert.ok(fs.existsSync(auditFile));
    const auditText = fs.readFileSync(auditFile, "utf8");
    assert.match(auditText, /"tool":"click"/);
    assert.match(auditText, /"tool":"desktop_panic_stop"/);
  } finally {
    await client.close();
  }

  const clientTextOnly = new McpTestHarness({
    AGY_CUA_DRIVER_BIN: mockBin,
    AGY_CUA_TEXT_ONLY: "1",
    PLUGIN_DATA: pdataDir,
  });
  try {
    await clientTextOnly.request("initialize", { protocolVersion: "2025-03-26" });
    const res = await clientTextOnly.request("tools/call", {
      name: "get_window_state",
      arguments: { pid: 9004, window_id: 4, hugeDump: true },
    });
    assert.equal(res.result.content[1].type, "text");
    assert.match(res.result.content[1].text, /image omitted/);
  } finally {
    await clientTextOnly.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("10. Content-Length framing, upstream crash auto-respawn, and auto-daemon socket discovery", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cua-crash-"));
  const mockBin = createMockDriverScript(tmpDir);
  const client = new McpTestHarness(
    {
      AGY_CUA_DRIVER_BIN: mockBin,
      MOCK_DAEMON_STATUS: "Cua Driver daemon is running\n  socket: \\\\.\\pipe\\cua-driver\n",
      PLUGIN_DATA: path.join(tmpDir, "pdata"),
    },
    true,
  );

  try {
    const init = await client.request("initialize", { protocolVersion: "2025-03-26" });
    assert.equal(init.result.serverInfo.name, "agy-cua-desktop-cua");

    const ok1 = await client.request("tools/call", {
      name: "click",
      arguments: { pid: 9004, window_id: 4, element_token: "e1" },
    });
    const p1 = JSON.parse(ok1.result.content[0].text);
    assert.equal(p1.boot, 1);
    assert.deepEqual(p1.argv, ["mcp", "--socket", "\\\\.\\pipe\\cua-driver"]);

    const crashed = await client.request("tools/call", {
      name: "click",
      arguments: { pid: 9004, window_id: 4, simulateCrash: true },
    });
    assert.equal(crashed.result.isError, true);

    const ok2 = await client.request("tools/call", {
      name: "click",
      arguments: { pid: 9004, window_id: 4, element_token: "e2" },
    });
    assert.ok(!ok2.result.isError);
    assert.equal(JSON.parse(ok2.result.content[0].text).boot, 2);
  } finally {
    await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("11. install CLI handles project install, update preserving AGENTS.local.md, config, mcp-config, and uninstall", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-cli-"));
  const projectDir = path.join(tmpDir, "project");
  const geminiHome = path.join(tmpDir, "gemini-home");
  fs.mkdirSync(projectDir, { recursive: true });
  const env = { ...process.env, GEMINI_HOME: geminiHome };
  const installScript = path.join(ROOT, "scripts", "install.mjs");
  const installedDir = path.join(projectDir, ".agents", "plugins", "agy-cua-desktop");

  try {
    const installed = JSON.parse(
      execFileSync(
        process.execPath,
        [installScript, "install", "--project", projectDir],
        { encoding: "utf8", env, windowsHide: true },
      ),
    );
    assert.equal(installed.ok, true);
    assert.equal(installed.action, "install");
    assert.equal(installed.installDir, installedDir);
    assert.equal(fs.existsSync(path.join(installedDir, "plugin.json")), true);
    assert.equal(fs.existsSync(path.join(installedDir, "hooks.json")), true);
    assert.equal(fs.existsSync(path.join(installedDir, "scripts", "install.mjs")), true);
    assert.equal(fs.existsSync(path.join(installedDir, "dist", "mcp-server.mjs")), true);
    assert.equal(fs.existsSync(path.join(installedDir, "dist", "pre-tool-guard.mjs")), true);
    assert.equal(fs.existsSync(path.join(installedDir, "rules", "AGENTS.md")), true);
    assert.equal(fs.existsSync(path.join(installedDir, "scripts", "test.mjs")), false);

    const localRulePath = path.join(installedDir, "rules", "AGENTS.local.md");
    const customRule = "# custom local rule\nkeep_me: true\n";
    fs.writeFileSync(localRulePath, customRule, "utf8");

    const updated = JSON.parse(
      execFileSync(
        process.execPath,
        [installScript, "update", "--project", projectDir],
        { encoding: "utf8", env, windowsHide: true },
      ),
    );
    assert.equal(updated.ok, true);
    assert.equal(updated.action, "update");
    assert.equal(updated.preservedLocalRule, true);
    assert.equal(fs.readFileSync(localRulePath, "utf8"), customRule);

    const cfgSet = JSON.parse(
      execFileSync(
        process.execPath,
        [installScript, "config", "--mode", "strict-background", "--browser", "off"],
        { encoding: "utf8", env, windowsHide: true },
      ),
    );
    assert.equal(
      cfgSet.configPath,
      path.join(geminiHome, "config", "agy-cua-desktop.json"),
    );
    assert.equal(cfgSet.exists, true);
    assert.equal(cfgSet.saved.policyMode, "strict-background");
    assert.equal(cfgSet.saved.enableBrowserTools, false);
    assert.equal(cfgSet.effective.policyMode, "strict-background");
    assert.equal(cfgSet.effective.enableBrowserTools, false);

    const cfgShow = JSON.parse(
      execFileSync(process.execPath, [installScript, "config", "--show"], {
        encoding: "utf8",
        env,
        windowsHide: true,
      }),
    );
    assert.equal(cfgShow.exists, true);
    assert.equal(cfgShow.effective.policyMode, "strict-background");

    const cfgReset = JSON.parse(
      execFileSync(process.execPath, [installScript, "config", "--reset"], {
        encoding: "utf8",
        env,
        windowsHide: true,
      }),
    );
    assert.equal(cfgReset.ok, true);
    assert.equal(cfgReset.reset, true);
    assert.equal(fs.existsSync(cfgSet.configPath), false);

    const mcpCfg = JSON.parse(
      execFileSync(process.execPath, [installScript, "mcp-config"], {
        encoding: "utf8",
        env,
        windowsHide: true,
      }),
    );
    assert.equal(mcpCfg.npx.mcpServers["agy-cua-desktop"].command, "npx");
    assert.equal(mcpCfg.localNode.mcpServers["agy-cua-desktop"].command, "node");

    const binDir = path.join(tmpDir, "bin");
    fs.mkdirSync(binDir, { recursive: true });
    const dummyDriverName = process.platform === "win32" ? "cua-driver.exe" : "cua-driver";
    const dummyDriverPath = path.join(binDir, dummyDriverName);
    fs.writeFileSync(dummyDriverPath, "#!/usr/bin/env sh\necho 'cua-driver 0.73.1'\n", {
      encoding: "utf8",
      mode: 0o755,
    });
    const docEnv = {
      ...process.env,
      GEMINI_HOME: geminiHome,
      HOME: geminiHome,
      USERPROFILE: geminiHome,
      LOCALAPPDATA: path.join(tmpDir, "empty-appdata"),
      AGY_CUA_DRIVER_BIN: "",
      AGY_CUA_DATA_DIR: "",
      ANTIGRAVITY_LS_ADDRESS: "",
      PLUGIN_DATA: path.join(tmpDir, "plugin_data", "agy-fast"),
    };
    delete docEnv.Path;
    delete docEnv.PATH;
    docEnv.PATH = `${binDir}${path.delimiter}${process.env.PATH || process.env.Path || ""}`;

    const docOut = JSON.parse(
      execFileSync(process.execPath, [installScript, "doctor"], {
        encoding: "utf8",
        env: docEnv,
        windowsHide: true,
      }),
    );
    assert.equal(docOut.ls.skipped, true);
    assert.equal(docOut.ls.reachable, false);
    assert.equal(docOut.bridgeDoctor.report.driver.source, "PATH");
    assert.equal(docOut.bridgeDoctor.report.driver.path, path.normalize(dummyDriverPath));
    assert.equal(
      docOut.bridgeDoctor.report.policy.auditLogPath,
      path.join(geminiHome, "antigravity", "plugin_data", "agy-cua-desktop", "audit.jsonl"),
    );

    execFileSync(
      process.execPath,
      [installScript, "uninstall", "--project", projectDir],
      { encoding: "utf8", env, windowsHide: true },
    );
    assert.equal(fs.existsSync(installedDir), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("12. installer wrappers pass LF and syntax validation", () => {
  const installShPath = path.join(ROOT, "install.sh");
  const installShRaw = fs.readFileSync(installShPath, "utf8");
  assert.equal(
    installShRaw.includes("\r"),
    false,
    "install.sh must use LF line endings without CR",
  );
  assert.match(installShRaw, /plugin\.json/);
  assert.match(installShRaw, /agy-cua-desktop/);

  const shCheck = spawnSync("sh", ["-n", installShPath], {
    encoding: "utf8",
    timeout: 5000,
    windowsHide: true,
  });
  if (!shCheck.error) {
    assert.equal(shCheck.status, 0, shCheck.stderr || "sh -n install.sh failed");
  } else if (process.platform !== "win32" || shCheck.error.code !== "ENOENT") {
    throw shCheck.error;
  }

  const installPs1Path = path.join(ROOT, "install.ps1");
  const installPs1Raw = fs.readFileSync(installPs1Path, "utf8");
  assert.match(installPs1Raw, /agy-cua-desktop/);

  if (process.platform === "win32") {
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        "$errors = $null; $tokens = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:PS1_PATH, [ref]$tokens, [ref]$errors); if ($errors.Count -gt 0) { $errors | ForEach-Object { $_.Message }; exit 1 }",
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PS1_PATH: installPs1Path },
        timeout: 8000,
        windowsHide: true,
      },
    );
  }
});
