#!/usr/bin/env node
/**
 * PreInvocation Hook for Zero-Latency `/context` & `/ctx`.
 *
 * Fast-exits in ~25ms on normal messages without importing anything heavy.
 * When the user types `/context` or `/ctx` (optionally with a conversation ID),
 * parses the local transcript directly and injects `metadata.user_markdown`
 * with `systemMessage: ""` and `terminationBehavior: "terminate"` — ZERO LLM
 * calls, ZERO tokens spent, ~70ms instant response right inside Chat!
 *
 * Typing `/context card` or `/context ui` bypasses this hook so the agent can
 * render the full interactive HTML/SVG MCP App card via `show_context_window`.
 */
import { readFileSync } from 'node:fs';

let raw = '';
try {
  raw = readFileSync(0, 'utf-8');
} catch {
  process.stdout.write('{}');
  process.exit(0);
}

// Fast string pre-check before JSON.parse so non-context turns pay near-zero overhead.
if (!raw || (!raw.includes('/context') && !raw.includes('/ctx'))) {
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

// Only intercept the initial user turn (invocationNum === 1).
if (payload.invocationNum && payload.invocationNum !== 1) {
  process.stdout.write('{}');
  process.exit(0);
}

const input = String(payload.lastUserInput || '').trim();
// Match `/context`, `/ctx`, or `/context <uuid-or-prefix>` (4-36 hex/hyphen chars).
// Leave `/context card`, `/context ui`, or natural-language follow-ups to the LLM + MCP card.
const match = /^\/(?:context|ctx)(?:\s+([a-f0-9-]{4,36}))?$/i.exec(input);
if (!match) {
  process.stdout.write('{}');
  process.exit(0);
}

const explicitConvId = match[1] || null;
const targetConvId = explicitConvId || payload.conversationId || null;

const { analyzeConversationContext, renderInstantContextCard } = await import('./token_stats.mjs');
const ctx = await analyzeConversationContext(targetConvId, {
  skipRecentList: true,
  strictMatch: Boolean(targetConvId),
  transcriptPath: explicitConvId ? null : payload.transcriptPath || null,
  workspacePaths: payload.workspacePaths || null,
});

const markdown = renderInstantContextCard(ctx);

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
