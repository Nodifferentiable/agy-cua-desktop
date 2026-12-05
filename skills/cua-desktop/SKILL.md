---
name: cua-desktop
description: >-
  Script-first, background-first desktop automation on Windows, macOS, and Linux
  via Cua Driver (agy-cua-desktop_cua). Use when inspecting open Explorer/Office
  context (desktop_fast_context), automating native Win32/WPF/WinUI/Electron apps,
  driving logged-in local Chrome/Edge tabs, or diagnosing Turbo guardrails.
---

# Cua Desktop Automation Guide (`cua-desktop` v0.2.0)

`agy-cua-desktop` wraps official Cua Driver under MCP server `agy-cua-desktop_cua` with compact Eager schemas, script-first COM introspection, `Turbo`-ready `PreToolUse` confirmations, and self/vault safety guardrails.

## 1. 5-Tier Script-First Speed Decision Tree

Always pick the fastest tier that solves the task:
1. **Tier 0 — Direct File / CLI (`<20 ms`)**: Read/write files, configs, logs, `.xlsx`/`.docx`/SQLite directly without opening GUI apps.
2. **Tier 1 — Zero-Screenshot COM Context (`desktop_fast_context`, `<150 ms`)**:
   - Returns visible windows (marked with `protection: "none" | "self" | "vault"`), open **File Explorer folder paths & highlighted `selectedItems`**, active **Excel/Word/PowerPoint** workbook/doc names via `Marshal::GetActiveObject`, and safe clipboard format metadata (`hasText`, `hasImage`, `fileDropPaths`).
   - When the user says *"handle the selected file in Explorer"* or *"summarize the open Excel sheet"*, call `desktop_fast_context` and process the file directly via script!
3. **Tier 2 — Headless `run_script` / `run_steps` (`0` screenshots)**:
   - Use `run_script` (`const app = await cua.getApp({pid, windowId}); await app.query({role, name, text})`) or `run_steps` (`{click: {app, role, name}}` + `observe: {}`) to drive UIA controls in one round trip.
4. **Tier 3 — Incremental UIA Tree (`0` screenshots)**:
   - `get_window_state(pid, window_id, include_screenshot: false, since: "latest", query: "kw1|kw2")` returns only changed UIA rows or filtered subtrees.
5. **Tier 4 — Visual Grounding & Smart Foreground (Fallback)**:
   - Pass `include_screenshot: true` or `zoom` for Canvas/WebGL/custom controls.
   - In default `policyMode: "smart"`, `run_steps(foreground_fallback: true)` is allowed when background input is refused, and automatically checks `get_cursor_position` across `120ms` to defer if the user is actively moving the mouse.

## 2. Browser Boundary

- **Built-in `browser` subagent**: Default for general web tasks, URLs, and isolated web playtesting.
- **Lazy `browser_*` tools (`agy-cua-desktop_cua`)**: Unlocked in `"smart"` mode for tabs inside the user's already-logged-in local Chrome/Edge windows (`browser_prepare`, `get_browser_state`, `browser_click`, `browser_type`, `browser_navigate`, etc.).

## 3. Built-In Safety Guardrails (`Turbo`-Ready, Zero Manual Setup)

- **Self-Targeting Block**: Mutating/input/`kill_app` calls targeting `Antigravity.exe` or `cua-driver.exe` are blocked.
- **Vault & UAC Block**: Both read (`get_window_state`, `zoom`) and input calls targeting `1Password`, `Bitwarden`, `KeePass`, `consent.exe` (UAC), or `CredentialUIBroker` are blocked; password fields are masked to `[REDACTED_PASSWORD]`.
- **`PreToolUse` `force_ask` Hook**: Even under Antigravity `Turbo` mode, `kill_app` and UI labels matching payment/transfer/permanent-delete prompt a native confirmation card.
- **Visual Prompt-Injection Isolation**: `cua-operator` runs with `commandExecutionPolicy: off`.
- **Emergency Kill-Switch & Audit**: Call lazy `desktop_panic_stop` to revoke all sessions immediately; metadata audit logs live at `${PLUGIN_DATA}/audit.jsonl`.

## 4. Configuration Overrides (`~/.gemini/config/agy-cua-desktop.json`)

```json
{
  "policyMode": "smart",
  "enableBrowserTools": true,
  "textOnly": false,
  "maxTextBytes": 28672,
  "collisionCheckMs": 120
}
```
(`policyMode`: `"smart"` | `"strict-background"` | `"unrestricted"`.)
