import fs from 'node:fs';
import path from 'node:path';
import type { CodexQuotaState, RateLimitWindow } from '../../types.js';
import { resolveCodexHome } from './codex-config.js';

interface RawRateLimitWindow {
  used_percent?: unknown;
  window_minutes?: unknown;
  resets_at?: unknown;
}

interface RawCredits {
  has_credits?: unknown;
  unlimited?: unknown;
  balance?: unknown;
}

interface RawRateLimits {
  limit_id?: unknown;
  primary?: RawRateLimitWindow | null;
  secondary?: RawRateLimitWindow | null;
  credits?: RawCredits | null;
  plan_type?: unknown;
}

function parseWindow(raw: RawRateLimitWindow | null | undefined): RateLimitWindow | null {
  if (!raw || typeof raw !== 'object') return null;
  const used = Number(raw.used_percent);
  const mins = Number(raw.window_minutes);
  if (!Number.isFinite(used) || !Number.isFinite(mins)) return null;
  const resetsSec = Number(raw.resets_at);
  const resetsAt =
    Number.isFinite(resetsSec) && resetsSec > 0
      ? resetsSec > 1e12
        ? Math.round(resetsSec)
        : Math.round(resetsSec * 1000)
      : null;
  return {
    usedPercent: Math.max(0, Math.min(100, Math.round(used))),
    windowMinutes: Math.max(1, Math.round(mins)),
    resetsAt,
  };
}

export function getEffectiveWindowUsedPercent(win: RateLimitWindow | null, now = Date.now()): number | null {
  if (!win) return null;
  // If the quota window has already reset in the past, treat effective usage as 0%
  if (win.resetsAt && win.resetsAt <= now) return 0;
  return win.usedPercent;
}

export function parseRateLimitsPayload(
  raw: unknown,
  timestampIso: unknown,
  sourceThreadId: string | null = null,
): CodexQuotaState | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as RawRateLimits;
  const primary = parseWindow(r.primary);
  const secondary = parseWindow(r.secondary);
  if (!primary && !secondary) return null;

  const parsedTs = typeof timestampIso === 'string' ? Date.parse(timestampIso) : NaN;
  const updatedAt = Number.isFinite(parsedTs) ? parsedTs : Date.now();
  const credits = r.credits && typeof r.credits === 'object' ? r.credits : null;

  return {
    planType: typeof r.plan_type === 'string' && r.plan_type.trim() ? r.plan_type.trim() : null,
    limitId: typeof r.limit_id === 'string' && r.limit_id.trim() ? r.limit_id.trim() : null,
    primary,
    secondary,
    creditsBalance:
      credits && (typeof credits.balance === 'string' || typeof credits.balance === 'number')
        ? String(credits.balance)
        : null,
    hasCredits: Boolean(credits?.has_credits),
    unlimited: Boolean(credits?.unlimited),
    updatedAt,
    sourceThreadId,
  };
}

function extractThreadIdFromRolloutName(fileName: string): string | null {
  const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(fileName);
  return m ? m[1] : null;
}

function findRecentRolloutFiles(limit = 12): Array<{ filePath: string; mtimeMs: number; size: number }> {
  const sessionsRoot = path.join(resolveCodexHome(), 'sessions');
  const candidates: Array<{ filePath: string; mtimeMs: number; size: number }> = [];

  try {
    const years = fs
      .readdirSync(sessionsRoot)
      .filter((n) => /^\d{4}$/.test(n))
      .sort()
      .reverse();
    let checkedDays = 0;

    for (const y of years) {
      const yDir = path.join(sessionsRoot, y);
      const months = fs
        .readdirSync(yDir)
        .filter((n) => /^\d{2}$/.test(n))
        .sort()
        .reverse();
      for (const m of months) {
        const mDir = path.join(yDir, m);
        const days = fs
          .readdirSync(mDir)
          .filter((n) => /^\d{2}$/.test(n))
          .sort()
          .reverse();
        for (const d of days) {
          const dayDir = path.join(mDir, d);
          try {
            const files = fs.readdirSync(dayDir);
            for (const f of files) {
              if (!f.endsWith('.jsonl')) continue;
              const fp = path.join(dayDir, f);
              try {
                const st = fs.statSync(fp);
                if (st.isFile() && st.size > 0) {
                  candidates.push({ filePath: fp, mtimeMs: st.mtimeMs, size: st.size });
                }
              } catch {
                // Skip unreadable
              }
            }
          } catch {
            // Skip unreadable
          }
          checkedDays += 1;
          if (checkedDays >= 20 && candidates.length >= limit) break;
        }
        if (checkedDays >= 20 && candidates.length >= limit) break;
      }
      if (checkedDays >= 20 && candidates.length >= limit) break;
    }
  } catch {
    return [];
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates.slice(0, limit);
}

function readLatestQuotaFromRolloutTail(filePath: string, size: number): CodexQuotaState | null {
  const threadId = extractThreadIdFromRolloutName(path.basename(filePath));
  const chunkSizes = [192 * 1024, 1024 * 1024];

  for (const chunkMax of chunkSizes) {
    const readLen = Math.min(size, chunkMax);
    const startOffset = Math.max(0, size - readLen);
    const buf = Buffer.allocUnsafe(readLen);
    let bytesRead = 0;
    let fd: number | null = null;
    try {
      fd = fs.openSync(filePath, 'r');
      bytesRead = fs.readSync(fd, buf, 0, readLen, startOffset);
    } catch {
      return null;
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // Ignore
        }
      }
    }

    if (bytesRead <= 0) return null;
    const text = buf.subarray(0, bytesRead).toString('utf8');
    const lines = text.split('\n');
    if (startOffset > 0 && lines.length > 0) {
      lines.shift();
    }

    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i].trim();
      if (!line || !line.includes('rate_limits') || !line.includes('token_count')) continue;
      try {
        const evt = JSON.parse(line) as Record<string, unknown>;
        if (evt.type !== 'event_msg') continue;
        const payload = evt.payload as Record<string, unknown> | undefined;
        if (!payload || payload.type !== 'token_count' || !payload.rate_limits) continue;
        const parsed = parseRateLimitsPayload(payload.rate_limits, evt.timestamp, threadId);
        if (parsed) return parsed;
      } catch {
        // Ignore malformed
      }
    }

    if (startOffset === 0) break;
  }

  return null;
}

export class CodexQuotaReader {
  private lastScanAt = 0;
  private cachedFileKey = '';
  private cachedDiskQuota: CodexQuotaState | null = null;

  readQuota(liveQuota?: CodexQuotaState | null, force = false): CodexQuotaState | null {
    const now = Date.now();
    if (force || now - this.lastScanAt >= 4000) {
      this.lastScanAt = now;
      const recent = findRecentRolloutFiles(12);
      const nextKey = recent.map((r) => `${r.filePath}|${r.mtimeMs}|${r.size}`).join(';');

      if (force || nextKey !== this.cachedFileKey) {
        this.cachedFileKey = nextKey;
        let newest: CodexQuotaState | null = null;
        for (const item of recent) {
          const parsed = readLatestQuotaFromRolloutTail(item.filePath, item.size);
          if (parsed && (!newest || (parsed.updatedAt ?? 0) > (newest.updatedAt ?? 0))) {
            newest = parsed;
          }
        }
        this.cachedDiskQuota = newest;
      }
    }

    if (liveQuota && this.cachedDiskQuota) {
      return (liveQuota.updatedAt ?? 0) >= (this.cachedDiskQuota.updatedAt ?? 0)
        ? liveQuota
        : this.cachedDiskQuota;
    }
    return liveQuota ?? this.cachedDiskQuota;
  }
}
