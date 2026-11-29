#!/usr/bin/env node
/**
 * Token Tracker MCP App Server.
 *
 * Unified zero-config UI backend exposing Token Tracker across ALL 3 Antigravity surfaces:
 *   1. Left sidebar → Plugins → Token Tracker (`global` full-page view)
 *   2. Conversation Overview → Plugins & Side Panel `+` (`aux_pane` side-panel view)
 *   3. Inline interactive card directly inside chat turns (`show_token_summary`)
 *
 * Reuses ../scripts/token_stats.mjs and ../ui/* as the single source of truth.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MCP_DIR = basename(__dirname) === 'dist' ? join(__dirname, '..') : __dirname;
const PLUGIN_ROOT = join(MCP_DIR, '..');
const STATS_SCRIPT_PATH = join(PLUGIN_ROOT, 'scripts', 'token_stats.mjs');
const CODEX_RUNNER_PATH = join(PLUGIN_ROOT, 'scripts', 'codex_runner.mjs');
const UI_DIR = join(PLUGIN_ROOT, 'ui');
const BRIDGE_BUNDLE_PATH = join(MCP_DIR, 'dist', 'bridge.bundle.js');
const INLINE_BRIDGE_BUNDLE_PATH = join(MCP_DIR, 'dist', 'inline-bridge.bundle.js');
const CONTEXT_BRIDGE_BUNDLE_PATH = join(MCP_DIR, 'dist', 'context-card-bridge.bundle.js');
const APP_MIN_JS_PATH = join(MCP_DIR, 'dist', 'app.min.js');
const STYLES_MIN_CSS_PATH = join(MCP_DIR, 'dist', 'styles.min.css');

const DASHBOARD_URI = 'ui://token-tracker/dashboard.html';
const INLINE_CARD_URI = 'ui://token-tracker/inline-card.html';
const CONTEXT_CARD_URI = 'ui://token-tracker/context-card.html';

// Mark long-lived MCP server so incremental disk cache writes are debounced (max 1/30s + flush on exit)
process.env.TOKEN_TRACKER_LONG_LIVED = '1';

// Parse optional --data-dir=<path> argument (passed via ${PLUGIN_DATA})
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--data-dir=')) {
    const dir = arg.slice('--data-dir='.length).trim();
    if (dir) process.env.TOKEN_TRACKER_DATA_DIR = dir;
  }
}

function flushOnShutdown() {
  try {
    cachedStatsModule?.flushDiskCacheNow?.();
  } catch {}
}
process.on('beforeExit', flushOnShutdown);
process.on('SIGINT', () => {
  flushOnShutdown();
  process.exit(0);
});
process.on('SIGTERM', () => {
  flushOnShutdown();
  process.exit(0);
});

let cachedStatsModule = null;
let cachedStatsMtime = 0;
let cachedCodexRunnerModule = null;
let cachedCodexRunnerMtime = 0;

async function getStatsModule() {
  try {
    const mtime = statSync(STATS_SCRIPT_PATH).mtimeMs;
    if (!cachedStatsModule || mtime !== cachedStatsMtime) {
      cachedStatsModule = await import(`${pathToFileURL(STATS_SCRIPT_PATH).href}?v=${mtime}`);
      cachedStatsMtime = mtime;
    }
  } catch {
    if (!cachedStatsModule) {
      cachedStatsModule = await import(pathToFileURL(STATS_SCRIPT_PATH).href);
    }
  }
  return cachedStatsModule;
}

async function getCodexRunnerModule() {
  try {
    const mtime = statSync(CODEX_RUNNER_PATH).mtimeMs;
    if (!cachedCodexRunnerModule || mtime !== cachedCodexRunnerMtime) {
      cachedCodexRunnerModule = await import(`${pathToFileURL(CODEX_RUNNER_PATH).href}?v=${mtime}`);
      cachedCodexRunnerMtime = mtime;
    }
  } catch {
    if (!cachedCodexRunnerModule) {
      cachedCodexRunnerModule = await import(pathToFileURL(CODEX_RUNNER_PATH).href);
    }
  }
  return cachedCodexRunnerModule;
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

function escapeInlineScript(code) {
  return code.replace(/<\/script/gi, '<\\/script');
}

function escapeInlineStyle(css) {
  return css.replace(/<\/style/gi, '<\\/style');
}

const htmlBuildCache = new Map(); // cacheKey -> { sig, html }

function filesMtimeSig(paths) {
  return paths
    .map((p) => {
      try {
        const s = statSync(p);
        return `${Math.floor(s.mtimeMs)}:${s.size}`;
      } catch {
        return '0:0';
      }
    })
    .join('|');
}

function pickFreshMinified(rawPath, minPath) {
  try {
    const rawStat = statSync(rawPath);
    const minStat = statSync(minPath);
    // Allow 5s tolerance for git clone / archive extraction ordering
    if (minStat.size > 0 && minStat.mtimeMs + 5000 >= rawStat.mtimeMs) {
      return minPath;
    }
  } catch {}
  return rawPath;
}

function buildDashboardHtml() {
  const cssPath = pickFreshMinified(join(UI_DIR, 'styles.css'), STYLES_MIN_CSS_PATH);
  const jsPath = pickFreshMinified(join(UI_DIR, 'app.js'), APP_MIN_JS_PATH);
  const files = [join(UI_DIR, 'index.html'), cssPath, jsPath, BRIDGE_BUNDLE_PATH];
  const sig = filesMtimeSig(files);
  const cached = htmlBuildCache.get('dashboard');
  if (cached && cached.sig === sig) return cached.html;

  const rawHtml = readFileSync(files[0], 'utf-8');
  const rawCss = readFileSync(files[1], 'utf-8');
  const rawAppJs = readFileSync(files[2], 'utf-8');
  const bridgeJs = readFileSync(files[3], 'utf-8');

  const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(rawHtml);
  const bodyContent = (bodyMatch ? bodyMatch[1] : rawHtml)
    .replace(/<script\s+src="\/app\.js[^"]*"\s*><\/script>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .trim();

  // Map MCP Apps host CSS tokens (--color-*, --font-sans) onto Token Tracker's theme variables.
  const mcpThemeCss = `
:root {
  --background: var(--color-background-secondary, var(--color-background-primary, #f6f7f9));
  --card: var(--color-background-primary, #ffffff);
  --foreground: var(--color-text-primary, #111827);
  --secondary-foreground: var(--color-text-secondary, #374151);
  --muted-foreground: var(--color-text-tertiary, var(--color-text-secondary, #6b7280));
  --border: var(--color-border-primary, rgba(15, 23, 42, 0.08));
  --font-family: var(--font-sans, "Google Sans Flex", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif);
}

:root[data-theme="dark"] {
  --background: var(--color-background-primary, #0f1115);
  --card: var(--color-background-secondary, #161920);
  --foreground: var(--color-text-primary, #f3f4f6);
  --secondary-foreground: var(--color-text-secondary, #d1d5db);
  --muted-foreground: var(--color-text-tertiary, var(--color-text-secondary, #8b949e));
  --border: var(--color-border-primary, rgba(255, 255, 255, 0.085));
}
`;

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Token Tracker</title>
  <style>
${escapeInlineStyle(rawCss)}
${escapeInlineStyle(mcpThemeCss)}
  </style>
</head>
<body>
${bodyContent}
  <script>
${escapeInlineScript(bridgeJs)}
  </script>
  <script>
${escapeInlineScript(rawAppJs)}
  </script>
</body>
</html>`;
  htmlBuildCache.set('dashboard', { sig, html });
  return html;
}

function buildInlineCardHtml() {
  const files = [join(UI_DIR, 'inline-card.html'), INLINE_BRIDGE_BUNDLE_PATH];
  const sig = filesMtimeSig(files);
  const cached = htmlBuildCache.get('inline');
  if (cached && cached.sig === sig) return cached.html;

  const template = readFileSync(files[0], 'utf-8');
  const inlineJs = readFileSync(files[1], 'utf-8');
  const slot = '<!-- INLINE_BRIDGE_SLOT -->';
  const idx = template.indexOf(slot);
  if (idx === -1) {
    throw new Error('Missing INLINE_BRIDGE_SLOT in ui/inline-card.html');
  }
  const html =
    template.slice(0, idx) +
    `<script>\n${escapeInlineScript(inlineJs)}\n</script>` +
    template.slice(idx + slot.length);
  htmlBuildCache.set('inline', { sig, html });
  return html;
}

function buildContextCardHtml() {
  const files = [join(UI_DIR, 'context-card.html'), CONTEXT_BRIDGE_BUNDLE_PATH];
  const sig = filesMtimeSig(files);
  const cached = htmlBuildCache.get('context');
  if (cached && cached.sig === sig) return cached.html;

  const template = readFileSync(files[0], 'utf-8');
  const ctxJs = readFileSync(files[1], 'utf-8');
  const slot = '<!-- CONTEXT_BRIDGE_SLOT -->';
  const idx = template.indexOf(slot);
  if (idx === -1) {
    throw new Error('Missing CONTEXT_BRIDGE_SLOT in ui/context-card.html');
  }
  const html =
    template.slice(0, idx) +
    `<script>\n${escapeInlineScript(ctxJs)}\n</script>` +
    template.slice(idx + slot.length);
  htmlBuildCache.set('context', { sig, html });
  return html;
}

function compactContextPayload(ctx, maxSteps = 120) {
  if (!ctx || !ctx.found || !Array.isArray(ctx.steps)) return ctx;
  const all = ctx.steps;
  const spikeSet = new Set((ctx.topContextSpikes || []).map((sp) => sp.stepIndex));
  let selected;
  if (all.length <= maxSteps) {
    selected = all;
  } else {
    // Always retain EVERY anomaly step + EVERY Top Context Spike step + the most recent `maxSteps` steps
    const tailStart = all.length - maxSteps;
    selected = [];
    for (let i = 0; i < all.length; i++) {
      const s = all[i];
      if (
        i >= tailStart ||
        (Array.isArray(s.anomalies) && s.anomalies.length > 0) ||
        spikeSet.has(s.stepIndex)
      ) {
        selected.push(s);
      }
    }
  }
  const leanSteps = selected.map((s) => {
    const o = {
      stepIndex: s.stepIndex,
      type: s.type,
      timeLabel: s.timeLabel,
    };
    if (s.type === 'PLANNER_RESPONSE') {
      o.modelDisplayName = s.modelDisplayName;
      o.contextTokens = s.contextTokens;
      o.outputTokens = s.outputTokens;
      o.cacheHitRate = s.cacheHitRate;
    }
    if (s.gapSec >= 60) o.gapSec = s.gapSec;
    if (Array.isArray(s.tools) && s.tools.length > 0) o.tools = s.tools.slice(0, 3);
    if (Array.isArray(s.anomalies) && s.anomalies.length > 0) o.anomalies = s.anomalies;
    if (s.note) o.note = s.note;
    return o;
  });
  return { ...ctx, steps: leanSteps };
}

function leanNestedModel(m) {
  return {
    model: m.model,
    displayName: m.displayName,
    totalTokens: m.totalTokens,
    freshTokens: m.freshTokens,
    inputTokens: m.inputTokens,
    cacheReadTokens: m.cacheReadTokens,
    outputTokens: m.outputTokens,
    estCostUsd: m.estCostUsd,
    freshCostUsd: m.freshCostUsd,
    savedByCacheUsd: m.savedByCacheUsd,
    calls: m.calls,
  };
}

function leanDayRow(d, light = false) {
  const models = (d.models || []).slice(0, light ? 5 : 10).map((m) =>
    light
      ? { model: m.model, displayName: m.displayName, totalTokens: m.totalTokens }
      : leanNestedModel(m)
  );
  return {
    date: d.date,
    totalTokens: d.totalTokens,
    freshTokens: d.freshTokens,
    inputTokens: d.inputTokens,
    cacheReadTokens: d.cacheReadTokens,
    outputTokens: d.outputTokens,
    estCostUsd: d.estCostUsd,
    freshCostUsd: d.freshCostUsd,
    savedByCacheUsd: d.savedByCacheUsd,
    cacheHitRate: d.cacheHitRate,
    calls: d.calls,
    conversations: d.conversations,
    models,
  };
}

function leanSubBucket(b) {
  if (!b) return b;
  return {
    totalTokens: b.totalTokens,
    freshTokens: b.freshTokens,
    outputTokens: b.outputTokens,
    estCostUsd: b.estCostUsd,
    freshCostUsd: b.freshCostUsd,
    savedByCacheUsd: b.savedByCacheUsd,
    calls: b.calls,
  };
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
      byModel: stats.byModel,
      byDay: (stats.byDay || []).slice(0, 30).map((d) => leanDayRow(d, true)),
      hourly: (stats.hourly || []).map((h) => ({
        hour: h.hour,
        totalTokens: h.totalTokens,
        freshTokens: h.freshTokens,
        estCostUsd: h.estCostUsd,
        calls: h.calls,
      })),
    };
  }
  const out = {
    ...stats,
    activityCalendar: (stats.activityCalendar || []).map((d) => leanDayRow(d, false)),
    byDay: (stats.byDay || []).map((d) => leanDayRow(d, false)),
    byWorkspace: (stats.byWorkspace || []).map((w) => ({
      ...w,
      models: (w.models || []).map(leanNestedModel),
    })),
    topConversations: (stats.topConversations || []).map((c) => ({
      ...c,
      models: (c.models || []).map(leanNestedModel),
    })),
    topConversationTrees: (stats.topConversationTrees || []).map((t) => ({
      ...t,
      self: leanSubBucket(t.self),
      subagentTotals: leanSubBucket(t.subagentTotals),
      models: (t.models || []).map(leanNestedModel),
    })),
  };
  delete out.recentConversations; // Unused in dashboard UI (Context tab fetches its own recentConversations)
  return out;
}

const SERVER_VERSION = '2.6.0';
const server = new McpServer({
  name: 'token-tracker-dashboard',
  version: SERVER_VERSION,
});

// 1A. Full Dashboard UI Resource (`global` + `aux_pane`)
registerAppResource(
  server,
  'Token Tracker Dashboard',
  DASHBOARD_URI,
  {
    description:
      'Interactive Antigravity token usage dashboard with 30-day heatmap, model breakdown, project attribution, session trees, and custom pricing.',
    _meta: { ui: { prefersBorder: false } },
  },
  async () => ({
    contents: [
      {
        uri: DASHBOARD_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: buildDashboardHtml(),
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  })
);

// 1B. Inline Chat Summary Card UI Resource
registerAppResource(
  server,
  'Token Tracker Inline Card',
  INLINE_CARD_URI,
  {
    description:
      'Compact interactive token usage summary card rendered inline inside Antigravity chat.',
    _meta: { ui: { prefersBorder: false } },
  },
  async () => ({
    contents: [
      {
        uri: INLINE_CARD_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: buildInlineCardHtml(),
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  })
);

// 1C. Context Window Monitor & Forensics Card UI Resource (`aux_pane` + inline `/context`)
registerAppResource(
  server,
  'Context Window Monitor',
  CONTEXT_CARD_URI,
  {
    description:
      'Interactive conversation context window gauge, 10-category breakdown, active tool-result bloat, and step-by-step cache-drop forensics.',
    _meta: { ui: { prefersBorder: false } },
  },
  async () => ({
    contents: [
      {
        uri: CONTEXT_CARD_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: buildContextCardHtml(),
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  })
);

// 2. Full Dashboard Entrypoint Tool (`global` left sidebar + `aux_pane` side panel)
registerAppTool(
  server,
  'open_token_tracker',
  {
    title: 'Token Tracker',
    description:
      'Open the full interactive Token Tracker dashboard in the side panel or full-page sidebar view.',
    inputSchema: {
      range: z
        .enum(['today', 'yesterday', '7d', '30d', 'all'])
        .optional()
        .describe('Optional initial time range (defaults to today).'),
      date: z
        .string()
        .optional()
        .describe('Optional specific date YYYY-MM-DD in local timezone.'),
      model: z.string().optional().describe('Optional model filter substring.'),
      tab: z
        .enum(['overview', 'context', 'tools', 'workspaces', 'daily', 'sessions', 'codex'])
        .optional()
        .describe('Optional initial dashboard tab (use "codex" to open the Codex Migration Workbench directly).'),
      conversationId: z
        .string()
        .optional()
        .describe('Optional conversation UUID to inspect directly in the Context tab.'),
    },
    _meta: {
      ui: { resourceUri: DASHBOARD_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'Token Tracker' },
        ],
      },
    },
  },
  async (args = {}) => {
    const isInteractiveLaunch = !args || Object.keys(args).length === 0;
    if (isInteractiveLaunch) {
      // Instant 0ms entrypoint launch for sidebar / `+` menu; the iframe fetches live data immediately
      return {
        content: [{ type: 'text', text: 'Opened Token Tracker Dashboard.' }],
        structuredContent: {
          ok: true,
          initialArgs: { range: null, date: null, model: null, tab: null, conversationId: null },
        },
      };
    }
    const statsMod = await getStatsModule();
    const opts = parseQueryOptions(args, statsMod);
    const stats = await statsMod.collectTokenStats({ ...opts, lightweight: true, topConversationsLimit: 5 });
    const t = stats.totals;
    const hitPct = ((t.cacheHitRate || 0) * 100).toFixed(1);
    const summaryText = [
      `Token Tracker (${opts.date || args.range || 'today'}, ${stats.timezone})`,
      `Total Tokens: ${t.totalTokens.toLocaleString('en-US')} | Fresh: ${t.freshTokens.toLocaleString('en-US')} | Output: ${t.outputTokens.toLocaleString('en-US')}`,
      `Cache Hit Rate: ${hitPct}% | Est. API Value: $${t.estCostUsd.toFixed(2)} | Calls: ${t.calls.toLocaleString('en-US')} across ${t.conversations} conversations`,
    ].join('\n');

    return {
      content: [{ type: 'text', text: summaryText }],
      structuredContent: {
        ok: true,
        initialArgs: {
          range: args.range === 'yesterday' ? null : args.range || null,
          date: opts.date || args.date || null,
          model: args.model || null,
          tab: args.tab || null,
          conversationId: args.conversationId || null,
        },
        summary: {
          today: stats.today,
          timezone: stats.timezone,
          totals: t,
        },
      },
    };
  }
);

// 2B. Dedicated Chat Side-Panel Entrypoint for Codex Migration Workbench (`aux_pane` with direct ui/message!)
registerAppTool(
  server,
  'open_codex_workbench',
  {
    title: 'Codex Migrate',
    description:
      'Open the OpenAI Codex → Antigravity Migration Workbench directly in the Chat side panel (aux_pane) with zero-copy one-click background migration.',
    inputSchema: {
      days: z
        .number()
        .int()
        .min(1)
        .max(365)
        .optional()
        .describe('Optional active time window in days (e.g. 3, 7, 14, 30).'),
      workspace: z
        .string()
        .optional()
        .describe('Optional workspace name filter.'),
      conversationId: z
        .string()
        .optional()
        .describe('Optional current Antigravity conversation ID to lock the side pane link bar to this exact chat.'),
    },
    _meta: {
      ui: { resourceUri: DASHBOARD_URI },
    },
  },
  async (args = {}) => {
    // Instant 0ms entrypoint launch; the Codex Workbench iframe loads sessions immediately via get_codex_sessions
    return {
      content: [{ type: 'text', text: 'Opened Codex Migration & Collaboration Workbench.' }],
      structuredContent: {
        ok: true,
        initialArgs: {
          tab: 'codex',
          days: args.days || null,
          workspace: args.workspace || null,
          conversationId: args.conversationId || null,
        },
      },
    };
  }
);

// 3. Inline Chat Summary Card Tool (NO global/aux_pane entrypoints → renders inline in chat!)
registerAppTool(
  server,
  'show_token_summary',
  {
    title: 'Show Token Usage Summary Card',
    description:
      'Query Antigravity token usage (today, yesterday, 7d, 30d, specific date, or by model) and render an interactive mini summary card with bar chart and model shares inline in chat.',
    inputSchema: {
      range: z
        .enum(['today', 'yesterday', '7d', '30d', 'all'])
        .optional()
        .describe('Time range: today (default), yesterday, 7d, 30d, or all.'),
      date: z
        .string()
        .optional()
        .describe('Optional specific local date in YYYY-MM-DD format.'),
      model: z
        .string()
        .optional()
        .describe('Optional model ID or name substring filter.'),
    },
    _meta: {
      ui: { resourceUri: INLINE_CARD_URI },
    },
  },
  async (args = {}) => {
    const statsMod = await getStatsModule();
    const opts = parseQueryOptions(args, statsMod);
    const stats = await statsMod.collectTokenStats({ ...opts, lightweight: true, topConversationsLimit: 5 });

    // Keep persisted inline structuredContent lean (<20 KB, well below 1 MiB trajectory cap).
    return {
      content: [{ type: 'text', text: statsMod.renderMarkdownReport(stats) }],
      structuredContent: compactStatsPayload(stats, { lightweight: true }),
    };
  }
);

// 3B. Dedicated Side-Panel Context Monitor Entrypoint (`aux_pane` beside Chat!)
registerAppTool(
  server,
  'open_context_monitor',
  {
    title: 'Context Monitor',
    description:
      'Open the live Context Window Monitor in the Chat right-hand side panel (aux_pane) to watch remaining context, 10-category proportions, tool bloat, and cache-drop diagnostics side-by-side with the conversation.',
    inputSchema: {
      conversationId: z
        .string()
        .optional()
        .describe('Optional conversation UUID or prefix (defaults to latest active conversation).'),
    },
    _meta: {
      ui: { resourceUri: CONTEXT_CARD_URI },
      'com.google.antigravity/ui': {
        entrypoints: [{ type: 'aux_pane', title: 'Context Monitor' }],
      },
    },
  },
  async (args = {}) => {
    const statsMod = await getStatsModule();
    const ctx = await statsMod.analyzeConversationContext(args.conversationId || null);
    return {
      content: [{ type: 'text', text: statsMod.renderContextMarkdown(ctx) }],
      structuredContent: { ...compactContextPayload(ctx, 120), mode: 'aux_pane' },
    };
  }
);

// 3C. Inline Chat Context Window Card Tool (`/context`, NO global/aux_pane entrypoints → renders inline in chat!)
registerAppTool(
  server,
  'show_context_window',
  {
    title: 'Show Context Window Breakdown Card',
    description:
      'Inspect the current or specified conversation context window (used vs remaining before compaction, 10-category breakdown across system prompt/tools/skills/MCP/tool results/checkpoint, and cache-drop diagnostics) and render an interactive card inline in chat.',
    inputSchema: {
      conversationId: z
        .string()
        .optional()
        .describe('Optional conversation UUID or prefix (defaults to latest active conversation).'),
    },
    _meta: {
      ui: { resourceUri: CONTEXT_CARD_URI },
    },
  },
  async (args = {}) => {
    const statsMod = await getStatsModule();
    const ctx = await statsMod.analyzeConversationContext(args.conversationId || null);
    // Keep persisted trajectory payload compact (<25 KB) and model text brief for fast replies
    const c = ctx.context || {};
    const topTool = ctx.activeToolBreakdown?.[0];
    const conciseText = ctx.found
      ? `Context Window (${ctx.modelDisplayName}): ${c.currentTokens.toLocaleString('en-US')} / ${c.effectiveLimit.toLocaleString('en-US')} (${(c.usedRatio * 100).toFixed(1)}%), remaining before compaction: ${c.remainingToCompact.toLocaleString('en-US')}, latest cache hit: ${(c.latestCacheHitRate * 100).toFixed(1)}%, compactions: ${c.compactionCount}.${topTool ? ` Top tool bloat: ${topTool.name} (${topTool.tokens.toLocaleString('en-US')} tok).` : ''} Interactive card rendered inline.`
      : ctx.error || 'No transcript found.';
    return {
      content: [{ type: 'text', text: conciseText }],
      structuredContent: { ...compactContextPayload(ctx, 100), mode: 'inline' },
    };
  }
);

// 4B. App-only live conversation context & forensics tool (hidden from model).
registerAppTool(
  server,
  'get_conversation_context',
  {
    title: 'Get Conversation Context Forensics',
    description:
      'Internal app-only tool to fetch live context window breakdown and step-by-step cache-drop forensics.',
    inputSchema: {
      conversationId: z.string().optional(),
      etag: z.string().optional(),
      compact: z.boolean().optional(),
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args = {}) => {
    const statsMod = await getStatsModule();
    const ctx = await statsMod.analyzeConversationContext(args.conversationId || null, {
      etag: args.etag || null,
    });
    if (ctx.unchanged) {
      return {
        content: [{ type: 'text', text: 'unchanged' }],
        structuredContent: ctx,
      };
    }
    const payload = compactContextPayload(ctx, args.compact ? 110 : 150);
    return {
      content: [{ type: 'text', text: ctx.found ? `ok (${ctx.totalSteps} steps)` : 'not_found' }],
      structuredContent: payload,
    };
  }
);

// 4. App-only live data tool (hidden from model, never stored in trajectory).
registerAppTool(
  server,
  'get_token_stats',
  {
    title: 'Get Token Stats',
    description: 'Internal app-only tool to fetch live filtered Antigravity token statistics.',
    inputSchema: {
      range: z.string().optional(),
      date: z.string().optional(),
      model: z.string().optional(),
      workspace: z.string().optional(),
      source: z.string().optional(),
      search: z.string().optional(),
      etag: z.string().optional(),
      lightweight: z.boolean().optional(),
      forceRescan: z.boolean().optional(),
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args = {}) => {
    const statsMod = await getStatsModule();
    const opts = parseQueryOptions(args, statsMod);
    if (args.lightweight) opts.lightweight = true;
    if (args.forceRescan) opts.forceRescan = true;
    const stats = await statsMod.collectTokenStats(opts);
    if (args.etag && args.etag === stats.etag) {
      return {
        content: [{ type: 'text', text: 'unchanged' }],
        structuredContent: { unchanged: true, etag: stats.etag },
      };
    }
    if (args.lightweight) {
      return {
        content: [{ type: 'text', text: `ok (${stats.totals.calls} calls)` }],
        structuredContent: compactStatsPayload(stats, { lightweight: true }),
      };
    }
    return {
      content: [{ type: 'text', text: `ok (${stats.totals.calls} calls)` }],
      structuredContent: compactStatsPayload(stats, { lightweight: false }),
    };
  }
);

// 5. App-only CSV export tool.
registerAppTool(
  server,
  'export_token_csv',
  {
    title: 'Export Token CSV',
    description: 'Internal app-only tool to generate a CSV export for the active filter.',
    inputSchema: {
      range: z.string().optional(),
      date: z.string().optional(),
      model: z.string().optional(),
      workspace: z.string().optional(),
      source: z.string().optional(),
      search: z.string().optional(),
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args = {}) => {
    const statsMod = await getStatsModule();
    const opts = parseQueryOptions(args, statsMod);
    const stats = await statsMod.collectTokenStats({ ...opts, lightweight: true });
    const csv = statsMod.renderCsv(stats);
    const filename = `antigravity-tokens-${stats.today}.csv`;
    return {
      content: [{ type: 'text', text: filename }],
      structuredContent: { csv, filename },
    };
  }
);

// 5B. App-only Markdown export tool (supports both dashboard summary & single-session context forensics).
registerAppTool(
  server,
  'export_token_markdown',
  {
    title: 'Export Token or Context Markdown',
    description: 'Internal app-only tool to generate a Markdown summary for one-click clipboard copy.',
    inputSchema: {
      mode: z.enum(['stats', 'context', 'handoff']).optional(),
      lang: z.enum(['zh', 'en']).optional(),
      conversationId: z.string().optional(),
      range: z.string().optional(),
      date: z.string().optional(),
      model: z.string().optional(),
      workspace: z.string().optional(),
      source: z.string().optional(),
      search: z.string().optional(),
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args = {}) => {
    const statsMod = await getStatsModule();
    const lang = args.lang || null;
    if (args.mode === 'handoff') {
      const brief = await statsMod.generateSessionHandoffBrief(args.conversationId || null, lang);
      return {
        content: [{ type: 'text', text: brief.markdown }],
        structuredContent: { markdown: brief.markdown, filesCount: brief.filesCount || 0 },
      };
    }
    if (args.mode === 'context') {
      const ctx = await statsMod.analyzeConversationContext(args.conversationId || null);
      const markdown = statsMod.renderContextMarkdown(ctx, lang);
      return {
        content: [{ type: 'text', text: markdown }],
        structuredContent: { markdown },
      };
    }
    const opts = parseQueryOptions(args, statsMod);
    const stats = await statsMod.collectTokenStats(opts);
    const markdown = statsMod.renderMarkdownReport(stats, lang);
    return {
      content: [{ type: 'text', text: markdown }],
      structuredContent: { markdown },
    };
  }
);

// 6. App-only custom pricing save tool (writes ${PLUGIN_DATA}/pricing.json atomically).
registerAppTool(
  server,
  'get_codex_sessions',
  {
    title: 'List Local Codex Sessions',
    description: 'Internal app-only tool to list local OpenAI Codex sessions with Antigravity workspace project matching.',
    inputSchema: {
      days: z.number().int().min(1).max(3650).optional(),
      search: z.string().optional(),
      workspace: z.string().optional(),
      minTurns: z.number().int().min(0).max(500).optional(),
      includeTmp: z.boolean().optional(),
      conversationId: z.string().optional(),
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args = {}) => {
    const [statsMod, runnerMod] = await Promise.all([getStatsModule(), getCodexRunnerModule()]);
    const res = await statsMod.listCodexSessionsRich({
      days: args.days ?? null,
      search: args.search || '',
      workspace: args.workspace || '',
      minTurns: args.minTurns || 0,
      includeTmp: Boolean(args.includeTmp),
    });
    res.codexCli = await runnerMod.detectCodexCliAsync();
    res.bindings = runnerMod.listWorkspaceCodexBindings();
    const uiPrefs = statsMod.getUiPrefs();
    res.codexCollabEnabled = uiPrefs.codexCollabEnabled !== false;
    res.codexAutoSyncMinutes = uiPrefs.codexAutoSyncMinutes || 0;
    res.serverVersion = SERVER_VERSION;
    let currentConvId = String(args.conversationId || '').trim();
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
    return {
      content: [{ type: 'text', text: `ok (${res.totalMatched} codex sessions)` }],
      structuredContent: res,
    };
  }
);

registerAppTool(
  server,
  'codex_status',
  {
    title: 'Check Local OpenAI Codex CLI Status',
    description:
      'Check whether the local OpenAI Codex CLI (`codex`) is installed and ready to receive delegated tasks from Antigravity.',
    inputSchema: {},
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async () => {
    const runnerMod = await getCodexRunnerModule();
    const st = await runnerMod.detectCodexCliAsync({ force: true });
    const authTag = st.authenticated ? 'auth ok' : 'not logged in — run `codex login`';
    const text = st.available
      ? `OpenAI Codex CLI ready: ${st.binPath}${st.version ? ` (${st.version})` : ''} [${authTag}]`
      : `OpenAI Codex CLI not found. ${st.installHint}`;
    return {
      content: [{ type: 'text', text }],
      structuredContent: { ...st, bindings: runnerMod.listWorkspaceCodexBindings() },
    };
  }
);

registerAppTool(
  server,
  'get_codex_run_status',
  {
    title: 'Get Live OpenAI Codex Run Status',
    description:
      'Inspect live progress, recent commands, modified files, and status of an active or most-recent Codex delegated run.',
    inputSchema: {
      runId: z.string().optional().describe('Optional runId returned by send_to_codex; defaults to the active or most recent run.'),
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async (args = {}) => {
    const runnerMod = await getCodexRunnerModule();
    const run = runnerMod.getCodexRunStatus(args.runId || '');
    return {
      content: [{ type: 'text', text: run ? `${run.runId}: ${run.status} (${Math.round(run.durationMs / 1000)}s)` : 'no_runs' }],
      structuredContent: { run, recentRuns: runnerMod.listCodexRuns(5) },
    };
  }
);

registerAppTool(
  server,
  'cancel_codex_run',
  {
    title: 'Cancel Active OpenAI Codex Run',
    description: 'Cooperatively stop an active Codex delegated task.',
    inputSchema: {
      runId: z.string().optional().describe('Optional runId to cancel; defaults to the currently running task.'),
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async (args = {}) => {
    const runnerMod = await getCodexRunnerModule();
    const res = runnerMod.cancelCodexRun(args.runId || '');
    return {
      content: [{ type: 'text', text: res.ok ? `Cancelled ${res.runId}` : res.error || 'Nothing to cancel' }],
      structuredContent: res,
    };
  }
);

registerAppTool(
  server,
  'unbind_codex_workspace',
  {
    title: 'Unbind Workspace Codex Session',
    description: 'Internal app-only tool to clear the persisted workspace -> Codex session binding.',
    inputSchema: {
      cwd: z.string().min(1),
      conversationId: z.string().optional(),
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args = {}) => {
    const runnerMod = await getCodexRunnerModule();
    const removed = runnerMod.clearWorkspaceCodexBinding(args.cwd, {
      conversationId: args.conversationId || '',
    });
    return {
      content: [{ type: 'text', text: removed ? 'unbound' : 'not_found' }],
      structuredContent: { ok: true, removed, bindings: runnerMod.listWorkspaceCodexBindings() },
    };
  }
);

registerAppTool(
  server,
  'send_to_codex',
  {
    title: 'Delegate Task or Send Message to OpenAI Codex',
    description:
      'Delegate an implementation or test task from Antigravity to local OpenAI Codex CLI (`codex app-server --stdio` / `codex queue` / `codex exec`). HARD GATE: Only runs automatically when the current Antigravity conversation is already 1:1 linked to a Codex session (reusing that linked session). If the current conversation is NOT linked yet, this tool BLOCKS unless the user explicitly asked/confirmed to create a new Codex session (`createNewAndBind: true`), which immediately creates and 1:1 binds the new Codex thread.',
    inputSchema: {
      prompt: z
        .string()
        .min(1)
        .describe('Clear, actionable task or follow-up instruction for Codex to execute.'),
      constraints: z
        .string()
        .optional()
        .describe('Optional scope guardrails / red lines. NOTE: Codex cannot see Antigravity <user_rules>; when starting a new Codex session, pass any relevant active user rules or red lines here.'),
      acceptanceCriteria: z
        .string()
        .optional()
        .describe('Optional verification commands or acceptance checks Codex must run before finishing.'),
      structuredReceipt: z
        .boolean()
        .optional()
        .describe('Append a compact 3-line structured delivery receipt instruction to Codex (default true).'),
      sessionId: z
        .string()
        .optional()
        .describe('Optional existing Codex session ID, ID prefix, or #1..#60 index. When the current Antigravity chat is already 1:1 bound, the bound Codex session is reused automatically.'),
      conversationId: z
        .string()
        .optional()
        .describe('Current Antigravity conversation ID (auto-detected from active hook state if omitted).'),
      createNewAndBind: z
        .boolean()
        .optional()
        .describe('Set true ONLY when the current Antigravity chat is unbound AND the user explicitly requested or confirmed creating a brand-new Codex session and automatically 1:1 binding it to this chat.'),
      newSession: z
        .boolean()
        .optional()
        .describe('Alias for creating a new Codex thread; requires explicit user confirmation via `createNewAndBind: true` on unbound chats.'),
      cwd: z
        .string()
        .optional()
        .describe('Target workspace directory path. Auto-inferred from the session workspace when resuming.'),
      sandbox: z
        .enum(['read-only', 'workspace-write'])
        .optional()
        .describe('Codex sandbox level: "read-only" (default, safe inspection) or "workspace-write" (allow editing workspace files & running tests).'),
      model: z
        .string()
        .optional()
        .describe('Optional Codex model override (e.g. "gpt-5-codex").'),
      async: z
        .boolean()
        .optional()
        .describe('Set true for long tasks to start Codex in the background and return `runId` immediately instead of blocking.'),
      timeoutSec: z
        .number()
        .int()
        .min(10)
        .max(600)
        .optional()
        .describe('Maximum execution time in seconds (default 180, max 600).'),
      lang: z.enum(['zh', 'en']).optional(),
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async (args = {}) => {
    const [statsMod, runnerMod] = await Promise.all([getStatsModule(), getCodexRunnerModule()]);
    const zh = (args.lang || statsMod.resolveLang()) !== 'en';
    if (!statsMod.isCodexCollabEnabled()) {
      const msg = zh
        ? 'Codex 双向协同派单功能当前已在 Token Tracker 设置中关闭。如需使用，请在 Codex 工作台顶栏重新开启「允许派活 Codex」开关。'
        : 'Codex collaboration delegation is currently disabled in Token Tracker settings. Re-enable the "Codex Dispatch: ON" switch in the Codex Workbench header to use it.';
      return {
        content: [{ type: 'text', text: msg }],
        structuredContent: { ok: false, disabled: true, error: msg },
      };
    }

    // Resolve active Antigravity conversation ID & workspace (explicit arg, SQLite workspace_uris, or PreInvocation hook)
    let effectiveConvId = String(args.conversationId || '').trim();
    let hookActiveCwd = '';
    try {
      const activeFile = join(statsMod.getPluginDataDir(), 'active-conversation.json');
      if (existsSync(activeFile)) {
        const info = JSON.parse(readFileSync(activeFile, 'utf8'));
        if (info?.conversationId && Date.now() - Number(info.tsMs || 0) < 30 * 60_000) {
          if (!effectiveConvId) effectiveConvId = String(info.conversationId).trim();
          if (String(info.conversationId).trim() === effectiveConvId && info.cwd) {
            hookActiveCwd = String(info.cwd).trim();
          }
        }
      }
    } catch {}

    let resolvedSessionId = String(args.sessionId || '').trim().replace(/^(?:codex:|#)/i, '');
    let resolvedCwd = String(args.cwd || '').trim();
    const createNewAndBind = Boolean(args.createNewAndBind);

    // Default workspace for newly created Codex sessions = current Antigravity/Gemini conversation's workspace
    if (!resolvedCwd && effectiveConvId) {
      const agyWs = await statsMod.getAntigravityConversationWorkspace(effectiveConvId).catch(() => '');
      if (agyWs) resolvedCwd = agyWs;
      else if (hookActiveCwd) resolvedCwd = hookActiveCwd;
    }

    // Hard Gate: check whether this Antigravity conversation already has a 1:1 linked Codex session
    const rich = await statsMod.listCodexSessionsRich({ limit: 80 }).catch(() => ({ sessions: [] }));
    const existingLinks = effectiveConvId
      ? statsMod.listCodexLinksForConversation(effectiveConvId, rich.sessions || [])
      : [];

    if (!createNewAndBind && existingLinks.length > 0 && !resolvedSessionId) {
      // Bound conversation → automatically reuse its 1:1 linked Codex session
      resolvedSessionId = existingLinks[0].codexId;
      if (!resolvedCwd && existingLinks[0].workspacePath) {
        resolvedCwd = existingLinks[0].workspacePath;
      }
    } else if (!createNewAndBind && existingLinks.length === 0 && !resolvedSessionId) {
      // Unbound conversation → HARD BLOCK until user explicitly asks/confirms creating & binding a new Codex session
      const convTag = effectiveConvId ? ` (${effectiveConvId.slice(0, 8)})` : '';
      const msg = zh
        ? `已拦截派活：当前 Antigravity 对话窗口${convTag}尚未绑定任何 Codex 会话。为避免随意触发 Codex，请先明确询问用户：\n1. 是否由系统**新建一个 Codex 会话并自动与当前窗口 1:1 绑定**来执行（用户确认后请传 \`createNewAndBind: true\` 重新调用 \`send_to_codex\`）；\n2. 或者让用户先在右侧 Token Tracker → Codex 协同面板中绑定一个已有 Codex 会话。`
        : `Dispatch blocked: this Antigravity conversation${convTag} is NOT linked to any Codex session yet. Ask the user whether to:\n1. Create a brand-new Codex session and automatically 1:1 bind it to this chat (re-call \`send_to_codex\` with \`createNewAndBind: true\` after confirmation), or\n2. Link an existing Codex session in the Token Tracker Codex panel first.`;
      return {
        isError: true,
        content: [{ type: 'text', text: msg }],
        structuredContent: {
          ok: false,
          needsBindConfirmation: true,
          conversationId: effectiveConvId || null,
          error: msg,
        },
      };
    }

    if (resolvedSessionId && !createNewAndBind) {
      const sessions = await statsMod.listCodexSessions({ limit: 80, includeArchived: true });
      let matched = null;
      if (/^\d+$/.test(resolvedSessionId)) {
        const idx = parseInt(resolvedSessionId, 10) - 1;
        if (idx >= 0 && idx < sessions.length) matched = sessions[idx];
      } else {
        const q = resolvedSessionId.toLowerCase();
        matched =
          sessions.find((s) => s.rawId.toLowerCase() === q) ||
          sessions.find((s) => s.rawId.toLowerCase().startsWith(q));
      }
      if (matched) {
        resolvedSessionId = matched.rawId;
        if (!resolvedCwd && matched.workspacePath) resolvedCwd = matched.workspacePath;
      }
    }

    const dispatchParts = [String(args.prompt || '').trim()];
    const isNewCodexThread = Boolean(createNewAndBind || args.newSession || !resolvedSessionId);
    if (isNewCodexThread && resolvedCwd) {
      // Auto-sync Antigravity-specific workspace rules (.antigravityrules, .agents/rules/*.md)
      // on new Codex thread creation (Codex natively reads AGENTS.md, but not Antigravity rule files).
      try {
        const ruleChunks = [];
        const agyRulesFile = join(resolvedCwd, '.antigravityrules');
        if (existsSync(agyRulesFile)) {
          const txt = readFileSync(agyRulesFile, 'utf8').trim();
          if (txt) ruleChunks.push(`[.antigravityrules]\n${txt}`);
        }
        const rulesDir = join(resolvedCwd, '.agents', 'rules');
        if (existsSync(rulesDir)) {
          const files = readdirSync(rulesDir)
            .filter((f) => /\.md$/i.test(f))
            .sort()
            .slice(0, 6);
          for (const f of files) {
            const txt = readFileSync(join(rulesDir, f), 'utf8').trim();
            if (txt) ruleChunks.push(`[.agents/rules/${f}]\n${txt}`);
          }
        }
        if (ruleChunks.length > 0) {
          const combined = ruleChunks.join('\n\n');
          const masked = typeof statsMod.maskSecrets === 'function' ? statsMod.maskSecrets(combined) : combined;
          const digest = masked.length > 1500 ? masked.slice(0, 1500) + '\n…(truncated)' : masked;
          dispatchParts.push(
            zh
              ? `\n\n### 工作区规则约束（同步自 Antigravity）\n${digest}`
              : `\n\n### Workspace Rules (Synced from Antigravity)\n${digest}`
          );
        }
      } catch {}
    }
    if (args.constraints && String(args.constraints).trim()) {
      dispatchParts.push(
        zh
          ? `\n\n### 约束与边界\n${String(args.constraints).trim()}`
          : `\n\n### Scope Constraints & Guardrails\n${String(args.constraints).trim()}`
      );
    }
    if (args.acceptanceCriteria && String(args.acceptanceCriteria).trim()) {
      dispatchParts.push(
        zh
          ? `\n\n### 验收标准\n${String(args.acceptanceCriteria).trim()}`
          : `\n\n### Acceptance Criteria\n${String(args.acceptanceCriteria).trim()}`
      );
    }
    if (args.structuredReceipt !== false) {
      dispatchParts.push(
        zh
          ? '\n\n> **交付回执要求**：完成后请在回复末尾附 3 行结构化回执（无内容写「无」，禁止编造）：\n> - **改动文件**：`路径 · 动作 · 要点`\n> - **验证结果**：实际运行的命令与通过/失败状态\n> - **未决风险 / 已排除方案**：仅写有明确证据的项（格式「不采用 X（原因：Y）」；无则写「无」）'
          : '\n\n> **Delivery Receipt**: End your final reply with a 3-line structured receipt (write "None" if N/A; never fabricate):\n> - **Files Changed**: `path · action · summary`\n> - **Verification**: Exact commands run and pass/fail status\n> - **Open Risks / Rejected Approaches**: Evidence-backed items only (`Avoid X (reason: Y)`; otherwise "None")'
      );
    }
    const taskOpts = {
      prompt: dispatchParts.join(''),
      cwd: resolvedCwd,
      sessionId: createNewAndBind ? '' : resolvedSessionId,
      conversationId: effectiveConvId,
      newSession: Boolean(createNewAndBind || args.newSession),
      sandbox: args.sandbox || 'read-only',
      model: args.model || '',
      timeoutMs: (args.timeoutSec || 180) * 1000,
    };

    if (args.async) {
      const started = await runnerMod.startCodexTaskAsync(taskOpts);
      return {
        content: [{ type: 'text', text: started.ok ? started.message : started.error || 'Failed to start Codex task' }],
        structuredContent: started,
      };
    }

    const res = await runnerMod.runCodexTask(taskOpts);
    if (res?.ok && res.sessionId && effectiveConvId) {
      const link = statsMod.ensureCodexPairLink({
        agyConvId: effectiveConvId,
        codexId: res.sessionId,
      });
      if (link?.pairId) {
        res.pairId = link.pairId;
        res.autoBound = { agyConvId: effectiveConvId, codexId: res.sessionId, pairId: link.pairId };
        // Symmetrical two-way rename: Antigravity -> `[Codex #N]`, Codex -> `[AGY #N]`
        for (const oldAid of link.displacedAgyConvIds || []) {
          await statsMod.renameAntigravityConversation?.({ conversationId: oldAid, pairId: null });
        }
        await statsMod.renameAntigravityConversation?.({
          conversationId: effectiveConvId,
          pairId: link.pairId,
        });
        try {
          const baseTitle = String(args.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 48) || `Chat ${effectiveConvId.slice(0, 8)}`;
          const nextTitle = runnerMod.formatCodexPairTitle(baseTitle, link.pairId);
          await runnerMod.renameCodexThread({
            threadId: res.sessionId,
            name: nextTitle,
            cwd: resolvedCwd || '',
          });
        } catch {}
      }
    }
    const resolvedLang = args.lang || (typeof statsMod.resolveLang === 'function' ? statsMod.resolveLang() : 'en');
    const md = runnerMod.renderCodexRunMarkdown(res, resolvedLang);
    const bindNote = res?.autoBound
      ? zh
        ? `\n\n> 🔗 已自动将新 Codex 会话 \`#${String(res.autoBound.codexId).slice(0, 8)}\` 与当前 Antigravity 窗口完成 1:1 绑定（\`[AGY #${res.autoBound.pairId}]\`）。`
        : `\n\n> 🔗 Automatically 1:1 bound Codex session \`#${String(res.autoBound.codexId).slice(0, 8)}\` to this Antigravity chat (\`[AGY #${res.autoBound.pairId}]\`).`
      : '';
    return {
      content: [{ type: 'text', text: md + bindNote }],
      structuredContent: res,
    };
  }
);

registerAppTool(
  server,
  'codex_review_changes',
  {
    title: 'Second-Opinion Code Review via OpenAI Codex (Read-Only)',
    description:
      'Run a strictly read-only, cross-model independent Code Review on current uncommitted git changes (or against baseRef) using local OpenAI Codex CLI, returning P0/P1/P2 findings.',
    inputSchema: {
      cwd: z.string().optional().describe('Git workspace directory path to review.'),
      baseRef: z.string().optional().describe('Optional git base ref (e.g. "main" or "HEAD~1") to diff against instead of uncommitted changes.'),
      focus: z.string().optional().describe('Optional specific review focus (e.g. concurrency, SQL injection, edge cases).'),
      model: z.string().optional().describe('Optional Codex model override.'),
      lang: z.enum(['zh', 'en']).optional(),
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async (args = {}) => {
    const [statsMod, runnerMod] = await Promise.all([getStatsModule(), getCodexRunnerModule()]);
    const resolvedLang = args.lang || (typeof statsMod.resolveLang === 'function' ? statsMod.resolveLang() : 'en');
    if (!statsMod.isCodexCollabEnabled()) {
      const msg = resolvedLang !== 'en'
        ? 'Codex 协同工作开关当前为 OFF，请在 Codex 工作台顶栏开启后再发起独立 Review。'
        : 'Codex collaboration switch is currently OFF. Enable it in the Codex Workbench header to run Second-Opinion Review.';
      return {
        content: [{ type: 'text', text: msg }],
        structuredContent: { ok: false, disabled: true, error: msg },
      };
    }
    const res = await runnerMod.runCodexSecondOpinionReview({
      cwd: args.cwd || '',
      baseRef: args.baseRef || '',
      focus: args.focus || '',
      model: args.model || '',
      lang: resolvedLang,
    });
    const text = res.noChanges
      ? res.reply
      : runnerMod.renderCodexRunMarkdown(res, resolvedLang);
    return {
      content: [{ type: 'text', text }],
      structuredContent: res,
    };
  }
);

registerAppTool(
  server,
  'sync_codex_delta',
  {
    title: 'Pull New Codex Messages Since Last Sync (Incremental Delta)',
    description:
      'Extract only new messages added to a local Codex session since its last migration/sync watermark, so an already-migrated Antigravity conversation can stay in sync without re-sending full history.',
    inputSchema: {
      id: z.string().describe('Codex session ID, ID prefix, or #1..#60 index.'),
      agyConvId: z.string().optional().describe('Optional Antigravity conversation ID for independent N:M sync watermark.'),
      sinceMessageCount: z.number().int().min(0).optional().describe('Optional explicit message index watermark override.'),
      updateWatermark: z.boolean().optional().describe('Advance the persisted sync watermark (default true).'),
      lang: z.enum(['zh', 'en']).optional(),
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async (args = {}) => {
    const statsMod = await getStatsModule();
    const res = await statsMod.getCodexSessionDelta(args.id || '1', {
      agyConvId: args.agyConvId || '',
      sinceMessageCount: typeof args.sinceMessageCount === 'number' ? args.sinceMessageCount : null,
      updateWatermark: args.updateWatermark !== false,
      lang: args.lang || null,
    });
    return {
      content: [{ type: 'text', text: res.found ? res.deltaPrompt : res.error || 'Codex session not found' }],
      structuredContent: res,
    };
  }
);

registerAppTool(
  server,
  'get_codex_detail',
  {
    title: 'Get Local Codex Session Preview',
    description: 'Internal app-only tool to inspect a single Codex session preview and warm-up handoff prompt.',
    inputSchema: {
      id: z.string(),
      lang: z.enum(['zh', 'en']).optional(),
      intent: z.enum(['warmup', 'resume']).optional(),
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args = {}) => {
    const statsMod = await getStatsModule();
    const res = await statsMod.getCodexSessionPreview(args.id || '1', args.lang || null, {
      intent: args.intent || 'warmup',
    });
    return {
      content: [{ type: 'text', text: res.found ? `ok (${res.meta?.rawId?.slice(0, 8)})` : 'not_found' }],
      structuredContent: res,
    };
  }
);

registerAppTool(
  server,
  'manage_codex_link',
  {
    title: 'Manage Per-Conversation Codex Pairing & Auto-Sync Interval',
    description: 'Internal app-only tool to bind/update/unbind an Antigravity conversation ↔ Codex session link, set per-chat autoSyncMinutes, or read last whoami ping.',
    inputSchema: {
      action: z.enum(['bind', 'update', 'unbind', 'read_whoami']),
      agyConvId: z.string().optional(),
      codexId: z.string().optional(),
      autoSyncMinutes: z.number().int().min(0).max(1440).nullable().optional(),
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args = {}) => {
    const [statsMod, runnerMod] = await Promise.all([getStatsModule(), getCodexRunnerModule()]);
    if (args.action === 'read_whoami') {
      let info = null;
      try {
        const p = join(statsMod.getPluginDataDir(), 'last-whoami.json');
        if (existsSync(p)) info = JSON.parse(readFileSync(p, 'utf8'));
      } catch {}
      return {
        content: [{ type: 'text', text: info?.conversationId || 'none' }],
        structuredContent: { ok: Boolean(info?.conversationId), ...(info || {}) },
      };
    }
    let result = null;
    let renamed = null;
    const preRich = await statsMod.listCodexSessionsRich({ limit: 80 });
    const targetSession = (preRich.sessions || []).find(
      (s) => String(s.rawId || '').toLowerCase() === String(args.codexId || '').toLowerCase()
    );
    if (args.action === 'unbind') {
      const removed = statsMod.removeCodexPairLink({ agyConvId: args.agyConvId || '', codexId: args.codexId || '' });
      result = { ok: true, removed };
      if (removed && args.agyConvId) {
        await statsMod.renameAntigravityConversation?.({ conversationId: args.agyConvId, pairId: null });
      }
      if (removed && targetSession) {
        const afterRich = await statsMod.listCodexSessionsRich({ limit: 80 });
        const afterSess = (afterRich.sessions || []).find(
          (s) => String(s.rawId || '').toLowerCase() === String(args.codexId || '').toLowerCase()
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
        agyConvId: args.agyConvId || '',
        codexId: args.codexId || '',
        autoSyncMinutes: args.autoSyncMinutes === undefined ? undefined : args.autoSyncMinutes,
      });
      result = { ok: Boolean(linked), link: linked };
      if (args.action === 'bind' && linked?.pairId) {
        for (const oldAid of linked.displacedAgyConvIds || []) {
          await statsMod.renameAntigravityConversation?.({ conversationId: oldAid, pairId: null });
        }
        if (args.agyConvId) {
          await statsMod.renameAntigravityConversation?.({
            conversationId: args.agyConvId,
            pairId: linked.pairId,
          });
        }
        // Restore original titles on any displaced Codex thread(s) from strict 1:1 re-binding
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
      statsMod.listRecentAntigravityConversations({ limit: 40, ensureConvId: args.agyConvId || '' }).catch(() => []),
    ]);
    const links = args.agyConvId ? statsMod.listCodexLinksForConversation(args.agyConvId, rich.sessions || []) : [];
    const allCodexLinks = statsMod.listAllCodexLinks(rich.sessions || [], recentAgy);
    return {
      content: [{ type: 'text', text: `ok (${args.action})` }],
      structuredContent: { ...result, ...(renamed ? { renamed } : {}), currentConvLinks: links, allCodexLinks },
    };
  }
);

registerAppTool(
  server,
  'save_ui_prefs',
  {
    title: 'Save Token Tracker UI Preferences',
    description: 'Internal app-only tool to persist Token Tracker UI language and Codex collaboration toggle.',
    inputSchema: {
      lang: z.enum(['zh', 'en']).optional(),
      codexCollabEnabled: z.boolean().optional(),
      codexAutoSyncMinutes: z.number().int().min(0).max(1440).optional(),
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args = {}) => {
    const statsMod = await getStatsModule();
    const saved = statsMod.saveUiPrefs(args || {});
    return {
      content: [{ type: 'text', text: `Saved UI prefs (lang=${saved.lang || 'auto'}, codexCollab=${saved.codexCollabEnabled})` }],
      structuredContent: { ok: true, ...saved },
    };
  }
);

registerAppTool(
  server,
  'save_pricing_config',
  {
    title: 'Save Custom Model Pricing',
    description: 'Internal app-only tool to save custom model pricing overrides to pricing.json.',
    inputSchema: {
      models: z
        .record(
          z.object({
            input: z.number().min(0),
            cacheRead: z.number().min(0),
            output: z.number().min(0),
          })
        )
        .default({}),
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args = {}) => {
    const { savePricingOverrides } = await getStatsModule();
    const saved = savePricingOverrides(args.models || {});
    return {
      content: [{ type: 'text', text: `Saved ${Object.keys(saved.models).length} pricing overrides to ${saved.path}` }],
      structuredContent: { ok: true, ...saved },
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
