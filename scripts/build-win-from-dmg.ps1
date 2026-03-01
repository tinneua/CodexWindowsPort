param(
  [Parameter(Mandatory = $true)]
  [string]$DmgPath,
  [switch]$NoBuild,
  [switch]$KeepTemp
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

function Write-Log {
  param([string]$Message)
  Write-Host "[build-win-from-dmg] $Message"
}

function Fail {
  param([string]$Message)
  throw "[build-win-from-dmg] ERROR: $Message"
}

function Join-ArchiveEntryPath {
  param(
    [string]$BasePath,
    [string]$ArchiveEntry
  )
  $parts = $ArchiveEntry -split "[\\/]+" | Where-Object { $_ -ne "" }
  $result = $BasePath
  foreach ($part in $parts) {
    $result = Join-Path $result $part
  }
  return $result
}

function Replace-Directory {
  param(
    [string]$SourceDir,
    [string]$TargetDir
  )
  if (-not (Test-Path $SourceDir)) {
    Fail "Missing source directory: $SourceDir"
  }

  if (Test-Path $TargetDir) {
    Remove-Item -Path $TargetDir -Recurse -Force
  }

  $targetParent = Split-Path -Path $TargetDir -Parent
  if (-not (Test-Path $targetParent)) {
    New-Item -ItemType Directory -Path $targetParent -Force | Out-Null
  }

  Copy-Item -Path $SourceDir -Destination $TargetDir -Recurse -Force
}

function Get-SevenZipPath {
  param([string]$ResolvedDmgPath)

  $candidates = @()
  if ($env:SEVEN_ZIP_PATH) { $candidates += $env:SEVEN_ZIP_PATH }

  $cmd7z = Get-Command 7z -ErrorAction SilentlyContinue
  if ($cmd7z) { $candidates += $cmd7z.Source }

  $programFiles = [Environment]::GetFolderPath("ProgramFiles")
  if ($programFiles) {
    $candidates += (Join-Path $programFiles "7-Zip\\7z.exe")
  }

  $programFilesX86 = ${env:ProgramFiles(x86)}
  if ($programFilesX86) {
    $candidates += (Join-Path $programFilesX86 "7-Zip\\7z.exe")
  }

  $projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
  $candidates += (Join-Path $projectRoot "node_modules\\electron-winstaller\\vendor\\7z-x64.exe")
  $candidates += (Join-Path $projectRoot "node_modules\\electron-winstaller\\vendor\\7z.exe")

  $seen = @{}
  foreach ($candidate in $candidates) {
    if (-not $candidate) { continue }
    if ($seen.ContainsKey($candidate)) { continue }
    $seen[$candidate] = $true

    if ($candidate -ne "7z" -and -not (Test-Path $candidate)) {
      continue
    }

    try {
      $out = & $candidate l -slt $ResolvedDmgPath 2>&1 | Out-String
      if ($LASTEXITCODE -eq 0 -and $out -match "Type = Dmg") {
        return $candidate
      }
    } catch {
      continue
    }
  }

  return $null
}

function Get-ProcessPathSafe {
  param([System.Diagnostics.Process]$Process)

  try {
    return $Process.Path
  } catch {
    return $null
  }
}

function Should-StopForBuild {
  param([System.Diagnostics.Process]$Process)

  $name = $Process.ProcessName
  $path = Get-ProcessPathSafe -Process $Process
  if (-not $path) {
    return $false
  }

  $pathLower = $path.ToLowerInvariant()

  # Never terminate the Codex CLI process that runs this agent.
  if ($pathLower -like "*@openai\\codex*") {
    return $false
  }

  if ($name -ieq "Update" -and $pathLower -like "*\\update.exe") {
    return $true
  }

  if ($name -ieq "Codex" -and $pathLower -like "*\\codex.exe") {
    return $true
  }

  return $false
}

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

if (-not (Test-Path $DmgPath)) {
  Fail "DMG not found: $DmgPath"
}

$resolvedDmgPath = (Resolve-Path $DmgPath).Path
Write-Log "DMG: $resolvedDmgPath"

$sevenZip = Get-SevenZipPath -ResolvedDmgPath $resolvedDmgPath
if (-not $sevenZip) {
  Fail "Could not find a working 7z executable that can read this DMG. Install 7-Zip 23+ or set SEVEN_ZIP_PATH."
}
Write-Log "Using 7z: $sevenZip"

$listOutput = & $sevenZip l -slt $resolvedDmgPath 2>&1 | Out-String
if ($LASTEXITCODE -ne 0) {
  Fail "Failed to list DMG contents with 7z"
}

$pathEntries = @()
foreach ($line in ($listOutput -split "`r?`n")) {
  if ($line -like "Path = *") {
    $pathEntries += $line.Substring(7).Trim()
  }
}

$appAsarEntry = $pathEntries |
  Where-Object { $_ -match "[\\/]Contents[\\/]Resources[\\/]app\.asar$" } |
  Select-Object -First 1
$appAsarUnpackedEntry = $pathEntries |
  Where-Object { $_ -match "[\\/]Contents[\\/]Resources[\\/]app\.asar\.unpacked$" } |
  Select-Object -First 1
$notificationEntry = $pathEntries |
  Where-Object { $_ -match "[\\/]Contents[\\/]Resources[\\/]notification\.wav$" } |
  Select-Object -First 1

if (-not $appAsarEntry) {
  Fail "Could not find app.asar entry inside DMG"
}
if (-not $appAsarUnpackedEntry) {
  Fail "Could not find app.asar.unpacked entry inside DMG"
}
if (-not $notificationEntry) {
  Fail "Could not find notification.wav entry inside DMG"
}

Write-Log "Extracting DMG entries:"
Write-Log "  - $appAsarEntry"
Write-Log "  - $appAsarUnpackedEntry"
Write-Log "  - $notificationEntry"

$tempRoot = Join-Path $projectRoot "out\\tmp-dmg-import"
$dmgExtractDir = Join-Path $tempRoot "dmg"
$asarExtractDir = Join-Path $tempRoot "asar"

if (Test-Path $tempRoot) {
  Remove-Item -Path $tempRoot -Recurse -Force
}
New-Item -ItemType Directory -Path $dmgExtractDir -Force | Out-Null
New-Item -ItemType Directory -Path $asarExtractDir -Force | Out-Null

& $sevenZip x $resolvedDmgPath $appAsarEntry $appAsarUnpackedEntry $notificationEntry "-o$dmgExtractDir" -y | Out-Null
if ($LASTEXITCODE -ne 0) {
  Fail "7z extraction failed"
}

$extractedAsarPath = Join-ArchiveEntryPath -BasePath $dmgExtractDir -ArchiveEntry $appAsarEntry
$extractedNotificationPath = Join-ArchiveEntryPath -BasePath $dmgExtractDir -ArchiveEntry $notificationEntry

if (-not (Test-Path $extractedAsarPath)) {
  Fail "Extracted app.asar not found: $extractedAsarPath"
}
if (-not (Test-Path $extractedNotificationPath)) {
  Fail "Extracted notification.wav not found: $extractedNotificationPath"
}

$asarCli = Join-Path $projectRoot "node_modules\\@electron\\asar\\bin\\asar.js"
if (-not (Test-Path $asarCli)) {
  Fail "asar CLI not found at: $asarCli"
}

Write-Log "Extracting app.asar..."
& node $asarCli extract $extractedAsarPath $asarExtractDir
if ($LASTEXITCODE -ne 0) {
  Fail "asar extraction failed"
}

$sourceViteBuild = Join-Path $asarExtractDir ".vite\\build"
$sourceWebview = Join-Path $asarExtractDir "webview"

if (-not (Test-Path $sourceViteBuild)) {
  Fail "Missing .vite/build in extracted app.asar"
}
if (-not (Test-Path $sourceWebview)) {
  Fail "Missing webview in extracted app.asar"
}

Write-Log "Syncing app files into project..."
Replace-Directory -SourceDir $sourceViteBuild -TargetDir (Join-Path $projectRoot "src\\.vite\\build")
Replace-Directory -SourceDir $sourceWebview -TargetDir (Join-Path $projectRoot "src\\webview")
Copy-Item -Path $extractedNotificationPath -Destination (Join-Path $projectRoot "resources\\notification.wav") -Force

$sourcePackagePath = Join-Path $asarExtractDir "package.json"
$repoPackagePath = Join-Path $projectRoot "package.json"
if (Test-Path $sourcePackagePath) {
  Write-Log "Syncing build metadata from DMG package.json..."
  $syncScript = Join-Path $projectRoot "scripts\\sync-dmg-package-metadata.js"
  if (-not (Test-Path $syncScript)) {
    Fail "Metadata sync helper not found: $syncScript"
  }
  $metaOut = & node $syncScript $sourcePackagePath $repoPackagePath
  if ($LASTEXITCODE -ne 0) {
    Fail "Failed to sync package metadata from DMG"
  }
  Write-Log "Metadata synced: $metaOut"
}

Write-Log "Import complete"

if (-not $NoBuild) {
  Write-Log "Building Windows x64 package..."
  foreach ($procName in @("Codex", "Update")) {
    $procs = Get-Process -Name $procName -ErrorAction SilentlyContinue
    if ($procs) {
      foreach ($proc in $procs) {
        if (Should-StopForBuild -Process $proc) {
          Write-Log "Stopping process '$($proc.ProcessName)' (PID $($proc.Id)) to avoid locked output files..."
          $proc | Stop-Process -Force -ErrorAction SilentlyContinue
        } else {
          $path = Get-ProcessPathSafe -Process $proc
          Write-Log "Skipping process '$($proc.ProcessName)' (PID $($proc.Id)); path not a desktop build target: $path"
        }
      }
    }
  }
  Start-Sleep -Milliseconds 600

  $portableDir = Join-Path $projectRoot "out\\Codex-win32-x64"
  $squirrelDir = Join-Path $projectRoot "out\\make\\squirrel.windows"
  if (Test-Path $portableDir) {
    try {
      Remove-Item -Path $portableDir -Recurse -Force
    } catch {
      Fail "Could not clean $portableDir. Close any running Codex instance and retry. Details: $($_.Exception.Message)"
    }
  }
  if (Test-Path $squirrelDir) {
    try {
      Remove-Item -Path $squirrelDir -Recurse -Force
    } catch {
      Fail "Could not clean $squirrelDir. Details: $($_.Exception.Message)"
    }
  }

  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  & npm.cmd run build:win-x64
  if ($LASTEXITCODE -ne 0) {
    Fail "Windows build failed"
  }

  $portableExe = Join-Path $projectRoot "out\\Codex-win32-x64\\Codex.exe"
  if (-not (Test-Path $portableExe)) {
    Fail "Portable exe not found after build: $portableExe"
  }

  $installerExe = $null
  if (Test-Path $squirrelDir) {
    $installerExe = Get-ChildItem -Path $squirrelDir -Recurse -File -Filter "* Setup.exe" |
      Sort-Object -Property FullName |
      Select-Object -Last 1
  }

  if (-not $installerExe) {
    Fail "Installer exe not found under out\\make\\squirrel.windows"
  }

  Write-Log "Build successful"
  Write-Log "Portable app exe: $portableExe"
  Write-Log "Installer exe: $($installerExe.FullName)"
} else {
  Write-Log "Import successful (build skipped --NoBuild)"
}

if (-not $KeepTemp) {
  Remove-Item -Path $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
} else {
  Write-Log "Temp files kept at: $tempRoot"
}
