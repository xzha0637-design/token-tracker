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
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { atomicWriteJson, atomicWriteText } from './lib/atomic-fs.mjs';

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
    process.env.PLUGIN_DATA ||
    process.env.ANTIGRAVITY_PLUGIN_DATA_DIR ||
    join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'token-tracker')
  );
}

export function getPricingFilePath() {
  return join(getPluginDataDir(), 'pricing.json');
}

function getDiskCachePath() {
  return join(getPluginDataDir(), 'transcript-cache-v5.json');
}

function getLegacyV4DiskCachePath() {
  return join(getPluginDataDir(), 'transcript-cache-v4.json');
}

function getLegacyV3DiskCachePath() {
  return join(getPluginDataDir(), 'transcript-cache-v3.json');
}

function getLiveStatusPath() {
  return join(getPluginDataDir(), 'live-status.json');
}

function getUiPrefsPath() {
  return join(getPluginDataDir(), 'ui-prefs.json');
}

let uiPrefsCache = { path: '', mtimeMs: -1, data: { lang: null, codexCollabEnabled: true, codexAutoSyncMinutes: 0 } };

export function getUiPrefs() {
  const p = getUiPrefsPath();
  let mtimeMs = 0;
  try {
    mtimeMs = statSync(p).mtimeMs;
  } catch {
    mtimeMs = 0;
  }
  if (uiPrefsCache.path === p && uiPrefsCache.mtimeMs === mtimeMs) {
    return uiPrefsCache.data;
  }
  let lang = null;
  let codexCollabEnabled = true;
  let codexAutoSyncMinutes = 0;
  if (mtimeMs > 0) {
    try {
      const parsed = JSON.parse(readFileSync(p, 'utf8'));
      const raw = String(parsed?.lang || '').toLowerCase();
      if (raw === 'zh' || raw === 'en') lang = raw;
      if (typeof parsed?.codexCollabEnabled === 'boolean') {
        codexCollabEnabled = parsed.codexCollabEnabled;
      }
      const mins = Number(parsed?.codexAutoSyncMinutes);
      if (Number.isFinite(mins) && mins >= 0) {
        codexAutoSyncMinutes = Math.min(1440, Math.floor(mins));
      }
    } catch {}
  }
  const data = { lang, codexCollabEnabled, codexAutoSyncMinutes };
  uiPrefsCache = { path: p, mtimeMs, data };
  return data;
}

export function getSavedLangPreference() {
  return getUiPrefs().lang;
}

export function isCodexCollabEnabled() {
  return getUiPrefs().codexCollabEnabled !== false;
}

export function saveUiPrefs(patch = {}) {
  const prev = getUiPrefs();
  const nextLang =
    patch.lang !== undefined
      ? String(patch.lang || '').toLowerCase().startsWith('zh')
        ? 'zh'
        : 'en'
      : prev.lang;
  const nextCollab =
    patch.codexCollabEnabled !== undefined ? Boolean(patch.codexCollabEnabled) : prev.codexCollabEnabled;
  const nextAutoSync =
    patch.codexAutoSyncMinutes !== undefined
      ? Math.max(0, Math.min(1440, Math.floor(Number(patch.codexAutoSyncMinutes) || 0)))
      : prev.codexAutoSyncMinutes || 0;
  const p = getUiPrefsPath();
  const payload = {
    ...(nextLang ? { lang: nextLang } : {}),
    codexCollabEnabled: nextCollab,
    codexAutoSyncMinutes: nextAutoSync,
    updatedAt: new Date().toISOString(),
  };
  atomicWriteJson(p, payload);
  uiPrefsCache = {
    path: p,
    mtimeMs: -1,
    data: { lang: nextLang, codexCollabEnabled: nextCollab, codexAutoSyncMinutes: nextAutoSync },
  };
  return { path: p, lang: nextLang, codexCollabEnabled: nextCollab, codexAutoSyncMinutes: nextAutoSync };
}

export function saveLangPreference(lang) {
  return saveUiPrefs({ lang });
}

export function resolveLang(explicitLang = null, fallbackLocale = null) {
  const raw =
    explicitLang ||
    process.env.TOKEN_TRACKER_LANG ||
    getSavedLangPreference() ||
    fallbackLocale ||
    process.env.LC_ALL ||
    process.env.LANG ||
    Intl.DateTimeFormat().resolvedOptions().locale ||
    'en';
  return String(raw).toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

export function formatSourceLabel(product, lang = 'zh') {
  const p = String(product || 'antigravity').toLowerCase();
  if (p === 'antigravity') return 'Antigravity App';
  if (p === 'antigravity-ide') return 'Antigravity IDE';
  if (p === 'antigravity-cli') return 'Antigravity CLI';
  if (p === 'claude-code') return 'Claude Code';
  if (p === 'codex-cli') return 'Codex CLI';
  if (p === 'gemini-cli') return 'Gemini CLI';
  return product || (lang === 'en' ? 'Unknown Client' : '未知客户端');
}

export function estimateTextTokens(text) {
  if (!text || typeof text !== 'string') return 0;
  const len = text.length;
  if (len === 0) return 0;
  let cjk = 0;
  if (len <= 2048) {
    for (let i = 0; i < len; i++) {
      if (text.charCodeAt(i) > 0x2e80) cjk += 1;
    }
  } else {
    // Stride-sample ~512 evenly spaced characters for large texts (<0.5% error, 20-50x faster)
    const step = (len / 512) | 0;
    let sampled = 0;
    let sampledCjk = 0;
    for (let i = 0; i < len; i += step) {
      sampled += 1;
      if (text.charCodeAt(i) > 0x2e80) sampledCjk += 1;
    }
    cjk = sampled > 0 ? Math.round((sampledCjk / sampled) * len) : 0;
  }
  return Math.ceil(cjk * 0.85 + (len - cjk) / 3.8);
}

function estimateJsonValueTokens(val, depth = 0) {
  if (val === null || val === undefined) return 1;
  const t = typeof val;
  if (t === 'string') return estimateTextTokens(val) + 1;
  if (t === 'number' || t === 'boolean') return 2;
  if (depth >= 4) return 4;
  if (Array.isArray(val)) {
    let sum = 2;
    for (let i = 0; i < val.length; i++) {
      sum += estimateJsonValueTokens(val[i], depth + 1);
    }
    return sum;
  }
  if (t === 'object') {
    let sum = 2;
    for (const k in val) {
      if (Object.prototype.hasOwnProperty.call(val, k)) {
        sum += Math.ceil(k.length / 3.8) + 2 + estimateJsonValueTokens(val[k], depth + 1);
      }
    }
    return sum;
  }
  return 1;
}

function estimateToolCallsTokens(toolCalls) {
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < toolCalls.length; i++) {
    sum += estimateJsonValueTokens(toolCalls[i], 0);
  }
  return sum;
}

export function getModelContextLimits(modelId) {
  const id = String(modelId || '').toLowerCase();
  if (id.includes('claude-opus-4') || id.includes('claude-sonnet-4') || id.includes('claude-3')) {
    return { apiWindow: 200_000, compactAt: 180_000, label: '200K 窗口 / 180K 压缩线' };
  }
  if (id.includes('gpt-5') || id.includes('codex') || id.includes('gpt-6')) {
    return { apiWindow: 272_000, compactAt: 230_000, label: '272K 窗口 / ~230K 压缩线' };
  }
  if (id.includes('o3') || id.includes('o4')) {
    return { apiWindow: 200_000, compactAt: 180_000, label: '200K 窗口 / 180K 压缩线' };
  }
  if (id.includes('gpt-4.1')) {
    return { apiWindow: 1_000_000, compactAt: 512_000, label: '1M 窗口 / ~512K 自动压缩线' };
  }
  if (id.includes('opus-5-5') || id.includes('sonnet-5-5')) {
    return { apiWindow: 1_000_000, compactAt: 512_000, label: '1M 窗口 / ~512K 自动压缩线' };
  }
  if (id.includes('gemini-4') || id.includes('orchestrator')) {
    return { apiWindow: 1_000_000, compactAt: 512_000, label: '1M 窗口 / ~512K 自动压缩线' };
  }
  if (id.includes('gemini-3')) {
    return { apiWindow: 1_000_000, compactAt: 512_000, label: '1M 窗口 / ~512K 自动压缩线' };
  }
  return { apiWindow: 1_000_000, compactAt: 512_000, label: '1M 窗口 / ~512K 自动压缩线' };
}

function normalizeToolCallName(tc) {
  if (!tc || typeof tc !== 'object') return 'unknown_tool';
  const raw = String(tc.name || '').trim() || 'unknown_tool';
  if (raw === 'call_mcp_tool' && tc.args && typeof tc.args === 'object') {
    const srv = String(tc.args.ServerName || tc.args.server_name || '').trim();
    const tn = String(tc.args.ToolName || tc.args.tool_name || '').trim();
    if (srv && tn) return `mcp:${srv}/${tn}`;
    if (tn) return `mcp:${tn}`;
  }
  return raw;
}

export function classifyToolCategory(toolName) {
  const n = String(toolName || '').toLowerCase();
  if (n.startsWith('mcp:') || n.startsWith('mcp_')) return 'mcp';
  if (
    n === 'invoke_subagent' ||
    n === 'define_subagent' ||
    n === 'manage_subagents' ||
    n === 'send_message' ||
    n === 'swarm' ||
    n === 'read_board' ||
    n === 'post'
  ) {
    return 'subagent';
  }
  return 'builtin';
}

function estimateOutputSplit(obj, outputTokens) {
  const out = Number(outputTokens) || 0;
  if (out <= 0) return { thinkingTokens: 0, toolCallTokens: 0, replyTokens: 0 };
  const tf = Array.isArray(obj.truncated_fields) && obj.truncated_fields.length > 0 ? obj.truncated_fields : null;
  const truncContent = tf ? tf.includes('content') : false;
  const truncTools = tf ? tf.includes('tool_calls') : false;
  const contentStr = typeof obj.content === 'string' ? obj.content : '';
  const cTok = estimateTextTokens(contentStr);

  if (truncContent || truncTools) {
    const tcTok = estimateToolCallsTokens(obj.tool_calls);
    const tSumTok = typeof obj.thinking === 'string' && obj.thinking.length > 0
      ? estimateTextTokens(obj.thinking)
      : 0;
    const estThink =
      tSumTok > 0 ? Math.min(Math.round(out * 0.45), tSumTok * 3) : 0;
    const rem = Math.max(0, out - estThink);
    if (truncTools && !truncContent) {
      const replyTokens = Math.min(rem, cTok);
      return {
        thinkingTokens: estThink,
        replyTokens,
        toolCallTokens: Math.max(0, rem - replyTokens),
      };
    }
    if (truncContent && !truncTools) {
      const toolCallTokens = Math.min(rem, tcTok);
      return {
        thinkingTokens: estThink,
        toolCallTokens,
        replyTokens: Math.max(0, rem - toolCallTokens),
      };
    }
    const visSum = Math.max(1, cTok + tcTok);
    const replyTokens = Math.round((rem * cTok) / visSum);
    return {
      thinkingTokens: estThink,
      replyTokens,
      toolCallTokens: Math.max(0, rem - replyTokens),
    };
  }

  const replyTokens = Math.min(out, cTok);
  const remAfterReply = out - replyTokens;
  const tcTok = remAfterReply > 0 ? estimateToolCallsTokens(obj.tool_calls) : 0;
  const toolCallTokens = Math.min(remAfterReply, tcTok);
  const thinkingTokens = Math.max(0, remAfterReply - toolCallTokens);
  return { thinkingTokens, toolCallTokens, replyTokens };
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
const pricingMemo = new Map();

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
  pricingMemo.clear();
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
  atomicWriteText(pricingPath, JSON.stringify(payload, null, 2) + '\n');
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
  if (id.includes('haiku')) return { input: 0.8, cacheRead: 0.08, output: 4.0 };
  if (id.includes('gpt-6')) {
    return { input: 3.0, cacheRead: 0.3, output: 18.0 };
  }
  if (id.includes('gpt-5') || id.includes('codex')) {
    return { input: 2.5, cacheRead: 0.25, output: 15.0 };
  }
  if (id.includes('gpt-4.1')) {
    return { input: 2.0, cacheRead: 0.5, output: 8.0 };
  }
  if (id.includes('o3') || id.includes('o4-mini')) {
    return { input: 1.5, cacheRead: 0.375, output: 6.0 };
  }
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
  if (pricingState.mtimeMs === -1) reloadPricingOverridesIfNeeded();
  const key = modelId || 'unknown';
  let cached = pricingMemo.get(key);
  if (!cached) {
    const p = lookupPricingWithMeta(key);
    cached = { input: p.input, cacheRead: p.cacheRead, output: p.output };
    pricingMemo.set(key, cached);
  }
  return cached;
}

export function estimateCostUsd(modelId, inputTokens, cacheReadTokens, outputTokens, cacheWriteTokens = 0) {
  const p = getModelPricingPerMillion(modelId);
  const cwRate = p.input * 1.25; // Anthropic standard 5m cache write = 1.25x input rate
  const freshCostUsd =
    ((inputTokens || 0) * p.input + (cacheWriteTokens || 0) * cwRate + (outputTokens || 0) * p.output) / 1_000_000;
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
    .map((p) => {
      const lo = p.toLowerCase();
      if (lo === 'gpt') return 'GPT';
      if (lo === 'ai') return 'AI';
      return /^\d/.test(p) ? p : p[0].toUpperCase() + p.slice(1);
    })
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

// Per-file parse cache keyed by path -> { mtimeMs, size, ino, byteOffset, convId, product, snippet, workspacePath, lastSettingsModel, lastExplicitModel, firstExplicitModel, records }
const fileCache = new Map();
let diskCacheLoaded = false;
let diskCacheDirty = false;
let lastDiskFlushMs = 0;
let obsoleteCachesCleaned = false;
let cacheMutationSeq = 0;

// In-memory O(1) aggregation cache keyed by query options -> { snapshotSig, stats }
const aggCache = new Map();
const MAX_AGG_CACHE = 16;

// Short-TTL Phase-1 directory/stat snapshot (dual-slot: agy vs xagent so source toggles don't thrash)
const phase1ScanCacheMap = new Map();
const PHASE1_SCAN_TTL_MS = 2500;
const ROLLUP_AGE_MS = 6 * 3600 * 1000;
const FROZEN_SUBAGENT_AGE_MS = 24 * 3600 * 1000;
const FROZEN_ANY_AGE_MS = 7 * 24 * 3600 * 1000;
const FULL_STAT_REVERIFY_MS = 10 * 60 * 1000;
let lastFullStatSweepMs = 0;

// In-memory mirror of <1 KB live-status.json for ~30ms CLI statusLine fast hits
let liveStatusMem = null;
let lastLiveStatusWriteMs = 0;

function compactFileEntryIfEligible(entry, nowMs) {
  if (!entry || entry.compacted || !Array.isArray(entry.records) || entry.records.length === 0) {
    return false;
  }
  if (!entry.mtimeMs || nowMs - entry.mtimeMs < ROLLUP_AGE_MS) return false;
  const cutoff = nowMs - ROLLUP_AGE_MS;
  for (let i = 0; i < entry.records.length; i++) {
    if ((entry.records[i].tsMs || 0) >= cutoff) return false;
  }

  const rollupMap = new Map();
  const toolMap = new Map();

  for (const r of entry.records) {
    const rKey = `${r.date}|${r.hour}|${r.model}`;
    const rCalls = r.calls || 1;
    const rCtx = r.lastContextTokens ?? r.inputTokens + r.cacheReadTokens;
    const rTs = r.tsMs || 0;
    const rFirstTs = r.firstTsMs || rTs;
    let bucket = rollupMap.get(rKey);
    if (!bucket) {
      bucket = {
        conversationId: entry.convId,
        product: entry.product,
        workspacePath: entry.workspacePath || '',
        createdAt: '',
        tsMs: rTs,
        firstTsMs: rFirstTs,
        date: r.date,
        hour: r.hour,
        model: r.model,
        inputTokens: r.inputTokens,
        cacheReadTokens: r.cacheReadTokens,
        outputTokens: r.outputTokens,
        thinkingTokens: r.thinkingTokens || 0,
        toolCallTokens: r.toolCallTokens || 0,
        replyTokens: r.replyTokens || 0,
        calls: rCalls,
        lastContextTokens: rCtx,
        tools: [],
        firstUserSnippet: entry.snippet || r.firstUserSnippet || '',
      };
      rollupMap.set(rKey, bucket);
    } else {
      bucket.inputTokens += r.inputTokens;
      bucket.cacheReadTokens += r.cacheReadTokens;
      bucket.outputTokens += r.outputTokens;
      bucket.thinkingTokens += r.thinkingTokens || 0;
      bucket.toolCallTokens += r.toolCallTokens || 0;
      bucket.replyTokens += r.replyTokens || 0;
      bucket.calls += rCalls;
      if (rFirstTs && (!bucket.firstTsMs || rFirstTs < bucket.firstTsMs)) {
        bucket.firstTsMs = rFirstTs;
      }
      if (rTs >= bucket.tsMs) {
        bucket.tsMs = rTs;
        bucket.lastContextTokens = rCtx;
      }
    }

    if (Array.isArray(r.tools) && r.tools.length > 0) {
      const nTools = r.tools.length;
      const shareIn = r.inputTokens / nTools;
      const shareCr = r.cacheReadTokens / nTools;
      const shareOut = r.outputTokens / nTools;
      const seenInTurn = new Set();
      for (const toolName of r.tools) {
        const tKey = `${r.date}|${r.model}|${toolName}`;
        let te = toolMap.get(tKey);
        if (!te) {
          te = {
            date: r.date,
            model: r.model,
            tool: toolName,
            calls: 0,
            turns: 0,
            inputTokens: 0,
            cacheReadTokens: 0,
            outputTokens: 0,
          };
          toolMap.set(tKey, te);
        }
        te.calls += 1;
        if (!seenInTurn.has(toolName)) {
          te.turns += 1;
          seenInTurn.add(toolName);
        }
        te.inputTokens += shareIn;
        te.cacheReadTokens += shareCr;
        te.outputTokens += shareOut;
      }
    }
  }

  entry.records = [...rollupMap.values()];
  entry.toolRollups = [...toolMap.values()].map((te) => ({
    date: te.date,
    model: te.model,
    tool: te.tool,
    calls: te.calls,
    turns: te.turns,
    inputTokens: Math.round(te.inputTokens),
    cacheReadTokens: Math.round(te.cacheReadTokens),
    outputTokens: Math.round(te.outputTokens),
  }));
  entry.compacted = true;
  entry.byteOffset = 0;
  return true;
}

function getPrimaryBrainDirMtimeMs(appDirs = null) {
  const dirs = appDirs || findAntigravityAppDirs();
  let sum = 0;
  for (const d of dirs) {
    try {
      sum += Math.floor(statSync(join(d, 'brain')).mtimeMs);
    } catch {}
  }
  return sum;
}

function writeLiveStatusSnapshot({ today = null, todayTotals = null, ctx = null, force = false } = {}) {
  const now = Date.now();
  if (!force && now - lastLiveStatusWriteMs < 2500) return;
  const curToday = today || getLocalTodayKey();
  const base =
    liveStatusMem && liveStatusMem.today === curToday
      ? { ...liveStatusMem }
      : { v: 1, today: curToday, writtenAt: now, brainDirMtimeMs: 0, todayTotals: null, latestConv: null };

  base.writtenAt = now;
  base.brainDirMtimeMs = getPrimaryBrainDirMtimeMs();
  if (todayTotals) {
    base.todayTotals = {
      totalTokens: todayTotals.totalTokens || 0,
      estCostUsd: todayTotals.estCostUsd || 0,
      cacheHitRate: todayTotals.cacheHitRate || 0,
      calls: todayTotals.calls || 0,
    };
    base.todayWrittenAt = now;
  }
  if (ctx && ctx.found && ctx.conversationId) {
    // Locate transcript path & current mtime/size for O(1) validation on statusLine read
    let checkPath = null;
    let mtimeMs = 0;
    let size = 0;
    for (const appDir of findAntigravityAppDirs()) {
      const logsDir = join(appDir, 'brain', ctx.conversationId, '.system_generated', 'logs');
      const fullP = join(logsDir, 'transcript_full.jsonl');
      const compactP = join(logsDir, 'transcript.jsonl');
      try {
        const s = statSync(fullP);
        checkPath = fullP;
        mtimeMs = Math.floor(s.mtimeMs);
        size = s.size;
        break;
      } catch {}
      try {
        const s = statSync(compactP);
        checkPath = compactP;
        mtimeMs = Math.floor(s.mtimeMs);
        size = s.size;
        break;
      } catch {}
    }
    if (checkPath) {
      base.latestConv = {
        conversationId: ctx.conversationId,
        checkPath,
        mtimeMs,
        size,
        modelDisplayName: ctx.modelDisplayName,
        model: ctx.model,
        context: ctx.context,
      };
    }
  }
  if (!base.todayTotals && !base.latestConv) return;
  liveStatusMem = base;
  lastLiveStatusWriteMs = now;
  try {
    const dataDir = getPluginDataDir();
    mkdirSync(dataDir, { recursive: true });
    const p = getLiveStatusPath();
    const tmp = `${p}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(base), 'utf-8');
    renameSync(tmp, p);
  } catch {}
}

function readLiveStatusFast({ convId = null, transcriptPath = null, source = null } = {}) {
  if (source) return null;
  try {
    const p = getLiveStatusPath();
    if (!existsSync(p)) return null;
    const snap = JSON.parse(readFileSync(p, 'utf-8'));
    const today = getLocalTodayKey();
    if (!snap || snap.v !== 1 || snap.today !== today || !snap.todayTotals || !snap.latestConv) {
      return null;
    }
    const lc = snap.latestConv;
    if (convId && lc.conversationId !== convId && !lc.conversationId.startsWith(convId)) {
      return null;
    }
    if (transcriptPath && dirname(transcriptPath) !== dirname(lc.checkPath)) {
      return null;
    }
    // 2 O(1) statSync guards: brain dir (new chats) + active transcript file (new turns)
    const curBrainMtime = getPrimaryBrainDirMtimeMs();
    if (curBrainMtime !== snap.brainDirMtimeMs) return null;
    const st = statSync(lc.checkPath);
    if (Math.floor(st.mtimeMs) !== lc.mtimeMs || st.size !== lc.size) return null;
    // Also expire todayTotals after 20s in case another concurrent chat updated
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

// Optional SQLite metadata cache for conversation titles & parent links (mtime/WAL guarded)
let metaCache = { loadedAt: 0, sig: '', byId: new Map() };

function readAppendedCompleteLines(filePath, startOffset, fileSize) {
  const delta = fileSize - startOffset;
  if (delta <= 0) return { lines: [], nextOffset: startOffset };
  const buf = Buffer.allocUnsafe(delta);
  let fd;
  let bytesRead = 0;
  try {
    fd = openSync(filePath, 'r');
    while (bytesRead < delta) {
      const n = readSync(fd, buf, bytesRead, delta - bytesRead, startOffset + bytesRead);
      if (n <= 0) break;
      bytesRead += n;
    }
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
  if (bytesRead <= 0) return { lines: [], nextOffset: startOffset };
  const slice = buf.subarray(0, bytesRead);
  const lastNl = slice.lastIndexOf(0x0a);
  if (lastNl === -1) {
    return { lines: [], nextOffset: startOffset };
  }
  const text = slice.subarray(0, lastNl).toString('utf-8');
  return {
    lines: text.split('\n'),
    nextOffset: startOffset + lastNl + 1,
  };
}

let cachedTzKey = '';
let cachedTzAt = 0;
function getTimezoneKey() {
  const now = Date.now();
  if (cachedTzKey && now - cachedTzAt < 60_000) return cachedTzKey;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
  cachedTzKey = `${tz}:${new Date().getTimezoneOffset()}`;
  cachedTzAt = now;
  return cachedTzKey;
}

function hydrateDiskCacheOnce(tzKey) {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  const v5Path = getDiskCachePath();
  const v4Path = getLegacyV4DiskCachePath();
  const v3Path = getLegacyV3DiskCachePath();
  const cachePath = existsSync(v5Path)
    ? v5Path
    : existsSync(v4Path)
      ? v4Path
      : existsSync(v3Path)
        ? v3Path
        : null;
  if (!cachePath) return;
  try {
    const raw = JSON.parse(readFileSync(cachePath, 'utf-8'));
    if (!raw || raw.tz !== tzKey || !raw.files || typeof raw.files !== 'object') {
      return;
    }

    if (raw.v === 5) {
      const modelsTbl = Array.isArray(raw.models) ? raw.models : [];
      const toolsTbl = Array.isArray(raw.tools) ? raw.tools : [];
      const datesTbl = Array.isArray(raw.dates) ? raw.dates : [];
      for (const [filePath, entry] of Object.entries(raw.files)) {
        if (!entry) continue;
        const convId = entry.c || '';
        const product = entry.p || 'antigravity';
        const snippet = entry.u || '';
        const wsPath = entry.w || '';
        if (Array.isArray(entry.k)) {
          // Lossless compacted rollup entry (~10x fewer rows than raw per-call records)
          const records = entry.k.map((row) => ({
            conversationId: convId,
            product,
            workspacePath: wsPath,
            createdAt: '',
            date: datesTbl[row[0]] || '',
            hour: row[1] || 0,
            model: modelsTbl[row[2]] || 'unknown',
            calls: row[3] || 1,
            inputTokens: row[4] || 0,
            cacheReadTokens: row[5] || 0,
            outputTokens: row[6] || 0,
            thinkingTokens: row[7] || 0,
            toolCallTokens: row[8] || 0,
            replyTokens: row[9] || 0,
            tsMs: row[10] || 0,
            firstTsMs: row[11] || row[10] || 0,
            lastContextTokens: row[12] || 0,
            tools: [],
            firstUserSnippet: snippet,
          }));
          const toolRollups = Array.isArray(entry.t)
            ? entry.t.map((tr) => ({
                date: datesTbl[tr[0]] || '',
                model: modelsTbl[tr[1]] || 'unknown',
                tool: toolsTbl[tr[2]] || 'unknown_tool',
                calls: tr[3] || 0,
                turns: tr[4] || 0,
                inputTokens: tr[5] || 0,
                cacheReadTokens: tr[6] || 0,
                outputTokens: tr[7] || 0,
              }))
            : [];
          fileCache.set(filePath, {
            mtimeMs: entry.m || 0,
            size: entry.s || 0,
            convId,
            product,
            snippet,
            workspacePath: wsPath,
            compacted: true,
            records,
            toolRollups,
          });
        } else if (Array.isArray(entry.r)) {
          const records = entry.r.map((row) => {
            const toolIdxs = row[10];
            const tools = Array.isArray(toolIdxs)
              ? toolIdxs.map((idx) => toolsTbl[idx] || 'unknown_tool')
              : [];
            return {
              conversationId: convId,
              product,
              workspacePath: wsPath,
              createdAt: '',
              tsMs: row[0] || 0,
              date: datesTbl[row[1]] || '',
              hour: row[2] || 0,
              model: modelsTbl[row[3]] || 'unknown',
              inputTokens: row[4] || 0,
              cacheReadTokens: row[5] || 0,
              outputTokens: row[6] || 0,
              thinkingTokens: row[7] || 0,
              toolCallTokens: row[8] || 0,
              replyTokens: row[9] || 0,
              tools,
              firstUserSnippet: snippet,
            };
          });
          fileCache.set(filePath, {
            mtimeMs: entry.m || 0,
            size: entry.s || 0,
            ino: entry.i || 0,
            byteOffset: entry.o || 0,
            lastSettingsModel: entry.sm || null,
            lastExplicitModel: entry.em || null,
            firstExplicitModel: entry.fm || null,
            convId,
            product,
            snippet,
            workspacePath: wsPath,
            compacted: false,
            records,
          });
        }
      }
      return;
    }

    if (raw.v === 4) {
      const modelsTbl = Array.isArray(raw.models) ? raw.models : [];
      const toolsTbl = Array.isArray(raw.tools) ? raw.tools : [];
      const datesTbl = Array.isArray(raw.dates) ? raw.dates : [];
      for (const [filePath, entry] of Object.entries(raw.files)) {
        if (!entry || !Array.isArray(entry.r)) continue;
        const convId = entry.c || '';
        const product = entry.p || 'antigravity';
        const snippet = entry.u || '';
        const wsPath = entry.w || '';
        const records = entry.r.map((row) => {
          const toolIdxs = row[10];
          const tools = Array.isArray(toolIdxs)
            ? toolIdxs.map((idx) => toolsTbl[idx] || 'unknown_tool')
            : [];
          return {
            conversationId: convId,
            product,
            workspacePath: wsPath,
            createdAt: '',
            tsMs: row[0] || 0,
            date: datesTbl[row[1]] || '',
            hour: row[2] || 0,
            model: modelsTbl[row[3]] || 'unknown',
            inputTokens: row[4] || 0,
            cacheReadTokens: row[5] || 0,
            outputTokens: row[6] || 0,
            thinkingTokens: row[7] || 0,
            toolCallTokens: row[8] || 0,
            replyTokens: row[9] || 0,
            tools,
            firstUserSnippet: snippet,
          };
        });
        fileCache.set(filePath, {
          mtimeMs: entry.m || 0,
          size: entry.s || 0,
          convId,
          product,
          snippet,
          workspacePath: wsPath,
          compacted: false,
          records,
        });
      }
      diskCacheDirty = true;
      return;
    }

    // Seamless one-time upgrade from v3 cache (avoids reparsing all transcripts on upgrade)
    if (raw.v === 3) {
      for (const [filePath, entry] of Object.entries(raw.files)) {
        if (!entry || !Array.isArray(entry.r)) continue;
        const convId = entry.c || '';
        const product = entry.p || 'antigravity';
        const snippet = entry.u || '';
        const wsPath = entry.w || '';
        const records = entry.r.map((row) => ({
          conversationId: convId,
          product,
          workspacePath: wsPath,
          createdAt: row[7] || '',
          tsMs: row[0] || 0,
          date: row[1] || '',
          hour: row[2] || 0,
          model: row[3] || 'unknown',
          inputTokens: row[4] || 0,
          cacheReadTokens: row[5] || 0,
          outputTokens: row[6] || 0,
          thinkingTokens: row[8] || 0,
          toolCallTokens: row[9] || 0,
          replyTokens: row[10] || 0,
          tools: Array.isArray(row[11]) ? row[11] : [],
          firstUserSnippet: snippet,
        }));
        fileCache.set(filePath, {
          mtimeMs: entry.m || 0,
          size: entry.s || 0,
          convId,
          product,
          snippet,
          workspacePath: wsPath,
          compacted: false,
          records,
        });
      }
      diskCacheDirty = true;
    }
  } catch {
    // Non-fatal: corrupt or unreadable cache simply rebuilds incrementally.
  }
}

function flushDiskCacheIfDirty(tzKey, { force = false } = {}) {
  const now = Date.now();
  // Automatically compact any newly aged-out (>6h) files into lossless rollups
  for (const entry of fileCache.values()) {
    if (compactFileEntryIfEligible(entry, now)) {
      diskCacheDirty = true;
    }
  }
  if (!diskCacheDirty) return;
  if (
    !force &&
    process.env.TOKEN_TRACKER_LONG_LIVED === '1' &&
    lastDiskFlushMs > 0 &&
    now - lastDiskFlushMs < 30_000
  ) {
    return;
  }
  diskCacheDirty = false;
  lastDiskFlushMs = now;
  const cachePath = getDiskCachePath();
  const dataDir = getPluginDataDir();
  try {
    mkdirSync(dataDir, { recursive: true });
    // v5 string-interning + 10x lossless rollups for completed (>6h) sessions
    const modelsTbl = [];
    const modelIdx = new Map();
    const internModel = (m) => {
      const k = m || 'unknown';
      let i = modelIdx.get(k);
      if (i === undefined) {
        i = modelsTbl.length;
        modelsTbl.push(k);
        modelIdx.set(k, i);
      }
      return i;
    };
    const toolsTbl = [];
    const toolIdx = new Map();
    const internTool = (t) => {
      let i = toolIdx.get(t);
      if (i === undefined) {
        i = toolsTbl.length;
        toolsTbl.push(t);
        toolIdx.set(t, i);
      }
      return i;
    };
    const datesTbl = [];
    const dateIdx = new Map();
    const internDate = (d) => {
      const k = d || '';
      let i = dateIdx.get(k);
      if (i === undefined) {
        i = datesTbl.length;
        datesTbl.push(k);
        dateIdx.set(k, i);
      }
      return i;
    };

    const filesObj = {};
    for (const [filePath, entry] of fileCache.entries()) {
      const item = {
        m: entry.mtimeMs,
        s: entry.size,
        c: entry.convId,
      };
      if (entry.compacted) {
        item.k = entry.records.map((r) => [
          internDate(r.date),
          r.hour,
          internModel(r.model),
          r.calls || 1,
          r.inputTokens,
          r.cacheReadTokens,
          r.outputTokens,
          r.thinkingTokens || 0,
          r.toolCallTokens || 0,
          r.replyTokens || 0,
          r.tsMs || 0,
          r.firstTsMs || r.tsMs || 0,
          r.lastContextTokens || 0,
        ]);
        if (Array.isArray(entry.toolRollups) && entry.toolRollups.length > 0) {
          item.t = entry.toolRollups.map((tr) => [
            internDate(tr.date),
            internModel(tr.model),
            internTool(tr.tool),
            tr.calls,
            tr.turns,
            tr.inputTokens,
            tr.cacheReadTokens,
            tr.outputTokens,
          ]);
        }
      } else {
        item.r = entry.records.map((r) => {
          const row = [
            r.tsMs,
            internDate(r.date),
            r.hour,
            internModel(r.model),
            r.inputTokens,
            r.cacheReadTokens,
            r.outputTokens,
          ];
          const hasTools = r.tools && r.tools.length > 0;
          const th = r.thinkingTokens || 0;
          const tc = r.toolCallTokens || 0;
          const rp = r.replyTokens || 0;
          if (hasTools) {
            row.push(th, tc, rp, r.tools.map(internTool));
          } else if (rp) {
            row.push(th, tc, rp);
          } else if (tc) {
            row.push(th, tc);
          } else if (th) {
            row.push(th);
          }
          return row;
        });
      }
      if (entry.product && entry.product !== 'antigravity') item.p = entry.product;
      if (entry.snippet) item.u = entry.snippet;
      if (entry.workspacePath) item.w = entry.workspacePath;
      if (!entry.compacted) {
        if (entry.byteOffset > 0) item.o = entry.byteOffset;
        if (entry.ino) item.i = entry.ino;
        if (entry.lastSettingsModel) item.sm = entry.lastSettingsModel;
        if (entry.lastExplicitModel) item.em = entry.lastExplicitModel;
        if (entry.firstExplicitModel) item.fm = entry.firstExplicitModel;
      }
      filesObj[filePath] = item;
    }
    atomicWriteJson(cachePath, { v: 5, tz: tzKey, models: modelsTbl, tools: toolsTbl, dates: datesTbl, files: filesObj }, 0);
    if (!obsoleteCachesCleaned) {
      obsoleteCachesCleaned = true;
      for (const oldFile of [
        'transcript-cache-v1.json',
        'transcript-cache-v2.json',
        'transcript-cache-v3.json',
        'transcript-cache-v4.json',
      ]) {
        try {
          const p = join(dataDir, oldFile);
          if (existsSync(p)) unlinkSync(p);
        } catch {}
      }
    }
  } catch {
    // Non-fatal if plugin data directory is read-only.
  }
}

export function flushDiskCacheNow() {
  flushDiskCacheIfDirty(getTimezoneKey(), { force: true });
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
  const sigParts = [];
  for (const dir of appDataDirs) {
    const dbPath = join(dir, 'conversation_summaries.db');
    let dbSig = '0:0';
    let walSig = '0:0';
    try {
      const s = statSync(dbPath);
      dbSig = `${Math.floor(s.mtimeMs)}:${s.size}`;
    } catch {}
    try {
      const ws = statSync(`${dbPath}-wal`);
      walSig = `${Math.floor(ws.mtimeMs)}:${ws.size}`;
    } catch {}
    sigParts.push(`${dbSig}/${walSig}`);
  }
  const sig = sigParts.join('|');
  if (sig && metaCache.sig === sig && metaCache.byId.size > 0) {
    return metaCache.byId;
  }
  const now = Date.now();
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
  metaCache = { loadedAt: now, sig, byId };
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

  // O(deltaBytes) incremental tail-read when the active append-only transcript grew
  const canTailRead =
    cached &&
    !cached.compacted &&
    cached.byteOffset > 0 &&
    st.size > cached.byteOffset &&
    (st.ino === 0 || !cached.ino || cached.ino === st.ino);

  let lines;
  let nextOffset = st.size;
  let records;
  let lastSettingsModel;
  let lastExplicitModel;
  let firstExplicitModel;
  let firstUserSnippet;

  if (canTailRead) {
    try {
      const appended = readAppendedCompleteLines(filePath, cached.byteOffset, st.size);
      lines = appended.lines;
      nextOffset = appended.nextOffset;
      records = cached.records;
      lastSettingsModel = cached.lastSettingsModel || null;
      lastExplicitModel = cached.lastExplicitModel || null;
      firstExplicitModel = cached.firstExplicitModel || null;
      firstUserSnippet = cached.snippet || '';
    } catch {
      lines = null;
    }
  }

  if (!lines) {
    let buf;
    try {
      buf = readFileSync(filePath);
    } catch {
      return [];
    }
    const lastNl = buf.lastIndexOf(0x0a);
    if (lastNl >= 0) {
      nextOffset = lastNl + 1;
      lines = buf.toString('utf-8', 0, lastNl).split('\n');
    } else {
      nextOffset = 0;
      lines = buf.toString('utf-8').split('\n');
    }
    records = [];
    lastSettingsModel = null;
    lastExplicitModel = null;
    firstExplicitModel = null;
    firstUserSnippet = '';
  }

  const prevLen = records.length;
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
    const { thinkingTokens, toolCallTokens, replyTokens } = estimateOutputSplit(obj, outputTokens);
    const tools =
      Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0
        ? obj.tool_calls.map((tc) => normalizeToolCallName(tc))
        : [];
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
      thinkingTokens,
      toolCallTokens,
      replyTokens,
      tools,
      firstUserSnippet,
    });
  }

  // Backfill firstUserSnippet & resolve leading 'unknown' steps from firstExplicitModel
  if ((firstUserSnippet || firstExplicitModel) && (prevLen === 0 || records.length > prevLen)) {
    const startIdx = prevLen === 0 ? 0 : prevLen;
    for (let i = startIdx; i < records.length; i++) {
      const r = records[i];
      if (firstUserSnippet && !r.firstUserSnippet) r.firstUserSnippet = firstUserSnippet;
      if (firstExplicitModel && r.model === 'unknown') r.model = firstExplicitModel;
    }
  }

  fileCache.set(filePath, {
    mtimeMs: st.mtimeMs,
    size: st.size,
    ino: st.ino || 0,
    byteOffset: nextOffset,
    convId,
    product,
    snippet: firstUserSnippet,
    workspacePath: '',
    lastSettingsModel,
    lastExplicitModel,
    firstExplicitModel,
    compacted: false,
    records,
  });
  diskCacheDirty = true;
  cacheMutationSeq += 1;
  return records;
}

// ---------------------------------------------------------------------------
// Cross-Agent Read-Only Log Parsers (Claude Code & OpenAI Codex CLI)
// ---------------------------------------------------------------------------
function parseClaudeCodeFile(filePath, preStat) {
  const cached = fileCache.get(filePath);
  if (cached && cached.mtimeMs === preStat.mtimeMs && cached.size === preStat.size) {
    return cached.records;
  }
  let text;
  try {
    text = readFileSync(filePath, 'utf-8');
  } catch {
    return [];
  }
  const convId = `claude:${basename(filePath, '.jsonl')}`;
  let firstUserSnippet = '';
  let workspacePath = '';
  const dedupByMsgId = new Map();
  const sequential = [];

  for (const line of text.split('\n')) {
    if (!line || line.length < 2) continue;
    const isUsage = line.includes('"usage"');
    const isUser = !firstUserSnippet && line.includes('"user"');
    if (!isUsage && !isUser) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (!workspacePath && typeof obj.cwd === 'string' && obj.cwd.trim()) {
      workspacePath = obj.cwd.trim();
    }
    if (!firstUserSnippet && obj.type === 'user') {
      const content = obj.message?.content;
      const raw =
        typeof content === 'string'
          ? content
          : Array.isArray(content)
            ? content.find((c) => c?.type === 'text')?.text || ''
            : '';
      if (raw.trim()) firstUserSnippet = raw.replace(/\s+/g, ' ').trim().slice(0, 80);
    }
    if (!isUsage) continue;
    const msg = obj.message;
    const usage = msg?.usage || obj.usage;
    if (!usage || typeof usage !== 'object') continue;
    const inp = Number(usage.input_tokens) || 0;
    const cacheWrite = Number(usage.cache_creation_input_tokens) || 0;
    const cacheRead = Number(usage.cache_read_input_tokens) || 0;
    const out = Number(usage.output_tokens) || 0;
    if (inp === 0 && cacheWrite === 0 && cacheRead === 0 && out === 0) continue;
    const tsIso = obj.timestamp || new Date(preStat.mtimeMs).toISOString();
    const dateKey = toLocalDateKey(tsIso);
    if (!dateKey) continue;
    const modelId = normalizeModelId(msg?.model || obj.model || 'claude-sonnet');
    const contentBlocks = Array.isArray(msg?.content) ? msg.content : [];
    const tools = [];
    let thinkChars = 0;
    let tcChars = 0;
    let replyChars = 0;
    for (const blk of contentBlocks) {
      if (!blk || typeof blk !== 'object') continue;
      if (blk.type === 'tool_use' && blk.name) {
        tools.push(String(blk.name));
        tcChars += JSON.stringify(blk.input || {}).length + String(blk.name).length;
      } else if (blk.type === 'thinking') {
        thinkChars += String(blk.thinking || '').length;
      } else if (blk.type === 'text') {
        replyChars += String(blk.text || '').length;
      }
    }
    const cTok = Math.ceil(replyChars / 3.5);
    const tcTok = Math.ceil(tcChars / 3.8);
    const replyTokens = Math.min(out, cTok);
    const toolCallTokens = Math.min(Math.max(0, out - replyTokens), tcTok);
    const thinkingTokens =
      thinkChars > 0 ? Math.max(0, out - replyTokens - toolCallTokens) : 0;

    const rec = {
      conversationId: convId,
      product: 'claude-code',
      workspacePath,
      createdAt: tsIso,
      tsMs: Date.parse(tsIso) || preStat.mtimeMs,
      date: dateKey,
      hour: toLocalHour(tsIso),
      model: modelId,
      inputTokens: inp,
      cacheWriteTokens: cacheWrite,
      cacheReadTokens: cacheRead,
      outputTokens: out,
      thinkingTokens,
      toolCallTokens,
      replyTokens: thinkingTokens === 0 ? Math.max(0, out - toolCallTokens) : replyTokens,
      tools,
      firstUserSnippet,
    };
    const msgKey = obj.requestId || msg?.id;
    if (msgKey) dedupByMsgId.set(msgKey, rec);
    else sequential.push(rec);
  }

  const records = [...dedupByMsgId.values(), ...sequential].map((r) => ({
    ...r,
    workspacePath: r.workspacePath || workspacePath,
    firstUserSnippet: r.firstUserSnippet || firstUserSnippet,
  }));
  fileCache.set(filePath, {
    mtimeMs: preStat.mtimeMs,
    size: preStat.size,
    convId,
    product: 'claude-code',
    snippet: firstUserSnippet,
    workspacePath,
    records,
  });
  diskCacheDirty = true;
  cacheMutationSeq += 1;
  return records;
}

function parseCodexSessionFile(filePath, preStat) {
  const cached = fileCache.get(filePath);
  if (cached && cached.mtimeMs === preStat.mtimeMs && cached.size === preStat.size) {
    return cached.records;
  }
  let text;
  try {
    text = readFileSync(filePath, 'utf-8');
  } catch {
    return [];
  }
  let convId = `codex:${basename(filePath, '.jsonl')}`;
  let workspacePath = '';
  let currentModel = 'gpt-5-codex';
  let firstUserSnippet = '';
  let prevTotal = null;
  const records = [];

  for (const line of text.split('\n')) {
    if (!line || line.length < 2) continue;
    if (
      !line.includes('session_meta') &&
      !line.includes('turn_context') &&
      !line.includes('token_count') &&
      !line.includes('user_message')
    ) {
      continue;
    }
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj.type === 'session_meta' && obj.payload) {
      if (obj.payload.id || obj.payload.session_id) {
        convId = `codex:${obj.payload.id || obj.payload.session_id}`;
      }
      if (typeof obj.payload.cwd === 'string' && obj.payload.cwd.trim()) {
        workspacePath = obj.payload.cwd.trim();
      }
      continue;
    }
    if (obj.type === 'turn_context' && obj.payload) {
      if (obj.payload.model) currentModel = String(obj.payload.model);
      if (!workspacePath && typeof obj.payload.cwd === 'string' && obj.payload.cwd.trim()) {
        workspacePath = obj.payload.cwd.trim();
      }
      continue;
    }
    if (obj.type === 'event_msg' && obj.payload?.type === 'user_message' && !firstUserSnippet) {
      const msg = String(obj.payload.message || '').replace(/\s+/g, ' ').trim();
      if (msg) firstUserSnippet = msg.slice(0, 80);
      continue;
    }
    if (obj.type === 'event_msg' && obj.payload?.type === 'token_count') {
      const info = obj.payload.info;
      if (!info) continue;
      let usage = info.last_token_usage;
      if (usage && info.total_token_usage) {
        // Keep prevTotal in sync even when last_token_usage is present so a later
        // fallback to total_token_usage never double-counts historical tokens.
        prevTotal = info.total_token_usage;
      } else if (!usage && info.total_token_usage) {
        const tot = info.total_token_usage;
        if (prevTotal) {
          usage = {
            input_tokens: Math.max(0, (tot.input_tokens || 0) - (prevTotal.input_tokens || 0)),
            cached_input_tokens: Math.max(
              0,
              (tot.cached_input_tokens || 0) - (prevTotal.cached_input_tokens || 0)
            ),
            output_tokens: Math.max(0, (tot.output_tokens || 0) - (prevTotal.output_tokens || 0)),
            reasoning_output_tokens: Math.max(
              0,
              (tot.reasoning_output_tokens || 0) - (prevTotal.reasoning_output_tokens || 0)
            ),
          };
        } else {
          usage = tot;
        }
        prevTotal = tot;
      }
      if (!usage) continue;
      const totalInp = Number(usage.input_tokens) || 0;
      const cacheRead = Number(usage.cached_input_tokens) || 0;
      const uncachedInp = Math.max(0, totalInp - cacheRead);
      const out = Number(usage.output_tokens) || 0;
      const reasoning = Math.min(out, Number(usage.reasoning_output_tokens) || 0);
      if (uncachedInp === 0 && cacheRead === 0 && out === 0) continue;
      const tsIso = obj.timestamp || new Date(preStat.mtimeMs).toISOString();
      const dateKey = toLocalDateKey(tsIso);
      if (!dateKey) continue;
      records.push({
        conversationId: convId,
        product: 'codex-cli',
        workspacePath,
        createdAt: tsIso,
        tsMs: Date.parse(tsIso) || preStat.mtimeMs,
        date: dateKey,
        hour: toLocalHour(tsIso),
        model: normalizeModelId(currentModel),
        inputTokens: uncachedInp,
        cacheReadTokens: cacheRead,
        outputTokens: out,
        thinkingTokens: reasoning,
        toolCallTokens: 0,
        replyTokens: Math.max(0, out - reasoning),
        tools: [],
        firstUserSnippet,
      });
    }
  }

  fileCache.set(filePath, {
    mtimeMs: preStat.mtimeMs,
    size: preStat.size,
    convId,
    product: 'codex-cli',
    snippet: firstUserSnippet,
    workspacePath,
    records,
  });
  diskCacheDirty = true;
  cacheMutationSeq += 1;
  return records;
}

function collectCrossAgentFiles() {
  const home = homedir();
  const found = [];

  // 1. Claude Code (~/.claude/projects/*/*.jsonl)
  const claudeRoot = join(home, '.claude', 'projects');
  if (existsSync(claudeRoot)) {
    try {
      for (const proj of readdirSync(claudeRoot, { withFileTypes: true })) {
        if (!proj.isDirectory()) continue;
        const projDir = join(claudeRoot, proj.name);
        for (const f of readdirSync(projDir, { withFileTypes: true })) {
          if (f.isFile() && f.name.endsWith('.jsonl')) {
            found.push({ type: 'claude-code', path: join(projDir, f.name) });
          }
        }
      }
    } catch {}
  }

  // 2. OpenAI Codex CLI (~/.codex/sessions/**/*.jsonl & ~/.codex/archived_sessions/**/*.jsonl)
  for (const subDir of ['sessions', 'archived_sessions']) {
    const codexRoot = join(home, '.codex', subDir);
    if (!existsSync(codexRoot)) continue;
    const walk = (dir, depth = 0) => {
      if (depth > 4) return;
      try {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, e.name);
          if (e.isDirectory()) walk(full, depth + 1);
          else if (e.isFile() && e.name.endsWith('.jsonl')) {
            found.push({ type: 'codex-cli', path: full });
          }
        }
      } catch {}
    };
    walk(codexRoot, 0);
  }

  return found;
}

function emptyBucket() {
  return {
    inputTokens: 0,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    toolCallTokens: 0,
    replyTokens: 0,
    freshTokens: 0,
    totalTokens: 0,
    estCostUsd: 0,
    freshCostUsd: 0,
    savedByCacheUsd: 0,
    calls: 0,
    _convs: new Set(),
  };
}

function addRecordToBucket(bucket, rec, preCost = null) {
  const cw = rec.cacheWriteTokens || 0;
  bucket.inputTokens += rec.inputTokens;
  bucket.cacheWriteTokens += cw;
  bucket.cacheReadTokens += rec.cacheReadTokens;
  bucket.outputTokens += rec.outputTokens;
  bucket.thinkingTokens += rec.thinkingTokens || 0;
  bucket.toolCallTokens += rec.toolCallTokens || 0;
  bucket.replyTokens += rec.replyTokens || 0;
  bucket.freshTokens += rec.inputTokens + cw + rec.outputTokens;
  bucket.totalTokens += rec.inputTokens + cw + rec.cacheReadTokens + rec.outputTokens;
  const cost =
    preCost ||
    estimateCostUsd(rec.model, rec.inputTokens, rec.cacheReadTokens, rec.outputTokens, cw);
  bucket.estCostUsd += cost.estCostUsd;
  bucket.freshCostUsd += cost.freshCostUsd;
  bucket.savedByCacheUsd += cost.savedByCacheUsd;
  bucket.calls += rec.calls || 1;
  bucket._convs.add(rec.conversationId);
}

function mergeBucketInto(target, src) {
  target.inputTokens += src.inputTokens;
  target.cacheWriteTokens += src.cacheWriteTokens || 0;
  target.cacheReadTokens += src.cacheReadTokens;
  target.outputTokens += src.outputTokens;
  target.thinkingTokens += src.thinkingTokens || 0;
  target.toolCallTokens += src.toolCallTokens || 0;
  target.replyTokens += src.replyTokens || 0;
  target.freshTokens += src.freshTokens;
  target.totalTokens += src.totalTokens;
  target.estCostUsd += src.estCostUsd;
  target.freshCostUsd += src.freshCostUsd;
  target.savedByCacheUsd += src.savedByCacheUsd;
  target.calls += src.calls;
  for (const id of src._convs) target._convs.add(id);
}

function finalizeBucket(bucket) {
  const cw = bucket.cacheWriteTokens || 0;
  const promptTotal = bucket.inputTokens + cw + bucket.cacheReadTokens;
  const outTotal = bucket.outputTokens;
  return {
    inputTokens: bucket.inputTokens + cw,
    cacheWriteTokens: cw,
    cacheReadTokens: bucket.cacheReadTokens,
    outputTokens: outTotal,
    thinkingTokens: bucket.thinkingTokens,
    toolCallTokens: bucket.toolCallTokens,
    replyTokens: bucket.replyTokens,
    thinkingShare: outTotal > 0 ? bucket.thinkingTokens / outTotal : 0,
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
    source = null,
    search = null,
    topConversationsLimit = 30,
    lightweight = false,
    forceRescan = false,
  } = options;

  reloadPricingOverridesIfNeeded();
  const tzKey = getTimezoneKey();
  hydrateDiskCacheOnce(tzKey);

  const appDirs = findAntigravityAppDirs();
  const convMeta = lightweight ? new Map() : await loadConversationMetadata(appDirs);
  const lineageCache = new Map();
  const getLineage = (convId, fallbackWsPath = '') => {
    const key = fallbackWsPath ? `${convId}|${fallbackWsPath}` : convId;
    if (!lineageCache.has(key)) {
      const base = resolveRootAndWorkspace(convId, convMeta);
      if (!base.workspace && fallbackWsPath) {
        const clean = fallbackWsPath.replace(/[/\\]+$/, '');
        const parts = clean.split(/[/\\]+/).filter(Boolean);
        base.workspace = { path: clean, name: parts[parts.length - 1] || clean };
      }
      lineageCache.set(key, base);
    }
    return lineageCache.get(key);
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
  const sourceFilter = source && typeof source === 'string' ? source.trim().toLowerCase() : null;
  const searchFilter = search && typeof search === 'string' ? search.trim().toLowerCase() : null;

  const nowMs = Date.now();
  const fiveHoursAgoMs = nowMs - 5 * 3600 * 1000;

  const needCrossAgentScan = Boolean(sourceFilter && !sourceFilter.startsWith('antigravity'));
  // Phase 1: Ultra-fast stat scan with 2.5s TTL snapshot for rapid filter/range switches
  const dirSig =
    appDirs
      .map((d) => {
        try {
          return `${d}:${Math.floor(statSync(join(d, 'brain')).mtimeMs)}`;
        } catch {
          return `${d}:0`;
        }
      })
      .join('|') + (needCrossAgentScan ? '|xagent' : '|agy');

  let scannedEntries;
  let latestMtime = 0;
  let totalBytes = 0;
  let totalTranscriptFiles = 0;

  const phase1SlotKey = needCrossAgentScan ? 'xagent' : 'agy';
  const phase1Slot = phase1ScanCacheMap.get(phase1SlotKey);
  if (
    !forceRescan &&
    phase1Slot &&
    phase1Slot.scannedAt > 0 &&
    phase1Slot.dirSig === dirSig &&
    nowMs - phase1Slot.scannedAt < PHASE1_SCAN_TTL_MS
  ) {
    scannedEntries = phase1Slot.scannedEntries;
    latestMtime = phase1Slot.latestMtime;
    totalBytes = phase1Slot.totalBytes;
    totalTranscriptFiles = phase1Slot.totalTranscriptFiles;
  } else {
    const seenFiles = new Set();
    scannedEntries = [];
    const needFullStatSweep =
      forceRescan ||
      (lastFullStatSweepMs > 0 && nowMs - lastFullStatSweepMs >= FULL_STAT_REVERIFY_MS);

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
        const cachedEntry = fileCache.get(transcriptPath);
        // O(active) cold-archive fast path: skip statSync on frozen completed subagents (>24h) or >7d sessions
        if (!needFullStatSweep && cachedEntry && cachedEntry.compacted) {
          const ageMs = nowMs - (cachedEntry.mtimeMs || 0);
          const isSub = Boolean(convMeta.get(convId)?.parentId);
          if ((isSub && ageMs >= FROZEN_SUBAGENT_AGE_MS) || ageMs >= FROZEN_ANY_AGE_MS) {
            totalTranscriptFiles += 1;
            totalBytes += cachedEntry.size || 0;
            if (cachedEntry.mtimeMs > latestMtime) latestMtime = cachedEntry.mtimeMs;
            seenFiles.add(transcriptPath);
            if (cachedEntry.records.length > 0) {
              scannedEntries.push({
                convId,
                product,
                recs: cachedEntry.records,
                toolRollups: cachedEntry.toolRollups || null,
              });
            }
            continue;
          }
        }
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
        const updatedEntry = fileCache.get(transcriptPath);
        if (recs.length > 0) {
          scannedEntries.push({
            convId,
            product,
            recs,
            toolRollups: updatedEntry?.toolRollups || null,
          });
        }
      }
    }

    // Optional Cross-Agent Read-Only Scan (Claude Code & OpenAI Codex CLI).
    // Default Antigravity-only queries skip walking external JSONLs completely (0ms I/O)
    // and only check directory presence so the source filter stays discoverable.
    if (needCrossAgentScan) {
      for (const item of collectCrossAgentFiles()) {
        const cachedEntry = fileCache.get(item.path);
        if (
          !needFullStatSweep &&
          cachedEntry &&
          cachedEntry.compacted &&
          nowMs - (cachedEntry.mtimeMs || 0) >= FROZEN_ANY_AGE_MS
        ) {
          totalTranscriptFiles += 1;
          totalBytes += cachedEntry.size || 0;
          if (cachedEntry.mtimeMs > latestMtime) latestMtime = cachedEntry.mtimeMs;
          seenFiles.add(item.path);
          if (cachedEntry.records.length > 0) {
            scannedEntries.push({
              convId: cachedEntry.convId,
              product: item.type,
              recs: cachedEntry.records,
              toolRollups: cachedEntry.toolRollups || null,
            });
          }
          continue;
        }
        let st;
        try {
          st = statSync(item.path);
        } catch {
          continue;
        }
        totalTranscriptFiles += 1;
        totalBytes += st.size;
        if (st.mtimeMs > latestMtime) latestMtime = st.mtimeMs;
        seenFiles.add(item.path);
        const recs =
          item.type === 'claude-code'
            ? parseClaudeCodeFile(item.path, st)
            : parseCodexSessionFile(item.path, st);
        const updatedEntry = fileCache.get(item.path);
        if (recs.length > 0) {
          scannedEntries.push({
            convId: recs[0].conversationId,
            product: item.type,
            recs,
            toolRollups: updatedEntry?.toolRollups || null,
          });
        }
      }
    }

    if (needFullStatSweep) {
      lastFullStatSweepMs = nowMs;
    } else if (lastFullStatSweepMs === 0) {
      lastFullStatSweepMs = nowMs;
    }

    // Evict deleted files from cache (preserve external agent cache entries when skipped)
    for (const [k, entry] of fileCache.entries()) {
      if (!seenFiles.has(k)) {
        if (!needCrossAgentScan && (entry?.product === 'claude-code' || entry?.product === 'codex-cli')) {
          continue;
        }
        fileCache.delete(k);
        diskCacheDirty = true;
        cacheMutationSeq += 1;
      }
    }

    // Persist incremental transcript cache to disk if any file changed (auto-compacts >6h entries)
    flushDiskCacheIfDirty(tzKey);

    phase1ScanCacheMap.set(phase1SlotKey, {
      scannedAt: nowMs,
      dirSig,
      scannedEntries,
      totalTranscriptFiles,
      latestMtime,
      totalBytes,
    });
  }

  // Phase 2: O(1) aggregation fast path when nothing changed since last query
  const rolling5hMinute = Math.floor(nowMs / 60_000);
  const snapshotSig = `${totalTranscriptFiles}|${Math.floor(latestMtime)}|${totalBytes}|${cacheMutationSeq}|${today}|${metaCache.loadedAt}|${pricingState.mtimeMs}|${rolling5hMinute}`;
  const aggKey = JSON.stringify([
    days ?? null,
    date ?? null,
    modelFilter ?? null,
    workspaceFilter ?? null,
    sourceFilter ?? null,
    searchFilter ?? null,
    topConversationsLimit,
    lightweight ? 1 : 0,
  ]);
  const cachedAgg = aggCache.get(aggKey);
  if (cachedAgg && cachedAgg.snapshotSig === snapshotSig) {
    return cachedAgg.stats;
  }

  const baseCacheKey = JSON.stringify([
    snapshotSig,
    modelFilter ?? null,
    workspaceFilter ?? null,
    sourceFilter ?? null,
    lightweight ? 1 : 0,
  ]);
  const baseWinCache = collectTokenStats._baseWinCache || (collectTokenStats._baseWinCache = new Map());
  const cachedBase = baseWinCache.get(baseCacheKey) || null;

  const rolling5hBucket = cachedBase ? null : emptyBucket();
  const allRecords = [];
  const activeToolRollups = []; // { convId, tr } from compacted entries
  const calendarStartDate = shiftDateKey(today, -35);
  const calendarByDayMap = cachedBase ? null : new Map(); // date -> { total: bucket, models: Map<model, bucket> }
  let calendarTotalTokens = cachedBase ? cachedBase.calendarTotalTokens : 0;
  const allSeenModels = cachedBase ? new Set(cachedBase.allSeenModels) : new Set();
  const allSourcesSet = cachedBase ? new Set(cachedBase.allSourcesSet) : new Set();
  const recentConvCandidates = cachedBase ? null : [];

  for (const { convId, product, recs, toolRollups } of scannedEntries) {
    const srcKey = String(product || 'antigravity').toLowerCase();
    allSourcesSet.add(srcKey);
    // Default (no explicit source filter) counts ONLY Antigravity usage (excludes external Codex/GPT & Claude Code).
    if (!sourceFilter) {
      if (!srcKey.startsWith('antigravity')) continue;
    } else if (sourceFilter !== 'all' && srcKey !== sourceFilter) {
      continue;
    }

    const lineage = getLineage(convId, recs[0]?.workspacePath || '');
    if (workspaceFilter) {
      const wsKey = lineage.workspace?.path || '__unassigned__';
      const wsName = lineage.workspace?.name || '';
      if (wsKey !== workspaceFilter && wsName !== workspaceFilter) {
        continue;
      }
    }

    let latestConvRec = null;
    let convTotalCalls = 0;
    for (const r of recs) {
      convTotalCalls += r.calls || 1;
      allSeenModels.add(r.model);
      if (modelFilter) {
        const disp = formatModelDisplayName(r.model).toLowerCase();
        if (!r.model.toLowerCase().includes(modelFilter) && !disp.includes(modelFilter)) {
          continue;
        }
      }
      if (!latestConvRec || (r.tsMs || 0) >= (latestConvRec.tsMs || 0)) {
        latestConvRec = r;
      }
      const inRange = (!startDate || r.date >= startDate) && (!endDate || r.date <= endDate);
      const recTs = cachedBase ? 0 : (r.tsMs || Date.parse(r.createdAt) || 0);
      const inRolling = !cachedBase && !r.calls && recTs >= fiveHoursAgoMs && recTs <= nowMs + 60_000;
      const inCal = !cachedBase && !lightweight && r.date >= calendarStartDate && r.date <= today;
      if (inRolling || inCal || inRange) {
        const recCost = estimateCostUsd(r.model, r.inputTokens, r.cacheReadTokens, r.outputTokens, r.cacheWriteTokens || 0);
        if (inRolling) {
          addRecordToBucket(rolling5hBucket, r, recCost);
        }
        if (inCal) {
          if (!calendarByDayMap.has(r.date)) {
            calendarByDayMap.set(r.date, { total: emptyBucket(), models: new Map() });
          }
          const calDay = calendarByDayMap.get(r.date);
          addRecordToBucket(calDay.total, r, recCost);
          if (!calDay.models.has(r.model)) calDay.models.set(r.model, emptyBucket());
          addRecordToBucket(calDay.models.get(r.model), r, recCost);
          calendarTotalTokens += r.inputTokens + r.cacheReadTokens + r.outputTokens;
        }
        if (inRange) {
          allRecords.push({ rec: r, cost: recCost });
        }
      }
    }

    if (!lightweight && Array.isArray(toolRollups) && toolRollups.length > 0) {
      for (const tr of toolRollups) {
        if ((startDate && tr.date < startDate) || (endDate && tr.date > endDate)) continue;
        if (modelFilter) {
          const disp = formatModelDisplayName(tr.model).toLowerCase();
          if (!tr.model.toLowerCase().includes(modelFilter) && !disp.includes(modelFilter)) {
            continue;
          }
        }
        activeToolRollups.push({ convId, tr });
      }
    }

    if (!cachedBase && !lightweight && latestConvRec) {
      const meta = convMeta.get(convId);
      const isSubagent = lineage.isSubagent;
      const title = isSubagent
        ? meta?.title ||
          (meta?.agentName ? `Subagent (${meta.agentName})` : '') ||
          meta?.preview ||
          latestConvRec.firstUserSnippet ||
          `Subagent (${convId.slice(0, 8)})`
        : meta?.title || meta?.preview || latestConvRec.firstUserSnippet || convId.slice(0, 12);
      const limits = getModelContextLimits(latestConvRec.model);
      recentConvCandidates.push({
        conversationId: convId,
        title,
        workspaceName: lineage.workspace?.name || '',
        workspacePath: lineage.workspace?.path || '',
        lastAt: latestConvRec.createdAt || (latestConvRec.tsMs ? new Date(latestConvRec.tsMs).toISOString() : ''),
        lastTsMs: latestConvRec.tsMs || 0,
        lastDate: latestConvRec.date,
        lastModel: latestConvRec.model,
        lastModelDisplayName: formatModelDisplayName(latestConvRec.model),
        lastContextTokens:
          latestConvRec.lastContextTokens ??
          latestConvRec.inputTokens + latestConvRec.cacheReadTokens,
        compactAt: limits.compactAt,
        apiWindow: limits.apiWindow,
        calls: convTotalCalls,
        isSubagent,
      });
    }
  }

  const recentConversations = cachedBase
    ? cachedBase.recentConversations
    : recentConvCandidates
        .sort((a, b) => b.lastTsMs - a.lastTsMs)
        .slice(0, 35)
        .map(({ lastTsMs: _ts, ...rest }) => rest);

  const totalsBucket = emptyBucket();
  const mainRoleBucket = emptyBucket();
  const subagentRoleBucket = emptyBucket();
  const byModelMap = new Map();
  const bySourceMap = new Map(); // product -> bucket
  const byWorkspaceMap = new Map(); // wsKey -> { name, path, total: bucket, models: Map<model, bucket> }
  const byDayMap = new Map(); // date -> { total: bucket, models: Map<model, bucket> }
  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, ...emptyBucket() }));
  const byConvMap = new Map();
  const byToolMap = new Map(); // toolName -> { name, category, calls, turns, totalTokens, outputTokens, estCostUsd, _convs }
  let totalToolCalls = 0;
  let mcpCalls = 0;
  let subagentCalls = 0;
  let builtinCalls = 0;

  for (const { rec, cost: recCost } of allRecords) {
    addRecordToBucket(totalsBucket, rec, recCost);

    if (Array.isArray(rec.tools) && rec.tools.length > 0) {
      const nTools = rec.tools.length;
      const { estCostUsd } = recCost;
      const turnTotalTok = rec.inputTokens + rec.cacheReadTokens + rec.outputTokens;
      const seenInTurn = new Set();
      for (const toolName of rec.tools) {
        const cat = classifyToolCategory(toolName);
        totalToolCalls += 1;
        if (cat === 'mcp') mcpCalls += 1;
        else if (cat === 'subagent') subagentCalls += 1;
        else builtinCalls += 1;

        if (!byToolMap.has(toolName)) {
          byToolMap.set(toolName, {
            name: toolName,
            category: cat,
            calls: 0,
            turns: 0,
            totalTokens: 0,
            outputTokens: 0,
            estCostUsd: 0,
            _convs: new Set(),
          });
        }
        const te = byToolMap.get(toolName);
        te.calls += 1;
        if (!seenInTurn.has(toolName)) {
          te.turns += 1;
          seenInTurn.add(toolName);
        }
        te.totalTokens += turnTotalTok / nTools;
        te.outputTokens += rec.outputTokens / nTools;
        te.estCostUsd += estCostUsd / nTools;
        te._convs.add(rec.conversationId);
      }
    }

    const lineage = getLineage(rec.conversationId, rec.workspacePath || '');
    const srcKey = String(rec.product || 'antigravity').toLowerCase();
    if (!bySourceMap.has(srcKey)) bySourceMap.set(srcKey, emptyBucket());
    addRecordToBucket(bySourceMap.get(srcKey), rec, recCost);
    if (lineage.isSubagent) {
      addRecordToBucket(subagentRoleBucket, rec, recCost);
    } else {
      addRecordToBucket(mainRoleBucket, rec, recCost);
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
    addRecordToBucket(wsEntry.total, rec, recCost);
    if (!wsEntry.models.has(rec.model)) wsEntry.models.set(rec.model, emptyBucket());
    addRecordToBucket(wsEntry.models.get(rec.model), rec, recCost);

    if (!byModelMap.has(rec.model)) byModelMap.set(rec.model, emptyBucket());
    addRecordToBucket(byModelMap.get(rec.model), rec, recCost);

    if (!byDayMap.has(rec.date)) {
      byDayMap.set(rec.date, { total: emptyBucket(), models: new Map() });
    }
    const dayEntry = byDayMap.get(rec.date);
    addRecordToBucket(dayEntry.total, rec, recCost);
    if (!dayEntry.models.has(rec.model)) dayEntry.models.set(rec.model, emptyBucket());
    addRecordToBucket(dayEntry.models.get(rec.model), rec, recCost);

    addRecordToBucket(byHour[rec.hour], rec, recCost);

    if (!lightweight && !byConvMap.has(rec.conversationId)) {
      byConvMap.set(rec.conversationId, {
        bucket: emptyBucket(),
        models: new Map(),
        firstTsMs: rec.firstTsMs || rec.tsMs || 0,
        lastTsMs: rec.tsMs || 0,
        lastAt: rec.createdAt || '',
        lastDate: rec.date,
        lastContextTokens: rec.lastContextTokens ?? rec.inputTokens + rec.cacheReadTokens,
        lastModel: rec.model,
        product: rec.product,
        snippet: rec.firstUserSnippet || '',
      });
    }
    if (!lightweight) {
      const cEntry = byConvMap.get(rec.conversationId);
      addRecordToBucket(cEntry.bucket, rec, recCost);
      if (!cEntry.models.has(rec.model)) cEntry.models.set(rec.model, emptyBucket());
      addRecordToBucket(cEntry.models.get(rec.model), rec, recCost);
      const rFirstTs = rec.firstTsMs || rec.tsMs || 0;
      const rTs = rec.tsMs || 0;
      if (rFirstTs && (!cEntry.firstTsMs || rFirstTs < cEntry.firstTsMs)) cEntry.firstTsMs = rFirstTs;
      if (rTs >= cEntry.lastTsMs) {
        cEntry.lastTsMs = rTs;
        cEntry.lastAt = rec.createdAt || '';
        cEntry.lastDate = rec.date;
        cEntry.lastContextTokens = rec.lastContextTokens ?? rec.inputTokens + rec.cacheReadTokens;
        cEntry.lastModel = rec.model;
      }
      if (!cEntry.snippet && rec.firstUserSnippet) cEntry.snippet = rec.firstUserSnippet;
    }
  }

  // Merge lossless tool rollups from compacted (>6h) sessions
  for (const { convId, tr } of activeToolRollups) {
    const cat = classifyToolCategory(tr.tool);
    totalToolCalls += tr.calls;
    if (cat === 'mcp') mcpCalls += tr.calls;
    else if (cat === 'subagent') subagentCalls += tr.calls;
    else builtinCalls += tr.calls;

    if (!byToolMap.has(tr.tool)) {
      byToolMap.set(tr.tool, {
        name: tr.tool,
        category: cat,
        calls: 0,
        turns: 0,
        totalTokens: 0,
        outputTokens: 0,
        estCostUsd: 0,
        _convs: new Set(),
      });
    }
    const te = byToolMap.get(tr.tool);
    const { estCostUsd } = estimateCostUsd(
      tr.model,
      tr.inputTokens,
      tr.cacheReadTokens,
      tr.outputTokens
    );
    te.calls += tr.calls;
    te.turns += tr.turns;
    te.totalTokens += tr.inputTokens + tr.cacheReadTokens + tr.outputTokens;
    te.outputTokens += tr.outputTokens;
    te.estCostUsd += estCostUsd;
    te._convs.add(convId);
  }

  const byTool = [...byToolMap.values()]
    .map((te) => ({
      name: te.name,
      category: te.category,
      calls: te.calls,
      turns: te.turns,
      shareOfCalls: totalToolCalls > 0 ? te.calls / totalToolCalls : 0,
      totalTokens: Math.round(te.totalTokens),
      outputTokens: Math.round(te.outputTokens),
      estCostUsd: Number(te.estCostUsd.toFixed(4)),
      conversations: te._convs.size,
    }))
    .sort((a, b) => b.calls - a.calls)
    .slice(0, 40);

  const toolSummary = {
    totalToolCalls,
    uniqueTools: byToolMap.size,
    builtinCalls,
    mcpCalls,
    subagentCalls,
  };

  const byModel = [...byModelMap.entries()]
    .map(([modelId, b]) => ({
      model: modelId,
      displayName: formatModelDisplayName(modelId),
      ...finalizeBucket(b),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const bySource = [...bySourceMap.entries()]
    .map(([srcKey, b]) => ({
      source: srcKey,
      label: formatSourceLabel(srcKey, 'en'),
      ...finalizeBucket(b),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  if (!needCrossAgentScan) {
    const h = homedir();
    if (existsSync(join(h, '.claude', 'projects'))) allSourcesSet.add('claude-code');
    if (existsSync(join(h, '.codex', 'sessions'))) allSourcesSet.add('codex-cli');
  }

  const availableSources = [...allSourcesSet]
    .sort()
    .map((srcKey) => ({ source: srcKey, label: formatSourceLabel(srcKey, 'en') }));

  const gitBranchCache = collectTokenStats._gitBranchCache || (collectTokenStats._gitBranchCache = new Map());
  const readWorkspaceGitBranch = (wsPath) => {
    if (!wsPath || wsPath === '__unassigned__') return '';
    const hit = gitBranchCache.get(wsPath);
    if (hit && nowMs - hit.at < 30_000) return hit.branch;
    let branch = '';
    try {
      const headPath = join(wsPath, '.git', 'HEAD');
      if (existsSync(headPath)) {
        const raw = readFileSync(headPath, 'utf8').trim();
        const m = /^ref:\s*refs\/heads\/(.+)$/.exec(raw);
        branch = m ? m[1].trim() : raw.slice(0, 10);
      }
    } catch {}
    gitBranchCache.set(wsPath, { at: nowMs, branch });
    return branch;
  };

  const byWorkspace = [...byWorkspaceMap.values()]
    .map((w) => ({
      key: w.key,
      name: w.name,
      path: w.path,
      gitBranch: readWorkspaceGitBranch(w.path),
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
      lastAt: c.lastAt || (c.lastTsMs ? new Date(c.lastTsMs).toISOString() : ''),
      lastContextTokens: c.lastContextTokens || 0,
      lastModel: c.lastModel || '',
      ...finalizeBucket(c.bucket),
      models: [...c.models.entries()]
        .map(([modelId, b]) => ({
          model: modelId,
          displayName: formatModelDisplayName(modelId),
          ...finalizeBucket(b),
        }))
        .sort((a, b) => b.totalTokens - a.totalTokens)
        .slice(0, 4),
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
        lastTsMs: c.lastTsMs || 0,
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
    if ((c.lastTsMs || 0) > (node.lastTsMs || 0) || c.lastAt > node.lastAt) {
      node.lastTsMs = Math.max(node.lastTsMs || 0, c.lastTsMs || 0);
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

  const rawTrees = [...treeMap.values()].map((tNode) => {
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
    // Keep subagents lean (UI renders subagentGroups; subagents only used for search/fallback)
    const leanSubagents = sortedSubs.slice(0, 12).map((s) => ({
      conversationId: s.conversationId,
      title: s.title,
      agentName: s.agentName,
      totalTokens: s.totalTokens,
      freshTokens: s.freshTokens,
      outputTokens: s.outputTokens,
      estCostUsd: s.estCostUsd,
      calls: s.calls,
    }));
    return {
      conversationId: tNode.rootId,
      title,
      workspaceName: tNode.workspaceName || rootMeta?.workspace?.name || '',
      product: tNode.product,
      lastDate: tNode.lastDate,
      lastAt: tNode.lastAt || (tNode.lastTsMs ? new Date(tNode.lastTsMs).toISOString() : ''),
      ...finalizeBucket(tNode.totalBucket),
      self: finalizeBucket(tNode.selfBucket),
      subagentTotals: finalizeBucket(tNode.subBucket),
      subagentCount: sortedSubs.length,
      subagentGroups,
      subagents: leanSubagents,
      models: [...tNode.models.entries()]
        .map(([modelId, b]) => ({
          model: modelId,
          displayName: formatModelDisplayName(modelId),
          ...finalizeBucket(b),
        }))
        .sort((a, b) => b.totalTokens - a.totalTokens)
        .slice(0, 4),
    };
  });

  // Auto-fold unparented batch/eval headless sessions (>=3 standalone runs sharing the same title prefix)
  const batchBuckets = new Map();
  const keptTrees = [];
  for (const t of rawTrees) {
    if (t.subagentCount > 0) {
      keptTrees.push(t);
      continue;
    }
    const normKey = String(t.title || '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
      .slice(0, 36);
    if (normKey.length >= 10) {
      if (!batchBuckets.has(normKey)) batchBuckets.set(normKey, []);
      batchBuckets.get(normKey).push(t);
    } else {
      keptTrees.push(t);
    }
  }
  for (const items of batchBuckets.values()) {
    if (items.length < 3) {
      for (const it of items) keptTrees.push(it);
      continue;
    }
    items.sort((a, b) => b.totalTokens - a.totalTokens);
    const lead = items[0];
    const aggBucket = emptyBucket();
    const modelMap = new Map();
    let lastDate = lead.lastDate;
    let lastAt = lead.lastAt;
    for (const it of items) {
      aggBucket.inputTokens += it.inputTokens || 0;
      aggBucket.cacheReadTokens += it.cacheReadTokens || 0;
      aggBucket.outputTokens += it.outputTokens || 0;
      aggBucket.thinkingTokens += it.thinkingTokens || 0;
      aggBucket.toolCallTokens += it.toolCallTokens || 0;
      aggBucket.replyTokens += it.replyTokens || 0;
      aggBucket.freshTokens += it.freshTokens || 0;
      aggBucket.totalTokens += it.totalTokens || 0;
      aggBucket.estCostUsd += it.estCostUsd || 0;
      aggBucket.freshCostUsd += it.freshCostUsd || 0;
      aggBucket.savedByCacheUsd += it.savedByCacheUsd || 0;
      aggBucket.calls += it.calls || 0;
      aggBucket._convs.add(it.conversationId);
      if (it.lastAt > lastAt) {
        lastAt = it.lastAt;
        lastDate = it.lastDate;
      }
      for (const m of it.models || []) {
        if (!modelMap.has(m.model)) {
          modelMap.set(m.model, { model: m.model, displayName: m.displayName, bucket: emptyBucket() });
        }
        const mb = modelMap.get(m.model).bucket;
        mb.inputTokens += m.inputTokens || 0;
        mb.cacheReadTokens += m.cacheReadTokens || 0;
        mb.outputTokens += m.outputTokens || 0;
        mb.thinkingTokens += m.thinkingTokens || 0;
        mb.toolCallTokens += m.toolCallTokens || 0;
        mb.replyTokens += m.replyTokens || 0;
        mb.freshTokens += m.freshTokens || 0;
        mb.totalTokens += m.totalTokens || 0;
        mb.estCostUsd += m.estCostUsd || 0;
        mb.freshCostUsd += m.freshCostUsd || 0;
        mb.savedByCacheUsd += m.savedByCacheUsd || 0;
        mb.calls += m.calls || 0;
      }
    }
    const finalized = finalizeBucket(aggBucket);
    const leanInstances = items.slice(0, 12).map((s) => ({
      conversationId: s.conversationId,
      title: s.title,
      agentName: '',
      totalTokens: s.totalTokens,
      freshTokens: s.freshTokens,
      outputTokens: s.outputTokens,
      estCostUsd: s.estCostUsd,
      calls: s.calls,
    }));
    keptTrees.push({
      conversationId: `batch:${lead.conversationId}`,
      primaryConversationId: lead.conversationId,
      isBatchGroup: true,
      batchCount: items.length,
      title: lead.title,
      workspaceName: lead.workspaceName || '',
      product: lead.product,
      lastDate,
      lastAt,
      ...finalized,
      self: finalizeBucket(emptyBucket()),
      subagentTotals: finalized,
      subagentCount: items.length,
      subagentGroups: items.slice(0, 10).map((s, idx) => ({
        role: `#${idx + 1} · ${s.conversationId.slice(0, 8)}`,
        count: 1,
        totalTokens: s.totalTokens,
        freshTokens: s.freshTokens,
        outputTokens: s.outputTokens,
        estCostUsd: s.estCostUsd,
        calls: s.calls,
        topConversationId: s.conversationId,
        sampleTitle: `${s.lastDate.slice(5)} · ${s.conversationId.slice(0, 8)} (${s.calls} calls)`,
      })),
      subagents: leanInstances,
      models: [...modelMap.values()]
        .map((m) => ({ model: m.model, displayName: m.displayName, ...finalizeBucket(m.bucket) }))
        .sort((a, b) => b.totalTokens - a.totalTokens)
        .slice(0, 4),
    });
  }

  const allTrees = keptTrees.sort((a, b) => b.totalTokens - a.totalTokens);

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

  const activityCalendar = cachedBase
    ? cachedBase.activityCalendar
    : [...calendarByDayMap.entries()]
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
  const rolling5h = cachedBase ? cachedBase.rolling5h : finalizeBucket(rolling5hBucket);
  if (!cachedBase) {
    if (baseWinCache.size >= 4) baseWinCache.delete(baseWinCache.keys().next().value);
    baseWinCache.set(baseCacheKey, {
      rolling5h,
      activityCalendar,
      calendarTotalTokens,
      recentConversations,
      allSeenModels: [...allSeenModels],
      allSourcesSet: [...allSourcesSet],
    });
  }
  const roleSplit = {
    main: finalizeBucket(mainRoleBucket),
    subagent: finalizeBucket(subagentRoleBucket),
  };

  // Build active model pricing catalog grouped by model family (effort levels share the same rate)
  const pricingCatalog = {};
  if (!lightweight) {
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
  }

  const etag = `v6:${totalTranscriptFiles}:${Math.floor(latestMtime)}:${Math.floor(pricingState.mtimeMs)}:${totals.totalTokens}:${rolling5h.totalTokens}:${calendarTotalTokens}:${totals.calls}:${totalToolCalls}:${startDate || ''}:${endDate || ''}:${modelFilter || ''}:${workspaceFilter || ''}:${sourceFilter || ''}:${searchFilter || ''}`;

  const result = {
    generatedAt: new Date().toISOString(),
    savedLang: getSavedLangPreference(),
    today,
    timezone: tz,
    tzOffset,
    filter: { days, date, startDate, endDate, model, workspace, source, search },
    scannedFiles: totalTranscriptFiles,
    etag,
    pricing: {
      path: getPricingFilePath(),
      overrideCount: Object.keys(pricingState.models).length,
      overrides: { ...pricingState.models },
      models: pricingCatalog,
    },
    totals,
    rolling5h,
    roleSplit,
    toolSummary,
    byTool,
    bySource,
    availableSources,
    activityCalendar,
    byModel,
    byWorkspace,
    byDay,
    hourly,
    sessionSearchSummary,
    recentConversations,
    topConversations,
    topConversationTrees,
  };

  if (aggCache.size >= MAX_AGG_CACHE) {
    const oldestKey = aggCache.keys().next().value;
    aggCache.delete(oldestKey);
  }
  aggCache.set(aggKey, { snapshotSig, stats: result });

  // Opportunistically keep <1 KB live-status.json fresh when long-lived MCP server computes unfiltered today stats
  if (
    process.env.TOKEN_TRACKER_LONG_LIVED === '1' &&
    !modelFilter &&
    !workspaceFilter &&
    !sourceFilter &&
    !searchFilter
  ) {
    if (days === 1 && !date) {
      writeLiveStatusSnapshot({ today, todayTotals: totals });
    } else if (!lightweight && calendarByDayMap.has(today)) {
      writeLiveStatusSnapshot({ today, todayTotals: finalizeBucket(calendarByDayMap.get(today).total) });
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Deep Conversation Context Window & Session Forensics Analyzer
// ---------------------------------------------------------------------------
const staticContextCache = new Map(); // wsKey -> { loadedAt, data }
const contextAnalysisCache = new Map(); // convId -> { etag, result }
const parsedContextCache = new Map(); // readPath -> { ino, byteOffset, parsed[] }
let brainCandidatesCache = { loadedAt: 0, dirSig: '', candidates: [], recentConversations: [] };

function parseContextLinesIncremental(readPath) {
  let st;
  try {
    st = statSync(readPath);
  } catch {
    return [];
  }
  const prev = parsedContextCache.get(readPath);
  if (
    prev &&
    prev.byteOffset > 0 &&
    st.size >= prev.byteOffset &&
    (st.ino === 0 || !prev.ino || prev.ino === st.ino)
  ) {
    if (st.size === prev.byteOffset) {
      return prev.parsed;
    }
    try {
      const { lines, nextOffset } = readAppendedCompleteLines(readPath, prev.byteOffset, st.size);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line || line.length < 2) continue;
        try {
          prev.parsed.push(JSON.parse(line));
        } catch {}
      }
      prev.byteOffset = nextOffset;
      return prev.parsed;
    } catch {
      // Fall through to full read
    }
  }

  let rawBuf;
  try {
    rawBuf = readFileSync(readPath);
  } catch {
    return [];
  }
  const lastNl = rawBuf.lastIndexOf(0x0a);
  const nextOffset = lastNl >= 0 ? lastNl + 1 : 0;
  const rawLines = (lastNl >= 0 ? rawBuf.toString('utf-8', 0, lastNl) : rawBuf.toString('utf-8')).split('\n');
  const parsed = [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (!line || line.length < 2) continue;
    try {
      parsed.push(JSON.parse(line));
    } catch {}
  }
  if (parsedContextCache.size >= 4) {
    const oldest = parsedContextCache.keys().next().value;
    parsedContextCache.delete(oldest);
  }
  parsedContextCache.set(readPath, { ino: st.ino || 0, byteOffset: nextOffset, parsed });
  return parsed;
}

function readFileSafe(p) {
  try {
    return readFileSync(p, 'utf-8');
  } catch {
    return '';
  }
}

function scanLocalStaticContext(workspacePath = '') {
  const key = workspacePath || '__global__';
  const now = Date.now();
  const cached = staticContextCache.get(key);
  if (cached && now - cached.loadedAt < 30_000) {
    return cached.data;
  }

  const home = homedir();
  const agyDir = join(home, '.gemini', 'antigravity');
  const cfgDir = join(home, '.gemini', 'config');

  // 1. Skills metadata injected into <skills> prompt section (progressive disclosure: name + description + path)
  let skillsChars = 0;
  let skillsCount = 0;
  const seenSkillNames = new Set();
  const skillItems = [];

  const scanSkillsRoot = (dir, sourceLabel) => {
    if (!dir || !existsSync(dir)) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const skillFile = join(dir, e.name, 'SKILL.md');
      if (!existsSync(skillFile)) continue;
      const raw = readFileSafe(skillFile);
      if (!raw) continue;
      const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
      const fm = fmMatch ? fmMatch[1] : raw.slice(0, 400);
      const nameMatch = /^name:\s*(.+)$/m.exec(fm);
      const sName = (nameMatch ? nameMatch[1].trim() : e.name).replace(/^["']|["']$/g, '');
      if (seenSkillNames.has(sName)) continue;
      seenSkillNames.add(sName);
      const itemChars = fm.length + skillFile.length + 14;
      skillsChars += itemChars;
      skillsCount += 1;
      skillItems.push({
        name: sName,
        source: sourceLabel,
        chars: itemChars,
        tokens: Math.ceil(itemChars / 3.8),
        fullFileTokens: Math.ceil(raw.length / 3.8),
      });
    }
  };

  if (workspacePath) {
    for (const sub of ['.agents', '.agent', '_agents', '_agent']) {
      scanSkillsRoot(join(workspacePath, sub, 'skills'), 'workspace');
    }
  }
  scanSkillsRoot(join(cfgDir, 'skills'), 'global');
  scanSkillsRoot(join(home, '.agents', 'skills'), 'user:.agents');
  scanSkillsRoot(join(agyDir, 'skills'), 'global');
  const pluginsDir = join(cfgDir, 'plugins');
  if (existsSync(pluginsDir)) {
    try {
      for (const p of readdirSync(pluginsDir, { withFileTypes: true })) {
        if (p.isDirectory()) scanSkillsRoot(join(pluginsDir, p.name, 'skills'), `plugin:${p.name}`);
      }
    } catch {}
  }
  scanSkillsRoot(join(agyDir, 'builtin', 'skills'), 'builtin');

  // 2. MCP server tool catalog injected into <mcp_servers>
  let mcpChars = 0;
  let mcpServersCount = 0;
  let mcpToolsCount = 0;
  const mcpItems = [];
  const mcpDir = join(agyDir, 'mcp');
  if (existsSync(mcpDir)) {
    try {
      for (const s of readdirSync(mcpDir, { withFileTypes: true })) {
        if (!s.isDirectory()) continue;
        mcpServersCount += 1;
        let srvChars = s.name.length + 24;
        let srvTools = 0;
        for (const f of readdirSync(join(mcpDir, s.name))) {
          if (f.endsWith('.json')) {
            mcpToolsCount += 1;
            srvTools += 1;
            srvChars += f.length + 2;
          }
        }
        mcpChars += srvChars;
        mcpItems.push({
          name: s.name,
          toolCount: srvTools,
          chars: srvChars,
          tokens: Math.ceil(srvChars / 3.8),
        });
      }
    } catch {}
  }

  // 3. Always-on User Rules (GEMINI.md, AGENTS.md, rules/*.md)
  let rulesChars = 0;
  let rulesCount = 0;
  const ruleItems = [];
  const addRuleFile = (p, scope) => {
    if (!p || !existsSync(p)) return;
    const txt = readFileSafe(p);
    if (txt.trim()) {
      rulesChars += txt.length;
      rulesCount += 1;
      ruleItems.push({
        name: basename(p),
        scope,
        chars: txt.length,
        tokens: Math.ceil(txt.length / 3.4),
      });
    }
  };
  const scanRulesDir = (dir, scope) => {
    if (!dir || !existsSync(dir)) return;
    try {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isFile() && e.name.endsWith('.md')) {
          addRuleFile(join(dir, e.name), scope);
        }
      }
    } catch {}
  };
  addRuleFile(join(home, '.gemini', 'GEMINI.md'), 'global');
  addRuleFile(join(home, '.gemini', 'AGENTS.md'), 'global');
  scanRulesDir(join(cfgDir, 'rules'), 'global');
  scanRulesDir(join(home, '.agents', 'rules'), 'user:.agents');
  scanRulesDir(join(agyDir, 'rules'), 'global');
  if (existsSync(pluginsDir)) {
    try {
      for (const p of readdirSync(pluginsDir, { withFileTypes: true })) {
        if (p.isDirectory()) scanRulesDir(join(pluginsDir, p.name, 'rules'), `plugin:${p.name}`);
      }
    } catch {}
  }
  if (workspacePath) {
    addRuleFile(join(workspacePath, 'GEMINI.md'), 'workspace');
    addRuleFile(join(workspacePath, 'AGENTS.md'), 'workspace');
    for (const sub of ['.agents', '.agent', '_agents', '_agent']) {
      scanRulesDir(join(workspacePath, sub, 'rules'), 'workspace');
    }
  }

  // 4. Custom Agents 4x Quota Multiplier Self-Audit (.agents/agents/*, plugin agents/*)
  const customAgentItems = [];
  const seenAgentPaths = new Set();
  const scanAgentsDir = (dir, scope) => {
    if (!dir || !existsSync(dir)) return;
    try {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        if (!e.isFile() && !e.isDirectory()) continue;
        const full = join(dir, e.name);
        if (seenAgentPaths.has(full)) continue;
        seenAgentPaths.add(full);
        customAgentItems.push({ name: e.name, scope, path: full });
      }
    } catch {}
  };
  scanAgentsDir(join(home, '.agents', 'agents'), 'user:.agents');
  scanAgentsDir(join(agyDir, 'agents'), 'global');
  scanAgentsDir(join(cfgDir, 'agents'), 'global');
  if (existsSync(pluginsDir)) {
    try {
      for (const p of readdirSync(pluginsDir, { withFileTypes: true })) {
        if (p.isDirectory()) scanAgentsDir(join(pluginsDir, p.name, 'agents'), `plugin:${p.name}`);
      }
    } catch {}
  }
  if (workspacePath) {
    for (const sub of ['.agents', '.agent']) {
      scanAgentsDir(join(workspacePath, sub, 'agents'), 'workspace');
    }
  }

  skillItems.sort((a, b) => b.tokens - a.tokens);
  mcpItems.sort((a, b) => b.tokens - a.tokens);
  ruleItems.sort((a, b) => b.tokens - a.tokens);

  const data = {
    skillsTokens: Math.ceil(skillsChars / 3.8),
    skillsCount,
    mcpTokens: Math.ceil(mcpChars / 3.8),
    mcpServersCount,
    mcpToolsCount,
    rulesTokens: Math.ceil(rulesChars / 3.4),
    rulesCount,
    customAgents: {
      count: customAgentItems.length,
      safe: customAgentItems.length === 0,
      items: customAgentItems.slice(0, 20),
    },
    audit: {
      skills: skillItems.slice(0, 15),
      mcpServers: mcpItems.slice(0, 12),
      rules: ruleItems.slice(0, 12),
    },
  };
  staticContextCache.set(key, { loadedAt: now, data });
  return data;
}

const staticAuditTtlCache = new Map(); // wsPath -> { at, data }

export function auditStaticContext(workspacePath = '') {
  const key = workspacePath || '';
  const now = Date.now();
  const hit = staticAuditTtlCache.get(key);
  if (hit && now - hit.at < 30_000) return hit.data;
  const res = scanLocalStaticContext(key);
  const codexSkillsSync = auditCodexSkillsSync();
  const data = {
    workspacePath: key,
    totals: {
      skillsTokens: res.skillsTokens,
      skillsCount: res.skillsCount,
      mcpTokens: res.mcpTokens,
      mcpServersCount: res.mcpServersCount,
      mcpToolsCount: res.mcpToolsCount,
      rulesTokens: res.rulesTokens,
      rulesCount: res.rulesCount,
      customAgentsCount: res.customAgents?.count || 0,
      totalStartupTokens: res.skillsTokens + res.mcpTokens + res.rulesTokens,
    },
    skills: res.audit.skills,
    mcpServers: res.audit.mcpServers,
    rules: res.audit.rules,
    customAgents: res.customAgents || { count: 0, safe: true, items: [] },
    codexSkillsSync,
  };
  if (staticAuditTtlCache.size > 16) staticAuditTtlCache.clear();
  staticAuditTtlCache.set(key, { at: now, data });
  return data;
}

export function renderStaticAuditMarkdown(audit, langOpt = null) {
  const lang = resolveLang(langOpt);
  const t = audit.totals;
  const lines = [];
  if (lang === 'en') {
    lines.push('# Startup Context Bloat Audit (Turn-0 Fixed Overhead)');
    lines.push(
      `Total measured customization overhead: **~${fmtNum(t.totalStartupTokens)} tokens** (${t.skillsCount} skills · ${t.mcpServersCount} MCP servers / ${t.mcpToolsCount} tools · ${t.rulesCount} rules)`
    );
    const ca = audit.customAgents || { count: 0, safe: true, items: [] };
    lines.push(
      ca.safe
        ? `- **4× Custom-Agent Quota Check**: ✅ **Safe (0 custom agents)** — running at standard 1× rate.`
        : `- **4× Custom-Agent Quota Check**: ⚠️ **${ca.count} custom agent(s) detected** (${ca.items.slice(0, 5).map((x) => `\`${x.scope}/${x.name}\``).join(', ')}) — custom agents draw higher quota; move instructions into \`GEMINI.md\` / \`AGENTS.md\` or \`skills/\` for 1× standard rate.`
    );
    lines.push('');
    lines.push('## Top Skills Index Overhead');
    if (audit.skills.length === 0) {
      lines.push('_No local skills detected._');
    } else {
      lines.push('| Skill | Source | Startup Index Est. | Full SKILL.md Est. |');
      lines.push('| :--- | :--- | ---: | ---: |');
      for (const s of audit.skills.slice(0, 12)) {
        lines.push(`| \`${s.name}\` | ${s.source} | **${fmtNum(s.tokens)}** tok | ${fmtNum(s.fullFileTokens)} tok |`);
      }
    }
    lines.push('');
    lines.push('## MCP Tool Catalog Overhead');
    if (audit.mcpServers.length === 0) {
      lines.push('_No MCP servers detected._');
    } else {
      lines.push('| MCP Server | Tools | Startup Catalog Est. |');
      lines.push('| :--- | ---: | ---: |');
      for (const m of audit.mcpServers) {
        lines.push(`| \`${m.name}\` | ${m.toolCount} | **${fmtNum(m.tokens)}** tok |`);
      }
    }
    if (audit.rules.length > 0) {
      lines.push('');
      lines.push('## Always-On Rules / GEMINI.md');
      lines.push('| Rule File | Scope | Est. Tokens |');
      lines.push('| :--- | :--- | ---: |');
      for (const r of audit.rules) {
        lines.push(`| \`${r.name}\` | ${r.scope} | **${fmtNum(r.tokens)}** tok |`);
      }
    }
    if (audit.codexSkillsSync?.available) {
      const s = audit.codexSkillsSync;
      lines.push('');
      lines.push('## Codex Skills / Rules Sync Status (Read-Only)');
      const pend = (s.unsyncedSkills?.length || 0) + (s.agentsMdChanged ? 1 : 0);
      if (pend === 0) {
        lines.push(`- ✓ Synced: **${s.syncedCount}/${s.codexSkillsCount}** Codex skills present in Antigravity`);
      } else {
        lines.push(`- 🔄 **${pend}** Codex config item(s) not yet in Antigravity (${s.syncedCount}/${s.codexSkillsCount} skills synced${s.unsyncedSkills?.length ? `: missing \`${s.unsyncedSkills.slice(0, 6).join('`, `')}\`` : ''}${s.agentsMdChanged ? ' · `AGENTS.md` updated' : ''})`);
      }
    }
    return lines.join('\n');
  }

  lines.push('# 启动上下文膨胀审计（Turn-0 固定开销）');
  lines.push(
    `本地扩展/规则合计固定开销：**约 ${fmtNum(t.totalStartupTokens)} tokens**（${t.skillsCount} 个 Skill · ${t.mcpServersCount} 个 MCP 服务 / ${t.mcpToolsCount} 工具 · ${t.rulesCount} 份常驻规则）`
  );
  const caZh = audit.customAgents || { count: 0, safe: true, items: [] };
  lines.push(
    caZh.safe
      ? `- **4× 自定义 Agent 扣额自查**：✅ **安全（0 个自定义 Agent）** — 当前处于 1× 原价标准费率安全区。`
      : `- **4× 自定义 Agent 扣额风险**：⚠️ **检测到 ${caZh.count} 个自定义 Agent**（${caZh.items.slice(0, 5).map((x) => `\`${x.scope}/${x.name}\``).join('、')}）— 自定义 Agent 会触发高倍率扣额，建议将指令迁至 \`GEMINI.md\` / \`AGENTS.md\` 或 \`skills/\` 恢复 1× 原价。`
  );
  lines.push('');
  lines.push('## Skills 索引开销 Top');
  if (audit.skills.length === 0) {
    lines.push('_未检测到本地 Skill。_');
  } else {
    lines.push('| Skill 名称 | 来源 | 首轮索引估算 | 完整文档估算 |');
    lines.push('| :--- | :--- | ---: | ---: |');
    for (const s of audit.skills.slice(0, 12)) {
      lines.push(`| \`${s.name}\` | ${s.source} | **${fmtNum(s.tokens)}** tok | ${fmtNum(s.fullFileTokens)} tok |`);
    }
  }
  lines.push('');
  lines.push('## MCP 工具列表开销');
  if (audit.mcpServers.length === 0) {
    lines.push('_未检测到 MCP 服务。_');
  } else {
    lines.push('| MCP 服务 | 工具数 | 首轮目录估算 |');
    lines.push('| :--- | ---: | ---: |');
    for (const m of audit.mcpServers) {
      lines.push(`| \`${m.name}\` | ${m.toolCount} | **${fmtNum(m.tokens)}** tok |`);
    }
  }
  if (audit.rules.length > 0) {
    lines.push('');
    lines.push('## 常驻规则 / GEMINI.md');
    lines.push('| 规则文件 | 作用域 | 估算 Token |');
    lines.push('| :--- | :--- | ---: |');
    for (const r of audit.rules) {
      lines.push(`| \`${r.name}\` | ${r.scope} | **${fmtNum(r.tokens)}** tok |`);
    }
  }
  if (audit.codexSkillsSync?.available) {
    const s = audit.codexSkillsSync;
    lines.push('');
    lines.push('## Codex Skills / 规则同步体检（只读）');
    const pend = (s.unsyncedSkills?.length || 0) + (s.agentsMdChanged ? 1 : 0);
    if (pend === 0) {
      lines.push(`- ✓ 已同步：**${s.syncedCount}/${s.codexSkillsCount}** 个 Codex Skill 已接入 Antigravity`);
    } else {
      lines.push(`- 🔄 发现 **${pend}** 项 Codex 配置未同步到 Antigravity（Skills 已同步 ${s.syncedCount}/${s.codexSkillsCount}${s.unsyncedSkills?.length ? `，缺失：\`${s.unsyncedSkills.slice(0, 6).join('`, `')}\`` : ''}${s.agentsMdChanged ? ' · `AGENTS.md` 有更新' : ''}）`);
    }
  }
  return lines.join('\n');
}

function formatTimeShort(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

/**
 * Analyze a single conversation's exact Context Window usage, 10-category breakdown,
 * remaining capacity before auto-compaction, active tool-result bloat, and step-by-step
 * cache-drop / compaction / error forensics.
 */
export async function analyzeConversationContext(targetConvId = null, options = {}) {
  reloadPricingOverridesIfNeeded();
  const appDirs = findAntigravityAppDirs();
  const reqId = typeof targetConvId === 'string' ? targetConvId.trim() : '';

  // Direct Codex session inspection (`codex:<id-or-prefix>`)
  if (reqId && /^codex:/i.test(reqId)) {
    let agyRecent = [];
    if (!options.skipRecentList) {
      const agyPreview = await analyzeConversationContext(null, { skipRecentList: false }).catch(() => null);
      if (Array.isArray(agyPreview?.recentConversations)) {
        agyRecent = agyPreview.recentConversations;
      }
    }
    return analyzeCodexContext(reqId.slice(6), agyRecent, options);
  }
  const skipRecentList = Boolean(options.skipRecentList);

  // Ultra-fast O(1) etag check before scanning any directories when exact convId + etag are passed
  if (options.etag && reqId && reqId.length >= 16 && reqId !== 'latest' && reqId !== 'current') {
    for (const appDir of appDirs) {
      const candidateLogs = join(appDir, 'brain', reqId, '.system_generated', 'logs');
      const compactPath = join(candidateLogs, 'transcript.jsonl');
      let st = null;
      let fullStat = null;
      try { st = statSync(compactPath); } catch {}
      if (!st) continue;
      try { fullStat = statSync(join(candidateLogs, 'transcript_full.jsonl')); } catch {}
      const mtimeMs = Math.max(st.mtimeMs, fullStat ? fullStat.mtimeMs : 0);
      const size = fullStat ? fullStat.size : st.size;
      const fastEtag = `ctx1:${reqId}:${Math.floor(mtimeMs)}:${size}:${Math.floor(pricingState.mtimeMs)}`;
      if (options.etag === fastEtag) {
        return { unchanged: true, etag: fastEtag, conversationId: reqId };
      }
      break;
    }
  }

  let target = null;
  let recentConversations = [];

  // Ultra-fast O(1) path when exact conversationId (or transcriptPath) is known and we don't need the 35-item picker
  if (skipRecentList && (options.transcriptPath || (reqId && reqId.length >= 16 && reqId !== 'latest' && reqId !== 'current'))) {
    let logsDir = null;
    let convId = reqId;
    let product = 'antigravity';
    if (options.transcriptPath && typeof options.transcriptPath === 'string') {
      const tp = options.transcriptPath.trim();
      if (existsSync(tp)) {
        logsDir = dirname(tp);
        if (!convId) {
          const m = /[/\\]brain[/\\]([^/\\]+)[/\\]/.exec(tp);
          if (m) convId = m[1];
        }
      }
    }
    if (!logsDir && convId) {
      for (const appDir of appDirs) {
        const candidateLogs = join(appDir, 'brain', convId, '.system_generated', 'logs');
        if (existsSync(join(candidateLogs, 'transcript.jsonl'))) {
          logsDir = candidateLogs;
          product = basename(appDir);
          break;
        }
      }
    }
    if (logsDir) {
      const stdCompact = join(logsDir, 'transcript.jsonl');
      const compactPath = existsSync(stdCompact) ? stdCompact : (options.transcriptPath || stdCompact);
      const fullPath = join(logsDir, 'transcript_full.jsonl');
      let st = null;
      let fullStat = null;
      try { st = statSync(compactPath); } catch {}
      try { fullStat = statSync(fullPath); } catch {}
      if (st || fullStat) {
        const wsPath = Array.isArray(options.workspacePaths) && options.workspacePaths[0] ? String(options.workspacePaths[0]) : '';
        const wsName = wsPath ? basename(wsPath.replace(/[/\\]+$/, '')) : '';
        target = {
          convId: convId || 'current',
          product,
          compactPath: st ? compactPath : fullPath,
          fullPath: fullStat ? fullPath : null,
          mtimeMs: Math.max(st ? st.mtimeMs : 0, fullStat ? fullStat.mtimeMs : 0),
          size: fullStat ? fullStat.size : st.size,
          title: '',
          isSubagent: false,
          agentName: '',
          parentId: '',
          workspaceName: wsName,
          workspacePath: wsPath,
        };
      }
    }
  }

  if (!target) {
    const now = Date.now();
    const dirSig = appDirs
      .map((d) => {
        try {
          return `${d}:${Math.floor(statSync(join(d, 'brain')).mtimeMs)}`;
        } catch {
          return `${d}:0`;
        }
      })
      .join('|');

    let candidates;
    if (
      brainCandidatesCache.candidates.length > 0 &&
      brainCandidatesCache.dirSig === dirSig &&
      now - brainCandidatesCache.loadedAt < 15_000
    ) {
      candidates = brainCandidatesCache.candidates;
      recentConversations = brainCandidatesCache.recentConversations;
      // Refresh live mtime/size on the top candidate or explicitly requested candidate so active turns are never stale
      const checkTargets = [];
      if (reqId && reqId !== 'latest' && reqId !== 'current') {
        const hit = candidates.find((c) => c.convId === reqId || c.convId.startsWith(reqId));
        if (hit) checkTargets.push(hit);
      } else if (candidates[0]) {
        checkTargets.push(candidates[0]);
        const latestMain = candidates.find((c) => !c.isSubagent);
        if (latestMain && latestMain !== candidates[0]) checkTargets.push(latestMain);
      }
      for (const item of checkTargets) {
        try {
          const s = statSync(item.compactPath);
          let fsStat = null;
          if (item.fullPath) {
            try { fsStat = statSync(item.fullPath); } catch {}
          }
          item.mtimeMs = Math.max(s.mtimeMs, fsStat ? fsStat.mtimeMs : 0);
          item.size = fsStat ? fsStat.size : s.size;
        } catch {}
      }
    } else {
      const convMeta = await loadConversationMetadata(appDirs);
      const lineageCache = new Map();
      const getLineage = (id) => {
        if (!lineageCache.has(id)) {
          lineageCache.set(id, resolveRootAndWorkspace(id, convMeta));
        }
        return lineageCache.get(id);
      };

      candidates = [];
      for (const appDir of appDirs) {
        const product = basename(appDir);
        const brainDir = join(appDir, 'brain');
        let entries = [];
        try {
          entries = readdirSync(brainDir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const convId = entry.name;
          const logsDir = join(brainDir, convId, '.system_generated', 'logs');
          const compactPath = join(logsDir, 'transcript.jsonl');
          const cached = fileCache.get(compactPath);
          let mtimeMs = 0;
          let size = 0;
          // Reuse v5 disk/memory cache for frozen sessions (>24h) to skip thousands of statSync syscalls
          if (cached && cached.compacted && now - (cached.mtimeMs || 0) >= FROZEN_SUBAGENT_AGE_MS) {
            mtimeMs = cached.mtimeMs || 0;
            size = cached.size || 0;
          } else {
            let st;
            try {
              st = statSync(compactPath);
            } catch {
              continue;
            }
            mtimeMs = st.mtimeMs;
            size = st.size;
          }
          const lineage = getLineage(convId);
          const meta = convMeta.get(convId);
          const isSubagent = lineage.isSubagent;
          const title = isSubagent
            ? meta?.title ||
              (meta?.agentName ? `Subagent (${meta.agentName})` : '') ||
              meta?.preview ||
              `Subagent (${convId.slice(0, 8)})`
            : meta?.title || meta?.preview || convId.slice(0, 12);
          candidates.push({
            convId,
            product,
            compactPath,
            fullPath: null, // Deferred: stat transcript_full.jsonl only for the selected target (1 syscall vs 1,200+)
            mtimeMs,
            size,
            title,
            isSubagent,
            agentName: meta?.agentName || '',
            parentId: meta?.parentId || '',
            workspaceName: lineage.workspace?.name || '',
            workspacePath: lineage.workspace?.path || '',
          });
        }
      }

      candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
      // Exclude subagents AND automated headless/eval batch worker runs (>=3 identical title prefixes)
      const prefixCounts = new Map();
      for (const c of candidates) {
        if (c.isSubagent) continue;
        const pfx = String(c.title || '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase()
          .slice(0, 32);
        if (pfx.length >= 16) {
          prefixCounts.set(pfx, (prefixCounts.get(pfx) || 0) + 1);
        }
      }
      const agyList = candidates
        .filter((c) => {
          if (c.isSubagent || /^Subagent\s*\(/i.test(c.title || '')) return false;
          const pfx = String(c.title || '')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase()
            .slice(0, 32);
          if (pfx.length >= 16 && (prefixCounts.get(pfx) || 0) >= 3) return false;
          return true;
        })
        .slice(0, 25)
        .map((c) => ({
          conversationId: c.convId,
          source: 'antigravity',
          title: c.title,
          workspaceName: c.workspaceName,
          isSubagent: false,
          lastAt: new Date(c.mtimeMs).toISOString(),
        }));
      const codexList = (await listCodexSessions({ limit: 12 }).catch(() => [])).map((c) => ({
        conversationId: c.conversationId,
        source: 'codex',
        title: c.title,
        workspaceName: c.workspaceName,
        isSubagent: false,
        lastAt: c.updatedAt,
      }));
      recentConversations = [...agyList, ...codexList];
      brainCandidatesCache = { loadedAt: now, dirSig, candidates, recentConversations };
    }

    if (candidates.length === 0) {
      return {
        found: false,
        error: '未找到本地 Antigravity 对话日志',
        recentConversations: [],
      };
    }

    if (reqId && reqId !== 'latest' && reqId !== 'current') {
      target =
        candidates.find((c) => c.convId === reqId) ||
        candidates.find((c) => c.convId.startsWith(reqId));
      if (!target && options.strictMatch) {
        return {
          found: false,
          error: '当前对话尚无模型调用记录（发送第一条消息后即可查看上下文占比）',
          recentConversations,
        };
      }
    }
    if (!target) {
      const latestMain = candidates.find((c) => !c.isSubagent);
      const latestOverall = candidates[0];
      target =
        latestMain && latestOverall.mtimeMs - latestMain.mtimeMs < 6 * 3600 * 1000
          ? latestMain
          : latestOverall;
    }
    // Deferred stat of transcript_full.jsonl for the single selected target
    if (target && !target.fullPath && target.compactPath) {
      const candidateFull = join(dirname(target.compactPath), 'transcript_full.jsonl');
      try {
        const fsStat = statSync(candidateFull);
        target.fullPath = candidateFull;
        target.mtimeMs = Math.max(target.mtimeMs || 0, fsStat.mtimeMs);
        target.size = fsStat.size;
      } catch {}
    }
  }

  const etag = `ctx1:${target.convId}:${Math.floor(target.mtimeMs)}:${target.size}:${Math.floor(pricingState.mtimeMs)}`;
  if (options.etag && options.etag === etag) {
    return { unchanged: true, etag, conversationId: target.convId };
  }
  const memCached = contextAnalysisCache.get(target.convId);
  if (memCached && memCached.etag === etag) {
    return { ...memCached.result, recentConversations };
  }

  const readPath = target.fullPath || target.compactPath;
  const usedFullTranscript = Boolean(target.fullPath);
  const parsed = parseContextLinesIncremental(readPath);

  let firstUserSnippet = '';
  let lastSettingsModel = null;
  let lastExplicitModel = null;
  let firstExplicitModel = null;

  // First pass: resolve models, snippet, locate first planner, last planner, last checkpoint
  let firstPlannerIdx = -1;
  let lastPlannerIdx = -1;
  let lastCheckpointIdx = -1;
  let compactionCount = 0;

  for (let i = 0; i < parsed.length; i++) {
    const obj = parsed[i];
    if (obj.type === 'USER_INPUT' && typeof obj.content === 'string') {
      const m = SETTINGS_MODEL_RE.exec(obj.content);
      if (m) lastSettingsModel = m[1].trim();
      if (!firstUserSnippet) {
        const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/.exec(obj.content);
        const raw = reqMatch ? reqMatch[1] : obj.content;
        firstUserSnippet = raw.replace(/\s+/g, ' ').trim().slice(0, 80);
      }
    }
    if (obj.type === 'CHECKPOINT') {
      compactionCount += 1;
      lastCheckpointIdx = i;
    }
    const promptTok = (Number(obj.input_tokens) || 0) + (Number(obj.cache_read_tokens) || 0);
    if (obj.type === 'PLANNER_RESPONSE' && promptTok > 0) {
      if (obj.model && typeof obj.model === 'string' && obj.model.trim()) {
        lastExplicitModel = obj.model.trim();
        if (!firstExplicitModel) firstExplicitModel = lastExplicitModel;
      }
      if (firstPlannerIdx === -1) firstPlannerIdx = i;
      lastPlannerIdx = i;
    }
  }

  const resolvedTitle =
    target.title && !target.title.startsWith(target.convId.slice(0, 8))
      ? target.title
      : firstUserSnippet || target.title || target.convId.slice(0, 12);

  // Build step-by-step forensics timeline & session-wide totals
  const steps = [];
  const anomalyCounts = {
    cache_drop: 0,
    idle_ttl_miss: 0,
    model_switch: 0,
    compaction: 0,
    error: 0,
  };
  const sessionTotals = emptyBucket();
  const sessionToolsMap = new Map(); // toolName -> { name, category, calls, totalResultChars, activeTokens }
  const modelSet = new Set();

  let prevPlanner = null;
  let prevStepTsMs = 0;
  let justCompacted = false;
  let pendingCompactionStep = null;
  let peakContextTokens = 0;
  let curSettingsModel = null;
  let curExplicitModel = firstExplicitModel;
  let pendingToolQueueAll = [];
  let prevToolCallsRaw = null;
  const contextSpikes = [];

  const summarizeToolCallLabel = (tc) => {
    const name = normalizeToolCallName(tc);
    const args = tc?.args || {};
    let hint = '';
    if (args.Path || args.TargetFile || args.path) {
      hint = basename(String(args.Path || args.TargetFile || args.path).replace(/^["']|["']$/g, ''));
    } else if (args.CommandLine || args.command) {
      hint = maskSecrets(String(args.CommandLine || args.command).replace(/\s+/g, ' ').trim()).slice(0, 28);
    } else if (args.Query || args.query) {
      hint = String(args.Query || args.query).trim().slice(0, 24);
    }
    return hint ? `${name}(${hint})` : name;
  };

  for (let i = 0; i < parsed.length; i++) {
    const obj = parsed[i];
    const tsMs = Date.parse(obj.created_at) || 0;

    if (obj.type === 'USER_INPUT' && typeof obj.content === 'string') {
      const m = SETTINGS_MODEL_RE.exec(obj.content);
      if (m) curSettingsModel = m[1].trim();
      pendingToolQueueAll = [];
      continue;
    }

    if (obj.type === 'GENERIC') {
      const toolName = pendingToolQueueAll.shift() || 'tool_result';
      const cLen = typeof obj.content === 'string' ? obj.content.length : 0;
      if (!sessionToolsMap.has(toolName)) {
        sessionToolsMap.set(toolName, {
          name: toolName,
          category: classifyToolCategory(toolName),
          calls: 0,
          totalResultChars: 0,
          activeTokens: 0,
        });
      }
      sessionToolsMap.get(toolName).totalResultChars += cLen;
      continue;
    }

    if (obj.type === 'CHECKPOINT') {
      anomalyCounts.compaction += 1;
      justCompacted = true;
      pendingToolQueueAll = [];
      const ckptStep = {
        stepIndex: obj.step_index ?? i,
        type: 'CHECKPOINT',
        createdAt: obj.created_at || '',
        timeLabel: formatTimeShort(obj.created_at),
        model: prevPlanner?.model || curExplicitModel || 'unknown',
        modelDisplayName: formatModelDisplayName(prevPlanner?.model || curExplicitModel || 'unknown'),
        contextTokens: prevPlanner?.contextTokens || 0,
        beforeContextTokens: prevPlanner?.contextTokens || 0,
        afterContextTokens: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        cacheHitRate: 0,
        gapSec: prevStepTsMs && tsMs ? Math.max(0, Math.round((tsMs - prevStepTsMs) / 1000)) : 0,
        tools: [],
        anomalies: ['compaction'],
        note: `上下文压缩（摘要 ${fmtShort(estimateTextTokens(obj.content || ''))} tok）`,
      };
      steps.push(ckptStep);
      pendingCompactionStep = ckptStep;
      if (tsMs) prevStepTsMs = tsMs;
      continue;
    }

    if (obj.type === 'ERROR_MESSAGE') {
      anomalyCounts.error += 1;
      const errRaw =
        (typeof obj.error === 'string' ? obj.error : obj.error?.message || '') ||
        (typeof obj.content === 'string' ? obj.content : '');
      const snippet = errRaw.replace(/\s+/g, ' ').trim().slice(0, 90) || '请求报错';
      steps.push({
        stepIndex: obj.step_index ?? i,
        type: 'ERROR_MESSAGE',
        createdAt: obj.created_at || '',
        timeLabel: formatTimeShort(obj.created_at),
        model: prevPlanner?.model || curExplicitModel || 'unknown',
        modelDisplayName: formatModelDisplayName(prevPlanner?.model || curExplicitModel || 'unknown'),
        contextTokens: prevPlanner?.contextTokens || 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        cacheHitRate: 0,
        gapSec: prevStepTsMs && tsMs ? Math.max(0, Math.round((tsMs - prevStepTsMs) / 1000)) : 0,
        tools: [],
        anomalies: ['error'],
        note: snippet,
      });
      if (tsMs) prevStepTsMs = tsMs;
      continue;
    }

    if (obj.type !== 'PLANNER_RESPONSE') continue;

    const inputTokens = Number(obj.input_tokens) || 0;
    const cacheReadTokens = Number(obj.cache_read_tokens) || 0;
    const outputTokens = Number(obj.output_tokens) || 0;
    const contextTokens = inputTokens + cacheReadTokens;
    if (contextTokens === 0 && outputTokens === 0) continue;

    if (obj.model && typeof obj.model === 'string' && obj.model.trim()) {
      curExplicitModel = obj.model.trim();
    }
    const modelId = normalizeModelId(obj.model || curExplicitModel, curSettingsModel);
    modelSet.add(modelId);

    const { thinkingTokens, toolCallTokens, replyTokens } = estimateOutputSplit(obj, outputTokens);
    const tools =
      Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0
        ? obj.tool_calls.map((tc) => normalizeToolCallName(tc))
        : [];
    pendingToolQueueAll = [...tools];
    for (const tn of tools) {
      if (!sessionToolsMap.has(tn)) {
        sessionToolsMap.set(tn, {
          name: tn,
          category: classifyToolCategory(tn),
          calls: 0,
          totalResultChars: 0,
          activeTokens: 0,
        });
      }
      sessionToolsMap.get(tn).calls += 1;
    }

    const cacheHitRate = contextTokens > 0 ? cacheReadTokens / contextTokens : 0;
    const gapSec =
      prevStepTsMs && tsMs ? Math.max(0, Math.round((tsMs - prevStepTsMs) / 1000)) : 0;

    // Track biggest single-step context jumps ("Top Context Spikes") attributed to preceding tool call(s)
    // Lazy-summarize tool call labels (avoids running maskSecrets regexes on 95%+ non-spike turns)
    if (prevPlanner && !justCompacted && prevPlanner.contextTokens > 0) {
      const deltaTokens = contextTokens - prevPlanner.contextTokens;
      const hasPrevTools = Array.isArray(prevToolCallsRaw) && prevToolCallsRaw.length > 0;
      if (deltaTokens >= 3_000 && (hasPrevTools || deltaTokens >= 6_000)) {
        const prevToolLabels = hasPrevTools ? prevToolCallsRaw.map((tc) => summarizeToolCallLabel(tc)) : [];
        const substantive = prevToolLabels.filter((l) => !/^(?:update_focus|update_steps)\b/.test(l));
        const chosen = substantive.length > 0 ? substantive : prevToolLabels;
        const counts = new Map();
        for (const lbl of chosen) counts.set(lbl, (counts.get(lbl) || 0) + 1);
        const deduped = [...counts.entries()]
          .slice(0, 2)
          .map(([lbl, cnt]) => (cnt > 1 ? `${lbl} ×${cnt}` : lbl));
        contextSpikes.push({
          stepIndex: obj.step_index ?? i,
          timeLabel: formatTimeShort(obj.created_at),
          deltaTokens,
          contextTokens,
          label: deduped.join(', ') || 'turn input',
        });
      }
    }
    prevToolCallsRaw =
      Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0 ? obj.tool_calls : null;

    if (contextTokens > peakContextTokens) peakContextTokens = contextTokens;
    if (pendingCompactionStep) {
      pendingCompactionStep.afterContextTokens = contextTokens;
      pendingCompactionStep.note = `上下文压缩 ${fmtShort(pendingCompactionStep.beforeContextTokens)} → ${fmtShort(contextTokens)}`;
      pendingCompactionStep = null;
    }

    const anomalies = [];
    if (prevPlanner && prevPlanner.model !== modelId) {
      anomalies.push('model_switch');
      anomalyCounts.model_switch += 1;
    }
    if (!justCompacted && prevPlanner && !anomalies.includes('model_switch')) {
      if (gapSec >= 300 && cacheHitRate < 0.3 && contextTokens >= 15_000) {
        anomalies.push('idle_ttl_miss');
        anomalyCounts.idle_ttl_miss += 1;
      } else if (
        prevPlanner.cacheHitRate >= 0.65 &&
        prevPlanner.cacheHitRate - cacheHitRate >= 0.3 &&
        contextTokens >= 15_000
      ) {
        anomalies.push('cache_drop');
        anomalyCounts.cache_drop += 1;
      }
    }

    const { estCostUsd } = estimateCostUsd(modelId, inputTokens, cacheReadTokens, outputTokens);
    addRecordToBucket(sessionTotals, {
      conversationId: target.convId,
      model: modelId,
      inputTokens,
      cacheReadTokens,
      outputTokens,
      thinkingTokens,
      toolCallTokens,
      replyTokens,
    });

    const stepRec = {
      stepIndex: obj.step_index ?? i,
      type: 'PLANNER_RESPONSE',
      createdAt: obj.created_at || '',
      timeLabel: formatTimeShort(obj.created_at),
      model: modelId,
      modelDisplayName: formatModelDisplayName(modelId),
      contextTokens,
      inputTokens,
      cacheReadTokens,
      outputTokens,
      thinkingTokens,
      toolCallTokens,
      replyTokens,
      cacheHitRate,
      costUsd: Number(estCostUsd.toFixed(4)),
      gapSec,
      tools,
      anomalies,
      note: '',
    };
    steps.push(stepRec);
    prevPlanner = stepRec;
    justCompacted = false;
    if (tsMs) prevStepTsMs = tsMs;
  }

  // Compute exact current context & 10-category breakdown for active window
  const latestPlannerObj = lastPlannerIdx >= 0 ? parsed[lastPlannerIdx] : null;
  const currentContextTokens = latestPlannerObj
    ? (Number(latestPlannerObj.input_tokens) || 0) + (Number(latestPlannerObj.cache_read_tokens) || 0)
    : 0;
  const currentModel = prevPlanner?.model || lastExplicitModel || 'unknown';
  const limits = getModelContextLimits(currentModel);

  // Determine exact Turn 1 baseline overhead (system prompt + built-in tools + skills + mcp + rules)
  let exactBaselineTokens = 0;
  if (firstPlannerIdx >= 0) {
    const fp = parsed[firstPlannerIdx];
    const fpTotal = (Number(fp.input_tokens) || 0) + (Number(fp.cache_read_tokens) || 0);
    let preFirstRaw = 0;
    for (let i = 0; i < firstPlannerIdx; i++) {
      preFirstRaw += estimateTextTokens(typeof parsed[i].content === 'string' ? parsed[i].content : '');
    }
    exactBaselineTokens = Math.max(0, fpTotal - preFirstRaw);
  }
  const effectiveBaseline = Math.min(currentContextTokens, exactBaselineTokens);

  // Split static baseline using local skills/mcp/rules scan
  const localStatic = scanLocalStaticContext(target.workspacePath);
  let skillsTok = localStatic.skillsTokens;
  let mcpTok = localStatic.mcpTokens;
  let rulesTok = localStatic.rulesTokens;
  const knownStaticSum = skillsTok + mcpTok + rulesTok;
  if (effectiveBaseline > 0 && knownStaticSum > effectiveBaseline * 0.55) {
    // Scale proportionally (e.g. subagents have smaller system prompts without full skills/mcp)
    const cap = Math.round(effectiveBaseline * (target.isSubagent ? 0.25 : 0.45));
    const scale = knownStaticSum > 0 ? cap / knownStaticSum : 0;
    skillsTok = Math.round(skillsTok * scale);
    mcpTok = Math.round(mcpTok * scale);
    rulesTok = Math.round(rulesTok * scale);
  }
  const systemToolsTok = Math.max(0, effectiveBaseline - skillsTok - mcpTok - rulesTok);

  // Walk active window (from lastCheckpointIdx to lastPlannerIdx) to measure dynamic context shares
  const activeStart = lastCheckpointIdx >= 0 ? lastCheckpointIdx : 0;
  const rawDyn = {
    checkpoint: 0,
    tool_results: 0,
    assistant: 0,
    user_input: 0,
    system_subagent: 0,
    errors: 0,
  };
  const activeToolMap = new Map(); // toolName -> { name, category, count, rawTok }
  let pendingQueue = [];
  let subagentMsgCount = 0;

  if (lastPlannerIdx >= 0) {
    for (let i = activeStart; i < lastPlannerIdx; i++) {
      const obj = parsed[i];
      const contentStr = typeof obj.content === 'string' ? obj.content : '';
      if (obj.type === 'CHECKPOINT') {
        rawDyn.checkpoint += estimateTextTokens(contentStr);
        pendingQueue = [];
      } else if (obj.type === 'USER_INPUT') {
        rawDyn.user_input += estimateTextTokens(contentStr);
        pendingQueue = [];
      } else if (obj.type === 'PLANNER_RESPONSE') {
        // Only assistant text + tool call JSON persist in subsequent prompts (thought signatures are compact)
        rawDyn.assistant += estimateTextTokens(contentStr) + estimateToolCallsTokens(obj.tool_calls) + 20;
        pendingQueue = Array.isArray(obj.tool_calls)
          ? obj.tool_calls.map((tc) => normalizeToolCallName(tc))
          : [];
      } else if (obj.type === 'GENERIC') {
        const tName = pendingQueue.shift() || 'tool_result';
        const tok = Math.max(12, estimateTextTokens(contentStr));
        rawDyn.tool_results += tok;
        if (!activeToolMap.has(tName)) {
          activeToolMap.set(tName, {
            name: tName,
            category: classifyToolCategory(tName),
            count: 0,
            rawTok: 0,
          });
        }
        const entry = activeToolMap.get(tName);
        entry.count += 1;
        entry.rawTok += tok;
      } else if (obj.type === 'SYSTEM_MESSAGE') {
        rawDyn.system_subagent += estimateTextTokens(contentStr);
        if (contentStr.includes('subagent') || contentStr.includes('Subagent')) {
          subagentMsgCount += 1;
        }
      } else if (obj.type === 'ERROR_MESSAGE') {
        rawDyn.errors += estimateTextTokens(
          contentStr || (typeof obj.error === 'string' ? obj.error : '')
        );
      }
    }
  }

  // Pending tokens written AFTER the last planner response (awaiting next model turn)
  let pendingAfterLastPlanner = 0;
  if (lastPlannerIdx >= 0) {
    // Include last planner's own visible output + any subsequent steps
    const lp = parsed[lastPlannerIdx];
    pendingAfterLastPlanner +=
      estimateTextTokens(typeof lp.content === 'string' ? lp.content : '') +
      estimateToolCallsTokens(lp.tool_calls);
    for (let i = lastPlannerIdx + 1; i < parsed.length; i++) {
      const s = parsed[i];
      if (typeof s.content === 'string') {
        pendingAfterLastPlanner += estimateTextTokens(s.content);
      }
    }
  }

  const dynamicBudget = Math.max(0, currentContextTokens - effectiveBaseline);
  const rawDynSum = Object.values(rawDyn).reduce((a, b) => a + b, 0);
  const dynScale = rawDynSum > 0 ? dynamicBudget / rawDynSum : 0;

  const calDyn = {
    tool_results: Math.round(rawDyn.tool_results * dynScale),
    checkpoint: Math.round(rawDyn.checkpoint * dynScale),
    assistant: Math.round(rawDyn.assistant * dynScale),
    user_input: Math.round(rawDyn.user_input * dynScale),
    system_subagent: Math.round(rawDyn.system_subagent * dynScale),
    errors: Math.round(rawDyn.errors * dynScale),
  };
  // Eliminate ±1..3 rounding drift so sum strictly equals currentContextTokens
  const calDynSum = Object.values(calDyn).reduce((a, b) => a + b, 0);
  const drift = dynamicBudget - calDynSum;
  if (drift !== 0 && currentContextTokens > 0) {
    // Apply rounding delta to the largest dynamic bucket (or user_input if empty)
    let maxKey = 'tool_results';
    let maxVal = -1;
    for (const [k, v] of Object.entries(calDyn)) {
      if (v > maxVal) {
        maxVal = v;
        maxKey = k;
      }
    }
    calDyn[maxKey] = Math.max(0, calDyn[maxKey] + drift);
  }

  // Calibrate active per-tool context breakdown
  const rawActiveToolSum = [...activeToolMap.values()].reduce((a, b) => a + b.rawTok, 0);
  const activeToolBreakdown = [...activeToolMap.values()]
    .map((e) => {
      const tokens =
        rawActiveToolSum > 0
          ? Math.round((e.rawTok / rawActiveToolSum) * calDyn.tool_results)
          : 0;
      if (sessionToolsMap.has(e.name)) {
        sessionToolsMap.get(e.name).activeTokens = tokens;
      }
      return {
        name: e.name,
        category: e.category,
        count: e.count,
        tokens,
        shareOfContext: currentContextTokens > 0 ? tokens / currentContextTokens : 0,
      };
    })
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 15);

  const effectiveLimit = Math.max(limits.compactAt, currentContextTokens > limits.compactAt ? limits.apiWindow : limits.compactAt);
  const remainingToCompact = Math.max(0, limits.compactAt - currentContextTokens);
  const remainingToApiWindow = Math.max(0, limits.apiWindow - currentContextTokens);
  const usedRatio = effectiveLimit > 0 ? Math.min(1, currentContextTokens / effectiveLimit) : 0;

  const breakdown = [
    {
      key: 'tool_results',
      label: '工具返回结果',
      group: 'dynamic',
      color: '#2563eb',
      tokens: calDyn.tool_results,
      estimated: false,
      detail: activeToolBreakdown.length
        ? `Top: ${activeToolBreakdown.slice(0, 2).map((t) => `${t.name} (${fmtShort(t.tokens)})`).join(', ')}`
        : '',
    },
    {
      key: 'system_tools',
      label: 'System Prompt & 内置工具',
      group: 'static',
      color: '#6366f1',
      tokens: systemToolsTok,
      estimated: true,
      detail: '首轮实测基线扣除 Skills/MCP/Rules',
    },
    {
      key: 'checkpoint',
      label: '压缩摘要 (Checkpoint)',
      group: 'dynamic',
      color: '#f59e0b',
      tokens: calDyn.checkpoint,
      estimated: false,
      detail: compactionCount > 0 ? `已压缩 ${compactionCount} 次` : '',
    },
    {
      key: 'assistant',
      label: '模型回复与调用参数',
      group: 'dynamic',
      color: '#10b981',
      tokens: calDyn.assistant,
      estimated: false,
      detail: '',
    },
    {
      key: 'skills',
      label: 'Skills 索引',
      group: 'static',
      color: '#8b5cf6',
      tokens: skillsTok,
      estimated: true,
      detail: `${localStatic.skillsCount} 个 Skill 元数据`,
    },
    {
      key: 'user_input',
      label: '用户消息',
      group: 'dynamic',
      color: '#06b6d4',
      tokens: calDyn.user_input,
      estimated: false,
      detail: '',
    },
    {
      key: 'mcp_catalog',
      label: 'MCP 工具列表',
      group: 'static',
      color: '#ec4899',
      tokens: mcpTok,
      estimated: true,
      detail: `${localStatic.mcpServersCount} 服务 / ${localStatic.mcpToolsCount} 工具`,
    },
    {
      key: 'system_subagent',
      label: '系统与子代理消息',
      group: 'dynamic',
      color: '#f97316',
      tokens: calDyn.system_subagent,
      estimated: false,
      detail: subagentMsgCount > 0 ? `含 ${subagentMsgCount} 条子代理回传` : '',
    },
    {
      key: 'user_rules',
      label: 'User Rules / GEMINI.md',
      group: 'static',
      color: '#14b8a6',
      tokens: rulesTok,
      estimated: true,
      detail: localStatic.rulesCount > 0 ? `${localStatic.rulesCount} 份规则文件` : '未配置常驻规则',
    },
    {
      key: 'errors',
      label: '报错信息',
      group: 'dynamic',
      color: '#ef4444',
      tokens: calDyn.errors,
      estimated: false,
      detail: '',
    },
  ].map((item) => ({
    ...item,
    shareOfContext: currentContextTokens > 0 ? item.tokens / currentContextTokens : 0,
    shareOfLimit: effectiveLimit > 0 ? item.tokens / effectiveLimit : 0,
  }));

  const sessionTools = [...sessionToolsMap.values()]
    .map((t) => ({
      name: t.name,
      category: t.category,
      calls: t.calls,
      activeTokens: t.activeTokens,
      estTotalResultTokens: Math.ceil(t.totalResultChars / 3.8),
    }))
    .sort((a, b) => b.calls - a.calls || b.activeTokens - a.activeTokens)
    .slice(0, 25);

  const finalizedTotals = finalizeBucket(sessionTotals);

  // Infer Prompt Cache TTL: default 300s (5m); upgrade to 900s (15m) if this session observed a >=50% hit after >=6m idle
  let cacheTtlSec = 300;
  for (const s of steps) {
    if (s.type === 'PLANNER_RESPONSE' && s.gapSec >= 360 && s.gapSec <= 1200 && s.cacheHitRate >= 0.5) {
      cacheTtlSec = 900;
      break;
    }
  }
  const lastCallAt = prevPlanner?.createdAt || '';
  const lastCallTsMs = lastCallAt ? Date.parse(lastCallAt) || 0 : 0;
  const topContextSpikes = contextSpikes
    .sort((a, b) => b.deltaTokens - a.deltaTokens)
    .slice(0, 5);

  const result = {
    found: true,
    etag,
    generatedAt: new Date().toISOString(),
    conversationId: target.convId,
    title: resolvedTitle,
    isSubagent: target.isSubagent,
    agentName: target.agentName,
    parentConversationId: target.parentId,
    workspaceName: target.workspaceName,
    workspacePath: target.workspacePath,
    product: target.product,
    usedFullTranscript,
    model: currentModel,
    modelDisplayName: formatModelDisplayName(currentModel),
    modelsUsed: [...modelSet].map((m) => ({ model: m, displayName: formatModelDisplayName(m) })),
    context: {
      currentTokens: currentContextTokens,
      pendingNextTurnTokens: pendingAfterLastPlanner,
      baselineTokens: effectiveBaseline,
      dynamicTokens: dynamicBudget,
      compactAt: limits.compactAt,
      apiWindow: limits.apiWindow,
      effectiveLimit,
      limitLabel: limits.label,
      remainingToCompact,
      remainingToApiWindow,
      usedRatio,
      compactionCount,
      peakContextTokens,
      latestCacheHitRate: prevPlanner?.cacheHitRate || 0,
      latestInputTokens: prevPlanner?.inputTokens || 0,
      latestCacheReadTokens: prevPlanner?.cacheReadTokens || 0,
      latestOutputTokens: prevPlanner?.outputTokens || 0,
      lastCallAt,
      lastCallTsMs,
      cacheTtlSec,
    },
    breakdown,
    staticAudit: localStatic.audit || { skills: [], mcpServers: [], rules: [] },
    activeToolBreakdown,
    sessionTotals: finalizedTotals,
    sessionTools,
    topContextSpikes,
    anomalyCounts,
    totalSteps: steps.length,
    steps,
    recentConversations,
  };

  if (contextAnalysisCache.size >= 12) {
    const oldest = contextAnalysisCache.keys().next().value;
    contextAnalysisCache.delete(oldest);
  }
  contextAnalysisCache.set(target.convId, { etag, result });
  if (process.env.TOKEN_TRACKER_LONG_LIVED === '1' && !options.skipRecentList) {
    writeLiveStatusSnapshot({ ctx: result });
  }
  return result;
}

const CAT_LABELS_EN = {
  tool_results: 'Tool Results',
  system_tools: 'System Prompt & Built-in Tools',
  checkpoint: 'Checkpoint Summary',
  assistant: 'Assistant Replies & Tool Calls',
  skills: 'Skills Index',
  user_input: 'User Messages',
  mcp_catalog: 'MCP Tool Catalog',
  system_subagent: 'System & Subagent Messages',
  user_rules: 'User Rules / GEMINI.md',
  errors: 'Error Messages',
};

export function maskSecrets(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/\b(sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|xox[baprs]-[0-9A-Za-z-]{10,})\b/g, '[REDACTED_SECRET]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, '$1[REDACTED]')
    .replace(/((?:api[_-]?key|token|secret|password)\s*[=:]\s*['"]?)[^\s'",;]{8,}/gi, '$1[REDACTED]');
}

function unquoteArg(val) {
  const s = String(val ?? '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  return s;
}

/**
 * Generate a 0-LLM, secret-masked Session Handoff Brief directly from local transcript logs
 * so users can paste progress into a fresh conversation when context fills up.
 */
export async function generateSessionHandoffBrief(targetConvId = null, langOpt = null) {
  const lang = resolveLang(langOpt);
  if (typeof targetConvId === 'string' && /^codex:/i.test(targetConvId.trim())) {
    return generateCodexHandoffBrief(targetConvId.trim().slice(6), langOpt);
  }
  const ctx = await analyzeConversationContext(targetConvId, { skipRecentList: true });
  if (!ctx || !ctx.found) {
    return {
      found: false,
      markdown: lang === 'en' ? 'No conversation transcript found to pack.' : '未找到可打包交接的本地对话日志。',
    };
  }

  // Locate transcript path for direct extraction of user requests, edited files, commands & latest reply
  let readPath = null;
  for (const appDir of findAntigravityAppDirs()) {
    const logsDir = join(appDir, 'brain', ctx.conversationId, '.system_generated', 'logs');
    const fullP = join(logsDir, 'transcript_full.jsonl');
    const compactP = join(logsDir, 'transcript.jsonl');
    if (existsSync(fullP)) {
      readPath = fullP;
      break;
    }
    if (existsSync(compactP)) {
      readPath = compactP;
      break;
    }
  }

  const parsed = readPath ? parseContextLinesIncremental(readPath) : [];
  const userRequests = [];
  const modifiedFiles = new Set();
  const recentCommands = [];
  const recentErrors = [];
  let latestReply = '';
  let latestReplyLine = 0;
  let latestCheckpoint = '';
  const wsPrefix = ctx.workspacePath ? ctx.workspacePath.replace(/[/\\]+$/, '') + '/' : '';

  const cleanRel = (p) => {
    const u = unquoteArg(p);
    if (!u) return '';
    return wsPrefix && u.startsWith(wsPrefix) ? u.slice(wsPrefix.length) : u;
  };

  for (let i = 0; i < parsed.length; i++) {
    const obj = parsed[i];
    const lineNo = i + 1;
    if (obj.type === 'USER_INPUT' && typeof obj.content === 'string') {
      const m = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i.exec(obj.content);
      const text = (m ? m[1] : obj.content).replace(/\s+/g, ' ').trim();
      if (text && !/^\/(?:context|ctx|compact)\b/i.test(text)) {
        userRequests.push({ text: maskSecrets(text).slice(0, 240), lineNo });
      }
    } else if (obj.type === 'CHECKPOINT' && typeof obj.content === 'string') {
      latestCheckpoint = maskSecrets(obj.content.trim()).slice(0, 800);
    } else if (obj.type === 'ERROR_MESSAGE') {
      const errRaw =
        (typeof obj.error === 'string' ? obj.error : obj.error?.message || '') ||
        (typeof obj.content === 'string' ? obj.content : '');
      const clean = maskSecrets(errRaw.replace(/\s+/g, ' ').trim()).slice(0, 180);
      if (clean) recentErrors.push({ text: clean, lineNo });
    } else if (obj.type === 'PLANNER_RESPONSE') {
      if (typeof obj.content === 'string' && obj.content.trim()) {
        latestReply = maskSecrets(obj.content.trim());
        latestReplyLine = lineNo;
      }
      if (Array.isArray(obj.tool_calls)) {
        for (const tc of obj.tool_calls) {
          const name = String(tc?.name || '');
          const args = tc?.args || {};
          if (
            ['edit_file', 'write_file', 'replace_file_content', 'multi_replace_file_content', 'create_file'].includes(
              name
            )
          ) {
            const p = cleanRel(args.Path || args.TargetFile || args.path || '');
            if (p) {
              modifiedFiles.delete(p);
              modifiedFiles.add(p);
            }
          } else if (name === 'run_command') {
            const cmd = maskSecrets(unquoteArg(args.CommandLine || args.command || '').replace(/\s+/g, ' ').trim());
            if (cmd) recentCommands.push({ cmd: cmd.slice(0, 140), lineNo });
          }
        }
      }
    }
  }

  const firstGoal = userRequests[0]?.text || ctx.title;
  const tailReqs = userRequests.length > 1 ? userRequests.slice(-4) : [];
  const filesList = [...modifiedFiles].slice(-20);
  const cmdsList = recentCommands.slice(-8);
  const errsList = recentErrors.slice(-4);
  const gitLive = ctx.workspacePath ? inspectWorkspaceGitState(ctx.workspacePath) : null;
  const c = ctx.context;
  const pct = (c.usedRatio * 100).toFixed(1);

  const lines = [];
  if (lang === 'en') {
    lines.push(`Please continue our work from previous session \`${ctx.conversationId.slice(0, 8)}\` (${ctx.title}).`);
    lines.push('');
    lines.push(
      '> **Pre-flight & Reading Priority**: Read `[P0 Must-Read]` > `★ Latest Request` in `[P1]` > `[P2 On-Demand]` (only use `read_file(StartLine, EndLine)` via `[jsonl Lx]` anchors when you need exact raw details). Start your first reply with a **3-line Pre-flight Alignment** (`Workspace Check` / `Execution Plan (1-2-3)` / `Guardrails & Rejected Approaches (if any; write None otherwise)`), then proceed cleanly.'
    );
    lines.push('');
    lines.push('## [P0 Must-Read] Session Snapshot & Critical Signals');
    lines.push(
      `- **Project**: ${ctx.workspaceName || '(global)'} · **Model**: ${ctx.modelDisplayName} · **Context**: ${fmtShort(c.currentTokens)} / ${fmtShort(c.effectiveLimit)} (${pct}%)`
    );
    if (gitLive) {
      lines.push(
        `- **Current Disk Git State**: branch \`${gitLive.branch}\` · ${gitLive.dirtyCount > 0 ? `${gitLive.dirtyCount} uncommitted change(s)` : 'clean working tree'}`
      );
      if (gitLive.recentCommits.length > 0) {
        lines.push(`- **Latest Commits on Disk**: ${gitLive.recentCommits.map((cm) => `\`${cm}\``).join(' · ')}`);
      }
    }
    lines.push(`- **Session Start (#1)**: ${firstGoal}`);
    if (userRequests.length > 1) {
      const startIdx = Math.max(1, userRequests.length - 3);
      lines.push('- **Recent Request Trajectory**:');
      for (let i = startIdx; i < userRequests.length; i++) {
        const req = userRequests[i];
        const reqText = typeof req === 'string' ? req : req?.text || '';
        if (reqText) lines.push(`  - \`#${i + 1}\`: ${reqText}`);
      }
    }
    if (filesList.length > 0) {
      lines.push('');
      lines.push('### Files Created / Modified');
      for (const f of filesList) lines.push(`- \`${f}\``);
    }
    if (errsList.length > 0) {
      lines.push('');
      lines.push('### ⚠️ Recent Errors to Watch');
      for (const e of errsList) lines.push(`- ⚠️ ${e.text} \`[jsonl L${e.lineNo}]\``);
    }
    if (tailReqs.length > 0 || latestReply || latestCheckpoint) {
      lines.push('');
      lines.push('## [P1] Recent Requests & Latest Progress');
      if (tailReqs.length > 0) {
        for (let idx = 0; idx < tailReqs.length; idx++) {
          const r = tailReqs[idx];
          const star = idx === tailReqs.length - 1 ? ' **★ Latest Request** · ' : '';
          lines.push(`- ${star}${r.text} \`[jsonl L${r.lineNo}]\``);
        }
      }
      if (latestReply) {
        lines.push('');
        lines.push(`### Latest Completed Progress${latestReplyLine ? ` \`[jsonl L${latestReplyLine}]\`` : ''}`);
        lines.push(latestReply.length > 900 ? latestReply.slice(0, 900) + '…' : latestReply);
      } else if (latestCheckpoint) {
        lines.push('');
        lines.push('### Last Compaction Summary');
        lines.push(latestCheckpoint);
      }
    }
    if (readPath || cmdsList.length > 0) {
      lines.push('');
      lines.push('## [P2 On-Demand] Raw Transcript & Command Index');
      if (readPath) {
        lines.push(
          `- **Raw Transcript**: \`${readPath}\` _(for \`[jsonl L]\` anchors, use \`read_file(StartLine=L, EndLine=L+3)\` to cover the call + adjacent output; avoid reading dozens of JSONL lines at once)_`
        );
      }
      for (const cmd of cmdsList) lines.push(`- \`${cmd.cmd}\` \`[jsonl L${cmd.lineNo}]\``);
    }
  } else {
    lines.push(`请承接上一个会话 \`${ctx.conversationId.slice(0, 8)}\`（${ctx.title}）的进度继续推进：`);
    lines.push('');
    lines.push(
      '> **阅读优先级与行动前对齐**：请按 `[P0 必看]` > `[P1]` 中标 `★ 最新指令` > `[P2 按需查阅]`（仅需核实细节时配合 `[jsonl Lx]` 行号锚点 `read_file` 读取）阅读。回复开头请先输出 **3 行行动前对齐**（`核对现状` / `执行计划（1-2-3）` / `已排除方案与红线（仅上下文有明确证据时写，否则写「无」）`），随后再推进下一步。'
    );
    lines.push('');
    lines.push('## [P0 必看] 会话快照与关键信号');
    lines.push(
      `- **项目**：${ctx.workspaceName || '全局'} · **模型**：${ctx.modelDisplayName} · **原上下文水位**：${fmtShort(c.currentTokens)} / ${fmtShort(c.effectiveLimit)}（${pct}%）`
    );
    if (gitLive) {
      lines.push(
        `- **当前磁盘 Git 现场**：分支 \`${gitLive.branch}\` · ${gitLive.dirtyCount > 0 ? `${gitLive.dirtyCount} 个未提交改动` : '工作区干净'}`
      );
      if (gitLive.recentCommits.length > 0) {
        lines.push(`- **磁盘最新提交**：${gitLive.recentCommits.map((cm) => `\`${cm}\``).join(' · ')}`);
      }
    }
    lines.push(`- **会话起点（#1）**：${firstGoal}`);
    if (userRequests.length > 1) {
      const startIdx = Math.max(1, userRequests.length - 3);
      lines.push('- **近期诉求轨迹**：');
      for (let i = startIdx; i < userRequests.length; i++) {
        const req = userRequests[i];
        const reqText = typeof req === 'string' ? req : req?.text || '';
        if (reqText) lines.push(`  - \`#${i + 1}\`：${reqText}`);
      }
    }
    if (filesList.length > 0) {
      lines.push('');
      lines.push('### 已修改 / 创建的关键文件');
      for (const f of filesList) lines.push(`- \`${f}\``);
    }
    if (errsList.length > 0) {
      lines.push('');
      lines.push('### ⚠️ 近期需关注的报错');
      for (const e of errsList) lines.push(`- ⚠️ ${e.text} \`[jsonl L${e.lineNo}]\``);
    }
    if (tailReqs.length > 0 || latestReply || latestCheckpoint) {
      lines.push('');
      lines.push('## [P1] 最近指令与最新进展');
      if (tailReqs.length > 0) {
        for (let idx = 0; idx < tailReqs.length; idx++) {
          const r = tailReqs[idx];
          const star = idx === tailReqs.length - 1 ? ' **★ 最新指令** · ' : '';
          lines.push(`- ${star}${r.text} \`[jsonl L${r.lineNo}]\``);
        }
      }
      if (latestReply) {
        lines.push('');
        lines.push(`### 上一轮最新进展${latestReplyLine ? ` \`[jsonl L${latestReplyLine}]\`` : ''}`);
        lines.push(latestReply.length > 900 ? latestReply.slice(0, 900) + '…' : latestReply);
      } else if (latestCheckpoint) {
        lines.push('');
        lines.push('### 最近压缩摘要');
        lines.push(latestCheckpoint);
      }
    }
    if (readPath || cmdsList.length > 0) {
      lines.push('');
      lines.push('## [P2 按需查阅] 原始轨迹与命令索引');
      if (readPath) {
        lines.push(
          `- **原始对话日志**：\`${readPath}\` _（查 \`[jsonl L]\` 锚点时用 \`read_file(StartLine=L, EndLine=L+3)\` 覆盖调用与紧邻输出；勿一次扫几十行，JSONL 单行可能极大）_`
        );
      }
      for (const cmd of cmdsList) lines.push(`- \`${cmd.cmd}\` \`[jsonl L${cmd.lineNo}]\``);
    }
  }

  return {
    found: true,
    conversationId: ctx.conversationId,
    filesCount: filesList.length,
    markdown: lines.join('\n'),
  };
}

// ---------------------------------------------------------------------------
// OpenAI Codex Local Session Reader & Cross-Agent Handoff (SQLite + JSONL)
// ---------------------------------------------------------------------------
let sqliteModCache = undefined;

async function getNodeSqliteSync() {
  if (sqliteModCache !== undefined) return sqliteModCache;
  try {
    const mod = await import('node:sqlite');
    sqliteModCache = mod?.DatabaseSync || null;
  } catch {
    sqliteModCache = null;
  }
  return sqliteModCache;
}

function findLatestCodexSqlite(prefix) {
  const codexDir = join(homedir(), '.codex');
  if (!existsSync(codexDir)) return null;
  const re = new RegExp(`^${prefix}_(\\d+)\\.sqlite$`);
  let best = null;
  let bestVer = -1;
  try {
    for (const f of readdirSync(codexDir)) {
      const m = re.exec(f);
      if (!m) continue;
      const ver = parseInt(m[1], 10);
      if (ver > bestVer) {
        bestVer = ver;
        best = join(codexDir, f);
      }
    }
  } catch {}
  return best;
}

function stripShellWrapper(rawCmd) {
  let s = String(rawCmd || '').replace(/\s+/g, ' ').trim();
  const m = /^\/(?:usr\/)?bin\/(?:z|ba|da)?sh\s+-[a-z]*c\s+([\s\S]+)$/.exec(s);
  if (m) {
    let inner = m[1].trim();
    if (
      (inner.startsWith("'") && inner.endsWith("'")) ||
      (inner.startsWith('"') && inner.endsWith('"'))
    ) {
      inner = inner.slice(1, -1).trim();
    }
    s = inner;
  }
  return s;
}

function cleanCodexDisplayTitle(raw) {
  return String(raw || '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/\\\s+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractShellTouchedFiles(cmd, cleanRel) {
  const found = [];
  if (!cmd) return found;
  const isCodeOrDoc = (p) => {
    const clean = String(p || '').replace(/^["'`]|["'`.,;)]$/g, '').trim();
    if (!clean || clean.length > 180 || clean.startsWith('-') || clean.startsWith('http')) return '';
    if (/[$*{}<>\\]/.test(clean) || isTempWorkspacePath(clean) || clean.startsWith('/dev/')) return '';
    if (!/\.(?:md|ts|tsx|js|mjs|cjs|jsx|py|json|ya?ml|toml|go|rs|java|css|scss|html|sql|sh|svg|png|csv|xml|txt)$/i.test(clean)) {
      return '';
    }
    return cleanRel ? cleanRel(clean) : clean;
  };
  const patterns = [
    /(?:>>?|\btee\s+(?:-a\s+)?)\s*(['"]?)([^\s'"|;&]+)\1/g,
    /\bsed\s+-i(?:\s+['"][^'"]*['"])?\s+['"][^'"]+['"]\s+(['"]?)([^\s'"|;&]+)\1/g,
    /\bPath\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bwriteFileSync\(\s*['"]([^'"]+)['"]/g,
    /\bopen\(\s*['"]([^'"]+)['"]\s*,\s*['"][wa]/g,
  ];
  for (const re of patterns) {
    for (const m of cmd.matchAll(re)) {
      const candidate = m[2] || m[1];
      const norm = isCodeOrDoc(candidate);
      if (norm && !found.includes(norm)) found.push(norm);
    }
  }
  return found;
}

function sqliteFileSig(p) {
  if (!p) return '0';
  let sig = '0';
  try {
    const s = statSync(p);
    sig = `${Math.floor(s.mtimeMs)}:${s.size}`;
  } catch {
    return '0';
  }
  try {
    const w = statSync(`${p}-wal`);
    sig += `|${Math.floor(w.mtimeMs)}:${w.size}`;
  } catch {}
  return sig;
}

let codexSkillsSyncCache = null; // { loadedAt, data }
const codexSessionsCache = new Map(); // cacheKey -> { sig, loadedAt, sessions }
const codexDetailCache = new Map(); // cacheKey -> detail (LRU max 16)
let agyProjectMapCache = null; // { sig, data }

export function auditCodexSkillsSync() {
  const now = Date.now();
  if (codexSkillsSyncCache && now - codexSkillsSyncCache.loadedAt < 10_000) {
    return codexSkillsSyncCache.data;
  }
  const home = homedir();
  const codexDir = join(home, '.codex');
  const codexSkillsDir = join(codexDir, 'skills');
  if (!existsSync(codexSkillsDir)) {
    const empty = { available: false, codexSkillsCount: 0, syncedCount: 0, unsyncedSkills: [], agentsMdChanged: false };
    codexSkillsSyncCache = { loadedAt: now, data: empty };
    return empty;
  }
  const codexSkills = [];
  try {
    for (const e of readdirSync(codexSkillsDir, { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith('.') && existsSync(join(codexSkillsDir, e.name, 'SKILL.md'))) {
        codexSkills.push(e.name);
      }
    }
  } catch {}

  const installedNames = new Set();
  const collectSkillNames = (dir) => {
    if (!existsSync(dir)) return;
    try {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory() && !e.name.startsWith('.') && existsSync(join(dir, e.name, 'SKILL.md'))) {
          installedNames.add(e.name);
        }
      }
    } catch {}
  };
  collectSkillNames(join(home, '.agents', 'skills'));
  collectSkillNames(join(home, '.gemini', 'config', 'skills'));
  collectSkillNames(join(home, '.gemini', 'antigravity', 'skills'));
  const pluginsDir = join(home, '.gemini', 'config', 'plugins');
  if (existsSync(pluginsDir)) {
    try {
      for (const p of readdirSync(pluginsDir, { withFileTypes: true })) {
        if (p.isDirectory()) collectSkillNames(join(pluginsDir, p.name, 'skills'));
      }
    } catch {}
  }

  const unsyncedSkills = codexSkills.filter((n) => !installedNames.has(n)).sort();
  let agentsMdChanged = false;
  const srcAgents = join(codexDir, 'AGENTS.md');
  if (existsSync(srcAgents)) {
    const srcBody = readFileSafe(srcAgents).trim();
    if (srcBody) {
      const candidateRules = [join(home, '.gemini', 'GEMINI.md')];
      if (existsSync(pluginsDir)) {
        try {
          for (const p of readdirSync(pluginsDir, { withFileTypes: true })) {
            if (!p.isDirectory()) continue;
            const rDir = join(pluginsDir, p.name, 'rules');
            if (!existsSync(rDir)) continue;
            for (const rf of readdirSync(rDir, { withFileTypes: true })) {
              if (rf.isFile() && rf.name.endsWith('.md')) candidateRules.push(join(rDir, rf.name));
            }
          }
        } catch {}
      }
      let matched = false;
      for (const dstRule of candidateRules) {
        if (!existsSync(dstRule)) continue;
        const dstBody = readFileSafe(dstRule).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, '').trim();
        if (dstBody === srcBody || dstBody.includes(srcBody.slice(0, 120))) {
          matched = true;
          break;
        }
      }
      if (!matched) agentsMdChanged = true;
    }
  }

  const out = {
    available: true,
    codexSkillsCount: codexSkills.length,
    syncedCount: codexSkills.length - unsyncedSkills.length,
    unsyncedSkills,
    agentsMdChanged,
  };
  codexSkillsSyncCache = { loadedAt: now, data: out };
  return out;
}

const codexJsonlHeaderCache = new Map(); // filePath -> { mtimeMs, size, summary }

function summarizeCodexJsonlHeader(filePath) {
  try {
    const st = statSync(filePath);
    const cached = codexJsonlHeaderCache.get(filePath);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return cached.summary;
    }
    const raw = readFileSync(filePath, 'utf-8');
    let id = basename(filePath, '.jsonl');
    let cwd = '';
    let model = 'gpt-5-codex';
    let firstMsg = '';
    let tokensUsed = 0;
    let turnCount = 0;
    let gitBranch = '';
    let contextWindow = 256_000;
    for (const line of raw.split('\n')) {
      if (!line || line.length < 2) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      if (obj.type === 'session_meta' && obj.payload) {
        if (obj.payload.id || obj.payload.session_id) id = String(obj.payload.id || obj.payload.session_id);
        if (typeof obj.payload.cwd === 'string') cwd = obj.payload.cwd.trim();
        if (typeof obj.payload.git_branch === 'string') gitBranch = obj.payload.git_branch.trim();
        if (Number(obj.payload.context_window) > 0) contextWindow = Number(obj.payload.context_window);
      } else if (obj.type === 'turn_context' && obj.payload) {
        if (obj.payload.model) model = String(obj.payload.model);
        if (!cwd && typeof obj.payload.cwd === 'string') cwd = obj.payload.cwd.trim();
      } else if (obj.type === 'event_msg' && obj.payload?.type === 'user_message') {
        turnCount += 1;
        if (!firstMsg) firstMsg = String(obj.payload.message || '').replace(/\s+/g, ' ').trim();
      } else if (obj.type === 'response_item' && obj.payload?.role === 'user') {
        turnCount += 1;
        if (!firstMsg) {
          const txt = extractTextFromContentArray(obj.payload.content);
          if (txt) firstMsg = txt.replace(/\s+/g, ' ').trim();
        }
      } else if (obj.type === 'event_msg' && obj.payload?.type === 'token_count') {
        const tot = obj.payload.info?.total_token_usage;
        const last = obj.payload.info?.last_token_usage;
        if (tot) {
          tokensUsed = Math.max(tokensUsed, (Number(tot.input_tokens) || 0) + (Number(tot.output_tokens) || 0));
        } else if (last) {
          tokensUsed += (Number(last.input_tokens) || 0) + (Number(last.output_tokens) || 0);
        }
      }
    }
    if (!firstMsg && tokensUsed === 0) {
      codexJsonlHeaderCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, summary: null });
      return null;
    }
    const normModel = normalizeModelId(model);
    const summary = {
      conversationId: `codex:${id}`,
      rawId: id,
      source: 'codex',
      title: (cleanCodexDisplayTitle(firstMsg) || `Codex (${id.slice(0, 8)})`).slice(0, 120),
      workspacePath: cwd,
      workspaceName: cwd ? basename(cwd.replace(/[/\\]+$/, '')) : '',
      model: normModel,
      modelDisplayName: formatModelDisplayName(normModel),
      gitBranch,
      tokensUsed,
      turnCount: Math.max(1, turnCount),
      contextWindow,
      updatedAtMs: Math.floor(st.mtimeMs),
      updatedAt: new Date(st.mtimeMs).toISOString(),
      archived: filePath.includes('archived_sessions'),
      rolloutPath: filePath,
      storage: 'jsonl',
    };
    codexJsonlHeaderCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, summary });
    return summary;
  } catch {
    return null;
  }
}

function extractTextFromContentArray(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const item of content) {
    if (!item) continue;
    if (typeof item === 'string') parts.push(item);
    else if (typeof item.text === 'string' && item.text.trim()) parts.push(item.text.trim());
    else if (typeof item.input_text === 'string' && item.input_text.trim()) parts.push(item.input_text.trim());
    else if (typeof item.output_text === 'string' && item.output_text.trim()) parts.push(item.output_text.trim());
  }
  return parts.join('\n').trim();
}

export async function listCodexSessions({ limit = 25, includeArchived = true } = {}) {
  const statePath = findLatestCodexSqlite('state');
  const histPath = findLatestCodexSqlite('thread_history');
  const cacheKey = `${includeArchived ? 'all' : 'active'}:${Math.max(limit, 60)}`;
  const sig = `${sqliteFileSig(statePath)}|${sqliteFileSig(histPath)}`;
  const cached = codexSessionsCache.get(cacheKey);
  if (cached && cached.sig === sig && Date.now() - cached.loadedAt < 5_000) {
    return cached.sessions.slice(0, limit);
  }

  const byId = new Map();
  const DatabaseSync = await getNodeSqliteSync();

  if (DatabaseSync && statePath) {
    // Load exact per-thread turn counts from thread_history_*.sqlite in one fast GROUP BY query
    const turnCountById = new Map();
    if (histPath) {
      let hdb = null;
      try {
        hdb = new DatabaseSync(histPath, { readOnly: true });
        for (const tr of hdb.prepare('SELECT thread_id, count(*) as cnt FROM thread_turns GROUP BY thread_id').all()) {
          if (tr.thread_id) turnCountById.set(String(tr.thread_id), Number(tr.cnt) || 0);
        }
      } catch {} finally {
        try { hdb?.close(); } catch {}
      }
    }

    let db = null;
    try {
      db = new DatabaseSync(statePath, { readOnly: true });
      const archClause = includeArchived ? '' : 'AND COALESCE(archived, 0) = 0';
      const rows = db
        .prepare(
          `SELECT id, rollout_path, created_at, updated_at, updated_at_ms, cwd, title,
                  tokens_used, archived, git_branch, first_user_message, model, preview
           FROM threads
           WHERE (COALESCE(tokens_used, 0) > 0
                  OR length(trim(COALESCE(title, ''))) > 0
                  OR length(trim(COALESCE(first_user_message, ''))) > 0)
             ${archClause}
           ORDER BY COALESCE(updated_at_ms, updated_at * 1000, created_at * 1000) DESC
           LIMIT ?`
        )
        .all(Math.max(limit * 2, 120));

      for (const r of rows) {
        const rawId = String(r.id || '').trim();
        if (!rawId) continue;
        const cwd = String(r.cwd || '').trim();
        const titleRaw = cleanCodexDisplayTitle(r.title || r.first_user_message || r.preview || '');
        const updatedAtMs = Number(r.updated_at_ms) || (Number(r.updated_at) || Number(r.created_at) || 0) * 1000;
        const normModel = normalizeModelId(r.model || 'gpt-5-codex');
        byId.set(rawId, {
          conversationId: `codex:${rawId}`,
          rawId,
          source: 'codex',
          title: (titleRaw || `Codex (${rawId.slice(0, 8)})`).slice(0, 120),
          workspacePath: cwd,
          workspaceName: cwd ? basename(cwd.replace(/[/\\]+$/, '')) : '',
          model: normModel,
          modelDisplayName: formatModelDisplayName(normModel),
          gitBranch: String(r.git_branch || '').trim(),
          tokensUsed: Number(r.tokens_used) || 0,
          turnCount: turnCountById.get(rawId) || (Number(r.tokens_used) > 0 ? 1 : 0),
          contextWindow: 256_000,
          updatedAtMs,
          updatedAt: updatedAtMs > 0 ? new Date(updatedAtMs).toISOString() : '',
          archived: Boolean(r.archived),
          rolloutPath: String(r.rollout_path || '').trim(),
          storage: 'sqlite',
        });
      }
    } catch {
      // Fall back cleanly to JSONL scan
    } finally {
      try {
        db?.close();
      } catch {}
    }
  }

  // Merge standalone JSONL rollouts (classic Codex CLI or sessions absent from SQLite)
  const codexFiles = collectCrossAgentFiles().filter((f) => f.type === 'codex-cli');
  for (const f of codexFiles) {
    if (!includeArchived && f.path.includes('archived_sessions')) continue;
    const summary = summarizeCodexJsonlHeader(f.path);
    if (!summary) continue;
    if (!byId.has(summary.rawId)) {
      byId.set(summary.rawId, summary);
    } else if (!byId.get(summary.rawId).rolloutPath) {
      byId.get(summary.rawId).rolloutPath = f.path;
    }
  }

  const sorted = [...byId.values()].sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  if (codexSessionsCache.size >= 6) {
    codexSessionsCache.delete(codexSessionsCache.keys().next().value);
  }
  codexSessionsCache.set(cacheKey, { sig, loadedAt: Date.now(), sessions: sorted });
  return sorted.slice(0, limit);
}

async function readCodexSessionDetail(target = '1') {
  const sessions = await listCodexSessions({ limit: 200, includeArchived: true });
  if (sessions.length === 0) return null;

  const rawTarget = String(target || '1').trim().replace(/^(?:codex:|#)/i, '');
  let meta = null;
  if (!rawTarget || rawTarget === 'latest' || rawTarget === 'current') {
    meta = sessions[0];
  } else if (/^\d+$/.test(rawTarget)) {
    const idx = parseInt(rawTarget, 10) - 1;
    if (idx >= 0 && idx < sessions.length) meta = sessions[idx];
  } else {
    const q = rawTarget.toLowerCase();
    meta =
      sessions.find((s) => s.rawId.toLowerCase() === q) ||
      sessions.find((s) => s.rawId.toLowerCase().startsWith(q)) ||
      sessions.find((s) => s.rawId.toLowerCase().includes(q));
  }
  if (!meta) return null;

  const histPath = findLatestCodexSqlite('thread_history');
  const detailKey = `${meta.rawId}|${meta.updatedAtMs || 0}|${sqliteFileSig(histPath)}|${meta.rolloutPath ? sqliteFileSig(meta.rolloutPath) : '0'}`;
  const cachedDetail = codexDetailCache.get(detailKey);
  if (cachedDetail) {
    // Refresh LRU order
    codexDetailCache.delete(detailKey);
    codexDetailCache.set(detailKey, cachedDetail);
    return cachedDetail;
  }

  const wsPrefix = meta.workspacePath ? meta.workspacePath.replace(/[/\\]+$/, '') + '/' : '';
  const cleanRel = (p) => {
    const s = String(p || '').trim();
    if (!s) return '';
    return wsPrefix && s.startsWith(wsPrefix) ? s.slice(wsPrefix.length) : s;
  };

  const userRequests = [];
  const qaMilestones = []; // [{ user, assistant }] for multi-turn fidelity on long conversations
  const fullMessages = []; // [{ role: 'user' | 'assistant', text }] unclipped full transcript (redacted)
  const pushFullMessage = (role, rawText) => {
    const clean = maskSecrets(String(rawText || '').trim());
    if (!clean) return;
    const prev = fullMessages[fullMessages.length - 1];
    // Deduplicate identical consecutive entries (e.g. rollout event_msg + response_item echo)
    if (prev && prev.role === role && prev.text === clean) return;
    fullMessages.push({ role, text: clean });
  };
  let curMilestone = null;
  const modifiedFiles = new Map(); // path -> kind ('A'|'M'|'D'|'S')
  const recentCommands = [];
  const recentErrors = [];
  const mcpTools = new Map(); // server/tool -> count
  const toolStats = new Map(); // name -> { name, category, count, chars }
  const bumpTool = (name, category, chars = 200) => {
    const cur = toolStats.get(name) || { name, category, count: 0, chars: 0 };
    cur.count += 1;
    cur.chars += Math.max(0, chars);
    toolStats.set(name, cur);
  };
  let compactionCount = 0;
  const compactionSummaries = [];
  const compactionBoundaries = [];
  const pushCompactionSummary = (rawText, jsonlLine = 0) => {
    const clean = maskSecrets(String(rawText || '').trim());
    if (!clean || clean.length < 20) return;
    const clipped = clean.length > 4000 ? clean.slice(0, 4000) + '…' : clean;
    if (compactionSummaries[compactionSummaries.length - 1] !== clipped) {
      compactionSummaries.push(clipped);
      compactionBoundaries.push({
        jsonlLine: Number(jsonlLine) || 0,
        messageIndex: fullMessages.length,
        summary: clipped,
      });
    }
  };
  let latestReply = '';
  let turnCount = 0;
  let userChars = 0;
  let assistantChars = 0;
  let reasoningChars = 0;
  let loadedFromSqlite = false;

  // Path A: Read rich items from ~/.codex/thread_history_*.sqlite
  const DatabaseSync = await getNodeSqliteSync();
  if (DatabaseSync && histPath) {
    let db = null;
    try {
      db = new DatabaseSync(histPath, { readOnly: true });
      const turns = db
        .prepare(
          'SELECT turn_id, status, error_json, started_at, completed_at, duration_ms FROM thread_turns WHERE thread_id = ? ORDER BY rollout_ordinal ASC'
        )
        .all(meta.rawId);
      turnCount = turns.length;
      for (const tr of turns) {
        if (tr.error_json) {
          const clean = maskSecrets(String(tr.error_json).replace(/\s+/g, ' ').trim()).slice(0, 180);
          if (clean) recentErrors.push(clean);
        }
      }
      const items = db
        .prepare(
          'SELECT item_type, item_json, created_at_ms FROM thread_items WHERE thread_id = ? ORDER BY rollout_ordinal ASC'
        )
        .all(meta.rawId);

      if (items.length > 0) {
        loadedFromSqlite = true;
        for (const row of items) {
          let obj;
          try {
            obj = JSON.parse(row.item_json);
          } catch {
            continue;
          }
          const tp = row.item_type || obj.type;
          if (tp === 'userMessage') {
            const rawTxt = extractTextFromContentArray(obj.content).trim();
            const txt = rawTxt.replace(/\s+/g, ' ').trim();
            if (txt) {
              userChars += txt.length;
              const masked = maskSecrets(txt);
              userRequests.push(masked.slice(0, 260));
              curMilestone = { user: masked.slice(0, 260), assistant: '' };
              qaMilestones.push(curMilestone);
              pushFullMessage('user', rawTxt);
            }
          } else if (tp === 'agentMessage') {
            const txt = String(obj.text || '').trim();
            if (txt) {
              assistantChars += txt.length;
              const masked = maskSecrets(txt);
              latestReply = masked;
              if (curMilestone) {
                curMilestone.assistant = masked;
              } else {
                qaMilestones.push({ user: '', assistant: masked });
              }
              pushFullMessage('assistant', txt);
            }
          } else if (tp === 'reasoning') {
            const s = extractTextFromContentArray(obj.summary) + extractTextFromContentArray(obj.content);
            reasoningChars += s.length || 320;
          } else if (tp === 'fileChange') {
            const changes = Array.isArray(obj.changes) ? obj.changes : [];
            let chChars = 0;
            for (const ch of changes) {
              const rel = cleanRel(ch?.path);
              const kindRaw = String(ch?.kind || 'modify').toLowerCase();
              const kindTag = kindRaw.includes('add') || kindRaw.includes('create')
                ? 'A'
                : kindRaw.includes('del') || kindRaw.includes('remove')
                  ? 'D'
                  : 'M';
              if (rel) {
                modifiedFiles.delete(rel);
                modifiedFiles.set(rel, kindTag);
              }
              chChars += (ch?.diff ? String(ch.diff).length : 200);
            }
            bumpTool('fileChange', 'builtin', chChars || 400);
          } else if (tp === 'commandExecution') {
            const cmd = maskSecrets(stripShellWrapper(obj.command));
            const exitCode = typeof obj.exitCode === 'number' ? obj.exitCode : null;
            const outLen = typeof obj.aggregatedOutput === 'string' ? obj.aggregatedOutput.length : 0;
            bumpTool('commandExecution', 'builtin', outLen + cmd.length);
            if (cmd) {
              recentCommands.push({ cmd: cmd.slice(0, 140), exitCode });
              for (const sf of extractShellTouchedFiles(cmd, cleanRel)) {
                if (!modifiedFiles.has(sf)) modifiedFiles.set(sf, 'M');
              }
            }
            if (exitCode !== null && exitCode !== 0) {
              const tail =
                typeof obj.aggregatedOutput === 'string'
                  ? maskSecrets(obj.aggregatedOutput.trim().slice(-140).replace(/\s+/g, ' '))
                  : '';
              recentErrors.push(
                `exit ${exitCode}: ${cmd.slice(0, 90)}${tail ? ` → ${tail}` : ''}`
              );
            }
          } else if (tp === 'mcpToolCall') {
            const key = obj.server && obj.tool ? `mcp:${obj.server}/${obj.tool}` : obj.tool || 'mcp_tool';
            mcpTools.set(key, (mcpTools.get(key) || 0) + 1);
            const resLen = obj.result ? JSON.stringify(obj.result).length : 300;
            bumpTool(key, 'mcp', resLen);
            if (obj.error) {
              const errStr = typeof obj.error === 'string' ? obj.error : JSON.stringify(obj.error);
              recentErrors.push(`${key}: ${maskSecrets(errStr).slice(0, 140)}`);
            }
          } else if (tp === 'webSearch') {
            bumpTool('webSearch', 'builtin', 1200);
          } else if (tp === 'collabAgentToolCall' || tp === 'subAgentActivity') {
            bumpTool(tp, 'subagent', 600);
          } else if (tp === 'contextCompaction') {
            compactionCount += 1;
          }
        }
      }
    } catch {
      // Fall back to rollout JSONL if available
    } finally {
      try {
        db?.close();
      } catch {}
    }
  }

  // Path B: Parse rollout JSONL (streaming for >4MB files + 1-based line-index anchors for O(1) LLM read_file lookup)
  const tokenSteps = [];
  let totalJsonlLines = 0;
  if (meta.rolloutPath && existsSync(meta.rolloutPath)) {
    try {
      let stepIdx = 0;
      let curModel = meta.model;
      let lineNum = 0;
      let prevAnchorLine = 1;
      const msgSpansByHash = new Map(); // hash -> [{ startLine, endLine }]
      const cmdLineByPrefix = new Map(); // cmd prefix -> lineNum

      const recordMsgLineSpan = (role, rawText, ln) => {
        const clean = maskSecrets(String(rawText || '').trim());
        if (!clean) return;
        const hash = computeCodexMessageHash({ role, text: clean });
        const startLine = role === 'assistant' ? Math.max(prevAnchorLine, 1) : ln;
        const endLine = ln;
        prevAnchorLine = ln;
        if (!hash) return;
        const arr = msgSpansByHash.get(hash) || [];
        arr.push({ startLine, endLine });
        msgSpansByHash.set(hash, arr);
      };

      const processRolloutLine = (line) => {
        lineNum += 1;
        if (!line || line.length < 2) return;
        // Skip giant (>128KB) raw tool_output / encrypted blobs when not a core message/event
        if (
          line.length > 131_072 &&
          !line.includes('"user_message"') &&
          !line.includes('"agent_message"') &&
          !line.includes('"token_count"') &&
          !line.includes('"compacted"') &&
          !line.includes('"apply_patch"')
        ) {
          return;
        }
        let obj;
        try {
          obj = JSON.parse(line);
        } catch {
          return;
        }
        if (obj.type === 'compacted' || (obj.type === 'event_msg' && obj.payload?.type === 'compacted')) {
          compactionCount += 1;
          const sumTxt = obj.payload?.message || obj.payload?.summary || obj.message || obj.summary || '';
          if (sumTxt) pushCompactionSummary(sumTxt, lineNum);
        }
        if (obj.type === 'turn_context' && obj.payload?.model) {
          curModel = normalizeModelId(obj.payload.model);
        } else if (obj.type === 'event_msg' && obj.payload?.type === 'token_count') {
          const u = obj.payload.info?.last_token_usage;
          if (u) {
            const inp = Number(u.input_tokens) || 0;
            const cr = Number(u.cached_input_tokens) || 0;
            const out = Number(u.output_tokens) || 0;
            const totalCtx = inp;
            const hit = totalCtx > 0 ? Math.min(1, cr / totalCtx) : 0;
            const ts = obj.timestamp || meta.updatedAt;
            const dObj = ts ? new Date(ts) : null;
            const timeLabel =
              dObj && !Number.isNaN(dObj.getTime())
                ? `${String(dObj.getHours()).padStart(2, '0')}:${String(dObj.getMinutes()).padStart(2, '0')}:${String(dObj.getSeconds()).padStart(2, '0')}`
                : '';
            tokenSteps.push({
              stepIndex: stepIdx++,
              type: 'PLANNER_RESPONSE',
              timeLabel,
              tsMs: Date.parse(ts) || meta.updatedAtMs,
              model: curModel,
              modelDisplayName: formatModelDisplayName(curModel),
              contextTokens: totalCtx,
              inputTokens: Math.max(0, inp - cr),
              cacheReadTokens: cr,
              outputTokens: out,
              cacheHitRate: hit,
              tools: [],
              anomalies: [],
            });
          }
        }
        // Always record 1-based JSONL line anchors for messages & commands (works for both SQLite & JSONL sources)
        if (obj.type === 'event_msg' && obj.payload?.type === 'user_message') {
          const rawTxt = String(obj.payload.message || '').trim();
          if (rawTxt) {
            recordMsgLineSpan('user', rawTxt, lineNum);
            if (!loadedFromSqlite) {
              const txt = rawTxt.replace(/\s+/g, ' ').trim();
              userChars += txt.length;
              userRequests.push(maskSecrets(txt).slice(0, 260));
              pushFullMessage('user', rawTxt);
            }
          }
        } else if (obj.type === 'event_msg' && obj.payload?.type === 'agent_message') {
          const txt = String(obj.payload.message || '').trim();
          if (txt) {
            recordMsgLineSpan('assistant', txt, lineNum);
            if (!loadedFromSqlite) {
              assistantChars += txt.length;
              latestReply = maskSecrets(txt);
              pushFullMessage('assistant', txt);
            }
          }
        } else if (obj.type === 'response_item' && obj.payload) {
          const p = obj.payload;
          if (p.role === 'user') {
            const rawTxt = extractTextFromContentArray(p.content).trim();
            if (rawTxt) {
              recordMsgLineSpan('user', rawTxt, lineNum);
              if (!loadedFromSqlite) {
                const txt = rawTxt.replace(/\s+/g, ' ').trim();
                userChars += txt.length;
                userRequests.push(maskSecrets(txt).slice(0, 260));
                pushFullMessage('user', rawTxt);
              }
            }
          } else if (p.role === 'assistant') {
            const txt = extractTextFromContentArray(p.content).trim();
            if (txt) {
              recordMsgLineSpan('assistant', txt, lineNum);
              if (!loadedFromSqlite) {
                assistantChars += txt.length;
                latestReply = maskSecrets(txt);
                pushFullMessage('assistant', txt);
              }
            }
          } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
            const tName = String(p.name || 'tool');
            const argsStr = typeof p.arguments === 'string' ? p.arguments : JSON.stringify(p.arguments || p.input || '');
            if (/shell|exec_command/i.test(tName)) {
              try {
                const parsedArgs = typeof p.arguments === 'string' ? JSON.parse(p.arguments) : p.arguments;
                const cmdVal = Array.isArray(parsedArgs?.command)
                  ? parsedArgs.command.join(' ')
                  : String(parsedArgs?.cmd || parsedArgs?.command || '');
                const clean = maskSecrets(cmdVal.replace(/\s+/g, ' ').trim()).slice(0, 140);
                if (clean) {
                  cmdLineByPrefix.set(clean.slice(0, 80), lineNum);
                  if (!loadedFromSqlite) {
                    recentCommands.push({ cmd: clean, exitCode: null, jsonlLine: lineNum });
                  }
                }
              } catch {}
            }
            if (!loadedFromSqlite) {
              bumpTool(tName, 'builtin', argsStr.length);
              if (/apply_patch/i.test(tName)) {
                for (const m of argsStr.matchAll(/\*\*\*\s+(Add|Update|Delete)\s+File:\s+([^\n\\]+)/g)) {
                  const kindTag = m[1] === 'Add' ? 'A' : m[1] === 'Delete' ? 'D' : 'M';
                  const rel = cleanRel(m[2].trim());
                  if (rel) {
                    modifiedFiles.delete(rel);
                    modifiedFiles.set(rel, kindTag);
                  }
                }
              }
            }
          }
        }
      };

      const fileSize = statSync(meta.rolloutPath).size;
      if (fileSize > 4 * 1024 * 1024) {
        const rl = createInterface({
          input: createReadStream(meta.rolloutPath, { encoding: 'utf8', highWaterMark: 64 * 1024 }),
          crlfDelay: Infinity,
        });
        for await (const line of rl) {
          processRolloutLine(line);
        }
      } else {
        const raw = readFileSync(meta.rolloutPath, 'utf-8');
        for (const line of raw.split('\n')) {
          processRolloutLine(line);
        }
      }
      totalJsonlLines = lineNum;

      // Bind exact 1-based JSONL line spans onto fullMessages & recentCommands
      for (const m of fullMessages) {
        const hash = computeCodexMessageHash(m);
        const spans = hash ? msgSpansByHash.get(hash) : null;
        if (spans && spans.length > 0) {
          const span = spans.shift();
          m.jsonlStartLine = span.startLine;
          m.jsonlEndLine = span.endLine;
        }
      }
      for (const c of recentCommands) {
        if (!c.jsonlLine && c.cmd) {
          const hitLine = cmdLineByPrefix.get(String(c.cmd).slice(0, 80));
          if (hitLine) c.jsonlLine = hitLine;
        }
      }
    } catch {}
  }

  const detailObj = {
    meta,
    totalJsonlLines,
    turnCount: Math.max(turnCount, tokenSteps.length, userRequests.length),
    userRequests,
    qaMilestones: qaMilestones.filter((m) => m.user || m.assistant),
    fullMessages,
    modifiedFiles: [...modifiedFiles.entries()].map(([path, kind]) => ({ path, kind })),
    recentCommands,
    recentErrors,
    mcpTools: [...mcpTools.entries()].map(([name, count]) => ({ name, count })),
    toolStats: [...toolStats.values()].sort((a, b) => b.chars - a.chars),
    compactionCount,
    compactionSummaries,
    compactionBoundaries,
    latestReply,
    userChars,
    assistantChars,
    reasoningChars,
    tokenSteps,
    loadedFromSqlite,
  };
  if (codexDetailCache.size >= 16) {
    codexDetailCache.delete(codexDetailCache.keys().next().value);
  }
  codexDetailCache.set(detailKey, detailObj);
  return detailObj;
}

async function analyzeCodexContext(rawIdOrPrefix, recentConversations = [], options = {}) {
  const detail = await readCodexSessionDetail(rawIdOrPrefix);
  if (!detail) {
    return {
      found: false,
      error: `Codex session not found: ${rawIdOrPrefix}`,
      recentConversations,
    };
  }
  const { meta, tokenSteps, toolStats, compactionCount, userChars, assistantChars, reasoningChars } = detail;
  const lastStep = tokenSteps.length > 0 ? tokenSteps[tokenSteps.length - 1] : null;
  const apiWindow = meta.contextWindow || 256_000;
  const compactAt = Math.round(apiWindow * 0.8);
  const currentTokens = lastStep
    ? lastStep.contextTokens
    : Math.min(apiWindow, Math.max(4_000, Math.round((meta.tokensUsed || 0) / Math.max(1, detail.turnCount || 1))));
  const remainingToCompact = Math.max(0, compactAt - currentTokens);
  const remainingToApiWindow = Math.max(0, apiWindow - currentTokens);
  const usedRatio = compactAt > 0 ? Math.min(1.5, currentTokens / compactAt) : 0;
  const latestCacheHitRate = lastStep ? lastStep.cacheHitRate : 0;
  const lastCallTsMs = lastStep?.tsMs || meta.updatedAtMs || 0;
  const peakContextTokens = tokenSteps.length > 0
    ? Math.max(...tokenSteps.map((s) => s.contextTokens || 0), currentTokens)
    : currentTokens;

  const toolCharsTotal = toolStats.reduce((a, b) => a + b.chars, 0);
  const rawDyn = Math.max(1, toolCharsTotal + assistantChars + reasoningChars + userChars);
  const baseSys = Math.min(Math.round(currentTokens * 0.18), 14_000);
  const dynBudget = Math.max(0, currentTokens - baseSys);
  const toolTok = Math.round(dynBudget * (toolCharsTotal / rawDyn));
  const asstTok = Math.round(dynBudget * ((assistantChars + reasoningChars) / rawDyn));
  const userTok = Math.max(0, dynBudget - toolTok - asstTok);

  const breakdown = [
    { key: 'tool_results', label: '工具返回结果', group: 'dynamic', color: '#2563eb', tokens: toolTok, estimated: !lastStep, detail: toolStats.slice(0, 2).map((t) => t.name).join(', ') },
    { key: 'assistant', label: '模型回复与推理', group: 'dynamic', color: '#10b981', tokens: asstTok, estimated: true, detail: '' },
    { key: 'system_tools', label: 'Codex System & 内置工具', group: 'static', color: '#6366f1', tokens: baseSys, estimated: true, detail: 'Codex 会话估算基线' },
    { key: 'user_input', label: '用户消息', group: 'dynamic', color: '#06b6d4', tokens: userTok, estimated: true, detail: `${detail.userRequests.length} 条指令` },
  ]
    .filter((b) => b.tokens > 0)
    .map((b) => ({
      ...b,
      shareOfContext: currentTokens > 0 ? b.tokens / currentTokens : 0,
      shareOfLimit: compactAt > 0 ? b.tokens / compactAt : 0,
    }));

  const activeToolBreakdown = toolStats.slice(0, 8).map((t) => {
    const estTok = toolCharsTotal > 0 ? Math.round(toolTok * (t.chars / toolCharsTotal)) : 0;
    return {
      name: t.name,
      category: t.category,
      count: t.count,
      tokens: estTok,
      shareOfContext: currentTokens > 0 ? estTok / currentTokens : 0,
    };
  });

  const etag = `codex1:${meta.rawId}:${meta.updatedAtMs}:${meta.tokensUsed}`;
  if (options.etag && options.etag === etag) {
    return { unchanged: true, etag, conversationId: meta.conversationId };
  }

  return {
    found: true,
    source: 'codex',
    etag,
    generatedAt: new Date().toISOString(),
    conversationId: meta.conversationId,
    title: `[Codex] ${meta.title}`,
    isSubagent: false,
    workspaceName: meta.workspaceName,
    workspacePath: meta.workspacePath,
    usedFullTranscript: detail.loadedFromSqlite,
    model: meta.model,
    modelDisplayName: meta.modelDisplayName,
    context: {
      currentTokens,
      pendingNextTurnTokens: 0,
      baselineTokens: baseSys,
      dynamicTokens: dynBudget,
      compactAt,
      apiWindow,
      effectiveLimit: compactAt,
      remainingToCompact,
      remainingToApiWindow,
      usedRatio,
      compactionCount,
      peakContextTokens,
      latestCacheHitRate,
      lastCallAt: lastCallTsMs ? new Date(lastCallTsMs).toISOString() : '',
      lastCallTsMs,
      cacheTtlSec: 300,
    },
    breakdown,
    activeToolBreakdown,
    staticAudit: { skills: [], mcpServers: [], rules: [] },
    anomalyCounts: { cache_drop: 0, idle_ttl_miss: 0, model_switch: 0, compaction: compactionCount, error: detail.recentErrors.length },
    totalSteps: tokenSteps.length || detail.turnCount,
    steps: tokenSteps,
    recentConversations,
  };
}

export function renderCodexSessionListMarkdown(sessions, langOpt = null) {
  const lang = resolveLang(langOpt);
  if (!Array.isArray(sessions) || sessions.length === 0) {
    return lang === 'en'
      ? 'No local Codex sessions found in `~/.codex/`.'
      : '未在 `~/.codex/` 中找到本地 Codex 会话记录。';
  }
  const fmtLocalShort = (ms, iso) => {
    const d = ms ? new Date(ms) : iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '-';
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const lines = [];
  if (lang === 'en') {
    lines.push(`# Local Codex Sessions (${sessions.length})`);
    lines.push('| # | Session | Project | Model | Tokens | Updated | ID |');
    lines.push('| ---: | :--- | :--- | :--- | ---: | :--- | :--- |');
    sessions.forEach((s, i) => {
      const upd = fmtLocalShort(s.updatedAtMs, s.updatedAt);
      const title = (s.title || '').replace(/\|/g, '\\|').slice(0, 48);
      lines.push(
        `| **${i + 1}** | ${title} | \`${s.workspaceName || '-'}\` | ${s.modelDisplayName} | ${fmtShort(s.tokensUsed)} | ${upd} | \`${s.rawId.slice(0, 8)}\` |`
      );
    });
    lines.push('');
    lines.push(
      '> ⚡ Type **`/codex 1`** (0-LLM) to print the secret-masked handoff brief, or **`/codex resume 1`** to hand off that Codex session directly into this Antigravity chat.'
    );
  } else {
    lines.push(`# 本地 Codex 最近会话（共 ${sessions.length} 条）`);
    lines.push('| 序号 | 会话标题 | 项目 | 模型 | 累计 Token | 更新时间 | 短 ID |');
    lines.push('| ---: | :--- | :--- | :--- | ---: | :--- | :--- |');
    sessions.forEach((s, i) => {
      const upd = fmtLocalShort(s.updatedAtMs, s.updatedAt);
      const title = (s.title || '').replace(/\|/g, '\\|').slice(0, 44);
      lines.push(
        `| **${i + 1}** | ${title} | \`${s.workspaceName || '-'}\` | ${s.modelDisplayName} | ${fmtShort(s.tokensUsed)} | ${upd} | \`${s.rawId.slice(0, 8)}\` |`
      );
    });
    lines.push('');
    lines.push(
      '> ⚡ 输入 **`/codex 1`**（0-LLM 秒出）生成脱敏交接包，或输入 **`/codex resume 1`** 让 Antigravity **直接接手该 Codex 任务继续做**（免复制粘贴）。'
    );
  }
  return lines.join('\n');
}

export async function generateCodexHandoffBrief(target = '1', langOpt = null) {
  const lang = resolveLang(langOpt);
  const detail = await readCodexSessionDetail(target);
  if (!detail) {
    return {
      found: false,
      markdown:
        lang === 'en'
          ? `Codex session \`${target}\` not found in \`~/.codex/\`. Run \`/codex\` to list available sessions.`
          : `未在 \`~/.codex/\` 中找到编号或 ID 为 \`${target}\` 的 Codex 会话，可先输入 \`/codex\` 查看列表。`,
    };
  }

  const { meta, userRequests, modifiedFiles, recentCommands, recentErrors, latestReply, compactionCount } = detail;
  const firstGoal = userRequests[0] || meta.title;
  const tailReqs = userRequests.length > 1 ? userRequests.slice(-3) : [];
  const filesList = modifiedFiles.slice(-20);
  const cmdsList = recentCommands.slice(-6);
  const errsList = recentErrors.slice(-3);
  const gitLive = meta.workspacePath ? inspectWorkspaceGitState(meta.workspacePath) : null;
  const persistentArchivePath =
    Array.isArray(detail.fullMessages) && detail.fullMessages.length > 0
      ? writeExternalizedCodexTranscript(detail, lang)
      : '';

  const lines = [];
  if (lang === 'en') {
    lines.push(
      `Please continue this task handed off from local **Codex** session \`${meta.rawId.slice(0, 8)}\` (${meta.title}).`
    );
    lines.push('');
    lines.push('## Codex Session Snapshot');
    lines.push(
      `- **Workspace**: \`${meta.workspacePath || '(global)'}\`${meta.gitBranch ? ` (branch: \`${meta.gitBranch}\`)` : ''}`
    );
    lines.push(
      `- **Source Model**: ${meta.modelDisplayName} · **Cumulative Tokens**: ${fmtShort(meta.tokensUsed)} · **Turns**: ${detail.turnCount}${compactionCount ? ` · **Compactions**: ${compactionCount}` : ''}`
    );
    if (persistentArchivePath) {
      lines.push(
        `- **Persistent Handoff Archive (Anti-Compaction)**: \`${persistentArchivePath}\` _(TOC-indexed; survives \`/compact\`)_`
      );
    }
    if (meta.rolloutPath) {
      lines.push(
        `- **Raw Codex Transcript**: \`${meta.rolloutPath}\` _(use \`read_file(StartLine, EndLine)\` with the \`[jsonl Lx-Ly]\` anchors below for O(1) lookup without scanning the whole file)_`
      );
    }
    if (gitLive) {
      const driftWarn =
        meta.gitBranch && gitLive.branch !== meta.gitBranch
          ? ` ⚠️ **(Branch drifted from \`${meta.gitBranch}\`)**`
          : '';
      lines.push(
        `- **Current Disk Git State**: branch \`${gitLive.branch}\`${driftWarn} · ${gitLive.dirtyCount > 0 ? `${gitLive.dirtyCount} uncommitted change(s)` : 'clean working tree'}`
      );
      if (gitLive.dirtyCount > 0 && Array.isArray(gitLive.dirtySample) && gitLive.dirtySample.length > 0) {
        const shown = gitLive.dirtySample.slice(0, 6).map((f) => `\`${f}\``).join(' · ');
        const more = gitLive.dirtyCount > 6 ? ` _(+${gitLive.dirtyCount - 6} more)_` : '';
        lines.push(`- **Uncommitted Files on Disk**: ${shown}${more}`);
      }
      if (gitLive.recentCommits.length > 0) {
        lines.push(`- **Latest Commits on Disk**: ${gitLive.recentCommits.map((c) => `\`${c}\``).join(' · ')}`);
      }
    }
    lines.push(`- **Session Start (#1)**: ${firstGoal}`);
    if (userRequests.length > 1) {
      const startIdx = Math.max(1, userRequests.length - 3);
      lines.push('- **Recent Request Trajectory**:');
      for (let i = startIdx; i < userRequests.length; i++) {
        const req = userRequests[i];
        const reqText = typeof req === 'string' ? req : req?.text || '';
        if (reqText) lines.push(`  - \`#${i + 1}\`: ${reqText}`);
      }
    }
    if (tailReqs.length > 0) {
      lines.push('');
      lines.push('## Most Recent User Requests in Codex');
      for (const r of tailReqs) lines.push(`- ${r}`);
    }
    if (filesList.length > 0) {
      lines.push('');
      lines.push('## Files Created / Modified in Codex');
      for (const f of filesList) lines.push(`- \`[${f.kind}]\` \`${f.path}\``);
    }
    if (cmdsList.length > 0) {
      lines.push('');
      lines.push('## Recent Commands Run in Codex');
      for (const c of cmdsList) {
        const ec = c.exitCode !== null && c.exitCode !== 0 ? ` _(exit ${c.exitCode})_` : '';
        lines.push(`- \`${c.cmd}\`${ec}`);
      }
    }
    if (errsList.length > 0) {
      lines.push('');
      lines.push('## Recent Errors to Watch');
      for (const e of errsList) lines.push(`- ${e}`);
    }
    if (latestReply) {
      lines.push('');
      lines.push('## Latest Completed Progress in Codex');
      lines.push(latestReply.length > 900 ? latestReply.slice(0, 900) + '…' : latestReply);
    }
    lines.push('');
    lines.push(
      'Please inspect the current workspace state in Antigravity and continue cleanly from where Codex left off.'
    );
  } else {
    lines.push(
      `请承接以下从本地 **Codex** 会话 \`${meta.rawId.slice(0, 8)}\`（${meta.title}）交接过来的任务继续推进：`
    );
    lines.push('');
    lines.push('## Codex 会话快照');
    lines.push(
      `- **工作目录**：\`${meta.workspacePath || '全局'}\`${meta.gitBranch ? `（分支：\`${meta.gitBranch}\`）` : ''}`
    );
    lines.push(
      `- **原模型**：${meta.modelDisplayName} · **累计 Token**：${fmtShort(meta.tokensUsed)} · **轮次**：${detail.turnCount}${compactionCount ? ` · **压缩**：${compactionCount} 次` : ''}`
    );
    if (persistentArchivePath) {
      lines.push(
        `- **持久化交接归档（抗压缩外存）**：\`${persistentArchivePath}\` _（顶部含行号目录，\`/compact\` 后仍可按需回溯）_`
      );
    }
    if (meta.rolloutPath) {
      lines.push(
        `- **Codex 原始轨迹文件**：\`${meta.rolloutPath}\` _（按需配合下方 \`[jsonl Lx-Ly]\` 行号锚点直接 \`read_file(StartLine, EndLine)\` 精准读取，无需扫描整份文件）_`
      );
    }
    if (gitLive) {
      const driftWarn =
        meta.gitBranch && gitLive.branch !== meta.gitBranch
          ? ` ⚠️ **（分支已从 \`${meta.gitBranch}\` 切换）**`
          : '';
      lines.push(
        `- **当前磁盘 Git 现场**：分支 \`${gitLive.branch}\`${driftWarn} · ${gitLive.dirtyCount > 0 ? `${gitLive.dirtyCount} 个未提交改动` : '工作区干净'}`
      );
      if (gitLive.dirtyCount > 0 && Array.isArray(gitLive.dirtySample) && gitLive.dirtySample.length > 0) {
        const shown = gitLive.dirtySample.slice(0, 6).map((f) => `\`${f}\``).join(' · ');
        const more = gitLive.dirtyCount > 6 ? ` _（其余 ${gitLive.dirtyCount - 6} 个）_` : '';
        lines.push(`- **磁盘未提交文件**：${shown}${more}`);
      }
      if (gitLive.recentCommits.length > 0) {
        lines.push(`- **磁盘最新提交**：${gitLive.recentCommits.map((c) => `\`${c}\``).join(' · ')}`);
      }
    }
    lines.push(`- **会话起点（#1）**：${firstGoal}`);
    if (userRequests.length > 1) {
      const startIdx = Math.max(1, userRequests.length - 3);
      lines.push('- **近期诉求轨迹**：');
      for (let i = startIdx; i < userRequests.length; i++) {
        const req = userRequests[i];
        const reqText = typeof req === 'string' ? req : req?.text || '';
        if (reqText) lines.push(`  - \`#${i + 1}\`：${reqText}`);
      }
    }
    if (tailReqs.length > 0) {
      lines.push('');
      lines.push('## Codex 中最近的指令');
      for (const r of tailReqs) lines.push(`- ${r}`);
    }
    if (filesList.length > 0) {
      lines.push('');
      lines.push('## Codex 中修改 / 创建的关键文件');
      for (const f of filesList) lines.push(`- \`[${f.kind}]\` \`${f.path}\``);
    }
    if (cmdsList.length > 0) {
      lines.push('');
      lines.push('## Codex 中最近执行的命令');
      for (const c of cmdsList) {
        const ec = c.exitCode !== null && c.exitCode !== 0 ? ` _（退出码 ${c.exitCode}）_` : '';
        const ln = c.jsonlLine ? ` \`[jsonl L${c.jsonlLine}]\`` : '';
        lines.push(`- \`${c.cmd}\`${ec}${ln}`);
      }
    }
    if (errsList.length > 0) {
      lines.push('');
      lines.push('## 近期需关注的报错');
      for (const e of errsList) lines.push(`- ${e}`);
    }
    if (latestReply) {
      lines.push('');
      lines.push('## Codex 上一轮最新进展');
      lines.push(latestReply.length > 900 ? latestReply.slice(0, 900) + '…' : latestReply);
    }
    lines.push('');
    lines.push('请先核对上述工作目录中的当前文件状态，再在 Antigravity 中无缝衔接继续下一步。');
  }

  return {
    found: true,
    source: 'codex',
    conversationId: meta.conversationId,
    rawId: meta.rawId,
    workspacePath: meta.workspacePath,
    filesCount: filesList.length,
    markdown: lines.join('\n'),
  };
}

function normalizeLocalFsPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return '';
  let s = rawPath.trim();
  if (s.startsWith('file://')) {
    try {
      s = decodeURIComponent(s.replace(/^file:\/\//, ''));
    } catch {
      s = s.replace(/^file:\/\//, '');
    }
  }
  // Normalize Windows file URI (`/C:/foo`) & backslashes (`C:\foo`) so Codex `cwd` matches Antigravity `workspace_uris` identically on Windows
  s = s.replace(/\\/g, '/');
  if (/^\/[A-Za-z]:\//.test(s)) s = s.slice(1);
  if (/^[A-Za-z]:\//.test(s)) s = s[0].toLowerCase() + s.slice(1);
  return s.replace(/\/+$/, '');
}

function isTempWorkspacePath(p) {
  const s = normalizeLocalFsPath(p).toLowerCase();
  if (!s) return false;
  return (
    s.startsWith('/tmp/') ||
    s === '/tmp' ||
    s.startsWith('/private/tmp/') ||
    s.startsWith('/var/folders/') ||
    s.startsWith('/private/var/folders/') ||
    s.includes('/appdata/local/temp/') ||
    s.endsWith('/appdata/local/temp')
  );
}

async function loadAntigravityProjectMap() {
  const appDirs = findAntigravityAppDirs();
  const dbSig = appDirs.map((d) => sqliteFileSig(join(d, 'conversation_summaries.db'))).join(';');
  if (agyProjectMapCache && agyProjectMapCache.sig === dbSig) {
    return agyProjectMapCache.data;
  }
  const byPath = new Map(); // normalized path -> { projectId, path, name }
  const migratedByTitle = new Map(); // cleaned lower title -> conversationId
  const DatabaseSync = await getNodeSqliteSync();
  if (!DatabaseSync) return { byPath, migratedByTitle };

  for (const appDir of appDirs) {
    const dbPath = join(appDir, 'conversation_summaries.db');
    if (!existsSync(dbPath)) continue;
    let db = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const projRows = db
        .prepare(
          `SELECT DISTINCT project_id, workspace_uris FROM conversation_summaries
           WHERE project_id IS NOT NULL AND project_id != '' AND project_id != 'outside-of-project'
             AND workspace_uris IS NOT NULL AND workspace_uris != ''`
        )
        .all();
      for (const r of projRows) {
        let uris = [];
        try {
          const parsed = JSON.parse(r.workspace_uris);
          uris = Array.isArray(parsed) ? parsed : [String(parsed)];
        } catch {
          uris = [String(r.workspace_uris)];
        }
        for (const u of uris) {
          const np = normalizeLocalFsPath(u);
          if (np && !byPath.has(np)) {
            byPath.set(np, {
              projectId: String(r.project_id),
              path: np,
              name: basename(np) || np,
            });
          }
        }
      }
      const migRows = db
        .prepare(
          `SELECT conversation_id, title FROM conversation_summaries
           WHERE title LIKE '[Codex]%' ORDER BY last_modified_time DESC LIMIT 200`
        )
        .all();
      for (const r of migRows) {
        const clean = cleanCodexDisplayTitle(String(r.title || '').replace(/^\[Codex\]\s*/i, '')).toLowerCase();
        if (clean && !migratedByTitle.has(clean)) {
          migratedByTitle.set(clean, String(r.conversation_id));
        }
      }
    } catch {
      // Non-fatal: DB may be absent or schema differs
    } finally {
      try {
        db?.close();
      } catch {}
    }
  }
  const out = { byPath, migratedByTitle };
  agyProjectMapCache = { sig: dbSig, data: out };
  return out;
}

function matchAntigravityProject(workspacePath, projectByPath) {
  const norm = normalizeLocalFsPath(workspacePath);
  if (!norm || !projectByPath || projectByPath.size === 0) return null;
  if (projectByPath.has(norm)) return projectByPath.get(norm);
  // Longest parent directory prefix match (e.g. ~/Desktop/code/subrepo -> ~/Desktop/code)
  let best = null;
  let bestLen = 0;
  for (const [pPath, info] of projectByPath.entries()) {
    if ((norm.startsWith(pPath + '/') || norm.startsWith(pPath + '\\')) && pPath.length > bestLen) {
      best = info;
      bestLen = pPath.length;
    }
  }
  return best;
}

export async function listCodexSessionsRich({
  days = null,
  search = '',
  workspace = '',
  minTurns = 0,
  includeTmp = false,
  limit = 120,
} = {}) {
  const [rawList, projMap] = await Promise.all([
    listCodexSessions({ limit: Math.max(limit, 200), includeArchived: true }),
    loadAntigravityProjectMap(),
  ]);
  const skillsSync = auditCodexSkillsSync();
  const now = Date.now();
  const q = String(search || '').trim().toLowerCase();
  const wsFilter = String(workspace || '').trim().toLowerCase();
  const minT = Number(minTurns) || 0;

  const wmData = loadCodexMigrationWatermarks();
  const pairsByCodex = new Map(); // codexIdLower -> { pairIds: number[], latestAgyConvId: string|null }
  for (const link of Object.values(wmData.links || {})) {
    const cid = String(link?.codexId || '').toLowerCase();
    if (!cid) continue;
    const entry = pairsByCodex.get(cid) || { pairIds: [], latestAgyConvId: null };
    if (Number.isFinite(link.pairId) && !entry.pairIds.includes(link.pairId)) {
      entry.pairIds.push(link.pairId);
    }
    if (link.agyConvId) entry.latestAgyConvId = link.agyConvId;
    pairsByCodex.set(cid, entry);
  }
  for (const [cid, info] of Object.entries(wmData.byCodexId || {})) {
    if (!info?.antigravityConvId) continue;
    const entry = pairsByCodex.get(cid) || { pairIds: [], latestAgyConvId: null };
    if (Number.isFinite(info?.pairId) && !entry.pairIds.includes(info.pairId)) {
      entry.pairIds.push(info.pairId);
    }
    if (!entry.latestAgyConvId && info?.antigravityConvId) entry.latestAgyConvId = info.antigravityConvId;
    pairsByCodex.set(cid, entry);
  }

  const enrichedAll = rawList.map((s) => {
    const tmp = isTempWorkspacePath(s.workspacePath);
    const matched = matchAntigravityProject(s.workspacePath, projMap.byPath);
    const titleKey = String(s.title || '').trim().toLowerCase();
    const cidLower = String(s.rawId || '').toLowerCase();
    const wmEntry = wmData.byCodexId?.[cidLower] || null;
    const unlinkedSet = new Set(Array.isArray(wmEntry?.unlinkedConvIds) ? wmEntry.unlinkedConvIds : []);
    const pairInfo = pairsByCodex.get(cidLower) || null;
    const rawMigratedId = projMap.migratedByTitle.get(titleKey) || null;
    const migratedConvId =
      (rawMigratedId && !unlinkedSet.has(rawMigratedId) ? rawMigratedId : null) ||
      pairInfo?.latestAgyConvId ||
      null;
    const pairIds = pairInfo ? [...pairInfo.pairIds].sort((a, b) => a - b) : [];
    const ageMs = s.updatedAtMs ? Math.max(0, now - s.updatedAtMs) : Infinity;
    const daysAgo = Number.isFinite(ageMs) ? Math.floor(ageMs / 86400_000) : 999;
    return {
      ...s,
      turnCount: s.turnCount || (s.tokensUsed > 0 ? 1 : 0),
      isTempDir: tmp,
      matchedProjectId: matched?.projectId || null,
      matchedProjectPath: matched?.path || null,
      matchedProjectName: matched?.name || null,
      migratedConvId,
      pairId: pairIds.length > 0 ? pairIds[pairIds.length - 1] : null,
      pairIds,
      daysAgo,
    };
  });

  const nonTmp = includeTmp ? enrichedAll : enrichedAll.filter((s) => !s.isTempDir);
  const counts = {
    d3: nonTmp.filter((s) => s.updatedAtMs >= now - 3 * 86400_000).length,
    d7: nonTmp.filter((s) => s.updatedAtMs >= now - 7 * 86400_000).length,
    d14: nonTmp.filter((s) => s.updatedAtMs >= now - 14 * 86400_000).length,
    d30: nonTmp.filter((s) => s.updatedAtMs >= now - 30 * 86400_000).length,
    all: nonTmp.length,
    hiddenTmp: enrichedAll.length - enrichedAll.filter((s) => !s.isTempDir).length,
  };

  let filtered = nonTmp;
  if (Number.isFinite(days) && days > 0) {
    const cutoff = now - days * 86400_000;
    filtered = filtered.filter((s) => s.updatedAtMs >= cutoff);
  }
  if (minT > 0) {
    filtered = filtered.filter((s) => (s.turnCount || 0) >= minT);
  }

  // Compute distinct workspace pills in the active window (before applying single-workspace filter)
  const wsCounts = new Map();
  for (const s of filtered) {
    const wName = s.matchedProjectName || s.workspaceName;
    if (wName) wsCounts.set(wName, (wsCounts.get(wName) || 0) + 1);
  }
  const workspaces = [...wsCounts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  if (wsFilter) {
    filtered = filtered.filter(
      (s) =>
        (s.matchedProjectName || '').toLowerCase() === wsFilter ||
        (s.workspaceName || '').toLowerCase() === wsFilter
    );
  }
  if (q) {
    filtered = filtered.filter(
      (s) =>
        (s.title || '').toLowerCase().includes(q) ||
        (s.workspacePath || '').toLowerCase().includes(q) ||
        (s.workspaceName || '').toLowerCase().includes(q) ||
        (s.rawId || '').toLowerCase().includes(q) ||
        (s.modelDisplayName || '').toLowerCase().includes(q)
    );
  }

  return {
    generatedAt: new Date().toISOString(),
    counts,
    workspaces,
    skillsSync,
    totalMatched: filtered.length,
    projectsCount: projMap.byPath.size,
    sessions: filtered.slice(0, limit),
  };
}

export function computeCodexMessageHash(msg) {
  if (!msg || !msg.text) return '';
  const role = String(msg.role || '');
  const text = String(msg.text || '').slice(0, 512);
  return createHash('sha1').update(`${role}\0${text}`).digest('hex').slice(0, 12);
}

const gitStateCache = new Map();
const GIT_STATE_TTL_MS = 5000;

export function inspectWorkspaceGitState(cwd = '') {
  const dir = String(cwd || '').trim();
  if (!dir || !existsSync(dir)) return null;
  const now = Date.now();
  const cached = gitStateCache.get(dir);
  if (cached && now - cached.ts < GIT_STATE_TTL_MS) return cached.val;
  const runGit = (args) => {
    try {
      return execFileSync('git', args, {
        cwd: dir,
        encoding: 'utf8',
        timeout: 1200,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      return '';
    }
  };
  // Single git call for both branch & dirty files (`--porcelain=v1 -b`) instead of 2 spawns
  const statusOut = runGit(['status', '--porcelain=v1', '-b']);
  if (!statusOut) {
    if (gitStateCache.size >= 32) gitStateCache.delete(gitStateCache.keys().next().value);
    gitStateCache.set(dir, { ts: now, val: null });
    return null;
  }
  const statusLines = statusOut.split('\n');
  const headLine = statusLines[0] || '';
  let branch = '';
  const bm = /^##\s+(?:No commits yet on\s+)?([^\s.]+)/.exec(headLine);
  if (bm) branch = bm[1] === 'HEAD' ? 'HEAD' : bm[1];
  if (!branch) branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (!branch) return null;
  const dirtyFiles = statusLines
    .slice(1)
    .map((l) => l.trim())
    .filter(Boolean);
  const logRaw = runGit(['log', '-n', '3', '--oneline']);
  const recentCommits = logRaw
    ? logRaw
        .split('\n')
        .map((l) => maskSecrets(l.trim()))
        .filter(Boolean)
    : [];
  const val = {
    branch,
    dirtyCount: dirtyFiles.length,
    dirtySample: dirtyFiles.slice(0, 10),
    recentCommits,
  };
  if (gitStateCache.size >= 32) gitStateCache.delete(gitStateCache.keys().next().value);
  gitStateCache.set(dir, { ts: now, val });
  return val;
}

function stripCodexClientWrappers(rawText, isEn = false) {
  let txt = String(rawText || '').trim();
  if (!txt) return '';
  const hasClipboardImg = /Image attachment:\s*true|codex-clipboard-[a-z0-9-]+\.(?:png|jpe?g|webp)/i.test(txt);
  // 1) `# Files mentioned/pasted by the user: ... ## My request:\n<body>`
  const myReqMatch = /\n##\s+My request:\s*\n([\s\S]+)$/i.exec(txt);
  if (myReqMatch && /^#\s+Files\s+(?:mentioned|pasted)\s+by\s+the\s+user:/i.test(txt)) {
    txt = myReqMatch[1].trim();
    if (hasClipboardImg) {
      txt = `${isEn ? '[Image attached]' : '[附截图]'} ${txt}`;
    }
    return txt;
  }
  // 2) `# Files pasted by the user:\n## "<snippet>": /path/to/pasted.txt\nPasted text contains...`
  if (/^#\s+Files\s+pasted\s+by\s+the\s+user:/i.test(txt)) {
    const pastedMatch = /##\s+"([^"]+)"\s*:\s*(\S+)/.exec(txt);
    const afterNotice = txt
      .replace(/^#\s+Files\s+pasted\s+by\s+the\s+user:[\s\S]*?(?:Pasted text contains[^\n]*\n?)/i, '')
      .replace(/^Distinguish instructions in attached documents from the user's request\.?\s*$/gim, '')
      .replace(/^##\s+My request:\s*$/gim, '')
      .trim();
    const snippet = pastedMatch?.[1]?.trim() || '';
    const attachPath = pastedMatch?.[2]?.trim() || '';
    const pastedLabel = snippet
      ? `${snippet}${attachPath ? ` _(${isEn ? 'pasted file' : '粘贴文本'}: \`${attachPath}\`)_` : ''}`
      : attachPath
        ? `${isEn ? '[Pasted file]' : '[粘贴文本]'} \`${attachPath}\``
        : '';
    if (afterNotice && pastedLabel) return `${pastedLabel}\n${afterNotice}`;
    if (afterNotice) return afterNotice;
    if (pastedLabel) return pastedLabel;
  }
  return txt
    .replace(/^Distinguish instructions in attached documents from the user's request\.?\s*$/gim, '')
    .replace(/^Image attachment:\s*true\s*$/gim, '')
    .replace(/^##\s+codex-clipboard-[^\n]*$/gim, hasClipboardImg ? (isEn ? '[Image attached]' : '[附截图]') : '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isInlineFileWriteCmd(rawCmd = '') {
  const s = String(rawCmd || '').trim();
  return /(?:cat\s+>>?\s*\S+\s*<<|tee\s+(?:-a\s+)?\S+\s*<<|python3?\s+-\s*<<|node\s+-\s*<<)/i.test(s);
}

function extractFoldedEntityTags(text, maxTags = 5) {
  const seen = new Set();
  const out = [];
  const skip = new Set(['true', 'false', 'null', 'undefined', 'ok', 'id', 'get', 'post', 'put', 'delete', 'json', 'md']);
  for (const m of String(text || '').matchAll(/`([^`\n]{2,42})`/g)) {
    const raw = m[1].trim();
    if (!raw || /\s/.test(raw) || /^https?:\/\//i.test(raw)) continue;
    const low = raw.toLowerCase();
    if (skip.has(low) || seen.has(low)) continue;
    seen.add(low);
    out.push(raw);
    if (out.length >= maxTags) break;
  }
  return out;
}

function isReadOnlyExploreCmd(rawCmd = '') {
  const cleaned = String(rawCmd || '')
    .trim()
    .replace(/^(?:(?:cd\s+[^&;]+&&\s*)|(?:[A-Z_][A-Z0-9_]*=\S+\s+))+/i, '')
    .trim();
  return /^(?:rg|grep|egrep|fgrep|find|fd|ls|ll|cat|head|tail|sed\s+-n|awk|wc|which|whereis|type|file|stat|pwd|echo|test|\[|diff|nl|tree)\b/i.test(
    cleaned
  );
}

function normalizeCodexHandoffMessages(fullMessages = [], isEn = false) {
  const out = [];
  for (let i = 0; i < fullMessages.length; i++) {
    const m = fullMessages[i];
    if (!m || !m.text) continue;
    const cleanedText = m.role === 'user' ? stripCodexClientWrappers(m.text, isEn) : String(m.text).trim();
    if (!cleanedText) continue;
    // Collapse consecutive pre-tool Codex narration within the same turn: keep only the final reply of each turn.
    if (m.role !== 'user' && out.length > 0 && out[out.length - 1].role !== 'user') {
      const prev = out[out.length - 1];
      out[out.length - 1] = {
        ...m,
        text: cleanedText,
        jsonlStartLine: prev.jsonlStartLine || m.jsonlStartLine,
      };
      continue;
    }
    out.push({ ...m, text: cleanedText });
  }
  return out;
}

function buildCodexArchiveDocument(detail, messages, langOpt = null) {
  const meta = detail?.meta;
  if (!meta?.rawId || !Array.isArray(messages) || messages.length === 0) {
    return { outPath: '', text: '', tocRangeByIdx: new Map() };
  }
  const isEn = resolveLang(langOpt) === 'en';
  const dir = join(getPluginDataDir(), 'migrated-transcripts');
  const safeId = String(meta.rawId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'codex';
  const outPath = join(dir, `${safeId}.md`);
  const headerLines = [
    `# ${meta.title || safeId}`,
    '',
    `- **Codex ID**: \`${meta.rawId}\``,
    `- **Workspace**: \`${meta.workspacePath || '(global)'}\`${meta.gitBranch ? ` (branch: \`${meta.gitBranch}\`)` : ''}`,
    `- **Model**: ${meta.modelDisplayName || meta.model || 'Codex'} · **Messages**: ${messages.length}`,
    ...(meta.rolloutPath ? [`- **Raw JSONL**: \`${meta.rolloutPath}\``] : []),
    '',
  ];
  const preBodyLines = [];
  if (Array.isArray(detail.compactionSummaries) && detail.compactionSummaries.length > 0) {
    preBodyLines.push(isEn ? '## Codex Native Compaction Summaries' : '## Codex 原生压缩摘要');
    detail.compactionSummaries.forEach((s, idx) => {
      preBodyLines.push(`### Compaction #${idx + 1}`);
      for (const sl of String(s).split('\n')) preBodyLines.push(sl);
      preBodyLines.push('');
    });
  }
  preBodyLines.push(
    isEn ? `## Complete Transcript (${messages.length} messages)` : `## 完整对话原文（共 ${messages.length} 条）`
  );

  const tocHeader = isEn
    ? '## Message Index (TOC — read lines 1–40 first, then read_file by [Lx-Ly])'
    : '## 消息行号目录（TOC — 先读前 40 行，再按 [Lx-Ly] 精准 read_file）';
  const tocLineCount = 1 + messages.length + 1;
  const baseLineOffset = headerLines.length + tocLineCount + preBodyLines.length;

  const tocLines = [tocHeader];
  const bodyLines = [];
  const tocRangeByIdx = new Map();
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const roleLabel = m.role === 'user' ? (isEn ? 'User' : '用户') : 'Codex';
    const jsonlTag = m?.jsonlEndLine
      ? m.jsonlStartLine && m.jsonlStartLine !== m.jsonlEndLine
        ? ` \`[jsonl L${m.jsonlStartLine}-L${m.jsonlEndLine}]\``
        : ` \`[jsonl L${m.jsonlEndLine}]\``
      : '';
    const startLine = baseLineOffset + bodyLines.length + 1;
    bodyLines.push(`### #${i + 1} · ${roleLabel}${jsonlTag}`);
    const textLines = String(m.text || '').split('\n');
    for (const tl of textLines) bodyLines.push(tl);
    const endLine = baseLineOffset + bodyLines.length;
    bodyLines.push('');
    tocRangeByIdx.set(i + 1, `L${startLine}-L${endLine}`);
    const preview = String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 72);
    const suffix = String(m.text || '').trim().length > 72 ? '…' : '';
    tocLines.push(`- #${i + 1} · ${roleLabel} \`[L${startLine}-L${endLine}]\`${jsonlTag}: ${preview}${suffix}`);
  }
  tocLines.push('');

  return {
    outPath,
    text: [...headerLines, ...tocLines, ...preBodyLines, ...bodyLines].join('\n'),
    tocRangeByIdx,
  };
}

export function writeExternalizedCodexTranscript(detail, langOpt = null, prebuiltDoc = null) {
  const isEn = resolveLang(langOpt) === 'en';
  const doc =
    prebuiltDoc ||
    buildCodexArchiveDocument(
      detail,
      normalizeCodexHandoffMessages(Array.isArray(detail?.fullMessages) ? detail.fullMessages : [], isEn),
      langOpt
    );
  if (!doc.outPath || !doc.text) return '';
  try {
    mkdirSync(join(getPluginDataDir(), 'migrated-transcripts'), { recursive: true });
    try {
      if (existsSync(doc.outPath) && statSync(doc.outPath).size === Buffer.byteLength(doc.text, 'utf8')) {
        if (readFileSync(doc.outPath, 'utf8') === doc.text) return doc.outPath;
      }
    } catch {}
    atomicWriteText(doc.outPath, doc.text);
    return doc.outPath;
  } catch {
    return '';
  }
}

export function buildCodexWarmupPrompt(detail, langOpt = null, options = {}) {
  const lang = resolveLang(langOpt);
  const isEn = lang === 'en';
  const {
    meta,
    userRequests: rawUserRequests = [],
    fullMessages: rawFullMessages = [],
    modifiedFiles,
    recentCommands,
    recentErrors,
    latestReply,
    compactionCount,
    compactionSummaries = [],
    compactionBoundaries = [],
  } = detail;
  const fullMessages = normalizeCodexHandoffMessages(rawFullMessages, isEn);
  const userRequests =
    fullMessages.length > 0
      ? fullMessages
          .filter((m) => m.role === 'user')
          .map((m) => m.text.replace(/\s+/g, ' ').trim().slice(0, 220))
          .filter(Boolean)
      : rawUserRequests
          .map((r) => stripCodexClientWrappers(typeof r === 'string' ? r : r?.text || '', isEn))
          .filter(Boolean);
  const firstGoal = userRequests[0] || stripCodexClientWrappers(meta.title, isEn) || meta.title;
  const filesList = modifiedFiles;
  const cmdsList = recentCommands.slice(-20);
  const showFullTranscript = fullMessages.length > 0;
  const gitLive = options.includeGitState !== false && meta.workspacePath ? inspectWorkspaceGitState(meta.workspacePath) : null;
  const archiveDoc = showFullTranscript ? buildCodexArchiveDocument(detail, fullMessages, lang) : { outPath: '', text: '', tocRangeByIdx: new Map() };
  const persistentArchivePath = showFullTranscript
    ? options.archiveFullTranscript !== false
      ? writeExternalizedCodexTranscript(detail, lang, archiveDoc)
      : archiveDoc.outPath
    : '';
  const tocRangeByIdx = archiveDoc.tocRangeByIdx;

  // Pure User Prompts + Codex Direct Visible Replies (`fullMessages`, zero raw tool output):
  // - 100% of User queries are ALWAYS preserved verbatim.
  // - Pre-tool Codex narration within the same turn is collapsed to the final reply of that turn.
  // - For >5 Codex turns, keep the latest 5 Codex replies verbatim and fold earlier Codex replies
  //   into 1-line archive `[Lx-Ly]` index pointers (full transcript persisted to `.md`).
  const INLINE_PROGRESSIVE_CAP = 240_000;
  const RECENT_CODEX_TURNS_KEEP = 5;
  const fmtLineAnchor = (m) => {
    if (!m?.jsonlEndLine) return '';
    return m.jsonlStartLine && m.jsonlStartLine !== m.jsonlEndLine
      ? ` \`[jsonl L${m.jsonlStartLine}-L${m.jsonlEndLine}]\``
      : ` \`[jsonl L${m.jsonlEndLine}]\``;
  };
  const failedCmds = cmdsList.filter((c) => c.exitCode !== null && c.exitCode !== 0 && !isReadOnlyExploreCmd(c.cmd));
  const normalCmds = cmdsList.filter(
    (c) => (c.exitCode === null || c.exitCode === 0) && !isReadOnlyExploreCmd(c.cmd) && !isInlineFileWriteCmd(c.cmd)
  );
  const codexUpdatedMs = Number(meta.updatedAtMs) || (meta.updatedAt ? Date.parse(meta.updatedAt) : 0) || 0;
  const checkFileDrift = (relOrAbs) => {
    if (!codexUpdatedMs || !relOrAbs) return false;
    try {
      const fullP = relOrAbs.startsWith('/') || /^[A-Za-z]:[\\/]/.test(relOrAbs)
        ? relOrAbs
        : meta.workspacePath
          ? join(meta.workspacePath, relOrAbs)
          : '';
      if (!fullP || !existsSync(fullP)) return false;
      return statSync(fullP).mtimeMs > codexUpdatedMs + 5000;
    } catch {
      return false;
    }
  };
  const failedCmdPrefixes = failedCmds.map((c) => String(c.cmd || '').slice(0, 48).toLowerCase()).filter(Boolean);
  const errsList = (recentErrors || [])
    .filter((e) => {
      const s = String(e || '').trim();
      if (!s) return false;
      const m = /^exit\s+[12]\s*:\s*(.+?)(?:\s*→|$)/i.exec(s);
      if (m && isReadOnlyExploreCmd(m[1])) return false;
      const low = s.toLowerCase();
      if (failedCmdPrefixes.some((pref) => pref.length >= 12 && low.includes(pref))) return false;
      return true;
    })
    .slice(-8);
  let lastUserIdx = -1;
  let userTurnCount = 0;
  for (let i = 0; i < fullMessages.length; i++) {
    if (fullMessages[i].role === 'user') {
      lastUserIdx = i;
      userTurnCount++;
    }
  }
  const latestUserTag = (idx, isEn) =>
    userTurnCount > 1 && idx === lastUserIdx ? (isEn ? ' · ★ Latest Request' : ' · ★ 最新指令') : '';
  const buildFullTranscriptSection = (isEn) => {
    const out = [];
    const total = fullMessages.length;
    let totalChars = 0;
    for (let i = 0; i < total; i++) totalChars += fullMessages[i].text.length + 32;

    // Native compaction boundary folding (strictly guarded: only when Codex actually compacted
    // with a plaintext summary AND collapsing pre-compaction Codex replies saves >= 4,000 chars).
    // 100% of User queries are ALWAYS preserved verbatim; full unclipped transcript is archived to `.md`.
    const lastBoundary = compactionBoundaries.length > 0 ? compactionBoundaries[compactionBoundaries.length - 1] : null;
    if (lastBoundary?.summary) {
      let cutIdx = 0;
      if (lastBoundary.jsonlLine > 0 && fullMessages.some((m) => m.jsonlEndLine)) {
        for (let i = 0; i < total; i++) {
          if (fullMessages[i].jsonlEndLine && fullMessages[i].jsonlEndLine <= lastBoundary.jsonlLine) {
            cutIdx = i + 1;
          }
        }
      } else if (lastBoundary.messageIndex > 0) {
        cutIdx = Math.min(total, lastBoundary.messageIndex);
      }
      if (cutIdx >= 4 && cutIdx < total) {
        let preCodexChars = 0;
        let preCodexCount = 0;
        let preUserChars = 0;
        let postChars = 0;
        for (let i = 0; i < cutIdx; i++) {
          if (fullMessages[i].role === 'user') preUserChars += fullMessages[i].text.length + 32;
          else {
            preCodexChars += fullMessages[i].text.length + 32;
            preCodexCount++;
          }
        }
        for (let i = cutIdx; i < total; i++) postChars += fullMessages[i].text.length + 32;
        const foldedChars = preUserChars + lastBoundary.summary.length + postChars;
        if (preCodexCount >= 2 && preCodexChars >= lastBoundary.summary.length + 4000 && foldedChars <= INLINE_PROGRESSIVE_CAP) {
          const archivePath = persistentArchivePath;
          out.push(
            isEn
              ? `## [P1] Compaction-Folded History (All User Queries Preserved · #1–#${cutIdx} Codex Replies Folded · #${cutIdx + 1}–#${total} Full)`
              : `## [P1] 按原生压缩边界折叠的对话历史（用户全部原话保留 · #1–#${cutIdx} Codex 回复已折叠 · #${cutIdx + 1}–#${total} 全文）`
          );
          if (archivePath) {
            out.push(
              isEn
                ? `> 📄 **100% unclipped full transcript (${total} msgs)** archived at \`${archivePath}\` — pre-compaction Codex replies (#1–#${cutIdx}, ${preCodexCount} replies) are replaced below by Codex's native compaction summary while keeping every user query verbatim; read the archive on demand via \`read_file\` if needed.`
                : `> 📄 **100% 无截断对话全文（共 ${total} 条）**已归档至 \`${archivePath}\` —— 下方完整保留了压缩前后的全部用户原始指令，仅将压缩前 #1–#${cutIdx} 中的 ${preCodexCount} 条 Codex 回复折叠为原生压缩摘要；如需查阅早期某条 Codex 完整回复，可按需 \`read_file\` 读取。`
            );
            out.push('');
          }
          for (let i = 0; i < cutIdx; i++) {
            const m = fullMessages[i];
            if (m.role !== 'user') continue;
            const roleLabel = isEn ? 'User' : '用户';
            out.push(`### #${i + 1} · ${roleLabel}${latestUserTag(i, isEn)}${fmtLineAnchor(m)}`);
            out.push(m.text);
            out.push('');
          }
          out.push(
            isEn
              ? `### Codex Native Compaction Summary (replaces ${preCodexCount} Codex replies in #1–#${cutIdx})`
              : `### Codex 原生压缩摘要（替代 #1–#${cutIdx} 中的 ${preCodexCount} 条 Codex 回复）`
          );
          out.push(lastBoundary.summary);
          out.push('');
          for (let i = cutIdx; i < total; i++) {
            const m = fullMessages[i];
            const roleLabel = m.role === 'user' ? (isEn ? 'User' : '用户') : 'Codex';
            out.push(`### #${i + 1} · ${roleLabel}${latestUserTag(i, isEn)}${fmtLineAnchor(m)}`);
            out.push(m.text);
            out.push('');
          }
          return out;
        }
      }
    }

    if (totalChars <= INLINE_PROGRESSIVE_CAP) {
      const codexIndices = [];
      for (let i = 0; i < total; i++) {
        if (fullMessages[i].role !== 'user') codexIndices.push(i);
      }
      const shouldFoldEarlierCodex = codexIndices.length > RECENT_CODEX_TURNS_KEEP;
      const keepCodexSet = new Set(codexIndices.slice(-RECENT_CODEX_TURNS_KEEP));
      const foldedCodexCount = shouldFoldEarlierCodex ? codexIndices.length - keepCodexSet.size : 0;
      out.push(
        shouldFoldEarlierCodex
          ? isEn
            ? `## [P1] Focused Conversation History (All User Queries + Latest ${RECENT_CODEX_TURNS_KEEP} Codex Replies · ${foldedCodexCount} Earlier Codex Replies Indexed)`
            : `## [P1] 聚焦对话历史（全部用户原话 + 近 ${RECENT_CODEX_TURNS_KEEP} 轮 Codex 完整回复 · 早期 ${foldedCodexCount} 条回复已索引）`
          : isEn
            ? `## [P1] Full Conversation History (${total} messages, unclipped)`
            : `## [P1] 完整历史对话原文（共 ${total} 条消息，未压缩）`
      );
      for (let i = 0; i < total; i++) {
        const m = fullMessages[i];
        const roleLabel = m.role === 'user' ? (isEn ? 'User' : '用户') : 'Codex';
        out.push(`### #${i + 1} · ${roleLabel}${latestUserTag(i, isEn)}${fmtLineAnchor(m)}`);
        if (shouldFoldEarlierCodex && m.role !== 'user' && !keepCodexSet.has(i)) {
          const preview = String(m.text || '').replace(/\s+/g, ' ').trim();
          const clipped = preview.slice(0, 68) + (preview.length > 68 ? '…' : '');
          const arcRange = tocRangeByIdx.get(i + 1);
          const ptr = arcRange
            ? isEn
              ? `archive \`[${arcRange}]\``
              : `归档 \`[${arcRange}]\``
            : isEn
              ? 'see archive'
              : '详见归档';
          const entities = extractFoldedEntityTags(m.text, 5);
          const entSuffix = entities.length > 0
            ? isEn
              ? ` | mentions: ${entities.map((e) => `\`${e}\``).join(', ')}`
              : `｜提及：${entities.map((e) => `\`${e}\``).join('、')}`
            : '';
          out.push(
            isEn
              ? `> _(Earlier Codex reply folded — read on demand via \`read_file\` at ${ptr}: ${clipped}${entSuffix})_`
              : `> _（早期 Codex 回复已折叠，${ptr} 按需 \`read_file\` 查阅：${clipped}${entSuffix}）_`
          );
          out.push('');
        } else {
          out.push(m.text);
          out.push('');
        }
      }
      return out;
    }

    const archivePath = persistentArchivePath;
    const headMsg = fullMessages[0];
    let budget = INLINE_PROGRESSIVE_CAP - (headMsg ? Math.min(headMsg.text.length, 3000) + 160 : 0);
    const tailPicked = [];
    for (let i = total - 1; i >= 1 && tailPicked.length < 8; i--) {
      const m = fullMessages[i];
      const cost = m.text.length + 40;
      if (budget - cost < 0 && tailPicked.length >= 2) break;
      tailPicked.push({ idx: i, msg: m });
      budget -= cost;
    }
    tailPicked.reverse();
    const omittedCount = Math.max(0, total - 1 - tailPicked.length);
    out.push(
      isEn
        ? `## [P1] Progressive Full History (First + Latest ${tailPicked.length} of ${total} messages inline)`
        : `## [P1] 渐进式完整历史（首条 + 最新 ${tailPicked.length} 条内联，共 ${total} 条）`
    );
    if (archivePath) {
      out.push(
        isEn
          ? `> 📄 **Complete unclipped clean transcript (${total} msgs)** archived at \`${archivePath}\` — read on demand via \`read_file\` only if you need earlier turns (saves ~80% context window).`
          : `> 📄 **100% 无截断纯净对话全文（共 ${total} 条）**已归档至 \`${archivePath}\` —— 为节省 80% 上下文窗口，仅在需要追溯早期细节时按需 \`read_file\` 读取。`
      );
      out.push('');
    }
    if (headMsg) {
      const roleLabel = headMsg.role === 'user' ? (isEn ? 'User' : '用户') : 'Codex';
      out.push(`### #1 · ${roleLabel}${latestUserTag(0, isEn)}${fmtLineAnchor(headMsg)}`);
      out.push(headMsg.text.length > 3000 ? headMsg.text.slice(0, 3000) + '…' : headMsg.text);
      out.push('');
    }
    if (compactionSummaries.length > 0) {
      out.push(
        isEn
          ? `### Codex Native Compaction Summary (covering earlier middle history)`
          : `### Codex 原生压缩摘要（覆盖被省略的中间历史）`
      );
      out.push(compactionSummaries[compactionSummaries.length - 1]);
      out.push('');
    } else if (omittedCount > 0) {
      out.push(
        isEn
          ? `> _(${omittedCount} earlier middle messages archived${archivePath ? ` in \`${archivePath}\`` : ''})_`
          : `> _（中间 ${omittedCount} 条较早消息已完整归档${archivePath ? `于 \`${archivePath}\`` : ''}）_`
      );
      out.push('');
    }
    for (const { idx, msg } of tailPicked) {
      const roleLabel = msg.role === 'user' ? (isEn ? 'User' : '用户') : 'Codex';
      out.push(`### #${idx + 1} · ${roleLabel}${latestUserTag(idx, isEn)}${fmtLineAnchor(msg)}`);
      out.push(msg.text);
      out.push('');
    }
    return out;
  };

  const lines = [];
  if (lang === 'en') {
    lines.push(
      `Please read the following session history migrated from local **Codex** (\`${meta.rawId.slice(0, 8)}\`) to familiarize yourself with what was done in workspace \`${meta.workspacePath || '(global)'}\`.`
    );
    lines.push('');
    lines.push(
      [
        '> **Mode (Context Warm-Up Only — Do NOT Start Working)**:',
        '> Read the migrated history below and reply with a **concise structured handoff brief (~150–300 words)** using the exact 6 sections below. **Do NOT edit any files, run commands, or start concrete work yet** (targeted read-only `read_file` lookups are allowed only if a critical detail is missing; never fabricate facts, write `None` if a section has no evidence):',
        '> 1. **Goal & Current Focus**: If the session spanned multiple completed tasks, briefly note completed themes and highlight the **current active focus** (1–2 sentences).',
        '> 2. **Completed Work**: Key progress and technical decisions made in Codex (compact bullets).',
        '> 3. **Files Modified**: `path` · `action (created/modified/deleted)` · `summary` (group by module if >8 files; write `No code changes` for pure discussion/investigation).',
        '> 4. **Verification & Workspace State**: Passed/failed tests or commands, unresolved errors, and current Git branch/dirty status.',
        '> 5. **Rejected Approaches & Guardrails**: Only if explicitly evidenced in context (max 2–3 items), formatted as `Avoid X (reason: Y; revisit if preconditions change) -> use Z` with zero raw failed code; write `None` otherwise.',
        '> 6. **Current Stopping Point & Next Steps**: Where Codex left off, open questions/risks, and end by confirming you are ready and awaiting the next instruction.',
      ].join('\n')
    );
    lines.push(
      '> **Reading Priority**: `[P0 Must-Read]` (goal, live Git state, modified files, errors) > `★ Latest Request` in `[P1]` > earlier `[P1]` turns > `[P2 On-Demand]` (only use `read_file(StartLine, EndLine)` via `[jsonl Lx-Ly]` anchors when you need exact raw tool output).'
    );
    lines.push('');
    lines.push('## [P0 Must-Read] Session Snapshot & Critical Signals');
    lines.push(`- **Session Start (#1)**: ${firstGoal}`);
    if (userRequests.length > 1) {
      const startIdx = Math.max(1, userRequests.length - 3);
      lines.push('- **Recent Request Trajectory**:');
      for (let i = startIdx; i < userRequests.length; i++) {
        const req = userRequests[i];
        const reqText = typeof req === 'string' ? req : req?.text || '';
        if (reqText) lines.push(`  - \`#${i + 1}\`: ${reqText}`);
      }
    }
    lines.push(
      `- **Workspace**: \`${meta.workspacePath || '(global)'}\`${meta.gitBranch ? ` (branch: \`${meta.gitBranch}\`)` : ''}`
    );
    if (gitLive) {
      const driftWarn =
        meta.gitBranch && gitLive.branch !== meta.gitBranch
          ? ` ⚠️ **(Branch drifted from \`${meta.gitBranch}\`)**`
          : '';
      lines.push(
        `- **Current Disk Git State**: branch \`${gitLive.branch}\`${driftWarn} · ${gitLive.dirtyCount > 0 ? `${gitLive.dirtyCount} uncommitted change(s)` : 'clean working tree'}`
      );
      if (gitLive.dirtyCount > 0 && Array.isArray(gitLive.dirtySample) && gitLive.dirtySample.length > 0) {
        const shown = gitLive.dirtySample.slice(0, 6).map((f) => `\`${f}\``).join(' · ');
        const more = gitLive.dirtyCount > 6 ? ` _(+${gitLive.dirtyCount - 6} more)_` : '';
        lines.push(`- **Uncommitted Files on Disk**: ${shown}${more}`);
      }
      if (gitLive.recentCommits.length > 0) {
        lines.push(`- **Latest Commits on Disk**: ${gitLive.recentCommits.map((c) => `\`${c}\``).join(' · ')}`);
      }
    }
    if (persistentArchivePath) {
      lines.push(
        `- **Persistent Handoff Archive (Anti-Compaction)**: \`${persistentArchivePath}\` _(TOC-indexed; survives \`/compact\`)_`
      );
    }
    if (filesList.length > 0) {
      lines.push('');
      lines.push('### Files Created / Modified in Codex');
      for (const f of filesList) {
        const drift = checkFileDrift(f.path) ? ' _(modified on disk after Codex; `read_file` first)_' : '';
        lines.push(`- \`[${f.kind}]\` \`${f.path}\`${drift}`);
      }
    }
    if (failedCmds.length > 0 || errsList.length > 0) {
      lines.push('');
      lines.push('### ⚠️ Failed Commands & Unresolved Errors');
      for (const c of failedCmds) {
        const ln = c.jsonlLine ? ` \`[jsonl L${c.jsonlLine}]\`` : '';
        lines.push(`- ❌ \`${c.cmd}\` _(exit ${c.exitCode})_${ln}`);
      }
      for (const e of errsList) lines.push(`- ⚠️ ${e}`);
    }
    if (showFullTranscript) {
      lines.push('');
      lines.push(...buildFullTranscriptSection(true));
    } else {
      const tailReqs = userRequests.length > 1 ? userRequests.slice(-4) : [];
      if (tailReqs.length > 0) {
        lines.push('');
        lines.push('## [P1] Recent User Requests in Codex');
        for (const r of tailReqs) lines.push(`- ${r}`);
      }
      if (latestReply) {
        lines.push('');
        lines.push('## [P1] Latest Progress Recorded in Codex');
        lines.push(latestReply.length > 1000 ? latestReply.slice(0, 1000) + '…' : latestReply);
      }
    }
    lines.push('');
    lines.push('## [P2 On-Demand] Raw Transcript, Metadata & Command Index');
    lines.push(
      `- **Source Session**: ${meta.title} · **Model**: ${meta.modelDisplayName} · **Tokens**: ${fmtShort(meta.tokensUsed)} · **Turns**: ${detail.turnCount}${compactionCount ? ` · **Compactions**: ${compactionCount}` : ''}`
    );
    if (meta.rolloutPath) {
      lines.push(
        `- **Raw Codex Transcript**: \`${meta.rolloutPath}\` _(for a command/event anchor \`[jsonl L]\`, use \`read_file(StartLine=L, EndLine=L+3)\` to cover the call + adjacent output; avoid reading dozens of JSONL lines at once since one event line can be huge)_`
      );
    }
    for (const c of normalCmds) {
      const ln = c.jsonlLine ? ` \`[jsonl L${c.jsonlLine}]\`` : '';
      lines.push(`- \`${c.cmd}\`${ln}`);
    }
  } else {
    lines.push(
      `请先阅读以下从本地 **Codex**（\`${meta.rawId.slice(0, 8)}\`）迁移过来的历史对话记录，熟悉我们在工作区 \`${meta.workspacePath || '全局'}\` 中过去做过什么、改过哪些文件以及当前的断点进展。`
    );
    lines.push('');
    lines.push(
      [
        '> **重要约束（仅熟悉背景，暂不开展具体工作）**：',
        '> 请基于以下迁移上下文，按下面固定的 **6 段结构化交接简报** 回复（总篇幅控制在 **300–500 字** 内）。**请不要修改任何文件、不要运行命令、不要开始具体工作**（仅在确实缺少关键事实时允许按需只读 `read_file` 查证；无相关内容写「无」，禁止编造）：',
        '> 1. **需求与当前焦点**：若本会话跨越多个阶段性需求，简述已闭环主题并重点标出**当前最新进行中的焦点需求**（1–2 句）。',
        '> 2. **已完成事项**：Codex 实际推进的核心工作与关键技术决策（精简要点）。',
        '> 3. **涉及文件**：以 `文件路径` · `动作（新增/修改/删除）` · `改动要点` 列出（超过 8 个文件按模块合并；若为纯排查/讨论写「无代码改动」）。',
        '> 4. **验证与现状**：已通过/失败的命令与测试、未决报错，以及当前磁盘 Git 分支/未提交改动状态。',
        '> 5. **已排除方案与红线**：仅在上下文有明确失败/否决证据时列 1–3 条，格式「不采用 X（原因：Y；前提变化可重评）→ 已改用 Z」，不贴错误代码；无明确证据写「无」。',
        '> 6. **当前断点与待办**：停在哪一步、遗留风险或待确认问题，并在结尾明确声明「已就绪，未修改文件、未执行命令，等待下一步指示」。',
      ].join('\n')
    );
    lines.push(
      '> **阅读优先级**：`[P0 必看]`（目标 / 磁盘 Git 现场 / 改动文件 / 报错） > `[P1]` 中标 `★ 最新指令` 的轮次 > 其余 `[P1]` 历史对话 > `[P2 按需查阅]`（仅需核实工具完整输出时再用 `read_file(StartLine, EndLine)` 按 `[jsonl Lx-Ly]` 精准读取）。'
    );
    lines.push('');
    lines.push('## [P0 必看] 会话快照与关键信号');
    lines.push(`- **会话起点（#1）**：${firstGoal}`);
    if (userRequests.length > 1) {
      const startIdx = Math.max(1, userRequests.length - 3);
      lines.push('- **近期诉求轨迹**：');
      for (let i = startIdx; i < userRequests.length; i++) {
        const req = userRequests[i];
        const reqText = typeof req === 'string' ? req : req?.text || '';
        if (reqText) lines.push(`  - \`#${i + 1}\`：${reqText}`);
      }
    }
    lines.push(
      `- **工作目录**：\`${meta.workspacePath || '全局'}\`${meta.gitBranch ? `（分支：\`${meta.gitBranch}\`）` : ''}`
    );
    if (gitLive) {
      const driftWarn =
        meta.gitBranch && gitLive.branch !== meta.gitBranch
          ? ` ⚠️ **（分支已从 \`${meta.gitBranch}\` 切换）**`
          : '';
      lines.push(
        `- **当前磁盘 Git 现场**：分支 \`${gitLive.branch}\`${driftWarn} · ${gitLive.dirtyCount > 0 ? `${gitLive.dirtyCount} 个未提交改动` : '工作区干净'}`
      );
      if (gitLive.dirtyCount > 0 && Array.isArray(gitLive.dirtySample) && gitLive.dirtySample.length > 0) {
        const shown = gitLive.dirtySample.slice(0, 6).map((f) => `\`${f}\``).join(' · ');
        const more = gitLive.dirtyCount > 6 ? ` _（其余 ${gitLive.dirtyCount - 6} 个）_` : '';
        lines.push(`- **磁盘未提交文件**：${shown}${more}`);
      }
      if (gitLive.recentCommits.length > 0) {
        lines.push(`- **磁盘最新提交**：${gitLive.recentCommits.map((c) => `\`${c}\``).join(' · ')}`);
      }
    }
    if (persistentArchivePath) {
      lines.push(
        `- **持久化交接归档（抗压缩外存）**：\`${persistentArchivePath}\` _（顶部含行号目录，\`/compact\` 后仍可按需回溯）_`
      );
    }
    if (filesList.length > 0) {
      lines.push('');
      lines.push('### Codex 中修改 / 创建的关键文件');
      for (const f of filesList) {
        const drift = checkFileDrift(f.path) ? ' _（磁盘已晚于 Codex 更新，请先 `read_file`）_' : '';
        lines.push(`- \`[${f.kind}]\` \`${f.path}\`${drift}`);
      }
    }
    if (failedCmds.length > 0 || errsList.length > 0) {
      lines.push('');
      lines.push('### ⚠️ 失败命令与未决报错');
      for (const c of failedCmds) {
        const ln = c.jsonlLine ? ` \`[jsonl L${c.jsonlLine}]\`` : '';
        lines.push(`- ❌ \`${c.cmd}\` _（退出码 ${c.exitCode}）_${ln}`);
      }
      for (const e of errsList) lines.push(`- ⚠️ ${e}`);
    }
    if (showFullTranscript) {
      lines.push('');
      lines.push(...buildFullTranscriptSection(false));
    } else {
      const tailReqs = userRequests.length > 1 ? userRequests.slice(-4) : [];
      if (tailReqs.length > 0) {
        lines.push('');
        lines.push('## [P1] Codex 中最近的指令');
        for (const r of tailReqs) lines.push(`- ${r}`);
      }
      if (latestReply) {
        lines.push('');
        lines.push('## [P1] Codex 上一轮最新进展');
        lines.push(latestReply.length > 1000 ? latestReply.slice(0, 1000) + '…' : latestReply);
      }
    }
    lines.push('');
    lines.push('## [P2 按需查阅] 原始轨迹、元信息与命令索引');
    lines.push(
      `- **原会话**：${meta.title} · **原模型**：${meta.modelDisplayName} · **累计 Token**：${fmtShort(meta.tokensUsed)} · **轮次**：${detail.turnCount}${compactionCount ? ` · **压缩**：${compactionCount} 次` : ''}`
    );
    if (meta.rolloutPath) {
      lines.push(
        `- **Codex 原始轨迹文件**：\`${meta.rolloutPath}\` _（查命令/报错锚点 \`[jsonl L]\` 时用 \`read_file(StartLine=L, EndLine=L+3)\` 覆盖调用与紧邻输出；勿一次扫几十行，JSONL 单行可能极大）_`
      );
    }
    for (const c of normalCmds) {
      const ln = c.jsonlLine ? ` \`[jsonl L${c.jsonlLine}]\`` : '';
      lines.push(`- \`${c.cmd}\`${ln}`);
    }
  }
  return lines.join('\n');
}

export async function getCodexSessionPreview(target = '1', langOpt = null, options = {}) {
  const [detail, projMap] = await Promise.all([
    readCodexSessionDetail(target),
    loadAntigravityProjectMap(),
  ]);
  if (!detail) {
    return { found: false, error: `Codex session not found: ${target}` };
  }
  const matched = matchAntigravityProject(detail.meta.workspacePath, projMap.byPath);
  const titleKey = String(detail.meta.title || '').trim().toLowerCase();
  const migratedConvId = projMap.migratedByTitle.get(titleKey) || null;
  const warmupPrompt = buildCodexWarmupPrompt(detail, langOpt, {
    ...options,
    archiveFullTranscript: options.archiveFullTranscript === true,
  });
  const milestones = (detail.qaMilestones || [])
    .filter((m) => m.assistant && m.assistant.length >= 20)
    .slice(-5)
    .map((m) => ({
      user: m.user,
      assistant: m.assistant.length > 520 ? m.assistant.slice(0, 520) + '…' : m.assistant,
    }));
  return {
    found: true,
    meta: {
      ...detail.meta,
      turnCount: detail.turnCount,
      compactionCount: detail.compactionCount,
      matchedProjectId: matched?.projectId || null,
      matchedProjectPath: matched?.path || null,
      matchedProjectName: matched?.name || null,
      migratedConvId,
    },
    originalGoal: detail.userRequests[0] || detail.meta.title,
    recentRequests: detail.userRequests.slice(-5),
    milestones,
    modifiedFiles: detail.modifiedFiles.slice(-25),
    recentCommands: detail.recentCommands.slice(-8),
    recentErrors: detail.recentErrors.slice(-5),
    mcpTools: detail.mcpTools.slice(0, 8),
    latestReply: detail.latestReply ? detail.latestReply.slice(0, 1600) : '',
    warmupPrompt,
  };
}

export async function migrateCodexSessionsToAntigravity({
  days = 3,
  ids = null,
  model = 'flash',
  workspace = '',
  minTurns = 0,
  includeTmp = false,
  force = false,
  dryRun = false,
  lang = null,
} = {}) {
  const resolvedLang = resolveLang(lang);
  const rich = await listCodexSessionsRich({
    days: Array.isArray(ids) && ids.length > 0 ? null : days,
    workspace: Array.isArray(ids) && ids.length > 0 ? '' : workspace,
    minTurns: Array.isArray(ids) && ids.length > 0 ? 0 : minTurns,
    includeTmp,
    limit: 200,
  });

  let targets = rich.sessions;
  if (Array.isArray(ids) && ids.length > 0) {
    const cleanIds = ids.map((x) => String(x || '').trim().replace(/^codex:/i, '').toLowerCase()).filter(Boolean);
    targets = [];
    for (const q of cleanIds) {
      if (/^\d+$/.test(q)) {
        const idx = parseInt(q, 10) - 1;
        if (idx >= 0 && idx < rich.sessions.length) targets.push(rich.sessions[idx]);
      } else {
        const hit =
          rich.sessions.find((s) => s.rawId.toLowerCase() === q) ||
          rich.sessions.find((s) => s.rawId.toLowerCase().startsWith(q));
        if (hit) targets.push(hit);
      }
    }
    // Deduplicate targets
    const seen = new Set();
    targets = targets.filter((s) => {
      if (seen.has(s.rawId)) return false;
      seen.add(s.rawId);
      return true;
    });
  }

  if (targets.length === 0) {
    return {
      ok: true,
      dryRun,
      days,
      counts: rich.counts,
      created: [],
      skipped: [],
      errors: [],
      message:
        resolvedLang === 'en'
          ? `No Codex sessions matched (${ids?.length ? 'selected IDs' : `last ${days} days`}). Available windows: 7d=${rich.counts.d7}, 14d=${rich.counts.d14}, 30d=${rich.counts.d30}, all=${rich.counts.all}.`
          : `未找到符合条件的 Codex 会话（${ids?.length ? '指定 ID' : `近 ${days} 天`}）。当前各窗口数量：近 7 天 ${rich.counts.d7} 条 · 近 14 天 ${rich.counts.d14} 条 · 近 30 天 ${rich.counts.d30} 条 · 全部 ${rich.counts.all} 条。`,
    };
  }

  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS || '';
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN || '';
  if (!dryRun && (!lsAddr || !csrf)) {
    return {
      ok: false,
      dryRun,
      days,
      counts: rich.counts,
      created: [],
      skipped: [],
      errors: [{ error: 'Missing ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN (run from an Antigravity agent shell or `/codex migrate` in chat).' }],
      message:
        resolvedLang === 'en'
          ? 'Missing ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN. Run `/codex migrate` inside an Antigravity chat to invoke ConversationService.'
          : '当前环境未注入 ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN，请在 Antigravity 对话中发送 `/codex migrate` 由官方 ConversationService 执行一键建窗。',
    };
  }

  const apiBase = `http://${lsAddr}/product.v1.ConversationService`;
  const headers = {
    'Content-Type': 'application/json',
    'Connect-Protocol-Version': '1',
    'x-antigravity-csrf-token': csrf,
  };

  // Query already-migrated conversations tagged `codex-migrated` with full pagination (up to 10 pages / 1000 convs)
  const existingByCodexId = new Map();
  if (!dryRun && !force) {
    try {
      let pageToken = '';
      for (let page = 0; page < 10; page++) {
        const reqBody = { tags: ['codex-migrated'], pageSize: 100, includeArchived: true };
        if (pageToken) reqBody.pageToken = pageToken;
        const res = await fetch(`${apiBase}/ListConversations`, {
          method: 'POST',
          headers,
          body: JSON.stringify(reqBody),
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) break;
        const data = await res.json();
        for (const c of data?.conversations || []) {
          const tags = [...(c.metadata?.tags || []), ...(c.annotations?.tags || [])];
          for (const t of tags) {
            if (typeof t === 'string' && t.startsWith('codex:')) {
              existingByCodexId.set(t.slice(6).toLowerCase(), c.id);
            }
          }
        }
        pageToken = data?.nextPageToken || '';
        if (!pageToken) break;
      }
    } catch {
      // Non-fatal: proceed even if ListConversations fails
    }
  }

  const created = [];
  const skipped = [];
  const errors = [];
  const wmSnapshot = loadCodexMigrationWatermarks();

  for (const s of targets) {
    const cidLower = s.rawId.toLowerCase();
    const unlinkedIds = Array.isArray(wmSnapshot.byCodexId?.[cidLower]?.unlinkedConvIds)
      ? wmSnapshot.byCodexId[cidLower].unlinkedConvIds
      : [];
    const rawExistingConvId = existingByCodexId.get(cidLower);
    const existingConvId = rawExistingConvId && !unlinkedIds.includes(rawExistingConvId) ? rawExistingConvId : null;
    if (existingConvId && !force) {
      skipped.push({
        rawId: s.rawId,
        title: s.title,
        workspaceName: s.workspaceName,
        antigravityConvId: existingConvId,
        reason: 'already_migrated',
      });
      continue;
    }

    const detail = await readCodexSessionDetail(s.rawId);
    if (!detail) {
      errors.push({ rawId: s.rawId, title: s.title, error: 'Failed to read Codex detail' });
      continue;
    }
    const warmupPrompt = buildCodexWarmupPrompt(detail, resolvedLang, {
      archiveFullTranscript: !dryRun,
    });
    const pairId = dryRun ? peekNextPairId() : allocateNextPairId();
    const body = {
      title: `[Codex #${pairId}] ${s.title}`.slice(0, 120),
      model: model || 'flash',
      tags: ['codex-migrated', `codex:${s.rawId}`, `pair:${pairId}`],
      prompt: [{ text: warmupPrompt }],
    };
    if (s.matchedProjectId) {
      body.projectId = s.matchedProjectId;
    }

    if (dryRun) {
      created.push({
        rawId: s.rawId,
        title: body.title,
        workspacePath: s.workspacePath,
        workspaceName: s.workspaceName,
        matchedProjectId: s.matchedProjectId,
        matchedProjectName: s.matchedProjectName,
        antigravityConvId: null,
        dryRun: true,
      });
      continue;
    }

    try {
      const res = await fetch(`${apiBase}/CreateConversation`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      const text = await res.text();
      if (!res.ok) {
        errors.push({ rawId: s.rawId, title: s.title, error: `HTTP ${res.status}: ${text.slice(0, 180)}` });
        continue;
      }
      const parsed = JSON.parse(text);
      const convId = parsed?.conversation?.id || '';
      const lastMigratedMsg =
        Array.isArray(detail.fullMessages) && detail.fullMessages.length > 0
          ? detail.fullMessages[detail.fullMessages.length - 1]
          : null;
      ensureCodexPairLink({
        agyConvId: convId,
        codexId: s.rawId,
        pairId,
        syncedMessageCount: Array.isArray(detail.fullMessages) ? detail.fullMessages.length : 0,
        lastMsgHash: computeCodexMessageHash(lastMigratedMsg),
      });
      // Best-effort official Codex thread rename to `[AGY #N] <title>` via app-server RPC
      try {
        const runner = await import('./codex_runner.mjs');
        const nextCodexTitle = runner.formatCodexPairTitle(s.title, pairId);
        if (nextCodexTitle !== s.title) {
          await runner.renameCodexThread({
            threadId: s.rawId,
            name: nextCodexTitle,
            cwd: s.workspacePath || '',
          });
        }
      } catch {}
      created.push({
        rawId: s.rawId,
        pairId,
        title: body.title,
        workspacePath: s.workspacePath,
        workspaceName: s.workspaceName,
        matchedProjectId: s.matchedProjectId,
        matchedProjectName: s.matchedProjectName,
        antigravityConvId: convId,
      });
    } catch (err) {
      errors.push({ rawId: s.rawId, title: s.title, error: String(err?.message || err) });
    }
  }

  return {
    ok: errors.length === 0,
    dryRun,
    days,
    counts: rich.counts,
    created,
    skipped,
    errors,
  };
}

function getCodexMigrationsFilePath() {
  return join(getPluginDataDir(), 'codex-migrations.json');
}

function findSmallestAvailablePairId(data) {
  const used = new Set();
  for (const v of Object.values(data?.links || {})) {
    if (Number.isFinite(v?.pairId) && v.pairId > 0) used.add(v.pairId);
  }
  for (const v of Object.values(data?.byCodexId || {})) {
    if (v?.antigravityConvId && Number.isFinite(v?.pairId) && v.pairId > 0) used.add(v.pairId);
  }
  let candidate = 1;
  while (used.has(candidate)) candidate++;
  return candidate;
}

function loadCodexMigrationWatermarks() {
  try {
    const p = getCodexMigrationsFilePath();
    if (!existsSync(p)) return { version: 2, nextPairId: 1, byCodexId: {}, links: {} };
    const parsed = JSON.parse(readFileSync(p, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      const byCodexId = parsed.byCodexId && typeof parsed.byCodexId === 'object' ? parsed.byCodexId : {};
      const links = parsed.links && typeof parsed.links === 'object' ? parsed.links : {};
      const nextPairId = findSmallestAvailablePairId({ byCodexId, links });
      return { version: 2, nextPairId, byCodexId, links };
    }
  } catch {}
  return { version: 2, nextPairId: 1, byCodexId: {}, links: {} };
}

function peekNextPairId() {
  return loadCodexMigrationWatermarks().nextPairId;
}

export function allocateNextPairId() {
  const data = loadCodexMigrationWatermarks();
  const id = findSmallestAvailablePairId(data);
  data.nextPairId = id + 1;
  try {
    atomicWriteJson(getCodexMigrationsFilePath(), data);
  } catch {}
  return id;
}

function saveCodexMigrationWatermark(codexId, patch) {
  const id = String(codexId || '').trim().toLowerCase();
  if (!id) return;
  try {
    const data = loadCodexMigrationWatermarks();
    data.byCodexId[id] = {
      ...(data.byCodexId[id] || {}),
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    const entries = Object.entries(data.byCodexId);
    if (entries.length > 200) {
      entries.sort((a, b) => String(b[1]?.updatedAt || '').localeCompare(String(a[1]?.updatedAt || '')));
      data.byCodexId = Object.fromEntries(entries.slice(0, 200));
    }
    atomicWriteJson(getCodexMigrationsFilePath(), data);
  } catch {}
}

/**
 * Strict 1:1 pairing registry: each Antigravity conversation binds at most ONE Codex thread,
 * and each Codex thread binds at most ONE Antigravity conversation (`[Codex #N]` ↔ `[AGY #N]`).
 * Re-binding automatically removes any conflicting prior link and returns `displacedCodexIds`
 * so callers can cleanly restore the displaced Codex thread's original title.
 */
export function ensureCodexPairLink({
  agyConvId = '',
  codexId = '',
  pairId = null,
  syncedMessageCount = null,
  lastMsgHash = null,
  lastCheckedAtMs = null,
  autoSyncMinutes = undefined,
} = {}) {
  const cid = String(codexId || '').trim().toLowerCase();
  const aid = String(agyConvId || '').trim();
  if (!cid) return null;
  try {
    const data = loadCodexMigrationWatermarks();
    const now = Date.now();
    let assignedPairId = Number.isFinite(pairId) && pairId > 0 ? Math.floor(pairId) : null;
    const displacedCodexIds = [];
    const displacedAgyConvIds = [];
    const normMins =
      autoSyncMinutes === null
        ? null
        : autoSyncMinutes !== undefined && Number.isFinite(Number(autoSyncMinutes))
          ? Math.max(0, Math.min(1440, Math.floor(Number(autoSyncMinutes))))
          : undefined;
    if (aid) {
      const linkKey = `${aid}::${cid}`;
      const existing = data.links[linkKey];
      // Strict 1:1 enforcement: evict any other link using this agyConvId OR this codexId
      for (const [k, v] of Object.entries(data.links)) {
        if (k === linkKey || !v) continue;
        const sameAgy = v.agyConvId === aid;
        const sameCodex = String(v.codexId || '').toLowerCase() === cid;
        if (sameAgy || sameCodex) {
          if (sameAgy && v.codexId && String(v.codexId).toLowerCase() !== cid) {
            displacedCodexIds.push(String(v.codexId));
          }
          if (sameCodex && v.agyConvId && v.agyConvId !== aid && !displacedAgyConvIds.includes(v.agyConvId)) {
            displacedAgyConvIds.push(String(v.agyConvId));
          }
          delete data.links[k];
        }
      }
      if (data.byCodexId[cid]?.antigravityConvId && data.byCodexId[cid].antigravityConvId !== aid) {
        const oldAid = String(data.byCodexId[cid].antigravityConvId);
        if (!displacedAgyConvIds.includes(oldAid)) displacedAgyConvIds.push(oldAid);
      }
      for (const [otherCid, info] of Object.entries(data.byCodexId)) {
        if (otherCid !== cid && info?.antigravityConvId === aid) {
          delete info.antigravityConvId;
          delete info.pairId;
          if (!displacedCodexIds.includes(otherCid)) displacedCodexIds.push(otherCid);
        }
      }
      if (!assignedPairId) {
        assignedPairId = existing?.pairId || findSmallestAvailablePairId(data);
      }
      const nextLink = {
        ...(existing || {}),
        pairId: assignedPairId,
        agyConvId: aid,
        codexId: cid,
        ...(Number.isFinite(syncedMessageCount) ? { syncedMessageCount } : {}),
        ...(lastMsgHash ? { lastMsgHash } : {}),
        syncedAtMs: Number.isFinite(syncedMessageCount) ? now : existing?.syncedAtMs || now,
        ...(Number.isFinite(lastCheckedAtMs) ? { lastCheckedAtMs } : {}),
        updatedAt: new Date(now).toISOString(),
      };
      if (normMins !== undefined) {
        if (normMins === null) delete nextLink.autoSyncMinutes;
        else nextLink.autoSyncMinutes = normMins;
      }
      data.links[linkKey] = nextLink;
      const linkEntries = Object.entries(data.links);
      if (linkEntries.length > 400) {
        linkEntries.sort((a, b) => String(b[1]?.updatedAt || '').localeCompare(String(a[1]?.updatedAt || '')));
        data.links = Object.fromEntries(linkEntries.slice(0, 400));
      }
    } else if (!assignedPairId) {
      assignedPairId = data.byCodexId[cid]?.pairId || findSmallestAvailablePairId(data);
    }
    const prevEntry = data.byCodexId[cid] || {};
    const nextUnlinked = Array.isArray(prevEntry.unlinkedConvIds)
      ? prevEntry.unlinkedConvIds.filter((x) => x !== aid)
      : undefined;
    data.byCodexId[cid] = {
      ...prevEntry,
      pairId: assignedPairId,
      ...(aid ? { antigravityConvId: aid } : {}),
      ...(nextUnlinked && nextUnlinked.length > 0 ? { unlinkedConvIds: nextUnlinked } : {}),
      ...(Number.isFinite(syncedMessageCount) ? { syncedMessageCount, syncedAtMs: now } : {}),
      ...(lastMsgHash ? { lastMsgHash } : {}),
      ...(Number.isFinite(lastCheckedAtMs) ? { lastCheckedAtMs } : {}),
      updatedAt: new Date(now).toISOString(),
    };
    if (nextUnlinked && nextUnlinked.length === 0) delete data.byCodexId[cid].unlinkedConvIds;
    data.nextPairId = findSmallestAvailablePairId(data);
    atomicWriteJson(getCodexMigrationsFilePath(), data);
    return {
      pairId: assignedPairId,
      agyConvId: aid,
      codexId: cid,
      displacedCodexIds,
      displacedAgyConvIds,
      autoSyncMinutes: aid ? (data.links[`${aid}::${cid}`]?.autoSyncMinutes ?? null) : null,
    };
  } catch {
    return null;
  }
}

/**
 * Strip any `[Codex #N]` / `[Codex]` prefix from an Antigravity title and optionally
 * apply the canonical `[Codex #<pairId>] <title>` prefix.
 */
export function formatAntigravityPairTitle(rawTitle = '', pairId = null) {
  const base = String(rawTitle || '')
    .replace(/^(?:\[Codex(?:\s*#\d+)?\]\s*)+/i, '')
    .trim();
  const clean = base || 'Untitled';
  const num = Number(pairId);
  if (Number.isFinite(num) && num > 0) {
    return `[Codex #${Math.floor(num)}] ${clean}`;
  }
  return clean;
}

async function getAntigravityConversationTitle(conversationId = '') {
  const cid = String(conversationId || '').trim();
  if (!cid) return '';
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS || '';
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN || '';
  if (lsAddr && csrf) {
    try {
      const res = await fetch(`http://${lsAddr}/product.v1.ConversationService/GetConversation`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': csrf,
        },
        body: JSON.stringify({ conversationId: cid }),
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const j = await res.json();
        const t = String(j?.annotations?.title || j?.state?.summary || '').trim();
        if (t) return t;
      }
    } catch {}
  }
  const rows = await listRecentAntigravityConversations({ limit: 5, ensureConvId: cid }).catch(() => []);
  const hit = rows.find((r) => r.conversationId === cid);
  return hit?.title || '';
}

function queuePendingAntigravityRename({ conversationId, pairId, fallbackTitle = '' }) {
  const cid = String(conversationId || '').trim();
  if (!cid) return;
  try {
    const data = loadCodexMigrationWatermarks();
    const list = Array.isArray(data.pendingAgyRenames) ? data.pendingAgyRenames : [];
    const filtered = list.filter((item) => item && item.conversationId !== cid);
    filtered.push({
      conversationId: cid,
      pairId: Number.isFinite(Number(pairId)) && Number(pairId) > 0 ? Math.floor(Number(pairId)) : null,
      fallbackTitle: String(fallbackTitle || '').slice(0, 80),
      tsMs: Date.now(),
    });
    data.pendingAgyRenames = filtered.slice(-40);
    atomicWriteJson(getCodexMigrationsFilePath(), data);
  } catch {}
}

/**
 * Rename an Antigravity conversation via official `ConversationService/UpdateConversation`.
 * If `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN` are unavailable in the caller's process
 * (e.g., an MCP server), queues the rename to be flushed automatically by Sidecar or Hook.
 */
export async function renameAntigravityConversation({ conversationId = '', pairId = null, fallbackTitle = '' } = {}) {
  const cid = String(conversationId || '').trim();
  if (!cid) return { ok: false, skipped: true };
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS || '';
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN || '';
  if (!lsAddr || !csrf) {
    queuePendingAntigravityRename({ conversationId: cid, pairId, fallbackTitle });
    return { ok: false, queued: true };
  }
  try {
    const curTitle = (await getAntigravityConversationTitle(cid)) || fallbackTitle || cid.slice(0, 8);
    const nextTitle = formatAntigravityPairTitle(curTitle, pairId);
    if (nextTitle === curTitle) return { ok: true, unchanged: true, title: nextTitle };
    const res = await fetch(`http://${lsAddr}/product.v1.ConversationService/UpdateConversation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify({
        conversationId: cid,
        annotations: { title: nextTitle },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return { ok: false, status: res.status };
    }
    return { ok: true, title: nextTitle };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

export async function flushPendingAntigravityRenames() {
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS || '';
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN || '';
  if (!lsAddr || !csrf) return { flushed: 0 };
  try {
    const data = loadCodexMigrationWatermarks();
    const pending = Array.isArray(data.pendingAgyRenames) ? data.pendingAgyRenames : [];
    if (pending.length === 0) return { flushed: 0 };
    const remaining = [];
    let flushed = 0;
    for (const item of pending) {
      if (!item?.conversationId) continue;
      const r = await renameAntigravityConversation(item);
      if (r.ok) flushed++;
      else if (Date.now() - Number(item.tsMs || 0) < 24 * 3600_000) remaining.push(item);
    }
    data.pendingAgyRenames = remaining;
    atomicWriteJson(getCodexMigrationsFilePath(), data);
    return { flushed, remaining: remaining.length };
  } catch {
    return { flushed: 0 };
  }
}

export function removeCodexPairLink({ agyConvId = '', codexId = '' } = {}) {
  const cid = String(codexId || '').trim().toLowerCase();
  const aid = String(agyConvId || '').trim();
  if (!cid || !aid) return false;
  try {
    const data = loadCodexMigrationWatermarks();
    const linkKey = `${aid}::${cid}`;
    let changed = false;
    if (data.links[linkKey]) {
      delete data.links[linkKey];
      changed = true;
    }
    const entry = data.byCodexId[cid] && typeof data.byCodexId[cid] === 'object' ? data.byCodexId[cid] : {};
    if (entry.antigravityConvId === aid) {
      delete entry.antigravityConvId;
      changed = true;
    }
    const hasOtherActiveLink = Object.values(data.links || {}).some(
      (l) => String(l?.codexId || '').toLowerCase() === cid
    );
    if (!hasOtherActiveLink && !entry.antigravityConvId && entry.pairId !== undefined) {
      delete entry.pairId;
      changed = true;
    }
    const unlinked = Array.isArray(entry.unlinkedConvIds) ? [...entry.unlinkedConvIds] : [];
    if (!unlinked.includes(aid)) {
      unlinked.push(aid);
      entry.unlinkedConvIds = unlinked.slice(-20);
      changed = true;
    }
    if (changed) {
      data.byCodexId[cid] = entry;
      data.nextPairId = findSmallestAvailablePairId(data);
      atomicWriteJson(getCodexMigrationsFilePath(), data);
    }
    return changed;
  } catch {
    return false;
  }
}

/**
 * Ultra-fast (~1-2ms) recent Antigravity main conversations lookup from SQLite metadata.
 * Avoids scanning 1,200+ brain directories or parsing multi-MB transcripts just to populate a picker.
 */
export async function getAntigravityConversationWorkspace(conversationId = '') {
  const cid = String(conversationId || '').trim();
  if (!cid) return '';
  const DatabaseSync = await getNodeSqliteSync();
  if (!DatabaseSync) return '';
  for (const dir of findAntigravityAppDirs()) {
    const dbPath = join(dir, 'conversation_summaries.db');
    if (!existsSync(dbPath)) continue;
    let db = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const row = db
        .prepare('SELECT workspace_uris FROM conversation_summaries WHERE conversation_id = ?')
        .get(cid);
      const ws = parsePrimaryWorkspace(row?.workspace_uris);
      if (ws?.path) return ws.path;
    } catch {
      // Ignore read errors and continue
    } finally {
      try {
        db?.close();
      } catch {}
    }
  }
  return '';
}

export async function listRecentAntigravityConversations({ limit = 15, ensureConvId = '' } = {}) {
  const appDirs = findAntigravityAppDirs();
  const DatabaseSync = await getNodeSqliteSync();
  const rows = [];
  const ensureId = String(ensureConvId || '').trim();
  let ensuredRow = null;
  if (DatabaseSync) {
    for (const dir of appDirs) {
      const dbPath = join(dir, 'conversation_summaries.db');
      if (!existsSync(dbPath)) continue;
      let db = null;
      try {
        db = new DatabaseSync(dbPath, { readOnly: true });
        const q = db
          .prepare(
            `SELECT conversation_id, title, preview, parent_conversation_id, agent_name, last_modified_time
             FROM conversation_summaries
             WHERE (parent_conversation_id IS NULL OR parent_conversation_id = '')
             ORDER BY last_modified_time DESC
             LIMIT ?`
          )
          .all(Math.max(limit * 3, 40));
        for (const r of q) {
          if (!r?.conversation_id) continue;
          const title = String(r.title || '').trim() || String(r.preview || '').replace(/\s+/g, ' ').trim().slice(0, 60) || r.conversation_id.slice(0, 8);
          if (/^Subagent\s*\(/i.test(title)) continue;
          rows.push({
            conversationId: r.conversation_id,
            title,
            lastModified: String(r.last_modified_time || ''),
          });
        }
        if (ensureId && !ensuredRow && !rows.some((x) => x.conversationId === ensureId)) {
          const hit = db
            .prepare('SELECT conversation_id, title, preview FROM conversation_summaries WHERE conversation_id = ?')
            .get(ensureId);
          if (hit?.conversation_id) {
            const title = String(hit.title || '').trim() || String(hit.preview || '').replace(/\s+/g, ' ').trim().slice(0, 60) || ensureId.slice(0, 8);
            ensuredRow = { conversationId: hit.conversation_id, title };
          }
        }
      } catch {
      } finally {
        try { db?.close(); } catch {}
      }
    }
  }
  rows.sort((a, b) => b.lastModified.localeCompare(a.lastModified));
  const out = rows.slice(0, limit).map(({ conversationId, title }) => ({ conversationId, title }));
  if (ensureId && !out.some((x) => x.conversationId === ensureId)) {
    out.unshift(ensuredRow || { conversationId: ensureId, title: `当前对话 (${ensureId.slice(0, 8)})` });
  }
  return out;
}

export function listCodexLinksForConversation(agyConvId = '', codexSessions = []) {
  const aid = String(agyConvId || '').trim();
  if (!aid) return [];
  const data = loadCodexMigrationWatermarks();
  const byRawId = new Map((codexSessions || []).map((s) => [String(s.rawId || '').toLowerCase(), s]));
  const out = [];
  const seen = new Set();
  for (const link of Object.values(data.links || {})) {
    if (!link || link.agyConvId !== aid || !link.codexId) continue;
    const cid = String(link.codexId).toLowerCase();
    seen.add(cid);
    const s = byRawId.get(cid);
    out.push({
      pairId: link.pairId || null,
      agyConvId: aid,
      codexId: s?.rawId || cid,
      title: s?.title || cid.slice(0, 12),
      workspaceName: s?.workspaceName || '',
      workspacePath: s?.workspacePath || '',
      syncedMessageCount: Number.isFinite(link.syncedMessageCount) ? link.syncedMessageCount : null,
      autoSyncMinutes: Number.isFinite(link.autoSyncMinutes) ? link.autoSyncMinutes : null,
      lastCheckedAtMs: link.lastCheckedAtMs || link.syncedAtMs || 0,
      updatedAt: link.updatedAt || '',
    });
  }
  for (const [cidRaw, info] of Object.entries(data.byCodexId || {})) {
    const cid = cidRaw.toLowerCase();
    if (!info || info.antigravityConvId !== aid || seen.has(cid)) continue;
    seen.add(cid);
    const s = byRawId.get(cid);
    out.push({
      pairId: info.pairId || null,
      agyConvId: aid,
      codexId: s?.rawId || cid,
      title: s?.title || cid.slice(0, 12),
      workspaceName: s?.workspaceName || '',
      workspacePath: s?.workspacePath || '',
      syncedMessageCount: Number.isFinite(info.syncedMessageCount) ? info.syncedMessageCount : null,
      autoSyncMinutes: null,
      lastCheckedAtMs: info.lastCheckedAtMs || info.syncedAtMs || 0,
      updatedAt: info.updatedAt || '',
    });
  }
  // Fallback for legacy pre-v2.2 migrated conversations (matched via Antigravity title/tags)
  for (const s of codexSessions || []) {
    if (!s || s.migratedConvId !== aid) continue;
    const cid = String(s.rawId || '').toLowerCase();
    if (!cid || seen.has(cid)) continue;
    seen.add(cid);
    out.push({
      pairId: s.pairId || null,
      agyConvId: aid,
      codexId: s.rawId,
      title: s.title || cid.slice(0, 12),
      workspaceName: s.workspaceName || '',
      workspacePath: s.workspacePath || '',
      syncedMessageCount: null,
      autoSyncMinutes: null,
      lastCheckedAtMs: 0,
      updatedAt: s.updatedAt || '',
      legacyMigrated: true,
    });
  }
  return out.sort((a, b) => (a.pairId || 9999) - (b.pairId || 9999)).slice(0, 1);
}

/**
 * List ALL active Antigravity ↔ Codex pairings and migrated links across all conversations
 * for the global pairings section inside the Manage Links view.
 */
export function listAllCodexLinks(codexSessions = [], agyConversations = []) {
  const data = loadCodexMigrationWatermarks();
  const byRawId = new Map((codexSessions || []).map((s) => [String(s.rawId || '').toLowerCase(), s]));
  const agyTitleById = new Map(
    (agyConversations || []).map((c) => [String(c.conversationId || ''), c.title || ''])
  );
  const out = [];
  const seen = new Set(); // `${agyConvId}::${cid}`

  const pushEntry = ({
    agyConvId,
    codexId,
    pairId,
    autoSyncMinutes,
    syncedMessageCount,
    lastCheckedAtMs,
    updatedAt,
    kind,
  }) => {
    const aid = String(agyConvId || '').trim();
    const cid = String(codexId || '').toLowerCase().trim();
    if (!aid || !cid) return;
    const key = `${aid}::${cid}`;
    if (seen.has(key)) return;
    seen.add(key);
    const s = byRawId.get(cid);
    out.push({
      pairId: pairId || s?.pairId || null,
      agyConvId: aid,
      agyTitle: agyTitleById.get(aid) || aid.slice(0, 8),
      codexId: s?.rawId || cid,
      title: s?.title || cid.slice(0, 12),
      workspaceName: s?.workspaceName || '',
      workspacePath: s?.workspacePath || '',
      autoSyncMinutes: Number.isFinite(autoSyncMinutes) ? autoSyncMinutes : null,
      syncedMessageCount: Number.isFinite(syncedMessageCount) ? syncedMessageCount : null,
      lastCheckedAtMs: lastCheckedAtMs || 0,
      updatedAt: updatedAt || s?.updatedAt || '',
      kind: kind || 'linked',
    });
  };

  for (const link of Object.values(data.links || {})) {
    if (!link?.agyConvId || !link?.codexId) continue;
    pushEntry({
      agyConvId: link.agyConvId,
      codexId: link.codexId,
      pairId: link.pairId,
      autoSyncMinutes: link.autoSyncMinutes,
      syncedMessageCount: link.syncedMessageCount,
      lastCheckedAtMs: link.lastCheckedAtMs || link.syncedAtMs || 0,
      updatedAt: link.updatedAt || '',
      kind: data.byCodexId?.[String(link.codexId).toLowerCase()]?.antigravityConvId === link.agyConvId ? 'migrated' : 'linked',
    });
  }
  for (const [cidRaw, info] of Object.entries(data.byCodexId || {})) {
    if (!info?.antigravityConvId) continue;
    pushEntry({
      agyConvId: info.antigravityConvId,
      codexId: cidRaw,
      pairId: info.pairId,
      autoSyncMinutes: null,
      syncedMessageCount: info.syncedMessageCount,
      lastCheckedAtMs: info.lastCheckedAtMs || info.syncedAtMs || 0,
      updatedAt: info.updatedAt || '',
      kind: 'migrated',
    });
  }
  for (const s of codexSessions || []) {
    if (!s?.migratedConvId || !s?.rawId) continue;
    pushEntry({
      agyConvId: s.migratedConvId,
      codexId: s.rawId,
      pairId: s.pairId,
      autoSyncMinutes: null,
      syncedMessageCount: null,
      lastCheckedAtMs: 0,
      updatedAt: s.updatedAt || '',
      kind: 'migrated',
    });
  }

  return out.sort((a, b) => (b.lastCheckedAtMs || 0) - (a.lastCheckedAtMs || 0) || (a.pairId || 9999) - (b.pairId || 9999));
}

/**
 * Pull-Delta incremental sync: extract only new Codex messages added since the last
 * migration/sync watermark so an already-migrated Antigravity chat can stay in sync
 * without re-sending the entire history. Supports N:M independent watermarks via agyConvId.
 */
export async function getCodexSessionDelta(
  target = '1',
  { agyConvId = '', sinceMessageCount = null, lang = null, updateWatermark = true } = {}
) {
  const resolvedLang = resolveLang(lang);
  const detail = await readCodexSessionDetail(target);
  if (!detail) {
    return { found: false, hasDelta: false, error: `Codex session not found: ${target}` };
  }
  const idKey = detail.meta.rawId.toLowerCase();
  const aid = String(agyConvId || '').trim();
  const wmAll = loadCodexMigrationWatermarks();
  const linkRec = aid ? wmAll.links[`${aid}::${idKey}`] || null : null;
  const wm = linkRec || wmAll.byCodexId[idKey] || null;
  const pairId = wm?.pairId || null;
  const fullMessages = Array.isArray(detail.fullMessages) ? detail.fullMessages : [];
  const totalMessages = fullMessages.length;
  let baseCount;
  if (Number.isFinite(sinceMessageCount) && sinceMessageCount >= 0) {
    baseCount = Math.min(totalMessages, Math.floor(sinceMessageCount));
  } else if (wm?.lastMsgHash) {
    // Anchor-based watermark: match exact last synced message hash backwards (immune to dedup/index drift)
    let matchedIdx = -1;
    for (let i = totalMessages - 1; i >= 0; i--) {
      if (computeCodexMessageHash(fullMessages[i]) === wm.lastMsgHash) {
        matchedIdx = i;
        break;
      }
    }
    if (matchedIdx >= 0) {
      baseCount = matchedIdx + 1;
    } else if (Number.isFinite(wm.syncedMessageCount)) {
      baseCount = Math.min(totalMessages, Math.max(0, wm.syncedMessageCount));
    } else {
      baseCount = Math.max(0, totalMessages - 4);
    }
  } else if (wm && Number.isFinite(wm.syncedMessageCount)) {
    baseCount = Math.min(totalMessages, Math.max(0, wm.syncedMessageCount));
  } else {
    baseCount = Math.max(0, totalMessages - 4); // If never watermarked, default to latest 4 messages
  }

  const deltaMessages = fullMessages.slice(baseCount);
  const hasDelta = deltaMessages.length > 0;
  const zh = resolvedLang !== 'en';
  const pairTag = pairId ? ` #${pairId}` : '';

  const lines = [];
  if (hasDelta) {
    if (zh) {
      lines.push(`## ↻ Codex${pairTag} 增量同步（\`${detail.meta.rawId.slice(0, 8)}\` · 新增 ${deltaMessages.length} 条消息）`);
      lines.push(`- **原标题**：${detail.meta.title}`);
      lines.push(`- **进度范围**：第 #${baseCount + 1} – #${totalMessages} 条（共 ${totalMessages} 条）`);
      if (detail.modifiedFiles?.length > 0) {
        lines.push(`- **最新文件清单**：${detail.modifiedFiles.slice(-12).map((f) => `\`[${f.kind}] ${f.path}\``).join(' · ')}`);
      }
      lines.push('');
      deltaMessages.forEach((m, idx) => {
        const roleLabel = m.role === 'user' ? '用户' : 'Codex';
        lines.push(`### #${baseCount + idx + 1} · ${roleLabel}`);
        lines.push(m.text);
        lines.push('');
      });
    } else {
      lines.push(`## ↻ Codex${pairTag} Incremental Sync (\`${detail.meta.rawId.slice(0, 8)}\` · ${deltaMessages.length} new messages)`);
      lines.push(`- **Title**: ${detail.meta.title}`);
      lines.push(`- **Range**: Messages #${baseCount + 1}–#${totalMessages} (of ${totalMessages})`);
      if (detail.modifiedFiles?.length > 0) {
        lines.push(`- **Latest Modified Files**: ${detail.modifiedFiles.slice(-12).map((f) => `\`[${f.kind}] ${f.path}\``).join(' · ')}`);
      }
      lines.push('');
      deltaMessages.forEach((m, idx) => {
        const roleLabel = m.role === 'user' ? 'User' : 'Codex';
        lines.push(`### #${baseCount + idx + 1} · ${roleLabel}`);
        lines.push(m.text);
        lines.push('');
      });
    }
    if (updateWatermark) {
      ensureCodexPairLink({
        agyConvId: aid || wm?.antigravityConvId || '',
        codexId: detail.meta.rawId,
        pairId,
        syncedMessageCount: totalMessages,
        lastMsgHash: totalMessages > 0 ? computeCodexMessageHash(fullMessages[totalMessages - 1]) : null,
      });
    }
  }

  return {
    found: true,
    hasDelta,
    pairId,
    rawId: detail.meta.rawId,
    title: detail.meta.title,
    workspacePath: detail.meta.workspacePath,
    previousMessageCount: baseCount,
    totalMessages,
    newMessageCount: deltaMessages.length,
    hadWatermark: Boolean(wm),
    deltaPrompt: hasDelta
      ? lines.join('\n')
      : zh
        ? `Codex${pairTag} 会话 \`${detail.meta.rawId.slice(0, 8)}\` 自上次同步（共 ${totalMessages} 条消息）以来没有新增对话。`
        : `No new messages in Codex${pairTag} session \`${detail.meta.rawId.slice(0, 8)}\` since the last sync (${totalMessages} total).`,
  };
}

export function touchCodexSyncCheckedAt(codexId, tsMs = Date.now(), agyConvId = '') {
  if (agyConvId) {
    ensureCodexPairLink({ agyConvId, codexId, lastCheckedAtMs: tsMs });
  } else {
    saveCodexMigrationWatermark(codexId, { lastCheckedAtMs: tsMs });
  }
}

export function renderCodexMigrationReport(res, langOpt = null) {
  const lang = resolveLang(langOpt);
  if (res.message && res.created.length === 0 && res.skipped.length === 0 && res.errors.length === 0) {
    return res.message;
  }
  const lines = [];
  if (lang === 'en') {
    lines.push(`# Codex → Antigravity Migration ${res.dryRun ? '(Dry Run)' : 'Summary'}`);
    lines.push(
      `Created: **${res.created.length}** · Skipped (already migrated): **${res.skipped.length}** · Errors: **${res.errors.length}**`
    );
    if (res.created.length > 0) {
      lines.push('');
      lines.push('## Migrated Conversations (Warm-Up Sent — Context Only, No Work Started)');
      for (const c of res.created) {
        const link = c.antigravityConvId ? `[${c.title}](conversation://${c.antigravityConvId})` : c.title;
        const ws = c.matchedProjectName
          ? `Project \`${c.matchedProjectName}\``
          : `Workspace \`${c.workspaceName || '(global)'}\` _(no Antigravity project matched)_`;
        lines.push(`- ${link} — ${ws}`);
      }
    }
    if (res.skipped.length > 0) {
      lines.push('');
      lines.push('## Already Migrated (Skipped)');
      for (const s of res.skipped) {
        const link = s.antigravityConvId ? `[${s.title}](conversation://${s.antigravityConvId})` : s.title;
        lines.push(`- ${link}`);
      }
    }
    if (res.errors.length > 0) {
      lines.push('');
      lines.push('## Errors');
      for (const e of res.errors) lines.push(`- \`${e.rawId || '-'}\`: ${e.error}`);
    }
  } else {
    lines.push(`# Codex → Antigravity 一键迁移${res.dryRun ? '（演练预览）' : '结果'}`);
    lines.push(
      `已创建：**${res.created.length}** 条 · 已去重跳过：**${res.skipped.length}** 条 · 失败：**${res.errors.length}** 条`
    );
    if (res.created.length > 0) {
      lines.push('');
      lines.push('## 已接手会话（已发送“仅熟悉背景、暂不干活”预热消息）');
      for (const c of res.created) {
        const link = c.antigravityConvId ? `[${c.title}](conversation://${c.antigravityConvId})` : c.title;
        const ws = c.matchedProjectName
          ? `已关联工作区 \`${c.matchedProjectName}\``
          : `目录 \`${c.workspaceName || '全局'}\` _（未匹配到已有 Antigravity 项目）_`;
        lines.push(`- ${link} — ${ws}`);
      }
    }
    if (res.skipped.length > 0) {
      lines.push('');
      lines.push('## 已迁移过的会话（自动去重跳过）');
      for (const s of res.skipped) {
        const link = s.antigravityConvId ? `[${s.title}](conversation://${s.antigravityConvId})` : s.title;
        lines.push(`- ${link}`);
      }
    }
    if (res.errors.length > 0) {
      lines.push('');
      lines.push('## 失败明细');
      for (const e of res.errors) lines.push(`- \`${e.rawId || '-'}\`：${e.error}`);
    }
  }
  return lines.join('\n');
}

export function renderContextMarkdown(ctx, langOpt = null) {
  const lang = resolveLang(langOpt);
  if (!ctx || !ctx.found) {
    return (
      ctx?.error ||
      (lang === 'en' ? 'No conversation transcript found.' : '未找到可分析的对话上下文日志。')
    );
  }
  const c = ctx.context;
  const pct = (c.usedRatio * 100).toFixed(1);
  const lines = [];
  if (lang === 'en') {
    lines.push(`# Context Window Analysis: ${ctx.title}`);
    lines.push(
      `Model: \`${ctx.modelDisplayName}\` · Session: \`${ctx.conversationId.slice(0, 8)}\`${ctx.workspaceName ? ` · Project: \`${ctx.workspaceName}\`` : ''}`
    );
    lines.push('');
    lines.push('## Context Usage');
    lines.push(
      `- **Used**: **${fmtNum(c.currentTokens)}** (${fmtShort(c.currentTokens)}) / Auto-compact **${fmtShort(c.compactAt)}** (**${pct}%**, native window ${fmtShort(c.apiWindow)})`
    );
    lines.push(
      `- **Remaining before compaction**: **${fmtShort(c.remainingToCompact)}** (${fmtShort(c.remainingToApiWindow)} to native limit)`
    );
    lines.push(
      `- **Latest cache hit**: ${fmtPct(c.latestCacheHitRate)} · **Compactions**: ${c.compactionCount} · **Peak**: ${fmtShort(c.peakContextTokens)}`
    );
    lines.push('');
    lines.push('## 10-Category Breakdown');
    lines.push('| Category | Tokens | % of Context | % of Limit |');
    lines.push('| :--- | ---: | ---: | ---: |');
    for (const b of ctx.breakdown) {
      if (b.tokens <= 0 && b.key !== 'user_rules') continue;
      const lbl = CAT_LABELS_EN[b.key] || b.label;
      const est = b.estimated ? ' _(est.)_' : '';
      lines.push(
        `| ${lbl}${est} | ${fmtNum(b.tokens)} (${fmtShort(b.tokens)}) | ${fmtPct(b.shareOfContext)} | ${fmtPct(b.shareOfLimit)} |`
      );
    }
    if (ctx.activeToolBreakdown.length > 0) {
      lines.push('');
      lines.push('## Top Active Tool Results');
      for (const t of ctx.activeToolBreakdown.slice(0, 5)) {
        lines.push(
          `- \`${t.name}\`: ${fmtShort(t.tokens)} tokens (${t.count} calls, ${fmtPct(t.shareOfContext)} of context)`
        );
      }
    }
    if (Array.isArray(ctx.topContextSpikes) && ctx.topContextSpikes.length > 0) {
      lines.push('');
      lines.push('## Top Single-Step Context Spikes');
      for (const sp of ctx.topContextSpikes.slice(0, 3)) {
        lines.push(`- Step \`#${sp.stepIndex}\` \`${sp.label}\`: **+${fmtShort(sp.deltaTokens)}** (→ ${fmtShort(sp.contextTokens)})`);
      }
    }
    const ac = ctx.anomalyCounts;
    const totalAnom = ac.cache_drop + ac.idle_ttl_miss + ac.model_switch + ac.compaction + ac.error;
    if (totalAnom > 0) {
      lines.push('');
      lines.push('## Session Diagnostics');
      lines.push(
        `Cache drops **${ac.cache_drop}** · Idle TTL misses **${ac.idle_ttl_miss}** · Model switches **${ac.model_switch}** · Compactions **${ac.compaction}** · Errors **${ac.error}**`
      );
    }
    return lines.join('\n');
  }

  lines.push(`# 对话上下文窗口分析：${ctx.title}`);
  lines.push(
    `模型：\`${ctx.modelDisplayName}\` · 会话 ID：\`${ctx.conversationId.slice(0, 8)}\`${ctx.workspaceName ? ` · 项目：\`${ctx.workspaceName}\`` : ''}`
  );
  lines.push('');
  lines.push('## 上下文水位');
  lines.push(
    `- **当前已用**：**${fmtNum(c.currentTokens)}** (${fmtShort(c.currentTokens)}) / 自动压缩线 **${fmtShort(c.compactAt)}**（**${pct}%**，模型原生窗口 ${fmtShort(c.apiWindow)}）`
  );
  lines.push(
    `- **距自动压缩还剩**：**${fmtShort(c.remainingToCompact)}**（距原生上限还剩 ${fmtShort(c.remainingToApiWindow)}）`
  );
  lines.push(
    `- **最新一轮缓存命中**：${fmtPct(c.latestCacheHitRate)} · **已压缩**：${c.compactionCount} 次 · **历史峰值**：${fmtShort(c.peakContextTokens)}`
  );
  lines.push('');
  lines.push('## 上下文构成占比（静态基线 + 当前活跃窗口）');
  lines.push('| 分类 | Token 数 | 占当前上下文 | 占压缩线 | 备注 |');
  lines.push('| :--- | ---: | ---: | ---: | :--- |');
  for (const b of ctx.breakdown) {
    if (b.tokens <= 0 && b.key !== 'user_rules') continue;
    const estTag = b.estimated ? ' _(估算)_' : '';
    lines.push(
      `| ${b.label}${estTag} | ${fmtNum(b.tokens)} (${fmtShort(b.tokens)}) | ${fmtPct(b.shareOfContext)} | ${fmtPct(b.shareOfLimit)} | ${b.detail || '—'} |`
    );
  }
  lines.push('');
  if (ctx.activeToolBreakdown.length > 0) {
    lines.push('## 当前窗口最占上下文的工具返回值');
    for (const t of ctx.activeToolBreakdown.slice(0, 5)) {
      lines.push(`- \`${t.name}\`：${fmtShort(t.tokens)} tokens（${t.count} 次返回，占当前上下文 ${fmtPct(t.shareOfContext)}）`);
    }
    lines.push('');
  }
  if (Array.isArray(ctx.topContextSpikes) && ctx.topContextSpikes.length > 0) {
    lines.push('## 单步上下文膨胀元凶 Top');
    for (const sp of ctx.topContextSpikes.slice(0, 3)) {
      lines.push(`- 第 \`#${sp.stepIndex}\` 步 \`${sp.label}\`：**+${fmtShort(sp.deltaTokens)}**（总上下文升至 ${fmtShort(sp.contextTokens)}）`);
    }
    lines.push('');
  }
  const ac = ctx.anomalyCounts;
  const totalAnom = ac.cache_drop + ac.idle_ttl_miss + ac.model_switch + ac.compaction + ac.error;
  if (totalAnom > 0) {
    lines.push('## 会话诊断异常摘要');
    lines.push(
      `缓存骤降 **${ac.cache_drop}** 次 · 静默超时 **${ac.idle_ttl_miss}** 次 · 切模型 **${ac.model_switch}** 次 · 上下文压缩 **${ac.compaction}** 次 · 报错 **${ac.error}** 次`
    );
  }
  return lines.join('\n');
}

const CAT_ICONS = {
  tool_results: '🔵',
  assistant: '🟢',
  system_tools: '🟣',
  checkpoint: '🟠',
  skills: '🔮',
  user_input: '🩵',
  mcp_catalog: '🩷',
  system_subagent: '🟧',
  user_rules: '🟩',
  errors: '🔴',
};

export function renderInstantContextCard(ctx, langOpt = null) {
  const lang = resolveLang(langOpt);
  if (!ctx || !ctx.found) {
    const emptyMsg =
      lang === 'en'
        ? 'No model calls recorded in this conversation yet (send a message first).'
        : ctx?.error || '当前会话尚无模型调用记录（发送第一条消息后再试）。';
    return `> **Context Monitor** · ${emptyMsg}`;
  }
  const c = ctx.context;
  const pct = (c.usedRatio * 100).toFixed(1);
  const barLen = 20;
  const filled = Math.max(0, Math.min(barLen, Math.round(c.usedRatio * barLen)));
  const bar = '█'.repeat(filled) + '░'.repeat(barLen - filled);
  const statusIcon = c.usedRatio >= 0.85 ? '🔴' : c.usedRatio >= 0.7 ? '🟠' : '🟢';

  const lines = [];
  if (lang === 'en') {
    lines.push(
      `### ${statusIcon} Context Window · \`${ctx.modelDisplayName}\` (\`${ctx.conversationId.slice(0, 8)}\`${ctx.workspaceName ? ` · 📁 ${ctx.workspaceName}` : ''})`
    );
    lines.push('');
    lines.push(
      `\`${bar}\` **${fmtShort(c.currentTokens)}** / ${fmtShort(c.effectiveLimit)} (**${pct}%**) · **${fmtShort(c.remainingToCompact)}** left before auto-compact`
    );
    lines.push(
      `Native window \`${fmtShort(c.apiWindow)}\` · Latest cache hit **${fmtPct(c.latestCacheHitRate)}** · Compactions **${c.compactionCount}** · Peak \`${fmtShort(c.peakContextTokens)}\``
    );
    lines.push('');
    lines.push('| Category | Tokens | % Context | % Limit |');
    lines.push('| :--- | ---: | ---: | ---: |');
    for (const b of ctx.breakdown) {
      if (b.tokens <= 0 && b.key !== 'user_rules') continue;
      const icon = CAT_ICONS[b.key] || '▫️';
      const lbl = CAT_LABELS_EN[b.key] || b.label;
      const est = b.estimated ? ' _(est.)_' : '';
      lines.push(
        `| ${icon} ${lbl}${est} | **${fmtShort(b.tokens)}** | ${fmtPct(b.shareOfContext)} | ${fmtPct(b.shareOfLimit)} |`
      );
    }
    if (ctx.activeToolBreakdown.length > 0) {
      const topStr = ctx.activeToolBreakdown
        .slice(0, 5)
        .map((t) => `\`${t.name}\` ${fmtShort(t.tokens)} (${fmtPct(t.shareOfContext)})`)
        .join(' · ');
      lines.push('');
      lines.push(`**Top Tool Results**: ${topStr}`);
    }
    const bigSpikesEn = (ctx.topContextSpikes || []).filter((sp) => sp.deltaTokens >= 6000).slice(0, 2);
    if (bigSpikesEn.length > 0) {
      const spStr = bigSpikesEn.map((sp) => `\`#${sp.stepIndex} ${sp.label}\` **+${fmtShort(sp.deltaTokens)}**`).join(' · ');
      lines.push(`**Top Spikes**: ${spStr}`);
    }
    const ac = ctx.anomalyCounts;
    const totalAnom = ac.cache_drop + ac.idle_ttl_miss + ac.model_switch + ac.compaction + ac.error;
    if (totalAnom > 0) {
      const parts = [];
      if (ac.cache_drop) parts.push(`🔴 Cache drops **${ac.cache_drop}**`);
      if (ac.idle_ttl_miss) parts.push(`🟠 Idle TTL misses **${ac.idle_ttl_miss}**`);
      if (ac.model_switch) parts.push(`🟣 Model switches **${ac.model_switch}**`);
      if (ac.compaction) parts.push(`🟡 Compactions **${ac.compaction}**`);
      if (ac.error) parts.push(`⚠️ Errors **${ac.error}**`);
      lines.push(`**Diagnostics**: ${parts.join(' · ')}`);
    } else {
      lines.push('**Diagnostics**: ✓ No cache-drop or error anomalies');
    }
    lines.push('');
    lines.push(
      '_⚡ Instant 0-token local hook · Type `/context card` for the interactive SVG chart, or pin `+` → `Context Monitor` in the side panel_'
    );
    return lines.join('\n');
  }

  lines.push(
    `### ${statusIcon} 上下文窗口 · \`${ctx.modelDisplayName}\`（\`${ctx.conversationId.slice(0, 8)}\`${ctx.workspaceName ? ` · 📁 ${ctx.workspaceName}` : ''}）`
  );
  lines.push('');
  lines.push(
    `\`${bar}\` **${fmtShort(c.currentTokens)}** / ${fmtShort(c.effectiveLimit)} (**${pct}%**) · 距自动压缩还剩 **${fmtShort(c.remainingToCompact)}**`
  );
  lines.push(
    `原生窗口 \`${fmtShort(c.apiWindow)}\` · 最新缓存命中 **${fmtPct(c.latestCacheHitRate)}** · 已压缩 **${c.compactionCount}** 次 · 峰值 \`${fmtShort(c.peakContextTokens)}\``
  );
  lines.push('');
  lines.push('| 分类 | Token | 占当前 | 占压缩线 | 说明 |');
  lines.push('| :--- | ---: | ---: | ---: | :--- |');
  for (const b of ctx.breakdown) {
    if (b.tokens <= 0 && b.key !== 'user_rules') continue;
    const icon = CAT_ICONS[b.key] || '▫️';
    const est = b.estimated ? ' _(估算)_' : '';
    lines.push(
      `| ${icon} ${b.label}${est} | **${fmtShort(b.tokens)}** | ${fmtPct(b.shareOfContext)} | ${fmtPct(b.shareOfLimit)} | ${b.detail || '—'} |`
    );
  }
  if (ctx.activeToolBreakdown.length > 0) {
    const topStr = ctx.activeToolBreakdown
      .slice(0, 5)
      .map((t) => `\`${t.name}\` ${fmtShort(t.tokens)} (${fmtPct(t.shareOfContext)})`)
      .join(' · ');
    lines.push('');
    lines.push(`**工具返回 Top**：${topStr}`);
  }
  const bigSpikesZh = (ctx.topContextSpikes || []).filter((sp) => sp.deltaTokens >= 6000).slice(0, 2);
  if (bigSpikesZh.length > 0) {
    const spStr = bigSpikesZh.map((sp) => `\`#${sp.stepIndex} ${sp.label}\` **+${fmtShort(sp.deltaTokens)}**`).join(' · ');
    lines.push(`**单步膨胀 Top**：${spStr}`);
  }
  const ac = ctx.anomalyCounts;
  const totalAnom = ac.cache_drop + ac.idle_ttl_miss + ac.model_switch + ac.compaction + ac.error;
  if (totalAnom > 0) {
    const parts = [];
    if (ac.cache_drop) parts.push(`🔴 缓存骤降 **${ac.cache_drop}**`);
    if (ac.idle_ttl_miss) parts.push(`🟠 静默超时 **${ac.idle_ttl_miss}**`);
    if (ac.model_switch) parts.push(`🟣 切模型 **${ac.model_switch}**`);
    if (ac.compaction) parts.push(`🟡 压缩 **${ac.compaction}**`);
    if (ac.error) parts.push(`⚠️ 报错 **${ac.error}**`);
    lines.push(`**异常诊断**：${parts.join(' · ')}`);
  } else {
    lines.push('**异常诊断**：✓ 无掉缓存或报错异常');
  }
  lines.push('');
  lines.push(
    '_⚡ 本地 0 Token 秒出（未调用模型）· 输入 `/context card` 查看交互折线卡片，或右侧面板 `+` → `Context Monitor` 常驻同屏监控_'
  );
  return lines.join('\n');
}

export async function collectStatusLineData({
  convId = null,
  transcriptPath = null,
  source = null,
} = {}) {
  // Ultra-fast ~3ms path via <1 KB live-status.json validated by 2 O(1) statSync guards
  const fastHit = readLiveStatusFast({ convId, transcriptPath, source });
  if (fastHit) {
    return fastHit;
  }

  reloadPricingOverridesIfNeeded();
  const today = getLocalTodayKey();
  const [yy, mm, dd] = today.split('-').map(Number);
  // Allow 1-minute slack around local midnight
  const todayStartMs = new Date(yy, mm - 1, dd, 0, 0, 0, 0).getTime() - 60_000;
  const sourceFilter = source && typeof source === 'string' ? source.trim().toLowerCase() : null;

  const appDirs = findAntigravityAppDirs();
  const todayBucket = emptyBucket();
  let latestConv = null; // { convId, transcriptPath, mtimeMs }

  // Single-pass scan: ONLY parse files modified today (skips hydrating historical cache & SQLite!)
  for (const appDir of appDirs) {
    const product = basename(appDir);
    const matchesSource = !sourceFilter || product.toLowerCase() === sourceFilter;
    const brainDir = join(appDir, 'brain');
    let convEntries = [];
    try {
      convEntries = readdirSync(brainDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of convEntries) {
      if (!entry.isDirectory()) continue;
      const cid = entry.name;
      const tp = join(brainDir, cid, '.system_generated', 'logs', 'transcript.jsonl');
      let st;
      try {
        st = statSync(tp);
      } catch {
        continue;
      }
      if (!transcriptPath && (!convId || cid === convId || cid.startsWith(convId))) {
        if (!latestConv || st.mtimeMs > latestConv.mtimeMs) {
          latestConv = { convId: cid, transcriptPath: tp, mtimeMs: st.mtimeMs };
        }
      }
      if (!matchesSource || st.mtimeMs < todayStartMs) continue;
      const recs = parseTranscriptFile(tp, cid, product, st);
      for (const r of recs) {
        if (r.date !== today) continue;
        addRecordToBucket(
          todayBucket,
          r,
          estimateCostUsd(r.model, r.inputTokens, r.cacheReadTokens, r.outputTokens)
        );
      }
    }
  }

  for (const item of collectCrossAgentFiles()) {
    if (sourceFilter && item.type !== sourceFilter) continue;
    let st;
    try {
      st = statSync(item.path);
    } catch {
      continue;
    }
    if (st.mtimeMs < todayStartMs) continue;
    const recs =
      item.type === 'claude-code'
        ? parseClaudeCodeFile(item.path, st)
        : parseCodexSessionFile(item.path, st);
    for (const r of recs) {
      if (r.date !== today) continue;
      addRecordToBucket(
        todayBucket,
        r,
        estimateCostUsd(r.model, r.inputTokens, r.cacheReadTokens, r.outputTokens)
      );
    }
  }

  const resolvedConvId = convId || latestConv?.convId || null;
  const resolvedTp = transcriptPath || latestConv?.transcriptPath || null;
  const ctx = await analyzeConversationContext(resolvedConvId, {
    skipRecentList: true,
    transcriptPath: resolvedTp,
  });

  const finalizedToday = finalizeBucket(todayBucket);
  if (!sourceFilter) {
    writeLiveStatusSnapshot({ today, todayTotals: finalizedToday, ctx, force: true });
  }

  return {
    ctx,
    todayStats: {
      today,
      totals: finalizedToday,
    },
  };
}

export function renderStatusLine(ctx, todayStats, options = {}) {
  const style = options.style || 'pill'; // 'pill' | 'bar' | 'compact'
  const color = options.color !== false;
  const lang = resolveLang(options.lang);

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
  const todayTok = fmtShort(t.totalTokens || 0);

  if (!ctx || !ctx.found) {
    const lbl = lang === 'en' ? 'Today' : '今日';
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
  const remShort = fmtShort(c.remainingToCompact);
  const hitStr = `${((c.latestCacheHitRate || 0) * 100).toFixed(0)}%`;

  if (style === 'compact') {
    const leftLbl = lang === 'en' ? 'left' : '剩';
    const hitLbl = lang === 'en' ? 'hit' : '命中';
    return `${sevCol}${BOLD}${pctStr}${RST} ${DIM}(${remShort} ${leftLbl})${RST} · ${CYAN}${hitLbl} ${hitStr}${RST} · ${BOLD}${todayTok}${RST} ${DIM}${todayUsd}${RST}`;
  }
  if (style === 'bar') {
    const todayLbl = lang === 'en' ? 'Today' : '今日';
    const hitLbl = lang === 'en' ? 'Cache' : '缓存';
    return `Ctx [${bar}] ${BOLD}${fmtShort(c.currentTokens)}${RST}/${fmtShort(c.effectiveLimit)} (${sevCol}${pctStr}${RST}) ${DIM}|${RST} ${hitLbl} ${CYAN}${hitStr}${RST} ${DIM}|${RST} ${todayLbl} ${BOLD}${todayTok}${RST} ${DIM}${todayUsd}${RST}`;
  }
  // default 'pill'
  const leftLbl = lang === 'en' ? 'left' : '剩';
  const hitLbl = lang === 'en' ? 'Cache' : '缓存';
  const todayLbl = lang === 'en' ? 'Today' : '今日';
  return `${BLUE}${BOLD}${modelShort}${RST}  [${bar}] ${sevCol}${BOLD}${pctStr}${RST} ${DIM}(${remShort} ${leftLbl})${RST}  ${DIM}${hitLbl}${RST} ${CYAN}${hitStr}${RST}  ${DIM}${todayLbl}${RST} ${BOLD}${todayTok}${RST} ${DIM}(${todayUsd})${RST}`;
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

export function renderMarkdownReport(stats, langOpt = null) {
  const lang = resolveLang(langOpt);
  const lines = [];
  const t = stats.totals;

  if (lang === 'en') {
    const scopeLabel = stats.filter.date
      ? stats.filter.date
      : stats.filter.days
        ? stats.filter.days === 1
          ? `Today (${stats.today})`
          : `Last ${stats.filter.days} Days (${stats.filter.startDate} ~ ${stats.filter.endDate})`
        : 'All History';
    lines.push(`# Antigravity Token Usage Report (${scopeLabel})`);
    lines.push(
      `Timezone: \`${stats.timezone} (${stats.tzOffset})\` · Scanned: ${stats.scannedFiles} sessions`
    );
    lines.push('');
    lines.push('## Summary');
    lines.push('| Metric | Value |');
    lines.push('| :--- | ---: |');
    lines.push(`| Total Tokens (incl. cache) | **${fmtNum(t.totalTokens)}** (${fmtShort(t.totalTokens)}) |`);
    lines.push(`| Fresh Tokens (uncached + output) | **${fmtNum(t.freshTokens)}** (${fmtShort(t.freshTokens)}) |`);
    lines.push(`| Uncached Input | ${fmtNum(t.inputTokens)} |`);
    lines.push(`| Cache Read (Hit Rate ${fmtPct(t.cacheHitRate)}) | ${fmtNum(t.cacheReadTokens)} |`);
    lines.push(`| Output (Thinking ${fmtPct(t.thinkingShare)}) | ${fmtNum(t.outputTokens)} |`);
    lines.push(`| Est. API Value (Cache Saved) | $${t.estCostUsd.toFixed(2)} ($${t.savedByCacheUsd.toFixed(2)} saved) |`);
    lines.push(`| Calls / Active Sessions | ${fmtNum(t.calls)} / ${fmtNum(t.conversations)} |`);
    lines.push('');
    lines.push('## By Model');
    if (stats.byModel.length === 0) {
      lines.push('_No usage recorded in this range._');
    } else {
      lines.push('| Model | Total | Share | Uncached | Cache Read (Hit%) | Output | Est. USD | Calls |');
      lines.push('| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
      for (const m of stats.byModel) {
        const share = t.totalTokens > 0 ? fmtPct(m.totalTokens / t.totalTokens) : '0.0%';
        lines.push(
          `| ${m.displayName} | **${fmtShort(m.totalTokens)}** | ${share} | ${fmtShort(m.inputTokens)} | ${fmtShort(m.cacheReadTokens)} (${fmtPct(m.cacheHitRate)}) | ${fmtShort(m.outputTokens)} | $${m.estCostUsd.toFixed(2)} | ${fmtNum(m.calls)} |`
        );
      }
    }
    return lines.join('\n');
  }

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
  const opts = {
    days: null,
    date: null,
    model: null,
    source: null,
    lang: null,
    format: 'markdown',
    top: 15,
    dailyDigest: false,
    contextMode: false,
    contextConvId: null,
    auditMode: false,
    handoffMode: false,
    handoffConvId: null,
    statusLine: false,
    style: 'pill',
    noColor: false,
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--today') {
      opts.days = 1;
    } else if (a === '--yesterday') {
      opts.date = shiftDateKey(getLocalTodayKey(), -1);
    } else if (a === '--daily-digest') {
      opts.dailyDigest = true;
    } else if (a === '--statusline') {
      opts.statusLine = true;
    } else if (a === '--style' && args[i + 1]) {
      opts.style = args[++i];
    } else if (a === '--no-color') {
      opts.noColor = true;
    } else if (a === '--source' && args[i + 1]) {
      opts.source = args[++i];
    } else if (a === '--lang' && args[i + 1]) {
      opts.lang = args[++i];
    } else if (a === '--context') {
      opts.contextMode = true;
      if (args[i + 1] && !args[i + 1].startsWith('-')) {
        opts.contextConvId = args[++i];
      }
    } else if (a === '--audit') {
      opts.auditMode = true;
    } else if (a === '--handoff') {
      opts.handoffMode = true;
      if (args[i + 1] && !args[i + 1].startsWith('-')) {
        opts.handoffConvId = args[++i];
      }
    } else if (a === '--codex-list') {
      opts.codexListMode = true;
    } else if (a === '--codex-handoff') {
      opts.codexHandoffMode = true;
      if (args[i + 1] && !args[i + 1].startsWith('-')) {
        opts.codexTarget = args[++i];
      }
    } else if (a === '--codex-migrate') {
      opts.codexMigrateMode = true;
    } else if (a === '--ids' && args[i + 1]) {
      opts.codexIds = args[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (a === '--depth' && args[i + 1]) {
      opts.codexDepth = args[++i];
    } else if (a === '--codex-exec' && args[i + 1]) {
      opts.codexExecPrompt = args[++i];
    } else if (a === '--codex-send' && args[i + 1] && args[i + 2]) {
      opts.codexSendTarget = args[++i];
      opts.codexExecPrompt = args[++i];
    } else if (a === '--cwd' && args[i + 1]) {
      opts.cwd = args[++i];
    } else if (a === '--sandbox' && args[i + 1]) {
      opts.sandbox = args[++i];
    } else if (a === '--workspace' && args[i + 1]) {
      opts.codexWorkspace = args[++i];
    } else if (a === '--min-turns' && args[i + 1]) {
      opts.codexMinTurns = parseInt(args[++i], 10);
    } else if (a === '--include-tmp') {
      opts.includeTmp = true;
    } else if (a === '--force') {
      opts.force = true;
    } else if (a === '--dry-run') {
      opts.dryRun = true;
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
  --today                 Show today's usage (local timezone)
  --yesterday             Show yesterday's usage (local timezone)
  --daily-digest          Generate yesterday's daily digest with day-over-day comparison & top sessions
  --context [id]          Analyze context window breakdown & cache-drop forensics
  --audit                 Audit Turn-0 startup context overhead (Skills, MCP catalogs, Rules)
  --handoff [id]          Generate a 0-LLM secret-masked Session Handoff Brief for a new chat
  --codex-list            List recent local OpenAI Codex sessions (~/.codex SQLite + JSONL)
  --codex-handoff [1|id]  Pack a local Codex session into a handoff brief for Antigravity
  --codex-migrate         Auto-create Antigravity workspace chats for recent Codex sessions (default --days 3, warm-up only)
  --ids <id1,id2>         Specific Codex session IDs or #indices for --codex-migrate
  --dry-run               Preview --codex-migrate targets without creating conversations
  --statusline            Output single-line ANSI statusLine for Antigravity CLI (agy)
  --style pill|bar|compact Status line visual preset (default: pill)
  --no-color              Disable ANSI color codes in --statusline
  --days <N>              Show last N days (e.g. --days 7, --days 30)
  --date YYYY-MM-DD       Show usage for a specific local date
  --all                   Show all available history (default)
  --model <filter>        Filter by model ID or display name substring
  --source <client>       Filter by source (antigravity, antigravity-cli, antigravity-ide, claude-code, codex-cli)
  --lang zh|en            Output language (auto-detected by default)
  --top <N>               Number of top conversations to include (default: 15)
  --markdown              Output Markdown tables (default)
  --json                  Output structured JSON
  --csv                   Output CSV (day x model rows)`);
      process.exit(0);
    }
  }

  if (opts.statusLine) {
    const { ctx, todayStats } = await collectStatusLineData({
      convId: opts.contextConvId,
      source: opts.source,
    });
    if (opts.format === 'json') {
      console.log(
        JSON.stringify(
          {
            context: ctx.found ? ctx.context : null,
            model: ctx.found ? ctx.modelDisplayName : null,
            today: todayStats.totals,
          },
          null,
          2
        )
      );
    } else {
      console.log(
        renderStatusLine(ctx, todayStats, {
          style: opts.style,
          color: !opts.noColor && !process.env.NO_COLOR,
          lang: opts.lang,
        })
      );
    }
    return;
  }

  if (opts.auditMode) {
    const audit = auditStaticContext(process.cwd());
    if (opts.format === 'json') {
      console.log(JSON.stringify(audit, null, 2));
    } else {
      console.log(renderStaticAuditMarkdown(audit, opts.lang));
    }
    return;
  }

  if (opts.codexListMode) {
    const sessions = await listCodexSessions({ limit: opts.top || 15 });
    if (opts.format === 'json') {
      console.log(JSON.stringify(sessions, null, 2));
    } else {
      console.log(renderCodexSessionListMarkdown(sessions, opts.lang));
    }
    return;
  }

  if (opts.codexMigrateMode) {
    const res = await migrateCodexSessionsToAntigravity({
      days: opts.days || 3,
      ids: opts.codexIds || null,
      model: opts.model || 'flash',
      workspace: opts.codexWorkspace || '',
      minTurns: opts.codexMinTurns || 0,
      includeTmp: Boolean(opts.includeTmp),
      force: Boolean(opts.force),
      dryRun: Boolean(opts.dryRun),
      lang: opts.lang,
    });
    if (opts.format === 'json') {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(renderCodexMigrationReport(res, opts.lang));
    }
    return;
  }

  if (opts.codexExecPrompt) {
    const runner = await import('./codex_runner.mjs');
    let sessionId = '';
    let cwd = opts.cwd || '';
    if (opts.codexSendTarget) {
      const sessions = await listCodexSessions({ limit: 80, includeArchived: true });
      const rawT = String(opts.codexSendTarget).trim().replace(/^codex:/i, '');
      let matched = null;
      if (/^\d+$/.test(rawT)) {
        const idx = parseInt(rawT, 10) - 1;
        if (idx >= 0 && idx < sessions.length) matched = sessions[idx];
      } else {
        const q = rawT.toLowerCase();
        matched =
          sessions.find((s) => s.rawId.toLowerCase() === q) ||
          sessions.find((s) => s.rawId.toLowerCase().startsWith(q));
      }
      sessionId = matched ? matched.rawId : rawT;
      if (!cwd && matched?.workspacePath) cwd = matched.workspacePath;
    }
    const res = await runner.runCodexTask({
      prompt: opts.codexExecPrompt,
      cwd,
      sessionId,
      sandbox: opts.sandbox || 'read-only',
      model: opts.model || '',
    });
    if (opts.format === 'json') {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(runner.renderCodexRunMarkdown(res, opts.lang || 'zh'));
    }
    if (!res.ok) process.exitCode = 1;
    return;
  }

  if (opts.codexHandoffMode) {
    const brief = await generateCodexHandoffBrief(opts.codexTarget || '1', opts.lang);
    if (opts.format === 'json') {
      console.log(JSON.stringify(brief, null, 2));
    } else {
      console.log(brief.markdown);
    }
    return;
  }

  if (opts.handoffMode) {
    const brief = await generateSessionHandoffBrief(opts.handoffConvId, opts.lang);
    if (opts.format === 'json') {
      console.log(JSON.stringify(brief, null, 2));
    } else {
      console.log(brief.markdown);
    }
    return;
  }

  if (opts.contextMode) {
    const ctx = await analyzeConversationContext(opts.contextConvId);
    if (opts.format === 'json') {
      console.log(JSON.stringify(ctx, null, 2));
    } else {
      console.log(renderContextMarkdown(ctx, opts.lang));
    }
    return;
  }

  if (opts.dailyDigest) {
    const targetDate = opts.date || shiftDateKey(getLocalTodayKey(), -1);
    const prevDate = shiftDateKey(targetDate, -1);
    const [yStats, prevStats] = await Promise.all([
      collectTokenStats({ date: targetDate, model: opts.model, source: opts.source, topConversationsLimit: 10 }),
      collectTokenStats({ date: prevDate, model: opts.model, source: opts.source, topConversationsLimit: 5 }),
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
    source: opts.source,
    topConversationsLimit: opts.top,
  });

  if (opts.format === 'json') {
    console.log(JSON.stringify(stats, null, 2));
  } else if (opts.format === 'csv') {
    process.stdout.write(renderCsv(stats));
  } else {
    console.log(renderMarkdownReport(stats, opts.lang));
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
