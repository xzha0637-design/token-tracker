#!/usr/bin/env bash
# One-line zero-config installer for Token Tracker (Google Antigravity Plugin)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.sh | bash -s -- --uninstall
set -euo pipefail

REPO_URL="${TOKEN_TRACKER_REPO:-https://github.com/xzha0637-design/token-tracker.git}"
REF="${TOKEN_TRACKER_REF:-main}"
INSTALL_DIR="${TOKEN_TRACKER_DIR:-$HOME/.gemini/config/plugins/token-tracker}"
UNINSTALL=0

for arg in "$@"; do
  case "$arg" in
    --uninstall|-u) UNINSTALL=1 ;;
    --ref=*) REF="${arg#*=}" ;;
    --dir=*) INSTALL_DIR="${arg#*=}" ;;
  esac
done

if [ "$UNINSTALL" -eq 1 ]; then
  if [ -d "$INSTALL_DIR" ]; then
    rm -rf "$INSTALL_DIR"
    echo "✓ Removed Token Tracker from $INSTALL_DIR"
  else
    echo "Token Tracker is not installed at $INSTALL_DIR"
  fi
  echo "  (Your custom pricing.json in ~/.gemini/antigravity/plugin_data/token-tracker/ was preserved.)"
  exit 0
fi

if ! command -v node >/dev/null 2>&1; then
  echo "✗ Node.js 20+ is required (https://nodejs.org)." >&2
  exit 1
fi

NODE_MAJOR=$(node -p "parseInt(process.versions.node.split('.')[0], 10)")
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "✗ Node.js 20+ is required (found v$(node -v))." >&2
  exit 1
fi

mkdir -p "$(dirname "$INSTALL_DIR")"

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "▸ Updating existing Token Tracker at $INSTALL_DIR..."
  git -C "$INSTALL_DIR" fetch --depth 1 origin "$REF"
  git -C "$INSTALL_DIR" checkout -q FETCH_HEAD
else
  if [ -d "$INSTALL_DIR" ]; then
    echo "▸ Replacing existing directory at $INSTALL_DIR..."
    rm -rf "$INSTALL_DIR"
  fi
  echo "▸ Installing Token Tracker ($REF) to $INSTALL_DIR..."
  if command -v git >/dev/null 2>&1; then
    git clone --depth 1 --branch "$REF" "$REPO_URL" "$INSTALL_DIR"
  else
    TMP_TAR=$(mktemp)
    trap 'rm -f "$TMP_TAR"' EXIT
    curl -fsSL "https://github.com/xzha0637-design/token-tracker/archive/refs/heads/${REF}.tar.gz" -o "$TMP_TAR"
    mkdir -p "$INSTALL_DIR"
    tar -xzf "$TMP_TAR" -C "$INSTALL_DIR" --strip-components=1
  fi
fi

echo "▸ Running self-check..."
node "$INSTALL_DIR/scripts/token_stats.mjs" --audit --lang en >/dev/null

IS_ZH=0
LOCALE_HINT="${TOKEN_TRACKER_LANG:-${LC_ALL:-${LANG:-}}}"
if [ -z "$LOCALE_HINT" ] && command -v defaults >/dev/null 2>&1; then
  LOCALE_HINT=$(defaults read -g AppleLocale 2>/dev/null || true)
fi
case "$LOCALE_HINT" in
  zh*|ZH*) IS_ZH=1 ;;
esac

echo ""
if [ "$IS_ZH" -eq 1 ]; then
cat <<EOF
========================================================================
✅ Token Tracker for Antigravity 安装成功！
   安装路径：$INSTALL_DIR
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
  • 日后更新：重新执行一次安装命令即可；卸载：加 -s -- --uninstall
========================================================================
EOF
else
cat <<EOF
========================================================================
✅ Token Tracker for Antigravity installed successfully!
   Path: $INSTALL_DIR
   Repo: https://github.com/xzha0637-design/token-tracker
========================================================================

📘 Quickstart Guide (v2.7.0 · No restart needed — if installed by an AI agent, please share this guide with the user)

[1. Three Native Visual Surfaces (Apple macOS HIG · 0.01ms warm)]
  • Full Dashboard:    Left Sidebar → Plugins → Token Tracker (Antigravity quota, 5h burn, models/workspaces/sessions)
  • Context Monitor:   Top-right side panel '+' → Token Tracker (auto-locked active window: 10-category gauge, Cache TTL, diagnostics)
  • Codex Workbench:   Top-right side panel '+' → Codex Migrate (1-click workspace migration, Global Links Manager, symmetrical naming)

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

[4. Bidirectional Antigravity ↔ Codex Collaboration (Strict 1:1 Gate)]
  • Bound chats: say "Have Codex edit the code and run tests" → returns [P0 Acceptance Summary] + safe undo command
  • Unbound chats: hard-blocked against accidental triggers; explicitly ask to create a new Codex session to auto-bind 1:1
  • Symmetrical [Codex #N] ↔ [AGY #N] naming; unlinking cleanly restores titles and reuses the smallest #N ID
  • Need Codex CLI? Run: npm install -g @openai/codex && codex login

[5. Tips]
  • Switching EN / 中文 in the dashboard automatically syncs /context & /token-usage language
  • Update anytime by re-running the install command; uninstall with: -s -- --uninstall
========================================================================
EOF
fi
