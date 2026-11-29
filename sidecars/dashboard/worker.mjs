/**
 * Token Tracker Native Sidecar — Backend Worker Thread.
 *
 * Executed inside a `node:worker_threads` isolate supervised by `main.mjs`.
 * When plugin files are updated on disk, `main.mjs` cleanly terminates and
 * respawns this worker while keeping the host `SidecarApp` port connected.
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parentPort } from 'node:worker_threads';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = join(__dirname, '..', '..');
const STATS_SCRIPT_PATH = join(PLUGIN_ROOT, 'scripts', 'token_stats.mjs');
const CODEX_RUNNER_PATH = join(PLUGIN_ROOT, 'scripts', 'codex_runner.mjs');
const PLUGIN_JSON_PATH = join(PLUGIN_ROOT, 'plugin.json');

function readPluginVersion() {
  try {
    return JSON.parse(readFileSync(PLUGIN_JSON_PATH, 'utf8')).version || '2.7.0';
  } catch {
    return '2.7.0';
  }
}

const SERVER_VERSION = readPluginVersion();

const MODULE_MTIME_CHECK_TTL_MS = 2000;
let cachedStatsMod = null;
let cachedStatsMtime = 0;
let cachedStatsCheckedAt = 0;
let cachedRunnerMod = null;
let cachedRunnerMtime = 0;
let cachedRunnerCheckedAt = 0;

async function getStatsModule() {
  const now = Date.now();
  if (cachedStatsMod && now - cachedStatsCheckedAt < MODULE_MTIME_CHECK_TTL_MS) {
    return cachedStatsMod;
  }
  cachedStatsCheckedAt = now;
  try {
    const mtime = statSync(STATS_SCRIPT_PATH).mtimeMs;
    if (!cachedStatsMod || mtime !== cachedStatsMtime) {
      cachedStatsMod = await import(`${pathToFileURL(STATS_SCRIPT_PATH).href}?v=${mtime}`);
      cachedStatsMtime = mtime;
    }
  } catch {
    if (!cachedStatsMod) {
      cachedStatsMod = await import(pathToFileURL(STATS_SCRIPT_PATH).href);
    }
  }
  return cachedStatsMod;
}

async function getCodexRunnerModule() {
  const now = Date.now();
  if (cachedRunnerMod && now - cachedRunnerCheckedAt < MODULE_MTIME_CHECK_TTL_MS) {
    return cachedRunnerMod;
  }
  cachedRunnerCheckedAt = now;
  try {
    const mtime = statSync(CODEX_RUNNER_PATH).mtimeMs;
    if (!cachedRunnerMod || mtime !== cachedRunnerMtime) {
      cachedRunnerMod = await import(`${pathToFileURL(CODEX_RUNNER_PATH).href}?v=${mtime}`);
      cachedRunnerMtime = mtime;
    }
  } catch {
    if (!cachedRunnerMod) {
      cachedRunnerMod = await import(pathToFileURL(CODEX_RUNNER_PATH).href);
    }
  }
  return cachedRunnerMod;
}

function parseQueryOptions(data = {}, statsMod = null) {
  const range = String(data.range || 'today').toLowerCase();
  let date =
    typeof data.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.date)
      ? data.date
      : null;
  const model =
    typeof data.model === 'string' && data.model.trim() ? data.model.trim() : null;
  const workspace =
    typeof data.workspace === 'string' && data.workspace.trim()
      ? data.workspace.trim()
      : null;
  const source =
    typeof data.source === 'string' && data.source.trim()
      ? data.source.trim().toLowerCase()
      : null;
  const search =
    typeof data.search === 'string' && data.search.trim() ? data.search.trim() : null;

  let days = null;
  if (!date && range === 'yesterday' && statsMod?.getLocalTodayKey && statsMod?.shiftDateKey) {
    date = statsMod.shiftDateKey(statsMod.getLocalTodayKey(), -1);
  }
  if (!date) {
    if (range === 'today' || range === '1d') days = 1;
    else if (range === '7d') days = 7;
    else if (range === '30d') days = 30;
    else if (range === 'all') days = null;
    else {
      const parsed = parseInt(range, 10);
      if (Number.isFinite(parsed) && parsed > 0) days = parsed;
    }
  }
  return { days, date, model, workspace, source, search, topConversationsLimit: 30 };
}

function compactStatsPayload(stats, { lightweight = false } = {}) {
  if (!stats) return stats;
  if (lightweight) {
    return {
      generatedAt: stats.generatedAt,
      today: stats.today,
      timezone: stats.timezone,
      tzOffset: stats.tzOffset,
      filter: stats.filter,
      scannedFiles: stats.scannedFiles,
      etag: stats.etag,
      totals: stats.totals,
      rolling5h: stats.rolling5h,
      byModel: (stats.byModel || []).slice(0, 25),
      byDay: (stats.byDay || []).slice(0, 30),
      hourly: stats.hourly || [],
      topConversations: (stats.topConversations || []).slice(0, 5),
      serverVersion: SERVER_VERSION,
    };
  }
  return {
    ...stats,
    byModel: (stats.byModel || []).slice(0, 25),
    byTool: (stats.byTool || []).slice(0, 40),
    byWorkspace: (stats.byWorkspace || []).slice(0, 30),
    topConversations: (stats.topConversations || []).slice(0, 30),
    recentConversations: (stats.recentConversations || []).slice(0, 30),
    serverVersion: SERVER_VERSION,
  };
}

function compactContextPayload(ctx, maxSteps = 150) {
  if (!ctx || !ctx.found) return ctx || { found: false };
  const steps = Array.isArray(ctx.steps) ? ctx.steps : [];
  const slice = steps.length > maxSteps ? steps.slice(-maxSteps) : steps;
  // Strip empty optional arrays/strings per step to cut JSON transfer & parse cost ~35%
  const trimmedSteps = slice.map((st) => {
    const out = { ...st };
    if (Array.isArray(out.tools) && out.tools.length === 0) delete out.tools;
    if (Array.isArray(out.anomalies) && out.anomalies.length === 0) delete out.anomalies;
    if (!out.note) delete out.note;
    return out;
  });
  return { ...ctx, steps: trimmedSteps, serverVersion: SERVER_VERSION };
}

function hasDirectConversationService() {
  return Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN);
}

// Short-TTL multi-endpoint LRU response caches (makes tab/range switching instant ~0.02ms)
const STATS_LRU_MAX = 8;
const STATS_LRU_TTL_MS = 2500;
const statsLruCache = new Map(); // key -> { ts, body }
const CONTEXT_LRU_MAX = 4;
const CONTEXT_LRU_TTL_MS = 1500;
const contextLruCache = new Map();
const CODEX_LRU_MAX = 4;
const CODEX_LRU_TTL_MS = 1500;
const codexLruCache = new Map();
const codexDetailLruCache = new Map();
const CODEX_DETAIL_LRU_TTL_MS = 4000;
const CODEX_DETAIL_LRU_MAX = 16;

function invalidateStatsLru() {
  statsLruCache.clear();
}

function invalidateCodexLru() {
  codexLruCache.clear();
  codexDetailLruCache.clear();
}

function lruGet(map, key, ttlMs) {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > ttlMs) {
    map.delete(key);
    return null;
  }
  map.delete(key);
  map.set(key, hit);
  return hit.body;
}

function lruSet(map, key, body, maxEntries) {
  map.delete(key);
  map.set(key, { ts: Date.now(), body });
  if (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
}

function statsLruKey(opts) {
  return [
    process.env.HOME || '',
    opts.days ?? 'all',
    opts.date || '',
    opts.model || '',
    opts.workspace || '',
    opts.source || '',
    opts.search || '',
    opts.lightweight ? '1' : '0',
  ].join('|');
}

function getStatsLru(key) {
  return lruGet(statsLruCache, key, STATS_LRU_TTL_MS);
}

function setStatsLru(key, body) {
  lruSet(statsLruCache, key, body, STATS_LRU_MAX);
}

/**
 * Pure API router usable both inside the worker thread and in unit tests.
 */
export async function handleApiRequest(pathname, method, data = {}) {
  const cleanPath = String(pathname || '').split('?')[0];

  if (cleanPath === '/api/health') {
    return {
      status: 200,
      body: {
        ok: true,
        mode: 'sidecar',
        serverVersion: SERVER_VERSION,
        canDirectMigrate: hasDirectConversationService(),
      },
    };
  }

  if (cleanPath === '/api/stats') {
    const statsMod = await getStatsModule();
    const opts = parseQueryOptions(data, statsMod);
    const forceRescan = data.forceRescan === '1' || data.forceRescan === 'true' || data.forceRescan === true;
    if (forceRescan) {
      opts.forceRescan = true;
      invalidateStatsLru();
    }
    if (data.lightweight === '1' || data.lightweight === true) {
      opts.lightweight = true;
    }
    const cacheKey = statsLruKey(opts);
    if (!forceRescan) {
      const cached = getStatsLru(cacheKey);
      if (cached) {
        if (data.etag && data.etag === cached.etag) {
          return { status: 200, body: { unchanged: true, etag: cached.etag } };
        }
        return { status: 200, body: cached };
      }
    }
    const stats = await statsMod.collectTokenStats(opts);
    const payload = compactStatsPayload(stats, { lightweight: Boolean(opts.lightweight) });
    setStatsLru(cacheKey, payload);
    if (data.etag && data.etag === stats.etag) {
      return { status: 200, body: { unchanged: true, etag: stats.etag } };
    }
    return { status: 200, body: payload };
  }

  if (cleanPath === '/api/context') {
    const ctxKey = `${process.env.HOME || ''}|${data.conversationId || ''}|${data.compact ? '1' : '0'}`;
    const cachedCtx = lruGet(contextLruCache, ctxKey, CONTEXT_LRU_TTL_MS);
    if (cachedCtx) {
      if (data.etag && data.etag === cachedCtx.etag) {
        return { status: 200, body: { unchanged: true, etag: cachedCtx.etag } };
      }
      return { status: 200, body: cachedCtx };
    }
    const statsMod = await getStatsModule();
    const ctx = await statsMod.analyzeConversationContext(data.conversationId || null, {
      etag: data.etag || null,
    });
    if (ctx.unchanged) {
      return { status: 200, body: ctx };
    }
    const payload = compactContextPayload(ctx, data.compact ? 110 : 150);
    lruSet(contextLruCache, ctxKey, payload, CONTEXT_LRU_MAX);
    return { status: 200, body: payload };
  }

  if (cleanPath === '/api/codex/sessions') {
    const cxKey = [
      process.env.HOME || '',
      data.days ?? '',
      data.search || '',
      data.workspace || '',
      data.minTurns ?? '',
      data.includeTmp ? '1' : '0',
      data.conversationId || '',
    ].join('|');
    const cachedCx = lruGet(codexLruCache, cxKey, CODEX_LRU_TTL_MS);
    if (cachedCx) {
      return { status: 200, body: cachedCx };
    }
    const [statsMod, runnerMod] = await Promise.all([getStatsModule(), getCodexRunnerModule()]);
    await statsMod.flushPendingAntigravityRenames?.().catch(() => {});
    const daysNum = data.days !== undefined && data.days !== '' ? Number(data.days) : null;
    const minTurnsNum = data.minTurns !== undefined && data.minTurns !== '' ? Number(data.minTurns) : 0;
    const res = await statsMod.listCodexSessionsRich({
      days: Number.isFinite(daysNum) && daysNum > 0 ? daysNum : null,
      search: data.search || '',
      workspace: data.workspace || '',
      minTurns: Number.isFinite(minTurnsNum) && minTurnsNum > 0 ? minTurnsNum : 0,
      includeTmp: data.includeTmp === '1' || data.includeTmp === true,
    });
    res.codexCli = await runnerMod.detectCodexCliAsync();
    res.bindings = runnerMod.listWorkspaceCodexBindings();
    const uiPrefs = statsMod.getUiPrefs();
    res.codexCollabEnabled = uiPrefs.codexCollabEnabled !== false;
    res.codexAutoSyncMinutes = uiPrefs.codexAutoSyncMinutes || 0;
    res.serverVersion = SERVER_VERSION;
    res.canDirectMigrate = hasDirectConversationService();

    let currentConvId = String(data.conversationId || '').trim();
    const recentAgyConversations = await statsMod
      .listRecentAntigravityConversations({ limit: 15, ensureConvId: currentConvId })
      .catch(() => []);
    if (!currentConvId && recentAgyConversations.length > 0) {
      currentConvId = recentAgyConversations[0].conversationId;
    }
    const matchedConv = recentAgyConversations.find((c) => c.conversationId === currentConvId);
    res.currentConvId = currentConvId || null;
    res.currentConvTitle = matchedConv?.title || (currentConvId ? currentConvId.slice(0, 8) : '');
    res.recentAgyConversations = recentAgyConversations;
    res.currentConvLinks = currentConvId
      ? statsMod.listCodexLinksForConversation(currentConvId, res.sessions || [])
      : [];
    res.allCodexLinks = statsMod.listAllCodexLinks(res.sessions || [], recentAgyConversations);
    lruSet(codexLruCache, cxKey, res, CODEX_LRU_MAX);
    return { status: 200, body: res };
  }

  if (cleanPath === '/api/codex/detail') {
    const idKey = String(data.id || '1');
    const langKey = String(data.lang || '');
    const archiveFlag = data.archive === '1' || data.archive === true;
    const detailKey = `${idKey}|${langKey}`;
    if (!data.force && !archiveFlag) {
      const hit = lruGet(codexDetailLruCache, detailKey, CODEX_DETAIL_LRU_TTL_MS);
      if (hit) return { status: 200, body: hit };
    }
    const statsMod = await getStatsModule();
    const res = await statsMod.getCodexSessionPreview(idKey, data.lang || null, {
      archiveFullTranscript: archiveFlag,
    });
    if (res?.found && !archiveFlag) lruSet(codexDetailLruCache, detailKey, res, CODEX_DETAIL_LRU_MAX);
    return { status: 200, body: res };
  }

  if (cleanPath === '/api/codex/migrate') {
    invalidateCodexLru();
    const statsMod = await getStatsModule();
    const res = await statsMod.migrateCodexSessionsToAntigravity({
      ids: Array.isArray(data.ids) ? data.ids : null,
      days: Number.isFinite(Number(data.days)) && Number(data.days) > 0 ? Number(data.days) : 3,
      workspace: data.workspace || '',
      minTurns: Number.isFinite(Number(data.minTurns)) ? Number(data.minTurns) : 0,
      model: data.model || 'gemini-4-neon-medium',
      lang: data.lang || null,
      force: Boolean(data.force),
      dryRun: Boolean(data.dryRun),
    });
    return { status: res.ok ? 200 : 400, body: res };
  }

  if (cleanPath === '/api/codex/send') {
    const [statsMod, runnerMod] = await Promise.all([getStatsModule(), getCodexRunnerModule()]);
    const uiPrefs = statsMod.getUiPrefs();
    if (uiPrefs.codexCollabEnabled === false) {
      return {
        status: 403,
        body: {
          ok: false,
          disabled: true,
          error: 'Codex collaboration is currently paused in Token Tracker.',
        },
      };
    }
    const res = await runnerMod.runCodexTask({
      prompt: String(data.prompt || ''),
      cwd: data.cwd || undefined,
      sessionId: data.sessionId || undefined,
      newSession: Boolean(data.newSession),
      model: data.model || undefined,
      sandbox: data.sandbox || 'workspace-write',
      timeoutSec: Number(data.timeoutSec) || 600,
      async: Boolean(data.async),
      conversationId: data.conversationId || undefined,
      branch: data.branch || undefined,
    });
    return { status: res.ok === false ? 500 : 200, body: res };
  }

  if (cleanPath === '/api/codex/run-status') {
    const runnerMod = await getCodexRunnerModule();
    const res = runnerMod.getCodexRunStatus(data.runId || null);
    return { status: 200, body: res };
  }

  if (cleanPath === '/api/codex/cancel') {
    const runnerMod = await getCodexRunnerModule();
    const res = runnerMod.cancelCodexRun(data.runId || null);
    return { status: 200, body: res };
  }

  if (cleanPath === '/api/codex/unbind') {
    invalidateCodexLru();
    const runnerMod = await getCodexRunnerModule();
    const res = runnerMod.clearWorkspaceCodexBinding(data.cwd || '', {
      conversationId: data.conversationId || '',
      branch: data.branch || '',
      allScopes: Boolean(data.allScopes),
    });
    return { status: 200, body: { ok: true, cleared: res } };
  }

  if (cleanPath === '/api/codex/review') {
    const runnerMod = await getCodexRunnerModule();
    const res = await runnerMod.runCodexSecondOpinionReview({
      cwd: data.cwd || '',
      focus: data.focus || '',
      baseRef: data.baseRef || '',
      model: data.model || undefined,
      timeoutMs: (Number(data.timeoutSec) || 180) * 1000,
    });
    return { status: res.ok === false ? 500 : 200, body: res };
  }

  if (cleanPath === '/api/codex/delta') {
    const statsMod = await getStatsModule();
    const res = await statsMod.getCodexSessionDelta(data.id || '1', {
      lang: data.lang || null,
      agyConvId: data.agyConvId || null,
    });
    return { status: 200, body: res };
  }

  if (cleanPath === '/api/codex/link') {
    if (data.action !== 'read_whoami') invalidateCodexLru();
    const [statsMod, runnerMod] = await Promise.all([getStatsModule(), getCodexRunnerModule()]);
    if (data.action === 'read_whoami') {
      let info = null;
      try {
        const p = join(statsMod.getPluginDataDir(), 'last-whoami.json');
        if (existsSync(p)) info = JSON.parse(readFileSync(p, 'utf8'));
      } catch {}
      return { status: 200, body: { ok: Boolean(info?.conversationId), ...(info || {}) } };
    }
    let result = null;
    let renamed = null;
    const preRich = await statsMod.listCodexSessionsRich({ limit: 80 });
    const targetSession = (preRich.sessions || []).find(
      (s) => String(s.rawId || '').toLowerCase() === String(data.codexId || '').toLowerCase()
    );
    if (data.action === 'unbind') {
      const removed = statsMod.removeCodexPairLink({
        agyConvId: data.agyConvId || '',
        codexId: data.codexId || '',
      });
      result = { ok: true, removed };
      if (removed && data.agyConvId) {
        await statsMod.renameAntigravityConversation?.({ conversationId: data.agyConvId, pairId: null });
      }
      if (removed && targetSession) {
        const afterRich = await statsMod.listCodexSessionsRich({ limit: 80 });
        const afterSess = (afterRich.sessions || []).find(
          (s) => String(s.rawId || '').toLowerCase() === String(data.codexId || '').toLowerCase()
        );
        const remainingPair = afterSess?.pairId || null;
        const nextTitle = runnerMod.formatCodexPairTitle(targetSession.title, remainingPair);
        if (nextTitle !== targetSession.title) {
          renamed = await runnerMod.renameCodexThread({
            threadId: targetSession.rawId,
            name: nextTitle,
            cwd: targetSession.workspacePath || '',
          });
        }
      }
    } else {
      const linked = statsMod.ensureCodexPairLink({
        agyConvId: data.agyConvId || '',
        codexId: data.codexId || '',
        autoSyncMinutes: data.autoSyncMinutes === undefined ? undefined : data.autoSyncMinutes,
      });
      result = { ok: Boolean(linked), link: linked };
      if (data.action === 'bind' && linked?.pairId) {
        // Restore titles on any displaced Antigravity conversations & Codex threads from strict 1:1 re-binding
        for (const oldAid of linked.displacedAgyConvIds || []) {
          await statsMod.renameAntigravityConversation?.({ conversationId: oldAid, pairId: null });
        }
        if (data.agyConvId) {
          await statsMod.renameAntigravityConversation?.({
            conversationId: data.agyConvId,
            pairId: linked.pairId,
          });
        }
        for (const oldCid of linked.displacedCodexIds || []) {
          const oldSess = (preRich.sessions || []).find(
            (s) => String(s.rawId || '').toLowerCase() === String(oldCid).toLowerCase()
          );
          if (oldSess) {
            const restored = runnerMod.formatCodexPairTitle(oldSess.title, null);
            if (restored !== oldSess.title) {
              await runnerMod.renameCodexThread({
                threadId: oldSess.rawId,
                name: restored,
                cwd: oldSess.workspacePath || '',
              });
            }
          }
        }
        if (targetSession) {
          const nextTitle = runnerMod.formatCodexPairTitle(targetSession.title, linked.pairId);
          if (nextTitle !== targetSession.title) {
            renamed = await runnerMod.renameCodexThread({
              threadId: targetSession.rawId,
              name: nextTitle,
              cwd: targetSession.workspacePath || '',
            });
          }
        }
      }
    }
    const [rich, recentAgy] = await Promise.all([
      statsMod.listCodexSessionsRich({ limit: 80 }),
      statsMod.listRecentAntigravityConversations({ limit: 40, ensureConvId: data.agyConvId || '' }).catch(() => []),
    ]);
    const links = data.agyConvId
      ? statsMod.listCodexLinksForConversation(data.agyConvId, rich.sessions || [])
      : [];
    const allCodexLinks = statsMod.listAllCodexLinks(rich.sessions || [], recentAgy);
    return {
      status: 200,
      body: { ...result, ...(renamed ? { renamed } : {}), currentConvLinks: links, allCodexLinks },
    };
  }

  if (cleanPath === '/api/prefs') {
    const statsMod = await getStatsModule();
    const saved = statsMod.saveUiPrefs(data || {});
    invalidateStatsLru();
    invalidateCodexLru();
    return { status: 200, body: { ok: true, ...saved } };
  }

  if (cleanPath === '/api/pricing') {
    const statsMod = await getStatsModule();
    const saved = statsMod.savePricingOverrides(data.models || {});
    invalidateStatsLru();
    return { status: 200, body: { ok: true, ...saved } };
  }

  if (cleanPath === '/api/export/csv') {
    const statsMod = await getStatsModule();
    const opts = parseQueryOptions(data, statsMod);
    const stats = await statsMod.collectTokenStats({ ...opts, lightweight: true });
    const csv = statsMod.renderCsv(stats);
    return { status: 200, body: { csv, filename: `antigravity-tokens-${stats.today}.csv` } };
  }

  if (cleanPath === '/api/export/markdown') {
    const statsMod = await getStatsModule();
    const lang = data.lang || null;
    if (data.mode === 'handoff') {
      const brief = await statsMod.generateSessionHandoffBrief(data.conversationId || null, lang);
      return { status: 200, body: { markdown: brief.markdown, filesCount: brief.filesCount || 0 } };
    }
    if (data.mode === 'context') {
      const ctx = await statsMod.analyzeConversationContext(data.conversationId || null);
      return { status: 200, body: { markdown: statsMod.renderContextMarkdown(ctx, lang) } };
    }
    const opts = parseQueryOptions(data, statsMod);
    const stats = await statsMod.collectTokenStats(opts);
    return { status: 200, body: { markdown: statsMod.renderMarkdownReport(stats, lang) } };
  }

  return { status: 404, body: { error: `Unsupported endpoint: ${cleanPath}` } };
}

if (parentPort) {
  // Background pre-warm on worker boot so first UI open hits warm caches (~0.02ms) across Overview, Context & Codex
  setImmediate(async () => {
    try {
      const [statsMod, runnerMod] = await Promise.all([getStatsModule(), getCodexRunnerModule()]);
      await Promise.allSettled([
        statsMod.collectTokenStats({ days: 1, topConversationsLimit: 30 }).then((s) => {
          setStatsLru(statsLruKey({ days: 1, lightweight: false }), compactStatsPayload(s, { lightweight: false }));
        }),
        statsMod.analyzeConversationContext(null).then((c) => {
          if (c?.found) {
            lruSet(
              contextLruCache,
              `${process.env.HOME || ''}||0`,
              compactContextPayload(c, 150),
              CONTEXT_LRU_MAX
            );
          }
        }),
        runnerMod.detectCodexCliAsync(),
      ]);
    } catch {}
  });

  parentPort.on('message', async (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'shutdown') {
      try {
        cachedStatsMod?.flushDiskCacheNow?.();
      } catch {}
      parentPort.postMessage({ id: msg.id, type: 'shutdown_ack', ok: true });
      return;
    }
    if (msg.type === 'api') {
      try {
        const res = await handleApiRequest(msg.pathname, msg.method, msg.data || {});
        parentPort.postMessage({ id: msg.id, type: 'api_result', ok: true, response: res });
      } catch (err) {
        parentPort.postMessage({
          id: msg.id,
          type: 'api_result',
          ok: false,
          error: String(err?.message || err),
        });
      }
    }
  });
}
