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

$isZh = ((Get-Culture).Name -like "zh*") -or ($env:TOKEN_TRACKER_LANG -like "zh*")
Write-Host ""
if ($isZh) {
@"
========================================================================
✅ Token Tracker for Antigravity 安装成功！
   安装路径：$InstallDir
   开源主页：https://github.com/xzha0637-design/token-tracker
========================================================================

📘 新手上手说明书（装完无需重启，直接可用；如由 AI 助手代装，请将以下指南完整展示给用户）

【1. 三个原生可视面板】
  • 全景监控看板：左侧栏 Plugins → Token Tracker（仅统计 Antigravity 额度、5h 水位、模型/项目/会话）
  • 同屏上下文监控：对话右上角侧栏点 + → Context Monitor（实时剩余容量、缓存 TTL 倒计时、单步膨胀 Top）
  • Codex 协同工作台：对话右上角侧栏点 + → Codex Migrate（或聊天输入 /codex ui，支持一键迁移与派单）

【2. 0-LLM 秒出指令（不消耗任何 Token，~40ms 秒回）】
  • /context                  查看当前对话 10 维上下文占用与压缩预警
  • /context audit            体检 Turn-0 静态上下文开销（Skills / MCP / Rules）
  • /context handoff          生成脱敏交接包，复制到新对话无缝接力
  • /token-usage [7d|30d|all] 秒出 Antigravity 用量账单（加 card 渲染交互图表）
  • /codex  /  /codex 1       列出本机 Codex 会话 / 导出第 1 条交接摘要
  • /codex resume 1           免复制直接让当前对话接手第 1 条 Codex 任务

【3. Antigravity ↔ Codex 双向协同（自然语言直接说）】
  • 在任意对话中直接说：「跟 Codex 协同工作：你负责拆解和验收，让 Codex 改代码并跑测试」
  • 自动通过 app-server / codex queue 与本机 Codex 桌面端实时联动，默认同工作区持续同一会话
  • 如本机尚未安装 Codex CLI：npm install -g @openai/codex && codex login

【4. 实用小贴士】
  • 面板右上角切换「EN / 中文」后，/context 与 /token-usage 的输出语言会自动同步
  • 日后更新：重新执行一次安装命令即可；卸载：追加 -Uninstall
========================================================================
"@ | Write-Host
} else {
@"
========================================================================
✅ Token Tracker for Antigravity installed successfully!
   Path: $InstallDir
   Repo: https://github.com/xzha0637-design/token-tracker
========================================================================

📘 Quickstart Guide (No restart needed — if installed by an AI agent, please share this guide with the user)

[1. Three Native Visual Surfaces]
  • Full Dashboard:    Left Sidebar -> Plugins -> Token Tracker (Antigravity quota, 5h burn, models/workspaces/sessions)
  • Context Monitor:   Top-right side panel '+' -> Context Monitor (live remaining capacity, Cache TTL, Top Spikes)
  • Codex Workbench:   Top-right side panel '+' -> Codex Migrate (or type /codex ui for 1-click migration & delegation)

[2. Instant 0-LLM Slash Commands (0 tokens, ~40ms)]
  • /context                  10-category Context Window breakdown & compaction gauge
  • /context audit            Turn-0 startup bloat audit (Skills / MCP / Rules)
  • /context handoff          Secret-redacted handoff brief for a fresh chat
  • /token-usage [7d|30d|all] Instant Antigravity usage report (append 'card' for interactive chart)
  • /codex  /  /codex 1       List local Codex sessions / export handoff brief
  • /codex resume 1           Continue Codex session #1 in the current chat (zero copy-paste)

[3. Bidirectional Antigravity <-> Codex Collaboration]
  • Just say naturally in chat: "Collaborate with Codex: plan & review while Codex edits code and runs tests"
  • Automatically uses app-server / codex queue with native Codex Desktop visibility & persistent workspace session
  • Need Codex CLI? Run: npm install -g @openai/codex && codex login

[4. Tips]
  • Switching EN / 中文 in the dashboard automatically syncs /context & /token-usage language
  • Update anytime by re-running the install command; uninstall with: -Uninstall
========================================================================
"@ | Write-Host
}
