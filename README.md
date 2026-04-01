# Codex Desktop Rebuild (Custom Derivative)

This repository is a heavily modified, one-off derivative of:

- https://github.com/Haleclipse/CodexDesktop-Rebuild

It is intended for custom rebuild workflows, especially Windows rebuilds from DMG inputs.

## Provenance

- Upstream project: `Haleclipse/CodexDesktop-Rebuild` (branch: `master`)
- Upstream reference: https://github.com/Haleclipse/CodexDesktop-Rebuild
- Upstream contributor shown on repo: Haleclipse
- This repository is not affiliated with OpenAI or Cometix Space

See [ATTRIBUTION.md](./ATTRIBUTION.md) for detailed attribution.

## Supported Platforms

| Platform | Architecture | Status |
| -------- | ------------ | ------ |
| macOS    | x64, arm64   | Yes    |
| Windows  | x64          | Yes    |
| Linux    | x64, arm64   | Yes    |

## Build

```bash
npm install
npm run build
```

Platform-specific builds:

```bash
npm run build:mac-x64
npm run build:mac-arm64
npm run build:win-x64
npm run build:linux-x64
npm run build:linux-arm64
```

## Build Windows from DMG

```powershell
npm.cmd run build:win-from-dmg -- --DmgPath .\Codex.dmg
```

```powershell
npm run build:win-from-dmg -- --DmgPath .\Codex.dmg
```

This flow:

- extracts `app.asar` and `notification.wav` from the DMG
- syncs app files into `src/.vite/build` and `src/webview`
- applies patch scripts
- builds `win32-x64` artifacts via Electron Forge

## Development

```bash
npm run dev
```
