import fs from 'node:fs';
import path from 'node:path';
import {
  CodexQuotaState,
  computeCodexUsageTotals,
  createEmptyUsage,
  SyzygyJob,
  TurnUsage,
  UsageTotals,
} from '../../types.js';
import { resolveCodexHome } from './codex-config.js';
import { parseRateLimitsPayload } from './codex-quota.js';

interface RawUsage {
  input_tokens?: unknown;
  cached_input_tokens?: unknown;
  cache_write_input_tokens?: unknown;
  output_tokens?: unknown;
  reasoning_output_tokens?: unknown;
}

interface RolloutCursor {
  filePath: string;
  offset: number;
  partialLine: string;
  lastTotal: UsageTotals;
  lastStepTs: number;
  steps: TurnUsage[];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function dateDirParts(tsMs: number, utc: boolean): [string, string, string] {
  const d = new Date(tsMs);
  if (utc) {
    return [String(d.getUTCFullYear()), pad2(d.getUTCMonth() + 1), pad2(d.getUTCDate())];
  }
  return [String(d.getFullYear()), pad2(d.getMonth() + 1), pad2(d.getDate())];
}

function findInDir(dirPath: string, suffix: string): string | null {
  try {
    const entries = fs.readdirSync(dirPath);
    for (const name of entries) {
      if (name.endsWith(suffix)) {
        return path.join(dirPath, name);
      }
    }
  } catch {
    // Missing dir
  }
  return null;
}

function findRolloutPath(threadId: string, createdAtMs: number): string | null {
  const sessionsRoot = path.join(resolveCodexHome(), 'sessions');
  const suffix = `-${threadId}.jsonl`;
  const now = Date.now();

  const candidateDirs = new Set<string>();
  for (const ts of [createdAtMs, now, now - 86_400_000]) {
    for (const utc of [false, true]) {
      const [y, m, d] = dateDirParts(ts, utc);
      candidateDirs.add(path.join(sessionsRoot, y, m, d));
    }
  }

  for (const dir of candidateDirs) {
    const found = findInDir(dir, suffix);
    if (found) return found;
  }

  try {
    const years = fs
      .readdirSync(sessionsRoot)
      .filter((n) => /^\d{4}$/.test(n))
      .sort()
      .reverse();
    let checkedDirs = 0;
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
          if (!candidateDirs.has(dayDir)) {
            const found = findInDir(dayDir, suffix);
            if (found) return found;
          }
          checkedDirs += 1;
          if (checkedDirs >= 45) return null;
        }
      }
    }
  } catch {
    // Ignore
  }

  return null;
}

function toUsageTotals(raw: RawUsage | null | undefined): UsageTotals {
  return computeCodexUsageTotals({
    inputTokens: Number(raw?.input_tokens ?? 0),
    cachedInputTokens: Number(raw?.cached_input_tokens ?? 0),
    cacheWriteInputTokens: Number(raw?.cache_write_input_tokens ?? 0),
    outputTokens: Number(raw?.output_tokens ?? 0),
    reasoningOutputTokens: Number(raw?.reasoning_output_tokens ?? 0),
  });
}

export class RolloutTracker {
  private readonly cursors = new Map<string, RolloutCursor>();
  private latestQuota: CodexQuotaState | null = null;

  getLatestQuota(): CodexQuotaState | null {
    return this.latestQuota;
  }

  hasTrackedSteps(threadId: string | null | undefined): boolean {
    if (!threadId) return false;
    const cursor = this.cursors.get(threadId);
    return Boolean(cursor && cursor.steps.length > 0);
  }

  syncJob(job: SyzygyJob): boolean {
    const threadId = job.sessionId;
    if (!threadId || job.agentId !== 'codex') return false;

    let cursor = this.cursors.get(threadId);
    if (!cursor) {
      const filePath = findRolloutPath(threadId, job.createdAt);
      if (!filePath) return false;
      cursor = {
        filePath,
        offset: 0,
        partialLine: '',
        lastTotal: createEmptyUsage(),
        lastStepTs: job.startedAt ?? job.createdAt,
        steps: [],
      };
      this.cursors.set(threadId, cursor);
    }

    let size = 0;
    try {
      size = fs.statSync(cursor.filePath).size;
    } catch {
      return false;
    }

    let newStepsAdded = false;

    if (size > cursor.offset) {
      const bytesToRead = size - cursor.offset;
      const buf = Buffer.allocUnsafe(bytesToRead);
      let bytesRead = 0;
      let fd: number | null = null;
      try {
        fd = fs.openSync(cursor.filePath, 'r');
        bytesRead = fs.readSync(fd, buf, 0, bytesToRead, cursor.offset);
      } catch {
        return false;
      } finally {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {
            // Ignore
          }
        }
      }

      if (bytesRead > 0) {
        cursor.offset += bytesRead;
        const text = cursor.partialLine + buf.subarray(0, bytesRead).toString('utf8');
        const lines = text.split('\n');
        cursor.partialLine = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || !line.includes('token_count')) continue;

          let evt: Record<string, unknown>;
          try {
            evt = JSON.parse(line) as Record<string, unknown>;
          } catch {
            continue;
          }

          if (evt.type !== 'event_msg') continue;
          const payload = evt.payload as Record<string, unknown> | undefined;
          if (!payload || payload.type !== 'token_count') continue;

          if (payload.rate_limits) {
            const parsedQuota = parseRateLimitsPayload(payload.rate_limits, evt.timestamp, threadId);
            if (
              parsedQuota &&
              (!this.latestQuota || (parsedQuota.updatedAt ?? 0) >= (this.latestQuota.updatedAt ?? 0))
            ) {
              this.latestQuota = parsedQuota;
            }
          }

          const info = payload.info as Record<string, unknown> | undefined;
          if (!info) continue;

          const rawTotal = info.total_token_usage as RawUsage | undefined;
          const rawLast = info.last_token_usage as RawUsage | undefined;
          if (!rawTotal) continue;

          const totalUsage = toUsageTotals(rawTotal);
          const prev = cursor.lastTotal;

          const advanced =
            totalUsage.inputTokens > prev.inputTokens ||
            totalUsage.outputTokens > prev.outputTokens ||
            totalUsage.totalTokens > prev.totalTokens;

          if (!advanced) continue;

          const lastHasValues =
            rawLast &&
            (Number(rawLast.input_tokens ?? 0) > 0 || Number(rawLast.output_tokens ?? 0) > 0);

          const stepUsage = lastHasValues
            ? toUsageTotals(rawLast)
            : computeCodexUsageTotals({
                inputTokens: Math.max(0, totalUsage.inputTokens - prev.inputTokens),
                cachedInputTokens: Math.max(0, totalUsage.cachedInputTokens - prev.cachedInputTokens),
                cacheWriteInputTokens: Math.max(
                  0,
                  totalUsage.cacheWriteInputTokens - prev.cacheWriteInputTokens,
                ),
                outputTokens: Math.max(0, totalUsage.outputTokens - prev.outputTokens),
                reasoningOutputTokens: Math.max(
                  0,
                  totalUsage.reasoningOutputTokens - prev.reasoningOutputTokens,
                ),
              });

          const parsedTs = typeof evt.timestamp === 'string' ? Date.parse(evt.timestamp) : NaN;
          const tsMs = Number.isFinite(parsedTs) ? parsedTs : Date.now();
          const prevTs = cursor.lastStepTs || job.startedAt || job.createdAt;
          const stepNumber = cursor.steps.length + 1;

          const turnRecord: TurnUsage = {
            ...stepUsage,
            turnNumber: stepNumber,
            startedAt: prevTs,
            completedAt: tsMs,
            durationMs: Math.max(0, tsMs - prevTs),
          };

          cursor.steps.push(turnRecord);
          cursor.lastTotal = totalUsage;
          cursor.lastStepTs = tsMs;
          newStepsAdded = true;

          const tlId = `rollout_usage_${stepNumber}`;
          if (!job.timeline.some((e) => e.id === tlId)) {
            job.timeline.push({
              id: tlId,
              kind: 'turn_usage',
              timestamp: tsMs,
              title: `Step #${stepNumber} token usage`,
              detail: `In: ${stepUsage.inputTokens.toLocaleString()} | Cached: ${stepUsage.cachedInputTokens.toLocaleString()} (${stepUsage.cacheHitRate ?? 0}%) | Out: ${stepUsage.outputTokens.toLocaleString()}${stepUsage.reasoningOutputTokens ? ` (Reasoning: ${stepUsage.reasoningOutputTokens.toLocaleString()})` : ''}`,
              usage: stepUsage,
            });
          }
        }
      }
    }

    if (cursor.steps.length === 0) return false;

    const usageChanged =
      newStepsAdded ||
      job.turns.length !== cursor.steps.length ||
      job.usage.inputTokens !== cursor.lastTotal.inputTokens ||
      job.usage.cachedInputTokens !== cursor.lastTotal.cachedInputTokens ||
      job.usage.outputTokens !== cursor.lastTotal.outputTokens ||
      job.usage.reasoningOutputTokens !== cursor.lastTotal.reasoningOutputTokens;

    if (usageChanged) {
      job.turns = cursor.steps.map((s) => ({ ...s }));
      job.usage = { ...cursor.lastTotal };
    }

    return usageChanged;
  }
}
