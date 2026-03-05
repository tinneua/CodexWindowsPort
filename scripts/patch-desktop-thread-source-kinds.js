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

const PATCHES = [
  {
    name: "sourceKinds",
    marker: "CODEX_THREAD_SOURCE_KINDS_PATCH",
    target: /const AH=\[\];/,
    replacement: 'const AH=["vscode","cli"/* CODEX_THREAD_SOURCE_KINDS_PATCH */];',
    missingError:
      "Could not find `const AH=[];` in desktop index bundle. Bundle format may have changed.",
  },
  {
    name: "windowsCwdNormalize",
    marker: "CODEX_WINDOWS_CWD_NORMALIZE_PATCH",
    target: /function Si\(t\)\{return Vr\(t\)\.toLowerCase\(\)\}/,
    replacement:
      'function Si(t){let e=Vr(t);return e=e.replace(/^\\/\\/\\?\\/UNC\\//i,"//"),e=e.replace(/^\\/\\/\\?\\//,""),e.toLowerCase()/* CODEX_WINDOWS_CWD_NORMALIZE_PATCH */}',
    missingError:
      "Could not find `function Si(t){return Vr(t).toLowerCase()}` in desktop index bundle. Bundle format may have changed.",
  },
];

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

function main() {
  const isCheck = process.argv.includes("--check");
  const bundlePath = locateBundle();
  const relPath = path.relative(path.join(__dirname, ".."), bundlePath);
  const source = fs.readFileSync(bundlePath, "utf8");
  const patchStates = PATCHES.map((patch) => ({
    ...patch,
    markerPresent: source.includes(patch.marker),
    targetFound: patch.target.test(source),
  }));

  if (isCheck) {
    console.log(`Target file: ${relPath}`);
    for (const patch of patchStates) {
      console.log(
        `[${patch.name}] marker present: ${patch.markerPresent ? "yes" : "no"}`
      );
      console.log(
        `[${patch.name}] target pattern found: ${patch.targetFound ? "yes" : "no"}`
      );
    }
    return;
  }

  let patchedSource = source;
  let patchedAny = false;

  for (const patch of PATCHES) {
    if (patchedSource.includes(patch.marker)) {
      console.log(`[${patch.name}] already applied.`);
      continue;
    }

    if (!patch.target.test(patchedSource)) {
      console.error(patch.missingError);
      process.exit(1);
    }

    patchedSource = patchedSource.replace(patch.target, patch.replacement);
    patchedAny = true;
    console.log(`[${patch.name}] applied.`);
  }

  if (!patchedAny) {
    console.log("Desktop thread visibility patches already applied.");
    return;
  }

  fs.writeFileSync(bundlePath, patchedSource, "utf8");
  console.log(`Applied desktop thread visibility patches to ${relPath}`);
}

main();
