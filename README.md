# Token Tracker Plugin for Antigravity

Tracks daily Antigravity token usage broken down by exact model, reading local transcript logs (`~/.gemini/*/brain/*/.system_generated/logs/transcript.jsonl`) in read-only mode. Zero runtime `npm install` required — pre-bundled for macOS, Linux, and Windows.

## Installation

### Option 1: Antigravity CLI (Recommended)

```bash
agy plugin install https://github.com/xzha0637-design/antigravity_token_visable
```

### Option 2: Manual Git Clone (Antigravity App)

```bash
git clone https://github.com/xzha0637-design/antigravity_token_visable.git ~/.gemini/config/plugins/token-tracker
```

Antigravity automatically discovers global plugins under `~/.gemini/config/plugins/`. No restart or `npm install` is needed.

## How to Open

- **Full-Page Global Dashboard (No chat needed)**: Click **Plugins → Token Tracker** in Antigravity's left sidebar (powered by MCP Apps `global` entrypoint).
- **Side-Panel Dashboard**: Open **Overview → Plugins → Token Tracker** or the side panel **`+`** menu (right-click the tab → **Pin Tab** to keep it pinned).
- **Chat Slash Command**: Type `/token-usage` or ask *"今天 Antigravity 各模型一共花了多少 token？"*.

## Features

- **Live Interactive Dashboard (`Token Tracker`)**:
  - **30-Day `Token 活动` Heatmap**: Dot-matrix activity calendar (`每天` / `每周` / `累计总量`) with hover tooltips and one-click date drill-down.
  - **Time Range & Multi-Dimensional Filters**: Today (24h hourly breakdown), 7 Days, 30 Days, All History, plus click-to-filter by date, model, or workspace/project.
  - **Rolling 5h Burn Rate & Main vs Subagent Split**: Track recent 5-hour consumption and subagent token share.
  - **Parent + Subagent Session Trees**: Aggregated session tree view & flat session view with live search.
  - **CSV Export & 5-Second Live Sync**: Automatic light/dark theme sync with Antigravity.
- **Chat Query Skill (`token-usage`)**:
  - Ask in any Antigravity chat: *"今天各模型花了多少 token？"*, *"统计最近 7 天每天按模型拆分的 token 消耗"*, etc.
- **Bundled 9:00 AM Daily Automation (`Token Tracker 每日早报`)**:
  - Ships with a built-in scheduled automation (`CRON_TZ=Asia/Shanghai 0 9 * * *`). Enable **"Token Tracker 每日早报"** in Antigravity's **Automations** dashboard to receive yesterday's token digest every morning.
- **Zero-Dependency CLI**:
  - `node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --today`
  - `node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --days 7`
  - `node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --date 2026-11-20 --json`
  - `node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --all --csv`

## Metrics

- **Uncached Input (`input_tokens`)**: New prompt tokens not served from prompt cache.
- **Cache Read (`cache_read_tokens`)**: Prompt tokens served from cache; **Cache Hit Rate** = `cache_read_tokens / (input_tokens + cache_read_tokens)`.
- **Output (`output_tokens`)**: Model-generated completion and thinking tokens.
- **Total Tokens**: `input_tokens + cache_read_tokens + output_tokens`.
- **Fresh Tokens**: `input_tokens + output_tokens`.

## Development

To modify the MCP App server or client bridge and rebuild the pre-bundled files:

```bash
cd mcp
npm install
npm run build
```
