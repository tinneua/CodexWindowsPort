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
  const sourceMapRe = /\n\/\/# sourceMappingURL=.*$/;
  if (sourceMapRe.test(source)) {
    return source.replace(sourceMapRe, `\n${PATCH_BLOCK}\n$&`);
  }
  return `${source}\n${PATCH_BLOCK}\n`;
}

function main() {
  const isCheck = process.argv.includes("--check");
  const mainPath = locateMainBundle();
  const relPath = path.relative(path.join(__dirname, ".."), mainPath);
  const source = fs.readFileSync(mainPath, "utf8");
  const alreadyPatched = source.includes(PATCH_START) && source.includes(PATCH_END);

  if (isCheck) {
    console.log(`Target file: ${relPath}`);
    console.log(`Patch marker present: ${alreadyPatched ? "yes" : "no"}`);
    return;
  }

  if (alreadyPatched) {
    console.log("Windows env persistence patch already applied.");
    return;
  }

  const patched = insertPatch(source);
  fs.writeFileSync(mainPath, patched, "utf8");
  console.log(`Applied Windows env persistence patch to ${relPath}`);
}

main();

