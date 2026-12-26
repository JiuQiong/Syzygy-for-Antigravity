import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { JobStore } from '../../store.js';
import {
  AgentHealthSnapshot,
  ApprovalPolicy,
  CommandRecord,
  computeDshUsageTotals,
  createEmptyUsage,
  DispatchOptions,
  LocalAgentSession,
  PermissionMode,
  ResumeOptions,
  sumUsageTotals,
  SyzygyJob,
  ToolCallRecord,
  TurnUsage,
  UsageGuardSettings,
  UsageLimitCheckResult,
} from '../../types.js';
import type { AgentAdapter } from '../base.js';
import { detectBinaryOnDisk } from '../cli-detect.js';
import { DshConfigReader } from './dsh-config.js';
import { LocalDshSessionsManager } from './dsh-sessions.js';
import { DshUsageReader } from './dsh-usage.js';

interface ActiveRun {
  child: ChildProcessWithoutNullStreams;
  done: Promise<SyzygyJob>;
  cancelled: boolean;
  hasFatalTurnFailure: boolean;
  patchPath: string | null;
}

const SHELL_TOOLS = new Set(['pwsh', 'bash', 'shell', 'exec', 'powershell', 'cmd', 'run_command']);
const FILE_MUTATION_TOOLS = new Set([
  'write',
  'write_file',
  'edit',
  'edit_file',
  'multi_edit',
  'apply_patch',
  'patch',
  'delete_file',
]);

function extractCommandText(tool: string, input: unknown): string {
  if (typeof input === 'string') return input.trim() || `(${tool})`;
  if (input && typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    const raw =
      obj.command ?? obj.cmd ?? obj.script ?? obj.commandLine ?? obj.CommandLine ?? obj.code;
    if (typeof raw === 'string' && raw.trim()) return raw.trim();
  }
  return `(${tool})`;
}

function summarizeToolInput(tool: string, input: unknown): string {
  if (input === null || input === undefined) return '';
  if (typeof input === 'string') {
    const clean = input.replace(/\s+/g, ' ').trim();
    return clean.length > 220 ? `${clean.slice(0, 220)}…` : clean;
  }
  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    for (const k of [
      'command',
      'file_path',
      'path',
      'pattern',
      'query',
      'url',
      'glob',
      'prompt',
      'task',
      'name',
    ]) {
      const v = obj[k];
      if (typeof v === 'string' && v.trim()) {
        const clean = v.replace(/\s+/g, ' ').trim();
        return clean.length > 220 ? `${clean.slice(0, 220)}…` : clean;
      }
    }
    try {
      const str = JSON.stringify(obj);
      return str.length > 220 ? `${str.slice(0, 220)}…` : str;
    } catch {
      return `(${tool})`;
    }
  }
  return String(input);
}

function extractFileChangesFromInput(
  tool: string,
  input: unknown,
  cwd: string,
): Array<{ path: string; kind: string }> {
  const results: Array<{ path: string; kind: string }> = [];
  if (!input || typeof input !== 'object') return results;
  const obj = input as Record<string, unknown>;

  if (tool === 'apply_patch' || tool === 'patch') {
    const patchText = String(obj.patch ?? obj.input ?? obj.content ?? '');
    const regex = /^\*\*\*\s+(Add|Update|Delete)\s+File:\s+(.+)$/gim;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(patchText)) !== null) {
      const rawKind = m[1].toLowerCase();
      const rawPath = m[2].trim();
      if (rawPath) {
        const resolved = path.isAbsolute(rawPath) ? rawPath : path.resolve(cwd, rawPath);
        results.push({ path: resolved, kind: rawKind });
      }
    }
    if (results.length > 0) return results;
  }

  const rawPath = obj.file_path ?? obj.path ?? obj.target_path ?? obj.filePath;
  if (typeof rawPath === 'string' && rawPath.trim()) {
    const resolved = path.isAbsolute(rawPath.trim())
      ? rawPath.trim()
      : path.resolve(cwd, rawPath.trim());
    const kind =
      tool === 'write' || tool === 'write_file'
        ? 'write'
        : tool === 'delete_file'
          ? 'delete'
          : 'edit';
    results.push({ path: resolved, kind });
  }
  return results;
}

function parseExitCodeFromResult(resultText: string, isError: boolean): number | null {
  const m = /(?:exit[_\s-]?code|exited with code)[:=\s]+(-?\d+)/i.exec(resultText);
  if (m) {
    const n = Number(m[1]);
    if (Number.isFinite(n)) return n;
  }
  return isError ? 1 : 0;
}

export class DshAdapter implements AgentAdapter {
  readonly id = 'dsh' as const;
  readonly displayName = 'DeepSeek Harness';
  readonly kind = 'cli' as const;

  private readonly active = new Map<string, ActiveRun>();
  private readonly configReader = new DshConfigReader();
  private readonly usageReader = new DshUsageReader();
  private readonly localSessions = new LocalDshSessionsManager();
  private binaryOverride: string | null = null;
  private eventSeq = 0;

  constructor(private readonly store: JobStore) {}

  setBinaryOverride(binaryPath: string | null): void {
    const next = binaryPath?.trim() || null;
    if (next !== this.binaryOverride) {
      this.binaryOverride = next;
    }
  }

  private nextEventId(): string {
    this.eventSeq += 1;
    return `dsh_${Date.now().toString(36)}_${this.eventSeq}`;
  }

  getActiveSessionIds(): Set<string> {
    const ids = new Set<string>();
    for (const jobId of this.active.keys()) {
      const job = this.store.getJob(jobId);
      if (job?.sessionId) ids.add(job.sessionId);
    }
    return ids;
  }

  syncActiveJobs(): void {
    for (const jobId of this.active.keys()) {
      const job = this.store.getJob(jobId);
      if (job?.sessionId) {
        this.syncSessionTelemetry(job);
      }
    }
  }

  async refreshUsageAsync(forceRefresh = false): Promise<void> {
    await this.usageReader.refreshApiBalanceIfNeeded(forceRefresh);
  }

  private syncSessionTelemetry(job: SyzygyJob): void {
    if (!job.sessionId) return;
    const { contextPressure, perfStats } = this.usageReader.readSessionTelemetry(job.sessionId);
    let changed = false;
    if (contextPressure) {
      job.contextPressure = contextPressure;
      changed = true;
    }
    if (perfStats) {
      job.perfStats = perfStats;
      changed = true;
    }
    if (changed) this.store.touch(job);
  }

  checkUsageLimit(guard: UsageGuardSettings, forceRefresh = false): UsageLimitCheckResult {
    const usage = this.usageReader.readUsageState(forceRefresh);
    const primaryBal = usage?.balances?.[0] ?? null;
    const currency = primaryBal?.currency ?? usage?.currency ?? '';
    const estPrefix = usage?.estimated ? '≈' : '';
    const todayCost = usage?.todayCost ?? 0;
    const monthCost = usage?.monthCost ?? 0;

    const parts: string[] = [
      `今日 ${estPrefix}${currency ? `${currency} ` : ''}${todayCost.toFixed(2)}`,
      `本月 ${estPrefix}${currency ? `${currency} ` : ''}${monthCost.toFixed(2)}`,
    ];
    if (primaryBal?.totalBalance) {
      parts.push(`余额 ${currency ? `${currency} ` : ''}${primaryBal.totalBalance}`);
    }
    const metricsSummary = parts.join(' · ');

    if (!guard.enabled || !guard.dsh.enabled) {
      return {
        agentId: this.id,
        allowed: true,
        enforced: false,
        action: 'allow',
        violations: [],
        summary: `未启用费用限制 (${metricsSummary})`,
      };
    }

    const violations: string[] = [];
    if (guard.dsh.maxDailyCost !== null && todayCost >= guard.dsh.maxDailyCost) {
      violations.push(
        `DSH 当日费用 ${currency ? `${currency} ` : ''}${todayCost.toFixed(2)} 已达上限 ${guard.dsh.maxDailyCost}`,
      );
    }
    if (guard.dsh.maxMonthlyCost !== null && monthCost >= guard.dsh.maxMonthlyCost) {
      violations.push(
        `DSH 本月费用 ${currency ? `${currency} ` : ''}${monthCost.toFixed(2)} 已达上限 ${guard.dsh.maxMonthlyCost}`,
      );
    }
    if (
      guard.dsh.minBalance !== null &&
      primaryBal?.numericBalance !== null &&
      primaryBal !== null &&
      primaryBal.numericBalance <= guard.dsh.minBalance
    ) {
      violations.push(
        `DSH 账户余额 ${currency ? `${currency} ` : ''}${primaryBal.numericBalance.toFixed(2)} 已低于保护线 ${guard.dsh.minBalance}`,
      );
    }

    if (violations.length === 0) {
      return {
        agentId: this.id,
        allowed: true,
        enforced: true,
        action: 'allow',
        violations: [],
        summary: `费用正常 (${metricsSummary})`,
      };
    }

    const action = guard.onLimitExceeded;
    return {
      agentId: this.id,
      allowed: action === 'warn',
      enforced: true,
      action,
      violations,
      summary: violations.join('；'),
    };
  }

  getHealthSnapshot(
    guard: UsageGuardSettings,
    forceRefresh = false,
    registered = true,
  ): AgentHealthSnapshot {
    const bin = this.configReader.getCachedBinaryInfo();
    const overrideDet = this.binaryOverride
      ? detectBinaryOnDisk({ candidates: ['dsh'], envVar: 'DSH_BIN', customOverride: this.binaryOverride })
      : null;
    const binaryPath = overrideDet?.installed ? overrideDet.displayPath : bin.binary;
    const installed = Boolean(binaryPath);
    const models = this.configReader.readModelsState();
    const usage = this.usageReader.readUsageState(forceRefresh);
    return {
      id: this.id,
      displayName: this.displayName,
      shortName: 'DSH',
      vendor: 'DeepSeek',
      kind: 'cli',
      registered,
      installed,
      available: registered && installed,
      binaryPath,
      binaryOverride: this.binaryOverride,
      cliCommandHint: 'dsh --profile headless --json',
      version: bin.version,
      modelCount: models.models.length,
      defaultModelLabel: `${models.defaultProvider}/${models.defaultModel}`,
      hiddenSessionCount: this.localSessions.getHiddenCount(forceRefresh),
      runningJobs: 0,
      completedJobs: 0,
      activeInRouting: false,
      limitMode: 'dsh-budget',
      limitStatus: this.checkUsageLimit(guard, forceRefresh),
      dshModels: models,
      dshUsage: usage,
    };
  }

  listLocalSessions(): LocalAgentSession[] {
    return this.localSessions.listHiddenSessions(
      this.getActiveSessionIds(),
      this.store.getSessionJobMap('dsh'),
      this.store.getSessionTitleMap('dsh'),
    );
  }

  deleteLocalSessions(sessionIds: string[]): {
    deletedIds: string[];
    skippedRunning: string[];
    errors: string[];
  } {
    const res = this.localSessions.deleteHiddenSessions(sessionIds, this.getActiveSessionIds());
    if (res.deletedIds.length > 0) {
      this.store.detachSessionIds('dsh', res.deletedIds);
    }
    return res;
  }

  dispatch(opts: DispatchOptions): SyzygyJob {
    const prompt = opts.prompt.trim();
    if (!prompt) throw new Error('Prompt cannot be empty.');

    const cwd = (opts.cwd?.trim() || this.store.getDefaultWorkspace()).trim();
    if (!fs.existsSync(cwd)) {
      throw new Error(`Working directory does not exist: ${cwd}`);
    }
    this.store.setDefaultWorkspace(cwd);

    const permissionMode: PermissionMode = opts.permissionMode ?? 'read-only';
    const approvalPolicy: ApprovalPolicy = opts.approvalPolicy ?? 'never';
    const addDirs = Array.isArray(opts.addDirs)
      ? opts.addDirs.map((d) => d.trim()).filter(Boolean)
      : [];

    const now = Date.now();
    const id = `dsh_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const title = opts.title?.trim() || this.deriveTitle(prompt);

    const patchDir = path.join(this.store.dataDir, 'patches');
    const { patchPath, effectiveProvider, effectiveModel } = this.configReader.writeRunPatchFile(
      patchDir,
      id,
      { provider: opts.provider, model: opts.model },
    );

    const job: SyzygyJob = {
      id,
      agentId: 'dsh',
      title,
      prompt,
      prompts: [prompt],
      cwd,
      permissionMode,
      approvalPolicy,
      provider: effectiveProvider,
      model: effectiveModel,
      reasoningEffort: opts.reasoningEffort?.trim() || null,
      ephemeral: false,
      worktree: false,
      addDirs,
      status: 'running',
      sessionId: null,
      pid: null,
      complexity: opts.complexity ?? null,
      routingReason: opts.routingReason ?? null,
      batchId: opts.batchId ?? null,
      batchTitle: opts.batchTitle ?? null,
      handoffFromJobId: opts.handoffFromJobId ?? null,
      hostManaged: false,
      createdAt: now,
      startedAt: now,
      completedAt: null,
      exitCode: null,
      errorMessage: null,
      lastAgentMessage: null,
      usage: createEmptyUsage(),
      turns: [],
      commands: [],
      toolCalls: [],
      fileChanges: [],
      timeline: [
        {
          id: this.nextEventId(),
          kind: 'status',
          timestamp: now,
          title: 'Dispatched DeepSeek Harness task',
          detail: `cwd=${cwd} · mode=${permissionMode} · approval=${approvalPolicy} · ${effectiveProvider}/${effectiveModel}`,
          status: 'running',
        },
      ],
      stderrTail: [],
      contextPressure: null,
      perfStats: null,
    };

    this.store.addJob(job);

    const cliArgs = [
      '--profile',
      'headless',
      '--patch',
      patchPath,
      '--json',
      '--permission-mode',
      permissionMode,
      '--approval-policy',
      approvalPolicy,
    ];
    for (const dir of addDirs) cliArgs.push('--add-dir', dir);
    cliArgs.push('-');

    this.launchProcess(job, cliArgs, prompt, patchPath);
    return job;
  }

  resume(opts: ResumeOptions): SyzygyJob {
    const prompt = opts.prompt.trim();
    if (!prompt) throw new Error('Follow-up prompt cannot be empty.');

    let job: SyzygyJob | undefined;
    if (opts.jobId) {
      job = this.store.getJob(opts.jobId);
      if (!job) throw new Error(`Job not found: ${opts.jobId}`);
    } else if (opts.sessionId) {
      job = this.store.findJobBySessionId('dsh', opts.sessionId);
    }

    const sessionId = opts.sessionId?.trim() || job?.sessionId || null;
    if (!sessionId) throw new Error('Cannot resume DSH job: no sessionId found.');

    if (job && this.active.has(job.id)) {
      throw new Error(`Job ${job.id} is still running. Wait or cancel before resuming.`);
    }

    const cwd = (opts.cwd?.trim() || job?.cwd || this.store.getDefaultWorkspace()).trim();
    if (!fs.existsSync(cwd)) throw new Error(`Working directory does not exist: ${cwd}`);

    const permissionMode: PermissionMode = opts.permissionMode ?? job?.permissionMode ?? 'read-only';
    const approvalPolicy: ApprovalPolicy = opts.approvalPolicy ?? job?.approvalPolicy ?? 'never';
    const providerOpt = opts.provider?.trim() || job?.provider || undefined;
    const modelOpt = opts.model?.trim() || job?.model || undefined;

    const jobIdForPatch =
      job?.id ?? `dsh_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const patchDir = path.join(this.store.dataDir, 'patches');
    const { patchPath, effectiveProvider, effectiveModel } = this.configReader.writeRunPatchFile(
      patchDir,
      jobIdForPatch,
      { provider: providerOpt, model: modelOpt },
    );

    if (!job) {
      const now = Date.now();
      job = {
        id: jobIdForPatch,
        agentId: 'dsh',
        title: this.deriveTitle(prompt),
        prompt,
        prompts: [prompt],
        cwd,
        permissionMode,
        approvalPolicy,
        provider: effectiveProvider,
        model: effectiveModel,
        reasoningEffort: opts.reasoningEffort?.trim() || null,
        ephemeral: false,
        worktree: false,
        addDirs: [],
        status: 'running',
        sessionId,
        pid: null,
        complexity: null,
        routingReason: null,
        batchId: null,
        batchTitle: null,
        handoffFromJobId: null,
        hostManaged: false,
        createdAt: now,
        startedAt: now,
        completedAt: null,
        exitCode: null,
        errorMessage: null,
        lastAgentMessage: null,
        usage: createEmptyUsage(),
        turns: [],
        commands: [],
        toolCalls: [],
        fileChanges: [],
        timeline: [],
        stderrTail: [],
        contextPressure: null,
        perfStats: null,
      };
      this.store.addJob(job);
    } else {
      job.prompts.push(prompt);
      job.status = 'running';
      job.completedAt = null;
      job.exitCode = null;
      job.errorMessage = null;
      job.permissionMode = permissionMode;
      job.approvalPolicy = approvalPolicy;
      job.provider = effectiveProvider;
      job.model = effectiveModel;
    }

    job.timeline.push({
      id: this.nextEventId(),
      kind: 'status',
      timestamp: Date.now(),
      title: `Resumed session ${sessionId.slice(0, 14)}…`,
      detail: prompt.length > 260 ? `${prompt.slice(0, 260)}…` : prompt,
      status: 'running',
    });
    this.store.touch(job);

    const cliArgs = [
      '--profile',
      'headless',
      '--patch',
      patchPath,
      '--json',
      '--session-id',
      sessionId,
      '--permission-mode',
      permissionMode,
      '--approval-policy',
      approvalPolicy,
    ];
    for (const dir of job.addDirs) cliArgs.push('--add-dir', dir);
    cliArgs.push('-');

    this.launchProcess(job, cliArgs, prompt, patchPath);
    return job;
  }

  private launchProcess(
    job: SyzygyJob,
    cliArgs: string[],
    prompt: string,
    patchPath: string,
  ): void {
    const resolved = this.configReader.resolveDshBinary();
    const finalArgs = [...resolved.prefixArgs, ...cliArgs];

    const child = spawn(resolved.command, finalArgs, {
      cwd: job.cwd,
      shell: resolved.useShell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ...resolved.extraEnv,
        NO_COLOR: '1',
      },
    });

    job.pid = child.pid ?? null;
    this.store.touch(job);

    let activeTurnNum = 1;
    let activeStepNum = 1;
    let activeStepStart = Date.now();

    let resolveDone!: (j: SyzygyJob) => void;
    const done = new Promise<SyzygyJob>((resolve) => {
      resolveDone = resolve;
    });

    const runState: ActiveRun = {
      child,
      done,
      cancelled: false,
      hasFatalTurnFailure: false,
      patchPath,
    };
    this.active.set(job.id, runState);

    const telemetryPoll = setInterval(() => {
      if (job.sessionId) this.syncSessionTelemetry(job);
    }, 1000);
    telemetryPoll.unref?.();

    const cleanupPatch = () => {
      if (runState.patchPath) {
        try {
          fs.rmSync(runState.patchPath, { force: true });
        } catch {
          // Ignore
        }
        runState.patchPath = null;
      }
    };

    const rlOut = readline.createInterface({ input: child.stdout });
    rlOut.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
          const evt = JSON.parse(trimmed) as Record<string, unknown>;
          const updated = this.handleJsonEvent(job, runState, evt, {
            turnNum: activeTurnNum,
            stepNum: activeStepNum,
            stepStart: activeStepStart,
          });
          activeTurnNum = updated.turnNum;
          activeStepNum = updated.stepNum;
          activeStepStart = updated.stepStart;
          this.store.touch(job);
          return;
        } catch {
          // Fall through
        }
      }

      if (/^\[llm-[a-z0-9-]+\]/i.test(trimmed)) {
        job.stderrTail.push(trimmed);
        if (job.stderrTail.length > 80) job.stderrTail.splice(0, job.stderrTail.length - 80);
      } else {
        job.timeline.push({
          id: this.nextEventId(),
          kind: 'status',
          timestamp: Date.now(),
          title: 'stdout',
          detail: trimmed.slice(0, 2000),
        });
      }
      this.store.touch(job);
    });

    const rlErr = readline.createInterface({ input: child.stderr });
    rlErr.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      job.stderrTail.push(trimmed);
      if (job.stderrTail.length > 80) job.stderrTail.splice(0, job.stderrTail.length - 80);
      this.store.touch(job);
    });

    child.on('error', (err) => {
      clearInterval(telemetryPoll);
      cleanupPatch();
      job.status = 'failed';
      job.errorMessage = `Failed to spawn DeepSeek Harness (${resolved.displayPath}): ${err.message}`;
      job.completedAt = Date.now();
      job.timeline.push({
        id: this.nextEventId(),
        kind: 'error',
        timestamp: Date.now(),
        title: 'Spawn error',
        detail: job.errorMessage,
      });
      this.active.delete(job.id);
      this.store.touch(job);
      resolveDone(job);
    });

    child.on('close', (code) => {
      clearInterval(telemetryPoll);
      cleanupPatch();
      if (job.sessionId) this.syncSessionTelemetry(job);
      const now = Date.now();
      job.exitCode = code;
      job.completedAt = now;

      for (const cmd of job.commands) {
        if (cmd.status === 'in_progress') {
          cmd.status = runState.cancelled ? 'declined' : code === 0 ? 'completed' : 'failed';
          cmd.completedAt = now;
          cmd.durationMs = Math.max(0, now - cmd.startedAt);
        }
      }
      for (const tc of job.toolCalls) {
        if (tc.status === 'in_progress') {
          tc.status = runState.cancelled || code !== 0 ? 'error' : 'completed';
          tc.completedAt = now;
          tc.durationMs = Math.max(0, now - tc.startedAt);
        }
      }

      if (runState.cancelled) {
        job.status = 'cancelled';
        job.timeline.push({
          id: this.nextEventId(),
          kind: 'status',
          timestamp: now,
          title: 'Job cancelled by user',
          status: 'cancelled',
        });
      } else if (code === 0 && !runState.hasFatalTurnFailure) {
        job.status = 'completed';
        job.errorMessage = null;
        job.timeline.push({
          id: this.nextEventId(),
          kind: 'status',
          timestamp: now,
          title: 'DeepSeek Harness run completed',
          detail:
            job.usage.inputTokens > 0
              ? `Input ${job.usage.inputTokens.toLocaleString()} · Cached ${job.usage.cachedInputTokens.toLocaleString()} (${job.usage.cacheHitRate ?? 0}%) · Output ${job.usage.outputTokens.toLocaleString()}`
              : 'Completed with exit code 0',
          status: 'completed',
        });
      } else {
        job.status = 'failed';
        if (!job.errorMessage) {
          const stderrMsg = job.stderrTail.slice(-6).join('\n');
          job.errorMessage = stderrMsg || `DeepSeek Harness exited with code ${code ?? 'unknown'}`;
        }
        job.timeline.push({
          id: this.nextEventId(),
          kind: 'error',
          timestamp: now,
          title: `DSH exited with code ${code ?? 'unknown'}`,
          detail: job.errorMessage,
          status: 'failed',
        });
      }

      this.active.delete(job.id);
      this.store.touch(job);
      this.store.saveSync();
      resolveDone(job);
    });

    try {
      child.stdin.write(prompt, 'utf8');
      child.stdin.end();
    } catch {
      // Handled via error/close
    }
  }

  private handleJsonEvent(
    job: SyzygyJob,
    runState: ActiveRun,
    evt: Record<string, unknown>,
    cursor: { turnNum: number; stepNum: number; stepStart: number },
  ): { turnNum: number; stepNum: number; stepStart: number } {
    const now = Date.now();
    const type = String(evt.type ?? '');

    if (type === 'session') {
      const sid = typeof evt.sessionId === 'string' ? evt.sessionId.trim() : '';
      if (sid) {
        job.sessionId = sid;
        job.timeline.push({
          id: this.nextEventId(),
          kind: 'status',
          timestamp: now,
          title: `Session attached (${sid.slice(0, 14)}…)`,
          detail: sid,
          status: 'running',
        });
      }
      return cursor;
    }

    if (type === 'status') {
      const phase = String(evt.phase ?? '');
      if (phase === 'turn_start') {
        const turnNum = typeof evt.turn === 'number' ? evt.turn : cursor.turnNum;
        return { ...cursor, turnNum, stepStart: now };
      }
      if (phase === 'step_start') {
        const turnNum = typeof evt.turn === 'number' ? evt.turn : cursor.turnNum;
        const stepNum = typeof evt.step === 'number' ? evt.step : cursor.stepNum;
        return { turnNum, stepNum, stepStart: now };
      }
      if (phase === 'step_end') {
        const turnNum = typeof evt.turn === 'number' ? evt.turn : cursor.turnNum;
        const stepNum = typeof evt.step === 'number' ? evt.step : cursor.stepNum;
        const rawUsage = evt.usage as Record<string, unknown> | undefined;
        if (rawUsage && typeof rawUsage === 'object') {
          const stepUsage = computeDshUsageTotals({
            uncachedInputTokens: Number(rawUsage.inputTokens ?? 0),
            cachedInputTokens: Number(rawUsage.cacheReadTokens ?? 0),
            cacheWriteInputTokens: Number(rawUsage.cacheWriteTokens ?? 0),
            outputTokens: Number(rawUsage.outputTokens ?? 0),
            reasoningOutputTokens: Number(rawUsage.reasoningTokens ?? 0),
          });

          const turnRecord: TurnUsage = {
            ...stepUsage,
            turnNumber: turnNum,
            stepNumber: stepNum,
            startedAt: cursor.stepStart,
            completedAt: now,
            durationMs: Math.max(0, now - cursor.stepStart),
          };
          job.turns.push(turnRecord);
          job.usage = sumUsageTotals(job.turns);

          job.timeline.push({
            id: this.nextEventId(),
            kind: 'turn_usage',
            timestamp: now,
            title: `Turn ${turnNum} · Step #${stepNum} usage`,
            detail: `In: ${stepUsage.inputTokens.toLocaleString()} | Cached: ${stepUsage.cachedInputTokens.toLocaleString()} (${stepUsage.cacheHitRate ?? 0}%) | Out: ${stepUsage.outputTokens.toLocaleString()}`,
            usage: stepUsage,
          });
        }
        if (job.sessionId) this.syncSessionTelemetry(job);
        return { turnNum, stepNum: stepNum + 1, stepStart: now };
      }
      if (phase === 'turn_end') {
        const reason = evt.reason as Record<string, unknown> | undefined;
        if (reason && reason.kind === 'error') {
          const errObj = (reason.error ?? {}) as Record<string, unknown>;
          const code = errObj.code ? String(errObj.code) : 'ERROR';
          const msg = errObj.message ? String(errObj.message) : JSON.stringify(reason);
          runState.hasFatalTurnFailure = true;
          job.errorMessage = `${code}: ${msg}`;
          job.status = 'failed';
          job.timeline.push({
            id: this.nextEventId(),
            kind: 'error',
            timestamp: now,
            title: `Turn failed (${code})`,
            detail: msg,
            status: 'failed',
          });
        }
        return cursor;
      }
      return cursor;
    }

    if (type === 'thinking') {
      const text = String(evt.text ?? '').trim();
      if (text) {
        job.timeline.push({
          id: this.nextEventId(),
          kind: 'reasoning',
          timestamp: now,
          title: 'DeepSeek Thinking',
          detail: text,
        });
      }
      return cursor;
    }

    if (type === 'text') {
      const text = String(evt.text ?? '').trim();
      if (text) {
        job.lastAgentMessage = text;
        job.timeline.push({
          id: this.nextEventId(),
          kind: 'agent_message',
          timestamp: now,
          title: 'DeepSeek Harness',
          detail: text,
          status: 'completed',
        });
      }
      return cursor;
    }

    if (type === 'tool_call') {
      const callId = String(evt.callId ?? this.nextEventId());
      const tool = String(evt.tool ?? 'tool');
      const input = evt.input;
      const summary = summarizeToolInput(tool, input);

      const tc: ToolCallRecord = {
        id: callId,
        tool,
        inputSummary: summary,
        status: 'in_progress',
        outputPreview: '',
        startedAt: now,
        completedAt: null,
        durationMs: null,
      };
      job.toolCalls.push(tc);

      if (SHELL_TOOLS.has(tool)) {
        const commandText = extractCommandText(tool, input);
        const rec: CommandRecord = {
          id: callId,
          tool,
          command: commandText,
          status: 'in_progress',
          exitCode: null,
          output: '',
          outputTruncated: false,
          startedAt: now,
          completedAt: null,
          durationMs: null,
        };
        job.commands.push(rec);
        job.timeline.push({
          id: `cmd_${callId}`,
          kind: 'command',
          timestamp: now,
          title: commandText,
          status: 'in_progress',
          commandId: callId,
        });
      } else if (FILE_MUTATION_TOOLS.has(tool)) {
        const changes = extractFileChangesFromInput(tool, input, job.cwd);
        for (let idx = 0; idx < changes.length; idx += 1) {
          const ch = changes[idx];
          const fcId = `${callId}_${idx}`;
          if (!job.fileChanges.some((f) => f.id === fcId)) {
            job.fileChanges.push({ id: fcId, path: ch.path, kind: ch.kind, timestamp: now });
          }
          job.timeline.push({
            id: `fc_${fcId}`,
            kind: 'file_change',
            timestamp: now,
            title: `${ch.kind.toUpperCase()} ${path.basename(ch.path)}`,
            detail: ch.path,
            filePath: ch.path,
            status: 'in_progress',
          });
        }
        if (changes.length === 0) {
          job.timeline.push({
            id: `tool_${callId}`,
            kind: 'tool_call',
            timestamp: now,
            title: `Tool: ${tool}`,
            detail: summary || undefined,
            status: 'in_progress',
          });
        }
      } else {
        job.timeline.push({
          id: `tool_${callId}`,
          kind: 'tool_call',
          timestamp: now,
          title: `Tool: ${tool}`,
          detail: summary || undefined,
          status: 'in_progress',
        });
      }
      return cursor;
    }

    if (type === 'tool_result') {
      const callId = String(evt.callId ?? '');
      const rawStatus = String(evt.status ?? 'completed');
      const isError = rawStatus === 'error' || Boolean(evt.error);
      const resultStr = String(evt.result ?? '');
      const preview = resultStr.trim();
      const shortPreview = preview.length > 600 ? `${preview.slice(0, 600)}…` : preview;

      const tc = job.toolCalls.find((t) => t.id === callId);
      if (tc) {
        tc.status = isError ? 'error' : 'completed';
        tc.outputPreview = shortPreview;
        tc.completedAt = now;
        tc.durationMs = Math.max(0, now - tc.startedAt);
      }

      const cmd = job.commands.find((c) => c.id === callId);
      if (cmd) {
        const exitCode = parseExitCodeFromResult(resultStr, isError);
        cmd.status = isError || (exitCode !== null && exitCode !== 0) ? 'failed' : 'completed';
        cmd.exitCode = exitCode;
        cmd.output = resultStr;
        cmd.completedAt = now;
        cmd.durationMs = Math.max(0, now - cmd.startedAt);

        const tl = job.timeline.find((e) => e.commandId === callId);
        if (tl) {
          tl.status = cmd.status;
          tl.exitCode = cmd.exitCode;
          if (shortPreview) tl.detail = shortPreview;
        }
      } else {
        const tl = job.timeline.find((e) => e.id === `tool_${callId}` || e.id === `fc_${callId}_0`);
        if (tl) {
          tl.status = isError ? 'failed' : 'completed';
          if (shortPreview && tl.kind === 'tool_call') {
            tl.detail = tl.detail
              ? `${tl.detail}\n→ ${shortPreview.slice(0, 320)}`
              : shortPreview.slice(0, 320);
          }
        }
      }
      return cursor;
    }

    if (type === 'final') {
      const text = typeof evt.text === 'string' ? evt.text.trim() : '';
      if (text) job.lastAgentMessage = text;
      const reason = evt.reason as Record<string, unknown> | null | undefined;
      if (reason && reason.kind === 'error') {
        const errObj = (reason.error ?? {}) as Record<string, unknown>;
        const code = errObj.code ? String(errObj.code) : 'ERROR';
        const msg = errObj.message ? String(errObj.message) : JSON.stringify(reason);
        runState.hasFatalTurnFailure = true;
        job.errorMessage = `${code}: ${msg}`;
      }
      return cursor;
    }

    if (type === 'error') {
      const msg = String(evt.message ?? JSON.stringify(evt));
      runState.hasFatalTurnFailure = true;
      job.errorMessage = msg;
      job.timeline.push({
        id: this.nextEventId(),
        kind: 'error',
        timestamp: now,
        title: 'DSH Error',
        detail: msg,
        status: 'failed',
      });
      return cursor;
    }

    return cursor;
  }

  async waitForJob(jobId: string, timeoutMs = 300_000): Promise<{ job: SyzygyJob; timedOut: boolean }> {
    const job = this.store.getJob(jobId);
    if (!job) throw new Error(`Job not found: ${jobId}`);
    const run = this.active.get(jobId);
    if (!run) return { job, timedOut: false };

    let timer: NodeJS.Timeout | null = null;
    try {
      return await Promise.race([
        run.done.then((finished) => ({ job: finished, timedOut: false })),
        new Promise<{ job: SyzygyJob; timedOut: boolean }>((resolve) => {
          timer = setTimeout(() => {
            resolve({ job: this.store.getJob(jobId) ?? job, timedOut: true });
          }, Math.max(1000, timeoutMs));
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  cancel(jobId: string): { cancelled: boolean; reason?: string } {
    const run = this.active.get(jobId);
    if (!run) {
      const job = this.store.getJob(jobId);
      if (!job) return { cancelled: false, reason: 'Job not found.' };
      return { cancelled: false, reason: `Job is already ${job.status}.` };
    }

    run.cancelled = true;
    const pid = run.child.pid;
    try {
      if (process.platform === 'win32' && pid) {
        const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
        killer.unref();
      } else {
        run.child.kill('SIGTERM');
      }
    } catch {
      try {
        run.child.kill('SIGKILL');
      } catch {
        // Ignore
      }
    }
    return { cancelled: true };
  }

  private deriveTitle(prompt: string): string {
    const firstLine = prompt.split(/\r?\n/).find((l) => l.trim().length > 0) ?? prompt;
    const cleaned = firstLine.replace(/\s+/g, ' ').trim();
    return cleaned.length > 72 ? `${cleaned.slice(0, 72)}…` : cleaned;
  }
}
