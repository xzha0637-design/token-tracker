# One-line zero-config installer for Token Tracker (Google Antigravity Plugin)
# Usage (PowerShell):
#   irm https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.ps1 | iex
# Uninstall:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.ps1))) -Uninstall
param(
  [switch]$Uninstall,
  [string]$Ref = "main",
  [string]$InstallDir = (Join-Path $env:USERPROFILE ".gemini\config\plugins\token-tracker")
)

$ErrorActionPreference = "Stop"
$RepoUrl = "https://github.com/xzha0637-design/token-tracker.git"

if ($Uninstall) {
  if (Test-Path $InstallDir) {
    Remove-Item -Recurse -Force $InstallDir
    Write-Host "Removed Token Tracker from $InstallDir" -ForegroundColor Green
  } else {
    Write-Host "Token Tracker is not installed at $InstallDir"
  }
  Write-Host "Your custom pricing.json in plugin_data was preserved."
  exit 0
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js 20+ is required (https://nodejs.org)."
  exit 1
}

$nodeMajor = [int](node -p "parseInt(process.versions.node.split('.')[0], 10)")
if ($nodeMajor -lt 20) {
  Write-Error "Node.js 20+ is required (found $(node -v))."
  exit 1
}

$parentDir = Split-Path -Parent $InstallDir
New-Item -ItemType Directory -Force -Path $parentDir | Out-Null

if (Test-Path (Join-Path $InstallDir ".git")) {
  Write-Host "Updating existing Token Tracker at $InstallDir..."
  git -C $InstallDir fetch --depth 1 origin $Ref
  git -C $InstallDir checkout -q FETCH_HEAD
} else {
  if (Test-Path $InstallDir) {
    Remove-Item -Recurse -Force $InstallDir
  }
  if (Get-Command git -ErrorAction SilentlyContinue) {
    Write-Host "Cloning Token Tracker ($Ref) to $InstallDir..."
    git clone --depth 1 --branch $Ref $RepoUrl $InstallDir
  } else {
    $zipUrl = "https://github.com/xzha0637-design/token-tracker/archive/refs/heads/$Ref.zip"
    $tmpZip = Join-Path $env:TEMP "token-tracker-$Ref.zip"
    $tmpDir = Join-Path $env:TEMP "token-tracker-extract-$PID"
    Write-Host "Downloading Token Tracker ($Ref)..."
    Invoke-WebRequest -Uri $zipUrl -OutFile $tmpZip
    Expand-Archive -Path $tmpZip -DestinationPath $tmpDir -Force
    $inner = Get-ChildItem -Directory $tmpDir | Select-Object -First 1
    Move-Item -Path $inner.FullName -Destination $InstallDir
    Remove-Item -Force $tmpZip
    Remove-Item -Recurse -Force $tmpDir
  }
}

Write-Host "Running self-check..."
node (Join-Path $InstallDir "scripts\token_stats.mjs") --audit --lang en | Out-Null

Write-Host ""
Write-Host "Token Tracker installed successfully at: $InstallDir" -ForegroundColor Green
Write-Host "1. Open Antigravity -> Left Sidebar -> Plugins -> Token Tracker."
Write-Host "2. Type /context in any chat (instant 0-LLM local report) or /context card."
Write-Host "3. Click '+' -> Context Monitor in the right side panel to pin beside Chat."
