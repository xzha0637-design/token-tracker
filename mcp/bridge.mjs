/**
 * MCP App client bridge for Token Tracker.
 *
 * Bundled with esbuild into dist/bridge.bundle.js and inlined before app.js
 * inside the self-contained ui://token-tracker/dashboard.html resource.
 */
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from './mcp-app-lite.mjs';

const app = new App({ name: 'Token Tracker', version: '1.9.1' }, {});

let applyInitialArgsFn = null;
let pendingInitialArgs = null;
let localeChangeFn = null;
let lastHostLocale = null;

function applyHostCtx(ctx) {
  if (!ctx) return;
  if (ctx.theme === 'dark' || ctx.theme === 'light') {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute('data-theme', ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  if (ctx.locale && ctx.locale !== lastHostLocale) {
    lastHostLocale = ctx.locale;
    if (typeof localeChangeFn === 'function') {
      localeChangeFn(ctx.locale);
    }
  }
}

function handleInitialArgs(args) {
  if (!args || typeof args !== 'object') return;
  const hasFilter = Boolean(args.range || args.date || args.model || args.tab || args.conversationId);
  if (!hasFilter) return;
  if (typeof applyInitialArgsFn === 'function') {
    applyInitialArgsFn(args);
  } else {
    pendingInitialArgs = args;
  }
}

// Register handlers BEFORE calling app.connect() so no notification is missed.
app.onhostcontextchanged = (ctx) => {
  applyHostCtx(ctx);
};

app.ontoolinput = ({ arguments: args }) => {
  handleInitialArgs(args);
};

app.ontoolresult = (result) => {
  const sc = result?.structuredContent;
  if (sc && typeof sc === 'object' && sc.initialArgs) {
    handleInitialArgs(sc.initialArgs);
  }
};

const connectPromise = app
  .connect()
  .then(() => {
    const ctx = app.getHostContext();
    applyHostCtx(ctx);
    const caps = app.getHostCapabilities();
    if (!caps?.message) {
      document.documentElement.classList.add('mcp-global');
    }
    return true;
  })
  .catch((err) => {
    console.error('[Token Tracker MCP App] connect failed:', err);
    return false;
  });

function parseStatsArgs(urlStr) {
  const u = new URL(urlStr, 'http://localhost');
  const args = {};
  for (const key of ['range', 'date', 'model', 'workspace', 'source', 'search', 'etag', 'forceRescan']) {
    const val = u.searchParams.get(key);
    if (val !== null && val !== '') {
      args[key] = key === 'forceRescan' ? val === '1' || val === 'true' : val;
    }
  }
  return args;
}

async function mcpFetch(urlStr, init = {}) {
  const connected = await connectPromise;
  if (!connected) {
    return {
      ok: false,
      status: 503,
      json: async () => ({ error: 'MCP App bridge not connected' }),
    };
  }

  const u = new URL(urlStr, 'http://localhost');
  if (u.pathname === '/api/stats') {
    const args = parseStatsArgs(urlStr);
    const result = await app.callServerTool({
      name: 'get_token_stats',
      arguments: args,
    });
    if (result?.isError) {
      const msg = result.content?.[0]?.text || 'Failed to load token stats';
      return {
        ok: false,
        status: 500,
        json: async () => ({ error: msg }),
      };
    }
    let payload = result?.structuredContent;
    if (!payload) {
      const text = result?.content?.find((c) => c.type === 'text')?.text;
      if (text) payload = JSON.parse(text);
    }
    return {
      ok: true,
      status: 200,
      json: async () => payload || {},
    };
  }

  if (u.pathname === '/api/context') {
    const args = {};
    const convId = u.searchParams.get('conversationId');
    const etag = u.searchParams.get('etag');
    if (convId) args.conversationId = convId;
    if (etag) args.etag = etag;
    const result = await app.callServerTool({
      name: 'get_conversation_context',
      arguments: args,
    });
    if (result?.isError) {
      const msg = result.content?.[0]?.text || 'Failed to load conversation context';
      return {
        ok: false,
        status: 500,
        json: async () => ({ error: msg }),
      };
    }
    const payload = result?.structuredContent || {};
    return {
      ok: true,
      status: 200,
      json: async () => payload,
    };
  }

  if (u.pathname === '/api/codex/sessions') {
    const args = {};
    const daysRaw = u.searchParams.get('days');
    if (daysRaw && Number(daysRaw) > 0) args.days = Number(daysRaw);
    const search = u.searchParams.get('search');
    if (search) args.search = search;
    const workspace = u.searchParams.get('workspace');
    if (workspace) args.workspace = workspace;
    const minTurns = u.searchParams.get('minTurns');
    if (minTurns && Number(minTurns) > 0) args.minTurns = Number(minTurns);
    if (u.searchParams.get('includeTmp') === '1') args.includeTmp = true;
    const convId = u.searchParams.get('conversationId');
    if (convId) args.conversationId = convId;
    const result = await app.callServerTool({
      name: 'get_codex_sessions',
      arguments: args,
    });
    if (result?.isError) {
      return { ok: false, status: 500, json: async () => ({ error: result.content?.[0]?.text || 'Failed' }) };
    }
    return { ok: true, status: 200, json: async () => result?.structuredContent || {} };
  }

  if (u.pathname === '/api/codex/detail') {
    const id = u.searchParams.get('id') || '1';
    const args = { id };
    const lang = u.searchParams.get('lang');
    if (lang) args.lang = lang;
    const depth = u.searchParams.get('depth');
    if (depth === 'compact' || depth === 'deep' || depth === 'full') args.depth = depth;
    const intent = u.searchParams.get('intent');
    if (intent === 'warmup' || intent === 'resume') args.intent = intent;
    const result = await app.callServerTool({
      name: 'get_codex_detail',
      arguments: args,
    });
    if (result?.isError) {
      return { ok: false, status: 500, json: async () => ({ error: result.content?.[0]?.text || 'Failed' }) };
    }
    return { ok: true, status: 200, json: async () => result?.structuredContent || {} };
  }

  if (u.pathname === '/api/codex/send') {
    let body = {};
    try {
      body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body || {};
    } catch {}
    const result = await app.callServerTool(
      {
        name: 'send_to_codex',
        arguments: body,
      },
      620_000
    );
    if (result?.isError) {
      return { ok: false, status: 500, json: async () => ({ ok: false, error: result.content?.[0]?.text || 'Failed' }) };
    }
    return { ok: true, status: 200, json: async () => result?.structuredContent || {} };
  }

  if (u.pathname === '/api/codex/run-status') {
    const runId = u.searchParams.get('runId') || undefined;
    const result = await app.callServerTool({
      name: 'get_codex_run_status',
      arguments: runId ? { runId } : {},
    });
    return { ok: !result?.isError, status: result?.isError ? 500 : 200, json: async () => result?.structuredContent || {} };
  }

  if (u.pathname === '/api/codex/cancel') {
    let body = {};
    try {
      body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body || {};
    } catch {}
    const result = await app.callServerTool({
      name: 'cancel_codex_run',
      arguments: body,
    });
    return { ok: !result?.isError, status: result?.isError ? 500 : 200, json: async () => result?.structuredContent || {} };
  }

  if (u.pathname === '/api/codex/unbind') {
    let body = {};
    try {
      body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body || {};
    } catch {}
    const result = await app.callServerTool({
      name: 'unbind_codex_workspace',
      arguments: body,
    });
    return { ok: !result?.isError, status: result?.isError ? 500 : 200, json: async () => result?.structuredContent || {} };
  }

  if (u.pathname === '/api/codex/review') {
    let body = {};
    try {
      body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body || {};
    } catch {}
    const result = await app.callServerTool(
      {
        name: 'codex_review_changes',
        arguments: body,
      },
      620_000
    );
    return { ok: !result?.isError, status: result?.isError ? 500 : 200, json: async () => result?.structuredContent || {} };
  }

  if (u.pathname === '/api/codex/delta') {
    const id = u.searchParams.get('id') || '1';
    const lang = u.searchParams.get('lang') || undefined;
    const agyConvId = u.searchParams.get('agyConvId') || undefined;
    const result = await app.callServerTool({
      name: 'sync_codex_delta',
      arguments: { id, ...(lang ? { lang } : {}), ...(agyConvId ? { agyConvId } : {}) },
    });
    return { ok: !result?.isError, status: result?.isError ? 500 : 200, json: async () => result?.structuredContent || {} };
  }

  if (u.pathname === '/api/codex/link') {
    let body = {};
    try {
      body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body || {};
    } catch {}
    const result = await app.callServerTool({
      name: 'manage_codex_link',
      arguments: body,
    });
    return { ok: !result?.isError, status: result?.isError ? 500 : 200, json: async () => result?.structuredContent || {} };
  }

  if (u.pathname === '/api/prefs') {
    let body = {};
    try {
      body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body || {};
    } catch {}
    const result = await app.callServerTool({
      name: 'save_ui_prefs',
      arguments: body,
    });
    return { ok: !result?.isError, status: result?.isError ? 500 : 200, json: async () => result?.structuredContent || {} };
  }

  return {
    ok: false,
    status: 404,
    json: async () => ({ error: `Unsupported endpoint: ${u.pathname}` }),
  };
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function exportCsv(opts = {}) {
  const connected = await connectPromise;
  if (!connected) return false;
  const cleanArgs = {};
  for (const [k, v] of Object.entries(opts)) {
    if (v !== undefined && v !== null && v !== '') {
      cleanArgs[k] = String(v);
    }
  }
  const result = await app.callServerTool({
    name: 'export_token_csv',
    arguments: cleanArgs,
  });
  if (result?.isError) return false;
  const sc = result?.structuredContent;
  const csv = sc?.csv || result?.content?.find((c) => c.type === 'text')?.text || '';
  const filename = sc?.filename || 'antigravity-tokens.csv';
  if (!csv) return false;

  // Prefer host-mediated downloadFile if advertised.
  if (app.getHostCapabilities()?.downloadFile) {
    try {
      const dl = await app.downloadFile({
        contents: [
          {
            type: 'resource',
            resource: {
              uri: `file:///${filename}`,
              mimeType: 'text/csv',
              text: csv,
            },
          },
        ],
      });
      if (!dl?.isError) return true;
    } catch {
      // Fallback to Blob download below
    }
  }

  try {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
    return true;
  } catch {
    return copyText(csv);
  }
}

async function copyMarkdown(opts = {}) {
  const connected = await connectPromise;
  if (!connected) return false;
  const cleanArgs = {};
  for (const [k, v] of Object.entries(opts)) {
    if (v !== undefined && v !== null && v !== '') {
      cleanArgs[k] = String(v);
    }
  }
  const result = await app.callServerTool({
    name: 'export_token_markdown',
    arguments: cleanArgs,
  });
  if (result?.isError) return false;
  const md =
    result?.structuredContent?.markdown ||
    result?.content?.find((c) => c.type === 'text')?.text ||
    '';
  if (!md) return false;
  return copyText(md);
}

async function savePricing(models = {}) {
  const connected = await connectPromise;
  if (!connected) return false;
  const result = await app.callServerTool({
    name: 'save_pricing_config',
    arguments: { models },
  });
  return !result?.isError;
}

async function sendChatMessage(text, { target = 'new' } = {}) {
  const connected = await connectPromise;
  if (!connected || !text) return { ok: false };
  if (!app.getHostCapabilities()?.message) return { ok: false };
  const baseParams = {
    role: 'user',
    content: [{ type: 'text', text: String(text) }],
  };
  if (target === 'new') {
    try {
      const res = await app.sendMessage({
        ...baseParams,
        _meta: { 'com.google.antigravity/message': { target: 'new' } },
      });
      if (!res?.isError) {
        const convId = res?._meta?.['com.google.antigravity/message']?.conversationId || null;
        return { ok: true, target: 'new', conversationId: convId };
      }
    } catch {
      // Fall through cleanly to owning conversation if host rejects target:"new"
    }
  }
  try {
    const res = await app.sendMessage(baseParams);
    return { ok: !res?.isError, target: 'current', conversationId: null };
  } catch {
    return { ok: false };
  }
}

async function openConversationLink(convId) {
  const connected = await connectPromise;
  if (!connected || !convId) return false;
  if (!app.getHostCapabilities()?.openLinks) return false;
  try {
    const res = await app.openLink({ url: `conversation://${convId}` });
    return !res?.isError;
  } catch {
    return false;
  }
}

window.__TOKEN_TRACKER_MCP__ = {
  isMcpApp: true,
  app,
  ready: connectPromise,
  exportCsv,
  copyMarkdown,
  savePricing,
  copyText,
  sendChatMessage,
  openConversationLink,
  canSendMessage() {
    return Boolean(app.getHostCapabilities()?.message);
  },
  onLocaleChange(fn) {
    localeChangeFn = fn;
    if (lastHostLocale) fn(lastHostLocale);
  },
  onInitialArgs(fn) {
    applyInitialArgsFn = fn;
    if (pendingInitialArgs) {
      const args = pendingInitialArgs;
      pendingInitialArgs = null;
      fn(args);
    }
  },
};

// Expose the same fetch shim app.js already looks for on window.sidecar.
window.sidecar = {
  fetch: mcpFetch,
};
