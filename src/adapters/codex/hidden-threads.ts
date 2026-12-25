import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { LocalAgentSession } from '../../types.js';
import { resolveCodexHome } from './codex-config.js';

interface RawThreadRow {
  id: string;
  title: string;
  cwd: string;
  model: string | null;
  tokens_used: number | null;
  created_at: number | null;
  created_at_ms: number | null;
  updated_at: number | null;
  updated_at_ms: number | null;
  rollout_path: string;
}

function stripWinLongPrefix(p: string): string {
  if (!p) return '';
  if (p.startsWith('\\\\?\\UNC\\')) return '\\\\' + p.slice(8);
  if (p.startsWith('\\\\?\\')) return p.slice(4);
  return p;
}

function normalizeEpochMs(msVal: number | null | undefined, secVal: number | null | undefined): number {
  if (typeof msVal === 'number' && Number.isFinite(msVal) && msVal > 0) return msVal;
  if (typeof secVal === 'number' && Number.isFinite(secVal) && secVal > 0) {
    return secVal > 1e12 ? secVal : secVal * 1000;
  }
  return 0;
}

function safeFileSize(filePath: string): number {
  const clean = stripWinLongPrefix(filePath);
  if (!clean) return 0;
  try {
    return fs.statSync(clean).size;
  } catch {
    return 0;
  }
}

function deriveShortTitle(raw: string): string {
  const oneLine = (raw || '').replace(/\s+/g, ' ').trim();
  if (!oneLine) return '(无标题对话)';
  return oneLine.length > 96 ? `${oneLine.slice(0, 96)}…` : oneLine;
}

export class HiddenThreadsManager {
  private lastCountAt = 0;
  private cachedCount = 0;

  private getStateDbPath(): string {
    return path.join(resolveCodexHome(), 'state_5.sqlite');
  }

  private getHistoryDbPath(): string {
    return path.join(resolveCodexHome(), 'thread_history_1.sqlite');
  }

  getHiddenCount(force = false): number {
    const now = Date.now();
    if (!force && now - this.lastCountAt < 3000) {
      return this.cachedCount;
    }
    this.lastCountAt = now;
    const dbPath = this.getStateDbPath();
    if (!fs.existsSync(dbPath)) {
      this.cachedCount = 0;
      return 0;
    }
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      db.exec('PRAGMA busy_timeout = 1500');
      const row = db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM threads WHERE source = 'exec' OR originator = 'codex_exec'",
        )
        .get() as { cnt?: number } | undefined;
      this.cachedCount = Number(row?.cnt ?? 0);
      return this.cachedCount;
    } catch {
      return this.cachedCount;
    } finally {
      try {
        db?.close();
      } catch {
        // Ignore
      }
    }
  }

  listHiddenSessions(
    activeThreadIds: Set<string>,
    threadToJobId: Map<string, string>,
  ): LocalAgentSession[] {
    const dbPath = this.getStateDbPath();
    if (!fs.existsSync(dbPath)) {
      this.cachedCount = 0;
      return [];
    }

    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      db.exec('PRAGMA busy_timeout = 2000');
      const rows = db
        .prepare(
          `SELECT id, title, cwd, model, tokens_used, created_at, created_at_ms,
                  updated_at, updated_at_ms, rollout_path
           FROM threads
           WHERE source = 'exec' OR originator = 'codex_exec'
           ORDER BY COALESCE(updated_at_ms, updated_at * 1000) DESC`,
        )
        .all() as unknown as RawThreadRow[];

      this.cachedCount = rows.length;
      this.lastCountAt = Date.now();

      return rows.map((r) => {
        const cleanRollout = stripWinLongPrefix(r.rollout_path ?? '');
        return {
          id: r.id,
          agentId: 'codex',
          title: deriveShortTitle(r.title),
          cwd: stripWinLongPrefix(r.cwd ?? ''),
          model: r.model ?? null,
          tokensUsed: Number(r.tokens_used ?? 0),
          cachedTokens: 0,
          turns: 0,
          createdAt: normalizeEpochMs(r.created_at_ms, r.created_at),
          updatedAt: normalizeEpochMs(r.updated_at_ms, r.updated_at),
          diskBytes: safeFileSize(cleanRollout),
          isRunning: activeThreadIds.has(r.id),
          linkedJobId: threadToJobId.get(r.id) ?? null,
        };
      });
    } catch {
      return [];
    } finally {
      try {
        db?.close();
      } catch {
        // Ignore
      }
    }
  }

  deleteHiddenThreads(
    threadIds: string[],
    activeThreadIds: Set<string>,
  ): { deletedIds: string[]; skippedRunning: string[]; errors: string[] } {
    const uniqueIds = Array.from(new Set(threadIds.map((id) => id.trim()).filter(Boolean)));
    const deletedIds: string[] = [];
    const skippedRunning: string[] = [];
    const errors: string[] = [];

    if (uniqueIds.length === 0) return { deletedIds, skippedRunning, errors };

    const eligibleIds: string[] = [];
    for (const id of uniqueIds) {
      if (activeThreadIds.has(id)) skippedRunning.push(id);
      else eligibleIds.push(id);
    }
    if (eligibleIds.length === 0) return { deletedIds, skippedRunning, errors };

    const codexHome = resolveCodexHome();
    const stateDbPath = this.getStateDbPath();
    const historyDbPath = this.getHistoryDbPath();
    const rolloutPathsToRemove = new Map<string, string>();

    if (fs.existsSync(stateDbPath)) {
      let sdb: DatabaseSync | null = null;
      try {
        sdb = new DatabaseSync(stateDbPath);
        sdb.exec('PRAGMA busy_timeout = 3000');
        sdb.exec('PRAGMA foreign_keys = ON');

        const selectStmt = sdb.prepare(
          "SELECT id, rollout_path FROM threads WHERE id = ? AND (source = 'exec' OR originator = 'codex_exec')",
        );
        const delThreadStmt = sdb.prepare(
          "DELETE FROM threads WHERE id = ? AND (source = 'exec' OR originator = 'codex_exec')",
        );
        const delEdgesStmt = sdb.prepare(
          'DELETE FROM thread_spawn_edges WHERE parent_thread_id = ? OR child_thread_id = ?',
        );
        const delSessionModelsStmt = sdb.prepare(
          'DELETE FROM session_model_ids WHERE session_id = ?',
        );

        for (const id of eligibleIds) {
          try {
            const row = selectStmt.get(id) as { id?: string; rollout_path?: string } | undefined;
            if (!row?.id) continue;
            if (row.rollout_path) {
              rolloutPathsToRemove.set(id, stripWinLongPrefix(row.rollout_path));
            }
            delEdgesStmt.run(id, id);
            delSessionModelsStmt.run(id);
            const info = delThreadStmt.run(id);
            if (Number(info.changes ?? 0) > 0) deletedIds.push(id);
          } catch (err) {
            errors.push(`${id}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      } catch (err) {
        errors.push(`state_5.sqlite: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        try {
          sdb?.close();
        } catch {
          // Ignore
        }
      }
    }

    if (deletedIds.length > 0 && fs.existsSync(historyDbPath)) {
      let hdb: DatabaseSync | null = null;
      try {
        hdb = new DatabaseSync(historyDbPath);
        hdb.exec('PRAGMA busy_timeout = 3000');
        const stmts = [
          hdb.prepare('DELETE FROM thread_items WHERE thread_id = ?'),
          hdb.prepare('DELETE FROM thread_turns WHERE thread_id = ?'),
          hdb.prepare('DELETE FROM thread_history_projection_state WHERE thread_id = ?'),
          hdb.prepare('DELETE FROM thread_realtime_items WHERE thread_id = ?'),
        ];
        for (const id of deletedIds) {
          for (const stmt of stmts) {
            try {
              stmt.run(id);
            } catch {
              // Ignore
            }
          }
        }
      } catch (err) {
        errors.push(`thread_history_1.sqlite: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        try {
          hdb?.close();
        } catch {
          // Ignore
        }
      }
    }

    for (const id of deletedIds) {
      const rp = rolloutPathsToRemove.get(id);
      if (rp && fs.existsSync(rp)) {
        try {
          fs.rmSync(rp, { force: true });
        } catch (err) {
          errors.push(`rollout ${path.basename(rp)}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      const lockPath = path.join(codexHome, 'thread-writer-locks', `${id}.lock`);
      if (fs.existsSync(lockPath)) {
        try {
          fs.rmSync(lockPath, { force: true });
        } catch {
          // Ignore
        }
      }
    }

    this.getHiddenCount(true);
    return { deletedIds, skippedRunning, errors };
  }
}
