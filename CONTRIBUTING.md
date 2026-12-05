# Contributing to `agy-cua-desktop`

Thanks for contributing! `agy-cua-desktop` follows a **`main` + `dev`** branching model so `main` stays releasable and safe for one-command installers (`install.sh` / `install.ps1`) and direct `git clone` users.

## Branching Model

| Branch | Role | Protection |
| :--- | :--- | :--- |
| `main` | Stable released code only (`vX.Y.Z` tags) | Protected: PR + passing Linux/macOS/Windows CI required; no direct push or force-push |
| `dev` | Active integration branch for upcoming releases | Default target for feature/fix PRs |
| `feat/*`, `fix/*`, `docs/*` | Short-lived topic branches branched from `dev` | Deleted after PR merge |

## Submitting a Pull Request

1. Branch off `dev`:
   ```bash
   git checkout dev && git pull origin dev
   git checkout -b feat/your-topic
   ```
2. Make your edits and verify locally:
   ```bash
   npm run typecheck
   npm run build
   npm test
   ```
3. Commit rebuilt `dist/*.mjs` bundles alongside `src/` changes (CI verifies `git diff --exit-code -- dist/`).
4. Open a PR targeting **`dev`**.

## Release Flow (Maintainers)

1. Bump `version` consistently in `package.json`, `package-lock.json`, `plugin.json`, and `SERVER_VERSION` in `src/mcp-server.ts`, add `## [X.Y.Z] - YYYY-MM-DD` to `CHANGELOG.md`, run `npm run typecheck && npm run build && npm test`, and commit.
2. Merge `dev` -> `main` via PR (use a merge commit so commit ancestry stays intact).
3. Tag `main` and push:
   ```bash
   git checkout main && git pull origin main
   git tag -a vX.Y.Z -m "Release vX.Y.Z" && git push origin vX.Y.Z
   ```
   Pushing `vX.Y.Z` triggers `.github/workflows/release.yml`, verifying version parity, running CI checks, generating `SHA256SUMS.txt` + SLSA build provenance attestations, and publishing the GitHub Release (plus optional npm OIDC publish when `NPM_TRUSTED_PUBLISHING=true`).
