/**
 * Build patch: disable the blocking "Update required" sunset overlay.
 *
 * The web bundle currently gates the app with a feature flag lookup using
 * rollout id "2929582856". We replace those call sites with literal false.
 *
 * Usage:
 *   node scripts/patch-disable-update-required.js
 *   node scripts/patch-disable-update-required.js --check
 */
const fs = require("fs");
const path = require("path");

const GATE_ID = "2929582856";
const PATCH_MARKER = "CODEX_UPDATE_REQUIRED_PATCH";
const DIRECT_CALL_RE = new RegExp(`\\b[$A-Za-z_][$\\w]*\\((["'])${GATE_ID}\\1\\)`, "g");
const CONTEXT_ASSIGN_RE = new RegExp(
  `(["']${GATE_ID}["'][\\s\\S]{0,260}?const\\s+[$A-Za-z_][\\w$]*\\s*=\\s*)[$A-Za-z_][\\w$]*\\([^)]*\\);`,
  "g"
);

function locateBundle() {
  const assetsDir = path.join(__dirname, "..", "src", "webview", "assets");
  if (!fs.existsSync(assetsDir)) {
    console.error("Missing assets directory:", assetsDir);
    process.exit(1);
  }

  const files = fs.readdirSync(assetsDir).filter((f) => /^index-.*\.js$/.test(f));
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
  const alreadyPatched = source.includes(PATCH_MARKER);
  const directMatches = source.match(DIRECT_CALL_RE) || [];
  const contextMatches = source.match(CONTEXT_ASSIGN_RE) || [];

  if (isCheck) {
    console.log(`Target file: ${relPath}`);
    console.log(`Marker present: ${alreadyPatched ? "yes" : "no"}`);
    console.log(`Direct gate call matches: ${directMatches.length}`);
    console.log(`Context assignment matches: ${contextMatches.length}`);
    return;
  }

  if (alreadyPatched) {
    console.log("Update-required overlay patch already applied.");
    return;
  }

  if (directMatches.length === 0 && contextMatches.length === 0) {
    console.error(
      `Could not find sunset gate calls for rollout id ${GATE_ID}. Bundle format may have changed.`
    );
    process.exit(1);
  }

  const replacement = `(!1/* ${PATCH_MARKER} */)`;
  let patched = source;
  let changed = 0;

  if (directMatches.length > 0) {
    patched = patched.replace(DIRECT_CALL_RE, () => {
      changed += 1;
      return replacement;
    });
  }

  if (contextMatches.length > 0) {
    patched = patched.replace(CONTEXT_ASSIGN_RE, (_m, prefix) => {
      changed += 1;
      return `${prefix}${replacement};`;
    });
  }

  fs.writeFileSync(bundlePath, patched, "utf8");

  console.log(`Disabled update-required overlay gate: applied ${changed} replacement(s) in ${relPath}`);
}

main();
