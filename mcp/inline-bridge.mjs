/**
 * Inline Chat Card MCP App client for Token Tracker.
 *
 * Renders a compact, interactive summary card directly inside an Antigravity
 * chat turn when `show_token_summary` is called.
 */
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from './mcp-app-lite.mjs';

const PALETTE = [
  '#2563eb',
  '#10b981',
  '#8b5cf6',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
  '#f97316',
  '#6366f1',
];

const state = {
  lang: (navigator.language || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en',
  range: 'today',
  date: null,
  model: null,
  stats: null,
  modelColors: new Map(),
  loading: false,
};

const $ = (id) => document.getElementById(id);
const T = (zh, en) => (state.lang === 'en' ? en : zh);

function colorForModel(modelId) {
  if (!state.modelColors.has(modelId)) {
    state.modelColors.set(modelId, PALETTE[state.modelColors.size % PALETTE.length]);
  }
  return state.modelColors.get(modelId);
}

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

function fmtUsd(n) {
  const v = Number(n) || 0;
  if (v <= 0) return '$0.00';
  if (v >= 1000) return `$${v.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  if (v >= 100) return `$${v.toFixed(1)}`;
  if (v >= 0.01) return `$${v.toFixed(2)}`;
  return '<$0.01';
}

function fmtPct(r) {
  return `${((r || 0) * 100).toFixed(1)}%`;
}

function metricVal(obj) {
  if (!obj) return 0;
  return obj.totalTokens || 0;
}

function fmtMetricVal(val) {
  return fmtShortTok(val);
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
  if (ctx.locale) {
    const next = String(ctx.locale).toLowerCase().startsWith('zh') ? 'zh' : 'en';
    if (next !== state.lang) {
      state.lang = next;
      if (state.stats) render();
    }
  }
}

function showTip(ev, html) {
  const tip = $('ic-tooltip');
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
  $('ic-tooltip')?.classList.add('hidden');
}

function renderMiniChart(stats) {
  const chartEl = $('ic-chart');
  const chartTitle = $('ic-chart-title');
  if (!chartEl) return;

  const isHourly =
    (stats.byDay || []).length <= 1 && (state.range === 'today' || Boolean(state.date));

  const W = 440;
  const H = 96;
  const PAD_L = 4;
  const PAD_R = 4;
  const PLOT_T = 6;
  const PLOT_B = 76;
  const PLOT_H = PLOT_B - PLOT_T;
  const PLOT_W = W - PAD_L - PAD_R;

  if (isHourly) {
    const targetDay = state.date || stats.today;
    if (chartTitle) chartTitle.textContent = `${targetDay} · ${T('24 小时趋势', '24h Trend')}`;
    const hours = stats.hourly || [];
    const maxV = Math.max(...hours.map(metricVal), 0);
    if (maxV <= 0) {
      chartEl.innerHTML = `<div class="ic-empty">${T('当日暂无模型调用记录', 'No model calls recorded for this day')}</div>`;
      return;
    }
    const step = PLOT_W / 24;
    const barW = Math.min(12, step * 0.66);
    const bars = hours
      .map((h, i) => {
        const v = metricVal(h);
        const bh = v > 0 ? Math.max(3, (v / maxV) * PLOT_H) : 0;
        const bx = PAD_L + step * (i + 0.5) - barW / 2;
        const by = PLOT_B - bh;
        return `
          <g class="ic-bar-g" data-hr="${h.hour}">
            <rect class="ic-bar-bg" x="${(PAD_L + step * i).toFixed(1)}" y="${PLOT_T}" width="${step.toFixed(1)}" height="${PLOT_H}" rx="3" />
            ${bh > 0 ? `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="var(--ic-primary)" />` : ''}
          </g>
        `;
      })
      .join('');
    const ticks = [0, 6, 12, 18, 23]
      .map((hr) => {
        const cx = PAD_L + step * (hr + 0.5);
        const anchor = hr === 0 ? 'start' : hr === 23 ? 'end' : 'middle';
        return `<text x="${cx.toFixed(1)}" y="91" text-anchor="${anchor}" class="ic-axis">${String(hr).padStart(2, '0')}:00</text>`;
      })
      .join('');
    chartEl.innerHTML = `<svg class="ic-svg" viewBox="0 0 ${W} ${H}">${bars}<line x1="${PAD_L}" y1="${PLOT_B}" x2="${W - PAD_R}" y2="${PLOT_B}" class="ic-base"/>${ticks}</svg>`;
    chartEl.querySelectorAll('.ic-bar-g[data-hr]').forEach((g) => {
      const hObj = hours[Number(g.getAttribute('data-hr'))];
      g.addEventListener('mouseenter', (ev) => {
        const hrStr = `${String(hObj.hour).padStart(2, '0')}:00~${String(hObj.hour).padStart(2, '0')}:59`;
        showTip(
          ev,
          `<div class="ic-tip-t">${escapeHtml(targetDay)} · ${hrStr}</div>
           <div><strong>${fmtMetricVal(metricVal(hObj))}</strong> · ${fmtNum(hObj.calls)} ${T('次', 'calls')}</div>
           <div class="ic-tip-s">${T('总', 'Total')} ${fmtShortTok(hObj.totalTokens)} · ${T('新增', 'Fresh')} ${fmtShortTok(hObj.freshTokens)} · ${fmtUsd(hObj.estCostUsd)}</div>`
        );
      });
      g.addEventListener('mousemove', (ev) => {
        const tip = $('ic-tooltip');
        if (tip && !tip.classList.contains('hidden')) showTip(ev, tip.innerHTML);
      });
      g.addEventListener('mouseleave', hideTip);
    });
    return;
  }

  const daysChrono = [...(stats.byDay || [])].reverse().slice(-30);
  if (chartTitle) {
    chartTitle.textContent = T(
      `按日堆叠趋势（${daysChrono.length} 天）`,
      `Daily Stacked Trend (${daysChrono.length}d)`
    );
  }
  const maxV = Math.max(...daysChrono.map(metricVal), 0);
  if (daysChrono.length === 0 || maxV <= 0) {
    chartEl.innerHTML = `<div class="ic-empty">${T('该时间范围内暂无调用记录', 'No calls recorded in this range')}</div>`;
    return;
  }

  const step = PLOT_W / daysChrono.length;
  const barW = Math.max(5, Math.min(24, step * 0.64));
  const bars = daysChrono
    .map((d, i) => {
      const totalV = metricVal(d);
      const bh = totalV > 0 ? Math.max(3, (totalV / maxV) * PLOT_H) : 0;
      const bx = PAD_L + step * (i + 0.5) - barW / 2;
      let curY = PLOT_B;
      const segs = (d.models || [])
        .map((m) => {
          const mv = metricVal(m);
          if (mv <= 0 || totalV <= 0) return '';
          const sh = (mv / totalV) * bh;
          const sy = curY - sh;
          curY = sy;
          return `<rect x="${bx.toFixed(1)}" y="${sy.toFixed(2)}" width="${barW.toFixed(1)}" height="${(sh + 0.3).toFixed(2)}" rx="2" fill="${colorForModel(m.model)}" />`;
        })
        .join('');
      return `
        <g class="ic-bar-g" data-didx="${i}">
          <rect class="ic-bar-bg" x="${(PAD_L + step * i).toFixed(1)}" y="${PLOT_T}" width="${step.toFixed(1)}" height="${PLOT_H}" rx="3" />
          ${segs}
        </g>
      `;
    })
    .join('');

  const tickIdxs =
    daysChrono.length <= 7
      ? daysChrono.map((_, i) => i)
      : [0, Math.floor(daysChrono.length / 2), daysChrono.length - 1];
  const ticks = tickIdxs
    .map((idx, pos) => {
      const cx = PAD_L + step * (idx + 0.5);
      const anchor =
        daysChrono.length > 7 && pos === 0
          ? 'start'
          : daysChrono.length > 7 && pos === tickIdxs.length - 1
            ? 'end'
            : 'middle';
      return `<text x="${cx.toFixed(1)}" y="91" text-anchor="${anchor}" class="ic-axis">${escapeHtml(daysChrono[idx].date.slice(5).replace('-', '/'))}</text>`;
    })
    .join('');

  chartEl.innerHTML = `<svg class="ic-svg" viewBox="0 0 ${W} ${H}">${bars}<line x1="${PAD_L}" y1="${PLOT_B}" x2="${W - PAD_R}" y2="${PLOT_B}" class="ic-base"/>${ticks}</svg>`;
  chartEl.querySelectorAll('.ic-bar-g[data-didx]').forEach((g) => {
    const dObj = daysChrono[Number(g.getAttribute('data-didx'))];
    g.addEventListener('mouseenter', (ev) => {
      showTip(
        ev,
        `<div class="ic-tip-t">${escapeHtml(dObj.date)}</div>
         <div><strong>${fmtMetricVal(metricVal(dObj))}</strong> · ${fmtNum(dObj.calls)} ${T('次', 'calls')}</div>
         <div class="ic-tip-s">${T('总', 'Total')} ${fmtShortTok(dObj.totalTokens)} · ${T('命中率', 'Cache')} ${fmtPct(dObj.cacheHitRate)} · ${fmtUsd(dObj.estCostUsd)}</div>`
      );
    });
    g.addEventListener('mousemove', (ev) => {
      const tip = $('ic-tooltip');
      if (tip && !tip.classList.contains('hidden')) showTip(ev, tip.innerHTML);
    });
    g.addEventListener('mouseleave', hideTip);
  });
}

function render() {
  const stats = state.stats;
  if (!stats) return;
  for (const m of stats.byModel || []) colorForModel(m.model);

  // Sync static labels to active locale
  const rangeLabels = { today: T('今日', 'Today'), '7d': T('7天', '7d'), '30d': T('30天', '30d') };
  document.querySelectorAll('#ic-ranges .ic-pill').forEach((b) => {
    if (rangeLabels[b.dataset.range]) b.textContent = rangeLabels[b.dataset.range];
  });
  const kpiLabels = document.querySelectorAll('.ic-kpi-l');
  if (kpiLabels[0]) kpiLabels[0].textContent = T('未缓存输入', 'Uncached Input');
  if (kpiLabels[1]) kpiLabels[1].textContent = T('缓存读取 (命中率)', 'Cache Read (Hit%)');
  if (kpiLabels[2]) kpiLabels[2].textContent = T('模型输出 · 调用', 'Output · Calls');
  const footSpans = document.querySelectorAll('.ic-foot span');
  if (footSpans[1]) {
    footSpans[1].textContent = T(
      '左侧栏 Plugins → Token Tracker 看完整看板',
      'Sidebar Plugins → Token Tracker for full dashboard'
    );
  }

  const t = stats.totals || {};
  const scopeLabel = state.date
    ? state.date
    : state.range === 'today'
      ? `${T('今日', 'Today')} · ${stats.today}`
      : state.range === '7d'
        ? T('近 7 天', 'Last 7d')
        : state.range === '30d'
          ? T('近 30 天', 'Last 30d')
          : T('全部历史', 'All Time');

  $('ic-scope-badge').textContent = state.model ? `${scopeLabel} · ${state.model}` : scopeLabel;

  $('ic-hero-val').textContent = fmtShortTok(t.totalTokens);
  $('ic-hero-sub').textContent = `≈ ${fmtUsd(t.estCostUsd)}`;

  const savEl = $('ic-savings');
  if ((t.savedByCacheUsd || 0) >= 1) {
    savEl.textContent = T(`缓存省 ~${fmtUsd(t.savedByCacheUsd)}`, `Saved ~${fmtUsd(t.savedByCacheUsd)}`);
    savEl.classList.remove('hidden');
  } else {
    savEl.classList.add('hidden');
  }

  $('ic-m-input').textContent = fmtShortTok(t.inputTokens);
  $('ic-m-cache').textContent = `${fmtShortTok(t.cacheReadTokens)} (${fmtPct(t.cacheHitRate)})`;
  $('ic-m-output').textContent = `${fmtShortTok(t.outputTokens)} · ${fmtNum(t.calls)}${T(' 次', ' calls')}`;

  renderMiniChart(stats);

  // Model spectrum & top 5 models
  const models = [...(stats.byModel || [])].sort((a, b) => metricVal(b) - metricVal(a));
  const grand = metricVal(t) || 1e-9;
  const specEl = $('ic-spectrum');
  const listEl = $('ic-models');

  if (models.length === 0) {
    specEl.classList.add('hidden');
    listEl.innerHTML = `<div class="ic-empty">${T('暂无模型消耗记录', 'No model usage recorded')}</div>`;
  } else {
    specEl.classList.remove('hidden');
    specEl.innerHTML = models
      .filter((m) => metricVal(m) > 0)
      .map((m) => {
        const pct = ((metricVal(m) / grand) * 100).toFixed(2);
        return `<div class="ic-seg" style="width:${pct}%;background:${colorForModel(m.model)}" title="${escapeHtml(m.displayName)}: ${pct}%"></div>`;
      })
      .join('');

    const top = models.slice(0, 5);
    const restCount = models.length - top.length;
    const rowsHtml = top
      .map((m) => {
        const v = metricVal(m);
        const share = fmtPct(v / grand);
        const subMeta = `~${fmtUsd(m.estCostUsd)} · ${T('缓存', 'Hit')} ${fmtPct(m.cacheHitRate)}`;
        return `
          <div class="ic-mrow">
            <div class="ic-mleft">
              <span class="ic-dot" style="background:${colorForModel(m.model)}"></span>
              <span class="ic-mname" title="${escapeHtml(m.model)}">${escapeHtml(m.displayName)}</span>
            </div>
            <div class="ic-mright">
              <span class="ic-mmeta">${subMeta}</span>
              <strong class="ic-mval">${fmtMetricVal(v)}</strong>
              <span class="ic-mshare">${share}</span>
            </div>
          </div>
        `;
      })
      .join('');
    const moreHtml =
      restCount > 0
        ? `<div class="ic-more">${T(`其余 ${restCount} 个模型请在完整看板查看`, `+${restCount} more models in full dashboard`)}</div>`
        : '';
    listEl.innerHTML = rowsHtml + moreHtml;
  }

  $('ic-foot-left').textContent =
    `${stats.timezone || ''} · ${fmtNum(t.conversations)} ${T('个活跃会话', 'sessions')}`;
}

function syncActivePills() {
  document.querySelectorAll('#ic-ranges .ic-pill').forEach((b) => {
    b.classList.toggle('active', !state.date && b.dataset.range === state.range);
  });
}

const app = new App({ name: 'Token Tracker Card', version: '1.9.1' }, {});

app.onhostcontextchanged = (ctx) => applyHostCtx(ctx);

app.ontoolinput = ({ arguments: args }) => {
  if (!args) return;
  if (args.range) state.range = args.range;
  if (args.date) state.date = args.date;
  if (args.model) state.model = args.model;
  syncActivePills();
};

app.ontoolresult = (result) => {
  const sc = result?.structuredContent;
  if (sc && sc.totals) {
    state.stats = sc;
    if (sc.filter?.date) state.date = sc.filter.date;
    else if (sc.filter?.days === 1) state.range = 'today';
    else if (sc.filter?.days === 7) state.range = '7d';
    else if (sc.filter?.days === 30) state.range = '30d';
    else if (sc.filter?.days === null) state.range = 'all';
    if (sc.filter?.model) state.model = sc.filter.model;
    syncActivePills();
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
    console.error('[Token Tracker Card] connect failed:', err);
    return false;
  });

async function reloadRange(range) {
  if (state.loading) return;
  state.loading = true;
  state.range = range;
  state.date = null;
  syncActivePills();
  const badge = $('ic-scope-badge');
  if (badge) badge.textContent = T('同步中…', 'Syncing…');
  try {
    const ok = await connectPromise;
    if (!ok) return;
    const args = { range, lightweight: true };
    if (state.model) args.model = state.model;
    const res = await app.callServerTool({ name: 'get_token_stats', arguments: args });
    if (!res?.isError && res?.structuredContent?.totals) {
      state.stats = res.structuredContent;
      render();
    }
  } finally {
    state.loading = false;
  }
}

document.querySelectorAll('#ic-ranges .ic-pill').forEach((btn) => {
  btn.addEventListener('click', () => reloadRange(btn.dataset.range));
});
