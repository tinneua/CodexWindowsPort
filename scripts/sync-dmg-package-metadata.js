#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

function fail(message) {
  console.error(message);
  process.exit(1);
}

const sourcePath = process.argv[2];
const targetPath = process.argv[3];

if (!sourcePath || !targetPath) {
  fail("Usage: node scripts/sync-dmg-package-metadata.js <sourcePackageJson> <targetPackageJson>");
}

const resolvedSource = path.resolve(sourcePath);
const resolvedTarget = path.resolve(targetPath);

if (!fs.existsSync(resolvedSource)) {
  fail(`Source package.json not found: ${resolvedSource}`);
}
if (!fs.existsSync(resolvedTarget)) {
  fail(`Target package.json not found: ${resolvedTarget}`);
}

const sourcePkg = JSON.parse(fs.readFileSync(resolvedSource, "utf8"));
const targetPkg = JSON.parse(fs.readFileSync(resolvedTarget, "utf8"));

const keys = ["version", "codexBuildNumber", "codexBuildFlavor", "codexSparkleFeedUrl"];
for (const key of keys) {
  if (typeof sourcePkg[key] === "string" && sourcePkg[key].length > 0) {
    targetPkg[key] = sourcePkg[key];
  }
}

if (typeof sourcePkg.main === "string" && sourcePkg.main.length > 0) {
  const normalizedMain = sourcePkg.main.replace(/\\/g, "/").replace(/^\.?\//, "");
  targetPkg.main = normalizedMain.startsWith("src/")
    ? normalizedMain
    : `src/${normalizedMain}`;
}

fs.writeFileSync(resolvedTarget, JSON.stringify(targetPkg, null, 2) + "\n");

console.log(
  JSON.stringify(
    {
      version: targetPkg.version,
      main: targetPkg.main,
      codexBuildNumber: targetPkg.codexBuildNumber,
      codexBuildFlavor: targetPkg.codexBuildFlavor,
    },
    null,
    2,
  ),
);
