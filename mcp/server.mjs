#!/usr/bin/env node
/**
 * Token Tracker MCP App Server.
 *
 * Exposes the Token Tracker interactive dashboard as an Antigravity MCP App
 * with a `global` entrypoint (launchable directly from Plugins in the left
 * sidebar, full-page, without needing a conversation).
 *
 * Reuses ../scripts/token_stats.mjs and ../sidecars/token_dashboard/* as the
 * single source of truth for both data computation and UI rendering.
 */
import { readFileSync, statSync } from 'node:fs';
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
const DASHBOARD_DIR = join(PLUGIN_ROOT, 'sidecars', 'token_dashboard');
const BRIDGE_BUNDLE_PATH = join(MCP_DIR, 'dist', 'bridge.bundle.js');

const APP_URI = 'ui://token-tracker/dashboard.html';

let cachedStatsModule = null;
let cachedStatsMtime = 0;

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

function parseQueryOptions(data = {}) {
  const range = String(data.range || 'today').toLowerCase();
  const date =
    typeof data.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.date)
      ? data.date
      : null;
  const model =
    typeof data.model === 'string' && data.model.trim() ? data.model.trim() : null;
  const workspace =
    typeof data.workspace === 'string' && data.workspace.trim()
      ? data.workspace.trim()
      : null;
  const search =
    typeof data.search === 'string' && data.search.trim() ? data.search.trim() : null;

  let days = null;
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
  return { days, date, model, workspace, search, topConversationsLimit: 30 };
}

function escapeInlineScript(code) {
  return code.replace(/<\/script/gi, '<\\/script');
}

function escapeInlineStyle(css) {
  return css.replace(/<\/style/gi, '<\\/style');
}

function buildSelfContainedHtml() {
  const rawHtml = readFileSync(join(DASHBOARD_DIR, 'index.html'), 'utf-8');
  const rawCss = readFileSync(join(DASHBOARD_DIR, 'styles.css'), 'utf-8');
  const rawAppJs = readFileSync(join(DASHBOARD_DIR, 'app.js'), 'utf-8');
  const bridgeJs = readFileSync(BRIDGE_BUNDLE_PATH, 'utf-8');

  const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(rawHtml);
  const bodyContent = (bodyMatch ? bodyMatch[1] : rawHtml).replace(
    /<script\s+src="\/app\.js[^"]*"\s*><\/script>/gi,
    ''
  );

  // Map MCP Apps host CSS tokens (--color-*, --font-sans) onto Token Tracker's
  // theme variables, plus give the full-page global view comfortable breathing room.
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

html.mcp-global .container {
  max-width: 960px;
  padding: 20px 24px 40px;
}

html.mcp-global .topbar {
  padding: 12px 24px;
}
`;

  return `<!DOCTYPE html>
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
}

const server = new McpServer({
  name: 'token-tracker-dashboard',
  version: '1.0.0',
});

// 1. Self-contained UI resource (fetched fresh on each open, <= 10 MiB).
registerAppResource(
  server,
  'Token Tracker Dashboard',
  APP_URI,
  {
    description:
      'Interactive Antigravity token usage dashboard with 30-day heatmap, model breakdown, project attribution, and session trees.',
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const html = buildSelfContainedHtml();
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  }
);

// 2. Entrypoint tool: registers Token Tracker as a `global` full-page button in
//    Antigravity's left sidebar under Plugins. All inputs are optional because
//    manual sidebar launches invoke the tool with `{}`.
registerAppTool(
  server,
  'open_token_tracker',
  {
    title: 'Token Tracker',
    description:
      'Open the interactive Token Tracker dashboard showing Antigravity token consumption by model, day, project, and conversation.',
    inputSchema: {
      range: z
        .enum(['today', '7d', '30d', 'all'])
        .optional()
        .describe('Optional initial time range (defaults to today).'),
      date: z
        .string()
        .optional()
        .describe('Optional specific date YYYY-MM-DD in local timezone.'),
      model: z.string().optional().describe('Optional model filter substring.'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          {
            type: 'global',
            title: 'Token Tracker',
          },
        ],
      },
    },
  },
  async (args = {}) => {
    const { collectTokenStats } = await getStatsModule();
    const opts = parseQueryOptions(args);
    const stats = await collectTokenStats({ ...opts, topConversationsLimit: 5 });
    const t = stats.totals;
    const hitPct = ((t.cacheHitRate || 0) * 100).toFixed(1);
    const summaryText = [
      `Token Tracker (${opts.date || args.range || 'today'}, ${stats.timezone})`,
      `Total Tokens: ${t.totalTokens.toLocaleString('en-US')} | Fresh: ${t.freshTokens.toLocaleString('en-US')} | Output: ${t.outputTokens.toLocaleString('en-US')}`,
      `Cache Hit Rate: ${hitPct}% | Calls: ${t.calls.toLocaleString('en-US')} across ${t.conversations} conversations`,
    ].join('\n');

    return {
      content: [{ type: 'text', text: summaryText }],
      structuredContent: {
        ok: true,
        initialArgs: {
          range: args.range || null,
          date: args.date || null,
          model: args.model || null,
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

// 3. App-only live data tool (hidden from model, never stored in trajectory).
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
      search: z.string().optional(),
      etag: z.string().optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args = {}) => {
    const { collectTokenStats } = await getStatsModule();
    const opts = parseQueryOptions(args);
    const stats = await collectTokenStats(opts);
    if (args.etag && args.etag === stats.etag) {
      return {
        content: [{ type: 'text', text: 'unchanged' }],
        structuredContent: { unchanged: true, etag: stats.etag },
      };
    }
    return {
      content: [{ type: 'text', text: `ok (${stats.totals.calls} calls)` }],
      structuredContent: stats,
    };
  }
);

// 4. App-only CSV export tool.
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
      search: z.string().optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args = {}) => {
    const { collectTokenStats, renderCsv } = await getStatsModule();
    const opts = parseQueryOptions(args);
    const stats = await collectTokenStats(opts);
    const csv = renderCsv(stats);
    const filename = `antigravity-tokens-${stats.today}.csv`;
    return {
      content: [{ type: 'text', text: filename }],
      structuredContent: { csv, filename },
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
