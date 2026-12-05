import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { classifyTargetProtection } from "./policy.js";
import type { TargetProtection } from "./types.js";

const execFileAsync = promisify(execFile);

export interface FastContextWindowSummary {
  pid: number;
  window_id?: number;
  app_name: string;
  title: string;
  is_on_screen?: boolean;
  minimized?: boolean;
  protection: TargetProtection;
}

export interface FastContextExplorerWindow {
  title: string;
  path: string;
  selectedItems: string[];
}

export interface FastContextOfficeDoc {
  app: "Excel" | "Word" | "PowerPoint";
  name: string;
  fullName: string;
  activeSheet?: string;
}

export interface FastContextClipboardMeta {
  hasText: boolean;
  hasImage: boolean;
  hasFileDrop: boolean;
  fileDropPaths: string[];
}

export interface DesktopFastContextResult {
  platform: NodeJS.Platform;
  elapsedMs: number;
  driverConnected: boolean;
  windows: FastContextWindowSummary[];
  explorerWindows: FastContextExplorerWindow[];
  officeDocuments: FastContextOfficeDoc[];
  clipboardMeta: FastContextClipboardMeta | null;
  note?: string;
}

function encodePowerShellScript(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

function buildWindowsProbeScript(includeOffice: boolean): string {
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
${
  includeOffice
    ? `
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
`
    : ""
}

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

function summarizeWindows(windowsFromDriver: unknown[]): FastContextWindowSummary[] {
  const summaries: FastContextWindowSummary[] = [];
  for (const item of windowsFromDriver) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const pid = typeof rec.pid === "number" ? rec.pid : 0;
    const windowId = typeof rec.window_id === "number" ? rec.window_id : undefined;
    const appName = typeof rec.app_name === "string" ? rec.app_name : "";
    const title = typeof rec.title === "string" ? rec.title : "";
    const isOnScreen =
      typeof rec.is_on_screen === "boolean" ? rec.is_on_screen : undefined;
    const minimized = typeof rec.minimized === "boolean" ? rec.minimized : undefined;
    if (!pid && !appName && !title) continue;

    summaries.push({
      pid,
      ...(windowId !== undefined ? { window_id: windowId } : {}),
      app_name: appName,
      title,
      ...(isOnScreen !== undefined ? { is_on_screen: isOnScreen } : {}),
      ...(minimized !== undefined ? { minimized } : {}),
      protection: classifyTargetProtection(appName, title),
    });
  }
  return summaries;
}

export async function collectDesktopFastContext(options: {
  includeOffice?: boolean;
  driverConnected?: boolean;
  windowsFromDriver?: unknown[];
  platform?: NodeJS.Platform;
}): Promise<DesktopFastContextResult> {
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
      note:
        "COM Explorer/Office introspection is Windows-only; on macOS/Linux use list_windows + get_window_state(include_screenshot:false) or shell/osascript.",
    };
  }

  let explorerWindows: FastContextExplorerWindow[] = [];
  let officeDocuments: FastContextOfficeDoc[] = [];
  let clipboardMeta: FastContextClipboardMeta | null = null;
  let note: string | undefined;

  try {
    const encoded = encodePowerShellScript(buildWindowsProbeScript(includeOffice));
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Sta",
        "-WindowStyle",
        "Hidden",
        "-EncodedCommand",
        encoded,
      ],
      {
        timeout: 4000,
        encoding: "utf8",
        windowsHide: true,
        maxBuffer: 1024 * 1024,
      },
    );

    const raw = String(stdout || "").trim();
    if (raw) {
      const parsed = JSON.parse(raw) as {
        explorerWindows?: FastContextExplorerWindow[];
        officeDocuments?: FastContextOfficeDoc[];
        clipboardMeta?: FastContextClipboardMeta | null;
      };
      explorerWindows = Array.isArray(parsed.explorerWindows)
        ? parsed.explorerWindows
        : [];
      officeDocuments = Array.isArray(parsed.officeDocuments)
        ? parsed.officeDocuments
        : [];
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
    ...(note ? { note } : {}),
  };
}
