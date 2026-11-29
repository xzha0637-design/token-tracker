<div align="center">
  <img src="./assets/logo.svg" alt="Token Tracker Logo" width="76" height="76" />
  <h1>Token Tracker for Antigravity</h1>
  <p>
    <strong>Zero-Invasion Native Sidecar Cockpit &amp; Bidirectional Codex Workbench for Antigravity</strong>
  </p>
  <p>
    <sub>100% Official Native Sidecar + MCP + Hooks · Zero <code>app.asar</code> patching / Zero CDP injection · Zero <code>npm install</code> · Apple HIG UI</sub>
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

| 📊 **Native Sidecar & Apple HIG Cockpit** | 🤝 **Chat-First Codex Collaboration** | ⚡ **Strict 1:1 Pairing & Migration** |
| :--- | :--- | :--- |
| Powered by Antigravity's official **Native Sidecar** (`worker_threads` hot-reload + **`0.01 ms`** warm LRU) with Apple macOS HIG frosted UI, automatic active-window locking, 5h burn rate & 10-category Context Monitor. | Plan & review directly in the **Antigravity chat**. A **hard unbound gate** prevents accidental Codex triggers; bound chats delegate seamlessly via `send_to_codex` with diffs streaming straight back to chat. | 100% local read-only `~/.codex` parsing, direct 1-click workspace-matched migration, unified Global Bindings Manager, and **official two-way symmetrical naming** (`[Codex #N]` ↔ `[AGY #N]`, auto-restored on unlink). |

---

## 🛡️ Why Token Tracker? (Zero-Invasion Security Boundary)

Many Antigravity monitors patch `app.asar` or force `--remote-debugging-port=0` to inject scripts into the host Electron window. **Token Tracker stays 100% inside Antigravity's official plugin APIs** with zero binary patching and zero credential access:

| Dimension | **Token Tracker (`v2.7.0`)** | `app.asar` Patch / CDP Injection Tools |
| :--- | :--- | :--- |
| **Host Integration** | **100% Official Native Sidecar + MCP + Hooks** | Patches `app.asar` or injects into host Electron DOM |
| **macOS Signing & Enterprise Safety** | **Zero risk** (no modified app bundle, no OS shortcut edits, no debug port) | Can break `ElectronAsarIntegrity` signing or expose local CDP port |
| **OAuth / Account Credentials** | **Zero access** (strictly local logs + official local services) | Often reads local OAuth credentials or polls remote account APIs |
| **Permanent Turn-0 Context Bloat** | **0 always-on rules** (no `rules/*.md`, 0-LLM instant slash hooks) | Varies |
| **Warm Query Latency** | **`0.01 ms`** (Worker boot pre-warm + multi-endpoint LRU + 5s Git cache) | Varies |
| **Cross-Agent Handoff & Memory** | **Zero-Tax `[P0/P1/P2]` protocol** (-96% vs raw JSONL, -64% vs full dialogue, 100% user queries + last 5 Codex turns + TOC-indexed `.md` archive + live Git & file drift checks + Antigravity→Codex rule sync) | Read-only monitoring only |

---

## 🚀 Quick Install (Zero `npm install`)

### 🤖 Option 1: One-Sentence AI Agent Install (Recommended)

Copy and send this sentence directly to **Antigravity** (or any coding agent):

```text
Please install the Token Tracker for Antigravity plugin by running `curl -fsSL https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.sh | bash` (on Windows PowerShell: `irm https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.ps1 | iex`), then tell me how to open the dashboard.
```

### 💻 Option 2: Direct Terminal Command (macOS / Linux / Windows)

Pre-bundled pure JavaScript with zero runtime dependencies:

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

## 🧠 Precision Context Engineering for Codex Migration (Zero Memory Tax)

Migrating a long Codex session shouldn't dump megabytes of raw JSONL noise—nor should it rely on lossy, hallucination-prone summaries. Token Tracker implements a **0-LLM deterministic `[P0 / P1 / P2]` context protocol** that cuts **96%+** tokens vs. raw JSONL and **~64%** vs. full dialogue (turning a 2.3M-token Codex marathon into a crisp **~3K-token** handoff):

| Layer | What Antigravity Sees | Engineering Guarantee |
| :--- | :--- | :--- |
| **`[P0 Must-Read]`** | Session Start + Recent Request Trajectory (last 3 turns), **live disk Git state** (branch drift ⚠️ + exact uncommitted files), created/modified files with **file-level disk drift warnings**, real build/test failures, and the **anti-compaction archive pointer**. | Highest-density objective ground truth at the top of the attention window; strips noisy `rg`/`grep`/`ls` pseudo-errors. |
| **`[P1 Focused History]`** | **100% of User queries preserved verbatim** (client wrappers & expired clipboard paths stripped), **latest 5 final Codex turns** inline (pre-tool narration collapsed), earlier Codex turns folded into 1-line **`[Lx-Ly]` archive pointers + extracted code-entity tags**. | Zero loss of user intent or mid-course pivots; eliminates *Unknown Unknowns* while keeping the context razor-focused. |
| **`[P2 On-Demand]`** | Clean build/test command index + raw Codex `.jsonl` path with tight **`read_file(StartLine=L, EndLine=L+3)`** guidance; paired with a **TOC-indexed persistent `.md` archive** that survives `/compact`. | O(1) lossless drill-down whenever exact stack traces or earlier turns are needed. |
| **Structured Warm-Up** | Fixed **6-section handoff brief** (Goal & Focus / Completed / Files / Verification / Guarded Rejected Approaches / Stopping Point) — strictly forbids edits or commands while allowing targeted read-only `read_file` verification if a critical fact is missing. | 5-second human verification + durable anti-compaction anchor inside the new chat. |

---

## 🤝 Antigravity ↔ Codex Bidirectional Workflow (Chat-First + Strict 1:1 Gate)

1. **Native Sidecar + Auto Window Lock**: Powered by Antigravity's official `SidecarApp` + hot-swappable `worker_threads` backend, automatically reading `window.sidecar.conversationId` as you switch chats (zero disconnect on plugin updates).
2. **Plan in Antigravity → Execute in Codex → Review in Chat**:
   - **Strict Unbound Hard Gate**: Unbound Antigravity chats never trigger Codex unprompted. Only when you explicitly ask to create a new Codex session (`createNewAndBind: true`) does it spawn a new thread in your **active Antigravity workspace**, auto-syncs Antigravity workspace rules (`.antigravityrules`, `.agents/rules/*.md`), and immediately 1:1 binds it.
   - **Bound Chats (Tier-A Cadence)**: Discuss requirements and finalize the plan in Antigravity; once ready to implement or test, Antigravity dispatches via `send_to_codex` (supporting `constraints` & `acceptanceCriteria`) and reviews the returned **`[P0 Acceptance Summary]`**, isolated net changes, and compact `git diff` directly in chat.
3. **Official Symmetrical Two-Way Naming + Global Links Manager**:
   - Every migration, manual bind, or chat-triggered new session automatically renames both sides via official APIs (`ConversationService/UpdateConversation` → **`[Codex #N]`**, Codex `thread/name/set` → **`[AGY #N]`**). Unlinking thoroughly clears pair state, restores titles, allows clean re-migration, and reuses the smallest `#1, #2, ...` ID.
   - Click **`Manage Links (N) ▸`** to inspect all global Antigravity ↔ Codex pairings, tune periodic auto-sync intervals, switch views, or unlink in one click.
4. **3-Tier Self-Healing Transport + Live Run Monitor**: `codex app-server --stdio` (native Desktop-visible threads) → `codex queue` → `codex exec` fallback. While a dispatched task runs, a clean live progress bar with **`■ Stop`** automatically appears at the bottom of the Codex panel.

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
