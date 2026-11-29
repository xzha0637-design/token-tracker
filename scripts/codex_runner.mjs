#!/usr/bin/env node
/**
 * Zero-dependency OpenAI Codex CLI Runner for Antigravity ↔ Codex Collaboration.
 *
 * Allows Antigravity (e.g. Gemini 4 Neon acting as orchestrator/reviewer) or the
 * Token Tracker Codex Workbench UI to dispatch tasks to OpenAI Codex CLI via:
 *   1. Official `codex app-server --stdio` (native Codex Desktop visible threads)
 *   2. Official `codex queue` (live streaming into an open Codex Desktop window)
 *   3. Official `codex exec` / `codex exec resume` (universal CLI fallback)
 *
 * Security & Safety:
 * - Resolves Windows `.cmd` npm shims directly to Node + JS entry (`shell: false`)
 *   to eliminate command injection and argument truncation.
 * - Strictly restricts sandbox mode to `read-only` (default) or `workspace-write`.
 * - Prevents double-execution if `app-server` crashes after turn start.
 * - Enforces hard execution timeouts + cooperative cancellation with SIGTERM → SIGKILL.
 * - Redacts API keys / Bearer tokens from returned output.
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, watch } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { atomicWriteJson, compareNumericSuffixAsc, compareSemverDesc } from './lib/atomic-fs.mjs';

const ALLOWED_SANDBOXES = new Set(['read-only', 'workspace-write']);
const INSTALL_HINT =
  'Install OpenAI Codex CLI: `npm install -g @openai/codex` (or `brew install --cask codex`), then sign in once via `codex` (reuses `~/.codex` auth). You can also set `CODEX_BIN=/path/to/codex`.';

let cachedDetect = null; // { at, pathKey, result }
const sessionLocks = new Map(); // lockKey -> Promise chain
const activeRuns = new Map(); // runId -> live run state

function getDataDir(env = process.env) {
  if (env.TOKEN_TRACKER_DATA_DIR) return env.TOKEN_TRACKER_DATA_DIR;
  return join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'token-tracker');
}

function normalizeBindKey(rawPath, scope = '') {
  if (!rawPath || typeof rawPath !== 'string') return '';
  let s = rawPath.trim().replace(/\\/g, '/');
  if (/^\/[A-Za-z]:\//.test(s)) s = s.slice(1);
  if (/^[A-Za-z]:\//.test(s)) s = s[0].toLowerCase() + s.slice(1);
  const base = s.replace(/\/+$/, '');
  const cleanScope = String(scope || '').trim();
  return cleanScope ? `${base}::${cleanScope}` : base;
}

function resolveBindingScope({ conversationId = '', branch = '' } = {}) {
  const cid = String(conversationId || '').trim();
  if (cid) return `conv:${cid}`;
  const br = String(branch || '').trim();
  if (br && br !== 'main' && br !== 'master' && br !== 'HEAD') return `branch:${br}`;
  return '';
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

export function listWorkspaceCodexBindings({ env = process.env } = {}) {
  const data = loadBindingsFile(env);
  return Object.entries(data.byWorkspace)
    .map(([workspace, info]) => ({
      workspace,
      sessionId: info?.sessionId || '',
      updatedAt: info?.updatedAt || '',
    }))
    .filter((b) => b.sessionId)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export function getWorkspaceCodexBinding(cwd, { env = process.env, conversationId = '', branch = '' } = {}) {
  const scope = resolveBindingScope({ conversationId, branch });
  const scopedKey = normalizeBindKey(cwd, scope);
  const baseKey = normalizeBindKey(cwd);
  if (!baseKey) return null;
  const data = loadBindingsFile(env);
  if (scope) {
    const scoped = data.byWorkspace[scopedKey];
    if (scoped && typeof scoped.sessionId === 'string') return { ...scoped, scope };
    // When explicitly scoped by conversationId, do not silently cross-contaminate with another conversation's workspace binding
    if (conversationId) return null;
  }
  const entry = data.byWorkspace[baseKey];
  return entry && typeof entry.sessionId === 'string' ? entry : null;
}

export function saveWorkspaceCodexBinding(cwd, sessionId, { env = process.env, conversationId = '', branch = '' } = {}) {
  const scope = resolveBindingScope({ conversationId, branch });
  const key = normalizeBindKey(cwd, scope);
  const sid = String(sessionId || '').trim().replace(/^(?:codex:|#)/i, '');
  if (!key || !sid) return;
  try {
    const dir = getDataDir(env);
    const data = loadBindingsFile(env);
    data.byWorkspace[key] = {
      sessionId: sid,
      updatedAt: new Date().toISOString(),
    };
    const entries = Object.entries(data.byWorkspace);
    if (entries.length > 96) {
      entries.sort((a, b) => String(b[1]?.updatedAt || '').localeCompare(String(a[1]?.updatedAt || '')));
      data.byWorkspace = Object.fromEntries(entries.slice(0, 96));
    }
    atomicWriteJson(join(dir, 'codex-bindings.json'), data);
  } catch {}
}

export function clearWorkspaceCodexBinding(cwd, { env = process.env, conversationId = '', branch = '' } = {}) {
  const scope = resolveBindingScope({ conversationId, branch });
  const key = normalizeBindKey(cwd, scope);
  if (!key) return false;
  try {
    const dir = getDataDir(env);
    const data = loadBindingsFile(env);
    if (!data.byWorkspace[key]) return false;
    delete data.byWorkspace[key];
    atomicWriteJson(join(dir, 'codex-bindings.json'), data);
    return true;
  } catch {
    return false;
  }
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
      .sort(compareSemverDesc); // SemVer numeric descending (v22 before v8)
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
 * Resolve a CLI binary path into a shell-free spawn descriptor.
 * On Windows, parses npm `.cmd` shims to invoke `node <entry.js>` directly with `shell: false`,
 * preventing cmd.exe metacharacter injection (`&`, `|`, `^`, `%VAR%`) and newline truncation.
 */
export function resolveSpawnTarget(binPath) {
  if (process.platform !== 'win32' || !/\.(?:cmd|bat)$/i.test(binPath)) {
    return { command: binPath, prefixArgs: [], shell: false, resolvedFromShim: false };
  }
  try {
    const text = readFileSync(binPath, 'utf8');
    const dir = dirname(binPath);
    // Standard npm shim: "%dp0%\node_modules\@openai\codex\bin\codex.js" %*
    const jsMatch = text.match(/["']?(?:%~dp0|%dp0%)[\\/]([^"'\r\n]+?\.(?:m?c?js))["']?/i);
    if (jsMatch) {
      const candidate = resolve(dir, jsMatch[1].replace(/\\/g, '/'));
      if (existsSync(candidate)) {
        return { command: process.execPath, prefixArgs: [candidate], shell: false, resolvedFromShim: true };
      }
    }
    const exeMatch = text.match(/["']?(?:%~dp0|%dp0%)[\\/]([^"'\r\n]+?\.exe)["']?/i);
    if (exeMatch) {
      const candidate = resolve(dir, exeMatch[1].replace(/\\/g, '/'));
      if (existsSync(candidate)) {
        return { command: candidate, prefixArgs: [], shell: false, resolvedFromShim: true };
      }
    }
  } catch {}
  return { command: binPath, prefixArgs: [], shell: true, resolvedFromShim: false };
}

function execFileAsync(command, args, opts = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(command, args, opts, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        rejectPromise(err);
      } else {
        resolvePromise({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    });
  });
}

function findCodexCandidates(env = process.env) {
  const override = String(env.CODEX_BIN || '').trim();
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
      if (env.LOCALAPPDATA) candidates.push(join(env.LOCALAPPDATA, 'Programs', 'codex', 'codex.exe'));
      candidates.push(join(home, '.local', 'bin', 'codex.exe'));
      if (env.APPDATA) candidates.push(join(env.APPDATA, 'npm', 'codex.cmd'));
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
  return { override, candidates };
}

function buildDetectResult({ binPath, version, authenticated }) {
  if (!binPath) {
    return {
      available: false,
      authenticated,
      binPath: null,
      version: null,
      installHint: INSTALL_HINT,
    };
  }
  return {
    available: true,
    authenticated,
    binPath,
    version,
    installHint: authenticated ? null : 'Codex CLI found, but `~/.codex/auth.json` is missing. Run `codex login` once.',
  };
}

function readCachedCodexVersion(binPath, env = process.env) {
  try {
    const st = statSync(binPath);
    const cachePath = join(getDataDir(env), 'codex-cli-cache.json');
    if (!existsSync(cachePath)) return null;
    const raw = JSON.parse(readFileSync(cachePath, 'utf8'));
    if (
      raw &&
      raw.binPath === binPath &&
      raw.mtimeMs === Math.floor(st.mtimeMs) &&
      raw.size === st.size &&
      typeof raw.version === 'string' &&
      raw.version.length > 0
    ) {
      return raw.version;
    }
  } catch {}
  return null;
}

function writeCachedCodexVersion(binPath, version, env = process.env) {
  if (!binPath || !version) return;
  try {
    const st = statSync(binPath);
    const cachePath = join(getDataDir(env), 'codex-cli-cache.json');
    atomicWriteJson(cachePath, {
      binPath,
      mtimeMs: Math.floor(st.mtimeMs),
      size: st.size,
      version,
      updatedAt: new Date().toISOString(),
    });
  } catch {}
}

/**
 * Synchronous Codex CLI discovery (kept for CLI & backward compatibility).
 */
export function detectCodexCli({ env = process.env, force = false } = {}) {
  const { override, candidates } = findCodexCandidates(env);
  const pathKey = `${override}|${env.PATH || ''}`;
  const now = Date.now();
  if (!force && !override && cachedDetect && cachedDetect.pathKey === pathKey && now - cachedDetect.at < 30_000) {
    return cachedDetect.result;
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
    const res = buildDetectResult({ binPath: null, version: null, authenticated });
    if (!override) cachedDetect = { at: now, pathKey, result: res };
    return res;
  }

  let version = !force ? readCachedCodexVersion(binPath, env) : null;
  if (!version) {
    try {
      const target = resolveSpawnTarget(binPath);
      const out = execFileSync(target.command, [...target.prefixArgs, '--version'], {
        env,
        encoding: 'utf8',
        timeout: 5_000,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: target.shell,
      });
      version = String(out || '').trim().split(/\r?\n/)[0]?.slice(0, 80) || null;
      if (version) writeCachedCodexVersion(binPath, version, env);
    } catch {
      version = null;
    }
  }

  const res = buildDetectResult({ binPath, version, authenticated });
  if (!override) cachedDetect = { at: now, pathKey, result: res };
  return res;
}

/**
 * Non-blocking async Codex CLI discovery for MCP server handlers.
 */
export async function detectCodexCliAsync({ env = process.env, force = false } = {}) {
  const { override, candidates } = findCodexCandidates(env);
  const pathKey = `${override}|${env.PATH || ''}`;
  const now = Date.now();
  if (!force && !override && cachedDetect && cachedDetect.pathKey === pathKey && now - cachedDetect.at < 30_000) {
    return cachedDetect.result;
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
    const res = buildDetectResult({ binPath: null, version: null, authenticated });
    if (!override) cachedDetect = { at: now, pathKey, result: res };
    return res;
  }

  let version = !force ? readCachedCodexVersion(binPath, env) : null;
  if (!version) {
    try {
      const target = resolveSpawnTarget(binPath);
      const { stdout } = await execFileAsync(target.command, [...target.prefixArgs, '--version'], {
        env,
        encoding: 'utf8',
        timeout: 5_000,
        shell: target.shell,
      });
      version = String(stdout || '').trim().split(/\r?\n/)[0]?.slice(0, 80) || null;
      if (version) writeCachedCodexVersion(binPath, version, env);
    } catch {
      version = null;
    }
  }

  const res = buildDetectResult({ binPath, version, authenticated });
  if (!override) cachedDetect = { at: now, pathKey, result: res };
  return res;
}

/* ── Live Run Console Registry ── */

function createRunRecord({ prompt, cwd, sessionId, sandbox, model }) {
  const runId = `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const rec = {
    runId,
    status: 'running',
    startedAt: Date.now(),
    updatedAt: Date.now(),
    finishedAt: null,
    promptPreview: maskSecrets(String(prompt || '')).slice(0, 140),
    cwd: cwd || process.cwd(),
    sessionId: sessionId || null,
    sandbox,
    model: model || null,
    transport: null,
    events: [{ ts: Date.now(), kind: 'start', text: 'Task queued' }],
    modifiedFiles: [],
    commands: [],
    gitDiffStat: null,
    error: null,
    cancelFn: null,
    cancelled: false,
  };
  activeRuns.set(runId, rec);
  // Prune old finished runs beyond 20
  if (activeRuns.size > 24) {
    const finished = [...activeRuns.values()]
      .filter((r) => r.status !== 'running')
      .sort((a, b) => a.startedAt - b.startedAt);
    while (finished.length > 16) {
      const old = finished.shift();
      if (old) activeRuns.delete(old.runId);
    }
  }
  return rec;
}

function pushRunEvent(rec, kind, text) {
  if (!rec) return;
  rec.updatedAt = Date.now();
  const clean = maskSecrets(String(text || '').trim()).slice(0, 200);
  if (!clean) return;
  rec.events.push({ ts: rec.updatedAt, kind, text: clean });
  if (rec.events.length > 24) rec.events.shift();
}

function serializeRun(rec) {
  if (!rec) return null;
  return {
    runId: rec.runId,
    status: rec.status,
    startedAt: rec.startedAt,
    updatedAt: rec.updatedAt,
    finishedAt: rec.finishedAt,
    durationMs: (rec.finishedAt || Date.now()) - rec.startedAt,
    promptPreview: rec.promptPreview,
    cwd: rec.cwd,
    sessionId: rec.sessionId,
    sandbox: rec.sandbox,
    model: rec.model,
    transport: rec.transport,
    events: rec.events.slice(-15),
    modifiedFiles: rec.modifiedFiles,
    commands: rec.commands,
    gitDiffStat: rec.gitDiffStat,
    netChanges: rec.netChanges || null,
    reply: rec.status !== 'running' && rec.result?.reply ? rec.result.reply.slice(0, 4000) : null,
    error: rec.error,
  };
}

export function getCodexRunStatus(runId = '') {
  if (runId && activeRuns.has(runId)) {
    return serializeRun(activeRuns.get(runId));
  }
  const all = [...activeRuns.values()].sort((a, b) => b.startedAt - a.startedAt);
  const running = all.find((r) => r.status === 'running');
  return serializeRun(running || all[0] || null);
}

export function listCodexRuns(limit = 10) {
  return [...activeRuns.values()]
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, Math.max(1, limit))
    .map(serializeRun);
}

export function cancelCodexRun(runId = '') {
  let rec = runId ? activeRuns.get(runId) : null;
  if (!rec) {
    rec = [...activeRuns.values()].reverse().find((r) => r.status === 'running') || null;
  }
  if (!rec || rec.status !== 'running') {
    return { ok: false, error: 'No active Codex run to cancel.' };
  }
  rec.cancelled = true;
  rec.status = 'cancelled';
  rec.finishedAt = Date.now();
  pushRunEvent(rec, 'cancel', 'Cancelled by user');
  try {
    rec.cancelFn?.();
  } catch {}
  return { ok: true, runId: rec.runId, status: 'cancelled' };
}

async function captureGitStatusSnapshot(cwd, env) {
  const map = new Map();
  if (!cwd || !existsSync(cwd)) return { isGitRepo: false, branch: '', files: map };
  let branch = '';
  try {
    const { stdout: bOut } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 2_000,
    });
    branch = String(bOut || '').trim();
  } catch {
    return { isGitRepo: false, branch: '', files: map };
  }
  try {
    const { stdout } = await execFileAsync('git', ['status', '--porcelain', '-uall'], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 3_000,
      maxBuffer: 512 * 1024,
    });
    for (const line of String(stdout || '').split(/\r?\n/)) {
      if (line.length < 4) continue;
      const code = line.slice(0, 2);
      const rawPath = line.slice(3).trim();
      const arrowIdx = rawPath.indexOf(' -> ');
      const filePath = (arrowIdx >= 0 ? rawPath.slice(arrowIdx + 4) : rawPath).replace(/^"|"$/g, '');
      if (filePath) map.set(filePath, code);
    }
  } catch {}
  return { isGitRepo: true, branch, files: map };
}

function shellQuoteArg(p) {
  return `'${String(p || '').replace(/'/g, `'\\''`)}'`;
}

function computeNetGitChanges(preSnap, postSnap, codexReportedFiles = []) {
  if (!preSnap?.isGitRepo || !postSnap?.isGitRepo) return null;
  const preFiles = preSnap.files || new Map();
  const postFiles = postSnap.files || new Map();
  const codexOnlyTracked = [];
  const codexOnlyUntracked = [];
  const sharedWithUser = [];
  const reportedSet = new Set(
    (codexReportedFiles || []).map((f) => String(f?.path || '').replace(/^\.\//, ''))
  );

  for (const [filePath, code] of postFiles.entries()) {
    const wasDirty = preFiles.has(filePath);
    if (!wasDirty) {
      if (code === '??') codexOnlyUntracked.push(filePath);
      else codexOnlyTracked.push(filePath);
    } else if (reportedSet.has(filePath)) {
      sharedWithUser.push(filePath);
    }
  }

  const undoParts = [];
  if (codexOnlyTracked.length > 0) {
    undoParts.push(`git checkout -- ${codexOnlyTracked.slice(0, 25).map(shellQuoteArg).join(' ')}`);
  }
  if (codexOnlyUntracked.length > 0) {
    undoParts.push(`rm -f -- ${codexOnlyUntracked.slice(0, 25).map(shellQuoteArg).join(' ')}`);
  }
  const safeUndoCommand = undoParts.length > 0 ? undoParts.join(' && ') : null;

  return {
    preDirtyCount: preFiles.size,
    codexOnlyTracked,
    codexOnlyUntracked,
    sharedWithUser,
    dirtyWorkspaceWarning: preFiles.size > 0,
    safeUndoCommand,
  };
}

async function captureGitDiff(cwd, env) {
  const empty = { stat: null, patch: null, truncated: false, totalBytes: 0, files: [], omittedFiles: [] };
  if (!cwd || !existsSync(cwd)) return empty;
  let stat = null;
  let patch = null;
  let truncated = false;
  let totalBytes = 0;
  const files = [];
  const omittedFiles = [];

  try {
    const { stdout } = await execFileAsync('git', ['diff', '--stat', '--no-color'], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 3_000,
    });
    const trimmed = String(stdout || '').trim();
    if (trimmed) stat = trimmed.slice(0, 3000);
  } catch {}

  try {
    const { stdout } = await execFileAsync('git', ['diff', '--numstat', '--no-color'], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 3_000,
    });
    for (const line of String(stdout || '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split('\t');
      if (parts.length < 3) continue;
      const isBinary = parts[0] === '-' || parts[1] === '-';
      files.push({
        path: parts.slice(2).join('\t'),
        insertions: isBinary ? 0 : Number(parts[0]) || 0,
        deletions: isBinary ? 0 : Number(parts[1]) || 0,
        isBinary,
      });
    }
  } catch {}

  if (stat || files.length > 0) {
    try {
      const { stdout } = await execFileAsync('git', ['diff', '-U2', '--no-color'], {
        cwd,
        env,
        encoding: 'utf8',
        timeout: 3_000,
        maxBuffer: 2 * 1024 * 1024,
      });
      const trimmed = String(stdout || '').trim();
      totalBytes = Buffer.byteLength(trimmed, 'utf8');
      if (trimmed) {
        const MAX_PATCH = 8192;
        if (trimmed.length <= MAX_PATCH) {
          patch = maskSecrets(trimmed);
        } else {
          truncated = true;
          const head = trimmed.slice(0, MAX_PATCH);
          patch = maskSecrets(head) + `\n... [diff truncated: ${totalBytes} bytes total; inspect omitted files via read_file]`;
          // Identify which files did not appear inside the first 8KB preview
          for (const f of files) {
            if (!head.includes(`diff --git a/${f.path}`) && !head.includes(`b/${f.path}`)) {
              omittedFiles.push(f.path);
            }
          }
        }
      }
    } catch {}
  }
  return { stat, patch, truncated, totalBytes, files, omittedFiles };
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
    } else if (ev.type === 'item.completed' && ev.item && typeof ev.item === 'object') {
      const item = ev.item;
      if (item.type === 'agent_message' && typeof item.text === 'string' && item.text.trim()) {
        lastReply = maskSecrets(item.text.trim());
        replies.push(lastReply);
      } else if (item.type === 'file_change' && Array.isArray(item.changes)) {
        for (const ch of item.changes) {
          const p = String(ch?.path || '').trim();
          if (!p) continue;
          const kind = String(ch?.kind || 'update').toLowerCase();
          const tag = kind === 'add' || kind === 'create' ? 'A' : kind === 'delete' || kind === 'remove' ? 'D' : 'M';
          filesMap.set(p, tag);
        }
      } else if (item.type === 'command_execution' && item.command) {
        const cmd = maskSecrets(String(item.command).replace(/\s+/g, ' ').trim()).slice(0, 160);
        const exitCode = typeof item.exit_code === 'number' ? item.exit_code : null;
        if (cmd) commands.push({ cmd, exitCode });
      }
    } else if (ev.type === 'turn.completed' && ev.usage && typeof ev.usage === 'object') {
      usage = {
        inputTokens: Number(ev.usage.input_tokens) || 0,
        cachedInputTokens: Number(ev.usage.cached_input_tokens) || 0,
        outputTokens: Number(ev.usage.output_tokens) || 0,
      };
    } else if (ev.type === 'turn.failed' && ev.error) {
      const msg = typeof ev.error === 'string' ? ev.error : ev.error.message || JSON.stringify(ev.error);
      errors.push(maskSecrets(String(msg)).slice(0, 300));
    } else if (ev.type === 'error' && ev.message) {
      errors.push(maskSecrets(String(ev.message)).slice(0, 300));
    }
  }

  const finalReply = replies.length > 0 ? replies[replies.length - 1] : sawJsonEvent ? lastReply : maskSecrets(stdoutText.trim());
  const modifiedFiles = [...filesMap.entries()].map(([path, kind]) => ({ path, kind }));
  return { sessionId, reply: finalReply, modifiedFiles, commands: commands.slice(-15), usage, errors };
}

/**
 * Persistent idle-reaped `codex app-server --stdio` connection pool.
 * Reuses the initialized JSON-RPC stdio process across consecutive turns
 * (eliminating ~1–2s cold-start + handshake latency per turn), and automatically
 * reaps after 5 minutes of idle time (`unref()`d so CLI scripts exit immediately).
 */
const APP_SERVER_IDLE_MS = 5 * 60_000;
let pooledAppSrv = null; // { key, child, pending, nid, buf, stderr, busy, initialized, onNotify, onFatal, idleTimer, destroy }

function destroyPooledAppServer() {
  if (!pooledAppSrv) return;
  const p = pooledAppSrv;
  pooledAppSrv = null;
  clearTimeout(p.idleTimer);
  for (const [, entry] of p.pending) {
    clearTimeout(entry.timer);
    entry.reject(new Error('app-server closed'));
  }
  p.pending.clear();
  try { p.child.kill('SIGTERM'); } catch {}
  setTimeout(() => { try { p.child.kill('SIGKILL'); } catch {} }, 1500).unref();
}

process.once('exit', destroyPooledAppServer);

function acquireAppServerConn({ target, cleanCwd, env }) {
  const key = `${target.command}|${target.prefixArgs.join('|')}|${env.CODEX_BIN || ''}|${env.MOCK_CRASH_AFTER_TURN || ''}`;
  if (pooledAppSrv && pooledAppSrv.key === key && !pooledAppSrv.busy && !pooledAppSrv.dead && pooledAppSrv.child.exitCode === null) {
    clearTimeout(pooledAppSrv.idleTimer);
    try { pooledAppSrv.child.ref?.(); } catch {}
    pooledAppSrv.busy = true;
    pooledAppSrv.stderr = '';
    return { conn: pooledAppSrv, reused: true };
  }
  if (pooledAppSrv && !pooledAppSrv.busy) {
    destroyPooledAppServer();
  }

  const child = spawn(target.command, [...target.prefixArgs, 'app-server', '--stdio'], {
    cwd: cleanCwd || process.cwd(),
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    shell: target.shell,
  });

  const conn = {
    key,
    child,
    pending: new Map(),
    nid: 1,
    buf: '',
    stderr: '',
    busy: true,
    dead: false,
    initialized: false,
    onNotify: null,
    onFatal: null,
    idleTimer: null,
    callRpc(method, params, rpcTimeoutMs = 15_000) {
      return new Promise((res, rej) => {
        const id = conn.nid++;
        const timer = setTimeout(() => {
          conn.pending.delete(id);
          rej(new Error(`RPC ${method} timed out after ${Math.round(rpcTimeoutMs / 1000)}s`));
        }, rpcTimeoutMs);
        conn.pending.set(id, { resolve: res, reject: rej, timer });
        try {
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
        } catch (err) {
          clearTimeout(timer);
          conn.pending.delete(id);
          rej(err);
        }
      });
    },
    release(keepAlive = true) {
      conn.onNotify = null;
      conn.onFatal = null;
      conn.busy = false;
      if (!keepAlive || conn.dead || child.exitCode !== null || pooledAppSrv !== conn) {
        conn.destroy();
        return;
      }
      try { child.unref?.(); } catch {}
      clearTimeout(conn.idleTimer);
      conn.idleTimer = setTimeout(() => {
        if (pooledAppSrv === conn && !conn.busy) destroyPooledAppServer();
      }, APP_SERVER_IDLE_MS);
      conn.idleTimer.unref();
    },
    destroy() {
      conn.dead = true;
      conn.onNotify = null;
      conn.onFatal = null;
      clearTimeout(conn.idleTimer);
      if (pooledAppSrv === conn) pooledAppSrv = null;
      for (const [, entry] of conn.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error('closed'));
      }
      conn.pending.clear();
      try { child.kill('SIGTERM'); } catch {}
      setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 1500).unref();
    },
  };

  child.stderr?.on('data', (c) => {
    if (conn.stderr.length < 64 * 1024) conn.stderr += c.toString('utf8');
  });

  child.stdout?.on('data', (chunk) => {
    conn.buf += chunk.toString('utf8');
    let idx;
    while ((idx = conn.buf.indexOf('\n')) !== -1) {
      const line = conn.buf.slice(0, idx).trim();
      conn.buf = conn.buf.slice(idx + 1);
      if (!line || !line.startsWith('{')) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id !== undefined && !msg.method && conn.pending.has(msg.id)) {
        const entry = conn.pending.get(msg.id);
        clearTimeout(entry.timer);
        conn.pending.delete(msg.id);
        entry.resolve(msg);
        continue;
      }
      conn.onNotify?.(msg);
    }
  });

  child.on('error', (err) => {
    conn.dead = true;
    const fn = conn.onFatal;
    conn.destroy();
    fn?.('error', err, null);
  });

  child.on('close', (code) => {
    conn.dead = true;
    const fn = conn.onFatal;
    const savedStderr = conn.stderr;
    conn.destroy();
    fn?.('close', null, code, savedStderr);
  });

  if (!pooledAppSrv) pooledAppSrv = conn;
  return { conn, reused: false };
}

/**
 * Primary transport: official `codex app-server --stdio` JSON-RPC 2.0 protocol.
 * Threads created via `thread/start` natively receive `source = 'vscode'` in
 * `~/.codex/state_*.sqlite`, so they appear immediately in Codex Desktop.
 */
function runCodexViaAppServer({
  target,
  mode,
  cleanPrompt,
  cleanCwd,
  cleanSession,
  safeSandbox,
  cleanModel,
  clampedTimeout,
  env,
  runRec,
}) {
  const t0 = Date.now();
  return new Promise((resolvePromise) => {
    let settled = false;
    let threadId = cleanSession || null;
    let lastReply = '';
    const replies = [];
    const filesMap = new Map();
    const commands = [];
    const errors = [];
    let usage = null;
    let turnStarted = false;
    let timedOut = false;

    const { conn, reused } = acquireAppServerConn({ target, cleanCwd, env });
    if (runRec) {
      runRec.transport = 'app-server';
      pushRunEvent(
        runRec,
        'transport',
        reused ? 'Reusing warm codex app-server connection' : 'Connecting via codex app-server --stdio'
      );
    }

    const makeFailResult = (errorMsg, exitCode = 1) => ({
      ok: false,
      mode,
      sessionId: threadId,
      cwd: cleanCwd || process.cwd(),
      sandbox: safeSandbox,
      model: cleanModel || null,
      exitCode,
      durationMs: Date.now() - t0,
      reply: lastReply,
      modifiedFiles: [...filesMap.entries()].map(([path, kind]) => ({ path, kind })),
      commands: commands.slice(-15),
      usage,
      error: errorMsg,
      codexAvailable: true,
      transport: 'app-server',
    });

    const done = (payload, keepAlive = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      conn.release(keepAlive);
      resolvePromise(payload);
    };

    if (runRec) {
      runRec.cancelFn = () => {
        done({ fallback: false, result: makeFailResult('Cancelled by user', null) }, false);
      };
    }

    const killTimer = setTimeout(() => {
      timedOut = true;
      done(
        {
          fallback: false,
          result: makeFailResult(`Timed out after ${Math.round(clampedTimeout / 1000)}s`, null),
        },
        false
      );
    }, clampedTimeout);

    conn.onNotify = (msg) => {
      if (msg.method === 'item/completed' && msg.params?.item) {
        const item = msg.params.item;
        const itype = String(item.type || '');
        if (itype === 'agentMessage' || itype === 'agent_message') {
          const txt = String(item.text || '').trim();
          if (txt) {
            lastReply = maskSecrets(txt);
            replies.push(lastReply);
            pushRunEvent(runRec, 'reply', lastReply.slice(0, 140));
          }
        } else if ((itype === 'fileChange' || itype === 'file_change') && Array.isArray(item.changes)) {
          for (const ch of item.changes) {
            const p = String(ch?.path || '').trim();
            if (!p) continue;
            const k = String(ch?.kind || 'update').toLowerCase();
            const tag = k === 'add' || k === 'create' ? 'A' : k === 'delete' || k === 'remove' ? 'D' : 'M';
            filesMap.set(p, tag);
            pushRunEvent(runRec, 'file', `[${tag}] ${p}`);
          }
          if (runRec) runRec.modifiedFiles = [...filesMap.entries()].map(([path, kind]) => ({ path, kind }));
        } else if (itype === 'commandExecution' || itype === 'command_execution') {
          const cmd = maskSecrets(String(item.command || '').replace(/\s+/g, ' ').trim()).slice(0, 160);
          const ec = typeof item.exitCode === 'number' ? item.exitCode : typeof item.exit_code === 'number' ? item.exit_code : null;
          if (cmd) {
            commands.push({ cmd, exitCode: ec });
            pushRunEvent(runRec, 'cmd', `${cmd}${ec !== null ? ` (exit ${ec})` : ''}`);
            if (runRec) runRec.commands = commands.slice(-15);
          }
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
        if (em) {
          const cleanErr = maskSecrets(String(em)).slice(0, 300);
          errors.push(cleanErr);
          pushRunEvent(runRec, 'error', cleanErr);
        }
      } else if (msg.method === 'turn/completed') {
        const turnErr = msg.params?.turn?.error?.message || msg.params?.error?.message;
        if (turnErr) errors.push(maskSecrets(String(turnErr)).slice(0, 300));
        const finalReply = replies.length > 0 ? replies[replies.length - 1] : lastReply;
        const ok = !timedOut && !runRec?.cancelled && errors.length === 0;
        done(
          {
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
              reusedAppServer: reused,
            },
          },
          ok
        );
      }
    };

    conn.onFatal = (kind, err, code, savedStderr = '') => {
      if (settled) return;
      if (kind === 'error') {
        if (turnStarted || conn.initialized) {
          done(
            {
              fallback: false,
              result: makeFailResult(`Codex app-server error after start: ${maskSecrets(String(err?.message || err))}`, null),
            },
            false
          );
        } else {
          done({ fallback: true }, false);
        }
        return;
      }
      const conflict = /active writer|thread-store conflict/i.test(savedStderr);
      if (conflict && !turnStarted) {
        done({ fallback: true, activeWriterConflict: true }, false);
        return;
      }
      if (turnStarted || conn.initialized) {
        const reason = maskSecrets(savedStderr.trim()).slice(0, 260) || `exit code ${code ?? 'unknown'}`;
        done(
          {
            fallback: false,
            result: makeFailResult(`Codex app-server exited before turn completed (${reason})`, typeof code === 'number' ? code : 1),
          },
          false
        );
      } else {
        done({ fallback: true, activeWriterConflict: conflict }, false);
      }
    };

    (async () => {
      try {
        if (!conn.initialized) {
          const initRes = await conn.callRpc(
            'initialize',
            {
              clientInfo: { name: 'token-tracker', version: '2.1.0' },
              capabilities: null,
            },
            10_000
          );
          if (!initRes || initRes.error) {
            done({ fallback: true }, false);
            return;
          }
          conn.initialized = true;
        }

        const baseThreadParams = {
          cwd: cleanCwd || process.cwd(),
          sandbox: safeSandbox,
          approvalPolicy: 'never',
        };
        if (cleanModel) baseThreadParams.model = cleanModel;

        if (mode === 'resume') {
          const resRes = await conn.callRpc('thread/resume', { threadId: cleanSession, ...baseThreadParams }, 15_000);
          if (resRes?.error) {
            const errTxt = String(resRes.error.message || JSON.stringify(resRes.error));
            done({ fallback: true, activeWriterConflict: /active writer|thread-store conflict/i.test(errTxt) }, false);
            return;
          }
          threadId = resRes?.result?.thread?.id || cleanSession;
        } else {
          const stRes = await conn.callRpc('thread/start', { ...baseThreadParams, ephemeral: false }, 15_000);
          if (stRes?.error || !stRes?.result?.thread?.id) {
            done({ fallback: true }, false);
            return;
          }
          threadId = stRes.result.thread.id;
        }
        if (runRec) {
          runRec.sessionId = threadId;
          pushRunEvent(runRec, 'session', `Thread ${threadId.slice(0, 8)} ready`);
        }

        turnStarted = true;
        const turnRes = await conn.callRpc(
          'turn/start',
          {
            threadId,
            input: [{ type: 'text', text: cleanPrompt }],
          },
          15_000
        );
        if (turnRes?.error) {
          done(
            {
              fallback: false,
              result: makeFailResult(maskSecrets(String(turnRes.error.message || JSON.stringify(turnRes.error))), 1),
            },
            true
          );
        }
      } catch (err) {
        if (turnStarted) {
          done(
            {
              fallback: false,
              result: makeFailResult(`Codex app-server RPC failed: ${maskSecrets(String(err?.message || err))}`, 1),
            },
            false
          );
        } else {
          done({ fallback: true }, false);
        }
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
  target,
  cleanSession,
  cleanPrompt,
  cleanCwd,
  safeSandbox,
  cleanModel,
  clampedTimeout,
  env,
  runRec,
}) {
  const t0 = Date.now();
  if (runRec) {
    runRec.transport = 'queue';
    pushRunEvent(runRec, 'transport', 'Handing off live to active Codex Desktop window via codex queue');
  }

  let DatabaseSync = null;
  try {
    const mod = await import('node:sqlite');
    DatabaseSync = mod?.DatabaseSync || null;
  } catch {}

  const findHistDb = () => {
    const dir = join(homedir(), '.codex');
    if (!existsSync(dir)) return null;
    try {
      const files = readdirSync(dir)
        .filter((f) => /^thread_history_\d+\.sqlite$/.test(f))
        .sort(compareNumericSuffixAsc); // numeric ascending so _10 > _9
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
    await execFileAsync(target.command, [...target.prefixArgs, 'queue', '--thread', cleanSession, '--message', cleanPrompt], {
      cwd: cleanCwd || process.cwd(),
      env,
      encoding: 'utf8',
      timeout: 15_000,
      shell: target.shell,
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
      error: `Failed to queue message into active Codex Desktop thread: ${maskSecrets(String(err?.message || err))}`,
      codexAvailable: true,
      transport: 'queue',
    };
  }

  // Event-driven fs.watch on ~/.codex (thread_history_*.sqlite-wal) with 800ms safety fallback
  const deadline = t0 + Math.min(clampedTimeout, 180_000);
  let completedTurnId = null;
  let timedOut = false;
  if (DatabaseSync && histPath) {
    let wakeResolver = null;
    let watcher = null;
    try {
      watcher = watch(dirname(histPath), (_ev, fname) => {
        if (!fname || String(fname).includes('thread_history')) {
          const fn = wakeResolver;
          wakeResolver = null;
          if (fn) setTimeout(fn, 40);
        }
      });
    } catch {}
    try {
      while (Date.now() < deadline && !runRec?.cancelled) {
        await new Promise((r) => {
          wakeResolver = r;
          setTimeout(() => {
            if (wakeResolver === r) {
              wakeResolver = null;
              r();
            }
          }, 800);
        });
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
    } finally {
      try { watcher?.close(); } catch {}
    }
    if (!completedTurnId && !runRec?.cancelled) timedOut = true;
  }

  if (runRec?.cancelled) {
    return {
      ok: false,
      queued: true,
      mode: 'resume',
      sessionId: cleanSession,
      cwd: cleanCwd || process.cwd(),
      sandbox: safeSandbox,
      model: cleanModel || null,
      exitCode: null,
      durationMs: Date.now() - t0,
      reply: '',
      modifiedFiles: [],
      commands: [],
      usage: null,
      error: 'Stopped waiting for queued Codex Desktop turn (cancelled by user).',
      codexAvailable: true,
      transport: 'queue',
    };
  }

  if (timedOut) {
    return {
      ok: false,
      queued: true,
      timedOut: true,
      mode: 'resume',
      sessionId: cleanSession,
      cwd: cleanCwd || process.cwd(),
      sandbox: safeSandbox,
      model: cleanModel || null,
      exitCode: null,
      durationMs: Date.now() - t0,
      reply: '',
      modifiedFiles: [],
      commands: [],
      usage: null,
      error: `Turn queued into Codex Desktop but timed out after ${Math.round((Date.now() - t0) / 1000)}s waiting for completion.`,
      codexAvailable: true,
      transport: 'queue',
    };
  }

  let reply = '';
  const filesMap = new Map();
  const commands = [];
  if (DatabaseSync && histPath && completedTurnId) {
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

  const replyCaptured = Boolean(reply);
  return {
    ok: true,
    queued: true,
    replyCaptured,
    mode: 'resume',
    sessionId: cleanSession,
    cwd: cleanCwd || process.cwd(),
    sandbox: safeSandbox,
    model: cleanModel || null,
    exitCode: 0,
    durationMs: Date.now() - t0,
    reply:
      reply ||
      (DatabaseSync && histPath
        ? 'Queued and completed in active Codex Desktop thread.'
        : 'Queued live to active Codex Desktop thread (live reply capture requires Node 22.5+ SQLite).'),
    modifiedFiles: [...filesMap.entries()].map(([path, kind]) => ({ path, kind })),
    commands: commands.slice(-15),
    usage: null,
    error: null,
    codexAvailable: true,
    transport: 'queue',
    note: 'Executed in open Codex Desktop window (inherits active Desktop thread sandbox/model).',
  };
}

/**
 * Execute a new Codex task or send a follow-up instruction to an existing Codex session.
 * Prefers official `codex app-server --stdio` (native Desktop-visible `vscode` threads),
 * hands off via `codex queue` if Codex Desktop holds the active writer lock,
 * and falls back to `codex exec` / `codex exec resume` for older CLIs.
 */
export async function runCodexTask({
  prompt,
  cwd = '',
  sessionId = '',
  conversationId = '',
  newSession = false,
  sandbox = 'read-only',
  model = '',
  timeoutMs = 180_000,
  skipGitRepoCheck = true,
  env = process.env,
  preCreatedRunRec = null,
} = {}) {
  const cleanPrompt = String(prompt || '').trim();
  const safeSandbox = ALLOWED_SANDBOXES.has(sandbox) ? sandbox : 'read-only';
  const cleanCwd = String(cwd || '').trim();
  const cleanConvId = String(conversationId || '').trim();
  const effectiveCwd = cleanCwd || process.cwd();
  const preGitSnap =
    cleanCwd && existsSync(cleanCwd)
      ? await captureGitStatusSnapshot(cleanCwd, env)
      : { isGitRepo: false, branch: '', files: new Map() };
  const activeBranch = preGitSnap.branch || '';

  let cleanSession = String(sessionId || '').trim().replace(/^(?:codex:|#)/i, '');
  let reusedBinding = false;
  if (!cleanSession && !newSession && cleanCwd) {
    const bound = getWorkspaceCodexBinding(cleanCwd, {
      env,
      conversationId: cleanConvId,
      branch: activeBranch,
    });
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

  const cli = await detectCodexCliAsync({ env });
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

  const runRec =
    preCreatedRunRec ||
    createRunRecord({
      prompt: cleanPrompt,
      cwd: cleanCwd,
      sessionId: cleanSession,
      sandbox: safeSandbox,
      model: cleanModel,
    });

  const bindScope = resolveBindingScope({ conversationId: cleanConvId, branch: activeBranch });
  const lockKey = cleanSession
    ? `sid:${cleanSession}`
    : `ws:${normalizeBindKey(effectiveCwd, bindScope)}`;
  return withSessionLock(lockKey, async () => {
    const target = resolveSpawnTarget(cli.binPath);
    const finalize = async (res) => {
      let gitDiffStat = null;
      let gitDiffPatch = null;
      let gitDiffTruncated = false;
      let gitDiffTotalBytes = 0;
      let gitDiffFiles = [];
      let gitDiffOmittedFiles = [];
      let netChanges = null;
      if (res && res.ok && safeSandbox === 'workspace-write') {
        const workCwd = cleanCwd || res.cwd;
        const [diff, postGitSnap] = await Promise.all([
          captureGitDiff(workCwd, env),
          captureGitStatusSnapshot(workCwd, env),
        ]);
        gitDiffStat = diff.stat;
        gitDiffPatch = diff.patch;
        gitDiffTruncated = diff.truncated;
        gitDiffTotalBytes = diff.totalBytes;
        gitDiffFiles = diff.files;
        gitDiffOmittedFiles = diff.omittedFiles;
        netChanges = computeNetGitChanges(preGitSnap, postGitSnap, res.modifiedFiles);
      }
      if (res && res.ok && res.sessionId && (cleanCwd || res.cwd)) {
        saveWorkspaceCodexBinding(cleanCwd || res.cwd, res.sessionId, {
          env,
          conversationId: cleanConvId,
          branch: activeBranch,
        });
      }
      runRec.sessionId = res?.sessionId || runRec.sessionId;
      runRec.modifiedFiles = res?.modifiedFiles || runRec.modifiedFiles;
      runRec.commands = res?.commands || runRec.commands;
      runRec.gitDiffStat = gitDiffStat;
      runRec.netChanges = netChanges;
      runRec.result = res;
      runRec.finishedAt = Date.now();
      runRec.status = runRec.cancelled ? 'cancelled' : res?.ok ? 'completed' : 'failed';
      runRec.error = res?.error || null;
      pushRunEvent(runRec, runRec.status, res?.ok ? 'Completed' : res?.error || 'Failed');
      return {
        ...res,
        runId: runRec.runId,
        ...(gitDiffStat ? { gitDiffStat } : {}),
        ...(gitDiffPatch ? { gitDiffPatch } : {}),
        ...(gitDiffTruncated ? { gitDiffTruncated, gitDiffTotalBytes, gitDiffOmittedFiles } : {}),
        ...(gitDiffFiles.length > 0 ? { gitDiffFiles } : {}),
        ...(netChanges ? { netChanges } : {}),
        ...(bindScope ? { bindingScope: bindScope } : {}),
        ...(reusedBinding ? { reusedBinding: true } : {}),
      };
    };

    const appSrv = await runCodexViaAppServer({
      target,
      mode,
      cleanPrompt,
      cleanCwd,
      cleanSession,
      safeSandbox,
      cleanModel,
      clampedTimeout,
      env,
      runRec,
    });
    if (!appSrv.fallback && appSrv.result) {
      return finalize(appSrv.result);
    }
    if (appSrv.activeWriterConflict && mode === 'resume') {
      return finalize(
        await runCodexViaQueue({
          target,
          cleanSession,
          cleanPrompt,
          cleanCwd,
          safeSandbox,
          cleanModel,
          clampedTimeout,
          env,
          runRec,
        })
      );
    }

    runRec.transport = 'exec';
    pushRunEvent(runRec, 'transport', 'Falling back to codex exec');

    // When Windows falls back to an unresolvable `.cmd` shim (`target.shell === true`),
    // pass the prompt via stdin (`-`) so cmd.exe never parses prompt metacharacters.
    const passViaStdin = target.shell === true;
    const args = [...target.prefixArgs];
    if (mode === 'resume') {
      args.push('exec', 'resume', '--json');
      args.push('-c', `sandbox_mode="${safeSandbox}"`);
      if (cleanModel) args.push('-m', cleanModel);
      if (skipGitRepoCheck) args.push('--skip-git-repo-check');
      args.push(cleanSession, passViaStdin ? '-' : cleanPrompt);
    } else {
      args.push('exec', '--json', '--sandbox', safeSandbox);
      if (cleanCwd) args.push('-C', cleanCwd);
      if (cleanModel) args.push('-m', cleanModel);
      if (skipGitRepoCheck) args.push('--skip-git-repo-check');
      args.push(passViaStdin ? '-' : cleanPrompt);
    }

    const t0 = Date.now();
    const execRes = await new Promise((resolvePromise) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;

      const child = spawn(target.command, args, {
        cwd: cleanCwd || process.cwd(),
        env,
        stdio: [passViaStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
        shell: target.shell,
      });

      if (passViaStdin) {
        try {
          child.stdin?.write(cleanPrompt);
          child.stdin?.end();
        } catch {}
      }

      const killChild = () => {
        try { child.kill('SIGTERM'); } catch {}
        setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 3_000).unref();
      };

      runRec.cancelFn = () => {
        killChild();
      };

      const MAX_BUF = 2 * 1024 * 1024; // 2 MiB output cap
      child.stdout?.on('data', (chunk) => {
        if (stdout.length < MAX_BUF) stdout += chunk.toString('utf8');
      });
      child.stderr?.on('data', (chunk) => {
        if (stderr.length < 256 * 1024) stderr += chunk.toString('utf8');
      });

      const killTimer = setTimeout(() => {
        timedOut = true;
        killChild();
      }, clampedTimeout);

      const finish = (exitCode, spawnErr = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        const durationMs = Date.now() - t0;
        const parsed = parseCodexJsonlOutput(stdout);
        const resolvedSessionId = parsed.sessionId || cleanSession || null;
        const errParts = [];
        if (runRec.cancelled) errParts.push('Cancelled by user');
        if (spawnErr) errParts.push(String(spawnErr.message || spawnErr));
        if (timedOut) errParts.push(`Timed out after ${Math.round(clampedTimeout / 1000)}s`);
        if (parsed.errors.length > 0) errParts.push(...parsed.errors);
        if (exitCode !== 0 && !parsed.reply && stderr.trim()) {
          errParts.push(maskSecrets(stderr.trim()).slice(0, 400));
        }
        const ok = !runRec.cancelled && !spawnErr && !timedOut && exitCode === 0 && parsed.errors.length === 0;
        resolvePromise({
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
  const failedCmds = (res.commands || []).filter((c) => c.exitCode !== null && c.exitCode !== undefined && c.exitCode !== 0);
  if (zh) {
    lines.push(
      `### ${failedCmds.length > 0 ? '⚠️' : '✓'} Codex ${res.mode === 'resume' ? '续聊执行' : '新任务'}完成（${sec}s · \`${res.sandbox}\`${res.transport ? ` · ${res.transport}` : ''}）`
    );
    lines.push('');
    lines.push('#### [P0 验收摘要]');
    if (res.sessionId) lines.push(`- **Codex 会话 ID**：\`${res.sessionId}\``);
    if (res.cwd) lines.push(`- **工作目录**：\`${res.cwd}\``);
    if (res.usage) {
      lines.push(
        `- **本次 Codex 消耗**：输入 \`${res.usage.inputTokens}\`（缓存命中 \`${res.usage.cachedInputTokens}\`）· 输出 \`${res.usage.outputTokens}\``
      );
    }
    if (res.modifiedFiles?.length > 0) {
      lines.push(
        `- **改动文件 (${res.modifiedFiles.length})**：${res.modifiedFiles.map((f) => `\`[${f.kind}] ${f.path}\``).join(' · ')}`
      );
    } else {
      lines.push('- **改动文件**：无代码改动');
    }
    if (failedCmds.length > 0) {
      lines.push(
        `- **❌ 失败命令 (${failedCmds.length})**：${failedCmds.slice(-4).map((c) => `\`${c.cmd}\` _(exit ${c.exitCode})_`).join(' · ')}`
      );
    }
    if (res.commands?.length > 0) {
      lines.push(
        `- **执行命令 (${res.commands.length})**：${res.commands.slice(-4).map((c) => `\`${c.cmd}\`${c.exitCode ? ` (exit ${c.exitCode})` : ''}`).join(' · ')}`
      );
    }
    if (res.netChanges) {
      const nc = res.netChanges;
      const pureCount = (nc.codexOnlyTracked?.length || 0) + (nc.codexOnlyUntracked?.length || 0);
      if (nc.dirtyWorkspaceWarning) {
        lines.push(
          `- **工作区隔离提示**：派单前已有 \`${nc.preDirtyCount}\` 个未提交改动；本次纯 Codex 净改动 \`${pureCount}\` 个文件${nc.sharedWithUser?.length ? `，与用户未提交改动重叠 \`${nc.sharedWithUser.length}\` 个（${nc.sharedWithUser.map((f) => `\`${f}\``).join(', ')}）` : ''}`
        );
      }
      if (nc.safeUndoCommand) {
        lines.push(`- **安全回滚（仅撤销 Codex 净改动）**：\`${nc.safeUndoCommand}\``);
      }
    }
    if (res.gitDiffStat) {
      lines.push('', '#### Git Diff 摘要', '```text', res.gitDiffStat, '```');
    }
    if (res.gitDiffTruncated && res.gitDiffOmittedFiles?.length > 0) {
      lines.push(
        '',
        `> ⚠️ **Diff 超过 8 KB（总计 ${(res.gitDiffTotalBytes / 1024).toFixed(1)} KB）**，以下文件未在下方 patch 中完整展示，请使用 \`read_file\` 逐一复核：${res.gitDiffOmittedFiles.map((f) => `\`${f}\``).join(' · ')}`
      );
    }
    if (res.gitDiffPatch) {
      lines.push('', '#### 精简 Diff（≤8KB）', '```diff', res.gitDiffPatch, '```');
    }
    if (res.reply) {
      lines.push('');
      lines.push('#### Codex 回复摘要');
      lines.push(res.reply.slice(0, 4000));
    }
  } else {
    lines.push(
      `### ${failedCmds.length > 0 ? '⚠️' : '✓'} Codex ${res.mode === 'resume' ? 'Resume' : 'Task'} Completed (${sec}s · \`${res.sandbox}\`${res.transport ? ` · ${res.transport}` : ''})`
    );
    lines.push('');
    lines.push('#### [P0 Acceptance Summary]');
    if (res.sessionId) lines.push(`- **Codex Session ID**: \`${res.sessionId}\``);
    if (res.cwd) lines.push(`- **Workspace**: \`${res.cwd}\``);
    if (res.usage) {
      lines.push(
        `- **Codex Usage**: input \`${res.usage.inputTokens}\` (cached \`${res.usage.cachedInputTokens}\`) · output \`${res.usage.outputTokens}\``
      );
    }
    if (res.modifiedFiles?.length > 0) {
      lines.push(
        `- **Modified Files (${res.modifiedFiles.length})**: ${res.modifiedFiles.map((f) => `\`[${f.kind}] ${f.path}\``).join(' · ')}`
      );
    } else {
      lines.push('- **Modified Files**: No code changes');
    }
    if (failedCmds.length > 0) {
      lines.push(
        `- **❌ Failed Commands (${failedCmds.length})**: ${failedCmds.slice(-4).map((c) => `\`${c.cmd}\` _(exit ${c.exitCode})_`).join(' · ')}`
      );
    }
    if (res.commands?.length > 0) {
      lines.push(
        `- **Commands (${res.commands.length})**: ${res.commands.slice(-4).map((c) => `\`${c.cmd}\`${c.exitCode ? ` (exit ${c.exitCode})` : ''}`).join(' · ')}`
      );
    }
    if (res.netChanges) {
      const nc = res.netChanges;
      const pureCount = (nc.codexOnlyTracked?.length || 0) + (nc.codexOnlyUntracked?.length || 0);
      if (nc.dirtyWorkspaceWarning) {
        lines.push(
          `- **Workspace Isolation**: \`${nc.preDirtyCount}\` pre-existing uncommitted files; \`${pureCount}\` net Codex-only files${nc.sharedWithUser?.length ? `, \`${nc.sharedWithUser.length}\` overlapping user edits (${nc.sharedWithUser.map((f) => `\`${f}\``).join(', ')})` : ''}`
        );
      }
      if (nc.safeUndoCommand) {
        lines.push(`- **Safe Undo (Codex net changes only)**: \`${nc.safeUndoCommand}\``);
      }
    }
    if (res.gitDiffStat) {
      lines.push('', '#### Git Diff Summary', '```text', res.gitDiffStat, '```');
    }
    if (res.gitDiffTruncated && res.gitDiffOmittedFiles?.length > 0) {
      lines.push(
        '',
        `> ⚠️ **Diff exceeded 8 KB (${(res.gitDiffTotalBytes / 1024).toFixed(1)} KB total)** — inspect these omitted files with \`read_file\` before approving: ${res.gitDiffOmittedFiles.map((f) => `\`${f}\``).join(' · ')}`
      );
    }
    if (res.gitDiffPatch) {
      lines.push('', '#### Compact Diff (≤8KB)', '```diff', res.gitDiffPatch, '```');
    }
    if (res.reply) {
      lines.push('');
      lines.push('#### Codex Reply');
      lines.push(res.reply.slice(0, 4000));
    }
  }
  return lines.join('\n');
}

/**
 * Non-blocking async dispatch: immediately creates a run record, launches runCodexTask
 * in the background, and returns { ok: true, started: true, runId, status: 'running' }
 * so the caller (e.g. Antigravity main chat) can inspect live progress via getCodexRunStatus
 * or abort via cancelCodexRun without blocking in a black box.
 */
export async function startCodexTaskAsync(options = {}) {
  const cleanPrompt = String(options.prompt || '').trim();
  const safeSandbox = ALLOWED_SANDBOXES.has(options.sandbox) ? options.sandbox : 'read-only';
  const cleanCwd = String(options.cwd || '').trim();
  if (!cleanPrompt) {
    return { ok: false, started: false, error: 'Prompt is required.' };
  }
  const cli = await detectCodexCliAsync({ env: options.env || process.env });
  if (!cli.available || !cli.binPath) {
    return {
      ok: false,
      started: false,
      codexAvailable: false,
      installHint: cli.installHint,
      error: `OpenAI Codex CLI (\`codex\`) not found on this machine. ${cli.installHint}`,
    };
  }
  if (cleanCwd && !existsSync(cleanCwd)) {
    return { ok: false, started: false, error: `Workspace directory does not exist: ${cleanCwd}` };
  }
  const runRec = createRunRecord({
    prompt: cleanPrompt,
    cwd: cleanCwd,
    sessionId: String(options.sessionId || '').trim().replace(/^(?:codex:|#)/i, ''),
    sandbox: safeSandbox,
    model: String(options.model || '').trim(),
  });
  // Fire-and-forget background execution tracked in activeRuns
  runCodexTask({ ...options, preCreatedRunRec: runRec }).catch((err) => {
    runRec.finishedAt = Date.now();
    runRec.status = 'failed';
    runRec.error = String(err?.message || err || 'Unknown error');
    pushRunEvent(runRec, 'failed', runRec.error);
  });
  return {
    ok: true,
    started: true,
    async: true,
    runId: runRec.runId,
    status: 'running',
    cwd: cleanCwd || process.cwd(),
    sandbox: safeSandbox,
    message: `Dispatched to Codex in background (runId=${runRec.runId}). Poll get_codex_run_status or stop via cancel_codex_run.`,
  };
}

/**
 * Cross-model Second-Opinion Code Review: strictly read-only, gathers current git diff
 * (uncommitted or against baseRef) and asks local OpenAI Codex for an independent P0/P1/P2 audit.
 */
export async function runCodexSecondOpinionReview({
  cwd = '',
  baseRef = '',
  focus = '',
  sessionId = '',
  model = '',
  timeoutMs = 180_000,
  lang = 'zh',
  env = process.env,
} = {}) {
  const workDir = String(cwd || '').trim() || process.cwd();
  if (!existsSync(workDir)) {
    return { ok: false, error: `Workspace directory does not exist: ${workDir}` };
  }
  const zh = lang !== 'en';
  const cleanRef = String(baseRef || '').trim();
  // Validate baseRef against safe git ref chars to prevent flag injection
  if (cleanRef && !/^[A-Za-z0-9._/~^-]+$/.test(cleanRef)) {
    return { ok: false, error: `Invalid git baseRef: ${cleanRef}` };
  }

  let statusText = '';
  let diffStat = '';
  let diffBody = '';
  try {
    const { stdout } = await execFileAsync('git', ['status', '--short'], { cwd: workDir, env, encoding: 'utf8', timeout: 3_000 });
    statusText = String(stdout || '').trim().slice(0, 2000);
  } catch {
    return { ok: false, error: `Not a git repository (or git unavailable): ${workDir}` };
  }

  const diffArgs = cleanRef ? ['diff', `${cleanRef}...HEAD`, '--no-color'] : ['diff', 'HEAD', '--no-color'];
  try {
    const { stdout } = await execFileAsync('git', [...diffArgs, '--stat'], { cwd: workDir, env, encoding: 'utf8', timeout: 3_000 });
    diffStat = String(stdout || '').trim().slice(0, 3000);
  } catch {}
  try {
    const { stdout } = await execFileAsync('git', [...diffArgs, '-U3'], { cwd: workDir, env, encoding: 'utf8', timeout: 5_000, maxBuffer: 2 * 1024 * 1024 });
    diffBody = maskSecrets(String(stdout || '').trim());
  } catch {}

  if (!diffBody && !statusText) {
    return {
      ok: true,
      noChanges: true,
      cwd: workDir,
      sandbox: 'read-only',
      durationMs: 0,
      reply: zh ? '当前工作区没有未提交的改动需要审查。' : 'No uncommitted changes found in this workspace to review.',
    };
  }

  const MAX_DIFF_CHARS = 32_000;
  const diffSnippet = diffBody.length > MAX_DIFF_CHARS
    ? diffBody.slice(0, MAX_DIFF_CHARS) + `\n... [truncated at 32KB; total ${diffBody.length} chars — inspect remaining files directly if needed]`
    : diffBody;

  const focusLine = String(focus || '').trim();
  const prompt = zh
    ? [
        '请作为独立的代码审查专家（Second-Opinion Reviewer，严格只读，不要修改任何文件），对当前仓库的改动做高信噪比缺陷审计。',
        focusLine ? `重点关注：${focusLine}` : '重点排查：逻辑 Bug、边界条件/空值、并发竞态、安全与注入风险、性能退化、破坏向后兼容的回归。',
        '输出要求：按 **P0（必须修）/ P1（建议修）/ P2（可选优化）** 分级列出真实问题，附精确文件路径与行号及修复建议；不要客套话，不要复述代码，如无真实问题请直接说明"未发现明显缺陷"。',
        statusText ? `\n## git status --short\n\`\`\`text\n${statusText}\n\`\`\`` : '',
        diffStat ? `\n## git diff --stat\n\`\`\`text\n${diffStat}\n\`\`\`` : '',
        diffSnippet ? `\n## git diff\n\`\`\`diff\n${diffSnippet}\n\`\`\`` : '',
      ].filter(Boolean).join('\n')
    : [
        'Act as an independent Second-Opinion Code Reviewer (strictly read-only; do NOT modify any files). Audit the workspace diff below for real defects.',
        focusLine ? `Focus areas: ${focusLine}` : 'Focus on: logic bugs, edge cases/null handling, race conditions, security/injection risks, performance regressions, and breaking changes.',
        'Output format: Group real findings by **P0 (Blocker) / P1 (Important) / P2 (Nice-to-have)** with exact file paths, line references, and concrete fixes. Skip fluff; if no real issues exist, state "No material defects found."',
        statusText ? `\n## git status --short\n\`\`\`text\n${statusText}\n\`\`\`` : '',
        diffStat ? `\n## git diff --stat\n\`\`\`text\n${diffStat}\n\`\`\`` : '',
        diffSnippet ? `\n## git diff\n\`\`\`diff\n${diffSnippet}\n\`\`\`` : '',
      ].filter(Boolean).join('\n');

  const res = await runCodexTask({
    prompt,
    cwd: workDir,
    sessionId,
    newSession: !sessionId,
    sandbox: 'read-only',
    model,
    timeoutMs,
    env,
  });
  return { ...res, reviewMode: true, baseRef: cleanRef || 'HEAD', gitDiffStat: diffStat || res.gitDiffStat || null };
}

export function formatCodexPairTitle(rawTitle, pairId = null) {
  const clean = String(rawTitle || '')
    .replace(/^\s*\[(?:AGY|Antigravity)\s*#?\d+\]\s*/i, '')
    .trim();
  const base = clean || 'Codex Session';
  if (Number.isFinite(pairId) && pairId > 0) {
    return `[AGY #${Math.floor(pairId)}] ${base}`.slice(0, 120);
  }
  return base.slice(0, 120);
}

/**
 * Rename a Codex thread via the official `codex app-server --stdio` `thread/name/set` RPC.
 * Never touches `~/.codex/*.sqlite` directly. Reuses the warm app-server pool when idle.
 */
export async function renameCodexThread({ threadId, name, cwd = '', env = process.env } = {}) {
  const tid = String(threadId || '').trim().replace(/^(?:codex:|#)/i, '');
  const cleanName = String(name || '').trim().slice(0, 120);
  if (!tid || !cleanName) return { ok: false, error: 'threadId and name are required' };
  const cli = await detectCodexCliAsync({ env });
  if (!cli.available || !cli.binPath) return { ok: false, error: 'Codex CLI not available' };

  const target = resolveSpawnTarget(cli.binPath);
  const { conn } = acquireAppServerConn({ target, cleanCwd: cwd || process.cwd(), env });
  let keepAlive = true;
  try {
    if (!conn.initialized) {
      await conn.callRpc(
        'initialize',
        { clientInfo: { name: 'token-tracker', title: 'Token Tracker', version: '2.6.0' } },
        8_000
      );
      conn.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} }) + '\n');
      conn.initialized = true;
    }
    await conn.callRpc('thread/name/set', { threadId: tid, name: cleanName }, 8_000);
    return { ok: true, threadId: tid, name: cleanName };
  } catch (err) {
    keepAlive = false;
    return { ok: false, threadId: tid, error: String(err?.message || err) };
  } finally {
    conn.release(keepAlive);
  }
}
