/**
 * Build patch: enforce Windows PATH/env normalization at app startup.
 *
 * This app bundle can inherit a truncated PATH on Windows, which breaks
 * command resolution in agent subprocesses. We append a startup patch block
 * to main bundle code so every build repairs process.env early.
 *
 * Usage:
 *   node scripts/patch-windows-env-persistence.js
 *   node scripts/patch-windows-env-persistence.js --check
 */
const fs = require("fs");
const path = require("path");

const PATCH_START = "CODEX_WINDOWS_ENV_PATCH_START";
const PATCH_END = "CODEX_WINDOWS_ENV_PATCH_END";
const PATCH_HOME_SYNC_MARKER = "CODEX_WINDOWS_ENV_PATCH_CODEX_HOME_SYNC";
const PATCH_HOME_PREFER_PROFILE_MARKER = "CODEX_WINDOWS_ENV_PATCH_CODEX_HOME_PREFER_PROFILE";
const PATCH_CLI_PATH_MARKER = "CODEX_WINDOWS_ENV_PATCH_CODEX_CLI_PATH";
const PATCH_CLI_PATH_FIX_MARKER = "CODEX_WINDOWS_ENV_PATCH_CODEX_CLI_PATH_FIX7";

const PATCH_BLOCK = `
;(()=>{/* ${PATCH_START} */
try{
if(process.platform!=="win32")return;
const childProcess=require("child_process");
const fs=require("fs");
const path=require("path");
const os=require("os");
function getEnvValue(obj,key){
  if(!obj)return void 0;
  if(obj[key]!=null)return obj[key];
  const lk=String(key).toLowerCase();
  for(const k of Object.keys(obj)){
    if(k.toLowerCase()===lk)return obj[k];
  }
}
function trimQuotes(v){
  const s=String(v||"").trim();
  return s.startsWith('"')&&s.endsWith('"')&&s.length>=2?s.slice(1,-1):s;
}
function splitPath(v){
  return String(v||"").split(";").map(trimQuotes).filter(Boolean);
}
function expandEnvVars(v){
  return String(v||"").replace(/%([^%]+)%/g,(_,name)=>{
    const hit=getEnvValue(process.env,name);
    return hit!=null&&String(hit).length>0?String(hit):\`%\${name}%\`;
  });
}
function dedupePath(parts){
  const out=[];
  const seen=new Set();
  for(const part of parts){
    const clean=trimQuotes(part).replace(/[\\\\/]+$/,"");
    if(!clean)continue;
    const key=clean.toLowerCase();
    if(seen.has(key))continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}
function parseRegPath(out){
  const lines=String(out||"").split(/\\r?\\n/);
  for(const line of lines){
    const m=line.match(/\\sPath\\s+REG_[A-Z0-9_]+\\s+(.+)$/i);
    if(m&&m[1])return m[1].trim();
  }
  return "";
}
function pickRegExe(){
  const systemRoot=getEnvValue(process.env,"SystemRoot")||"C:\\\\Windows";
  const candidates=[
    path.join(systemRoot,"System32","reg.exe"),
    "C:\\\\Windows\\\\System32\\\\reg.exe",
    "reg.exe"
  ];
  for(const candidate of candidates){
    if(candidate==="reg.exe")return candidate;
    try{
      if(fs.existsSync(candidate))return candidate;
    }catch{}
  }
  return "reg.exe";
}
function queryRegPath(regExe,key){
  try{
    const r=childProcess.spawnSync(regExe,["query",key,"/v","Path"],{
      encoding:"utf8",
      windowsHide:true
    });
    if(r.status===0)return parseRegPath(r.stdout||"");
  }catch{}
  return "";
}
function pushIfExists(parts,target){
  if(!target)return;
  try{
    if(fs.existsSync(target)){
      const stat=fs.statSync(target);
      parts.push(stat.isFile()?path.dirname(target):target);
      return;
    }
  }catch{}
}
const pathKey=Object.keys(process.env).find((k)=>k.toLowerCase()==="path")||"Path";
const currentPath=String(
  process.env[pathKey]??process.env.Path??process.env.PATH??""
);
const regExe=pickRegExe();
const userPath=queryRegPath(regExe,"HKCU\\\\Environment");
const machinePath=queryRegPath(
  regExe,
  "HKLM\\\\SYSTEM\\\\CurrentControlSet\\\\Control\\\\Session Manager\\\\Environment"
);
const mergedParts=[
  ...splitPath(currentPath),
  ...splitPath(expandEnvVars(userPath)),
  ...splitPath(expandEnvVars(machinePath))
];
const systemRoot=getEnvValue(process.env,"SystemRoot")||getEnvValue(process.env,"WINDIR")||"C:\\\\Windows";
mergedParts.push(path.join(systemRoot,"System32"));
mergedParts.push(systemRoot);
mergedParts.push(path.join(systemRoot,"System32","Wbem"));
mergedParts.push(path.join(systemRoot,"System32","WindowsPowerShell","v1.0"));
const userProfile=getEnvValue(process.env,"USERPROFILE")||os.homedir();
const localAppData=getEnvValue(process.env,"LOCALAPPDATA")||path.join(userProfile,"AppData","Local");
const rgCandidates=[
  process.resourcesPath?path.join(process.resourcesPath,"rg.exe"):null,
  process.resourcesPath?path.join(process.resourcesPath,"bin","rg.exe"):null,
  path.join(userProfile,".codex","vendor","ripgrep","rg.exe"),
  path.join(localAppData,"Volta","tools","image","packages","@openai","codex","node_modules","@openai","codex","node_modules","@openai","codex-win32-x64","vendor","x86_64-pc-windows-msvc","rg","rg.exe")
];
for(const c of rgCandidates)pushIfExists(mergedParts,c);
const mergedPath=dedupePath(mergedParts).join(";");
process.env[pathKey]=mergedPath;
process.env.Path=mergedPath;
process.env.PATH=mergedPath;
const comspec=getEnvValue(process.env,"ComSpec")||path.join(systemRoot,"System32","cmd.exe");
process.env.ComSpec=process.env.ComSpec||comspec;
process.env.COMSPEC=process.env.COMSPEC||process.env.ComSpec||comspec;
process.env.SystemRoot=process.env.SystemRoot||systemRoot;
process.env.WINDIR=process.env.WINDIR||systemRoot;
if(!getEnvValue(process.env,"PATHEXT")){
  const pathExt=".COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC";
  process.env.PATHEXT=pathExt;
  process.env.PathExt=pathExt;
}
function looksLikeCodexStateRoot(root){
  if(!root)return false;
  try{
    return fs.existsSync(path.join(root,"state_5.sqlite"))||fs.existsSync(path.join(root,"sessions"));
  }catch{
    return false;
  }
}
const preferredCodexHome=path.join(userProfile,".codex");
const existingCodexHome=getEnvValue(process.env,"CODEX_HOME");
let resolvedCodexHome=
  existingCodexHome!=null&&String(existingCodexHome).trim().length>0
    ? trimQuotes(String(existingCodexHome))
    : preferredCodexHome;
if(looksLikeCodexStateRoot(preferredCodexHome)){
  resolvedCodexHome=preferredCodexHome;
}
if(!resolvedCodexHome){
  resolvedCodexHome=preferredCodexHome;
}
process.env.CODEX_HOME=resolvedCodexHome;
function resolveCommandPath(commandName){
  try{
    const result=childProcess.spawnSync("where",[commandName],{
      encoding:"utf8",
      windowsHide:true
    });
    if(result.status!==0)return "";
    const lines=String(result.stdout||"").split(/\\r?\\n/);
    for(const line of lines){
      const candidate=trimQuotes(expandEnvVars(line));
      if(!candidate)continue;
      try{
        if(fs.existsSync(candidate))return candidate;
      }catch{}
    }
  }catch{}
  return "";
}
function isExecutableFile(candidate){
  const expanded=trimQuotes(expandEnvVars(candidate));
  if(!expanded)return false;
  if(path.extname(expanded).toLowerCase()!==".exe")return false;
  try{
    return fs.existsSync(expanded)&&fs.statSync(expanded).isFile();
  }catch{
    return false;
  }
}
function isDesktopAppExecutable(candidate){
  const expanded=trimQuotes(expandEnvVars(candidate));
  if(!expanded)return false;
  const normalized=expanded.split("/").join("\\\\").toLowerCase();
  const runningExecutable=(process.execPath||"").split("/").join("\\\\").toLowerCase();
  if(runningExecutable&&normalized===runningExecutable)return true;
  return (
    normalized.includes("\\\\appdata\\\\local\\\\codex\\\\app-")&&normalized.endsWith("\\\\codex.exe")
  )||(
    normalized.includes("\\\\appdata\\\\local\\\\codex\\\\")&&normalized.endsWith("\\\\codex.exe")
  );
}
function isCodexCliExecutable(candidate){
  const expanded=trimQuotes(expandEnvVars(candidate));
  if(!isExecutableFile(expanded))return false;
  if(isDesktopAppExecutable(expanded))return false;
  try{
    const probe=childProcess.spawnSync(expanded,["--version"],{
      encoding:"utf8",
      windowsHide:true,
      timeout:3000
    });
    if(probe.status!==0)return false;
    const text=(String(probe.stdout||"")+"\\n"+String(probe.stderr||"")).toLowerCase();
    return text.includes("codex-cli");
  }catch{
    return false;
  }
}
function firstExistingExecutable(candidates){
  for(const candidate of candidates){
    if(!candidate)continue;
    if(isCodexCliExecutable(candidate)){
      return trimQuotes(expandEnvVars(candidate));
    }
  }
  return "";
}
function resolveCodexCliExe(){
  const byWhere=firstExistingExecutable([resolveCommandPath("codex.exe")]);
  if(byWhere)return byWhere;
  const knownCandidates=[
    path.join(localAppData,"Volta","tools","image","packages","@openai","codex","node_modules","@openai","codex","node_modules","@openai","codex-win32-x64","vendor","x86_64-pc-windows-msvc","codex","codex.exe"),
    path.join(userProfile,"AppData","Roaming","npm","node_modules","@openai","codex","node_modules","@openai","codex-win32-x64","vendor","x86_64-pc-windows-msvc","codex","codex.exe")
  ];
  return firstExistingExecutable(knownCandidates);
}
function resolveBundledCodexCliExe(){
  const candidates=[];
  if(process.resourcesPath){
    candidates.push(path.join(process.resourcesPath,"codex.exe"));
  }
  const execPath=trimQuotes(process.execPath||"");
  if(execPath){
    candidates.push(path.join(path.dirname(execPath),"resources","codex.exe"));
  }
  return firstExistingExecutable(candidates);
}
const configuredCliPath=getEnvValue(process.env,"CODEX_CLI_PATH")??getEnvValue(process.env,"CUSTOM_CLI_PATH");
const configuredCliPathExists=configuredCliPath!=null&&String(configuredCliPath).trim().length>0;
if(configuredCliPathExists&&!isCodexCliExecutable(configuredCliPath)){
  delete process.env.CODEX_CLI_PATH;
  delete process.env.CUSTOM_CLI_PATH;
}
const discoveredCliPath=resolveCodexCliExe();
const bundledCliPath=resolveBundledCodexCliExe();
const resolvedCliPath=
  configuredCliPathExists&&isCodexCliExecutable(configuredCliPath)
    ? trimQuotes(expandEnvVars(configuredCliPath))
    : (discoveredCliPath||bundledCliPath);
if(resolvedCliPath){
  process.env.CODEX_CLI_PATH=resolvedCliPath;
}
/* ${PATCH_HOME_SYNC_MARKER} */
/* ${PATCH_HOME_PREFER_PROFILE_MARKER} */
/* ${PATCH_CLI_PATH_MARKER} */
/* ${PATCH_CLI_PATH_FIX_MARKER} */
}catch{}
})();/* ${PATCH_END} */
`;

function locateMainBundle() {
  const buildDir = path.join(__dirname, "..", "src", ".vite", "build");
  if (!fs.existsSync(buildDir)) {
    console.error("Missing build directory:", buildDir);
    process.exit(1);
  }

  const files = fs.readdirSync(buildDir).filter((f) => /^main(-[^.]+)?\.js$/.test(f));
  if (files.length === 0) {
    console.error("No main bundle found under:", buildDir);
    process.exit(1);
  }

  const hashed = files.find((f) => f !== "main.js");
  return path.join(buildDir, hashed || files[0]);
}

function insertPatch(source) {
  const strictModeRe = /^(?:"use strict"|'use strict');\r?\n/;
  const strictMatch = source.match(strictModeRe);
  if (strictMatch) {
    return `${strictMatch[0]}${PATCH_BLOCK}\n${source.slice(strictMatch[0].length)}`;
  }
  return `${PATCH_BLOCK}\n${source}`;
}

function removeExistingPatchBlock(source) {
  const startToken = `/* ${PATCH_START} */`;
  const endToken = `/* ${PATCH_END} */`;
  const startMarkerIndex = source.indexOf(startToken);
  if (startMarkerIndex < 0) return null;
  const endMarkerIndex = source.indexOf(endToken, startMarkerIndex);
  if (endMarkerIndex < 0) return null;
  const blockStartIndex = source.lastIndexOf(";(()=>{", startMarkerIndex);
  if (blockStartIndex < 0) return null;
  const blockEndIndex = source.indexOf("*/", endMarkerIndex);
  if (blockEndIndex < 0) return null;
  const before = source.slice(0, blockStartIndex).replace(/\s*$/, "");
  const after = source.slice(blockEndIndex + 2).replace(/^\s*/, "");
  return before && after ? `${before}\n${after}` : `${before}${after}`;
}

function main() {
  const isCheck = process.argv.includes("--check");
  const mainPath = locateMainBundle();
  const relPath = path.relative(path.join(__dirname, ".."), mainPath);
  const source = fs.readFileSync(mainPath, "utf8");
  const hasPatchEnvelope = source.includes(PATCH_START) && source.includes(PATCH_END);
  const hasHomeSync = source.includes(PATCH_HOME_SYNC_MARKER);
  const hasHomePreferProfile = source.includes(PATCH_HOME_PREFER_PROFILE_MARKER);
  const hasCliPathMarker = source.includes(PATCH_CLI_PATH_MARKER);
  const hasCliPathFixMarker = source.includes(PATCH_CLI_PATH_FIX_MARKER);

  if (isCheck) {
    console.log(`Target file: ${relPath}`);
    console.log(`Patch marker present: ${hasPatchEnvelope ? "yes" : "no"}`);
    console.log(`Home sync marker present: ${hasHomeSync ? "yes" : "no"}`);
    console.log(`Home prefer-profile marker present: ${hasHomePreferProfile ? "yes" : "no"}`);
    console.log(`CLI path marker present: ${hasCliPathMarker ? "yes" : "no"}`);
    console.log(`CLI path fix marker present: ${hasCliPathFixMarker ? "yes" : "no"}`);
    return;
  }

  if (
    hasPatchEnvelope &&
    hasHomeSync &&
    hasHomePreferProfile &&
    hasCliPathMarker &&
    hasCliPathFixMarker
  ) {
    console.log("Windows env persistence patch already applied.");
    return;
  }

  let patched;
  if (
    hasPatchEnvelope &&
    (!hasHomeSync || !hasHomePreferProfile || !hasCliPathMarker || !hasCliPathFixMarker)
  ) {
    const unpatchedSource = removeExistingPatchBlock(source);
    if (!unpatchedSource) {
      console.error("Found patch envelope markers but failed to match patch block for replacement.");
      process.exit(1);
    }
    patched = insertPatch(unpatchedSource);
    console.log("Updated Windows env persistence patch block.");
  } else {
    patched = insertPatch(source);
    console.log("Applied Windows env persistence patch.");
  }

  fs.writeFileSync(mainPath, patched, "utf8");
  console.log(`Patched ${relPath}`);
}

main();
