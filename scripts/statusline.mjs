#!/usr/bin/env node
/**
 * Antigravity CLI (`agy`) Native `statusLine` Script.
 *
 * Configure in ~/.gemini/antigravity-cli/settings.json:
 *   "statusLine": {
 *     "type": "command",
 *     "command": "node ~/.gemini/config/plugins/token-tracker/scripts/statusline.mjs --style pill"
 *   }
 *
 * Zero-import fast path (~20 ms): reads & validates <1 KB `${PLUGIN_DATA}/live-status.json`
 * with 2 O(1) statSync guards and renders directly without importing token_stats.mjs (179 KB).
 * Dynamically imports `./token_stats.mjs` ONLY on snapshot miss / staleness.
 *
 * Supports optional JSON payload on stdin (conversationId / transcriptPath / locale),
 * and CLI flags: --style pill|bar|compact, --lang zh|en, --no-color, --json.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const args = process.argv.slice(2);
let style = 'pill';
let lang = null;
let noColor = Boolean(process.env.NO_COLOR);
let jsonOut = false;
let convId = null;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--style' && args[i + 1]) style = args[++i];
  else if (a === '--lang' && args[i + 1]) lang = args[++i];
  else if (a === '--conv' && args[i + 1]) convId = args[++i];
  else if (a === '--no-color') noColor = true;
  else if (a === '--json') jsonOut = true;
}

let stdinPayload = null;
if (!process.stdin.isTTY) {
  try {
    const raw = readFileSync(0, 'utf-8').trim();
    if (raw.startsWith('{')) stdinPayload = JSON.parse(raw);
  } catch {}
}

const targetConv = convId || stdinPayload?.conversationId || stdinPayload?.session_id || null;
const transcriptPath = stdinPayload?.transcriptPath || stdinPayload?.transcript_path || null;
const resolvedLangOpt = lang || stdinPayload?.locale || null;

function getLocalTodayKeyFast() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getPluginDataDirFast() {
  return (
    process.env.TOKEN_TRACKER_DATA_DIR ||
    process.env.PLUGIN_DATA ||
    process.env.ANTIGRAVITY_PLUGIN_DATA_DIR ||
    join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'token-tracker')
  );
}

function resolveLangFast(explicitLang = null) {
  const raw =
    explicitLang ||
    process.env.TOKEN_TRACKER_LANG ||
    process.env.LC_ALL ||
    process.env.LANG ||
    Intl.DateTimeFormat().resolvedOptions().locale ||
    'en';
  return String(raw).toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function fmtShortFast(n) {
  const v = Number(n) || 0;
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return String(Math.round(v));
}

function renderStatusLineFast(ctx, todayStats, options = {}) {
  const stStyle = options.style || 'pill';
  const color = options.color !== false;
  const resolvedLang = resolveLangFast(options.lang);

  const RST = color ? '\x1b[0m' : '';
  const BOLD = color ? '\x1b[1m' : '';
  const DIM = color ? '\x1b[38;2;148;163;184m' : '';
  const BLUE = color ? '\x1b[38;2;59;130;246m' : '';
  const GREEN = color ? '\x1b[38;2;16;185;129m' : '';
  const AMBER = color ? '\x1b[38;2;245;158;11m' : '';
  const RED = color ? '\x1b[38;2;239;68;68m' : '';
  const CYAN = color ? '\x1b[38;2;6;182;212m' : '';

  const t = todayStats?.totals || { totalTokens: 0, estCostUsd: 0, cacheHitRate: 0 };
  const todayUsd = `$${(t.estCostUsd || 0).toFixed(2)}`;
  const todayTok = fmtShortFast(t.totalTokens || 0);

  if (!ctx || !ctx.found) {
    const lbl = resolvedLang === 'en' ? 'Today' : '今日';
    return `${BLUE}${BOLD}Token Tracker${RST} ${DIM}|${RST} ${lbl} ${BOLD}${todayTok}${RST} ${DIM}(${todayUsd})${RST}`;
  }

  const c = ctx.context;
  const pctNum = (c.usedRatio || 0) * 100;
  const pctStr = `${pctNum.toFixed(0)}%`;
  const sevCol = pctNum >= 85 ? RED : pctNum >= 70 ? AMBER : GREEN;
  const barLen = 10;
  const filled = Math.max(0, Math.min(barLen, Math.round((c.usedRatio || 0) * barLen)));
  const bar = `${sevCol}${'█'.repeat(filled)}${DIM}${'░'.repeat(barLen - filled)}${RST}`;
  const modelShort = (ctx.modelDisplayName || ctx.model || 'Model')
    .replace(/^Gemini 4\s+/i, '')
    .replace(/^Claude\s+/i, '');
  const remShort = fmtShortFast(c.remainingToCompact);
  const hitStr = `${((c.latestCacheHitRate || 0) * 100).toFixed(0)}%`;

  if (stStyle === 'compact') {
    const leftLbl = resolvedLang === 'en' ? 'left' : '剩';
    const hitLbl = resolvedLang === 'en' ? 'hit' : '命中';
    return `${sevCol}${BOLD}${pctStr}${RST} ${DIM}(${remShort} ${leftLbl})${RST} · ${CYAN}${hitLbl} ${hitStr}${RST} · ${BOLD}${todayTok}${RST} ${DIM}${todayUsd}${RST}`;
  }
  if (stStyle === 'bar') {
    const todayLbl = resolvedLang === 'en' ? 'Today' : '今日';
    const hitLbl = resolvedLang === 'en' ? 'Cache' : '缓存';
    return `Ctx [${bar}] ${BOLD}${fmtShortFast(c.currentTokens)}${RST}/${fmtShortFast(c.effectiveLimit)} (${sevCol}${pctStr}${RST}) ${DIM}|${RST} ${hitLbl} ${CYAN}${hitStr}${RST} ${DIM}|${RST} ${todayLbl} ${BOLD}${todayTok}${RST} ${DIM}${todayUsd}${RST}`;
  }
  const leftLbl = resolvedLang === 'en' ? 'left' : '剩';
  const hitLbl = resolvedLang === 'en' ? 'Cache' : '缓存';
  const todayLbl = resolvedLang === 'en' ? 'Today' : '今日';
  return `${BLUE}${BOLD}${modelShort}${RST}  [${bar}] ${sevCol}${BOLD}${pctStr}${RST} ${DIM}(${remShort} ${leftLbl})${RST}  ${DIM}${hitLbl}${RST} ${CYAN}${hitStr}${RST}  ${DIM}${todayLbl}${RST} ${BOLD}${todayTok}${RST} ${DIM}(${todayUsd})${RST}`;
}

function tryReadLiveStatusFast() {
  try {
    const p = join(getPluginDataDirFast(), 'live-status.json');
    if (!existsSync(p)) return null;
    const snap = JSON.parse(readFileSync(p, 'utf-8'));
    const today = getLocalTodayKeyFast();
    if (!snap || snap.v !== 1 || snap.today !== today || !snap.todayTotals || !snap.latestConv) {
      return null;
    }
    const lc = snap.latestConv;
    if (targetConv && lc.conversationId !== targetConv && !lc.conversationId.startsWith(targetConv)) {
      return null;
    }
    if (transcriptPath && dirname(transcriptPath) !== dirname(lc.checkPath)) {
      return null;
    }
    // Guard 1: primary brain dir mtime (detects brand-new conversations)
    let curBrainMtime = 0;
    try {
      curBrainMtime = Math.floor(statSync(join(homedir(), '.gemini', 'antigravity', 'brain')).mtimeMs);
    } catch {}
    if (curBrainMtime !== snap.brainDirMtimeMs) return null;

    // Guard 2: active transcript mtime + byte size (detects any new step)
    const st = statSync(lc.checkPath);
    if (Math.floor(st.mtimeMs) !== lc.mtimeMs || st.size !== lc.size) return null;

    // Guard 3: expire todayTotals after 20s in case another concurrent chat updated
    if (Date.now() - (snap.todayWrittenAt || snap.writtenAt || 0) > 20_000) return null;

    return {
      ctx: {
        found: true,
        conversationId: lc.conversationId,
        model: lc.model,
        modelDisplayName: lc.modelDisplayName,
        context: lc.context,
      },
      todayStats: {
        today,
        totals: snap.todayTotals,
      },
    };
  } catch {
    return null;
  }
}

let result = tryReadLiveStatusFast();
if (!result) {
  const { collectStatusLineData } = await import('./token_stats.mjs');
  result = await collectStatusLineData({
    convId: targetConv,
    transcriptPath,
  });
}

const { ctx, todayStats } = result;

if (jsonOut) {
  process.stdout.write(
    JSON.stringify({
      context: ctx.found ? ctx.context : null,
      model: ctx.found ? ctx.modelDisplayName : null,
      today: todayStats.totals,
    }) + '\n'
  );
} else {
  process.stdout.write(
    renderStatusLineFast(ctx, todayStats, {
      style,
      color: !noColor,
      lang: resolvedLangOpt,
    }) + '\n'
  );
}
