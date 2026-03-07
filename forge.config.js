const { FuseV1Options, FuseVersion } = require("@electron/fuses");
const path = require("path");
const fs = require("fs");

const TARGET_TRIPLE_MAP = {
  "darwin-arm64": "aarch64-apple-darwin",
  "darwin-x64": "x86_64-apple-darwin",
  "linux-arm64": "aarch64-unknown-linux-musl",
  "linux-x64": "x86_64-unknown-linux-musl",
  "win32-x64": "x86_64-pc-windows-msvc",
};

function getCodexBinaryPath(platform, arch) {
  const platformArch = `${platform}-${arch}`;
  const binaryName = platform === "win32" ? "codex.exe" : "codex";

  const localPath = path.join(__dirname, "resources", "bin", platformArch, binaryName);
  if (fs.existsSync(localPath)) {
    return localPath;
  }

  const targetTriple = TARGET_TRIPLE_MAP[platformArch];
  if (targetTriple) {
    const npmPath = path.join(
      __dirname, "node_modules", "@cometix", "codex", "vendor",
      targetTriple, "codex", binaryName
    );
    if (fs.existsSync(npmPath)) {
      return npmPath;
    }
  }

  return null;
}

module.exports = {
  packagerConfig: {
    name: "Codex",
    executableName: "Codex",
    appBundleId: "com.openai.codex",
    icon: "./resources/electron",
    asar: {
      unpack: "{**/*.node,**/node-pty/build/Release/spawn-helper,**/node-pty/prebuilds/*/spawn-helper}",
    },
    extraResource: ["./resources/notification.wav"],
    ignore: (filePath) => {
      if (filePath === "") return false;

      const allowedPrefixes = [
        "/src/.vite/build",
        "/src/webview",
        "/src/skills",
        "/node_modules",
      ];

      if (filePath === "/package.json") return false;

      for (const prefix of allowedPrefixes) {
        if (prefix.startsWith(filePath) || filePath.startsWith(prefix)) {
          return false;
        }
      }

      return true;
    },
    osxSign: process.env.SKIP_SIGN
      ? undefined
      : {
          identity: process.env.APPLE_IDENTITY,
          identityValidation: false,
        },
    osxNotarize: process.env.SKIP_NOTARIZE
      ? undefined
      : {
          appleId: process.env.APPLE_ID,
          appleIdPassword: process.env.APPLE_PASSWORD,
          teamId: process.env.APPLE_TEAM_ID,
        },
    win32metadata: {
      CompanyName: "OpenAI",
      ProductName: "Codex",
    },
  },
  rebuildConfig: {
    // node-pty provides bundled prebuilds; skip gyp rebuild to avoid
    // JobObject-related failures on constrained Windows environments.
    ignoreModules: ["node-pty"],
    mode: "sequential",
  },
  makers: [
    // macOS DMG
    {
      name: "@electron-forge/maker-dmg",
      config: {
        format: "ULFO",
        icon: "./resources/electron.icns",
      },
    },
    // macOS ZIP
    {
      name: "@electron-forge/maker-zip",
      platforms: ["darwin"],
    },
    // Windows Squirrel
    {
      name: "@electron-forge/maker-squirrel",
      config: {
        name: "Codex",
        authors: "OpenAI, Cometix Space",
        description: "Codex Desktop App",
        setupIcon: "./resources/electron.ico",
        iconUrl: "https://raw.githubusercontent.com/Haleclipse/CodexDesktop-Rebuild/master/resources/electron.ico",
      },
    },
    // Windows ZIP
    {
      name: "@electron-forge/maker-zip",
      platforms: ["win32"],
    },
    // Linux DEB
    {
      name: "@electron-forge/maker-deb",
      config: {
        options: {
          name: "codex",
          productName: "Codex",
          genericName: "AI Coding Assistant",
          categories: ["Development", "Utility"],
          bin: "Codex",
          maintainer: "Cometix Space",
          homepage: "https://github.com/Haleclipse/CodexDesktop-Rebuild",
          icon: "./resources/electron.png",
        },
      },
    },
    // Linux RPM
    {
      name: "@electron-forge/maker-rpm",
      config: {
        options: {
          name: "codex",
          productName: "Codex",
          genericName: "AI Coding Assistant",
          categories: ["Development", "Utility"],
          bin: "Codex",
          license: "Apache-2.0",
          homepage: "https://github.com/Haleclipse/CodexDesktop-Rebuild",
          icon: "./resources/electron.png",
        },
      },
    },
    // Linux ZIP
    {
      name: "@electron-forge/maker-zip",
      platforms: ["linux"],
    },
  ],
  plugins: [
    {
      name: "@electron-forge/plugin-auto-unpack-natives",
      config: {},
    },
    {
      name: "@electron-forge/plugin-fuses",
      config: {
        version: FuseVersion.V1,
        [FuseV1Options.RunAsNode]: true,
        [FuseV1Options.EnableCookieEncryption]: false,
        [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: true,
        [FuseV1Options.EnableNodeCliInspectArguments]: true,
        [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: false,
        [FuseV1Options.OnlyLoadAppFromAsar]: false,
      },
    },
  ],
  hooks: {
    packageAfterPrune: async (
      config,
      buildPath,
      electronVersion,
      platform,
      arch,
    ) => {
      const platformArch = `${platform}-${arch}`;
      console.log(
        `\n🧹 Pruning non-target platform files for ${platformArch}...`,
      );

      const removeDirRecursive = (dirPath) => {
        if (fs.existsSync(dirPath)) {
          fs.rmSync(dirPath, { recursive: true, force: true });
          console.log(`   🗑️  Removed: ${path.relative(buildPath, dirPath)}`);
        }
      };

      const removeFile = (filePath) => {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
          console.log(
            `   🗑️  Removed: ${path.relative(buildPath, filePath)}`,
          );
        }
      };

      const walkDir = (dir, callback) => {
        if (!fs.existsSync(dir)) return;
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walkDir(fullPath, callback);
          } else {
            callback(fullPath);
          }
        }
      };

      const nodeModulesPath = path.join(buildPath, "node_modules");

      //    node-addon-api, node-gyp-build, node-pty, electron-liquid-glass
      const allowedModules = new Set([
        "better-sqlite3",
        "bindings",
        "file-uri-to-path",
        "node-addon-api",
        "node-pty",
        "tslib",
      ]);

      if (platform === "darwin") {
        allowedModules.add("electron-liquid-glass");
        allowedModules.add("node-gyp-build");
      }

      console.log(
        `   📋 Native module whitelist: ${allowedModules.size} packages`,
      );

      if (fs.existsSync(nodeModulesPath)) {
        let removedPkgCount = 0;
        const entries = fs.readdirSync(nodeModulesPath);
        for (const entry of entries) {
          if (entry.startsWith(".")) continue;

          if (entry.startsWith("@")) {
            const scopePath = path.join(nodeModulesPath, entry);
            if (!fs.statSync(scopePath).isDirectory()) continue;
            const scopedEntries = fs.readdirSync(scopePath);
            for (const scopedEntry of scopedEntries) {
              const fullName = `${entry}/${scopedEntry}`;
              if (!allowedModules.has(fullName)) {
                removeDirRecursive(path.join(scopePath, scopedEntry));
                removedPkgCount++;
              }
            }
            if (fs.readdirSync(scopePath).length === 0) {
              removeDirRecursive(scopePath);
            }
          } else {
            if (!allowedModules.has(entry)) {
              removeDirRecursive(path.join(nodeModulesPath, entry));
              removedPkgCount++;
            }
          }
        }
        console.log(
          `   🗑️  Removed ${removedPkgCount} non-native packages from node_modules`,
        );
      }

      const binDir = path.join(nodeModulesPath, ".bin");
      if (fs.existsSync(binDir)) {
        removeDirRecursive(binDir);
      }

      const nodePtyPrebuilds = path.join(
        nodeModulesPath,
        "node-pty",
        "prebuilds",
      );
      if (fs.existsSync(nodePtyPrebuilds)) {
        const dirs = fs.readdirSync(nodePtyPrebuilds);
        for (const dir of dirs) {
          if (dir !== platformArch) {
            removeDirRecursive(path.join(nodePtyPrebuilds, dir));
          }
        }
      }

      walkDir(nodeModulesPath, (filePath) => {
        if (filePath.endsWith(".pdb")) {
          removeFile(filePath);
        }
      });

      const liquidGlassPrebuilds = path.join(
        nodeModulesPath,
        "electron-liquid-glass",
        "prebuilds",
      );
      if (fs.existsSync(liquidGlassPrebuilds)) {
        const dirs = fs.readdirSync(liquidGlassPrebuilds);
        for (const dir of dirs) {
          if (dir !== platformArch) {
            removeDirRecursive(path.join(liquidGlassPrebuilds, dir));
          }
        }
      }

      const betterSqlitePath = path.join(nodeModulesPath, "better-sqlite3");
      if (fs.existsSync(betterSqlitePath)) {
        removeDirRecursive(path.join(betterSqlitePath, "deps"));
        removeDirRecursive(path.join(betterSqlitePath, "src"));
        const bsBuild = path.join(betterSqlitePath, "build");
        if (fs.existsSync(bsBuild)) {
          const bsEntries = fs.readdirSync(bsBuild);
          for (const entry of bsEntries) {
            if (entry !== "Release") {
              const entryPath = path.join(bsBuild, entry);
              if (fs.statSync(entryPath).isDirectory()) {
                removeDirRecursive(entryPath);
              } else {
                removeFile(entryPath);
              }
            }
          }
          const bsRelease = path.join(bsBuild, "Release");
          if (fs.existsSync(bsRelease)) {
            walkDir(bsRelease, (fp) => {
              if (!fp.endsWith(".node")) removeFile(fp);
            });
          }
        }
      }

      const nodePtyPath = path.join(nodeModulesPath, "node-pty");
      if (fs.existsSync(nodePtyPath)) {
        removeDirRecursive(path.join(nodePtyPath, "src"));
        removeDirRecursive(path.join(nodePtyPath, "deps"));
        removeDirRecursive(path.join(nodePtyPath, "scripts"));
        removeDirRecursive(path.join(nodePtyPath, "typings"));

        const thirdPartyPath = path.join(nodePtyPath, "third_party");
        if (platform === "win32") {
          const conptyBase = path.join(
            thirdPartyPath,
            "conpty",
          );
          if (fs.existsSync(conptyBase)) {
            for (const ver of fs.readdirSync(conptyBase)) {
              const verPath = path.join(conptyBase, ver);
              if (!fs.statSync(verPath).isDirectory()) continue;
              for (const platDir of fs.readdirSync(verPath)) {
                if (!platDir.includes(arch)) {
                  removeDirRecursive(path.join(verPath, platDir));
                }
              }
            }
          }
        } else {
          removeDirRecursive(thirdPartyPath);
        }

        const binPath = path.join(nodePtyPath, "bin");
        if (fs.existsSync(binPath)) {
          for (const dir of fs.readdirSync(binPath)) {
            if (!dir.startsWith(`${platform}-${arch}-`)) {
              removeDirRecursive(path.join(binPath, dir));
            }
          }
        }
        const nptBuild = path.join(nodePtyPath, "build");
        if (fs.existsSync(nptBuild)) {
          const nptEntries = fs.readdirSync(nptBuild);
          for (const entry of nptEntries) {
            if (entry !== "Release") {
              const entryPath = path.join(nptBuild, entry);
              if (fs.statSync(entryPath).isDirectory()) {
                removeDirRecursive(entryPath);
              } else {
                removeFile(entryPath);
              }
            }
          }
          const nptRelease = path.join(nptBuild, "Release");
          if (fs.existsSync(nptRelease)) {
            const releaseEntries = fs.readdirSync(nptRelease, {
              withFileTypes: true,
            });
            for (const entry of releaseEntries) {
              const fullPath = path.join(nptRelease, entry.name);
              if (
                entry.name !== "pty.node" &&
                entry.name !== "spawn-helper"
              ) {
                if (entry.isDirectory()) {
                  removeDirRecursive(fullPath);
                } else {
                  removeFile(fullPath);
                }
              }
            }
          }
        }
        removeDirRecursive(path.join(nodePtyPath, "node_modules"));
        walkDir(path.join(nodePtyPath, "lib"), (fp) => {
          if (fp.endsWith(".test.js")) removeFile(fp);
        });
      }

      const junkPatterns = [
        /\.md$/i,
        /LICENSE(\..*)?$/i,
        /LICENCE(\..*)?$/i,
        /CHANGELOG(\..*)?$/i,
        /HISTORY(\..*)?$/i,
        /\.npmignore$/,
        /\.travis\.yml$/,
        /\.eslintrc(\..*)?$/,
        /\.prettierrc(\..*)?$/,
        /\.editorconfig$/,
        /\.jshintrc$/,
        /tsconfig\.json$/,
        /\.github$/,
        /\.gitattributes$/,
        /Makefile$/,
        /Gruntfile\.js$/,
        /Gulpfile\.js$/,
        /\.DS_Store$/,
        /\.map$/,
        /\.ts$/,
        /\.cc$/,
        /\.cpp$/,
        /\.hpp$/,
        /\.h$/,
        /\.c$/,
        /\.o$/,
        /\.gyp$/,
        /\.gypi$/,
        /\.mk$/,
        /\.stamp$/,
        /\.d$/,
      ];

      let cleanedCount = 0;
      walkDir(nodeModulesPath, (filePath) => {
        const basename = path.basename(filePath);
        if (basename.endsWith(".d.ts") || basename.endsWith(".node")) return;
        if (junkPatterns.some((p) => p.test(basename))) {
          fs.unlinkSync(filePath);
          cleanedCount++;
        }
      });

      console.log(
        `   ✅ Cleaned ${cleanedCount} non-runtime files from node_modules`,
      );
    },

    packageAfterCopy: async (config, buildPath, electronVersion, platform, arch) => {
      console.log(`\n📦 Packaging for ${platform}-${arch}...`);
      console.log(`   buildPath: ${buildPath}`);

      const codexSrc = getCodexBinaryPath(platform, arch);
      const binaryName = platform === "win32" ? "codex.exe" : "codex";

      const resourcesPath = path.dirname(buildPath);
      const codexDest = path.join(resourcesPath, binaryName);

      if (codexSrc && fs.existsSync(codexSrc)) {
        fs.copyFileSync(codexSrc, codexDest);
        fs.chmodSync(codexDest, 0o755);
        console.log(`✅ Copied codex binary: ${codexSrc} -> ${codexDest}`);
      } else {
        console.error(`❌ Codex binary not found for ${platform}-${arch}`);
        console.error(`   Tried: resources/bin/${platform}-${arch}/${binaryName}`);
        console.error(`   Tried: node_modules/@cometix/codex/vendor/.../codex/${binaryName}`);
        process.exit(1);
      }
    },
  },
};
