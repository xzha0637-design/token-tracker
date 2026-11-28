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
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

const ALLOWED_SANDBOXES = new Set(['read-only', 'workspace-write']);
const INSTALL_HINT =
  'Install OpenAI Codex CLI: `npm install -g @openai/codex` (or `brew install --cask codex`), then sign in once via `codex` (reuses `~/.codex` auth). You can also set `CODEX_BIN=/path/to/codex`.';

let cachedDetect = null; // { at, pathKey, result }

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
        join(home, '.pnpm', 'codex'),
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

  if (!binPath) {
    const res = {
      available: false,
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
    binPath,
    version,
    installHint: null,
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
 * Execute a new Codex task (`codex exec`) or send a follow-up instruction to an
 * existing Codex session (`codex exec resume <sessionId> <prompt>`).
 */
export async function runCodexTask({
  prompt,
  cwd = '',
  sessionId = '',
  sandbox = 'read-only',
  model = '',
  timeoutMs = 180_000,
  skipGitRepoCheck = false,
  env = process.env,
} = {}) {
  const cleanPrompt = String(prompt || '').trim();
  const safeSandbox = ALLOWED_SANDBOXES.has(sandbox) ? sandbox : 'read-only';
  const cleanSession = String(sessionId || '').trim().replace(/^codex:/i, '');
  const mode = cleanSession ? 'resume' : 'exec';
  const cleanCwd = String(cwd || '').trim();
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
  const useShell = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(cli.binPath);

  return new Promise((resolve) => {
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
      });
    };

    child.on('error', (err) => finish(null, err));
    child.on('close', (code) => finish(code, null));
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
