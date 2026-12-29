import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  AgentRuntimeSnapshot,
  AgentRuntimeState,
  AgentWorkSource,
  ALL_AGENT_IDS,
  BuiltInAgentId,
} from '../types.js';
import { resolveCodexHome } from './codex/codex-config.js';
import { resolveDshHome } from './dsh/dsh-config.js';

const execFileAsync = promisify(execFile);

export interface RawProcessInfo {
  pid: number;
  ppid: number;
  name: string;
  exe: string;
  cmd: string;
  hwnd: number;
  title: string;
}

export interface RuntimeClassificationContext {
  syzygyPidsByAgent: Partial<Record<BuiltInAgentId, Set<number>>>;
  syzygySessionIdsByAgent: Partial<Record<BuiltInAgentId, Set<string>>>;
  assignedCountsByAgent: Partial<Record<BuiltInAgentId, number>>;
  installedByAgent: Partial<Record<BuiltInAgentId, boolean>>;
  /** Optional overrides for deterministic unit testing */
  nativeSessionActivityByAgent?: Partial<Record<BuiltInAgentId, number>>;
  selfPid?: number;
}

export interface StopBackgroundResult {
  agentId: BuiltInAgentId;
  ok: boolean;
  stoppedPids: number[];
  failedPids: number[];
  reason?: string;
}

const SHELL_OR_HOST_EXES = new Set([
  'pwsh.exe',
  'powershell.exe',
  'cmd.exe',
  'conhost.exe',
  'wscript.exe',
  'cscript.exe',
  'windowsterminal.exe',
  'openconsole.exe',
  'language_server.exe',
  'svchost.exe',
  'services.exe',
  'explorer.exe',
  'bash',
  'zsh',
  'sh',
  'fish',
  'pwsh',
]);

const PS_PROCESS_QUERY = [
  "$ProgressPreference='SilentlyContinue'",
  "$pat='chatgpt|codex|deepseek|dsh|opencode|cursor|grok|kimi|qoder|hermes|muse|zcode|zocode|mcode|minimax'",
  '$winMap=@{}',
  'foreach($p in (Get-Process -ErrorAction SilentlyContinue)){if($p.MainWindowHandle -ne [IntPtr]::Zero){$winMap[$p.Id]=@{h=[int64]$p.MainWindowHandle;t=[string]$p.MainWindowTitle}}}',
  '$list=@(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { ($_.Name -and $_.Name -imatch $pat) -or ($_.CommandLine -and $_.CommandLine -imatch $pat) } | ForEach-Object { $w=$winMap[[int]$_.ProcessId]; [PSCustomObject]@{pid=[int]$_.ProcessId;ppid=[int]$_.ParentProcessId;name=[string]$_.Name;exe=[string]$_.ExecutablePath;cmd=[string]$_.CommandLine;hwnd=if($w){$w.h}else{0};title=if($w){$w.t}else{""}} })',
  'if($list.Count -eq 0){"[]"}else{$list | ConvertTo-Json -Compress -Depth 2}',
].join('; ');

function normName(name: string): string {
  return path.basename(name || '').trim().toLowerCase();
}

function normStr(val: string | null | undefined): string {
  return String(val ?? '').trim().toLowerCase();
}

function isHelperProcess(cmdLower: string): boolean {
  return (
    cmdLower.includes('--type=') ||
    cmdLower.includes('crashpad-handler') ||
    cmdLower.includes('--utility-sub-type=')
  );
}

function isSyzygyOwnedProcess(
  proc: RawProcessInfo,
  byPid: Map<number, RawProcessInfo>,
  syzygyPids: Set<number>,
  selfPid: number,
): boolean {
  if (proc.pid === selfPid) return true;
  if (normStr(proc.cmd).includes('syzygy') && normStr(proc.cmd).includes('server.mjs')) {
    return true;
  }
  if (syzygyPids.size === 0) return false;

  let curr: RawProcessInfo | undefined = proc;
  let hops = 0;
  while (curr && hops < 12) {
    if (syzygyPids.has(curr.pid)) return true;
    if (!curr.ppid || curr.ppid === curr.pid) break;
    curr = byPid.get(curr.ppid);
    hops += 1;
  }
  return false;
}

function isDescendantOfAny(
  proc: RawProcessInfo,
  ancestorPids: Set<number>,
  byPid: Map<number, RawProcessInfo>,
): boolean {
  if (ancestorPids.size === 0) return false;
  let curr: RawProcessInfo | undefined = byPid.get(proc.ppid);
  let hops = 0;
  while (curr && hops < 12) {
    if (ancestorPids.has(curr.pid)) return true;
    if (!curr.ppid || curr.ppid === curr.pid) break;
    curr = byPid.get(curr.ppid);
    hops += 1;
  }
  return false;
}

function buildFinalRuntime(opts: {
  installed: boolean;
  assignedTaskCount: number;
  nativeTaskCount: number;
  hasVisibleClient: boolean;
  hasBackgroundProcess: boolean;
  backgroundPids: number[];
  detail: string | null;
}): AgentRuntimeSnapshot {
  const assigned = Math.max(0, opts.assignedTaskCount);
  const native = Math.max(0, opts.nativeTaskCount);

  if (!opts.installed) {
    return {
      state: 'offline',
      workSource: 'none',
      assignedTaskCount: 0,
      nativeTaskCount: 0,
      hasVisibleClient: false,
      hasBackgroundProcess: false,
      backgroundPids: [],
      detail: opts.detail,
    };
  }

  let state: AgentRuntimeState;
  let workSource: AgentWorkSource = 'none';

  if (assigned > 0 || native > 0) {
    state = 'working';
    workSource = assigned > 0 && native > 0 ? 'both' : assigned > 0 ? 'assigned' : 'native';
  } else if (opts.hasVisibleClient) {
    state = 'online';
  } else if (opts.hasBackgroundProcess) {
    state = 'standby';
  } else {
    state = 'offline';
  }

  // Standby close button is strictly scoped to standby state only
  const safeBgPids =
    state === 'standby'
      ? Array.from(new Set(opts.backgroundPids.filter((p) => Number.isInteger(p) && p > 0)))
      : [];

  return {
    state,
    workSource,
    assignedTaskCount: assigned,
    nativeTaskCount: native,
    hasVisibleClient: opts.hasVisibleClient,
    hasBackgroundProcess: opts.hasBackgroundProcess,
    backgroundPids: safeBgPids,
    detail: opts.detail,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function readTailUtf8(filePath: string, maxBytes = 28_672): string {
  let fd: number | null = null;
  try {
    const stat = fs.statSync(filePath);
    const size = stat.size;
    if (size <= 0) return '';
    const start = Math.max(0, size - maxBytes);
    const len = size - start;
    const buf = Buffer.allocUnsafe(len);
    fd = fs.openSync(filePath, 'r');
    const bytesRead = fs.readSync(fd, buf, 0, len, start);
    return buf.subarray(0, bytesRead).toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore
      }
    }
  }
}

/**
 * Inspect recent Codex rollout JSONL files to detect native (non-Syzygy) turns currently in-flight
 * inside Codex Desktop (app-server) or interactive Codex CLI.
 */
export function detectCodexNativeSessionTasks(
  syzygyActiveSessionIds: Set<string>,
  now = Date.now(),
  maxAgeMs = 150_000,
): number {
  const sessionsRoot = path.join(resolveCodexHome(), 'sessions');
  if (!fs.existsSync(sessionsRoot)) return 0;

  const candidateDirs = new Set<string>();
  for (const ts of [now, now - 86_400_000]) {
    const d = new Date(ts);
    candidateDirs.add(
      path.join(sessionsRoot, String(d.getFullYear()), pad2(d.getMonth() + 1), pad2(d.getDate())),
    );
    candidateDirs.add(
      path.join(
        sessionsRoot,
        String(d.getUTCFullYear()),
        pad2(d.getUTCMonth() + 1),
        pad2(d.getUTCDate()),
      ),
    );
  }

  let activeNativeCount = 0;
  const seenFiles = new Set<string>();

  for (const dir of candidateDirs) {
    let entries: string[];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }

    for (const name of entries) {
      if (!name.endsWith('.jsonl')) continue;
      const fullPath = path.join(dir, name);
      if (seenFiles.has(fullPath)) continue;
      seenFiles.add(fullPath);

      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(fullPath).mtimeMs;
      } catch {
        continue;
      }
      if (now - mtimeMs > maxAgeMs) continue;

      // Skip sessions actively owned by Syzygy
      let isSyzygySession = false;
      for (const sid of syzygyActiveSessionIds) {
        if (sid && name.includes(sid)) {
          isSyzygySession = true;
          break;
        }
      }
      if (isSyzygySession) continue;

      const tail = readTailUtf8(fullPath, 32_768);
      if (!tail) continue;

      let lastLifecycle: 'started' | 'ended' | null = null;
      for (const rawLine of tail.split('\n')) {
        const line = rawLine.trim();
        if (!line || !line.includes('event_msg')) continue;
        try {
          const evt = JSON.parse(line) as { type?: unknown; payload?: { type?: unknown } };
          if (evt.type !== 'event_msg') continue;
          const ptype = String(evt.payload?.type ?? '');
          if (ptype === 'task_started' || ptype === 'turn_started') {
            lastLifecycle = 'started';
          } else if (
            ptype === 'task_complete' ||
            ptype === 'turn_aborted' ||
            ptype === 'turn_complete'
          ) {
            lastLifecycle = 'ended';
          }
        } catch {
          // Partial leading line or non-JSON line
        }
      }

      if (lastLifecycle === 'started') {
        activeNativeCount += 1;
      }
    }
  }

  return activeNativeCount;
}

/**
 * Inspect recent DSH session_projcache files to detect native (non-Syzygy) turns currently in-flight
 * inside DeepSeek Harness Desktop or interactive CLI.
 */
export function detectDshNativeSessionTasks(
  syzygyActiveSessionIds: Set<string>,
  now = Date.now(),
  maxAgeMs = 180_000,
): number {
  const projDir = path.join(resolveDshHome(), 'storages', 'session_projcache', 'sessions');
  if (!fs.existsSync(projDir)) return 0;

  let entries: string[];
  try {
    entries = fs.readdirSync(projDir);
  } catch {
    return 0;
  }

  const recent: Array<{ id: string; filePath: string; mtimeMs: number }> = [];
  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -'.json'.length);
    if (!id || id.startsWith('mnemon-') || syzygyActiveSessionIds.has(id)) continue;
    const filePath = path.join(projDir, name);
    try {
      const mtimeMs = fs.statSync(filePath).mtimeMs;
      if (now - mtimeMs <= maxAgeMs) {
        recent.push({ id, filePath, mtimeMs });
      }
    } catch {
      // Ignore
    }
  }

  recent.sort((a, b) => b.mtimeMs - a.mtimeMs);
  let activeNativeCount = 0;

  for (const item of recent.slice(0, 6)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(item.filePath, 'utf8')) as {
        record?: {
          rows?: {
            turnBoundary?: {
              val?: {
                openTurnStartSeq?: unknown;
                lastStepBoundary?: { kind?: unknown } | null;
              };
            };
            sessionStats?: {
              val?: {
                openStep?: unknown;
                pendingCalls?: Record<string, unknown> | null;
              };
            };
          };
        };
      };
      const rows = parsed?.record?.rows;
      const tb = rows?.turnBoundary?.val;
      const stats = rows?.sessionStats?.val;

      const hasOpenTurn = tb?.openTurnStartSeq !== null && tb?.openTurnStartSeq !== undefined;
      const hasOpenStep =
        (stats?.openStep !== null && stats?.openStep !== undefined) ||
        tb?.lastStepBoundary?.kind === 'start';
      const hasPendingCalls = Boolean(
        stats?.pendingCalls &&
          typeof stats.pendingCalls === 'object' &&
          Object.keys(stats.pendingCalls).length > 0,
      );

      if (hasOpenTurn || hasOpenStep || hasPendingCalls) {
        activeNativeCount += 1;
      }
    } catch {
      // Ignore transient write
    }
  }

  return activeNativeCount;
}

function classifyCodex(
  processes: RawProcessInfo[],
  byPid: Map<number, RawProcessInfo>,
  ctx: RuntimeClassificationContext,
): AgentRuntimeSnapshot {
  const installed = ctx.installedByAgent.codex ?? true;
  const assigned = ctx.assignedCountsByAgent.codex ?? 0;
  const syzygyPids = ctx.syzygyPidsByAgent.codex ?? new Set<number>();
  const syzygySids = ctx.syzygySessionIdsByAgent.codex ?? new Set<string>();
  const selfPid = ctx.selfPid ?? process.pid;

  let hasVisibleClient = false;
  let hasBackgroundProcess = false;
  let nativeCliTasks = 0;
  const desktopRootPids = new Set<number>();
  const daemonPids: number[] = [];

  for (const proc of processes) {
    const name = normName(proc.name);
    if (!name || SHELL_OR_HOST_EXES.has(name)) continue;
    // Never treat Windows system sandbox service as user-running Codex
    if (name.includes('sandbox-service')) continue;
    if (isSyzygyOwnedProcess(proc, byPid, syzygyPids, selfPid)) continue;

    const exeLower = normStr(proc.exe);
    const cmdLower = normStr(proc.cmd);

    // 1. OpenAI Codex Desktop app (Windows Store AppX runs as ChatGPT.exe under OpenAI.Codex)
    const isCodexDesktopApp =
      (name === 'chatgpt.exe' &&
        (exeLower.includes('openai.codex') ||
          cmdLower.includes('openai.codex') ||
          cmdLower.includes('--codex'))) ||
      name === 'codex-desktop.exe' ||
      (name === 'codex.exe' && cmdLower.includes('--user-data-dir'));

    if (isCodexDesktopApp) {
      if (proc.hwnd > 0) {
        hasVisibleClient = true;
      } else {
        hasBackgroundProcess = true;
      }
      if (!isHelperProcess(cmdLower)) {
        desktopRootPids.add(proc.pid);
      }
      continue;
    }

    // 2. Codex CLI / backend servers (codex.exe / codex / node running codex)
    const isCodexBin =
      name === 'codex.exe' ||
      name === 'codex' ||
      ((name === 'node.exe' || name === 'node') &&
        /[\\/]codex(?:\.(?:js|mjs|cjs))?(?:["'\s]|$)/i.test(proc.cmd) &&
        !cmdLower.includes('syzygy'));

    if (!isCodexBin) continue;
    if (/\s(--version|-v|--help|-h)\b/.test(cmdLower)) continue;

    if (/\b(app-server|exec-server|mcp-server)\b/.test(cmdLower)) {
      hasBackgroundProcess = true;
      daemonPids.push(proc.pid);
    } else if (/\bexec\b/.test(cmdLower)) {
      // Non-Syzygy headless codex exec task
      nativeCliTasks += 1;
    } else {
      // Interactive CLI session
      hasVisibleClient = true;
    }
  }

  // Only inspect Codex rollout files for desktop/CLI native tasks when Codex is alive
  const isCodexAlive = hasVisibleClient || hasBackgroundProcess || nativeCliTasks > 0;
  const nativeSessionTasks =
    ctx.nativeSessionActivityByAgent?.codex !== undefined
      ? ctx.nativeSessionActivityByAgent.codex
      : isCodexAlive
        ? detectCodexNativeSessionTasks(syzygySids)
        : 0;

  const nativeTaskCount = Math.max(nativeCliTasks, nativeSessionTasks);

  // Build root background PIDs (prefer top-level desktop roots + standalone daemons not under them)
  const bgRoots: number[] = Array.from(desktopRootPids);
  for (const pid of daemonPids) {
    const proc = byPid.get(pid);
    if (!proc || !isDescendantOfAny(proc, desktopRootPids, byPid)) {
      bgRoots.push(pid);
    }
  }

  const detail = buildRuntimeDetail({
    assigned,
    nativeTaskCount,
    hasVisibleClient,
    hasBackgroundProcess,
    bgRoots,
    clientLabel: 'Codex',
  });

  return buildFinalRuntime({
    installed,
    assignedTaskCount: assigned,
    nativeTaskCount,
    hasVisibleClient,
    hasBackgroundProcess,
    backgroundPids: bgRoots,
    detail,
  });
}

function classifyDsh(
  processes: RawProcessInfo[],
  byPid: Map<number, RawProcessInfo>,
  ctx: RuntimeClassificationContext,
): AgentRuntimeSnapshot {
  const installed = ctx.installedByAgent.dsh ?? true;
  const assigned = ctx.assignedCountsByAgent.dsh ?? 0;
  const syzygyPids = ctx.syzygyPidsByAgent.dsh ?? new Set<number>();
  const syzygySids = ctx.syzygySessionIdsByAgent.dsh ?? new Set<string>();
  const selfPid = ctx.selfPid ?? process.pid;

  let hasVisibleClient = false;
  let hasBackgroundProcess = false;
  let nativeCliTasks = 0;
  const desktopRootPids = new Set<number>();
  const orphanHostPids: number[] = [];

  for (const proc of processes) {
    const name = normName(proc.name);
    if (!name || SHELL_OR_HOST_EXES.has(name)) continue;
    if (isSyzygyOwnedProcess(proc, byPid, syzygyPids, selfPid)) continue;

    const exeLower = normStr(proc.exe);
    const cmdLower = normStr(proc.cmd);

    // 1. DeepSeek Harness Desktop Electron app
    const isDshDesktop =
      name === 'deepseek harness.exe' ||
      name === 'deepseek harness' ||
      name === 'dsh-desktop.exe' ||
      ((exeLower.includes('deepseek harness') ||
        exeLower.includes('deepseek-harness') ||
        exeLower.includes('deepseek_harness')) &&
        name.includes('deepseek'));

    if (isDshDesktop) {
      if (proc.hwnd > 0) {
        hasVisibleClient = true;
      } else {
        hasBackgroundProcess = true;
      }
      const isChildWorker =
        isHelperProcess(cmdLower) ||
        cmdLower.includes('--expose-internals') ||
        cmdLower.includes('dsh-subprocess-local');
      if (!isChildWorker) {
        desktopRootPids.add(proc.pid);
      } else if (cmdLower.includes('dsh-desktop-host')) {
        orphanHostPids.push(proc.pid);
      }
      continue;
    }

    // 2. Standalone DSH CLI (not child of desktop app)
    const isDshCli =
      name === 'dsh.exe' ||
      name === 'dsh' ||
      ((name === 'node.exe' || name === 'node') &&
        (cmdLower.includes('@deepseek-ai\\dsh') ||
          cmdLower.includes('@deepseek-ai/dsh') ||
          /[\\/]dsh(?:[\\/](?:bin|cli)|\.(?:js|mjs|cjs))(?:\b|$)/i.test(proc.cmd)) &&
        !cmdLower.includes('dsh-desktop-host') &&
        !cmdLower.includes('dsh-subprocess-local') &&
        !cmdLower.includes('syzygy'));

    if (!isDshCli) continue;
    if (/\s(--version|-v|--help|-h)\b/.test(cmdLower)) continue;

    if (
      /--profile\s+headless\b/.test(cmdLower) ||
      /\s--json\b/.test(cmdLower) ||
      /\s-p\s/.test(cmdLower)
    ) {
      nativeCliTasks += 1;
    } else {
      hasVisibleClient = true;
    }
  }

  const isDshAlive = hasVisibleClient || hasBackgroundProcess || nativeCliTasks > 0;
  const nativeSessionTasks =
    ctx.nativeSessionActivityByAgent?.dsh !== undefined
      ? ctx.nativeSessionActivityByAgent.dsh
      : isDshAlive
        ? detectDshNativeSessionTasks(syzygySids)
        : 0;

  const nativeTaskCount = Math.max(nativeCliTasks, nativeSessionTasks);

  const bgRoots: number[] = Array.from(desktopRootPids);
  for (const pid of orphanHostPids) {
    const proc = byPid.get(pid);
    if (!proc || !isDescendantOfAny(proc, desktopRootPids, byPid)) {
      bgRoots.push(pid);
    }
  }

  const detail = buildRuntimeDetail({
    assigned,
    nativeTaskCount,
    hasVisibleClient,
    hasBackgroundProcess,
    bgRoots,
    clientLabel: 'DeepSeek Harness',
  });

  return buildFinalRuntime({
    installed,
    assignedTaskCount: assigned,
    nativeTaskCount,
    hasVisibleClient,
    hasBackgroundProcess,
    backgroundPids: bgRoots,
    detail,
  });
}

interface GenericProcessMatcher {
  guiExes?: string[];
  cliExes: string[];
  nodePkgPattern?: RegExp;
  taskArgPattern: RegExp;
  daemonArgPattern?: RegExp;
}

const GENERIC_MATCHERS: Record<Exclude<BuiltInAgentId, 'antigravity' | 'codex' | 'dsh'>, GenericProcessMatcher> = {
  opencode: {
    guiExes: ['opencode-desktop.exe'],
    cliExes: ['opencode.exe', 'opencode'],
    nodePkgPattern: /[\\/]opencode(?:[\\/]|\.(?:js|mjs|cjs))/i,
    taskArgPattern: /\brun\b/i,
    daemonArgPattern: /\b(serve|web|server|daemon)\b/i,
  },
  'grok-build': {
    cliExes: ['grok-build.exe', 'grok-build', 'grok.exe', 'grok'],
    nodePkgPattern: /[\\/]grok(?:-build)?(?:[\\/]|\.(?:js|mjs|cjs))/i,
    taskArgPattern: /(?:^|\s)(-p|--prompt)\b/i,
    daemonArgPattern: /\b(serve|daemon)\b/i,
  },
  'muse-code': {
    cliExes: ['muse-code.exe', 'muse-code', 'muse.exe', 'muse'],
    nodePkgPattern: /[\\/]muse(?:-code)?(?:[\\/]|\.(?:js|mjs|cjs))/i,
    taskArgPattern: /\bexec\b/i,
    daemonArgPattern: /\b(serve|daemon)\b/i,
  },
  zocode: {
    cliExes: ['zcode.exe', 'zcode', 'zocode.exe', 'zocode'],
    nodePkgPattern: /[\\/]zo?code(?:[\\/]|\.(?:js|mjs|cjs))/i,
    taskArgPattern: /(?:^|\s)(--prompt|-p)\b/i,
    daemonArgPattern: /\b(serve|daemon)\b/i,
  },
  'kimi-work': {
    cliExes: ['kimi-work.exe', 'kimi-work', 'kimi.exe', 'kimi', 'kimi-cli.exe', 'kimi-cli'],
    nodePkgPattern: /[\\/]kimi(?:-work|-cli)?(?:[\\/]|\.(?:js|mjs|cjs))/i,
    taskArgPattern: /(?:^|\s)(--prompt|-p)\b/i,
    daemonArgPattern: /\b(serve|daemon|web)\b/i,
  },
  qoder: {
    guiExes: ['qoder.exe', 'qoder'],
    cliExes: ['qodercli.exe', 'qodercli'],
    nodePkgPattern: /[\\/]qoder(?:cli)?(?:[\\/]|\.(?:js|mjs|cjs))/i,
    taskArgPattern: /(?:^|\s)(-p|--prompt)\b/i,
    daemonArgPattern: /\b(serve|daemon)\b/i,
  },
  hermes: {
    cliExes: ['hermes.exe', 'hermes'],
    nodePkgPattern: /[\\/]hermes(?:[\\/]|\.(?:js|mjs|cjs))/i,
    taskArgPattern: /\bchat\b.*\s-q\b|\s-q\b/i,
    daemonArgPattern: /\b(gateway|daemon|serve|server)\b/i,
  },
  cursor: {
    guiExes: ['cursor.exe'],
    cliExes: ['cursor-agent.exe', 'cursor-agent'],
    nodePkgPattern: /[\\/]cursor-agent(?:[\\/]|\.(?:js|mjs|cjs))/i,
    taskArgPattern: /(?:^|\s)(-p|--print|--prompt)\b/i,
    daemonArgPattern: /\b(serve|daemon)\b/i,
  },
  'minimax-code': {
    cliExes: ['mcode.exe', 'mcode', 'minimax-code.exe', 'minimax-code'],
    nodePkgPattern: /[\\/](?:mcode|minimax-code)(?:[\\/]|\.(?:js|mjs|cjs))/i,
    taskArgPattern: /\bexec\b/i,
    daemonArgPattern: /\b(serve|daemon)\b/i,
  },
};

function classifyGenericAgent(
  id: Exclude<BuiltInAgentId, 'antigravity' | 'codex' | 'dsh'>,
  processes: RawProcessInfo[],
  byPid: Map<number, RawProcessInfo>,
  ctx: RuntimeClassificationContext,
): AgentRuntimeSnapshot {
  const matcher = GENERIC_MATCHERS[id];
  const installed = ctx.installedByAgent[id] ?? false;
  const assigned = ctx.assignedCountsByAgent[id] ?? 0;
  const syzygyPids = ctx.syzygyPidsByAgent[id] ?? new Set<number>();
  const selfPid = ctx.selfPid ?? process.pid;

  let hasVisibleClient = false;
  let hasBackgroundProcess = false;
  let nativeTaskCount = 0;
  const rootBgPids = new Set<number>();
  const guiSet = new Set(matcher.guiExes ?? []);
  const cliSet = new Set(matcher.cliExes);

  for (const proc of processes) {
    const name = normName(proc.name);
    if (!name || SHELL_OR_HOST_EXES.has(name)) continue;
    if (isSyzygyOwnedProcess(proc, byPid, syzygyPids, selfPid)) continue;

    const cmdLower = normStr(proc.cmd);
    if (cmdLower.includes('syzygy') && cmdLower.includes('server.mjs')) continue;

    if (guiSet.has(name)) {
      if (proc.hwnd > 0) {
        hasVisibleClient = true;
      } else {
        hasBackgroundProcess = true;
      }
      if (!isHelperProcess(cmdLower)) {
        rootBgPids.add(proc.pid);
      }
      continue;
    }

    const isCli =
      cliSet.has(name) ||
      ((name === 'node.exe' || name === 'node' || name === 'python.exe' || name === 'python') &&
        Boolean(matcher.nodePkgPattern?.test(proc.cmd)));

    if (!isCli) continue;
    if (/\s(--version|-v|--help|-h)\b/.test(cmdLower)) continue;

    if (matcher.daemonArgPattern?.test(cmdLower) && proc.hwnd === 0) {
      hasBackgroundProcess = true;
      rootBgPids.add(proc.pid);
    } else if (matcher.taskArgPattern.test(cmdLower)) {
      nativeTaskCount += 1;
    } else {
      hasVisibleClient = true;
    }
  }

  const bgRoots = Array.from(rootBgPids);
  const detail = buildRuntimeDetail({
    assigned,
    nativeTaskCount,
    hasVisibleClient,
    hasBackgroundProcess,
    bgRoots,
    clientLabel: id,
  });

  return buildFinalRuntime({
    installed,
    assignedTaskCount: assigned,
    nativeTaskCount,
    hasVisibleClient,
    hasBackgroundProcess,
    backgroundPids: bgRoots,
    detail,
  });
}

function buildRuntimeDetail(opts: {
  assigned: number;
  nativeTaskCount: number;
  hasVisibleClient: boolean;
  hasBackgroundProcess: boolean;
  bgRoots: number[];
  clientLabel: string;
}): string | null {
  const parts: string[] = [];
  if (opts.assigned > 0) parts.push(`Syzygy 分配任务 ${opts.assigned} 个`);
  if (opts.nativeTaskCount > 0) parts.push(`Agent 自有任务 ${opts.nativeTaskCount} 个`);
  if (parts.length > 0) return parts.join(' · ');
  if (opts.hasVisibleClient) return `${opts.clientLabel} 客户端显式在线`;
  if (opts.hasBackgroundProcess) {
    const pidHint = opts.bgRoots.length > 0 ? ` (PID ${opts.bgRoots.join(', ')})` : '';
    return `${opts.clientLabel} 隐藏后台运行中${pidHint}`;
  }
  return `${opts.clientLabel} 未启动`;
}

export function classifyAllAgentRuntimes(
  processes: RawProcessInfo[],
  ctx: RuntimeClassificationContext,
): Record<BuiltInAgentId, AgentRuntimeSnapshot> {
  const byPid = new Map<number, RawProcessInfo>();
  for (const p of processes) {
    if (Number.isInteger(p.pid) && p.pid > 0) byPid.set(p.pid, p);
  }

  const out = {} as Record<BuiltInAgentId, AgentRuntimeSnapshot>;

  // Antigravity is the live host client running Syzygy
  const agyAssigned = ctx.assignedCountsByAgent.antigravity ?? 0;
  out.antigravity = buildFinalRuntime({
    installed: true,
    assignedTaskCount: agyAssigned,
    nativeTaskCount: 0,
    hasVisibleClient: true,
    hasBackgroundProcess: false,
    backgroundPids: [],
    detail: agyAssigned > 0 ? `Syzygy 分配宿主任务 ${agyAssigned} 个` : 'Antigravity 宿主在线',
  });

  out.codex = classifyCodex(processes, byPid, ctx);
  out.dsh = classifyDsh(processes, byPid, ctx);

  for (const id of ALL_AGENT_IDS) {
    if (id === 'antigravity' || id === 'codex' || id === 'dsh') continue;
    out[id] = classifyGenericAgent(id, processes, byPid, ctx);
  }

  return out;
}

async function queryProcessesWindows(): Promise<RawProcessInfo[]> {
  const shells = ['pwsh.exe', 'powershell.exe'];
  for (const psExe of shells) {
    try {
      const { stdout } = await execFileAsync(
        psExe,
        ['-NoProfile', '-NonInteractive', '-Command', PS_PROCESS_QUERY],
        { timeout: 3500, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      );
      const trimmed = stdout.trim();
      if (!trimmed) return [];
      const parsed = JSON.parse(trimmed) as RawProcessInfo | RawProcessInfo[];
      return Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    } catch {
      // Try fallback shell
    }
  }
  return [];
}

async function queryProcessesPosix(): Promise<RawProcessInfo[]> {
  try {
    const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid=,tty=,comm=,args='], {
      timeout: 2500,
      maxBuffer: 4 * 1024 * 1024,
    });
    const out: RawProcessInfo[] = [];
    for (const line of stdout.split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s*(.*)$/.exec(line);
      if (!m) continue;
      const tty = m[3];
      const hasTty = tty !== '?' && tty !== '??' && tty !== '-';
      out.push({
        pid: Number(m[1]),
        ppid: Number(m[2]),
        name: m[4],
        exe: '',
        cmd: m[5] ?? '',
        hwnd: hasTty ? 1 : 0,
        title: '',
      });
    }
    return out;
  } catch {
    return [];
  }
}

export class AgentRuntimeProbe {
  private cachedProcesses: RawProcessInfo[] = [];
  private lastScannedAt = 0;
  private inFlight: Promise<void> | null = null;
  private readonly ttlMs = 2500;

  async refreshAsync(forceRefresh = false): Promise<void> {
    if (process.env.SYZYGY_DISABLE_RUNTIME_PROBE === '1') {
      this.cachedProcesses = [];
      this.lastScannedAt = Date.now();
      return;
    }

    const now = Date.now();
    if (!forceRefresh && this.lastScannedAt > 0 && now - this.lastScannedAt < this.ttlMs) {
      return;
    }

    if (this.inFlight) {
      await this.inFlight;
      return;
    }

    this.inFlight = (async () => {
      try {
        const list =
          process.platform === 'win32'
            ? await queryProcessesWindows()
            : await queryProcessesPosix();
        this.cachedProcesses = list;
        this.lastScannedAt = Date.now();
      } catch {
        this.lastScannedAt = Date.now();
      } finally {
        this.inFlight = null;
      }
    })();

    await this.inFlight;
  }

  classifyAll(ctx: RuntimeClassificationContext): Record<BuiltInAgentId, AgentRuntimeSnapshot> {
    return classifyAllAgentRuntimes(this.cachedProcesses, ctx);
  }

  async stopStandbyAgent(
    agentId: BuiltInAgentId,
    ctx: RuntimeClassificationContext,
  ): Promise<StopBackgroundResult> {
    if (agentId === 'antigravity') {
      return {
        agentId,
        ok: false,
        stoppedPids: [],
        failedPids: [],
        reason: '无法关闭 Antigravity 宿主进程。',
      };
    }

    await this.refreshAsync(true);
    const snap = this.classifyAll(ctx)[agentId];
    if (!snap) {
      return {
        agentId,
        ok: false,
        stoppedPids: [],
        failedPids: [],
        reason: `未知 Agent: ${agentId}`,
      };
    }

    if (snap.state !== 'standby' || snap.backgroundPids.length === 0) {
      return {
        agentId,
        ok: false,
        stoppedPids: [],
        failedPids: [],
        reason:
          snap.state === 'offline'
            ? '当前 Agent 已处于离线状态，无需关闭。'
            : snap.state === 'online'
              ? '当前 Agent 有显式客户端窗口在线，仅允许在「待命（隐藏后台）」状态关闭。'
              : '当前 Agent 正在执行任务，请先终止对应任务后再关闭后台进程。',
      };
    }

    const stoppedPids: number[] = [];
    const failedPids: number[] = [];

    for (const pid of snap.backgroundPids) {
      if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) continue;
      try {
        if (process.platform === 'win32') {
          await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], {
            timeout: 4000,
            windowsHide: true,
          });
        } else {
          process.kill(pid, 'SIGTERM');
        }
        stoppedPids.push(pid);
      } catch {
        // Process may already have exited when a sibling root was terminated
        try {
          process.kill(pid, 0);
          failedPids.push(pid);
        } catch {
          stoppedPids.push(pid);
        }
      }
    }

    await new Promise((r) => setTimeout(r, 350));
    await this.refreshAsync(true);

    return {
      agentId,
      ok: stoppedPids.length > 0 && failedPids.length === 0,
      stoppedPids,
      failedPids,
      reason:
        failedPids.length > 0
          ? `部分后台进程未能关闭 (PID: ${failedPids.join(', ')})`
          : undefined,
    };
  }
}
