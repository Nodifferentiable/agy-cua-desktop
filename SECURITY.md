# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :---: |
| `main` / latest `0.2.x` | :white_check_mark: |
| `< 0.2.0` | :x: |

## Security Model

`agy-cua-desktop` is built to preserve Antigravity's autonomous developer productivity—including **`Turbo`** mode—without sacrificing desktop safety boundaries:

- **Zero runtime dependencies** — pre-built, unminified single-file ESM bundles in `dist/` (`package.json` has zero `dependencies`, eliminating transitive `node_modules` supply-chain risk).
- **100% local execution** — the MCP bridge (`dist/mcp-server.mjs`) and `PreToolUse` hook (`dist/pre-tool-guard.mjs`) run strictly locally over stdio and only execute official `cua-driver` locally on your machine.
- **Self-targeting protection** — mutating, pointer, keyboard, menu, and termination calls targeting `Antigravity` or `cua-driver` processes are blocked at both the `PreToolUse` hook and MCP bridge layers.
- **Password Vault & UAC isolation** — both read (`get_window_state`, `zoom`) and input calls targeting `1Password`, `Bitwarden`, `KeePass`, `KeePassXC`, `Dashlane`, `Enpass`, `consent.exe` (UAC), and `CredentialUIBroker` are denied, and `is_password: true` values in regular windows are masked to `[REDACTED_PASSWORD]`.
- **Irreversible side-effect guard (`force_ask`)** — even when Antigravity `This computer` is set to **`Turbo`**, `PreToolUse` forces a native confirmation prompt on `kill_app` and UI labels matching financial/destructive keywords (payment, wire transfer, checkout, permanent delete, format disk).
- **Visual prompt-injection RCE isolation** — the bundled `cua-operator` subagent enforces `commandExecutionPolicy: off` so untrusted text observed in external windows cannot trigger arbitrary terminal commands.
- **Cursor-collision deferral & emergency halt** — foreground escalations sample `get_cursor_position` across `120 ms` and defer if the user is actively moving the mouse; `desktop_panic_stop` (or `node scripts/install.mjs panic`) immediately runs `cua-driver revoke --all`.
- **Metadata-only ring-buffered audit** — mutating and denied calls append non-sensitive metadata (`ts`, `tool`, `pids`, `decision`, `code`) to `${PLUGIN_DATA}/audit.jsonl` (capped at 512 KB, never storing passwords, typed text, or screenshots).

## 2-Minute Independent Audit

1. **Verify reproducible bundles (`dist/` == `src/`)**:
   ```bash
   git clone --branch v0.2.0 --depth 1 https://github.com/antigravity-plugins/agy-cua-desktop.git
   cd agy-cua-desktop && npm ci && npm run build && git diff --exit-code -- dist/
   ```
2. **Inspect outbound network / process sinks**:
   ```bash
   rg "fetch\(|https?://|http\.request|net\.connect|child_process" src/
   ```
   Confirm `src/` makes zero external HTTP calls; only `scripts/install.mjs` touches `localhost` Antigravity Language Server RPC (`GetAllPlugins`, `RefreshMcpServers`, `GetMcpServerStates`) or invokes the official `cua.ai/driver` installer when `install-driver` is explicitly requested.
3. **Lock down policy mode (optional)**:
   ```bash
   # Switch to strict background-only (disables foreground_fallback and browser_* tools)
   node ~/.gemini/config/plugins/agy-cua-desktop/scripts/install.mjs config --mode strict-background
   ```

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for suspected security vulnerabilities.

Instead, report vulnerabilities privately via **GitHub Security Advisories**:

- https://github.com/antigravity-plugins/agy-cua-desktop/security/advisories/new
