import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { DriverBinaryInfo, DriverRuntimeProbe } from "./types.js";

const execFileAsync = promisify(execFile);

export function getHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  if (process.platform === "win32") {
    const driveHome =
      env.HOMEDRIVE && env.HOMEPATH ? `${env.HOMEDRIVE}${env.HOMEPATH}` : "";
    return env.USERPROFILE || driveHome || env.HOME || os.homedir();
  }
  return env.HOME || env.USERPROFILE || os.homedir();
}

function isRegularExecutable(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

export function isNodeScriptBinary(binPath: string): boolean {
  const lower = binPath.toLowerCase();
  return lower.endsWith(".mjs") || lower.endsWith(".js");
}

export function readDriverVersion(binPath: string): string | null {
  try {
    const cmd = isNodeScriptBinary(binPath) ? process.execPath : binPath;
    const args = isNodeScriptBinary(binPath) ? [binPath, "--version"] : ["--version"];
    const out = execFileSync(cmd, args, {
      timeout: 2500,
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const trimmed = String(out || "").trim();
    return trimmed || null;
  } catch {
    return null;
  }
}

export function locateCuaDriver(
  explicitPath?: string | null,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): DriverBinaryInfo {
  const checkedPaths: string[] = [];
  const home = getHomeDir(env);
  const exeName = platform === "win32" ? "cua-driver.exe" : "cua-driver";

  const candidates: Array<{ source: string; filePath: string }> = [];

  const envBin = (explicitPath || env.AGY_CUA_DRIVER_BIN || "").trim();
  if (envBin) {
    candidates.push({ source: "override", filePath: envBin });
  }

  if (platform === "win32") {
    const localAppData =
      env.LOCALAPPDATA?.trim() || path.join(home, "AppData", "Local");
    candidates.push(
      {
        source: "win32:localappdata",
        filePath: path.join(
          localAppData,
          "Programs",
          "Cua",
          "cua-driver",
          "bin",
          "cua-driver.exe",
        ),
      },
      {
        source: "win32:cua-current",
        filePath: path.join(home, ".cua-driver", "packages", "current", "cua-driver.exe"),
      },
      {
        source: "win32:local-bin",
        filePath: path.join(home, ".local", "bin", "cua-driver.exe"),
      },
    );
  } else if (platform === "darwin") {
    candidates.push(
      {
        source: "darwin:app",
        filePath: "/Applications/CuaDriver.app/Contents/MacOS/cua-driver",
      },
      {
        source: "darwin:local-bin",
        filePath: path.join(home, ".local", "bin", "cua-driver"),
      },
      {
        source: "darwin:homebrew",
        filePath: "/opt/homebrew/bin/cua-driver",
      },
      {
        source: "darwin:usr-local",
        filePath: "/usr/local/bin/cua-driver",
      },
    );
  } else {
    candidates.push(
      {
        source: "posix:local-bin",
        filePath: path.join(home, ".local", "bin", "cua-driver"),
      },
      {
        source: "posix:usr-local",
        filePath: "/usr/local/bin/cua-driver",
      },
      {
        source: "posix:usr-bin",
        filePath: "/usr/bin/cua-driver",
      },
    );
  }

  const rawPath = env.PATH || env.Path || "";
  for (const dir of rawPath.split(path.delimiter)) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    candidates.push({
      source: "PATH",
      filePath: path.join(trimmed, exeName),
    });
  }

  const seen = new Set<string>();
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
        checkedPaths,
      };
    }
  }

  return {
    found: false,
    path: null,
    source: "none",
    version: null,
    checkedPaths,
  };
}

async function runQuickCliProbe(
  binPath: string,
  args: string[],
): Promise<string | null> {
  try {
    const cmd = isNodeScriptBinary(binPath) ? process.execPath : binPath;
    const finalArgs = isNodeScriptBinary(binPath) ? [binPath, ...args] : args;
    const { stdout, stderr } = await execFileAsync(cmd, finalArgs, {
      timeout: 2500,
      encoding: "utf8",
      windowsHide: true,
    });
    const combined = `${stdout || ""}\n${stderr || ""}`.trim();
    return combined || null;
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    const combined = `${e.stdout || ""}\n${e.stderr || ""}`.trim();
    return combined || e.message || null;
  }
}

export async function probeDriverRuntime(
  binPath: string,
  platform: NodeJS.Platform = process.platform,
): Promise<DriverRuntimeProbe> {
  const statusPromise = runQuickCliProbe(binPath, ["status"]);
  const autostartPromise =
    platform === "win32"
      ? runQuickCliProbe(binPath, ["autostart", "status"])
      : Promise.resolve(null);
  const permsPromise =
    platform === "darwin"
      ? runQuickCliProbe(binPath, ["permissions", "status"])
      : Promise.resolve(null);

  const [daemonStatus, autostartStatus, permissionsStatus] = await Promise.all([
    statusPromise,
    autostartPromise,
    permsPromise,
  ]);

  return {
    daemonStatus,
    autostartStatus,
    permissionsStatus,
  };
}

export function parseDaemonSocketFromStatus(statusText: string | null): string | null {
  if (!statusText) return null;
  if (!/daemon is running/i.test(statusText)) return null;
  const match = /^\s*socket:\s*(.+?)\s*$/im.exec(statusText);
  return match?.[1]?.trim() || null;
}

export async function detectRunningDaemonSocket(
  binPath: string,
): Promise<string | null> {
  const statusText = await runQuickCliProbe(binPath, ["status"]);
  return parseDaemonSocketFromStatus(statusText);
}
