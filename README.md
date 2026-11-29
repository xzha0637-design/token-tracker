<div align="center">
  <img src="./assets/logo.svg" alt="Token Tracker Logo" width="76" height="76" />
  <h1>Token Tracker for Antigravity</h1>
  <p>
    <strong>The local cockpit for Antigravity: real-time quota &amp; context monitor + bidirectional OpenAI Codex collaboration.</strong>
  </p>
  <p>
    <sub>100% local · Zero <code>npm install</code> · 0-LLM instant slash commands · Bilingual EN / 中文</sub>
  </p>
  <p>
    <strong>English</strong> &nbsp;·&nbsp; <a href="./README.zh-CN.md">简体中文</a>
  </p>
  <p>
    <a href="https://github.com/xzha0637-design/token-tracker/actions/workflows/ci.yml"><img src="https://github.com/xzha0637-design/token-tracker/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
    <a href="https://github.com/xzha0637-design/token-tracker/releases"><img src="https://img.shields.io/github/v/release/xzha0637-design/token-tracker?style=flat-square&color=2563eb" alt="Latest Release" /></a>
    <img src="https://img.shields.io/badge/Antigravity%20%E2%86%94%20Codex-Bidirectional-0ea5e9?style=flat-square" alt="Bidirectional Codex" />
    <img src="https://img.shields.io/badge/Runtime-Zero%20Deps-10b981?style=flat-square" alt="Zero Dependencies" />
  </p>
</div>

<br />

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/preview-dashboard-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/preview-dashboard-light.png" />
    <img src="./assets/preview-dashboard-light.png" alt="Token Tracker Dashboard" width="100%" />
  </picture>
</p>

## Why Token Tracker?

| 📊 **Antigravity Quota & Context Cockpit** | 🤝 **Bidirectional Codex Collaboration** | ⚡ **One-Click Codex Migration** |
| :--- | :--- | :--- |
| Tracks **Antigravity-only** quota by default (`51 ms` cold / `0.2 ms` warm across 1,200+ chats), 5h burn rate, 10-category Context Window, Cache TTL countdown & Top Context Spikes. | Just say **"collaborate with Codex…"** in chat. Antigravity plans & reviews while local Codex executes via `app-server --stdio` (native Codex Desktop visibility) & live `codex queue` streaming. | Reads local `~/.codex` SQLite & JSONL read-only, matches Antigravity workspaces automatically, and migrates multi-turn threads in warm-up mode without interrupting your current chat. |

---

## 🚀 Quick Install

Zero `npm install`, zero external runtime dependencies — pre-bundled pure JavaScript for **macOS, Linux & Windows**.

**macOS / Linux:**
```bash
curl -fsSL https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.sh | bash
```

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.ps1 | iex
```

**Or via Antigravity CLI / Git:**
```bash
agy plugin install https://github.com/xzha0637-design/token-tracker
# or:
git clone https://github.com/xzha0637-design/token-tracker.git ~/.gemini/config/plugins/token-tracker
```

> Open **Plugins → Token Tracker** in the left sidebar, or pin **Context Monitor** / **Codex Migrate** in the right chat side panel (`+`).

---

## 🤝 Antigravity ↔ Codex Bidirectional Workflow

Just talk naturally in any Antigravity chat — e.g. *"Collaborate with Codex to add unit tests and fix edge cases"* — and the built-in routing rule (`rules/codex-collab.md`) automatically runs the full orchestration loop:

1. **Plan & Delegate**: Antigravity breaks down tasks with explicit acceptance criteria and dispatches via `send_to_codex`.
2. **Native Codex Desktop Visibility**: Uses a 3-tier self-healing transport chain:
   - `codex app-server --stdio` → natively creates Desktop-visible threads (`source = 'vscode'`)
   - `codex queue` → streams live into an already-open Codex Desktop window with SQLite WAL reply capture
   - `codex exec` / `resume` → automatic fallback for older CLIs (shell-free `.cmd` shim resolution on Windows)
3. **Same-Workspace Persistent Session**: Automatically binds `workspace → codexSessionId` so follow-up tasks stay in the same Codex thread across compactions (and asks before delegating if the chat was migrated from Codex).
4. **Live Run Console & Safe Review**: Track live commands/edits in the Workbench Composer (`Enter` to send, `Shift+Enter` for newline), click `■ Stop` anytime, inspect `git diff --stat`, and click **`⚡ Send to Antigravity Review`** or **`↩ Copy undo cmd`**.

<p align="center">
  <img src="./assets/preview-codex-workbench.png" alt="Codex Migration & Collaboration Workbench" width="100%" />
</p>

---

## 💬 Instant 0-LLM Slash Commands

Handled locally by `PreInvocation` hooks (**~35–60 ms, 0 LLM tokens**), automatically synced with your Token Tracker UI language (`EN / 中文`):

| Command | Cost | Description |
| :--- | :---: | :--- |
| **`/context`** / **`/ctx`** | **0 tokens** | 10-category Context Window breakdown, remaining compaction capacity & Top Spikes |
| **`/context audit`** | **0 tokens** | Turn-0 startup bloat audit (Skills, MCP servers, Rules) |
| **`/context handoff`** | **0 tokens** | Secret-redacted session handoff brief ready to paste into a fresh chat |
| **`/token-usage [7d\|30d\|all]`** | **0 tokens** | Instant Antigravity usage report by model (append `card` for interactive chart) |
| **`/codex`** / **`/codex 1`** | **0 tokens** | List recent local Codex sessions or export a redacted handoff brief |
| **`/codex resume 1`** | 1 turn | Pull Codex session `#1` into the current Antigravity chat with zero copy-paste |
| **`/codex ui`** / **`/codex migrate`** | — | Open the Codex Workbench or batch-migrate active sessions into matched workspaces |

<br />

| Inline Chat Card (`show_token_summary`) | Live Context Monitor (`aux_pane`) |
| :---: | :---: |
| <img src="./assets/preview-inline-card.png" alt="Inline Chat Card" width="320" /> | <img src="./assets/preview-context-monitor.png" alt="Live Context Monitor" width="320" /> |

---

<details>
<summary><strong>📊 Metrics &amp; Default Reference Pricing (Editable in UI / <code>pricing.json</code>)</strong></summary>

<br />

- **Total Tokens** = `input_tokens + cache_read_tokens + output_tokens`
- **Fresh Tokens** = `input_tokens + output_tokens`
- **Cache Hit Rate** = `cache_read_tokens / (input_tokens + cache_read_tokens)`

| Model Family | Uncached Input | Cache Read | Output (incl. Thinking) |
| :--- | ---: | ---: | ---: |
| **Claude Opus 5.5** | $4.00 | $0.20 | $20.00 |
| **Gemini 4 Carbon / Argon** | $4.00 | $0.20 | $20.00 |
| **Gemini 4 Neon / Orchestrator** | $3.00 | $0.15 | $15.00 |
| **Gemini 3.1 Pro** | $2.00 | $0.20 | $12.00 |
| **Claude Sonnet 5.5** | $2.00 | $0.10 | $10.00 |
| **Gemini 4 Hydrogen** | $1.50 | $0.075 | $7.50 |
| **Gemini 3.8 Flash** | $0.75 | $0.075 | $3.75 |
| **Gemini 3.5 Flash-Lite** | $0.30 | $0.03 | $2.50 |

> Click **Pricing** in the top bar or edit `~/.gemini/antigravity/plugin_data/token-tracker/pricing.json` to customize any rate with live hot-reload.

</details>

<details>
<summary><strong>💻 CLI Usage &amp; Antigravity CLI (<code>agy</code>) <code>statusLine</code></strong></summary>

<br />

```bash
# Today's Antigravity usage (--days 7, --all, --csv, --source all|codex-cli|claude-code)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --today

# Context window breakdown, Turn-0 audit & 0-LLM handoff
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --context
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --audit
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --handoff

# Codex list, handoff, batch migration & direct CLI delegation
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-list
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-migrate --days 3
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-exec "Run tests" --cwd .

# ~25ms zero-import 24-bit ANSI statusLine for agy CLI
node ~/.gemini/config/plugins/token-tracker/scripts/statusline.mjs --style pill
```

Enable persistent status bar in `~/.gemini/antigravity-cli/settings.json`:
```json
{
  "statusLine": {
    "type": "command",
    "command": "node ~/.gemini/config/plugins/token-tracker/scripts/statusline.mjs --style pill"
  }
}
```

</details>

<details>
<summary><strong>🏗️ Architecture &amp; Local Development</strong></summary>

<br />

```text
token-tracker/
├── plugin.json / hooks.json / mcp_config.json
├── rules/codex-collab.md           # Natural-language Antigravity ↔ Codex routing rule
├── mcp/
│   ├── server.mjs                  # MCP App Server (18 tools + 3 ui:// apps)
│   ├── bridge.mjs / inline-bridge.mjs / context-card-bridge.mjs
│   └── dist/                       # Pre-bundled zero-dependency runtime
├── scripts/
│   ├── token_stats.mjs             # v5 rollup analytics, Context Forensics & Codex reader
│   ├── codex_runner.mjs            # app-server / queue / exec runner + Live Run console
│   ├── lib/atomic-fs.mjs           # Collision-free atomic JSON & SemVer/numeric sorting
│   ├── context_hook.mjs            # 0-LLM PreInvocation slash command hook
│   ├── statusline.mjs              # ~25ms zero-import terminal statusLine
│   └── verify_ci.mjs               # Isolated end-to-end CI verification suite
├── ui/                             # Dashboard, Codex Workbench & Monitor templates
└── skills/                         # token-usage, context & codex-handoff skills
```

Rebuild & run full isolated CI verification:
```bash
cd mcp && npm install && npm run build && cd ..
node scripts/verify_ci.mjs
```

</details>

---

<div align="center">
  <sub>MIT License · 100% local read-only analytics · Built for Antigravity</sub>
</div>
