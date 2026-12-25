import fs from 'node:fs';
import path from 'node:path';
import type {
  ContextPressureSnapshot,
  DailyLedgerSummary,
  DshUsageState,
  ProviderBalanceSnapshot,
  SessionPerfStats,
} from '../../types.js';
import { resolveDshHome } from './dsh-config.js';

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

export class DshUsageReader {
  private lastSnapMtime: number | null | undefined = undefined;
  private lastLedgerMtime: number | null | undefined = undefined;
  private lastDateKey = '';
  private cachedUsage: DshUsageState | null = null;

  readUsageState(force = false): DshUsageState | null {
    const usageRoot = path.join(resolveDshHome(), 'dsh-usage');
    const snapPath = path.join(usageRoot, 'provider-snapshots.json');
    const ledgerPath = path.join(usageRoot, 'usage-ledger.json');

    const snapMtime = getMtime(snapPath);
    const ledgerMtime = getMtime(ledgerPath);
    const todayDate = getLocalDateKey();
    const monthPrefix = todayDate.slice(0, 7);

    if (
      !force &&
      this.cachedUsage !== null &&
      snapMtime === this.lastSnapMtime &&
      ledgerMtime === this.lastLedgerMtime &&
      todayDate === this.lastDateKey
    ) {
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
    }

    this.lastSnapMtime = snapMtime;
    this.lastLedgerMtime = ledgerMtime;
    this.lastDateKey = todayDate;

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
