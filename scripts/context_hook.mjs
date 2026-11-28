#!/usr/bin/env node
/**
 * PreInvocation Hook for Zero-Latency `/context` & `/ctx`.
 *
 * Fast-exits without importing heavy modules on normal messages.
 * When the user invokes `/context` or `/ctx` — whether typed as plain text,
 * selected from the `/` Slash Command menu (where `lastUserInput` may omit
 * the structured chip and leave only whitespace/args), wrapped in XML
 * `<USER_REQUEST>`, or namespaced `/token-tracker:context` — parses the local
 * transcript directly and injects `metadata.user_markdown` with
 * `systemMessage: ""` and `terminationBehavior: "terminate"` (0 LLM calls,
 * 0 tokens, ~40ms instant response right inside Chat).
 *
 * Typing `/context card`, `/context ui`, or natural-language follow-ups passes
 * through untouched so the agent renders the interactive HTML/SVG MCP card.
 */
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';

function extractCommandText(rawInput) {
  let s = String(rawInput || '');
  // Unwrap Antigravity's XML prompt envelope (<USER_REQUEST>...</USER_REQUEST><ADDITIONAL_METADATA>...)
  const reqMatch = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i.exec(s);
  if (reqMatch) {
    s = reqMatch[1];
  } else {
    const metaIdx = s.search(/<ADDITIONAL_METADATA>/i);
    if (metaIdx !== -1) s = s.slice(0, metaIdx);
  }
  s = s.trim().replace(/\s+/g, ' ');
  // Normalize mention-style slash chips like `@[context]` or `@[/context]`
  s = s.replace(/^@\[\/?((?:token-tracker[:/])?(?:context|ctx))\]/i, '/$1');
  return s;
}

function parseInstantContextCommand(input) {
  // Match `/context`, `/ctx`, `/token-tracker:context`, `/token-tracker/context`
  // with optional `zh|en` and/or conversation UUID prefix (in either order).
  const m =
    /^\/(?:(?:token-tracker[:/])?context|ctx)(?:\s+([a-z0-9-]+))?(?:\s+([a-z0-9-]+))?$/i.exec(
      input
    );
  if (!m) return null;

  let explicitLang = null;
  let explicitConvId = null;

  for (const rawArg of [m[1], m[2]]) {
    if (!rawArg) continue;
    const arg = rawArg.toLowerCase();
    if (arg === 'zh' || arg === 'en') {
      if (explicitLang) return null;
      explicitLang = arg;
      continue;
    }
    // Require UUID-like hex prefix: 4-36 hex/hyphen chars AND either >=8 chars or contains a digit/hyphen
    // so short English words (e.g. `card`, `cafe`, `ui`) pass through to the LLM.
    if (/^[a-f0-9-]{4,36}$/.test(arg) && (arg.length >= 8 || /[0-9-]/.test(arg))) {
      if (explicitConvId) return null;
      explicitConvId = arg;
      continue;
    }
    // Any other token (e.g. `card`, `ui`, `help`) falls through to the LLM + MCP card.
    return null;
  }

  return { explicitLang, explicitConvId };
}

/**
 * When the user clicks `/context` from Antigravity's Slash Command autocomplete
 * menu, it may be stored as a structured chip rather than plain text in
 * `payload.lastUserInput` (leaving `lastUserInput` empty or with only trailing
 * args like `en`). Read ONLY the last 8 KB of `transcriptPath` (~0.05 ms) to
 * check whether the immediately preceding step is a `USER_INPUT` `/context`.
 */
function readLatestUserInputFromTranscript(transcriptPath) {
  if (!transcriptPath || typeof transcriptPath !== 'string') return '';
  let fd = null;
  try {
    const st = statSync(transcriptPath);
    if (!st.isFile() || st.size === 0) return '';
    const readLen = Math.min(st.size, 8192);
    const buf = Buffer.allocUnsafe(readLen);
    fd = openSync(transcriptPath, 'r');
    readSync(fd, buf, 0, readLen, st.size - readLen);
    const tail = buf.toString('utf8').trimEnd();
    const lastNl = tail.lastIndexOf('\n');
    const lastLine = lastNl === -1 ? tail : tail.slice(lastNl + 1);
    if (!/\/(?:(?:token-tracker[:/])?context|ctx)\b/i.test(lastLine)) return '';
    const step = JSON.parse(lastLine);
    if (step && step.type === 'USER_INPUT' && typeof step.content === 'string') {
      return step.content;
    }
  } catch {
    return '';
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
  return '';
}

let raw = '';
try {
  raw = readFileSync(0, 'utf-8');
} catch {
  process.stdout.write('{}');
  process.exit(0);
}

if (!raw) {
  process.stdout.write('{}');
  process.exit(0);
}

let payload;
try {
  payload = JSON.parse(raw);
} catch {
  process.stdout.write('{}');
  process.exit(0);
}

// Fast-exit on multi-step tool loop continuations (`invocationNum > 1`);
// a real `/context` turn always terminates on `invocationNum === 1`.
if (payload.invocationNum && payload.invocationNum > 1) {
  process.stdout.write('{}');
  process.exit(0);
}

let commandText = extractCommandText(payload.lastUserInput);
let parsed = parseInstantContextCommand(commandText);

// Fallback for structured Slash Command chips / skill-expanded inputs whose
// `payload.lastUserInput` format differs from the raw `<USER_REQUEST>` text:
// probe only the last 8 KB of `transcriptPath` (~0.05 ms) on invocation 1.
if (!parsed && payload.transcriptPath) {
  const transcriptUserContent = readLatestUserInputFromTranscript(payload.transcriptPath);
  if (transcriptUserContent) {
    commandText = extractCommandText(transcriptUserContent);
    parsed = parseInstantContextCommand(commandText);
  }
}

if (!parsed) {
  process.stdout.write('{}');
  process.exit(0);
}

const { explicitLang, explicitConvId } = parsed;
const targetConvId = explicitConvId || payload.conversationId || null;

try {
  const { analyzeConversationContext, renderInstantContextCard } = await import(
    './token_stats.mjs'
  );
  const ctx = await analyzeConversationContext(targetConvId, {
    skipRecentList: true,
    strictMatch: Boolean(targetConvId),
    transcriptPath: explicitConvId ? null : payload.transcriptPath || null,
    workspacePaths: payload.workspacePaths || null,
  });

  const markdown = renderInstantContextCard(ctx, explicitLang || payload.locale || null);

  process.stdout.write(
    JSON.stringify({
      injectSteps: [
        {
          systemMessage: {
            systemMessage: '',
            metadata: {
              user_markdown: markdown,
            },
          },
        },
      ],
      terminationBehavior: 'terminate',
    })
  );
} catch {
  // Never break a turn if local transcript parsing hits an unexpected error;
  // fall back cleanly to the LLM + interactive MCP card.
  process.stdout.write('{}');
  process.exit(0);
}
