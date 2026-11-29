/**
 * Native Antigravity Sidecar Bridge for Token Tracker.
 *
 * Preserves Antigravity's native `window.sidecar` (fetch, conversationId, ui.toggleConversation)
 * and exposes the unified `window.__TOKEN_TRACKER_MCP__` interface expected by `ui/app.js`.
 */
(function initTokenTrackerSidecarBridge() {
  function fetcher(url, init) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : window.fetch.bind(window);
    return f(url, init);
  }

  function getNativeConversationId() {
    try {
      const fromSidecar = String(window.sidecar?.conversationId || '').trim();
      if (fromSidecar) return fromSidecar;
      const params = new URLSearchParams(window.location.search || '');
      const fromUrl = String(params.get('conversationId') || '').trim();
      if (fromUrl) return fromUrl;
    } catch {}
    return '';
  }

  function readUrlInitialArgs() {
    const args = {};
    try {
      const params = new URLSearchParams(window.location.search || '');
      for (const k of ['range', 'date', 'model', 'tab', 'conversationId', 'days', 'workspace']) {
        const v = params.get(k);
        if (v) args[k] = k === 'days' ? Number(v) : v;
      }
      const nativeConv = getNativeConversationId();
      if (nativeConv && !args.conversationId) {
        args.conversationId = nativeConv;
      }
    } catch {}
    return args;
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(String(text || ''));
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = String(text || '');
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
    try {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(opts || {})) {
        if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
      }
      const r = await fetcher(`/api/export/csv?${q.toString()}`);
      if (!r.ok) return false;
      const data = await r.json();
      const csv = data?.csv || '';
      const filename = data?.filename || 'antigravity-tokens.csv';
      if (!csv) return false;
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
    } catch {
      return false;
    }
  }

  async function copyMarkdown(opts = {}) {
    try {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(opts || {})) {
        if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
      }
      const r = await fetcher(`/api/export/markdown?${q.toString()}`);
      if (!r.ok) return false;
      const data = await r.json();
      if (!data?.markdown) return false;
      return copyText(data.markdown);
    } catch {
      return false;
    }
  }

  async function savePricing(models = {}) {
    try {
      const r = await fetcher('/api/pricing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ models }),
      });
      return Boolean(r.ok);
    } catch {
      return false;
    }
  }

  async function openConversationLink(convId) {
    if (!convId) return false;
    try {
      if (typeof window.sidecar?.ui?.toggleConversation === 'function') {
        window.sidecar.ui.toggleConversation(String(convId));
        return true;
      }
    } catch {}
    return false;
  }

  let directMigrateAvailable = false;
  const readyPromise = fetcher('/api/health')
    .then((r) => (r.ok ? r.json() : null))
    .then((h) => {
      directMigrateAvailable = Boolean(h?.canDirectMigrate);
      return true;
    })
    .catch(() => true);

  async function directMigrate(payload = {}) {
    const r = await fetcher('/api/codex/migrate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
    });
    const data = await r.json().catch(() => ({}));
    return { ok: Boolean(r.ok && data?.ok), status: r.status, data };
  }

  // Watch native `window.sidecar.conversationId` changes as the user switches Antigravity chats
  let lastConvId = getNativeConversationId();
  const convListeners = new Set();
  setInterval(() => {
    if (document.hidden) return;
    const cur = getNativeConversationId();
    if (cur && cur !== lastConvId) {
      lastConvId = cur;
      for (const fn of convListeners) {
        try {
          fn(cur);
        } catch {}
      }
    }
  }, 800);

  let initialArgsDelivered = false;
  const initialArgs = readUrlInitialArgs();

  window.__TOKEN_TRACKER_MCP__ = {
    isMcpApp: false,
    isSidecar: true,
    ready: readyPromise,
    exportCsv,
    copyMarkdown,
    savePricing,
    copyText,
    openConversationLink,
    canOpenConversation() {
      return typeof window.sidecar?.ui?.toggleConversation === 'function';
    },
    getNativeConversationId,
    directMigrate,
    canDirectMigrate() {
      return directMigrateAvailable;
    },
    canSendMessage() {
      return false;
    },
    onConversationChange(fn) {
      if (typeof fn === 'function') {
        convListeners.add(fn);
      }
    },
    onLocaleChange() {
      // Sidecar inherits user prefs / browser navigator.language
    },
    onInitialArgs(fn) {
      if (typeof fn === 'function' && !initialArgsDelivered && Object.keys(initialArgs).length > 0) {
        initialArgsDelivered = true;
        // Deliver asynchronously via microtask so app.js finishes top-level initialization first
        Promise.resolve().then(() => {
          const freshConv = getNativeConversationId();
          const argsToSend = freshConv && !initialArgs.conversationId
            ? { ...initialArgs, conversationId: freshConv }
            : initialArgs;
          fn(argsToSend);
        });
      }
    },
  };
})();
