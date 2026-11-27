#!/usr/bin/env node
/**
 * Antigravity Token Usage Scanner & Aggregator.
 *
 * Scans local Antigravity transcript logs:
 *   ~/.gemini/<product>/brain/<convId>/.system_generated/logs/transcript.jsonl
 *
 * Read-only: never modifies any Antigravity files or databases.
 * Used both as a CLI (for the token-usage skill) and imported by the
 * token_dashboard sidecar.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SETTINGS_MODEL_RE = /Model Selection` from .*? to ([^.\n]+)\./;

// Maps historical USER_SETTINGS_CHANGE display labels (used before transcripts
// recorded the explicit `model` field) to canonical model IDs.
const SETTINGS_LABEL_TO_ID = {
  'gemini 4 neon (xhigh)': 'gemini-4-neon-xhigh',
  'gemini 4 neon (high)': 'gemini-4-neon-high',
  'gemini 4 neon (medium)': 'gemini-4-neon-medium',
  'gemini 4 neon (low)': 'gemini-4-neon-low',
  'gemini 4 carbon · google (medium)': 'gemini-4-carbon-medium',
  'gemini 4 carbon · google (high)': 'gemini-4-carbon-high',
  'gemini 4 carbon (medium)': 'gemini-4-carbon-medium',
  'gemini 4 carbon (high)': 'gemini-4-carbon-high',
  'gemini 4 hydrogen · google (medium)': 'gemini-4-hydrogen-medium',
  'gemini 4 hydrogen · google (high)': 'gemini-4-hydrogen-high',
  'gemini 4 hydrogen (medium)': 'gemini-4-hydrogen-medium',
  'gemini 4 hydrogen (high)': 'gemini-4-hydrogen-high',
  'gemini 4 argon · google (medium)': 'gemini-4-argon-medium',
  'gemini 4 argon (medium)': 'gemini-4-argon-medium',
  'claude opus 5': 'claude-opus-5-5-medium',
  'orchestrator (neon)': 'gemini-pro-orchestrator-neon',
  'gemini 3': 'gemini-3',
};

const CANONICAL_DISPLAY_NAMES = {
  'gemini-4-neon-xhigh': 'Gemini 4 Neon (XHigh)',
  'gemini-4-neon-high': 'Gemini 4 Neon (High)',
  'gemini-4-neon-medium': 'Gemini 4 Neon (Medium)',
  'gemini-4-neon-low': 'Gemini 4 Neon (Low)',
  'gemini-4-carbon-high': 'Gemini 4 Carbon (High)',
  'gemini-4-carbon-medium': 'Gemini 4 Carbon (Medium)',
  'gemini-4-hydrogen-tiered-high': 'Gemini 4 Hydrogen Tiered (High)',
  'gemini-4-hydrogen-high': 'Gemini 4 Hydrogen (High)',
  'gemini-4-hydrogen-medium': 'Gemini 4 Hydrogen (Medium)',
  'gemini-4-argon-medium': 'Gemini 4 Argon (Medium)',
  'gemini-3.8-flash-medium': 'Gemini 3.8 Flash (Medium)',
  'gemini-pro-orchestrator-neon': 'Orchestrator (Neon)',
  'claude-opus-5-5-medium': 'Claude Opus 5.5 (Medium)',
  'gemini-3': 'Gemini 3',
  'unknown': 'Unknown Model',
};

// Public API reference pricing (USD per 1M tokens: [uncachedInput, cacheRead, output])
export function getModelPricingPerMillion(modelId) {
  const id = String(modelId || '').toLowerCase();
  if (id.includes('opus')) return { input: 5.0, cacheRead: 0.5, output: 25.0 };
  if (id.includes('sonnet')) return { input: 3.0, cacheRead: 0.3, output: 15.0 };
  if (id.includes('flash-lite')) return { input: 0.1, cacheRead: 0.01, output: 0.4 };
  if (id.includes('flash')) return { input: 0.15, cacheRead: 0.015, output: 0.6 };
  if (id.includes('neon-xhigh') || id.includes('neon-high') || id.includes('orchestrator')) {
    return { input: 2.5, cacheRead: 0.25, output: 15.0 };
  }
  if (
    id.includes('carbon-medium') ||
    id.includes('hydrogen-medium') ||
    id.includes('hydrogen-tiered-high') ||
    id.includes('argon')
  ) {
    return { input: 0.5, cacheRead: 0.05, output: 3.0 };
  }
  // Standard Pro / High tier default (neon-medium, carbon-high, hydrogen-high, etc.)
  return { input: 1.25, cacheRead: 0.125, output: 10.0 };
}

export function estimateCostUsd(modelId, inputTokens, cacheReadTokens, outputTokens) {
  const p = getModelPricingPerMillion(modelId);
  const estCostUsd =
    ((inputTokens || 0) * p.input +
      (cacheReadTokens || 0) * p.cacheRead +
      (outputTokens || 0) * p.output) /
    1_000_000;
  const savedByCacheUsd = ((cacheReadTokens || 0) * Math.max(0, p.input - p.cacheRead)) / 1_000_000;
  return { estCostUsd, savedByCacheUsd };
}

export function normalizeModelId(rawModel, fallbackSettingsLabel) {
  if (rawModel && typeof rawModel === 'string' && rawModel.trim()) {
    return rawModel.trim();
  }
  if (fallbackSettingsLabel && typeof fallbackSettingsLabel === 'string') {
    const cleaned = fallbackSettingsLabel.trim();
    const mapped = SETTINGS_LABEL_TO_ID[cleaned.toLowerCase()];
    if (mapped) return mapped;
    // Generic slug fallback for any future model display string
    return cleaned
      .toLowerCase()
      .replace(/·\s*google/g, '')
      .replace(/[()]/g, '')
      .trim()
      .replace(/\s+/g, '-');
  }
  return 'unknown';
}

export function formatModelDisplayName(modelId) {
  if (CANONICAL_DISPLAY_NAMES[modelId]) {
    return CANONICAL_DISPLAY_NAMES[modelId];
  }
  if (!modelId || modelId === 'unknown') return 'Unknown Model';
  // Convert kebab-case like "gemini-4-foo-high" to "Gemini 4 Foo (High)"
  const parts = modelId.split('-').filter(Boolean);
  const effortSuffixes = new Set(['xhigh', 'high', 'medium', 'low']);
  let effort = null;
  if (parts.length > 1 && effortSuffixes.has(parts[parts.length - 1].toLowerCase())) {
    const rawEffort = parts.pop().toLowerCase();
    effort = rawEffort === 'xhigh' ? 'XHigh' : rawEffort[0].toUpperCase() + rawEffort.slice(1);
  }
  const title = parts
    .map((p) => (/^\d/.test(p) ? p : p[0].toUpperCase() + p.slice(1)))
    .join(' ');
  return effort ? `${title} (${effort})` : title;
}

export function toLocalDateKey(isoTimestamp) {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toLocalHour(isoTimestamp) {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return 0;
  return d.getHours();
}

export function getLocalTodayKey() {
  return toLocalDateKey(new Date().toISOString());
}

export function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

// Per-file parse cache keyed by path -> { mtimeMs, size, records }
const fileCache = new Map();

// Optional SQLite metadata cache for conversation titles & parent links
let metaCache = { loadedAt: 0, byId: new Map() };

function parsePrimaryWorkspace(workspaceUrisRaw) {
  if (!workspaceUrisRaw || typeof workspaceUrisRaw !== 'string') return null;
  let uris = [];
  try {
    const parsed = JSON.parse(workspaceUrisRaw);
    if (Array.isArray(parsed)) uris = parsed;
  } catch {
    if (workspaceUrisRaw.startsWith('file://')) uris = [workspaceUrisRaw];
  }
  const first = uris.find((u) => typeof u === 'string' && u.trim());
  if (!first) return null;
  let clean = first.trim().replace(/^file:\/\//, '');
  try {
    clean = decodeURIComponent(clean);
  } catch {}
  clean = clean.replace(/\/+$/, '');
  if (!clean) return null;
  const parts = clean.split('/').filter(Boolean);
  const name = parts[parts.length - 1] || clean;
  return { path: clean, name };
}

async function loadConversationMetadata(appDataDirs) {
  const now = Date.now();
  if (now - metaCache.loadedAt < 10_000 && metaCache.byId.size > 0) {
    return metaCache.byId;
  }
  const byId = new Map();
  let DatabaseSync = null;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    return byId;
  }
  for (const dir of appDataDirs) {
    const dbPath = join(dir, 'conversation_summaries.db');
    if (!existsSync(dbPath)) continue;
    let db = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const rows = db
        .prepare(
          'SELECT conversation_id, title, preview, workspace_uris, parent_conversation_id, agent_name FROM conversation_summaries'
        )
        .all();
      for (const row of rows) {
        if (!row.conversation_id) continue;
        byId.set(row.conversation_id, {
          title: row.title || '',
          preview: (row.preview || '').replace(/\s+/g, ' ').trim().slice(0, 80),
          workspace: parsePrimaryWorkspace(row.workspace_uris),
          parentId: row.parent_conversation_id || '',
          agentName: row.agent_name || '',
        });
      }
      // Also merge conversation_parents table if present for complete lineage
      try {
        const parentRows = db
          .prepare('SELECT conversation_id, parent_id FROM conversation_parents')
          .all();
        for (const pr of parentRows) {
          if (!pr.conversation_id || !pr.parent_id) continue;
          const existing = byId.get(pr.conversation_id);
          if (existing) {
            if (!existing.parentId) existing.parentId = pr.parent_id;
          } else {
            byId.set(pr.conversation_id, {
              title: '',
              preview: '',
              workspace: null,
              parentId: pr.parent_id,
              agentName: '',
            });
          }
        }
      } catch {}
    } catch {
      // Non-fatal: continue without DB metadata if locked or unreadable.
    } finally {
      try {
        db?.close();
      } catch {}
    }
  }
  metaCache = { loadedAt: now, byId };
  return byId;
}

export function findAntigravityAppDirs() {
  const geminiRoot = join(homedir(), '.gemini');
  const dirs = [];
  if (!existsSync(geminiRoot)) return dirs;
  let entries = [];
  try {
    entries = readdirSync(geminiRoot, { withFileTypes: true });
  } catch {
    return dirs;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = join(geminiRoot, entry.name);
    if (existsSync(join(candidate, 'brain'))) {
      dirs.push(candidate);
    }
  }
  return dirs;
}

function parseTranscriptFile(filePath, convId, product) {
  let st;
  try {
    st = statSync(filePath);
  } catch {
    fileCache.delete(filePath);
    return [];
  }
  const cached = fileCache.get(filePath);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    return cached.records;
  }

  let text;
  try {
    text = readFileSync(filePath, 'utf-8');
  } catch {
    return [];
  }

  const records = [];
  let lastSettingsModel = null;
  let lastExplicitModel = null;
  let firstExplicitModel = null;
  let firstUserSnippet = '';

  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.length < 2) continue;

    // Fast pre-check before JSON.parse: we only need USER_INPUT (for settings/snippet)
    // or lines containing token fields.
    const hasTokens = line.includes('"input_tokens"') || line.includes('"output_tokens"');
    const isUserInput = line.includes('"USER_INPUT"');
    if (!hasTokens && !isUserInput) continue;

    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }

    if (obj.type === 'USER_INPUT' && typeof obj.content === 'string') {
      const m = SETTINGS_MODEL_RE.exec(obj.content);
      if (m) {
        lastSettingsModel = m[1].trim();
      }
      if (!firstUserSnippet) {
        const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/.exec(obj.content);
        const raw = reqMatch ? reqMatch[1] : obj.content;
        firstUserSnippet = raw.replace(/\s+/g, ' ').trim().slice(0, 80);
      }
    }

    if (!hasTokens) continue;
    const inputTokens = Number(obj.input_tokens) || 0;
    const cacheReadTokens = Number(obj.cache_read_tokens) || 0;
    const outputTokens = Number(obj.output_tokens) || 0;
    if (inputTokens === 0 && cacheReadTokens === 0 && outputTokens === 0) continue;

    const dateKey = toLocalDateKey(obj.created_at);
    if (!dateKey) continue;

    if (obj.model && typeof obj.model === 'string' && obj.model.trim()) {
      lastExplicitModel = obj.model.trim();
      if (!firstExplicitModel) firstExplicitModel = lastExplicitModel;
    }

    const modelId = normalizeModelId(obj.model || lastExplicitModel, lastSettingsModel);
    const tsMs = Date.parse(obj.created_at) || 0;
    records.push({
      conversationId: convId,
      product,
      stepIndex: Number(obj.step_index) || 0,
      stepType: obj.type || 'PLANNER_RESPONSE',
      createdAt: obj.created_at,
      tsMs,
      date: dateKey,
      hour: toLocalHour(obj.created_at),
      model: modelId,
      modelInferred: !obj.model,
      inputTokens,
      cacheReadTokens,
      outputTokens,
      firstUserSnippet,
    });
  }

  // Backfill firstUserSnippet & resolve leading 'unknown' steps from firstExplicitModel
  if (firstUserSnippet || firstExplicitModel) {
    for (const r of records) {
      if (firstUserSnippet && !r.firstUserSnippet) r.firstUserSnippet = firstUserSnippet;
      if (firstExplicitModel && r.model === 'unknown') r.model = firstExplicitModel;
    }
  }

  fileCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, records });
  return records;
}

function emptyBucket() {
  return {
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    freshTokens: 0,
    totalTokens: 0,
    estCostUsd: 0,
    savedByCacheUsd: 0,
    calls: 0,
    _convs: new Set(),
  };
}

function addRecordToBucket(bucket, rec) {
  bucket.inputTokens += rec.inputTokens;
  bucket.cacheReadTokens += rec.cacheReadTokens;
  bucket.outputTokens += rec.outputTokens;
  bucket.freshTokens += rec.inputTokens + rec.outputTokens;
  bucket.totalTokens += rec.inputTokens + rec.cacheReadTokens + rec.outputTokens;
  const { estCostUsd, savedByCacheUsd } = estimateCostUsd(
    rec.model,
    rec.inputTokens,
    rec.cacheReadTokens,
    rec.outputTokens
  );
  bucket.estCostUsd += estCostUsd;
  bucket.savedByCacheUsd += savedByCacheUsd;
  bucket.calls += 1;
  bucket._convs.add(rec.conversationId);
}

function mergeBucketInto(target, src) {
  target.inputTokens += src.inputTokens;
  target.cacheReadTokens += src.cacheReadTokens;
  target.outputTokens += src.outputTokens;
  target.freshTokens += src.freshTokens;
  target.totalTokens += src.totalTokens;
  target.estCostUsd += src.estCostUsd;
  target.savedByCacheUsd += src.savedByCacheUsd;
  target.calls += src.calls;
  for (const id of src._convs) target._convs.add(id);
}

function finalizeBucket(bucket) {
  const promptTotal = bucket.inputTokens + bucket.cacheReadTokens;
  return {
    inputTokens: bucket.inputTokens,
    cacheReadTokens: bucket.cacheReadTokens,
    outputTokens: bucket.outputTokens,
    freshTokens: bucket.freshTokens,
    totalTokens: bucket.totalTokens,
    estCostUsd: Number(bucket.estCostUsd.toFixed(4)),
    savedByCacheUsd: Number(bucket.savedByCacheUsd.toFixed(4)),
    calls: bucket.calls,
    conversations: bucket._convs.size,
    cacheHitRate: promptTotal > 0 ? bucket.cacheReadTokens / promptTotal : 0,
  };
}

function resolveRootAndWorkspace(convId, convMeta) {
  let cur = convId;
  let rootId = convId;
  let workspace = convMeta.get(convId)?.workspace || null;
  const visited = new Set([convId]);
  while (cur) {
    const m = convMeta.get(cur);
    if (!workspace && m?.workspace) workspace = m.workspace;
    const p = m?.parentId;
    if (!p || visited.has(p)) break;
    visited.add(p);
    rootId = p;
    cur = p;
  }
  if (!workspace) {
    workspace = convMeta.get(rootId)?.workspace || null;
  }
  return { rootId, isSubagent: rootId !== convId, workspace };
}

/**
 * Collect and aggregate token stats.
 * Options:
 *   - days: number | null (e.g. 1 for today, 7 for last 7 days, null for all)
 *   - date: string | null (exact YYYY-MM-DD local date filter)
 *   - model: string | null (substring/exact model filter)
 *   - topConversationsLimit: number (default 25)
 */
export async function collectTokenStats(options = {}) {
  const {
    days = null,
    date = null,
    model = null,
    workspace = null,
    search = null,
    topConversationsLimit = 30,
  } = options;

  const appDirs = findAntigravityAppDirs();
  const convMeta = await loadConversationMetadata(appDirs);
  const lineageCache = new Map();
  const getLineage = (convId) => {
    if (!lineageCache.has(convId)) {
      lineageCache.set(convId, resolveRootAndWorkspace(convId, convMeta));
    }
    return lineageCache.get(convId);
  };

  const today = getLocalTodayKey();
  let startDate = null;
  let endDate = null;
  if (date) {
    startDate = date;
    endDate = date;
  } else if (days && Number.isFinite(days) && days > 0) {
    startDate = shiftDateKey(today, -(days - 1));
    endDate = today;
  }

  const modelFilter = model ? model.toLowerCase() : null;
  const workspaceFilter = workspace ? workspace.trim() : null;
  const searchFilter = search && typeof search === 'string' ? search.trim().toLowerCase() : null;

  const nowMs = Date.now();
  const fiveHoursAgoMs = nowMs - 5 * 3600 * 1000;
  const rolling5hBucket = emptyBucket();

  const seenFiles = new Set();
  const allRecords = [];
  const calendarStartDate = shiftDateKey(today, -372);
  const calendarByDayMap = new Map(); // date -> { total: bucket, models: Map<model, bucket> }
  let calendarTotalTokens = 0;
  let latestMtime = 0;
  let totalTranscriptFiles = 0;

  for (const appDir of appDirs) {
    const product = basename(appDir);
    const brainDir = join(appDir, 'brain');
    let convEntries = [];
    try {
      convEntries = readdirSync(brainDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of convEntries) {
      if (!entry.isDirectory()) continue;
      const convId = entry.name;
      const transcriptPath = join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
      if (!existsSync(transcriptPath)) continue;
      totalTranscriptFiles += 1;
      seenFiles.add(transcriptPath);
      const recs = parseTranscriptFile(transcriptPath, convId, product);
      const cached = fileCache.get(transcriptPath);
      if (cached && cached.mtimeMs > latestMtime) {
        latestMtime = cached.mtimeMs;
      }
      if (recs.length === 0) continue;

      const lineage = getLineage(convId);
      if (workspaceFilter) {
        const wsKey = lineage.workspace?.path || '__unassigned__';
        const wsName = lineage.workspace?.name || '';
        if (wsKey !== workspaceFilter && wsName !== workspaceFilter) {
          continue;
        }
      }

      for (const r of recs) {
        if (modelFilter) {
          const disp = formatModelDisplayName(r.model).toLowerCase();
          if (!r.model.toLowerCase().includes(modelFilter) && !disp.includes(modelFilter)) {
            continue;
          }
        }
        const recTs = r.tsMs || Date.parse(r.createdAt) || 0;
        if (recTs >= fiveHoursAgoMs && recTs <= nowMs + 60_000) {
          addRecordToBucket(rolling5hBucket, r);
        }
        if (r.date >= calendarStartDate && r.date <= today) {
          if (!calendarByDayMap.has(r.date)) {
            calendarByDayMap.set(r.date, { total: emptyBucket(), models: new Map() });
          }
          const calDay = calendarByDayMap.get(r.date);
          addRecordToBucket(calDay.total, r);
          if (!calDay.models.has(r.model)) calDay.models.set(r.model, emptyBucket());
          addRecordToBucket(calDay.models.get(r.model), r);
          calendarTotalTokens += r.inputTokens + r.cacheReadTokens + r.outputTokens;
        }
        if (startDate && r.date < startDate) continue;
        if (endDate && r.date > endDate) continue;
        allRecords.push(r);
      }
    }
  }

  // Evict deleted files from cache
  for (const k of fileCache.keys()) {
    if (!seenFiles.has(k)) fileCache.delete(k);
  }

  const totalsBucket = emptyBucket();
  const mainRoleBucket = emptyBucket();
  const subagentRoleBucket = emptyBucket();
  const byModelMap = new Map();
  const byWorkspaceMap = new Map(); // wsKey -> { name, path, total: bucket, models: Map<model, bucket> }
  const byDayMap = new Map(); // date -> { total: bucket, models: Map<model, bucket> }
  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, ...emptyBucket() }));
  const byConvMap = new Map();

  for (const rec of allRecords) {
    addRecordToBucket(totalsBucket, rec);

    const lineage = getLineage(rec.conversationId);
    if (lineage.isSubagent) {
      addRecordToBucket(subagentRoleBucket, rec);
    } else {
      addRecordToBucket(mainRoleBucket, rec);
    }

    const wsKey = lineage.workspace?.path || '__unassigned__';
    const wsName = lineage.workspace?.name || '全局 / 未绑定目录';
    if (!byWorkspaceMap.has(wsKey)) {
      byWorkspaceMap.set(wsKey, {
        key: wsKey,
        name: wsName,
        path: lineage.workspace?.path || '',
        total: emptyBucket(),
        models: new Map(),
      });
    }
    const wsEntry = byWorkspaceMap.get(wsKey);
    addRecordToBucket(wsEntry.total, rec);
    if (!wsEntry.models.has(rec.model)) wsEntry.models.set(rec.model, emptyBucket());
    addRecordToBucket(wsEntry.models.get(rec.model), rec);

    if (!byModelMap.has(rec.model)) byModelMap.set(rec.model, emptyBucket());
    addRecordToBucket(byModelMap.get(rec.model), rec);

    if (!byDayMap.has(rec.date)) {
      byDayMap.set(rec.date, { total: emptyBucket(), models: new Map() });
    }
    const dayEntry = byDayMap.get(rec.date);
    addRecordToBucket(dayEntry.total, rec);
    if (!dayEntry.models.has(rec.model)) dayEntry.models.set(rec.model, emptyBucket());
    addRecordToBucket(dayEntry.models.get(rec.model), rec);

    addRecordToBucket(byHour[rec.hour], rec);

    if (!byConvMap.has(rec.conversationId)) {
      byConvMap.set(rec.conversationId, {
        bucket: emptyBucket(),
        models: new Map(),
        firstAt: rec.createdAt,
        lastAt: rec.createdAt,
        lastDate: rec.date,
        product: rec.product,
        snippet: rec.firstUserSnippet || '',
      });
    }
    const cEntry = byConvMap.get(rec.conversationId);
    addRecordToBucket(cEntry.bucket, rec);
    if (!cEntry.models.has(rec.model)) cEntry.models.set(rec.model, emptyBucket());
    addRecordToBucket(cEntry.models.get(rec.model), rec);
    if (rec.createdAt < cEntry.firstAt) cEntry.firstAt = rec.createdAt;
    if (rec.createdAt > cEntry.lastAt) {
      cEntry.lastAt = rec.createdAt;
      cEntry.lastDate = rec.date;
    }
    if (!cEntry.snippet && rec.firstUserSnippet) cEntry.snippet = rec.firstUserSnippet;
  }

  const byModel = [...byModelMap.entries()]
    .map(([modelId, b]) => ({
      model: modelId,
      displayName: formatModelDisplayName(modelId),
      ...finalizeBucket(b),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const byWorkspace = [...byWorkspaceMap.values()]
    .map((w) => ({
      key: w.key,
      name: w.name,
      path: w.path,
      ...finalizeBucket(w.total),
      models: [...w.models.entries()]
        .map(([modelId, b]) => ({
          model: modelId,
          displayName: formatModelDisplayName(modelId),
          ...finalizeBucket(b),
        }))
        .sort((a, b) => b.totalTokens - a.totalTokens)
        .slice(0, 4),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const byDay = [...byDayMap.entries()]
    .sort(([d1], [d2]) => (d1 < d2 ? 1 : -1)) // newest first
    .map(([dayDate, entry]) => ({
      date: dayDate,
      ...finalizeBucket(entry.total),
      models: [...entry.models.entries()]
        .map(([modelId, b]) => ({
          model: modelId,
          displayName: formatModelDisplayName(modelId),
          ...finalizeBucket(b),
        }))
        .sort((a, b) => b.totalTokens - a.totalTokens),
    }));

  const hourly = byHour.map((h) => ({
    hour: h.hour,
    ...finalizeBucket(h),
  }));

  const formatConvItem = (convId, c) => {
    const meta = convMeta.get(convId);
    const lineage = getLineage(convId);
    const isSubagent = lineage.isSubagent;
    const title = isSubagent
      ? meta?.title ||
        (meta?.agentName ? `Subagent (${meta.agentName})` : '') ||
        meta?.preview ||
        c.snippet ||
        `Subagent (${convId.slice(0, 8)})`
      : meta?.title || meta?.preview || c.snippet || convId.slice(0, 12);

    return {
      conversationId: convId,
      title,
      agentName: meta?.agentName || '',
      isSubagent,
      parentConversationId: meta?.parentId || '',
      rootConversationId: lineage.rootId,
      workspaceName: lineage.workspace?.name || '',
      product: c.product,
      lastDate: c.lastDate,
      lastAt: c.lastAt,
      ...finalizeBucket(c.bucket),
      models: [...c.models.entries()]
        .map(([modelId, b]) => ({
          model: modelId,
          displayName: formatModelDisplayName(modelId),
          ...finalizeBucket(b),
        }))
        .sort((a, b) => b.totalTokens - a.totalTokens),
    };
  };

  function normalizeSubagentRoleKey(sub) {
    if (sub.agentName && sub.agentName.trim()) {
      // Collapse swarm numbered shards like "gen-1", "gen-2", "worker-14" into "gen-*", "worker-*"
      const raw = sub.agentName.trim();
      const shardMatch = /^([a-zA-Z0-9_-]+?)-\d+$/.exec(raw);
      return shardMatch ? `${shardMatch[1]}-*` : raw;
    }
    const m = /^Subagent\s*\(([^)]+)\)/i.exec(sub.title || '');
    if (m) {
      const inner = m[1].trim();
      if (/^[0-9a-f]{8}$/i.test(inner)) return 'subagent';
      const shardMatch = /^([a-zA-Z0-9_-]+?)-\d+$/.exec(inner);
      return shardMatch ? `${shardMatch[1]}-*` : inner;
    }
    return sub.title || 'subagent';
  }

  function groupSubagentsByRole(sortedSubs) {
    const roleMap = new Map();
    for (const s of sortedSubs) {
      const roleKey = normalizeSubagentRoleKey(s);
      if (!roleMap.has(roleKey)) {
        roleMap.set(roleKey, {
          role: roleKey,
          count: 0,
          totalTokens: 0,
          freshTokens: 0,
          outputTokens: 0,
          estCostUsd: 0,
          calls: 0,
          topConversationId: s.conversationId,
          sampleTitle: s.title,
        });
      }
      const g = roleMap.get(roleKey);
      g.count += 1;
      g.totalTokens += s.totalTokens || 0;
      g.freshTokens += s.freshTokens || 0;
      g.outputTokens += s.outputTokens || 0;
      g.estCostUsd += s.estCostUsd || 0;
      g.calls += s.calls || 0;
    }
    return [...roleMap.values()]
      .map((g) => ({
        ...g,
        estCostUsd: Number(g.estCostUsd.toFixed(4)),
      }))
      .sort((a, b) => b.totalTokens - a.totalTokens);
  }

  const allConvItems = [...byConvMap.entries()].map(([convId, c]) => formatConvItem(convId, c));
  const filteredFlatConvs = searchFilter
    ? allConvItems.filter(
        (c) =>
          c.title.toLowerCase().includes(searchFilter) ||
          c.workspaceName.toLowerCase().includes(searchFilter) ||
          c.agentName.toLowerCase().includes(searchFilter) ||
          c.conversationId.toLowerCase().includes(searchFilter)
      )
    : allConvItems;

  const topConversations = [...filteredFlatConvs]
    .sort((a, b) => b.totalTokens - a.totalTokens)
    .slice(0, searchFilter ? 60 : topConversationsLimit);

  // Build Parent + Subagent Aggregated Trees (P0-1 + Role Grouping)
  const treeMap = new Map();
  for (const [convId, c] of byConvMap.entries()) {
    const lineage = getLineage(convId);
    const rootId = lineage.rootId;
    if (!treeMap.has(rootId)) {
      treeMap.set(rootId, {
        rootId,
        totalBucket: emptyBucket(),
        selfBucket: emptyBucket(),
        subBucket: emptyBucket(),
        models: new Map(),
        children: [],
        lastAt: c.lastAt,
        lastDate: c.lastDate,
        product: c.product,
        workspaceName: lineage.workspace?.name || '',
      });
    }
    const node = treeMap.get(rootId);
    mergeBucketInto(node.totalBucket, c.bucket);
    for (const [mId, mb] of c.models.entries()) {
      if (!node.models.has(mId)) node.models.set(mId, emptyBucket());
      mergeBucketInto(node.models.get(mId), mb);
    }
    if (c.lastAt > node.lastAt) {
      node.lastAt = c.lastAt;
      node.lastDate = c.lastDate;
    }
    if (convId === rootId) {
      mergeBucketInto(node.selfBucket, c.bucket);
    } else {
      mergeBucketInto(node.subBucket, c.bucket);
      node.children.push(formatConvItem(convId, c));
    }
  }

  const allTrees = [...treeMap.values()]
    .map((tNode) => {
      const rootMeta = convMeta.get(tNode.rootId);
      const rootConv = byConvMap.get(tNode.rootId);
      const title =
        rootMeta?.title ||
        rootMeta?.preview ||
        rootConv?.snippet ||
        tNode.children[0]?.title ||
        tNode.rootId.slice(0, 12);
      const sortedSubs = tNode.children.sort((a, b) => b.totalTokens - a.totalTokens);
      const subagentGroups = groupSubagentsByRole(sortedSubs);
      return {
        conversationId: tNode.rootId,
        title,
        workspaceName: tNode.workspaceName || rootMeta?.workspace?.name || '',
        product: tNode.product,
        lastDate: tNode.lastDate,
        lastAt: tNode.lastAt,
        ...finalizeBucket(tNode.totalBucket),
        self: finalizeBucket(tNode.selfBucket),
        subagentTotals: finalizeBucket(tNode.subBucket),
        subagentCount: sortedSubs.length,
        subagentGroups,
        subagents: sortedSubs.slice(0, 15),
        models: [...tNode.models.entries()]
          .map(([modelId, b]) => ({
            model: modelId,
            displayName: formatModelDisplayName(modelId),
            ...finalizeBucket(b),
          }))
          .sort((a, b) => b.totalTokens - a.totalTokens),
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const matchedTrees = searchFilter
    ? allTrees.filter(
        (t) =>
          t.title.toLowerCase().includes(searchFilter) ||
          t.workspaceName.toLowerCase().includes(searchFilter) ||
          t.conversationId.toLowerCase().includes(searchFilter) ||
          t.subagentGroups.some((g) => g.role.toLowerCase().includes(searchFilter)) ||
          t.subagents.some((s) => s.title.toLowerCase().includes(searchFilter))
      )
    : allTrees;

  const sessionSearchSummary = searchFilter
    ? {
        query: searchFilter,
        matchedCount: matchedTrees.length,
        totalTokens: matchedTrees.reduce((acc, t) => acc + t.totalTokens, 0),
        estCostUsd: Number(matchedTrees.reduce((acc, t) => acc + t.estCostUsd, 0).toFixed(4)),
      }
    : null;

  const topConversationTrees = matchedTrees.slice(0, searchFilter ? 60 : topConversationsLimit);

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
  const offsetMin = -new Date().getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absH = String(Math.floor(Math.abs(offsetMin) / 60)).padStart(2, '0');
  const absM = String(Math.abs(offsetMin) % 60).padStart(2, '0');
  const tzOffset = `UTC${sign}${absH}:${absM}`;

  const activityCalendar = [...calendarByDayMap.entries()]
    .sort(([d1], [d2]) => (d1 < d2 ? 1 : -1))
    .map(([dayDate, entry]) => ({
      date: dayDate,
      ...finalizeBucket(entry.total),
      models: [...entry.models.entries()]
        .map(([modelId, b]) => ({
          model: modelId,
          displayName: formatModelDisplayName(modelId),
          ...finalizeBucket(b),
        }))
        .sort((a, b) => b.totalTokens - a.totalTokens)
        .slice(0, 5),
    }));

  const totals = finalizeBucket(totalsBucket);
  const rolling5h = finalizeBucket(rolling5hBucket);
  const roleSplit = {
    main: finalizeBucket(mainRoleBucket),
    subagent: finalizeBucket(subagentRoleBucket),
  };
  const etag = `v3:${totalTranscriptFiles}:${Math.floor(latestMtime)}:${totals.totalTokens}:${rolling5h.totalTokens}:${calendarTotalTokens}:${totals.calls}:${startDate || ''}:${endDate || ''}:${modelFilter || ''}:${workspaceFilter || ''}:${searchFilter || ''}`;

  return {
    generatedAt: new Date().toISOString(),
    today,
    timezone: tz,
    tzOffset,
    filter: { days, date, startDate, endDate, model, workspace, search },
    scannedFiles: totalTranscriptFiles,
    etag,
    totals,
    rolling5h,
    roleSplit,
    activityCalendar,
    byModel,
    byWorkspace,
    byDay,
    hourly,
    sessionSearchSummary,
    topConversations,
    topConversationTrees,
  };
}

// ---------------------------------------------------------------------------
// Formatting helpers for CLI output
// ---------------------------------------------------------------------------
function fmtNum(n) {
  return Math.round(n || 0).toLocaleString('en-US');
}

function fmtShort(n) {
  const v = Number(n) || 0;
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return String(Math.round(v));
}

function fmtPct(r) {
  return `${((r || 0) * 100).toFixed(1)}%`;
}

export function renderMarkdownReport(stats) {
  const lines = [];
  const scopeLabel = stats.filter.date
    ? stats.filter.date
    : stats.filter.days
      ? stats.filter.days === 1
        ? `今日 (${stats.today})`
        : `最近 ${stats.filter.days} 天 (${stats.filter.startDate} ~ ${stats.filter.endDate})`
      : '全部历史';

  lines.push(`# Antigravity Token 消耗统计（${scopeLabel}）`);
  lines.push(`时区：\`${stats.timezone} (${stats.tzOffset})\` · 扫描日志：${stats.scannedFiles} 个会话`);
  lines.push('');

  const t = stats.totals;
  lines.push('## 总览');
  lines.push('| 指标 | 数值 |');
  lines.push('| :--- | ---: |');
  lines.push(`| 总 Token（含缓存读取） | **${fmtNum(t.totalTokens)}** (${fmtShort(t.totalTokens)}) |`);
  lines.push(`| 新增 Token（输入 + 输出，不含缓存） | **${fmtNum(t.freshTokens)}** (${fmtShort(t.freshTokens)}) |`);
  lines.push(`| 新增输入 (Uncached Input) | ${fmtNum(t.inputTokens)} |`);
  lines.push(`| 缓存读取 (Cache Read) | ${fmtNum(t.cacheReadTokens)} (命中率 ${fmtPct(t.cacheHitRate)}) |`);
  lines.push(`| 输出 (Output) | ${fmtNum(t.outputTokens)} |`);
  lines.push(`| 模型调用次数 / 活跃会话数 | ${fmtNum(t.calls)} 次 / ${fmtNum(t.conversations)} 个会话 |`);
  lines.push('');

  lines.push('## 按模型汇总');
  if (stats.byModel.length === 0) {
    lines.push('_该时间范围内暂无 Token 消耗记录。_');
  } else {
    lines.push('| 模型 | 模型 ID | 总 Token | 占比 | 新增输入 | 缓存读取 (命中率) | 输出 | 调用次数 |');
    lines.push('| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const m of stats.byModel) {
      const share = t.totalTokens > 0 ? fmtPct(m.totalTokens / t.totalTokens) : '0.0%';
      lines.push(
        `| ${m.displayName} | \`${m.model}\` | **${fmtNum(m.totalTokens)}** | ${share} | ${fmtNum(m.inputTokens)} | ${fmtNum(m.cacheReadTokens)} (${fmtPct(m.cacheHitRate)}) | ${fmtNum(m.outputTokens)} | ${fmtNum(m.calls)} |`
      );
    }
  }
  lines.push('');

  lines.push('## 按日期 × 模型明细');
  if (stats.byDay.length === 0) {
    lines.push('_无数据_');
  } else {
    for (const day of stats.byDay) {
      lines.push(
        `### ${day.date} — 总计 ${fmtNum(day.totalTokens)} (${fmtShort(day.totalTokens)}) · 新增 ${fmtShort(day.freshTokens)} · ${day.calls} 次调用 / ${day.conversations} 会话`
      );
      lines.push('| 模型 | 总 Token | 新增输入 | 缓存读取 (命中率) | 输出 | 调用次数 |');
      lines.push('| :--- | ---: | ---: | ---: | ---: | ---: |');
      for (const m of day.models) {
        lines.push(
          `| ${m.displayName} (\`${m.model}\`) | ${fmtNum(m.totalTokens)} | ${fmtNum(m.inputTokens)} | ${fmtNum(m.cacheReadTokens)} (${fmtPct(m.cacheHitRate)}) | ${fmtNum(m.outputTokens)} | ${fmtNum(m.calls)} |`
        );
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}

export function renderCsv(stats) {
  const rows = [
    'date,model_id,model_name,total_tokens,fresh_tokens,input_tokens,cache_read_tokens,output_tokens,cache_hit_rate,calls,conversations',
  ];
  for (const day of stats.byDay) {
    for (const m of day.models) {
      rows.push(
        [
          day.date,
          m.model,
          `"${m.displayName.replace(/"/g, '""')}"`,
          m.totalTokens,
          m.freshTokens,
          m.inputTokens,
          m.cacheReadTokens,
          m.outputTokens,
          (m.cacheHitRate * 100).toFixed(2) + '%',
          m.calls,
          m.conversations,
        ].join(',')
      );
    }
  }
  return rows.join('\n') + '\n';
}

export function renderDailyDigest(yesterdayStats, prevDayStats) {
  const date = yesterdayStats.filter.date;
  const prevDate = prevDayStats?.filter?.date;
  const t = yesterdayStats.totals;
  const p = prevDayStats?.totals;
  const totalRead = t.inputTokens + t.cacheReadTokens;
  const lines = [];

  lines.push(`# Antigravity 每日模型使用日报（${date}）`);
  lines.push(`时区：\`${yesterdayStats.timezone} (${yesterdayStats.tzOffset})\``);
  lines.push('');

  if (t.calls === 0) {
    lines.push(`昨日（${date}）没有 Antigravity 模型调用记录。`);
    return lines.join('\n');
  }

  const deltaStr = (cur, prev) => {
    if (!prev || prev === 0) return '—';
    const pct = ((cur - prev) / prev) * 100;
    const sign = pct >= 0 ? '+' : '';
    return `${sign}${pct.toFixed(1)}% (较 ${prevDate})`;
  };

  lines.push('## 核心指标');
  lines.push('| 指标 | 昨日数值 | 环比前日 |');
  lines.push('| :--- | ---: | ---: |');
  lines.push(`| 总 Token（含缓存读取） | **${fmtNum(t.totalTokens)}** (${fmtShort(t.totalTokens)}) | ${deltaStr(t.totalTokens, p?.totalTokens)} |`);
  lines.push(`| 不含缓存新增 Token（新输入 + 输出） | **${fmtNum(t.freshTokens)}** (${fmtShort(t.freshTokens)}) | ${deltaStr(t.freshTokens, p?.freshTokens)} |`);
  lines.push(`| 总读取（新增输入 + 缓存读取） | ${fmtNum(totalRead)} (${fmtShort(totalRead)}) | ${deltaStr(totalRead, p ? p.inputTokens + p.cacheReadTokens : 0)} |`);
  lines.push(`| ↳ 新增未缓存输入 | ${fmtNum(t.inputTokens)} (${fmtShort(t.inputTokens)}) | ${deltaStr(t.inputTokens, p?.inputTokens)} |`);
  lines.push(`| ↳ 缓存读取（命中率 ${fmtPct(t.cacheHitRate)}） | ${fmtNum(t.cacheReadTokens)} (${fmtShort(t.cacheReadTokens)}) | ${deltaStr(t.cacheReadTokens, p?.cacheReadTokens)} |`);
  lines.push(`| 总写入（输出 Token） | ${fmtNum(t.outputTokens)} (${fmtShort(t.outputTokens)}) | ${deltaStr(t.outputTokens, p?.outputTokens)} |`);
  lines.push(`| 调用次数 / 活跃会话数 | ${fmtNum(t.calls)} 次 / ${fmtNum(t.conversations)} 会话 | ${deltaStr(t.calls, p?.calls)} |`);
  lines.push('');

  lines.push('## 按模型读写明细');
  lines.push('| 模型 | 模型 ID | 总 Token | 占比 | 新增输入（读） | 缓存读取（命中率） | 输出（写） | 调用 |');
  lines.push('| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const m of yesterdayStats.byModel) {
    const share = t.totalTokens > 0 ? fmtPct(m.totalTokens / t.totalTokens) : '0.0%';
    lines.push(
      `| ${m.displayName} | \`${m.model}\` | **${fmtNum(m.totalTokens)}** | ${share} | ${fmtNum(m.inputTokens)} | ${fmtNum(m.cacheReadTokens)} (${fmtPct(m.cacheHitRate)}) | ${fmtNum(m.outputTokens)} | ${fmtNum(m.calls)} |`
    );
  }
  lines.push('');

  if (yesterdayStats.topConversations.length > 0) {
    lines.push('## 昨日高消耗会话 Top 5');
    lines.push('| 会话 | 总 Token | 新增 Token | 缓存命中率 | 调用 | 主要模型 |');
    lines.push('| :--- | ---: | ---: | ---: | ---: | :--- |');
    for (const c of yesterdayStats.topConversations.slice(0, 5)) {
      const topM = c.models.slice(0, 2).map((m) => m.displayName).join(', ');
      const title = c.title.replace(/\|/g, '\\|');
      lines.push(
        `| ${title}${c.isSubagent ? ' _(Subagent)_' : ''} | ${fmtShort(c.totalTokens)} | ${fmtShort(c.freshTokens)} | ${fmtPct(c.cacheHitRate)} | ${c.calls} | ${topM} |`
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// CLI entrypoint
// ---------------------------------------------------------------------------
async function main() {
  const args = process.argv.slice(2);
  const opts = { days: null, date: null, model: null, format: 'markdown', top: 15, dailyDigest: false };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--today') {
      opts.days = 1;
    } else if (a === '--yesterday') {
      opts.date = shiftDateKey(getLocalTodayKey(), -1);
    } else if (a === '--daily-digest') {
      opts.dailyDigest = true;
    } else if (a === '--all') {
      opts.days = null;
      opts.date = null;
    } else if (a === '--days' && args[i + 1]) {
      opts.days = parseInt(args[++i], 10);
    } else if (a === '--date' && args[i + 1]) {
      opts.date = args[++i];
    } else if (a === '--model' && args[i + 1]) {
      opts.model = args[++i];
    } else if (a === '--top' && args[i + 1]) {
      opts.top = parseInt(args[++i], 10);
    } else if (a === '--json') {
      opts.format = 'json';
    } else if (a === '--csv') {
      opts.format = 'csv';
    } else if (a === '--markdown' || a === '--md') {
      opts.format = 'markdown';
    } else if (a === '--help' || a === '-h') {
      console.log(`Usage: token_stats.mjs [options]
Options:
  --today           Show today's usage (local timezone)
  --yesterday       Show yesterday's usage (local timezone)
  --daily-digest    Generate yesterday's daily digest with day-over-day comparison & top sessions
  --days <N>        Show last N days (e.g. --days 7, --days 30)
  --date YYYY-MM-DD Show usage for a specific local date
  --all             Show all available history (default)
  --model <filter>  Filter by model ID or display name substring
  --top <N>         Number of top conversations to include (default: 15)
  --markdown        Output Markdown tables (default)
  --json            Output structured JSON
  --csv             Output CSV (day x model rows)`);
      process.exit(0);
    }
  }

  if (opts.dailyDigest) {
    const targetDate = opts.date || shiftDateKey(getLocalTodayKey(), -1);
    const prevDate = shiftDateKey(targetDate, -1);
    const [yStats, prevStats] = await Promise.all([
      collectTokenStats({ date: targetDate, model: opts.model, topConversationsLimit: 10 }),
      collectTokenStats({ date: prevDate, model: opts.model, topConversationsLimit: 5 }),
    ]);
    if (opts.format === 'json') {
      console.log(JSON.stringify({ yesterday: yStats, previousDay: prevStats }, null, 2));
    } else {
      console.log(renderDailyDigest(yStats, prevStats));
    }
    return;
  }

  const stats = await collectTokenStats({
    days: opts.days,
    date: opts.date,
    model: opts.model,
    topConversationsLimit: opts.top,
  });

  if (opts.format === 'json') {
    console.log(JSON.stringify(stats, null, 2));
  } else if (opts.format === 'csv') {
    process.stdout.write(renderCsv(stats));
  } else {
    console.log(renderMarkdownReport(stats));
  }
}

const isDirectRun =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
