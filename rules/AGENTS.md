# agy-cua-desktop Routing & Script-First Rules

1. **5-Tier Script-First Speed Hierarchy (Never use slow mouse/vision if a script works)**:
   - **Tier 0 (`<20 ms`)**: Direct file/JSON/SQLite/OpenXML scripts via workspace tools — do not open an editor just to read/write files.
   - **Tier 1 (`<150 ms`)**: Call **`desktop_fast_context`** FIRST on Windows to get open File Explorer paths, selected files, active Word/Excel/PPT doc paths, and window IDs with zero screenshots. Use PowerShell COM (`Shell.Application`, `Marshal::GetActiveObject`) or CLI when applicable.
   - **Tier 2 (`0` screenshots)**: Delegate GUI automation to `cua-operator` using **`run_script`** (`app.query`) or **`run_steps`** (`target-by-name`, `observe`).
   - **Tier 3 (`0` screenshots)**: Refresh UIA trees with `get_window_state(include_screenshot: false, since: "latest", query: ...)`.
   - **Tier 4 (Last resort)**: Enable screenshots / `zoom` / `foreground_fallback: true` only for custom-drawn surfaces or apps rejecting background input.

2. **Browser Surface Boundary**:
   - General web research, testing, and isolated browsing -> Antigravity's built-in **`browser`** subagent.
   - Tabs inside the user's **already-open logged-in local Chrome/Edge** -> lazy `browser_*` tools on **`agy-cua-desktop_cua`**.

3. **Subagent Isolation & Eager Call Hygiene**:
   - Delegate `>=2`-step GUI tasks or any visual loop when main context exceeds `~80k` tokens to `invoke_subagent(TypeName: "cua-operator", Model: "flash", ...)`, returning text-only results (`commandExecutionPolicy: off` isolates visual prompt injection).
   - Always pass a concise `toolSummary` on eager `mcp_agy-cua-desktop_cua_*` calls (`desktop_doctor`, `desktop_fast_context`, `list_windows`, `get_window_state`, `run_steps`, `run_script`, `verify_state`).
   - Emergency halt: `desktop_panic_stop` revokes all active Cua Driver sessions immediately.
