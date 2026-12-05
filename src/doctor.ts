import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  locateCuaDriver,
  parseDaemonSocketFromStatus,
  probeDriverRuntime,
} from "./driver-locator.js";
import { resolveAuditLogPath } from "./policy.js";
import type { DesktopPolicyConfig } from "./types.js";

export interface DoctorReport {
  ok: boolean;
  summary: string;
  report: {
    platform: NodeJS.Platform;
    nodeVersion: string;
    driver: {
      found: boolean;
      path: string | null;
      source: string;
      version: string | null;
      checkedPaths: string[];
    };
    runtime: {
      daemonStatus: string | null;
      detectedDaemonSocket: string | null;
      autostartStatus: string | null;
      permissionsStatus: string | null;
    } | null;
    policy: {
      policyMode: string;
      allowForeground: boolean;
      enableBrowserTools: boolean;
      exposeAllTools: boolean;
      textOnly: boolean;
      maxTextBytes: number;
      collisionCheckMs: number;
      socket: string | null;
      configPath: string | null;
      configLoaded: boolean;
      auditLogPath: string;
      hooksActive: boolean;
    };
    turboPosture: string;
    antigravityDesktopPermissions: {
      allow: string[];
      ask: string[];
      deny: string[];
      whereToSet: string;
    };
    nextSteps: string[];
  };
}

function detectHooksInstalled(): boolean {
  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
      path.resolve(dir, "..", "hooks.json"),
      path.resolve(dir, "hooks.json"),
      process.env.PLUGIN_ROOT ? path.join(process.env.PLUGIN_ROOT, "hooks.json") : "",
    ].filter(Boolean);
    return candidates.some((p) => fs.existsSync(p));
  } catch {
    return false;
  }
}

export async function runDesktopDoctor(
  policy: DesktopPolicyConfig,
  platform: NodeJS.Platform = process.platform,
): Promise<DoctorReport> {
  const binInfo = locateCuaDriver(policy.driverBin, process.env, platform);
  const rawRuntime =
    binInfo.found && binInfo.path
      ? await probeDriverRuntime(binInfo.path, platform)
      : null;
  const runtime = rawRuntime
    ? {
        ...rawRuntime,
        detectedDaemonSocket: parseDaemonSocketFromStatus(rawRuntime.daemonStatus),
      }
    : null;

  const hooksActive = detectHooksInstalled();
  const auditLogPath = resolveAuditLogPath();

  const nextSteps: string[] = [];
  if (!binInfo.found) {
    if (platform === "win32") {
      nextSteps.push(
        "Install Cua Driver on Windows PowerShell: irm https://cua.ai/driver/install.ps1 | iex",
      );
      nextSteps.push(
        "Enable Windows background autostart: cua-driver autostart enable ; cua-driver autostart kick",
      );
    } else if (platform === "darwin") {
      nextSteps.push(
        'Install Cua Driver on macOS: /bin/bash -c "$(curl -fsSL https://cua.ai/driver/install.sh)"',
      );
      nextSteps.push("Grant Accessibility & Screen Recording: cua-driver permissions grant");
    } else {
      nextSteps.push(
        'Install Cua Driver on Linux: /bin/bash -c "$(curl -fsSL https://cua.ai/driver/install.sh)"',
      );
      nextSteps.push("Start daemon inside X11/XWayland desktop session: cua-driver serve");
    }
  } else {
    if (
      platform === "win32" &&
      runtime?.autostartStatus &&
      /not|disabled|stopped|missing/i.test(runtime.autostartStatus)
    ) {
      nextSteps.push(
        "Windows autostart does not look active yet. Recommended: cua-driver autostart enable ; cua-driver autostart kick",
      );
    }
    if (
      platform === "darwin" &&
      runtime?.permissionsStatus &&
      /denied|missing|not granted|false/i.test(runtime.permissionsStatus)
    ) {
      nextSteps.push(
        "Grant macOS Accessibility & Screen Recording permissions: cua-driver permissions grant",
      );
    }
  }

  nextSteps.push(
    "If you use Antigravity Desktop Turbo mode, zero manual Tool permissions setup is required: built-in PreToolUse hook + Bridge policy handle force_ask confirmations and self/vault protection automatically.",
  );

  const summary = binInfo.found
    ? `Cua Driver ready (${binInfo.version || "unknown version"}) at ${binInfo.path}. policyMode=${policy.policyMode}, hooks=${hooksActive}, maxTextBytes=${policy.maxTextBytes}.`
    : "Cua Driver binary was NOT found on this machine. Run the install command in nextSteps.";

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
        hooksActive,
      },
      turboPosture:
        "Turbo-ready: PreToolUse hook enforces force_ask on kill_app & irreversible financial/destructive labels, while MCP bridge enforces self/vault isolation, password redaction, cursor-collision guard, and audit logging.",
      antigravityDesktopPermissions: {
        allow: ["mcp(agy-cua-desktop_cua/*)"],
        ask: ["mcp(agy-cua-desktop_cua/kill_app)"],
        deny: [
          "mcp(agy-cua-desktop_cua/shell_execute)",
          "mcp(agy-cua-desktop_cua/install_extension)",
        ],
        whereToSet:
          "Optional if NOT using Turbo mode: Antigravity Desktop -> Settings -> General -> Permissions -> Advanced -> Tool permissions",
      },
      nextSteps,
    },
  };
}
