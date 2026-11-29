#!/usr/bin/env node
/**
 * Zero-dependency OpenAI Codex CLI Runner for Antigravity ↔ Codex Collaboration.
 *
 * Allows Antigravity (e.g. Gemini 4 Neon acting as orchestrator/reviewer) or the
 * Token Tracker Codex Workbench UI to dispatch tasks to OpenAI Codex CLI via the
 * official non-interactive `codex exec` and `codex exec resume` subcommands.
 *
 * Security & Safety:
 * - Never invokes a shell (`shell: false` for binary executables) to prevent injection.
 * - Strictly restricts sandbox mode to `read-only` (default) or `workspace-write`.
 * - Enforces a hard execution timeout with clean SIGTERM → SIGKILL teardown.
 * - Redacts API keys / Bearer tokens from returned output.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

const ALLOWED_SANDBOXES = new Set(['read-only', 'workspace-write']);
const INSTALL_HINT =
  'Install OpenAI Codex CLI: `npm install -g @openai/codex` (or `brew install --cask codex`), then sign in once via `codex` (reuses `~/.codex` auth). You can also set `CODEX_BIN=/path/to/codex`.';

let cachedDetect = null; // { at, pathKey, result }
const sessionLocks = new Map(); // lockKey -> Promise chain

function getDataDir(env = process.env) {
  if (env.TOKEN_TRACKER_DATA_DIR) return env.TOKEN_TRACKER_DATA_DIR;
  return join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'token-tracker');
}

function normalizeBindKey(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return '';
  let s = rawPath.trim().replace(/\\/g, '/');
  if (/^\/[A-Za-z]:\//.test(s)) s = s.slice(1);
  if (/^[A-Za-z]:\//.test(s)) s = s[0].toLowerCase() + s.slice(1);
  return s.replace(/\/+$/, '');
}

function loadBindingsFile(env = process.env) {
  const p = join(getDataDir(env), 'codex-bindings.json');
  try {
    if (!existsSync(p)) return { version: 1, byWorkspace: {} };
    const parsed = JSON.parse(readFileSync(p, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.byWorkspace && typeof parsed.byWorkspace === 'object') {
      return parsed;
    }
  } catch {}
  return { version: 1, byWorkspace: {} };
}

export function getWorkspaceCodexBinding(cwd, { env = process.env } = {}) {
  const key = normalizeBindKey(cwd);
  if (!key) return null;
  const data = loadBindingsFile(env);
  const entry = data.byWorkspace[key];
  return entry && typeof entry.sessionId === 'string' ? entry : null;
}

export function saveWorkspaceCodexBinding(cwd, sessionId, { env = process.env } = {}) {
  const key = normalizeBindKey(cwd);
  const sid = String(sessionId || '').trim().replace(/^codex:/i, '');
  if (!key || !sid) return;
  try {
    const dir = getDataDir(env);
    mkdirSync(dir, { recursive: true });
    const data = loadBindingsFile(env);
    data.byWorkspace[key] = {
      sessionId: sid,
      updatedAt: new Date().toISOString(),
    };
    // Cap stored bindings to 64 most-recently-updated workspaces
    const entries = Object.entries(data.byWorkspace);
    if (entries.length > 64) {
      entries.sort((a, b) => String(b[1]?.updatedAt || '').localeCompare(String(a[1]?.updatedAt || '')));
      data.byWorkspace = Object.fromEntries(entries.slice(0, 64));
    }
    const dst = join(dir, 'codex-bindings.json');
    const tmp = `${dst}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    renameSync(tmp, dst);
  } catch {}
}

function withSessionLock(lockKey, fn) {
  const prev = sessionLocks.get(lockKey) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  const tracked = next.finally(() => {
    if (sessionLocks.get(lockKey) === tracked) sessionLocks.delete(lockKey);
  });
  sessionLocks.set(lockKey, tracked);
  return next;
}

function scanVersionedBins(baseDir, subPathParts) {
  const out = [];
  if (!existsSync(baseDir)) return out;
  try {
    const entries = readdirSync(baseDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort()
      .reverse(); // prefer newest version first
    for (const v of entries.slice(0, 8)) {
      out.push(join(baseDir, v, ...subPathParts));
    }
  } catch {}
  return out;
}

function isExecutableFile(p) {
  if (!p || typeof p !== 'string') return false;
  try {
    const st = statSync(p);
    if (!st.isFile()) return false;
    if (process.platform === 'win32') return true;
    return (st.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

function maskSecrets(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/\b(sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|xox[baprs]-[0-9A-Za-z-]{10,})\b/g, '[REDACTED_SECRET]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, '$1[REDACTED]')
    .replace(/((?:api[_-]?key|token|secret|password)\s*[=:]\s*['"]?)[^\s'",;]{8,}/gi, '$1[REDACTED]');
}

/**
 * Locate the local OpenAI Codex CLI executable across env override, PATH, and
 * standard macOS/Linux/Windows install paths.
 */
export function detectCodexCli({ env = process.env, force = false } = {}) {
  const override = String(env.CODEX_BIN || '').trim();
  const pathKey = `${override}|${env.PATH || ''}`;
  const now = Date.now();
  if (!force && !override && cachedDetect && cachedDetect.pathKey === pathKey && now - cachedDetect.at < 30_000) {
    return cachedDetect.result;
  }

  const candidates = [];
  if (override) {
    candidates.push(override);
  } else {
    const names = process.platform === 'win32' ? ['codex.exe', 'codex.cmd', 'codex'] : ['codex'];
    const pathDirs = String(env.PATH || '')
      .split(delimiter)
      .filter(Boolean);
    for (const dir of pathDirs) {
      for (const n of names) candidates.push(join(dir, n));
    }
    const home = homedir();
    if (process.platform === 'win32') {
      if (env.APPDATA) candidates.push(join(env.APPDATA, 'npm', 'codex.cmd'));
      if (env.LOCALAPPDATA) candidates.push(join(env.LOCALAPPDATA, 'Programs', 'codex', 'codex.exe'));
      candidates.push(join(home, '.local', 'bin', 'codex.exe'));
    } else {
      candidates.push(
        '/opt/homebrew/bin/codex',
        '/usr/local/bin/codex',
        join(home, '.local', 'bin', 'codex'),
        join(home, '.npm-global', 'bin', 'codex'),
        join(home, '.volta', 'bin', 'codex'),
        join(home, '.asdf', 'shims', 'codex'),
        join(home, '.local', 'share', 'mise', 'shims', 'codex'),
        join(home, '.pnpm', 'codex'),
        join(home, 'Library', 'pnpm', 'codex'),
        join(home, '.yarn', 'bin', 'codex'),
        ...scanVersionedBins(join(home, '.nvm', 'versions', 'node'), ['bin', 'codex']),
        ...scanVersionedBins(join(home, '.fnm', 'node-versions'), ['installation', 'bin', 'codex']),
        ...scanVersionedBins(join(home, 'Library', 'Application Support', 'fnm', 'node-versions'), ['installation', 'bin', 'codex']),
        '/Applications/Codex.app/Contents/Resources/codex',
        join(home, 'Applications', 'Codex.app', 'Contents', 'Resources', 'codex')
      );
    }
  }

  let binPath = null;
  for (const c of candidates) {
    if (isExecutableFile(c)) {
      binPath = c;
      break;
    }
  }

  const authenticated = existsSync(join(homedir(), '.codex', 'auth.json')) || Boolean(env.OPENAI_API_KEY);

  if (!binPath) {
    const res = {
      available: false,
      authenticated,
      binPath: null,
      version: null,
      installHint: INSTALL_HINT,
    };
    if (!override) cachedDetect = { at: now, pathKey, result: res };
    return res;
  }

  let version = null;
  try {
    const out = execFileSync(binPath, ['--version'], {
      env,
      encoding: 'utf8',
      timeout: 5_000,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(binPath),
    });
    version = String(out || '').trim().split(/\r?\n/)[0]?.slice(0, 80) || null;
  } catch {
    version = null;
  }

  const res = {
    available: true,
    authenticated,
    binPath,
    version,
    installHint: authenticated ? null : 'Codex CLI found, but `~/.codex/auth.json` is missing. Run `codex login` once.',
  };
  if (!override) cachedDetect = { at: now, pathKey, result: res };
  return res;
}

function parseCodexJsonlOutput(stdoutText) {
  let sessionId = null;
  let lastReply = '';
  const replies = [];
  const filesMap = new Map(); // path -> kind
  const commands = [];
  const errors = [];
  let usage = null;
  let sawJsonEvent = false;

  const lines = String(stdoutText || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('{')) continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (!ev || typeof ev !== 'object') continue;
    sawJsonEvent = true;

    if (ev.type === 'thread.started' && ev.thread_id) {
      sessionId = String(ev.thread_id);
    } else if (ev.type === 'session.started' && ev.session_id) {
      sessionId = String(ev.session_id);
    } else if (ev.type === 'error' && (ev.message || ev.error)) {
      errors.push(maskSecrets(String(ev.message || ev.error?.message || ev.error)).slice(0, 300));
    } else if (ev.type === 'turn.failed' && ev.error) {
      errors.push(maskSecrets(String(ev.error?.message || ev.error)).slice(0, 300));
    } else if (ev.type === 'turn.completed' && ev.usage && typeof ev.usage === 'object') {
      const u = ev.usage;
      usage = {
        inputTokens: Number(u.input_tokens) || 0,
        cachedInputTokens: Number(u.cached_input_tokens) || 0,
        outputTokens: Number(u.output_tokens) || 0,
      };
    } else if ((ev.type === 'item.completed' || ev.type === 'item.updated') && ev.item) {
      const item = ev.item;
      const itype = String(item.type || '');
      if (itype === 'agent_message' || itype === 'agentMessage') {
        const txt = String(item.text || '').trim();
        if (txt) {
          lastReply = maskSecrets(txt);
          if (ev.type === 'item.completed') replies.push(lastReply);
        }
      } else if ((itype === 'file_change' || itype === 'fileChange') && Array.isArray(item.changes)) {
        for (const ch of item.changes) {
          const p = String(ch?.path || '').trim();
          if (!p) continue;
          const k = String(ch?.kind || 'update').toLowerCase();
          const tag = k === 'add' || k === 'create' ? 'A' : k === 'delete' || k === 'remove' ? 'D' : 'M';
          filesMap.set(p, tag);
        }
      } else if (itype === 'command_execution' || itype === 'commandExecution') {
        if (ev.type === 'item.completed') {
          const cmd = maskSecrets(String(item.command || '').replace(/\s+/g, ' ').trim()).slice(0, 160);
          const exitCode = typeof item.exit_code === 'number' ? item.exit_code : typeof item.exitCode === 'number' ? item.exitCode : null;
          if (cmd) commands.push({ cmd, exitCode });
        }
      }
    }
  }

  const finalReply = replies.length > 0 ? replies[replies.length - 1] : lastReply;
  return {
    sawJsonEvent,
    sessionId,
    reply: finalReply || (!sawJsonEvent ? maskSecrets(String(stdoutText || '').trim()) : ''),
    modifiedFiles: [...filesMap.entries()].map(([path, kind]) => ({ path, kind })),
    commands: commands.slice(-15),
    errors: errors.slice(-5),
    usage,
  };
}

/**
 * Execute via official `codex app-server --stdio` JSON-RPC protocol so newly created
 * threads are classified identically to Codex Desktop / IDE (`source = 'vscode'`) and
 * appear natively in the Codex Desktop sidebar. Falls back to `codex exec` if unsupported.
 */
async function runCodexViaAppServer({
  binPath,
  useShell,
  mode,
  cleanPrompt,
  cleanCwd,
  cleanSession,
  safeSandbox,
  cleanModel,
  clampedTimeout,
  env,
}) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    let buf = '';
    let stderr = '';
    let nid = 1;
    let threadId = cleanSession || null;
    let lastReply = '';
    const replies = [];
    const filesMap = new Map();
    const commands = [];
    const errors = [];
    let usage = null;
    let initialized = false;
    let timedOut = false;
    const pending = new Map();

    const child = spawn(binPath, ['app-server', '--stdio'], {
      cwd: cleanCwd || process.cwd(),
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: useShell,
    });

    const killChild = () => {
      try { child.kill('SIGTERM'); } catch {}
      setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 1500).unref();
    };

    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      for (const [, p] of pending) p.reject(new Error('closed'));
      pending.clear();
      killChild();
      resolve(result);
    };

    const killTimer = setTimeout(() => {
      timedOut = true;
      done({
        fallback: false,
        result: {
          ok: false,
          mode,
          sessionId: threadId,
          cwd: cleanCwd || process.cwd(),
          sandbox: safeSandbox,
          model: cleanModel || null,
          exitCode: null,
          durationMs: Date.now() - t0,
          reply: lastReply,
          modifiedFiles: [...filesMap.entries()].map(([path, kind]) => ({ path, kind })),
          commands: commands.slice(-15),
          usage,
          error: `Timed out after ${Math.round(clampedTimeout / 1000)}s`,
          codexAvailable: true,
        },
      });
    }, clampedTimeout);

    const callRpc = (method, params) =>
      new Promise((res, rej) => {
        const id = nid++;
        pending.set(id, { resolve: res, reject: rej });
        try {
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
        } catch (err) {
          pending.delete(id);
          rej(err);
        }
      });

    child.stderr?.on('data', (c) => {
      if (stderr.length < 64 * 1024) stderr += c.toString('utf8');
    });

    child.stdout?.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line || !line.startsWith('{')) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id !== undefined && !msg.method && pending.has(msg.id)) {
          const entry = pending.get(msg.id);
          pending.delete(msg.id);
          entry.resolve(msg);
          continue;
        }
        if (msg.method === 'item/completed' && msg.params?.item) {
          const item = msg.params.item;
          const itype = String(item.type || '');
          if (itype === 'agentMessage' || itype === 'agent_message') {
            const txt = String(item.text || '').trim();
            if (txt) {
              lastReply = maskSecrets(txt);
              replies.push(lastReply);
            }
          } else if ((itype === 'fileChange' || itype === 'file_change') && Array.isArray(item.changes)) {
            for (const ch of item.changes) {
              const p = String(ch?.path || '').trim();
              if (!p) continue;
              const k = String(ch?.kind || 'update').toLowerCase();
              const tag = k === 'add' || k === 'create' ? 'A' : k === 'delete' || k === 'remove' ? 'D' : 'M';
              filesMap.set(p, tag);
            }
          } else if (itype === 'commandExecution' || itype === 'command_execution') {
            const cmd = maskSecrets(String(item.command || '').replace(/\s+/g, ' ').trim()).slice(0, 160);
            const ec = typeof item.exitCode === 'number' ? item.exitCode : typeof item.exit_code === 'number' ? item.exit_code : null;
            if (cmd) commands.push({ cmd, exitCode: ec });
          }
        } else if (msg.method === 'thread/tokenUsage/updated' && msg.params?.tokenUsage) {
          const u = msg.params.tokenUsage.last || msg.params.tokenUsage.total || msg.params.tokenUsage;
          if (u && typeof u === 'object') {
            usage = {
              inputTokens: Number(u.inputTokens ?? u.input_tokens) || 0,
              cachedInputTokens: Number(u.cachedInputTokens ?? u.cached_input_tokens) || 0,
              outputTokens: Number(u.outputTokens ?? u.output_tokens) || 0,
            };
          }
        } else if (msg.method === 'error' && msg.params) {
          const em = msg.params.message || msg.params.error?.message;
          if (em) errors.push(maskSecrets(String(em)).slice(0, 300));
        } else if (msg.method === 'turn/completed') {
          const turnErr = msg.params?.turn?.error?.message || msg.params?.error?.message;
          if (turnErr) errors.push(maskSecrets(String(turnErr)).slice(0, 300));
          const finalReply = replies.length > 0 ? replies[replies.length - 1] : lastReply;
          const ok = !timedOut && errors.length === 0;
          done({
            fallback: false,
            result: {
              ok,
              mode,
              sessionId: threadId,
              cwd: cleanCwd || process.cwd(),
              sandbox: safeSandbox,
              model: cleanModel || null,
              exitCode: ok ? 0 : 1,
              durationMs: Date.now() - t0,
              reply: finalReply || '',
              modifiedFiles: [...filesMap.entries()].map(([path, kind]) => ({ path, kind })),
              commands: commands.slice(-15),
              usage,
              error: ok ? null : errors.join(' | ') || 'Codex turn failed',
              codexAvailable: true,
              transport: 'app-server',
            },
          });
        }
      }
    });

    child.on('error', () => done({ fallback: !initialized }));
    child.on('close', () => {
      if (!settled) {
        done({ fallback: !initialized, activeWriterConflict: /active writer|thread-store conflict/i.test(stderr) });
      }
    });

    (async () => {
      try {
        const initRes = await callRpc('initialize', {
          clientInfo: { name: 'token-tracker', version: '1.9.1' },
          capabilities: null,
        });
        if (!initRes || initRes.error) {
          done({ fallback: true });
          return;
        }
        initialized = true;

        const baseThreadParams = {
          cwd: cleanCwd || process.cwd(),
          sandbox: safeSandbox,
          approvalPolicy: 'never',
        };
        if (cleanModel) baseThreadParams.model = cleanModel;

        if (mode === 'resume') {
          const resRes = await callRpc('thread/resume', { threadId: cleanSession, ...baseThreadParams });
          if (resRes?.error) {
            const errTxt = String(resRes.error.message || JSON.stringify(resRes.error));
            done({ fallback: true, activeWriterConflict: /active writer|thread-store conflict/i.test(errTxt) });
            return;
          }
          threadId = resRes?.result?.thread?.id || cleanSession;
        } else {
          const stRes = await callRpc('thread/start', { ...baseThreadParams, ephemeral: false });
          if (stRes?.error || !stRes?.result?.thread?.id) {
            done({ fallback: true });
            return;
          }
          threadId = stRes.result.thread.id;
        }

        const turnRes = await callRpc('turn/start', {
          threadId,
          input: [{ type: 'text', text: cleanPrompt }],
        });
        if (turnRes?.error) {
          done({
            fallback: false,
            result: {
              ok: false,
              mode,
              sessionId: threadId,
              cwd: cleanCwd || process.cwd(),
              sandbox: safeSandbox,
              model: cleanModel || null,
              exitCode: 1,
              durationMs: Date.now() - t0,
              reply: '',
              modifiedFiles: [],
              commands: [],
              usage: null,
              error: maskSecrets(String(turnRes.error.message || JSON.stringify(turnRes.error))),
              codexAvailable: true,
              transport: 'app-server',
            },
          });
        }
      } catch {
        done({ fallback: true });
      }
    })();
  });
}

/**
 * When Codex Desktop already holds the active writer lock on `sessionId`, queue the
 * message via official `codex queue` so Codex Desktop streams it LIVE in the open UI,
 * then poll read-only `thread_history_*.sqlite` until the new turn completes.
 */
async function runCodexViaQueue({
  binPath,
  useShell,
  cleanSession,
  cleanPrompt,
  cleanCwd,
  safeSandbox,
  cleanModel,
  clampedTimeout,
  env,
}) {
  const t0 = Date.now();
  let DatabaseSync = null;
  try {
    const mod = await import('node:sqlite');
    DatabaseSync = mod?.DatabaseSync || null;
  } catch {}

  const findHistDb = () => {
    const dir = join(homedir(), '.codex');
    if (!existsSync(dir)) return null;
    try {
      const files = readdirSync(dir).filter((f) => /^thread_history_\d+\.sqlite$/.test(f)).sort();
      return files.length ? join(dir, files[files.length - 1]) : null;
    } catch {
      return null;
    }
  };

  const readTurnCount = (histPath) => {
    if (!DatabaseSync || !histPath) return 0;
    let db = null;
    try {
      db = new DatabaseSync(histPath, { readOnly: true });
      const row = db.prepare('SELECT count(*) as cnt FROM thread_turns WHERE thread_id = ?').get(cleanSession);
      return Number(row?.cnt) || 0;
    } catch {
      return 0;
    } finally {
      try { db?.close(); } catch {}
    }
  };

  const histPath = findHistDb();
  const prevTurnCount = readTurnCount(histPath);

  try {
    execFileSync(binPath, ['queue', '--thread', cleanSession, '--message', cleanPrompt], {
      cwd: cleanCwd || process.cwd(),
      env,
      encoding: 'utf8',
      timeout: 15_000,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: useShell,
    });
  } catch (err) {
    return {
      ok: false,
      mode: 'resume',
      sessionId: cleanSession,
      cwd: cleanCwd || process.cwd(),
      sandbox: safeSandbox,
      model: cleanModel || null,
      exitCode: 1,
      durationMs: Date.now() - t0,
      reply: '',
      modifiedFiles: [],
      commands: [],
      usage: null,
      error: `Failed to queue message into active Codex Desktop thread: ${String(err?.message || err)}`,
      codexAvailable: true,
      transport: 'queue',
    };
  }

  // Poll read-only thread_history_*.sqlite until Codex Desktop finishes executing the queued turn
  const deadline = t0 + Math.min(clampedTimeout, 180_000);
  let completedTurnId = null;
  if (DatabaseSync && histPath) {
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 800));
      let db = null;
      try {
        db = new DatabaseSync(histPath, { readOnly: true });
        const rows = db
          .prepare('SELECT turn_id, status FROM thread_turns WHERE thread_id = ? ORDER BY rollout_ordinal ASC')
          .all(cleanSession);
        if (rows.length > prevTurnCount) {
          const newest = rows[rows.length - 1];
          if (newest && newest.status && newest.status !== 'in_progress' && newest.status !== 'running') {
            completedTurnId = newest.turn_id;
            break;
          }
        }
      } catch {
        // Ignore transient SQLite busy while Codex Desktop flushes WAL
      } finally {
        try { db?.close(); } catch {}
      }
    }
  }

  let reply = '';
  const filesMap = new Map();
  const commands = [];
  if (DatabaseSync && histPath && completedTurnId) {
    // Wait up to 3s for Codex Desktop to flush final agentMessage item into SQLite WAL
    const flushDeadline = Date.now() + 3_000;
    while (Date.now() < flushDeadline) {
      let db = null;
      try {
        db = new DatabaseSync(histPath, { readOnly: true });
        const items = db
          .prepare('SELECT item_type, item_json FROM thread_items WHERE thread_id = ? AND turn_id = ? ORDER BY rollout_ordinal ASC')
          .all(cleanSession, completedTurnId);
        for (const it of items) {
          let obj;
          try { obj = JSON.parse(it.item_json); } catch { continue; }
          if ((it.item_type === 'agentMessage' || it.item_type === 'agent_message') && obj.text) {
            reply = maskSecrets(String(obj.text).trim());
          } else if ((it.item_type === 'fileChange' || it.item_type === 'file_change') && Array.isArray(obj.changes)) {
            for (const ch of obj.changes) {
              if (!ch?.path) continue;
              const k = String(ch.kind || 'update').toLowerCase();
              filesMap.set(String(ch.path), k === 'add' || k === 'create' ? 'A' : k === 'delete' ? 'D' : 'M');
            }
          } else if ((it.item_type === 'commandExecution' || it.item_type === 'command_execution') && obj.command) {
            const cmdStr = maskSecrets(String(obj.command).replace(/\s+/g, ' ').trim()).slice(0, 160);
            if (cmdStr && !commands.some((c) => c.cmd === cmdStr)) {
              commands.push({
                cmd: cmdStr,
                exitCode: typeof obj.exitCode === 'number' ? obj.exitCode : null,
              });
            }
          }
        }
      } catch {} finally {
        try { db?.close(); } catch {}
      }
      if (reply) break;
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  return {
    ok: true,
    mode: 'resume',
    sessionId: cleanSession,
    cwd: cleanCwd || process.cwd(),
    sandbox: safeSandbox,
    model: cleanModel || null,
    exitCode: 0,
    durationMs: Date.now() - t0,
    reply: reply || 'Queued and delivered live to active Codex Desktop thread.',
    modifiedFiles: [...filesMap.entries()].map(([path, kind]) => ({ path, kind })),
    commands: commands.slice(-15),
    usage: null,
    error: null,
    codexAvailable: true,
    transport: 'queue',
  };
}

/**
 * Execute a new Codex task or send a follow-up instruction to an existing Codex session.
 * Prefers official `codex app-server --stdio` (native Desktop-visible `vscode` threads),
 * with automatic fallback to `codex exec` / `codex exec resume` for older CLIs.
 */
export async function runCodexTask({
  prompt,
  cwd = '',
  sessionId = '',
  newSession = false,
  sandbox = 'read-only',
  model = '',
  timeoutMs = 180_000,
  skipGitRepoCheck = true,
  env = process.env,
} = {}) {
  const cleanPrompt = String(prompt || '').trim();
  const safeSandbox = ALLOWED_SANDBOXES.has(sandbox) ? sandbox : 'read-only';
  const cleanCwd = String(cwd || '').trim();
  let cleanSession = String(sessionId || '').trim().replace(/^codex:/i, '');
  let reusedBinding = false;
  if (!cleanSession && !newSession && cleanCwd) {
    const bound = getWorkspaceCodexBinding(cleanCwd, { env });
    if (bound?.sessionId) {
      cleanSession = bound.sessionId;
      reusedBinding = true;
    }
  }
  const mode = cleanSession ? 'resume' : 'exec';
  const cleanModel = String(model || '').trim();
  const clampedTimeout = Math.max(5_000, Math.min(600_000, Number(timeoutMs) || 180_000));

  if (!cleanPrompt) {
    return {
      ok: false,
      mode,
      sessionId: cleanSession || null,
      cwd: cleanCwd,
      sandbox: safeSandbox,
      model: cleanModel || null,
      exitCode: null,
      durationMs: 0,
      reply: '',
      modifiedFiles: [],
      commands: [],
      usage: null,
      error: 'Prompt is required.',
      codexAvailable: true,
    };
  }

  const cli = detectCodexCli({ env });
  if (!cli.available || !cli.binPath) {
    return {
      ok: false,
      mode,
      sessionId: cleanSession || null,
      cwd: cleanCwd,
      sandbox: safeSandbox,
      model: cleanModel || null,
      exitCode: null,
      durationMs: 0,
      reply: '',
      modifiedFiles: [],
      commands: [],
      usage: null,
      error: `OpenAI Codex CLI (\`codex\`) not found on this machine. ${cli.installHint}`,
      codexAvailable: false,
      installHint: cli.installHint,
    };
  }

  if (cleanCwd && !existsSync(cleanCwd)) {
    return {
      ok: false,
      mode,
      sessionId: cleanSession || null,
      cwd: cleanCwd,
      sandbox: safeSandbox,
      model: cleanModel || null,
      exitCode: null,
      durationMs: 0,
      reply: '',
      modifiedFiles: [],
      commands: [],
      usage: null,
      error: `Workspace directory does not exist: ${cleanCwd}`,
      codexAvailable: true,
    };
  }

  const lockKey = cleanSession ? `sid:${cleanSession}` : `ws:${normalizeBindKey(cleanCwd || process.cwd())}`;
  return withSessionLock(lockKey, async () => {
    const useShell = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(cli.binPath);
    const finalize = (res) => {
      if (res && res.ok && res.sessionId && (cleanCwd || res.cwd)) {
        saveWorkspaceCodexBinding(cleanCwd || res.cwd, res.sessionId, { env });
      }
      return reusedBinding ? { ...res, reusedBinding: true } : res;
    };

    const appSrv = await runCodexViaAppServer({
      binPath: cli.binPath,
      useShell,
      mode,
      cleanPrompt,
      cleanCwd,
      cleanSession,
      safeSandbox,
      cleanModel,
      clampedTimeout,
      env,
    });
    if (!appSrv.fallback && appSrv.result) {
      return finalize(appSrv.result);
    }
    if (appSrv.activeWriterConflict && mode === 'resume') {
      return finalize(
        await runCodexViaQueue({
          binPath: cli.binPath,
          useShell,
          cleanSession,
          cleanPrompt,
          cleanCwd,
          safeSandbox,
          cleanModel,
          clampedTimeout,
          env,
        })
      );
    }

    const args = [];
    if (mode === 'resume') {
      args.push('exec', 'resume', '--json');
      args.push('-c', `sandbox_mode="${safeSandbox}"`);
      if (cleanModel) args.push('-m', cleanModel);
      if (skipGitRepoCheck) args.push('--skip-git-repo-check');
      args.push(cleanSession, cleanPrompt);
    } else {
      args.push('exec', '--json', '--sandbox', safeSandbox);
      if (cleanCwd) args.push('-C', cleanCwd);
      if (cleanModel) args.push('-m', cleanModel);
      if (skipGitRepoCheck) args.push('--skip-git-repo-check');
      args.push(cleanPrompt);
    }

    const t0 = Date.now();
    const execRes = await new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;

      const child = spawn(cli.binPath, args, {
        cwd: cleanCwd || process.cwd(),
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: useShell,
      });

      const MAX_BUF = 2 * 1024 * 1024; // 2 MiB output cap
      child.stdout?.on('data', (chunk) => {
        if (stdout.length < MAX_BUF) stdout += chunk.toString('utf8');
      });
      child.stderr?.on('data', (chunk) => {
        if (stderr.length < 256 * 1024) stderr += chunk.toString('utf8');
      });

      const killTimer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill('SIGTERM');
        } catch {}
        setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {}
        }, 3_000).unref();
      }, clampedTimeout);

      const finish = (exitCode, spawnErr = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        const durationMs = Date.now() - t0;
        const parsed = parseCodexJsonlOutput(stdout);
        const resolvedSessionId = parsed.sessionId || cleanSession || null;
        const errParts = [];
        if (spawnErr) errParts.push(String(spawnErr.message || spawnErr));
        if (timedOut) errParts.push(`Timed out after ${Math.round(clampedTimeout / 1000)}s`);
        if (parsed.errors.length > 0) errParts.push(...parsed.errors);
        if (exitCode !== 0 && !parsed.reply && stderr.trim()) {
          errParts.push(maskSecrets(stderr.trim()).slice(0, 400));
        }
        const ok = !spawnErr && !timedOut && exitCode === 0 && parsed.errors.length === 0;
        resolve({
          ok,
          mode,
          sessionId: resolvedSessionId,
          cwd: cleanCwd || process.cwd(),
          sandbox: safeSandbox,
          model: cleanModel || null,
          exitCode: typeof exitCode === 'number' ? exitCode : null,
          durationMs,
          reply: parsed.reply || '',
          modifiedFiles: parsed.modifiedFiles,
          commands: parsed.commands,
          usage: parsed.usage,
          error: ok ? null : errParts.join(' | ') || `Codex exited with code ${exitCode}`,
          codexAvailable: true,
          transport: 'exec',
        });
      };

      child.on('error', (err) => finish(null, err));
      child.on('close', (code) => finish(code, null));
    });
    return finalize(execRes);
  });
}

export function renderCodexRunMarkdown(res, lang = 'zh') {
  const zh = lang !== 'en';
  if (!res.ok) {
    return zh
      ? `### ❌ Codex 执行失败\n- **原因**：${res.error || '未知错误'}${res.installHint ? `\n- **安装指引**：${res.installHint}` : ''}`
      : `### ❌ Codex Execution Failed\n- **Error**: ${res.error || 'Unknown error'}${res.installHint ? `\n- **Install**: ${res.installHint}` : ''}`;
  }
  const lines = [];
  const sec = (res.durationMs / 1000).toFixed(1);
  if (zh) {
    lines.push(
      `### ✓ Codex ${res.mode === 'resume' ? '续聊执行' : '新任务'}完成（${sec}s · \`${res.sandbox}\`）`
    );
    if (res.sessionId) lines.push(`- **Codex 会话 ID**：\`${res.sessionId}\``);
    if (res.cwd) lines.push(`- **工作目录**：\`${res.cwd}\``);
    if (res.usage) {
      lines.push(
        `- **本次 Codex 消耗**：输入 \`${res.usage.inputTokens}\`（缓存命中 \`${res.usage.cachedInputTokens}\`）· 输出 \`${res.usage.outputTokens}\``
      );
    }
    if (res.modifiedFiles.length > 0) {
      lines.push(
        `- **改动文件 (${res.modifiedFiles.length})**：${res.modifiedFiles.map((f) => `\`[${f.kind}] ${f.path}\``).join(' · ')}`
      );
    }
    if (res.commands.length > 0) {
      lines.push(
        `- **执行命令 (${res.commands.length})**：${res.commands.slice(-4).map((c) => `\`${c.cmd}\`${c.exitCode ? ` (exit ${c.exitCode})` : ''}`).join(' · ')}`
      );
    }
    if (res.reply) {
      lines.push('');
      lines.push('#### Codex 回复摘要');
      lines.push(res.reply.slice(0, 4000));
    }
  } else {
    lines.push(
      `### ✓ Codex ${res.mode === 'resume' ? 'Resume' : 'Task'} Completed (${sec}s · \`${res.sandbox}\`)`
    );
    if (res.sessionId) lines.push(`- **Codex Session ID**: \`${res.sessionId}\``);
    if (res.cwd) lines.push(`- **Workspace**: \`${res.cwd}\``);
    if (res.usage) {
      lines.push(
        `- **Codex Usage**: input \`${res.usage.inputTokens}\` (cached \`${res.usage.cachedInputTokens}\`) · output \`${res.usage.outputTokens}\``
      );
    }
    if (res.modifiedFiles.length > 0) {
      lines.push(
        `- **Modified Files (${res.modifiedFiles.length})**: ${res.modifiedFiles.map((f) => `\`[${f.kind}] ${f.path}\``).join(' · ')}`
      );
    }
    if (res.commands.length > 0) {
      lines.push(
        `- **Commands (${res.commands.length})**: ${res.commands.slice(-4).map((c) => `\`${c.cmd}\`${c.exitCode ? ` (exit ${c.exitCode})` : ''}`).join(' · ')}`
      );
    }
    if (res.reply) {
      lines.push('');
      lines.push('#### Codex Reply');
      lines.push(res.reply.slice(0, 4000));
    }
  }
  return lines.join('\n');
}
