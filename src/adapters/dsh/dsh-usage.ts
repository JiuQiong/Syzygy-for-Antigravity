import fs from 'node:fs';
import path from 'node:path';
import type {
  ContextPressureSnapshot,
  DailyLedgerSummary,
  DshUsageState,
  ProviderBalanceSnapshot,
  SessionPerfStats,
} from '../../types.js';
import { resolveDeepSeekApiKey, resolveDshHome } from './dsh-config.js';

function getMtime(fp: string): number | null {
  try {
    return fs.statSync(fp).mtimeMs;
  } catch {
    return null;
  }
}

function getLocalDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * DeepSeek peak hours: Mon-Fri 01:00-04:00 UTC and 06:00-10:00 UTC (Beijing 09:00-12:00 & 14:00-18:00).
 * Off-peak hours receive a 50% discount.
 */
function isDeepSeekPeakHour(tsMs: number): boolean {
  const d = new Date(tsMs);
  const day = d.getUTCDay(); // 0=Sun, 6=Sat
  if (day === 0 || day === 6) return false;
  const h = d.getUTCHours();
  return (h >= 1 && h < 4) || (h >= 6 && h < 10);
}

/**
 * Estimate cost from DeepSeek token counts using official DeepSeek API rates (CNY or USD per 1M tokens).
 */
export function estimateDeepSeekTokenCost(opts: {
  uncachedInputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  model?: string | null;
  currency?: string | null;
  timestampMs?: number;
}): number {
  const isUsd = (opts.currency ?? 'CNY').toUpperCase() === 'USD';
  const modelLower = String(opts.model ?? '').toLowerCase();
  const isPro = modelLower.includes('pro') || modelLower.includes('v4-pro');

  // Peak prices per 1M tokens
  let hitRate: number;
  let missRate: number;
  let outRate: number;
  if (isUsd) {
    if (isPro) {
      hitRate = 0.044;
      missRate = 1.32;
      outRate = 3.96;
    } else {
      hitRate = 0.006;
      missRate = 0.30;
      outRate = 1.20;
    }
  } else {
    if (isPro) {
      hitRate = 0.30;
      missRate = 9.00;
      outRate = 27.00;
    } else {
      hitRate = 0.04;
      missRate = 2.00;
      outRate = 8.00;
    }
  }

  const multiplier = isDeepSeekPeakHour(opts.timestampMs ?? Date.now()) ? 1.0 : 0.5;
  const cost =
    ((opts.cacheReadTokens * hitRate +
      opts.uncachedInputTokens * missRate +
      opts.outputTokens * outRate) /
      1_000_000) *
    multiplier;
  return Number(Math.max(0, cost).toFixed(6));
}

interface SessionLedgerEstimate {
  latestDay: DailyLedgerSummary | null;
  todayCost: number;
  todayCalls: number;
  monthCost: number;
  monthCalls: number;
  totalRecordedCost: number;
  totalRecordedCalls: number;
  updatedAt: number | null;
}

export class DshUsageReader {
  private lastSnapMtime: number | null | undefined = undefined;
  private lastLedgerMtime: number | null | undefined = undefined;
  private lastDateKey = '';
  private lastSessionsScanAt = 0;
  private cachedUsage: DshUsageState | null = null;

  // Live DeepSeek Official API balance cache (used when Desktop provider-snapshots.json is absent)
  private apiBalances: ProviderBalanceSnapshot[] = [];
  private apiBalanceFetchedAt = 0;
  private apiBalanceInFlight: Promise<void> | null = null;

  /**
   * When Desktop `provider-snapshots.json` is absent, query `https://api.deepseek.com/user/balance`
   * directly using the user's configured DeepSeek API key (from env or DSH cordis.patch.yml).
   */
  async refreshApiBalanceIfNeeded(force = false): Promise<void> {
    const snapPath = path.join(resolveDshHome(), 'dsh-usage', 'provider-snapshots.json');
    if (getMtime(snapPath) !== null) return;

    const now = Date.now();
    const minInterval = force ? 10_000 : 60_000;
    if (now - this.apiBalanceFetchedAt < minInterval) return;

    if (this.apiBalanceInFlight) {
      await this.apiBalanceInFlight;
      return;
    }

    const apiKey = resolveDeepSeekApiKey();
    if (!apiKey) return;

    const baseUrl = (process.env.DEEPSEEK_API_BASE_URL?.trim() || 'https://api.deepseek.com').replace(
      /\/+$/,
      '',
    );

    this.apiBalanceInFlight = (async () => {
      try {
        const res = await fetch(`${baseUrl}/user/balance`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(3000),
        });
        this.apiBalanceFetchedAt = Date.now();
        if (!res.ok) return;
        const body = (await res.json()) as {
          is_available?: boolean;
          balance_infos?: Array<{
            currency?: string;
            total_balance?: string;
            granted_balance?: string;
            topped_up_balance?: string;
          }>;
        };
        if (!Array.isArray(body?.balance_infos)) return;

        const fetchedAt = Date.now();
        const nextBalances: ProviderBalanceSnapshot[] = [];
        for (const info of body.balance_infos) {
          if (!info || info.total_balance === undefined || info.total_balance === null) continue;
          const totalStr = String(info.total_balance).trim();
          const numVal = Number(totalStr.replace(/[^0-9.-]/g, ''));
          nextBalances.push({
            provider: 'deepseek-official',
            displayName: 'DeepSeek API',
            currency: typeof info.currency === 'string' ? info.currency : null,
            totalBalance: totalStr,
            numericBalance: Number.isFinite(numVal) ? numVal : null,
            updatedAt: fetchedAt,
          });
        }
        if (nextBalances.length > 0) {
          // Prefer CNY first if multiple currencies are returned
          nextBalances.sort((a, b) => {
            if (a.currency === 'CNY' && b.currency !== 'CNY') return -1;
            if (b.currency === 'CNY' && a.currency !== 'CNY') return 1;
            return 0;
          });
          this.apiBalances = nextBalances;
          this.cachedUsage = null;
        }
      } catch {
        this.apiBalanceFetchedAt = Date.now();
      } finally {
        this.apiBalanceInFlight = null;
      }
    })();

    await this.apiBalanceInFlight;
  }

  private triggerBackgroundBalanceRefresh(force = false): void {
    void this.refreshApiBalanceIfNeeded(force).catch(() => {
      // Silently ignore network errors
    });
  }

  /**
   * Fallback for standalone DSH CLI users (no Desktop usage-ledger.json):
   * aggregate token usage from `~/.dsh/storages/session_projcache/sessions/*.json` and estimate cost.
   */
  private estimateUsageFromSessions(
    dshHome: string,
    todayDate: string,
    monthPrefix: string,
    currency: string,
  ): SessionLedgerEstimate | null {
    const sessionsDir = path.join(dshHome, 'storages', 'session_projcache', 'sessions');
    if (!fs.existsSync(sessionsDir)) return null;

    let files: string[];
    try {
      files = fs.readdirSync(sessionsDir).filter((f) => f.endsWith('.json'));
    } catch {
      return null;
    }
    if (files.length === 0) return null;

    const byDay = new Map<
      string,
      { calls: number; inputTokens: number; cachedInputTokens: number; outputTokens: number; cost: number }
    >();
    let latestTs: number | null = null;
    let totalRecordedCalls = 0;
    let totalRecordedCost = 0;

    for (const file of files) {
      const fp = path.join(sessionsDir, file);
      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(fp).mtimeMs;
      } catch {
        continue;
      }

      try {
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as {
          record?: {
            identity?: { createdAt?: number; model?: string };
            rows?: Record<string, { val?: unknown }>;
          };
        };
        const rows = parsed?.record?.rows;
        if (!rows) continue;

        const tu = rows.tokenUsage?.val as { totals?: Record<string, unknown> } | undefined;
        const totals = tu?.totals;
        if (!totals || typeof totals !== 'object') continue;

        const uncachedIn = Math.max(0, Number(totals.uncachedInputTokens ?? 0));
        const cacheRead = Math.max(0, Number(totals.cacheReadTokens ?? 0));
        const cacheWrite = Math.max(0, Number(totals.cacheWriteTokens ?? 0));
        const out = Math.max(0, Number(totals.outputTokens ?? 0));
        if (uncachedIn === 0 && cacheRead === 0 && out === 0) continue;

        const ss = rows.sessionStats?.val as { turns?: unknown } | undefined;
        const tb = rows.turnBoundary?.val as { lastTurn?: unknown } | undefined;
        const calls = Math.max(1, Number(ss?.turns ?? tb?.lastTurn ?? 1));

        const modelRow = rows.model?.val ?? rows.defaultModel?.val ?? parsed?.record?.identity?.model;
        const modelStr =
          typeof modelRow === 'string'
            ? modelRow
            : modelRow && typeof modelRow === 'object'
              ? String((modelRow as Record<string, unknown>).model ?? '')
              : '';

        const ts =
          mtimeMs > 0
            ? mtimeMs
            : typeof parsed?.record?.identity?.createdAt === 'number'
              ? parsed.record.identity.createdAt
              : Date.now();
        if (!latestTs || ts > latestTs) latestTs = ts;

        const dateKey = getLocalDateKey(new Date(ts));
        const cost = estimateDeepSeekTokenCost({
          uncachedInputTokens: uncachedIn + cacheWrite,
          cacheReadTokens: cacheRead,
          outputTokens: out,
          model: modelStr,
          currency,
          timestampMs: ts,
        });

        const cur = byDay.get(dateKey) ?? {
          calls: 0,
          inputTokens: 0,
          cachedInputTokens: 0,
          outputTokens: 0,
          cost: 0,
        };
        cur.calls += calls;
        cur.inputTokens += uncachedIn + cacheRead + cacheWrite;
        cur.cachedInputTokens += cacheRead;
        cur.outputTokens += out;
        cur.cost += cost;
        byDay.set(dateKey, cur);

        totalRecordedCalls += calls;
        totalRecordedCost += cost;
      } catch {
        // Skip unreadable or partial cache file
      }
    }

    if (byDay.size === 0) return null;

    let todayCost = 0;
    let todayCalls = 0;
    let monthCost = 0;
    let monthCalls = 0;
    let latestDay: DailyLedgerSummary | null = null;

    const sortedDates = Array.from(byDay.keys()).sort();
    for (const d of sortedDates) {
      const agg = byDay.get(d)!;
      if (d === todayDate) {
        todayCost += agg.cost;
        todayCalls += agg.calls;
      }
      if (d.startsWith(monthPrefix)) {
        monthCost += agg.cost;
        monthCalls += agg.calls;
      }
      latestDay = {
        date: d,
        calls: agg.calls,
        inputTokens: agg.inputTokens,
        cachedInputTokens: agg.cachedInputTokens,
        outputTokens: agg.outputTokens,
        cost: Number(agg.cost.toFixed(4)),
      };
    }

    return {
      latestDay,
      todayCost: Number(todayCost.toFixed(4)),
      todayCalls,
      monthCost: Number(monthCost.toFixed(4)),
      monthCalls,
      totalRecordedCost: Number(totalRecordedCost.toFixed(4)),
      totalRecordedCalls,
      updatedAt: latestTs,
    };
  }

  readUsageState(force = false): DshUsageState | null {
    const dshHome = resolveDshHome();
    const usageRoot = path.join(dshHome, 'dsh-usage');
    const snapPath = path.join(usageRoot, 'provider-snapshots.json');
    const ledgerPath = path.join(usageRoot, 'usage-ledger.json');

    const snapMtime = getMtime(snapPath);
    const ledgerMtime = getMtime(ledgerPath);
    const todayDate = getLocalDateKey();
    const monthPrefix = todayDate.slice(0, 7);
    const now = Date.now();

    const usingFallbackSessions = ledgerMtime === null;
    const fallbackFresh = !usingFallbackSessions || now - this.lastSessionsScanAt < 5_000;

    if (
      !force &&
      this.cachedUsage !== null &&
      snapMtime === this.lastSnapMtime &&
      ledgerMtime === this.lastLedgerMtime &&
      todayDate === this.lastDateKey &&
      fallbackFresh
    ) {
      if (snapMtime === null) {
        this.triggerBackgroundBalanceRefresh(false);
      }
      return this.cachedUsage;
    }

    const balances: ProviderBalanceSnapshot[] = [];
    let updatedAt: number | null = null;

    if (snapMtime !== null) {
      try {
        const raw = JSON.parse(fs.readFileSync(snapPath, 'utf8')) as {
          providers?: Record<string, Record<string, unknown>>;
        };
        if (raw?.providers && typeof raw.providers === 'object') {
          for (const [key, entry] of Object.entries(raw.providers)) {
            if (!entry || typeof entry !== 'object') continue;
            const bal = entry.balance as Record<string, unknown> | undefined;
            if (!bal || bal.totalBalance === undefined || bal.totalBalance === null) continue;
            const ts =
              typeof bal.updatedAt === 'number'
                ? bal.updatedAt
                : typeof entry.updatedAt === 'number'
                  ? entry.updatedAt
                  : null;
            if (ts && (!updatedAt || ts > updatedAt)) updatedAt = ts;
            const totalStr = String(bal.totalBalance);
            const numericVal = Number(totalStr.replace(/[^0-9.-]/g, ''));
            balances.push({
              provider: typeof entry.provider === 'string' ? entry.provider : key,
              displayName: typeof entry.displayName === 'string' ? entry.displayName : key,
              currency: typeof bal.currency === 'string' ? bal.currency : null,
              totalBalance: totalStr,
              numericBalance: Number.isFinite(numericVal) ? numericVal : null,
              updatedAt: ts,
            });
          }
        }
      } catch {
        // Ignore malformed
      }
    } else {
      // Desktop provider-snapshots.json missing -> use live DeepSeek Official API cache & trigger refresh
      this.triggerBackgroundBalanceRefresh(force);
      for (const b of this.apiBalances) {
        balances.push(b);
        if (b.updatedAt && (!updatedAt || b.updatedAt > updatedAt)) {
          updatedAt = b.updatedAt;
        }
      }
    }

    const dedupBalances: ProviderBalanceSnapshot[] = [];
    const seen = new Set<string>();
    for (const b of balances) {
      const sig = `${b.currency ?? ''}:${b.totalBalance ?? ''}`;
      if (seen.has(sig) && b.provider === 'deepseek') continue;
      seen.add(sig);
      dedupBalances.push(b);
    }

    let latestDay: DailyLedgerSummary | null = null;
    let todayCost = 0;
    let todayCalls = 0;
    let monthCost = 0;
    let monthCalls = 0;
    let totalRecordedCost = 0;
    let totalRecordedCalls = 0;
    let estimated = false;
    const inferredCurrency = dedupBalances[0]?.currency ?? 'CNY';

    if (ledgerMtime !== null) {
      try {
        const raw = JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) as {
          days?: Record<string, Record<string, Record<string, Record<string, unknown>>>>;
        };
        if (raw?.days && typeof raw.days === 'object') {
          const dates = Object.keys(raw.days).sort();
          for (const d of dates) {
            let calls = 0;
            let uncachedIn = 0;
            let cacheRead = 0;
            let output = 0;
            let cost = 0;
            const dayObj = raw.days[d] ?? {};
            for (const provObj of Object.values(dayObj)) {
              if (!provObj || typeof provObj !== 'object') continue;
              for (const modelStats of Object.values(provObj)) {
                if (!modelStats || typeof modelStats !== 'object') continue;
                calls += Number(modelStats.calls ?? 0);
                uncachedIn += Number(modelStats.inputTokens ?? 0);
                cacheRead += Number(modelStats.cacheReadTokens ?? 0);
                output += Number(modelStats.outputTokens ?? 0);
                cost += Number(modelStats.cost ?? 0);
              }
            }
            totalRecordedCalls += calls;
            totalRecordedCost += cost;
            if (d === todayDate) {
              todayCost += cost;
              todayCalls += calls;
            }
            if (d.startsWith(monthPrefix)) {
              monthCost += cost;
              monthCalls += calls;
            }
            latestDay = {
              date: d,
              calls,
              inputTokens: uncachedIn + cacheRead,
              cachedInputTokens: cacheRead,
              outputTokens: output,
              cost: Number(cost.toFixed(4)),
            };
          }
        }
      } catch {
        // Ignore malformed
      }
    } else {
      // Desktop usage-ledger.json missing -> estimate from session_projcache token logs
      this.lastSessionsScanAt = now;
      const est = this.estimateUsageFromSessions(dshHome, todayDate, monthPrefix, inferredCurrency);
      if (est) {
        estimated = true;
        latestDay = est.latestDay;
        todayCost = est.todayCost;
        todayCalls = est.todayCalls;
        monthCost = est.monthCost;
        monthCalls = est.monthCalls;
        totalRecordedCost = est.totalRecordedCost;
        totalRecordedCalls = est.totalRecordedCalls;
        if (est.updatedAt && (!updatedAt || est.updatedAt > updatedAt)) {
          updatedAt = est.updatedAt;
        }
      }
    }

    this.lastSnapMtime = snapMtime;
    this.lastLedgerMtime = ledgerMtime;
    this.lastDateKey = todayDate;

    const source: DshUsageState['source'] =
      snapMtime !== null || ledgerMtime !== null
        ? 'desktop'
        : dedupBalances.length > 0 && latestDay
          ? 'api-and-sessions'
          : dedupBalances.length > 0
            ? 'api-only'
            : 'sessions-estimated';

    if (dedupBalances.length === 0 && !latestDay) {
      this.cachedUsage = null;
    } else {
      this.cachedUsage = {
        balances: dedupBalances,
        latestDay,
        todayDate,
        todayCost: Number(todayCost.toFixed(4)),
        todayCalls,
        monthPrefix,
        monthCost: Number(monthCost.toFixed(4)),
        monthCalls,
        totalRecordedCost: Number(totalRecordedCost.toFixed(4)),
        totalRecordedCalls,
        updatedAt,
        currency: inferredCurrency,
        estimated,
        source,
      };
    }

    return this.cachedUsage;
  }

  readSessionTelemetry(sessionId: string): {
    contextPressure: ContextPressureSnapshot | null;
    perfStats: SessionPerfStats | null;
  } {
    const cachePath = path.join(
      resolveDshHome(),
      'storages',
      'session_projcache',
      'sessions',
      `${sessionId}.json`,
    );
    if (!fs.existsSync(cachePath)) {
      return { contextPressure: null, perfStats: null };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as {
        record?: { rows?: Record<string, { val?: Record<string, unknown> }> };
      };
      const rows = parsed?.record?.rows;
      if (!rows) return { contextPressure: null, perfStats: null };

      let contextPressure: ContextPressureSnapshot | null = null;
      const cpVal = rows.contextPressure?.val;
      const cbVal = rows.contextBreakdown?.val;
      const breakdown = (cbVal?.breakdown ?? {}) as Record<string, unknown>;
      if (cpVal && typeof cpVal === 'object') {
        const surfaceTokens = Number(cpVal.surfaceTokens ?? 0);
        const contextWindow =
          typeof cpVal.contextWindow === 'number' && cpVal.contextWindow > 0
            ? cpVal.contextWindow
            : null;
        const pressureTokens =
          typeof cpVal.pressureTokens === 'number' ? cpVal.pressureTokens : null;
        if (surfaceTokens > 0 || (pressureTokens ?? 0) > 0) {
          contextPressure = {
            surfaceTokens,
            contextWindow,
            pressureTokens,
            systemTokens: Number(breakdown.systemTokens ?? 0),
            toolsTokens: Number(breakdown.toolsTokens ?? 0),
            messageTokens: Number(breakdown.messageTokens ?? 0),
          };
        }
      }

      let perfStats: SessionPerfStats | null = null;
      const ssVal = rows.sessionStats?.val;
      if (ssVal && typeof ssVal === 'object') {
        const llmMs = Number(ssVal.llmMs ?? 0);
        const toolMs = Number(ssVal.toolMs ?? 0);
        const ttftMs = Number(ssVal.ttftMs ?? 0);
        const ttftSteps = Number(ssVal.ttftSteps ?? 0);
        const decodeMs = Number(ssVal.decodeMs ?? 0);
        const decodeTokens = Number(ssVal.decodeTokens ?? 0);
        const decodeTokPerSec =
          decodeMs > 0 && decodeTokens > 0
            ? Number(((decodeTokens / decodeMs) * 1000).toFixed(1))
            : null;
        if (llmMs > 0 || toolMs > 0 || decodeTokens > 0) {
          perfStats = {
            llmMs,
            toolMs,
            ttftMs,
            ttftSteps,
            decodeMs,
            decodeTokens,
            decodeTokPerSec,
          };
        }
      }

      return { contextPressure, perfStats };
    } catch {
      return { contextPressure: null, perfStats: null };
    }
  }
}
