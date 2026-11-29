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

📘 新手上手说明书（v2.7.0 · 装完无需重启，直接可用；如由 AI 助手代装，请将以下指南完整展示给用户）

【1. 三个官方原生面板（Apple macOS 视觉 · 热查 0.01ms）】
  • 全景监控看板：左侧栏 Plugins → Token Tracker（Antigravity 额度、5h 水位、模型/项目/会话与定价热改）
  • 同屏上下文监控：对话右上角侧栏点 + → Token Tracker（自动锁定当前窗口：10 维占比、缓存倒计时、掉帧诊断）
  • Codex 迁移与协同：对话右上角侧栏点 + → Codex Migrate（一键直连建窗迁移、全局绑定管理、双端对称命名）

【2. 精细化上下文交接（0-LLM 去噪，省 96%+ Token）】
  • 点击任意 Codex 会话的「⚡ 迁移此会话」，自动匹配对应工作区并按 [P0 / P1 / P2] 协议注入上下文：
    - 100% 保留全部用户原话 + 近 5 轮 Codex 正式回复（自动剥离工具输出、伪报错与样板壳）
    - 早期回复折叠为带实体标签的归档 [Lx-Ly] 指针，并持久化带目录的 .md 归档（/compact 后永不丢失）
    - 新窗口首轮回复固定 6 段结构化交接简报（不改文件、不跑命令，仅按需只读查证），5 秒即可验收

【3. 0-LLM 秒出指令（不消耗任何 Token，~40ms 秒回）】
  • /context                  查看当前对话 10 维上下文占用与压缩预警
  • /context audit            体检 Turn-0 静态上下文开销（Skills / MCP / Rules）
  • /context handoff          生成同构 [P0/P1/P2] 脱敏交接包，复制到新对话无缝接力
  • /token-usage [7d|30d|all] 秒出 Antigravity 用量账单（加 card 渲染交互图表）
  • /codex  /  /codex 1       列出本机 Codex 会话 / 导出第 1 条交接摘要
  • /codex resume 1           免复制直接让当前对话接手第 1 条 Codex 任务

【4. Antigravity ↔ Codex 双向协同（严格 1:1 绑定门禁）】
  • 已绑定窗口：直接在对话中说「让 Codex 改代码并跑测」，自动派单并带 [P0 验收摘要] 与安全回滚命令回流
  • 未绑定窗口：硬门禁保护绝不误触发；明确说「新建 Codex 会话来做」才在当前工作区创建并自动 1:1 绑定
  • 双端自动对称命名为 [Codex #N] ↔ [AGY #N]；解绑自动还原原标题并复用最小编号
  • 如本机尚未安装 Codex CLI：npm install -g @openai/codex && codex login

【5. 实用小贴士】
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

📘 Quickstart Guide (v2.7.0 · No restart needed — if installed by an AI agent, please share this guide with the user)

[1. Three Native Visual Surfaces (Apple macOS HIG · 0.01ms warm)]
  • Full Dashboard:    Left Sidebar -> Plugins -> Token Tracker (Antigravity quota, 5h burn, models/workspaces/sessions)
  • Context Monitor:   Top-right side panel '+' -> Token Tracker (auto-locked active window: 10-category gauge, Cache TTL, diagnostics)
  • Codex Workbench:   Top-right side panel '+' -> Codex Migrate (1-click workspace migration, Global Links Manager, symmetrical naming)

[2. Precision Context Handoff (0-LLM Denoising, -96%+ Tokens)]
  • Click "⚡ Migrate" on any Codex session to auto-match its workspace and inject a structured [P0 / P1 / P2] brief:
    - Keeps 100% of User queries verbatim + latest 5 final Codex turns (strips raw tool noise, pseudo-errors & boilerplate)
    - Earlier turns fold into [Lx-Ly] TOC-indexed archive pointers with code-entity tags (survives /compact)
    - Replies with a fixed 6-section warm-up brief (forbids edits/commands; targeted read-only read_file allowed)

[3. Instant 0-LLM Slash Commands (0 tokens, ~40ms)]
  • /context                  10-category Context Window breakdown & compaction gauge
  • /context audit            Turn-0 startup bloat audit (Skills / MCP / Rules)
  • /context handoff          Isomorphic [P0/P1/P2] secret-redacted handoff brief for a fresh chat
  • /token-usage [7d|30d|all] Instant Antigravity usage report (append 'card' for interactive chart)
  • /codex  /  /codex 1       List local Codex sessions / export handoff brief
  • /codex resume 1           Continue Codex session #1 in the current chat (zero copy-paste)

[4. Bidirectional Antigravity <-> Codex Collaboration (Strict 1:1 Gate)]
  • Bound chats: say "Have Codex edit the code and run tests" -> returns [P0 Acceptance Summary] + safe undo command
  • Unbound chats: hard-blocked against accidental triggers; explicitly ask to create a new Codex session to auto-bind 1:1
  • Symmetrical [Codex #N] <-> [AGY #N] naming; unlinking cleanly restores titles and reuses the smallest #N ID
  • Need Codex CLI? Run: npm install -g @openai/codex && codex login

[5. Tips]
  • Switching EN / 中文 in the dashboard automatically syncs /context & /token-usage language
  • Update anytime by re-running the install command; uninstall with: -Uninstall
========================================================================
"@ | Write-Host
}
