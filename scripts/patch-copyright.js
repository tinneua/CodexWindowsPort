/**
 *
 *
 */
const fs = require("fs");
const path = require("path");
const { parse } = require("acorn");

// ──────────────────────────────────────────────
// ──────────────────────────────────────────────

const OLD_COPYRIGHT = "\u00A9 OpenAI"; // © OpenAI
const NEW_COPYRIGHT = "\u00A9 OpenAI \u00B7 Cometix Space"; // © OpenAI · Cometix Space

// ──────────────────────────────────────────────
// ──────────────────────────────────────────────

function walk(node, visitor) {
  if (!node || typeof node !== "object") return;
  visitor(node);
  for (const key of Object.keys(node)) {
    const child = node[key];
    if (Array.isArray(child)) {
      for (const item of child) {
        if (item && typeof item.type === "string") {
          walk(item, visitor);
        }
      }
    } else if (child && typeof child.type === "string") {
      walk(child, visitor);
    }
  }
}

function getStringValue(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (
    node.type === "TemplateLiteral" &&
    node.expressions.length === 0 &&
    node.quasis.length === 1
  ) {
    return node.quasis[0].value.cooked ?? node.quasis[0].value.raw;
  }
  return null;
}

// ──────────────────────────────────────────────
// ──────────────────────────────────────────────

const RULES = [
  {
    id: "copyright",
    description: `Replace copyright text: "${OLD_COPYRIGHT}" -> "${NEW_COPYRIGHT}"`,
    /**
     *
     */
    match(node) {
      if (node.type !== "Property") return null;

      const keyName =
        node.key.type === "Identifier"
          ? node.key.name
          : node.key.type === "Literal"
            ? node.key.value
            : null;
      if (keyName !== "copyright") return null;

      if (getStringValue(node.value) === OLD_COPYRIGHT) {
        return {
          start: node.value.start,
          end: node.value.end,
          replacement: JSON.stringify(NEW_COPYRIGHT),
          original: JSON.stringify(OLD_COPYRIGHT),
        };
      }

      return null;
    },
  },
];

// ──────────────────────────────────────────────
// ──────────────────────────────────────────────

/**
 */
function locateBundle() {
  const buildDir = path.join(__dirname, "..", "src", ".vite", "build");
  if (!fs.existsSync(buildDir)) {
    console.error("Build directory does not exist:", buildDir);
    process.exit(1);
  }

  const files = fs.readdirSync(buildDir).filter((f) => /^main(-[^.]+)?\.js$/.test(f));

  if (files.length === 0) {
    console.error("Could not find main*.js bundle file");
    process.exit(1);
  }

  const hashed = files.find((f) => f !== "main.js");
  const target = hashed || files[0];
  return path.join(buildDir, target);
}

/**
 */
function collectPatches(ast) {
  const patches = [];
  const details = [];

  walk(ast, (node) => {
    for (const rule of RULES) {
      const result = rule.match(node);
      if (result) {
        patches.push({ ...result, ruleId: rule.id });
        details.push({
          ruleId: rule.id,
          position: result.start,
          change: `${result.original} -> ${result.replacement}`,
        });
      }
    }
  });

  return { patches, details };
}

/**
 */
function scanMatches(ast, source) {
  const CONTEXT_CHARS = 50;
  const matches = [];

  walk(ast, (node) => {
    if (node.type !== "Property") return;

    const keyName =
      node.key.type === "Identifier"
        ? node.key.name
        : node.key.type === "Literal"
          ? node.key.value
          : null;
    if (keyName !== "copyright") return;
    const currentValue = getStringValue(node.value);
    if (currentValue == null) return;

    const ctxStart = Math.max(0, node.start - CONTEXT_CHARS);
    const ctxEnd = Math.min(source.length, node.end + CONTEXT_CHARS);

    let wouldPatch = false;
    for (const rule of RULES) {
      if (rule.match(node)) {
        wouldPatch = true;
        break;
      }
    }

    matches.push({
      ruleId: "copyright",
      position: node.start,
      currentValue,
      snippet: source.slice(node.start, node.end),
      context: source.slice(ctxStart, ctxEnd),
      wouldPatch,
    });
  });

  return { matches };
}

// ──────────────────────────────────────────────
// ──────────────────────────────────────────────

function main() {
  const isCheck = process.argv.includes("--check");
  const bundlePath = locateBundle();
  const relPath = path.relative(path.join(__dirname, ".."), bundlePath);

  console.log(`Target file: ${relPath}`);

  const source = fs.readFileSync(bundlePath, "utf-8");
  console.log(`File size: ${(source.length / 1024 / 1024).toFixed(1)} MB`);

  const t0 = Date.now();
  const ast = parse(source, {
    ecmaVersion: "latest",
    sourceType: "module",
  });
  const parseTime = Date.now() - t0;
  console.log(`AST parse time: ${parseTime}ms`);

  if (isCheck) {
    console.log("\n-- Match check (read-only) --\n");
    const { matches } = scanMatches(ast, source);

    if (matches.length === 0) {
      console.log("No copyright property nodes found.");
      return;
    }

    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const tag = m.wouldPatch ? "pending patch" : "skipped";
      console.log(`  #${i + 1}  [${m.ruleId}]  ${tag}`);
      console.log(`      Position: ${m.position}  Current value: "${m.currentValue}"`);
      console.log(`      Node: ${m.snippet}`);
      console.log(`      Context: ...${m.context}...`);
      console.log();
    }

    const patchable = matches.filter((m) => m.wouldPatch).length;
    console.log(
      `Summary: ${matches.length} match(es), ${patchable} pending patch, ${matches.length - patchable} skipped`
    );
    return;
  }

  const { patches, details } = collectPatches(ast);

  if (patches.length === 0) {
    const { matches } = scanMatches(ast, source);
    if (matches.length > 0) {
      console.log(
        `Copyright is already up to date (${matches.length} match(es), 0 pending patch).`
      );
    } else {
      console.warn("No copyright property nodes found.");
    }
    return;
  }

  patches.sort((a, b) => b.start - a.start);

  let code = source;
  for (const p of patches) {
    code = code.slice(0, p.start) + p.replacement + code.slice(p.end);
  }

  fs.writeFileSync(bundlePath, code);

  for (const d of details) {
    console.log(`  Updated at position ${d.position}: ${d.change}`);
  }
  console.log(`\nCopyright updated: ${NEW_COPYRIGHT}`);
}

main();
