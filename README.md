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
    <a href="https://github.com/xzha0637-design/token-tracker/actions/workflows/ci.yml"><img src="https://github.com/xzha0637-design/token-tracker/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
    <a href="https://github.com/xzha0637-design/token-tracker/releases"><img src="https://img.shields.io/github/v/release/xzha0637-design/token-tracker?style=flat-square&color=2563eb" alt="Latest Release" /></a>
    <img src="https://img.shields.io/badge/Runtime-Zero%20npm%20install-10b981?style=flat-square" alt="Zero Runtime Deps" />
    <img src="https://img.shields.io/badge/i18n-EN%20%7C%20%E4%B8%AD%E6%96%87-8b5cf6?style=flat-square" alt="Bilingual EN/ZH" />
    <img src="https://img.shields.io/badge/Privacy-100%25%20Local%20Read--Only-6366f1?style=flat-square" alt="100% Local Read-Only" />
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
| **🖥️ Left Sidebar Full Page** (`global`) | Left sidebar → **Plugins → Token Tracker** | Wide 2-column analytics, Context Forensics, Startup Bloat Audit, Tools & Thinking share, Workspaces |
| **🧭 Chat Side Panel Context Monitor** (`aux_pane`) | Side panel **`+` → Context Monitor** (pin beside Chat) | Live remaining context, Prompt Cache TTL countdown, clickable Turn-0 bloat audit, and 1-click Session Handoff |
| **💬 Instant 0-LLM Commands & Codex Handoff** (`hook` + `inline`) | Type **`/context`**, **`/context audit`**, **`/context handoff`**, **`/token-usage [7d]`**, or **`/codex [1]`** (~45 ms, 0 LLM calls!) — or **`/codex resume 1`** to pull a Codex session straight into Antigravity | Instant zero-token local analytics, seamless Codex → Antigravity task continuation, or interactive HTML cards (`card`) |

---

## 🚀 Quick Install (Zero `npm install`)

Pre-bundled pure JavaScript runtime (iframe bridges **8–21 KB**, zero external deps) works immediately on **macOS, Linux, and Windows**:

### Option 1: One-Line Terminal Installer (No Clone Needed)

**macOS / Linux:**

```bash
curl -fsSL https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.sh | bash
```

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.ps1 | iex
```

### Option 2: Antigravity CLI (`agy`) or Direct Git Clone

```bash
# Via Antigravity CLI
agy plugin install https://github.com/xzha0637-design/token-tracker

# Or direct git clone
git clone https://github.com/xzha0637-design/token-tracker.git ~/.gemini/config/plugins/token-tracker
```

> Or download [`token-tracker-v1.6.0.zip`](https://github.com/xzha0637-design/token-tracker/releases/latest) (~340 KB) and extract it to `~/.gemini/config/plugins/token-tracker`. Antigravity automatically discovers global plugins under `~/.gemini/config/plugins/` — open **Plugins → Token Tracker** in the left sidebar!

---

## 🎯 Key Features

- **Live Context Window Monitor (`aux_pane` & `/context`)**: Tracks exact current context usage vs. auto-compaction threshold (`~512K` for Gemini 4, `1M` native window), remaining capacity, **live Prompt Cache TTL countdown** (`5m` / `15m`), and a **10-category breakdown** (Tool Results with per-tool bloat chips, System Prompt & Built-in Tools, Skills index, MCP catalog, User Rules, Checkpoint summary, Assistant output, User messages, System/Subagent messages, Errors).
- **Turn-0 Startup Context Bloat Audit (`--audit` & Clickable Breakdown)**: Click `Skills Index`, `MCP Tool Catalog`, or `User Rules / GEMINI.md` in the Context panel (or run `--audit`) to see per-item startup token rankings and identify bloated plugins/skills.
- **One-Click Session & Codex → Antigravity Handoff (`Handoff` / `/codex` / `--codex-handoff`)**: Local 0-LLM extraction of your original goal, modified files, recent commands, errors (with automatic secret masking), and latest progress from both Antigravity transcripts and local **OpenAI Codex** sessions (`~/.codex/state_*.sqlite` + `thread_history_*.sqlite` & JSONL rollouts). Type `/codex` to list recent Codex chats, `/codex 1` to print a brief, or `/codex resume 1` to hand off directly into Antigravity without copy-paste.
- **Step-by-Step Session Forensics & Cache-Drop Diagnostics**: Click any conversation to inspect its turn-by-turn context growth and cache-hit curve, with automatic anomaly chips highlighting **cache drops (`>65% → <30%`)**, **idle TTL misses**, **model switches**, **`CHECKPOINT` compactions**, and **errors**.
- **Tools & Thinking Share Breakdown**: Ranks top built-in, MCP, and subagent tools by call frequency and associated cost, and splits model output into **Thinking / Tool Calls / Reply** both globally and per model.
- **30-Day Activity Heatmap & Adaptive Wide 2-Column Layout**: Dot-matrix calendar with **Daily / Weekly / Cumulative** views, hover tooltips, 24-hour drill-down, and responsive wide desktop layout (`>= 1100px`).
- **Parent + Subagent Trees, Batch Folding & Role Filters**: Groups subagent & Swarm shard transcripts under their root conversation, automatically folds identical-prefix headless batch/eval runs into expandable `Batch ×N` cards, and adds `All | Main | Sub / Batch` filtering.
- **Configurable Model Pricing**: Single source of truth in `token_stats.mjs`, grouped by model family & sorted high-to-low in the in-app **Pricing** editor, persisted to `${PLUGIN_DATA}/pricing.json` with live hot-reload.
- **Bilingual UI & Hook (`EN / 中文`) + Cross-Agent Aggregation**: Follows host `locale` with instant topbar switching (`EN / 中文`), and aggregates **Antigravity App / IDE / CLI** alongside read-only **Claude Code** (`~/.claude/projects`) and **OpenAI Codex CLI** (`~/.codex/sessions`) logs.
- **v5 10× Lossless Rollup Engine & ~20 ms Zero-Import `statusLine`**: Compacts completed (>6h) sessions into lossless `(date, hour, model)` rollups (`transcript-cache-v5.json`), skips `statSync` on frozen cold archives for `O(active)` scaling (`42 ms` cold / `0.46 ms` warm on 1,250+ sessions), minifies Dashboard UI assets (`app.min.js` + `styles.min.css`), and powers a **~20 ms** 24-bit ANSI terminal `statusLine` via a zero-import `live-status.json` fast path.
- **One-Click Markdown Copy (`MD`), CSV Export & Daily 9:00 AM Digest**: Export filtered summaries or context forensics straight to clipboard/CSV, plus built-in scheduled morning digest automation.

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

## 💻 CLI Usage & `agy` `statusLine`

```bash
# Instant single-line 24-bit ANSI statusLine for Antigravity CLI (agy)
node ~/.gemini/config/plugins/token-tracker/scripts/statusline.mjs --style pill

# Active conversation context window & cache-drop forensics (EN or ZH)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --context --lang en

# Audit Turn-0 startup context overhead (Skills, MCP servers, Rules)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --audit --lang en

# Generate a 0-LLM secret-masked Session Handoff Brief for a fresh chat
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --handoff --lang en

# Today's usage by model (or filter by client source)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --today
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --days 7 --source claude-code

# Yesterday's digest (day-over-day delta + Top 5 sessions)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --daily-digest

# Export all history to CSV
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --all --csv
```

To enable the persistent bottom status bar inside **Antigravity CLI (`agy`)**, add to `~/.gemini/antigravity-cli/settings.json`:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node ~/.gemini/config/plugins/token-tracker/scripts/statusline.mjs --style pill"
  }
}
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
