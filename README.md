<div align="center">
  <img src="./assets/logo.svg" alt="Token Tracker Logo" width="84" height="84" />
  <h1>Token Tracker for Antigravity</h1>
  <p>
    <strong>Real-time local Token &amp; Context analytics + One-Click OpenAI Codex → Antigravity Migration Workbench — 100% local read-only, zero <code>npm install</code>.</strong>
  </p>
  <p>
    <strong>English</strong> &nbsp;|&nbsp; <a href="./README.zh-CN.md">简体中文</a>
  </p>
  <p>
    <a href="https://github.com/xzha0637-design/token-tracker/actions/workflows/ci.yml"><img src="https://github.com/xzha0637-design/token-tracker/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
    <a href="https://github.com/xzha0637-design/token-tracker/releases"><img src="https://img.shields.io/github/v/release/xzha0637-design/token-tracker?style=flat-square&color=2563eb" alt="Latest Release" /></a>
    <img src="https://img.shields.io/badge/Codex%20%E2%86%92%20Antigravity-One--Click%20Migrate-0ea5e9?style=flat-square" alt="Codex to Antigravity Migration" />
    <img src="https://img.shields.io/badge/Runtime-Zero%20npm%20install-10b981?style=flat-square" alt="Zero Runtime Deps" />
    <img src="https://img.shields.io/badge/i18n-EN%20%7C%20%E4%B8%AD%E6%96%87-8b5cf6?style=flat-square" alt="Bilingual EN/ZH" />
    <img src="https://img.shields.io/badge/Privacy-100%25%20Local%20Read--Only-6366f1?style=flat-square" alt="100% Local Read-Only" />
  </p>
</div>

---

## 📸 Product Preview

### 🔄 OpenAI Codex → Antigravity Migration Workbench (`Codex Migrate` / `/codex`)

<p align="center">
  <img src="./assets/preview-codex-workbench.png" alt="OpenAI Codex to Antigravity Migration Workbench" width="100%" />
</p>

### 🖥️ Full-Page Wide Token & Context Dashboard (Auto Light / Dark Theme)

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

## 🚀 Quick Install (Zero `npm install`)

Pre-bundled pure JavaScript runtime (iframe bridges **9.8–24.8 KB**, zero external deps) works immediately on **macOS, Linux, and Windows**:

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

> Or download [`token-tracker-v1.9.0.zip`](https://github.com/xzha0637-design/token-tracker/releases/latest) (~395 KB) and extract it to `~/.gemini/config/plugins/token-tracker`. Antigravity automatically discovers global plugins under `~/.gemini/config/plugins/` — open **Plugins → Token Tracker** in the left sidebar!

---

## 🔄 Highlight: Seamless OpenAI Codex → Antigravity Migration

Switching active multi-hour tasks from **OpenAI Codex** (Desktop App or Codex CLI) into **Antigravity** shouldn't require manually summarizing 50-turn threads or copy-pasting file lists.

Token Tracker reads local `~/.codex/` storage in **100% read-only mode** — supporting both modern Codex SQLite (`state_*.sqlite` + `thread_history_*.sqlite` via built-in Node `node:sqlite`) and classic Codex CLI JSONL rollouts (`~/.codex/sessions/**/*.jsonl`) — and gives you **three frictionless ways to migrate**:

### 1. Visual Codex Migration Workbench (`+ → Codex Migrate` in Top-Right Side Panel, or `/codex ui`)

- **Zero-Copy One-Click Background Launch (`aux_pane`)**: Open **Codex Migrate** from any chat's top-right side panel (`+ → Codex Migrate` or `/codex ui`), pick sessions, and click **`⚡ Migrate`** — it dispatches via Antigravity's official `target: "new"` background message extension so your current chat is never interrupted, and automatically creates matched workspace conversations via `ConversationService/CreateConversation` (idempotently deduplicated). *(In the left-sidebar `global` view, the button copies the exact command to paste into any chat.)*
- **Multi-Turn Fidelity + Shell-Touched File Detection**: Extracts up to **5 multi-turn Q&A milestones** so long coding sessions preserve intermediate architecture decisions — and automatically captures files edited via shell commands (`cat >>`, `>`, `tee`, `sed -i`, `Path(...)`, `writeFileSync`, `open(..., 'w')`) alongside Codex `fileChange` items, with automatic secret redaction.
- **Explicit Controls Before You Migrate**:
  - **Start Model Picker**: Choose the exact Antigravity model (`Gemini 4 Neon / Carbon / Hydrogen`, `Claude Opus 5.5`, or recent models & tier aliases).
  - **Mode (`Warm-up only` vs `Continue work`)**: Default **Warm-up only** sends a strict read-only onboarding brief instructing the agent to understand your Codex history and **NOT edit files or start work yet** until you give the next instruction.
  - **Context Depth (`Deep Multi-Turn` vs `Compact`)**: Switch between full multi-turn milestone timelines and concise 1-turn handoff briefs (`0.74 ms` LRU-cached instant switching).
  - **Fast Filtering**: Filter by `3d / 7d / 14d / 30d / All`, clickable **Workspace Pills** (`📁 api-gateway (14)`), exact turn count + **`≥3 turns` short-chat filter**, `Unmigrated`, and `Hide /tmp`.
- **Read-Only Skills & `AGENTS.md` Sync Audit**: Displays a live `✓ Skills 12/12` (or unsynced count) pill in the Workbench header comparing `~/.codex/skills` & `~/.codex/AGENTS.md` against Antigravity installed skills/rules — 100% read-only, never modifies your files.

### 2. Zero-Copy Slash Commands Right Inside Chat (`/codex`)

| Command | LLM Cost | What It Does |
| :--- | :---: | :--- |
| **`/codex`** | **0 tokens** (~36 ms) | Instant local hook listing your latest 10 Codex sessions (`#1..#10`) with workspace, model, and turn counts |
| **`/codex 1`** | **0 tokens** | Prints a secret-masked handoff brief (goal, milestones, modified files, commands, errors) directly in chat |
| **`/codex resume 1`** | 1 turn | Pulls Codex session `#1` straight into your **current** Antigravity conversation with **zero copy-paste** |
| **`/codex migrate --days 3 --model gemini-4-neon-medium`** | Warm-up only | Batch-migrates active Codex chats from the last 3 days into their matched Antigravity workspaces (`--workspace`, `--min-turns 3`, `--depth deep\|compact`, `--intent warmup\|resume`) |
| **`/codex run <task>` / `send_to_codex`** | Orchestrator | Antigravity (e.g. Gemini 4 Neon) delegates a coding/test task to local `codex exec` or resumes an existing Codex thread (`codex exec resume`), then reviews Codex's diff & test output |

### 3. Inspect Codex Sessions Inside Context Monitor

Recent `[Codex]` sessions also appear directly under the **Codex** group in the Context Monitor & Dashboard `Context` dropdowns — so you can inspect context proportions, file changes, and copy a 0-LLM handoff brief anytime.

---

## ✨ Native Surfaces Out of the Box

All 3 Antigravity surfaces work via a single zero-dependency **MCP App** — **no `npm install`, no manual sidecar config, no CDP/DOM injection, no restart required**:

| Surface | How to Open | Best For |
| :--- | :--- | :--- |
| **🖥️ Left Sidebar Full Page** (`global`) | Left sidebar → **Plugins → Token Tracker** | Full-screen **Codex Migration Workbench**, wide 2-column analytics, Context Forensics, Top Context Spikes, Tools & Thinking share, Workspaces |
| **🧭 Chat Side Panel Context Monitor** (`aux_pane`) | Side panel **`+` → Context Monitor** (pin beside Chat) | Live remaining context, Prompt Cache TTL countdown, clickable Turn-0 bloat audit, Top Spikes, and 1-click Session Handoff |
| **💬 Instant 0-LLM Commands** (`hook` + `inline`) | Type **`/context`**, **`/context audit`**, **`/context handoff`**, **`/token-usage [7d]`**, or **`/codex [1]`** (~36–67 ms, 0 LLM calls!) | Zero-token instant answers in chat; append `card` for interactive HTML cards or use `/codex resume` / `/codex migrate` |

---

## 🎯 Full Feature Overview

- **Live Context Window Monitor (`aux_pane` & `/context`)**: Tracks exact current context usage vs. auto-compaction threshold (`~512K` for Gemini 4, `1M` native window), remaining capacity, **live Prompt Cache TTL countdown** (`5m` / `15m`), and a **10-category breakdown** (Tool Results with per-tool bloat chips, System Prompt & Built-in Tools, Skills index, MCP catalog, User Rules, Checkpoint summary, Assistant output, User messages, System/Subagent messages, Errors).
- **Top Single-Step Context Spikes ("单步膨胀元凶 Top")**: Automatically attributes the biggest single-step context jumps to substantive tool calls and primary arguments (e.g. `#510 read_file(app.js) ×2 +40.4K`), rendered as clickable jump-to-step chips in Dashboard `Context`, Context Monitor, and `/context` 0-LLM cards.
- **Turn-0 Startup Context Bloat Audit (`--audit` & Clickable Breakdown)**: Click `Skills Index`, `MCP Tool Catalog`, or `User Rules / GEMINI.md` in the Context panel (or run `--audit`) to inspect per-item startup token rankings + read-only Codex Skills sync status.
- **Step-by-Step Session Forensics & Cache-Drop Diagnostics**: Inspect turn-by-turn context growth and cache-hit curves with anomaly chips for **cache drops (`>65% → <30%`)**, **idle TTL misses**, **model switches**, **`CHECKPOINT` compactions**, and **errors**.
- **Tools & Thinking Share Breakdown**: Ranks top built-in, MCP, and subagent tools by call frequency and cost, splitting output into **Thinking / Tool Calls / Reply** globally and per model.
- **30-Day Activity Heatmap & Parent + Subagent Trees**: Dot-matrix calendar (**Daily / Weekly / Cumulative**) with 24-hour drill-down, root + subagent/Swarm task trees, automatic `Batch ×N` folding for repeated eval runs, and `All | Main | Sub / Batch` filtering.
- **Configurable Model Pricing & Cross-Agent Ledger**: Single-source reference pricing editable in-app (`${PLUGIN_DATA}/pricing.json`), bilingual `EN / 中文` UI, and cross-agent aggregation across **Antigravity App / IDE / CLI**, **Claude Code** (`~/.claude/projects`), and **OpenAI Codex** (`~/.codex/`).
- **Engineered for Speed (`v5` Rollups + SQLite WAL/LRU Caches + Lean IPC)**:
  - Completed (>6h) sessions compact into lossless v5 rollups (`42 ms` cold / `0.3 ms` warm on 1,250+ sessions).
  - Codex SQLite `.sqlite + -wal` mtime caching & 16-entry detail LRU (`0.52 ms` filter switches, `0.74 ms` 74-turn detail toggles, `0.01 ms` sync audit).
  - Lean MCP IPC payloads (`4.5–21 KB` inline card, `0.12 KB` idle 5s `etag` poll, paused background polling inside the Codex Workbench) & **~26 ms** zero-import 24-bit ANSI terminal `statusLine`.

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

> \* Gemini 4 Carbon & Argon standard rates apply starting Dec 1, 2026 (introductory rate `$2.00 / $0.10 / $10.00` through Nov 30, 2026). Click **Pricing** in the dashboard top bar or edit `~/.gemini/antigravity/plugin_data/token-tracker/pricing.json` to override any rate with live hot-reload.

---

## 💻 CLI Usage & `agy` `statusLine`

```bash
# List recent local OpenAI Codex sessions (SQLite + JSONL)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-list --lang en

# Extract a 0-LLM secret-masked Codex handoff brief (#1 or session ID prefix)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-handoff 1 --lang en

# Batch-migrate active Codex sessions to matched Antigravity workspaces (supports --dry-run)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-migrate \
  --days 3 --model gemini-4-neon-medium --depth deep --intent warmup --min-turns 3

# Instant single-line 24-bit ANSI statusLine for Antigravity CLI (agy)
node ~/.gemini/config/plugins/token-tracker/scripts/statusline.mjs --style pill

# Active conversation context window, Top Context Spikes & cache-drop forensics
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --context --lang en

# Audit Turn-0 startup overhead (Skills, MCP servers, Rules + Codex Skills sync status)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --audit --lang en

# Generate a 0-LLM secret-masked Antigravity Session Handoff Brief
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --handoff --lang en

# Today's usage by model (or filter by client source / export CSV)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --today
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --days 7 --source claude-code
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
├── hooks.json                      # 0-LLM PreInvocation hooks (/context, /token-usage, /codex)
├── mcp_config.json                 # MCP App server entry (points to pre-bundled JS)
├── assets/                         # Logo & README screenshots
├── ui/                             # Dashboard, Codex Workbench, Context Monitor & inline card
│   ├── index.html                  # Full-page dashboard + dedicated Codex Migration Workbench
│   ├── styles.css                  # Light/Dark theming & responsive 2-column grids
│   ├── app.js                      # Interactive charts, Codex Workbench, Top Spikes & pricing editor
│   ├── context-card.html           # Side-panel Context Monitor template
│   └── inline-card.html            # Inline chat summary card template
├── mcp/                            # MCP App server & zero-dep iframe bridges
│   ├── server.mjs                  # MCP Server (11 tools + 3 ui:// resources)
│   ├── mcp-app-lite.mjs            # Zero-dependency MCP Apps client bridge
│   ├── bridge.mjs                  # Full dashboard & Codex Workbench bridge
│   ├── context-card-bridge.mjs     # Side-panel Context Monitor bridge
│   ├── inline-bridge.mjs           # Inline chat card client
│   └── dist/                       # Pre-bundled zero-dependency runtime bundles
├── scripts/
│   ├── token_stats.mjs             # Analytics engine, Codex SQLite/JSONL reader & migrator
│   ├── context_hook.mjs            # 0-LLM instant slash command hook
│   ├── statusline.mjs              # ~26 ms zero-import terminal statusLine
│   └── verify_ci.mjs               # Isolated end-to-end CI verification suite
├── skills/
│   ├── codex-handoff/SKILL.md      # /codex resume & /codex migrate skill
│   ├── context/SKILL.md            # /context forensics skill
│   └── token-usage/SKILL.md        # /token-usage chat skill
└── sidecars/daily_token_report/    # Built-in 9:00 AM daily automation
```

Rebuild pre-bundled assets and run the full isolated CI verification suite after editing source:

```bash
cd mcp && npm install && npm run build && cd ..
node scripts/verify_ci.mjs
```

---

## 🔒 Privacy & Safety

- **100% Local**: Zero outbound network requests; no conversation content or telemetry ever leaves your machine.
- **Strictly Read-Only Log & Codex Inspection**: Never modifies `~/.codex/`, Antigravity binaries, or existing transcripts. Batch migration strictly uses Antigravity's official local `ConversationService` API with automatic API key/token redaction (`sk-...`, `Bearer ...`, `ghp_...`).
- **Isolated Plugin Cache**: Writes only incremental parse caches and optional `pricing.json` inside `${PLUGIN_DATA}`.
