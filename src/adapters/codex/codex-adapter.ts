import { ChildProcessWithoutNullStreams, execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { JobStore } from '../../store.js';
import {
  AgentHealthSnapshot,
  CodexQuotaState,
  CommandRecord,
  computeCodexUsageTotals,
  createEmptyUsage,
  DispatchOptions,
  LocalAgentSession,
  PermissionMode,
  ResumeOptions,
  sumUsageTotals,
  SyzygyJob,
  TimelineEvent,
  TurnUsage,
  UsageGuardSettings,
  UsageLimitCheckResult,
} from '../../types.js';
import type { AgentAdapter } from '../base.js';
import { detectBinaryOnDisk } from '../cli-detect.js';
import { CodexConfigReader } from './codex-config.js';
import { CodexQuotaReader, getEffectiveWindowUsedPercent } from './codex-quota.js';
import { HiddenThreadsManager } from './hidden-threads.js';
import { RolloutTracker } from './rollout-tracker.js';

interface ActiveRun {
  child: ChildProcessWithoutNullStreams;
  done: Promise<SyzygyJob>;
  cancelled: boolean;
  hasFatalTurnFailure: boolean;
  transientErrorActive: boolean;
}

interface ResolvedBinary {
  command: string;
  useShell: boolean;
  displayPath: string;
}

export class CodexAdapter implements AgentAdapter {
  readonly id = 'codex' as const;
  readonly displayName = 'Codex';
  readonly kind = 'cli' as const;

  private readonly active = new Map<string, ActiveRun>();
  private readonly rolloutTracker = new RolloutTracker();
  private readonly configReader = new CodexConfigReader();
  private readonly quotaReader = new CodexQuotaReader();
  private readonly hiddenThreads = new HiddenThreadsManager();
  private cachedBinary: ResolvedBinary | null = null;
  private binaryOverride: string | null = null;
  private cachedDetect: { ts: number; installed: boolean; displayPath: string | null } | null = null;
  private eventSeq = 0;

  constructor(private readonly store: JobStore) {}

  setBinaryOverride(binaryPath: string | null): void {
    const next = binaryPath?.trim() || null;
    if (next !== this.binaryOverride) {
      this.binaryOverride = next;
      this.cachedBinary = null;
      this.cachedDetect = null;
    }
  }

  backfillExistingJobs(): void {
    let anyUpdated = false;
    for (const job of this.store.listRawJobs()) {
      if (job.agentId !== 'codex' || !job.sessionId) continue;
      if (job.usage.inputTokens === 0 || job.turns.length === 0) {
        if (this.rolloutTracker.syncJob(job)) {
          anyUpdated = true;
        }
      }
    }
    if (anyUpdated) this.store.saveSync();
  }

  syncActiveJobs(): void {
    for (const jobId of this.active.keys()) {
      const job = this.store.getJob(jobId);
      if (job && this.rolloutTracker.syncJob(job)) {
        this.store.touch(job);
      }
    }
  }

  getActiveSessionIds(): Set<string> {
    const ids = new Set<string>();
    for (const jobId of this.active.keys()) {
      const job = this.store.getJob(jobId);
      if (job?.sessionId) ids.add(job.sessionId);
    }
    return ids;
  }

  private nextEventId(): string {
    this.eventSeq += 1;
    return `cx_${Date.now().toString(36)}_${this.eventSeq}`;
  }

  resolveCodexBinary(): ResolvedBinary {
    if (this.binaryOverride && fs.existsSync(this.binaryOverride)) {
      const useShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(this.binaryOverride);
      this.cachedBinary = {
        command: this.binaryOverride,
        useShell,
        displayPath: this.binaryOverride,
      };
      return this.cachedBinary;
    }

    if (this.cachedBinary && (this.cachedBinary.useShell || fs.existsSync(this.cachedBinary.command))) {
      return this.cachedBinary;
    }

    const envBin = process.env.CODEX_BIN?.trim();
    if (envBin && fs.existsSync(envBin)) {
      this.cachedBinary = { command: envBin, useShell: false, displayPath: envBin };
      return this.cachedBinary;
    }

    if (process.platform === 'win32') {
      for (const psExe of ['pwsh.exe', 'powershell.exe']) {
        try {
          const out = execFileSync(
            psExe,
            [
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              "$p = Get-AppxPackage OpenAI.Codex | Select-Object -First 1 -ExpandProperty InstallLocation; if ($p) { Join-Path $p 'app\\resources\\codex.exe' }",
            ],
            { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] },
          ).trim();
          if (out && fs.existsSync(out)) {
            this.cachedBinary = { command: out, useShell: false, displayPath: out };
            return this.cachedBinary;
          }
        } catch {
          // Try next
        }
      }

      const appData = process.env.APPDATA;
      if (appData) {
        const npmCmd = path.join(appData, 'npm', 'codex.cmd');
        if (fs.existsSync(npmCmd)) {
          this.cachedBinary = { command: npmCmd, useShell: true, displayPath: npmCmd };
          return this.cachedBinary;
        }
      }
      this.cachedBinary = { command: 'codex', useShell: true, displayPath: 'codex' };
      return this.cachedBinary;
    }

    this.cachedBinary = { command: 'codex', useShell: false, displayPath: 'codex' };
    return this.cachedBinary;
  }

  readQuota(force = false): CodexQuotaState | null {
    return this.quotaReader.readQuota(this.rolloutTracker.getLatestQuota(), force);
  }

  checkUsageLimit(guard: UsageGuardSettings, forceRefresh = false): UsageLimitCheckResult {
    const quota = this.readQuota(forceRefresh);
    const now = Date.now();
    const pUsed = getEffectiveWindowUsedPercent(quota?.primary ?? null, now);
    const sUsed = getEffectiveWindowUsedPercent(quota?.secondary ?? null, now);
    const summaryParts: string[] = [];
    if (pUsed !== null) summaryParts.push(`5h: ${pUsed}%`);
    if (sUsed !== null) summaryParts.push(`7d: ${sUsed}%`);
    const metricsSummary = summaryParts.length > 0 ? summaryParts.join(' · ') : '暂无本地配额采样';

    if (!guard.enabled || !guard.codex.enabled) {
      return {
        agentId: this.id,
        allowed: true,
        enforced: false,
        action: 'allow',
        violations: [],
        summary: `未启用限额 (${metricsSummary})`,
      };
    }

    const violations: string[] = [];
    if (
      guard.codex.maxPrimaryPercent !== null &&
      pUsed !== null &&
      pUsed >= guard.codex.maxPrimaryPercent
    ) {
      violations.push(`Codex 主窗口用量 ${pUsed}% 已达上限 ${guard.codex.maxPrimaryPercent}%`);
    }
    if (
      guard.codex.maxSecondaryPercent !== null &&
      sUsed !== null &&
      sUsed >= guard.codex.maxSecondaryPercent
    ) {
      violations.push(`Codex 周窗口用量 ${sUsed}% 已达上限 ${guard.codex.maxSecondaryPercent}%`);
    }

    if (violations.length === 0) {
      return {
        agentId: this.id,
        allowed: true,
        enforced: true,
        action: 'allow',
        violations: [],
        summary: `配额正常 (${metricsSummary})`,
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

  detectInstalled(forceRefresh = false): { installed: boolean; displayPath: string | null } {
    const now = Date.now();
    if (!forceRefresh && this.cachedDetect && now - this.cachedDetect.ts < 60_000) {
      return { installed: this.cachedDetect.installed, displayPath: this.cachedDetect.displayPath };
    }
    const quick = detectBinaryOnDisk({
      candidates: ['codex'],
      envVar: 'CODEX_BIN',
      customOverride: this.binaryOverride,
    });
    if (quick.installed) {
      this.cachedDetect = { ts: now, installed: true, displayPath: quick.displayPath };
      return { installed: true, displayPath: quick.displayPath };
    }
    if (this.cachedBinary && this.cachedBinary.displayPath !== 'codex' && fs.existsSync(this.cachedBinary.command)) {
      this.cachedDetect = { ts: now, installed: true, displayPath: this.cachedBinary.displayPath };
      return { installed: true, displayPath: this.cachedBinary.displayPath };
    }
    // Fast non-blocking check for OpenAI.Codex Windows Store app or existing ~/.codex installation
    if (process.platform === 'win32') {
      const localAppData = process.env.LOCALAPPDATA;
      if (localAppData) {
        const pkgRoot = path.join(localAppData, 'Packages');
        try {
          if (fs.existsSync(pkgRoot)) {
            const hasCodexPkg = fs
              .readdirSync(pkgRoot)
              .some((d) => d.toLowerCase().startsWith('openai.codex_'));
            if (hasCodexPkg) {
              this.cachedDetect = { ts: now, installed: true, displayPath: 'OpenAI.Codex (AppX)' };
              return { installed: true, displayPath: 'OpenAI.Codex (AppX)' };
            }
          }
        } catch {
          // ignore
        }
      }
    }
    this.cachedDetect = { ts: now, installed: false, displayPath: null };
    return { installed: false, displayPath: null };
  }

  getHealthSnapshot(
    guard: UsageGuardSettings,
    forceRefresh = false,
    registered = true,
  ): AgentHealthSnapshot {
    const models = this.configReader.readModelsState();
    const quota = this.readQuota(forceRefresh);
    const det = this.detectInstalled(forceRefresh);
    const installed = det.installed;
    return {
      id: this.id,
      displayName: this.displayName,
      shortName: 'Codex',
      vendor: 'OpenAI',
      kind: 'cli',
      registered,
      installed,
      available: registered && installed,
      binaryPath: det.displayPath,
      binaryOverride: this.binaryOverride,
      cliCommandHint: 'codex exec --json',
      version: quota?.planType ?? null,
      modelCount: models.models.length,
      defaultModelLabel: models.defaultModel ?? 'Codex default',
      hiddenSessionCount: this.hiddenThreads.getHiddenCount(forceRefresh),
      runningJobs: 0,
      completedJobs: 0,
      activeInRouting: false,
      limitMode: 'codex-quota',
      limitStatus: this.checkUsageLimit(guard, forceRefresh),
      codexModels: models,
      codexQuota: quota,
    };
  }

  listLocalSessions(): LocalAgentSession[] {
    return this.hiddenThreads.listHiddenSessions(
      this.getActiveSessionIds(),
      this.store.getSessionJobMap('codex'),
    );
  }

  deleteLocalSessions(sessionIds: string[]): {
    deletedIds: string[];
    skippedRunning: string[];
    errors: string[];
  } {
    const res = this.hiddenThreads.deleteHiddenThreads(sessionIds, this.getActiveSessionIds());
    if (res.deletedIds.length > 0) {
      this.store.detachSessionIds('codex', res.deletedIds);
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
    const ephemeral = Boolean(opts.ephemeral);
    const worktree = Boolean(opts.worktree);
    const model = opts.model?.trim() || null;
    const reasoningEffort = opts.reasoningEffort?.trim() || null;

    const now = Date.now();
    const id = `cx_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const title = opts.title?.trim() || this.deriveTitle(prompt);

    const job: SyzygyJob = {
      id,
      agentId: 'codex',
      title,
      prompt,
      prompts: [prompt],
      cwd,
      permissionMode,
      approvalPolicy: 'never',
      provider: 'openai',
      model,
      reasoningEffort,
      ephemeral,
      worktree,
      addDirs: [],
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
          title: 'Dispatched Codex task',
          detail: `cwd=${cwd} · sandbox=${permissionMode}${model ? ` · model=${model}` : ''}${worktree ? ' · worktree' : ''}`,
          status: 'running',
        },
      ],
      stderrTail: [],
      contextPressure: null,
      perfStats: null,
    };

    this.store.addJob(job);

    const args = ['exec', '-C', cwd, '-s', permissionMode, '--skip-git-repo-check', '--json'];
    if (model) args.push('-m', model);
    if (reasoningEffort) args.push('-c', `model_reasoning_effort="${reasoningEffort}"`);
    if (ephemeral) args.push('--ephemeral');
    if (worktree) args.push('--worktree');
    args.push('-');

    this.launchProcess(job, args, prompt);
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
      job = this.store.findJobBySessionId('codex', opts.sessionId);
    }

    const threadId = opts.sessionId?.trim() || job?.sessionId || null;
    if (!threadId) {
      throw new Error('Cannot resume Codex job: no session/threadId found.');
    }

    if (job && this.active.has(job.id)) {
      throw new Error(`Job ${job.id} is still running. Wait or cancel before resuming.`);
    }

    const cwd = (opts.cwd?.trim() || job?.cwd || this.store.getDefaultWorkspace()).trim();
    const permissionMode: PermissionMode = opts.permissionMode ?? job?.permissionMode ?? 'read-only';
    const model = opts.model?.trim() || job?.model || null;
    const reasoningEffort = opts.reasoningEffort?.trim() || job?.reasoningEffort || null;

    if (!job) {
      const now = Date.now();
      job = {
        id: `cx_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        agentId: 'codex',
        title: this.deriveTitle(prompt),
        prompt,
        prompts: [prompt],
        cwd,
        permissionMode,
        approvalPolicy: 'never',
        provider: 'openai',
        model,
        reasoningEffort,
        ephemeral: false,
        worktree: false,
        addDirs: [],
        status: 'running',
        sessionId: threadId,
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
      if (model) job.model = model;
      if (reasoningEffort) job.reasoningEffort = reasoningEffort;
    }

    job.timeline.push({
      id: this.nextEventId(),
      kind: 'status',
      timestamp: Date.now(),
      title: `Resumed thread ${threadId.slice(0, 8)}…`,
      detail: prompt.length > 260 ? `${prompt.slice(0, 260)}…` : prompt,
      status: 'running',
    });
    this.store.touch(job);

    const args = ['exec', 'resume', threadId, '--skip-git-repo-check', '--json'];
    if (model) args.push('-m', model);
    if (reasoningEffort) args.push('-c', `model_reasoning_effort="${reasoningEffort}"`);
    args.push('-');

    this.launchProcess(job, args, prompt);
    return job;
  }

  private launchProcess(job: SyzygyJob, args: string[], prompt: string): void {
    const resolved = this.resolveCodexBinary();

    const child = spawn(resolved.command, args, {
      cwd: job.cwd,
      shell: resolved.useShell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        NO_COLOR: '1',
      },
    });

    job.pid = child.pid ?? null;
    this.store.touch(job);

    let activeTurnStart = Date.now();
    let resolveDone!: (j: SyzygyJob) => void;
    const done = new Promise<SyzygyJob>((resolve) => {
      resolveDone = resolve;
    });

    const runState: ActiveRun = {
      child,
      done,
      cancelled: false,
      hasFatalTurnFailure: false,
      transientErrorActive: false,
    };
    this.active.set(job.id, runState);

    const rolloutPoll = setInterval(() => {
      if (job.sessionId && this.rolloutTracker.syncJob(job)) {
        this.recoverIfNeeded(job, runState, Date.now());
        this.store.touch(job);
      }
    }, 700);
    rolloutPoll.unref?.();

    const rlOut = readline.createInterface({ input: child.stdout });
    rlOut.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const evt = JSON.parse(trimmed) as Record<string, unknown>;
        activeTurnStart = this.handleJsonEvent(job, runState, evt, activeTurnStart);
      } catch {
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
      if (job.stderrTail.length > 80) {
        job.stderrTail.splice(0, job.stderrTail.length - 80);
      }
      this.store.touch(job);
    });

    child.on('error', (err) => {
      clearInterval(rolloutPoll);
      this.rolloutTracker.syncJob(job);
      job.status = 'failed';
      job.errorMessage = `Failed to spawn Codex (${resolved.displayPath}): ${err.message}`;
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
      clearInterval(rolloutPoll);
      this.rolloutTracker.syncJob(job);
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
          title: 'Codex run completed',
          detail:
            job.usage.inputTokens > 0
              ? `Input ${job.usage.inputTokens.toLocaleString()} · Cached ${job.usage.cachedInputTokens.toLocaleString()} (${job.usage.cacheHitRate ?? 0}%) · Output ${job.usage.outputTokens.toLocaleString()}`
              : 'Completed with exit code 0',
          status: 'completed',
        });
      } else {
        job.status = 'failed';
        if (!job.errorMessage) {
          const stderrMsg = job.stderrTail.slice(-5).join('\n');
          job.errorMessage = stderrMsg || `Codex exited with code ${code ?? 'unknown'}`;
        }
        job.timeline.push({
          id: this.nextEventId(),
          kind: 'error',
          timestamp: now,
          title: `Codex exited with code ${code ?? 'unknown'}`,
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

  private recoverIfNeeded(job: SyzygyJob, runState: ActiveRun, now: number): void {
    if (runState.cancelled) return;
    const needsRecovery =
      runState.transientErrorActive ||
      runState.hasFatalTurnFailure ||
      job.status === 'failed' ||
      Boolean(job.errorMessage);
    if (!needsRecovery) return;

    runState.transientErrorActive = false;
    runState.hasFatalTurnFailure = false;
    job.status = 'running';
    job.errorMessage = null;
    job.timeline.push({
      id: this.nextEventId(),
      kind: 'status',
      timestamp: now,
      title: 'Connection recovered · running',
      status: 'running',
    });
  }

  private handleJsonEvent(
    job: SyzygyJob,
    runState: ActiveRun,
    evt: Record<string, unknown>,
    activeTurnStart: number,
  ): number {
    const now = Date.now();
    const type = String(evt.type ?? '');

    if (type === 'thread.started') {
      const tid = typeof evt.thread_id === 'string' ? evt.thread_id : null;
      if (tid) {
        job.sessionId = tid;
        this.rolloutTracker.syncJob(job);
        job.timeline.push({
          id: this.nextEventId(),
          kind: 'status',
          timestamp: now,
          title: `Thread started (${tid.slice(0, 8)}…)`,
          detail: tid,
        });
      }
      return activeTurnStart;
    }

    if (type === 'turn.started') {
      this.recoverIfNeeded(job, runState, now);
      return now;
    }

    if (type === 'turn.completed') {
      this.recoverIfNeeded(job, runState, now);
      this.rolloutTracker.syncJob(job);
      if (this.rolloutTracker.hasTrackedSteps(job.sessionId)) {
        return now;
      }

      const rawUsage = (evt.usage ?? {}) as Record<string, unknown>;
      const turnUsage = computeCodexUsageTotals({
        inputTokens: Number(rawUsage.input_tokens ?? 0),
        cachedInputTokens: Number(rawUsage.cached_input_tokens ?? 0),
        cacheWriteInputTokens: Number(rawUsage.cache_write_input_tokens ?? 0),
        outputTokens: Number(rawUsage.output_tokens ?? 0),
        reasoningOutputTokens: Number(rawUsage.reasoning_output_tokens ?? 0),
      });

      const turnRecord: TurnUsage = {
        ...turnUsage,
        turnNumber: job.turns.length + 1,
        startedAt: activeTurnStart,
        completedAt: now,
        durationMs: Math.max(0, now - activeTurnStart),
      };
      job.turns.push(turnRecord);
      job.usage = sumUsageTotals(job.turns);

      job.timeline.push({
        id: this.nextEventId(),
        kind: 'turn_usage',
        timestamp: now,
        title: `Turn #${turnRecord.turnNumber} usage`,
        detail: `In: ${turnUsage.inputTokens.toLocaleString()} | Cached: ${turnUsage.cachedInputTokens.toLocaleString()} (${turnUsage.cacheHitRate ?? 0}%) | Out: ${turnUsage.outputTokens.toLocaleString()}`,
        usage: turnUsage,
      });
      return now;
    }

    if (type === 'turn.failed') {
      const errObj = (evt.error ?? evt) as Record<string, unknown>;
      const msg = String(errObj.message ?? JSON.stringify(errObj));
      runState.hasFatalTurnFailure = true;
      job.errorMessage = msg;
      job.status = 'failed';
      job.timeline.push({
        id: this.nextEventId(),
        kind: 'error',
        timestamp: now,
        title: 'Turn failed',
        detail: msg,
        status: 'failed',
      });
      return activeTurnStart;
    }

    if (type === 'error') {
      const errObj = (evt.error ?? evt) as Record<string, unknown>;
      const msg = String(errObj.message ?? JSON.stringify(errObj));
      const isReconnect =
        /reconnecting|waiting for network|stream disconnected|connection (?:failed|reset|closed)|retrying/i.test(
          msg,
        );
      runState.transientErrorActive = true;
      job.errorMessage = msg;
      job.timeline.push({
        id: this.nextEventId(),
        kind: isReconnect ? 'warning' : 'error',
        timestamp: now,
        title: isReconnect ? 'Reconnecting…' : 'Stream notice',
        detail: msg,
        status: isReconnect ? 'running' : 'warning',
      });
      return activeTurnStart;
    }

    if (type === 'item.started' || type === 'item.updated' || type === 'item.completed') {
      const item = (evt.item ?? {}) as Record<string, unknown>;
      const itemType = String(item.type ?? '');
      if (itemType && itemType !== 'error') {
        this.recoverIfNeeded(job, runState, now);
      }
      this.handleItemEvent(job, type, item, now);
      if (type === 'item.completed' && job.sessionId) {
        this.rolloutTracker.syncJob(job);
      }
    }

    return activeTurnStart;
  }

  private handleItemEvent(
    job: SyzygyJob,
    eventType: string,
    item: Record<string, unknown>,
    now: number,
  ): void {
    const itemType = String(item.type ?? '');
    const itemId = String(item.id ?? this.nextEventId());

    if (itemType === 'command_execution') {
      const commandText = String(item.command ?? '');
      const output = String(item.aggregated_output ?? '');
      const rawExit = item.exit_code;
      const exitCode = typeof rawExit === 'number' ? rawExit : null;
      const rawStatus = String(item.status ?? (eventType === 'item.completed' ? 'completed' : 'in_progress'));
      const status: CommandRecord['status'] =
        rawStatus === 'in_progress'
          ? 'in_progress'
          : rawStatus === 'declined'
            ? 'declined'
            : rawStatus === 'failed' || (exitCode !== null && exitCode !== 0)
              ? 'failed'
              : 'completed';

      let rec = job.commands.find((c) => c.id === itemId);
      if (!rec) {
        rec = {
          id: itemId,
          tool: 'shell',
          command: commandText,
          status,
          exitCode,
          output,
          outputTruncated: false,
          startedAt: now,
          completedAt: status === 'in_progress' ? null : now,
          durationMs: status === 'in_progress' ? null : 0,
        };
        job.commands.push(rec);
      } else {
        if (commandText) rec.command = commandText;
        rec.status = status;
        rec.exitCode = exitCode;
        rec.output = output;
        if (status !== 'in_progress') {
          rec.completedAt = now;
          rec.durationMs = Math.max(0, now - rec.startedAt);
        }
      }

      const existingTimeline = job.timeline.find((e) => e.commandId === itemId);
      const previewOut = output.trim();
      const summaryDetail = previewOut.length > 600 ? `${previewOut.slice(0, 600)}…` : previewOut;
      if (!existingTimeline) {
        job.timeline.push({
          id: this.nextEventId(),
          kind: 'command',
          timestamp: now,
          title: commandText || '(shell command)',
          detail: summaryDetail || undefined,
          status,
          exitCode,
          commandId: itemId,
        });
      } else {
        existingTimeline.status = status;
        existingTimeline.exitCode = exitCode;
        if (summaryDetail) existingTimeline.detail = summaryDetail;
      }
      return;
    }

    if (itemType === 'agent_message') {
      const text = String(item.text ?? '').trim();
      if (!text) return;
      if (eventType === 'item.completed') {
        job.lastAgentMessage = text;
      }
      this.upsertTimelineItem(job, `msg_${itemId}`, {
        id: `msg_${itemId}`,
        kind: 'agent_message',
        timestamp: now,
        title: 'Codex',
        detail: text,
        status: eventType === 'item.completed' ? 'completed' : 'in_progress',
      });
      return;
    }

    if (itemType === 'reasoning') {
      const text = String(item.text ?? item.summary ?? '').trim();
      if (!text) return;
      this.upsertTimelineItem(job, `rsn_${itemId}`, {
        id: `rsn_${itemId}`,
        kind: 'reasoning',
        timestamp: now,
        title: 'Reasoning',
        detail: text,
      });
      return;
    }

    if (itemType === 'file_change') {
      const changes = Array.isArray(item.changes) ? (item.changes as Array<Record<string, unknown>>) : [];
      if (changes.length > 0) {
        for (let idx = 0; idx < changes.length; idx += 1) {
          const ch = changes[idx];
          const fp = String(ch.path ?? '');
          const kind = String(ch.kind ?? 'update');
          if (!fp) continue;
          const changeId = `${itemId}_${idx}`;
          if (!job.fileChanges.some((f) => f.id === changeId)) {
            job.fileChanges.push({ id: changeId, path: fp, kind, timestamp: now });
          }
          this.upsertTimelineItem(job, `fc_${changeId}`, {
            id: `fc_${changeId}`,
            kind: 'file_change',
            timestamp: now,
            title: `${kind.toUpperCase()} ${path.basename(fp)}`,
            detail: fp,
            filePath: fp,
            status: String(item.status ?? 'completed'),
          });
        }
      } else if (typeof item.path === 'string') {
        const fp = item.path;
        if (!job.fileChanges.some((f) => f.id === itemId)) {
          job.fileChanges.push({ id: itemId, path: fp, kind: String(item.kind ?? 'update'), timestamp: now });
        }
        this.upsertTimelineItem(job, `fc_${itemId}`, {
          id: `fc_${itemId}`,
          kind: 'file_change',
          timestamp: now,
          title: `FILE ${path.basename(fp)}`,
          detail: fp,
          filePath: fp,
        });
      }
      return;
    }

    if (itemType === 'mcp_tool_call' || itemType === 'web_search') {
      const name = String(item.tool ?? item.name ?? item.query ?? itemType);
      const tcStatus =
        eventType === 'item.completed'
          ? String(item.status ?? 'completed') === 'failed'
            ? 'error'
            : 'completed'
          : 'in_progress';
      let tc = job.toolCalls.find((t) => t.id === itemId);
      if (!tc) {
        tc = {
          id: itemId,
          tool: itemType,
          inputSummary: name,
          status: tcStatus,
          outputPreview: '',
          startedAt: now,
          completedAt: tcStatus === 'in_progress' ? null : now,
          durationMs: tcStatus === 'in_progress' ? null : 0,
        };
        job.toolCalls.push(tc);
      } else {
        tc.status = tcStatus;
        if (tcStatus !== 'in_progress') {
          tc.completedAt = now;
          tc.durationMs = Math.max(0, now - tc.startedAt);
        }
      }
      this.upsertTimelineItem(job, `tool_${itemId}`, {
        id: `tool_${itemId}`,
        kind: 'tool_call',
        timestamp: now,
        title: itemType === 'web_search' ? `Web search: ${name}` : `Tool: ${name}`,
        status: tcStatus,
      });
      return;
    }

    if (itemType === 'error') {
      const message = String(item.message ?? 'Unknown error');
      const isBenignWarning = /ignoring \d+ unrecognized configuration/i.test(message);
      this.upsertTimelineItem(job, `err_${itemId}`, {
        id: `err_${itemId}`,
        kind: isBenignWarning ? 'warning' : 'error',
        timestamp: now,
        title: isBenignWarning ? 'Config notice' : 'Codex error',
        detail: message,
      });
    }
  }

  private upsertTimelineItem(job: SyzygyJob, id: string, event: TimelineEvent): void {
    const idx = job.timeline.findIndex((e) => e.id === id);
    if (idx === -1) job.timeline.push(event);
    else job.timeline[idx] = { ...job.timeline[idx], ...event };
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
    if (!run) return { cancelled: false, reason: 'Job is not currently running.' };
    run.cancelled = true;
    const pid = run.child.pid;
    try {
      run.child.kill('SIGTERM');
    } catch {
      // Fallback below
    }
    if (process.platform === 'win32' && pid) {
      try {
        execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          timeout: 4000,
        });
      } catch {
        // Already exited
      }
    }
    return { cancelled: true };
  }

  private deriveTitle(prompt: string): string {
    const firstLine = prompt.split(/\r?\n/)[0]?.trim() || 'Codex task';
    return firstLine.length > 64 ? `${firstLine.slice(0, 64)}…` : firstLine;
  }
}
