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
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';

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
      if ((arg === 'audit' || arg === 'handoff') && subMode === 'context') {
        subMode = arg;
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

// Fast-exit on multi-step tool loop continuations (`invocationNum` is 0-indexed
// in Antigravity Desktop and may be 1-indexed in CLI; instant slash commands
// always terminate on their very first invocation).
if (payload.invocationNum && payload.invocationNum > 1) {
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

if (!parsed) {
  process.stdout.write('{}');
  process.exit(0);
}

const lang = parsed.explicitLang || payload.locale || null;

try {
  const statsMod = await import('./token_stats.mjs');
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
  } else if (parsed.kind === 'codex-list') {
    const sessions = await statsMod.listCodexSessions({ limit: 10 });
    markdown = statsMod.renderCodexSessionListMarkdown(sessions, lang);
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
} catch {
  // Never break a turn if local transcript parsing hits an unexpected error;
  // fall back cleanly to the LLM + interactive MCP card.
  process.stdout.write('{}');
  process.exit(0);
}
