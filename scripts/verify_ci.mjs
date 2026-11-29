#!/usr/bin/env node
/**
 * End-to-End CI Verification Suite for Token Tracker.
 *
 * Uses an isolated temporary HOME with synthetic Antigravity, Claude Code,
 * and Codex CLI transcripts so tests run deterministically on any machine
 * (macOS, Linux, Windows, and GitHub Actions runners).
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

function step(msg) {
  console.log(`\n▸ ${msg}`);
}

// 1. Syntax checks across all JS/MJS files
step('1. Syntax check all source & bundle scripts');
for (const rel of [
  'scripts/lib/atomic-fs.mjs',
  'scripts/token_stats.mjs',
  'scripts/codex_runner.mjs',
  'scripts/context_hook.mjs',
  'scripts/statusline.mjs',
  'scripts/verify_ci.mjs',
  'ui/app.js',
  'mcp/server.mjs',
  'mcp/mcp-app-lite.mjs',
  'mcp/bridge.mjs',
  'mcp/inline-bridge.mjs',
  'mcp/context-card-bridge.mjs',
  'mcp/dist/server.bundle.mjs',
  'mcp/dist/app.min.js',
]) {
  execFileSync('node', ['--check', join(ROOT, rel)], { stdio: 'inherit' });
}
// Guard against accidentally re-bundling heavy validators (e.g. zod) into iframe bridges
for (const bRel of [
  'mcp/dist/bridge.bundle.js',
  'mcp/dist/inline-bridge.bundle.js',
  'mcp/dist/context-card-bridge.bundle.js',
]) {
  const bytes = readFileSync(join(ROOT, bRel)).length;
  assert.ok(bytes < 32 * 1024, `Expected lean iframe bundle (<32 KB) for ${bRel}, got ${(bytes / 1024).toFixed(1)} KB`);
}
assert.ok(readFileSync(join(ROOT, 'mcp/dist/app.min.js')).length < 155 * 1024, 'Expected minified app.min.js < 155 KB');
assert.ok(readFileSync(join(ROOT, 'mcp/dist/styles.min.css')).length < 48 * 1024, 'Expected minified styles.min.css < 48 KB');
console.log('  ✓ All JS/MJS files passed node --check');

// 2. Build isolated fixture HOME
step('2. Create synthetic Antigravity + Claude Code + Codex fixtures');
const fakeHome = mkdtempSync(join(tmpdir(), 'token-tracker-ci-'));
const env = {
  ...process.env,
  HOME: fakeHome,
  USERPROFILE: fakeHome,
  TOKEN_TRACKER_DATA_DIR: join(fakeHome, 'plugin_data'),
};

const todayIso = new Date().toISOString();
const convId = '11111111-2222-3333-4444-555555555555';
const agyLogsDir = join(fakeHome, '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs');
mkdirSync(agyLogsDir, { recursive: true });

const agySteps = [
  { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: todayIso, content: '<USER_REQUEST>Inspect repo structure</USER_REQUEST>' },
  {
    step_index: 1,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    created_at: todayIso,
    model: 'gemini-4-neon-xhigh',
    input_tokens: 15000,
    cache_read_tokens: 0,
    output_tokens: 900,
    thinking: 'Let me read the project files first.',
    content: '',
    tool_calls: [{ name: 'read_file', args: { Path: '/demo/app.js' } }],
  },
  { step_index: 2, source: 'MODEL', type: 'GENERIC', created_at: todayIso, content: 'A'.repeat(24000) },
  {
    step_index: 3,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    created_at: todayIso,
    model: 'gemini-4-neon-xhigh',
    input_tokens: 6000,
    cache_read_tokens: 18000,
    output_tokens: 1200,
    thinking: 'Cache hit is healthy now.',
    content: 'Found the entry point.',
    tool_calls: [{ name: 'call_mcp_tool', args: { ServerName: 'notion', ToolName: 'search' } }],
  },
  { step_index: 4, source: 'MODEL', type: 'GENERIC', created_at: todayIso, content: 'B'.repeat(4000) },
  // Sudden cache drop anomaly (75% -> 10%)
  {
    step_index: 5,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    created_at: todayIso,
    model: 'gemini-4-neon-xhigh',
    input_tokens: 27000,
    cache_read_tokens: 3000,
    output_tokens: 800,
    thinking: 'Processing results.',
    content: 'Done.',
    tool_calls: [],
  },
  { step_index: 6, source: 'SYSTEM', type: 'CHECKPOINT', created_at: todayIso, content: '# Resuming from compaction\nSummary...' },
  { step_index: 7, source: 'SYSTEM', type: 'ERROR_MESSAGE', created_at: todayIso, error: '429 rate limit' },
  {
    step_index: 8,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    created_at: todayIso,
    model: 'gemini-4-neon-xhigh',
    input_tokens: 2000,
    cache_read_tokens: 22000,
    output_tokens: 600,
    thinking: 'Resumed cleanly.',
    content: 'All set!',
    tool_calls: [],
  },
];
const agyJsonl = agySteps.map((s) => JSON.stringify(s)).join('\n') + '\n';
writeFileSync(join(agyLogsDir, 'transcript.jsonl'), agyJsonl);
writeFileSync(join(agyLogsDir, 'transcript_full.jsonl'), agyJsonl);

// Claude Code fixture
const claudeProjDir = join(fakeHome, '.claude', 'projects', 'demo-proj');
mkdirSync(claudeProjDir, { recursive: true });
writeFileSync(
  join(claudeProjDir, 'claude-sess-1.jsonl'),
  [
    JSON.stringify({ type: 'user', cwd: '/demo/claude-app', timestamp: todayIso, message: { content: 'Fix tests' } }),
    JSON.stringify({
      type: 'assistant',
      cwd: '/demo/claude-app',
      timestamp: todayIso,
      requestId: 'req_1',
      message: {
        id: 'msg_1',
        model: 'claude-sonnet-5-5',
        usage: { input_tokens: 4000, cache_read_input_tokens: 12000, output_tokens: 700 },
        content: [{ type: 'thinking', thinking: 'Checking tests' }, { type: 'text', text: 'Fixed!' }],
      },
    }),
  ].join('\n') + '\n'
);

// Codex CLI JSONL fixture
const codexDir = join(fakeHome, '.codex', 'sessions', '2026', '11');
mkdirSync(codexDir, { recursive: true });
writeFileSync(
  join(codexDir, 'codex-sess-1.jsonl'),
  [
    JSON.stringify({ type: 'session_meta', timestamp: todayIso, payload: { id: 'cx-1', cwd: '/demo/codex-app' } }),
    JSON.stringify({ type: 'turn_context', timestamp: todayIso, payload: { model: 'gpt-5-codex' } }),
    JSON.stringify({ type: 'event_msg', timestamp: todayIso, payload: { type: 'user_message', message: 'Build Codex JSONL parser' } }),
    JSON.stringify({ type: 'event_msg', timestamp: todayIso, payload: { type: 'agent_message', message: 'Implemented parser and verified unit tests.' } }),
    JSON.stringify({
      type: 'event_msg',
      timestamp: todayIso,
      payload: {
        type: 'token_count',
        info: {
          last_token_usage: { input_tokens: 10000, cached_input_tokens: 7500, output_tokens: 500, reasoning_output_tokens: 200 },
        },
      },
    }),
  ].join('\n') + '\n'
);

// Modern Codex SQLite fixture (state_5.sqlite + thread_history_1.sqlite) when Node >= 22.5 supports node:sqlite
let hasNodeSqlite = false;
try {
  const { DatabaseSync } = await import('node:sqlite');
  if (DatabaseSync) {
    hasNodeSqlite = true;
    const nowSec = Math.floor(Date.now() / 1000);
    const nowMs = Date.now();
    const stateDb = new DatabaseSync(join(fakeHome, '.codex', 'state_5.sqlite'));
    stateDb.exec(`
      CREATE TABLE threads (
        id TEXT PRIMARY KEY, rollout_path TEXT, created_at INTEGER, updated_at INTEGER,
        updated_at_ms INTEGER, cwd TEXT, title TEXT, tokens_used INTEGER, archived INTEGER,
        git_branch TEXT, first_user_message TEXT, model TEXT, preview TEXT
      );
    `);
    stateDb
      .prepare(
        `INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'cx-sqlite-11112222',
        '',
        nowSec - 120,
        nowSec,
        nowMs,
        '/demo/codex-sqlite-proj',
        'Refactor auth middleware in Codex',
        84500,
        0,
        'feat/auth-refactor',
        'Refactor auth middleware and add JWT verification',
        'gpt-6.2-astra',
        'Refactor auth middleware'
      );
    stateDb.close();

    const histDb = new DatabaseSync(join(fakeHome, '.codex', 'thread_history_1.sqlite'));
    histDb.exec(`
      CREATE TABLE thread_turns (
        thread_id TEXT, turn_id TEXT, rollout_ordinal INTEGER, status TEXT,
        error_json TEXT, started_at INTEGER, completed_at INTEGER, duration_ms INTEGER
      );
      CREATE TABLE thread_items (
        thread_id TEXT, turn_id TEXT, item_id TEXT, rollout_ordinal INTEGER,
        created_at_ms INTEGER, item_json TEXT, item_type TEXT
      );
    `);
    histDb
      .prepare('INSERT INTO thread_turns VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('cx-sqlite-11112222', 'turn-1', 1, 'completed', null, nowSec - 60, nowSec - 30, 12000);
    histDb
      .prepare('INSERT INTO thread_turns VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('cx-sqlite-11112222', 'turn-2', 2, 'completed', null, nowSec - 25, nowSec, 8000);
    const insItem = histDb.prepare('INSERT INTO thread_items VALUES (?, ?, ?, ?, ?, ?, ?)');
    insItem.run(
      'cx-sqlite-11112222',
      'turn-1',
      'i1',
      1,
      nowMs - 50000,
      JSON.stringify({ type: 'userMessage', content: [{ type: 'text', text: 'Refactor auth middleware and add JWT verification with key sk-1234567890abcdefghij123456' }] }),
      'userMessage'
    );
    insItem.run(
      'cx-sqlite-11112222',
      'turn-1',
      'i2',
      2,
      nowMs - 40000,
      JSON.stringify({ type: 'fileChange', changes: [{ path: '/demo/codex-sqlite-proj/src/auth.ts', kind: 'update', diff: '+jwtVerify()' }] }),
      'fileChange'
    );
    insItem.run(
      'cx-sqlite-11112222',
      'turn-1',
      'i3',
      3,
      nowMs - 30000,
      JSON.stringify({ type: 'commandExecution', command: 'npm test', exitCode: 1, aggregatedOutput: 'Error: expected 200 got 401' }),
      'commandExecution'
    );
    insItem.run(
      'cx-sqlite-11112222',
      'turn-1',
      'i4',
      4,
      nowMs - 26000,
      JSON.stringify({ type: 'agentMessage', text: 'Updated src/auth.ts; remaining 1 unit test failure on 401 refresh path.' }),
      'agentMessage'
    );
    insItem.run(
      'cx-sqlite-11112222',
      'turn-2',
      'i5',
      5,
      nowMs - 20000,
      JSON.stringify({ type: 'userMessage', content: [{ type: 'text', text: 'Document the JWT refresh flow in docs/auth-plan.md' }] }),
      'userMessage'
    );
    insItem.run(
      'cx-sqlite-11112222',
      'turn-2',
      'i6',
      6,
      nowMs - 15000,
      JSON.stringify({ type: 'commandExecution', command: "/bin/zsh -lc \"cat >> /demo/codex-sqlite-proj/docs/auth-plan.md << 'EOF'\n# Auth Refresh\nEOF\"", exitCode: 0, aggregatedOutput: '' }),
      'commandExecution'
    );
    insItem.run(
      'cx-sqlite-11112222',
      'turn-2',
      'i7',
      7,
      nowMs - 10000,
      JSON.stringify({ type: 'agentMessage', text: 'Appended JWT refresh architecture notes to docs/auth-plan.md.' }),
      'agentMessage'
    );
    histDb.close();

    // Seed Antigravity conversation_summaries.db with matching project_id for /demo/codex-sqlite-proj
    const agyDb = new DatabaseSync(join(fakeHome, '.gemini', 'antigravity', 'conversation_summaries.db'));
    agyDb.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT,
        workspace_uris TEXT, project_id TEXT, last_modified_time TEXT
      );
    `);
    agyDb
      .prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?)')
      .run(
        convId,
        'Existing Antigravity chat',
        'Existing chat',
        JSON.stringify(['file:///demo/codex-sqlite-proj']),
        'proj-codex-demo-1',
        todayIso
      );
    agyDb.close();
  }
} catch {}

try {
  // 3. Test CLI stats, cross-agent aggregation, context, and statusLine
  step('3. Verify token_stats.mjs CLI (stats, cross-agent, context EN/ZH, statusLine)');
  const statsJson = JSON.parse(
    execFileSync('node', [join(ROOT, 'scripts/token_stats.mjs'), '--today', '--json'], { env, encoding: 'utf8' })
  );
  assert.ok(
    statsJson.bySource.every((s) => s.source.startsWith('antigravity')),
    `Expected default stats to count Antigravity-only quota, got ${JSON.stringify(statsJson.bySource)}`
  );
  assert.ok(
    !statsJson.byModel.some((m) => /gpt|codex/i.test(m.model)),
    'Default Antigravity totals must not include external GPT/Codex models'
  );
  const allSrcStatsJson = JSON.parse(
    execFileSync('node', [join(ROOT, 'scripts/token_stats.mjs'), '--today', '--source', 'all', '--json'], { env, encoding: 'utf8' })
  );
  assert.equal(allSrcStatsJson.bySource.length, 3, 'Expected 3 cross-agent sources when --source all is passed');
  assert.ok(statsJson.byTool.some((t) => t.name === 'mcp:notion/search'), 'Expected normalized MCP tool call');
  assert.ok(statsJson.totals.thinkingTokens > 0, 'Expected positive thinking tokens');

  const ctxJson = JSON.parse(
    execFileSync('node', [join(ROOT, 'scripts/token_stats.mjs'), '--context', convId, '--json'], { env, encoding: 'utf8' })
  );
  assert.equal(ctxJson.found, true);
  assert.equal(ctxJson.context.currentTokens, 24000);
  const sumBd = ctxJson.breakdown.reduce((acc, b) => acc + b.tokens, 0);
  assert.equal(sumBd, ctxJson.context.currentTokens, '10-category breakdown must sum strictly to exact context tokens');
  assert.equal(ctxJson.anomalyCounts.cache_drop, 1);
  assert.equal(ctxJson.anomalyCounts.compaction, 1);
  assert.equal(ctxJson.anomalyCounts.error, 1);
  assert.ok(ctxJson.context.cacheTtlSec >= 300, 'Expected cacheTtlSec metadata');
  assert.ok(ctxJson.context.lastCallTsMs > 0, 'Expected lastCallTsMs for TTL countdown');
  assert.ok(ctxJson.staticAudit && Array.isArray(ctxJson.staticAudit.skills), 'Expected staticAudit breakdown');
  assert.ok(Array.isArray(ctxJson.topContextSpikes) && ctxJson.topContextSpikes.length >= 1, 'Expected topContextSpikes attribution');
  assert.ok(
    ctxJson.topContextSpikes.some((sp) => sp.stepIndex === 3 && sp.deltaTokens === 9000 && sp.label.includes('read_file')),
    `Expected step 3 read_file +9K spike, got ${JSON.stringify(ctxJson.topContextSpikes)}`
  );

  // Test --audit and --handoff CLI commands (including secret masking)
  const auditJson = JSON.parse(
    execFileSync('node', [join(ROOT, 'scripts/token_stats.mjs'), '--audit', '--json'], { env, encoding: 'utf8' })
  );
  assert.ok(auditJson.totals && typeof auditJson.totals.totalStartupTokens === 'number', 'Expected --audit totals');

  const handoffEn = execFileSync('node', [join(ROOT, 'scripts/token_stats.mjs'), '--handoff', convId, '--lang', 'en'], { env, encoding: 'utf8' });
  assert.ok(handoffEn.includes('Session Snapshot') && handoffEn.includes('Inspect repo structure'), 'Expected English handoff brief');

  // Test v1.6.0 Codex session reader, context analysis, and Codex -> Antigravity handoff (SQLite + JSONL)
  const codexList = JSON.parse(
    execFileSync('node', [join(ROOT, 'scripts/token_stats.mjs'), '--codex-list', '--json'], { env, encoding: 'utf8' })
  );
  assert.ok(codexList.length >= (hasNodeSqlite ? 2 : 1), 'Expected local Codex sessions from --codex-list');
  const codexHandoff1 = execFileSync('node', [join(ROOT, 'scripts/token_stats.mjs'), '--codex-handoff', '1', '--lang', 'en'], { env, encoding: 'utf8' });
  assert.ok(codexHandoff1.includes('Codex Session Snapshot'), 'Expected Codex handoff brief');
  if (hasNodeSqlite) {
    assert.ok(codexHandoff1.includes('src/auth.ts'), 'Expected SQLite fileChange path in Codex handoff');
    assert.ok(codexHandoff1.includes('docs/auth-plan.md'), 'Expected shell-touched file path in Codex handoff');
    assert.ok(codexHandoff1.includes('npm test') && codexHandoff1.includes('exit 1'), 'Expected command & non-zero exit in Codex handoff');
    assert.ok(!codexHandoff1.includes('sk-1234567890abcdefghij123456'), 'Expected secret masking in Codex handoff');
    const codexCtx = JSON.parse(
      execFileSync('node', [join(ROOT, 'scripts/token_stats.mjs'), '--context', 'codex:cx-sqlite-11112222', '--json'], { env, encoding: 'utf8' })
    );
    assert.equal(codexCtx.found, true);
    assert.equal(codexCtx.source, 'codex');

    // End-to-end mock ConversationService test for --codex-migrate (workspace match + warm-up-only prompt + dedupe)
    const { createServer } = await import('node:http');
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);
    const createdPayloads = [];
    const mockServer = createServer((req, res) => {
      res.setHeader('Connection', 'close');
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        if (req.headers['x-antigravity-csrf-token'] !== 'test-csrf-token') {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        const parsed = body ? JSON.parse(body) : {};
        if (req.url === '/product.v1.ConversationService/ListConversations') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              conversations: createdPayloads.map((p, i) => ({
                id: `ag-migrated-${i + 1}`,
                metadata: { tags: p.tags },
              })),
            })
          );
          return;
        }
        if (req.url === '/product.v1.ConversationService/CreateConversation') {
          createdPayloads.push(parsed);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ conversation: { id: `ag-migrated-${createdPayloads.length}` } }));
          return;
        }
        res.writeHead(404);
        res.end('Not found');
      });
    });
    await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const mockAddr = `127.0.0.1:${mockServer.address().port}`;
    try {
      const migEnv = { ...env, ANTIGRAVITY_LS_ADDRESS: mockAddr, ANTIGRAVITY_CSRF_TOKEN: 'test-csrf-token' };
      const { stdout: mig1Out } = await execFileAsync(
        'node',
        [join(ROOT, 'scripts/token_stats.mjs'), '--codex-migrate', '--days', '3', '--lang', 'en', '--json'],
        { env: migEnv, encoding: 'utf8' }
      );
      const mig1 = JSON.parse(mig1Out);
      assert.equal(mig1.ok, true);
      assert.ok(mig1.created.length >= 1, 'Expected at least 1 migrated Codex conversation');
      const sqPayload = createdPayloads.find((p) => p.tags?.includes('codex:cx-sqlite-11112222'));
      assert.ok(sqPayload, 'Expected CreateConversation call for SQLite Codex thread');
      assert.equal(sqPayload.projectId, 'proj-codex-demo-1', 'Expected matched Antigravity projectId from conversation_summaries.db');
      assert.ok(
        sqPayload.prompt?.[0]?.text?.includes('Do NOT edit any files') &&
          sqPayload.prompt?.[0]?.text?.includes('Goal & Current Focus') &&
          sqPayload.prompt?.[0]?.text?.includes('Files Modified') &&
          sqPayload.prompt?.[0]?.text?.includes('Rejected Approaches & Guardrails') &&
          sqPayload.prompt?.[0]?.text?.includes('[P0 Must-Read]') &&
          sqPayload.prompt?.[0]?.text?.includes('Current Stopping Point & Next Steps'),
        'Warm-up prompt must explicitly instruct agent NOT to perform concrete work, route attention via [P0], and emit structured 6-section brief'
      );
      // Second run must deduplicate cleanly via ListConversations
      const { stdout: mig2Out } = await execFileAsync(
        'node',
        [join(ROOT, 'scripts/token_stats.mjs'), '--codex-migrate', '--days', '3', '--lang', 'en', '--json'],
        { env: migEnv, encoding: 'utf8' }
      );
      const mig2 = JSON.parse(mig2Out);
      assert.equal(mig2.created.length, 0, 'Duplicate migration run must not re-create conversations');
      assert.ok(mig2.skipped.length >= 1, 'Duplicate migration run must report skipped sessions');
    } finally {
      mockServer.closeAllConnections?.();
      mockServer.close();
    }
  }

  const mdEn = execFileSync('node', [join(ROOT, 'scripts/token_stats.mjs'), '--context', convId, '--lang', 'en'], { env, encoding: 'utf8' });
  assert.ok(mdEn.includes('Context Window Analysis'), 'Expected English context markdown');

  const slOut = execFileSync('node', [join(ROOT, 'scripts/statusline.mjs'), '--style', 'bar', '--no-color', '--lang', 'en'], { env, encoding: 'utf8' });
  assert.ok(slOut.includes('24.0K/512.0K'), `Unexpected statusLine output: ${slOut}`);
  // Second statusLine call should hit live-status.json fast snapshot identically
  const slOut2 = execFileSync('node', [join(ROOT, 'scripts/statusline.mjs'), '--style', 'bar', '--no-color', '--lang', 'en'], { env, encoding: 'utf8' });
  assert.equal(slOut2, slOut, 'live-status.json fast hit must match fresh statusLine output identically');

  // Verify v5 lossless rollup compaction (>6h aged session) & unparented batch folding (>=3 identical prefixes)
  const oldIso = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  const oldMtime = new Date(Date.now() - 48 * 3600 * 1000);
  const { utimesSync } = await import('node:fs');
  for (let b = 0; b < 4; b++) {
    const bid = `aaaa000${b}-1111-2222-3333-444444444444`;
    const bDir = join(fakeHome, '.gemini', 'antigravity', 'brain', bid, '.system_generated', 'logs');
    mkdirSync(bDir, { recursive: true });
    const bPath = join(bDir, 'transcript.jsonl');
    const bLines = [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: oldIso, content: '<USER_REQUEST>Automated eval batch runner task prompt</USER_REQUEST>' },
      { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: oldIso, model: 'gemini-4-neon-xhigh', input_tokens: 1000, cache_read_tokens: 2000, output_tokens: 100, tool_calls: [{ name: 'read_file' }] },
      { step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: oldIso, model: 'gemini-4-neon-xhigh', input_tokens: 500, cache_read_tokens: 2500, output_tokens: 150, tool_calls: [{ name: 'read_file' }] },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n';
    writeFileSync(bPath, bLines);
    utimesSync(bPath, oldMtime, oldMtime);
  }
  const allBefore = JSON.parse(
    execFileSync('node', [join(ROOT, 'scripts/token_stats.mjs'), '--all', '--json'], { env, encoding: 'utf8' })
  );
  // Second process hydrates directly from compacted v5 rollups & must produce 100% identical totals & tools
  const allAfter = JSON.parse(
    execFileSync('node', [join(ROOT, 'scripts/token_stats.mjs'), '--all', '--json'], { env, encoding: 'utf8' })
  );
  assert.equal(allAfter.totals.totalTokens, allBefore.totals.totalTokens, 'v5 rollup must preserve exact totalTokens');
  assert.equal(allAfter.totals.calls, allBefore.totals.calls, 'v5 rollup must preserve exact call count');
  assert.equal(allAfter.totals.estCostUsd, allBefore.totals.estCostUsd, 'v5 rollup must preserve exact estCostUsd');
  assert.equal(allAfter.toolSummary.totalToolCalls, allBefore.toolSummary.totalToolCalls, 'v5 rollup must preserve exact tool calls');
  const batchTree = allAfter.topConversationTrees.find((t) => t.isBatchGroup);
  assert.ok(batchTree && batchTree.batchCount === 4, 'Expected 4 identical-prefix standalone sessions to fold into a batch group');
  const v5Cache = JSON.parse(readFileSync(join(env.TOKEN_TRACKER_DATA_DIR, 'transcript-cache-v5.json'), 'utf8'));
  assert.equal(v5Cache.v, 5, 'Expected transcript-cache-v5.json');
  assert.ok(Object.values(v5Cache.files).some((e) => Array.isArray(e.k)), 'Expected >6h files to be compacted into k rollups');
  console.log('  ✓ Cross-agent parsing, exact context breakdown, v5 rollups, batch folding, EN/ZH & statusLine passed');

  // 4. Test PreInvocation Hook
  step('4. Verify instant /context PreInvocation hook');
  const tp = join(agyLogsDir, 'transcript.jsonl');
  const rNormal = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
    env,
    input: JSON.stringify({ conversationId: convId, invocationNum: 1, lastUserInput: 'hello', transcriptPath: tp }),
    encoding: 'utf8',
  });
  assert.equal(rNormal.stdout.trim(), '{}', 'Normal input must pass through untouched');

  const rInstantEn = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
    env,
    input: JSON.stringify({ conversationId: convId, invocationNum: 1, lastUserInput: '/context en', transcriptPath: tp }),
    encoding: 'utf8',
  });
  const parsedEn = JSON.parse(rInstantEn.stdout);
  assert.equal(parsedEn.terminationBehavior, 'terminate');
  assert.equal(parsedEn.injectSteps[0].systemMessage.metadata, undefined, 'Must omit metadata to prevent upstream Antigravity hook drop');
  assert.ok(parsedEn.injectSteps[0].systemMessage.systemMessage.includes('Context Window'));

  const rCard = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
    env,
    input: JSON.stringify({ conversationId: convId, invocationNum: 1, lastUserInput: '/context card', transcriptPath: tp }),
    encoding: 'utf8',
  });
  assert.equal(rCard.stdout.trim(), '{}', '/context card must pass through to MCP HTML card');

  // XML-wrapped Slash Command envelope
  const rXmlSlash = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
    env,
    input: JSON.stringify({
      conversationId: convId,
      invocationNum: 0,
      lastUserInput:
        '<USER_REQUEST>\n/context \n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n/context is a [Slash Command]:\n<SKILL>context</SKILL>\n</ADDITIONAL_METADATA>',
      transcriptPath: tp,
    }),
    encoding: 'utf8',
  });
  const parsedXml = JSON.parse(rXmlSlash.stdout);
  assert.equal(parsedXml.terminationBehavior, 'terminate', 'XML-wrapped /context must be intercepted');
  assert.ok(parsedXml.injectSteps[0].systemMessage.systemMessage.includes('24.0K'));

  // Structured Slash Command chip omitted from lastUserInput (blank or arg-only), resolved via transcript tail
  const tpWithSlashTail = join(agyLogsDir, 'transcript_slash_tail.jsonl');
  writeFileSync(
    tpWithSlashTail,
    agyJsonl +
      JSON.stringify({
        step_index: 9,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: todayIso,
        content:
          '<USER_REQUEST>\n/context en\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n/context is a [Slash Command]:\n</ADDITIONAL_METADATA>',
      }) +
      '\n'
  );
  for (const strippedInput of ['', ' ', 'en', '/context is a [Slash Command]: <SKILL>context</SKILL>']) {
    const rChip = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
      env,
      input: JSON.stringify({
        conversationId: convId,
        invocationNum: 0,
        lastUserInput: strippedInput,
        transcriptPath: tpWithSlashTail,
      }),
      encoding: 'utf8',
    });
    const parsedChip = JSON.parse(rChip.stdout);
    assert.equal(parsedChip.terminationBehavior, 'terminate', `Chip-stripped input ${JSON.stringify(strippedInput)} must be intercepted via transcript tail`);
    assert.ok(parsedChip.injectSteps[0].systemMessage.systemMessage.includes('Context Window'));
  }

  // Mention-style chip `@[/context]` and namespaced `/token-tracker:context`
  for (const variant of [`/token-tracker:context en ${convId.slice(0, 8)}`, '@[/context]', '@[context] zh']) {
    const rVar = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
      env,
      input: JSON.stringify({
        conversationId: convId,
        invocationNum: 1,
        lastUserInput: variant,
        transcriptPath: tp,
      }),
      encoding: 'utf8',
    });
    assert.equal(JSON.parse(rVar.stdout).terminationBehavior, 'terminate', `Expected interception for ${variant}`);
  }

  // Non-first invocation inside a tool loop must pass through
  const rInv2 = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
    env,
    input: JSON.stringify({
      conversationId: convId,
      invocationNum: 2,
      lastUserInput: '',
      transcriptPath: tpWithSlashTail,
    }),
    encoding: 'utf8',
  });
  assert.equal(rInv2.stdout.trim(), '{}', 'invocationNum > 1 must pass through');

  // Prose mentioning /context inside <USER_REQUEST> and non-UUID 4-letter word must pass through
  for (const passInput of [
    '<USER_REQUEST>\nCan you fix the /context hook?\n</USER_REQUEST>\n<ADDITIONAL_METADATA>meta</ADDITIONAL_METADATA>',
    '/context cafe',
    '/context ui',
  ]) {
    const rPass = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
      env,
      input: JSON.stringify({ conversationId: convId, invocationNum: 1, lastUserInput: passInput, transcriptPath: tp }),
      encoding: 'utf8',
    });
    assert.equal(rPass.stdout.trim(), '{}', `Expected passthrough for: ${passInput}`);
  }

  const rEmpty = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
    env,
    input: JSON.stringify({ conversationId: '00000000-0000-0000-0000-000000000000', invocationNum: 1, lastUserInput: '/context', transcriptPath: '/missing/t.jsonl' }),
    encoding: 'utf8',
  });
  const parsedEmpty = JSON.parse(rEmpty.stdout);
  assert.equal(parsedEmpty.terminationBehavior, 'terminate');

  // Verify v1.5.1 multi-command 0-LLM hooks: /context audit, /context handoff, /token-usage
  const rAudit = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
    env,
    input: JSON.stringify({ conversationId: convId, invocationNum: 1, lastUserInput: '/context audit en', transcriptPath: tp }),
    encoding: 'utf8',
  });
  const parsedAudit = JSON.parse(rAudit.stdout);
  assert.equal(parsedAudit.terminationBehavior, 'terminate');
  assert.ok(parsedAudit.injectSteps[0].systemMessage.systemMessage.includes('Startup Context Bloat Audit'));

  const rHandoff = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
    env,
    input: JSON.stringify({ conversationId: convId, invocationNum: 1, lastUserInput: '/context handoff en', transcriptPath: tp }),
    encoding: 'utf8',
  });
  const parsedHandoff = JSON.parse(rHandoff.stdout);
  assert.equal(parsedHandoff.terminationBehavior, 'terminate');
  assert.ok(parsedHandoff.injectSteps[0].systemMessage.systemMessage.includes('Session Snapshot'));

  for (const usageCmd of ['/token-usage en', '/token-usage 7d en', '/token-usage yesterday zh', '/token-tracker:token-usage today en']) {
    const rUsage = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
      env,
      input: JSON.stringify({ conversationId: convId, invocationNum: 1, lastUserInput: usageCmd, transcriptPath: tp }),
      encoding: 'utf8',
    });
    const parsedUsage = JSON.parse(rUsage.stdout);
    assert.equal(parsedUsage.terminationBehavior, 'terminate', `Expected 0-LLM hook termination for ${usageCmd}`);
    assert.equal(parsedUsage.injectSteps[0].systemMessage.metadata, undefined);
  }

  for (const usagePass of ['/token-usage card', '/token-usage ui', '/token-usage 今天哪个模型最贵？', '/codex resume 1', '/codex 把最近的对话接过来']) {
    const rUsagePass = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
      env,
      input: JSON.stringify({ conversationId: convId, invocationNum: 1, lastUserInput: usagePass, transcriptPath: tp }),
      encoding: 'utf8',
    });
    assert.equal(rUsagePass.stdout.trim(), '{}', `Expected passthrough for ${usagePass}`);
  }

  for (const codexCmd of ['/codex en', '/codex list zh', '/codex 1 en', '/codex handoff 1 zh']) {
    const rCx = spawnSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
      env,
      input: JSON.stringify({ conversationId: convId, invocationNum: 1, lastUserInput: codexCmd, transcriptPath: tp }),
      encoding: 'utf8',
    });
    const parsedCx = JSON.parse(rCx.stdout);
    assert.equal(parsedCx.terminationBehavior, 'terminate', `Expected 0-LLM hook termination for ${codexCmd}`);
    assert.equal(parsedCx.injectSteps[0].systemMessage.metadata, undefined);
  }
  console.log('  ✓ Instant 0-LLM hooks (/context, audit, handoff, /token-usage, /codex, XML chips, resume/card passthrough) passed');

  // 5. E2E MCP Server stdio protocol & vm.Script verification
  step('5. Verify bundled MCP server tools, HTML scripts & Markdown export');
  const proc = spawn('node', [join(ROOT, 'mcp/dist/server.bundle.mjs')], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '';
  const pending = new Map();
  proc.stdout.on('data', (d) => {
    buf += d.toString();
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  let nextId = 1;
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const t = setTimeout(() => reject(new Error(`Timeout: ${method}`)), 15000);
      pending.set(id, (m) => {
        clearTimeout(t);
        resolve(m);
      });
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

  await call('initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'ci-test', version: '1.0' },
  });
  const toolsRes = await call('tools/list');
  const toolNames = toolsRes.result.tools.map((t) => t.name);
  for (const req of [
    'open_token_tracker',
    'open_codex_workbench',
    'show_token_summary',
    'open_context_monitor',
    'show_context_window',
    'get_conversation_context',
    'get_token_stats',
    'export_token_csv',
    'export_token_markdown',
    'get_codex_sessions',
    'get_codex_detail',
    'codex_status',
    'send_to_codex',
    'save_pricing_config',
  ]) {
    assert.ok(toolNames.includes(req), `Missing MCP tool: ${req}`);
  }

  for (const uri of [
    'ui://token-tracker/dashboard.html',
    'ui://token-tracker/inline-card.html',
    'ui://token-tracker/context-card.html',
  ]) {
    const r = await call('resources/read', { uri });
    const html = r.result.contents[0].text;
    if (uri === 'ui://token-tracker/dashboard.html') {
      assert.ok(html.length < 235 * 1024, `Expected minified dashboard HTML < 235 KB, got ${(html.length / 1024).toFixed(1)} KB`);
    }
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
    assert.ok(scripts.length >= 1, `Expected inline scripts in ${uri}`);
    scripts.forEach((m, i) => new vm.Script(m[1], { filename: `${uri}#script${i}` }));
  }

  const mdExport = await call('tools/call', {
    name: 'export_token_markdown',
    arguments: { mode: 'context', lang: 'en', conversationId: convId },
  });
  assert.ok(mdExport.result.structuredContent.markdown.includes('Context Window Analysis'));

  const handoffExport = await call('tools/call', {
    name: 'export_token_markdown',
    arguments: { mode: 'handoff', lang: 'en', conversationId: convId },
  });
  assert.ok(handoffExport.result.structuredContent.markdown.includes('Session Snapshot'));

  const ctx1 = await call('tools/call', {
    name: 'get_conversation_context',
    arguments: { conversationId: convId, compact: true },
  });
  const ctx2 = await call('tools/call', {
    name: 'get_conversation_context',
    arguments: { conversationId: convId, compact: true, etag: ctx1.result.structuredContent.etag },
  });
  assert.equal(ctx2.result.structuredContent.unchanged, true);

  const liteStats = await call('tools/call', {
    name: 'get_token_stats',
    arguments: { range: 'today', lightweight: true },
  });
  assert.ok(liteStats.result.structuredContent.totals.calls > 0, 'Expected lightweight get_token_stats calls');
  assert.equal(liteStats.result.structuredContent.topConversationTrees, undefined, 'Lightweight stats must omit topConversationTrees');

  const cxWbRes = await call('tools/call', {
    name: 'open_codex_workbench',
    arguments: { days: 7 },
  });
  assert.equal(cxWbRes.result.structuredContent.ok, true);
  assert.equal(cxWbRes.result.structuredContent.initialArgs.tab, 'codex');

  const cxListRes = await call('tools/call', {
    name: 'get_codex_sessions',
    arguments: { days: 7 },
  });
  assert.ok(Array.isArray(cxListRes.result.structuredContent.sessions), 'Expected get_codex_sessions array');
  assert.ok(Array.isArray(cxListRes.result.structuredContent.workspaces), 'Expected workspaces filter facets');
  assert.ok(cxListRes.result.structuredContent.skillsSync && typeof cxListRes.result.structuredContent.skillsSync.available === 'boolean', 'Expected skillsSync audit metadata');
  if (cxListRes.result.structuredContent.sessions.length > 0) {
    const firstSess = cxListRes.result.structuredContent.sessions[0];
    const firstId = firstSess.rawId;
    assert.ok(typeof firstSess.turnCount === 'number' && firstSess.turnCount >= 1, 'Expected turnCount on Codex session row');
    const cxDetRes = await call('tools/call', {
      name: 'get_codex_detail',
      arguments: { id: firstId, lang: 'en', intent: 'warmup' },
    });
    assert.equal(cxDetRes.result.structuredContent.found, true);
    assert.ok(cxDetRes.result.structuredContent.warmupPrompt.includes('Do NOT edit any files'));
    if (hasNodeSqlite && firstId === 'cx-sqlite-11112222') {
      assert.ok(cxDetRes.result.structuredContent.milestones.length >= 2, 'Expected multi-turn milestones');
    }
  }

  // Test v1.9.0 Antigravity -> Codex CLI delegation (codex_status + send_to_codex exec & resume via mock codex binary)
  const { chmodSync } = await import('node:fs');
  const mockCodexBin = join(fakeHome, 'mock-codex');
  writeFileSync(
    mockCodexBin,
    `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('codex-cli 0.99.0-mock'); process.exit(0); }
const isResume = args[0] === 'exec' && args[1] === 'resume';
const sid = isResume ? args[args.length - 2] : 'cx-new-thread-9999';
const prompt = args[args.length - 1] || '';
console.log(JSON.stringify({ type: 'thread.started', thread_id: sid }));
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'src/worker.ts', kind: 'update' }] } }));
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'npm test', exit_code: 0 } }));
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: (isResume ? 'Resumed: ' : 'Done: ') + prompt + ' (token sk-1234567890abcdefghij123456)' } }));
console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1200, cached_input_tokens: 800, output_tokens: 240 } }));
`,
    'utf8'
  );
  chmodSync(mockCodexBin, 0o755);
  const codexEnv = { ...env, CODEX_BIN: mockCodexBin };
  const cliExecOut = JSON.parse(
    execFileSync(
      'node',
      [join(ROOT, 'scripts/token_stats.mjs'), '--codex-exec', 'Add unit tests', '--cwd', fakeHome, '--sandbox', 'workspace-write', '--json'],
      { env: codexEnv, encoding: 'utf8' }
    )
  );
  assert.equal(cliExecOut.ok, true, `Expected --codex-exec ok, got ${JSON.stringify(cliExecOut)}`);
  assert.equal(cliExecOut.sessionId, 'cx-new-thread-9999');
  assert.equal(cliExecOut.modifiedFiles.length, 1);
  assert.equal(cliExecOut.usage.outputTokens, 240);
  assert.ok(!cliExecOut.reply.includes('sk-1234567890abcdefghij123456'), 'Expected secret redaction in Codex runner reply');
  const cliResumeOut = JSON.parse(
    execFileSync(
      'node',
      [join(ROOT, 'scripts/token_stats.mjs'), '--codex-send', 'cx-new-thread-9999', 'Check edge cases', '--cwd', fakeHome, '--json'],
      { env: codexEnv, encoding: 'utf8' }
    )
  );
  assert.equal(cliResumeOut.ok, true);
  assert.equal(cliResumeOut.mode, 'resume');
  assert.ok(cliResumeOut.reply.includes('Resumed: Check edge cases'));
  // Second --codex-exec in the same --cwd must auto-reuse the saved workspace Codex session binding
  const cliAutoBindOut = JSON.parse(
    execFileSync(
      'node',
      [join(ROOT, 'scripts/token_stats.mjs'), '--codex-exec', 'Auto-bound follow-up', '--cwd', fakeHome, '--json'],
      { env: codexEnv, encoding: 'utf8' }
    )
  );
  assert.equal(cliAutoBindOut.ok, true);
  assert.equal(cliAutoBindOut.mode, 'resume', 'Expected automatic workspace binding reuse');
  assert.equal(cliAutoBindOut.reusedBinding, true);
  assert.equal(cliAutoBindOut.sessionId, 'cx-new-thread-9999');
  // Missing CODEX_BIN must fail gracefully without crashing
  const missingOut = spawnSync(
    'node',
    [join(ROOT, 'scripts/token_stats.mjs'), '--codex-exec', 'Hello', '--json'],
    { env: { ...env, CODEX_BIN: join(fakeHome, 'missing-codex') }, encoding: 'utf8' }
  );
  const missingJson = JSON.parse(missingOut.stdout);
  assert.equal(missingJson.ok, false);
  assert.equal(missingJson.codexAvailable, false);
  assert.ok(missingJson.installHint && missingJson.installHint.includes('@openai/codex'));

  // Test v2.0.0: atomic-fs SemVer/numeric sorting + app-server transport & anti-double-exec
  const atomicMod = await import('./lib/atomic-fs.mjs');
  assert.deepEqual(['v8.9.4', 'v22.14.0', 'v20.11.0'].sort(atomicMod.compareSemverDesc), ['v22.14.0', 'v20.11.0', 'v8.9.4']);
  assert.deepEqual(
    ['thread_history_10.sqlite', 'thread_history_2.sqlite', 'thread_history_9.sqlite'].sort(atomicMod.compareNumericSuffixAsc),
    ['thread_history_2.sqlite', 'thread_history_9.sqlite', 'thread_history_10.sqlite']
  );

  // Test app-server --stdio native transport & post-init crash anti-double-exec
  const mockAppSrv = join(fakeHome, 'mock-codex-appsrv');
  writeFileSync(
    mockAppSrv,
    `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('codex-cli 0.172.0-mock'); process.exit(0); }
if (args[0] === 'app-server') {
  let buf = '';
  process.stdin.on('data', (c) => {
    buf += c.toString('utf8');
    let i;
    while ((i = buf.indexOf('\\n')) !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.method === 'initialize') {
        console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { ok: true } }));
      } else if (msg.method === 'thread/start') {
        console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'appsrv-thread-42' } } }));
      } else if (msg.method === 'turn/start') {
        if (process.env.MOCK_CRASH_AFTER_TURN === '1') { process.stderr.write('simulated crash'); process.exit(137); }
        console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { turnId: 't1' } }));
        console.log(JSON.stringify({ jsonrpc: '2.0', method: 'item/completed', params: { item: { type: 'agentMessage', text: 'App-server ok' } } }));
        console.log(JSON.stringify({ jsonrpc: '2.0', method: 'turn/completed', params: { turn: { id: 't1' } } }));
      }
    }
  });
  return;
}
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'SHOULD_NOT_FALLBACK' } }));
`,
    'utf8'
  );
  chmodSync(mockAppSrv, 0o755);
  const runnerMod = await import('./codex_runner.mjs');
  const appSrvRes = await runnerMod.runCodexTask({
    prompt: 'Ping app-server',
    cwd: fakeHome,
    newSession: true,
    env: { ...env, CODEX_BIN: mockAppSrv },
  });
  assert.equal(appSrvRes.ok, true);
  assert.equal(appSrvRes.transport, 'app-server');
  assert.equal(appSrvRes.sessionId, 'appsrv-thread-42');
  assert.equal(appSrvRes.reusedAppServer, false);
  assert.ok(appSrvRes.runId && runnerMod.getCodexRunStatus(appSrvRes.runId)?.status === 'completed');

  // Second consecutive app-server call must reuse the warm pooled connection (zero cold-start!)
  const appSrvRes2 = await runnerMod.runCodexTask({
    prompt: 'Ping warm app-server',
    cwd: fakeHome,
    newSession: true,
    env: { ...env, CODEX_BIN: mockAppSrv },
  });
  assert.equal(appSrvRes2.ok, true);
  assert.equal(appSrvRes2.reusedAppServer, true, 'Expected warm pooled app-server reuse on 2nd turn');

  const crashRes = await runnerMod.runCodexTask({
    prompt: 'Crash mid-turn',
    cwd: fakeHome,
    newSession: true,
    sandbox: 'workspace-write',
    env: { ...env, CODEX_BIN: mockAppSrv, MOCK_CRASH_AFTER_TURN: '1' },
  });
  assert.equal(crashRes.ok, false, 'Post-init app-server crash must fail rather than double-execute via codex exec');
  assert.equal(crashRes.transport, 'app-server');
  assert.ok(!String(crashRes.reply || '').includes('SHOULD_NOT_FALLBACK'));

  // Test /context help & /codex help 0-LLM hooks
  for (const helpCmd of ['/context help en', '/codex help zh']) {
    const hOut = JSON.parse(
      execFileSync('node', [join(ROOT, 'scripts/context_hook.mjs')], {
        input: JSON.stringify({ lastUserInput: helpCmd, conversationId: 'conv-main-0001' }),
        env,
        encoding: 'utf8',
      })
    );
    assert.equal(hOut.terminationBehavior, 'terminate', `Expected 0-LLM termination for ${helpCmd}`);
    assert.ok(hOut.injectSteps?.[0]?.systemMessage?.systemMessage?.length > 20);
  }

  // Verify send_to_codex hard-blocks unbound Antigravity conversations without createNewAndBind: true
  const unboundGateRes = await call('tools/call', {
    name: 'send_to_codex',
    arguments: { prompt: 'Run unit tests', conversationId: 'conv-unbound-9999', lang: 'en' },
  });
  assert.equal(unboundGateRes.result?.isError, true, 'Unbound chat without createNewAndBind must be hard-blocked');
  assert.equal(unboundGateRes.result?.structuredContent?.needsBindConfirmation, true);

  // Verify symmetrical Antigravity title formatting (`[Codex #N]` apply & clean restore)
  const {
    formatAntigravityPairTitle,
    computeCodexMessageHash,
    buildCodexWarmupPrompt,
  } = await import(new URL('../scripts/token_stats.mjs', import.meta.url));
  assert.equal(formatAntigravityPairTitle('Auth refactor', 7), '[Codex #7] Auth refactor');
  assert.equal(formatAntigravityPairTitle('[Codex #3] Auth refactor', 7), '[Codex #7] Auth refactor');
  assert.equal(formatAntigravityPairTitle('[Codex #7] Auth refactor', null), 'Auth refactor');
  // Verify pure user+assistant dialogue (<240K chars) stays 100% inline, while extreme (>240K) archives to clean `.md`
  const h1 = computeCodexMessageHash({ role: 'user', text: 'hello world' });
  const h2 = computeCodexMessageHash({ role: 'user', text: 'hello world' });
  assert.equal(h1.length, 12);
  assert.equal(h1, h2);
  const mediumMsgs = Array.from({ length: 14 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    text: `Turn ${i + 1}: ` + 'x'.repeat(2400),
  }));
  const extremeMsgs = Array.from({ length: 14 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    text: `Extreme ${i + 1}: ` + 'y'.repeat(20_000),
  }));
  const prevDataForArchive = process.env.TOKEN_TRACKER_DATA_DIR;
  try {
    process.env.TOKEN_TRACKER_DATA_DIR = join(fakeHome, '.gemini', 'antigravity', 'plugin_data', 'token-tracker');
    const inlinePrompt = buildCodexWarmupPrompt(
      {
        meta: { rawId: 'codex-med-test-1234', title: 'Medium Task', workspacePath: '', modelDisplayName: 'GPT-5', tokensUsed: 30000 },
        turnCount: 14,
        userRequests: ['Build feature M'],
        qaMilestones: [],
        fullMessages: mediumMsgs,
        modifiedFiles: [],
        recentCommands: [],
        recentErrors: [],
        latestReply: 'Done',
        compactionCount: 0,
        compactionSummaries: [],
      },
      'en',
      { depth: 'full', intent: 'warmup', includeGitState: false }
    );
    assert.ok(inlinePrompt.includes('Turn 1:') && inlinePrompt.includes('Turn 7:') && inlinePrompt.includes('Turn 14:'), 'Expected all pure user/assistant dialogue (<240K) to be delivered 100% inline');
    const progPrompt = buildCodexWarmupPrompt(
      {
        meta: { rawId: 'codex-long-test-1234', title: 'Long Task', workspacePath: '', modelDisplayName: 'GPT-5', tokensUsed: 50000 },
        turnCount: 14,
        userRequests: ['Build feature X'],
        qaMilestones: [],
        fullMessages: extremeMsgs,
        modifiedFiles: [],
        recentCommands: [],
        recentErrors: [],
        latestReply: 'Done',
        compactionCount: 1,
        compactionSummaries: ['Earlier compaction summary: finalized schema and auth.'],
      },
      'en',
      { depth: 'full', intent: 'warmup', includeGitState: false }
    );
    assert.ok(progPrompt.includes('migrated-transcripts/codex-long-test-1234.md'), 'Expected externalized clean .md archive path for >240K extreme transcripts');
    assert.ok(progPrompt.includes('Earlier compaction summary: finalized schema and auth.'), 'Expected native Codex compaction summary');
    assert.ok(readFileSync(join(process.env.TOKEN_TRACKER_DATA_DIR, 'migrated-transcripts', 'codex-long-test-1234.md'), 'utf8').includes('Extreme 1:'));

    // Verify native compaction boundary folding: 100% user queries preserved verbatim, pre-compaction Codex replies folded, post-compaction verbatim
    const foldedPrompt = buildCodexWarmupPrompt(
      {
        meta: { rawId: 'codex-compact-fold-5678', title: 'Compacted Task', workspacePath: '', modelDisplayName: 'GPT-5', tokensUsed: 80000 },
        turnCount: 6,
        userRequests: ['Original user goal U1', 'Mid-course correction U2', 'Latest post-compaction goal U3'],
        qaMilestones: [],
        fullMessages: [
          { role: 'user', text: 'Original user goal U1', jsonlStartLine: 10, jsonlEndLine: 10 },
          { role: 'assistant', text: 'Pre-compaction verbose Codex reply A1 ' + 'x'.repeat(3000), jsonlStartLine: 11, jsonlEndLine: 15 },
          { role: 'user', text: 'Mid-course correction U2', jsonlStartLine: 20, jsonlEndLine: 20 },
          { role: 'assistant', text: 'Pre-compaction verbose Codex reply A2 ' + 'y'.repeat(3000), jsonlStartLine: 21, jsonlEndLine: 25 },
          { role: 'user', text: 'Latest post-compaction goal U3', jsonlStartLine: 40, jsonlEndLine: 40 },
          { role: 'assistant', text: 'Post-compaction live Codex reply A3', jsonlStartLine: 41, jsonlEndLine: 42 },
        ],
        modifiedFiles: [],
        recentCommands: [],
        recentErrors: [],
        latestReply: 'Post-compaction live Codex reply A3',
        compactionCount: 1,
        compactionSummaries: ['Native summary of A1 and A2 decisions.'],
        compactionBoundaries: [{ jsonlLine: 30, messageIndex: 4, summary: 'Native summary of A1 and A2 decisions.' }],
      },
      'en',
      { intent: 'warmup', includeGitState: false }
    );
    assert.ok(
      foldedPrompt.includes('Recent Request Trajectory') && foldedPrompt.includes('`#3`: Latest post-compaction goal U3'),
      'Expected Recent Request Trajectory in [P0] for multi-turn session'
    );
    assert.ok(foldedPrompt.includes('Original user goal U1') && foldedPrompt.includes('Mid-course correction U2') && foldedPrompt.includes('Latest post-compaction goal U3'), 'All user queries must be preserved verbatim');
    assert.ok(foldedPrompt.includes('Native summary of A1 and A2 decisions.'), 'Pre-compaction Codex replies should be replaced by native compaction summary');
    assert.ok(!foldedPrompt.includes('Pre-compaction verbose Codex reply A1'), 'Pre-compaction Codex reply A1 should be folded out of inline prompt');
    assert.ok(foldedPrompt.includes('Post-compaction live Codex reply A3'), 'Post-compaction Codex reply must remain verbatim');
    const foldedArchiveText = readFileSync(join(process.env.TOKEN_TRACKER_DATA_DIR, 'migrated-transcripts', 'codex-compact-fold-5678.md'), 'utf8');
    assert.ok(foldedArchiveText.includes('Pre-compaction verbose Codex reply A1'));
    assert.ok(foldedPrompt.includes('Persistent Handoff Archive (Anti-Compaction)'), 'Expected persistent archive anchor in [P0]');
    assert.ok(foldedArchiveText.includes('## Message Index (TOC'), 'Expected line-numbered TOC header in archived .md');
    const tocMatch = foldedArchiveText.match(/- #1 · User `\[L(\d+)-L(\d+)\]`/);
    assert.ok(tocMatch, 'Expected exact [Lx-Ly] line range for message #1 in TOC');
    const archiveLines = foldedArchiveText.split('\n');
    assert.ok(
      archiveLines[Number(tocMatch[1]) - 1]?.startsWith('### #1 · User'),
      `TOC startLine L${tocMatch[1]} must point directly to ### #1 · User, got: ${archiveLines[Number(tocMatch[1]) - 1]}`
    );
  } finally {
    if (prevDataForArchive === undefined) delete process.env.TOKEN_TRACKER_DATA_DIR;
    else process.env.TOKEN_TRACKER_DATA_DIR = prevDataForArchive;
  }

  proc.kill();
  console.log(`  ✓ MCP Server (${toolNames.length} tools, 3 UI HTML apps compiled via vm.Script, v2.0.0 hardening) passed`);

  // 5B. Verify Native Antigravity UI Sidecar (manifest, syntax, worker API)
  step('5B. Verify Native Antigravity UI Sidecar');
  for (const rel of [
    'sidecars/dashboard/main.mjs',
    'sidecars/dashboard/worker.mjs',
    'sidecars/dashboard/sidecar-bridge.js',
  ]) {
    execFileSync(process.execPath, ['--check', join(ROOT, rel)], { stdio: 'inherit' });
  }
  const sidecarManifest = JSON.parse(readFileSync(join(ROOT, 'sidecars/dashboard/sidecar.json'), 'utf8'));
  assert.equal(sidecarManifest.has_web_ui, true, 'Sidecar must declare has_web_ui: true');
  assert.ok(
    Array.isArray(sidecarManifest.ui_config?.views) &&
      sidecarManifest.ui_config.views.some((v) => v.entrypoint === 'SIDECAR_UI_ENTRYPOINT_AUX_PANE'),
    'Sidecar must expose SIDECAR_UI_ENTRYPOINT_AUX_PANE view'
  );
  const { handleApiRequest } = await import(new URL('../sidecars/dashboard/worker.mjs', import.meta.url));
  const healthRes = await handleApiRequest('/api/health', 'GET', {});
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.body.ok, true);
  assert.equal(healthRes.body.mode, 'sidecar');
  const prevHome = process.env.HOME;
  const prevData = process.env.TOKEN_TRACKER_DATA_DIR;
  try {
    process.env.HOME = fakeHome;
    process.env.TOKEN_TRACKER_DATA_DIR = join(fakeHome, '.gemini', 'antigravity', 'plugin_data', 'token-tracker');
    const scStats = await handleApiRequest('/api/stats', 'GET', { range: '7d' });
    assert.equal(scStats.status, 200);
    assert.ok(scStats.body.totals?.calls >= 1, 'Sidecar /api/stats should return synthetic calls');
    assert.ok(Array.isArray(scStats.body.hourly) && scStats.body.hourly.length === 24, 'Sidecar /api/stats must preserve 24-hour hourly breakdown');
    const scCodex = await handleApiRequest('/api/codex/sessions', 'GET', {});
    assert.equal(scCodex.status, 200);
    assert.ok(Array.isArray(scCodex.body.sessions), 'Sidecar /api/codex/sessions should return sessions array');
    const scMig = await handleApiRequest('/api/codex/migrate', 'POST', { dryRun: true, days: 30 });
    assert.equal(scMig.status, 200, 'Sidecar /api/codex/migrate dryRun must succeed');
    const scDet = await handleApiRequest('/api/codex/detail', 'GET', { id: '1', lang: 'en', archive: '1' });
    assert.equal(scDet.status, 200, 'Sidecar /api/codex/detail with archive=1 must succeed');
    const scRun = await handleApiRequest('/api/codex/run-status', 'GET', {});
    assert.equal(scRun.status, 200, 'Sidecar /api/codex/run-status must succeed');
    const scCsv = await handleApiRequest('/api/export/csv', 'GET', { range: '7d' });
    assert.equal(scCsv.status, 200, 'Sidecar /api/export/csv must succeed');
    const scMd = await handleApiRequest('/api/export/markdown', 'GET', { mode: 'handoff', lang: 'en' });
    assert.equal(scMd.status, 200, 'Sidecar /api/export/markdown handoff must succeed');

    // Cross-module static export verification: ensure worker.mjs & mcp/server.mjs never call missing exports
    const statsSrc = readFileSync(join(ROOT, 'scripts/token_stats.mjs'), 'utf8');
    const runnerSrc = readFileSync(join(ROOT, 'scripts/codex_runner.mjs'), 'utf8');
    const workerSrc = readFileSync(join(ROOT, 'sidecars/dashboard/worker.mjs'), 'utf8');
    const mcpSrc = readFileSync(join(ROOT, 'mcp/server.mjs'), 'utf8');
    const statsExports = new Set([...statsSrc.matchAll(/export\s+(?:async\s+)?function\s+([a-zA-Z0-9_]+)/g)].map((m) => m[1]));
    const runnerExports = new Set([...runnerSrc.matchAll(/export\s+(?:async\s+)?function\s+([a-zA-Z0-9_]+)/g)].map((m) => m[1]));
    const findMissing = (src, prefix, exp) =>
      [...new Set([...src.matchAll(new RegExp(`${prefix}\\.([a-zA-Z0-9_]+)`, 'g'))].map((m) => m[1]))].filter((fn) => !exp.has(fn));
    assert.deepEqual(findMissing(workerSrc, 'statsMod', statsExports), [], 'worker.mjs calls missing statsMod exports');
    assert.deepEqual(findMissing(workerSrc, 'runnerMod', runnerExports), [], 'worker.mjs calls missing runnerMod exports');
    assert.deepEqual(findMissing(mcpSrc, 'statsMod', statsExports), [], 'mcp/server.mjs calls missing statsMod exports');
    assert.deepEqual(findMissing(mcpSrc, 'runnerMod', runnerExports), [], 'mcp/server.mjs calls missing runnerMod exports');
    assert.equal(scMig.body.ok, true);
  } finally {
    process.env.HOME = prevHome;
    if (prevData === undefined) delete process.env.TOKEN_TRACKER_DATA_DIR;
    else process.env.TOKEN_TRACKER_DATA_DIR = prevData;
  }
  console.log('  ✓ Native Sidecar manifest, syntax, worker /api/health, /api/stats & /api/codex/sessions passed');

  // 6. Repo-wide privacy leak check
  step('6. Privacy leak check');
  const sensitivePattern = /\/Users\/[a-zA-Z0-9._-]+\/|C:\\Users\\[a-zA-Z0-9._-]+\\/;
  for (const rel of [
    'README.md',
    'README.zh-CN.md',
    'plugin.json',
    'hooks.json',
    'mcp_config.json',
    'scripts/token_stats.mjs',
    'scripts/codex_runner.mjs',
    'scripts/context_hook.mjs',
    'scripts/statusline.mjs',
    'scripts/lib/atomic-fs.mjs',
    'mcp/server.mjs',
    'mcp/bridge.mjs',
    'mcp/inline-bridge.mjs',
    'mcp/context-card-bridge.mjs',
    'sidecars/dashboard/sidecar.json',
    'sidecars/dashboard/main.mjs',
    'sidecars/dashboard/worker.mjs',
    'sidecars/dashboard/sidecar-bridge.js',
    'ui/app.js',
    'skills/codex-handoff/SKILL.md',
  ]) {
    const content = readFileSync(join(ROOT, rel), 'utf8');
    assert.ok(!sensitivePattern.test(content), `Found hardcoded user path in ${rel}`);
  }
  console.log('  ✓ No hardcoded local user paths found across all source files');
  console.log('\n✅ ALL CI VERIFICATIONS PASSED');
} finally {
  rmSync(fakeHome, { recursive: true, force: true });
}
