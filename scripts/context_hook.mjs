#!/usr/bin/env node
/**
 * PreInvocation Hook for Zero-Latency `/context` & `/ctx`.
 *
 * Fast-exits in ~25ms on normal messages without importing anything heavy.
 * When the user invokes `/context` or `/ctx` (plain text, slash-command chip,
 * XML-wrapped `<USER_REQUEST>`, or namespaced `/token-tracker:context`), parses
 * the local transcript directly and injects `metadata.user_markdown` with
 * `systemMessage: ""` and `terminationBehavior: "terminate"` — ZERO LLM calls,
 * ZERO tokens spent, ~40ms instant response right inside Chat!
 *
 * Typing `/context card`, `/context ui`, or natural-language follow-ups passes
 * through untouched so the agent can render the interactive HTML/SVG MCP card.
 */
import { readFileSync } from 'node:fs';

const FAST_HINT_RE = /\/(?:(?:token-tracker[:/])?context|ctx)\b/i;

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
  return s.trim().replace(/\s+/g, ' ');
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
    // Any other token (e.g. `card`, `ui`, `help`) should fall through to the LLM + MCP card.
    return null;
  }

  return { explicitLang, explicitConvId };
}

let raw = '';
try {
  raw = readFileSync(0, 'utf-8');
} catch {
  process.stdout.write('{}');
  process.exit(0);
}

// Fast regex pre-check before JSON.parse so normal turns pay near-zero overhead.
if (!raw || !FAST_HINT_RE.test(raw)) {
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

const commandText = extractCommandText(payload.lastUserInput);
const parsed = parseInstantContextCommand(commandText);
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
