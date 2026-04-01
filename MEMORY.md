# MEMORY

Last updated: 2026-04-01 15:06:09 +03:00

## Purpose
Compact handoff for no-context agents working in `D:\Code\CodexWindowsPort`.

## Current Objective
Keep the Windows rebuild path working for the latest root DMG and preserve the bundle-drift fixes that made `26.325.31654` build successfully.

## Current Snapshot
- Branch: `main`
- HEAD: `37bc1aa9ff1dd75cc0f715d5c5b618413c1f5596`
- Repo package metadata:
  - `version=26.325.31654`
  - `main=src/.vite/build/bootstrap.js`
  - `codexBuildNumber=1272`
- Fresh root DMG used for the last successful build:
  - `D:\Code\CodexWindowsPort\Codex.dmg`
  - size: `188,633,352`
  - timestamp: `2026-03-31 11:07:16 +03:00`
- Latest successful Windows artifacts:
  - `D:\Code\CodexWindowsPort\out\Codex-win32-x64\Codex.exe`
  - `D:\Code\CodexWindowsPort\out\make\squirrel.windows\x64\Codex-26.325.31654 Setup.exe`
  - `D:\Code\CodexWindowsPort\out\make\squirrel.windows\x64\Codex-26.325.31654-full.nupkg`
  - `D:\Code\CodexWindowsPort\out\make\squirrel.windows\x64\RELEASES`
- Working tree at last check:
  - modified: `README.md`
  - modified: `package.json`
  - modified: `scripts/patch-copyright.js`
  - modified: `scripts/patch-desktop-thread-source-kinds.js`
  - modified: `scripts/patch-disable-update-required.js`
  - modified: `scripts/patch-i18n.js`
  - modified: `scripts/sync-dmg-package-metadata.js`
  - untracked: `src/webview/apps/cmder.png`
  - untracked: `src/webview/apps/microsoft-terminal.png`
  - untracked: `src/webview/apps/phpstorm.png`
  - untracked: `src/webview/apps/rider.png`

## Durable Build Entry
- Preferred command in this environment:
```powershell
volta run --node 20.11.1 --npm 10.2.4 npm run build:win-from-dmg -- --DmgPath .\Codex.dmg
```
- Why:
  - ambient `node 25.x` can break the Forge zip step via `cross-zip`
  - repo is pinned to Volta `node 20.11.1` / `npm 10.2.4`

## What Must Stay Working
1. `scripts/patch-windows-env-persistence.js`
- Marker: `CODEX_WINDOWS_ENV_PATCH_CODEX_CLI_PATH_FIX7`
- Purpose:
  - normalize Windows env/PATH
  - prefer shared `CODEX_HOME`
  - resolve `CODEX_CLI_PATH` to a real CLI exe, never `codex.cmd` and never the Desktop GUI exe

2. `scripts/patch-desktop-thread-source-kinds.js`
- Markers:
  - `CODEX_THREAD_SOURCE_KINDS_PATCH`
  - `CODEX_WINDOWS_CWD_NORMALIZE_PATCH`
- Purpose:
  - force `thread/list` source kinds to include `["vscode","cli"]`
  - normalize Windows cwd/device-prefixed paths
  - patch current split bundle layout directly in `app-server-manager-hooks-*.js`
  - avoid invalid JS variable collisions in the emitted normalization code

3. `scripts/patch-disable-update-required.js`
- Marker: `CODEX_UPDATE_REQUIRED_PATCH`
- Purpose:
  - disable the blocking update-required rollout gate
  - must handle both direct gate calls and cached-variable gate-id shapes

4. `scripts/patch-i18n.js`
- Purpose:
  - force-enable `enable_i18n`
  - must handle string literals and no-expression template literals

5. `scripts/patch-copyright.js`
- Purpose:
  - patch `© OpenAI` to `© OpenAI · Cometix Space`
  - must handle string literals and no-expression template literals

6. `scripts/sync-dmg-package-metadata.js`
- Purpose:
  - sync upstream package metadata from imported DMG
  - must preserve `main=src/.vite/build/bootstrap.js` when upstream declares `.vite/build/bootstrap.js`

## Problem -> Signal -> Fix Ledger
1. Missing CLI sessions in desktop
- Signal:
  - desktop showed only a subset of threads
- Cause:
  - app-server used an embedded/older CLI view of threads
- Fix:
  - force `thread/list` source kinds to include CLI threads
  - normalize Windows cwd matching
- File:
  - `scripts/patch-desktop-thread-source-kinds.js`

2. `spawn EINVAL`
- Signal:
  - app-server launch failed immediately on Windows
- Cause:
  - `CODEX_CLI_PATH` pointed at `codex.cmd`
- Fix:
  - never use wrapper scripts for the spawned app-server target
  - require a real `codex.exe`
- File:
  - `scripts/patch-windows-env-persistence.js`

3. Multi-window/login-loop failure
- Signal:
  - repeated reconnects, extra windows, log lines like `Launching app ...`
- Cause:
  - desktop GUI exe was spawned as the app-server target
- Fix:
  - explicitly reject Desktop `Codex.exe` as `CODEX_CLI_PATH`
- File:
  - `scripts/patch-windows-env-persistence.js`

4. Bundle drift in thread patcher
- Signal:
  - patcher could not find `thread/list` or `sourceKinds`
- Cause:
  - callsites moved out of `index-*.js` into `app-server-manager-hooks-*.js`
  - current bundle may use imported aliases rather than local `=[]`
- Fix:
  - scan relevant JS assets and patch callsites directly
- File:
  - `scripts/patch-desktop-thread-source-kinds.js`

5. Blank renderer / blank window
- Signal:
  - renderer `SyntaxError: Identifier 'e' has already been declared`
- Cause:
  - earlier Windows cwd normalization patch emitted invalid JS like `function wc(e){let e=Ec(e);...}`
- Fix:
  - use collision-proof temp variable
  - rewrite already-marked legacy bad patch code instead of skipping by marker alone
- File:
  - `scripts/patch-desktop-thread-source-kinds.js`

6. Missing `tslib` in installed/package app
- Signal:
  - runtime error `Cannot find module 'tslib'`
- Cause:
  - imported upstream main bundle required `tslib`, but packaging pruned it
- Fix:
  - add `tslib` to `package.json`
  - keep `tslib` in the prune whitelist in `forge.config.js`
- Files:
  - `package.json`
  - `forge.config.js`

7. Upstream entry-point drift
- Signal:
  - Electron Packager failed because repo pointed at `src/.vite/build/main.js`
- Cause:
  - newer upstream DMGs declare `.vite/build/bootstrap.js`
- Fix:
  - sync upstream `main` into repo metadata with `src/` prefix
- File:
  - `scripts/sync-dmg-package-metadata.js`

8. New DMG `26.325.31654` broke three patchers
- Signal:
  - `No copyright property nodes found.`
  - `Could not find "enable_i18n" feature flag.`
  - `Could not find sunset gate calls for rollout id 2929582856.`
- Cause:
  - minified bundle changed to template-literal keys/values and cached gate-id var usage
- Fix:
  - broaden matchers in:
    - `scripts/patch-copyright.js`
    - `scripts/patch-i18n.js`
    - `scripts/patch-disable-update-required.js`

9. Forge `spawn EPERM`
- Signal:
  - packaging failed during rebuild hook
- Cause:
  - environment/sandbox restriction, not app code
- Fix:
  - rerun outside sandbox before debugging repo changes

10. Ambient Node 25 zip failure
- Signal:
  - `The property 'options.recursive' is no longer supported. Received true`
  - stack into `node_modules\cross-zip\index.js`
- Cause:
  - Forge zip maker still relies on old `fs.rmdir(..., { recursive: true })` behavior
- Fix:
  - run the build with repo-pinned Volta Node 20 / npm 10
- Command:
```powershell
volta run --node 20.11.1 --npm 10.2.4 npm run build:win-from-dmg -- --DmgPath .\Codex.dmg
```

11. PowerShell `npm` shim failure
- Signal:
  - missing `npm-prefix.js`
  - `Could not determine Node.js install directory`
- Cause:
  - broken Volta PowerShell `npm.ps1` shim in this shell
- Fix:
  - use `npm.cmd` or `volta run ... npm ...`

## Verification Signals
- In `out\Codex-win32-x64\resources\app.asar`, expect:
  - `CODEX_WINDOWS_ENV_PATCH_CODEX_CLI_PATH_FIX7`
  - `CODEX_THREAD_SOURCE_KINDS_PATCH`
  - `CODEX_UPDATE_REQUIRED_PATCH`
- Healthy runtime should not show:
  - `stdio_transport_spawned ... executablePath=...\\app-...\\Codex.exe`
- When validating the renderer blank-window fix:
  - no `Identifier 'e' has already been declared`

## Quick Commands
- Build:
```powershell
volta run --node 20.11.1 --npm 10.2.4 npm run build:win-from-dmg -- --DmgPath .\Codex.dmg
```
- Patch checks:
```powershell
node scripts/patch-windows-env-persistence.js --check
node scripts/patch-desktop-thread-source-kinds.js --check
node scripts/patch-disable-update-required.js --check
node scripts/patch-i18n.js --check
node scripts/patch-copyright.js --check
```
- Marker checks:
```powershell
rg -a -n -F "CODEX_WINDOWS_ENV_PATCH_CODEX_CLI_PATH_FIX7" out/Codex-win32-x64/resources/app.asar
rg -a -n -F "CODEX_THREAD_SOURCE_KINDS_PATCH" out/Codex-win32-x64/resources/app.asar
rg -a -n -F "CODEX_UPDATE_REQUIRED_PATCH" out/Codex-win32-x64/resources/app.asar
```

## Last Successful 2026-04-01 Run
- Backed up user icons before import:
  - `D:\Code\CodexWindowsPort\out\preserve-user-webview-icons-20260401-144738`
- Failed attempts and useful logs:
  - `out\build-win-from-dmg-20260401-1447.log`
    - bad PowerShell `npm` shim
  - `out\build-win-from-dmg-20260401-1448-npmcmd.log`
    - exposed real DMG `26.325.31654` bundle drift in patch scripts
  - `out\build-win-from-dmg-20260401-1454-npmcmd.log`
    - ambient Node 25 failed in `cross-zip`
- Successful log:
  - `out\build-win-from-dmg-20260401-1458-volta.log`
- Result:
  - full rebuild from DMG succeeded
  - markers verified in packaged `app.asar`
  - user icons still present in `src\webview\apps`

## Do Not Retry Blindly
1. Do not set `CODEX_CLI_PATH` to `codex.cmd`.
2. Do not allow Desktop `Codex.exe` to be used as the app-server target.
3. Do not assume installer replacement succeeded when version is unchanged; verify markers/logs.
4. Do not hardcode bundle symbol names; DMG minified shapes drift frequently.
5. Do not trust `CODEX_WINDOWS_CWD_NORMALIZE_PATCH` marker alone; legacy bad code may still be present.
6. Do not verify dirty-root DMG imports casually; the import replaces `src\.vite\build` and `src\webview`.
7. Do not use quoted wildcard paths directly with `rg` on Windows PowerShell; use `Get-ChildItem` or `rg --glob`.
8. Do not use junctioned `node_modules` for Electron packaging verification.
9. Do not forget to whitelist runtime dependencies like `tslib` in `forge.config.js`.
10. Do not treat `spawn EPERM` during Forge rebuild as app-code breakage before retrying outside sandbox.
11. Do not treat `cross-zip` failures under ambient `node 25.x` as repo regressions first; use the pinned Volta toolchain.
12. Do not rely on local Playwright browser download discovery here unless Chrome is installed in that environment.

## Next Agent Checklist
1. Read this file first.
2. Preserve untracked `src\webview\apps\*.png` before any DMG import that touches `src\webview`.
3. Prefer the pinned Volta build command.
4. If build fails, classify it as:
   - environment shim/toolchain issue
   - Forge environment restriction
   - upstream DMG bundle drift
   - runtime packaging regression
5. Compare the failure against the ledger above before inventing a new fix.

## Current PR Session
- Goal:
  - move the current dirty `main` changes into a dedicated PR, merge it, then sync local `main` to `origin/main`
- GitHub preflight on `2026-04-01 15:06:09 +03:00`:
  - `gh auth status -h github.com` passed with active `tinneua` account
  - `git ls-remote origin` succeeded
- Branch created:
  - `fix/windows-dmg-build-26-325-31654`
