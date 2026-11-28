---
name: codex-handoff
description: Read local OpenAI Codex conversations (~/.codex SQLite and JSONL rollouts), open the Codex Migration Workbench, or batch-migrate active Codex conversations into Antigravity workspace chats with a context warm-up prompt (read history only, do not start concrete work). Use whenever the user types /codex resume, /codex migrate, /codex ui, or asks to import, migrate, or continue Codex sessions in Antigravity.
---

# Codex → Antigravity Migration & Handoff (`/codex`)

Reads local OpenAI Codex sessions (`~/.codex/state_*.sqlite` + `thread_history_*.sqlite` and `~/.codex/sessions/**/*.jsonl`) in **100% local read-only mode** and hands them off into Antigravity.

## Commands & Modes

1. **Instant 0-LLM Inspection** (handled automatically by `PreInvocation` hook, ~38 ms, 0 LLM calls):
   - `/codex` or `/codex list` → lists the latest 10 Codex sessions (`#1..#10`).
   - `/codex 1` or `/codex <idPrefix>` → prints a secret-masked handoff brief right in chat.
2. **One-Click Batch Migration into Matching Antigravity Workspaces (`/codex migrate ...`)**:
   - Automatically matches each Codex session's `cwd` to its Antigravity `projectId`, deduplicates already-migrated sessions (`tags: ["codex-migrated"]`), and creates an Antigravity conversation via the official `ConversationService/CreateConversation` API with a warm-up prompt asking the agent to **familiarize itself with past Codex history and NOT execute concrete work yet**.
   - Run directly in shell (which receives `ANTIGRAVITY_LS_ADDRESS` & `ANTIGRAVITY_CSRF_TOKEN`):
     ```bash
     # Migrate all Codex sessions active in the last 3 days (supports --days 7/14/30, --min-turns 3, --workspace <name>, --depth deep|compact, --intent warmup|resume)
     node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-migrate --days 3

     # Or migrate specific Codex session IDs / #indices (comma-separated)
     node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-migrate --ids <id1,id2> --model gemini-4-neon-medium --depth deep --intent warmup
     ```
   - Report the resulting clickable `[<title>](conversation://<id>)` links concisely! If 0 sessions matched the 3-day window, immediately report the available counts for 7d / 14d / 30d so the user can choose a wider window.
3. **Open Dedicated Codex Migration Workbench UI (`/codex ui`)**:
   - Call `open_codex_workbench` (opens directly in the Chat side panel `aux_pane` with zero-copy one-click migration enabled)! Fall back to `open_token_tracker` with `{"tab": "codex"}` if needed.
4. **Direct Continuation in Current Chat (`/codex resume [1|<id>]`)**:
   - Run `node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-handoff <1-or-id>` and summarize in 3–5 concise bullets before proceeding.
