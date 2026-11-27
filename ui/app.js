(() => {
  const PALETTE = [
    '#2563eb', // cobalt blue
    '#10b981', // emerald
    '#8b5cf6', // violet
    '#f59e0b', // amber
    '#ec4899', // rose
    '#06b6d4', // cyan
    '#f97316', // orange
    '#6366f1', // indigo
    '#14b8a6', // teal
    '#84cc16', // lime
  ];

  const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const RANGE_LABELS = {
    today: '今日',
    '7d': '近 7 天',
    '30d': '近 30 天',
    all: '全部历史',
  };

  const state = {
    range: 'today',
    activityMode: 'daily', // 'daily' | 'weekly' | 'cumulative'
    sessionMode: 'tree', // 'tree' | 'flat'
    searchQuery: '',
    searchDebounce: null,
    expandedTrees: new Set(),
    tab: 'overview',
    selectedDate: null,
    selectedModel: null,
    selectedWorkspace: null,
    selectedWorkspaceLabel: null,
    etag: null,
    stats: null,
    fallbackCalendar: null,
    fallbackCalendarKey: null,
    modelColors: new Map(),
    workspaceColors: new Map(),
    pollTimer: null,
  };

  const $ = (id) => document.getElementById(id);

  function syncThemeMode() {
    if (window.__TOKEN_TRACKER_MCP__?.isMcpApp) return;
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
    if (!bg) return;
    const probe = document.createElement('div');
    probe.style.color = bg;
    document.body.appendChild(probe);
    const rgb = getComputedStyle(probe).color;
    probe.remove();
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(rgb);
    if (!m) return;
    const lum = (0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3]) / 255;
    document.documentElement.setAttribute('data-theme', lum < 0.5 ? 'dark' : 'light');
  }

  window.addEventListener('message', (e) => {
    if (e.data?.type === 'theme-change') {
      requestAnimationFrame(syncThemeMode);
    }
  });
  setTimeout(syncThemeMode, 40);

  function colorForModel(modelId) {
    if (!state.modelColors.has(modelId)) {
      const idx = state.modelColors.size % PALETTE.length;
      state.modelColors.set(modelId, PALETTE[idx]);
    }
    return state.modelColors.get(modelId);
  }

  function colorForWorkspace(wsKey) {
    if (!state.workspaceColors.has(wsKey)) {
      const idx = state.workspaceColors.size % PALETTE.length;
      state.workspaceColors.set(wsKey, PALETTE[idx]);
    }
    return state.workspaceColors.get(wsKey);
  }

  // Read pricing from backend single source of truth (stats.pricing.models, keyed by model family)
  function getModelPricing(modelId) {
    const catalog = state.stats?.pricing?.models;
    if (catalog && modelId) {
      const id = String(modelId).toLowerCase();
      if (catalog[id]) return catalog[id];
      for (const [k, v] of Object.entries(catalog)) {
        if (id.includes(k)) return v;
      }
    }
    return { input: 2.0, cacheRead: 0.1, output: 10.0 };
  }

  function computeObjCost(obj, modelsFallback) {
    if (!obj) return { cost: 0, totalCost: 0, freshCost: 0, saved: 0 };
    if (typeof obj.estCostUsd === 'number' && typeof obj.freshCostUsd === 'number') {
      return {
        cost: obj.estCostUsd,
        totalCost: obj.estCostUsd,
        freshCost: obj.freshCostUsd,
        saved: typeof obj.savedByCacheUsd === 'number' ? obj.savedByCacheUsd : 0,
      };
    }
    const list = Array.isArray(obj.models) && obj.models.length > 0 ? obj.models : modelsFallback;
    if (Array.isArray(list) && list.length > 0) {
      let totalCost = 0;
      let freshCost = 0;
      let saved = 0;
      for (const m of list) {
        if (typeof m.estCostUsd === 'number' && typeof m.freshCostUsd === 'number') {
          totalCost += m.estCostUsd;
          freshCost += m.freshCostUsd;
          saved += typeof m.savedByCacheUsd === 'number' ? m.savedByCacheUsd : 0;
        } else {
          const p = getModelPricing(m.model || '');
          const inp = m.inputTokens || 0;
          const cache = m.cacheReadTokens || 0;
          const out = m.outputTokens || 0;
          const fc = (inp * p.input + out * p.output) / 1_000_000;
          const cc = (cache * p.cacheRead) / 1_000_000;
          freshCost += fc;
          totalCost += fc + cc;
          saved += (cache * Math.max(0, p.input - p.cacheRead)) / 1_000_000;
        }
      }
      const resolvedTotal = typeof obj.estCostUsd === 'number' ? obj.estCostUsd : totalCost;
      const resolvedSaved = typeof obj.savedByCacheUsd === 'number' ? obj.savedByCacheUsd : saved;
      return { cost: resolvedTotal, totalCost: resolvedTotal, freshCost, saved: resolvedSaved };
    }
    const p = getModelPricing(obj.model || '');
    const inp = obj.inputTokens || 0;
    const cache = obj.cacheReadTokens || 0;
    const out = obj.outputTokens || 0;
    const freshCost = (inp * p.input + out * p.output) / 1_000_000;
    const cacheCost = (cache * p.cacheRead) / 1_000_000;
    const resolvedTotal = typeof obj.estCostUsd === 'number' ? obj.estCostUsd : freshCost + cacheCost;
    const resolvedSaved =
      typeof obj.savedByCacheUsd === 'number'
        ? obj.savedByCacheUsd
        : (cache * Math.max(0, p.input - p.cacheRead)) / 1_000_000;
    return {
      cost: resolvedTotal,
      totalCost: resolvedTotal,
      freshCost,
      saved: resolvedSaved,
    };
  }

  function activeCostOf(obj, modelsFallback) {
    return computeObjCost(obj, modelsFallback).totalCost;
  }

  function hydrateStatsFallback(data) {
    if (!data) return data;
    // Hydrate costs on models, days, totals if backend predates estCostUsd
    if (typeof data.totals?.estCostUsd !== 'number') {
      let totalCost = 0;
      let totalSaved = 0;
      for (const m of data.byModel || []) {
        const c = computeObjCost(m);
        m.estCostUsd = c.cost;
        m.savedByCacheUsd = c.saved;
        totalCost += c.cost;
        totalSaved += c.saved;
      }
      if (data.totals) {
        data.totals.estCostUsd = totalCost;
        data.totals.savedByCacheUsd = totalSaved;
      }
      for (const d of data.byDay || []) {
        const c = computeObjCost(d);
        d.estCostUsd = c.cost;
        d.savedByCacheUsd = c.saved;
      }
      for (const h of data.hourly || []) {
        const c = computeObjCost(h);
        h.estCostUsd = c.cost;
      }
      for (const s of data.topConversations || []) {
        const c = computeObjCost(s);
        s.estCostUsd = c.cost;
      }
    }

    // Hydrate fallback conversation trees if backend predates topConversationTrees
    if (!Array.isArray(data.topConversationTrees) && Array.isArray(data.topConversations)) {
      const convs = data.topConversations;
      const byId = new Map(convs.map((c) => [c.conversationId, c]));
      const groups = new Map();
      for (const c of convs) {
        const rootId = c.isSubagent && c.parentConversationId ? c.parentConversationId : c.conversationId;
        if (!groups.has(rootId)) {
          const rootConv = byId.get(rootId);
          groups.set(rootId, {
            conversationId: rootId,
            title: rootConv?.title || (c.isSubagent ? `主任务 (${rootId.slice(0, 8)})` : c.title),
            workspaceName: rootConv?.workspaceName || '',
            lastDate: c.lastDate,
            totalTokens: 0,
            freshTokens: 0,
            inputTokens: 0,
            cacheReadTokens: 0,
            outputTokens: 0,
            estCostUsd: 0,
            calls: 0,
            self: rootConv || { totalTokens: 0, freshTokens: 0, estCostUsd: 0, calls: 0 },
            subagents: [],
            models: rootConv?.models || c.models || [],
          });
        }
        const g = groups.get(rootId);
        g.totalTokens += c.totalTokens || 0;
        g.freshTokens += c.freshTokens || 0;
        g.inputTokens += c.inputTokens || 0;
        g.cacheReadTokens += c.cacheReadTokens || 0;
        g.outputTokens += c.outputTokens || 0;
        g.estCostUsd += computeObjCost(c).cost;
        g.calls += c.calls || 0;
        if (c.lastDate > g.lastDate) g.lastDate = c.lastDate;
        if (c.conversationId !== rootId) {
          g.subagents.push(c);
        }
      }
      data.topConversationTrees = [...groups.values()].map((g) => {
        const pt = g.inputTokens + g.cacheReadTokens;
        g.cacheHitRate = pt > 0 ? g.cacheReadTokens / pt : 0;
        g.subagentCount = g.subagents.length;
        return g;
      });
    }
    return data;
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
    if (v >= 1) return `$${v.toFixed(2)}`;
    if (v >= 0.01) return `$${v.toFixed(2)}`;
    return `<$0.01`;
  }

  function fmtMetric(obj) {
    return fmtShortTok(metricVal(obj));
  }

  function fmtPct(r) {
    return `${((r || 0) * 100).toFixed(1)}%`;
  }

  function metricVal(obj) {
    if (!obj) return 0;
    return obj.totalTokens || 0;
  }

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function parseLocalDate(dateKey) {
    const [y, m, d] = dateKey.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function formatDateKey(dt) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function addDays(dt, delta) {
    return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + delta);
  }

  function weekdayLabel(dateKey) {
    return WEEKDAY_CN[parseLocalDate(dateKey).getDay()] || '';
  }

  function fmtCnShortDate(dateKey, todayKey) {
    if (!dateKey) return '';
    const [, m, d] = dateKey.split('-');
    const base = `${Number(m)}月${Number(d)}日`;
    if (todayKey && dateKey === todayKey) return `${base}（今日）`;
    return `${base}（${weekdayLabel(dateKey)}）`;
  }

  function buildApiUrl(path, includeEtag = true) {
    const params = new URLSearchParams();
    params.set('range', state.range);
    if (state.selectedDate) params.set('date', state.selectedDate);
    if (state.selectedModel) params.set('model', state.selectedModel);
    if (state.selectedWorkspace) params.set('workspace', state.selectedWorkspace);
    if (state.searchQuery) params.set('search', state.searchQuery);
    if (includeEtag && state.etag) params.set('etag', state.etag);
    return `${path}?${params.toString()}`;
  }

  async function ensureFallbackCalendar(fetcher, todayKey) {
    const cacheKey = `${todayKey}:${state.selectedModel || ''}:${state.stats?.scannedFiles || 0}:${state.stats?.totals?.totalTokens || 0}`;
    if (state.fallbackCalendar && state.fallbackCalendarKey === cacheKey) return;
    try {
      const params = new URLSearchParams({ range: 'all' });
      if (state.selectedModel) params.set('model', state.selectedModel);
      const res = await fetcher(`/api/stats?${params.toString()}`, { method: 'GET' });
      if (!res.ok) return;
      const allData = await res.json();
      if (Array.isArray(allData.byDay)) {
        for (const d of allData.byDay) {
          const c = computeObjCost(d);
          d.estCostUsd = c.cost;
          d.savedByCacheUsd = c.saved;
        }
        state.fallbackCalendar = allData.byDay;
        state.fallbackCalendarKey = cacheKey;
      }
    } catch {}
  }

  let statsFetchInFlight = false;

  async function fetchStats({ force = false } = {}) {
    if (!force && statsFetchInFlight) return;
    if (force) state.etag = null;
    statsFetchInFlight = true;
    try {
      const fetcher = window.sidecar?.fetch || fetch;
      const res = await fetcher(buildApiUrl('/api/stats', !force), { method: 'GET' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = await res.json();
      if (raw.unchanged) return;
      const data = hydrateStatsFallback(raw);
      state.etag = data.etag;
      state.stats = data;
      for (const m of data.byModel || []) colorForModel(m.model);
      for (const w of data.byWorkspace || []) colorForWorkspace(w.key);
      if (!Array.isArray(data.activityCalendar)) {
        await ensureFallbackCalendar(fetcher, data.today);
      }
      render();
      $('live-text').textContent = 'Live';
    } catch (err) {
      $('live-text').textContent = '同步中';
      console.error('Failed to fetch token stats:', err);
    } finally {
      statsFetchInFlight = false;
    }
  }

  function getCalendarDaysList(stats) {
    if (Array.isArray(stats.activityCalendar)) return stats.activityCalendar;
    if (Array.isArray(state.fallbackCalendar)) return state.fallbackCalendar;
    return stats.byDay || [];
  }

  function computeThresholds(positiveVals) {
    if (positiveVals.length === 0) return [0, 0, 0];
    const sorted = [...positiveVals].sort((a, b) => a - b);
    const max = sorted[sorted.length - 1];
    if (sorted.length < 4) {
      return [max * 0.22, max * 0.5, max * 0.78];
    }
    const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))];
    let t1 = pick(0.25);
    let t2 = pick(0.52);
    let t3 = pick(0.78);
    if (t2 <= t1) t2 = t1 + (max - t1) * 0.35;
    if (t3 <= t2) t3 = t2 + (max - t2) * 0.5;
    return [t1, t2, t3];
  }

  function intensityLevel(val, thresholds) {
    if (!val || val <= 0) return 0;
    const [t1, t2, t3] = thresholds;
    if (val <= t1) return 1;
    if (val <= t2) return 2;
    if (val <= t3) return 3;
    return 4;
  }

  function fmtScalarVal(val) {
    return fmtShortTok(val);
  }

  // -------------------------------------------------------------------------
  // 1. Codex-style Standalone Token Activity (30-Day Ribbon)
  // -------------------------------------------------------------------------
  function renderActivityHeatmap(stats) {
    const body = $('activity-body');
    const subEl = $('activity-sub');
    if (!body) return;

    const DAYS_WINDOW = 30;
    const todayKey = stats.today;
    const todayDate = parseLocalDate(todayKey);
    const windowStartDate = addDays(todayDate, -(DAYS_WINDOW - 1));
    const windowStartKey = formatDateKey(windowStartDate);

    const rawDays = getCalendarDaysList(stats);
    const dayMap = new Map();
    for (const d of rawDays) {
      if (d.date >= windowStartKey && d.date <= todayKey) {
        dayMap.set(d.date, d);
        for (const m of d.models || []) colorForModel(m.model);
      }
    }

    const allDays = [];
    for (let i = 0; i < DAYS_WINDOW; i++) {
      const dt = addDays(windowStartDate, i);
      const key = formatDateKey(dt);
      allDays.push({ idx: i, date: key, dt, stat: dayMap.get(key) || null });
    }

    const activeDays = allDays.filter((c) => metricVal(c.stat) > 0);
    const monthSum = allDays.reduce((acc, c) => acc + metricVal(c.stat), 0);
    subEl.textContent = `近 30 天 · ${fmtScalarVal(monthSum)}`;

    if (state.activityMode === 'daily') {
      const COLS = 15;
      const ROWS = 2;
      const R = 8.2;
      const STEP_X = 28.6;
      const STEP_Y = 23;
      const START_X = 14;
      const START_Y = 12;
      const SVG_W = Math.ceil(START_X * 2 + (COLS - 1) * STEP_X);
      const LABEL_Y = START_Y + (ROWS - 1) * STEP_Y + 24;
      const SVG_H = LABEL_Y + 4;

      const thresholds = computeThresholds(activeDays.map((c) => metricVal(c.stat)));

      const circles = [];
      for (let i = 0; i < DAYS_WINDOW; i++) {
        const col = Math.floor(i / ROWS);
        const row = i % ROWS;
        const cell = allDays[i];
        const cx = (START_X + col * STEP_X).toFixed(1);
        const cy = (START_Y + row * STEP_Y).toFixed(1);
        const v = metricVal(cell.stat);
        const lvl = intensityLevel(v, thresholds);
        const selCls = state.selectedDate === cell.date ? ' selected' : '';
        circles.push(
          `<circle class="hm-dot-cell hm-lv-${lvl}${selCls}" cx="${cx}" cy="${cy}" r="${R}" data-hm-date="${cell.date}" tabindex="0" role="button" aria-label="${cell.date}: ${fmtScalarVal(v)}" />`
        );
      }

      const tickCols = [0, 3, 7, 11, 14];
      const axisLabels = tickCols
        .map((col, idx) => {
          const dayCell = allDays[idx === tickCols.length - 1 ? DAYS_WINDOW - 1 : col * ROWS];
          const x = (START_X + col * STEP_X).toFixed(1);
          const anchor = idx === 0 ? 'start' : idx === tickCols.length - 1 ? 'end' : 'middle';
          const text = dayCell.date.slice(5).replace('-', '月') + '日';
          return `<text x="${x}" y="${LABEL_Y}" text-anchor="${anchor}" class="hm-axis-label">${escapeHtml(text)}</text>`;
        })
        .join('');

      let peakDay = null;
      for (const c of activeDays) {
        if (!peakDay || metricVal(c.stat) > metricVal(peakDay.stat)) peakDay = c;
      }
      const captionText = peakDay
        ? `活跃 ${activeDays.length}/30 天 · 单日最高 ${fmtScalarVal(metricVal(peakDay.stat))}（${peakDay.date.slice(5).replace('-', '月')}日）`
        : '近 30 天暂无消耗记录';

      body.innerHTML = `
        <svg class="hm-svg" viewBox="0 0 ${SVG_W} ${SVG_H}" aria-label="最近 30 天每日 Token 热力图">
          ${circles.join('')}
          ${axisLabels}
        </svg>
        <div class="hm-bottom-row">
          <span class="hm-caption">${escapeHtml(captionText)}</span>
          <div class="hm-legend" aria-hidden="true">
            <span>少</span>
            <i class="hm-legend-dot hm-lv-0"></i>
            <i class="hm-legend-dot hm-lv-1"></i>
            <i class="hm-legend-dot hm-lv-2"></i>
            <i class="hm-legend-dot hm-lv-3"></i>
            <i class="hm-legend-dot hm-lv-4"></i>
            <span>多</span>
          </div>
        </div>
      `;

      body.querySelectorAll('.hm-dot-cell[data-hm-date]').forEach((dotEl) => {
        const dKey = dotEl.getAttribute('data-hm-date');
        const statObj = dayMap.get(dKey) || null;
        dotEl.addEventListener('mouseenter', (ev) =>
          showHeatmapDayTooltip(ev, dotEl, dKey, statObj, todayKey)
        );
        dotEl.addEventListener('mousemove', (ev) => positionHeatmapTooltip(ev, dotEl));
        dotEl.addEventListener('mouseleave', hideTooltip);
        dotEl.addEventListener('focus', (ev) =>
          showHeatmapDayTooltip(ev, dotEl, dKey, statObj, todayKey)
        );
        dotEl.addEventListener('blur', hideTooltip);
        dotEl.addEventListener('click', () => {
          state.selectedDate = state.selectedDate === dKey ? null : dKey;
          fetchStats({ force: true });
        });
      });
      return;
    }

    const SVG_W = 440;
    const SVG_H = 104;
    const PAD_X = 8;

    if (state.activityMode === 'weekly') {
      const firstWeekSunday = addDays(windowStartDate, -windowStartDate.getDay());
      const currentWeekSunday = addDays(todayDate, -todayDate.getDay());
      const numWeeks = Math.round((currentWeekSunday - firstWeekSunday) / (7 * 86400000)) + 1;
      const weekBuckets = [];
      for (let w = 0; w < numWeeks; w++) {
        const valid = [];
        for (let r = 0; r < 7; r++) {
          const k = formatDateKey(addDays(firstWeekSunday, w * 7 + r));
          if (k >= windowStartKey && k <= todayKey) {
            valid.push({ date: k, stat: dayMap.get(k) || null });
          }
        }
        if (valid.length === 0) continue;
        let totalTokens = 0;
        let freshTokens = 0;
        let estCostUsd = 0;
        let calls = 0;
        let actCount = 0;
        for (const c of valid) {
          if (c.stat) {
            totalTokens += c.stat.totalTokens || 0;
            freshTokens += c.stat.freshTokens || 0;
            estCostUsd += computeObjCost(c.stat).cost;
            calls += c.stat.calls || 0;
            if (metricVal(c.stat) > 0) actCount += 1;
          }
        }
        weekBuckets.push({
          idx: weekBuckets.length,
          start: valid[0].date,
          end: valid[valid.length - 1].date,
          totalTokens,
          freshTokens,
          estCostUsd,
          calls,
          activeDays: actCount,
        });
      }

      const maxWeekVal = Math.max(...weekBuckets.map(metricVal), 1);
      const trackTop = 6;
      const trackH = 72;
      const colSpan = (SVG_W - PAD_X * 2) / Math.max(weekBuckets.length, 1);
      const barW = Math.min(36, colSpan * 0.5);

      const barsSvg = weekBuckets
        .map((wb, i) => {
          const cx = PAD_X + colSpan * (i + 0.5);
          const x = cx - barW / 2;
          const v = metricVal(wb);
          const barH = v > 0 ? Math.max(4, (v / maxWeekVal) * trackH) : 0;
          const barY = trackTop + trackH - barH;
          const label = `${wb.start.slice(5).replace('-', '/')}~${wb.end.slice(8)}`;
          return `
            <g class="wk-group" data-wk="${wb.idx}">
              <rect class="wk-svg-track hm-lv-0" x="${x.toFixed(1)}" y="${trackTop}" width="${barW.toFixed(1)}" height="${trackH}" rx="6" ry="6" />
              ${barH > 0 ? `<rect class="wk-svg-bar" x="${x.toFixed(1)}" y="${barY.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="6" ry="6" />` : ''}
              <text x="${cx.toFixed(1)}" y="96" text-anchor="middle" class="hm-axis-label">${escapeHtml(label)}</text>
              <rect class="wk-hit" x="${(PAD_X + colSpan * i).toFixed(1)}" y="2" width="${colSpan.toFixed(1)}" height="${trackH + 18}" fill="transparent" />
            </g>
          `;
        })
        .join('');

      body.innerHTML = `
        <svg class="hm-svg" viewBox="0 0 ${SVG_W} ${SVG_H}" aria-label="近 30 天按周趋势">
          ${barsSvg}
        </svg>
        <div class="hm-bottom-row">
          <span class="hm-caption">近 30 天按周对比（悬停查看单周汇总）</span>
        </div>
      `;

      body.querySelectorAll('.wk-group[data-wk]').forEach((el) => {
        const wb = weekBuckets[Number(el.getAttribute('data-wk'))];
        el.addEventListener('mouseenter', (ev) => showWeekTooltip(ev, el, wb));
        el.addEventListener('mousemove', (ev) => positionHeatmapTooltip(ev, el));
        el.addEventListener('mouseleave', hideTooltip);
      });
      return;
    }

    // Cumulative 30-day curve
    let runningTotal = 0;
    let runningFresh = 0;
    let runningCost = 0;
    const points = allDays.map((c, i) => {
      runningTotal += c.stat?.totalTokens || 0;
      runningFresh += c.stat?.freshTokens || 0;
      runningCost += computeObjCost(c.stat).cost;
      return {
        idx: i,
        date: c.date,
        dayStat: c.stat,
        cumTotal: runningTotal,
        cumFresh: runningFresh,
        cumCost: runningCost,
        val: runningTotal,
      };
    });

    const maxCum = Math.max(points[points.length - 1]?.val || 0, 1e-9);
    const plotLeft = PAD_X;
    const plotRight = SVG_W - PAD_X;
    const plotW = plotRight - plotLeft;
    const plotTop = 6;
    const plotBottom = 78;
    const plotH = plotBottom - plotTop;
    const n = Math.max(points.length - 1, 1);

    const coords = points.map((p, i) => ({
      x: plotLeft + (i / n) * plotW,
      y: plotBottom - (p.val / maxCum) * plotH,
    }));

    const linePath = coords
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
      .join(' ');
    const areaPath = `${linePath} L${plotRight.toFixed(1)},${plotBottom} L${plotLeft.toFixed(1)},${plotBottom} Z`;

    const tickIndices = [0, 7, 14, 21, points.length - 1];
    const cumTicksSvg = tickIndices
      .map((idx, pos) => {
        const anchor = pos === 0 ? 'start' : pos === tickIndices.length - 1 ? 'end' : 'middle';
        const text = points[idx].date.slice(5).replace('-', '月') + '日';
        return `<text x="${coords[idx].x.toFixed(1)}" y="96" text-anchor="${anchor}" class="hm-axis-label">${escapeHtml(text)}</text>`;
      })
      .join('');

    body.innerHTML = `
      <svg class="hm-svg" id="cum-svg" viewBox="0 0 ${SVG_W} ${SVG_H}" aria-label="近 30 天累计曲线">
        <defs>
          <linearGradient id="cum-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#1d7dfa" stop-opacity="0.28" />
            <stop offset="100%" stop-color="#1d7dfa" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        <path d="${areaPath}" fill="url(#cum-grad)" />
        <path d="${linePath}" fill="none" stroke="#1d7dfa" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
        <line id="cum-vline" x1="0" y1="${plotTop}" x2="0" y2="${plotBottom}" stroke="var(--tt-primary)" stroke-width="1.2" stroke-dasharray="3 2" visibility="hidden" />
        <circle id="cum-dot" cx="0" cy="0" r="3.8" fill="#1d7dfa" stroke="var(--tt-card)" stroke-width="1.6" visibility="hidden" />
        ${cumTicksSvg}
        <rect class="cum-hit" id="cum-hit" x="${plotLeft}" y="${plotTop - 4}" width="${plotW}" height="${plotH + 8}" fill="transparent" />
      </svg>
      <div class="hm-bottom-row">
        <span class="hm-caption">近 30 天累计增长曲线（移动鼠标查看每日累计与增量）</span>
      </div>
    `;

    const cumHit = $('cum-hit');
    const cumVline = $('cum-vline');
    const cumDot = $('cum-dot');
    if (cumHit && points.length > 0) {
      cumHit.addEventListener('mousemove', (ev) => {
        const rect = cumHit.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(rect.width, 1)));
        const idx = Math.round(ratio * (points.length - 1));
        const pt = points[idx];
        const c = coords[idx];
        cumVline.setAttribute('x1', c.x.toFixed(1));
        cumVline.setAttribute('x2', c.x.toFixed(1));
        cumVline.setAttribute('visibility', 'visible');
        cumDot.setAttribute('cx', c.x.toFixed(1));
        cumDot.setAttribute('cy', c.y.toFixed(1));
        cumDot.setAttribute('visibility', 'visible');
        showCumulativeTooltip(ev, pt);
      });
      cumHit.addEventListener('mouseleave', () => {
        cumVline.setAttribute('visibility', 'hidden');
        cumDot.setAttribute('visibility', 'hidden');
        hideTooltip();
      });
    }
  }

  // -------------------------------------------------------------------------
  // Tooltips
  // -------------------------------------------------------------------------
  function showHeatmapDayTooltip(ev, anchorEl, dateKey, dayStat, todayKey) {
    const tip = $('tooltip');
    const wk = weekdayLabel(dateKey);
    const todayTag = dateKey === todayKey ? ' · 今日' : '';

    if (!dayStat || (dayStat.totalTokens || 0) === 0) {
      tip.innerHTML = `
        <div class="tooltip-title">${escapeHtml(dateKey)}（${wk}）${todayTag}</div>
        <div class="tooltip-empty">当日消耗：<strong>0 Token</strong></div>
      `;
      tip.classList.remove('hidden');
      positionHeatmapTooltip(ev, anchorEl);
      return;
    }

    const { cost, saved } = computeObjCost(dayStat);
    const primaryStr = fmtMetric(dayStat);
    const primaryLabel = '总 Token';

    const topModelsHtml = (dayStat.models || [])
      .slice(0, 4)
      .map(
        (m) => `
          <div class="tooltip-row">
            <span style="display:inline-flex;align-items:center;gap:5px;min-width:0"><span class="swatch" style="background:${colorForModel(m.model)}"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(m.displayName)}</span></span>
            <strong>${fmtMetric(m)}</strong>
          </div>`
      )
      .join('');

    const actionHint = state.selectedDate === dateKey ? '点击取消该日筛选' : '点击查看该日每小时消耗';

    tip.innerHTML = `
      <div class="tooltip-title">${escapeHtml(dateKey)}（${wk}）${todayTag}</div>
      <div class="tooltip-hero">
        <span class="tooltip-hero-num">${primaryStr}</span>
        <span class="tooltip-hero-sub">${primaryLabel}</span>
      </div>
      <div class="tooltip-kv">
        <div class="tooltip-row"><span>总 Token / 新增</span><strong>${fmtShortTok(dayStat.totalTokens)} / ${fmtShortTok(dayStat.freshTokens)}</strong></div>
        <div class="tooltip-row"><span>等效 API 价值</span><strong>${fmtUsd(cost)}${saved > 0.5 ? `（省 ${fmtUsd(saved)}）` : ''}</strong></div>
        <div class="tooltip-row"><span>缓存命中率</span><span>${fmtPct(dayStat.cacheHitRate)} · ${fmtNum(dayStat.calls)} 次调用</span></div>
      </div>
      ${topModelsHtml ? `<div class="tooltip-models">${topModelsHtml}</div>` : ''}
      <div class="tooltip-foot">${actionHint}</div>
    `;
    tip.classList.remove('hidden');
    positionHeatmapTooltip(ev, anchorEl);
  }

  function showWeekTooltip(ev, anchorEl, wb) {
    const tip = $('tooltip');
    tip.innerHTML = `
      <div class="tooltip-title">${escapeHtml(wb.start)} ~ ${escapeHtml(wb.end)}</div>
      <div class="tooltip-hero">
        <span class="tooltip-hero-num">${fmtScalarVal(metricVal(wb))}</span>
        <span class="tooltip-hero-sub">周总 Token</span>
      </div>
      <div class="tooltip-kv">
        <div class="tooltip-row"><span>总 Token / 新增</span><span>${fmtShortTok(wb.totalTokens)} / ${fmtShortTok(wb.freshTokens)}</span></div>
        <div class="tooltip-row"><span>等效 API 价值</span><span>${fmtUsd(wb.estCostUsd)}</span></div>
        <div class="tooltip-row"><span>活跃天数 / 调用</span><span>${wb.activeDays} 天 · ${fmtNum(wb.calls)} 次</span></div>
      </div>
    `;
    tip.classList.remove('hidden');
    positionHeatmapTooltip(ev, anchorEl);
  }

  function showCumulativeTooltip(ev, pt) {
    const tip = $('tooltip');
    tip.innerHTML = `
      <div class="tooltip-title">截至 ${escapeHtml(pt.date)}（${weekdayLabel(pt.date)}）</div>
      <div class="tooltip-hero">
        <span class="tooltip-hero-num">${fmtScalarVal(pt.val)}</span>
        <span class="tooltip-hero-sub">累计总 Token</span>
      </div>
      <div class="tooltip-kv">
        <div class="tooltip-row"><span>当日增量</span><strong>${fmtScalarVal(metricVal(pt.dayStat))}</strong></div>
        <div class="tooltip-row"><span>累计总 Token</span><span>${fmtShortTok(pt.cumTotal)}</span></div>
        <div class="tooltip-row"><span>累计等效价值</span><span>${fmtUsd(pt.cumCost)}</span></div>
      </div>
    `;
    tip.classList.remove('hidden');
    positionTooltip(ev);
  }

  function positionHeatmapTooltip(ev, anchorEl) {
    const tip = $('tooltip');
    const tipRect = tip.getBoundingClientRect();
    const targetRect = anchorEl ? anchorEl.getBoundingClientRect() : null;
    if (!targetRect) {
      positionTooltip(ev);
      return;
    }
    let x = targetRect.left + targetRect.width / 2 - tipRect.width / 2;
    let y = targetRect.top - tipRect.height - 10;
    if (x < 8) x = 8;
    if (x + tipRect.width > window.innerWidth - 8) x = window.innerWidth - tipRect.width - 8;
    if (y < 8) y = targetRect.bottom + 10;
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
  }

  function positionTooltip(ev) {
    const tip = $('tooltip');
    const pad = 12;
    let x = ev.clientX + pad;
    let y = ev.clientY + pad;
    const rect = tip.getBoundingClientRect();
    if (x + rect.width > window.innerWidth - 8) x = ev.clientX - rect.width - pad;
    if (y + rect.height > window.innerHeight - 8) y = ev.clientY - rect.height - pad;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${Math.max(8, y)}px`;
  }

  function hideTooltip() {
    $('tooltip').classList.add('hidden');
  }

  // -------------------------------------------------------------------------
  // 2. Hero Summary, Savings Badge, Role Split & Active Filter Chips
  // -------------------------------------------------------------------------
  function renderActiveFilters() {
    const el = $('active-filters');
    const chips = [];
    if (state.selectedDate) {
      chips.push(
        `<span class="filter-chip">日期 ${escapeHtml(state.selectedDate)} <button type="button" data-clear="date" aria-label="清除日期筛选">×</button></span>`
      );
    }
    if (state.selectedModel) {
      chips.push(
        `<span class="filter-chip">模型 ${escapeHtml(state.selectedModel)} <button type="button" data-clear="model" aria-label="清除模型筛选">×</button></span>`
      );
    }
    if (state.selectedWorkspace) {
      chips.push(
        `<span class="filter-chip">项目 ${escapeHtml(state.selectedWorkspaceLabel || state.selectedWorkspace)} <button type="button" data-clear="workspace" aria-label="清除项目筛选">×</button></span>`
      );
    }
    if (chips.length === 0) {
      el.classList.add('hidden');
      el.innerHTML = '';
    } else {
      el.classList.remove('hidden');
      el.innerHTML = chips.join('');
      el.querySelectorAll('button[data-clear]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (btn.dataset.clear === 'date') state.selectedDate = null;
          if (btn.dataset.clear === 'model') state.selectedModel = null;
          if (btn.dataset.clear === 'workspace') {
            state.selectedWorkspace = null;
            state.selectedWorkspaceLabel = null;
          }
          fetchStats({ force: true });
        });
      });
    }
  }

  function renderHero(stats) {
    const t = stats.totals;
    const { totalCost, freshCost, saved } = computeObjCost(t, stats.byModel);
    const scopeName = state.selectedDate
      ? fmtCnShortDate(state.selectedDate, stats.today)
      : RANGE_LABELS[state.range] || '当前范围';

    const savingsEl = $('kpi-savings-pill');
    if (saved >= 1) {
      savingsEl.textContent = `缓存省 ~${fmtUsd(saved)}`;
      savingsEl.classList.remove('hidden');
    } else {
      savingsEl.classList.add('hidden');
    }

    // Rolling 5h burn-rate pill (Feature 1)
    const burnEl = $('burn-5h-pill');
    if (burnEl) {
      let b5Tokens = stats.rolling5h?.totalTokens;
      let b5Cost = stats.rolling5h ? computeObjCost(stats.rolling5h).cost : 0;
      if (typeof b5Tokens !== 'number' && state.range === 'today' && Array.isArray(stats.hourly)) {
        const curH = new Date().getHours();
        const minH = Math.max(0, curH - 4);
        b5Tokens = 0;
        b5Cost = 0;
        for (const h of stats.hourly) {
          if (h.hour >= minH && h.hour <= curH) {
            b5Tokens += h.totalTokens || 0;
            b5Cost += computeObjCost(h).cost;
          }
        }
      }
      if (typeof b5Tokens === 'number' && b5Tokens > 0) {
        burnEl.textContent = `近 5h ${fmtShortTok(b5Tokens)}（≈ ${fmtUsd(b5Cost)}）`;
        burnEl.classList.remove('hidden');
      } else {
        burnEl.classList.add('hidden');
      }
    }

    // Main vs Subagent role split pill (P0-1)
    const splitEl = $('role-split-pill');
    if (stats.roleSplit && metricVal(t) > 0) {
      const subV = metricVal(stats.roleSplit.subagent);
      const subPct = Math.round((subV / metricVal(t)) * 100);
      if (subPct > 0) {
        splitEl.textContent = `主对话 ${100 - subPct}% · Subagent ${subPct}%`;
        splitEl.classList.remove('hidden');
      } else {
        splitEl.classList.add('hidden');
      }
    } else {
      splitEl.classList.add('hidden');
    }

    const inlineCostEl = $('kpi-cost-inline');
    $('kpi-primary-label').textContent = `${scopeName} · 总 Token（含缓存）`;
    $('kpi-primary-value').textContent = fmtShortTok(t.totalTokens);
    if (inlineCostEl) inlineCostEl.textContent = `≈ ${fmtUsd(totalCost)}`;
    $('kpi-primary-sub').textContent = `不含缓存新增 ${fmtShortTok(t.freshTokens)} · ${fmtNum(t.conversations)} 个会话`;

    $('kpi-input-value').textContent = fmtShortTok(t.inputTokens);
    $('kpi-input-sub').textContent = `${fmtNum(t.inputTokens)}`;

    $('kpi-cache-value').textContent = fmtShortTok(t.cacheReadTokens);
    $('kpi-cache-sub').textContent = `命中率 ${fmtPct(t.cacheHitRate)}`;

    $('kpi-output-value').textContent = fmtShortTok(t.outputTokens);
    $('kpi-output-sub').textContent = `${fmtNum(t.calls)} 次调用`;

    renderQuotaBars(stats);
  }

  function renderQuotaBars(stats) {
    const el = $('quota-bars');
    if (!el) return;
    const q = stats.quota || {};
    const l5 = Number(q.limit5hUsd) || 0;
    const lw = Number(q.limitWeeklyUsd) || 0;
    const qBtn = $('btn-quota');
    if (qBtn) {
      qBtn.classList.toggle('has-override', l5 > 0 || lw > 0);
    }
    if (l5 <= 0 && lw <= 0) {
      el.classList.add('hidden');
      el.innerHTML = '';
      return;
    }

    const useGemini = q.pool !== 'all';
    const b5 = useGemini ? stats.rolling5hGemini || stats.rolling5h : stats.rolling5h;
    const b7 = useGemini ? stats.rolling7dGemini || stats.rolling7d : stats.rolling7d;
    const spent5 = b5?.estCostUsd || 0;
    const spent7 = b7?.estCostUsd || 0;
    const poolTag = useGemini ? 'Gemini' : '全模型';

    const buildBar = (label, spent, limit) => {
      if (limit <= 0) return '';
      const pct = Math.min(100, (spent / limit) * 100);
      const rawPct = (spent / limit) * 100;
      const cls = rawPct >= 90 ? ' danger' : rawPct >= 70 ? ' warn' : '';
      return `
        <div class="quota-bar-item">
          <div class="quota-bar-head">
            <span class="quota-bar-label">${escapeHtml(label)}</span>
            <span class="quota-bar-val">${fmtUsd(spent)} / ${fmtUsd(limit)} (${rawPct.toFixed(1)}%)</span>
          </div>
          <div class="quota-track">
            <div class="quota-fill${cls}" style="width:${Math.max(1.5, pct).toFixed(1)}%"></div>
          </div>
        </div>
      `;
    };

    const html = [
      buildBar(`5h 参考水位 (${poolTag})`, spent5, l5),
      buildBar(`近 7 天水位 (${poolTag})`, spent7, lw),
    ]
      .filter(Boolean)
      .join('');

    if (!html) {
      el.classList.add('hidden');
      el.innerHTML = '';
      return;
    }
    el.innerHTML = html;
    el.classList.remove('hidden');
  }

  // -------------------------------------------------------------------------
  // 3A. Overview: Trend Chart & Model Distribution
  // -------------------------------------------------------------------------
  function niceCeilVal(rawMax) {
    if (!rawMax || rawMax <= 0) return 1;
    const exp = Math.pow(10, Math.floor(Math.log10(rawMax)));
    const norm = rawMax / exp;
    let nice = 10;
    if (norm <= 1.2) nice = 1.2;
    else if (norm <= 1.5) nice = 1.5;
    else if (norm <= 2) nice = 2;
    else if (norm <= 2.5) nice = 2.5;
    else if (norm <= 3) nice = 3;
    else if (norm <= 4) nice = 4;
    else if (norm <= 5) nice = 5;
    else if (norm <= 6) nice = 6;
    else if (norm <= 8) nice = 8;
    return nice * exp;
  }

  function pickSparseIndices(len, maxTicks = 6) {
    if (len <= maxTicks) return Array.from({ length: len }, (_, i) => i);
    const set = new Set([0, len - 1]);
    const intervals = maxTicks - 1;
    for (let k = 1; k < intervals; k++) {
      set.add(Math.round((k / intervals) * (len - 1)));
    }
    return [...set].sort((a, b) => a - b);
  }

  function renderChart(stats) {
    const wrap = $('daily-chart');
    const hintEl = $('chart-hint');

    const SVG_W = 460;
    const SVG_H = 148;
    const LEFT_AXIS_W = 40;
    const PAD_RIGHT = 6;
    const PLOT_TOP = 10;
    const PLOT_BOTTOM = 122;
    const PLOT_H = PLOT_BOTTOM - PLOT_TOP;
    const PLOT_W = SVG_W - LEFT_AXIS_W - PAD_RIGHT;
    const LABEL_Y = 141;

    const isHourly = stats.byDay.length <= 1 && (state.range === 'today' || state.selectedDate);
    if (isHourly) {
      const targetDay = state.selectedDate || stats.today;
      $('chart-title').textContent = `${fmtCnShortDate(targetDay, stats.today)} 每小时消耗`;
      if (state.selectedDate) {
        hintEl.innerHTML =
          '<button type="button" class="link-btn" id="btn-back-daily">← 返回多日趋势</button>';
        $('btn-back-daily')?.addEventListener('click', () => {
          state.selectedDate = null;
          fetchStats({ force: true });
        });
      } else {
        hintEl.textContent = '24 小时分布（悬停查看单时明细）';
      }

      const hours = stats.hourly || [];
      const activeHours = hours.filter((h) => metricVal(h) > 0);
      if (activeHours.length === 0) {
        wrap.innerHTML = '<div class="empty-state">当日暂无调用记录</div>';
        return;
      }

      const rawMax = Math.max(...hours.map(metricVal), 1);
      const yMax = niceCeilVal(rawMax);
      const colStep = PLOT_W / 24;
      const barW = Math.min(12, colStep * 0.64);

      const barsSvg = hours
        .map((h, idx) => {
          const v = metricVal(h);
          const cx = LEFT_AXIS_W + colStep * (idx + 0.5);
          const bx = cx - barW / 2;
          const barH = v > 0 ? Math.max(2.5, (v / yMax) * PLOT_H) : 0;
          const by = PLOT_BOTTOM - barH;
          return `
            <g class="trend-col-group" data-hour="${h.hour}">
              <rect class="trend-hover-bg" x="${(LEFT_AXIS_W + colStep * idx).toFixed(1)}" y="${PLOT_TOP - 2}" width="${colStep.toFixed(1)}" height="${PLOT_H + 4}" rx="4" />
              ${barH > 0 ? `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="var(--tt-primary)" />` : ''}
            </g>
          `;
        })
        .join('');

      const hourTicks = [0, 6, 12, 18, 23];
      const xLabelsSvg = hourTicks
        .map((hr) => {
          const cx = LEFT_AXIS_W + colStep * (hr + 0.5);
          const anchor = hr === 0 ? 'start' : hr === 23 ? 'end' : 'middle';
          return `<text x="${cx.toFixed(1)}" y="${LABEL_Y}" text-anchor="${anchor}" class="trend-axis-text">${String(hr).padStart(2, '0')}:00</text>`;
        })
        .join('');

      wrap.innerHTML = `
        <svg class="trend-svg" viewBox="0 0 ${SVG_W} ${SVG_H}" aria-label="24 小时每小时消耗柱状图">
          <line x1="${LEFT_AXIS_W}" y1="${PLOT_TOP}" x2="${SVG_W - PAD_RIGHT}" y2="${PLOT_TOP}" class="trend-gridline" />
          <line x1="${LEFT_AXIS_W}" y1="${(PLOT_TOP + PLOT_H / 2).toFixed(1)}" x2="${SVG_W - PAD_RIGHT}" y2="${(PLOT_TOP + PLOT_H / 2).toFixed(1)}" class="trend-gridline" />
          <line x1="${LEFT_AXIS_W}" y1="${PLOT_BOTTOM}" x2="${SVG_W - PAD_RIGHT}" y2="${PLOT_BOTTOM}" class="trend-baseline" />
          <text x="${LEFT_AXIS_W - 6}" y="${PLOT_TOP + 3.5}" text-anchor="end" class="trend-axis-text">${fmtScalarVal(yMax)}</text>
          <text x="${LEFT_AXIS_W - 6}" y="${(PLOT_TOP + PLOT_H / 2 + 3.5).toFixed(1)}" text-anchor="end" class="trend-axis-text">${fmtScalarVal(yMax / 2)}</text>
          <text x="${LEFT_AXIS_W - 6}" y="${PLOT_BOTTOM + 3.5}" text-anchor="end" class="trend-axis-text">0</text>
          ${barsSvg}
          ${xLabelsSvg}
        </svg>
      `;

      wrap.querySelectorAll('.trend-col-group[data-hour]').forEach((g) => {
        const hObj = hours[Number(g.getAttribute('data-hour'))];
        g.addEventListener('mouseenter', (ev) => {
          const tip = $('tooltip');
          const hrStr = `${String(hObj.hour).padStart(2, '0')}:00 ~ ${String(hObj.hour).padStart(2, '0')}:59`;
          const { cost } = computeObjCost(hObj);
          tip.innerHTML = `
            <div class="tooltip-title">${escapeHtml(targetDay)} · ${hrStr}</div>
            <div class="tooltip-hero">
              <span class="tooltip-hero-num">${fmtShortTok(metricVal(hObj))}</span>
              <span class="tooltip-hero-sub">总 Token</span>
            </div>
            <div class="tooltip-kv">
              <div class="tooltip-row"><span>总 Token / 新增</span><span>${fmtShortTok(hObj.totalTokens)} / ${fmtShortTok(hObj.freshTokens)}</span></div>
              <div class="tooltip-row"><span>等效价值 / 调用</span><span>${fmtUsd(cost)} · ${fmtNum(hObj.calls)} 次</span></div>
            </div>
          `;
          tip.classList.remove('hidden');
          positionHeatmapTooltip(ev, g);
        });
        g.addEventListener('mousemove', (ev) => positionHeatmapTooltip(ev, g));
        g.addEventListener('mouseleave', hideTooltip);
      });
      return;
    }

    $('chart-title').textContent = '每日趋势';
    hintEl.textContent = '悬停看数值，点击筛选单日';

    // Build continuous calendar sequence for 7d / 30d so spacing is uniform & honest
    const byDayMap = new Map((stats.byDay || []).map((d) => [d.date, d]));
    let daysChrono = [];
    if (state.range === '7d' || state.range === '30d') {
      const span = state.range === '7d' ? 7 : 30;
      const endDt = parseLocalDate(stats.today);
      for (let i = span - 1; i >= 0; i--) {
        const k = formatDateKey(addDays(endDt, -i));
        daysChrono.push(
          byDayMap.get(k) || {
            date: k,
            totalTokens: 0,
            freshTokens: 0,
            inputTokens: 0,
            cacheReadTokens: 0,
            outputTokens: 0,
            calls: 0,
            cacheHitRate: 0,
            models: [],
          }
        );
      }
    } else {
      daysChrono = [...(stats.byDay || [])].reverse();
    }

    if (daysChrono.length === 0 || daysChrono.every((d) => metricVal(d) === 0)) {
      wrap.innerHTML = '<div class="empty-state">该时间范围内暂无记录</div>';
      return;
    }

    const rawMax = Math.max(...daysChrono.map(metricVal), 1);
    const yMax = niceCeilVal(rawMax);
    const nCols = daysChrono.length;
    const colStep = PLOT_W / nCols;
    const barW = Math.max(4, Math.min(26, colStep * 0.62));
    const barRadius = Math.min(5, barW / 2);

    const defs = [];
    const barsSvg = daysChrono
      .map((day, idx) => {
        const dayTotal = metricVal(day);
        const cx = LEFT_AXIS_W + colStep * (idx + 0.5);
        const bx = cx - barW / 2;
        const barH = dayTotal > 0 ? Math.max(3, (dayTotal / yMax) * PLOT_H) : 0;
        const by = PLOT_BOTTOM - barH;
        const selCls = state.selectedDate === day.date ? ' selected' : '';

        let stackRects = '';
        if (barH > 0) {
          const clipId = `bar-clip-${idx}`;
          defs.push(
            `<clipPath id="${clipId}"><rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="${barRadius.toFixed(1)}" ry="${barRadius.toFixed(1)}" /></clipPath>`
          );
          let curBottom = PLOT_BOTTOM;
          const segs = day.models
            .map((m) => {
              const mv = metricVal(m);
              if (mv <= 0) return '';
              const segH = (mv / dayTotal) * barH;
              const segY = curBottom - segH;
              curBottom = segY;
              return `<rect x="${bx.toFixed(1)}" y="${segY.toFixed(2)}" width="${barW.toFixed(1)}" height="${(segH + 0.4).toFixed(2)}" fill="${colorForModel(m.model)}" />`;
            })
            .join('');
          stackRects = `
            <g clip-path="url(#${clipId})">${segs}</g>
            <rect class="trend-bar-outline" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="${barRadius.toFixed(1)}" fill="none" />
          `;
        }

        return `
          <g class="trend-col-group${selCls}" data-date="${day.date}">
            <rect class="trend-hover-bg" x="${(LEFT_AXIS_W + colStep * idx).toFixed(1)}" y="${PLOT_TOP - 2}" width="${colStep.toFixed(1)}" height="${PLOT_H + 4}" rx="5" />
            ${stackRects}
          </g>
        `;
      })
      .join('');

    const tickIndices = pickSparseIndices(nCols, nCols <= 7 ? 7 : 6);
    const xLabelsSvg = tickIndices
      .map((idx, pos) => {
        const d = daysChrono[idx];
        const cx = LEFT_AXIS_W + colStep * (idx + 0.5);
        const anchor =
          nCols > 8 && pos === 0
            ? 'start'
            : nCols > 8 && pos === tickIndices.length - 1
              ? 'end'
              : 'middle';
        const label = d.date.slice(5).replace('-', '/');
        return `<text x="${cx.toFixed(1)}" y="${LABEL_Y}" text-anchor="${anchor}" class="trend-axis-text">${escapeHtml(label)}</text>`;
      })
      .join('');

    wrap.innerHTML = `
      <svg class="trend-svg" viewBox="0 0 ${SVG_W} ${SVG_H}" aria-label="每日消耗趋势图">
        <defs>${defs.join('')}</defs>
        <line x1="${LEFT_AXIS_W}" y1="${PLOT_TOP}" x2="${SVG_W - PAD_RIGHT}" y2="${PLOT_TOP}" class="trend-gridline" />
        <line x1="${LEFT_AXIS_W}" y1="${(PLOT_TOP + PLOT_H / 2).toFixed(1)}" x2="${SVG_W - PAD_RIGHT}" y2="${(PLOT_TOP + PLOT_H / 2).toFixed(1)}" class="trend-gridline" />
        <line x1="${LEFT_AXIS_W}" y1="${PLOT_BOTTOM}" x2="${SVG_W - PAD_RIGHT}" y2="${PLOT_BOTTOM}" class="trend-baseline" />
        <text x="${LEFT_AXIS_W - 6}" y="${PLOT_TOP + 3.5}" text-anchor="end" class="trend-axis-text">${fmtScalarVal(yMax)}</text>
        <text x="${LEFT_AXIS_W - 6}" y="${(PLOT_TOP + PLOT_H / 2 + 3.5).toFixed(1)}" text-anchor="end" class="trend-axis-text">${fmtScalarVal(yMax / 2)}</text>
        <text x="${LEFT_AXIS_W - 6}" y="${PLOT_BOTTOM + 3.5}" text-anchor="end" class="trend-axis-text">0</text>
        ${barsSvg}
        ${xLabelsSvg}
      </svg>
    `;

    const dayLookup = new Map(daysChrono.map((d) => [d.date, d]));
    wrap.querySelectorAll('.trend-col-group[data-date]').forEach((col) => {
      const dKey = col.getAttribute('data-date');
      const dayObj = dayLookup.get(dKey);
      col.addEventListener('click', () => {
        state.selectedDate = state.selectedDate === dKey ? null : dKey;
        fetchStats({ force: true });
      });
      col.addEventListener('mouseenter', (ev) =>
        showHeatmapDayTooltip(ev, col, dKey, dayObj, stats.today)
      );
      col.addEventListener('mousemove', (ev) => positionHeatmapTooltip(ev, col));
      col.addEventListener('mouseleave', hideTooltip);
    });
  }

  function renderModelList(stats) {
    const spectrumEl = $('model-spectrum');
    const listEl = $('model-list');
    const models = [...(stats.byModel || [])].sort((a, b) => metricVal(b) - metricVal(a));

    if (models.length === 0) {
      spectrumEl.classList.add('hidden');
      listEl.innerHTML = '<div class="empty-state">暂无模型消耗数据</div>';
      return;
    }

    const grand = metricVal(stats.totals) || 1e-9;
    spectrumEl.classList.remove('hidden');
    spectrumEl.innerHTML = models
      .filter((m) => metricVal(m) > 0)
      .map((m) => {
        const pct = ((metricVal(m) / grand) * 100).toFixed(2);
        return `<div class="spectrum-seg" style="width:${pct}%; background:${colorForModel(m.model)}" title="${escapeHtml(m.displayName)}: ${pct}%"></div>`;
      })
      .join('');

    listEl.innerHTML = models
      .map((m) => {
        const v = metricVal(m);
        const share = v / grand;
        const col = colorForModel(m.model);
        const { cost } = computeObjCost(m);
        const selCls = state.selectedModel === m.model ? ' selected' : '';
        return `
          <div class="model-row${selCls}" data-model="${escapeHtml(m.model)}">
            <div class="model-row-top">
              <div class="model-identity">
                <span class="swatch" style="background:${col}"></span>
                <span class="model-title">${escapeHtml(m.displayName)}</span>
              </div>
              <div class="model-nums">
                <span class="model-primary-val">${fmtScalarVal(v)}</span>
                <span class="model-share">${fmtPct(share)}</span>
              </div>
            </div>
            <div class="model-row-sub">
              <div class="model-meta-items">
                <span>等效 ${fmtUsd(cost)}</span>
                <span>·</span>
                <span>缓存 ${fmtPct(m.cacheHitRate)}</span>
                <span>·</span>
                <span>输出 ${fmtShortTok(m.outputTokens)}</span>
              </div>
              <span>${fmtNum(m.calls)} 次</span>
            </div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('.model-row[data-model]').forEach((row) => {
      row.addEventListener('click', () => {
        const m = row.dataset.model;
        state.selectedModel = state.selectedModel === m ? null : m;
        fetchStats({ force: true });
      });
    });
  }

  // -------------------------------------------------------------------------
  // 3B. Workspaces / Projects Breakdown (P0-3)
  // -------------------------------------------------------------------------
  function renderWorkspaces(stats) {
    const spectrumEl = $('workspace-spectrum');
    const listEl = $('workspace-list');
    const countEl = $('count-workspaces');
    const workspaces = [...(stats.byWorkspace || [])].sort((a, b) => metricVal(b) - metricVal(a));

    countEl.textContent = workspaces.length ? String(workspaces.length) : '';

    if (workspaces.length === 0) {
      spectrumEl.classList.add('hidden');
      const needsReload = !Array.isArray(stats.byWorkspace);
      listEl.innerHTML = `<div class="empty-state">${needsReload ? '请开关一次插件以启用工作区维度统计' : '当前范围内暂无工作区消耗数据'}</div>`;
      return;
    }

    const grand = metricVal(stats.totals) || 1e-9;
    spectrumEl.classList.remove('hidden');
    spectrumEl.innerHTML = workspaces
      .filter((w) => metricVal(w) > 0)
      .map((w) => {
        const pct = ((metricVal(w) / grand) * 100).toFixed(2);
        return `<div class="spectrum-seg" style="width:${pct}%; background:${colorForWorkspace(w.key)}" title="${escapeHtml(w.name)}: ${pct}%"></div>`;
      })
      .join('');

    listEl.innerHTML = workspaces
      .map((w) => {
        const v = metricVal(w);
        const share = v / grand;
        const col = colorForWorkspace(w.key);
        const { cost } = computeObjCost(w);
        const selCls = state.selectedWorkspace === w.key ? ' selected' : '';
        const topModel = w.models?.[0]?.displayName || '';
        return `
          <div class="model-row${selCls}" data-ws="${escapeHtml(w.key)}" data-ws-name="${escapeHtml(w.name)}">
            <div class="model-row-top">
              <div class="model-identity">
                <span class="swatch" style="background:${col}"></span>
                <span class="model-title">${escapeHtml(w.name)}</span>
                ${w.path ? `<span class="ws-path" title="${escapeHtml(w.path)}">${escapeHtml(w.path)}</span>` : ''}
              </div>
              <div class="model-nums">
                <span class="model-primary-val">${fmtScalarVal(v)}</span>
                <span class="model-share">${fmtPct(share)}</span>
              </div>
            </div>
            <div class="model-row-sub">
              <div class="model-meta-items">
                <span>等效 ${fmtUsd(cost)}</span>
                <span>·</span>
                <span>${fmtNum(w.conversations)} 个会话</span>
                ${topModel ? `<span>·</span><span>主力 ${escapeHtml(topModel)}</span>` : ''}
              </div>
              <span>${fmtNum(w.calls)} 次调用</span>
            </div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('.model-row[data-ws]').forEach((row) => {
      row.addEventListener('click', () => {
        const wsKey = row.dataset.ws;
        if (state.selectedWorkspace === wsKey) {
          state.selectedWorkspace = null;
          state.selectedWorkspaceLabel = null;
        } else {
          state.selectedWorkspace = wsKey;
          state.selectedWorkspaceLabel = row.dataset.wsName;
        }
        fetchStats({ force: true });
      });
    });
  }

  // -------------------------------------------------------------------------
  // 3C. Daily Cards
  // -------------------------------------------------------------------------
  function renderDailyList(stats) {
    const el = $('daily-list');
    const days = stats.byDay || [];
    $('count-daily').textContent = days.length ? String(days.length) : '';
    if (days.length === 0) {
      el.innerHTML = '<div class="surface empty-state">该时间范围内暂无记录</div>';
      return;
    }

    el.innerHTML = days
      .map((day) => {
        const sortedModels = [...day.models].sort((a, b) => metricVal(b) - metricVal(a));
        const { cost } = computeObjCost(day);
        const rows = sortedModels
          .map((m) => {
            return `
              <div class="day-mini-row">
                <div class="day-mini-left">
                  <span class="swatch" style="background:${colorForModel(m.model)}"></span>
                  <span class="day-mini-name">${escapeHtml(m.displayName)}</span>
                </div>
                <div class="day-mini-right">
                  <strong>${fmtMetric(m)}</strong>
                  <span class="section-hint">缓存 ${fmtPct(m.cacheHitRate)} · ${fmtNum(m.calls)} 次</span>
                </div>
              </div>
            `;
          })
          .join('');

        return `
          <div class="day-card">
            <div class="day-card-head">
              <span class="day-card-title">${escapeHtml(fmtCnShortDate(day.date, stats.today))}</span>
              <span class="day-card-meta">总计 <strong>${fmtShortTok(day.totalTokens)}</strong> · 等效 <strong>${fmtUsd(cost)}</strong></span>
            </div>
            <div class="day-mini-rows">${rows}</div>
          </div>
        `;
      })
      .join('');
  }

  // -------------------------------------------------------------------------
  // 3D. Parent + Subagent Tree Sessions & Flat Sessions (P0-1)
  // -------------------------------------------------------------------------
  function bindOpenConvButtons(container) {
    const canJump = Boolean(window.sidecar?.ui?.toggleConversation);
    container.querySelectorAll('button[data-open-conv]').forEach((btn) => {
      if (!canJump && window.__TOKEN_TRACKER_MCP__?.isMcpApp) {
        btn.title = '复制会话 ID（侧边栏视图支持一键跳转）';
        btn.textContent = '⧉';
      }
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const convId = btn.dataset.openConv;
        if (window.sidecar?.ui?.toggleConversation) {
          window.sidecar.ui.toggleConversation(convId);
        } else if (convId && window.__TOKEN_TRACKER_MCP__?.copyText) {
          const ok = await window.__TOKEN_TRACKER_MCP__.copyText(convId);
          if (ok) {
            const prev = btn.textContent;
            btn.textContent = '✓';
            setTimeout(() => {
              btn.textContent = prev;
            }, 1200);
          }
        }
      });
    });
  }

  function fallbackGroupSubagents(subs) {
    const map = new Map();
    for (const s of subs || []) {
      const m = /^Subagent\s*\(([^)]+)\)/i.exec(s.title || '');
      const rawRole = s.agentName || (m ? m[1].trim() : s.title || 'subagent');
      const shardMatch = /^([a-zA-Z0-9_-]+?)-\d+$/.exec(rawRole);
      const role = shardMatch ? `${shardMatch[1]}-*` : rawRole;
      if (!map.has(role)) {
        map.set(role, {
          role,
          count: 0,
          totalTokens: 0,
          freshTokens: 0,
          outputTokens: 0,
          estCostUsd: 0,
          calls: 0,
          topConversationId: s.conversationId,
          sampleTitle: s.title,
        });
      }
      const g = map.get(role);
      g.count += 1;
      g.totalTokens += s.totalTokens || 0;
      g.freshTokens += s.freshTokens || 0;
      g.outputTokens += s.outputTokens || 0;
      g.estCostUsd += computeObjCost(s).cost;
      g.calls += s.calls || 0;
    }
    return [...map.values()].sort((a, b) => b.totalTokens - a.totalTokens);
  }

  function renderSessions(stats) {
    const el = $('sessions-list');
    const summaryEl = $('session-search-summary');
    const q = state.searchQuery.trim().toLowerCase();

    if (summaryEl) {
      if (q && stats.sessionSearchSummary && stats.sessionSearchSummary.query === q) {
        const ss = stats.sessionSearchSummary;
        summaryEl.textContent = `匹配 ${ss.matchedCount} 个根任务 · 合计 ${fmtShortTok(ss.totalTokens)}（≈ ${fmtUsd(ss.estCostUsd)}）`;
        summaryEl.classList.remove('hidden');
      } else if (q) {
        summaryEl.textContent = `正在检索 "${state.searchQuery.trim()}"…`;
        summaryEl.classList.remove('hidden');
      } else {
        summaryEl.classList.add('hidden');
      }
    }

    if (state.sessionMode === 'tree' && Array.isArray(stats.topConversationTrees)) {
      let trees = [...stats.topConversationTrees];
      if (q && (!stats.sessionSearchSummary || stats.sessionSearchSummary.query !== q)) {
        trees = trees.filter(
          (t) =>
            (t.title || '').toLowerCase().includes(q) ||
            (t.workspaceName || '').toLowerCase().includes(q) ||
            (t.subagents || []).some((s) => (s.title || '').toLowerCase().includes(q))
        );
        if (summaryEl) {
          const sumTok = trees.reduce((a, b) => a + (b.totalTokens || 0), 0);
          const sumUsd = trees.reduce((a, b) => a + computeObjCost(b).cost, 0);
          summaryEl.textContent = `当前列表匹配 ${trees.length} 个任务 · 合计 ${fmtShortTok(sumTok)}（≈ ${fmtUsd(sumUsd)}）`;
        }
      }
      trees.sort((a, b) => metricVal(b) - metricVal(a));
      $('count-sessions').textContent = trees.length ? String(trees.length) : '';
      $('sessions-hint').textContent = '按总 Token 排序';

      if (trees.length === 0) {
        el.innerHTML = `<div class="empty-state">${q ? '未找到匹配该关键词的会话' : '暂无会话记录'}</div>`;
        return;
      }

      const maxTreeVal = Math.max(metricVal(trees[0]), 1e-9);

      el.innerHTML = trees
        .map((tNode, idx) => {
          const v = metricVal(tNode);
          const barPct = Math.max(2, (v / maxTreeVal) * 100).toFixed(1);
          const primaryModel = tNode.models?.[0];
          const barColor = primaryModel ? colorForModel(primaryModel.model) : 'var(--tt-primary)';
          const { cost } = computeObjCost(tNode);

          const hasSubs = (tNode.subagentCount || 0) > 0;
          const expanded = state.expandedTrees.has(tNode.conversationId);
          let subBadgeHtml = '';
          if (hasSubs) {
            const subTotalV = tNode.subagentTotals
              ? metricVal(tNode.subagentTotals)
              : tNode.subagents.reduce((acc, s) => acc + metricVal(s), 0);
            const subSharePct = v > 0 ? Math.round((subTotalV / v) * 100) : 0;
            subBadgeHtml = `<button type="button" class="tree-toggle-pill" data-toggle-tree="${escapeHtml(tNode.conversationId)}">${expanded ? '▾' : '▸'} ${tNode.subagentCount} 个 Subagent · 占 ${subSharePct}%</button>`;
          }

          let childrenHtml = '';
          if (hasSubs && expanded) {
            const selfV = metricVal(tNode.self);
            const selfRow =
              (tNode.self?.calls || 0) > 0
                ? `
                  <div class="tree-child-row">
                    <div class="tree-child-left">
                      <span class="sub-tag">主对话</span>
                      <span class="tree-child-name">主会话本体直接调用（${fmtNum(tNode.self.calls)} 次）</span>
                    </div>
                    <div class="tree-child-right">
                      <strong>${fmtScalarVal(selfV)}</strong>
                      <button type="button" class="jump-btn" style="width:22px;height:22px;font-size:11px" data-open-conv="${escapeHtml(tNode.conversationId)}" title="打开主会话">↗</button>
                    </div>
                  </div>`
                : '';

            const groups = Array.isArray(tNode.subagentGroups)
              ? tNode.subagentGroups
              : fallbackGroupSubagents(tNode.subagents);

            const groupRows = groups
              .map((g) => {
                const isMulti = g.count > 1;
                const tagText = isMulti ? `×${g.count}` : '子 Agent';
                const labelText = isMulti
                  ? `${g.role}（共 ${g.count} 个实例 · ${fmtNum(g.calls)} 次调用）`
                  : `${g.sampleTitle || g.role}（${fmtNum(g.calls)} 次调用）`;
                return `
                  <div class="tree-child-row">
                    <div class="tree-child-left">
                      <span class="sub-tag">${escapeHtml(tagText)}</span>
                      <span class="tree-child-name" title="${escapeHtml(labelText)}">${escapeHtml(labelText)}</span>
                    </div>
                    <div class="tree-child-right">
                      <strong>${fmtScalarVal(metricVal(g))}</strong>
                      <button type="button" class="jump-btn" style="width:22px;height:22px;font-size:11px" data-open-conv="${escapeHtml(g.topConversationId)}" title="${isMulti ? '打开该角色消耗最高的一个会话' : '打开该 Subagent 会话'}">↗</button>
                    </div>
                  </div>`;
              })
              .join('');

            childrenHtml = `<div class="tree-children">${selfRow}${groupRows}</div>`;
          }

          return `
            <div class="session-tree-group">
              <div class="session-item">
                <span class="session-rank">${idx + 1}</span>
                <div class="session-body">
                  <div class="session-top">
                    <span class="session-name" title="${escapeHtml(tNode.title)}">${escapeHtml(tNode.title)}</span>
                    ${subBadgeHtml}
                  </div>
                  <div class="session-sub">
                    <span>${escapeHtml(tNode.lastDate.slice(5))}</span>
                    ${tNode.workspaceName ? `<span>·</span><span>📁 ${escapeHtml(tNode.workspaceName)}</span>` : ''}
                    <span>·</span>
                    <span>${fmtNum(tNode.calls)} 次</span>
                    <span>·</span>
                    <span>缓存 ${fmtPct(tNode.cacheHitRate)}</span>
                  </div>
                  <div class="session-bar-track">
                    <div class="session-bar-fill" style="width:${barPct}%; background:${barColor}"></div>
                  </div>
                </div>
                <div class="session-right">
                  <div class="session-amount">
                    <div class="session-val">${fmtScalarVal(v)}</div>
                    <div class="session-out">~${fmtUsd(cost)}</div>
                  </div>
                  <button type="button" class="jump-btn" data-open-conv="${escapeHtml(tNode.conversationId)}" title="打开主会话">↗</button>
                </div>
              </div>
              ${childrenHtml}
            </div>
          `;
        })
        .join('');

      el.querySelectorAll('button[data-toggle-tree]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.toggleTree;
          if (state.expandedTrees.has(id)) state.expandedTrees.delete(id);
          else state.expandedTrees.add(id);
          renderSessions(stats);
        });
      });
      bindOpenConvButtons(el);
      return;
    }

    // Flat mode
    let sessions = [...(stats.topConversations || [])];
    if (q && (!stats.sessionSearchSummary || stats.sessionSearchSummary.query !== q)) {
      sessions = sessions.filter(
        (s) =>
          (s.title || '').toLowerCase().includes(q) ||
          (s.workspaceName || '').toLowerCase().includes(q)
      );
    }
    sessions.sort((a, b) => metricVal(b) - metricVal(a));
    $('count-sessions').textContent = sessions.length ? String(sessions.length) : '';
    $('sessions-hint').textContent = '独立会话';

    if (sessions.length === 0) {
      el.innerHTML = `<div class="empty-state">${q ? '未找到匹配该关键词的会话' : '暂无会话记录'}</div>`;
      return;
    }

    const maxSessionVal = Math.max(metricVal(sessions[0]), 1e-9);

    el.innerHTML = sessions
      .map((s, idx) => {
        const v = metricVal(s);
        const barPct = Math.max(2, (v / maxSessionVal) * 100).toFixed(1);
        const primaryModel = s.models?.[0];
        const barColor = primaryModel ? colorForModel(primaryModel.model) : 'var(--tt-primary)';
        const { cost } = computeObjCost(s);

        return `
          <div class="session-item">
            <span class="session-rank">${idx + 1}</span>
            <div class="session-body">
              <div class="session-top">
                <span class="session-name" title="${escapeHtml(s.title)}">${escapeHtml(s.title)}</span>
                ${s.isSubagent ? '<span class="sub-tag">Subagent</span>' : ''}
              </div>
              <div class="session-sub">
                <span>${escapeHtml(s.lastDate.slice(5))}</span>
                ${s.workspaceName ? `<span>·</span><span>📁 ${escapeHtml(s.workspaceName)}</span>` : ''}
                <span>·</span>
                <span>${fmtNum(s.calls)} 次</span>
                <span>·</span>
                <span>缓存 ${fmtPct(s.cacheHitRate)}</span>
              </div>
              <div class="session-bar-track">
                <div class="session-bar-fill" style="width:${barPct}%; background:${barColor}"></div>
              </div>
            </div>
            <div class="session-right">
              <div class="session-amount">
                <div class="session-val">${fmtScalarVal(v)}</div>
                <div class="session-out">~${fmtUsd(cost)}</div>
              </div>
              <button type="button" class="jump-btn" data-open-conv="${escapeHtml(s.conversationId)}" title="打开会话">↗</button>
            </div>
          </div>
        `;
      })
      .join('');

    bindOpenConvButtons(el);
  }

  function render() {
    const stats = state.stats;
    if (!stats) return;
    renderActiveFilters();
    renderActivityHeatmap(stats);
    renderHero(stats);
    renderChart(stats);
    renderModelList(stats);
    renderWorkspaces(stats);
    renderDailyList(stats);
    renderSessions(stats);

    const updated = new Date(stats.generatedAt).toLocaleTimeString();
    const overrideCnt = stats.pricing?.overrideCount || 0;
    const pricingBtn = $('btn-pricing');
    if (pricingBtn) {
      pricingBtn.classList.toggle('has-override', overrideCnt > 0);
      pricingBtn.title = overrideCnt > 0
        ? `已启用 ${overrideCnt} 条自定义模型单价 (${stats.pricing?.path || 'pricing.json'})`
        : `查看或自定义模型单价 (${stats.pricing?.path || 'pricing.json'})`;
    }
    const pricingSuffix = overrideCnt > 0 ? ` · 自定义定价 ${overrideCnt} 项` : '';
    $('footer-meta').textContent =
      `${stats.timezone} · 已扫描 ${stats.scannedFiles} 个会话${pricingSuffix} · 更新于 ${updated}`;
  }

  // Pricing Configuration Modal
  let pricingDraftRows = [];

  function renderPricingModalRows() {
    const container = $('pricing-rows');
    if (!container) return;
    container.innerHTML = pricingDraftRows
      .map((row, idx) => {
        const customCls = row.isCustom ? ' is-custom' : '';
        const idCol = row.editableKey
          ? `<input type="text" class="pricing-input" data-pr-idx="${idx}" data-pr-field="modelId" value="${escapeHtml(row.modelId)}" placeholder="如 gemini-4.5-pro" />`
          : `<div class="pricing-model-label"><span class="pricing-model-name">${escapeHtml(row.displayName)}</span><span class="pricing-model-id">${escapeHtml(row.modelId)}</span></div>`;
        return `
          <div class="pricing-row" data-row-idx="${idx}">
            ${idCol}
            <input type="number" step="0.001" min="0" class="pricing-input${customCls}" data-pr-idx="${idx}" data-pr-field="input" value="${row.input}" />
            <input type="number" step="0.001" min="0" class="pricing-input${customCls}" data-pr-idx="${idx}" data-pr-field="cacheRead" value="${row.cacheRead}" />
            <input type="number" step="0.001" min="0" class="pricing-input${customCls}" data-pr-idx="${idx}" data-pr-field="output" value="${row.output}" />
            <button type="button" class="icon-btn" data-pr-del="${idx}" title="${row.editableKey ? '删除该规则' : '恢复为默认单价'}">↺</button>
          </div>
        `;
      })
      .join('');

    container.querySelectorAll('input[data-pr-idx]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const idx = Number(inp.dataset.prIdx);
        const field = inp.dataset.prField;
        if (!pricingDraftRows[idx]) return;
        if (field === 'modelId') {
          pricingDraftRows[idx].modelId = inp.value;
        } else {
          pricingDraftRows[idx][field] = inp.value;
          pricingDraftRows[idx].dirty = true;
          pricingDraftRows[idx].isCustom = true;
          inp.classList.add('is-custom');
        }
      });
    });

    container.querySelectorAll('button[data-pr-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.prDel);
        const row = pricingDraftRows[idx];
        if (!row) return;
        if (row.editableKey) {
          pricingDraftRows.splice(idx, 1);
        } else if (row.defaultPricing) {
          row.input = row.defaultPricing.input;
          row.cacheRead = row.defaultPricing.cacheRead;
          row.output = row.defaultPricing.output;
          row.isCustom = false;
          row.dirty = false;
        }
        renderPricingModalRows();
      });
    });
  }

  function openPricingModal() {
    const modal = $('pricing-modal');
    if (!modal || !state.stats?.pricing) return;
    const pricing = state.stats.pricing;
    const pathEl = $('pricing-path-hint');
    if (pathEl) pathEl.textContent = `配置文件：${pricing.path}`;
    const statusEl = $('pricing-status');
    if (statusEl) statusEl.textContent = '';

    const catalog = pricing.models || {};
    const overrides = pricing.overrides || {};
    const rows = Object.entries(catalog).map(([mId, info]) => {
      const isDirectOverride = Boolean(overrides[mId.toLowerCase()]);
      return {
        modelId: mId,
        displayName: info.displayName || mId,
        input: info.input,
        cacheRead: info.cacheRead,
        output: info.output,
        isCustom: isDirectOverride,
        dirty: isDirectOverride,
        defaultPricing: info.defaultPricing,
        editableKey: isDirectOverride && !info.defaultPricing,
      };
    });
    rows.sort((a, b) => {
      const dIn = (Number(b.input) || 0) - (Number(a.input) || 0);
      if (Math.abs(dIn) > 1e-9) return dIn;
      const dOut = (Number(b.output) || 0) - (Number(a.output) || 0);
      if (Math.abs(dOut) > 1e-9) return dOut;
      const dCache = (Number(b.cacheRead) || 0) - (Number(a.cacheRead) || 0);
      if (Math.abs(dCache) > 1e-9) return dCache;
      return String(a.displayName || a.modelId).localeCompare(String(b.displayName || b.modelId));
    });
    pricingDraftRows = rows;
    renderPricingModalRows();
    modal.classList.remove('hidden');
  }

  function closePricingModal() {
    $('pricing-modal')?.classList.add('hidden');
  }

  $('btn-pricing')?.addEventListener('click', openPricingModal);
  $('btn-pricing-close')?.addEventListener('click', closePricingModal);
  $('pricing-modal')?.addEventListener('click', (ev) => {
    if (ev.target === $('pricing-modal')) closePricingModal();
  });

  $('btn-pricing-add')?.addEventListener('click', () => {
    pricingDraftRows.push({
      modelId: '',
      displayName: '',
      input: 1.0,
      cacheRead: 0.1,
      output: 4.0,
      isCustom: true,
      dirty: true,
      defaultPricing: null,
      editableKey: true,
    });
    renderPricingModalRows();
  });

  $('btn-pricing-reset')?.addEventListener('click', async () => {
    if (!window.__TOKEN_TRACKER_MCP__?.savePricing) return;
    const statusEl = $('pricing-status');
    if (statusEl) statusEl.textContent = '正在恢复默认…';
    const ok = await window.__TOKEN_TRACKER_MCP__.savePricing({});
    if (ok) {
      await fetchStats({ force: true });
      openPricingModal();
      if (statusEl) statusEl.textContent = '已恢复默认单价';
    } else if (statusEl) {
      statusEl.textContent = '保存失败';
    }
  });

  $('btn-pricing-save')?.addEventListener('click', async () => {
    if (!window.__TOKEN_TRACKER_MCP__?.savePricing) return;
    const statusEl = $('pricing-status');
    const overrides = {};
    for (const row of pricingDraftRows) {
      const key = String(row.modelId || '').trim().toLowerCase();
      if (!key) continue;
      const input = Number(row.input);
      const cacheRead = Number(row.cacheRead);
      const output = Number(row.output);
      if (!Number.isFinite(input) || !Number.isFinite(cacheRead) || !Number.isFinite(output)) {
        if (statusEl) statusEl.textContent = `无效数值：${key}`;
        return;
      }
      const def = row.defaultPricing;
      const differsFromDefault =
        !def ||
        Math.abs(input - def.input) > 1e-9 ||
        Math.abs(cacheRead - def.cacheRead) > 1e-9 ||
        Math.abs(output - def.output) > 1e-9;
      if (row.editableKey || row.dirty || differsFromDefault) {
        if (differsFromDefault || row.editableKey) {
          overrides[key] = { input, cacheRead, output };
        }
      }
    }
    if (statusEl) statusEl.textContent = '保存中…';
    const ok = await window.__TOKEN_TRACKER_MCP__.savePricing(overrides);
    if (ok) {
      await fetchStats({ force: true });
      closePricingModal();
    } else if (statusEl) {
      statusEl.textContent = '保存失败';
    }
  });

  // Quota Reference & Reverse-Calibrator Modal
  function openQuotaModal() {
    const modal = $('quota-modal');
    if (!modal || !state.stats) return;
    const q = state.stats.quota || {};
    const pathEl = $('quota-path-hint');
    if (pathEl && q.path) pathEl.textContent = `配置文件：${q.path}`;
    $('quota-limit-5h').value = q.limit5hUsd > 0 ? String(q.limit5hUsd) : '';
    $('quota-limit-weekly').value = q.limitWeeklyUsd > 0 ? String(q.limitWeeklyUsd) : '';
    $('quota-pool').value = q.pool === 'all' ? 'all' : 'gemini';
    $('quota-status').textContent = '';
    const calRes = $('cal-result');
    if (calRes) {
      calRes.textContent = '';
      calRes.classList.add('hidden');
    }
    modal.classList.remove('hidden');
  }

  function closeQuotaModal() {
    $('quota-modal')?.classList.add('hidden');
  }

  $('btn-quota')?.addEventListener('click', openQuotaModal);
  $('quota-bars')?.addEventListener('click', openQuotaModal);
  $('btn-quota-close')?.addEventListener('click', closeQuotaModal);
  $('quota-modal')?.addEventListener('click', (ev) => {
    if (ev.target === $('quota-modal')) closeQuotaModal();
  });

  $('btn-quota-calibrate')?.addEventListener('click', async () => {
    if (!window.__TOKEN_TRACKER_MCP__?.calibrateQuota) return;
    const calRes = $('cal-result');
    const pool = $('quota-pool').value === 'all' ? 'all' : 'gemini';
    const payload = { pool };

    const r5 = $('cal-5h-rem').value.trim();
    const h5 = Number($('cal-5h-hrs').value || 0);
    const m5 = Number($('cal-5h-min').value || 0);
    if (r5 !== '') {
      payload.remaining5hPct = Number(r5);
      payload.refresh5hMinutes = h5 * 60 + m5;
    }

    const rw = $('cal-wk-rem').value.trim();
    const dw = Number($('cal-wk-days').value || 0);
    const hw = Number($('cal-wk-hrs').value || 0);
    if (rw !== '') {
      payload.remainingWeeklyPct = Number(rw);
      payload.refreshWeeklyHours = dw * 24 + hw;
    }

    if (payload.remaining5hPct === undefined && payload.remainingWeeklyPct === undefined) {
      if (calRes) {
        calRes.textContent = '请至少填写 5h 或周窗口的剩余 % 与倒计时';
        calRes.classList.remove('hidden');
      }
      return;
    }

    if (calRes) {
      calRes.textContent = '正在按本地日志精确反算…';
      calRes.classList.remove('hidden');
    }

    const res = await window.__TOKEN_TRACKER_MCP__.calibrateQuota(payload);
    if (!res) {
      if (calRes) calRes.textContent = '反算失败，请检查输入范围';
      return;
    }

    const msgs = [];
    if (res.estimate5h) {
      $('quota-limit-5h').value = String(res.estimate5h.estimatedLimitUsd);
      msgs.push(
        `5h 窗口实耗 ${fmtUsd(res.estimate5h.spentUsd)} (占 ${res.estimate5h.usedPct}%) → 推算满额 ≈ ${fmtUsd(res.estimate5h.estimatedLimitUsd)}`
      );
    }
    if (res.estimateWeekly) {
      $('quota-limit-weekly').value = String(res.estimateWeekly.estimatedLimitUsd);
      msgs.push(
        `周窗口实耗 ${fmtUsd(res.estimateWeekly.spentUsd)} (占 ${res.estimateWeekly.usedPct}%) → 推算满额 ≈ ${fmtUsd(res.estimateWeekly.estimatedLimitUsd)}`
      );
    }
    if (calRes) {
      calRes.textContent =
        msgs.length > 0 ? msgs.join('；') + '（已自动填入上方，点击保存生效）' : '对应时间窗口内暂无消耗记录，无法反算';
    }
  });

  $('btn-quota-clear')?.addEventListener('click', async () => {
    if (!window.__TOKEN_TRACKER_MCP__?.saveQuota) return;
    $('quota-status').textContent = '正在隐藏…';
    const ok = await window.__TOKEN_TRACKER_MCP__.saveQuota({
      limit5hUsd: 0,
      limitWeeklyUsd: 0,
      pool: $('quota-pool').value === 'all' ? 'all' : 'gemini',
    });
    if (ok) {
      await fetchStats({ force: true });
      closeQuotaModal();
    } else {
      $('quota-status').textContent = '保存失败';
    }
  });

  $('btn-quota-save')?.addEventListener('click', async () => {
    if (!window.__TOKEN_TRACKER_MCP__?.saveQuota) return;
    const limit5hUsd = Math.max(0, Number($('quota-limit-5h').value || 0));
    const limitWeeklyUsd = Math.max(0, Number($('quota-limit-weekly').value || 0));
    const pool = $('quota-pool').value === 'all' ? 'all' : 'gemini';
    $('quota-status').textContent = '保存中…';
    const ok = await window.__TOKEN_TRACKER_MCP__.saveQuota({ limit5hUsd, limitWeeklyUsd, pool });
    if (ok) {
      await fetchStats({ force: true });
      closeQuotaModal();
    } else {
      $('quota-status').textContent = '保存失败';
    }
  });

  // Event bindings
  $('range-group').querySelectorAll('.range-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.range = btn.dataset.range;
      state.selectedDate = null;
      $('range-group')
        .querySelectorAll('.range-pill')
        .forEach((b) => b.classList.toggle('active', b === btn));
      fetchStats({ force: true });
    });
  });

  $('activity-mode-group')?.querySelectorAll('.text-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activityMode = btn.dataset.actMode;
      $('activity-mode-group')
        .querySelectorAll('.text-tab')
        .forEach((b) => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
      hideTooltip();
      if (state.stats) renderActivityHeatmap(state.stats);
    });
  });

  $('session-search')?.addEventListener('input', (ev) => {
    state.searchQuery = ev.target.value || '';
    if (state.stats) renderSessions(state.stats);
    if (state.searchDebounce) clearTimeout(state.searchDebounce);
    state.searchDebounce = setTimeout(() => {
      fetchStats({ force: true });
    }, 220);
  });

  $('session-mode-group')?.querySelectorAll('.text-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sessionMode = btn.dataset.sessMode;
      $('session-mode-group')
        .querySelectorAll('.text-tab')
        .forEach((b) => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
      if (state.stats) renderSessions(state.stats);
    });
  });

  document.querySelectorAll('.view-tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      state.tab = tabBtn.dataset.tab;
      document.querySelectorAll('.view-tab').forEach((b) => {
        const active = b === tabBtn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      document.querySelectorAll('.tab-panel').forEach((p) => {
        p.classList.toggle('active', p.id === `tab-${state.tab}`);
      });
    });
  });

  $('btn-refresh').addEventListener('click', () => {
    if (window.__TOKEN_TRACKER_MCP__?.isMcpApp) {
      $('live-text').textContent = '刷新中…';
      fetchStats({ force: true });
    } else {
      window.location.reload();
    }
  });

  $('btn-export').addEventListener('click', async () => {
    if (window.__TOKEN_TRACKER_MCP__?.exportCsv) {
      const btn = $('btn-export');
      const prev = btn.textContent;
      btn.textContent = '…';
      try {
        await window.__TOKEN_TRACKER_MCP__.exportCsv({
          range: state.range,
          date: state.selectedDate || undefined,
          model: state.selectedModel || undefined,
          workspace: state.selectedWorkspace || undefined,
          search: state.searchQuery || undefined,
        });
      } finally {
        btn.textContent = prev;
      }
      return;
    }
    const url = buildApiUrl('/api/export.csv', false);
    const a = document.createElement('a');
    a.href = url;
    a.download = `antigravity-tokens-${state.stats?.today || 'export'}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  });

  window.__TOKEN_TRACKER_MCP__?.onInitialArgs?.((args) => {
    if (args.range && ['today', '7d', '30d', 'all'].includes(args.range)) {
      state.range = args.range;
      $('range-group')
        ?.querySelectorAll('.range-pill')
        .forEach((b) => b.classList.toggle('active', b.dataset.range === state.range));
    }
    if (args.date) state.selectedDate = args.date;
    if (args.model) state.selectedModel = args.model;
    fetchStats({ force: true });
  });

  fetchStats({ force: true });
  state.pollTimer = setInterval(() => {
    if (!document.hidden) fetchStats();
  }, 5000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) fetchStats();
  });
})();
