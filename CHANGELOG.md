# Changelog

All notable changes to **Token Tracker for Antigravity** are documented in this file.

## [1.4.0] - 2026-11-27

### Added
- **Bilingual UI & Hook i18n (`en-US` / `zh-CN`)**: Automatically follows Antigravity host `locale` across the full Dashboard, Context Monitor side panel, Inline Chat Cards, and `/context` hook, with a manual `EN / 中文` toggle button in the top bar.
- **Instant Zero-LLM `/context` Hook (`~43 ms`)**: Added `hooks.json` (`PreInvocation`) + `scripts/context_hook.mjs` to render the conversation's context progress bar, remaining capacity, 10-category breakdown, top tool-result bloat, and anomaly counts directly inside Chat with **0 LLM calls and 0 tokens**. Type `/context card` anytime for the interactive HTML/SVG curve card.
- **Client Source Attribution & Cross-Agent Aggregation**: Tracks and filters by client source (`Antigravity App`, `Antigravity IDE`, `Antigravity CLI`) plus optional zero-config read-only parsing of **Claude Code** (`~/.claude/projects`) and **OpenAI Codex CLI** (`~/.codex/sessions`) logs (`transcript-cache-v3.json`).
- **Antigravity CLI (`agy`) Native `statusLine`**: Added `scripts/statusline.mjs` and `--statusline` (`--style pill|bar|compact`, `--no-color`, `--json`) for a single-line 24-bit ANSI terminal status bar.
- **One-Click Markdown Report Copy (`MD`)**: Copy filtered Dashboard summaries or single-session Context Forensics reports straight to the clipboard via `export_token_markdown`.
- **GitHub Actions CI & E2E Test Suite**: Added `.github/workflows/ci.yml` and `scripts/verify_ci.mjs` covering syntax checks, cross-agent parsing, exact breakdown calibration, hook behavior, MCP stdio protocol, `vm.Script` HTML compilation, and privacy checks.

## [1.3.0] - 2026-11-27

### Added
- **Live Context Window Monitor (`aux_pane` & `/context`)**: Dedicated `open_context_monitor` side-panel entrypoint and `show_context_window` inline card showing exact context usage, auto-compaction remaining headroom, and 10-category proportions (with expandable top context-consuming tool chips).
- **Step-by-Step Session Forensics & Cache-Drop Diagnostics**: Dual-series Context Growth & Cache Hit Rate SVG curve with clickable anomaly chips (`cache_drop`, `idle_ttl_miss`, `model_switch`, `compaction`, `error`) and scrollable step ledger; click any conversation in the Sessions tab to drill down.
- **Tools & Thinking Share Breakdown**: New `Tools` tab splitting output into Thinking / Tool Calls / Reply per model and ranking top built-in, MCP, and subagent tools.

## [1.2.0] - 2026-11-26

### Added
- **Unified Zero-Config MCP App**: Replaced manual sidecar setup with pre-bundled MCP App bundles (`mcp/dist/`) exposing `global` sidebar, `aux_pane` side panel, and `inline` chat summary cards with zero `npm install`.
- **Wide 2-Column Responsive Layout & Incremental Disk Cache**: Persistent disk cache + `O(1)` memory fast path (~5 ms polling on 1,200+ sessions).
- **Official Model Family Pricing**: Updated defaults to official Google AI Studio & Anthropic standard rates, deduplicated by model family and sorted high-to-low in the editable **Pricing** dialog.
- **Bilingual README & 2x Retina Product Previews**.

## [1.0.0] - 2026-11-20

### Added
- Initial release with read-only `transcript.jsonl` parser, 30-day activity heatmap, per-model breakdown, workspace attribution, parent/subagent session trees, CSV export, and daily morning digest automation.
