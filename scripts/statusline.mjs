#!/usr/bin/env node
/**
 * Antigravity CLI (`agy`) Native `statusLine` Script.
 *
 * Configure in ~/.gemini/antigravity-cli/settings.json:
 *   "statusLine": {
 *     "type": "command",
 *     "command": "node ~/.gemini/config/plugins/token-tracker/scripts/statusline.mjs --style pill"
 *   }
 *
 * Supports optional JSON payload on stdin (conversationId / transcriptPath / locale),
 * and CLI flags: --style pill|bar|compact, --lang zh|en, --no-color, --json.
 */
import { readFileSync } from 'node:fs';
import {
  analyzeConversationContext,
  collectTokenStats,
  renderStatusLine,
} from './token_stats.mjs';

const args = process.argv.slice(2);
let style = 'pill';
let lang = null;
let noColor = Boolean(process.env.NO_COLOR);
let jsonOut = false;
let convId = null;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--style' && args[i + 1]) style = args[++i];
  else if (a === '--lang' && args[i + 1]) lang = args[++i];
  else if (a === '--conv' && args[i + 1]) convId = args[++i];
  else if (a === '--no-color') noColor = true;
  else if (a === '--json') jsonOut = true;
}

let stdinPayload = null;
if (!process.stdin.isTTY) {
  try {
    const raw = readFileSync(0, 'utf-8').trim();
    if (raw.startsWith('{')) stdinPayload = JSON.parse(raw);
  } catch {}
}

const targetConv = convId || stdinPayload?.conversationId || stdinPayload?.session_id || null;
const transcriptPath = stdinPayload?.transcriptPath || stdinPayload?.transcript_path || null;
const resolvedLang = lang || stdinPayload?.locale || null;

const [ctx, todayStats] = await Promise.all([
  analyzeConversationContext(targetConv, {
    skipRecentList: true,
    transcriptPath,
  }),
  collectTokenStats({ days: 1, topConversationsLimit: 1 }),
]);

if (jsonOut) {
  process.stdout.write(
    JSON.stringify({
      context: ctx.found ? ctx.context : null,
      model: ctx.found ? ctx.modelDisplayName : null,
      today: todayStats.totals,
    }) + '\n'
  );
} else {
  process.stdout.write(
    renderStatusLine(ctx, todayStats, {
      style,
      color: !noColor,
      lang: resolvedLang,
    }) + '\n'
  );
}
