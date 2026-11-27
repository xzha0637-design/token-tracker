---
name: context
description: Inspect the active or specified Antigravity conversation's Context Window usage, remaining capacity before auto-compaction, 10-category breakdown (System Prompt, Built-in Tools, Skills, MCP catalog, User Rules, Tool Results, Checkpoint, Assistant, User Input), and step-by-step cache-drop / compaction forensics. Use whenever the user types /context or asks how much context window is used/remaining, what is filling the context, or why cache hit rate dropped.
---

# Conversation Context Window & Forensics Inspector (`/context`)

Inspects local Antigravity transcripts (`transcript_full.jsonl` / `transcript.jsonl`) and local customization metadata in read-only mode to show exact context window usage, remaining capacity before auto-compaction, 10-category context proportions, active tool-result bloat, and step-by-step cache-drop diagnostics.

## Preferred: Interactive Inline Card in Chat (MCP App)

When the `token-tracker_dashboard` MCP server is available in Antigravity:

- Call **`show_context_window`** (optionally passing `{ conversationId: "<uuid-or-prefix>" }`, or omitting it to inspect the current active conversation) to render an **interactive Context Window & Forensics card directly inline inside chat** — complete with remaining capacity bar, 10-category color breakdown, top context-consuming tools, and cache-drop/compaction timeline.
- If the user wants a **persistent live monitor right beside the chat** (without switching to the Plugins sidebar), call **`open_context_monitor`** or let them click the side-panel **`+`** button → **`Context Monitor`** (`aux_pane`).

## CLI Fallback

For Antigravity CLI or plain-text environments:

```bash
# Latest active conversation context window & forensics
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --context

# Specific conversation by full UUID or prefix
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --context 0679ceba

# Structured JSON output
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --context --json
```

## Notes on Accuracy

- **Current context total (`input_tokens + cache_read_tokens`)**, **remaining tokens before auto-compaction (~512K for Gemini 4)**, and **Turn 1 static baseline total** are exact measurements from the transcript.
- **Dynamic active-window categories** (Tool Results, Checkpoint Summary, Assistant Replies/Tool Calls, User Input, System/Subagent Messages, Errors) are computed from `transcript_full.jsonl` after the last `CHECKPOINT` and normalized strictly to exact total tokens.
- **Static baseline sub-splits** (`Skills 索引`, `MCP 工具列表`, `User Rules`, remainder as `System Prompt & 内置工具`) are estimated from local installed configuration files and labeled as estimates.

## Presenting Results

1. When `show_context_window` has rendered the inline card, keep your text summary brief (current usage / remaining capacity, top 1–2 context drivers, and any notable cache drops or compactions).
2. Mention that clicking **`+` → `Context Monitor`** in the Chat right-hand side panel pins this monitor side-by-side with live auto-refresh.
