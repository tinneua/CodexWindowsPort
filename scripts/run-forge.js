#!/usr/bin/env node
/**
 * Runs Electron Forge with a sanitized environment so native rebuilds are
 * stable even when launched from wrapped shells/editors.
 */

const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

const forgeCli = path.join(
  __dirname,
  "..",
  "node_modules",
  "@electron-forge",
  "cli",
  "dist",
  "electron-forge.js",
);

if (!fs.existsSync(forgeCli)) {
  console.error(`[run-forge] Missing Forge CLI at: ${forgeCli}`);
  process.exit(1);
}

const forgeArgs = process.argv.slice(2);
if (forgeArgs.length === 0) {
  console.error("[run-forge] Usage: node scripts/run-forge.js <forge-args...>");
  process.exit(1);
}

const childEnv = { ...process.env };

// This flag makes Electron behave like plain Node and can break Forge rebuilds.
delete childEnv.ELECTRON_RUN_AS_NODE;
// Clear editor/extension host variables that can introduce job-object wrapping.
for (const key of Object.keys(childEnv)) {
  if (key.startsWith("VSCODE_") || key.startsWith("CODEX_")) {
    delete childEnv[key];
  }
}

const child = spawn(process.execPath, [forgeCli, ...forgeArgs], {
  cwd: path.join(__dirname, ".."),
  env: childEnv,
  stdio: "inherit",
});

child.on("exit", (code, signal) => {
  if (signal) {
    console.error(`[run-forge] Forge terminated by signal: ${signal}`);
    process.exit(1);
  }
  process.exit(code ?? 1);
});

