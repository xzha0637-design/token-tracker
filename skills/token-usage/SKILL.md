---
name: token-usage
description: Query and analyze daily Antigravity token usage broken down by exact model (uncached input, prompt cache read, cache hit rate, output tokens, calls, and top-consuming conversations). Use whenever the user asks how many tokens they spent today, over the past N days, on a specific date, or by model.
---

# Antigravity Token Usage Tracker

This skill queries local Antigravity transcript logs (`~/.gemini/*/brain/*/.system_generated/logs/transcript.jsonl`) to compute exact daily token consumption broken down by model, in the user's local timezone.

## Quick Commands

Run the bundled Node.js script (zero external dependencies):

```bash
# Today's usage by model
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --today

# Yesterday's usage by model
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --yesterday

# Yesterday's daily digest (with day-over-day comparison & top 5 sessions)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --daily-digest

# Last 7 days (daily x model breakdown)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --days 7

# Specific date (YYYY-MM-DD in local timezone)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --date 2026-11-20

# All history, filtered to a specific model
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --all --model neon

# Structured JSON (includes hourly breakdown and top conversations)
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --days 7 --json

# Export CSV
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --all --csv
```

## Metric Definitions

- **Total Tokens**: `input_tokens + cache_read_tokens + output_tokens`
- **Fresh (Non-Cache) Tokens**: `input_tokens + output_tokens` (new prompt tokens + generated output tokens, excluding prompt cache reads)
- **Uncached Input (`input_tokens`)**: New prompt tokens not served from prompt cache
- **Cache Read (`cache_read_tokens`)**: Prompt tokens served from cache; **Cache Hit Rate** = `cache_read_tokens / (input_tokens + cache_read_tokens)`
- **Output (`output_tokens`)**: Model-generated completion and thinking tokens
- **Model Attribution**: Uses each `PLANNER_RESPONSE` step's exact `model` field; for `CHECKPOINT` or legacy steps lacking `model`, resolves the active model from the conversation's `USER_SETTINGS_CHANGE` history. Subagent transcripts are included without double-counting.

## Presenting Results

1. Present a concise summary highlighting **Total Tokens**, **Fresh (Non-Cache) Tokens**, **Cache Hit Rate**, and **Output Tokens**.
2. Always include a **per-model breakdown table** (both human-readable name and raw model ID) and the **daily × model breakdown** when multiple days are requested.
3. If the user asks about top-consuming conversations or hourly trends, run with `--json` and summarize `topConversations` or `hourly`.
4. If the `token-tracker/token_dashboard` UI sidecar is running, you may also offer a one-click pill `[Token Tracker](sidecar://token-tracker/token_dashboard/)` so the user can inspect the live interactive dashboard in the side pane.
