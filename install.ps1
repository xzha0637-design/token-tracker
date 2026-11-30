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
Token Tracker for Antigravity 安装完成
  安装路径：$InstallDir
  项目主页：https://github.com/xzha0637-design/token-tracker
========================================================================

新手上手指南（无需重启 Antigravity，装完即用；如由 AI 代装，请将以下指南展示给用户）

1. 30 秒打开三个面板
   - 全景用量看板：左侧栏 Plugins -> Token Tracker
     查看各模型消耗、5 小时水位、项目归因与自定义单价
   - 同屏上下文监控：对话右上角点 + -> Token Tracker
     自动跟随当前对话，实时看 10 维占用、缓存倒计时与掉缓存诊断
   - Codex 迁移与协同：对话右上角点 + -> Codex Migrate
     一站管理 Codex 会话迁移、老会话绑定与双向协同

2. 把 Codex 会话接到 Antigravity（两条直达路径）
   在「Codex Migrate」左侧点选任意 Codex 会话，右侧顶栏提供两种方式：
   - 迁移到新对话：自动匹配工作区并新建 Antigravity 窗口，注入精炼上下文后
     先返回 6 段交接简报（不改文件、不跑命令），确认后再开工
   - 绑定到当前对话：直接绑到左侧正在聊的老会话，并自动打包完整历史上下文
     （含防压缩归档文件）复制到剪贴板，按 Ctrl+V 发送即可让老会话秒懂前情
   - 已绑定后：右侧顶栏直接露出「同步历史上下文（全量）」与「同步新增（增量）」；
     需要查看全部配对或解绑时，再点顶栏「管理绑定」即可

3. 对话框里的 0-Token 秒回指令（不消耗额度，~40ms 出结果）
   - /context                  查看当前对话上下文占用与压缩预警
   - /context audit            排查开局自带开销（Skills / MCP / Rules）
   - /context handoff          生成脱敏交接摘要，复制到新对话无缝续聊
   - /token-usage [7d|30d|all] 查看用量账单（末尾加 card 渲染交互图表）
   - /codex  /  /codex 1       列出本机 Codex 会话 / 导出第 1 条交接摘要
   - /codex resume 1           在当前对话直接接手第 1 条 Codex 任务

4. Antigravity <-> Codex 双向协同（严格 1:1 绑定）
   - 已绑定窗口：直接说「让 Codex 改代码并跑测」，完成后带验收摘要与回滚命令回流
   - 未绑定窗口：默认不会误触发；明确说「新建 Codex 会话来做」才自动创建并 1:1 绑定
   - 双端自动对称命名 [Codex #N] <-> [AGY #N]，解绑后自动还原原标题
   - 如尚未安装 Codex CLI：npm install -g @openai/codex && codex login

5. 常用维护
   - 语言切换：面板右上角点「EN / 中文」，快捷指令输出语言会自动同步
   - 刷新缓存：升级后若界面未更新，在 Plugins 中关闭再开启一次 Token Tracker 即可
   - 更新 / 卸载：重跑一次安装命令即可更新；卸载请追加 -Uninstall
   - 支持开源：如果这个插件帮到了你，欢迎给 GitHub 仓库点个 Star，方便跟进后续更新
========================================================================
"@ | Write-Host
} else {
@"
========================================================================
Token Tracker for Antigravity installed
  Path: $InstallDir
  Repo: https://github.com/xzha0637-design/token-tracker
========================================================================

Quickstart Guide (No restart needed; if installed by an AI agent, please share with the user)

1. Open the Three Native Surfaces
   - Full Dashboard:   Left Sidebar -> Plugins -> Token Tracker
     Track model spend, 5h rolling burn, project attribution, and custom pricing
   - Context Monitor:  Top-right side panel '+' -> Token Tracker
     Auto-follows the active chat with 10-category gauge, Cache TTL, and drop forensics
   - Codex Workbench:  Top-right side panel '+' -> Codex Migrate
     Migrate Codex threads, link existing chats, and collaborate bidirectionally

2. Bring Any Codex Thread into Antigravity (Two Direct Paths)
   Pick any Codex thread on the left and use the top-right inspector actions:
   - Migrate to New Chat: Auto-matches the workspace, opens a new Antigravity chat,
     and returns a 6-section warm-up brief (no edits/commands) before you start
   - Link to Current Chat: Binds to your active Antigravity chat and immediately copies
     the full [P0/P1/P2] history context (with archive) so you can paste (Ctrl+V) to sync
   - Once Linked: "Sync Full Context" and "Pull New Msgs" appear directly in the header;
     use "Manage Links" only when adjusting auto-sync intervals or unlinking

3. Zero-Token Slash Commands (~40ms, 0 LLM tokens)
   - /context                  Active context window usage & compaction warning
   - /context audit            Inspect Turn-0 static overhead (Skills / MCP / Rules)
   - /context handoff          Build a redacted handoff brief to continue in a fresh chat
   - /token-usage [7d|30d|all] Instant usage report (append 'card' for interactive chart)
   - /codex  /  /codex 1       List local Codex threads / export handoff brief #1
   - /codex resume 1           Resume Codex thread #1 inside the current chat

4. Bidirectional Antigravity <-> Codex Collaboration (Strict 1:1 Gate)
   - Bound chats: Say "Have Codex edit the code and run tests" for results + undo command
   - Unbound chats: Protected from accidental triggers; ask to create a new Codex thread to bind 1:1
   - Symmetrical [Codex #N] <-> [AGY #N] naming; unlinking restores original titles
   - Need Codex CLI? Run: npm install -g @openai/codex && codex login

5. Maintenance
   - Language: Toggle EN / 中文 in the top bar to sync slash command output language
   - Reload UI: After an update, toggle Token Tracker off/on in Plugins if needed
   - Update / Uninstall: Re-run the install command to update; uninstall with -Uninstall
   - Support: If this plugin saves you time, a GitHub Star helps others discover it!
========================================================================
"@ | Write-Host
}
