---
name: codex-handoff
description: Read local OpenAI Codex conversations (~/.codex SQLite and JSONL rollouts) and seamlessly hand off an in-progress Codex task into the active Antigravity conversation. Use whenever the user types /codex resume, asks to import, continue, or hand off a Codex session into Antigravity, or wants to pick up where Codex left off.
---

# Codex → Antigravity Session Handoff (`/codex`)

Reads local OpenAI Codex sessions (`~/.codex/state_*.sqlite` + `thread_history_*.sqlite` and `~/.codex/sessions/**/*.jsonl`) in **100% local read-only mode** and brings a Codex conversation's goal, modified files, shell commands, errors, and latest progress straight into Antigravity.

## Instant 0-LLM Commands vs. Direct Resume

- **`/codex` or `/codex list`** (handled automatically by `PreInvocation` hook, 0 LLM calls): prints the 10 most recent local Codex sessions with index `#1..#10`, project, model, tokens, and short ID.
- **`/codex 1` or `/codex <id-prefix>`** (0 LLM calls): prints the secret-masked handoff brief directly in chat for inspection or copying.
- **`/codex resume [1|<id-prefix>]`** or natural-language requests (e.g. *"把 Codex 最近的对话接过来继续做"*, *"continue my latest Codex task"*): passes through to you so you can **directly absorb the Codex task and resume work with zero manual copy-paste**.

## Procedure When Resuming a Codex Session

1. If the user specified a session index (`1`, `2`, ...) or ID prefix (or asked for the latest Codex session, default `1`), immediately run:
   ```bash
   node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-handoff <1-or-id>
   ```
2. If the user didn't specify which session and asked to choose from recent Codex conversations, first run:
   ```bash
   node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-list
   ```
   and present the numbered list concisely so they can pick `#N`.
3. Once you receive the handoff brief:
   - Summarize in **3–5 crisp bullets** what Codex had completed, the workspace path (`cwd`), key modified files, and any pending errors/next steps.
   - Verify the current workspace state if needed, and immediately ask or proceed with the next step the user requested.
