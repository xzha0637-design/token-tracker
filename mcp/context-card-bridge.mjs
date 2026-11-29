/**
 * Context Monitor MCP App client (used both inline via `/context card` / `show_context_window`
 * and persistent side-by-side beside Chat via `open_context_monitor` aux_pane).
 * Supports automatic host locale detection (en-US / zh-CN), manual EN/ZH toggle,
 * and one-click Markdown report copy.
 */
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from './mcp-app-lite.mjs';

const ANOMALY_META = {
  cache_drop: { zh: '缓存骤降', en: 'Cache Drop', sev: 'sev-red' },
  idle_ttl_miss: { zh: '静默超时', en: 'Idle TTL', sev: 'sev-amber' },
  model_switch: { zh: '中途切模型', en: 'Model Switch', sev: '' },
  compaction: { zh: '上下文压缩', en: 'Compaction', sev: 'sev-amber' },
  error: { zh: '报错', en: 'Error', sev: 'sev-red' },
};

const CAT_LABELS = {
  tool_results: { zh: '工具返回结果', en: 'Tool Results' },
  system_tools: { zh: 'System Prompt & 内置工具', en: 'System Prompt & Built-in Tools' },
  checkpoint: { zh: '压缩摘要 (Checkpoint)', en: 'Checkpoint Summary' },
  assistant: { zh: '模型回复与调用参数', en: 'Assistant Replies & Tool Calls' },
  skills: { zh: 'Skills 索引', en: 'Skills Index' },
  user_input: { zh: '用户消息', en: 'User Messages' },
  mcp_catalog: { zh: 'MCP 工具列表', en: 'MCP Tool Catalog' },
  system_subagent: { zh: '系统与子代理消息', en: 'System & Subagent Messages' },
  user_rules: { zh: 'User Rules / GEMINI.md', en: 'User Rules / GEMINI.md' },
  errors: { zh: '报错信息', en: 'Error Messages' },
};

const state = {
  lang: (navigator.language || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en',
  userOverrodeLang: false,
  mode: 'inline',
  selectedConvId: null,
  pinnedConvId: null,
  etag: null,
  data: null,
  anomalyFilter: null,
  expandedAudit: new Set(),
  loading: false,
  pollTimer: null,
  ttlTimer: null,
};

const $ = (id) => document.getElementById(id);
const T = (zh, en) => (state.lang === 'en' ? en : zh);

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

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function syncLangStatic() {
  const langBtn = $('cm-btn-lang');
  if (langBtn) langBtn.textContent = state.lang === 'en' ? '中' : 'EN';
  const hoBtn = $('cm-btn-handoff');
  if (hoBtn && hoBtn.textContent !== '…' && hoBtn.textContent !== '✓') {
    hoBtn.textContent = T('交接', 'Handoff');
    hoBtn.title = T(
      '一键打包当前进度并复制交接 Prompt（0 Token 本地提取，开新对话无缝续聊）',
      'Copy 0-LLM Session Handoff Brief to continue seamlessly in a fresh chat'
    );
  }
  const mdBtn = $('cm-btn-md');
  if (mdBtn) mdBtn.title = T('复制 Markdown 诊断报告', 'Copy Markdown context report');
  const refBtn = $('cm-btn-refresh');
  if (refBtn) refBtn.title = T('立即刷新', 'Refresh');
  const bdTitle = $('cm-bd-title');
  if (bdTitle) bdTitle.textContent = T('上下文构成占比', '10-Category Context Breakdown');
  const bdHint = $('cm-bd-hint');
  if (bdHint) bdHint.textContent = T('点击静态项可审计明细', 'Click static items to audit');
  const fTitle = $('cm-forensics-title');
  if (fTitle) fTitle.textContent = T('逐轮上下文 & 缓存命中诊断', 'Step Context & Cache Forensics');
}

function formatTtlBadge(c) {
  if (!c || !c.lastCallTsMs) return { text: '', cls: 'expired' };
  const ttlSec = c.cacheTtlSec || 300;
  const elapsedSec = Math.max(0, Math.floor((Date.now() - c.lastCallTsMs) / 1000));
  const rem = ttlSec - elapsedSec;
  if (rem <= 0) {
    return { text: T('已过 TTL', 'TTL expired'), cls: 'expired' };
  }
  const m = Math.floor(rem / 60);
  const s = String(rem % 60).padStart(2, '0');
  const label = T(`缓存保鲜 ${m}m ${s}s`, `Cache ${m}m ${s}s`);
  return { text: label, cls: rem < 60 ? 'warn' : '' };
}

function updateLiveTtlPill() {
  const pill = $('cm-ttl-pill');
  const c = state.data?.context;
  if (!pill || !c) return;
  const info = formatTtlBadge(c);
  if (!info.text) {
    pill.classList.add('hidden');
    return;
  }
  pill.classList.remove('hidden', 'warn', 'expired');
  if (info.cls) pill.classList.add(info.cls);
  pill.textContent = info.text;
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
  if (ctx.locale && !state.userOverrodeLang) {
    const next = String(ctx.locale).toLowerCase().startsWith('zh') ? 'zh' : 'en';
    if (next !== state.lang) {
      state.lang = next;
      syncLangStatic();
      if (state.data) render();
    }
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
  const list = (Array.isArray(data.recentConversations) ? data.recentConversations : []).filter(
    (c) => !c.isSubagent
  );
  const agyItems = list.filter((c) => c.source !== 'codex' && !String(c.conversationId || '').startsWith('codex:'));
  const codexItems = list.filter((c) => c.source === 'codex' || String(c.conversationId || '').startsWith('codex:'));
  const opts = [];
  opts.push(
    `<option value="__latest__"${!state.pinnedConvId ? ' selected' : ''}>${T('自动跟踪当前最新对话', 'Auto-follow latest active chat')} — ${escapeHtml(data.title || data.conversationId?.slice(0, 8) || '')}</option>`
  );
  const buildOpt = (c, prefix = '') => {
    const isSel = state.pinnedConvId && state.pinnedConvId === c.conversationId;
    const ws = c.workspaceName ? ` · ${c.workspaceName}` : '';
    const label = `${prefix}${c.title || c.conversationId.slice(0, 8)}${ws}`;
    return `<option value="${escapeHtml(c.conversationId)}"${isSel ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  };
  if (agyItems.length > 0) {
    opts.push(`<optgroup label="Antigravity">${agyItems.map((c) => buildOpt(c)).join('')}</optgroup>`);
  }
  if (codexItems.length > 0) {
    opts.push(`<optgroup label="Codex">${codexItems.map((c) => buildOpt(c, '[Codex] ')).join('')}</optgroup>`);
  }
  sel.innerHTML = opts.join('');
}

function renderCurve(data) {
  const wrap = $('cm-curve');
  if (!wrap) return;
  const steps = Array.isArray(data.steps) ? data.steps : [];
  const planners = steps.filter((s) => s.type === 'PLANNER_RESPONSE');
  if (planners.length === 0) {
    wrap.innerHTML = `<div class="cm-empty">${T('该会话暂无模型调用记录', 'No model calls in this conversation')}</div>`;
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
      <text x="${PAD_L}" y="98" text-anchor="start" class="cm-axis">${T('第 1 步 · 蓝=上下文 绿=缓存%', 'Step 1 · Blue=Ctx Green=Hit%')}</text>
      <text x="${W - PAD_R}" y="98" text-anchor="end" class="cm-axis">${T(`第 ${steps.length} 步`, `Step ${steps.length}`)}</text>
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
        .map((a) => ANOMALY_META[a]?.[state.lang] || a)
        .join(' / ');
      showTip(
        ev,
        `<div class="cm-tip-t">Step #${s.stepIndex} · ${escapeHtml(s.timeLabel || '')}</div>
         <div>${T('上下文', 'Ctx')} <strong>${fmtShortTok(s.contextTokens)}</strong> · ${T('缓存', 'Hit')} <strong>${fmtPct(s.cacheHitRate)}</strong></div>
         <div class="cm-tip-s">${escapeHtml(s.modelDisplayName)} · ${T('输出', 'Out')} ${fmtShortTok(s.outputTokens)}</div>
         ${s.tools?.length ? `<div class="cm-tip-s">${T('工具', 'Tools')}: ${escapeHtml(s.tools.slice(0, 3).join(', '))}</div>` : ''}
         ${anomLabels ? `<div class="cm-tip-s" style="color:var(--cm-danger)">${T('异常', 'Alert')}: ${escapeHtml(anomLabels)}</div>` : ''}`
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
  const spikesEl = $('cm-spikes');
  if (spikesEl) {
    const spikes = Array.isArray(data.topContextSpikes) ? data.topContextSpikes.slice(0, 3) : [];
    if (spikes.length === 0) {
      spikesEl.classList.add('hidden');
      spikesEl.innerHTML = '';
    } else {
      spikesEl.classList.remove('hidden');
      spikesEl.innerHTML =
        `<span class="cm-spikes-lbl">${T('单步暴涨', 'Top Spikes')}</span>` +
        spikes
          .map(
            (sp, i) =>
              `<button type="button" class="cm-spike-chip" data-spike-idx="${i}" style="cursor:pointer;border:1px solid var(--border);background:var(--surface-2,transparent);font:inherit" title="Step #${sp.stepIndex} · ${escapeHtml(sp.label)} → ${fmtShortTok(sp.contextTokens)}">#${sp.stepIndex} ${escapeHtml(sp.label.slice(0, 24))} <strong>+${fmtShortTok(sp.deltaTokens)}</strong></button>`
          )
          .join('') +
        `<div id="cm-spike-detail" class="cm-sec-hint hidden" style="width:100%;margin-top:4px;font-size:11px"></div>`;
      spikesEl.querySelectorAll('button[data-spike-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sp = spikes[Number(btn.dataset.spikeIdx)];
          const det = $('cm-spike-detail');
          if (!det || !sp) return;
          const key = String(sp.stepIndex);
          if (det.dataset.open === key && !det.classList.contains('hidden')) {
            det.classList.add('hidden');
            det.dataset.open = '';
            return;
          }
          det.dataset.open = key;
          det.classList.remove('hidden');
          det.textContent = `Step #${sp.stepIndex} · ${sp.label} · +${fmtShortTok(sp.deltaTokens)} → ${fmtShortTok(sp.contextTokens)}`;
        });
      });
    }
  }

  const chipsEl = $('cm-anomaly-chips');
  const stepsEl = $('cm-anomaly-steps');
  if (!chipsEl || !stepsEl) return;
  const ac = data.anomalyCounts || {};
  const keys = ['cache_drop', 'idle_ttl_miss', 'model_switch', 'compaction', 'error'];
  const totalAnom = keys.reduce((acc, k) => acc + (ac[k] || 0), 0);

  if (totalAnom === 0) {
    chipsEl.innerHTML = `<span class="cm-sec-hint">${T('✓ 本会话无掉缓存或压缩异常', '✓ No cache drops or errors detected')}</span>`;
    stepsEl.classList.add('hidden');
    return;
  }

  const chips = keys
    .filter((k) => (ac[k] || 0) > 0)
    .map((k) => {
      const m = ANOMALY_META[k];
      const active = state.anomalyFilter === k ? ' active' : '';
      return `<button type="button" class="cm-chip ${m.sev}${active}" data-anom="${k}">${m[state.lang]} ${ac[k]}</button>`;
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
      const tag = ANOMALY_META[state.anomalyFilter]?.[state.lang] || state.anomalyFilter;
      const rightText =
        s.type === 'PLANNER_RESPONSE'
          ? `${fmtShortTok(s.contextTokens)} · ${T('命中', 'Hit')} ${fmtPct(s.cacheHitRate)}`
          : s.timeLabel || '';
      const midText =
        s.note ||
        (s.type === 'PLANNER_RESPONSE'
          ? `${s.timeLabel || ''} · ${s.modelDisplayName}${s.gapSec >= 300 ? ` · ${T('间隔', 'Gap')} ${Math.round(s.gapSec / 60)}m` : ''}`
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
  syncLangStatic();
  const data = state.data;
  if (!data || !data.found) {
    $('cm-model-badge').textContent = T('无数据', 'No data');
    $('cm-meta-row').textContent =
      data?.error || T('未找到可分析的对话日志', 'No conversation transcript found');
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
  remEl.textContent = T(
    `距压缩还剩 ${fmtShortTok(c.remainingToCompact)}`,
    `${fmtShortTok(c.remainingToCompact)} left`
  );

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
    const lbl = CAT_LABELS[item.key]?.[state.lang] || item.label;
    seg.addEventListener('mouseenter', (ev) => {
      showTip(
        ev,
        `<div class="cm-tip-t">${escapeHtml(lbl)}${item.estimated ? T(' (估算)', ' (est.)') : ''}</div>
         <div><strong>${fmtNum(item.tokens)}</strong> tokens (${fmtPct(item.shareOfContext)})</div>`
      );
    });
    seg.addEventListener('mousemove', (ev) => {
      const tip = $('cm-tooltip');
      if (tip && !tip.classList.contains('hidden')) showTip(ev, tip.innerHTML);
    });
    seg.addEventListener('mouseleave', hideTip);
  });

  const metaParts = [
    `${T('原生窗口', 'Native')} <strong>${fmtShortTok(c.apiWindow)}</strong>`,
    `${T('最新命中', 'Hit')} <strong>${fmtPct(c.latestCacheHitRate)}</strong>`,
    `${T('已压缩', 'Compacts')} <strong>${c.compactionCount || 0}</strong>${T(' 次', '')}`,
    `${T('峰值', 'Peak')} <strong>${fmtShortTok(c.peakContextTokens)}</strong>`,
  ];
  if (c.pendingNextTurnTokens > 200) {
    metaParts.push(`${T('待发送', 'Pending')} +${fmtShortTok(c.pendingNextTurnTokens)}`);
  }
  const ttlInfo = formatTtlBadge(c);
  const ttlHtml = ttlInfo.text
    ? `<span id="cm-ttl-pill" class="cm-ttl-pill${ttlInfo.cls ? ' ' + ttlInfo.cls : ''}" title="${T('基于最近一轮调用估算的 Prompt Cache 保鲜倒计时', 'Estimated remaining Prompt Cache TTL since last turn')}">${escapeHtml(ttlInfo.text)}</span>`
    : '<span id="cm-ttl-pill" class="cm-ttl-pill hidden"></span>';
  $('cm-meta-row').innerHTML = `${ttlHtml}<span>·</span>${metaParts.join('<span>·</span>')}`;

  const rowsEl = $('cm-breakdown-list');
  const visibleItems = (data.breakdown || []).filter(
    (b) => b.tokens > 0 || b.key === 'user_rules'
  );
  const topTools = Array.isArray(data.activeToolBreakdown) ? data.activeToolBreakdown : [];
  const audit = data.staticAudit || {};

  const auditChipsFor = (key) => {
    if (key === 'skills' && Array.isArray(audit.skills) && audit.skills.length > 0) {
      return audit.skills.slice(0, 8).map(
        (s) =>
          `<span class="cm-tool-chip" title="${escapeHtml(s.source)} · ${T('完整文档约', 'full')} ${fmtShortTok(s.fullFileTokens)} tok">${escapeHtml(s.name)} ${fmtShortTok(s.tokens)}</span>`
      );
    }
    if (key === 'mcp_catalog' && Array.isArray(audit.mcpServers) && audit.mcpServers.length > 0) {
      return audit.mcpServers.slice(0, 8).map(
        (m) =>
          `<span class="cm-tool-chip" title="${m.toolCount} ${T('个工具', 'tools')}">${escapeHtml(m.name)} (${m.toolCount}) ${fmtShortTok(m.tokens)}</span>`
      );
    }
    if (key === 'user_rules' && Array.isArray(audit.rules) && audit.rules.length > 0) {
      return audit.rules.slice(0, 8).map(
        (r) => `<span class="cm-tool-chip" title="${escapeHtml(r.scope)}">${escapeHtml(r.name)} ${fmtShortTok(r.tokens)}</span>`
      );
    }
    return [];
  };

  rowsEl.innerHTML = visibleItems
    .map((b) => {
      const lbl = CAT_LABELS[b.key]?.[state.lang] || b.label;
      const aChips = auditChipsFor(b.key);
      const isExpandable = aChips.length > 0;
      const isOpen = isExpandable && state.expandedAudit.has(b.key);
      let subHtml = '';
      if (b.key === 'tool_results' && topTools.length > 0) {
        subHtml = `<div class="cm-tool-sub">${topTools
          .slice(0, 6)
          .map(
            (t) =>
              `<span class="cm-tool-chip" title="${t.count}x · ${fmtPct(t.shareOfContext)}">${escapeHtml(t.name)} ${fmtShortTok(t.tokens)}</span>`
          )
          .join('')}</div>`;
      } else if (isOpen) {
        subHtml = `<div class="cm-tool-sub">${aChips.join('')}</div>`;
      }
      return `
        <div class="cm-row${isExpandable ? ' expandable' : ''}"${isExpandable ? ` data-audit-key="${b.key}" title="${T('点击展开/收起明细排行', 'Click to expand startup audit details')}"` : ''}>
          <div class="cm-row-l">
            <span class="cm-swatch" style="background:${b.color}"></span>
            <span class="cm-rname">${escapeHtml(lbl)}</span>
            ${b.estimated ? `<span class="cm-est-tag">${T('估算', 'est.')}</span>` : ''}
            ${isExpandable ? `<span class="cm-caret">${isOpen ? '▾' : '▸'}</span>` : ''}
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

  rowsEl.querySelectorAll('.cm-row[data-audit-key]').forEach((row) => {
    row.addEventListener('click', () => {
      const k = row.dataset.auditKey;
      if (state.expandedAudit.has(k)) state.expandedAudit.delete(k);
      else state.expandedAudit.add(k);
      render();
    });
  });

  $('cm-steps-hint').textContent = T(
    `${data.totalSteps || (data.steps || []).length} 步 · 悬停查看`,
    `${data.totalSteps || (data.steps || []).length} steps · Hover`
  );
  renderCurve(data);
  renderAnomalyChipsAndSteps(data);

  const srcText = data.usedFullTranscript
    ? T('完整日志', 'Full log')
    : T('精简日志', 'Compact log');
  const updated = data.generatedAt ? new Date(data.generatedAt).toLocaleTimeString() : '';
  $('cm-foot-left').textContent = `${srcText} · ${updated}`;
  $('cm-foot-right').textContent =
    state.mode === 'aux_pane'
      ? T('每 4 秒自动同步当前对话', 'Auto-syncs every 4s')
      : T('右侧面板 `+` → Context Monitor 可固定侧栏', 'Pin `+` → Context Monitor beside Chat');
}

const app = new App({ name: 'Token Tracker Context Monitor', version: '1.9.1' }, {});

app.onhostcontextchanged = (ctx) => applyHostCtx(ctx);

app.ontoolinput = ({ arguments: args }) => {
  if (args?.conversationId) state.pinnedConvId = args.conversationId;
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
    const args = { compact: true };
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

$('cm-btn-lang')?.addEventListener('click', () => {
  state.userOverrodeLang = true;
  state.lang = state.lang === 'zh' ? 'en' : 'zh';
  render();
  connectPromise.then((ok) => {
    if (ok) app.callServerTool({ name: 'save_ui_prefs', arguments: { lang: state.lang } }).catch(() => {});
  });
});

$('cm-btn-handoff')?.addEventListener('click', async () => {
  const btn = $('cm-btn-handoff');
  const ok = await connectPromise;
  if (!ok || !btn) return;
  const prev = T('交接', 'Handoff');
  btn.textContent = '…';
  try {
    const res = await app.callServerTool({
      name: 'export_token_markdown',
      arguments: {
        mode: 'handoff',
        lang: state.lang,
        conversationId: state.selectedConvId || state.pinnedConvId || undefined,
      },
    });
    const md = res?.structuredContent?.markdown || '';
    if (md && (await copyText(md))) {
      btn.textContent = '✓';
      setTimeout(() => {
        btn.textContent = T('交接', 'Handoff');
      }, 1500);
      return;
    }
  } finally {
    if (btn.textContent === '…') btn.textContent = prev;
  }
});

$('cm-btn-md')?.addEventListener('click', async () => {
  const btn = $('cm-btn-md');
  const ok = await connectPromise;
  if (!ok || !btn) return;
  const prev = btn.textContent;
  btn.textContent = '…';
  try {
    const res = await app.callServerTool({
      name: 'export_token_markdown',
      arguments: {
        mode: 'context',
        lang: state.lang,
        conversationId: state.selectedConvId || state.pinnedConvId || undefined,
      },
    });
    const md = res?.structuredContent?.markdown || '';
    if (md && (await copyText(md))) {
      btn.textContent = '✓';
      setTimeout(() => {
        btn.textContent = prev;
      }, 1300);
      return;
    }
  } finally {
    if (btn.textContent === '…') btn.textContent = prev;
  }
});

$('cm-conv-select')?.addEventListener('change', (ev) => {
  const val = ev.target.value;
  state.pinnedConvId = val === '__latest__' ? null : val;
  state.etag = null;
  state.anomalyFilter = null;
  fetchContext({ force: true });
});

syncLangStatic();

state.ttlTimer = setInterval(() => {
  if (!document.hidden && state.data?.context?.lastCallTsMs) {
    updateLiveTtlPill();
  }
}, 1000);

setTimeout(() => {
  if (!state.data) {
    state.mode = 'aux_pane';
    document.body.classList.add('mode-aux');
    fetchContext({ force: true });
    startPolling();
  }
}, 250);
