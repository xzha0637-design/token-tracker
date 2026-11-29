/**
 * Token Tracker Native Antigravity UI Sidecar Entrypoint.
 *
 * Uses official `sidecar_sdk` (`SidecarApp`, `Response`) to serve the
 * Token Tracker & Codex Workbench directly in Antigravity's aux pane with:
 * - Zero MCP JSON-RPC overhead (direct local HTTP via `window.sidecar.fetch`)
 * - Native `window.sidecar.conversationId` auto-detection
 * - Native `window.sidecar.ui.toggleConversation()` 1-click chat jump
 * - Worker-thread hot-reload supervisor (updates never disconnect the pane)
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { Response, SidecarApp } from 'sidecar_sdk';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = join(__dirname, '..', '..');
const UI_DIR = join(PLUGIN_ROOT, 'ui');
const DIST_DIR = join(PLUGIN_ROOT, 'mcp', 'dist');
const WATCH_FILES = [
  join(__dirname, 'worker.mjs'),
  join(PLUGIN_ROOT, 'scripts', 'token_stats.mjs'),
  join(PLUGIN_ROOT, 'scripts', 'codex_runner.mjs'),
  join(PLUGIN_ROOT, 'plugin.json'),
];

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

function computeDiskSig() {
  return WATCH_FILES.map((p) => {
    try {
      const s = statSync(p);
      return `${Math.floor(s.mtimeMs)}:${s.size}`;
    } catch {
      return '0:0';
    }
  }).join('|');
}

const assetCache = new Map(); // cacheKey -> { sig, body }

function readCachedFile(filePath) {
  try {
    const s = statSync(filePath);
    const sig = `${Math.floor(s.mtimeMs)}:${s.size}`;
    const hit = assetCache.get(filePath);
    if (hit && hit.sig === sig) return hit.body;
    const body = readFileSync(filePath, 'utf8');
    assetCache.set(filePath, { sig, body });
    return body;
  } catch {
    return readFileSync(filePath, 'utf8');
  }
}

function pickFreshAsset(rawPath, minPath) {
  try {
    if (existsSync(minPath) && existsSync(rawPath)) {
      if (statSync(minPath).mtimeMs >= statSync(rawPath).mtimeMs) {
        return readCachedFile(minPath);
      }
    }
  } catch {}
  return readCachedFile(rawPath);
}

function buildSidecarHtml() {
  const htmlPath = join(UI_DIR, 'index.html');
  const raw = readCachedFile(htmlPath);
  const cacheKey = `html:${htmlPath}`;
  const sig = assetCache.get(htmlPath)?.sig || '';
  const hit = assetCache.get(cacheKey);
  if (hit && hit.sig === sig) return hit.body;
  const body = raw.replace(
    '<script src="/app.js"></script>',
    '<script src="/sidecar-bridge.js"></script>\n  <script src="/app.js"></script>'
  );
  assetCache.set(cacheKey, { sig, body });
  return body;
}

// ---------------------------------------------------------------------------
// Hot-swappable backend worker supervisor
// ---------------------------------------------------------------------------

let activeWorker = null;
let activeDiskSig = '';
let lastSigCheckMs = 0;
let workerSwapPromise = null;
let rpcSeq = 0;
const pendingRpcs = new Map();

function spawnWorker() {
  const workerUrl = new URL('./worker.mjs', import.meta.url);
  const w = new Worker(workerUrl);

  w.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'api_result' || msg.type === 'shutdown_ack') {
      const pending = pendingRpcs.get(msg.id);
      if (!pending) return;
      pendingRpcs.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.type === 'shutdown_ack' || msg.ok) {
        pending.resolve(msg.response ?? true);
      } else {
        pending.reject(new Error(msg.error || 'Sidecar worker error'));
      }
    }
  });

  w.on('exit', () => {
    for (const [id, entry] of pendingRpcs.entries()) {
      if (entry.worker === w) {
        pendingRpcs.delete(id);
        clearTimeout(entry.timer);
        entry.reject(new Error('Sidecar worker exited during request'));
      }
    }
    if (activeWorker === w) {
      activeWorker = null;
    }
  });

  w.on('error', () => {
    // Handled by exit listener
  });

  activeDiskSig = computeDiskSig();
  return w;
}

function sendToWorker(worker, payload, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    const id = ++rpcSeq;
    const timer = setTimeout(() => {
      pendingRpcs.delete(id);
      reject(new Error('Sidecar worker request timed out'));
    }, timeoutMs);
    timer.unref?.();
    pendingRpcs.set(id, { worker, timer, resolve, reject });
    try {
      worker.postMessage({ ...payload, id });
    } catch (err) {
      pendingRpcs.delete(id);
      clearTimeout(timer);
      reject(err);
    }
  });
}

async function stopWorkerGracefully(worker) {
  if (!worker) return;
  try {
    await sendToWorker(worker, { type: 'shutdown' }, 1200);
  } catch {}
  try {
    await worker.terminate();
  } catch {}
}

async function ensureFreshWorker() {
  const now = Date.now();
  if (activeWorker && now - lastSigCheckMs < 4000) {
    return activeWorker;
  }
  lastSigCheckMs = now;
  const sig = computeDiskSig();
  if (activeWorker && sig === activeDiskSig) {
    return activeWorker;
  }
  if (workerSwapPromise) {
    await workerSwapPromise;
    return activeWorker;
  }
  const prev = activeWorker;
  workerSwapPromise = (async () => {
    const next = spawnWorker();
    activeWorker = next;
    activeDiskSig = sig;
    if (prev) {
      void stopWorkerGracefully(prev);
    }
  })();
  try {
    await workerSwapPromise;
  } finally {
    workerSwapPromise = null;
  }
  return activeWorker;
}

async function forwardApi(pathname, method, data, timeoutMs = 60_000) {
  try {
    const worker = await ensureFreshWorker();
    const res = await sendToWorker(
      worker,
      { type: 'api', pathname, method, data: data || {} },
      timeoutMs
    );
    return new Response(JSON.stringify(res?.body ?? {}), {
      status: res?.status || 200,
      contentType: 'application/json; charset=utf-8',
      headers: NO_STORE_HEADERS,
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: String(err?.message || err) }),
      {
        status: 500,
        contentType: 'application/json; charset=utf-8',
        headers: NO_STORE_HEADERS,
      }
    );
  }
}

// ---------------------------------------------------------------------------
// SidecarApp HTTP Routes
// ---------------------------------------------------------------------------

const app = new SidecarApp();

app.page(
  '/',
  () =>
    new Response(buildSidecarHtml(), {
      contentType: 'text/html; charset=utf-8',
      headers: NO_STORE_HEADERS,
    })
);

app.api(
  '/sidecar-bridge.js',
  () =>
    new Response(readCachedFile(join(__dirname, 'sidecar-bridge.js')), {
      contentType: 'application/javascript; charset=utf-8',
      headers: NO_STORE_HEADERS,
    }),
  'GET'
);

app.api(
  '/app.js',
  () =>
    new Response(pickFreshAsset(join(UI_DIR, 'app.js'), join(DIST_DIR, 'app.min.js')), {
      contentType: 'application/javascript; charset=utf-8',
      headers: NO_STORE_HEADERS,
    }),
  'GET'
);

app.api(
  '/styles.css',
  () =>
    new Response(pickFreshAsset(join(UI_DIR, 'styles.css'), join(DIST_DIR, 'styles.min.css')), {
      contentType: 'text/css; charset=utf-8',
      headers: NO_STORE_HEADERS,
    }),
  'GET'
);

const API_ROUTES = [
  ['GET', '/api/health', 10_000],
  ['GET', '/api/stats', 60_000],
  ['GET', '/api/context', 30_000],
  ['GET', '/api/codex/sessions', 30_000],
  ['GET', '/api/codex/detail', 30_000],
  ['POST', '/api/codex/migrate', 120_000],
  ['POST', '/api/codex/send', 620_000],
  ['GET', '/api/codex/run-status', 15_000],
  ['POST', '/api/codex/cancel', 15_000],
  ['POST', '/api/codex/unbind', 15_000],
  ['POST', '/api/codex/review', 620_000],
  ['GET', '/api/codex/delta', 30_000],
  ['POST', '/api/codex/link', 30_000],
  ['POST', '/api/prefs', 15_000],
  ['POST', '/api/pricing', 15_000],
  ['GET', '/api/export/csv', 60_000],
  ['GET', '/api/export/markdown', 60_000],
];

for (const [method, route, timeoutMs] of API_ROUTES) {
  app.api(route, (data) => forwardApi(route, method, data, timeoutMs), method);
}

app.run();
void ensureFreshWorker();

let stopping = false;
async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  const force = setTimeout(() => process.exit(code), 1500);
  force.unref?.();
  try {
    if (activeWorker) {
      const w = activeWorker;
      activeWorker = null;
      await stopWorkerGracefully(w);
    }
  } finally {
    clearTimeout(force);
    process.exit(code);
  }
}

process.once('SIGINT', () => void shutdown(0));
process.once('SIGTERM', () => void shutdown(0));
