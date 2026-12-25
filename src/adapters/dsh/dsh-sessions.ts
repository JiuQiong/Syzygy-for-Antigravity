import fs from 'node:fs';
import path from 'node:path';
import type { LocalAgentSession } from '../../types.js';
import { resolveDshHome } from './dsh-config.js';

function getDirSizeBytes(dirPath: string): number {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // Skip
        }
      } else if (entry.isDirectory()) {
        total += getDirSizeBytes(full);
      }
    }
  } catch {
    // Ignore
  }
  return total;
}

function getDirMtimeMs(dirPath: string): number {
  let latest = 0;
  try {
    latest = fs.statSync(dirPath).mtimeMs;
    for (const name of fs.readdirSync(dirPath)) {
      try {
        const m = fs.statSync(path.join(dirPath, name)).mtimeMs;
        if (m > latest) latest = m;
      } catch {
        // Ignore
      }
    }
  } catch {
    // Ignore
  }
  return latest;
}

function readDesktopSessionIds(dshHome: string): Set<string> {
  const ids = new Set<string>();
  const wsPath = path.join(dshHome, 'storages', 'workspace.json');
  if (!fs.existsSync(wsPath)) return ids;
  try {
    const raw = JSON.parse(fs.readFileSync(wsPath, 'utf8')) as {
      tables?: { workspaces?: Record<string, { sessionIds?: unknown }> };
    };
    const workspaces = raw?.tables?.workspaces;
    if (workspaces && typeof workspaces === 'object') {
      for (const ws of Object.values(workspaces)) {
        if (Array.isArray(ws?.sessionIds)) {
          for (const sid of ws.sessionIds) {
            if (typeof sid === 'string' && sid.trim()) ids.add(sid.trim());
          }
        }
      }
    }
  } catch {
    // Ignore
  }
  return ids;
}

interface ProjCacheMeta {
  title: string | null;
  cwd: string | null;
  createdAt: number;
  tokensUsed: number;
  cachedTokens: number;
  turns: number;
}

function readProjCacheMeta(dshHome: string, sessionId: string): ProjCacheMeta {
  const cachePath = path.join(
    dshHome,
    'storages',
    'session_projcache',
    'sessions',
    `${sessionId}.json`,
  );
  const empty: ProjCacheMeta = {
    title: null,
    cwd: null,
    createdAt: 0,
    tokensUsed: 0,
    cachedTokens: 0,
    turns: 0,
  };
  if (!fs.existsSync(cachePath)) return empty;
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as {
      record?: {
        identity?: { createdAt?: number; cwd?: string };
        rows?: Record<string, { val?: unknown }>;
      };
    };
    const identity = parsed?.record?.identity;
    const rows = parsed?.record?.rows ?? {};
    const titleVal = rows.title?.val;
    const title = typeof titleVal === 'string' && titleVal.trim() ? titleVal.trim() : null;
    const cwdRow = rows.workingDirectory?.val;
    const cwd =
      typeof cwdRow === 'string' && cwdRow.trim()
        ? cwdRow.trim()
        : typeof identity?.cwd === 'string'
          ? identity.cwd
          : null;

    const tu = rows.tokenUsage?.val as { totals?: Record<string, unknown> } | undefined;
    const totals = tu?.totals ?? {};
    const uncachedIn = Number(totals.uncachedInputTokens ?? 0);
    const cacheRead = Number(totals.cacheReadTokens ?? 0);
    const cacheWrite = Number(totals.cacheWriteTokens ?? 0);
    const out = Number(totals.outputTokens ?? 0);

    const ss = rows.sessionStats?.val as { turns?: unknown } | undefined;
    const tb = rows.turnBoundary?.val as { lastTurn?: unknown } | undefined;
    const turns = Number(ss?.turns ?? tb?.lastTurn ?? 0);

    return {
      title,
      cwd,
      createdAt: typeof identity?.createdAt === 'number' ? identity.createdAt : 0,
      tokensUsed: uncachedIn + cacheRead + cacheWrite + out,
      cachedTokens: cacheRead,
      turns,
    };
  } catch {
    return empty;
  }
}

function decodeCwdBucket(bucketName: string): string {
  const stripped = bucketName.replace(/^--+|--+$/g, '').replace(/~0020/g, ' ');
  return stripped || bucketName;
}

export class LocalDshSessionsManager {
  private lastCountAt = 0;
  private cachedCount = 0;

  getHiddenCount(force = false): number {
    const now = Date.now();
    if (!force && now - this.lastCountAt < 4000) return this.cachedCount;
    this.lastCountAt = now;
    const dshHome = resolveDshHome();
    const sessionsRoot = path.join(dshHome, 'sessions');
    if (!fs.existsSync(sessionsRoot)) {
      this.cachedCount = 0;
      return 0;
    }

    const desktopIds = readDesktopSessionIds(dshHome);
    let count = 0;
    try {
      for (const bucket of fs.readdirSync(sessionsRoot, { withFileTypes: true })) {
        if (!bucket.isDirectory()) continue;
        const bucketPath = path.join(sessionsRoot, bucket.name);
        try {
          for (const sess of fs.readdirSync(bucketPath, { withFileTypes: true })) {
            if (!sess.isDirectory()) continue;
            const id = sess.name;
            if (desktopIds.has(id) || id.startsWith('mnemon-')) continue;
            count += 1;
          }
        } catch {
          // Skip
        }
      }
    } catch {
      return this.cachedCount;
    }

    this.cachedCount = count;
    return count;
  }

  listHiddenSessions(
    activeSessionIds: Set<string>,
    sessionToJobId: Map<string, string>,
    jobTitleBySessionId?: Map<string, string>,
  ): LocalAgentSession[] {
    const dshHome = resolveDshHome();
    const sessionsRoot = path.join(dshHome, 'sessions');
    if (!fs.existsSync(sessionsRoot)) {
      this.cachedCount = 0;
      return [];
    }

    const desktopIds = readDesktopSessionIds(dshHome);
    const items: LocalAgentSession[] = [];

    try {
      for (const bucket of fs.readdirSync(sessionsRoot, { withFileTypes: true })) {
        if (!bucket.isDirectory()) continue;
        const bucketPath = path.join(sessionsRoot, bucket.name);
        let entries: fs.Dirent[];
        try {
          entries = fs.readdirSync(bucketPath, { withFileTypes: true });
        } catch {
          continue;
        }

        for (const sess of entries) {
          if (!sess.isDirectory()) continue;
          const id = sess.name;
          if (desktopIds.has(id) || id.startsWith('mnemon-')) continue;

          const sessionDir = path.join(bucketPath, id);
          const meta = readProjCacheMeta(dshHome, id);
          const updatedAt = getDirMtimeMs(sessionDir);
          const diskBytes = getDirSizeBytes(sessionDir);
          const linkedTitle = jobTitleBySessionId?.get(id);

          items.push({
            id,
            agentId: 'dsh',
            title: linkedTitle || meta.title || '(DSH Headless 未命名会话)',
            cwd: meta.cwd || decodeCwdBucket(bucket.name),
            model: null,
            tokensUsed: meta.tokensUsed,
            cachedTokens: meta.cachedTokens,
            turns: meta.turns,
            createdAt: meta.createdAt || updatedAt,
            updatedAt,
            diskBytes,
            isRunning: activeSessionIds.has(id),
            linkedJobId: sessionToJobId.get(id) ?? null,
          });
        }
      }
    } catch {
      return [];
    }

    items.sort((a, b) => b.updatedAt - a.updatedAt);
    this.cachedCount = items.length;
    this.lastCountAt = Date.now();
    return items;
  }

  deleteHiddenSessions(
    sessionIds: string[],
    activeSessionIds: Set<string>,
  ): { deletedIds: string[]; skippedRunning: string[]; errors: string[] } {
    const uniqueIds = Array.from(new Set(sessionIds.map((id) => id.trim()).filter(Boolean)));
    const deletedIds: string[] = [];
    const skippedRunning: string[] = [];
    const errors: string[] = [];

    if (uniqueIds.length === 0) return { deletedIds, skippedRunning, errors };

    const dshHome = resolveDshHome();
    const desktopIds = readDesktopSessionIds(dshHome);
    const sessionsRoot = path.join(dshHome, 'sessions');

    const pathById = new Map<string, string>();
    if (fs.existsSync(sessionsRoot)) {
      try {
        for (const bucket of fs.readdirSync(sessionsRoot, { withFileTypes: true })) {
          if (!bucket.isDirectory()) continue;
          const bucketPath = path.join(sessionsRoot, bucket.name);
          try {
            for (const sess of fs.readdirSync(bucketPath, { withFileTypes: true })) {
              if (sess.isDirectory()) pathById.set(sess.name, path.join(bucketPath, sess.name));
            }
          } catch {
            // Skip
          }
        }
      } catch {
        // Ignore
      }
    }

    for (const id of uniqueIds) {
      if (activeSessionIds.has(id)) {
        skippedRunning.push(id);
        continue;
      }
      if (desktopIds.has(id) || id.startsWith('mnemon-')) {
        errors.push(`${id}: 受保护的桌面端/系统会话，已跳过`);
        continue;
      }
      const dir = pathById.get(id);
      try {
        if (dir && fs.existsSync(dir)) {
          fs.rmSync(dir, { recursive: true, force: true });
          const parent = path.dirname(dir);
          try {
            if (fs.readdirSync(parent).length === 0) fs.rmdirSync(parent);
          } catch {
            // Ignore
          }
        }
        const projCacheFile = path.join(
          dshHome,
          'storages',
          'session_projcache',
          'sessions',
          `${id}.json`,
        );
        if (fs.existsSync(projCacheFile)) fs.rmSync(projCacheFile, { force: true });
        deletedIds.push(id);
      } catch (err) {
        errors.push(`${id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    this.getHiddenCount(true);
    return { deletedIds, skippedRunning, errors };
  }
}
