/**
 * Build patches for desktop thread visibility across CLI/Desktop sessions.
 *
 * 1) Force `thread/list` source kinds to include CLI + VSCode sources.
 * 2) Normalize Windows `\\?\` device-prefixed paths used by CLI threads so
 *    workspace-root matching can include them in desktop project groups.
 *
 * Usage:
 *   node scripts/patch-desktop-thread-source-kinds.js
 *   node scripts/patch-desktop-thread-source-kinds.js --check
 */
const fs = require("fs");
const path = require("path");

const SOURCE_KINDS_MARKER = "CODEX_THREAD_SOURCE_KINDS_PATCH";
const WINDOWS_CWD_MARKER = "CODEX_WINDOWS_CWD_NORMALIZE_PATCH";

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function locateBundle() {
  const assetsDir = path.join(__dirname, "..", "src", "webview", "assets");
  if (!fs.existsSync(assetsDir)) {
    console.error("Missing assets directory:", assetsDir);
    process.exit(1);
  }

  const files = fs.readdirSync(assetsDir).filter((file) => /^index-.*\.js$/.test(file));
  if (files.length === 0) {
    console.error("No index-*.js bundle found under:", assetsDir);
    process.exit(1);
  }
  if (files.length > 1) {
    console.error("Expected exactly one index-*.js bundle, found:", files.join(", "));
    process.exit(1);
  }

  return path.join(assetsDir, files[0]);
}

function findSourceKindsVarName(source) {
  const matches = [...source.matchAll(/sourceKinds:([A-Za-z_$][A-Za-z0-9_$]*)/g)];
  const unique = [...new Set(matches.map((entry) => entry[1]))];
  return unique.length === 1 ? unique[0] : null;
}

function hasSourceKindsTarget(source) {
  const varName = findSourceKindsVarName(source);
  if (!varName) return false;
  const declaration = new RegExp(
    `(?:const|let|var)\\s+${escapeRegExp(varName)}\\s*=\\s*\\[\\]\\s*;`
  );
  return declaration.test(source);
}

function applySourceKindsPatch(source) {
  if (source.includes(SOURCE_KINDS_MARKER)) {
    return { changed: false, source };
  }

  const varName = findSourceKindsVarName(source);
  if (!varName) {
    console.error(
      "Could not uniquely resolve sourceKinds variable from `thread/list` calls. Bundle format may have changed."
    );
    process.exit(1);
  }

  const declaration = new RegExp(
    `((?:const|let|var)\\s+${escapeRegExp(varName)}\\s*=\\s*)\\[\\]\\s*;`
  );
  if (!declaration.test(source)) {
    console.error(
      `Could not find declaration for sourceKinds variable \`${varName}\` with empty array initializer.`
    );
    process.exit(1);
  }

  const patched = source.replace(
    declaration,
    `$1["vscode","cli"/* ${SOURCE_KINDS_MARKER} */];`
  );
  return { changed: true, source: patched };
}

function findWindowsNormalizeCandidate(source) {
  const matches = [
    ...source.matchAll(
      /function\s+([A-Za-z_$][A-Za-z0-9_$]*)\(t\)\{return\s+([A-Za-z_$][A-Za-z0-9_$]*)\(t\)\.toLowerCase\(\)\}/g
    ),
  ];
  if (matches.length !== 1) return null;
  return { fullMatch: matches[0][0], fnName: matches[0][1], helperName: matches[0][2] };
}

function hasWindowsNormalizeTarget(source) {
  return findWindowsNormalizeCandidate(source) != null;
}

function applyWindowsNormalizePatch(source) {
  if (source.includes(WINDOWS_CWD_MARKER)) {
    return { changed: false, source };
  }

  const candidate = findWindowsNormalizeCandidate(source);
  if (!candidate) {
    console.error(
      "Could not find unique path-normalization lowercase helper for Windows cwd patch. Bundle format may have changed."
    );
    process.exit(1);
  }

  const replacement = `function ${candidate.fnName}(t){let e=${candidate.helperName}(t);return e=e.replace(/^\\/\\/\\?\\/UNC\\//i,"//"),e=e.replace(/^\\/\\/\\?\\//,""),e.toLowerCase()/* ${WINDOWS_CWD_MARKER} */}`;
  const patched = source.replace(candidate.fullMatch, replacement);
  return { changed: true, source: patched };
}

function main() {
  const isCheck = process.argv.includes("--check");
  const bundlePath = locateBundle();
  const relPath = path.relative(path.join(__dirname, ".."), bundlePath);
  const source = fs.readFileSync(bundlePath, "utf8");
  const sourceKindsMarkerPresent = source.includes(SOURCE_KINDS_MARKER);
  const sourceKindsTargetFound = hasSourceKindsTarget(source);
  const windowsMarkerPresent = source.includes(WINDOWS_CWD_MARKER);
  const windowsTargetFound = hasWindowsNormalizeTarget(source);

  if (isCheck) {
    console.log(`Target file: ${relPath}`);
    console.log(`[sourceKinds] marker present: ${sourceKindsMarkerPresent ? "yes" : "no"}`);
    console.log(
      `[sourceKinds] target pattern found: ${sourceKindsTargetFound ? "yes" : "no"}`
    );
    console.log(
      `[windowsCwdNormalize] marker present: ${windowsMarkerPresent ? "yes" : "no"}`
    );
    console.log(
      `[windowsCwdNormalize] target pattern found: ${windowsTargetFound ? "yes" : "no"}`
    );
    return;
  }

  let patchedSource = source;
  let patchedAny = false;

  const sourceKindsResult = applySourceKindsPatch(patchedSource);
  patchedSource = sourceKindsResult.source;
  if (sourceKindsResult.changed) {
    patchedAny = true;
    console.log("[sourceKinds] applied.");
  } else {
    console.log("[sourceKinds] already applied.");
  }

  const windowsResult = applyWindowsNormalizePatch(patchedSource);
  patchedSource = windowsResult.source;
  if (windowsResult.changed) {
    patchedAny = true;
    console.log("[windowsCwdNormalize] applied.");
  } else {
    console.log("[windowsCwdNormalize] already applied.");
  }

  if (!patchedAny) {
    console.log("Desktop thread visibility patches already applied.");
    return;
  }

  fs.writeFileSync(bundlePath, patchedSource, "utf8");
  console.log(`Applied desktop thread visibility patches to ${relPath}`);
}

main();
