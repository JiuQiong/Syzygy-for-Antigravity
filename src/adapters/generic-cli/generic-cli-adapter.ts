import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { JobStore } from '../../store.js';
import {
  AgentBalanceSnapshot,
  AgentHealthSnapshot,
  CommandRecord,
  computeCodexUsageTotals,
  createEmptyUsage,
  DispatchOptions,
  GenericAgentUsageState,
  GenericCliAgentId,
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
import { detectBinaryOnDisk, type DetectedBinary } from '../cli-detect.js';
import { probeGenericAgentBalance } from './balance-probe.js';
import type { CliAgentProfile } from './profiles.js';

interface ActiveRun {
  child: ChildProcessWithoutNullStreams;
  done: Promise<SyzygyJob>;
  cancelled: boolean;
}

const SHELL_TOOLS = new Set(['bash', 'sh', 'pwsh', 'powershell', 'shell', 'exec', 'run_command', 'terminal']);
const FILE_TOOLS = new Set(['write', 'write_file', 'edit', 'edit_file', 'apply_patch', 'patch', 'delete_file']);

function getLocalDateKey(ts = Date.now()): { day: string; month: string } {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return { day: `${yyyy}-${mm}-${dd}`, month: `${yyyy}-${mm}` };
}

function asObj(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function pickStr(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

function pickNum(obj: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
}

export class GenericCliAdapter implements AgentAdapter {
  readonly id: GenericCliAgentId;
  readonly displayName: string;
  readonly kind = 'cli' as const;

  private readonly active = new Map<string, ActiveRun>();
  private binaryOverride: string | null = null;
  private cachedDetect: { ts: number; info: DetectedBinary } | null = null;
  private cachedBalance: AgentBalanceSnapshot | null = null;
  private balanceFetchedAt = 0;
  private balanceInFlight: Promise<void> | null = null;
  private eventSeq = 0;

  constructor(
    private readonly profile: CliAgentProfile,
    private readonly store: JobStore,
  ) {
    this.id = profile.id;
    this.displayName = profile.displayName;
  }

  setBinaryOverride(binaryPath: string | null): void {
    const next = binaryPath?.trim() || null;
    if (next !== this.binaryOverride) {
      this.binaryOverride = next;
      this.cachedDetect = null;
    }
  }

  detectBinary(forceRefresh = false): DetectedBinary {
    const now = Date.now();
    if (!forceRefresh && this.cachedDetect && now - this.cachedDetect.ts < 60_000) {
      return this.cachedDetect.info;
    }
    const info = detectBinaryOnDisk({
      candidates: this.profile.binaryCandidates,
      envVar: this.profile.envVar,
      customOverride: this.binaryOverride,
    });
    this.cachedDetect = { ts: now, info };
    return info;
  }

  private nextEventId(): string {
    this.eventSeq += 1;
    return `${this.profile.jobPrefix}_${Date.now().toString(36)}_${this.eventSeq}`;
  }

  syncActiveJobs(): void {
    // Generic CLI jobs stream telemetry directly over stdout.
  }

  async refreshUsageAsync(forceRefresh = false): Promise<void> {
    const now = Date.now();
    const minInterval = forceRefresh ? 10_000 : 60_000;
    if (now - this.balanceFetchedAt < minInterval) return;

    if (this.balanceInFlight) {
      await this.balanceInFlight;
      return;
    }

    this.balanceInFlight = (async () => {
      try {
        const res = await probeGenericAgentBalance(this.id);
        this.balanceFetchedAt = Date.now();
        if (res) {
          this.cachedBalance = res;
        }
      } catch {
        this.balanceFetchedAt = Date.now();
      } finally {
        this.balanceInFlight = null;
      }
    })();

    await this.balanceInFlight;
  }

  computeUsageState(): GenericAgentUsageState {
    const now = Date.now();
    const { day: todayDate, month: monthPrefix } = getLocalDateKey(now);
    let todayJobs = 0;
    let todayTokens = 0;
    let todayCostUsd = 0;
    let monthJobs = 0;
    let monthTokens = 0;
    let monthCostUsd = 0;

    for (const job of this.store.listRawJobs()) {
      if (job.agentId !== this.id) continue;
      const { day, month } = getLocalDateKey(job.createdAt);
      if (month === monthPrefix) {
        monthJobs += 1;
        monthTokens += job.usage.totalTokens;
        monthCostUsd += job.costUsd ?? 0;
      }
      if (day === todayDate) {
        todayJobs += 1;
        todayTokens += job.usage.totalTokens;
        todayCostUsd += job.costUsd ?? 0;
      }
    }

    return {
      todayDate,
      todayJobs,
      todayTokens,
      todayCostUsd: Number(todayCostUsd.toFixed(4)),
      monthPrefix,
      monthJobs,
      monthTokens,
      monthCostUsd: Number(monthCostUsd.toFixed(4)),
      balance: this.cachedBalance,
      updatedAt: now,
    };
  }

  checkUsageLimit(guard: UsageGuardSettings, _forceRefresh = false): UsageLimitCheckResult {
    const usage = this.computeUsageState();
    const cfg = guard.cliAgents?.[this.id];
    const bal = usage.balance;

    const parts = [
      `今日 ${usage.todayJobs} 次`,
      `${usage.todayTokens.toLocaleString('en-US')} tok`,
    ];
    if (usage.todayCostUsd > 0) {
      parts.push(`$${usage.todayCostUsd.toFixed(2)}`);
    }
    if (bal?.totalBalance) {
      parts.push(`余额 ${bal.currency ? `${bal.currency} ` : ''}${bal.totalBalance}`);
    } else if (bal?.quotaWindows?.length) {
      const w = bal.quotaWindows[0];
      parts.push(`${w.label} ${w.usedPercent}%`);
    }
    const metricsSummary = parts.join(' · ');

    if (!guard.enabled || !cfg?.enabled) {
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
    if (cfg.maxDailyJobs !== null && usage.todayJobs >= cfg.maxDailyJobs) {
      violations.push(`${this.displayName} 今日任务数 ${usage.todayJobs} 已达上限 ${cfg.maxDailyJobs}`);
    }
    if (cfg.maxDailyTokens !== null && usage.todayTokens >= cfg.maxDailyTokens) {
      violations.push(
        `${this.displayName} 今日 Token ${usage.todayTokens.toLocaleString('en-US')} 已达上限 ${cfg.maxDailyTokens.toLocaleString('en-US')}`,
      );
    }
    if (cfg.maxDailyCostUsd !== null && usage.todayCostUsd >= cfg.maxDailyCostUsd) {
      violations.push(
        `${this.displayName} 今日费用 $${usage.todayCostUsd.toFixed(2)} 已达上限 $${cfg.maxDailyCostUsd}`,
      );
    }
    if (
      cfg.minBalance !== null &&
      cfg.minBalance !== undefined &&
      bal?.numericBalance !== null &&
      bal?.numericBalance !== undefined &&
      bal.numericBalance <= cfg.minBalance
    ) {
      violations.push(
        `${this.displayName} 账户余额 ${bal.currency ? `${bal.currency} ` : ''}${bal.numericBalance.toFixed(2)} 已低于保护线 ${cfg.minBalance}`,
      );
    }

    if (violations.length === 0) {
      return {
        agentId: this.id,
        allowed: true,
        enforced: true,
        action: 'allow',
        violations: [],
        summary: `用量正常 (${metricsSummary})`,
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
    const det = this.detectBinary(forceRefresh);
    const usage = this.computeUsageState();
    return {
      id: this.id,
      displayName: this.displayName,
      shortName: this.profile.shortName,
      vendor: this.profile.vendor,
      kind: 'cli',
      registered,
      installed: det.installed,
      available: registered && det.installed,
      binaryPath: det.displayPath,
      binaryOverride: this.binaryOverride,
      cliCommandHint: this.profile.cliCommandHint,
      version: det.version,
      modelCount: this.profile.models.length,
      defaultModelLabel: this.profile.defaultModel,
      hiddenSessionCount: 0,
      runningJobs: 0,
      completedJobs: 0,
      activeInRouting: false,
      limitMode: 'cli-usage',
      limitStatus: this.checkUsageLimit(guard, forceRefresh),
      genericModels: {
        defaultModel: this.profile.defaultModel,
        models: this.profile.models,
      },
      genericUsage: usage,
    };
  }

  private deriveTitle(prompt: string): string {
    const firstLine = prompt.split(/\r?\n/).find((l) => l.trim())?.trim() || `${this.displayName} task`;
    return firstLine.length > 72 ? `${firstLine.slice(0, 72)}…` : firstLine;
  }

  dispatch(opts: DispatchOptions): SyzygyJob {
    const prompt = opts.prompt.trim();
    if (!prompt) throw new Error('Prompt cannot be empty.');
    const cwd = (opts.cwd?.trim() || this.store.getDefaultWorkspace()).trim();
    if (!fs.existsSync(cwd)) {
      throw new Error(`Working directory does not exist: ${cwd}`);
    }
    this.store.setDefaultWorkspace(cwd);

    const det = this.detectBinary(false);
    if (!det.installed || !det.command) {
      throw new Error(
        `${this.displayName} CLI not found (${this.profile.binaryCandidates.join(' / ')}). Install it or configure a custom binary path in Syzygy Settings.`,
      );
    }

    const permissionMode: PermissionMode = opts.permissionMode ?? 'read-only';
    const now = Date.now();
    const id = `${this.profile.jobPrefix}_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const title = opts.title?.trim() || this.deriveTitle(prompt);

    const job: SyzygyJob = {
      id,
      agentId: this.id,
      title,
      prompt,
      prompts: [prompt],
      cwd,
      permissionMode,
      approvalPolicy: opts.approvalPolicy ?? 'never',
      provider: this.profile.vendor,
      model: opts.model?.trim() || null,
      reasoningEffort: opts.reasoningEffort?.trim() || null,
      ephemeral: Boolean(opts.ephemeral),
      worktree: Boolean(opts.worktree),
      addDirs: opts.addDirs ?? [],
      status: 'running',
      sessionId: null,
      pid: null,
      complexity: opts.complexity ?? null,
      routingReason: opts.routingReason ?? null,
      batchId: opts.batchId ?? null,
      batchTitle: opts.batchTitle ?? null,
      handoffFromJobId: opts.handoffFromJobId ?? null,
      hostManaged: false,
      costUsd: 0,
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
          title: `Dispatched ${this.displayName} task`,
          detail: `cwd=${cwd} · mode=${permissionMode}${opts.model ? ` · model=${opts.model}` : ''}`,
          status: 'running',
        },
      ],
      stderrTail: [],
      contextPressure: null,
      perfStats: null,
    };

    this.store.addJob(job);
    const args = this.profile.buildDispatchArgs({ ...opts, prompt }, permissionMode);
    this.launchProcess(job, det, args);
    return job;
  }

  resume(opts: ResumeOptions): SyzygyJob {
    const existing = opts.jobId
      ? this.store.getJob(opts.jobId)
      : opts.sessionId
        ? this.store.findJobBySessionId(this.id, opts.sessionId)
        : undefined;

    const sessionId = opts.sessionId ?? existing?.sessionId ?? null;
    if (!this.profile.supportsResume || !this.profile.buildResumeArgs || !sessionId) {
      return this.dispatch({
        prompt: opts.prompt,
        cwd: opts.cwd ?? existing?.cwd,
        permissionMode: opts.permissionMode ?? existing?.permissionMode,
        model: opts.model ?? existing?.model ?? undefined,
        reasoningEffort: opts.reasoningEffort ?? existing?.reasoningEffort ?? undefined,
      });
    }

    const det = this.detectBinary(false);
    if (!det.installed || !det.command) {
      throw new Error(`${this.displayName} CLI not found.`);
    }

    const job =
      existing ??
      this.dispatch({
        prompt: opts.prompt,
        cwd: opts.cwd,
        permissionMode: opts.permissionMode,
        model: opts.model,
      });

    if (existing) {
      const now = Date.now();
      job.prompts.push(opts.prompt.trim());
      job.status = 'running';
      job.completedAt = null;
      job.errorMessage = null;
      job.timeline.push({
        id: this.nextEventId(),
        kind: 'status',
        timestamp: now,
        title: `Resumed ${this.displayName} session`,
        detail: `session=${sessionId}`,
        status: 'running',
      });
      this.store.touch(job);
      const args = this.profile.buildResumeArgs(
        opts,
        sessionId,
        opts.permissionMode ?? job.permissionMode,
      );
      this.launchProcess(job, det, args);
    }
    return job;
  }

  private launchProcess(job: SyzygyJob, det: DetectedBinary, args: string[]): void {
    const child = spawn(det.command!, args, {
      cwd: job.cwd,
      shell: det.useShell,
      windowsHide: true,
      env: { ...process.env },
    });

    job.pid = child.pid ?? null;
    this.store.touch(job);

    const plainChunks: string[] = [];
    const textDeltas: string[] = [];
    let turnCounter = job.turns.length;

    const rlOut = readline.createInterface({ input: child.stdout });
    const rlErr = readline.createInterface({ input: child.stderr });

    rlOut.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
          const ev = JSON.parse(trimmed) as Record<string, unknown>;
          turnCounter = this.handleJsonEvent(job, ev, textDeltas, turnCounter);
          this.store.touch(job);
          return;
        } catch {
          // Fall through to plain text
        }
      }
      plainChunks.push(line);
      job.lastAgentMessage = plainChunks.join('\n').trim();
      this.store.touch(job);
    });

    rlErr.on('line', (line) => {
      if (!line.trim()) return;
      job.stderrTail.push(line);
      if (job.stderrTail.length > 40) job.stderrTail.shift();
      this.store.touch(job);
    });

    const done = new Promise<SyzygyJob>((resolve) => {
      child.on('error', (err) => {
        const now = Date.now();
        job.status = 'failed';
        job.completedAt = now;
        job.errorMessage = `Failed to spawn ${this.displayName}: ${err.message}`;
        job.timeline.push({
          id: this.nextEventId(),
          kind: 'error',
          timestamp: now,
          title: 'Spawn error',
          detail: err.message,
          status: 'failed',
        });
        this.active.delete(job.id);
        this.store.touch(job);
        this.store.saveSync();
        resolve(job);
      });

      child.on('close', (code) => {
        const run = this.active.get(job.id);
        const now = Date.now();
        job.exitCode = code;
        job.completedAt = now;
        job.pid = null;

        if (!job.lastAgentMessage && textDeltas.length > 0) {
          job.lastAgentMessage = textDeltas.join('').trim();
        } else if (!job.lastAgentMessage && plainChunks.length > 0) {
          job.lastAgentMessage = plainChunks.join('\n').trim();
        }

        if (run?.cancelled) {
          job.status = 'cancelled';
        } else if (code === 0) {
          job.status = 'completed';
          job.errorMessage = null;
        } else {
          job.status = 'failed';
          job.errorMessage =
            job.errorMessage ||
            job.stderrTail.slice(-4).join('\n') ||
            `${this.displayName} exited with code ${code}`;
        }

        job.timeline.push({
          id: this.nextEventId(),
          kind: job.status === 'failed' ? 'error' : 'status',
          timestamp: now,
          title: `${this.displayName} ${job.status}`,
          detail: code !== null ? `exit=${code}` : undefined,
          status: job.status,
          exitCode: code,
        });

        this.active.delete(job.id);
        this.store.touch(job);
        this.store.saveSync();
        resolve(job);
      });
    });

    this.active.set(job.id, { child, done, cancelled: false });
  }

  private handleJsonEvent(
    job: SyzygyJob,
    ev: Record<string, unknown>,
    textDeltas: string[],
    turnCounter: number,
  ): number {
    const now = Date.now();
    const sid = pickStr(ev, ['session_id', 'sessionId', 'thread_id', 'threadId', 'conversation_id']);
    if (sid && !job.sessionId) {
      job.sessionId = sid;
    }

    const cost = pickNum(ev, ['cost_usd', 'total_cost_usd', 'cost']);
    if (cost !== null && cost >= 0) {
      job.costUsd = Number(Math.max(job.costUsd ?? 0, cost).toFixed(6));
    }

    const type = String(ev.type ?? ev.event ?? ev.kind ?? '').toLowerCase();

    // Extract usage if present at top level or nested under `usage` / `metrics` / `part`
    const usageObj =
      asObj(ev.usage) ??
      asObj(asObj(ev.message)?.usage) ??
      asObj(asObj(ev.result)?.usage) ??
      asObj(ev.metrics);
    if (usageObj) {
      const inputTokens =
        pickNum(usageObj, ['input_tokens', 'prompt_tokens', 'inputTokens']) ?? 0;
      const cachedInputTokens =
        pickNum(usageObj, [
          'cached_input_tokens',
          'cache_read_input_tokens',
          'cached_tokens',
          'cachedTokens',
        ]) ?? 0;
      const cacheWriteInputTokens =
        pickNum(usageObj, ['cache_creation_input_tokens', 'cache_write_input_tokens']) ?? 0;
      const outputTokens =
        pickNum(usageObj, ['output_tokens', 'completion_tokens', 'outputTokens']) ?? 0;
      const reasoningOutputTokens =
        pickNum(usageObj, ['reasoning_tokens', 'reasoning_output_tokens']) ?? 0;

      if (inputTokens > 0 || outputTokens > 0) {
        turnCounter += 1;
        const normalized = computeCodexUsageTotals({
          inputTokens: Math.max(inputTokens, cachedInputTokens),
          cachedInputTokens,
          cacheWriteInputTokens,
          outputTokens,
          reasoningOutputTokens,
        });
        const turn: TurnUsage = {
          ...normalized,
          turnNumber: turnCounter,
          startedAt: now,
          completedAt: now,
          durationMs: null,
        };
        job.turns.push(turn);
        job.usage = sumUsageTotals(job.turns);
      }
    }

    // Tool / command events
    const toolName =
      pickStr(ev, ['tool', 'tool_name', 'toolName', 'name']) ??
      pickStr(asObj(ev.part) ?? {}, ['tool', 'name']);
    if (
      toolName &&
      (type.includes('tool') || type.includes('command') || type.includes('exec'))
    ) {
      const inputVal = ev.input ?? ev.arguments ?? ev.args ?? asObj(ev.part)?.input;
      const inputStr =
        typeof inputVal === 'string'
          ? inputVal
          : inputVal
            ? JSON.stringify(inputVal).slice(0, 260)
            : '';

      if (SHELL_TOOLS.has(toolName.toLowerCase())) {
        const cmdText =
          (asObj(inputVal) && pickStr(asObj(inputVal)!, ['command', 'cmd', 'script'])) ||
          inputStr ||
          toolName;
        const rec: CommandRecord = {
          id: this.nextEventId(),
          tool: toolName,
          command: cmdText,
          status: type.includes('end') || type.includes('result') ? 'completed' : 'in_progress',
          exitCode: pickNum(ev, ['exit_code', 'exitCode']),
          output: pickStr(ev, ['output', 'stdout', 'result']) ?? '',
          outputTruncated: false,
          startedAt: now,
          completedAt: type.includes('end') || type.includes('result') ? now : null,
          durationMs: null,
        };
        job.commands.push(rec);
        job.timeline.push({
          id: this.nextEventId(),
          kind: 'command',
          timestamp: now,
          title: `${toolName}: ${cmdText.slice(0, 80)}`,
          commandId: rec.id,
          status: rec.status,
        });
      } else {
        const tc: ToolCallRecord = {
          id: this.nextEventId(),
          tool: toolName,
          inputSummary: inputStr,
          status: type.includes('error') ? 'error' : 'completed',
          outputPreview: pickStr(ev, ['output', 'result'])?.slice(0, 400) ?? '',
          startedAt: now,
          completedAt: now,
          durationMs: null,
        };
        job.toolCalls.push(tc);
        if (FILE_TOOLS.has(toolName.toLowerCase()) && asObj(inputVal)) {
          const fp = pickStr(asObj(inputVal)!, ['path', 'file_path', 'filePath']);
          if (fp) {
            const abs = path.isAbsolute(fp) ? fp : path.resolve(job.cwd, fp);
            job.fileChanges.push({
              id: this.nextEventId(),
              path: abs,
              kind: toolName.toLowerCase().includes('delete') ? 'delete' : 'update',
              timestamp: now,
            });
          }
        }
      }
    }

    // Text / message extraction
    const delta =
      pickStr(ev, ['delta', 'text_delta']) ??
      pickStr(asObj(ev.delta) ?? {}, ['text', 'content']) ??
      pickStr(asObj(ev.part) ?? {}, ['text']);
    if (delta && (type.includes('delta') || type.includes('text') || type.includes('chunk'))) {
      textDeltas.push(delta);
      job.lastAgentMessage = textDeltas.join('').trim();
    }

    const fullMsg =
      pickStr(ev, ['result', 'response', 'final_response', 'text', 'content']) ??
      pickStr(asObj(ev.message) ?? {}, ['content', 'text']);
    if (
      fullMsg &&
      (type === 'result' ||
        type === 'assistant' ||
        type === 'message' ||
        type === 'final' ||
        type === 'done' ||
        !type)
    ) {
      job.lastAgentMessage = fullMsg;
    }

    if (type.includes('error') || typeof ev.error === 'string') {
      const errMsg =
        (typeof ev.error === 'string' ? ev.error : pickStr(asObj(ev.error) ?? ev, ['message', 'detail'])) ||
        'Agent reported error';
      job.errorMessage = errMsg;
      job.timeline.push({
        id: this.nextEventId(),
        kind: 'error',
        timestamp: now,
        title: `${this.displayName} error`,
        detail: errMsg,
        status: 'failed',
      });
    }

    return turnCounter;
  }

  async waitForJob(jobId: string, timeoutMs = 300_000): Promise<{ job: SyzygyJob; timedOut: boolean }> {
    const job = this.store.getJob(jobId);
    if (!job) throw new Error(`Job not found: ${jobId}`);
    const run = this.active.get(jobId);
    if (!run) return { job, timedOut: false };

    let timedOut = false;
    await Promise.race([
      run.done,
      new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          timedOut = true;
          resolve();
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
    return { job: this.store.getJob(jobId) ?? job, timedOut };
  }

  cancel(jobId: string): { cancelled: boolean; reason?: string } {
    const run = this.active.get(jobId);
    if (!run) return { cancelled: false, reason: 'Job is not currently running.' };
    run.cancelled = true;
    try {
      run.child.kill('SIGTERM');
    } catch {
      // ignore
    }
    return { cancelled: true };
  }
}
