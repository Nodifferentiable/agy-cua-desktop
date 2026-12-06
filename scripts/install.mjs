#!/usr/bin/env node
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const PLUGIN_DIR_NAME = "agy-cua-desktop";
const MCP_SERVER_NAME = "agy-cua-desktop_cua";

const COPY_ITEMS = [
  "plugin.json",
  "mcp_config.json",
  "hooks.json",
  "rules",
  "agents",
  "skills",
  "assets",
  "dist",
  "scripts",
  "README.md",
  "README.zh-CN.md",
  "CHANGELOG.md",
  "SECURITY.md",
  "LICENSE",
];

function getHomeDir() {
  if (process.platform === "win32") {
    const driveHome =
      process.env.HOMEDRIVE && process.env.HOMEPATH
        ? `${process.env.HOMEDRIVE}${process.env.HOMEPATH}`
        : "";
    return process.env.USERPROFILE || driveHome || process.env.HOME || os.homedir();
  }
  return process.env.HOME || process.env.USERPROFILE || os.homedir();
}

function getConfigBaseDir() {
  const geminiHome = process.env.GEMINI_HOME?.trim();
  return geminiHome
    ? path.join(path.resolve(geminiHome), "config")
    : path.join(getHomeDir(), ".gemini", "config");
}

function getInstallDir(projectDir, targetDir) {
  if (targetDir) return path.resolve(targetDir);
  if (projectDir) {
    return path.join(path.resolve(projectDir), ".agents", "plugins", PLUGIN_DIR_NAME);
  }
  return path.join(getConfigBaseDir(), "plugins", PLUGIN_DIR_NAME);
}

function getUserConfigPath() {
  return path.join(getConfigBaseDir(), "agy-cua-desktop.json");
}

function copyRecursive(src, dst) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const ent of fs.readdirSync(src)) {
      if (ent === "test.mjs") continue;
      copyRecursive(path.join(src, ent), path.join(dst, ent));
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

function findInstalledDriverBin() {
  const home = getHomeDir();
  const exeName = process.platform === "win32" ? "cua-driver.exe" : "cua-driver";
  const candidates = [];

  const envBin = process.env.AGY_CUA_DRIVER_BIN?.trim();
  if (envBin) {
    candidates.push(envBin);
  }

  if (process.platform === "win32") {
    const localAppData =
      process.env.LOCALAPPDATA?.trim() || path.join(home, "AppData", "Local");
    candidates.push(
      path.join(
        localAppData,
        "Programs",
        "Cua",
        "cua-driver",
        "bin",
        "cua-driver.exe",
      ),
      path.join(home, ".cua-driver", "packages", "current", "cua-driver.exe"),
      path.join(home, ".local", "bin", "cua-driver.exe"),
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/CuaDriver.app/Contents/MacOS/cua-driver",
      path.join(home, ".local", "bin", "cua-driver"),
      "/opt/homebrew/bin/cua-driver",
      "/usr/local/bin/cua-driver",
      "/usr/bin/cua-driver",
    );
  } else {
    candidates.push(
      path.join(home, ".local", "bin", "cua-driver"),
      "/usr/local/bin/cua-driver",
      "/usr/bin/cua-driver",
    );
  }

  const rawPath = process.env.PATH || process.env.Path || "";
  for (const dir of rawPath.split(path.delimiter)) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    candidates.push(path.join(trimmed, exeName));
  }

  const seen = new Set();
  for (const raw of candidates) {
    const normalized = path.normalize(raw);
    const dedupeKey =
      process.platform === "win32" ? normalized.toLowerCase() : normalized;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    try {
      if (fs.statSync(normalized).isFile()) return normalized;
    } catch {
      // ignore missing path
    }
  }
  return null;
}

function installDriver() {
  console.log(`Installing official Cua Driver for ${process.platform}...`);
  if (process.platform === "win32") {
    const res = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        "$ProgressPreference='SilentlyContinue'; irm https://cua.ai/driver/install.ps1 | iex",
      ],
      { stdio: "inherit" },
    );
    if (res.status !== 0) {
      throw new Error(`Windows cua-driver installer exited with code ${String(res.status)}`);
    }

    const bin = findInstalledDriverBin();
    if (bin) {
      console.log(`Cua Driver installed at: ${bin}`);
      spawnSync(bin, ["autostart", "enable"], { stdio: "inherit", windowsHide: true });
      spawnSync(bin, ["autostart", "kick"], { stdio: "inherit", windowsHide: true });
      spawnSync(bin, ["--version"], { stdio: "inherit", windowsHide: true });
    }
    return bin;
  }

  const res = spawnSync(
    "/bin/bash",
    ["-c", 'curl -fsSL https://cua.ai/driver/install.sh | bash'],
    { stdio: "inherit" },
  );
  if (res.status !== 0) {
    throw new Error(`POSIX cua-driver installer exited with code ${String(res.status)}`);
  }

  const bin = findInstalledDriverBin();
  if (bin) {
    console.log(`Cua Driver installed at: ${bin}`);
    if (process.platform === "darwin") {
      console.log("Note: On macOS run `cua-driver permissions grant` to allow Accessibility & Screen Recording.");
    }
  }
  return bin;
}

function tryAgyCliSync(installDir) {
  try {
    const check = spawnSync("agy", ["--version"], {
      encoding: "utf8",
      timeout: 2500,
      windowsHide: true,
    });
    if (check.status !== 0) return null;
    const val = spawnSync("agy", ["plugin", "validate", "--strict", installDir], {
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true,
    });
    const en = spawnSync("agy", ["plugin", "enable", PLUGIN_DIR_NAME], {
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true,
    });
    return {
      agyFound: true,
      validateExit: val.status,
      enableExit: en.status,
    };
  } catch {
    return null;
  }
}

async function callLsRpc(method, body) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim() || "";
  if (!addr) {
    throw new Error("ANTIGRAVITY_LS_ADDRESS not set");
  }
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim() || "";
  const url = `http://${addr}/exa.language_server_pb.LanguageServerService/${method}`;
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Connect-Protocol-Version": "1",
      ...(csrf
        ? {
            "x-antigravity-csrf-token": csrf,
            "x-codeium-csrf-token": csrf,
          }
        : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4000),
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} calling ${method}`);
  }
  return resp.json();
}

async function refreshAndCheckLs() {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim() || "";
  if (!addr) {
    return {
      reachable: false,
      skipped: true,
      reason: "ANTIGRAVITY_LS_ADDRESS not set (outside live Antigravity session)",
    };
  }
  try {
    const pluginsRes = await callLsRpc("GetAllPlugins", {});
    const plugins = Array.isArray(pluginsRes?.plugins) ? pluginsRes.plugins : [];
    const found = plugins.find(
      (p) =>
        p?.name === PLUGIN_DIR_NAME ||
        String(p?.path || "").replace(/\\/g, "/").endsWith(`/${PLUGIN_DIR_NAME}`),
    );
    await callLsRpc("RefreshMcpServers", { serverName: MCP_SERVER_NAME }).catch(() => null);
    await new Promise((r) => setTimeout(r, 900));
    const statesRes = await callLsRpc("GetMcpServerStates", {});
    const states = Array.isArray(statesRes?.states) ? statesRes.states : [];
    const mcpState = states.find((s) => s?.spec?.serverName === MCP_SERVER_NAME);
    return {
      reachable: true,
      pluginFound: Boolean(found),
      pluginDisabled: Boolean(found?.disabled),
      hooksActive: Boolean((found?.hooksJson || "").length > 0),
      skills: (found?.skills || []).map((s) => s?.name),
      agents: (found?.agents || []).map((a) => a?.agent?.name || a?.name),
      mcpState: mcpState || null,
    };
  } catch (err) {
    return {
      reachable: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function printHelp() {
  console.log(
    [
      "agy-cua-desktop CLI",
      "",
      "Usage:",
      "  agy-cua-desktop <command> [options]",
      "",
      "Commands:",
      "  install [--with-driver] [--project <dir>] [--target <dir>]",
      "      Install plugin files into ~/.gemini/config/plugins/agy-cua-desktop (or project).",
      "  update [--with-driver] [--project <dir>] [--target <dir>]",
      "      Update plugin files while preserving rules/AGENTS.local.md.",
      "  uninstall [--project <dir>] [--target <dir>]",
      "      Remove installed plugin directory.",
      "  doctor [--project <dir>] [--target <dir>]",
      "      Check cua-driver binary, daemon status, hooks, and Antigravity LS state.",
      "  install-driver",
      "      Download and enable official Cua Driver (Windows autostart / macOS / Linux).",
      "  config [--show|--reset|--mode <smart|strict-background|unrestricted>|--browser <on|off>|--text-only <on|off>|--max-text-bytes <n>|--collision-ms <n>]",
      "      Inspect or update ~/.gemini/config/agy-cua-desktop.json policy overrides.",
      "  panic",
      "      Immediately revoke all active Cua Driver sessions (cua-driver revoke --all).",
      "  mcp [...args]",
      "      Start the stdio MCP bridge directly (for standalone MCP hosts).",
      "  mcp-config",
      "      Print standard mcpServers JSON snippets.",
    ].join("\n"),
  );
}

function parseFlagValue(args, flag) {
  const eqPrefix = `${flag}=`;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === flag && args[i + 1]) return args[i + 1];
    if (a.startsWith(eqPrefix)) return a.slice(eqPrefix.length);
  }
  return "";
}

function handleConfigCommand(args) {
  const cfgPath = getUserConfigPath();
  if (args.includes("--reset")) {
    if (fs.existsSync(cfgPath)) {
      fs.rmSync(cfgPath, { force: true });
    }
    console.log(JSON.stringify({ ok: true, reset: true, configPath: cfgPath }, null, 2));
    return;
  }

  let current = {};
  if (fs.existsSync(cfgPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        current = parsed;
      }
    } catch {
      current = {};
    }
  }

  let mutated = false;
  const mode = parseFlagValue(args, "--mode");
  if (mode) {
    if (!["smart", "strict-background", "unrestricted"].includes(mode)) {
      console.error(`Invalid --mode '${mode}'. Use: smart | strict-background | unrestricted`);
      process.exit(1);
    }
    current.policyMode = mode;
    delete current.allowForeground;
    mutated = true;
  }

  const browserFlag = parseFlagValue(args, "--browser");
  if (browserFlag) {
    if (!["on", "off", "true", "false"].includes(browserFlag.toLowerCase())) {
      console.error(`Invalid --browser '${browserFlag}'. Use: on | off`);
      process.exit(1);
    }
    current.enableBrowserTools = ["on", "true"].includes(browserFlag.toLowerCase());
    mutated = true;
  }

  const textOnlyFlag = parseFlagValue(args, "--text-only");
  if (textOnlyFlag) {
    if (!["on", "off", "true", "false"].includes(textOnlyFlag.toLowerCase())) {
      console.error(`Invalid --text-only '${textOnlyFlag}'. Use: on | off`);
      process.exit(1);
    }
    current.textOnly = ["on", "true"].includes(textOnlyFlag.toLowerCase());
    mutated = true;
  }

  const maxBytesRaw = parseFlagValue(args, "--max-text-bytes");
  if (maxBytesRaw) {
    const n = Number(maxBytesRaw);
    if (!Number.isFinite(n) || n < 2048 || n > 262144) {
      console.error("--max-text-bytes must be between 2048 and 262144");
      process.exit(1);
    }
    current.maxTextBytes = Math.trunc(n);
    mutated = true;
  }

  const collisionRaw = parseFlagValue(args, "--collision-ms");
  if (collisionRaw) {
    const n = Number(collisionRaw);
    if (!Number.isFinite(n) || n < 0 || n > 1000) {
      console.error("--collision-ms must be between 0 and 1000");
      process.exit(1);
    }
    current.collisionCheckMs = Math.trunc(n);
    mutated = true;
  }

  if (mutated) {
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, `${JSON.stringify(current, null, 2)}\n`, "utf8");
  }

  const effective = {
    policyMode: current.policyMode ?? "smart",
    enableBrowserTools:
      current.enableBrowserTools ?? (current.policyMode !== "strict-background"),
    textOnly: current.textOnly ?? false,
    maxTextBytes: current.maxTextBytes ?? 28672,
    collisionCheckMs: current.collisionCheckMs ?? 120,
  };

  console.log(
    JSON.stringify(
      {
        configPath: cfgPath,
        exists: fs.existsSync(cfgPath),
        saved: current,
        effective,
      },
      null,
      2,
    ),
  );
}

async function main() {
  const args = process.argv.slice(2);
  const first = args[0] || "install";
  const cmd = first.startsWith("-") && !["-h", "--help"].includes(first) ? "install" : first;
  const flagArgs = cmd === first ? args.slice(1) : args;

  if (cmd === "-h" || cmd === "--help" || cmd === "help") {
    printHelp();
    return;
  }

  const projectDir = parseFlagValue(flagArgs, "--project");
  const targetDir = parseFlagValue(flagArgs, "--target");
  const withDriver = flagArgs.includes("--with-driver");
  const installDir = getInstallDir(projectDir, targetDir);

  if (cmd === "mcp") {
    const distServer = path.join(REPO_ROOT, "dist", "mcp-server.mjs");
    const child = spawn(process.execPath, [distServer, ...flagArgs], {
      stdio: "inherit",
    });
    child.on("exit", (code) => {
      process.exit(code ?? 0);
    });
    return;
  }

  if (cmd === "mcp-config") {
    const distServer = path.join(REPO_ROOT, "dist", "mcp-server.mjs").replace(/\\/g, "/");
    console.log(
      JSON.stringify(
        {
          npx: {
            mcpServers: {
              "agy-cua-desktop": {
                command: "npx",
                args: ["-y", "github:antigravity-plugins/agy-cua-desktop", "mcp"],
              },
            },
          },
          localNode: {
            mcpServers: {
              "agy-cua-desktop": {
                command: "node",
                args: [distServer],
              },
            },
          },
        },
        null,
        2,
      ),
    );
    return;
  }

  if (cmd === "config") {
    handleConfigCommand(flagArgs);
    return;
  }

  if (cmd === "panic") {
    const distServer = path.join(REPO_ROOT, "dist", "mcp-server.mjs");
    const res = spawnSync(
      process.execPath,
      [distServer, "--cli", "call", "desktop_panic_stop", "{}"],
      { stdio: "inherit", windowsHide: true },
    );
    process.exit(res.status ?? 0);
  }

  if (cmd === "install-driver") {
    installDriver();
    return;
  }

  if (cmd === "install" || cmd === "update") {
    const requiredDist = [
      path.join(REPO_ROOT, "dist", "mcp-server.mjs"),
      path.join(REPO_ROOT, "dist", "pre-tool-guard.mjs"),
    ];
    for (const f of requiredDist) {
      if (!fs.existsSync(f)) {
        console.error(`Missing built artifact: ${f}. Run "npm run build" first.`);
        process.exit(1);
      }
    }

    if (withDriver) {
      installDriver();
    }

    const localRulePath = path.join(installDir, "rules", "AGENTS.local.md");
    const preservedLocalRule = fs.existsSync(localRulePath)
      ? fs.readFileSync(localRulePath, "utf8")
      : null;

    fs.mkdirSync(installDir, { recursive: true });
    for (const item of COPY_ITEMS) {
      const src = path.join(REPO_ROOT, item);
      if (fs.existsSync(src)) {
        copyRecursive(src, path.join(installDir, item));
      }
    }

    if (preservedLocalRule !== null) {
      fs.mkdirSync(path.dirname(localRulePath), { recursive: true });
      fs.writeFileSync(localRulePath, preservedLocalRule, "utf8");
    }

    const driverBin = findInstalledDriverBin();
    const isGlobal = !projectDir && !targetDir;
    const agyCli = isGlobal ? tryAgyCliSync(installDir) : null;
    console.log(
      JSON.stringify(
        {
          ok: true,
          action: cmd,
          installDir,
          preservedLocalRule: preservedLocalRule !== null,
          driverFound: Boolean(driverBin),
          driverPath: driverBin,
          ...(agyCli ? { agyCli } : {}),
        },
        null,
        2,
      ),
    );
    if (isGlobal && !flagArgs.includes("--no-ls")) {
      const ls = await refreshAndCheckLs();
      console.log("Language Server status:", JSON.stringify(ls, null, 2));
    }
    return;
  }

  if (cmd === "uninstall") {
    if (fs.existsSync(installDir)) {
      fs.rmSync(installDir, { recursive: true, force: true });
      console.log(`Removed ${installDir}`);
    } else {
      console.log(`Not installed at ${installDir}`);
    }
    return;
  }

  if (cmd === "doctor") {
    const installedManifest = fs.existsSync(path.join(installDir, "plugin.json"));
    const installedHooks = fs.existsSync(path.join(installDir, "hooks.json"));
    const installedDist = path.join(installDir, "dist", "mcp-server.mjs");
    const installedGuard = path.join(installDir, "dist", "pre-tool-guard.mjs");
    const repoDist = path.join(REPO_ROOT, "dist", "mcp-server.mjs");
    const targetDist = fs.existsSync(installedDist) ? installedDist : repoDist;

    let bridgeDoctor = null;
    if (fs.existsSync(targetDist)) {
      try {
        const out = execFileSync(process.execPath, [targetDist, "--cli", "doctor"], {
          encoding: "utf8",
          timeout: 8000,
          windowsHide: true,
        });
        bridgeDoctor = JSON.parse(out);
      } catch (err) {
        bridgeDoctor = { error: err instanceof Error ? err.message : String(err) };
      }
    }

    const ls = !projectDir && !targetDir ? await refreshAndCheckLs() : null;
    console.log(
      JSON.stringify(
        {
          nodeVersion: process.version,
          installDir,
          installed: installedManifest,
          hooksInstalled: installedHooks,
          hasDist: fs.existsSync(installedDist) && fs.existsSync(installedGuard),
          bridgeDoctor,
          ...(ls ? { ls } : {}),
        },
        null,
        2,
      ),
    );
    return;
  }

  console.error(`Unknown subcommand: ${cmd}. Run with --help to see supported commands.`);
  process.exit(1);
}

void main();
