import crypto from 'node:crypto';
import type { AdapterRegistry } from './adapters/registry.js';
import type { SettingsStore } from './settings.js';
import type { JobStore } from './store.js';
import type {
  AgentId,
  ApprovalPolicy,
  BuiltInAgentId,
  ComplexityLevel,
  PermissionMode,
  RouteTarget,
  SyzygyJob,
  SyzygySettings,
} from './types.js';

export interface RouteDispatchRequest {
  prompt: string;
  title?: string;
  cwd?: string;
  agent?: 'auto' | RouteTarget;
  complexity?: ComplexityLevel;
  routingReason?: string;
  permissionMode?: PermissionMode;
  approvalPolicy?: ApprovalPolicy;
  provider?: string;
  model?: string;
  reasoningEffort?: string;
  ephemeral?: boolean;
  worktree?: boolean;
  addDirs?: string[];
  batchId?: string;
  batchTitle?: string;
  handoffFromJobId?: string;
  bypassLimit?: boolean;
}

export interface RouteDispatchResult {
  jobs: SyzygyJob[];
  batchId: string | null;
  warnings: string[];
  resolvedTargets: BuiltInAgentId[];
}

export interface HandoffRequest {
  sourceJobId: string;
  targetAgent: BuiltInAgentId;
  instruction?: string;
  permissionMode?: PermissionMode;
  provider?: string;
  model?: string;
  reasoningEffort?: string;
  worktree?: boolean;
  bypassLimit?: boolean;
}

export function expandRouteTarget(target: RouteTarget): BuiltInAgentId[] {
  switch (target) {
    case 'antigravity':
      return ['antigravity'];
    case 'codex':
      return ['codex'];
    case 'dsh':
      return ['dsh'];
    case 'codex+dsh':
      return ['codex', 'dsh'];
    case 'antigravity+codex':
      return ['antigravity', 'codex'];
    case 'antigravity+dsh':
      return ['antigravity', 'dsh'];
    default:
      return ['antigravity'];
  }
}

export function createBatchId(): string {
  return `batch_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

export class SyzygyRouter {
  constructor(
    private readonly registry: AdapterRegistry,
    private readonly settingsStore: SettingsStore,
    private readonly store: JobStore,
  ) {}

  private resolveModelDefaultsForAgent(
    agentId: BuiltInAgentId,
    settings: SyzygySettings,
    complexity: ComplexityLevel | null,
    explicitProvider?: string,
    explicitModel?: string,
    explicitReasoningEffort?: string,
  ): { provider?: string; model?: string; reasoningEffort?: string } {
    const slot =
      settings.routingMode === 'complexity' && complexity
        ? settings.complexityRoutes[complexity]
        : null;

    if (agentId === 'antigravity') {
      const model =
        explicitModel?.trim() ||
        slot?.antigravityModel?.trim() ||
        settings.defaultAntigravityModel?.trim() ||
        undefined;
      const reasoningEffort =
        explicitReasoningEffort?.trim() ||
        slot?.antigravityReasoningEffort?.trim() ||
        settings.defaultAntigravityReasoningEffort?.trim() ||
        undefined;
      return { model, reasoningEffort };
    }

    if (agentId === 'codex') {
      const model =
        explicitModel?.trim() ||
        slot?.codexModel?.trim() ||
        settings.defaultCodexModel?.trim() ||
        undefined;
      const reasoningEffort =
        explicitReasoningEffort?.trim() ||
        slot?.codexReasoningEffort?.trim() ||
        settings.defaultCodexReasoningEffort?.trim() ||
        undefined;
      return { model, reasoningEffort };
    }

    if (agentId === 'dsh') {
      const provider =
        explicitProvider?.trim() ||
        slot?.dshProvider?.trim() ||
        settings.defaultDshProvider?.trim() ||
        undefined;
      const model =
        explicitModel?.trim() ||
        slot?.dshModel?.trim() ||
        settings.defaultDshModel?.trim() ||
        undefined;
      const reasoningEffort =
        explicitReasoningEffort?.trim() ||
        slot?.dshReasoningEffort?.trim() ||
        settings.defaultDshReasoningEffort?.trim() ||
        undefined;
      return { provider, model, reasoningEffort };
    }

    return {};
  }

  private resolvePermissionDefault(
    settings: SyzygySettings,
    complexity: ComplexityLevel | null,
    explicit?: PermissionMode,
  ): PermissionMode {
    if (explicit) return explicit;
    if (settings.routingMode === 'complexity' && complexity) {
      return settings.complexityRoutes[complexity].permissionMode;
    }
    return settings.defaultPermissionMode;
  }

  private enforceUsageLimitForAgent(
    requestedAgent: BuiltInAgentId,
    settings: SyzygySettings,
    bypassLimit: boolean,
  ): { effectiveAgent: BuiltInAgentId; warning: string | null; fallbackNote: string | null } {
    if (bypassLimit || requestedAgent === 'antigravity') {
      return { effectiveAgent: requestedAgent, warning: null, fallbackNote: null };
    }

    const adapter = this.registry.get(requestedAgent);
    const check = adapter.checkUsageLimit(settings.usageGuard, true);
    if (check.allowed) {
      const warn =
        check.action === 'warn' && check.violations.length > 0
          ? `[用量预警] ${check.summary}`
          : null;
      return { effectiveAgent: requestedAgent, warning: warn, fallbackNote: null };
    }

    if (check.action === 'fallback') {
      for (const candidate of settings.usageGuard.fallbackOrder) {
        if (candidate === requestedAgent) continue;
        const candCheck = this.registry.get(candidate).checkUsageLimit(settings.usageGuard, true);
        if (candCheck.allowed) {
          return {
            effectiveAgent: candidate,
            warning: `[自动降级] ${requestedAgent} 触发限额（${check.summary}），已切换至 ${candidate}`,
            fallbackNote: `因 ${requestedAgent} 触达用量上限已自动降级到 ${candidate}`,
          };
        }
      }
    }

    throw new Error(
      `Syzygy 用量限制已拦截调用 ${requestedAgent}：${check.summary}。可在 Syzygy「路由与限额」面板关闭限额开关、调整阈值，或在本次调用传入 bypass_limit=true 临时放行。`,
    );
  }

  dispatch(req: RouteDispatchRequest): RouteDispatchResult {
    const settings = this.settingsStore.getSettings();
    const complexity: ComplexityLevel | null = req.complexity ?? null;
    const warnings: string[] = [];

    let targets: BuiltInAgentId[] = [];
    let autoReason = '';

    if (req.agent && req.agent !== 'auto') {
      targets = expandRouteTarget(req.agent);
      autoReason = `显式指定 ${req.agent}`;
    } else if (settings.routingMode === 'fixed') {
      targets = [settings.defaultAgent];
      autoReason = `固定默认路由 → ${settings.defaultAgent}`;
    } else {
      const effectiveComplexity: ComplexityLevel = complexity ?? 'low';
      const slot = settings.complexityRoutes[effectiveComplexity];
      targets = expandRouteTarget(slot.target);
      autoReason = `复杂度 ${effectiveComplexity.toUpperCase()} 路由 → ${slot.target}`;
    }

    const needBatch = targets.length > 1 || Boolean(req.batchId);
    const batchId = needBatch ? req.batchId || createBatchId() : null;
    const batchTitle =
      req.batchTitle?.trim() ||
      req.title?.trim() ||
      (targets.length > 1 ? `并行任务 (${targets.join(' + ')})` : null);

    const resolvedTargets: BuiltInAgentId[] = [];
    const jobs: SyzygyJob[] = [];

    for (const targetAgent of targets) {
      const { effectiveAgent, warning, fallbackNote } = this.enforceUsageLimitForAgent(
        targetAgent,
        settings,
        Boolean(req.bypassLimit),
      );
      if (warning) warnings.push(warning);
      resolvedTargets.push(effectiveAgent);

      const { provider, model, reasoningEffort } = this.resolveModelDefaultsForAgent(
        effectiveAgent,
        settings,
        complexity,
        req.provider,
        req.model,
        req.reasoningEffort,
      );
      const permissionMode = this.resolvePermissionDefault(
        settings,
        complexity,
        req.permissionMode,
      );

      const reasonParts = [req.routingReason?.trim(), autoReason, fallbackNote].filter(Boolean);
      const adapter = this.registry.get(effectiveAgent);
      const job = adapter.dispatch({
        prompt: req.prompt,
        title:
          targets.length > 1 && req.title
            ? `${req.title} [${effectiveAgent.toUpperCase()}]`
            : req.title,
        cwd: req.cwd,
        permissionMode,
        approvalPolicy: req.approvalPolicy,
        provider,
        model,
        reasoningEffort,
        ephemeral: req.ephemeral,
        worktree: req.worktree,
        addDirs: req.addDirs,
        complexity,
        routingReason: reasonParts.join(' · ') || null,
        batchId,
        batchTitle,
        handoffFromJobId: req.handoffFromJobId ?? null,
      });
      jobs.push(job);
    }

    return { jobs, batchId, warnings, resolvedTargets };
  }

  dispatchBatch(
    items: RouteDispatchRequest[],
    opts?: { batchTitle?: string; cwd?: string; bypassLimit?: boolean },
  ): RouteDispatchResult {
    if (items.length === 0) {
      throw new Error('Batch tasks list cannot be empty.');
    }
    const batchId = createBatchId();
    const batchTitle = opts?.batchTitle?.trim() || `并行批次 (${items.length} 项任务)`;

    const allJobs: SyzygyJob[] = [];
    const allWarnings: string[] = [];
    const allTargets: BuiltInAgentId[] = [];

    for (const item of items) {
      const res = this.dispatch({
        ...item,
        cwd: item.cwd || opts?.cwd,
        batchId,
        batchTitle,
        bypassLimit: item.bypassLimit ?? opts?.bypassLimit,
      });
      allJobs.push(...res.jobs);
      allWarnings.push(...res.warnings);
      allTargets.push(...res.resolvedTargets);
    }

    return {
      jobs: allJobs,
      batchId,
      warnings: allWarnings,
      resolvedTargets: allTargets,
    };
  }

  resume(opts: {
    jobId?: string;
    sessionId?: string;
    agent?: BuiltInAgentId;
    prompt: string;
    permissionMode?: PermissionMode;
    provider?: string;
    model?: string;
    bypassLimit?: boolean;
  }): { job: SyzygyJob; warnings: string[] } {
    const settings = this.settingsStore.getSettings();
    let targetAgent: BuiltInAgentId | null = opts.agent ?? null;

    if (opts.jobId) {
      const existing = this.store.getJob(opts.jobId);
      if (!existing) throw new Error(`Job not found: ${opts.jobId}`);
      targetAgent = existing.agentId as BuiltInAgentId;
    }

    if (!targetAgent && opts.sessionId) {
      for (const cand of ['codex', 'dsh'] as const) {
        if (this.store.findJobBySessionId(cand, opts.sessionId)) {
          targetAgent = cand;
          break;
        }
      }
    }

    if (!targetAgent) {
      throw new Error('Could not determine target agent to resume. Provide job_id or agent.');
    }

    const warnings: string[] = [];
    if (!opts.bypassLimit && targetAgent !== 'antigravity') {
      const check = this.registry.get(targetAgent).checkUsageLimit(settings.usageGuard, true);
      if (!check.allowed) {
        throw new Error(
          `Syzygy 用量限制已拦截续聊 ${targetAgent}：${check.summary}。可在「路由与限额」关闭开关或传入 bypass_limit=true。`,
        );
      }
      if (check.action === 'warn' && check.violations.length > 0) {
        warnings.push(`[用量预警] ${check.summary}`);
      }
    }

    const job = this.registry.get(targetAgent).resume({
      jobId: opts.jobId,
      sessionId: opts.sessionId,
      prompt: opts.prompt,
      permissionMode: opts.permissionMode,
      provider: opts.provider,
      model: opts.model,
    });
    return { job, warnings };
  }

  buildHandoffPrompt(source: SyzygyJob, instruction?: string): string {
    const sections: string[] = [
      `[Syzygy 跨 Agent 接力上下文]`,
      `- 来源任务: ${source.title} (${source.id})`,
      `- 来源 Agent: ${source.agentId}${source.model ? ` (${source.provider ? `${source.provider}/` : ''}${source.model})` : ''}`,
      `- 工作目录: ${source.cwd}`,
    ];
    if (source.fileChanges.length > 0) {
      sections.push(
        `- 已改动文件:\n${source.fileChanges.slice(-20).map((f) => `  * [${f.kind}] ${f.path}`).join('\n')}`,
      );
    }
    if (source.lastAgentMessage) {
      const trimmed =
        source.lastAgentMessage.length > 6000
          ? `${source.lastAgentMessage.slice(0, 6000)}\n…(已截断)`
          : source.lastAgentMessage;
      sections.push(`\n--- 上游 Agent 结论 ---\n${trimmed}`);
    } else {
      sections.push(`\n--- 上游任务原始指令 ---\n${source.prompt}`);
    }
    sections.push(
      `\n--- 你的接力任务 ---\n${
        instruction?.trim() ||
        '请基于上述上游 Agent 的分析/设计结论，直接完成下一步落地实现、验证或补充审查。'
      }`,
    );
    return sections.join('\n');
  }

  handoff(req: HandoffRequest): RouteDispatchResult {
    const source = this.store.getJob(req.sourceJobId);
    if (!source) throw new Error(`Source job not found: ${req.sourceJobId}`);

    const prompt = this.buildHandoffPrompt(source, req.instruction);
    return this.dispatch({
      prompt,
      title: `接力 · ${source.title}`,
      cwd: source.cwd,
      agent: req.targetAgent,
      complexity: source.complexity === 'high' ? 'low' : source.complexity ?? undefined,
      routingReason: `跨 Agent 接力 (${source.agentId} → ${req.targetAgent})`,
      permissionMode: req.permissionMode ?? 'workspace-write',
      provider: req.provider,
      model: req.model,
      reasoningEffort: req.reasoningEffort,
      worktree: req.worktree,
      handoffFromJobId: source.id,
      bypassLimit: req.bypassLimit,
    });
  }

  cancel(jobId: string): { cancelled: boolean; reason?: string } {
    const job = this.store.getJob(jobId);
    if (!job) return { cancelled: false, reason: 'Job not found.' };
    return this.registry.get(job.agentId as AgentId).cancel(jobId);
  }

  cancelBatch(batchId: string): { cancelledIds: string[]; skippedIds: string[] } {
    const jobs = this.store.getJobsByBatchId(batchId);
    const cancelledIds: string[] = [];
    const skippedIds: string[] = [];
    for (const job of jobs) {
      const res = this.cancel(job.id);
      if (res.cancelled) cancelledIds.push(job.id);
      else skippedIds.push(job.id);
    }
    return { cancelledIds, skippedIds };
  }
}
