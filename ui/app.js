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
  const WEEKDAY_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const RANGE_LABELS = {
    zh: { today: '今日', '7d': '近 7 天', '30d': '近 30 天', all: '全部历史' },
    en: { today: 'Today', '7d': 'Last 7d', '30d': 'Last 30d', all: 'All Time' },
  };
  const CAT_LABELS_EN = {
    tool_results: 'Tool Results',
    system_tools: 'System Prompt & Built-in Tools',
    checkpoint: 'Checkpoint Summary',
    assistant: 'Assistant Replies & Tool Calls',
    skills: 'Skills Index',
    user_input: 'User Messages',
    mcp_catalog: 'MCP Tool Catalog',
    system_subagent: 'System & Subagent Messages',
    user_rules: 'User Rules / GEMINI.md',
    errors: 'Error Messages',
  };

  const state = {
    lang: (navigator.language || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en',
    userOverrodeLang: false,
    range: 'today',
    activityMode: 'daily', // 'daily' | 'weekly' | 'cumulative'
    sessionMode: 'tree', // 'tree' | 'flat'
    sessionRole: 'all', // 'all' | 'main' | 'sub'
    toolCategory: 'all', // 'all' | 'builtin' | 'mcp' | 'subagent'
    searchQuery: '',
    searchDebounce: null,
    expandedTrees: new Set(),
    dirtyTabs: new Set(['overview', 'context', 'tools', 'workspaces', 'daily', 'sessions', 'codex']),
    tab: 'overview',
    prevAnalyticsTab: 'overview',
    codexDays: 3, // 3 | 7 | 14 | 30 | null (all)
    codexUserPickedWindow: false,
    codexSearch: '',
    codexWorkspace: '',
    codexHideTmp: true,
    codexHideShort: false,
    codexOnlyUnmigrated: false,
    codexDetailTab: 'summary', // 'summary' | 'prompt'
    codexDepth: 'full', // 'full' | 'deep' | 'compact'
    codexTargetAgyConvId: (() => {
      try { return sessionStorage.getItem('tt_codex_agy_conv') || ''; } catch { return ''; }
    })(),
    codexIntent: 'warmup', // 'warmup' | 'resume'
    codexSyncOpen: false,
    codexData: null,
    codexSelectedId: null,
    codexDetail: null,
    codexCheckedIds: new Set(),
    codexModel: 'gemini-4-neon-medium',
    codexUserPickedModel: false,
    selectedDate: null,
    selectedModel: null,
    selectedWorkspace: null,
    selectedWorkspaceLabel: null,
    selectedSource: null,
    selectedSourceLabel: null,
    contextConvId: null, // null = latest active conversation
    contextEtag: null,
    contextData: null,
    contextAnomalyFilter: null,
    expandedStaticAudit: new Set(),
    etag: null,
    stats: null,
    fallbackCalendar: null,
    fallbackCalendarKey: null,
    modelColors: new Map(),
    workspaceColors: new Map(),
    pollTimer: null,
  };

  const $ = (id) => document.getElementById(id);
  const T = (zh, en) => (state.lang === 'en' ? en : zh);

  function applyStaticI18n() {
    document.documentElement.lang = state.lang === 'en' ? 'en' : 'zh-CN';
    const cxTopBtn = $('btn-codex-workbench');
    if (cxTopBtn) {
      const inCodex = state.tab === 'codex';
      cxTopBtn.classList.toggle('active', inCodex);
      cxTopBtn.textContent = inCodex ? T('← 返回看板', '← Dashboard') : T('Codex 协同', 'Codex Collab');
      cxTopBtn.title = inCodex
        ? T('返回 Token 用量统计看板', 'Back to Token Tracker Dashboard')
        : T('打开 Codex 双向协同与迁移工作台', 'Open Codex Collaboration & Migration Workbench');
    }
    const langBtn = $('btn-lang');
    if (langBtn) langBtn.textContent = state.lang === 'en' ? '中文' : 'EN';
    const prBtn = $('btn-pricing');
    if (prBtn) prBtn.textContent = T('定价', 'Pricing');
    const mdBtn = $('btn-copy-md');
    if (mdBtn) mdBtn.title = T('一键复制当前视图 Markdown 复盘', 'Copy current Markdown report');
    const ctxMdBtn = $('btn-ctx-copy-md');
    if (ctxMdBtn) ctxMdBtn.title = T('复制该会话上下文诊断 Markdown', 'Copy session context Markdown');
    const ctxHoBtn = $('btn-ctx-handoff');
    if (ctxHoBtn && ctxHoBtn.textContent !== '…' && ctxHoBtn.textContent !== '✓') {
      ctxHoBtn.textContent = T('复制交接摘要', 'Copy Handoff');
      ctxHoBtn.title = T(
        '一键打包进度并复制交接 Prompt（0 Token 本地提取，开新对话无缝续聊）',
        'Copy 0-LLM Session Handoff Brief for a fresh chat'
      );
    }

    // Activity card static labels
    const actTitle = document.querySelector('#activity-card .section-title');
    if (actTitle) actTitle.textContent = T('Token 活动', 'Token Activity');
    const actLabels = { daily: T('每天', 'Daily'), weekly: T('每周', 'Weekly'), cumulative: T('累计总量', 'Cumulative') };
    $('activity-mode-group')?.querySelectorAll('.text-tab').forEach((b) => {
      if (actLabels[b.dataset.actMode]) b.textContent = actLabels[b.dataset.actMode];
    });

    // Range pills
    const rLabels = { today: T('今日', 'Today'), '7d': T('近 7 天', '7d'), '30d': T('近 30 天', '30d'), all: T('全部', 'All') };
    $('range-group')?.querySelectorAll('.range-pill').forEach((b) => {
      if (rLabels[b.dataset.range]) b.textContent = rLabels[b.dataset.range];
    });

    // View tabs (preserve count pills)
    const tabMap = {
      overview: T('概览', 'Overview'),
      context: T('上下文', 'Context'),
      tools: T('工具', 'Tools'),
      workspaces: T('项目', 'Projects'),
      daily: T('按日', 'Daily'),
      sessions: T('会话', 'Sessions'),
      codex: 'Codex',
    };
    document.querySelectorAll('.view-tab').forEach((b) => {
      const lbl = tabMap[b.dataset.tab];
      if (!lbl) return;
      const pill = b.querySelector('.count-pill');
      b.textContent = lbl + (pill ? ' ' : '');
      if (pill) b.appendChild(pill);
    });

    // Hero metric column labels
    const mLabels = document.querySelectorAll('.hero-metrics .metric-label');
    if (mLabels[0]) mLabels[0].textContent = T('未缓存输入', 'Uncached Input');
    if (mLabels[1]) mLabels[1].textContent = T('缓存读取', 'Cache Read');
    if (mLabels[2]) mLabels[2].textContent = T('模型输出', 'Output');

    // Overview models header
    const ovModelTitle = document.querySelector('#tab-overview section:nth-child(2) .section-title');
    if (ovModelTitle) ovModelTitle.textContent = T('模型分布', 'Model Distribution');
    const ovModelHint = document.querySelector('#tab-overview section:nth-child(2) .section-hint');
    if (ovModelHint) ovModelHint.textContent = T('点击模型筛选', 'Click to filter');

    // Context tab headers
    const ctxTitle = $('ctx-panel-title');
    if (ctxTitle) ctxTitle.textContent = T('对话上下文窗口', 'Context Window');
    const ctxBdHead = document.querySelector('#tab-context .ctx-bd-head .section-title');
    if (ctxBdHead) ctxBdHead.textContent = T('10 类上下文构成占比', '10-Category Breakdown');
    const ctxBdHint = document.querySelector('#tab-context .ctx-bd-head .section-hint');
    if (ctxBdHint) ctxBdHint.textContent = T('静态基线(估算细分) + 活跃窗口(校准)', 'Static baseline (est.) + active window');
    const ctxFTitle = document.querySelector('#tab-context section:nth-child(2) .section-title');
    if (ctxFTitle) ctxFTitle.textContent = T('逐轮拆解 & 掉缓存诊断', 'Step Forensics & Cache Drops');
    const ctxFHint = document.querySelector('#tab-context section:nth-child(2) .section-hint');
    if (ctxFHint) ctxFHint.textContent = T('蓝=上下文 · 绿=缓存命中%', 'Blue=Ctx · Green=Hit%');

    // Tools tab headers
    const thTitle = document.querySelector('#tab-tools section:nth-child(1) .section-title');
    if (thTitle) thTitle.textContent = T('思考 vs. 输出占比', 'Thinking vs. Output Share');
    const thHint = document.querySelector('#tab-tools section:nth-child(1) .section-hint');
    if (thHint) thHint.textContent = T('按模型输出拆解（思考 / 工具调用 / 正文）', 'Thinking / Tool Calls / Reply split');
    const tlTitle = document.querySelector('#tab-tools section:nth-child(2) .section-title');
    if (tlTitle) tlTitle.textContent = T('工具 & MCP 调用排行', 'Top Tools & MCP Calls');
    const catLabels = { all: T('全部', 'All'), builtin: T('内置', 'Built-in'), mcp: 'MCP', subagent: T('子代理', 'Subagent') };
    $('tool-cat-group')?.querySelectorAll('.text-tab').forEach((b) => {
      if (catLabels[b.dataset.toolCat]) b.textContent = catLabels[b.dataset.toolCat];
    });

    // Workspaces & Sources headers
    const sTitle = $('sources-title');
    if (sTitle) sTitle.textContent = T('客户端 / 工具来源', 'Client & Agent Sources');
    const sHint = $('sources-hint');
    if (sHint) sHint.textContent = T('点击按客户端筛选', 'Click to filter by client');
    const wTitle = $('ws-title');
    if (wTitle) wTitle.textContent = T('工作区 / 项目归因', 'Workspaces / Projects');
    const wHint = $('ws-hint');
    if (wHint) wHint.textContent = T('点击项目筛选全盘', 'Click to filter');

    // Sessions headers
    const sessTitle = document.querySelector('#tab-sessions .section-title');
    if (sessTitle) sessTitle.textContent = T('高消耗会话', 'Top Conversations');
    const sessSearch = $('session-search');
    if (sessSearch) {
      sessSearch.placeholder = T(
        '搜索会话标题、Subagent 角色或项目名…',
        'Search conversation title, subagent role, or project…'
      );
    }
    const smLabels = { tree: T('任务树', 'Task Tree'), flat: T('平铺', 'Flat') };
    $('session-mode-group')?.querySelectorAll('.text-tab').forEach((b) => {
      if (smLabels[b.dataset.sessMode]) b.textContent = smLabels[b.dataset.sessMode];
    });
    const srLabels = { all: T('全部', 'All'), main: T('主会话', 'Main'), sub: T('子 Agent / 批量', 'Sub / Batch') };
    $('session-role-group')?.querySelectorAll('.text-tab').forEach((b) => {
      if (srLabels[b.dataset.sessRole]) b.textContent = srLabels[b.dataset.sessRole];
    });

    // Pricing modal
    const prTitle = $('pricing-modal-title');
    if (prTitle) prTitle.textContent = T('模型参考单价配置（USD / 1M Tokens）', 'Model Reference Pricing (USD / 1M Tokens)');
    const prReset = $('btn-pricing-reset');
    if (prReset) prReset.textContent = T('恢复默认', 'Reset Defaults');
    const prSave = $('btn-pricing-save');
    if (prSave) prSave.textContent = T('保存并生效', 'Save & Apply');
    const prAdd = $('btn-pricing-add');
    if (prAdd) prAdd.textContent = T('+ 添加自定义模型或关键词规则', '+ Add custom model or keyword rule');
  }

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
    const idx = parseLocalDate(dateKey).getDay();
    return (state.lang === 'en' ? WEEKDAY_EN[idx] : WEEKDAY_CN[idx]) || '';
  }

  function fmtCnShortDate(dateKey, todayKey) {
    if (!dateKey) return '';
    const [, m, d] = dateKey.split('-');
    if (state.lang === 'en') {
      const base = `${Number(m)}/${Number(d)}`;
      if (todayKey && dateKey === todayKey) return `${base} (Today)`;
      return `${base} (${weekdayLabel(dateKey)})`;
    }
    const base = `${Number(m)}月${Number(d)}日`;
    if (todayKey && dateKey === todayKey) return `${base}（今日）`;
    return `${base}（${weekdayLabel(dateKey)}）`;
  }

  function buildApiUrl(path, includeEtag = true, forceRescan = false) {
    const params = new URLSearchParams();
    params.set('range', state.range);
    if (state.selectedDate) params.set('date', state.selectedDate);
    if (state.selectedModel) params.set('model', state.selectedModel);
    if (state.selectedWorkspace) params.set('workspace', state.selectedWorkspace);
    if (state.selectedSource) params.set('source', state.selectedSource);
    if (state.searchQuery) params.set('search', state.searchQuery);
    if (includeEtag && state.etag) params.set('etag', state.etag);
    if (forceRescan) params.set('forceRescan', '1');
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

  async function fetchStats({ force = false, forceRescan = false } = {}) {
    if (!force && statsFetchInFlight) return;
    if (force) state.etag = null;
    statsFetchInFlight = true;
    try {
      const fetcher = window.sidecar?.fetch || fetch;
      const res = await fetcher(buildApiUrl('/api/stats', !force, forceRescan), { method: 'GET' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = await res.json();
      if (raw.unchanged) return;
      const data = hydrateStatsFallback(raw);
      state.etag = data.etag;
      state.stats = data;
      if (!state.userOverrodeLang && (data.savedLang === 'zh' || data.savedLang === 'en')) {
        state.lang = data.savedLang;
      }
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
        `<span class="filter-chip">${T('项目', 'Project')} ${escapeHtml(state.selectedWorkspaceLabel || state.selectedWorkspace)} <button type="button" data-clear="workspace" aria-label="清除项目筛选">×</button></span>`
      );
    }
    if (state.selectedSource) {
      chips.push(
        `<span class="filter-chip">${T('来源', 'Client')} ${escapeHtml(state.selectedSourceLabel || state.selectedSource)} <button type="button" data-clear="source" aria-label="清除来源筛选">×</button></span>`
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
          if (btn.dataset.clear === 'source') {
            state.selectedSource = null;
            state.selectedSourceLabel = null;
          }
          fetchStats({ force: true });
        });
      });
    }
  }

  function renderHero(stats) {
    const t = stats.totals;
    const { totalCost, saved } = computeObjCost(t, stats.byModel);
    const scopeName = state.selectedDate
      ? fmtCnShortDate(state.selectedDate, stats.today)
      : (RANGE_LABELS[state.lang] || RANGE_LABELS.zh)[state.range] || T('当前范围', 'Range');

    const savingsEl = $('kpi-savings-pill');
    if (saved >= 1) {
      savingsEl.textContent = T(`缓存省 ~${fmtUsd(saved)}`, `Cache saved ~${fmtUsd(saved)}`);
      savingsEl.classList.remove('hidden');
    } else {
      savingsEl.classList.add('hidden');
    }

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
        burnEl.textContent = T(
          `近 5h ${fmtShortTok(b5Tokens)}（≈ ${fmtUsd(b5Cost)}）`,
          `5h ${fmtShortTok(b5Tokens)} (≈ ${fmtUsd(b5Cost)})`
        );
        burnEl.classList.remove('hidden');
      } else {
        burnEl.classList.add('hidden');
      }
    }

    const splitEl = $('role-split-pill');
    if (stats.roleSplit && metricVal(t) > 0) {
      const subV = metricVal(stats.roleSplit.subagent);
      const subPct = Math.round((subV / metricVal(t)) * 100);
      if (subPct > 0) {
        splitEl.textContent = T(
          `主对话 ${100 - subPct}% · Subagent ${subPct}%`,
          `Main ${100 - subPct}% · Subagent ${subPct}%`
        );
        splitEl.classList.remove('hidden');
      } else {
        splitEl.classList.add('hidden');
      }
    } else {
      splitEl.classList.add('hidden');
    }

    const inlineCostEl = $('kpi-cost-inline');
    $('kpi-primary-label').textContent = `${scopeName} · ${T('总 Token（含缓存）', 'Total Tokens (incl. cache)')}`;
    $('kpi-primary-value').textContent = fmtShortTok(t.totalTokens);
    if (inlineCostEl) inlineCostEl.textContent = `≈ ${fmtUsd(totalCost)}`;
    $('kpi-primary-sub').textContent = T(
      `不含缓存新增 ${fmtShortTok(t.freshTokens)} · ${fmtNum(t.conversations)} 个会话`,
      `Fresh ${fmtShortTok(t.freshTokens)} · ${fmtNum(t.conversations)} sessions`
    );

    $('kpi-input-value').textContent = fmtShortTok(t.inputTokens);
    $('kpi-input-sub').textContent = `${fmtNum(t.inputTokens)}`;

    $('kpi-cache-value').textContent = fmtShortTok(t.cacheReadTokens);
    $('kpi-cache-sub').textContent = `${T('命中率', 'Hit rate')} ${fmtPct(t.cacheHitRate)}`;

    $('kpi-output-value').textContent = fmtShortTok(t.outputTokens);
    const thinkSuffix =
      typeof t.thinkingShare === 'number' && t.outputTokens > 0
        ? ` · ${T('思考', 'Think')} ${fmtPct(t.thinkingShare)}`
        : '';
    $('kpi-output-sub').textContent = `${fmtNum(t.calls)}${T(' 次', ' calls')}${thinkSuffix}`;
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
                <span>估算 ${fmtUsd(cost)}</span>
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
  // 3A2. Context Window Inspector & Step-by-Step Forensics
  // -------------------------------------------------------------------------
  const ANOMALY_META = {
    cache_drop: { zh: '缓存骤降', en: 'Cache Drop', sev: 'sev-red' },
    idle_ttl_miss: { zh: '空闲过期', en: 'Idle TTL', sev: 'sev-amber' },
    model_switch: { zh: '中途切模型', en: 'Model Switch', sev: '' },
    compaction: { zh: '上下文压缩', en: 'Compaction', sev: 'sev-amber' },
    error: { zh: '报错', en: 'Error', sev: 'sev-red' },
  };
  const anomalyLabel = (k) => ANOMALY_META[k]?.[state.lang] || k;

  let contextFetchInFlight = false;

  async function fetchConversationContext({ force = false } = {}) {
    if (!force && contextFetchInFlight) return;
    contextFetchInFlight = true;
    try {
      const fetcher = window.sidecar?.fetch || fetch;
      const params = new URLSearchParams();
      if (state.contextConvId) params.set('conversationId', state.contextConvId);
      if (!force && state.contextEtag) params.set('etag', state.contextEtag);
      const res = await fetcher(`/api/context?${params.toString()}`, { method: 'GET' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.unchanged) return;
      state.contextData = data;
      state.contextEtag = data.etag || null;
      renderContextInspector(data);
    } catch (err) {
      console.error('Failed to fetch conversation context:', err);
    } finally {
      contextFetchInFlight = false;
    }
  }

  function renderTabPanel(tabName, stats) {
    if (!stats && tabName !== 'context') return;
    if (tabName === 'overview') {
      renderChart(stats);
      renderModelList(stats);
    } else if (tabName === 'tools') {
      renderToolsAndThinking(stats);
    } else if (tabName === 'workspaces') {
      renderWorkspaces(stats);
    } else if (tabName === 'daily') {
      renderDailyList(stats);
    } else if (tabName === 'sessions') {
      renderSessions(stats);
    } else if (tabName === 'context') {
      if (state.contextData) renderContextInspector(state.contextData);
    } else if (tabName === 'codex') {
      if (state.codexData) renderCodexWorkbench();
    }
    state.dirtyTabs.delete(tabName);
  }

  function updateTabBadges(stats) {
    const toolCnt = stats.toolSummary?.totalToolCalls || 0;
    const elTools = $('count-tools');
    if (elTools) elTools.textContent = toolCnt > 0 ? fmtShortTok(toolCnt) : '';
    const elWs = $('count-workspaces');
    if (elWs) elWs.textContent = stats.byWorkspace?.length ? String(stats.byWorkspace.length) : '';
    const elDay = $('count-daily');
    if (elDay) elDay.textContent = stats.byDay?.length ? String(stats.byDay.length) : '';
    const elSess = $('count-sessions');
    if (elSess) {
      const cnt =
        state.sessionMode === 'tree' && Array.isArray(stats.topConversationTrees)
          ? stats.topConversationTrees.length
          : stats.topConversations?.length || 0;
      elSess.textContent = cnt ? String(cnt) : '';
    }
  }

  function switchTab(tabName) {
    if (tabName !== 'codex') {
      state.prevAnalyticsTab = tabName;
    }
    state.tab = tabName;
    const topGrid = document.querySelector('.top-grid');
    if (topGrid) {
      topGrid.classList.toggle('hidden', tabName === 'codex');
      topGrid.classList.toggle('context-compact', tabName === 'context');
      topGrid.classList.toggle('non-overview-tab', tabName !== 'overview');
    }
    // Hide analytics-only topbar controls when focused inside full-screen Codex Migration Workbench
    for (const id of ['btn-pricing', 'btn-copy-md', 'btn-export']) {
      $(id)?.classList.toggle('hidden', tabName === 'codex');
    }
    const cxTopBtn = $('btn-codex-workbench');
    if (cxTopBtn) {
      const inCodex = tabName === 'codex';
      cxTopBtn.classList.toggle('active', inCodex);
      cxTopBtn.textContent = inCodex ? T('← 返回看板', '← Dashboard') : T('Codex 协同', 'Codex Collab');
      cxTopBtn.title = inCodex
        ? T('返回 Token 用量统计看板', 'Back to Token Tracker Dashboard')
        : T('打开 Codex 对话迁移工作台', 'Open Codex Migration Workbench');
    }
    document.querySelectorAll('.view-tab').forEach((b) => {
      const active = b.dataset.tab === tabName;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `tab-${tabName}`);
    });
    if (tabName === 'context') {
      if (state.dirtyTabs.has('context') && state.contextData) {
        renderContextInspector(state.contextData);
        state.dirtyTabs.delete('context');
      }
      fetchConversationContext({ force: !state.contextData });
    } else if (tabName === 'codex') {
      fetchCodexSessions({ force: !state.codexData });
    } else {
      if (state.stats && state.dirtyTabs.has(tabName)) {
        renderTabPanel(tabName, state.stats);
      }
      if (!state.stats) fetchStats({ force: true });
    }
  }

  function inspectConversation(convId) {
    state.contextConvId = convId || null;
    state.contextEtag = null;
    state.contextAnomalyFilter = null;
    switchTab('context');
    fetchConversationContext({ force: true });
  }

  function renderContextCurve(data) {
    const wrap = $('ctx-curve-wrap');
    if (!wrap) return;
    const steps = Array.isArray(data.steps) ? data.steps : [];
    const planners = steps.filter((s) => s.type === 'PLANNER_RESPONSE');
    if (planners.length === 0) {
      wrap.innerHTML = '<div class="empty-state">该会话暂无模型调用记录</div>';
      return;
    }

    const W = 480;
    const H = 136;
    const PAD_L = 38;
    const PAD_R = 32;
    const PLOT_T = 10;
    const PLOT_B = 110;
    const PLOT_W = W - PAD_L - PAD_R;
    const PLOT_H = PLOT_B - PLOT_T;

    const maxObserved = Math.max(...planners.map((s) => s.contextTokens || 0), 10_000);
    const yMax = niceCeilVal(Math.max(maxObserved * 1.08, 50_000));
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
          `<line x1="${x.toFixed(1)}" y1="${PLOT_T}" x2="${x.toFixed(1)}" y2="${PLOT_B}" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="3 2" />`
        );
        markers.push(
          `<circle class="ctx-pt" data-sidx="${idx}" cx="${x.toFixed(1)}" cy="${PLOT_T + 5}" r="4" fill="#f59e0b" />`
        );
        return;
      }
      if (s.type === 'ERROR_MESSAGE') {
        markers.push(
          `<circle class="ctx-pt" data-sidx="${idx}" cx="${x.toFixed(1)}" cy="${PLOT_B - 4}" r="3.5" fill="#ef4444" />`
        );
        return;
      }
      const yc = yCtx(s.contextTokens);
      const yh = yHit(s.cacheHitRate);
      ctxPts.push({ x, y: yc });
      hitPts.push({ x, y: yh });
      if (s.anomalies && s.anomalies.length > 0) {
        const col = s.anomalies.includes('cache_drop')
          ? '#ef4444'
          : s.anomalies.includes('idle_ttl_miss')
            ? '#f59e0b'
            : '#8b5cf6';
        markers.push(
          `<circle class="ctx-pt" data-sidx="${idx}" cx="${x.toFixed(1)}" cy="${yh.toFixed(1)}" r="4.2" fill="${col}" stroke="var(--tt-card)" stroke-width="1.4" />`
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

    const hitRects = steps
      .map((s, idx) => {
        const x = xOf(idx);
        const w = Math.max(4, PLOT_W / Math.max(steps.length, 1));
        return `<rect class="ctx-hit" data-sidx="${idx}" x="${(x - w / 2).toFixed(1)}" y="${PLOT_T}" width="${w.toFixed(1)}" height="${PLOT_H}" fill="transparent" style="cursor:crosshair" />`;
      })
      .join('');

    wrap.innerHTML = `
      <svg class="trend-svg" viewBox="0 0 ${W} ${H}" aria-label="逐轮上下文与缓存命中曲线">
        <defs>
          <linearGradient id="dash-ctx-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#2563eb" stop-opacity="0.24" />
            <stop offset="100%" stop-color="#2563eb" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        <line x1="${PAD_L}" y1="${PLOT_T}" x2="${W - PAD_R}" y2="${PLOT_T}" class="trend-gridline" />
        <line x1="${PAD_L}" y1="${(PLOT_T + PLOT_H / 2).toFixed(1)}" x2="${W - PAD_R}" y2="${(PLOT_T + PLOT_H / 2).toFixed(1)}" class="trend-gridline" />
        <line x1="${PAD_L}" y1="${PLOT_B}" x2="${W - PAD_R}" y2="${PLOT_B}" class="trend-baseline" />
        ${compactY !== null ? `<line x1="${PAD_L}" y1="${compactY.toFixed(1)}" x2="${W - PAD_R}" y2="${compactY.toFixed(1)}" stroke="#f59e0b" stroke-opacity="0.55" stroke-dasharray="4 3" /><text x="${W - PAD_R - 4}" y="${Math.max(PLOT_T + 10, compactY - 4).toFixed(1)}" text-anchor="end" style="font-size:9.5px;fill:#d97706;font-weight:600">${fmtShortTok(compactAt)} ${T('压缩线', 'compact')}</text>` : ''}
        ${ctxArea ? `<path d="${ctxArea}" fill="url(#dash-ctx-grad)" />` : ''}
        ${ctxLine ? `<path d="${ctxLine}" fill="none" stroke="#2563eb" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />` : ''}
        ${hitLine ? `<path d="${hitLine}" fill="none" stroke="#10b981" stroke-width="1" stroke-opacity="0.35" stroke-dasharray="3 2" stroke-linecap="round" stroke-linejoin="round" />` : ''}
        ${markers.join('')}
        <text x="${PAD_L - 5}" y="${PLOT_T + 3.5}" text-anchor="end" class="trend-axis-text">${fmtShortTok(yMax)}</text>
        <text x="${PAD_L - 5}" y="${(PLOT_T + PLOT_H / 2 + 3.5).toFixed(1)}" text-anchor="end" class="trend-axis-text">${fmtShortTok(yMax / 2)}</text>
        <text x="${PAD_L - 5}" y="${PLOT_B + 3.5}" text-anchor="end" class="trend-axis-text">0</text>
        <text x="${W - PAD_R + 5}" y="${PLOT_T + 3.5}" text-anchor="start" class="trend-axis-text" style="fill:#10b981">100%</text>
        <text x="${W - PAD_R + 5}" y="${PLOT_B + 3.5}" text-anchor="start" class="trend-axis-text" style="fill:#10b981">0%</text>
        <text x="${PAD_L}" y="128" text-anchor="start" class="trend-axis-text">Step #${steps[0]?.stepIndex ?? 0}</text>
        <text x="${W - PAD_R}" y="128" text-anchor="end" class="trend-axis-text">Step #${steps[steps.length - 1]?.stepIndex ?? steps.length}</text>
        ${hitRects}
      </svg>
    `;

    wrap.querySelectorAll('.ctx-hit, .ctx-pt').forEach((el) => {
      const s = steps[Number(el.getAttribute('data-sidx'))];
      if (!s) return;
      el.addEventListener('mouseenter', (ev) => {
        const tip = $('tooltip');
        if (s.type === 'CHECKPOINT' || s.type === 'ERROR_MESSAGE') {
          tip.innerHTML = `
            <div class="tooltip-title">Step #${s.stepIndex} · ${escapeHtml(s.timeLabel || '')}</div>
            <div class="tooltip-empty"><strong>${escapeHtml(s.note || s.type)}</strong></div>
          `;
        } else {
          const anoms = (s.anomalies || []).map((a) => anomalyLabel(a)).join(' / ');
          tip.innerHTML = `
            <div class="tooltip-title">Step #${s.stepIndex} · ${escapeHtml(s.timeLabel || '')}</div>
            <div class="tooltip-hero">
              <span class="tooltip-hero-num">${fmtShortTok(s.contextTokens)}</span>
              <span class="tooltip-hero-sub">${T('上下文 · 命中', 'Ctx · Hit')} ${fmtPct(s.cacheHitRate)}</span>
            </div>
            <div class="tooltip-kv">
              <div class="tooltip-row"><span>${T('模型', 'Model')}</span><span>${escapeHtml(s.modelDisplayName)}</span></div>
              <div class="tooltip-row"><span>${T('未缓存 / 缓存', 'Uncached / Cache')}</span><span>${fmtShortTok(s.inputTokens)} / ${fmtShortTok(s.cacheReadTokens)}</span></div>
              <div class="tooltip-row"><span>${T('输出 (思考)', 'Output (Think)')}</span><span>${fmtShortTok(s.outputTokens)} (${fmtShortTok(s.thinkingTokens)})</span></div>
              ${s.tools?.length ? `<div class="tooltip-row"><span>${T('工具', 'Tools')}</span><span>${escapeHtml(s.tools.slice(0, 3).join(', '))}</span></div>` : ''}
              ${anoms ? `<div class="tooltip-row" style="color:#ef4444"><span>${T('异常', 'Alert')}</span><strong>${escapeHtml(anoms)}</strong></div>` : ''}
            </div>
          `;
        }
        tip.classList.remove('hidden');
        positionTooltip(ev);
      });
      el.addEventListener('mousemove', positionTooltip);
      el.addEventListener('mouseleave', hideTooltip);
    });
  }

  function renderContextStepLedger(data) {
    const spikesBar = $('ctx-spikes-bar');
    if (spikesBar) {
      const spikes = Array.isArray(data.topContextSpikes) ? data.topContextSpikes.slice(0, 4) : [];
      if (spikes.length === 0) {
        spikesBar.classList.add('hidden');
        spikesBar.innerHTML = '';
      } else {
        spikesBar.classList.remove('hidden');
        spikesBar.innerHTML =
          `<span class="ctx-spikes-lbl">${T('单步膨胀元凶 Top', 'Top Context Spikes')}</span>` +
          spikes
            .map((sp) => {
              const shortLbl = sp.label.length > 34 ? sp.label.slice(0, 33) + '…' : sp.label;
              return `<button type="button" class="ctx-spike-chip" data-jump-step="${sp.stepIndex}" title="Step #${sp.stepIndex} · ${escapeHtml(sp.label)} → ${fmtShortTok(sp.contextTokens)}">#${sp.stepIndex} ${escapeHtml(shortLbl)} <strong>+${fmtShortTok(sp.deltaTokens)}</strong></button>`;
            })
            .join('');
        spikesBar.querySelectorAll('[data-jump-step]').forEach((btn) => {
          btn.addEventListener('click', () => {
            if (state.contextAnomalyFilter) {
              state.contextAnomalyFilter = null;
              renderContextStepLedger(data);
            }
            const targetIdx = btn.dataset.jumpStep;
            const row = document.querySelector(`#ctx-steps-table .ctx-step-row[data-step-idx="${targetIdx}"]`);
            if (row) {
              row.scrollIntoView({ behavior: 'smooth', block: 'center' });
              row.classList.add('spike-flash');
              setTimeout(() => row.classList.remove('spike-flash'), 1600);
            }
          });
        });
      }
    }

    const barEl = $('ctx-anomaly-bar');
    const tableEl = $('ctx-steps-table');
    if (!barEl || !tableEl) return;

    const steps = Array.isArray(data.steps) ? data.steps : [];
    const ac = data.anomalyCounts || {};
    const keys = ['cache_drop', 'idle_ttl_miss', 'model_switch', 'compaction', 'error'];

    const chips = [
      `<button type="button" class="anom-chip${!state.contextAnomalyFilter ? ' active' : ''}" data-anom="">${T('全部', 'All')} ${steps.length}</button>`,
    ];
    for (const k of keys) {
      if ((ac[k] || 0) > 0) {
        const m = ANOMALY_META[k];
        const act = state.contextAnomalyFilter === k ? ' active' : '';
        chips.push(
          `<button type="button" class="anom-chip ${m.sev}${act}" data-anom="${k}">${anomalyLabel(k)} ${ac[k]}</button>`
        );
      }
    }
    barEl.innerHTML = chips.join('');
    barEl.querySelectorAll('button[data-anom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.contextAnomalyFilter = btn.dataset.anom || null;
        renderContextStepLedger(data);
      });
    });

    const filtered = state.contextAnomalyFilter
      ? steps.filter(
          (s) => Array.isArray(s.anomalies) && s.anomalies.includes(state.contextAnomalyFilter)
        )
      : steps;

    if (filtered.length === 0) {
      tableEl.innerHTML = `<div class="empty-state">${T('无匹配的轮次记录', 'No matching steps')}</div>`;
      return;
    }

    const spikeSet = new Set((data.topContextSpikes || []).map((sp) => sp.stepIndex));
    const revFiltered = [...filtered].reverse();
    const recentSlice = revFiltered.slice(0, 80);
    const shownSet = new Set(recentSlice.map((s) => s.stepIndex));
    // Always append pinned Top Context Spike steps that occurred earlier than the last 80 turns so spike chips always jump accurately
    if (!state.contextAnomalyFilter && spikeSet.size > 0) {
      for (const s of revFiltered.slice(80)) {
        if (spikeSet.has(s.stepIndex) && !shownSet.has(s.stepIndex)) {
          recentSlice.push(s);
          shownSet.add(s.stepIndex);
        }
      }
    }
    tableEl.innerHTML = recentSlice
      .map((s) => {
        const isCkpt = s.type === 'CHECKPOINT';
        const hasAnom = Array.isArray(s.anomalies) && s.anomalies.length > 0;
        const rowCls = isCkpt ? ' is-ckpt' : hasAnom ? ' has-anom' : '';
        const anomBadges = (s.anomalies || [])
          .map((a) => `<span class="anom-tag ${a}">${escapeHtml(anomalyLabel(a))}</span>`)
          .join('');
        if (s.type === 'CHECKPOINT' || s.type === 'ERROR_MESSAGE') {
          return `
            <div class="ctx-step-row${rowCls}" data-step-idx="${s.stepIndex}">
              <div class="ctx-step-l">
                <span class="ctx-step-num">#${s.stepIndex}</span>
                ${anomBadges}
                <span class="ctx-step-desc" title="${escapeHtml(s.note || '')}">${escapeHtml(s.note || s.type)}</span>
              </div>
              <div class="ctx-step-r"><span class="section-hint">${escapeHtml(s.timeLabel || '')}</span></div>
            </div>
          `;
        }
        const toolsStr = s.tools?.length ? ` · ${s.tools.slice(0, 2).join(', ')}` : '';
        const gapStr = s.gapSec >= 300 ? ` · 间隔${Math.round(s.gapSec / 60)}m` : '';
        const desc = `${s.timeLabel || ''} · ${s.modelDisplayName}${toolsStr}${gapStr}`;
        return `
          <div class="ctx-step-row${rowCls}" data-step-idx="${s.stepIndex}">
            <div class="ctx-step-l">
              <span class="ctx-step-num">#${s.stepIndex}</span>
              ${anomBadges}
              <span class="ctx-step-desc" title="${escapeHtml(desc)}">${escapeHtml(desc)}</span>
            </div>
            <div class="ctx-step-r">
              <strong>${fmtShortTok(s.contextTokens)}</strong>
              <span class="section-hint">命中 ${fmtPct(s.cacheHitRate)}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderContextInspector(data) {
    if (!data || !data.found) {
      const gb = $('ctx-gauge-block');
      if (gb) gb.innerHTML = `<div class="empty-state">${escapeHtml(data?.error || T('暂无可分析的对话日志', 'No conversation transcript available'))}</div>`;
      return;
    }

    const c = data.context || {};
    const badgeEl = $('ctx-model-badge');
    if (badgeEl) badgeEl.textContent = data.modelDisplayName || data.model || 'Unknown';
    const stepsBadge = $('ctx-steps-badge');
    if (stepsBadge) {
      stepsBadge.textContent = T(
        `${data.totalSteps || 0} 步 · ${data.usedFullTranscript ? '完整日志' : '精简日志'}`,
        `${data.totalSteps || 0} steps · ${data.usedFullTranscript ? 'Full log' : 'Compact log'}`
      );
    }

    // Populate conversation selector (main conversations + Codex only; excludes subagents)
    const sel = $('ctx-conv-select');
    if (sel) {
      const list = (Array.isArray(data.recentConversations) ? data.recentConversations : []).filter(
        (item) => !item.isSubagent
      );
      const agyItems = list.filter((item) => item.source !== 'codex' && !String(item.conversationId || '').startsWith('codex:'));
      const codexItems = list.filter((item) => item.source === 'codex' || String(item.conversationId || '').startsWith('codex:'));
      const isAutoFollow = !state.contextManualPinned;
      const isSidecarAuto = Boolean(window.__TOKEN_TRACKER_MCP__?.isSidecar && window.__TOKEN_TRACKER_MCP__?.getNativeConversationId?.());
      const autoLabel = isSidecarAuto
        ? T('🔒 自动锁定当前窗口', '🔒 Auto-locked active chat')
        : T('自动跟踪最新对话', 'Auto-follow latest chat');
      const opts = [
        `<option value="__latest__"${isAutoFollow ? ' selected' : ''}>${autoLabel} — ${escapeHtml(data.title || data.conversationId.slice(0, 8))}</option>`,
      ];
      let hasPinned = isAutoFollow;
      const buildOpt = (item, prefix = '') => {
        const isSel = !isAutoFollow && state.contextConvId === item.conversationId;
        if (isSel) hasPinned = true;
        const ws = item.workspaceName ? ` · ${item.workspaceName}` : '';
        return `<option value="${escapeHtml(item.conversationId)}"${isSel ? ' selected' : ''}>${escapeHtml(prefix + (item.title || item.conversationId.slice(0, 8)) + ws)}</option>`;
      };
      if (agyItems.length > 0) {
        opts.push(`<optgroup label="Antigravity">${agyItems.map((i) => buildOpt(i)).join('')}</optgroup>`);
      }
      if (codexItems.length > 0) {
        opts.push(`<optgroup label="Codex">${codexItems.map((i) => buildOpt(i, '[Codex] ')).join('')}</optgroup>`);
      }
      if (!hasPinned && state.contextConvId) {
        opts.push(
          `<option value="${escapeHtml(data.conversationId)}" selected>${escapeHtml(data.title || data.conversationId.slice(0, 12))}</option>`
        );
      }
      sel.innerHTML = opts.join('');
    }

    // Render Gauge Block
    const usedPct = (c.usedRatio || 0) * 100;
    const sevCls = usedPct >= 85 ? ' danger' : usedPct >= 70 ? ' warn' : '';
    const limit = Math.max(c.effectiveLimit || 1, c.currentTokens || 1);
    const segsHtml = (data.breakdown || [])
      .filter((b) => b.tokens > 0)
      .map((b) => {
        const wPct = Math.max(0.4, (b.tokens / limit) * 100).toFixed(2);
        return `<div class="ctx-stacked-seg" style="width:${wPct}%;background:${b.color}" data-bkey="${b.key}"></div>`;
      })
      .join('');

    const gaugeBlock = $('ctx-gauge-block');
    if (gaugeBlock) {
      const ttlInfo = (() => {
        if (!c.lastCallTsMs) return { text: '', cls: '' };
        const rem = (c.cacheTtlSec || 300) - Math.max(0, Math.floor((Date.now() - c.lastCallTsMs) / 1000));
        if (rem <= 0) return { text: T('已过 TTL', 'TTL expired'), cls: ' expired' };
        const m = Math.floor(rem / 60);
        const s = String(rem % 60).padStart(2, '0');
        return { text: T(`缓存剩余 ${m}m ${s}s`, `Cache ${m}m ${s}s`), cls: rem < 60 ? ' warn' : '' };
      })();
      gaugeBlock.innerHTML = `
        <div class="ctx-gauge-top">
          <div class="ctx-gauge-nums">
            <span class="ctx-gauge-val">${fmtShortTok(c.currentTokens)}</span>
            <span class="ctx-gauge-limit">/ ${fmtShortTok(c.effectiveLimit)} ${T('自动压缩线', 'compact')} (${usedPct.toFixed(1)}%)</span>
          </div>
          <span class="ctx-rem-pill${sevCls}">${T(`距自动压缩还剩 ${fmtShortTok(c.remainingToCompact)}`, `${fmtShortTok(c.remainingToCompact)} left before compact`)}</span>
        </div>
        <div class="ctx-stacked-track" id="ctx-stacked-track">${segsHtml}</div>
        <div class="ctx-meta-strip">
          ${ttlInfo.text ? `<span id="ctx-ttl-pill" class="ctx-ttl-pill${ttlInfo.cls}">${escapeHtml(ttlInfo.text)}</span><span>·</span>` : ''}
          <span>${T('原生窗口', 'Native')} <strong>${fmtShortTok(c.apiWindow)}</strong></span>
          <span>·</span>
          <span>${T('最新命中', 'Hit')} <strong>${fmtPct(c.latestCacheHitRate)}</strong></span>
          <span>·</span>
          <span>${T('已压缩', 'Compacts')} <strong>${c.compactionCount || 0}</strong>${T(' 次', '')}</span>
          <span>·</span>
          <span>${T('历史峰值', 'Peak')} <strong>${fmtShortTok(c.peakContextTokens)}</strong></span>
          ${data.workspaceName ? `<span>·</span><span>📁 ${escapeHtml(data.workspaceName)}</span>` : ''}
        </div>
      `;

      gaugeBlock.querySelectorAll('.ctx-stacked-seg[data-bkey]').forEach((seg) => {
        const item = (data.breakdown || []).find((b) => b.key === seg.dataset.bkey);
        if (!item) return;
        const lbl = state.lang === 'en' ? CAT_LABELS_EN[item.key] || item.label : item.label;
        seg.addEventListener('mouseenter', (ev) => {
          const tip = $('tooltip');
          tip.innerHTML = `
            <div class="tooltip-title">${escapeHtml(lbl)}${item.estimated ? T('（估算）', ' (est.)') : ''}</div>
            <div class="tooltip-hero">
              <span class="tooltip-hero-num">${fmtShortTok(item.tokens)}</span>
              <span class="tooltip-hero-sub">${T('占当前', 'Share')} ${fmtPct(item.shareOfContext)}</span>
            </div>
            <div class="tooltip-kv">
              <div class="tooltip-row"><span>${T('精确估算值', 'Tokens')}</span><strong>${fmtNum(item.tokens)} tok</strong></div>
              <div class="tooltip-row"><span>${T('占压缩线比例', '% of Limit')}</span><span>${fmtPct(item.shareOfLimit)}</span></div>
            </div>
          `;
          tip.classList.remove('hidden');
          positionTooltip(ev);
        });
        seg.addEventListener('mousemove', positionTooltip);
        seg.addEventListener('mouseleave', hideTooltip);
      });
    }

    // Breakdown list + expandable active tool-result & Turn-0 startup audit pills
    const bdEl = $('ctx-breakdown-list');
    if (bdEl) {
      const items = (data.breakdown || []).filter((b) => b.tokens > 0 || b.key === 'user_rules');
      const topTools = Array.isArray(data.activeToolBreakdown) ? data.activeToolBreakdown : [];
      const audit = data.staticAudit || {};
      const auditChipsFor = (key) => {
        if (key === 'skills' && Array.isArray(audit.skills) && audit.skills.length > 0) {
          return audit.skills.slice(0, 10).map(
            (s) =>
              `<span class="ctx-tool-pill" title="${escapeHtml(s.source)} · ${T('完整文档约', 'full')} ${fmtShortTok(s.fullFileTokens)} tok">${escapeHtml(s.name)} ${fmtShortTok(s.tokens)}</span>`
          );
        }
        if (key === 'mcp_catalog' && Array.isArray(audit.mcpServers) && audit.mcpServers.length > 0) {
          return audit.mcpServers.slice(0, 10).map(
            (m) =>
              `<span class="ctx-tool-pill" title="${m.toolCount} ${T('个工具', 'tools')}">${escapeHtml(m.name)} (${m.toolCount}) ${fmtShortTok(m.tokens)}</span>`
          );
        }
        if (key === 'user_rules' && Array.isArray(audit.rules) && audit.rules.length > 0) {
          return audit.rules.slice(0, 10).map(
            (r) => `<span class="ctx-tool-pill" title="${escapeHtml(r.scope)}">${escapeHtml(r.name)} ${fmtShortTok(r.tokens)}</span>`
          );
        }
        return [];
      };
      bdEl.innerHTML = items
        .map((b) => {
          const lbl = state.lang === 'en' ? CAT_LABELS_EN[b.key] || b.label : b.label;
          const aChips = auditChipsFor(b.key);
          const isExpandable = aChips.length > 0;
          const isOpen = isExpandable && state.expandedStaticAudit.has(b.key);
          let bloatHtml = '';
          if (b.key === 'tool_results' && topTools.length > 0) {
            bloatHtml = `<div class="ctx-tool-bloat">${topTools
              .slice(0, 8)
              .map(
                (t) =>
                  `<span class="ctx-tool-pill" title="${t.count}x · ${fmtPct(t.shareOfContext)}">${escapeHtml(t.name)} ${fmtShortTok(t.tokens)}</span>`
              )
              .join('')}</div>`;
          } else if (isOpen) {
            bloatHtml = `<div class="ctx-tool-bloat">${aChips.join('')}</div>`;
          }
          return `
            <div class="ctx-bd-row${isExpandable ? ' is-expandable' : ''}"${isExpandable ? ` data-audit-key="${b.key}" title="${T('点击展开/收起启动上下文膨胀明细', 'Click to expand startup context audit')}"` : ''}>
              <div class="ctx-bd-left">
                <span class="swatch" style="background:${b.color}"></span>
                <span class="ctx-bd-name">${escapeHtml(lbl)}</span>
                ${b.estimated ? `<span class="ctx-est-badge">${T('估算', 'est.')}</span>` : ''}
                ${isExpandable ? `<span class="section-hint" style="font-size:10px">${isOpen ? '▾' : '▸'}</span>` : ''}
              </div>
              <div class="ctx-bd-right">
                <strong>${fmtShortTok(b.tokens)}</strong>
                <span class="model-share">${fmtPct(b.shareOfContext)}</span>
              </div>
            </div>
            ${bloatHtml}
          `;
        })
        .join('');
      bdEl.querySelectorAll('.ctx-bd-row[data-audit-key]').forEach((row) => {
        row.addEventListener('click', () => {
          const k = row.dataset.auditKey;
          if (state.expandedStaticAudit.has(k)) state.expandedStaticAudit.delete(k);
          else state.expandedStaticAudit.add(k);
          renderContextInspector(data);
        });
      });
    }

    renderContextCurve(data);
    renderContextStepLedger(data);
  }

  // -------------------------------------------------------------------------
  // 3A3. Tools & Thinking Share Panel
  // -------------------------------------------------------------------------
  const TOOL_CAT_LABELS = { builtin: '内置', mcp: 'MCP', subagent: '子代理' };

  function renderToolsAndThinking(stats) {
    const t = stats.totals || {};
    const outTotal = Math.max(t.outputTokens || 0, 0);
    const thinkTok = t.thinkingTokens || 0;
    const tcTok = t.toolCallTokens || 0;
    const replyTok = t.replyTokens || 0;

    const countEl = $('count-tools');
    if (countEl) {
      const cnt = stats.toolSummary?.totalToolCalls || 0;
      countEl.textContent = cnt > 0 ? fmtShortTok(cnt) : '';
    }

    const badgeEl = $('thinking-badge');
    if (badgeEl) badgeEl.textContent = outTotal > 0 ? `思考占比 ${fmtPct(t.thinkingShare)}` : '无输出';

    const specEl = $('thinking-spectrum');
    const kpisEl = $('thinking-kpis');
    const modelsEl = $('thinking-models');

    if (outTotal <= 0) {
      if (specEl) specEl.classList.add('hidden');
      if (kpisEl) kpisEl.innerHTML = '';
      if (modelsEl) modelsEl.innerHTML = '<div class="empty-state">当前时间范围内暂无模型输出数据</div>';
    } else {
      const pThink = (thinkTok / outTotal) * 100;
      const pTc = (tcTok / outTotal) * 100;
      const pReply = (replyTok / outTotal) * 100;
      if (specEl) {
        specEl.classList.remove('hidden');
        specEl.innerHTML = [
          thinkTok > 0 ? `<div class="spectrum-seg" style="width:${pThink.toFixed(2)}%;background:#8b5cf6" title="思考: ${pThink.toFixed(1)}%"></div>` : '',
          tcTok > 0 ? `<div class="spectrum-seg" style="width:${pTc.toFixed(2)}%;background:#2563eb" title="工具调用: ${pTc.toFixed(1)}%"></div>` : '',
          replyTok > 0 ? `<div class="spectrum-seg" style="width:${pReply.toFixed(2)}%;background:#10b981" title="正文回复: ${pReply.toFixed(1)}%"></div>` : '',
        ].join('');
      }
      if (kpisEl) {
        kpisEl.innerHTML = `
          <div class="think-kpi">
            <div class="think-kpi-head"><span class="swatch" style="background:#8b5cf6"></span>思考 Thinking</div>
            <div class="think-kpi-val">${fmtShortTok(thinkTok)}</div>
            <div class="think-kpi-sub">占输出 ${pThink.toFixed(1)}%</div>
          </div>
          <div class="think-kpi">
            <div class="think-kpi-head"><span class="swatch" style="background:#2563eb"></span>工具调用参数</div>
            <div class="think-kpi-val">${fmtShortTok(tcTok)}</div>
            <div class="think-kpi-sub">占输出 ${pTc.toFixed(1)}%</div>
          </div>
          <div class="think-kpi">
            <div class="think-kpi-head"><span class="swatch" style="background:#10b981"></span>正文回复</div>
            <div class="think-kpi-val">${fmtShortTok(replyTok)}</div>
            <div class="think-kpi-sub">占输出 ${pReply.toFixed(1)}%</div>
          </div>
        `;
      }
      if (modelsEl) {
        const models = [...(stats.byModel || [])]
          .filter((m) => (m.outputTokens || 0) > 0)
          .sort((a, b) => (b.outputTokens || 0) - (a.outputTokens || 0))
          .slice(0, 10);
        modelsEl.innerHTML = models
          .map((m) => {
            const mo = m.outputTokens || 1;
            const mt = ((m.thinkingTokens || 0) / mo) * 100;
            const mtc = ((m.toolCallTokens || 0) / mo) * 100;
            const mr = ((m.replyTokens || 0) / mo) * 100;
            return `
              <div class="think-model-row">
                <div class="think-model-top">
                  <span class="model-identity"><span class="swatch" style="background:${colorForModel(m.model)}"></span><span class="model-title">${escapeHtml(m.displayName)}</span></span>
                  <span><strong>${T('思考占比', 'Think')} ${mt.toFixed(1)}%</strong> · ${T('输出', 'Out')} ${fmtShortTok(m.outputTokens)}</span>
                </div>
                <div class="think-micro-bar">
                  ${mt > 0 ? `<div style="width:${mt.toFixed(1)}%;background:#8b5cf6"></div>` : ''}
                  ${mtc > 0 ? `<div style="width:${mtc.toFixed(1)}%;background:#2563eb"></div>` : ''}
                  ${mr > 0 ? `<div style="width:${mr.toFixed(1)}%;background:#10b981"></div>` : ''}
                </div>
              </div>
            `;
          })
          .join('');
      }
    }

    // Tool calls ranking
    const totalBadge = $('tools-total-badge');
    const listEl = $('tools-list');
    const summary = stats.toolSummary || { totalToolCalls: 0, uniqueTools: 0 };
    if (totalBadge) {
      totalBadge.textContent = `${fmtNum(summary.totalToolCalls)} 次 · ${summary.uniqueTools} 种`;
    }
    if (!listEl) return;

    const allTools = Array.isArray(stats.byTool) ? stats.byTool : [];
    const filtered =
      state.toolCategory === 'all'
        ? allTools
        : allTools.filter((item) => item.category === state.toolCategory);

    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="empty-state">该分类下暂无工具调用记录</div>';
      return;
    }

    const maxCalls = Math.max(filtered[0]?.calls || 1, 1);
    listEl.innerHTML = filtered
      .slice(0, 25)
      .map((item) => {
        const barPct = Math.max(2, (item.calls / maxCalls) * 100).toFixed(1);
        const catColor =
          item.category === 'mcp' ? '#ec4899' : item.category === 'subagent' ? '#8b5cf6' : '#2563eb';
        return `
          <div class="model-row" style="cursor:default">
            <div class="model-row-top">
              <div class="model-identity">
                <span class="swatch" style="background:${catColor}"></span>
                <span class="tool-name-mono" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
                <span class="tool-cat-badge ${item.category}">${TOOL_CAT_LABELS[item.category] || item.category}</span>
              </div>
              <div class="model-nums">
                <span class="model-primary-val">${fmtNum(item.calls)} 次</span>
                <span class="model-share">${fmtPct(item.shareOfCalls)}</span>
              </div>
            </div>
            <div class="model-row-sub">
              <div class="model-meta-items">
                <span>${fmtNum(item.conversations)} 个会话</span>
                <span>·</span>
                <span>关联消耗 ${fmtShortTok(item.totalTokens)}</span>
                <span>·</span>
                <span>~${fmtUsd(item.estCostUsd)}</span>
              </div>
              <span>${fmtNum(item.turns)} 轮</span>
            </div>
            <div class="session-bar-track" style="margin-left:17px;width:calc(100% - 17px)">
              <div class="session-bar-fill" style="width:${barPct}%;background:${catColor}"></div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // -------------------------------------------------------------------------
  // 3B. Workspaces / Projects Breakdown (P0-3)
  // -------------------------------------------------------------------------
  function renderSources(stats) {
    const pillsEl = $('source-pills');
    const cardEl = $('sources-card');
    if (!pillsEl || !cardEl) return;
    const sources = Array.isArray(stats.bySource) ? stats.bySource : [];
    const avail = Array.isArray(stats.availableSources) ? stats.availableSources : [];
    if (sources.length === 0 && avail.length === 0) {
      cardEl.classList.add('hidden');
      return;
    }
    cardEl.classList.remove('hidden');
    const byKey = new Map(sources.map((s) => [s.source, s]));
    const list = avail.length > 0 ? avail : sources.map((s) => ({ source: s.source, label: s.label }));
    pillsEl.innerHTML = list
      .map((item) => {
        const sObj = byKey.get(item.source);
        const selCls = state.selectedSource === item.source ? ' selected' : '';
        const tokStr = sObj ? fmtShortTok(sObj.totalTokens) : '0';
        const usdStr = sObj ? fmtUsd(computeObjCost(sObj).cost) : '$0.00';
        const col =
          item.source === 'claude-code'
            ? '#f59e0b'
            : item.source === 'codex-cli'
              ? '#10b981'
              : item.source === 'antigravity-cli'
                ? '#8b5cf6'
                : '#2563eb';
        return `
          <button type="button" class="source-pill-card${selCls}" data-src="${escapeHtml(item.source)}" data-src-label="${escapeHtml(item.label)}">
            <span class="swatch" style="background:${col}"></span>
            <strong>${escapeHtml(item.label)}</strong>
            <span class="source-pill-meta">${tokStr} · ${usdStr}</span>
          </button>
        `;
      })
      .join('');

    pillsEl.querySelectorAll('button[data-src]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const src = btn.dataset.src;
        if (state.selectedSource === src) {
          state.selectedSource = null;
          state.selectedSourceLabel = null;
        } else {
          state.selectedSource = src;
          state.selectedSourceLabel = btn.dataset.srcLabel;
        }
        fetchStats({ force: true });
      });
    });
  }

  function renderWorkspaces(stats) {
    renderSources(stats);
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
                <span>估算 ${fmtUsd(cost)}</span>
                <span>·</span>
                <span>缓存 ${fmtPct(w.cacheHitRate)}</span>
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
    container.querySelectorAll('button[data-inspect-conv]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        inspectConversation(btn.dataset.inspectConv);
      });
    });
    container.querySelectorAll('.session-item[data-inspect-conv]').forEach((row) => {
      row.addEventListener('click', (ev) => {
        if (ev.target.closest('button')) return;
        inspectConversation(row.dataset.inspectConv);
      });
    });
    container.querySelectorAll('button[data-handoff-conv]').forEach((btn) => {
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const convId = btn.dataset.handoffConv;
        if (!convId || !window.__TOKEN_TRACKER_MCP__?.copyMarkdown) return;
        const prev = btn.textContent;
        btn.textContent = '…';
        try {
          const ok = await window.__TOKEN_TRACKER_MCP__.copyMarkdown({
            mode: 'handoff',
            lang: state.lang,
            conversationId: convId,
          });
          if (ok) {
            btn.textContent = '✓';
            setTimeout(() => {
              btn.textContent = prev;
            }, 1400);
            return;
          }
        } finally {
          if (btn.textContent === '…') btn.textContent = prev;
        }
      });
    });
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
      if (state.sessionRole === 'main') {
        trees = trees.filter((t) => !t.isBatchGroup);
      } else if (state.sessionRole === 'sub') {
        trees = trees.filter((t) => t.isBatchGroup || (t.subagentCount || 0) > 0);
      }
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
      $('sessions-hint').textContent = T('按总 Token 排序', 'Sorted by total tokens');

      if (trees.length === 0) {
        el.innerHTML = `<div class="empty-state">${q ? T('未找到匹配该关键词的会话', 'No matching conversations') : T('暂无会话记录', 'No conversations')}</div>`;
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

          const targetConvId = tNode.primaryConversationId || tNode.conversationId;
          const hasSubs = (tNode.subagentCount || 0) > 0;
          const expanded = state.expandedTrees.has(tNode.conversationId);
          let subBadgeHtml = '';
          if (tNode.isBatchGroup) {
            subBadgeHtml = `<button type="button" class="tree-toggle-pill" data-toggle-tree="${escapeHtml(tNode.conversationId)}">${expanded ? '▾' : '▸'} ${T(`批量 ×${tNode.batchCount}`, `Batch ×${tNode.batchCount}`)}</button>`;
          } else if (hasSubs) {
            const subTotalV = tNode.subagentTotals
              ? metricVal(tNode.subagentTotals)
              : tNode.subagents.reduce((acc, s) => acc + metricVal(s), 0);
            const subSharePct = v > 0 ? Math.round((subTotalV / v) * 100) : 0;
            subBadgeHtml = `<button type="button" class="tree-toggle-pill" data-toggle-tree="${escapeHtml(tNode.conversationId)}">${expanded ? '▾' : '▸'} ${tNode.subagentCount} ${T('个 Subagent · 占', 'subagents ·')} ${subSharePct}%</button>`;
          }

          let childrenHtml = '';
          if (hasSubs && expanded) {
            const selfV = metricVal(tNode.self);
            const selfRow =
              !tNode.isBatchGroup && (tNode.self?.calls || 0) > 0
                ? `
                  <div class="tree-child-row">
                    <div class="tree-child-left">
                      <span class="sub-tag">${T('主对话', 'Main')}</span>
                      <span class="tree-child-name">${T(`主会话本体直接调用（${fmtNum(tNode.self.calls)} 次）`, `Direct main turns (${fmtNum(tNode.self.calls)} calls)`)}</span>
                    </div>
                    <div class="tree-child-right">
                      <strong>${fmtScalarVal(selfV)}</strong>
                      <button type="button" class="jump-btn" style="width:22px;height:22px;font-size:11px" data-open-conv="${escapeHtml(targetConvId)}" title="${T('打开主会话', 'Open session')}">↗</button>
                    </div>
                  </div>`
                : '';

            const groups = Array.isArray(tNode.subagentGroups)
              ? tNode.subagentGroups
              : fallbackGroupSubagents(tNode.subagents);

            const groupRows = groups
              .map((g) => {
                const isMulti = g.count > 1;
                const tagText = tNode.isBatchGroup
                  ? T('实例', 'Run')
                  : isMulti
                    ? `×${g.count}`
                    : T('子 Agent', 'Sub');
                const labelText = isMulti
                  ? `${g.role}（${T(`共 ${g.count} 个实例 · ${fmtNum(g.calls)} 次调用`, `${g.count} runs · ${fmtNum(g.calls)} calls`)}）`
                  : `${g.sampleTitle || g.role}`;
                return `
                  <div class="tree-child-row">
                    <div class="tree-child-left">
                      <span class="sub-tag">${escapeHtml(tagText)}</span>
                      <span class="tree-child-name" title="${escapeHtml(labelText)}">${escapeHtml(labelText)}</span>
                    </div>
                    <div class="tree-child-right">
                      <strong>${fmtScalarVal(metricVal(g))}</strong>
                      <button type="button" class="jump-btn" style="width:22px;height:22px;font-size:11px" data-open-conv="${escapeHtml(g.topConversationId)}" title="${T('打开该会话', 'Open session')}">↗</button>
                    </div>
                  </div>`;
              })
              .join('');

            childrenHtml = `<div class="tree-children">${selfRow}${groupRows}</div>`;
          }

          return `
            <div class="session-tree-group">
              <div class="session-item inspectable" data-inspect-conv="${escapeHtml(targetConvId)}" title="${T('点击查看该会话的上下文占比与逐轮掉缓存诊断', 'Click to inspect context breakdown & cache forensics')}">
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
                    <span>${fmtNum(tNode.calls)} ${T('次', 'calls')}</span>
                    <span>·</span>
                    <span>${T('缓存', 'Hit')} ${fmtPct(tNode.cacheHitRate)}</span>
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
                  <button type="button" class="inspect-btn" data-inspect-conv="${escapeHtml(targetConvId)}" title="${T('查看上下文窗口占比与掉缓存诊断', 'Inspect context window')}">${T('诊断', 'Inspect')}</button>
                  ${String(targetConvId).startsWith('codex:') ? `<button type="button" class="inspect-btn" data-handoff-conv="${escapeHtml(targetConvId)}" title="${T('复制 Codex → Antigravity 交接包', 'Copy Codex → Antigravity Handoff Brief')}">${T('交接', 'Handoff')}</button>` : `<button type="button" class="jump-btn" data-open-conv="${escapeHtml(targetConvId)}" title="${T('打开主会话', 'Open session')}">↗</button>`}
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
    if (state.sessionRole === 'main') {
      sessions = sessions.filter((s) => !s.isSubagent);
    } else if (state.sessionRole === 'sub') {
      sessions = sessions.filter((s) => s.isSubagent);
    }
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
          <div class="session-item inspectable" data-inspect-conv="${escapeHtml(s.conversationId)}" title="点击查看该会话的上下文占比与逐轮掉缓存诊断">
            <span class="session-rank">${idx + 1}</span>
            <div class="session-body">
              <div class="session-top">
                <span class="session-name" title="${escapeHtml(s.title)}">${escapeHtml(s.title)}</span>
                ${s.isSubagent ? '<span class="sub-tag">Subagent</span>' : ''}
              </div>
              <div class="session-sub">
                <span>${escapeHtml(s.lastDate.slice(5))}</span>
                ${s.workspaceName ? `<span>·</span><span>📁 ${escapeHtml(s.workspaceName)}</span>` : ''}
                ${s.lastContextTokens > 0 ? `<span>·</span><span>上下文 ${fmtShortTok(s.lastContextTokens)}</span>` : ''}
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
              <button type="button" class="inspect-btn" data-inspect-conv="${escapeHtml(s.conversationId)}" title="${T('查看上下文窗口占比与掉缓存诊断', 'Inspect context window')}">${T('诊断', 'Inspect')}</button>
              ${String(s.conversationId).startsWith('codex:') ? `<button type="button" class="inspect-btn" data-handoff-conv="${escapeHtml(s.conversationId)}" title="${T('复制 Codex → Antigravity 交接包', 'Copy Codex → Antigravity Handoff Brief')}">${T('交接', 'Handoff')}</button>` : `<button type="button" class="jump-btn" data-open-conv="${escapeHtml(s.conversationId)}" title="${T('打开会话', 'Open session')}">↗</button>`}
            </div>
          </div>
        `;
      })
      .join('');

    bindOpenConvButtons(el);
  }

  function render() {
    applyStaticI18n();
    const stats = state.stats;
    if (!stats) return;
    renderActiveFilters();
    renderActivityHeatmap(stats);
    renderHero(stats);
    updateTabBadges(stats);

    // Dirty-flag lazy rendering: only rebuild the currently visible tab's DOM/SVG
    state.dirtyTabs.add('overview');
    state.dirtyTabs.add('context');
    state.dirtyTabs.add('tools');
    state.dirtyTabs.add('workspaces');
    state.dirtyTabs.add('daily');
    state.dirtyTabs.add('sessions');
    state.dirtyTabs.add('codex');
    renderTabPanel(state.tab, stats);

    const updated = new Date(stats.generatedAt).toLocaleTimeString();
    const overrideCnt = stats.pricing?.overrideCount || 0;
    const pricingBtn = $('btn-pricing');
    if (pricingBtn) {
      pricingBtn.classList.toggle('has-override', overrideCnt > 0);
      pricingBtn.title = overrideCnt > 0
        ? T(`已启用 ${overrideCnt} 条自定义模型单价`, `${overrideCnt} custom pricing override(s) active`)
        : T('查看或自定义模型单价 (pricing.json)', 'View or customize model pricing (pricing.json)');
    }
    const pricingSuffix = overrideCnt > 0 ? T(` · 自定义定价 ${overrideCnt} 项`, ` · ${overrideCnt} custom rates`) : '';
    $('footer-meta').textContent = T(
      `${stats.timezone} · 已扫描 ${stats.scannedFiles} 个会话${pricingSuffix} · 更新于 ${updated}`,
      `${stats.timezone} · ${stats.scannedFiles} sessions scanned${pricingSuffix} · Updated ${updated}`
    );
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

  $('session-role-group')?.querySelectorAll('.text-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sessionRole = btn.dataset.sessRole || 'all';
      $('session-role-group')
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
      switchTab(tabBtn.dataset.tab);
    });
  });

  $('tool-cat-group')?.querySelectorAll('.text-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.toolCategory = btn.dataset.toolCat || 'all';
      $('tool-cat-group')
        .querySelectorAll('.text-tab')
        .forEach((b) => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
      if (state.stats) renderToolsAndThinking(state.stats);
    });
  });

  $('ctx-conv-select')?.addEventListener('change', (ev) => {
    const val = ev.target.value;
    if (val === '__latest__') {
      state.contextManualPinned = false;
      const nativeId = window.__TOKEN_TRACKER_MCP__?.getNativeConversationId?.() || '';
      state.contextConvId = nativeId || null;
    } else {
      state.contextManualPinned = true;
      state.contextConvId = val;
    }
    state.contextEtag = null;
    state.contextAnomalyFilter = null;
    fetchConversationContext({ force: true });
  });

  $('btn-lang')?.addEventListener('click', () => {
    state.userOverrodeLang = true;
    state.lang = state.lang === 'zh' ? 'en' : 'zh';
    render();
    try {
      const fetcher = window.sidecar?.fetch || fetch;
      fetcher('/api/prefs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang: state.lang }),
      }).catch(() => {});
    } catch {}
  });

  $('btn-copy-md')?.addEventListener('click', async () => {
    const btn = $('btn-copy-md');
    if (!btn || !window.__TOKEN_TRACKER_MCP__?.copyMarkdown) return;
    const prev = btn.textContent;
    btn.textContent = '…';
    try {
      const ok = await window.__TOKEN_TRACKER_MCP__.copyMarkdown({
        mode: 'stats',
        lang: state.lang,
        range: state.range,
        date: state.selectedDate || undefined,
        model: state.selectedModel || undefined,
        workspace: state.selectedWorkspace || undefined,
        source: state.selectedSource || undefined,
        search: state.searchQuery || undefined,
      });
      if (ok) {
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

  $('btn-ctx-handoff')?.addEventListener('click', async () => {
    const btn = $('btn-ctx-handoff');
    if (!btn || !window.__TOKEN_TRACKER_MCP__?.copyMarkdown) return;
    const prev = btn.textContent || T('复制交接摘要', 'Copy Handoff');
    btn.textContent = '…';
    try {
      const ok = await window.__TOKEN_TRACKER_MCP__.copyMarkdown({
        mode: 'handoff',
        lang: state.lang,
        conversationId: state.contextData?.conversationId || state.contextConvId || undefined,
      });
      btn.textContent = ok ? T('✓ 已复制', '✓ Copied') : T('✕ 失败', '✕ Failed');
      setTimeout(() => {
        btn.textContent = prev;
      }, 1500);
    } catch {
      btn.textContent = T('✕ 失败', '✕ Failed');
      setTimeout(() => {
        btn.textContent = prev;
      }, 1500);
    }
  });

  $('btn-ctx-copy-md')?.addEventListener('click', async () => {
    const btn = $('btn-ctx-copy-md');
    if (!btn || !window.__TOKEN_TRACKER_MCP__?.copyMarkdown) return;
    const prev = btn.textContent;
    btn.textContent = '…';
    try {
      const ok = await window.__TOKEN_TRACKER_MCP__.copyMarkdown({
        mode: 'context',
        lang: state.lang,
        conversationId: state.contextData?.conversationId || state.contextConvId || undefined,
      });
      if (ok) {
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

  $('btn-ctx-refresh')?.addEventListener('click', () => {
    state.contextEtag = null;
    fetchConversationContext({ force: true });
  });

  window.__TOKEN_TRACKER_MCP__?.onLocaleChange?.((loc) => {
    if (state.userOverrodeLang) return;
    const next = String(loc || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
    if (next !== state.lang) {
      state.lang = next;
      render();
    }
  });

  $('btn-codex-workbench')?.addEventListener('click', () => {
    if (state.tab === 'codex') {
      switchTab(state.prevAnalyticsTab || 'overview');
    } else {
      switchTab('codex');
    }
  });

  $('btn-refresh').addEventListener('click', () => {
    if (window.__TOKEN_TRACKER_MCP__?.isMcpApp) {
      $('live-text').textContent = T('刷新中…', 'Refreshing…');
      fetchStats({ force: true, forceRescan: true });
      if (state.tab === 'context') fetchConversationContext({ force: true });
      if (state.tab === 'codex') fetchCodexSessions({ force: true });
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
          source: state.selectedSource || undefined,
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

  // Hoisted state flags for Codex Workbench (safe even if onInitialArgs runs synchronously)
  let codexFetchInFlight = false;
  let codexToastTimer = null;

  window.__TOKEN_TRACKER_MCP__?.onInitialArgs?.((args) => {
    if (args.range && ['today', '7d', '30d', 'all'].includes(args.range)) {
      state.range = args.range;
      $('range-group')
        ?.querySelectorAll('.range-pill')
        .forEach((b) => b.classList.toggle('active', b.dataset.range === state.range));
    }
    if (args.date) state.selectedDate = args.date;
    if (args.model) state.selectedModel = args.model;
    if (args.days && Number(args.days) > 0) {
      state.codexDays = Number(args.days);
      state.codexUserPickedWindow = true;
    }
    if (args.workspace) state.codexWorkspace = String(args.workspace);
    const isSidecar = Boolean(window.__TOKEN_TRACKER_MCP__?.isSidecar);
    if (args.conversationId) {
      state.codexTargetAgyConvId = String(args.conversationId);
      try { sessionStorage.setItem('tt_codex_agy_conv', state.codexTargetAgyConvId); } catch {}
    }
    if (args.tab === 'codex') {
      switchTab('codex');
    } else if (args.conversationId && (!isSidecar || args.tab === 'context')) {
      inspectConversation(args.conversationId);
    } else if (args.tab && ['overview', 'context', 'tools', 'workspaces', 'daily', 'sessions', 'codex'].includes(args.tab)) {
      switchTab(args.tab);
    } else if (args.conversationId && isSidecar) {
      state.contextConvId = String(args.conversationId);
    }
    if (args.tab !== 'codex') {
      fetchStats({ force: true });
    }
  });

  window.__TOKEN_TRACKER_MCP__?.ready?.then?.(() => {
    if (state.tab === 'codex') {
      renderCodexWorkbench();
      if (state.codexDetail) renderCodexDetail();
    }
  });

  // -------------------------------------------------------------------------
  // 3E. Dedicated Codex Migration Workbench
  // -------------------------------------------------------------------------

  function showCodexToast(msg, isOk = false) {
    const el = $('codex-action-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden', 'ok');
    if (isOk) el.classList.add('ok');
    clearTimeout(codexToastTimer);
    codexToastTimer = setTimeout(() => el.classList.add('hidden'), 6500);
  }

  function fmtRelAge(ms) {
    if (!ms) return '-';
    const diff = Math.max(0, Date.now() - ms);
    const mins = Math.floor(diff / 60_000);
    if (mins < 60) return T(`${Math.max(1, mins)} 分钟前`, `${Math.max(1, mins)}m ago`);
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return T(`${hrs} 小时前`, `${hrs}h ago`);
    const days = Math.floor(hrs / 24);
    return T(`${days} 天前`, `${days}d ago`);
  }

  async function fetchCodexSessions({ force = false } = {}) {
    if (!force && codexFetchInFlight) return;
    codexFetchInFlight = true;
    try {
      const fetcher = window.sidecar?.fetch || fetch;
      const params = new URLSearchParams();
      if (state.codexDays && Number.isFinite(state.codexDays)) params.set('days', String(state.codexDays));
      if (state.codexSearch.trim()) params.set('search', state.codexSearch.trim());
      if (state.codexWorkspace) params.set('workspace', state.codexWorkspace);
      if (state.codexHideShort) params.set('minTurns', '3');
      if (!state.codexHideTmp) params.set('includeTmp', '1');
      if (state.codexTargetAgyConvId) params.set('conversationId', state.codexTargetAgyConvId);
      const res = await fetcher(`/api/codex/sessions?${params.toString()}`, { method: 'GET' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      // On first open, if 3d window is empty, auto-switch to the nearest non-empty window so users never hit a blank page
      if (
        !state.codexUserPickedWindow &&
        !state.codexSearch.trim() &&
        state.codexDays === 3 &&
        (data.sessions || []).length === 0 &&
        data.counts
      ) {
        const nextWin = data.counts.d7 > 0 ? 7 : data.counts.d14 > 0 ? 14 : data.counts.d30 > 0 ? 30 : data.counts.all > 0 ? null : 3;
        if (nextWin !== 3) {
          state.codexDays = nextWin;
          codexFetchInFlight = false;
          return fetchCodexSessions({ force: true });
        }
      }
      state.codexData = data;
      // Auto-select first visible session if current selection isn't visible
      const list = (data.sessions || []).filter((s) => !state.codexOnlyUnmigrated || !s.migratedConvId);
      if (list.length > 0 && !list.some((s) => s.rawId === state.codexSelectedId)) {
        state.codexSelectedId = list[0].rawId;
        fetchCodexDetail(state.codexSelectedId);
      } else if (list.length === 0) {
        state.codexSelectedId = null;
        state.codexDetail = null;
      }
      renderCodexWorkbench();
    } catch (err) {
      const listEl = $('codex-session-list');
      if (listEl) listEl.innerHTML = `<div class="empty-state">${escapeHtml(String(err?.message || err))}</div>`;
    } finally {
      codexFetchInFlight = false;
    }
  }

  async function fetchCodexDetail(rawId) {
    if (!rawId) return;
    const bodyEl = $('codex-detail-body');
    if (bodyEl) bodyEl.innerHTML = `<div class="empty-state">${T('加载会话详情…', 'Loading Codex session…')}</div>`;
    try {
      const fetcher = window.sidecar?.fetch || fetch;
      const params = new URLSearchParams({
        id: rawId,
        lang: state.lang,
        depth: state.codexDepth || 'deep',
        intent: state.codexIntent || 'warmup',
      });
      const res = await fetcher(`/api/codex/detail?${params.toString()}`, { method: 'GET' });
      if (!res.ok) {
        let errDetail = '';
        try {
          const j = await res.json();
          errDetail = j?.error || '';
        } catch {}
        const staleHint =
          res.status === 500 && /enum|full|invalid/i.test(errDetail)
            ? T('（后台 MCP 进程仍为旧版本，请在 Plugins 中关闭再开启 Token Tracker 后重试）', ' (Stale MCP server process — toggle Token Tracker off/on in Plugins)')
            : '';
        throw new Error((errDetail || `HTTP ${res.status}`) + staleHint);
      }
      const detail = await res.json();
      if (state.codexSelectedId === rawId) {
        state.codexDetail = detail;
        renderCodexDetail();
      }
    } catch (err) {
      if (bodyEl) bodyEl.innerHTML = `<div class="empty-state">${escapeHtml(String(err?.message || err))}</div>`;
    }
  }

  async function triggerCodexMigration({ ids = null, days = null } = {}) {
    const model = state.codexModel || 'gemini-4-neon-medium';
    const depth = state.codexDepth || 'deep';
    const intent = state.codexIntent || 'warmup';
    const flags = [`--model ${model}`, `--depth ${depth}`, `--intent ${intent}`];
    if (!ids?.length) {
      if (state.codexWorkspace) flags.push(`--workspace ${state.codexWorkspace}`);
      if (state.codexHideShort) flags.push('--min-turns 3');
    }
    const cmd =
      Array.isArray(ids) && ids.length > 0
        ? `/codex migrate --ids ${ids.join(',')} ${flags.join(' ')}`
        : `/codex migrate --days ${days || state.codexDays || 3} ${flags.join(' ')}`;

    if (
      (state.codexData?.canDirectMigrate || window.__TOKEN_TRACKER_MCP__?.canDirectMigrate?.()) &&
      typeof window.__TOKEN_TRACKER_MCP__?.directMigrate === 'function'
    ) {
      showCodexToast(T('⚡ 正在按匹配工作区直连建窗迁移…', '⚡ Migrating directly via ConversationService…'), true);
      try {
        const res = await window.__TOKEN_TRACKER_MCP__.directMigrate({
          ids: Array.isArray(ids) && ids.length > 0 ? ids : null,
          days: days || state.codexDays || 3,
          workspace: !ids?.length ? state.codexWorkspace || '' : '',
          minTurns: !ids?.length && state.codexHideShort ? 3 : 0,
          model,
          depth,
          intent,
          lang: state.lang,
        });
        const d = res?.data || {};
        const created = Array.isArray(d.created) ? d.created : [];
        const skipped = Array.isArray(d.skipped) ? d.skipped : [];
        const errs = Array.isArray(d.errors) ? d.errors : [];
        if (created.length > 0) {
          showCodexToast(
            T(
              `✓ 已直接新建 ${created.length} 个 Antigravity 对话并完成 1:1 绑定${skipped.length ? `（跳过 ${skipped.length} 条已迁移）` : ''}`,
              `✓ Created ${created.length} matched Antigravity chat(s) & paired 1:1${skipped.length ? ` (${skipped.length} skipped)` : ''}`
            ),
            true
          );
          fetchCodexSessions({ force: true });
          if (created.length === 1 && created[0]?.antigravityConvId) {
            window.__TOKEN_TRACKER_MCP__?.openConversationLink?.(created[0].antigravityConvId);
          }
          return;
        }
        if (skipped.length > 0 && errs.length === 0) {
          showCodexToast(
            T(`✓ 选中的 ${skipped.length} 条会话此前已迁移，无需重复建窗`, `✓ ${skipped.length} session(s) already migrated`),
            true
          );
          return;
        }
        showCodexToast(d.message || errs[0]?.error || T('迁移未创建新会话', 'No sessions migrated'), false);
        return;
      } catch (err) {
        showCodexToast(String(err?.message || err), false);
        return;
      }
    }

    if (window.__TOKEN_TRACKER_MCP__?.sendChatMessage) {
      const sent = await window.__TOKEN_TRACKER_MCP__.sendChatMessage(cmd, { target: 'new' });
      const ok = typeof sent === 'object' ? Boolean(sent?.ok) : Boolean(sent);
      if (ok) {
        const isNew = typeof sent === 'object' && sent?.target === 'new';
        const cidShort = typeof sent === 'object' && sent?.conversationId ? ` (#${String(sent.conversationId).slice(0, 8)})` : '';
        showCodexToast(
          isNew
            ? T(
                `✓ 已在后台自动新建 Antigravity 迁移会话${cidShort}（不打断当前对话），正在按对应工作区建窗…`,
                `✓ Started background Antigravity migration chat${cidShort} (current chat untouched) — creating matched workspace sessions…`
              )
            : T(
                `✓ 已直接发送指令「${cmd}」到当前对话，Antigravity 正在按对应工作区建窗…`,
                `✓ Sent "${cmd}" to chat — Antigravity is creating matched workspace conversations…`
              ),
          true
        );
        setTimeout(() => {
          if (state.tab === 'codex') fetchCodexSessions({ force: true });
        }, 8000);
        return;
      }
    }
    if (window.__TOKEN_TRACKER_MCP__?.copyText) {
      const copied = await window.__TOKEN_TRACKER_MCP__.copyText(cmd);
      if (copied) {
        showCodexToast(
          T(
            `✓ 已复制指令「${cmd}」— 粘贴到任意 Antigravity 对话框发送即可按工作区自动建窗（${intent === 'warmup' ? '仅熟悉历史、暂不干活' : '直接接手继续做'}）`,
            `✓ Copied "${cmd}" — paste into any Antigravity chat to auto-create matched workspace conversations!`
          ),
          true
        );
        return;
      }
    }
    showCodexToast(cmd, false);
  }

  function canDirectMigrateNow() {
    return Boolean(
      state.codexData?.canDirectMigrate ||
        window.__TOKEN_TRACKER_MCP__?.canDirectMigrate?.() ||
        window.__TOKEN_TRACKER_MCP__?.canSendMessage?.()
    );
  }

  function updateCodexBatchCta() {
    const btn = $('btn-codex-migrate-batch');
    if (!btn) return;
    const direct = canDirectMigrateNow();
    const verbZh = direct ? '⚡ 一键迁移' : '📋 复制迁移指令';
    const verbEn = direct ? '⚡ Migrate' : '📋 Copy Migrate Cmd';
    const checkedCnt = state.codexCheckedIds.size;
    const rawList = state.codexData?.sessions || [];
    const listCnt = state.codexOnlyUnmigrated
      ? rawList.filter((s) => !s.migratedConvId).length
      : rawList.length;
    if (checkedCnt > 0) {
      btn.disabled = false;
      btn.textContent = T(`${verbZh} (已选 ${checkedCnt} 条)`, `${verbEn} (${checkedCnt} selected)`);
      return;
    }
    const d = state.codexDays;
    if (listCnt === 0) {
      btn.disabled = true;
      btn.textContent = d
        ? T(`近 ${d} 天无符合条件会话`, `0 sessions in ${d}d`)
        : T('暂无可迁移 Codex 会话', 'No Codex sessions');
      return;
    }
    btn.disabled = false;
    btn.textContent = d
      ? T(`${verbZh} · 近 ${d} 天 (${listCnt})`, `${verbEn} · ${d}d (${listCnt})`)
      : T(`${verbZh} · 当前 (${Math.min(listCnt, 20)})`, `${verbEn} · Listed (${Math.min(listCnt, 20)})`);
  }

  function renderCodexWorkbench() {
    const data = state.codexData;
    const titleEl = $('codex-wb-title');
    if (titleEl) titleEl.textContent = T('Codex 迁移工作台', 'Codex Workbench');
    const modLbl = $('codex-model-lbl');
    if (modLbl) modLbl.textContent = T('新窗口模型', 'Target Model');
    const modSel = $('codex-model-select');
    if (modSel) {
      const presets = [
        { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
        { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
        { id: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
        { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
        { id: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)' },
        { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
        { id: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)' },
        { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
        { id: 'gemini-3.8-flash-medium', label: 'Gemini 3.8 Flash (Medium)' },
      ];
      const seenIds = new Set(presets.map((p) => p.id));
      const dynamicModels = [];
      for (const m of state.stats?.byModel || []) {
        const mid = String(m.model || '');
        if (!mid || mid === 'unknown' || /^gpt-/i.test(mid) || seenIds.has(mid)) continue;
        seenIds.add(mid);
        dynamicModels.push({ id: mid, label: m.displayName || mid });
      }
      if (!state.codexUserPickedModel && state.stats?.byModel?.length) {
        const hasNeon = state.stats.byModel.some((m) => String(m.model || '').startsWith('gemini-4-neon'));
        if (!hasNeon) state.codexModel = 'flash';
      }
      const tiers = [
        { id: 'flash', label: T('Flash 档位（自动 · 快速省额）', 'Flash Tier (Auto · Fast)') },
        { id: 'pro', label: T('Pro 档位（自动 · 强推理）', 'Pro Tier (Auto · Reasoning)') },
        { id: 'flash_lite', label: T('Flash-Lite 档位（自动 · 最轻）', 'Flash-Lite Tier (Auto · Light)') },
      ];
      const optHtml = (arr) =>
        arr
          .map(
            (o) =>
              `<option value="${escapeHtml(o.id)}"${state.codexModel === o.id ? ' selected' : ''}>${escapeHtml(o.label)}</option>`
          )
          .join('');
      const groups = [
        `<optgroup label="${T('常用具体模型', 'Antigravity Models')}">${optHtml(presets)}</optgroup>`,
      ];
      if (dynamicModels.length > 0) {
        groups.push(`<optgroup label="${T('近期用过的其它模型', 'Other Recent Models')}">${optHtml(dynamicModels.slice(0, 8))}</optgroup>`);
      }
      groups.push(`<optgroup label="${T('官方档位别名', 'Tier Aliases')}">${optHtml(tiers)}</optgroup>`);
      modSel.innerHTML = groups.join('');
      modSel.value = state.codexModel;
    }
    const globalHint = $('codex-global-hint');
    if (globalHint) {
      const canDirect = Boolean(window.__TOKEN_TRACKER_MCP__?.canSendMessage?.());
      const isMcp = Boolean(window.__TOKEN_TRACKER_MCP__?.isMcpApp);
      if (isMcp && !canDirect) {
        globalHint.classList.remove('hidden');
        globalHint.textContent = T(
          '💡 左侧栏独立页受宿主隔离限制仅支持复制指令；如需点击直接自动发对话（免复制、后台无打扰建窗），请在任意对话右上角展开侧栏点「+ → Codex Migrate」或在聊天框输入 /codex ui 打开。',
          '💡 Global sidebar view is isolated from chat and copies the command. For zero-copy one-click send (background chat, no copy-paste), open from any chat top-right side panel ("+ → Codex Migrate") or type /codex ui.'
        );
      } else {
        globalHint.classList.add('hidden');
      }
    }
    const subEl = $('codex-wb-sub');
    if (subEl) {
      subEl.textContent =
        state.codexIntent === 'resume'
          ? T(
              '自动匹配 Antigravity 对应工作区并建窗，发送完整上下文并「直接接手继续推进」',
              'Matches Antigravity workspaces via ConversationService & sends context to continue work directly'
            )
          : T(
              '自动匹配 Antigravity 对应工作区并建窗，发送「仅熟悉历史对话、暂不开展具体工作」预热消息',
              'Matches Antigravity workspaces via ConversationService & sends a read-only warm-up prompt (no work started)'
            );
    }
    const hideLbl = $('codex-hide-tmp-lbl');
    if (hideLbl) hideLbl.textContent = T('隐藏临时会话', 'Hide Temp');
    const shortLbl = $('codex-hide-short-lbl');
    if (shortLbl) shortLbl.textContent = T('隐藏短对话', 'Hide Short');
    const unmigLbl = $('codex-only-unmigrated-lbl');
    if (unmigLbl) unmigLbl.textContent = T('仅未迁移', 'Unmigrated');
    const depthSel = $('codex-depth-select');
    if (depthSel) {
      for (const opt of depthSel.options) {
        if (opt.value === 'full') opt.textContent = T('范围：完整历史', 'Scope: Full History');
        else if (opt.value === 'deep') opt.textContent = T('范围：多轮摘要', 'Scope: Multi-turn');
        else if (opt.value === 'compact') opt.textContent = T('范围：精简摘要', 'Scope: Compact');
      }
      depthSel.value = state.codexDepth;
    }
    const syncPill = $('btn-codex-sync-pill');
    const syncDrawer = $('codex-sync-drawer');
    const ss = data?.skillsSync;
    if (syncPill && ss?.available) {
      syncPill.classList.remove('hidden', 'warn');
      const diffCount = (ss.unsyncedSkills?.length || 0) + (ss.agentsMdChanged ? 1 : 0);
      if (diffCount === 0) {
        syncPill.textContent = T(
          `✓ Skills ${ss.syncedCount}/${ss.codexSkillsCount}`,
          `✓ Skills ${ss.syncedCount}/${ss.codexSkillsCount}`
        );
      } else {
        syncPill.classList.add('warn');
        syncPill.textContent = T(
          `🔄 ${diffCount} 项未同步`,
          `🔄 ${diffCount} unsynced`
        );
      }
      if (syncDrawer) {
        if (state.codexSyncOpen) {
          syncDrawer.classList.remove('hidden');
          const unsyncedHtml = (ss.unsyncedSkills || []).length
            ? `<div>${T('未同步 Skills：', 'Unsynced Skills: ')}${ss.unsyncedSkills.map((n) => `<code>${escapeHtml(n)}</code>`).join(' · ')}</div>`
            : `<div>${T(`✓ 全部 ${ss.codexSkillsCount} 个 ~/.codex/skills 已在 Antigravity 可用。`, `✓ All ${ss.codexSkillsCount} ~/.codex/skills are available in Antigravity.`)}</div>`;
          const agentsHtml = ss.agentsMdChanged
            ? `<div style="color:#b45309">${T('• ~/.codex/AGENTS.md 有更新，尚未同步到 Antigravity 规则文件', '• ~/.codex/AGENTS.md changed since last sync')}</div>`
            : '';
          syncDrawer.innerHTML = `${unsyncedHtml}${agentsHtml}<div style="font-size:11px;color:var(--tt-fg-muted)">${T('纯只读检测，绝不自动改动本地文件；如需增量同步，在对话中说「同步新增的 Codex Skills」即可。', '100% read-only audit. Ask Antigravity in chat to sync new Codex skills anytime.')}</div>`;
        } else {
          syncDrawer.classList.add('hidden');
        }
      }
    } else if (syncPill) {
      syncPill.classList.add('hidden');
      if (syncDrawer) syncDrawer.classList.add('hidden');
    }

    const wsPillsEl = $('codex-ws-pills');
    if (wsPillsEl) {
      const wsList = data?.workspaces || [];
      if (wsList.length >= 2) {
        wsPillsEl.classList.remove('hidden');
        wsPillsEl.innerHTML = [
          `<button type="button" class="codex-ws-pill${!state.codexWorkspace ? ' active' : ''}" data-cx-ws="">${T('全部工作区', 'All Workspaces')}</button>`,
          ...wsList.map((w) => {
            const disp = w.name.length > 18 ? w.name.slice(0, 17) + '…' : w.name;
            return `<button type="button" class="codex-ws-pill${state.codexWorkspace === w.name ? ' active' : ''}" data-cx-ws="${escapeHtml(w.name)}" title="${escapeHtml(w.name)}">📁 ${escapeHtml(disp)} (${w.count})</button>`;
          }),
        ].join('');
        wsPillsEl.querySelectorAll('[data-cx-ws]').forEach((b) => {
          b.addEventListener('click', () => {
            state.codexWorkspace = b.dataset.cxWs || '';
            state.codexCheckedIds.clear();
            fetchCodexSessions({ force: true });
          });
        });
      } else {
        wsPillsEl.classList.add('hidden');
      }
    }
    const selAllBtn = $('btn-codex-select-all');
    if (selAllBtn) selAllBtn.textContent = state.codexCheckedIds.size > 0 ? T('清空', 'Clear') : T('全选', 'All');
    const searchEl = $('codex-search');
    if (searchEl) searchEl.placeholder = T('搜索标题、项目或模型…', 'Search title, workspace, or model…');

    const counts = data?.counts || { d3: 0, d7: 0, d14: 0, d30: 0, all: 0 };
    const sendInp = $('codex-send-input');
    if (sendInp) {
      sendInp.placeholder = T(
        '给 Codex 发指令（Enter 发送 · Shift+Enter 换行，支持粘贴报错与验收标准）…',
        'Send instruction to Codex CLI (Enter to run · Shift+Enter for newline)…'
      );
    }
    const stopBtn = $('btn-codex-stop');
    if (stopBtn) stopBtn.textContent = T('■ 停止', '■ Stop');
    const bindBar = $('codex-binding-bar');
    if (bindBar) {
      const bindings = Array.isArray(data?.bindings) ? data.bindings : [];
      const curMeta = state.codexDetail?.meta || (data?.sessions || []).find((s) => s.rawId === state.codexSelectedId);
      const curWs = String(curMeta?.workspacePath || '').replace(/\\/g, '/').replace(/\/+$/, '');
      const matchedBind = curWs ? bindings.find((b) => b.workspace === curWs) : bindings[0];
      if (matchedBind) {
        bindBar.classList.remove('hidden');
        bindBar.innerHTML = `<span>🔗 ${T('当前绑定线程', 'Bound thread')}: <code>#${escapeHtml(matchedBind.sessionId.slice(0, 8))}</code> (${escapeHtml(matchedBind.workspace.split('/').pop() || matchedBind.workspace)})</span> <button type="button" id="btn-codex-unbind" class="icon-btn text-btn" style="padding:1px 6px;font-size:11px;margin-left:6px">${T('解绑', 'Unbind')}</button>`;
        $('btn-codex-unbind')?.addEventListener('click', async () => {
          try {
            const fetcher = window.sidecar?.fetch || fetch;
            await fetcher('/api/codex/unbind', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ cwd: matchedBind.workspace }),
            });
            fetchCodexSessions({ force: true });
          } catch {}
        });
      } else {
        bindBar.classList.add('hidden');
        bindBar.innerHTML = '';
      }
    }
    const sendBtn = $('btn-codex-send');
    if (sendBtn && !sendBtn.dataset.busy) {
      sendBtn.textContent = T('➤ 发给 Codex', '➤ Send to Codex');
    }
    const sendTarget = $('codex-send-target');
    if (sendTarget) {
      sendTarget.options[0].textContent = T('发到当前 Codex 会话', 'Send to this chat');
      sendTarget.options[1].textContent = T('新开 Codex 会话', 'New Codex chat');
    }
    const sendSandbox = $('codex-send-sandbox');
    if (sendSandbox) {
      sendSandbox.options[0].textContent = T('仅查看（不改文件）', 'Read-only (no edits)');
      sendSandbox.options[1].textContent = T('允许改代码', 'Allow file edits');
    }
    const revBtn = $('btn-codex-review');
    if (revBtn && revBtn.dataset.busy !== '1') {
      revBtn.textContent = T('🔍 审当前改动', '🔍 Review Diff');
    }
    const cliHint = $('codex-cli-hint');
    const topCodexBtn = $('btn-codex-workbench');
    const autoSyncSel = $('codex-autosync-select');
    if (autoSyncSel) {
      const mins = Number(data?.codexAutoSyncMinutes || 0);
      for (const opt of autoSyncSel.options) {
        const v = Number(opt.value);
        opt.textContent = v === 0 ? T('默认同步: 关', 'Default Sync: Off') : T(`默认同步: ${v}m`, `Default Sync: ${v}m`);
      }
      autoSyncSel.value = String([0, 5, 15, 30, 60].includes(mins) ? mins : 0);
    }
    const collabEnabled = data?.codexCollabEnabled !== false;
    const collabToggle = $('codex-collab-toggle');
    const collabLbl = $('codex-collab-toggle-lbl');
    const composerEl = $('codex-composer');
    const offNoteEl = $('codex-collab-off-note');
    if (collabToggle) {
      collabToggle.classList.toggle('on', collabEnabled);
      collabToggle.setAttribute('aria-checked', collabEnabled ? 'true' : 'false');
    }
    if (collabLbl) {
      collabLbl.textContent = collabEnabled
        ? T('允许派活 Codex: 开', 'Codex Dispatch: ON')
        : T('允许派活 Codex: 关', 'Codex Dispatch: OFF');
    }
    if (composerEl) composerEl.classList.toggle('hidden', !collabEnabled);
    if (offNoteEl) {
      offNoteEl.classList.toggle('hidden', collabEnabled);
      offNoteEl.textContent = T(
        '🔒 协同工作已关闭 — 打开上方「协同工作 ON」开关后才可与 Codex 一起工作',
        '🔒 Codex Collaboration is OFF — turn ON the switch above to work with Codex'
      );
    }
    if (cliHint) {
      const cli = data?.codexCli;
      if (topCodexBtn) {
        topCodexBtn.textContent = collabEnabled && cli?.available
          ? T('● Codex 协同', '● Codex')
          : T('Codex 迁移', 'Codex Migrate');
      }
      if (cli && cli.available === false) {
        cliHint.classList.remove('hidden');
        cliHint.innerHTML = `${T('未检测到本机 codex CLI ·', 'Local codex CLI not found ·')} <button type="button" class="icon-btn text-btn" style="height:20px;font-size:10.5px;margin-left:4px" id="btn-copy-codex-install">📋 ${T('复制安装命令', 'Copy install cmd')}</button>`;
        $('btn-copy-codex-install')?.addEventListener('click', () => {
          window.__TOKEN_TRACKER_MCP__?.copyText?.('npm install -g @openai/codex && codex login');
          showCodexToast(T('✓ 已复制安装命令', '✓ Copied install command'), true);
        });
      } else if (cli && cli.available && cli.authenticated === false) {
        cliHint.classList.remove('hidden');
        cliHint.innerHTML = `${T('检测到 codex CLI 但未登录 ·', 'Codex CLI found but not logged in ·')} <button type="button" class="icon-btn text-btn" style="height:20px;font-size:10.5px;margin-left:4px" id="btn-copy-codex-login">📋 ${T('复制 codex login', 'Copy codex login')}</button>`;
        $('btn-copy-codex-login')?.addEventListener('click', () => {
          window.__TOKEN_TRACKER_MCP__?.copyText?.('codex login');
          showCodexToast(T('✓ 已复制 codex login', '✓ Copied codex login'), true);
        });
      } else if (cli && cli.available) {
        cliHint.classList.remove('hidden');
        cliHint.textContent = T(
          `✓ 已就绪：${cli.version || 'codex CLI'} [已登录] · 支持直接续聊或在对话框说「跟 Codex 协同工作」`,
          `✓ Ready: ${cli.version || 'codex CLI'} [auth ok] · Dispatch here or say "collaborate with Codex" in chat`
        );
      } else {
        cliHint.classList.add('hidden');
      }
    }
    const wbBadge = $('codex-wb-badge');
    if (wbBadge) {
      wbBadge.textContent = T(
        `${counts.all} 条 · ${data?.projectsCount || 0} 工作区`,
        `${counts.all} chats · ${data?.projectsCount || 0} ws`
      );
    }
    const gHint = $('codex-global-hint');
    if (gHint && data) {
      const uiVer = '2.6.0';
      if (data.serverVersion !== uiVer) {
        gHint.classList.remove('hidden');
        gHint.textContent = T(
          `🔄 检测到插件已更新至 v${uiVer}（当前后台 MCP 服务为 ${data.serverVersion ? 'v' + data.serverVersion : '旧版'}），请到左侧 Plugins 关闭再开启 Token Tracker 使新功能生效。`,
          `🔄 Plugin updated to v${uiVer} (running MCP server: ${data.serverVersion ? 'v' + data.serverVersion : 'older'}). Toggle Token Tracker off/on in Plugins to reload.`
        );
      } else {
        gHint.classList.add('hidden');
      }
    }
    renderCodexPairUi(data);

    const winLabels = {
      '3': T(`3天(${counts.d3})`, `3d(${counts.d3})`),
      '7': T(`7天(${counts.d7})`, `7d(${counts.d7})`),
      '14': T(`14天(${counts.d14})`, `14d(${counts.d14})`),
      '30': T(`30天(${counts.d30})`, `30d(${counts.d30})`),
      all: T(`全部(${counts.all})`, `All(${counts.all})`),
    };
    $('codex-window-group')?.querySelectorAll('.range-pill').forEach((b) => {
      const key = b.dataset.cxDays;
      const isAct = (key === 'all' && !state.codexDays) || String(state.codexDays) === key;
      b.classList.toggle('active', isAct);
      b.setAttribute('aria-selected', String(isAct));
      if (winLabels[key]) b.textContent = winLabels[key];
    });

    updateCodexBatchCta();

    const listEl = $('codex-session-list');
    if (!listEl) return;
    const rawSessions = data?.sessions || [];
    const sessions = state.codexOnlyUnmigrated
      ? rawSessions.filter((s) => !s.migratedConvId)
      : rawSessions;
    if (sessions.length === 0) {
      const quickBtns = [];
      if (state.codexDays === 3 && counts.d7 > 0) {
        quickBtns.push(`<button type="button" class="inspect-btn" data-cx-jump="7">${T(`查看近 7 天 (${counts.d7})`, `View 7d (${counts.d7})`)}</button>`);
      }
      if ((state.codexDays === 3 || state.codexDays === 7) && counts.d14 > 0) {
        quickBtns.push(`<button type="button" class="inspect-btn" data-cx-jump="14">${T(`查看近 14 天 (${counts.d14})`, `View 14d (${counts.d14})`)}</button>`);
      }
      if (counts.all > 0) {
        quickBtns.push(`<button type="button" class="inspect-btn" data-cx-jump="all">${T(`查看全部 (${counts.all})`, `View All (${counts.all})`)}</button>`);
      }
      listEl.innerHTML = `<div class="empty-state" style="display:flex;flex-direction:column;gap:8px;align-items:center">
        <div>${
          state.codexDays
            ? T(`最近 ${state.codexDays} 天没有活跃的 Codex 对话`, `No active Codex chats in last ${state.codexDays}d`)
            : T('未在 ~/.codex/ 找到本地 Codex 对话', 'No local Codex sessions found in ~/.codex/')
        }</div>
        ${quickBtns.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center">${quickBtns.join('')}</div>` : ''}
      </div>`;
      listEl.querySelectorAll('[data-cx-jump]').forEach((b) => {
        b.addEventListener('click', () => {
          const v = b.dataset.cxJump;
          state.codexDays = v === 'all' ? null : Number(v);
          fetchCodexSessions({ force: true });
        });
      });
      renderCodexDetail();
      return;
    }

    listEl.innerHTML = sessions
      .map((s) => {
        const isSel = state.codexSelectedId === s.rawId;
        const isChk = state.codexCheckedIds.has(s.rawId);
        const wsPill = s.matchedProjectId
          ? `<span class="codex-pill matched" title="${escapeHtml(s.matchedProjectPath || '')}">✓ 📁 ${escapeHtml(s.matchedProjectName || s.workspaceName)}</span>`
          : s.workspaceName
            ? `<span class="codex-pill" title="${escapeHtml(s.workspacePath || '')}">📁 ${escapeHtml(s.workspaceName)}</span>`
            : '';
        const pairLabel = s.pairId ? T(`已绑定 #${s.pairId}`, `Linked #${s.pairId}`) : '';
        const migPill = s.migratedConvId
          ? `<span class="codex-pill migrated" data-open-ag="${escapeHtml(s.migratedConvId)}">${pairLabel ? `${escapeHtml(pairLabel)} ↗` : T('已迁移 ↗', 'Migrated ↗')}</span>`
          : pairLabel
            ? `<span class="codex-pill migrated">${escapeHtml(pairLabel)}</span>`
            : '';
        return `
          <div class="codex-row${isSel ? ' selected' : ''}" data-cx-id="${escapeHtml(s.rawId)}">
            <input type="checkbox" class="codex-row-chk" data-cx-chk="${escapeHtml(s.rawId)}"${isChk ? ' checked' : ''} />
            <div class="codex-row-main">
              <div class="codex-row-title" title="${escapeHtml(s.title)}">${escapeHtml(s.title)}</div>
              <div class="codex-row-meta">
                ${wsPill}
                ${migPill}
                <span>${escapeHtml(s.modelDisplayName || s.model)}</span>
                <span>·</span>
                <span>${s.turnCount || 1} ${T('轮', 't')}</span>
                <span>·</span>
                <span>${fmtShortTok(s.tokensUsed || 0)}</span>
                <span>·</span>
                <span>${fmtRelAge(s.updatedAtMs)}</span>
              </div>
            </div>
          </div>`;
      })
      .join('');

    listEl.querySelectorAll('.codex-row').forEach((row) => {
      row.addEventListener('click', (ev) => {
        if (ev.target.closest('input[type="checkbox"]')) return;
        const openEl = ev.target.closest('[data-open-ag]');
        if (openEl) {
          ev.stopPropagation();
          const cid = openEl.dataset.openAg;
          if (cid) window.__TOKEN_TRACKER_MCP__?.openConversationLink?.(cid);
          return;
        }
        const id = row.dataset.cxId;
        if (id && id !== state.codexSelectedId) {
          state.codexSelectedId = id;
          renderCodexWorkbench();
          fetchCodexDetail(id);
        }
      });
    });

    listEl.querySelectorAll('.codex-row-chk').forEach((chk) => {
      chk.addEventListener('change', (ev) => {
        ev.stopPropagation();
        const id = chk.dataset.cxChk;
        if (chk.checked) state.codexCheckedIds.add(id);
        else state.codexCheckedIds.delete(id);
        updateCodexBatchCta();
        const b = $('btn-codex-select-all');
        if (b) b.textContent = state.codexCheckedIds.size > 0 ? T('清空勾选', 'Clear') : T('全选', 'Select all');
      });
    });

    renderCodexDetail();
  }

  function renderCodexPairUi(data) {
    const bar = $('codex-pair-bar');
    const view = $('codex-pair-view');
    const grid = $('codex-main-grid');
    const actionsRow = $('codex-banner-actions');
    const convId = data?.currentConvId || '';
    const convTitle = data?.currentConvTitle || (convId ? convId.slice(0, 8) : '');
    const agyList = Array.isArray(data?.recentAgyConversations) ? data.recentAgyConversations : [];
    const links = Array.isArray(data?.currentConvLinks) ? data.currentConvLinks : [];
    const allLinks = Array.isArray(data?.allCodexLinks) ? data.allCodexLinks : [];
    const open = Boolean(state.codexPairViewOpen);

    if (grid) grid.classList.toggle('hidden', open);
    if (view) view.classList.toggle('hidden', !open);
    if (actionsRow) actionsRow.classList.toggle('hidden', open);

    if (bar) {
      if (!convId || open) {
        bar.classList.add('hidden');
      } else {
        bar.classList.remove('hidden');
        const listWithCurrent = agyList.some((c) => c.conversationId === convId)
          ? agyList
          : [{ conversationId: convId, title: convTitle || convId.slice(0, 8) }, ...agyList];
        const agyOpts = listWithCurrent
          .map((c) => `<option value="${escapeHtml(c.conversationId)}"${c.conversationId === convId ? ' selected' : ''}>${escapeHtml(String(c.title || c.conversationId.slice(0, 8)).slice(0, 28))}</option>`)
          .join('');
        const agySelHtml = `<select class="codex-model-sel" id="codex-agy-conv-select" title="${T('切换要查看/绑定的 Antigravity 对话', 'Select Antigravity conversation')}">${agyOpts}</select>`;
        const nativeConvId = window.__TOKEN_TRACKER_MCP__?.getNativeConversationId?.() || '';
        const detectBtnHtml =
          window.__TOKEN_TRACKER_MCP__?.isSidecar && nativeConvId
            ? `<span class="codex-tag" style="color:var(--green);border-color:rgba(16,185,129,0.35)" title="${T('Native Sidecar 已自动实时追踪当前 Antigravity 对话窗口', 'Native Sidecar automatically tracks the active Antigravity chat')}">🔒 ${T('自动锁定当前窗口', 'Auto-locked')}</span>`
            : window.__TOKEN_TRACKER_MCP__?.canSendMessage?.()
              ? `<button type="button" class="icon-btn text-btn" id="btn-detect-agy-conv" title="${T('发一条 0-Token 指令自动识别当前所在 Antigravity 窗口', 'Send a 0-token ping to detect this exact chat window')}">🎯 ${T('识别当前窗口', 'Detect Window')}</button>`
              : '';
        const manageCount = allLinks.length > 0 ? ` (${allLinks.length})` : '';
        if (links.length > 0) {
          const tags = links.map((l) => `[Codex #${l.pairId || '?'}] ${escapeHtml(l.title)}`).join(' · ');
          bar.innerHTML = `<div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1;flex-wrap:wrap"><span>🔗</span>${agySelHtml}${detectBtnHtml}<span>${T('已绑定', 'linked to')}: <strong style="display:inline-block;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom" title="${tags}">${tags}</strong></span></div><button type="button" class="icon-btn text-btn" id="btn-open-pair-view">${T(`管理绑定${manageCount} ▸`, `Manage Links${manageCount} ▸`)}</button>`;
          $('btn-open-pair-view')?.addEventListener('click', () => {
            state.codexPairViewOpen = true;
            renderCodexPairUi(state.codexData);
          });
        } else {
          const allBtnHtml =
            allLinks.length > 0
              ? `<button type="button" class="icon-btn text-btn" id="btn-open-pair-view">${T(`全部绑定 (${allLinks.length}) ▸`, `All Links (${allLinks.length}) ▸`)}</button>`
              : '';
          bar.innerHTML = `<div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1;flex-wrap:wrap"><span>🔗</span>${agySelHtml}${detectBtnHtml}<span style="color:var(--text-muted)">${T('尚未绑定 Codex 会话', 'not linked to Codex')}</span></div><div style="display:flex;align-items:center;gap:6px;flex-shrink:0">${allBtnHtml}<button type="button" class="icon-btn text-btn" id="btn-bind-selected-codex">${T('+ 绑定当前选中', '+ Link Selected')}</button></div>`;
          $('btn-open-pair-view')?.addEventListener('click', () => {
            state.codexPairViewOpen = true;
            renderCodexPairUi(state.codexData);
          });
          $('btn-bind-selected-codex')?.addEventListener('click', async () => {
            const checkedCount = state.codexCheckedIds?.size || 0;
            if (checkedCount > 1) {
              showCodexToast(
                T(
                  `⚠️ 当前勾选了 ${checkedCount} 个会话 — 一个 Antigravity 对话窗口只能绑定一个 Codex 窗口，请取消多选后重试。`,
                  `⚠️ ${checkedCount} sessions checked — each Antigravity chat can only link to 1 Codex thread.`
                ),
                false
              );
              return;
            }
            const targetCid =
              checkedCount === 1
                ? [...state.codexCheckedIds][0]
                : state.codexSelectedId || data?.sessions?.[0]?.rawId;
            if (!targetCid) {
              showCodexToast(T('请先在左侧选中 1 个 Codex 会话', 'Please select 1 Codex session first'), false);
              return;
            }
            await callCodexLinkApi({ action: 'bind', agyConvId: convId, codexId: targetCid });
            state.codexPairViewOpen = true;
            renderCodexPairUi(state.codexData);
          });
        }
        $('btn-detect-agy-conv')?.addEventListener('click', async () => {
          const btn = $('btn-detect-agy-conv');
          const mcp = window.__TOKEN_TRACKER_MCP__;
          if (!btn || !mcp?.sendChatMessage) return;
          btn.disabled = true;
          btn.textContent = T('识别中…', 'Detecting…');
          const nonce = Math.random().toString(36).slice(2, 8);
          try {
            await mcp.sendChatMessage(`/codex whoami ${nonce}`, { target: 'current' });
            const fetcher = window.sidecar?.fetch || fetch;
            let detected = '';
            for (let i = 0; i < 12; i++) {
              await new Promise((r) => setTimeout(r, 150));
              const res = await fetcher('/api/codex/link', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'read_whoami' }),
              });
              const j = await res.json();
              if (j?.ok && j.conversationId && (j.nonce === nonce || Date.now() - (j.tsMs || 0) < 4000)) {
                detected = j.conversationId;
                break;
              }
            }
            if (detected) {
              state.codexTargetAgyConvId = detected;
              try { sessionStorage.setItem('tt_codex_agy_conv', detected); } catch {}
              showCodexToast(T(`✓ 已精准锁定当前窗口（${detected.slice(0, 8)}）`, `✓ Locked to this chat (${detected.slice(0, 8)})`), true);
              fetchCodexSessions({ force: true });
            } else {
              showCodexToast(T('未能读回当前窗口 ID，请直接从下拉框选择', 'Could not detect window ID; please pick from dropdown'), false);
            }
          } catch (err) {
            showCodexToast(String(err?.message || err), false);
          } finally {
            btn.disabled = false;
            btn.textContent = `🎯 ${T('识别当前窗口', 'Detect Window')}`;
          }
        });
        $('codex-agy-conv-select')?.addEventListener('change', (ev) => {
          state.codexTargetAgyConvId = ev.target.value || '';
          try {
            if (state.codexTargetAgyConvId) sessionStorage.setItem('tt_codex_agy_conv', state.codexTargetAgyConvId);
            else sessionStorage.removeItem('tt_codex_agy_conv');
          } catch {}
          fetchCodexSessions({ force: true });
        });
      }
    }

    if (view && open) {
      const globalMins = Number(data?.codexAutoSyncMinutes || 0);
      const globalLbl = globalMins > 0 ? `${globalMins}m` : T('关', 'Off');
      const cards = links
        .map((l) => {
          const curVal = l.autoSyncMinutes === null || l.autoSyncMinutes === undefined ? 'global' : String(l.autoSyncMinutes);
          const opts = [
            ['global', T(`跟随默认 (${globalLbl})`, `Default (${globalLbl})`)],
            ['0', T('本对话关闭', 'Off (this chat)')],
            ['1', T('每 1 分钟（近实时）', 'Every 1m (near real-time)')],
            ['5', T('每 5 分钟', 'Every 5m')],
            ['15', T('每 15 分钟', 'Every 15m')],
            ['60', T('每 60 分钟', 'Every 60m')],
            ['1440', T('每 24 小时（每天）', 'Every 24h (daily)')],
          ]
            .map(([v, txt]) => `<option value="${v}"${curVal === v ? ' selected' : ''}>${txt}</option>`)
            .join('');
          return `<div class="codex-pair-item">
            <div class="codex-pair-item-top">
              <div><span class="codex-pill migrated">[Codex #${l.pairId || '?'}]</span> <strong>${escapeHtml(l.title)}</strong>${l.workspaceName ? ` <span class="codex-pill">📁 ${escapeHtml(l.workspaceName)}</span>` : ''}</div>
              <span style="font-size:11px;color:var(--text-muted)">${l.syncedMessageCount != null ? T(`已同步 ${l.syncedMessageCount} 条消息`, `Synced ${l.syncedMessageCount} msgs`) : l.legacyMigrated ? T('历史迁移会话', 'Legacy migrated') : ''}</span>
            </div>
            <div class="codex-pair-item-ctrls">
              <label style="display:flex;align-items:center;gap:6px;font-size:12px">
                <span>${T('本对话自动同步', 'Auto-Sync')}</span>
                <select class="codex-model-sel" data-pair-sync="${escapeHtml(l.codexId)}">${opts}</select>
              </label>
              <div style="display:flex;gap:6px">
                <button type="button" class="icon-btn text-btn" data-pair-pull="${escapeHtml(l.codexId)}">↻ ${T('立即同步', 'Sync Now')}</button>
                <button type="button" class="icon-btn text-btn" data-pair-jump="${escapeHtml(l.codexId)}">${T('在列表中查看', 'Show in List')}</button>
                <button type="button" class="icon-btn text-btn btn-danger-ghost" data-pair-unbind="${escapeHtml(l.codexId)}">✕ ${T('解绑', 'Unlink')}</button>
              </div>
            </div>
          </div>`;
        })
        .join('');
      const canOpenConv = Boolean(window.__TOKEN_TRACKER_MCP__?.openConversationLink);
      const buildSyncOpts = (autoSyncMinutes) => {
        const curVal = autoSyncMinutes === null || autoSyncMinutes === undefined ? 'global' : String(autoSyncMinutes);
        return [
          ['global', T(`默认 (${globalLbl})`, `Default (${globalLbl})`)],
          ['0', T('关', 'Off')],
          ['1', '1m'],
          ['5', '5m'],
          ['15', '15m'],
          ['60', '60m'],
          ['1440', '24h'],
        ]
          .map(([v, txt]) => `<option value="${v}"${curVal === v ? ' selected' : ''}>${txt}</option>`)
          .join('');
      };
      const allRowsHtml = allLinks
        .map((row) => {
          const isCur = row.agyConvId === convId;
          const kindLbl = row.kind === 'migrated' ? T('迁移', 'Migrated') : T('绑定', 'Linked');
          return `<div class="codex-all-link-row${isCur ? ' is-current' : ''}">
            <div class="codex-all-link-main">
              <div class="codex-all-link-pair">
                <span class="codex-all-agy" title="${escapeHtml(row.agyTitle)} (${escapeHtml(row.agyConvId.slice(0, 8))})">${isCur ? `<span class="codex-pill current-pill">${T('当前', 'Now')}</span> ` : ''}<strong>${escapeHtml(String(row.agyTitle || row.agyConvId.slice(0, 8)).slice(0, 26))}</strong></span>
                <span style="color:var(--text-muted)">↔</span>
                <span class="codex-pill migrated">[Codex #${row.pairId || '?'}]</span>
                <span class="codex-all-cx" title="${escapeHtml(row.title)}">${escapeHtml(String(row.title || '').slice(0, 32))}</span>
              </div>
              <div class="codex-all-link-sub">
                <span class="codex-pill">${kindLbl}</span>
                ${row.workspaceName ? `<span class="codex-pill">📁 ${escapeHtml(row.workspaceName)}</span>` : ''}
              </div>
            </div>
            <div class="codex-all-link-actions">
              <select class="codex-model-sel" data-all-sync="${escapeHtml(row.codexId)}" data-all-agy="${escapeHtml(row.agyConvId)}" title="${T('该配对的自动同步频率', 'Auto-sync interval for this pair')}">${buildSyncOpts(row.autoSyncMinutes)}</select>
              ${canOpenConv && !isCur ? `<button type="button" class="icon-btn text-btn" data-all-open="${escapeHtml(row.agyConvId)}" title="${T('跳转到此 Antigravity 对话窗口', 'Jump to this Antigravity chat')}">↗ ${T('跳转', 'Open')}</button>` : ''}
              <button type="button" class="icon-btn text-btn btn-danger-ghost" data-all-unbind="${escapeHtml(row.codexId)}" data-all-agy="${escapeHtml(row.agyConvId)}">✕ ${T('解绑', 'Unlink')}</button>
            </div>
          </div>`;
        })
        .join('');
      view.innerHTML = `
        <div class="codex-pair-head">
          <div style="display:flex;align-items:center;gap:8px">
            <button type="button" class="icon-btn text-btn" id="btn-pair-back">← ${T('返回会话列表', 'Back to Sessions')}</button>
            <strong>${T('绑定与迁移管理', 'Codex Link & Migration Manager')}</strong>
          </div>
          <span style="font-size:11px;color:var(--text-muted)">${T('当前窗口', 'Active')}: ${escapeHtml(convTitle.slice(0, 22))} (<code>${escapeHtml(convId.slice(0, 8))}</code>)</span>
        </div>
        ${cards || `<div class="codex-pair-empty-inline">${T('当前 Antigravity 窗口尚未绑定 Codex 会话', 'Current Antigravity chat is not linked to a Codex session')}</div>`}
        <div class="codex-all-links-section">
          <div class="codex-all-links-head">
            <strong>${T(`全部绑定与迁移关系 (${allLinks.length})`, `All Linked & Migrated Pairs (${allLinks.length})`)}</strong>
            <span style="font-size:11px;color:var(--text-muted)">${T('1:1 配对 · 可直接跳窗、调整同步频率或解绑', '1:1 pairs · jump, tune sync, or unlink')}</span>
          </div>
          ${allRowsHtml || `<div class="empty-state">${T('暂无任何绑定或迁移记录', 'No linked or migrated sessions yet')}</div>`}
        </div>`;
      $('btn-pair-back')?.addEventListener('click', () => {
        state.codexPairViewOpen = false;
        renderCodexPairUi(state.codexData);
      });
      view.querySelectorAll('[data-pair-sync]').forEach((sel) => {
        sel.addEventListener('change', async () => {
          const cid = sel.dataset.pairSync;
          const v = sel.value === 'global' ? null : Number(sel.value);
          await callCodexLinkApi({ action: 'update', agyConvId: convId, codexId: cid, autoSyncMinutes: v });
          showCodexToast(T('✓ 已保存本对话专属同步频率', '✓ Saved per-chat sync interval'), true);
        });
      });
      view.querySelectorAll('[data-pair-pull]').forEach((b) => {
        b.addEventListener('click', async () => {
          const cid = b.dataset.pairPull;
          const orig = b.textContent;
          b.disabled = true;
          b.textContent = T('同步中…', 'Syncing…');
          try {
            const fetcher = window.sidecar?.fetch || fetch;
            const q = new URLSearchParams({ id: cid, lang: state.lang });
            if (convId) q.set('agyConvId', convId);
            const r = await fetcher(`/api/codex/delta?${q.toString()}`);
            const d = await r.json();
            if (!r.ok || d?.error) {
              showCodexToast(d?.error || `HTTP ${r.status}`, false);
            } else if (!d.hasDelta) {
              showCodexToast(d.deltaPrompt || T('暂无新增消息', 'No new messages'), true);
            } else {
              const syncPrompt =
                T(
                  '请阅读以下从 Codex 增量同步过来的最新对话进展，仅了解上下文并用 1–2 句话简明确认已掌握最新进度（请勿修改文件或执行额外任务）：\n\n',
                  'Please read the incremental update synced from Codex below for context only and reply in 1–2 concise sentences confirming you are up to date (do NOT edit files or start extra work):\n\n'
                ) + d.deltaPrompt;
              const mcp = window.__TOKEN_TRACKER_MCP__;
              let sent = false;
              if (mcp?.canSendMessage?.() && typeof mcp.sendChatMessage === 'function') {
                const sr = await mcp.sendChatMessage(syncPrompt, { target: 'current' });
                sent = Boolean(sr?.ok);
              }
              if (sent) {
                showCodexToast(T(`✓ 已将 ${d.newMessageCount} 条新消息发到当前对话窗！`, `✓ Sent ${d.newMessageCount} new msgs to current chat!`), true);
              } else if (mcp?.copyText) {
                await mcp.copyText(syncPrompt);
                showCodexToast(T(`✓ 已复制 ${d.newMessageCount} 条增量消息，粘贴到对话即可同步！`, `✓ Copied ${d.newMessageCount} delta msgs!`), true);
              }
              fetchCodexSessions({ force: true });
            }
          } catch (err) {
            showCodexToast(String(err?.message || err), false);
          } finally {
            b.disabled = false;
            b.textContent = orig;
          }
        });
      });
      view.querySelectorAll('[data-pair-jump]').forEach((b) => {
        b.addEventListener('click', () => {
          state.codexSelectedId = b.dataset.pairJump;
          state.codexPairViewOpen = false;
          renderCodexWorkbench();
          fetchCodexDetail(state.codexSelectedId);
        });
      });
      view.querySelectorAll('[data-pair-unbind]').forEach((b) => {
        b.addEventListener('click', async () => {
          await callCodexLinkApi({ action: 'unbind', agyConvId: convId, codexId: b.dataset.pairUnbind });
          showCodexToast(T('✓ 已解除绑定', '✓ Unlinked'), true);
        });
      });
      view.querySelectorAll('[data-all-sync]').forEach((sel) => {
        sel.addEventListener('change', async () => {
          const cid = sel.dataset.allSync;
          const aid = sel.dataset.allAgy;
          const v = sel.value === 'global' ? null : Number(sel.value);
          await callCodexLinkApi({ action: 'update', agyConvId: aid, codexId: cid, autoSyncMinutes: v });
          showCodexToast(T('✓ 已更新该配对的自动同步频率', '✓ Updated pair auto-sync interval'), true);
        });
      });
      view.querySelectorAll('[data-all-open]').forEach((b) => {
        b.addEventListener('click', () => {
          const aid = b.dataset.allOpen;
          if (aid) window.__TOKEN_TRACKER_MCP__?.openConversationLink?.(aid);
        });
      });
      view.querySelectorAll('[data-all-unbind]').forEach((b) => {
        b.addEventListener('click', async () => {
          await callCodexLinkApi({ action: 'unbind', agyConvId: b.dataset.allAgy, codexId: b.dataset.allUnbind });
          showCodexToast(T('✓ 已解除该配对绑定', '✓ Unlinked pair'), true);
        });
      });
    }
  }

  async function callCodexLinkApi(payload) {
    try {
      const fetcher = window.sidecar?.fetch || fetch;
      const r = await fetcher('/api/codex/link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const res = await r.json();
      if (state.codexData) {
        if (Array.isArray(res.allCodexLinks)) {
          state.codexData.allCodexLinks = res.allCodexLinks;
        }
        if (Array.isArray(res.currentConvLinks) && payload?.agyConvId === state.codexData.currentConvId) {
          state.codexData.currentConvLinks = res.currentConvLinks;
        }
        const curLen = (state.codexData.currentConvLinks || []).length;
        const allLen = (state.codexData.allCodexLinks || []).length;
        if (curLen === 0 && allLen === 0) state.codexPairViewOpen = false;
        renderCodexPairUi(state.codexData);
      }
      fetchCodexSessions({ force: true });
    } catch {}
  }

  function renderCodexDetail() {
    const titleEl = $('codex-detail-title');
    const bodyEl = $('codex-detail-body');
    const migBtn = $('btn-codex-migrate-one');
    const deltaBtn = $('btn-codex-delta');
    const copyBtn = $('btn-codex-copy-warmup');
    const d = state.codexDetail;

    if (!d || !d.found) {
      if (titleEl) titleEl.textContent = T('选择左侧 Codex 会话预览', 'Select a Codex session to preview');
      if (migBtn) migBtn.disabled = true;
      if (deltaBtn) deltaBtn.disabled = true;
      if (copyBtn) copyBtn.disabled = true;
      if (bodyEl && !state.codexSelectedId) {
        bodyEl.innerHTML = `<div class="empty-state">${T(
          '点击左侧任意 Codex 对话查看目标、修改文件、命令报错与最新进展',
          'Pick any Codex conversation to preview goal, changed files, commands, errors, and progress'
        )}</div>`;
      }
      return;
    }

    const m = d.meta;
    if (titleEl) titleEl.textContent = m.title;
    const directSend = canDirectMigrateNow();
    if (migBtn) {
      migBtn.disabled = false;
      migBtn.textContent = directSend ? T('⚡ 迁移此会话', '⚡ Migrate Chat') : T('📋 复制迁移指令', '📋 Copy Migrate Cmd');
    }
    const revBtnTop = $('btn-codex-review');
    if (revBtnTop) {
      const hasWs = Boolean(m?.workspacePath);
      revBtnTop.disabled = !hasWs;
      revBtnTop.title = hasWs
        ? T('让 Codex 只读审查当前工作区 git 改动', 'Run read-only Codex second-opinion review on git diff')
        : T('请先在左侧选择一个带工作区路径的会话', 'Select a session with a workspace path first');
    }
    if (deltaBtn) {
      const listItem = (state.codexData?.sessions || []).find((s) => s.rawId === m.rawId);
      const links = Array.isArray(state.codexData?.currentConvLinks) ? state.codexData.currentConvLinks : [];
      const isLinkedOrMigrated = Boolean(
        listItem?.migratedConvId || listItem?.pairId || links.some((l) => l.codexId === m.rawId)
      );
      deltaBtn.classList.toggle('hidden', !isLinkedOrMigrated);
      deltaBtn.disabled = !isLinkedOrMigrated;
      deltaBtn.textContent = T('↻ 同步新增对话', '↻ Pull New Msgs');
    }
    if (copyBtn) {
      copyBtn.disabled = false;
      copyBtn.textContent = state.codexIntent === 'resume' ? T('复制续做词', 'Copy Resume') : T('复制预热词', 'Copy Warm-up');
    }
    const hintEl = $('codex-detail-hint');
    if (hintEl) {
      const depthLabelZh =
        state.codexDepth === 'full' ? '完整历史' : state.codexDepth === 'deep' ? '多轮摘要' : '精简摘要';
      const depthLabelEn =
        state.codexDepth === 'full' ? 'Full history' : state.codexDepth === 'deep' ? 'Multi-turn' : 'Compact';
      hintEl.textContent =
        state.codexIntent === 'resume'
          ? T(`直接续做 · ${depthLabelZh}`, `Continue · ${depthLabelEn}`)
          : T(`仅熟悉历史 · 暂不干活 · ${depthLabelZh}`, `Warm-up only · ${depthLabelEn}`);
    }
    $('codex-detail-tab-group')?.querySelectorAll('.text-tab').forEach((b) => {
      const isAct = b.dataset.cxDtab === state.codexDetailTab;
      b.classList.toggle('active', isAct);
      b.setAttribute('aria-selected', String(isAct));
      b.textContent = b.dataset.cxDtab === 'prompt' ? T('完整预热 Prompt', 'Warm-Up Prompt') : T('摘要预览', 'Summary');
    });

    if (state.codexDetailTab === 'prompt') {
      if (bodyEl) {
        bodyEl.innerHTML = `<pre class="codex-prompt-pre">${escapeHtml(d.warmupPrompt || '')}</pre>`;
      }
      return;
    }

    const shortPath = String(m.workspacePath || '(global)').replace(/^\/Users\/[^/]+/, '~').replace(/^C:\\Users\\[^\\]+/i, '~');
    const wsStatus = m.matchedProjectId
      ? `<span class="codex-pill matched">✓ ${T(`将启动工作区「${m.matchedProjectName}」`, `Workspace "${m.matchedProjectName}"`)}</span>`
      : `<span class="codex-pill">${T('未匹配项目（全局对话启动）', 'Global chat (no matched project)')}</span>`;

    const filesHtml =
      (d.modifiedFiles || []).length > 0
        ? `<div class="codex-detail-sec">
            <h4>${T(`修改 / 创建的文件 (${d.modifiedFiles.length})`, `Files Changed (${d.modifiedFiles.length})`)}</h4>
            <div class="codex-file-chips">
              ${d.modifiedFiles
                .map((f) => `<span class="codex-file-chip"><span class="k-${escapeHtml(f.kind)}">[${escapeHtml(f.kind)}]</span> ${escapeHtml(f.path)}</span>`)
                .join('')}
            </div>
          </div>`
        : '';

    const milestonesList = Array.isArray(d.milestones) ? d.milestones : [];
    const replyHtml =
      state.codexDepth === 'deep' && milestonesList.length >= 2
        ? `<div class="codex-detail-sec">
            <h4>${T(`多轮关键进展时间线（近 ${milestonesList.length} 个里程碑）`, `Multi-Turn Timeline (Last ${milestonesList.length} Milestones)`)}</h4>
            <div class="codex-milestone-list">
              ${milestonesList
                .slice()
                .reverse()
                .map(
                  (ms, i) => `
                  <div class="codex-milestone-card">
                    ${ms.user ? `<div class="codex-milestone-u">${i === 0 ? T('最新指令：', 'Latest: ') : ''}${escapeHtml(ms.user)}</div>` : ''}
                    <div>${escapeHtml(ms.assistant)}</div>
                  </div>`
                )
                .join('')}
            </div>
          </div>`
        : d.latestReply
          ? `<div class="codex-detail-sec">
              <h4>${T('Codex 最新进展摘要', 'Latest Codex Progress')}</h4>
              <div class="codex-quote-box">${escapeHtml(d.latestReply)}</div>
            </div>`
          : '';

    const cmdsShown = (d.recentCommands || []).slice(-4);
    const cmdsHtml =
      cmdsShown.length > 0
        ? `<div class="codex-detail-sec">
            <h4>${T(`最近执行命令（近 ${cmdsShown.length} / ${d.recentCommands.length} 条）`, `Recent Commands (${cmdsShown.length}/${d.recentCommands.length})`)}</h4>
            <div class="codex-cmd-list">
              ${cmdsShown
                .map((c) => {
                  const isErr = c.exitCode !== null && c.exitCode !== 0;
                  return `<div class="codex-cmd-item${isErr ? ' err' : ''}" title="${escapeHtml(c.cmd)}">${isErr ? `[exit ${c.exitCode}] ` : '$ '}${escapeHtml(c.cmd)}</div>`;
                })
                .join('')}
            </div>
          </div>`
        : '';

    const errsShown = (d.recentErrors || []).slice(-2);
    const errsHtml =
      errsShown.length > 0
        ? `<div class="codex-detail-sec">
            <h4>${T(`近期报错（近 ${errsShown.length} 条）`, `Recent Errors (${errsShown.length})`)}</h4>
            <div class="codex-cmd-list">
              ${errsShown.map((e) => `<div class="codex-cmd-item err" title="${escapeHtml(e)}">${escapeHtml(e)}</div>`).join('')}
            </div>
          </div>`
        : '';

    if (bodyEl) {
      bodyEl.innerHTML = `
        <div class="codex-detail-meta">
          ${wsStatus}
          <span>📁 ${escapeHtml(shortPath)}</span>
          ${m.gitBranch ? `<span>🌿 ${escapeHtml(m.gitBranch)}</span>` : ''}
          <span>${escapeHtml(m.modelDisplayName || m.model)} · ${fmtShortTok(m.tokensUsed || 0)} · ${m.turnCount || 0} ${T('轮', 'turns')}</span>
        </div>
        <div class="codex-detail-sec">
          <h4>${T('初始目标', 'Original Goal')}</h4>
          <div class="codex-quote-box">${escapeHtml(d.originalGoal || m.title)}</div>
        </div>
        ${replyHtml}
        ${filesHtml}
        ${cmdsHtml}
        ${errsHtml}
      `;
    }
  }

  $('codex-window-group')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.range-pill');
    if (!btn) return;
    const raw = btn.dataset.cxDays;
    state.codexUserPickedWindow = true;
    state.codexDays = raw === 'all' ? null : Number(raw);
    state.codexCheckedIds.clear();
    fetchCodexSessions({ force: true });
  });

  $('codex-detail-tab-group')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.text-tab');
    if (!btn) return;
    state.codexDetailTab = btn.dataset.cxDtab || 'summary';
    renderCodexDetail();
  });

  $('codex-only-unmigrated')?.addEventListener('change', (ev) => {
    state.codexOnlyUnmigrated = Boolean(ev.target.checked);
    renderCodexWorkbench();
  });

  $('codex-hide-short')?.addEventListener('change', (ev) => {
    state.codexHideShort = Boolean(ev.target.checked);
    fetchCodexSessions({ force: true });
  });

  $('codex-intent-select')?.addEventListener('change', (ev) => {
    state.codexIntent = ev.target.value === 'resume' ? 'resume' : 'warmup';
    renderCodexWorkbench();
    if (state.codexSelectedId) fetchCodexDetail(state.codexSelectedId);
  });

  $('codex-depth-select')?.addEventListener('change', (ev) => {
    const v = ev.target.value;
    state.codexDepth = v === 'compact' ? 'compact' : v === 'full' ? 'full' : 'deep';
    if (state.codexSelectedId) fetchCodexDetail(state.codexSelectedId);
  });

  $('btn-codex-sync-pill')?.addEventListener('click', () => {
    state.codexSyncOpen = !state.codexSyncOpen;
    renderCodexWorkbench();
  });

  $('codex-search')?.addEventListener('input', (ev) => {
    state.codexSearch = ev.target.value || '';
    clearTimeout(state.searchDebounce);
    state.searchDebounce = setTimeout(() => fetchCodexSessions({ force: true }), 180);
  });

  $('codex-hide-tmp')?.addEventListener('change', (ev) => {
    state.codexHideTmp = Boolean(ev.target.checked);
    fetchCodexSessions({ force: true });
  });

  $('codex-model-select')?.addEventListener('change', (ev) => {
    state.codexModel = ev.target.value || 'gemini-4-neon-medium';
    state.codexUserPickedModel = true;
  });

  $('btn-codex-select-all')?.addEventListener('click', () => {
    const list = state.codexData?.sessions || [];
    if (state.codexCheckedIds.size > 0) {
      state.codexCheckedIds.clear();
    } else {
      for (const s of list.slice(0, 20)) state.codexCheckedIds.add(s.rawId);
    }
    renderCodexWorkbench();
  });

  $('btn-codex-refresh')?.addEventListener('click', () => {
    fetchCodexSessions({ force: true });
  });

  $('btn-codex-migrate-batch')?.addEventListener('click', () => {
    const checked = [...state.codexCheckedIds];
    if (checked.length > 0) {
      triggerCodexMigration({ ids: checked });
    } else if (state.codexDays) {
      triggerCodexMigration({ days: state.codexDays });
    } else {
      const topIds = (state.codexData?.sessions || []).slice(0, 20).map((s) => s.rawId);
      if (topIds.length > 0) triggerCodexMigration({ ids: topIds });
    }
  });

  $('btn-codex-migrate-one')?.addEventListener('click', () => {
    if (state.codexSelectedId) {
      triggerCodexMigration({ ids: [state.codexSelectedId] });
    }
  });

  $('btn-codex-delta')?.addEventListener('click', async () => {
    if (!state.codexSelectedId) return;
    const btn = $('btn-codex-delta');
    if (btn) btn.disabled = true;
    try {
      const fetcher = window.sidecar?.fetch || fetch;
      const q = new URLSearchParams({ id: state.codexSelectedId, lang: state.lang });
      const activeAgyId = state.codexTargetAgyConvId || state.codexData?.currentConvId || '';
      if (activeAgyId) q.set('agyConvId', activeAgyId);
      const r = await fetcher(`/api/codex/delta?${q.toString()}`);
      const data = await r.json();
      if (!r.ok || data?.error) {
        showCodexToast(data?.error || `HTTP ${r.status}`, false);
      } else if (!data.found) {
        showCodexToast(data.error || T('未找到该 Codex 会话', 'Codex session not found'), false);
      } else if (!data.hasDelta) {
        showCodexToast(data.deltaPrompt || T('暂无新增对话需要同步', 'No new messages since last sync'), true);
      } else {
        const syncPrompt =
          T(
            '请阅读以下从 Codex 增量同步过来的最新对话进展，仅了解上下文并用 1–2 句话简明确认已掌握最新进度（请勿修改文件或执行额外任务）：\n\n',
            'Please read the incremental update synced from Codex below for context only and reply in 1–2 concise sentences confirming you are up to date (do NOT edit files or start extra work):\n\n'
          ) + data.deltaPrompt;
        const mcp = window.__TOKEN_TRACKER_MCP__;
        let sent = false;
        if (mcp?.canSendMessage?.() && typeof mcp.sendChatMessage === 'function') {
          const sr = await mcp.sendChatMessage(syncPrompt, { target: 'current' });
          sent = Boolean(sr?.ok);
        }
        if (sent) {
          showCodexToast(T(`✓ 已将 ${data.newMessageCount} 条新消息发到当前对话窗！`, `✓ Sent ${data.newMessageCount} new msgs to current chat!`), true);
          fetchCodexSessions({ force: true });
        } else if (mcp?.copyText) {
          await mcp.copyText(syncPrompt);
          showCodexToast(T(`✓ 已复制 ${data.newMessageCount} 条增量消息，粘贴到对话即可同步！`, `✓ Copied ${data.newMessageCount} delta msgs!`), true);
        }
      }
    } catch (err) {
      showCodexToast(String(err?.message || err), false);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  $('btn-codex-review')?.addEventListener('click', async () => {
    const btn = $('btn-codex-review');
    const resBox = $('codex-send-result');
    if (!btn || btn.dataset.busy === '1') return;
    const cwd = state.codexDetail?.meta?.workspacePath || '';
    if (!cwd) {
      showCodexToast(T('请先在左侧选择一个带工作区路径的会话', 'Please select a session with a workspace path first'), false);
      return;
    }
    btn.dataset.busy = '1';
    btn.disabled = true;
    const origTxt = btn.textContent;
    btn.textContent = T('🔍 审查中…', '🔍 Reviewing…');
    if (resBox) {
      resBox.classList.remove('hidden', 'ok', 'err');
      resBox.innerHTML = `<div class="codex-send-loading">${T('Codex 正在只读审查当前 git 改动（P0/P1/P2）…', 'Codex is reviewing current git diff (read-only)…')}</div>`;
    }
    try {
      const fetcher = window.sidecar?.fetch || fetch;
      const r = await fetcher('/api/codex/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd, lang: state.lang }),
      });
      const data = await r.json();
      if (resBox) {
        if (data.ok) {
          resBox.classList.add('ok');
          const replyText = String(data.reply || '');
          resBox.innerHTML = `<div class="codex-send-ok"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px"><strong>${T('🔍 Codex 代码改动审查报告（仅查看）', '🔍 Codex Git Diff Review (Read-Only)')}</strong><button type="button" class="icon-btn text-btn" id="btn-copy-review-report" style="font-size:11px">📋 ${T('复制报告', 'Copy Report')}</button></div><pre class="codex-send-reply">${escapeHtml(replyText)}</pre></div>`;
          $('btn-copy-review-report')?.addEventListener('click', async () => {
            if (window.__TOKEN_TRACKER_MCP__?.copyText) {
              const ok = await window.__TOKEN_TRACKER_MCP__.copyText(replyText);
              if (ok) showCodexToast(T('✓ 已复制代码审查报告', '✓ Copied review report'), true);
            }
          });
        } else {
          resBox.classList.add('err');
          resBox.innerHTML = `<div class="codex-send-err">${escapeHtml(data.error || T('代码审查失败', 'Review failed'))}</div>`;
        }
      }
    } catch (err) {
      if (resBox) {
        resBox.classList.add('err');
        resBox.innerHTML = `<div class="codex-send-err">${escapeHtml(String(err?.message || err))}</div>`;
      }
    } finally {
      btn.dataset.busy = '0';
      btn.disabled = false;
      btn.textContent = origTxt;
    }
  });

  $('btn-codex-copy-warmup')?.addEventListener('click', async () => {
    const prompt = state.codexDetail?.warmupPrompt;
    if (!prompt || !window.__TOKEN_TRACKER_MCP__?.copyText) return;
    const ok = await window.__TOKEN_TRACKER_MCP__.copyText(prompt);
    if (ok) {
      showCodexToast(
        state.codexIntent === 'resume'
          ? T('✓ 已复制「直接续做」交接 Prompt，可粘贴到任意新对话！', '✓ Copied resume handoff prompt to clipboard!')
          : T('✓ 已复制「仅熟悉背景、暂不干活」预热 Prompt，可粘贴到任意新对话！', '✓ Copied read-only warm-up prompt to clipboard!'),
        true
      );
    }
  });

  async function submitSendToCodex() {
    const inp = $('codex-send-input');
    const btn = $('btn-codex-send');
    const stopBtn = $('btn-codex-stop');
    const resBox = $('codex-send-result');
    if (!inp || !btn || btn.dataset.busy === '1') return;
    const prompt = inp.value.trim();
    if (!prompt) {
      inp.focus();
      return;
    }
    const targetMode = $('codex-send-target')?.value || 'resume';
    const sandbox = $('codex-send-sandbox')?.value || 'read-only';
    const curMeta = state.codexDetail?.meta || (state.codexData?.sessions || []).find((s) => s.rawId === state.codexSelectedId);
    const payload = {
      prompt,
      sandbox,
      lang: state.lang,
    };
    if (targetMode === 'resume' && state.codexSelectedId) {
      payload.sessionId = state.codexSelectedId;
    } else if (targetMode === 'new') {
      payload.newSession = true;
    }
    if (curMeta?.workspacePath) {
      payload.cwd = curMeta.workspacePath;
    }

    btn.dataset.busy = '1';
    btn.disabled = true;
    btn.textContent = T('执行中…', 'Running…');
    if (stopBtn) stopBtn.classList.remove('hidden');
    if (resBox) {
      resBox.classList.remove('hidden', 'ok', 'err');
      resBox.textContent = T('⏳ 正在调用本机 OpenAI Codex CLI 执行任务…', '⏳ Running task in local OpenAI Codex CLI…');
    }

    const fetcher = window.sidecar?.fetch || fetch;
    // Live Run Console polling: surface active commands & file changes every 1.5s
    const livePoll = setInterval(async () => {
      try {
        const sr = await fetcher('/api/codex/run-status');
        const sd = await sr.json();
        const run = sd?.run;
        if (run && run.status === 'running' && resBox) {
          const sec = Math.round((run.durationMs || 0) / 1000);
          const evs = (run.events || []).slice(-3).map((e) => `• [${e.kind}] ${e.text}`).join('\n');
          resBox.textContent = `⏳ ${T('Codex 执行中', 'Codex running')} (${sec}s${run.transport ? ` · ${run.transport}` : ''})${evs ? `\n${evs}` : ''}`;
        }
      } catch {}
    }, 1500);

    try {
      const res = await fetcher('/api/codex/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const out = await res.json();
      if (resBox) {
        resBox.classList.remove('hidden', 'ok', 'err');
        resBox.classList.add(out.ok ? 'ok' : 'err');
        if (out.ok) {
          const sec = ((out.durationMs || 0) / 1000).toFixed(1);
          const fNote = out.modifiedFiles?.length
            ? ` · ${T(`改动 ${out.modifiedFiles.length} 文件`, `${out.modifiedFiles.length} file(s)`)}`
            : '';
          const diffPart = out.gitDiffStat ? `\n\n--- git diff --stat ---\n${out.gitDiffStat.slice(0, 600)}` : '';
          resBox.textContent = `✓ Codex ${T('完成', 'done')} (${sec}s${fNote}${out.transport ? ` · ${out.transport}` : ''})${out.sessionId ? ` · #${out.sessionId.slice(0, 8)}` : ''}\n${(out.reply || T('任务已执行完毕。', 'Task completed.')).slice(0, 800)}${diffPart}`;
          const actRow = document.createElement('div');
          actRow.className = 'codex-result-actions';
          const mcp = window.__TOKEN_TRACKER_MCP__;
          const reviewPrompt = T(
            `请帮我审查刚由 Codex 完成的改动（会话 #${(out.sessionId || '').slice(0, 8)}，目录 \`${out.cwd || ''}\`）：\n\n${(out.reply || '').slice(0, 1200)}${out.gitDiffStat ? `\n\nGit Diff:\n\`\`\`\n${out.gitDiffStat.slice(0, 800)}\n\`\`\`` : ''}`,
            `Please review the recent Codex changes (session #${(out.sessionId || '').slice(0, 8)}, cwd \`${out.cwd || ''}\`):\n\n${(out.reply || '').slice(0, 1200)}${out.gitDiffStat ? `\n\nGit Diff:\n\`\`\`\n${out.gitDiffStat.slice(0, 800)}\n\`\`\`` : ''}`
          );
          if (mcp?.canSendMessage?.() && typeof mcp?.sendChatMessage === 'function') {
            const revBtn = document.createElement('button');
            revBtn.type = 'button';
            revBtn.className = 'icon-btn text-btn';
            revBtn.style.fontSize = '11px';
            revBtn.textContent = T('⚡ 发给 Antigravity Review', '⚡ Send to Antigravity Review');
            revBtn.addEventListener('click', async () => {
              const sr = await mcp.sendChatMessage(reviewPrompt, { target: 'current' });
              if (sr?.ok) {
                showCodexToast(T('✓ 已发送 Review 请求到当前对话', '✓ Sent review request to current chat'), true);
              } else if (mcp?.copyText) {
                await mcp.copyText(reviewPrompt);
                showCodexToast(T('✓ 已复制 Review 提示词，粘贴到对话即可审查', '✓ Copied review prompt to clipboard'), true);
              }
            });
            actRow.appendChild(revBtn);
          } else if (mcp?.copyText) {
            const revBtn = document.createElement('button');
            revBtn.type = 'button';
            revBtn.className = 'icon-btn text-btn';
            revBtn.style.fontSize = '11px';
            revBtn.textContent = T('📋 复制 Review 提示词', '📋 Copy Review Prompt');
            revBtn.addEventListener('click', async () => {
              const ok = await mcp.copyText(reviewPrompt);
              if (ok) {
                showCodexToast(T('✓ 已复制 Review 提示词，粘贴到当前 Antigravity 对话即可审查', '✓ Copied review prompt — paste into Antigravity chat to review'), true);
              }
            });
            actRow.appendChild(revBtn);
          }
          if (out.modifiedFiles?.length > 0 && window.__TOKEN_TRACKER_MCP__?.copyText) {
            const undoBtn = document.createElement('button');
            undoBtn.type = 'button';
            undoBtn.className = 'icon-btn text-btn';
            undoBtn.style.fontSize = '11px';
            undoBtn.textContent = T('↩ 复制回滚命令', '↩ Copy undo cmd');
            undoBtn.addEventListener('click', async () => {
              const files = out.modifiedFiles.map((f) => JSON.stringify(f.path)).join(' ');
              await window.__TOKEN_TRACKER_MCP__.copyText(`git checkout -- ${files}`);
              showCodexToast(T('✓ 已复制精准回滚命令', '✓ Copied git checkout undo command'), true);
            });
            actRow.appendChild(undoBtn);
          }
          if (actRow.childElementCount > 0) resBox.appendChild(actRow);
        } else {
          resBox.textContent = `✕ ${out.error || T('Codex 执行失败', 'Codex execution failed')}`;
        }
      }
      if (out.ok) {
        inp.value = '';
        fetchCodexSessions({ force: true });
        if (out.sessionId) {
          state.codexSelectedId = out.sessionId;
          fetchCodexDetail(out.sessionId);
        } else if (state.codexSelectedId) {
          fetchCodexDetail(state.codexSelectedId);
        }
      }
    } catch (err) {
      if (resBox) {
        resBox.classList.remove('hidden', 'ok');
        resBox.classList.add('err');
        resBox.textContent = `✕ ${String(err?.message || err)}`;
      }
    } finally {
      clearInterval(livePoll);
      if (stopBtn) stopBtn.classList.add('hidden');
      delete btn.dataset.busy;
      btn.disabled = false;
      btn.textContent = T('➤ 发给 Codex', '➤ Send to Codex');
    }
  }

  $('btn-codex-stop')?.addEventListener('click', async () => {
    try {
      const fetcher = window.sidecar?.fetch || fetch;
      await fetcher('/api/codex/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    } catch {}
  });

  $('codex-autosync-select')?.addEventListener('change', async (ev) => {
    const mins = Math.max(0, Math.floor(Number(ev.target.value) || 0));
    if (state.codexData) state.codexData.codexAutoSyncMinutes = mins;
    try {
      const fetcher = window.sidecar?.fetch || fetch;
      await fetcher('/api/prefs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codexAutoSyncMinutes: mins }),
      });
      showCodexToast(
        mins > 0
          ? T(`✓ 已开启定期增量同步（每 ${mins} 分钟检查一次，仅补充上下文不干活）`, `✓ Periodic auto-sync enabled (every ${mins}m, context-only)`)
          : T('✓ 已关闭定期增量同步', '✓ Periodic auto-sync disabled'),
        true
      );
    } catch {}
  });

  $('codex-collab-toggle')?.addEventListener('click', async () => {
    const cur = state.codexData?.codexCollabEnabled !== false;
    const enabled = !cur;
    if (state.codexData) state.codexData.codexCollabEnabled = enabled;
    renderCodexWorkbench();
    try {
      const fetcher = window.sidecar?.fetch || fetch;
      await fetcher('/api/prefs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codexCollabEnabled: enabled }),
      });
    } catch {}
  });

  $('btn-codex-send')?.addEventListener('click', submitSendToCodex);
  $('codex-send-input')?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      submitSendToCodex();
    }
  });

  // Global keyboard shortcuts: `/` focuses search, `r` refreshes, `1-7` switches tabs
  document.addEventListener('keydown', (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const pricingModal = $('pricing-modal');
    if (pricingModal && !pricingModal.classList.contains('hidden')) return;
    const tag = (ev.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || ev.target?.isContentEditable) return;
    if (ev.key === '/') {
      const sInp = state.tab === 'codex' ? $('codex-search') : $('session-search');
      if (sInp) {
        ev.preventDefault();
        sInp.focus();
      }
    } else if (ev.key === 'r' || ev.key === 'R') {
      ev.preventDefault();
      if (state.tab === 'codex') fetchCodexSessions({ force: true });
      else fetchStats({ force: true });
    } else if (/^[1-7]$/.test(ev.key)) {
      const tabBtns = [...document.querySelectorAll('[data-tab]')];
      const targetBtn = tabBtns[parseInt(ev.key, 10) - 1];
      if (targetBtn) targetBtn.click();
    }
  });

  // Live-track active conversation changes in Native Sidecar mode across ALL tabs
  window.__TOKEN_TRACKER_MCP__?.onConversationChange?.((newConvId) => {
    if (!newConvId) return;
    state.codexTargetAgyConvId = newConvId;
    try { sessionStorage.setItem('tt_codex_agy_conv', newConvId); } catch {}
    if (!state.contextManualPinned) {
      state.contextConvId = newConvId;
      state.contextEtag = null;
    }
    if (state.tab === 'codex') {
      fetchCodexSessions({ force: true });
    } else if (state.tab === 'context' && !state.contextManualPinned) {
      fetchConversationContext({ force: true });
    }
  });

  // Instant 0ms initial fetch in Native Sidecar mode; skip overview fetch when launched directly to ?tab=codex
  if (window.__TOKEN_TRACKER_MCP__?.isSidecar) {
    const isCodexLaunch = /[?&]tab=codex(?:&|$)/.test(window.location.search || '');
    if (!isCodexLaunch && state.tab !== 'codex' && !state.stats) fetchStats({ force: true });
  } else if (window.__TOKEN_TRACKER_MCP__?.ready) {
    Promise.race([window.__TOKEN_TRACKER_MCP__.ready, new Promise((r) => setTimeout(r, 80))]).then(() => {
      setTimeout(() => {
        if (state.tab !== 'codex' && !state.stats) fetchStats({ force: true });
      }, 25);
    });
  } else {
    fetchStats({ force: true });
  }
  setInterval(() => {
    if (document.hidden || state.tab !== 'context') return;
    const c = state.contextData?.context;
    const pill = $('ctx-ttl-pill');
    if (!c?.lastCallTsMs || !pill) return;
    const rem = (c.cacheTtlSec || 300) - Math.max(0, Math.floor((Date.now() - c.lastCallTsMs) / 1000));
    pill.classList.remove('warn', 'expired');
    if (rem <= 0) {
      pill.classList.add('expired');
      pill.textContent = T('已过 TTL', 'TTL expired');
    } else {
      if (rem < 60) pill.classList.add('warn');
      const m = Math.floor(rem / 60);
      const s = String(rem % 60).padStart(2, '0');
      pill.textContent = T(`缓存剩余 ${m}m ${s}s`, `Cache ${m}m ${s}s`);
    }
  }, 1000);
  state.pollTimer = setInterval(() => {
    if (!document.hidden && state.tab !== 'codex') {
      fetchStats();
      if (state.tab === 'context') fetchConversationContext();
    }
  }, 5000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.tab !== 'codex') {
      fetchStats();
      if (state.tab === 'context') fetchConversationContext();
    }
  });
})();
