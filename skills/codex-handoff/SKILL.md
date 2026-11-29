---
name: codex-handoff
description: Bidirectional OpenAI Codex ↔ Antigravity collaboration (跟 Codex 协同工作、指挥 Codex、让 Codex 干活/写代码/修 Bug/跑测试、给 Codex 发消息、迁移/接手 Codex 对话): read local Codex sessions (~/.codex SQLite/JSONL), open the Codex Migration Workbench, batch-migrate Codex chats into Antigravity workspaces, OR orchestrate & delegate coding/debugging/testing tasks from Antigravity to local OpenAI Codex CLI (`codex_status` → `send_to_codex` → `get_codex_run_status` / `cancel_codex_run`) with native Codex Desktop visibility and review Codex's diff/output. Trigger immediately whenever the user says "跟 Codex 协同工作", "让 Codex ...", "指挥 Codex", "collaborate with Codex", "delegate to Codex", or types /codex resume, /codex migrate, /codex ui, /codex run, /codex send.
---

# Codex ↔ Antigravity Bidirectional Workflow (`/codex`)

Supports both **Codex → Antigravity migration** (read-only `~/.codex` SQLite + JSONL) and **Antigravity → Codex delegation** (Antigravity orchestrates & reviews while local OpenAI Codex CLI executes via `codex app-server --stdio` → `codex queue` → `codex exec` fallback, with native Codex Desktop visibility and workspace auto-binding). Always use the `token-tracker_dashboard` MCP tools (`codex_status`, `send_to_codex`, `get_codex_run_status`, `cancel_codex_run`) instead of improvising raw `codex` shell commands.

## Commands & Modes

1. **Instant 0-LLM Inspection** (handled automatically by `PreInvocation` hook, ~38 ms, 0 LLM calls):
   - `/codex` or `/codex list` → lists the latest 10 Codex sessions (`#1..#10`).
   - `/codex 1` or `/codex <idPrefix>` → prints a secret-masked handoff brief right in chat.
2. **Antigravity Orchestrates → Codex Executes (`/codex run` & `/codex send`, or natural language like "让 Codex 去写/改/测...")**:
   - Use the `send_to_codex` MCP tool directly (and `codex_status` first if unsure whether `codex` CLI is installed/authenticated):
     - **Default same-workspace & persistent session**: Always pass `cwd: "<current_workspace_path>"`. Unless the user explicitly asks to open a fresh session, keep all follow-up delegations in the **same** Codex session (reusing the workspace-bound thread or same `sessionId`; do NOT pass `newSession: true` unprompted).
     - **Migrated-from-Codex check**: If the current Antigravity chat was migrated from Codex (e.g. `[Codex]` title or warm-up/handoff context containing an original Codex `sessionId`), **ask the user before the first delegation** whether to continue inside that original Codex session (`sessionId: "<oldId>"`) or start a brand-new Codex session in the same workspace (`newSession: true`).
     - **Target a specific Codex thread**: `send_to_codex({ sessionId: "<id-or-#index>", prompt: "<next instruction>", sandbox: "workspace-write" })` (auto-inherits that session's workspace, and seamlessly queues live into Codex Desktop if the thread is currently open there).
   - **3-Step Review Guardrail**:
     1. Always include explicit acceptance criteria + the exact test/check command in `prompt`.
     2. Inspect Codex's returned `modifiedFiles`, `commands` exit codes, and `reply` — never blindly trust "done".
     3. If checks fail or edge cases remain, follow up on the same `sessionId` for **at most 2 automatic retry rounds**, then report current state to the user to avoid runaway token burn.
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
