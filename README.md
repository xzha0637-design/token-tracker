<div align="center">
  <img src="./assets/logo.svg" alt="Token Tracker Logo" width="84" height="84" />
  <h1>Token Tracker for Antigravity</h1>
  <p>
    <strong>Real-time local analytics for Antigravity — track exact per-model token usage, prompt cache hit rates, equivalent API value, and subagent session trees.</strong>
  </p>
  <p>
    <strong>English</strong> &nbsp;|&nbsp; <a href="./README.zh-CN.md">简体中文</a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Antigravity-Plugin%20%2B%20MCP%20App-2563eb?style=flat-square" alt="Antigravity MCP App" />
    <img src="https://img.shields.io/badge/Runtime-Zero%20npm%20install-10b981?style=flat-square" alt="Zero Runtime Deps" />
    <img src="https://img.shields.io/badge/Privacy-100%25%20Local%20Read--Only-6366f1?style=flat-square" alt="100% Local Read-Only" />
    <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Linux%20%7C%20Windows-64748b?style=flat-square" alt="Cross Platform" />
  </p>
</div>

---

## 📸 Product Preview

### Full-Page Wide Dashboard (Auto Light / Dark Theme)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/preview-dashboard-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/preview-dashboard-light.png" />
    <img src="./assets/preview-dashboard-light.png" alt="Token Tracker Full-Page Dashboard" width="100%" />
  </picture>
</p>

### Dark Mode, Inline Token Card & Live Context Monitor (`/context`)

| Full-Page Dark Mode (`Today` · 24h Breakdown) | Inline Token Card (`show_token_summary`) | Context Monitor (`aux_pane` & `/context`) |
| :---: | :---: | :---: |
| <img src="./assets/preview-dashboard-dark.png" alt="Dark Mode 24h Hourly Breakdown" width="420" /> | <img src="./assets/preview-inline-card.png" alt="Inline Chat Summary Card" width="240" /> | <img src="./assets/preview-context-monitor.png" alt="Live Context Window Monitor" width="240" /> |

---

## ✨ Why Token Tracker?

When running multi-model workflows and parallel subagents in Antigravity, it's hard to see where your quota and context window actually go.

**Token Tracker** scans Antigravity's local transcript logs (`~/.gemini/*/brain/*/.system_generated/logs/transcript.jsonl`) in **100% local read-only mode** and integrates natively into all 3 Antigravity surfaces through a single zero-dependency **MCP App** — **no `npm install`, no manual sidecar config, no CDP/DOM injection, no restart required**.

### Native Surfaces Out of the Box

| Surface | How to Open | Best For |
| :--- | :--- | :--- |
| **🖥️ Left Sidebar Full Page** (`global`) | Left sidebar → **Plugins → Token Tracker** | Wide 2-column analytics, Context Forensics, Tools & Thinking share, Workspaces |
| **🧭 Chat Side Panel Context Monitor** (`aux_pane`) | Side panel **`+` → Context Monitor** (pin beside Chat) | Watching current conversation's remaining context, 10-category breakdown & cache drops live while chatting |
| **💬 Instant `/context` & Interactive Cards** (`hook` + `inline`) | Type **`/context`** (~70 ms, 0 LLM calls, 0 tokens!) or **`/context card`** / **`/token-usage`** right in chat | Instant local context breakdown without waiting for the model, or full interactive HTML chart cards on demand |

---

## 🚀 Quick Install (Zero `npm install`)

Pre-bundled pure JavaScript runtime (`< 1 MB`) works immediately on **macOS, Linux, and Windows**:

### Option 1: Antigravity CLI (Recommended)

```bash
agy plugin install https://github.com/xzha0637-design/token-tracker
```

### Option 2: Direct Git Clone (Antigravity App)

```bash
git clone https://github.com/xzha0637-design/token-tracker.git ~/.gemini/config/plugins/token-tracker
```

> Antigravity automatically discovers global plugins under `~/.gemini/config/plugins/` and starts `token-tracker_dashboard` immediately — click **Plugins → Token Tracker** in the left sidebar to open.

---

## 🎯 Key Features

- **Live Context Window Monitor (`aux_pane` & `/context`)**: Tracks exact current context usage vs. auto-compaction threshold (`~512K` for Gemini 4, `1M` native window), remaining capacity, and a **10-category breakdown** (Tool Results with per-tool bloat chips, System Prompt & Built-in Tools, Skills index, MCP catalog, User Rules, Checkpoint summary, Assistant output, User messages, System/Subagent messages, Errors).
- **Step-by-Step Session Forensics & Cache-Drop Diagnostics**: Click any conversation to inspect its turn-by-turn context growth and cache-hit curve, with automatic anomaly chips highlighting **cache drops (`>65% → <30%`)**, **idle TTL misses**, **model switches**, **`CHECKPOINT` compactions**, and **errors**.
- **Tools & Thinking Share Breakdown**: Ranks top built-in, MCP, and subagent tools by call frequency and associated cost, and splits model output into **Thinking / Tool Calls / Reply** both globally and per model.
- **30-Day Activity Heatmap**: Dot-matrix calendar with **Daily / Weekly / Cumulative** views, hover tooltips, and one-click date drill-down to 24-hour distribution.
- **Adaptive Wide 2-Column Layout**: Automatically switches to a 2-column desktop analytics grid on wide viewports (`>= 1100px`) while folding gracefully into a compact single column in narrow side panels.
- **Parent + Subagent Session Trees & Workspace Attribution**: Groups background subagent & Swarm shard transcripts under their root conversation and aggregates cost & cache hit rate by workspace directory.
- **Configurable Model Pricing**: Single source of truth in `token_stats.mjs`, grouped by model family & sorted high-to-low in the in-app **定价 (Pricing)** editor, persisted to `${PLUGIN_DATA}/pricing.json` with live hot-reload.
- **Fast Incremental Disk Cache + O(1) Polling**: Persists parsed summaries to `${PLUGIN_DATA}/transcript-cache-v2.json` and short-circuits unchanged polls in ~5 ms even with 1,200+ sessions.
- **Built-in Daily 9:00 AM Automation & CLI**: Ships with a scheduled daily digest automation (`Token Tracker 每日早报`), CSV export, and zero-dependency CLI (`--today`, `--days 7`, `--context`, `--daily-digest`).

---

## 📊 Metrics & Official Reference Pricing

| Metric | Formula | Description |
| :--- | :--- | :--- |
| **Total Tokens** | `input_tokens + cache_read_tokens + output_tokens` | Total throughput including prompt cache reads |
| **Fresh Tokens** | `input_tokens + output_tokens` | Non-cached prompt input + generated output/thinking tokens |
| **Cache Hit Rate** | `cache_read_tokens / (input_tokens + cache_read_tokens)` | Prompt cache reuse ratio & estimated USD savings |
| **Equivalent API Value** | Standard public per-1M-token rates (USD) | Reference estimate; customizable via UI or `pricing.json` |

### Default Reference Rates (USD / 1M Tokens, Standard Tier)

| Model Family | Uncached Input | Cache Read | Output (incl. Thinking) |
| :--- | ---: | ---: | ---: |
| **Claude Opus 5.5** | $4.00 | $0.20 | $20.00 |
| **Gemini 4 Carbon / Argon**\* | $4.00 | $0.20 | $20.00 |
| **Gemini 4 Neon / Orchestrator** | $3.00 | $0.15 | $15.00 |
| **Gemini 3.1 Pro** | $2.00 | $0.20 | $12.00 |
| **Claude Sonnet 5.5** | $2.00 | $0.10 | $10.00 |
| **Gemini 4 Hydrogen** | $1.50 | $0.075 | $7.50 |
| **Gemini 3.8 Flash** | $0.75 | $0.075 | $3.75 |
| **Gemini 3.5 Flash-Lite** | $0.30 | $0.03 | $2.50 |

> \* Gemini 4 Carbon & Argon standard rates apply starting Dec 1, 2026 (introductory rate `$2.00 / $0.10 / $10.00` through Nov 30, 2026). Click **定价** in the dashboard top bar or edit `~/.gemini/antigravity/plugin_data/token-tracker/pricing.json` to customize any model rate at any time:

```json
{
  "version": 1,
  "models": {
    "gemini-4-carbon": { "input": 2.0, "cacheRead": 0.1, "output": 10.0 },
    "my-custom-model": { "input": 1.0, "cacheRead": 0.1, "output": 4.0 }
  }
}
```

---

## 💻 CLI Usage

```bash
# Today's usage by model
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --today

# Last 7 days (daily × model breakdown)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --days 7

# Yesterday's digest (day-over-day delta + Top 5 sessions)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --daily-digest

# Structured JSON for a specific date
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --date 2026-11-27 --json

# Export all history to CSV
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --all --csv
```

---

## 🏗️ Project Structure & Development

```text
token-tracker/
├── plugin.json                     # Antigravity plugin manifest
├── mcp_config.json                 # MCP App server entry (points to pre-bundled JS)
├── assets/                         # Logo & README screenshots
├── ui/                             # Dashboard & inline chat card frontend
│   ├── index.html                  # Full-page & side-panel dashboard
│   ├── styles.css                  # Light/Dark theming & wide 2-column grid
│   ├── app.js                      # Interactive charts, filters & pricing editor
│   └── inline-card.html            # Inline chat summary card template
├── mcp/                            # MCP App server & SDK client bridges
│   ├── server.mjs                  # MCP Server (tools + ui:// resources)
│   ├── bridge.mjs                  # Full dashboard MCP Apps SDK bridge
│   ├── inline-bridge.mjs           # Inline chat card client
│   └── dist/                       # Pre-bundled zero-dependency runtime bundles
├── scripts/token_stats.mjs         # Read-only log parser, disk cache & pricing engine
├── skills/token-usage/SKILL.md     # /token-usage chat skill
└── sidecars/daily_token_report/    # Built-in 9:00 AM daily automation
```

Rebuild pre-bundled files after modifying `mcp/` source:

```bash
cd mcp
npm install
npm run build
```

---

## 🔒 Privacy

- **100% Local**: Zero network requests; no conversation content or telemetry ever leaves your machine.
- **Read-Only Log Access**: Only reads local Antigravity transcripts and summary databases; writes only incremental parse cache and optional `pricing.json` inside `${PLUGIN_DATA}`.
