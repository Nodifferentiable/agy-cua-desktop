# Changelog

All notable changes to **`agy-cua-desktop`** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [0.2.0] - 2026-12-06

### Added
- **Script-first zero-screenshot introspection (`desktop_fast_context`)**: New Eager tool that inspects visible windows (annotated with `protection: "none" | "self" | "vault"`), open Windows File Explorer folder paths & highlighted file selections via `Shell.Application` COM, running Excel/Word/PowerPoint documents via `Marshal::GetActiveObject`, and safe clipboard format metadata in one fast non-intrusive call.
- **Turbo-ready `PreToolUse` safety hook (`hooks.json` -> `dist/pre-tool-guard.mjs`)**: Zero manual `Tool permissions` setup required; automatically enforces `force_ask` confirmation cards on `kill_app` and irreversible payment/transfer/permanent-delete UI targets even under Antigravity `Turbo` mode, while silently passing routine operations.
- **Self-targeting, Vault/UAC isolation, and password redaction (`src/policy.ts`)**: Hard-blocks mutations/`kill_app` against `Antigravity.exe` / `cua-driver.exe`, blocks read & input access on `1Password` / `Bitwarden` / `KeePass` / `consent.exe` / `CredentialUIBroker`, masks `[REDACTED_PASSWORD]` in returned UIA rows & structured elements, and writes 512 KB ring-buffered metadata logs to `${PLUGIN_DATA}/audit.jsonl`.
- **Smart foreground collision guard & emergency kill-switch (`desktop_panic_stop`)**: Default `policyMode: "smart"` unlocks `foreground_fallback: true` (with a `120 ms` physical cursor movement deferral check) and lazy local Chrome/Edge `browser_*` tools, plus lazy `desktop_panic_stop` (`cua-driver revoke --all`).
- **Full CLI, remote one-command installers, and GitHub CI/Release pipelines**: Added `config`, `panic`, `mcp`, `mcp-config`, `--project`, `install.ps1` / `install.sh` remote clone support, `AGENTS.local.md` preservation on update, adaptive light/dark SVG diagrams, `Dockerfile`, `.github` Dependabot/PR/Issue templates, and GitHub Actions CI + SLSA provenance release workflows.
- **Guardrail & isolation hardening**: Added sibling `PLUGIN_DATA` guard in `resolveAuditLogPath`, nested `target` string protection in `policy.ts`, selector-`text` scanning in `PreToolUse` (`click` vs typing tools), `PATH` fallback in `install.mjs` driver lookup, and skipped live LS probing cleanly when `ANTIGRAVITY_LS_ADDRESS` is unset.

### Fixed
- **Eager `get_window_state` silent drop**: Compressed Eager tool descriptions to `158–326` characters (`get_window_state` cut from `4,656` down to `305` chars), fixing Gemini's 4,096-character declaration limit drop and saving ~1,800 Schema tokens per turn.
- **Visual prompt-injection RCE isolation**: Set `commandExecutionPolicy: off` in `agents/cua-operator.md`.

---

## [0.1.0] - 2026-12-06

### Added
- Initial release of `agy-cua-desktop` wrapping official `cua-driver` (`0.35.2+`, verified on `0.73.1`) for Antigravity Desktop, CLI, and IDE.
- Automatic discovery of `cua-driver` binary and live Windows daemon named pipe (`\\.\pipe\cua-driver`), dual NDJSON / `Content-Length` stdio MCP server, `toolSummary` stripping, UTF-8 safe `28 KB` output bounding, `cua-operator` subagent, `cua-desktop` skill, and `desktop_doctor` diagnostic tool.
