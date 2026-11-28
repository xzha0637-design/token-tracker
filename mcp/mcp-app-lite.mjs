/**
 * Lightweight, zero-dependency MCP Apps (SEP-1865 / 2026-01-26) client for iframe views.
 *
 * Implements the exact JSON-RPC 2.0 over `window.parent.postMessage` protocol of
 * `@modelcontextprotocol/ext-apps` without pulling ~242 KB of `zod` validators into
 * every WebView HTML bundle.
 */

export const LATEST_PROTOCOL_VERSION = '2026-01-26';

export function applyDocumentTheme(theme) {
  const el = document.documentElement;
  el.setAttribute('data-theme', theme);
  el.style.colorScheme = theme;
}

export function applyHostStyleVariables(vars, el = document.documentElement) {
  if (!vars || typeof vars !== 'object') return;
  for (const [k, v] of Object.entries(vars)) {
    if (v !== undefined && v !== null) {
      el.style.setProperty(k, String(v));
    }
  }
}

export class App {
  constructor(appInfo, capabilities = {}, options = { autoResize: true }) {
    this._appInfo = appInfo || { name: 'MCP App', version: '1.0.0' };
    this._capabilities = capabilities || {};
    this.options = { autoResize: true, ...options };
    this._hostCapabilities = undefined;
    this._hostInfo = undefined;
    this._hostContext = undefined;
    this._connected = false;
    this._nextId = 1;
    this._pending = new Map();
    this._stopResize = null;
    this._target = typeof window !== 'undefined' ? window.parent : null;

    this.ontoolinput = undefined;
    this.ontoolinputpartial = undefined;
    this.ontoolresult = undefined;
    this.ontoolcancelled = undefined;
    this.onhostcontextchanged = undefined;
    this.onteardown = undefined;

    this._onMessage = (ev) => {
      if (this._target && ev.source && ev.source !== this._target) return;
      const msg = ev.data;
      if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return;

      // Response to an outbound request
      if (msg.id !== undefined && !msg.method) {
        const entry = this._pending.get(msg.id);
        if (!entry) return;
        this._pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          const err = new Error(msg.error.message || 'MCP request failed');
          err.code = msg.error.code;
          err.data = msg.error.data;
          entry.reject(err);
        } else {
          entry.resolve(msg.result);
        }
        return;
      }

      // Host -> App request (expects a JSON-RPC reply)
      if (msg.id !== undefined && typeof msg.method === 'string') {
        this._handleIncomingRequest(msg);
        return;
      }

      // Host -> App notification
      if (typeof msg.method === 'string') {
        this._handleNotification(msg.method, msg.params || {});
      }
    };
  }

  _post(payload) {
    if (this._target && typeof this._target.postMessage === 'function') {
      this._target.postMessage(payload, '*');
    }
  }

  async _handleIncomingRequest(msg) {
    try {
      if (msg.method === 'ping') {
        this._post({ jsonrpc: '2.0', id: msg.id, result: {} });
        return;
      }
      if (msg.method === 'ui/resource-teardown') {
        const res = this.onteardown ? await this.onteardown(msg.params || {}) : {};
        this._post({ jsonrpc: '2.0', id: msg.id, result: res || {} });
        return;
      }
      this._post({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${msg.method}` },
      });
    } catch (err) {
      this._post({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32603, message: String(err?.message || err) },
      });
    }
  }

  _handleNotification(method, params) {
    switch (method) {
      case 'ui/notifications/host-context-changed':
        this._hostContext = { ...(this._hostContext || {}), ...params };
        this.onhostcontextchanged?.(params);
        break;
      case 'ui/notifications/tool-input':
        this.ontoolinput?.(params);
        break;
      case 'ui/notifications/tool-input-partial':
        this.ontoolinputpartial?.(params);
        break;
      case 'ui/notifications/tool-result':
        this.ontoolresult?.(params);
        break;
      case 'ui/notifications/tool-cancelled':
        this.ontoolcancelled?.(params);
        break;
      default:
        break;
    }
  }

  _request(method, params, timeoutMs = 60_000) {
    return new Promise((resolve, reject) => {
      const id = this._nextId++;
      const timer = setTimeout(() => {
        if (this._pending.delete(id)) {
          reject(new Error(`MCP request timeout: ${method}`));
        }
      }, timeoutMs);
      this._pending.set(id, { resolve, reject, timer });
      this._post({ jsonrpc: '2.0', id, method, params });
    });
  }

  _notify(method, params) {
    const payload = params !== undefined ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', method };
    this._post(payload);
  }

  getHostCapabilities() {
    return this._hostCapabilities;
  }

  getHostVersion() {
    return this._hostInfo;
  }

  getHostContext() {
    return this._hostContext;
  }

  sendSizeChanged(params) {
    this._notify('ui/notifications/size-changed', params);
  }

  setupSizeChangedNotifications() {
    if (typeof ResizeObserver === 'undefined' || typeof document === 'undefined') return () => {};
    let scheduled = false;
    let lastW = 0;
    let lastH = 0;
    const report = () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        const root = document.documentElement;
        const prevH = root.style.height;
        root.style.height = 'max-content';
        const h = Math.ceil(root.getBoundingClientRect().height);
        root.style.height = prevH;
        const w = Math.ceil(window.innerWidth);
        if (w !== lastW || h !== lastH) {
          lastW = w;
          lastH = h;
          this.sendSizeChanged({ width: w, height: h });
        }
      });
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(document.documentElement);
    if (document.body) ro.observe(document.body);
    return () => ro.disconnect();
  }

  async connect() {
    if (this._connected) return;
    window.addEventListener('message', this._onMessage);
    try {
      const res = await this._request(
        'ui/initialize',
        {
          appInfo: this._appInfo,
          appCapabilities: this._capabilities,
          protocolVersion: LATEST_PROTOCOL_VERSION,
        },
        30_000
      );
      if (!res || typeof res !== 'object') {
        throw new Error('Invalid ui/initialize result');
      }
      this._hostCapabilities = res.hostCapabilities;
      this._hostInfo = res.hostInfo;
      this._hostContext = res.hostContext;
      this._notify('ui/notifications/initialized');
      this._connected = true;
      if (this.options.autoResize) {
        this._stopResize = this.setupSizeChangedNotifications();
      }
    } catch (err) {
      this.close();
      throw err;
    }
  }

  close() {
    this._connected = false;
    window.removeEventListener('message', this._onMessage);
    if (this._stopResize) {
      this._stopResize();
      this._stopResize = null;
    }
    for (const [, entry] of this._pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error('MCP App connection closed'));
    }
    this._pending.clear();
  }

  callServerTool(params, timeoutMs = 60_000) {
    return this._request('tools/call', params, timeoutMs);
  }

  downloadFile(params) {
    return this._request('ui/download-file', params);
  }

  openLink(params) {
    return this._request('ui/open-link', params);
  }

  sendMessage(params) {
    return this._request('ui/message', params);
  }
}
