---
name: codex-handoff
description: Bidirectional OpenAI Codex ↔ Antigravity collaboration: read local Codex sessions (~/.codex SQLite/JSONL), open the Codex Migration Workbench, batch-migrate Codex chats into Antigravity workspaces, OR delegate coding/debugging tasks from Antigravity to OpenAI Codex CLI (`send_to_codex` / `codex_status`) and review Codex's output. Use whenever the user types /codex resume, /codex migrate, /codex ui, /codex run, /codex send, or asks Antigravity to command/delegate work to Codex or import Codex sessions.
---

# Codex ↔ Antigravity Bidirectional Workflow (`/codex`)

Supports both **Codex → Antigravity migration** (read-only `~/.codex` SQLite + JSONL) and **Antigravity → Codex delegation** (Antigravity orchestrates & reviews while local OpenAI Codex CLI executes via `codex exec` / `codex exec resume`).

## Commands & Modes

1. **Instant 0-LLM Inspection** (handled automatically by `PreInvocation` hook, ~38 ms, 0 LLM calls):
   - `/codex` or `/codex list` → lists the latest 10 Codex sessions (`#1..#10`).
   - `/codex 1` or `/codex <idPrefix>` → prints a secret-masked handoff brief right in chat.
2. **Antigravity Orchestrates → Codex Executes (`/codex run` & `/codex send`, or natural language like "让 Codex 去写/改/测...")**:
   - Use the `send_to_codex` MCP tool directly (and `codex_status` first if unsure whether `codex` CLI is installed):
     - **New Codex task**: `send_to_codex({ prompt: "<clear self-contained task>", cwd: "<workspace_path>", sandbox: "workspace-write" })` (use `"read-only"` for pure code analysis/review).
     - **Continue an existing Codex thread**: `send_to_codex({ sessionId: "<id-or-#index>", prompt: "<next instruction>", sandbox: "workspace-write" })` (auto-inherits that session's workspace).
   - **Orchestrator → Worker → Review Loop**: Break the user's goal into a crisp, verifiable task → delegate to `send_to_codex` → inspect Codex's returned `modifiedFiles`, `commands`, `reply`, and `sessionId` → if tests fail or edge cases remain, send a focused follow-up to the **same `sessionId`** until clean, then summarize the verified result to the user!
3. **One-Click Batch Migration into Matching Antigravity Workspaces (`/codex migrate ...`)**:
   - Automatically matches each Codex session's `cwd` to its Antigravity `projectId`, deduplicates already-migrated sessions (`tags: ["codex-migrated"]`), and creates an Antigravity conversation via the official `ConversationService/CreateConversation` API with a warm-up prompt asking the agent to **familiarize itself with past Codex history and NOT execute concrete work yet**.
   - Run directly in shell (which receives `ANTIGRAVITY_LS_ADDRESS` & `ANTIGRAVITY_CSRF_TOKEN`):
     ```bash
     # Migrate all Codex sessions active in the last 3 days (supports --days 7/14/30, --min-turns 3, --workspace <name>, --depth deep|compact, --intent warmup|resume)
     node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-migrate --days 3

     # Or migrate specific Codex session IDs / #indices (comma-separated)
     node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-migrate --ids <id1,id2> --model gemini-4-neon-medium --depth deep --intent warmup
     ```
   - Report the resulting clickable `[<title>](conversation://<id>)` links concisely! If 0 sessions matched the 3-day window, immediately report the available counts for 7d / 14d / 30d so the user can choose a wider window.
4. **Open Dedicated Codex Migration & Command Workbench UI (`/codex ui`)**:
   - Call `open_codex_workbench` (opens directly in the Chat side panel `aux_pane` with zero-copy one-click migration + Send-to-Codex composer enabled)! Fall back to `open_token_tracker` with `{"tab": "codex"}` if needed.
5. **Direct Continuation in Current Chat (`/codex resume [1|<id>]`)**:
   - Run `node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-handoff <1-or-id>` and summarize in 3–5 concise bullets before proceeding.
