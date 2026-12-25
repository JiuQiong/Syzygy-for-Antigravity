import crypto from 'node:crypto';
import path from 'node:path';
import type { JobStore } from '../../store.js';
import {
  AgentHealthSnapshot,
  AntigravityModelsState,
  createEmptyUsage,
  DispatchOptions,
  ResumeOptions,
  SyzygyJob,
  UsageGuardSettings,
  UsageLimitCheckResult,
} from '../../types.js';
import type { AgentAdapter } from '../base.js';

const ANTIGRAVITY_MODELS: AntigravityModelsState = {
  defaultModel: 'host-current',
  models: [
    {
      id: 'gemini-3.1-pro',
      displayName: 'Gemini 3.1 Pro',
      supportedReasoningLevels: ['low', 'medium', 'high'],
      defaultReasoningLevel: 'high',
    },
    {
      id: 'gemini-3-flash',
      displayName: 'Gemini 3 Flash',
      supportedReasoningLevels: ['minimal', 'low', 'medium', 'high'],
      defaultReasoningLevel: 'medium',
    },
    {
      id: 'claude-sonnet-4.6',
      displayName: 'Claude Sonnet 4.6',
      supportedReasoningLevels: ['low', 'medium', 'high'],
      defaultReasoningLevel: 'medium',
    },
    {
      id: 'claude-opus-4.6',
      displayName: 'Claude Opus 4.6',
      supportedReasoningLevels: ['low', 'medium', 'high'],
      defaultReasoningLevel: 'high',
    },
    {
      id: 'gpt-oss-120b',
      displayName: 'GPT-OSS 120B',
      supportedReasoningLevels: [],
      defaultReasoningLevel: null,
    },
  ],
};

export class AntigravityAdapter implements AgentAdapter {
  readonly id = 'antigravity' as const;
  readonly displayName = 'Antigravity';
  readonly kind = 'host' as const;
  private eventSeq = 0;

  constructor(private readonly store: JobStore) {}

  private nextEventId(): string {
    this.eventSeq += 1;
    return `ag_${Date.now().toString(36)}_${this.eventSeq}`;
  }

  syncActiveJobs(): void {
    // Host-managed tasks are updated explicitly via syzygy_host_task.
  }

  checkUsageLimit(_guard: UsageGuardSettings, _forceRefresh = false): UsageLimitCheckResult {
    return {
      agentId: this.id,
      allowed: true,
      enforced: false,
      action: 'allow',
      violations: [],
      summary: '宿主内置主控（不受外部 CLI 额度限制）',
    };
  }

  getHealthSnapshot(
    guard: UsageGuardSettings,
    _forceRefresh = false,
    _registered = true,
  ): AgentHealthSnapshot {
    return {
      id: this.id,
      displayName: this.displayName,
      shortName: 'AGY',
      vendor: 'Google',
      kind: 'host',
      registered: true,
      installed: true,
      available: true,
      binaryPath: 'host://antigravity',
      binaryOverride: null,
      cliCommandHint: 'Host Built-in',
      version: 'built-in',
      modelCount: ANTIGRAVITY_MODELS.models.length,
      defaultModelLabel: 'Host Default',
      hiddenSessionCount: 0,
      runningJobs: 0,
      completedJobs: 0,
      activeInRouting: false,
      limitMode: 'host',
      limitStatus: this.checkUsageLimit(guard),
      antigravityModels: ANTIGRAVITY_MODELS,
    };
  }

  dispatch(opts: DispatchOptions): SyzygyJob {
    const prompt = opts.prompt.trim();
    if (!prompt) throw new Error('Prompt cannot be empty.');
    const cwd = (opts.cwd?.trim() || this.store.getDefaultWorkspace()).trim();
    this.store.setDefaultWorkspace(cwd);

    const now = Date.now();
    const id = `agy_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const firstLine = prompt.split(/\r?\n/).find((l) => l.trim())?.trim() || 'Antigravity task';
    const title = opts.title?.trim() || (firstLine.length > 72 ? `${firstLine.slice(0, 72)}…` : firstLine);

    const job: SyzygyJob = {
      id,
      agentId: 'antigravity',
      title,
      prompt,
      prompts: [prompt],
      cwd,
      permissionMode: opts.permissionMode ?? 'workspace-write',
      approvalPolicy: 'never',
      provider: 'antigravity',
      model: opts.model?.trim() || 'host',
      reasoningEffort: opts.reasoningEffort?.trim() || null,
      ephemeral: false,
      worktree: false,
      addDirs: [],
      status: 'running',
      sessionId: null,
      pid: null,
      complexity: opts.complexity ?? null,
      routingReason: opts.routingReason ?? null,
      batchId: opts.batchId ?? null,
      batchTitle: opts.batchTitle ?? null,
      handoffFromJobId: opts.handoffFromJobId ?? null,
      hostManaged: true,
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
          title: 'Antigravity 主控接管任务',
          detail: `cwd=${cwd}${opts.complexity ? ` · complexity=${opts.complexity}` : ''}${opts.routingReason ? ` · ${opts.routingReason}` : ''}`,
          status: 'running',
        },
      ],
      stderrTail: [],
      contextPressure: null,
      perfStats: null,
    };

    this.store.addJob(job);
    return job;
  }

  updateHostTask(
    jobId: string,
    update: {
      note?: string;
      status?: 'running' | 'completed' | 'failed';
      summary?: string;
      fileChanges?: Array<{ path: string; kind?: string }>;
      errorMessage?: string;
    },
  ): SyzygyJob {
    const job = this.store.getJob(jobId);
    if (!job || job.agentId !== 'antigravity') {
      throw new Error(`Antigravity host task not found: ${jobId}`);
    }

    const now = Date.now();
    if (update.note?.trim()) {
      job.timeline.push({
        id: this.nextEventId(),
        kind: 'status',
        timestamp: now,
        title: '主控进展',
        detail: update.note.trim(),
        status: update.status ?? job.status,
      });
    }

    if (Array.isArray(update.fileChanges)) {
      for (const fc of update.fileChanges) {
        if (!fc?.path?.trim()) continue;
        const fp = fc.path.trim();
        const kind = fc.kind?.trim() || 'update';
        const fcId = this.nextEventId();
        job.fileChanges.push({ id: fcId, path: fp, kind, timestamp: now });
        job.timeline.push({
          id: `fc_${fcId}`,
          kind: 'file_change',
          timestamp: now,
          title: `${kind.toUpperCase()} ${path.basename(fp)}`,
          detail: fp,
          filePath: fp,
          status: 'completed',
        });
      }
    }

    if (update.summary?.trim()) {
      job.lastAgentMessage = update.summary.trim();
      job.timeline.push({
        id: this.nextEventId(),
        kind: 'agent_message',
        timestamp: now,
        title: 'Antigravity 结论',
        detail: update.summary.trim(),
        status: 'completed',
      });
    }

    if (update.status === 'completed') {
      job.status = 'completed';
      job.completedAt = now;
      job.exitCode = 0;
      job.errorMessage = null;
    } else if (update.status === 'failed') {
      job.status = 'failed';
      job.completedAt = now;
      job.exitCode = 1;
      job.errorMessage = update.errorMessage?.trim() || 'Antigravity host task failed.';
    }

    this.store.touch(job);
    this.store.saveSync();
    return job;
  }

  resume(opts: ResumeOptions): SyzygyJob {
    const existing = opts.jobId ? this.store.getJob(opts.jobId) : undefined;
    if (!existing || existing.agentId !== 'antigravity') {
      return this.dispatch({ prompt: opts.prompt, cwd: opts.cwd });
    }
    const now = Date.now();
    existing.prompts.push(opts.prompt.trim());
    existing.status = 'running';
    existing.completedAt = null;
    existing.errorMessage = null;
    existing.timeline.push({
      id: this.nextEventId(),
      kind: 'status',
      timestamp: now,
      title: 'Antigravity 续接任务',
      detail: opts.prompt.trim().slice(0, 260),
      status: 'running',
    });
    this.store.touch(existing);
    return existing;
  }

  async waitForJob(jobId: string): Promise<{ job: SyzygyJob; timedOut: boolean }> {
    const job = this.store.getJob(jobId);
    if (!job) throw new Error(`Job not found: ${jobId}`);
    return { job, timedOut: false };
  }

  cancel(jobId: string): { cancelled: boolean; reason?: string } {
    const job = this.store.getJob(jobId);
    if (!job) return { cancelled: false, reason: 'Job not found.' };
    if (job.status !== 'running' && job.status !== 'queued') {
      return { cancelled: false, reason: `Job is already ${job.status}.` };
    }
    job.status = 'cancelled';
    job.completedAt = Date.now();
    job.timeline.push({
      id: this.nextEventId(),
      kind: 'status',
      timestamp: Date.now(),
      title: '任务已标记取消',
      status: 'cancelled',
    });
    this.store.touch(job);
    this.store.saveSync();
    return { cancelled: true };
  }
}
