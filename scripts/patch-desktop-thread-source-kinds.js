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
const THREAD_LIST_CALL_RE =
  /sendRequest\(`thread\/list`,\{[^{}]*sourceKinds:[A-Za-z_$][A-Za-z0-9_$]*[^{}]*\}\)/g;
const SOURCE_KINDS_PROP_RE = /sourceKinds:[A-Za-z_$][A-Za-z0-9_$]*/g;
const PATH_CHUNK_NAME_RE = /^path-.*\.js$/;
const WINDOWS_DEVICE_PREFIX_RE = /\\\\\\\\\?\\\\/;
const WINDOWS_UNC_PREFIX_RE = /\\\\\\\\\?\\\\UNC/;

function locateAssetsDir() {
  const assetsDir = path.join(__dirname, "..", "src", "webview", "assets");
  if (!fs.existsSync(assetsDir)) {
    console.error("Missing assets directory:", assetsDir);
    process.exit(1);
  }

  return assetsDir;
}

function loadAssets() {
  const assetsDir = locateAssetsDir();
  const files = fs.readdirSync(assetsDir).filter((file) => file.endsWith(".js"));
  if (files.length === 0) {
    console.error("No .js asset files found under:", assetsDir);
    process.exit(1);
  }

  return files.map((file) => {
    const filePath = path.join(assetsDir, file);
    return {
      filePath,
      relPath: path.relative(path.join(__dirname, ".."), filePath),
      source: fs.readFileSync(filePath, "utf8"),
      changed: false,
    };
  });
}

function collectSourceKindsTargets(assets) {
  return assets
    .map((asset) => {
      const matches = [...asset.source.matchAll(THREAD_LIST_CALL_RE)];
      return matches.length > 0 ? { asset, matches } : null;
    })
    .filter(Boolean);
}

function hasSourceKindsTarget(assets) {
  if (assets.some((asset) => asset.source.includes(SOURCE_KINDS_MARKER))) {
    return true;
  }

  return collectSourceKindsTargets(assets).length > 0;
}

function applySourceKindsPatch(assets) {
  if (assets.some((asset) => asset.source.includes(SOURCE_KINDS_MARKER))) {
    return { changed: false, files: [] };
  }

  const targets = collectSourceKindsTargets(assets);
  if (targets.length === 0) {
    console.error(
      "Could not find `thread/list` sourceKinds callsites. Bundle format may have changed."
    );
    process.exit(1);
  }

  const changedFiles = [];
  for (const { asset, matches } of targets) {
    let changed = false;
    asset.source = asset.source.replace(THREAD_LIST_CALL_RE, (callsite) => {
      const patchedCallsite = callsite.replace(
        SOURCE_KINDS_PROP_RE,
        `sourceKinds:["vscode","cli"/* ${SOURCE_KINDS_MARKER} */]`
      );
      if (patchedCallsite !== callsite) {
        changed = true;
      }
      return patchedCallsite;
    });

    if (changed) {
      asset.changed = true;
      changedFiles.push(`${asset.relPath} (${matches.length} callsite${matches.length === 1 ? "" : "s"})`);
    }
  }

  return { changed: changedFiles.length > 0, files: changedFiles };
}

function findWindowsNormalizeCandidate(source) {
  const matches = [
    ...source.matchAll(
      /function\s+([A-Za-z_$][A-Za-z0-9_$]*)\(([A-Za-z_$][A-Za-z0-9_$]*)\)\{return\s+([A-Za-z_$][A-Za-z0-9_$]*)\(\2\)\.toLowerCase\(\)\}/g
    ),
  ];
  if (matches.length !== 1) return null;
  return {
    fullMatch: matches[0][0],
    fnName: matches[0][1],
    paramName: matches[0][2],
    helperName: matches[0][3],
  };
}

function hasBuiltInWindowsNormalize(asset) {
  return (
    PATH_CHUNK_NAME_RE.test(path.basename(asset.filePath)) &&
    WINDOWS_DEVICE_PREFIX_RE.test(asset.source) &&
    WINDOWS_UNC_PREFIX_RE.test(asset.source) &&
    asset.source.includes(".toLowerCase()")
  );
}

function hasWindowsNormalizeTarget(assets) {
  if (assets.some((asset) => asset.source.includes(WINDOWS_CWD_MARKER))) {
    return true;
  }

  if (assets.some(hasBuiltInWindowsNormalize)) {
    return true;
  }

  return assets.some((asset) => findWindowsNormalizeCandidate(asset.source) != null);
}

function buildWindowsNormalizeReplacement(candidate) {
  const tempName = "__codexWindowsCwdNormalizeValue";
  return `function ${candidate.fnName}(${candidate.paramName}){let ${tempName}=${candidate.helperName}(${candidate.paramName});return ${tempName}=${tempName}.replace(/^\\/\\/\\?\\/UNC\\//i,"//"),${tempName}=${tempName}.replace(/^\\/\\/\\?\\//,""),${tempName}.toLowerCase()/* ${WINDOWS_CWD_MARKER} */}`;
}

function findExistingWindowsPatchedCandidate(source) {
  const pattern = new RegExp(
    `function\\s+([A-Za-z_$][A-Za-z0-9_$]*)\\(([A-Za-z_$][A-Za-z0-9_$]*)\\)\\{([^{}]*?/\\* ${WINDOWS_CWD_MARKER} \\*/[^{}]*)\\}`,
    "g"
  );
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) {
    return null;
  }

  const fullMatch = matches[0][0];
  const fnName = matches[0][1];
  const paramName = matches[0][2];
  const body = matches[0][3];
  const initMatch = body.match(
    /^let\s+([A-Za-z_$][A-Za-z0-9_$]*)=([A-Za-z_$][A-Za-z0-9_$]*)\(([A-Za-z_$][A-Za-z0-9_$]*)\);/
  );
  if (!initMatch) {
    return null;
  }

  return {
    fullMatch,
    fnName,
    paramName,
    tempName: initMatch[1],
    helperName: initMatch[2],
    helperArgName: initMatch[3],
  };
}

function applyWindowsNormalizePatch(assets) {
  const existingPatchedCandidates = assets
    .map((asset) => {
      if (!asset.source.includes(WINDOWS_CWD_MARKER)) {
        return null;
      }
      const candidate = findExistingWindowsPatchedCandidate(asset.source);
      return candidate ? { asset, candidate } : null;
    })
    .filter(Boolean);

  if (existingPatchedCandidates.length > 1) {
    console.error(
      "Found multiple existing Windows cwd patch candidates. Bundle format may have changed."
    );
    process.exit(1);
  }

  if (existingPatchedCandidates.length === 1) {
    const { asset, candidate } = existingPatchedCandidates[0];
    const replacement = buildWindowsNormalizeReplacement(candidate);
    if (candidate.fullMatch === replacement) {
      return { changed: false, mode: "patched", file: asset.relPath };
    }

    asset.source = asset.source.replace(candidate.fullMatch, replacement);
    asset.changed = true;
    return { changed: true, mode: "patched", file: asset.relPath };
  }

  const builtInAsset = assets.find(hasBuiltInWindowsNormalize);
  if (builtInAsset) {
    return { changed: false, mode: "builtin", file: builtInAsset.relPath };
  }

  const candidates = assets
    .map((asset) => {
      const candidate = findWindowsNormalizeCandidate(asset.source);
      return candidate ? { asset, candidate } : null;
    })
    .filter(Boolean);

  if (candidates.length !== 1) {
    console.error(
      "Could not find unique path-normalization lowercase helper for Windows cwd patch. Bundle format may have changed."
    );
    process.exit(1);
  }

  const { asset, candidate } = candidates[0];
  const replacement = buildWindowsNormalizeReplacement(candidate);
  asset.source = asset.source.replace(candidate.fullMatch, replacement);
  asset.changed = true;
  return { changed: true, mode: "patched", file: asset.relPath };
}

function main() {
  const isCheck = process.argv.includes("--check");
  const assets = loadAssets();
  const sourceKindsMarkerPresent = assets.some((asset) =>
    asset.source.includes(SOURCE_KINDS_MARKER)
  );
  const sourceKindsTargetFound = hasSourceKindsTarget(assets);
  const windowsMarkerPresent = assets.some((asset) =>
    asset.source.includes(WINDOWS_CWD_MARKER)
  );
  const builtInWindowsNormalize = assets.find(hasBuiltInWindowsNormalize);
  const windowsTargetFound = hasWindowsNormalizeTarget(assets);

  if (isCheck) {
    console.log(`Assets scanned: ${assets.length}`);
    console.log(`[sourceKinds] marker present: ${sourceKindsMarkerPresent ? "yes" : "no"}`);
    console.log(
      `[sourceKinds] target pattern found: ${sourceKindsTargetFound ? "yes" : "no"}`
    );
    console.log(
      `[windowsCwdNormalize] marker present: ${windowsMarkerPresent ? "yes" : "no"}`
    );
    console.log(
      `[windowsCwdNormalize] built-in normalize present: ${builtInWindowsNormalize ? "yes" : "no"}`
    );
    if (builtInWindowsNormalize) {
      console.log(`[windowsCwdNormalize] built-in file: ${builtInWindowsNormalize.relPath}`);
    }
    console.log(
      `[windowsCwdNormalize] target pattern found: ${windowsTargetFound ? "yes" : "no"}`
    );
    return;
  }

  let patchedAny = false;

  const sourceKindsResult = applySourceKindsPatch(assets);
  if (sourceKindsResult.changed) {
    patchedAny = true;
    console.log(`[sourceKinds] applied to ${sourceKindsResult.files.join(", ")}`);
  } else {
    console.log("[sourceKinds] already applied.");
  }

  const windowsResult = applyWindowsNormalizePatch(assets);
  if (windowsResult.changed) {
    patchedAny = true;
    console.log(`[windowsCwdNormalize] applied to ${windowsResult.file}`);
  } else if (windowsResult.mode === "builtin") {
    console.log(`[windowsCwdNormalize] built-in normalization already present in ${windowsResult.file}`);
  } else {
    console.log("[windowsCwdNormalize] already applied.");
  }

  if (!patchedAny) {
    console.log("Desktop thread visibility patches already applied.");
    return;
  }

  for (const asset of assets) {
    if (!asset.changed) {
      continue;
    }
    fs.writeFileSync(asset.filePath, asset.source, "utf8");
  }

  const changedPaths = assets.filter((asset) => asset.changed).map((asset) => asset.relPath);
  console.log(`Applied desktop thread visibility patches to ${changedPaths.join(", ")}`);
}

main();
