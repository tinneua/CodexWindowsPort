/**
 *
 *
 *
 *
 */
const fs = require("fs");
const path = require("path");
const { parse } = require("acorn");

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

// ──────────────────────────────────────────────
// ──────────────────────────────────────────────

/**
 *
 */
const RULES = [
  {
    id: "enable_i18n",
    description: 'Replace gate call ?.get("enable_i18n", ...) -> !0',
    /**
     *
     *   ?.get("enable_i18n", !1)  →  !0
     *   ?.get("enable_i18n", !0)  →  !0
     */
    match(node, source) {
      let callNode = null;
      let replaceNode = null;

      if (node.type === "ChainExpression" && node.expression?.type === "CallExpression") {
        callNode = node.expression;
        replaceNode = node;
      } else if (node.type === "CallExpression") {
        callNode = node;
        replaceNode = node;
      }

      if (!callNode) return null;

      const callee = callNode.callee;
      if (!callee || callee.type !== "MemberExpression") return null;
      if (getPropertyName(callee) !== "get") return null;

      const args = callNode.arguments;
      if (!args || args.length < 2) return null;
      if (getStringValue(args[0]) !== "enable_i18n") return null;

      const original = source.slice(replaceNode.start, replaceNode.end);

      if (original === "!0") return null;

      return {
        start: replaceNode.start,
        end: replaceNode.end,
        replacement: "!0",
        original,
      };
    },
  },
];

function getPropertyName(memberExpr) {
  if (!memberExpr || !memberExpr.property) return null;
  if (!memberExpr.computed && memberExpr.property.type === "Identifier") {
    return memberExpr.property.name;
  }
  if (memberExpr.computed && memberExpr.property.type === "Literal") {
    return memberExpr.property.value;
  }
  return null;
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

function locateBundle() {
  const assetsDir = path.join(__dirname, "..", "src", "webview", "assets");
  if (!fs.existsSync(assetsDir)) {
    console.error("Assets directory does not exist:", assetsDir);
    process.exit(1);
  }

  const files = fs.readdirSync(assetsDir).filter((f) => /^index-.*\.js$/.test(f));

  if (files.length === 0) {
    console.error("Could not find index-*.js bundle file");
    process.exit(1);
  }
  if (files.length > 1) {
    console.error("Expected exactly one index-*.js bundle file, found:", files.join(", "));
    process.exit(1);
  }

  return path.join(assetsDir, files[0]);
}

/**
 */
function collectPatches(ast, source) {
  const patches = [];
  const details = [];
  const seen = new Set();

  walk(ast, (node) => {
    for (const rule of RULES) {
      const result = rule.match(node, source);
      if (result && !seen.has(result.start)) {
        seen.add(result.start);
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
  const CONTEXT_CHARS = 40;
  const matches = [];
  const seen = new Set();

  walk(ast, (node) => {
    for (const rule of RULES) {
      const result = rule.match(node, source);
      if (result && !seen.has(result.start)) {
        seen.add(result.start);
        const ctxStart = Math.max(0, result.start - CONTEXT_CHARS);
        const ctxEnd = Math.min(source.length, result.end + CONTEXT_CHARS);
        matches.push({
          ruleId: rule.id,
          position: result.start,
          original: result.original,
          context: source.slice(ctxStart, ctxEnd),
          wouldPatch: true,
        });
      }
    }

  });

  return { matches };
}

/**
 */
function countAllOccurrences(source) {
  return Array.from(source.matchAll(/(["'`])enable_i18n\1/g)).length;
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
    const totalRefs = countAllOccurrences(source);

    if (matches.length === 0) {
      console.log(`Summary: ${totalRefs} "enable_i18n" reference(s), 0 pending patch`);
      console.log("All gate calls are already replaced with !0.");
    } else {
      for (let i = 0; i < matches.length; i++) {
        const m = matches[i];
        console.log(`  #${i + 1}  [${m.ruleId}]  pending patch`);
        console.log(`      Position: ${m.position}`);
        console.log(`      Original: ${m.original}`);
        console.log(`      Context: ...${m.context}...`);
        console.log();
      }
      console.log(
        `Summary: ${totalRefs} "enable_i18n" reference(s), ${matches.length} pending patch`
      );
    }
    return;
  }

  const { patches, details } = collectPatches(ast, source);

  if (patches.length === 0) {
    const totalRefs = countAllOccurrences(source);
    if (totalRefs > 0) {
      console.log(`i18n is already fully enabled (${totalRefs} reference(s), 0 pending patch).`);
    } else {
      console.warn('Could not find "enable_i18n" feature flag.');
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
  console.log(`\ni18n unlocked: ${patches.length} gate call(s) replaced with !0.`);
}

main();
