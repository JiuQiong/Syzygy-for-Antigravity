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

export type ProcessQueryFn = () => Promise<RawProcessInfo[] | null>;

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

const WIN_PROC_FILTER = [
  "Name LIKE '%chatgpt%'",
  "Name LIKE '%codex%'",
  "Name LIKE '%deepseek%'",
  "Name LIKE '%dsh%'",
  "Name LIKE '%opencode%'",
  "Name LIKE '%cursor%'",
  "Name LIKE '%grok%'",
  "Name LIKE '%kimi%'",
  "Name LIKE '%qoder%'",
  "Name LIKE '%hermes%'",
  "Name LIKE '%muse%'",
  "Name LIKE '%zcode%'",
  "Name LIKE '%zocode%'",
  "Name LIKE '%mcode%'",
  "Name LIKE '%minimax%'",
  "Name='node.exe'",
  "Name LIKE 'python%.exe'",
  "Name='cmd.exe'",
].join(' OR ');

const PS_PROCESS_QUERY = [
  "$ProgressPreference='SilentlyContinue'",
  `$f="${WIN_PROC_FILTER}"`,
  '$winMap=@{}',
  'foreach($p in (Get-Process -ErrorAction SilentlyContinue)){if($p.MainWindowHandle -ne [IntPtr]::Zero){$winMap[$p.Id]=@{h=[int64]$p.MainWindowHandle;t=[string]$p.MainWindowTitle}}}',
  '$list=@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine -Filter $f -ErrorAction SilentlyContinue | ForEach-Object { $w=$winMap[[int]$_.ProcessId]; [PSCustomObject]@{pid=[int]$_.ProcessId;ppid=[int]$_.ParentProcessId;name=[string]$_.Name;exe=[string]$_.ExecutablePath;cmd=[string]$_.CommandLine;hwnd=if($w){$w.h}else{0};title=if($w){$w.t}else{""}} })',
  'if($list.Count -eq 0){"[]"}else{$list | ConvertTo-Json -Compress -Depth 2}',
].join('; ');

const NODE_VALUE_FLAGS = new Set([
  '-r',
  '--require',
  '--import',
  '--loader',
  '--experimental-loader',
  '-C',
  '--conditions',
  '--env-file',
  '--env-file-if-exists',
  '--redirect-warnings',
  '--title',
  '--max-old-space-size',
  '--dns-result-order',
  '--inspect',
  '--inspect-brk',
  '--cpu-prof-dir',
  '--heap-prof-dir',
]);

const NODE_INLINE_EVAL_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-c', '--check']);

const PYTHON_VALUE_FLAGS = new Set(['-W', '-X', '-Q']);

const CODEX_VALUE_FLAGS = new Set([
  '-c',
  '--config',
  '-m',
  '--model',
  '-C',
  '--cd',
  '-s',
  '--sandbox',
  '-a',
  '--ask-for-approval',
  '-p',
  '--profile',
  '--add-dir',
  '--enable',
  '--disable',
  '-i',
  '--image',
  '-o',
  '--output-last-message',
  '--output-schema',
  '--local-provider',
]);

function normName(name: string): string {
  return path.basename((name || '').replace(/\\/g, '/')).trim().toLowerCase();
}

function normStr(val: string | null | undefined): string {
  return String(val ?? '').trim().toLowerCase();
}

/**
 * Split a Windows or POSIX command line into argument tokens without breaking Windows backslashes.
 */
export function tokenizeCommandLine(cmd: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let hasToken = false;

  for (let i = 0; i < cmd.length; i += 1) {
    const ch = cmd[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < cmd.length && cmd[i + 1] === '"') {
        cur += '"';
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      cur += ch;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(cur);
        cur = '';
        hasToken = false;
      }
      continue;
    }

    cur += ch;
    hasToken = true;
  }

  if (hasToken) tokens.push(cur);
  return tokens;
}

interface ParsedRuntimeEntry {
  scriptArg: string;
  moduleName: string | null;
  restArgs: string[];
}

function isNodeExe(name: string): boolean {
  return name === 'node.exe' || name === 'node';
}

function isPythonExe(name: string): boolean {
  return (
    name === 'python.exe' ||
    name === 'python' ||
    name === 'python3' ||
    /^python\d+(?:\.\d+)?\.exe$/i.test(name) ||
    name === 'pythonw.exe'
  );
}

/**
 * Extract the actual entrypoint script (or `python -m <module>`) and trailing CLI args from a
 * `node` or `python` invocation so workspace paths in trailing arguments never cause false matches.
 */
function extractScriptEntrypoint(cmd: string, exeName: string): ParsedRuntimeEntry | null {
  const tokens = tokenizeCommandLine(cmd);
  if (tokens.length < 2) return null;

  const isNode = isNodeExe(exeName);
  const isPython = isPythonExe(exeName);
  if (!isNode && !isPython) return null;

  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (!tok) continue;
    if (tok === '--') {
      const script = tokens[i + 1] ?? '';
      return script ? { scriptArg: script, moduleName: null, restArgs: tokens.slice(i + 2) } : null;
    }

    if (isNode) {
      if (NODE_INLINE_EVAL_FLAGS.has(tok)) return null;
      if (tok.startsWith('-')) {
        if (!tok.includes('=') && NODE_VALUE_FLAGS.has(tok)) {
          i += 1;
        }
        continue;
      }
      return { scriptArg: tok, moduleName: null, restArgs: tokens.slice(i + 1) };
    }

    // Python runtime
    if (tok === '-c') return null;
    if (tok === '-m') {
      const mod = tokens[i + 1] ?? '';
      return mod ? { scriptArg: '', moduleName: mod, restArgs: tokens.slice(i + 2) } : null;
    }
    if (tok.startsWith('-')) {
      if (PYTHON_VALUE_FLAGS.has(tok)) {
        i += 1;
      }
      continue;
    }
    return { scriptArg: tok, moduleName: null, restArgs: tokens.slice(i + 1) };
  }

  return null;
}

function isMetaFlagOnly(args: string[]): boolean {
  for (const raw of args) {
    const tok = raw.trim().toLowerCase();
    if (tok === '--version' || tok === '-v' || tok === '--help' || tok === '-h') {
      return true;
    }
  }
  return false;
}

function extractCodexSubcommand(args: string[]): string | null {
  for (let i = 0; i < args.length; i += 1) {
    const raw = args[i].trim();
    if (!raw) continue;
    const lower = raw.toLowerCase();
    if (lower === '--version' || lower === '-v' || lower === '--help' || lower === '-h') {
      return '__meta__';
    }
    if (raw === '--') {
      return args[i + 1]?.trim().toLowerCase() ?? null;
    }
    if (raw.startsWith('-')) {
      if (!raw.includes('=') && CODEX_VALUE_FLAGS.has(raw)) {
        i += 1;
      }
      continue;
    }
    return lower;
  }
  return null;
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
  if (selfPid > 0 && (proc.pid === selfPid || proc.ppid === selfPid)) return true;
  const cmdLower = normStr(proc.cmd);
  if (cmdLower.includes('syzygy') && cmdLower.includes('server.mjs')) {
    return true;
  }

  let curr: RawProcessInfo | undefined = proc;
  let hops = 0;
  while (curr && hops < 12) {
    if (selfPid > 0 && (curr.pid === selfPid || curr.ppid === selfPid)) return true;
    if (syzygyPids.has(curr.pid) || (curr.ppid > 0 && syzygyPids.has(curr.ppid))) return true;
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
  if (ancestorPids.has(proc.ppid)) return true;
  let curr: RawProcessInfo | undefined = byPid.get(proc.ppid);
  let hops = 0;
  while (curr && hops < 12) {
    if (ancestorPids.has(curr.pid) || (curr.ppid > 0 && ancestorPids.has(curr.ppid))) return true;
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

function readHeadUtf8(filePath: string, maxBytes = 4096): string {
  let fd: number | null = null;
  try {
    const buf = Buffer.allocUnsafe(maxBytes);
    fd = fs.openSync(filePath, 'r');
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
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

function readTailUtf8(filePath: string, maxBytes = 16_384): string {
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

function extractLastJsonTimestampMs(tailText: string): number {
  const lines = tailText.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line || !line.startsWith('{')) continue;
    try {
      const obj = JSON.parse(line) as { timestamp?: unknown };
      if (typeof obj.timestamp === 'string' && obj.timestamp) {
        const parsed = Date.parse(obj.timestamp);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      } else if (typeof obj.timestamp === 'number' && Number.isFinite(obj.timestamp)) {
        return obj.timestamp > 1e12 ? obj.timestamp : obj.timestamp * 1000;
      }
    } catch {
      // Partial leading line or non-JSON line
    }
  }
  return 0;
}

function parseCodexSessionMeta(filePath: string): {
  isExec: boolean;
  isSubagent: boolean;
} {
  const head = readHeadUtf8(filePath, 4096);
  const firstNl = head.indexOf('\n');
  const firstLine = (firstNl >= 0 ? head.slice(0, firstNl) : head).trim();
  if (!firstLine || !firstLine.includes('session_meta')) {
    return { isExec: false, isSubagent: false };
  }
  try {
    const obj = JSON.parse(firstLine) as {
      type?: unknown;
      payload?: { originator?: unknown; source?: unknown };
    };
    if (obj.type !== 'session_meta') return { isExec: false, isSubagent: false };
    const orig = normStr(typeof obj.payload?.originator === 'string' ? obj.payload.originator : '');
    const src = obj.payload?.source;
    const isExec = orig === 'codex_exec' || (typeof src === 'string' && normStr(src) === 'exec');
    const isSubagent =
      (typeof src === 'object' && src !== null && 'subagent' in (src as Record<string, unknown>)) ||
      (typeof src === 'string' && normStr(src).includes('subagent'));
    return { isExec, isSubagent };
  } catch {
    return { isExec: false, isSubagent: false };
  }
}

/**
 * Scan a Codex rollout JSONL file backwards from EOF using UTF-8-safe newline splitting so
 * active turns whose `task_started` happened >32 KB earlier are never missed.
 */
function findLastCodexLifecycle(
  filePath: string,
  fileSize: number,
  maxScanBytes = 16 * 1024 * 1024,
): 'started' | 'ended' | null {
  if (fileSize <= 0) return null;
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const chunkSize = 65_536;
    const stopAt = Math.max(0, fileSize - maxScanBytes);
    let pos = fileSize;
    let carry: Buffer = Buffer.alloc(0);

    while (pos > stopAt) {
      const readStart = Math.max(stopAt, pos - chunkSize);
      const len = pos - readStart;
      const chunk = Buffer.allocUnsafe(len);
      const bytesRead = fs.readSync(fd, chunk, 0, len, readStart);
      const slice = bytesRead === len ? chunk : chunk.subarray(0, bytesRead);
      const combined = carry.length > 0 ? Buffer.concat([slice, carry]) : slice;

      let completeBuf: Buffer;
      if (readStart > stopAt) {
        const firstNl = combined.indexOf(0x0a);
        if (firstNl === -1) {
          carry = combined;
          pos = readStart;
          continue;
        }
        carry = combined.subarray(0, firstNl);
        completeBuf = combined.subarray(firstNl + 1);
      } else {
        completeBuf = combined;
        carry = Buffer.alloc(0);
      }

      const lines = completeBuf.toString('utf8').split('\n');
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i].trim();
        if (!line || !line.includes('event_msg')) continue;
        try {
          const evt = JSON.parse(line) as { type?: unknown; payload?: { type?: unknown } };
          if (evt.type !== 'event_msg') continue;
          const ptype = String(evt.payload?.type ?? '');
          if (ptype === 'task_started' || ptype === 'turn_started') {
            return 'started';
          }
          if (
            ptype === 'task_complete' ||
            ptype === 'turn_aborted' ||
            ptype === 'turn_complete'
          ) {
            return 'ended';
          }
        } catch {
          // Ignore malformed line
        }
      }

      pos = readStart;
    }
    return null;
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
}

/**
 * Inspect recent Codex rollout JSONL files to detect native (non-Syzygy) turns currently in-flight
 * inside Codex Desktop (app-server) or interactive Codex CLI.
 */
export function detectCodexNativeSessionTasks(
  syzygyActiveSessionIds: Set<string>,
  now = Date.now(),
  maxAgeMs = 300_000,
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

  const seenFiles = new Set<string>();
  const candidates: Array<{ name: string; fullPath: string; mtimeMs: number; ctimeMs: number; size: number }> = [];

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

      try {
        const stat = fs.statSync(fullPath);
        if (stat.size <= 0) continue;
        candidates.push({
          name,
          fullPath,
          mtimeMs: stat.mtimeMs,
          ctimeMs: stat.ctimeMs,
          size: stat.size,
        });
      } catch {
        continue;
      }
    }
  }

  candidates.sort((a, b) => Math.max(b.mtimeMs, b.ctimeMs) - Math.max(a.mtimeMs, a.ctimeMs));

  let activeNativeCount = 0;

  for (const item of candidates.slice(0, 50)) {
    // Skip sessions owned by Syzygy
    let isSyzygySession = false;
    for (const sid of syzygyActiveSessionIds) {
      if (sid && item.name.includes(sid)) {
        isSyzygySession = true;
        break;
      }
    }
    if (isSyzygySession) continue;

    // Skip `codex_exec` / `exec` and subagent rollouts:
    // - Syzygy `codex exec` jobs are tracked via `assignedCountsByAgent`
    // - Native manual `codex exec` CLI runs are tracked live via process list (`nativeCliTasks`)
    // - Guardian/internal subagents belong to their parent turn and must not double-count
    const meta = parseCodexSessionMeta(item.fullPath);
    if (meta.isExec || meta.isSubagent) continue;

    // Windows NTFS does not update stat.mtimeMs while Codex holds the file handle open;
    // combine stat.mtimeMs with the last JSON event's real timestamp.
    const tail = readTailUtf8(item.fullPath, 16_384);
    if (!tail) continue;
    const lastJsonTs = extractLastJsonTimestampMs(tail);
    const effectiveActivityMs = Math.max(item.mtimeMs, lastJsonTs);
    if (now - effectiveActivityMs > maxAgeMs) continue;

    const lastLifecycle = findLastCodexLifecycle(item.fullPath, item.size);
    if (lastLifecycle === 'started') {
      activeNativeCount += 1;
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

function isCodexNodeScript(scriptArg: string): boolean {
  const normPath = scriptArg.replace(/\\/g, '/').toLowerCase();
  if (!normPath || normPath.includes('syzygy')) return false;
  const base = path.posix.basename(normPath);
  if (/^codex(?:\.(?:js|mjs|cjs))?$/.test(base)) return true;
  if (/(?:^|\/)node_modules\/(?:@openai\/)?codex\//.test(normPath)) return true;
  return false;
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

    // 2. Codex CLI / backend servers (codex.exe / codex / node running codex CLI entrypoint)
    let cliArgs: string[] | null = null;
    if (name === 'codex.exe' || name === 'codex') {
      cliArgs = tokenizeCommandLine(proc.cmd).slice(1);
    } else if (isNodeExe(name)) {
      const entry = extractScriptEntrypoint(proc.cmd, name);
      if (entry && isCodexNodeScript(entry.scriptArg)) {
        cliArgs = entry.restArgs;
      }
    }

    if (!cliArgs) continue;
    const subcmd = extractCodexSubcommand(cliArgs);
    if (subcmd === '__meta__') continue;

    if (subcmd === 'app-server' || subcmd === 'exec-server' || subcmd === 'mcp-server') {
      hasBackgroundProcess = true;
      daemonPids.push(proc.pid);
    } else if (subcmd === 'exec') {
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

function isDshDesktopExeName(name: string, exeLower: string): boolean {
  return (
    name === 'deepseek harness.exe' ||
    name === 'deepseek harness' ||
    name === 'dsh-desktop.exe' ||
    ((exeLower.includes('deepseek harness') ||
      exeLower.includes('deepseek-harness') ||
      exeLower.includes('deepseek_harness')) &&
      name.includes('deepseek'))
  );
}

function isDshNodeScript(scriptArg: string): boolean {
  const normPath = scriptArg.replace(/\\/g, '/').toLowerCase();
  if (!normPath || normPath.includes('syzygy')) return false;
  if (normPath.includes('dsh-desktop-host') || normPath.includes('dsh-subprocess-local')) {
    return false;
  }
  const base = path.posix.basename(normPath);
  if (/^dsh(?:\.(?:js|mjs|cjs))?$/.test(base)) return true;
  if (/(?:^|\/)node_modules\/@deepseek-ai\/dsh\//.test(normPath)) return true;
  return false;
}

function isDshHeadlessArgs(args: string[]): boolean {
  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i].trim().toLowerCase();
    if (tok === '--json' || tok === '-p' || tok === '--prompt') return true;
    if (tok.startsWith('--profile=')) {
      if (tok.slice('--profile='.length) === 'headless') return true;
    } else if (tok === '--profile') {
      if (args[i + 1]?.trim().toLowerCase() === 'headless') return true;
    }
  }
  return false;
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

  // First pass: identify top-level DSH Desktop Electron root PIDs so child workers vs standalone CLI
  // (launched on Windows via `DeepSeek Harness.exe --expose-internals ...\dsh-desktop-host\lib\cli.js`)
  // are distinguished accurately regardless of process iteration order.
  for (const proc of processes) {
    const name = normName(proc.name);
    if (!name || SHELL_OR_HOST_EXES.has(name)) continue;
    if (isSyzygyOwnedProcess(proc, byPid, syzygyPids, selfPid)) continue;

    const exeLower = normStr(proc.exe);
    const cmdLower = normStr(proc.cmd);
    if (!isDshDesktopExeName(name, exeLower)) continue;

    const isChildWorker =
      isHelperProcess(cmdLower) ||
      cmdLower.includes('--expose-internals') ||
      cmdLower.includes('dsh-subprocess-local');
    if (!isChildWorker) {
      desktopRootPids.add(proc.pid);
    }
  }

  for (const proc of processes) {
    const name = normName(proc.name);
    if (!name || SHELL_OR_HOST_EXES.has(name)) continue;
    if (isSyzygyOwnedProcess(proc, byPid, syzygyPids, selfPid)) continue;

    const exeLower = normStr(proc.exe);
    const cmdLower = normStr(proc.cmd);

    // 1. DeepSeek Harness.exe: distinguish standalone Electron-as-Node CLI from Desktop GUI/workers
    if (isDshDesktopExeName(name, exeLower)) {
      const isElectronCli =
        cmdLower.includes('--expose-internals') &&
        cmdLower.includes('dsh-desktop-host') &&
        /(?:^|[\\/])cli\.js(?:["'\s]|$)/i.test(proc.cmd) &&
        !isDescendantOfAny(proc, desktopRootPids, byPid);

      if (isElectronCli) {
        const tokens = tokenizeCommandLine(proc.cmd);
        const cliIdx = tokens.findIndex((t) => /(?:^|[\\/])cli\.js$/i.test(t));
        const cliArgs = cliIdx >= 0 ? tokens.slice(cliIdx + 1) : tokens.slice(1);
        if (isMetaFlagOnly(cliArgs)) continue;
        if (isDshHeadlessArgs(cliArgs)) {
          nativeCliTasks += 1;
        } else {
          hasVisibleClient = true;
        }
        continue;
      }

      if (proc.hwnd > 0) {
        hasVisibleClient = true;
      } else {
        hasBackgroundProcess = true;
      }
      const isChildWorker =
        isHelperProcess(cmdLower) ||
        cmdLower.includes('--expose-internals') ||
        cmdLower.includes('dsh-subprocess-local');
      if (isChildWorker && cmdLower.includes('dsh-desktop-host')) {
        orphanHostPids.push(proc.pid);
      }
      continue;
    }

    // 2. Standalone DSH CLI (dsh.exe / dsh / node running @deepseek-ai/dsh)
    let cliArgs: string[] | null = null;
    if (name === 'dsh.exe' || name === 'dsh') {
      cliArgs = tokenizeCommandLine(proc.cmd).slice(1);
    } else if (isNodeExe(name)) {
      const entry = extractScriptEntrypoint(proc.cmd, name);
      if (entry && isDshNodeScript(entry.scriptArg)) {
        cliArgs = entry.restArgs;
      }
    }

    if (!cliArgs) continue;
    if (isMetaFlagOnly(cliArgs)) continue;

    if (isDshHeadlessArgs(cliArgs)) {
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
  scriptBasenamePattern: RegExp;
  pkgPathPattern: RegExp;
  pythonModulePattern?: RegExp;
  taskArgPattern: RegExp;
  daemonArgPattern?: RegExp;
}

const GENERIC_MATCHERS: Record<
  Exclude<BuiltInAgentId, 'antigravity' | 'codex' | 'dsh'>,
  GenericProcessMatcher
> = {
  opencode: {
    guiExes: ['opencode-desktop.exe'],
    cliExes: ['opencode.exe', 'opencode'],
    scriptBasenamePattern: /^opencode(?:\.(?:js|mjs|cjs))?$/i,
    pkgPathPattern: /(?:^|\/)(?:node_modules|site-packages)\/(?:@[^/]+\/)?opencode\//i,
    taskArgPattern: /(?:^|\s)run(?:\s|$)/i,
    daemonArgPattern: /(?:^|\s)(?:serve|web|server|daemon)(?:\s|$)/i,
  },
  'grok-build': {
    cliExes: ['grok-build.exe', 'grok-build', 'grok.exe', 'grok'],
    scriptBasenamePattern: /^grok(?:-build)?(?:\.(?:js|mjs|cjs|py))?$/i,
    pkgPathPattern: /(?:^|\/)(?:node_modules|site-packages)\/(?:@[^/]+\/)?grok(?:-build)?\//i,
    pythonModulePattern: /^grok(?:[_-]build)?(?:\.|$)/i,
    taskArgPattern: /(?:^|\s)(-p|--prompt)(?:\s|=|$)/i,
    daemonArgPattern: /(?:^|\s)(?:serve|daemon)(?:\s|$)/i,
  },
  'muse-code': {
    cliExes: ['muse-code.exe', 'muse-code', 'muse.exe', 'muse'],
    scriptBasenamePattern: /^muse(?:-code)?(?:\.(?:js|mjs|cjs|py))?$/i,
    pkgPathPattern: /(?:^|\/)(?:node_modules|site-packages)\/(?:@[^/]+\/)?muse(?:-code)?\//i,
    pythonModulePattern: /^muse(?:[_-]code)?(?:\.|$)/i,
    taskArgPattern: /(?:^|\s)exec(?:\s|$)/i,
    daemonArgPattern: /(?:^|\s)(?:serve|daemon)(?:\s|$)/i,
  },
  zocode: {
    cliExes: ['zcode.exe', 'zcode', 'zocode.exe', 'zocode'],
    scriptBasenamePattern: /^zo?code(?:\.(?:js|mjs|cjs|py))?$/i,
    pkgPathPattern: /(?:^|\/)(?:node_modules|site-packages)\/(?:@[^/]+\/)?zo?code\//i,
    pythonModulePattern: /^zo?code(?:\.|$)/i,
    taskArgPattern: /(?:^|\s)(--prompt|-p)(?:\s|=|$)/i,
    daemonArgPattern: /(?:^|\s)(?:serve|daemon)(?:\s|$)/i,
  },
  'kimi-work': {
    cliExes: ['kimi-work.exe', 'kimi-work', 'kimi.exe', 'kimi', 'kimi-cli.exe', 'kimi-cli'],
    scriptBasenamePattern: /^kimi(?:-work|-cli)?(?:\.(?:js|mjs|cjs|py))?$/i,
    pkgPathPattern: /(?:^|\/)(?:node_modules|site-packages)\/(?:@[^/]+\/)?kimi(?:-work|-cli)?\//i,
    pythonModulePattern: /^kimi(?:[_-](?:work|cli))?(?:\.|$)/i,
    taskArgPattern: /(?:^|\s)(--prompt|-p)(?:\s|=|$)/i,
    daemonArgPattern: /(?:^|\s)(?:serve|daemon|web)(?:\s|$)/i,
  },
  qoder: {
    guiExes: ['qoder.exe', 'qoder'],
    cliExes: ['qodercli.exe', 'qodercli'],
    scriptBasenamePattern: /^qodercli(?:\.(?:js|mjs|cjs|py))?$/i,
    pkgPathPattern: /(?:^|\/)(?:node_modules|site-packages)\/(?:@[^/]+\/)?qoder(?:cli)?\//i,
    taskArgPattern: /(?:^|\s)(-p|--prompt)(?:\s|=|$)/i,
    daemonArgPattern: /(?:^|\s)(?:serve|daemon)(?:\s|$)/i,
  },
  hermes: {
    cliExes: ['hermes.exe', 'hermes'],
    scriptBasenamePattern: /^hermes(?:-cli)?(?:\.(?:js|mjs|cjs|py))?$/i,
    pkgPathPattern: /(?:^|\/)(?:node_modules|site-packages)\/(?:@[^/]+\/)?hermes(?:[-_]agent|[-_]cli)?\//i,
    pythonModulePattern: /^hermes(?:[_-](?:agent|cli))?(?:\.|$)/i,
    taskArgPattern: /(?:^|\s)chat\b.*(?:\s)-q(?:\s|$)|(?:^|\s)-q(?:\s|$)/i,
    daemonArgPattern: /(?:^|\s)(?:gateway|daemon|serve|server)(?:\s|$)/i,
  },
  cursor: {
    guiExes: ['cursor.exe'],
    cliExes: ['cursor-agent.exe', 'cursor-agent'],
    scriptBasenamePattern: /^cursor-agent(?:\.(?:js|mjs|cjs))?$/i,
    pkgPathPattern: /(?:^|\/)(?:node_modules|site-packages)\/(?:@[^/]+\/)?cursor-agent\//i,
    taskArgPattern: /(?:^|\s)(-p|--print|--prompt)(?:\s|=|$)/i,
    daemonArgPattern: /(?:^|\s)(?:serve|daemon)(?:\s|$)/i,
  },
  'minimax-code': {
    cliExes: ['mcode.exe', 'mcode', 'minimax-code.exe', 'minimax-code'],
    scriptBasenamePattern: /^(?:mcode|minimax-code)(?:\.(?:js|mjs|cjs|py))?$/i,
    pkgPathPattern: /(?:^|\/)(?:node_modules|site-packages)\/(?:@[^/]+\/)?(?:mcode|minimax-code)\//i,
    pythonModulePattern: /^(?:mcode|minimax[_-]code)(?:\.|$)/i,
    taskArgPattern: /(?:^|\s)exec(?:\s|$)/i,
    daemonArgPattern: /(?:^|\s)(?:serve|daemon)(?:\s|$)/i,
  },
};

function matchesGenericScript(entry: ParsedRuntimeEntry, matcher: GenericProcessMatcher): boolean {
  if (entry.moduleName && matcher.pythonModulePattern?.test(entry.moduleName)) {
    return true;
  }
  if (!entry.scriptArg) return false;
  const normPath = entry.scriptArg.replace(/\\/g, '/').toLowerCase();
  if (normPath.includes('syzygy')) return false;
  const base = path.posix.basename(normPath);
  return matcher.scriptBasenamePattern.test(base) || matcher.pkgPathPattern.test(normPath);
}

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

    let cliArgs: string[] | null = null;
    if (cliSet.has(name)) {
      cliArgs = tokenizeCommandLine(proc.cmd).slice(1);
    } else if (isNodeExe(name) || isPythonExe(name)) {
      const entry = extractScriptEntrypoint(proc.cmd, name);
      if (entry && matchesGenericScript(entry, matcher)) {
        cliArgs = entry.restArgs;
      }
    }

    if (!cliArgs) continue;
    if (isMetaFlagOnly(cliArgs)) continue;

    const argsJoined = cliArgs.join(' ');
    if (matcher.daemonArgPattern?.test(argsJoined) && proc.hwnd === 0) {
      hasBackgroundProcess = true;
      rootBgPids.add(proc.pid);
    } else if (matcher.taskArgPattern.test(argsJoined)) {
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

async function queryProcessesWindows(): Promise<RawProcessInfo[] | null> {
  const shells = ['pwsh.exe', 'powershell.exe'];
  for (const psExe of shells) {
    try {
      const { stdout } = await execFileAsync(
        psExe,
        ['-NoProfile', '-NonInteractive', '-Command', PS_PROCESS_QUERY],
        { timeout: 7000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      );
      const trimmed = stdout.trim();
      if (!trimmed) return [];
      const parsed = JSON.parse(trimmed) as RawProcessInfo | RawProcessInfo[];
      return Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    } catch {
      // Try fallback shell
    }
  }
  return null;
}

async function queryProcessesPosix(): Promise<RawProcessInfo[] | null> {
  try {
    const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid=,tty=,comm=,args='], {
      timeout: 5000,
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
    return null;
  }
}

export class AgentRuntimeProbe {
  private cachedProcesses: RawProcessInfo[] = [];
  private lastScannedAt = 0;
  private lastScanSucceeded = false;
  private inFlight: Promise<void> | null = null;
  private readonly ttlMs = 2500;
  private readonly queryFn: ProcessQueryFn;

  constructor(queryFn?: ProcessQueryFn) {
    this.queryFn =
      queryFn ??
      (process.platform === 'win32' ? queryProcessesWindows : queryProcessesPosix);
  }

  invalidateCache(): void {
    this.lastScannedAt = 0;
  }

  async refreshAsync(forceRefresh = false): Promise<void> {
    if (process.env.SYZYGY_DISABLE_RUNTIME_PROBE === '1') {
      this.cachedProcesses = [];
      this.lastScanSucceeded = true;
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
        const list = await this.queryFn();
        if (list !== null) {
          this.cachedProcesses = list;
          this.lastScanSucceeded = true;
        } else {
          // Preserve previous valid process snapshot on transient timeout/query failure
          this.lastScanSucceeded = false;
        }
        this.lastScannedAt = Date.now();
      } catch {
        this.lastScanSucceeded = false;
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
    if (!this.lastScanSucceeded && process.env.SYZYGY_DISABLE_RUNTIME_PROBE !== '1') {
      return {
        agentId,
        ok: false,
        stoppedPids: [],
        failedPids: [],
        reason: '实时进程探测失败，为安全起见未执行关闭操作，请稍后重试。',
      };
    }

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
