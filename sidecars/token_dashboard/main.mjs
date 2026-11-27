/**
 * Token Tracker Sidecar Backend.
 *
 * Read-only dashboard server built on Antigravity's sidecar_sdk.
 * Reuses ../../scripts/token_stats.mjs for incremental transcript parsing.
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATS_SCRIPT_PATH = join(__dirname, '..', '..', 'scripts', 'token_stats.mjs');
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
      cachedStatsModule = await import('../../scripts/token_stats.mjs');
    }
  }
  return cachedStatsModule;
}

const STATIC = {
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'application/javascript; charset=utf-8'],
};

function parseQueryOptions(data) {
  const range = String(data.range || '7d').toLowerCase();
  const date = typeof data.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.date) ? data.date : null;
  const model = typeof data.model === 'string' && data.model.trim() ? data.model.trim() : null;
  const workspace = typeof data.workspace === 'string' && data.workspace.trim() ? data.workspace.trim() : null;
  const search = typeof data.search === 'string' && data.search.trim() ? data.search.trim() : null;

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

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
};

const app = new SidecarApp();

app.page(
  '/',
  () =>
    new Response(readFileSync(join(__dirname, 'index.html'), 'utf-8'), {
      contentType: 'text/html; charset=utf-8',
      headers: NO_CACHE_HEADERS,
    })
);

for (const [route, [file, contentType]] of Object.entries(STATIC)) {
  app.api(
    route,
    () =>
      new Response(readFileSync(join(__dirname, file), 'utf-8'), {
        contentType,
        headers: NO_CACHE_HEADERS,
      }),
    'GET'
  );
}

app.api(
  '/api/stats',
  async (data) => {
    const { collectTokenStats } = await getStatsModule();
    const opts = parseQueryOptions(data);
    const stats = await collectTokenStats(opts);
    if (data.etag && data.etag === stats.etag) {
      return { unchanged: true, etag: stats.etag };
    }
    return stats;
  },
  'GET'
);

app.api(
  '/api/export.csv',
  async (data) => {
    const { collectTokenStats, renderCsv } = await getStatsModule();
    const opts = parseQueryOptions(data);
    const stats = await collectTokenStats(opts);
    const csv = renderCsv(stats);
    const fname = `antigravity-tokens-${stats.today}.csv`;
    return new Response(csv, {
      contentType: 'text/csv; charset=utf-8',
      headers: {
        'Content-Disposition': `attachment; filename="${fname}"`,
      },
    });
  },
  'GET'
);

app.run();
