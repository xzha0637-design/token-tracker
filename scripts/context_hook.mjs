#!/usr/bin/env node
/**
 * PreInvocation Hook for Zero-Latency Local Commands:
 *   - `/context` | `/ctx` `[zh|en]` `[convPrefix]`  → instant Context Window breakdown
 *   - `/context audit` | `/ctx audit` `[zh|en]`     → instant Turn-0 Startup Bloat Audit
 *   - `/context handoff` | `/ctx handoff` `[zh|en]` `[convPrefix]` → 0-LLM Session Handoff Brief
 *   - `/token-usage` `[today|yesterday|7d|30d|all|YYYY-MM-DD]` `[zh|en]` → instant Token Usage report
 *   - `/codex` `[list|1..60|<idPrefix>|handoff <target>]` `[zh|en]` → 0-LLM Codex session list / handoff brief
 *     (`/codex resume ...` passes through to the LLM + `codex-handoff` skill for zero-copy continuation!)
 *
 * Fast-exits with `{}` without importing heavy modules on normal messages.
 * Any interactive-card request (`/context card`, `/token-usage card`, `ui`) or
 * natural-language follow-up passes through untouched so the agent renders the
 * interactive HTML/SVG MCP card or answers freely.
 *
 * NOTE: Intentionally omits `systemMessage.metadata.user_markdown` because
 * current Antigravity runtimes silently discard the entire hook response
 * (including `terminationBehavior: "terminate"`) when `systemMessage.metadata`
 * is populated due to an upstream protobuf reflection type mismatch.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function extractCommandText(rawInput) {
  let s = String(rawInput || '');
  // Unwrap Antigravity's XML prompt envelope (<USER_REQUEST>...</USER_REQUEST><ADDITIONAL_METADATA>...)
  const reqMatch = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i.exec(s);
  if (reqMatch) {
    s = reqMatch[1];
  } else {
    const metaIdx = s.search(/<ADDITIONAL_METADATA>/i);
    if (metaIdx !== -1) s = s.slice(0, metaIdx);
  }
  s = s.trim().replace(/\s+/g, ' ');
  // Normalize mention-style slash chips like `@[context]`, `@[/context]`, `@[/token-usage]`, `@[/codex]`
  s = s.replace(/^@\[\/?((?:token-tracker[:/])?(?:context|ctx|token-usage|codex(?:-handoff)?))\]/i, '/$1');
  return s;
}

function isUuidPrefix(arg) {
  // Require 4-36 hex/hyphen chars AND either >=8 chars or contains a digit/hyphen
  // so short English words (e.g. `card`, `cafe`, `ui`) pass through to the LLM.
  return /^[a-f0-9-]{4,36}$/.test(arg) && (arg.length >= 8 || /[0-9-]/.test(arg));
}

function parseInstantCommand(input) {
  // 1. `/context` | `/ctx` | `/token-tracker:context` [audit|handoff] [zh|en] [convPrefix]
  const ctxMatch =
    /^\/(?:(?:token-tracker[:/])?context|ctx)(?:\s+([a-z0-9-]+))?(?:\s+([a-z0-9-]+))?(?:\s+([a-z0-9-]+))?$/i.exec(
      input
    );
  if (ctxMatch) {
    const tokens = [ctxMatch[1], ctxMatch[2], ctxMatch[3]].filter(Boolean);
    let subMode = 'context'; // 'context' | 'audit' | 'handoff'
    let explicitLang = null;
    let explicitConvId = null;

    for (const rawArg of tokens) {
      const arg = rawArg.toLowerCase();
      if ((arg === 'audit' || arg === 'handoff' || arg === 'help') && subMode === 'context') {
        subMode = arg === 'help' ? 'context-help' : arg;
        continue;
      }
      if (arg === 'zh' || arg === 'en') {
        if (explicitLang) return null;
        explicitLang = arg;
        continue;
      }
      if (subMode !== 'audit' && isUuidPrefix(arg)) {
        if (explicitConvId) return null;
        explicitConvId = arg;
        continue;
      }
      // Any other token (e.g. `card`, `ui`, `help`, prose) falls through to the LLM + MCP card.
      return null;
    }

    return { kind: subMode, explicitLang, explicitConvId };
  }

  // 2. `/token-usage` | `/token-tracker:token-usage` [today|1d|yesterday|7d|30d|all|YYYY-MM-DD] [zh|en]
  const usageMatch =
    /^\/(?:token-tracker[:/])?token-usage(?:\s+([a-z0-9-]+))?(?:\s+([a-z0-9-]+))?$/i.exec(input);
  if (usageMatch) {
    const tokens = [usageMatch[1], usageMatch[2]].filter(Boolean);
    let range = null;
    let date = null;
    let explicitLang = null;

    for (const rawArg of tokens) {
      const arg = rawArg.toLowerCase();
      if (arg === 'zh' || arg === 'en') {
        if (explicitLang) return null;
        explicitLang = arg;
        continue;
      }
      if (['today', '1d', 'yesterday', '7d', '30d', 'all'].includes(arg)) {
        if (range || date) return null;
        range = arg;
        continue;
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(arg)) {
        if (range || date) return null;
        date = arg;
        continue;
      }
      // Any other token (e.g. `card`, `ui`, model queries, prose) passes through to the LLM.
      return null;
    }

    return { kind: 'token-usage', range: range || (date ? null : 'today'), date, explicitLang };
  }

  // 3. `/codex` | `/codex-handoff` | `/token-tracker:codex` [list|handoff] [1..60|<idPrefix>] [zh|en]
  // Note: `/codex resume ...` or natural language intentionally returns null to pass through to the LLM!
  const codexMatch =
    /^\/(?:token-tracker[:/])?codex(?:-handoff)?(?:\s+([a-z0-9:-]+))?(?:\s+([a-z0-9:-]+))?(?:\s+([a-z0-9:-]+))?$/i.exec(
      input
    );
  if (codexMatch) {
    const tokens = [codexMatch[1], codexMatch[2], codexMatch[3]].filter(Boolean);
    let subMode = null; // 'codex-list' | 'codex-handoff'
    let target = null;
    let explicitLang = null;

    for (const rawArg of tokens) {
      const arg = rawArg.toLowerCase();
      if (arg === 'zh' || arg === 'en') {
        if (explicitLang) return null;
        explicitLang = arg;
        continue;
      }
      if (arg === 'whoami') {
        if (subMode) return null;
        subMode = 'codex-whoami';
        continue;
      }
      if (subMode === 'codex-whoami' && /^[a-z0-9_-]{3,24}$/.test(arg)) {
        target = arg;
        continue;
      }
      if (arg === 'help') {
        if (subMode) return null;
        subMode = 'codex-help';
        continue;
      }
      if (arg === 'list') {
        if (subMode) return null;
        subMode = 'codex-list';
        continue;
      }
      if (arg === 'handoff') {
        if (subMode) return null;
        subMode = 'codex-handoff';
        continue;
      }
      if (/^\d{1,2}$/.test(arg) && parseInt(arg, 10) >= 1 && parseInt(arg, 10) <= 60) {
        if (target) return null;
        target = arg;
        if (!subMode) subMode = 'codex-handoff';
        continue;
      }
      const cleanId = arg.replace(/^codex:/, '');
      if (isUuidPrefix(cleanId)) {
        if (target) return null;
        target = cleanId;
        if (!subMode) subMode = 'codex-handoff';
        continue;
      }
      // Anything else (e.g. `resume`, natural-language continuation) passes through to the LLM!
      return null;
    }

    if (subMode === 'codex-list' && target) return null;
    return {
      kind: subMode || 'codex-list',
      codexTarget: target || '1',
      explicitLang,
    };
  }

  return null;
}

/**
 * Fallback for structured Slash Command chips whose `payload.lastUserInput`
 * omits the chip text. Reads ONLY the last 8 KB of `transcriptPath` (~0.05 ms)
 * to check if the latest step is a `USER_INPUT` matching one of our instant commands.
 */
function readLatestUserInputFromTranscript(transcriptPath) {
  if (!transcriptPath || typeof transcriptPath !== 'string') return '';
  let fd = null;
  try {
    const st = statSync(transcriptPath);
    if (!st.isFile() || st.size === 0) return '';
    const readLen = Math.min(st.size, 8192);
    const buf = Buffer.allocUnsafe(readLen);
    fd = openSync(transcriptPath, 'r');
    readSync(fd, buf, 0, readLen, st.size - readLen);
    const tail = buf.toString('utf8').trimEnd();
    const lastNl = tail.lastIndexOf('\n');
    const lastLine = lastNl === -1 ? tail : tail.slice(lastNl + 1);
    if (!/\/(?:(?:token-tracker[:/])?(?:context|token-usage|codex(?:-handoff)?)|ctx)\b/i.test(lastLine)) return '';
    const step = JSON.parse(lastLine);
    if (step && step.type === 'USER_INPUT' && typeof step.content === 'string') {
      return step.content;
    }
  } catch {
    return '';
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
  return '';
}

let raw = '';
try {
  raw = readFileSync(0, 'utf-8');
} catch {
  process.stdout.write('{}');
  process.exit(0);
}

if (!raw) {
  process.stdout.write('{}');
  process.exit(0);
}

let payload;
try {
  payload = JSON.parse(raw);
} catch {
  process.stdout.write('{}');
  process.exit(0);
}

let commandText = extractCommandText(payload.lastUserInput);
let parsed = parseInstantCommand(commandText);

// Fallback for structured Slash Command chips / skill-expanded inputs whose
// `payload.lastUserInput` format differs from the raw `<USER_REQUEST>` text.
// Skip disk I/O completely on ordinary prose messages (>40 chars with no slash/chip marker).
const rawUiStr = String(payload.lastUserInput || '').trim();
const mayBeStrippedChip =
  !rawUiStr ||
  rawUiStr.length <= 40 ||
  /\[Slash Command\]|\/(?:context|ctx|token-usage|codex)/i.test(rawUiStr);
if (!parsed && mayBeStrippedChip && payload.transcriptPath) {
  const transcriptUserContent = readLatestUserInputFromTranscript(payload.transcriptPath);
  if (transcriptUserContent) {
    commandText = extractCommandText(transcriptUserContent);
    parsed = parseInstantCommand(commandText);
  }
}

async function tryPeriodicCodexAutoSync(hookPayload) {
  const convId = String(hookPayload?.conversationId || '').trim();
  if (!convId) return null;
  const dataDir =
    process.env.TOKEN_TRACKER_DATA_DIR || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'token-tracker');
  let globalAutoSyncMins = 0;
  let savedLang = null;
  try {
    const prefs = JSON.parse(readFileSync(join(dataDir, 'ui-prefs.json'), 'utf8'));
    globalAutoSyncMins = Math.floor(Number(prefs?.codexAutoSyncMinutes) || 0);
    if (prefs?.lang === 'zh' || prefs?.lang === 'en') savedLang = prefs.lang;
  } catch {}

  // Collect ALL linked Codex sessions for this Antigravity conversation (supports N:M + per-chat override)
  const dueLinks = [];
  const seenCodexIds = new Set();
  const now = Date.now();
  try {
    const wm = JSON.parse(readFileSync(join(dataDir, 'codex-migrations.json'), 'utf8'));
    for (const link of Object.values(wm?.links || {})) {
      if (!link || link.agyConvId !== convId || !link.codexId) continue;
      const cid = String(link.codexId).toLowerCase();
      if (seenCodexIds.has(cid)) continue;
      seenCodexIds.add(cid);
      const effectiveMins = Number.isFinite(link.autoSyncMinutes) ? link.autoSyncMinutes : globalAutoSyncMins;
      if (!Number.isFinite(effectiveMins) || effectiveMins <= 0) continue;
      const lastCheckedAtMs = Number(link.lastCheckedAtMs || link.syncedAtMs || 0);
      if (now - lastCheckedAtMs >= effectiveMins * 60_000) {
        dueLinks.push({ codexId: cid, pairId: link.pairId || null, intervalMins: effectiveMins });
      }
    }
    // Backward compatibility with v1 byCodexId entries not yet in links
    if (globalAutoSyncMins > 0) {
      for (const [cidRaw, info] of Object.entries(wm?.byCodexId || {})) {
        const cid = cidRaw.toLowerCase();
        if (!info || info.antigravityConvId !== convId || seenCodexIds.has(cid)) continue;
        seenCodexIds.add(cid);
        const lastCheckedAtMs = Number(info.lastCheckedAtMs || info.syncedAtMs || 0);
        if (now - lastCheckedAtMs >= globalAutoSyncMins * 60_000) {
          dueLinks.push({ codexId: cid, pairId: info.pairId || null, intervalMins: globalAutoSyncMins });
        }
      }
    }
  } catch {
    return null;
  }
  if (dueLinks.length === 0) return null;

  try {
    const statsMod = await import('./token_stats.mjs');
    const lang = savedLang || hookPayload.locale || null;
    const zh = statsMod.resolveLang(lang) !== 'en';
    const chunks = [];
    let totalNewMsgs = 0;
    for (const item of dueLinks.slice(0, 4)) {
      const delta = await statsMod.getCodexSessionDelta(item.codexId, {
        agyConvId: convId,
        updateWatermark: true,
        lang,
      });
      statsMod.touchCodexSyncCheckedAt(item.codexId, now, convId);
      if (delta?.found && delta.hasDelta && delta.deltaPrompt) {
        totalNewMsgs += delta.newMessageCount || 0;
        chunks.push(delta.deltaPrompt);
      }
    }
    if (chunks.length === 0) return null;
    const cadenceLabel = dueLinks.length === 1 ? `${dueLinks[0].intervalMins}m` : `${dueLinks.map((d) => `${d.intervalMins}m`).join('/')}`;
    const banner = zh
      ? `> **[Token Tracker 定期增量同步 · 仅了解上下文]** 检测到关联的 ${chunks.length} 个 Codex 会话（周期 ${cadenceLabel}）共新增 ${totalNewMsgs} 条对话，已自动同步到你的背景上下文中。**请仅用于了解最新进展，不要针对以下同步内容擅自修改文件或执行额外任务**，请继续专注响应用户当前的消息。\n\n`
      : `> **[Token Tracker Periodic Auto-Sync · Context Only]** Detected ${totalNewMsgs} new message(s) across ${chunks.length} linked Codex session(s) (cadence: ${cadenceLabel}). **Use this strictly as background context — do NOT modify files or execute extra work for it**; focus on answering the user's current prompt.\n\n`;
    return banner + chunks.join('\n\n---\n\n');
  } catch {
    return null;
  }
}

if (!parsed) {
  if (payload.conversationId) {
    try {
      const dataDir = getPluginDataDir();
      mkdirSync(dataDir, { recursive: true });
      const hookCwd = String(
        payload.cwd ||
          payload.workspacePath ||
          (Array.isArray(payload.workspacePaths) ? payload.workspacePaths[0] : '') ||
          process.cwd() ||
          ''
      ).trim();
      writeFileSync(
        join(dataDir, 'active-conversation.json'),
        JSON.stringify({
          conversationId: String(payload.conversationId).trim(),
          cwd: hookCwd,
          tsMs: Date.now(),
        }),
        'utf8'
      );
    } catch {}
  }
  if (payload.invocationNum && payload.invocationNum > 1) {
    process.stdout.write('{}');
    process.exit(0);
  }
  // Flush any queued Antigravity conversation renames (`[Codex #N]`) from MCP tool calls
  if (process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) {
    try {
      const wmPath = join(getPluginDataDir(), 'codex-migrations.json');
      if (existsSync(wmPath)) {
        const wm = JSON.parse(readFileSync(wmPath, 'utf8'));
        if (Array.isArray(wm?.pendingAgyRenames) && wm.pendingAgyRenames.length > 0) {
          const statsMod = await import('./token_stats.mjs');
          await statsMod.flushPendingAntigravityRenames();
        }
      }
    } catch {}
  }
  const autoSyncCtx = await tryPeriodicCodexAutoSync(payload);
  if (autoSyncCtx) {
    process.stdout.write(
      JSON.stringify({
        injectSteps: [
          {
            systemMessage: {
              systemMessage: autoSyncCtx,
            },
          },
        ],
      })
    );
  } else {
    process.stdout.write('{}');
  }
  process.exit(0);
}

// Keep invocationNum > 1 passthrough for normal slash commands, but ALWAYS intercept `codex-whoami`
// (it carries a single-use nonce and must never leak to the LLM on multi-turn chats).
if (parsed.kind !== 'codex-whoami' && payload.invocationNum && payload.invocationNum > 1) {
  process.stdout.write('{}');
  process.exit(0);
}

function resolveFastHookLang(explicitLang, locale) {
  let raw = explicitLang;
  if (!raw) {
    try {
      const p = join(getPluginDataDir(), 'ui-prefs.json');
      if (existsSync(p)) {
        const prefs = JSON.parse(readFileSync(p, 'utf8'));
        if (prefs?.lang === 'zh' || prefs?.lang === 'en') raw = prefs.lang;
      }
    } catch {}
  }
  if (!raw) raw = locale || process.env.TOKEN_TRACKER_LANG || process.env.LC_ALL || process.env.LANG || 'en';
  return String(raw).toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function tryReadContextHookCache(targetConvId, resolvedLang) {
  if (!targetConvId || targetConvId.length < 16) return null;
  try {
    const cachePath = join(getPluginDataDir(), 'context-hook-cache.json');
    if (!existsSync(cachePath)) return null;
    const snap = JSON.parse(readFileSync(cachePath, 'utf8'));
    if (!snap || snap.v !== 1 || snap.convId !== targetConvId || snap.lang !== resolvedLang || !snap.checkPath || !snap.markdown) {
      return null;
    }
    const st = statSync(snap.checkPath);
    if (Math.floor(st.mtimeMs) !== snap.mtimeMs || st.size !== snap.size) return null;
    return snap.markdown;
  } catch {
    return null;
  }
}

function writeContextHookCache(convId, resolvedLang, ctx, markdown) {
  if (!convId || !ctx?.found || !markdown) return;
  try {
    const candidates = [
      join(homedir(), '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs', 'transcript_full.jsonl'),
      join(homedir(), '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl'),
    ];
    let checkPath = '';
    let st = null;
    for (const p of candidates) {
      try {
        st = statSync(p);
        checkPath = p;
        break;
      } catch {}
    }
    if (!checkPath || !st) return;
    const dir = getPluginDataDir();
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'context-hook-cache.json'),
      JSON.stringify({
        v: 1,
        convId,
        lang: resolvedLang,
        checkPath,
        mtimeMs: Math.floor(st.mtimeMs),
        size: st.size,
        markdown,
      }),
      'utf8'
    );
  } catch {}
}

try {
  // Zero-import fast path for `/context` (~32ms vs ~82ms when transcript unchanged)
  if (parsed.kind === 'context') {
    const targetConvId = parsed.explicitConvId || payload.conversationId || null;
    const fastLang = resolveFastHookLang(parsed.explicitLang, payload.locale);
    const cachedMd = tryReadContextHookCache(targetConvId, fastLang);
    if (cachedMd) {
      process.stdout.write(
        JSON.stringify({
          terminationBehavior: 'terminate',
          injectSteps: [{ systemMessage: { systemMessage: cachedMd } }],
        })
      );
      process.exit(0);
    }
  }

  const statsMod = await import('./token_stats.mjs');
  const lang = parsed.explicitLang || statsMod.getSavedLangPreference() || payload.locale || null;
  let markdown = '';

  if (parsed.kind === 'context') {
    const targetConvId = parsed.explicitConvId || payload.conversationId || null;
    const ctx = await statsMod.analyzeConversationContext(targetConvId, {
      skipRecentList: true,
      strictMatch: Boolean(targetConvId),
      transcriptPath: parsed.explicitConvId ? null : payload.transcriptPath || null,
      workspacePaths: payload.workspacePaths || null,
    });
    markdown = statsMod.renderInstantContextCard(ctx, lang);
    const resolvedLang = statsMod.resolveLang(lang);
    writeContextHookCache(ctx?.conversationId || targetConvId, resolvedLang, ctx, markdown);
  } else if (parsed.kind === 'audit') {
    const ws =
      Array.isArray(payload.workspacePaths) && payload.workspacePaths.length > 0
        ? String(payload.workspacePaths[0] || '')
        : '';
    const audit = statsMod.auditStaticContext(ws);
    markdown = statsMod.renderStaticAuditMarkdown(audit, lang);
  } else if (parsed.kind === 'handoff') {
    const targetConvId = parsed.explicitConvId || payload.conversationId || null;
    const brief = await statsMod.generateSessionHandoffBrief(targetConvId, lang);
    const resolvedLang = statsMod.resolveLang(lang);
    const header =
      resolvedLang === 'en'
        ? '> **Zero-LLM Session Handoff Brief** — Copy the block below into a fresh conversation (API keys & tokens auto-masked):\n\n'
        : '> **0-LLM 会话交接包** — 复制以下内容粘贴到新对话即可无缝接力（敏感凭据已自动脱敏）：\n\n';
    markdown = brief.found ? header + brief.markdown : brief.markdown;
  } else if (parsed.kind === 'token-usage') {
    let days = null;
    let date = parsed.date || null;
    if (!date && parsed.range === 'yesterday') {
      date = statsMod.shiftDateKey(statsMod.getLocalTodayKey(), -1);
    } else if (!date) {
      if (parsed.range === 'today' || parsed.range === '1d') days = 1;
      else if (parsed.range === '7d') days = 7;
      else if (parsed.range === '30d') days = 30;
      else if (parsed.range === 'all') days = null;
    }
    const stats = await statsMod.collectTokenStats({
      days,
      date,
      lightweight: true,
      topConversationsLimit: 5,
    });
    const resolvedLang = statsMod.resolveLang(lang);
    const tip =
      resolvedLang === 'en'
        ? '\n\n> ⚡ *0-LLM instant report. Type `/token-usage card` for the interactive chart card, or open **Token Tracker** in the left sidebar.*'
        : '\n\n> ⚡ *0-LLM 瞬出统计。输入 `/token-usage card` 渲染交互图表卡片，或在左侧栏打开 **Token Tracker** 全屏面板。*';
    markdown = statsMod.renderMarkdownReport(stats, lang) + tip;
  } else if (parsed.kind === 'codex-whoami') {
    const convId = String(payload.conversationId || '').trim();
    const nonce = parsed.codexTarget || '';
    const dataDir =
      process.env.TOKEN_TRACKER_DATA_DIR || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'token-tracker');
    try {
      mkdirSync(dataDir, { recursive: true });
      writeFileSync(
        join(dataDir, 'last-whoami.json'),
        JSON.stringify({ conversationId: convId, nonce, tsMs: Date.now() }),
        'utf8'
      );
    } catch {}
    const zh = statsMod.resolveLang(lang) !== 'en';
    markdown = convId
      ? zh
        ? `✓ 已识别当前对话窗口（\`${convId.slice(0, 8)}\`），右侧 Codex 面板已自动锁定。`
        : `✓ Detected current conversation (\`${convId.slice(0, 8)}\`); Codex side pane is now locked to this chat.`
      : zh
        ? '⚠️ 当前环境未提供对话 ID。'
        : '⚠️ Conversation ID unavailable in this turn.';
  } else if (parsed.kind === 'codex-list') {
    const sessions = await statsMod.listCodexSessions({ limit: 10 });
    markdown = statsMod.renderCodexSessionListMarkdown(sessions, lang);
  } else if (parsed.kind === 'context-help') {
    const zh = statsMod.resolveLang(lang) !== 'en';
    markdown = zh
      ? `### ⚡ \`/context\` 0-LLM 速查表\n- \`/context\` / \`/ctx\` — 当前对话上下文窗口 10 维占用与压缩预警\n- \`/context audit\` — Turn-0 静态上下文（Skills / MCP / Rules）体检\n- \`/context handoff\` — 生成脱敏交接包（0 Token）\n- \`/context card\` — 渲染交互式 Context Monitor 卡片（走模型）\n- \`/token-usage [today|7d|30d|all]\` — 瞬出 Token 账单\n- \`/codex help\` — Codex / Claude Code 双向协同命令速查`
      : `### ⚡ \`/context\` 0-LLM Cheat Sheet\n- \`/context\` / \`/ctx\` — 10-category Context Window breakdown & compaction gauge\n- \`/context audit\` — Turn-0 static bloat audit (Skills / MCP / Rules)\n- \`/context handoff\` — Generate redacted Handoff brief (0 tokens)\n- \`/context card\` — Render interactive Context Monitor card (via LLM)\n- \`/token-usage [today|7d|30d|all]\` — Instant Token Usage report\n- \`/codex help\` — Codex / Claude Code collaboration command guide`;
  } else if (parsed.kind === 'codex-help') {
    const zh = statsMod.resolveLang(lang) !== 'en';
    markdown = zh
      ? `### ⚡ \`/codex\` 协同速查表\n**0-LLM 瞬出命令（不消耗 Token）：**\n- \`/codex\` / \`/codex list\` — 列出本地 OpenAI Codex 会话\n- \`/codex 1\` 或 \`/codex <id前缀>\` — 导出该 Codex 会话的脱敏交接包\n\n**走模型协同命令：**\n- 直接说「跟 Codex 协同工作…」 — 自动按工作流派单给本机 Codex 并审查\n- \`/codex resume 1\` — 让 Antigravity 免复制直接接手该 Codex 任务\n- \`/codex ui\` / \`/codex migrate\` — 打开 Codex 迁移与协同工作台`
      : `### ⚡ \`/codex\` Collaboration Cheat Sheet\n**0-LLM Instant Commands (zero tokens):**\n- \`/codex\` / \`/codex list\` — List local OpenAI Codex sessions\n- \`/codex 1\` or \`/codex <idPrefix>\` — Generate redacted handoff brief\n\n**LLM-Orchestrated Commands:**\n- Say "collaborate with Codex..." — Auto-delegates & reviews via MCP workflow\n- \`/codex resume 1\` — Have Antigravity continue that Codex thread directly\n- \`/codex ui\` / \`/codex migrate\` — Open Codex Migration & Command Workbench`;
  } else if (parsed.kind === 'codex-handoff') {
    const brief = await statsMod.generateCodexHandoffBrief(parsed.codexTarget || '1', lang);
    const resolvedLang = statsMod.resolveLang(lang);
    const header =
      resolvedLang === 'en'
        ? '> **0-LLM Codex → Antigravity Handoff Brief** — Copy below, or type `/codex resume ' +
          (parsed.codexTarget || '1') +
          '` to let Antigravity continue directly without copy-paste:\n\n'
        : '> **0-LLM Codex → Antigravity 交接包** — 可直接复制下方内容，或输入 `/codex resume ' +
          (parsed.codexTarget || '1') +
          '` 让 Antigravity 免复制直接接手继续做：\n\n';
    markdown = brief.found ? header + brief.markdown : brief.markdown;
  }

  if (!markdown) {
    process.stdout.write('{}');
    process.exit(0);
  }

  // Omit `metadata.user_markdown` to avoid Antigravity's upstream protobuf
  // reflection crash that silently drops the entire PreInvocation response.
  process.stdout.write(
    JSON.stringify({
      injectSteps: [
        {
          systemMessage: {
            systemMessage: markdown,
          },
        },
      ],
      terminationBehavior: 'terminate',
    })
  );
} catch (err) {
  // Never break a turn if local transcript parsing hits an unexpected error;
  // persist a lightweight diagnostic breadcrumb and fall back cleanly to the LLM.
  try {
    const dataDir =
      process.env.TOKEN_TRACKER_DATA_DIR || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'token-tracker');
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(
      join(dataDir, 'hook-last-error.log'),
      `[${new Date().toISOString()}] ${String(err?.stack || err?.message || err).slice(0, 1500)}\n`,
      'utf8'
    );
  } catch {}
  process.stdout.write('{}');
  process.exit(0);
}
