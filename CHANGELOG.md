# Changelog

All notable changes to **Token Tracker for Antigravity** are documented in this file.

## [2.7.0] - 2026-11-29

### Added
- **Zero-Tax `[P0 / P1 / P2]` Context Handoff & Memory Protocol**:
  - **`[P0 Must-Read]`**: Prioritizes Session Start + Recent Request Trajectory (up to 3 turns), live disk Git state (branch drift warning + exact uncommitted files list), created/modified files (including `svg`/`png`/`csv`/`txt` artifacts written via scripts) with **file-level disk drift warnings**, real build/test failures, and an anti-compaction persistent archive pointer.
  - **`[P1]` Focused History**: Preserves **100% of User queries verbatim**, collapses same-turn pre-tool Codex narration, keeps the **latest 5 final Codex turns** inline, and folds earlier Codex replies into 1-line archive `[Lx-Ly]` pointers with extracted code-entity tags (`mentions: ...`) to prevent Unknown Unknowns.
  - **`[P2 On-Demand]`**: Provides exact `read_file(StartLine=L, EndLine=L+3)` JSONL lookup guidance and strips noisy read-only exploration (`rg`/`grep`/`ls`/`sed`) and inline heredoc file-write commands.
  - **TOC-Indexed Persistent `.md` Archive**: Automatically writes `${PLUGIN_DATA}/migrated-transcripts/<id>.md` with a verified 1-based line-number Table of Contents so handoff context survives `/compact`.
  - **Structured Warm-Up & Delta Receipts**: Warm-up migrations now emit a fixed 6-section handoff brief (including guarded Rejected Approaches & Guardrails); manual delta sync emits a concise 3-line structured receipt.
  - **AGY → AGY Handoff Parity & Antigravity → Codex Rule Sync**: Unified `--handoff` to the same `[P0/P1/P2]` protocol; `send_to_codex` now supports `constraints` / `acceptanceCriteria` / `[P0 Acceptance Summary]` and auto-syncs Antigravity workspace rules (`.antigravityrules`, `.agents/rules/*.md`) on new Codex sessions.

### Improved
- **Zero-Friction Migration UX**: Removed obsolete `depth` (`full/deep/compact`) and `intent` (`warmup/resume`) toggles across UI, Sidecar, MCP, and CLI.
- **Apple macOS HIG Visual Polish (All Tabs)**: Eliminated double `<select>` dropdown arrows and narrow-pane text overlap, flattened Codex Workbench header & inset session list, inverted Pairing Manager card hierarchy (title bold first, hex ID secondary), hid redundant banner on sub-page, and polished Context Monitor metadata strip.
- **Performance**: Added 5s in-memory Git state cache + combined `git status --porcelain=v1 -b` (`78ms` → `0.016ms` warm), 4s Sidecar `/api/codex/detail` LRU cache (`48.9ms` → `0.006ms` warm), zero-disk-write read-only preview/dry-run, and eliminated redundant `/api/stats` polling while on the Context tab.

### Fixed
- Fixed Context Monitor right panel blank crash (`ReferenceError: compactAt is not defined`).
- Fixed Sidecar `POST /api/codex/migrate` 500 error (`migrateCodexToAntigravity` typo) and surfaced real backend error messages in UI toast.
- Fixed thorough unlink (`removeCodexPairLink` now clears orphaned `pairId`, records `unlinkedConvIds` so re-migration is never falsely skipped, and reuses the smallest unused `#1, #2, ...` pair ID).
- Fixed missing `export` on `maskSecrets` for MCP rule-sync redaction and EN i18n for `Export MD` / `Export CSV` buttons.

## [2.6.0] - 2026-11-29

### Added
- **Native Antigravity UI Sidecar (`sidecars/dashboard/`)**: Official `SidecarApp` (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`) with hot-swappable `worker_threads` backend, automatic `window.sidecar.conversationId` live window tracking (`🔒 自动锁定当前窗口`), and direct `POST /api/codex/migrate` via `ConversationService/CreateConversation`.
- **Universal Symmetrical Two-Way Session Naming**: Automatically renames both Antigravity (`ConversationService/UpdateConversation` → `[Codex #N]`) and Codex (`thread/name/set` → `[AGY #N]`) across migration, manual bind, and `send_to_codex` auto-bind, cleanly restoring titles on unlink or 1:1 replacement (with pending rename flush in Sidecar & Hook).
- **Strict Unbound Hard Gate + Active Workspace Inheritance**: `send_to_codex` hard-blocks unbound Antigravity chats unless explicitly confirmed (`createNewAndBind: true`), defaults new Codex threads to the active Antigravity conversation's workspace (`conversation_summaries.db` `workspace_uris` + hook fallback), and automatically 1:1 binds on creation.
- **Global Antigravity ↔ Codex Pairings Manager**: Upgraded `#codex-pair-view` with a compact global pairings section (showing all active bindings & migrations with inline auto-sync tuning, jump/inspect, and unlink).

### Improved
- **Apple macOS HIG Visual Polish**: Upgraded `ui/styles.css` with SF Pro / PingFang SC typography, macOS system colors (`#007aff` / `#0a84ff`), frosted vibrancy topbar (`saturate(180%) blur(20px)`), macOS segmented controls, `tabular-nums`, hairline scrollbars, and `content-visibility: auto`.
- **Full-Stack Performance**: Added Worker boot pre-warming (Stats + Context + Codex CLI), multi-endpoint short-TTL LRU caches (`0.01–0.04 ms` warm switching across Overview / Context / Codex), in-memory static asset cache, `/api/context` step payload trimming, and frontend `applyStaticI18n()` / 30-day SVG heatmap memoization.
- **Chat-First Codex Workbench**: Removed the redundant manual Codex composer from the side panel in favor of a lightweight Live Run Monitor (`■ Stop`) for tasks dispatched from the main Antigravity chat.

### Fixed
- Fixed Sidecar blank initial load caused by synchronous `onInitialArgs` hitting `codexFetchInFlight` TDZ.
- Fixed Sidecar `/api/stats` dropping `hourly` and `rolling5h` fields in `compactStatsPayload`.
- Fixed `renameCodexThread` calling `conn.sendRpc` instead of `conn.callRpc` (live-verified end-to-end on both Antigravity & Codex).
- Fixed cross-tab Context auto-follow, `#btn-codex-handoff` label reset, narrow-pane heatmap scrolling, modal hotkey guard, and hidden-tab polling pause.

## [2.1.5] - 2026-11-29

### Improved
- **Prominent ON/OFF Switch for Codex Collaboration**: Upgraded the small checkbox to a larger pill toggle switch (`协同工作 ON · 可与 Codex 一起工作` / `协同工作 OFF · 开启后才可与 Codex 一起工作`) with an inline status notice when OFF.

## [2.1.4] - 2026-11-29

### Added
- **Toggleable Codex Collaboration (`协同派单` / `Codex Dispatch`)**: Users who don't need Antigravity → Codex task delegation can turn it off in one click from the Codex Workbench header (`codexCollabEnabled` persisted in `ui-prefs.json`), immediately hiding the Send-to-Codex composer and cleanly blocking `send_to_codex` MCP calls until re-enabled.

## [2.1.3] - 2026-11-29

### Improved (First-Run Onboarding)
- **Built-in Quickstart Manual in Installers (`install.sh` & `install.ps1`)**: Automatically prints a complete, locale-aware (ZH/EN) Quickstart Guide covering all 3 native UI surfaces, 0-LLM slash commands, bidirectional Codex collaboration, and language sync right after installation—so when users paste the install snippet into their AI agent, the agent immediately presents the full usage guide in chat.

## [2.1.2] - 2026-11-29

### Improved (Zero Permanent Rule Overhead)
- **Removed Always-On `rules/codex-collab.md`**: Eliminated permanent `<user_rules>` context overhead on ordinary chats that do not use Codex.
- **Compressed Skill `description`s (-66% Turn-0 Tokens)**: Kept all 3 `/` slash autocomplete entries (`token-usage`, `context`, `codex-handoff`) while tightening their Turn-0 metadata from ~421 tokens down to ~145 tokens and folding the Codex MCP routing & session-continuity directives into `skills/codex-handoff/SKILL.md`.

## [2.1.1] - 2026-11-29

### Improved (Codex Transport Speed & Review Efficiency)
- **Persistent Warm `app-server` Connection Pool**: Reuses the initialized `codex app-server --stdio` JSON-RPC process across consecutive turns (eliminating ~1–2s cold-start + handshake latency per turn), with automatic 5-minute idle reap (`unref()`d so CLI scripts exit immediately).
- **Compact `git diff -U2` Patch in Review Output**: `workspace-write` runs now attach redacted compact unified diffs (≤ 8 KB) alongside `git diff --stat` so Antigravity can review exact changed lines in one step without an extra `read_file` round-trip.
- **Event-Driven `fs.watch` WAL Wakeup**: Upgraded `codex queue` completion tracking from 800ms fixed polling to `fs.watch` on `thread_history_*.sqlite-wal` (with 800ms safety fallback) for near-instant (~50ms) reply capture.

## [2.1.0] - 2026-11-29

### Streamlined & Focused
- **Trimmed Low-Value Bloat**: Removed USD budget-guard popup (`budget.mjs` / `save_budget_config`), redundant topbar Share button, half-baked Claude toggle in Codex Workbench, generic Composer recipe buttons, redundant Ghost MCP card in Tools tab (covered by Context Turn-0 audit), and the always-on Sources card in Workspaces tab.
- **Kept High-Signal Workbench Polish**: Live `● Codex 协同` ready dot, 1-click CLI install/login copy chips, Safe Undo Hint (`↩ 复制回滚命令` → exact `git checkout -- <files>`), and `⚡ 发给 Antigravity Review`.

## [2.0.4] - 2026-11-29

### Improved
- **Session Continuity & Migrated-Chat Prompt Rule**: Updated `rules/codex-collab.md` and `skills/codex-handoff/SKILL.md` so delegated Codex chats always default to the current workspace and stay in the same Codex session unless explicitly asked to open a new one; when the current Antigravity chat was migrated from Codex, the agent now asks whether to continue in the original Codex session or start a fresh session before the first delegation.

## [2.0.3] - 2026-11-29

### Improved
- **Zero-Friction Natural-Language Codex Collaboration Routing**: Added ultra-lean plugin rule `rules/codex-collab.md` (~110 tokens) and bilingual EN/ZH trigger phrases in `skills/codex-handoff/SKILL.md` so naturally saying "跟 Codex 协同工作 / 让 Codex 干活 / collaborate with Codex" automatically routes through `token-tracker_dashboard` MCP tools (`codex_status` → `send_to_codex` → review) instead of improvising raw shell commands.

## [2.0.2] - 2026-11-29

### Performance & Visual Polish
- **Zero-I/O Cross-Agent Skip**: Default Antigravity-only queries now skip walking/stat'ing external Codex & Claude Code `.jsonl` files completely (O(1) directory check only), plus 60s TTL cache on Ghost MCP static audits and 30s TTL cache on `.git/HEAD` branch reads.
- **60/120fps List Rendering**: Added `content-visibility: auto` on long session, Codex, daily, and context-step lists to skip off-screen layout & paint.
- **Refined Visual Craft**: Added subtle ambient radial glow on the Hero KPI card, dark-mode metallic gradient KPI numerals, breathing pulse on live indicator dot, crisp focus rings, styled `🔗 Bound` thread bar, red-tinted `■ Stop` button, monospaced Live Run output box with status accent border, and native-like thin scrollbars.

## [2.0.1] - 2026-11-29

### Fixed
- **Antigravity-Only Default Totals**: Default token totals, rolling 5h window, daily trends, models, workspaces, and budget alerts now strictly count **Antigravity** usage (`antigravity`, `antigravity-ide`, `antigravity-cli`), excluding external GPT/Codex CLI (`codex-cli`) and Claude Code (`claude-code`) usage unless explicitly filtered via `--source codex-cli | claude-code | all`.

## [2.0.0] - 2026-11-29

### Security & Reliability Hardening
- **Eliminated Windows `.cmd` Shell Injection**: `scripts/codex_runner.mjs` resolves Windows npm `.cmd` shims directly to Node + JS entry (`shell: false`) and passes prompts via stdin (`-`) when falling back to unresolvable shims.
- **Anti-Double-Execution on `app-server` Crash**: Post-init / post-turn crashes in `codex app-server --stdio` now fail cleanly with structured errors instead of falling through to `codex exec` (preventing duplicate edits in `workspace-write` mode), plus 10–15s RPC handshake timeouts.
- **Accurate Queue Timeout & Non-Blocking MCP Event Loop**: `runCodexViaQueue` now reports `ok: false, timedOut: true` on deadline expiry; converted `execFileSync` to async `execFile` in MCP handlers; fixed numeric/SemVer sorting for `thread_history_10.sqlite` and `nvm`/`fnm` Node versions.
- **Fixed `#1..#60` Index Parsing & Atomic Writes**: `send_to_codex` now strips leading `#` prefixes and uses `resolveLang()` by default; extracted `scripts/lib/atomic-fs.mjs` with unique nonce temp files and Windows `EPERM`/`EBUSY` backoff retries.

### New Features & UX Upgrades
- **Codex Live Run Console**: Added `get_codex_run_status`, `cancel_codex_run`, and `unbind_codex_workspace` MCP tools, live 1.5s progress polling + `■ Stop` button + post-run `git diff --stat` + 1-click **Send to Antigravity for Review** in Workbench Composer, upgraded to multiline `<textarea>` (`Enter` sends, `Shift+Enter` newline) with 620s bridge timeout and `🔗 Bound` thread badge.
- **Claude Code First-Class Support**: Unified Workbench & `/claude` 0-LLM hook for listing and exporting Claude Code sessions alongside Codex, plus accurate `1.25×` Anthropic `cache_creation_input_tokens` billing.
- **Data Accuracy & Performance**: Supplemented Token Ledger with modern Codex Desktop `state_*.sqlite` sessions; added `mtimeMs + size` cache for Codex JSONL headers; paginated `ListConversations` (`nextPageToken`) with 15s `AbortSignal.timeout`; fixed `inline-bridge.mjs` English i18n; added Git branch attribution on Workspaces.
- **Budget & Burn-Rate Guard + Ghost Assets Audit**: Added `scripts/lib/budget.mjs` (`save_budget_config`, daily/5h USD thresholds, consecutive `cache_drop` warnings) and Turn-0 Ghost MCP Server audit (`ghostAssets`) estimating weekly Token/USD savings.
- **Context Monitor & Hook Polish**: Clickable `Top Spikes` chips in Context Monitor; `/context help`, `/codex help`, `/claude` 0-LLM commands; diagnostic `hook-last-error.log`; global keyboard shortcuts (`/`, `r`, `1-7`).

## [1.9.1] - 2026-11-29

### Fixed & Improved
- **Native Codex Desktop Visibility & Live Queue Handoff**:
  - Upgraded `scripts/codex_runner.mjs` to a 3-tier self-healing transport chain: official `codex app-server --stdio` (native Desktop-visible `source = 'vscode'`) → automatic `codex queue` live streaming with 3s SQLite WAL flush retry when Codex Desktop holds an active writer lock on the open thread → automatic `codex exec` fallback on older CLIs.
- **Seamless Workspace Session Binding & Concurrency Safety**:
  - Persisted workspace → active Codex `sessionId` bindings in `${PLUGIN_DATA}/codex-bindings.json` so follow-up delegations stay in the same Codex thread even across Antigravity compactions (pass `newSession: true` to force a fresh thread).
  - Added per-session promise serialization locks (`withSessionLock`) to prevent concurrent write collisions, plus max-2-retry review guardrails in `skills/codex-handoff/SKILL.md`.
- **Portable Cross-Platform CLI Discovery & Auth Check**:
  - Expanded `detectCodexCli()` to auto-discover `codex` across `nvm`, `fnm`, `asdf`, `mise`, `volta`, `pnpm`, `yarn`, `~/.npm-global`, Homebrew, `Codex.app`, and Windows `%APPDATA%\npm`, plus read-only `~/.codex/auth.json` login detection in `codex_status`.
  - Defaulted `skipGitRepoCheck = true` for multi-repo parent directories (e.g. `~/Desktop/code`).

## [1.9.0] - 2026-11-29

### Added
- **Bidirectional Antigravity (Neon) → OpenAI Codex Delegation (`send_to_codex` & `codex_status`)**:
  - Added zero-dependency `scripts/codex_runner.mjs` wrapping OpenAI Codex CLI's official non-interactive `codex exec` and `codex exec resume` subcommands with strict sandbox validation (`read-only` default or `workspace-write`), hard timeout teardown, structured JSONL event parsing (`sessionId`, `modifiedFiles`, `commands`, `usage`), and automatic secret redaction.
  - Exposed `send_to_codex` and `codex_status` MCP tools so Antigravity models (e.g. Gemini 4 Neon) can orchestrate & delegate coding/test tasks to local Codex and review its output, plus `/codex run` & `/codex send` skill workflows and `--codex-exec` / `--codex-send` CLI flags.
  - Added a compact **Send-to-Codex Composer** at the bottom of the Codex Workbench detail panel (`Resume chat` / `New task`, `Read-only` / `Write files`, live execution feedback, and automatic CLI detection).

## [1.8.1] - 2026-11-28

### Added
- **Dedicated `Codex Migrate` Side-Panel Entrypoint (`open_codex_workbench`, `aux_pane`)**: Open the Codex Migration Workbench directly from any chat's top-right side panel (`+ → Codex Migrate`, or `/codex ui`) with zero-copy one-click sending enabled out of the box.
- **Non-Intrusive Background Dispatch (`target: "new"`)**: Clicking `⚡ Migrate` in the side panel now sends via Antigravity's official `_meta: { "com.google.antigravity/message": { "target": "new" } }` extension so batch migrations spin up in a separate background chat without interrupting your active conversation (with automatic fallback to the current chat and auto-refresh of `Migrated` badges).
- **Clear Global-View Guidance**: When opened from the left-sidebar `global` view (where hosts disable `ui/message`), displays an inline banner pointing directly to `+ → Codex Migrate` / `/codex ui` for zero-copy sending.

### Compatibility & Performance
- **Narrow Side-Panel (`aux_pane`) Responsive Layout**: Added dedicated `<960px` / `<560px` rules for the Codex Migration Workbench so `.codex-session-list` caps at `250px` (keeping the detail preview immediately visible in narrow right-hand Chat panes) and controls wrap cleanly without overflow.
- **Windows Workspace Path Normalization**: Fixed `normalizeLocalFsPath()` so Windows Antigravity `file:///C:/...` / `file:///c%3A/...` URIs and Codex `C:\...` paths match identically, and normalized Windows `AppData/Local/Temp` filtering.
- **Zero-Disk-I/O Normal-Message Hook Passthrough**: Skipped `statSync` + 8 KB tail reads in `scripts/context_hook.mjs` on normal prose messages, keeping everyday Antigravity turns zero-I/O.

## [1.8.0] - 2026-11-28

### Added
- **Multi-Turn Codex Context Fidelity & Shell-Touched File Detection**:
  - Captures multi-turn Q&A milestones (`qaMilestones`, up to 5 key turns in `deep` mode vs concise `compact` mode) so long multi-hour Codex sessions retain key architecture decisions instead of only the first and last turn.
  - Automatically detects files written or modified via shell commands (`cat >>`, `>`, `tee`, `sed -i`, `Path('...')`, `writeFileSync`, `open(..., 'w')`) in addition to Codex `fileChange` items.
  - Added explicit **Mode (`仅熟悉` / `直接接手`)** and **Context Depth (`深度多轮` / `精简`)** selectors across the Codex Workbench UI, MCP tools (`get_codex_detail`), and CLI (`--intent warmup|resume`, `--depth deep|compact`).
- **Workspace Filter Pills, Short-Chat Filter & Transparent CTA Affordance**:
  - Added exact per-session turn count (`turnCount`), dynamic **workspace filter pills** (`全部工作区` / `📁 <project> (N)`), and a **Hide Short (`<3 turns`)** toggle in the Codex Workbench (`--workspace` & `--min-turns` in CLI).
  - CTA buttons automatically adapt to surface capability: `⚡ One-Click Migrate` when `ui/message` is available (`aux_pane`) vs explicit `📋 Copy Migrate Command` when in the left-sidebar `global` view.
- **Top Single-Step Context Spikes ("单步膨胀元凶 Top")**:
  - Tracks the biggest single-step `contextTokens` jumps attributed to the preceding tool call and primary argument (e.g. `read_file(app.js) +9.0K`), surfaced as clickable jump-to-step chips in the Dashboard `Context` tab, Context Monitor side panel, and `/context` 0-LLM instant card.
- **Read-Only Codex Skills / Rules Sync Audit**:
  - Compares `~/.codex/skills/*/SKILL.md` and `~/.codex/AGENTS.md` against Antigravity installed skills/rules in 100% read-only mode, displaying a live status pill + expandable sync drawer in the Codex Workbench and summary in `--audit`.

### Performance
- **SQLite mtime+WAL Caching & 16-Entry Detail LRU (`14×–100×` Faster Codex Workbench)**:
  - Cached `listCodexSessions()` (keyed on `.sqlite` + `.sqlite-wal` mtime/size), `loadAntigravityProjectMap()`, `auditCodexSkillsSync()` (`1.0 ms` → `0.01 ms`), and `readCodexSessionDetail()` (16-entry LRU), dropping Codex filter switches from `7.1 ms` → `0.52 ms` and depth/mode preview toggles on 74-turn chats from `18.9 ms` → `0.74 ms`.
- **Lean MCP IPC Payloads (`-25%` All-Time Dashboard, `-66%` Inline Card, `-76%` Context Forensics) & Smart Polling**:
  - Added `compactStatsPayload()` to strip unused nested bucket fields and dead `recentConversations` from `get_token_stats` / `show_token_summary` (`lightweight` all-time `61.5 KB` → `21.1 KB`, today `4.5 KB`; idle 5s `etag` poll `0.12 KB`), preserved all `topContextSpikes` steps inside `compactContextPayload()` (`221.8 KB` → `44–53 KB`), and paused background Dashboard polling while focused inside the full-screen Codex Workbench.

## [1.7.0] - 2026-11-28

### Added
- **Dedicated `Codex` Migration Workbench Tab (`open_token_tracker({ tab: 'codex' })`)**:
  - Clean 2-column master-detail workspace inside Token Tracker showing all local OpenAI Codex sessions with `3d / 7d / 14d / 30d / All` window pills, live search, `/tmp` probe filtering, multi-select checkboxes, Antigravity workspace auto-match badges (`✓ 📁 <project>`), and structured preview (original goal, `[A]/[M]/[D]` file changes, commands & exit codes, errors, latest progress).
  - **One-Click Batch Workspace Migration (`--codex-migrate` / `/codex migrate`)**: Uses Antigravity's official `ConversationService/CreateConversation` API to automatically launch matched Antigravity workspace conversations (`projectId` resolved from `conversation_summaries.db`), idempotently deduplicated via `codex-migrated` tags, and sends a strict **context warm-up prompt** instructing the agent to familiarize itself with past Codex work and **NOT edit files or start concrete work yet**.
- **Cleaner Context Selector**: Excluded subagents and repeated automated batch worker runs from the Context Monitor & Dashboard `Context` dropdowns, cleanly grouped under `Antigravity` and `Codex`.

## [1.6.0] - 2026-11-28

### Added
- **Direct OpenAI Codex Session Reader & Cross-Agent Handoff (Codex → Antigravity)**:
  - **Dual-engine 100% read-only Codex parser**: Reads both modern Codex SQLite storage (`~/.codex/state_*.sqlite` + `thread_history_*.sqlite` via zero-dependency Node `node:sqlite`) and classic Codex CLI JSONL rollouts (`~/.codex/sessions/**/*.jsonl` & `archived_sessions/**/*.jsonl`), extracting workspace `cwd`, Git branch, original goal, recent requests, created/modified files (`[A]`/`[M]`/`[D]`), shell commands + exit codes, errors (auto-masked), and latest agent progress.
  - **0-LLM `/codex` Instant Hook + Zero-Copy `/codex resume` Skill (`skills/codex-handoff/SKILL.md`)**:
    - Type `/codex` (~40 ms, 0 LLM calls) to list your latest 10 Codex sessions (`#1..#10`).
    - Type `/codex 1` or `/codex <id>` (0 LLM calls) to print a secret-masked handoff brief immediately.
    - Type `/codex resume 1` (or ask naturally to continue a Codex task) to absorb the Codex session directly into the active Antigravity conversation with **zero copy-paste**.
  - **Context Monitor & Dashboard UI Integration**: Recent `[Codex]` sessions appear directly in the Context Monitor and Dashboard `Context` dropdowns for context inspection & 1-click `Handoff`, plus a direct `Handoff / 交接` button on Codex rows in the `Sessions` tab.
  - **CLI Commands**: Added `--codex-list`, `--codex-handoff [1|<id>]`, `--handoff codex:<id>`, and `--context codex:<id>`.

## [1.5.1] - 2026-11-28

### Added
- **Full-Command 0-LLM PreInvocation Hook**: Extended `scripts/context_hook.mjs` so `/context audit`, `/context handoff`, and `/token-usage` (`today` / `yesterday` / `7d` / `30d` / `all` / `YYYY-MM-DD`, with optional `zh|en`) all return instantly (~40–65 ms) with **0 LLM calls and 0 thinking**, while `/token-usage card`, `/context card`, and natural-language questions pass cleanly through to the LLM + interactive HTML card.

### Performance
- **Zero-Import ~20 ms `statusline.mjs` Fast Path**: Decoupled `scripts/statusline.mjs` from static `token_stats.mjs` import — on fresh `live-status.json` hits (validated by 2 `O(1)` `statSync` guards), it renders directly with pure `node:fs` without parsing the 179 KB analytics engine.
- **Minified Dashboard Iframe Assets (`-28%`)**: Added `esbuild --minify` build targets (`mcp/dist/app.min.js` `85.7 KB` & `mcp/dist/styles.min.css` `28.7 KB`) automatically consumed by `mcp/server.mjs` (with automatic live fallback to raw `ui/` during local development), shrinking the full Dashboard HTML resource by ~52 KB.
- **Lean Release ZIP (`1.3 MB` → `~260 KB`, `-80%`)**: Added `.gitattributes` `export-ignore` to omit non-runtime README preview PNGs and lockfiles from `git archive` release packages while keeping full documentation images on GitHub.
- **Refreshed v1.5 Preview Screenshots**: Re-captured crisp screenshots showcasing the live Cache TTL countdown pill, expanded Turn-0 Startup Bloat Audit, and 1-click Session Handoff button.

## [1.5.0] - 2026-11-28

### Added
- **Turn-0 Startup Context Bloat Audit (`--audit` & Clickable UI Rows)**: Click `Skills Index`, `MCP Tool Catalog`, or `User Rules / GEMINI.md` in either the Context Monitor side panel or Dashboard `Context` tab (or run `--audit`) to expand per-item startup token rankings and pinpoint which skills, MCP servers, or rules consume fixed Turn-0 budget.
- **Live Prompt Cache TTL Countdown**: Displays a ticking countdown pill (`Cache 3m 42s` → amber `< 60s` → `TTL expired`) in both Context Monitor and Dashboard `Context` tab based on the last model turn and inferred model cache lifetime (`5m` default, `15m` when extended hits are observed).
- **One-Click Zero-LLM Session Handoff Brief (`Handoff` / `--handoff`)**: Extracts the original goal, recent requests, created/modified files, recent commands, errors (with automatic API key/token secret masking), and latest progress directly from local transcripts (`0` LLM calls, `0` tokens) so you can paste seamlessly into a fresh conversation when context fills up.
- **Sessions Role Filter & Auto Batch Folding**: Automatically collapses 3+ identical-prefix unparented batch/eval runs into expandable `Batch ×N` cards and adds `All | Main | Sub / Batch` filter pills in the Sessions tab.
- **One-Line Installers & Release ZIP**: Added `install.sh` (macOS/Linux) and `install.ps1` (Windows PowerShell) plus pre-packaged Release ZIPs for zero-clone installation.

### Performance
- **Zero-Dependency MCP Apps Frontend Bridge (`-95%` Bundle Size)**: Replaced heavy `@modelcontextprotocol/ext-apps` + `zod` iframe bundles (`304–317 KB × 3`) with a spec-compliant zero-dep `mcp/mcp-app-lite.mjs` client (`8.3 KB / 14.1 KB / 20.8 KB`), cutting Inline Card HTML to `23.6 KB` (`-92.6%`) and Context Monitor HTML to `34.8 KB` (`-89.5%`).
- **v5 10× Lossless Session Rollup Cache + Cold-Archive Skip-`statSync`**: Completed (>6h) sessions auto-compact into lossless `(date, hour, model)` & `(date, model, tool)` rollups (`transcript-cache-v5.json`, `-73.7%` vs v3), dropping cold 1,250-session scans to **`42 ms`** and rapid filter switches to **`0.46 ms`**, while frozen subagents (>24h) / >7d archives skip redundant `statSync` for `O(active)` scaling.
- **28 ms `statusLine` via 1 KB `live-status.json` Snapshot**: Validated via 2 `O(1)` `statSync` guards, slashing CLI `statusline.mjs` latency from `100.8 ms` → **`27.7 ms`**.
- **Incremental Byte-Offset Tail-Reads & IPC Payload Pruning**: Added `readAppendedCompleteLines` (`openSync`/`readSync`), `lightweight: true` stats mode (`8.7 KB` inline card payload), and `compactContextPayload()` (`-66%` Context Monitor IPC payload while keeping 100% of anomaly steps).

### Fixed
- **Zero-LLM `/context` PreInvocation Hook Reliability**: Worked around an upstream Antigravity runtime bug that silently dropped `PreInvocation` responses containing `systemMessage.metadata.user_markdown`, unwrapped `<USER_REQUEST>` slash-command envelopes, and added `O(1)` transcript tail fallback for structured slash chips — verified 0-LLM instant termination in real Antigravity chats.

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
