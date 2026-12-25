import fs from 'node:fs';
import path from 'node:path';
import {
  AgentHealthSnapshot,
  AgentId,
  ALL_AGENT_IDS,
  BatchSummary,
  BuiltInAgentId,
  createEmptyUsage,
  DashboardSnapshot,
  GlobalMetrics,
  JobSummary,
  parseRouteTarget,
  sumUsageTotals,
  SyzygyJob,
  SyzygySettings,
  TelemetryPoint,
} from './types.js';

const MAX_STORED_JOBS = 120;
const MAX_TIMELINE_PER_JOB = 320;
const MAX_OUTPUT_CHARS = 48_000;

function buildMetricsForJobs(jobs: SyzygyJob[]): GlobalMetrics {
  let runningJobs = 0;
  let completedJobs = 0;
  let failedJobs = 0;
  let totalCommands = 0;
  let runningCommands = 0;
  let failedCommands = 0;
  let totalToolCalls = 0;

  for (const j of jobs) {
    if (j.status === 'running' || j.status === 'queued') runningJobs += 1;
    else if (j.status === 'completed') completedJobs += 1;
    else if (j.status === 'failed' || j.status === 'interrupted') failedJobs += 1;

    totalCommands += j.commands.length;
    totalToolCalls += j.toolCalls.length;
    for (const c of j.commands) {
      if (c.status === 'in_progress') runningCommands += 1;
      if (c.status === 'failed' || (c.exitCode !== null && c.exitCode !== 0)) failedCommands += 1;
    }
  }

  return {
    totalJobs: jobs.length,
    runningJobs,
    completedJobs,
    failedJobs,
    totalCommands,
    runningCommands,
    failedCommands,
    totalToolCalls,
    usage: jobs.length > 0 ? sumUsageTotals(jobs.map((j) => j.usage)) : createEmptyUsage(),
  };
}

export class JobStore {
  private readonly jobs = new Map<string, SyzygyJob>();
  private readonly filePath: string;
  private saveTimer: NodeJS.Timeout | null = null;
  private defaultWorkspace: string;
  readonly dataDir: string;

  constructor(dataDir: string, defaultWorkspace: string) {
    this.dataDir = dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'jobs.json');
    this.defaultWorkspace = defaultWorkspace;
    this.loadFromDisk();
  }

  setDefaultWorkspace(cwd: string): void {
    if (cwd && cwd.trim()) {
      this.defaultWorkspace = cwd;
    }
  }

  getDefaultWorkspace(): string {
    return this.defaultWorkspace;
  }

  private loadFromDisk(): void {
    if (!fs.existsSync(this.filePath)) return;
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as { jobs?: SyzygyJob[] };
      if (!Array.isArray(parsed.jobs)) return;
      for (const job of parsed.jobs) {
        if (!job?.id) continue;
        if (!job.agentId) job.agentId = 'codex';
        if (!Array.isArray(job.prompts)) job.prompts = job.prompt ? [job.prompt] : [];
        if (!Array.isArray(job.commands)) job.commands = [];
        if (!Array.isArray(job.toolCalls)) job.toolCalls = [];
        if (!Array.isArray(job.fileChanges)) job.fileChanges = [];
        if (!Array.isArray(job.turns)) job.turns = [];
        if (!Array.isArray(job.timeline)) job.timeline = [];
        if (!Array.isArray(job.stderrTail)) job.stderrTail = [];
        if (!Array.isArray(job.addDirs)) job.addDirs = [];
        if (!job.usage) job.usage = createEmptyUsage();
        if (job.reasoningEffort === undefined) job.reasoningEffort = null;
        if (job.complexity === undefined) job.complexity = null;
        if (job.routingReason === undefined) job.routingReason = null;
        if (job.batchId === undefined) job.batchId = null;
        if (job.batchTitle === undefined) job.batchTitle = null;
        if (job.handoffFromJobId === undefined) job.handoffFromJobId = null;
        if (job.hostManaged === undefined) job.hostManaged = job.agentId === 'antigravity';
        if (job.costUsd === undefined) job.costUsd = null;
        if (job.contextPressure === undefined) job.contextPressure = null;
        if (job.perfStats === undefined) job.perfStats = null;

        if (!job.hostManaged && (job.status === 'running' || job.status === 'queued')) {
          job.status = 'interrupted';
          job.completedAt = job.completedAt ?? Date.now();
          job.errorMessage = job.errorMessage ?? 'MCP server restarted while job was running.';
          for (const cmd of job.commands) {
            if (cmd.status === 'in_progress') {
              cmd.status = 'failed';
              cmd.completedAt = cmd.completedAt ?? Date.now();
            }
          }
          for (const tc of job.toolCalls) {
            if (tc.status === 'in_progress') {
              tc.status = 'error';
              tc.completedAt = tc.completedAt ?? Date.now();
            }
          }
        }
        this.jobs.set(job.id, job);
      }
    } catch {
      // Ignore corrupt file
    }
  }

  scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveSync();
    }, 250);
    this.saveTimer.unref?.();
  }

  saveSync(): void {
    try {
      const all = this.listRawJobs().slice(0, MAX_STORED_JOBS);
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify({ version: 2, jobs: all }, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Ignore transient disk write error
    }
  }

  addJob(job: SyzygyJob): void {
    this.jobs.set(job.id, job);
    this.trimJobs();
    this.scheduleSave();
  }

  getJob(id: string): SyzygyJob | undefined {
    return this.jobs.get(id);
  }

  getJobsByBatchId(batchId: string): SyzygyJob[] {
    return this.listRawJobs()
      .filter((j) => j.batchId === batchId)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  findJobBySessionId(agentId: AgentId, sessionId: string): SyzygyJob | undefined {
    for (const job of this.listRawJobs()) {
      if (job.agentId === agentId && job.sessionId === sessionId) return job;
    }
    return undefined;
  }

  getSessionJobMap(agentId: AgentId): Map<string, string> {
    const map = new Map<string, string>();
    for (const job of this.listRawJobs()) {
      if (job.agentId === agentId && job.sessionId && !map.has(job.sessionId)) {
        map.set(job.sessionId, job.id);
      }
    }
    return map;
  }

  getSessionTitleMap(agentId: AgentId): Map<string, string> {
    const map = new Map<string, string>();
    for (const job of this.listRawJobs()) {
      if (job.agentId === agentId && job.sessionId && !map.has(job.sessionId)) {
        map.set(job.sessionId, job.title);
      }
    }
    return map;
  }

  detachSessionIds(agentId: AgentId, sessionIds: string[]): void {
    if (sessionIds.length === 0) return;
    const set = new Set(sessionIds);
    let changed = false;
    for (const job of this.jobs.values()) {
      if (
        job.agentId === agentId &&
        job.sessionId &&
        set.has(job.sessionId) &&
        job.status !== 'running' &&
        job.status !== 'queued'
      ) {
        job.sessionId = null;
        changed = true;
      }
    }
    if (changed) this.scheduleSave();
  }

  clearFinished(agentId?: AgentId): number {
    let removed = 0;
    for (const [id, job] of this.jobs.entries()) {
      if (agentId && job.agentId !== agentId) continue;
      if (job.status !== 'running' && job.status !== 'queued') {
        this.jobs.delete(id);
        removed += 1;
      }
    }
    if (removed > 0) this.scheduleSave();
    return removed;
  }

  touch(job: SyzygyJob): void {
    if (job.timeline.length > MAX_TIMELINE_PER_JOB) {
      job.timeline.splice(0, job.timeline.length - MAX_TIMELINE_PER_JOB);
    }
    for (const cmd of job.commands) {
      if (cmd.output.length > MAX_OUTPUT_CHARS) {
        cmd.output = cmd.output.slice(cmd.output.length - MAX_OUTPUT_CHARS);
        cmd.outputTruncated = true;
      }
    }
    this.scheduleSave();
  }

  listRawJobs(): SyzygyJob[] {
    return Array.from(this.jobs.values()).sort((a, b) => b.createdAt - a.createdAt);
  }

  private trimJobs(): void {
    const ordered = this.listRawJobs();
    if (ordered.length <= MAX_STORED_JOBS) return;
    for (const job of ordered.slice(MAX_STORED_JOBS)) {
      if (job.status !== 'running' && job.status !== 'queued') {
        this.jobs.delete(job.id);
      }
    }
  }

  toSummary(job: SyzygyJob, now = Date.now()): JobSummary {
    const started = job.startedAt ?? job.createdAt;
    const end = job.completedAt ?? now;
    const runningCommandCount = job.commands.filter((c) => c.status === 'in_progress').length;
    const failedCommandCount = job.commands.filter(
      (c) => c.status === 'failed' || (c.exitCode !== null && c.exitCode !== 0),
    ).length;

    const cleanPrompt = job.prompt.replace(/\s+/g, ' ').trim();
    const promptPreview = cleanPrompt.length > 140 ? `${cleanPrompt.slice(0, 140)}…` : cleanPrompt;

    return {
      id: job.id,
      agentId: job.agentId,
      title: job.title,
      promptPreview,
      cwd: job.cwd,
      workspaceName: path.basename(job.cwd) || job.cwd,
      permissionMode: job.permissionMode,
      provider: job.provider,
      model: job.model,
      reasoningEffort: job.reasoningEffort ?? null,
      status: job.status,
      sessionId: job.sessionId,
      complexity: job.complexity,
      routingReason: job.routingReason,
      batchId: job.batchId,
      batchTitle: job.batchTitle,
      handoffFromJobId: job.handoffFromJobId,
      hostManaged: job.hostManaged,
      costUsd: job.costUsd ?? null,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
      durationMs: Math.max(0, end - started),
      commandCount: job.commands.length,
      runningCommandCount,
      failedCommandCount,
      toolCallCount: job.toolCalls.length,
      fileChangeCount: job.fileChanges.length,
      turnCount: job.turns.length,
      usage: job.usage,
      errorMessage: job.errorMessage,
    };
  }

  private buildBatches(jobs: SyzygyJob[]): BatchSummary[] {
    const map = new Map<string, SyzygyJob[]>();
    for (const j of jobs) {
      if (!j.batchId) continue;
      const arr = map.get(j.batchId) ?? [];
      arr.push(j);
      map.set(j.batchId, arr);
    }

    const batches: BatchSummary[] = [];
    for (const [batchId, list] of map.entries()) {
      list.sort((a, b) => a.createdAt - b.createdAt);
      const agents = Array.from(new Set(list.map((x) => x.agentId)));
      let runningCount = 0;
      let completedCount = 0;
      let failedCount = 0;
      for (const item of list) {
        if (item.status === 'running' || item.status === 'queued') runningCount += 1;
        else if (item.status === 'completed') completedCount += 1;
        else if (item.status === 'failed' || item.status === 'interrupted') failedCount += 1;
      }
      batches.push({
        batchId,
        title: list[0]?.batchTitle || list[0]?.title || batchId,
        createdAt: list[0]?.createdAt ?? 0,
        jobIds: list.map((x) => x.id),
        agents,
        runningCount,
        completedCount,
        failedCount,
      });
    }
    batches.sort((a, b) => b.createdAt - a.createdAt);
    return batches.slice(0, 30);
  }

  private buildTelemetrySeries(allJobs: SyzygyJob[], selectedJob: SyzygyJob | null): TelemetryPoint[] {
    if (selectedJob && selectedJob.turns.length > 0) {
      return selectedJob.turns.slice(-24).map((t) => ({
        label: t.stepNumber ? `T${t.turnNumber}·S${t.stepNumber}` : `S${t.turnNumber}`,
        inputTokens: t.inputTokens,
        cachedTokens: t.cachedInputTokens,
        outputTokens: t.outputTokens,
        cacheHitRate: t.cacheHitRate ?? 0,
        durationMs: t.durationMs ?? 0,
      }));
    }

    return allJobs
      .filter((j) => !j.hostManaged)
      .slice(0, 16)
      .reverse()
      .map((j, idx) => ({
        label: `#${idx + 1}`,
        inputTokens: j.usage.inputTokens,
        cachedTokens: j.usage.cachedInputTokens,
        outputTokens: j.usage.outputTokens,
        cacheHitRate: j.usage.cacheHitRate ?? 0,
        durationMs: Math.max(0, (j.completedAt ?? Date.now()) - (j.startedAt ?? j.createdAt)),
      }));
  }

  buildSnapshot(
    selectedJobId: string | null | undefined,
    selectedBatchId: string | null | undefined,
    settings: SyzygySettings,
    agents: Record<BuiltInAgentId, AgentHealthSnapshot>,
    registeredAgentIds: BuiltInAgentId[],
    limit = 40,
  ): DashboardSnapshot {
    const now = Date.now();
    const allJobs = this.listRawJobs();
    const global = buildMetricsForJobs(allJobs);

    const byAgent = {} as Record<BuiltInAgentId, GlobalMetrics>;
    for (const id of ALL_AGENT_IDS) {
      byAgent[id] = buildMetricsForJobs(allJobs.filter((j) => j.agentId === id));
    }

    const activeAgents = new Set<BuiltInAgentId>();
    if (settings.routingMode === 'fixed') {
      for (const id of parseRouteTarget(settings.defaultAgent)) {
        activeAgents.add(id);
      }
    } else {
      for (const slot of [
        settings.complexityRoutes.high,
        settings.complexityRoutes.medium,
        settings.complexityRoutes.low,
      ]) {
        for (const id of parseRouteTarget(slot.target)) {
          activeAgents.add(id);
        }
      }
    }

    for (const id of ALL_AGENT_IDS) {
      if (agents[id]) {
        agents[id].runningJobs = byAgent[id].runningJobs;
        agents[id].completedJobs = byAgent[id].completedJobs;
        agents[id].activeInRouting = activeAgents.has(id);
      }
    }

    const limitedJobs = allJobs.slice(0, Math.max(1, limit));
    let resolvedSelectedId: string | null = null;
    if (selectedJobId && this.jobs.has(selectedJobId)) {
      resolvedSelectedId = selectedJobId;
    } else if (limitedJobs.length > 0) {
      resolvedSelectedId = limitedJobs[0].id;
    }

    const selectedJob = resolvedSelectedId ? this.jobs.get(resolvedSelectedId) ?? null : null;
    const effectiveBatchId = selectedBatchId || selectedJob?.batchId || null;
    const selectedBatchJobs = effectiveBatchId ? this.getJobsByBatchId(effectiveBatchId) : [];

    const hiddenSessionTotal =
      (agents.codex?.registered ? agents.codex.hiddenSessionCount : 0) +
      (agents.dsh?.registered ? agents.dsh.hiddenSessionCount : 0);

    return {
      serverTime: now,
      defaultWorkspace: this.defaultWorkspace,
      settings,
      registeredAgentIds,
      agents,
      hiddenSessionTotal,
      global,
      byAgent,
      jobs: limitedJobs.map((j) => this.toSummary(j, now)),
      batches: this.buildBatches(allJobs),
      selectedJobId: resolvedSelectedId,
      selectedJob,
      selectedBatchJobs,
      telemetrySeries: this.buildTelemetrySeries(allJobs, selectedJob),
    };
  }
}
