/**
 * Context Monitor MCP App client (used both inline via `/context` / `show_context_window`
 * and persistent side-by-side beside Chat via `open_context_monitor` aux_pane).
 */
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const ANOMALY_META = {
  cache_drop: { label: '缓存骤降', sev: 'sev-red' },
  idle_ttl_miss: { label: '静默超时', sev: 'sev-amber' },
  model_switch: { label: '中途切模型', sev: '' },
  compaction: { label: '上下文压缩', sev: 'sev-amber' },
  error: { label: '报错', sev: 'sev-red' },
};

const state = {
  mode: 'inline', // 'inline' | 'aux_pane'
  selectedConvId: null,
  pinnedConvId: null, // null means auto-follow latest active conversation
  etag: null,
  data: null,
  anomalyFilter: null,
  loading: false,
  pollTimer: null,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(n) {
  return Math.round(n || 0).toLocaleString('en-US');
}

function fmtShortTok(n) {
  const v = Number(n) || 0;
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return String(Math.round(v));
}

function fmtPct(r) {
  return `${((r || 0) * 100).toFixed(1)}%`;
}

function applyHostCtx(ctx) {
  if (!ctx) return;
  if (ctx.theme === 'dark' || ctx.theme === 'light') {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute('data-theme', ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function showTip(ev, html) {
  const tip = $('cm-tooltip');
  if (!tip) return;
  tip.innerHTML = html;
  tip.classList.remove('hidden');
  const pad = 10;
  const rect = tip.getBoundingClientRect();
  let x = ev.clientX + pad;
  let y = ev.clientY - rect.height - pad;
  if (x + rect.width > window.innerWidth - 8) x = Math.max(8, ev.clientX - rect.width - pad);
  if (y < 8) y = ev.clientY + pad;
  tip.style.left = `${Math.round(x)}px`;
  tip.style.top = `${Math.round(y)}px`;
}

function hideTip() {
  $('cm-tooltip')?.classList.add('hidden');
}

function renderPicker(data) {
  const sel = $('cm-conv-select');
  if (!sel) return;
  const list = Array.isArray(data.recentConversations) ? data.recentConversations : [];
  const opts = [];
  opts.push(
    `<option value="__latest__"${!state.pinnedConvId ? ' selected' : ''}>自动跟踪当前最新对话 — ${escapeHtml(data.title || data.conversationId?.slice(0, 8) || '')}</option>`
  );
  for (const c of list) {
    const isSel = state.pinnedConvId && state.pinnedConvId === c.conversationId;
    const tag = c.isSubagent ? '[子] ' : '';
    const ws = c.workspaceName ? ` · ${c.workspaceName}` : '';
    const label = `${tag}${c.title || c.conversationId.slice(0, 8)}${ws}`;
    opts.push(
      `<option value="${escapeHtml(c.conversationId)}"${isSel ? ' selected' : ''}>${escapeHtml(label)}</option>`
    );
  }
  sel.innerHTML = opts.join('');
}

function renderCurve(data) {
  const wrap = $('cm-curve');
  if (!wrap) return;
  const steps = Array.isArray(data.steps) ? data.steps : [];
  const planners = steps.filter((s) => s.type === 'PLANNER_RESPONSE');
  if (planners.length === 0) {
    wrap.innerHTML = '<div class="cm-empty">该会话暂无模型调用记录</div>';
    return;
  }

  const W = 420;
  const H = 104;
  const PAD_L = 34;
  const PAD_R = 28;
  const PLOT_T = 8;
  const PLOT_B = 82;
  const PLOT_W = W - PAD_L - PAD_R;
  const PLOT_H = PLOT_B - PLOT_T;

  const maxCtx = Math.max(
    data.context?.compactAt || 512_000,
    ...planners.map((s) => s.contextTokens || 0),
    10_000
  );
  const scaleMax = Math.max(...planners.map((s) => s.contextTokens || 0), 10_000) * 1.12;
  const yMax = Math.min(maxCtx, Math.max(scaleMax, 50_000));

  const n = Math.max(steps.length - 1, 1);
  const xOf = (idx) => PAD_L + (steps.length === 1 ? PLOT_W / 2 : (idx / n) * PLOT_W);
  const yCtx = (v) => PLOT_B - Math.min(1, (v || 0) / yMax) * PLOT_H;
  const yHit = (r) => PLOT_B - Math.max(0, Math.min(1, r || 0)) * PLOT_H;

  const ctxPts = [];
  const hitPts = [];
  const markers = [];

  steps.forEach((s, idx) => {
    const x = xOf(idx);
    if (s.type === 'CHECKPOINT') {
      markers.push(
        `<line x1="${x.toFixed(1)}" y1="${PLOT_T}" x2="${x.toFixed(1)}" y2="${PLOT_B}" stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="3 2" />`
      );
      markers.push(
        `<circle class="cm-pt" data-sidx="${idx}" cx="${x.toFixed(1)}" cy="${PLOT_T + 4}" r="3.6" fill="#f59e0b" />`
      );
      return;
    }
    if (s.type === 'ERROR_MESSAGE') {
      markers.push(
        `<circle class="cm-pt" data-sidx="${idx}" cx="${x.toFixed(1)}" cy="${PLOT_B - 4}" r="3.3" fill="#ef4444" />`
      );
      return;
    }
    const yc = yCtx(s.contextTokens);
    const yh = yHit(s.cacheHitRate);
    ctxPts.push({ x, y: yc, idx, s });
    hitPts.push({ x, y: yh, idx, s });
    if (s.anomalies && s.anomalies.length > 0) {
      const col = s.anomalies.includes('cache_drop')
        ? '#ef4444'
        : s.anomalies.includes('idle_ttl_miss')
          ? '#f59e0b'
          : '#8b5cf6';
      markers.push(
        `<circle class="cm-pt" data-sidx="${idx}" cx="${x.toFixed(1)}" cy="${yh.toFixed(1)}" r="3.8" fill="${col}" stroke="var(--cm-bg)" stroke-width="1.2" />`
      );
    }
  });

  const ctxLine = ctxPts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
  const ctxArea =
    ctxPts.length > 1
      ? `${ctxLine} L${ctxPts[ctxPts.length - 1].x.toFixed(1)},${PLOT_B} L${ctxPts[0].x.toFixed(1)},${PLOT_B} Z`
      : '';
  const hitLine = hitPts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');

  const compactY =
    data.context?.compactAt && data.context.compactAt <= yMax
      ? yCtx(data.context.compactAt)
      : null;

  const hitTargets = steps
    .map((s, idx) => {
      const x = xOf(idx);
      const colW = Math.max(4, PLOT_W / Math.max(steps.length, 1));
      return `<rect class="cm-hit" data-sidx="${idx}" x="${(x - colW / 2).toFixed(1)}" y="${PLOT_T}" width="${colW.toFixed(1)}" height="${PLOT_H}" fill="transparent" />`;
    })
    .join('');

  wrap.innerHTML = `
    <svg class="cm-svg" viewBox="0 0 ${W} ${H}">
      <defs>
        <linearGradient id="cm-ctx-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#2563eb" stop-opacity="0.24" />
          <stop offset="100%" stop-color="#2563eb" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      <line x1="${PAD_L}" y1="${PLOT_T}" x2="${W - PAD_R}" y2="${PLOT_T}" class="cm-grid" />
      <line x1="${PAD_L}" y1="${(PLOT_T + PLOT_H / 2).toFixed(1)}" x2="${W - PAD_R}" y2="${(PLOT_T + PLOT_H / 2).toFixed(1)}" class="cm-grid" />
      <line x1="${PAD_L}" y1="${PLOT_B}" x2="${W - PAD_R}" y2="${PLOT_B}" class="cm-base" />
      ${compactY !== null ? `<line x1="${PAD_L}" y1="${compactY.toFixed(1)}" x2="${W - PAD_R}" y2="${compactY.toFixed(1)}" stroke="#f59e0b" stroke-opacity="0.45" stroke-dasharray="4 3" />` : ''}
      ${ctxArea ? `<path d="${ctxArea}" fill="url(#cm-ctx-grad)" />` : ''}
      ${ctxLine ? `<path d="${ctxLine}" fill="none" stroke="#2563eb" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />` : ''}
      ${hitLine ? `<path d="${hitLine}" fill="none" stroke="#10b981" stroke-width="1.4" stroke-opacity="0.85" stroke-linecap="round" stroke-linejoin="round" />` : ''}
      ${markers.join('')}
      <text x="${PAD_L - 4}" y="${PLOT_T + 3}" text-anchor="end" class="cm-axis">${fmtShortTok(yMax)}</text>
      <text x="${PAD_L - 4}" y="${(PLOT_T + PLOT_H / 2 + 3).toFixed(1)}" text-anchor="end" class="cm-axis">${fmtShortTok(yMax / 2)}</text>
      <text x="${PAD_L - 4}" y="${PLOT_B + 3}" text-anchor="end" class="cm-axis">0</text>
      <text x="${W - PAD_R + 4}" y="${PLOT_T + 3}" text-anchor="start" class="cm-axis" fill="#10b981">100%</text>
      <text x="${W - PAD_R + 4}" y="${PLOT_B + 3}" text-anchor="start" class="cm-axis" fill="#10b981">0%</text>
      <text x="${PAD_L}" y="98" text-anchor="start" class="cm-axis">第 1 步 · 蓝=上下文 绿=缓存%</text>
      <text x="${W - PAD_R}" y="98" text-anchor="end" class="cm-axis">第 ${steps.length} 步</text>
      ${hitTargets}
    </svg>
  `;

  wrap.querySelectorAll('.cm-hit, .cm-pt').forEach((el) => {
    const s = steps[Number(el.getAttribute('data-sidx'))];
    if (!s) return;
    el.addEventListener('mouseenter', (ev) => {
      if (s.type === 'CHECKPOINT' || s.type === 'ERROR_MESSAGE') {
        showTip(
          ev,
          `<div class="cm-tip-t">Step #${s.stepIndex} · ${escapeHtml(s.timeLabel || '')}</div>
           <div><strong>${escapeHtml(s.note || s.type)}</strong></div>`
        );
        return;
      }
      const anomLabels = (s.anomalies || [])
        .map((a) => ANOMALY_META[a]?.label || a)
        .join(' / ');
      showTip(
        ev,
        `<div class="cm-tip-t">Step #${s.stepIndex} · ${escapeHtml(s.timeLabel || '')}</div>
         <div>上下文 <strong>${fmtShortTok(s.contextTokens)}</strong> · 缓存 <strong>${fmtPct(s.cacheHitRate)}</strong></div>
         <div class="cm-tip-s">${escapeHtml(s.modelDisplayName)} · 输出 ${fmtShortTok(s.outputTokens)}</div>
         ${s.tools?.length ? `<div class="cm-tip-s">工具: ${escapeHtml(s.tools.slice(0, 3).join(', '))}</div>` : ''}
         ${anomLabels ? `<div class="cm-tip-s" style="color:var(--cm-danger)">异常: ${escapeHtml(anomLabels)}</div>` : ''}`
      );
    });
    el.addEventListener('mousemove', (ev) => {
      const tip = $('cm-tooltip');
      if (tip && !tip.classList.contains('hidden')) showTip(ev, tip.innerHTML);
    });
    el.addEventListener('mouseleave', hideTip);
  });
}

function renderAnomalyChipsAndSteps(data) {
  const chipsEl = $('cm-anomaly-chips');
  const stepsEl = $('cm-anomaly-steps');
  if (!chipsEl || !stepsEl) return;
  const ac = data.anomalyCounts || {};
  const keys = ['cache_drop', 'idle_ttl_miss', 'model_switch', 'compaction', 'error'];
  const totalAnom = keys.reduce((acc, k) => acc + (ac[k] || 0), 0);

  if (totalAnom === 0) {
    chipsEl.innerHTML = '<span class="cm-sec-hint">✓ 本会话无掉缓存或压缩异常</span>';
    stepsEl.classList.add('hidden');
    return;
  }

  const chips = keys
    .filter((k) => (ac[k] || 0) > 0)
    .map((k) => {
      const m = ANOMALY_META[k];
      const active = state.anomalyFilter === k ? ' active' : '';
      return `<button type="button" class="cm-chip ${m.sev}${active}" data-anom="${k}">${m.label} ${ac[k]}</button>`;
    });
  chipsEl.innerHTML = chips.join('');

  chipsEl.querySelectorAll('button[data-anom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.anom;
      state.anomalyFilter = state.anomalyFilter === k ? null : k;
      renderAnomalyChipsAndSteps(data);
    });
  });

  if (!state.anomalyFilter) {
    stepsEl.classList.add('hidden');
    return;
  }

  const matched = (data.steps || []).filter(
    (s) => Array.isArray(s.anomalies) && s.anomalies.includes(state.anomalyFilter)
  );
  if (matched.length === 0) {
    stepsEl.classList.add('hidden');
    return;
  }

  stepsEl.classList.remove('hidden');
  stepsEl.innerHTML = matched
    .slice(-20)
    .reverse()
    .map((s) => {
      const tag = ANOMALY_META[state.anomalyFilter]?.label || state.anomalyFilter;
      const rightText =
        s.type === 'PLANNER_RESPONSE'
          ? `${fmtShortTok(s.contextTokens)} · 命中 ${fmtPct(s.cacheHitRate)}`
          : s.timeLabel || '';
      const midText =
        s.note ||
        (s.type === 'PLANNER_RESPONSE'
          ? `${s.timeLabel || ''} · ${s.modelDisplayName}${s.gapSec >= 300 ? ` · 间隔 ${Math.round(s.gapSec / 60)}m` : ''}`
          : s.type);
      return `
        <div class="cm-step">
          <div class="cm-step-l">
            <span class="cm-step-idx">#${s.stepIndex}</span>
            <span class="cm-step-tag ${state.anomalyFilter}">${escapeHtml(tag)}</span>
            <span class="cm-step-note" title="${escapeHtml(midText)}">${escapeHtml(midText)}</span>
          </div>
          <strong>${escapeHtml(rightText)}</strong>
        </div>
      `;
    })
    .join('');
}

function render() {
  const data = state.data;
  if (!data || !data.found) {
    $('cm-model-badge').textContent = '无数据';
    $('cm-meta-row').textContent = data?.error || '未找到可分析的对话日志';
    return;
  }

  const c = data.context || {};
  $('cm-model-badge').textContent = data.modelDisplayName || data.model || 'Unknown';
  renderPicker(data);

  const usedPct = (c.usedRatio || 0) * 100;
  $('cm-used-val').textContent = fmtShortTok(c.currentTokens);
  $('cm-limit-val').textContent = `/ ${fmtShortTok(c.effectiveLimit)} (${usedPct.toFixed(1)}%)`;

  const remEl = $('cm-rem-pill');
  remEl.classList.remove('warn', 'danger');
  if (usedPct >= 85) remEl.classList.add('danger');
  else if (usedPct >= 70) remEl.classList.add('warn');
  remEl.textContent = `距压缩还剩 ${fmtShortTok(c.remainingToCompact)}`;

  // Stacked gauge bar: each breakdown category proportional to effectiveLimit
  const barEl = $('cm-stacked-bar');
  const limit = Math.max(c.effectiveLimit || 1, c.currentTokens || 1);
  barEl.innerHTML = (data.breakdown || [])
    .filter((b) => b.tokens > 0)
    .map((b) => {
      const wPct = Math.max(0.4, (b.tokens / limit) * 100).toFixed(2);
      return `<div class="cm-seg" style="width:${wPct}%;background:${b.color}" data-bkey="${b.key}"></div>`;
    })
    .join('');

  barEl.querySelectorAll('.cm-seg[data-bkey]').forEach((seg) => {
    const item = (data.breakdown || []).find((b) => b.key === seg.dataset.bkey);
    if (!item) return;
    seg.addEventListener('mouseenter', (ev) => {
      showTip(
        ev,
        `<div class="cm-tip-t">${escapeHtml(item.label)}${item.estimated ? ' (估算)' : ''}</div>
         <div><strong>${fmtNum(item.tokens)}</strong> tokens (${fmtPct(item.shareOfContext)})</div>
         ${item.detail ? `<div class="cm-tip-s">${escapeHtml(item.detail)}</div>` : ''}`
      );
    });
    seg.addEventListener('mousemove', (ev) => {
      const tip = $('cm-tooltip');
      if (tip && !tip.classList.contains('hidden')) showTip(ev, tip.innerHTML);
    });
    seg.addEventListener('mouseleave', hideTip);
  });

  const metaParts = [
    `原生窗口 <strong>${fmtShortTok(c.apiWindow)}</strong>`,
    `最新命中 <strong>${fmtPct(c.latestCacheHitRate)}</strong>`,
    `已压缩 <strong>${c.compactionCount || 0}</strong> 次`,
    `峰值 <strong>${fmtShortTok(c.peakContextTokens)}</strong>`,
  ];
  if (c.pendingNextTurnTokens > 200) {
    metaParts.push(`待发送 +${fmtShortTok(c.pendingNextTurnTokens)}`);
  }
  $('cm-meta-row').innerHTML = metaParts.join('<span>·</span>');

  // Breakdown list
  const rowsEl = $('cm-breakdown-list');
  const visibleItems = (data.breakdown || []).filter(
    (b) => b.tokens > 0 || b.key === 'user_rules'
  );
  const topTools = Array.isArray(data.activeToolBreakdown) ? data.activeToolBreakdown : [];

  rowsEl.innerHTML = visibleItems
    .map((b) => {
      let subHtml = '';
      if (b.key === 'tool_results' && topTools.length > 0) {
        subHtml = `<div class="cm-tool-sub">${topTools
          .slice(0, 6)
          .map(
            (t) =>
              `<span class="cm-tool-chip" title="${t.count} 次返回 · 占当前上下文 ${fmtPct(t.shareOfContext)}">${escapeHtml(t.name)} ${fmtShortTok(t.tokens)}</span>`
          )
          .join('')}</div>`;
      }
      return `
        <div class="cm-row" title="${escapeHtml(b.detail || '')}">
          <div class="cm-row-l">
            <span class="cm-swatch" style="background:${b.color}"></span>
            <span class="cm-rname">${escapeHtml(b.label)}</span>
            ${b.estimated ? '<span class="cm-est-tag">估算</span>' : ''}
          </div>
          <div class="cm-row-r">
            <span class="cm-rtok">${fmtShortTok(b.tokens)}</span>
            <span class="cm-rpct">${fmtPct(b.shareOfContext)}</span>
          </div>
        </div>
        ${subHtml}
      `;
    })
    .join('');

  $('cm-steps-hint').textContent = `${data.totalSteps || (data.steps || []).length} 步 · 悬停查看`;
  renderCurve(data);
  renderAnomalyChipsAndSteps(data);

  const srcText = data.usedFullTranscript ? '完整日志' : '精简日志';
  const updated = data.generatedAt ? new Date(data.generatedAt).toLocaleTimeString() : '';
  $('cm-foot-left').textContent = `${srcText} · ${updated}`;
  $('cm-foot-right').textContent =
    state.mode === 'aux_pane'
      ? '每 4 秒自动同步当前对话'
      : '聊天右上角 `+` → Context Monitor 可固定侧栏';
}

const app = new App({ name: 'Token Tracker Context Monitor', version: '1.3.0' }, {});

app.onhostcontextchanged = (ctx) => applyHostCtx(ctx);

app.ontoolinput = ({ arguments: args }) => {
  if (args?.conversationId) {
    state.pinnedConvId = args.conversationId;
  }
};

app.ontoolresult = (result) => {
  const sc = result?.structuredContent;
  if (sc && sc.found) {
    if (sc.mode === 'aux_pane') {
      state.mode = 'aux_pane';
      document.body.classList.add('mode-aux');
      startPolling();
    }
    state.data = sc;
    state.etag = sc.etag || null;
    state.selectedConvId = sc.conversationId || null;
    render();
  }
};

const connectPromise = app
  .connect()
  .then(() => {
    applyHostCtx(app.getHostContext());
    return true;
  })
  .catch((err) => {
    console.error('[Context Monitor] connect failed:', err);
    return false;
  });

async function fetchContext({ force = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  try {
    const ok = await connectPromise;
    if (!ok) return;
    const args = {};
    if (state.pinnedConvId) args.conversationId = state.pinnedConvId;
    if (!force && state.etag) args.etag = state.etag;
    const res = await app.callServerTool({
      name: 'get_conversation_context',
      arguments: args,
    });
    const sc = res?.structuredContent;
    if (!res?.isError && sc && !sc.unchanged && sc.found) {
      state.data = sc;
      state.etag = sc.etag || null;
      state.selectedConvId = sc.conversationId || null;
      render();
    }
  } finally {
    state.loading = false;
  }
}

function startPolling() {
  if (state.pollTimer) return;
  state.pollTimer = setInterval(() => {
    if (!document.hidden) fetchContext({ force: false });
  }, 4000);
}

$('cm-btn-refresh')?.addEventListener('click', () => fetchContext({ force: true }));

$('cm-conv-select')?.addEventListener('change', (ev) => {
  const val = ev.target.value;
  state.pinnedConvId = val === '__latest__' ? null : val;
  state.etag = null;
  state.anomalyFilter = null;
  fetchContext({ force: true });
});

// If opened directly via aux_pane entrypoint before/without ontoolresult payload, fetch after short tick
setTimeout(() => {
  if (!state.data) {
    state.mode = 'aux_pane';
    document.body.classList.add('mode-aux');
    fetchContext({ force: true });
    startPolling();
  }
}, 250);
