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
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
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
  'gemini-4-carbon-low': 'Gemini 4 Carbon (Low)',
  'gemini-4-hydrogen-tiered-xhigh': 'Gemini 4 Hydrogen Tiered (XHigh)',
  'gemini-4-hydrogen-tiered-high': 'Gemini 4 Hydrogen Tiered (High)',
  'gemini-4-hydrogen-xhigh': 'Gemini 4 Hydrogen (XHigh)',
  'gemini-4-hydrogen-high': 'Gemini 4 Hydrogen (High)',
  'gemini-4-hydrogen-medium': 'Gemini 4 Hydrogen (Medium)',
  'gemini-4-hydrogen-low': 'Gemini 4 Hydrogen (Low)',
  'gemini-4-argon-high': 'Gemini 4 Argon (High)',
  'gemini-4-argon-medium': 'Gemini 4 Argon (Medium)',
  'gemini-3.8-flash-high': 'Gemini 3.8 Flash (High)',
  'gemini-3.8-flash-medium': 'Gemini 3.8 Flash (Medium)',
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
  'gemini-pro-orchestrator-neon': 'Orchestrator (Neon)',
  'claude-opus-5-5-high': 'Claude Opus 5.5 (High)',
  'claude-opus-5-5-medium': 'Claude Opus 5.5 (Medium)',
  'claude-sonnet-5-5-high': 'Claude Sonnet 5.5 (High)',
  'claude-sonnet-5-5-medium': 'Claude Sonnet 5.5 (Medium)',
  'gemini-3': 'Gemini 3.1 Pro',
  'unknown': 'Unknown Model',
};

// ---------------------------------------------------------------------------
// Plugin data directory & configurable pricing (${PLUGIN_DATA}/pricing.json)
// ---------------------------------------------------------------------------
export function getPluginDataDir() {
  return (
    process.env.TOKEN_TRACKER_DATA_DIR ||
    process.env.ANTIGRAVITY_PLUGIN_DATA_DIR ||
    join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'token-tracker')
  );
}

export function getPricingFilePath() {
  return join(getPluginDataDir(), 'pricing.json');
}

export function getQuotaFilePath() {
  return join(getPluginDataDir(), 'quota.json');
}

function getDiskCachePath() {
  return join(getPluginDataDir(), 'transcript-cache-v1.json');
}

let quotaState = {
  loadedPath: '',
  mtimeMs: -1,
  config: { limit5hUsd: 0, limitWeeklyUsd: 0, pool: 'gemini' },
};

function reloadQuotaConfigIfNeeded() {
  const quotaPath = getQuotaFilePath();
  let mtimeMs = 0;
  try {
    mtimeMs = statSync(quotaPath).mtimeMs;
  } catch {
    mtimeMs = 0;
  }
  if (quotaState.loadedPath === quotaPath && quotaState.mtimeMs === mtimeMs) {
    return;
  }
  let config = { limit5hUsd: 0, limitWeeklyUsd: 0, pool: 'gemini' };
  if (mtimeMs > 0) {
    try {
      const raw = JSON.parse(readFileSync(quotaPath, 'utf-8'));
      const l5 = Number(raw?.limit5hUsd);
      const lw = Number(raw?.limitWeeklyUsd);
      const pool = raw?.pool === 'all' ? 'all' : 'gemini';
      config = {
        limit5hUsd: Number.isFinite(l5) && l5 > 0 ? Math.round(l5 * 100) / 100 : 0,
        limitWeeklyUsd: Number.isFinite(lw) && lw > 0 ? Math.round(lw * 100) / 100 : 0,
        pool,
      };
    } catch {
      // Ignore malformed quota.json
    }
  }
  quotaState = { loadedPath: quotaPath, mtimeMs, config };
  aggCache.clear();
}

export function getQuotaConfig() {
  reloadQuotaConfigIfNeeded();
  return {
    path: quotaState.loadedPath,
    mtimeMs: quotaState.mtimeMs,
    ...quotaState.config,
  };
}

export function saveQuotaConfig(input = {}) {
  const quotaPath = getQuotaFilePath();
  const dataDir = getPluginDataDir();
  const l5 = Number(input.limit5hUsd);
  const lw = Number(input.limitWeeklyUsd);
  const pool = input.pool === 'all' ? 'all' : 'gemini';
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    limit5hUsd: Number.isFinite(l5) && l5 > 0 ? Math.round(l5 * 100) / 100 : 0,
    limitWeeklyUsd: Number.isFinite(lw) && lw > 0 ? Math.round(lw * 100) / 100 : 0,
    pool,
  };
  mkdirSync(dataDir, { recursive: true });
  const tmpPath = `${quotaPath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf-8');
  renameSync(tmpPath, quotaPath);
  quotaState.mtimeMs = -1;
  reloadQuotaConfigIfNeeded();
  return getQuotaConfig();
}

function sanitizePricingEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const input = Number(entry.input);
  const cacheRead = Number(entry.cacheRead);
  const output = Number(entry.output);
  if (!Number.isFinite(input) || input < 0) return null;
  if (!Number.isFinite(cacheRead) || cacheRead < 0) return null;
  if (!Number.isFinite(output) || output < 0) return null;
  return { input, cacheRead, output };
}

let pricingState = {
  loadedPath: '',
  mtimeMs: -1,
  models: {},
  sortedKeys: [],
};

function reloadPricingOverridesIfNeeded() {
  const pricingPath = getPricingFilePath();
  let mtimeMs = 0;
  try {
    mtimeMs = statSync(pricingPath).mtimeMs;
  } catch {
    mtimeMs = 0;
  }
  if (pricingState.loadedPath === pricingPath && pricingState.mtimeMs === mtimeMs) {
    return;
  }
  const models = {};
  if (mtimeMs > 0) {
    try {
      const raw = JSON.parse(readFileSync(pricingPath, 'utf-8'));
      const source = raw && typeof raw.models === 'object' && raw.models ? raw.models : raw;
      if (source && typeof source === 'object') {
        for (const [k, v] of Object.entries(source)) {
          if (k === 'version' || k === 'updatedAt' || k === 'note') continue;
          const clean = sanitizePricingEntry(v);
          if (clean && k.trim()) {
            models[k.trim().toLowerCase()] = clean;
          }
        }
      }
    } catch {
      // Ignore malformed user pricing.json and fall back to defaults.
    }
  }
  pricingState = {
    loadedPath: pricingPath,
    mtimeMs,
    models,
    sortedKeys: Object.keys(models).sort((a, b) => b.length - a.length),
  };
  aggCache.clear();
}

export function getPricingOverrides() {
  reloadPricingOverridesIfNeeded();
  return {
    path: pricingState.loadedPath,
    mtimeMs: pricingState.mtimeMs,
    models: { ...pricingState.models },
  };
}

export function savePricingOverrides(modelsMap = {}) {
  const pricingPath = getPricingFilePath();
  const dataDir = getPluginDataDir();
  const cleanModels = {};
  if (modelsMap && typeof modelsMap === 'object') {
    for (const [k, v] of Object.entries(modelsMap)) {
      const clean = sanitizePricingEntry(v);
      if (clean && k.trim()) {
        cleanModels[k.trim().toLowerCase()] = clean;
      }
    }
  }
  mkdirSync(dataDir, { recursive: true });
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    note: 'Custom model pricing in USD per 1M tokens: input (uncached), cacheRead, output. Keys match exact model IDs or case-insensitive substrings.',
    models: cleanModels,
  };
  const tmpPath = `${pricingPath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf-8');
  renameSync(tmpPath, pricingPath);
  pricingState.mtimeMs = -1;
  reloadPricingOverridesIfNeeded();
  return getPricingOverrides();
}

// Official public Standard API reference pricing (USD per 1M tokens: input, cacheRead, output).
// Thinking effort levels (Low/Medium/High/XHigh) share the same per-token rate per model family.
// Sources: ai.google.dev/gemini-api/docs/pricing & Anthropic API pricing (Standard tier).
export function getDefaultPricingPerMillion(modelId) {
  const id = String(modelId || '').toLowerCase();
  if (id.includes('opus')) return { input: 4.0, cacheRead: 0.2, output: 20.0 };
  if (id.includes('sonnet')) return { input: 2.0, cacheRead: 0.1, output: 10.0 };
  if (id.includes('carbon') || id.includes('argon')) {
    // Standard rate ($4/$0.20/$20 effective Dec 1, 2026; intro $2/$0.10/$10 through Nov 30, 2026)
    return { input: 4.0, cacheRead: 0.2, output: 20.0 };
  }
  if (id.includes('neon') || id.includes('orchestrator')) {
    return { input: 3.0, cacheRead: 0.15, output: 15.0 };
  }
  if (id.includes('hydrogen')) {
    return { input: 1.5, cacheRead: 0.075, output: 7.5 };
  }
  if (id.includes('flash-lite')) {
    return { input: 0.3, cacheRead: 0.03, output: 2.5 };
  }
  if (id.includes('3.8-flash') || id.includes('flash')) {
    return { input: 0.75, cacheRead: 0.075, output: 3.75 };
  }
  if (id.includes('gemini-3')) {
    return { input: 2.0, cacheRead: 0.2, output: 12.0 };
  }
  return { input: 2.0, cacheRead: 0.1, output: 10.0 };
}

export function getPricingFamily(modelId) {
  const id = String(modelId || '').trim().toLowerCase();
  if (!id || id === 'unknown') return { key: 'unknown', displayName: 'Unknown Model' };
  if (id.includes('claude-opus-5-5') || id.includes('opus-5-5')) {
    return { key: 'claude-opus-5-5', displayName: 'Claude Opus 5.5' };
  }
  if (id.includes('claude-sonnet-5-5') || id.includes('sonnet-5-5')) {
    return { key: 'claude-sonnet-5-5', displayName: 'Claude Sonnet 5.5' };
  }
  if (id.includes('claude-opus-4-6')) {
    return { key: 'claude-opus-4-6', displayName: 'Claude Opus 4.6' };
  }
  if (id.includes('claude-sonnet-4-6')) {
    return { key: 'claude-sonnet-4-6', displayName: 'Claude Sonnet 4.6' };
  }
  if (id.includes('gemini-4-carbon')) {
    return { key: 'gemini-4-carbon', displayName: 'Gemini 4 Carbon' };
  }
  if (id.includes('gemini-4-argon')) {
    return { key: 'gemini-4-argon', displayName: 'Gemini 4 Argon' };
  }
  if (id.includes('gemini-4-neon') || id.includes('orchestrator-neon')) {
    return { key: 'gemini-4-neon', displayName: 'Gemini 4 Neon' };
  }
  if (id.includes('gemini-4-hydrogen')) {
    return { key: 'gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen' };
  }
  if (id.includes('gemini-3.8-flash')) {
    return { key: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash' };
  }
  if (id.includes('gemini-3.5-flash-lite')) {
    return { key: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite' };
  }
  if (id === 'gemini-3' || id.includes('gemini-3.1-pro')) {
    return { key: 'gemini-3.1-pro', displayName: 'Gemini 3.1 Pro' };
  }
  const baseKey = id.replace(/(?:-tiered)?-(?:xhigh|high|medium|low)$/i, '');
  return { key: baseKey, displayName: formatModelDisplayName(baseKey) };
}

function lookupPricingWithMeta(modelId) {
  if (pricingState.mtimeMs === -1) reloadPricingOverridesIfNeeded();
  const id = String(modelId || '').toLowerCase();
  const family = getPricingFamily(id);
  const def = getDefaultPricingPerMillion(family.key);
  if (pricingState.models[id]) {
    return { ...pricingState.models[id], isCustom: true, matchedRule: id, defaultPricing: def };
  }
  if (pricingState.models[family.key]) {
    return { ...pricingState.models[family.key], isCustom: true, matchedRule: family.key, defaultPricing: def };
  }
  for (const key of pricingState.sortedKeys) {
    if (id.includes(key) || family.key.includes(key)) {
      return { ...pricingState.models[key], isCustom: true, matchedRule: key, defaultPricing: def };
    }
  }
  return { ...def, isCustom: false, matchedRule: null, defaultPricing: def };
}

export function getModelPricingPerMillion(modelId) {
  const p = lookupPricingWithMeta(modelId);
  return { input: p.input, cacheRead: p.cacheRead, output: p.output };
}

export function estimateCostUsd(modelId, inputTokens, cacheReadTokens, outputTokens) {
  const p = getModelPricingPerMillion(modelId);
  const freshCostUsd = ((inputTokens || 0) * p.input + (outputTokens || 0) * p.output) / 1_000_000;
  const cacheCostUsd = ((cacheReadTokens || 0) * p.cacheRead) / 1_000_000;
  const estCostUsd = freshCostUsd + cacheCostUsd;
  const savedByCacheUsd = ((cacheReadTokens || 0) * Math.max(0, p.input - p.cacheRead)) / 1_000_000;
  return { estCostUsd, freshCostUsd, savedByCacheUsd };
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

// Per-file parse cache keyed by path -> { mtimeMs, size, convId, product, snippet, records }
const fileCache = new Map();
let diskCacheLoaded = false;
let diskCacheDirty = false;
let cacheMutationSeq = 0;

// In-memory O(1) aggregation cache keyed by query options -> { snapshotSig, stats }
const aggCache = new Map();
const MAX_AGG_CACHE = 16;

// Optional SQLite metadata cache for conversation titles & parent links
let metaCache = { loadedAt: 0, byId: new Map() };

function getTimezoneKey() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
  return `${tz}:${new Date().getTimezoneOffset()}`;
}

function hydrateDiskCacheOnce(tzKey) {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  const cachePath = getDiskCachePath();
  try {
    if (!existsSync(cachePath)) return;
    const raw = JSON.parse(readFileSync(cachePath, 'utf-8'));
    if (!raw || raw.v !== 1 || raw.tz !== tzKey || !raw.files || typeof raw.files !== 'object') {
      return;
    }
    for (const [filePath, entry] of Object.entries(raw.files)) {
      if (!entry || !Array.isArray(entry.r)) continue;
      const convId = entry.c || '';
      const product = entry.p || 'antigravity';
      const snippet = entry.u || '';
      const records = entry.r.map((row) => ({
        conversationId: convId,
        product,
        createdAt: row[7] || '',
        tsMs: row[0] || 0,
        date: row[1] || '',
        hour: row[2] || 0,
        model: row[3] || 'unknown',
        inputTokens: row[4] || 0,
        cacheReadTokens: row[5] || 0,
        outputTokens: row[6] || 0,
        firstUserSnippet: snippet,
      }));
      fileCache.set(filePath, {
        mtimeMs: entry.m || 0,
        size: entry.s || 0,
        convId,
        product,
        snippet,
        records,
      });
    }
  } catch {
    // Non-fatal: corrupt or unreadable cache simply rebuilds incrementally.
  }
}

function flushDiskCacheIfDirty(tzKey) {
  if (!diskCacheDirty) return;
  diskCacheDirty = false;
  const cachePath = getDiskCachePath();
  const dataDir = getPluginDataDir();
  try {
    mkdirSync(dataDir, { recursive: true });
    const filesObj = {};
    for (const [filePath, entry] of fileCache.entries()) {
      filesObj[filePath] = {
        m: entry.mtimeMs,
        s: entry.size,
        c: entry.convId,
        p: entry.product,
        u: entry.snippet,
        r: entry.records.map((r) => [
          r.tsMs,
          r.date,
          r.hour,
          r.model,
          r.inputTokens,
          r.cacheReadTokens,
          r.outputTokens,
          r.createdAt,
        ]),
      };
    }
    const tmpPath = `${cachePath}.${process.pid}.tmp`;
    writeFileSync(tmpPath, JSON.stringify({ v: 1, tz: tzKey, files: filesObj }), 'utf-8');
    renameSync(tmpPath, cachePath);
  } catch {
    // Non-fatal if plugin data directory is read-only.
  }
}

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
  let clean = first.trim();
  if (clean.startsWith('file://')) {
    try {
      clean = fileURLToPath(clean);
    } catch {
      clean = clean.replace(/^file:\/\//, '');
      try {
        clean = decodeURIComponent(clean);
      } catch {}
    }
  }
  clean = clean.replace(/[/\\]+$/, '');
  if (!clean) return null;
  const parts = clean.split(/[/\\]+/).filter(Boolean);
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

function parseTranscriptFile(filePath, convId, product, preStat = null) {
  let st = preStat;
  if (!st) {
    try {
      st = statSync(filePath);
    } catch {
      if (fileCache.delete(filePath)) {
        diskCacheDirty = true;
        cacheMutationSeq += 1;
      }
      return [];
    }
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
      createdAt: obj.created_at,
      tsMs,
      date: dateKey,
      hour: toLocalHour(obj.created_at),
      model: modelId,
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

  fileCache.set(filePath, {
    mtimeMs: st.mtimeMs,
    size: st.size,
    convId,
    product,
    snippet: firstUserSnippet,
    records,
  });
  diskCacheDirty = true;
  cacheMutationSeq += 1;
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
    freshCostUsd: 0,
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
  const { estCostUsd, freshCostUsd, savedByCacheUsd } = estimateCostUsd(
    rec.model,
    rec.inputTokens,
    rec.cacheReadTokens,
    rec.outputTokens
  );
  bucket.estCostUsd += estCostUsd;
  bucket.freshCostUsd += freshCostUsd;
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
  target.freshCostUsd += src.freshCostUsd;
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
    freshCostUsd: Number(bucket.freshCostUsd.toFixed(4)),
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

  reloadPricingOverridesIfNeeded();
  reloadQuotaConfigIfNeeded();
  const tzKey = getTimezoneKey();
  hydrateDiskCacheOnce(tzKey);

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
  const sevenDaysAgoMs = nowMs - 7 * 86400 * 1000;

  // Phase 1: Ultra-fast stat scan & incremental parse (1 statSync per file; 0 reads for unchanged files)
  const seenFiles = new Set();
  const scannedEntries = [];
  let latestMtime = 0;
  let totalBytes = 0;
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
      let st;
      try {
        st = statSync(transcriptPath);
      } catch {
        continue;
      }
      totalTranscriptFiles += 1;
      totalBytes += st.size;
      if (st.mtimeMs > latestMtime) latestMtime = st.mtimeMs;
      seenFiles.add(transcriptPath);
      const recs = parseTranscriptFile(transcriptPath, convId, product, st);
      if (recs.length > 0) {
        scannedEntries.push({ convId, recs });
      }
    }
  }

  // Evict deleted files from cache
  for (const k of fileCache.keys()) {
    if (!seenFiles.has(k)) {
      fileCache.delete(k);
      diskCacheDirty = true;
      cacheMutationSeq += 1;
    }
  }

  // Persist incremental transcript cache to disk if any file changed
  flushDiskCacheIfDirty(tzKey);

  // Phase 2: O(1) aggregation fast path when nothing changed since last query
  const rolling5hMinute = Math.floor(nowMs / 60_000);
  const snapshotSig = `${totalTranscriptFiles}|${Math.floor(latestMtime)}|${totalBytes}|${cacheMutationSeq}|${today}|${metaCache.loadedAt}|${pricingState.mtimeMs}|${quotaState.mtimeMs}|${rolling5hMinute}`;
  const aggKey = JSON.stringify([
    days ?? null,
    date ?? null,
    modelFilter ?? null,
    workspaceFilter ?? null,
    searchFilter ?? null,
    topConversationsLimit,
  ]);
  const cachedAgg = aggCache.get(aggKey);
  if (cachedAgg && cachedAgg.snapshotSig === snapshotSig) {
    return cachedAgg.stats;
  }

  const rolling5hBucket = emptyBucket();
  const rolling5hGeminiBucket = emptyBucket();
  const rolling7dBucket = emptyBucket();
  const rolling7dGeminiBucket = emptyBucket();
  const allRecords = [];
  const calendarStartDate = shiftDateKey(today, -372);
  const calendarByDayMap = new Map(); // date -> { total: bucket, models: Map<model, bucket> }
  let calendarTotalTokens = 0;
  const allSeenModels = new Set();

  for (const { convId, recs } of scannedEntries) {
    const lineage = getLineage(convId);
    if (workspaceFilter) {
      const wsKey = lineage.workspace?.path || '__unassigned__';
      const wsName = lineage.workspace?.name || '';
      if (wsKey !== workspaceFilter && wsName !== workspaceFilter) {
        continue;
      }
    }

    for (const r of recs) {
      allSeenModels.add(r.model);
      const isClaude = String(r.model || '').toLowerCase().includes('claude');
      const recTs = r.tsMs || Date.parse(r.createdAt) || 0;
      if (recTs >= fiveHoursAgoMs && recTs <= nowMs + 60_000) {
        if (!isClaude) addRecordToBucket(rolling5hGeminiBucket, r);
      }
      if (recTs >= sevenDaysAgoMs && recTs <= nowMs + 60_000) {
        addRecordToBucket(rolling7dBucket, r);
        if (!isClaude) addRecordToBucket(rolling7dGeminiBucket, r);
      }

      if (modelFilter) {
        const disp = formatModelDisplayName(r.model).toLowerCase();
        if (!r.model.toLowerCase().includes(modelFilter) && !disp.includes(modelFilter)) {
          continue;
        }
      }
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
  const rolling5hGemini = finalizeBucket(rolling5hGeminiBucket);
  const rolling7d = finalizeBucket(rolling7dBucket);
  const rolling7dGemini = finalizeBucket(rolling7dGeminiBucket);
  const roleSplit = {
    main: finalizeBucket(mainRoleBucket),
    subagent: finalizeBucket(subagentRoleBucket),
  };

  // Build active model pricing catalog grouped by model family (effort levels share the same rate)
  const pricingCatalog = {};
  const familyMap = new Map();
  for (const mId of allSeenModels) {
    const fam = getPricingFamily(mId);
    if (!familyMap.has(fam.key)) familyMap.set(fam.key, fam.displayName);
  }
  for (const customKey of Object.keys(pricingState.models)) {
    if (!familyMap.has(customKey)) {
      const fam = getPricingFamily(customKey);
      familyMap.set(customKey, fam.key === customKey ? fam.displayName : customKey);
    }
  }
  for (const [famKey, displayName] of familyMap.entries()) {
    const meta = lookupPricingWithMeta(famKey);
    pricingCatalog[famKey] = {
      displayName,
      input: meta.input,
      cacheRead: meta.cacheRead,
      output: meta.output,
      isCustom: meta.isCustom,
      matchedRule: meta.matchedRule,
      defaultPricing: meta.defaultPricing,
    };
  }

  const quota = {
    path: getQuotaFilePath(),
    ...quotaState.config,
  };

  const etag = `v5:${totalTranscriptFiles}:${Math.floor(latestMtime)}:${Math.floor(pricingState.mtimeMs)}:${Math.floor(quotaState.mtimeMs)}:${totals.totalTokens}:${rolling5h.totalTokens}:${rolling7d.totalTokens}:${calendarTotalTokens}:${totals.calls}:${startDate || ''}:${endDate || ''}:${modelFilter || ''}:${workspaceFilter || ''}:${searchFilter || ''}`;

  const result = {
    generatedAt: new Date().toISOString(),
    today,
    timezone: tz,
    tzOffset,
    filter: { days, date, startDate, endDate, model, workspace, search },
    scannedFiles: totalTranscriptFiles,
    etag,
    pricing: {
      path: getPricingFilePath(),
      overrideCount: Object.keys(pricingState.models).length,
      overrides: { ...pricingState.models },
      models: pricingCatalog,
    },
    quota,
    totals,
    rolling5h,
    rolling5hGemini,
    rolling7d,
    rolling7dGemini,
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

  if (aggCache.size >= MAX_AGG_CACHE) {
    const oldestKey = aggCache.keys().next().value;
    aggCache.delete(oldestKey);
  }
  aggCache.set(aggKey, { snapshotSig, stats: result });

  return result;
}

/**
 * Reverse-calculate estimated 100% 5-hour and weekly quota budgets (in USD)
 * from the remaining % and refresh countdown shown in Antigravity Settings.
 */
export async function calibrateQuotaFromRemaining(input = {}) {
  await collectTokenStats({ days: 1, topConversationsLimit: 1 });
  const nowMs = Date.now();
  const H5 = 5 * 3600 * 1000;
  const D7 = 7 * 86400 * 1000;
  const pool = input.pool === 'all' ? 'all' : 'gemini';

  function sumCostBetween(startMs, endMs) {
    let usd = 0;
    let totalTokens = 0;
    let calls = 0;
    for (const entry of fileCache.values()) {
      for (const r of entry.records) {
        const ts = r.tsMs || Date.parse(r.createdAt) || 0;
        if (ts < startMs || ts > endMs) continue;
        const isClaude = String(r.model || '').toLowerCase().includes('claude');
        if (pool === 'gemini' && isClaude) continue;
        const { estCostUsd } = estimateCostUsd(r.model, r.inputTokens, r.cacheReadTokens, r.outputTokens);
        usd += estCostUsd;
        totalTokens += r.inputTokens + r.cacheReadTokens + r.outputTokens;
        calls += 1;
      }
    }
    return { usd: Number(usd.toFixed(2)), totalTokens, calls };
  }

  const out = { pool, estimate5h: null, estimateWeekly: null };

  const rem5 = Number(input.remaining5hPct);
  const ref5Min = Number(input.refresh5hMinutes);
  if (Number.isFinite(rem5) && rem5 >= 0 && rem5 < 100 && Number.isFinite(ref5Min) && ref5Min >= 0 && ref5Min <= 300) {
    const usedRatio = (100 - rem5) / 100;
    const elapsedMs = H5 - ref5Min * 60 * 1000;
    const startMs = nowMs - Math.max(60 * 1000, elapsedMs);
    const spent = sumCostBetween(startMs, nowMs);
    if (spent.usd > 0 && usedRatio > 0) {
      out.estimate5h = {
        windowStart: new Date(startMs).toISOString(),
        spentUsd: spent.usd,
        spentTokens: spent.totalTokens,
        calls: spent.calls,
        usedPct: Number((usedRatio * 100).toFixed(1)),
        estimatedLimitUsd: Math.round(spent.usd / usedRatio),
      };
    }
  }

  const remW = Number(input.remainingWeeklyPct);
  const refWHrs = Number(input.refreshWeeklyHours);
  if (Number.isFinite(remW) && remW >= 0 && remW < 100 && Number.isFinite(refWHrs) && refWHrs >= 0 && refWHrs <= 168) {
    const usedRatio = (100 - remW) / 100;
    const elapsedMs = D7 - refWHrs * 3600 * 1000;
    const startMs = nowMs - Math.max(60 * 1000, elapsedMs);
    const spent = sumCostBetween(startMs, nowMs);
    if (spent.usd > 0 && usedRatio > 0) {
      out.estimateWeekly = {
        windowStart: new Date(startMs).toISOString(),
        spentUsd: spent.usd,
        spentTokens: spent.totalTokens,
        calls: spent.calls,
        usedPct: Number((usedRatio * 100).toFixed(1)),
        estimatedLimitUsd: Math.round(spent.usd / usedRatio),
      };
    }
  }

  return out;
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
