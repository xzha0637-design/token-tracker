/**
 * Budget & Burn-Rate Guard for Token Tracker.
 *
 * Persists user-configured daily USD budget, 5-hour rolling window USD limit,
 * and consecutive cache-drop warning threshold in `${PLUGIN_DATA}/budget.json`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { atomicWriteJson } from './atomic-fs.mjs';

export const DEFAULT_BUDGET_CONFIG = {
  enabled: false,
  dailyUsdLimit: 25,
  window5hUsdLimit: 10,
  warnAtPct: 80,
  cacheDropStreakWarn: 2,
};

export function getBudgetPath(env = process.env) {
  const dir = env.TOKEN_TRACKER_DATA_DIR || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'token-tracker');
  return join(dir, 'budget.json');
}

export function loadBudgetConfig({ env = process.env } = {}) {
  const path = getBudgetPath(env);
  try {
    if (existsSync(path)) {
      const raw = JSON.parse(readFileSync(path, 'utf8'));
      if (raw && typeof raw === 'object') {
        return {
          path,
          enabled: Boolean(raw.enabled),
          dailyUsdLimit: Math.max(0, Number(raw.dailyUsdLimit ?? DEFAULT_BUDGET_CONFIG.dailyUsdLimit) || 0),
          window5hUsdLimit: Math.max(0, Number(raw.window5hUsdLimit ?? DEFAULT_BUDGET_CONFIG.window5hUsdLimit) || 0),
          warnAtPct: Math.max(10, Math.min(100, Number(raw.warnAtPct ?? DEFAULT_BUDGET_CONFIG.warnAtPct) || 80)),
          cacheDropStreakWarn: Math.max(1, Math.min(10, Number(raw.cacheDropStreakWarn ?? DEFAULT_BUDGET_CONFIG.cacheDropStreakWarn) || 2)),
        };
      }
    }
  } catch {}
  return { path, ...DEFAULT_BUDGET_CONFIG };
}

export function saveBudgetConfig(patch = {}, { env = process.env } = {}) {
  const prev = loadBudgetConfig({ env });
  const next = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled,
    dailyUsdLimit:
      patch.dailyUsdLimit !== undefined ? Math.max(0, Number(patch.dailyUsdLimit) || 0) : prev.dailyUsdLimit,
    window5hUsdLimit:
      patch.window5hUsdLimit !== undefined ? Math.max(0, Number(patch.window5hUsdLimit) || 0) : prev.window5hUsdLimit,
    warnAtPct:
      patch.warnAtPct !== undefined
        ? Math.max(10, Math.min(100, Number(patch.warnAtPct) || 80))
        : prev.warnAtPct,
    cacheDropStreakWarn:
      patch.cacheDropStreakWarn !== undefined
        ? Math.max(1, Math.min(10, Number(patch.cacheDropStreakWarn) || 2))
        : prev.cacheDropStreakWarn,
    updatedAt: new Date().toISOString(),
  };
  atomicWriteJson(prev.path, next);
  return { path: prev.path, ...next };
}

/**
 * Evaluate current spend & context health against the user's budget guardrails.
 * Returns structured alerts (empty when disabled or within safe thresholds).
 */
export function evaluateBudgetAlerts({
  todayCostUsd = 0,
  window5hCostUsd = 0,
  consecutiveCacheDrops = 0,
  config = null,
  env = process.env,
} = {}) {
  const cfg = config || loadBudgetConfig({ env });
  const alerts = [];
  const dailyPct = cfg.dailyUsdLimit > 0 ? Math.round((todayCostUsd / cfg.dailyUsdLimit) * 1000) / 10 : 0;
  const window5hPct = cfg.window5hUsdLimit > 0 ? Math.round((window5hCostUsd / cfg.window5hUsdLimit) * 1000) / 10 : 0;

  if (cfg.enabled) {
    if (cfg.dailyUsdLimit > 0 && dailyPct >= 100) {
      alerts.push({
        level: 'critical',
        kind: 'daily_budget_exceeded',
        pct: dailyPct,
        actualUsd: todayCostUsd,
        limitUsd: cfg.dailyUsdLimit,
        messageEn: `Daily spend ($${todayCostUsd.toFixed(2)}) exceeded budget ($${cfg.dailyUsdLimit.toFixed(2)})`,
        messageZh: `今日费用 ($${todayCostUsd.toFixed(2)}) 已超出日预算 ($${cfg.dailyUsdLimit.toFixed(2)})`,
      });
    } else if (cfg.dailyUsdLimit > 0 && dailyPct >= cfg.warnAtPct) {
      alerts.push({
        level: 'warning',
        kind: 'daily_budget_warning',
        pct: dailyPct,
        actualUsd: todayCostUsd,
        limitUsd: cfg.dailyUsdLimit,
        messageEn: `Daily spend at ${dailyPct}% ($${todayCostUsd.toFixed(2)} / $${cfg.dailyUsdLimit.toFixed(2)})`,
        messageZh: `今日费用已达预算 ${dailyPct}% ($${todayCostUsd.toFixed(2)} / $${cfg.dailyUsdLimit.toFixed(2)})`,
      });
    }

    if (cfg.window5hUsdLimit > 0 && window5hPct >= 100) {
      alerts.push({
        level: 'critical',
        kind: 'window5h_budget_exceeded',
        pct: window5hPct,
        actualUsd: window5hCostUsd,
        limitUsd: cfg.window5hUsdLimit,
        messageEn: `5h burn rate ($${window5hCostUsd.toFixed(2)}) exceeded limit ($${cfg.window5hUsdLimit.toFixed(2)})`,
        messageZh: `近 5 小时消耗 ($${window5hCostUsd.toFixed(2)}) 已超阈值 ($${cfg.window5hUsdLimit.toFixed(2)})`,
      });
    } else if (cfg.window5hUsdLimit > 0 && window5hPct >= cfg.warnAtPct) {
      alerts.push({
        level: 'warning',
        kind: 'window5h_budget_warning',
        pct: window5hPct,
        actualUsd: window5hCostUsd,
        limitUsd: cfg.window5hUsdLimit,
        messageEn: `5h burn rate at ${window5hPct}% ($${window5hCostUsd.toFixed(2)} / $${cfg.window5hUsdLimit.toFixed(2)})`,
        messageZh: `近 5 小时消耗达阈值 ${window5hPct}% ($${window5hCostUsd.toFixed(2)} / $${cfg.window5hUsdLimit.toFixed(2)})`,
      });
    }
  }

  if (consecutiveCacheDrops >= cfg.cacheDropStreakWarn) {
    alerts.push({
      level: 'warning',
      kind: 'cache_drop_streak',
      streak: consecutiveCacheDrops,
      messageEn: `${consecutiveCacheDrops} consecutive cache drops detected — consider starting a fresh chat with Handoff`,
      messageZh: `检测到连续 ${consecutiveCacheDrops} 步缓存失效，建议用 Handoff 开启新对话止损`,
    });
  }

  return {
    config: cfg,
    todayCostUsd,
    window5hCostUsd,
    dailyPct,
    window5hPct,
    status: alerts.some((a) => a.level === 'critical')
      ? 'critical'
      : alerts.length > 0
        ? 'warning'
        : 'ok',
    alerts,
  };
}
