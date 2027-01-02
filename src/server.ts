import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { AdapterRegistry } from './adapters/registry.js';
import { SyzygyRouter } from './router.js';
import { SettingsStore } from './settings.js';
import { JobStore } from './store.js';
import {
  ALL_AGENT_IDS,
  ApprovalPolicy,
  BuiltInAgentId,
  ComplexityLevel,
  DashboardSnapshot,
  LocalAgentSession,
  PermissionMode,
  RouteTarget,
  SyzygyJob,
  SyzygySettings,
} from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_URI = 'ui://syzygy/dashboard.html';

function parseCliArgs(argv: string[]): { dataDir: string; defaultCwd: string } {
  let dataDir = '';
  let defaultCwd = process.cwd();

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--data-dir=')) {
      dataDir = arg.slice('--data-dir='.length);
    } else if (arg === '--cwd' && argv[i + 1]) {
      defaultCwd = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--cwd=')) {
      defaultCwd = arg.slice('--cwd='.length);
    }
  }

  if (!dataDir) {
    dataDir = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'syzygy');
  }
  return { dataDir, defaultCwd };
}

function loadUiHtml(): string {
  const override = process.env.SYZYGY_UI_HTML?.trim();
  const htmlPath = override || path.join(__dirname, 'ui.html');
  return fs.readFileSync(htmlPath, 'utf8');
}

function formatUsageLine(job: SyzygyJob): string {
  if (job.hostManaged) return 'Host Managed (Antigravity)';
  const u = job.usage;
  const hit = u.cacheHitRate !== null ? `${u.cacheHitRate.toFixed(1)}%` : 'N/A';
  const cost = job.costUsd && job.costUsd > 0 ? `, cost=$${job.costUsd.toFixed(4)}` : '';
  return `input=${u.inputTokens.toLocaleString()}, cached=${u.cachedInputTokens.toLocaleString()} (${hit}), output=${u.outputTokens.toLocaleString()}, reasoning=${u.reasoningOutputTokens.toLocaleString()}${cost}`;
}

function formatJobReport(job: SyzygyJob, includeOutput = true): string {
  const modelTag =
    job.provider && job.model ? `${job.provider}/${job.model}` : job.model ?? 'default';
  const lines: string[] = [
    `Job: ${job.id} [${job.agentId.toUpperCase()}]`,
    `Status: ${job.status}${job.exitCode !== null ? ` (exit ${job.exitCode})` : ''}`,
    `Workspace: ${job.cwd} | Permission: ${job.permissionMode} | Model: ${modelTag}`,
  ];
  if (job.complexity) lines.push(`Complexity: ${job.complexity.toUpperCase()}`);
  if (job.routingReason) lines.push(`Routing: ${job.routingReason}`);
  if (job.batchId) lines.push(`Batch: ${job.batchId}`);
  if (job.sessionId) lines.push(`Session: ${job.sessionId}`);
  lines.push(`Usage: ${formatUsageLine(job)}`);
  lines.push(
    `Commands: ${job.commands.length} | Tool calls: ${job.toolCalls.length} | File changes: ${job.fileChanges.length} | Steps: ${job.turns.length}`,
  );

  if (job.errorMessage) lines.push(`Error: ${job.errorMessage}`);

  if (job.commands.length > 0) {
    lines.push('', 'Recent commands:');
    for (const cmd of job.commands.slice(-8)) {
      const code = cmd.exitCode !== null ? `exit=${cmd.exitCode}` : cmd.status;
      lines.push(`- [${cmd.tool}:${code}] ${cmd.command}`);
    }
  }

  if (job.fileChanges.length > 0) {
    lines.push('', 'File changes:');
    for (const f of job.fileChanges.slice(-12)) {
      lines.push(`- [${f.kind}] ${f.path}`);
    }
  }

  if (includeOutput && job.lastAgentMessage) {
    lines.push('', `${job.agentId.toUpperCase()} response:`, job.lastAgentMessage);
  }

  return lines.join('\n');
}

const { dataDir, defaultCwd } = parseCliArgs(process.argv.slice(2));
const settingsStore = new SettingsStore(dataDir);
const store = new JobStore(dataDir, defaultCwd);
const registry = new AdapterRegistry(store);

// Sync ONLY manually registered external agents from persisted settings (v2.0: zero auto-registration)
const initialSettings = settingsStore.getSettings();
registry.syncRegisteredAgents(
  initialSettings.registeredAgents,
  initialSettings.agentBinaryOverrides,
);
if (registry.isRegistered('codex')) {
  registry.codex.backfillExistingJobs();
}

const router = new SyzygyRouter(registry, settingsStore, store);

async function maybeRefreshExternalUsage(forceRefresh = false): Promise<void> {
  await registry.refreshAllRegisteredUsage(forceRefresh);
}

function buildDashboardSnapshot(
  selectedJobId?: string | null,
  selectedBatchId?: string | null,
  limit = 40,
  forceRefresh = false,
): DashboardSnapshot {
  registry.syncAllActive();
  const settings = settingsStore.getSettings();
  const agents = registry.getAllHealthSnapshots(settings.usageGuard, forceRefresh);
  const registeredAgentIds = registry.listRegisteredIds();
  return store.buildSnapshot(
    selectedJobId,
    selectedBatchId,
    settings,
    agents,
    registeredAgentIds,
    limit,
  );
}

const server = new McpServer({
  name: 'syzygy',
  version: '2.2.9',
});

// 1. UI HTML Resource (read fresh per request)
registerAppResource(
  server,
  'Syzygy Dashboard',
  APP_URI,
  {
    description:
      'Argus-inspired multi-agent orchestration, High/Medium/Low complexity routing, manual agent registration, usage guardrails, and telemetry dashboard for Google Antigravity.',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: { prefersBorder: false },
    },
  },
  async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: RESOURCE_MIME_TYPE,
        text: loadUiHtml(),
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  }),
);

// 2. Primary side-pane & sidebar UI entrypoint
registerAppTool(
  server,
  'open_syzygy_monitor',
  {
    title: 'Syzygy',
    description:
      'Open or refresh the Syzygy dashboard in the Antigravity side pane to monitor multi-agent jobs, manage High/Medium/Low complexity routing, manually register installed CLI agents, configure usage limits, or compare parallel batches.',
    inputSchema: {
      job_id: z.string().optional().describe('Optional job ID to focus.'),
      batch_id: z.string().optional().describe('Optional parallel batch ID to compare side-by-side.'),
      view: z
        .enum(['overview', 'processes', 'routing', 'sessions'])
        .optional()
        .describe('Optional initial navigation view.'),
      limit: z.number().int().min(1).max(80).optional(),
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Syzygy' },
          { type: 'global', title: 'Syzygy' },
        ],
      },
    },
  },
  async (args) => {
    await maybeRefreshExternalUsage(false);
    const snapshot = buildDashboardSnapshot(args?.job_id, args?.batch_id, args?.limit ?? 40);
    const s = snapshot.settings;
    const modeDesc =
      s.routingMode === 'fixed'
        ? `固定默认: ${s.defaultAgent}`
        : `复杂度路由: H→${s.complexityRoutes.high.target}, M→${s.complexityRoutes.medium.target}, L→${s.complexityRoutes.low.target}`;
    const summary = `Syzygy v2.2.9 面板已打开（已注册 ${snapshot.registeredAgentIds.join(', ')} · ${modeDesc} · 用量限制: ${s.usageGuard.enabled ? '开启' : '关闭'}）。当前 ${snapshot.global.runningJobs} 运行中 / 共 ${snapshot.global.totalJobs} 任务。`;
    return {
      content: [{ type: 'text', text: summary }],
      structuredContent: {
        ...snapshot,
        requestedView: args?.view ?? null,
        requestedBatchId: args?.batch_id ?? null,
      } as unknown as Record<string, unknown>,
    };
  },
);

const permissionEnum = z.enum(['read-only', 'workspace-write', 'danger-full-access']);
const approvalEnum = z.enum(['never', 'ask']);
const complexityEnum = z.enum(['high', 'medium', 'low']);
const builtInAgentEnum = z.enum(ALL_AGENT_IDS as [BuiltInAgentId, ...BuiltInAgentId[]]);
const routeTargetSchema = z
  .string()
  .min(1)
  .describe(
    'Target agent ID ("auto", "antigravity", "codex", "dsh", "opencode", "grok-build", "muse-code", "zocode", "kimi-work", "qoder", "hermes", "cursor", "minimax-code") or dual-agent parallel pair "agent1+agent2" (max 2 agents; Claude Code is not supported).',
  );

// 3. Read current persisted routing, registration, and usage limit configuration
server.registerTool(
  'syzygy_get_config',
  {
    title: 'Get Syzygy Routing, Registration & Usage Config',
    description:
      'Read the current user-saved Syzygy registered agents, routing mode (High/Medium/Low complexity vs fixed default), complexity classification guidance, usage guard switch/limits, and live agent health snapshots. Always call this before dispatching when the user did not explicitly name a specific agent.',
    inputSchema: {
      force_refresh: z.boolean().optional(),
    },
  },
  async (args) => {
    await maybeRefreshExternalUsage(Boolean(args?.force_refresh));
    const settings = settingsStore.getSettings();
    const agents = registry.getAllHealthSnapshots(settings.usageGuard, Boolean(args?.force_refresh));
    const registeredIds = registry.listRegisteredIds();
    const lines = [
      `Registered Agents (${registeredIds.length}): ${registeredIds.join(', ')}`,
      `Routing Mode: ${settings.routingMode}`,
      `Fixed Default Agent: ${settings.defaultAgent} (permission=${settings.defaultPermissionMode})`,
      `Complexity HIGH   -> ${settings.complexityRoutes.high.target} (permission=${settings.complexityRoutes.high.permissionMode})`,
      `Complexity MEDIUM -> ${settings.complexityRoutes.medium.target} (permission=${settings.complexityRoutes.medium.permissionMode})`,
      `Complexity LOW    -> ${settings.complexityRoutes.low.target} (permission=${settings.complexityRoutes.low.permissionMode})`,
      `Complexity Guidance: ${settings.complexityGuidance}`,
      `Usage Guard: ${settings.usageGuard.enabled ? `ENABLED (policy=${settings.usageGuard.onLimitExceeded})` : 'DISABLED'}`,
      ...registeredIds.map((id) => {
        const a = agents[id];
        const rt = a.runtime;
        const rtLabel = rt
          ? rt.state === 'working'
            ? `working(${rt.workSource})`
            : rt.state
          : a.available
            ? 'online'
            : 'offline';
        return `- ${a.displayName} (${id}): ${rtLabel} | ${a.defaultModelLabel} | ${a.limitStatus.summary}`;
      }),
    ];
    return {
      content: [{ type: 'text', text: lines.join('\n') }],
    };
  },
);

// 4. Unified dispatch tool (non-UI tool; UI opens strictly in side pane via open_syzygy_monitor)
server.registerTool(
  'syzygy_dispatch',
  {
    title: 'Dispatch Syzygy Task',
    description:
      'ONLY call when the user explicitly requests using Syzygy, external CLI agents, or multi-agent / complexity-routed dispatch. Routes a task to registered agents (single or dual-agent parallel) according to explicit `agent` or saved High/Medium/Low complexity routing, enforcing usage limits when enabled. Always pass wait=false and IMMEDIATELY call open_syzygy_monitor({ job_id }) (or { batch_id }) right after dispatching so the Syzygy side pane opens automatically, then call syzygy_wait.',
    inputSchema: {
      prompt: z.string().min(1).describe('Task instructions.'),
      title: z.string().optional().describe('Short readable task title.'),
      cwd: z.string().optional().describe('Working directory path.'),
      agent: routeTargetSchema.optional(),
      complexity: complexityEnum
        .optional()
        .describe(
          'Task complexity: "high" (deep design/architecture/thinking), "medium" (multi-file feature/refactor with balanced trade-offs), or "low" (clear-target execution: coding/docs/tests).',
        ),
      routing_reason: z
        .string()
        .optional()
        .describe('Brief explanation of why this complexity/agent was chosen.'),
      permission_mode: permissionEnum.optional(),
      approval_policy: approvalEnum.optional().describe('DSH approval policy (default never).'),
      provider: z.string().optional().describe('Optional provider override (e.g. DSH).'),
      model: z.string().optional().describe('Optional model override.'),
      reasoning_effort: z
        .string()
        .optional()
        .describe('Optional thinking/reasoning effort override (e.g. low, medium, high, xhigh).'),
      ephemeral: z.boolean().optional().describe('Codex --ephemeral flag.'),
      worktree: z.boolean().optional().describe('Isolated Git worktree flag (Codex / Hermes).'),
      add_dirs: z.array(z.string().min(1)).optional().describe('DSH --add-dir extra writable paths.'),
      bypass_limit: z
        .boolean()
        .optional()
        .describe('Bypass usage limit guard for this call only (only when user explicitly requests).'),
      wait: z.boolean().optional().describe('Wait until external agent finishes (default false).'),
      timeout_sec: z.number().int().min(5).max(1800).optional(),
    },
  },
  async (args) => {
    const res = router.dispatch({
      prompt: args.prompt,
      title: args.title,
      cwd: args.cwd,
      agent: (args.agent ?? 'auto') as 'auto' | RouteTarget,
      complexity: args.complexity as ComplexityLevel | undefined,
      routingReason: args.routing_reason,
      permissionMode: args.permission_mode as PermissionMode | undefined,
      approvalPolicy: args.approval_policy as ApprovalPolicy | undefined,
      provider: args.provider,
      model: args.model,
      reasoningEffort: args.reasoning_effort,
      ephemeral: args.ephemeral,
      worktree: args.worktree,
      addDirs: args.add_dirs,
      bypassLimit: args.bypass_limit,
    });

    const externalJobs = res.jobs.filter((j) => !j.hostManaged);
    if (args.wait && externalJobs.length > 0) {
      const timeoutMs = (args.timeout_sec ?? 300) * 1000;
      const results = await Promise.all(
        externalJobs.map((j) => registry.get(j.agentId).waitForJob(j.id, timeoutMs)),
      );
      const reports = results.map((r) =>
        `${r.timedOut ? '[TIMED OUT]\n' : ''}${formatJobReport(r.job)}`,
      );
      const hostNote = res.jobs
        .filter((j) => j.hostManaged)
        .map(
          (j) =>
            `Host task ${j.id} assigned to Antigravity: execute this directly in the conversation and close it via syzygy_host_task({ action: "complete", job_id: "${j.id}", summary: "..." }).`,
        );
      return {
        content: [
          {
            type: 'text',
            text: [...res.warnings, ...hostNote, ...reports].filter(Boolean).join('\n\n'),
          },
        ],
        structuredContent: {
          selectedJobId: res.jobs[0]?.id ?? null,
          jobIds: res.jobs.map((j) => j.id),
          batchId: res.batchId ?? null,
        },
      };
    }

    const lines: string[] = [];
    if (res.warnings.length > 0) lines.push(...res.warnings);
    for (const j of res.jobs) {
      if (j.hostManaged) {
        lines.push(
          `[ANTIGRAVITY HOST TASK] ${j.id} created (status=running${j.complexity ? `, complexity=${j.complexity}` : ''}). Execute this task directly yourself, then call syzygy_host_task({ action: "complete", job_id: "${j.id}", summary: "..." }).`,
        );
      } else {
        lines.push(
          `Dispatched ${j.agentId.toUpperCase()} job ${j.id} (status=running, cwd=${j.cwd}, mode=${j.permissionMode}, model=${j.provider ? `${j.provider}/` : ''}${j.model ?? 'default'}).`,
        );
      }
    }
    if (res.batchId) {
      lines.push(
        `Batch ID: ${res.batchId}. NEXT STEP (REQUIRED): Immediately call open_syzygy_monitor({ batch_id: "${res.batchId}" }) to auto-open the Syzygy side pane, then call syzygy_wait({ batch_id: "${res.batchId}" }) for external jobs.`,
      );
    } else if (res.jobs.length === 1) {
      const j = res.jobs[0];
      lines.push(
        j.hostManaged
          ? `NEXT STEP (REQUIRED): Immediately call open_syzygy_monitor({ job_id: "${j.id}" }) to auto-open the Syzygy side pane while you execute this host task.`
          : `NEXT STEP (REQUIRED): Immediately call open_syzygy_monitor({ job_id: "${j.id}" }) to auto-open the Syzygy side pane, then call syzygy_wait({ job_id: "${j.id}" }) to collect the final result.`,
      );
    }

    return {
      content: [{ type: 'text', text: lines.join('\n') }],
      structuredContent: {
        selectedJobId: res.jobs[0]?.id ?? null,
        jobIds: res.jobs.map((j) => j.id),
        batchId: res.batchId ?? null,
      },
    };
  },
);

// 5. Parallel batch dispatch (non-UI tool; UI opens strictly in side pane via open_syzygy_monitor)
server.registerTool(
  'syzygy_dispatch_batch',
  {
    title: 'Dispatch Parallel Syzygy Batch',
    description:
      'Dispatch multiple tasks concurrently in one grouped batch (e.g. High + Medium/Low subtasks simultaneously, or dual-agent parallel comparison).',
    inputSchema: {
      batch_title: z.string().optional().describe('Overall batch title shown in Syzygy.'),
      cwd: z.string().optional().describe('Default workspace path for tasks in this batch.'),
      bypass_limit: z.boolean().optional(),
      tasks: z
        .array(
          z.object({
            prompt: z.string().min(1),
            title: z.string().optional(),
            cwd: z.string().optional(),
            agent: routeTargetSchema.optional(),
            complexity: complexityEnum.optional(),
            routing_reason: z.string().optional(),
            permission_mode: permissionEnum.optional(),
            provider: z.string().optional(),
            model: z.string().optional(),
            reasoning_effort: z.string().optional(),
            worktree: z.boolean().optional(),
            add_dirs: z.array(z.string().min(1)).optional(),
          }),
        )
        .min(1)
        .max(12),
    },
  },
  async (args) => {
    const res = router.dispatchBatch(
      args.tasks.map((t) => ({
        prompt: t.prompt,
        title: t.title,
        cwd: t.cwd,
        agent: (t.agent ?? 'auto') as 'auto' | RouteTarget,
        complexity: t.complexity as ComplexityLevel | undefined,
        routingReason: t.routing_reason,
        permissionMode: t.permission_mode as PermissionMode | undefined,
        provider: t.provider,
        model: t.model,
        reasoningEffort: t.reasoning_effort,
        worktree: t.worktree,
        addDirs: t.add_dirs,
      })),
      {
        batchTitle: args.batch_title,
        cwd: args.cwd,
        bypassLimit: args.bypass_limit,
      },
    );

    const lines = [
      ...res.warnings,
      `Dispatched Syzygy batch ${res.batchId} (${res.jobs.length} jobs):`,
      ...res.jobs.map(
        (j) =>
          `- ${j.id} [${j.agentId.toUpperCase()}${j.complexity ? `/${j.complexity.toUpperCase()}` : ''}] "${j.title}"${j.hostManaged ? ' (HOST: execute yourself & complete via syzygy_host_task)' : ''}`,
      ),
      `NEXT STEP (REQUIRED): Immediately call open_syzygy_monitor({ batch_id: "${res.batchId}" }) to auto-open the Syzygy side pane, then call syzygy_wait({ batch_id: "${res.batchId}" }) to collect all external results.`,
    ];
    return {
      content: [{ type: 'text', text: lines.join('\n') }],
      structuredContent: {
        selectedJobId: res.jobs[0]?.id ?? null,
        jobIds: res.jobs.map((j) => j.id),
        batchId: res.batchId ?? null,
      },
    };
  },
);

// 6. Resume existing job/session reusing cache (non-UI tool; UI opens strictly in side pane via open_syzygy_monitor)
server.registerTool(
  'syzygy_resume',
  {
    title: 'Resume Syzygy Session',
    description: 'Continue a previously completed agent job/session reusing its prompt cache.',
    inputSchema: {
      prompt: z.string().min(1),
      job_id: z.string().optional(),
      session_id: z.string().optional(),
      agent: builtInAgentEnum.optional(),
      permission_mode: permissionEnum.optional(),
      provider: z.string().optional(),
      model: z.string().optional(),
      bypass_limit: z.boolean().optional(),
      wait: z.boolean().optional(),
      timeout_sec: z.number().int().min(5).max(1800).optional(),
    },
  },
  async (args) => {
    const { job, warnings } = router.resume({
      jobId: args.job_id,
      sessionId: args.session_id,
      agent: args.agent as BuiltInAgentId | undefined,
      prompt: args.prompt,
      permissionMode: args.permission_mode as PermissionMode | undefined,
      provider: args.provider,
      model: args.model,
      bypassLimit: args.bypass_limit,
    });

    if (args.wait && !job.hostManaged) {
      const { job: finalJob, timedOut } = await registry
        .get(job.agentId)
        .waitForJob(job.id, (args.timeout_sec ?? 300) * 1000);
      const prefix = timedOut ? `Timed out after ${args.timeout_sec ?? 300}s.\n` : '';
      return {
        content: [
          {
            type: 'text',
            text: [...warnings, `${prefix}${formatJobReport(finalJob)}`].filter(Boolean).join('\n'),
          },
        ],
        structuredContent: {
          selectedJobId: finalJob.id,
          jobIds: [finalJob.id],
          batchId: finalJob.batchId ?? null,
        },
      };
    }

    return {
      content: [
        {
          type: 'text',
          text: [
            ...warnings,
            `Resumed ${job.agentId.toUpperCase()} job ${job.id} (session ${job.sessionId ?? 'N/A'}). NEXT STEP (REQUIRED): Immediately call open_syzygy_monitor({ job_id: "${job.id}" }) to auto-open the Syzygy side pane, then call syzygy_wait({ job_id: "${job.id}" }) to collect the follow-up result.`,
          ].join('\n'),
        },
      ],
      structuredContent: {
        selectedJobId: job.id,
        jobIds: [job.id],
        batchId: job.batchId ?? null,
      },
    };
  },
);

// 7. Wait for single job, job list, or whole batch
server.registerTool(
  'syzygy_wait',
  {
    title: 'Wait for Syzygy Job(s)',
    description:
      'Wait for one or more running external agent jobs (by job_id, job_ids, or batch_id) to finish and return their consolidated reports.',
    inputSchema: {
      job_id: z.string().optional(),
      job_ids: z.array(z.string().min(1)).optional(),
      batch_id: z.string().optional(),
      timeout_sec: z.number().int().min(5).max(1800).optional(),
    },
  },
  async (args) => {
    const ids = new Set<string>();
    if (args.job_id) ids.add(args.job_id);
    if (Array.isArray(args.job_ids)) {
      for (const id of args.job_ids) ids.add(id);
    }
    if (args.batch_id) {
      for (const j of store.getJobsByBatchId(args.batch_id)) {
        if (!j.hostManaged) ids.add(j.id);
      }
    }

    if (ids.size === 0) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Specify job_id, job_ids, or batch_id to wait on.' }],
      };
    }

    const timeoutMs = (args.timeout_sec ?? 300) * 1000;
    const reports: string[] = [];
    await Promise.all(
      Array.from(ids).map(async (id) => {
        const job = store.getJob(id);
        if (!job) {
          reports.push(`Job not found: ${id}`);
          return;
        }
        const { job: finalJob, timedOut } = await registry.get(job.agentId).waitForJob(id, timeoutMs);
        const prefix = timedOut ? `[TIMED OUT after ${args.timeout_sec ?? 300}s]\n` : '';
        reports.push(`${prefix}${formatJobReport(finalJob)}`);
      }),
    );

    return {
      content: [{ type: 'text', text: reports.join('\n\n====================\n\n') }],
    };
  },
);

// 8. Get job details
server.registerTool(
  'syzygy_get_job',
  {
    title: 'Get Syzygy Job Details',
    description:
      'Inspect current status, commands, tools, file changes, token usage, and response of a Syzygy job.',
    inputSchema: {
      job_id: z.string().min(1),
    },
  },
  async (args) => {
    const job = store.getJob(args.job_id);
    if (!job) {
      return { isError: true, content: [{ type: 'text', text: `Job not found: ${args.job_id}` }] };
    }
    return { content: [{ type: 'text', text: formatJobReport(job) }] };
  },
);

// 9. List jobs
server.registerTool(
  'syzygy_list_jobs',
  {
    title: 'List Syzygy Jobs',
    description: 'List recent Syzygy jobs across all agents with optional filters.',
    inputSchema: {
      agent: builtInAgentEnum.optional(),
      complexity: complexityEnum.optional(),
      batch_id: z.string().optional(),
      limit: z.number().int().min(1).max(80).optional(),
    },
  },
  async (args) => {
    const snap = buildDashboardSnapshot(null, null, args?.limit ?? 30);
    let list = snap.jobs;
    if (args?.agent) list = list.filter((j) => j.agentId === args.agent);
    if (args?.complexity) list = list.filter((j) => j.complexity === args.complexity);
    if (args?.batch_id) list = list.filter((j) => j.batchId === args.batch_id);

    if (list.length === 0) {
      return { content: [{ type: 'text', text: 'No matching Syzygy jobs recorded yet.' }] };
    }
    const g = snap.global;
    const hit = g.usage.cacheHitRate !== null ? `${g.usage.cacheHitRate.toFixed(1)}%` : 'N/A';
    const lines = [
      `Total: ${g.totalJobs} jobs (${g.runningJobs} running) | Tokens: in=${g.usage.inputTokens.toLocaleString()}, cached=${g.usage.cachedInputTokens.toLocaleString()} (${hit}), out=${g.usage.outputTokens.toLocaleString()}`,
      '',
      ...list.map((j) => {
        const jHit = j.usage.cacheHitRate !== null ? `${j.usage.cacheHitRate.toFixed(1)}%` : 'N/A';
        const comp = j.complexity ? `/${j.complexity.toUpperCase()}` : '';
        return `- ${j.id} [${j.agentId.toUpperCase()}${comp} · ${j.status}] "${j.title}" | cmds=${j.commandCount} | in=${j.usage.inputTokens.toLocaleString()} (hit ${jHit}) | out=${j.usage.outputTokens.toLocaleString()}`;
      }),
    ];
    return { content: [{ type: 'text', text: lines.join('\n') }] };
  },
);

// 10. Cancel job or batch
server.registerTool(
  'syzygy_cancel',
  {
    title: 'Cancel Syzygy Job or Batch',
    description: 'Terminate a running job by job_id or all running jobs in a batch_id.',
    inputSchema: {
      job_id: z.string().optional(),
      batch_id: z.string().optional(),
    },
  },
  async (args) => {
    if (args.batch_id) {
      const res = router.cancelBatch(args.batch_id);
      registry.runtimeProbe.invalidateCache();
      return {
        content: [
          {
            type: 'text',
            text: `Batch ${args.batch_id}: cancelled ${res.cancelledIds.length} job(s), skipped ${res.skippedIds.length}.`,
          },
        ],
      };
    }
    if (args.job_id) {
      const res = router.cancel(args.job_id);
      registry.runtimeProbe.invalidateCache();
      return {
        content: [
          {
            type: 'text',
            text: res.cancelled
              ? `Cancelled Syzygy job ${args.job_id}.`
              : `Could not cancel ${args.job_id}: ${res.reason ?? 'unknown reason'}`,
          },
        ],
      };
    }
    return { isError: true, content: [{ type: 'text', text: 'Provide job_id or batch_id.' }] };
  },
);

// 11. Antigravity host task tracker
server.registerTool(
  'syzygy_host_task',
  {
    title: 'Track Antigravity Host Task',
    description:
      'Start, update, complete, or fail an Antigravity-executed task in Syzygy so host work is visible alongside external agent jobs in the dashboard and batch comparisons.',
    inputSchema: {
      action: z.enum(['start', 'update', 'complete', 'fail']),
      job_id: z.string().optional().describe('Required for update/complete/fail.'),
      title: z.string().optional().describe('Required for start.'),
      prompt: z.string().optional().describe('Task description for start.'),
      cwd: z.string().optional(),
      complexity: complexityEnum.optional(),
      routing_reason: z.string().optional(),
      batch_id: z.string().optional(),
      note: z.string().optional(),
      summary: z.string().optional().describe('Final answer/summary when completing.'),
      error_message: z.string().optional(),
      file_changes: z
        .array(z.object({ path: z.string().min(1), kind: z.string().optional() }))
        .optional(),
    },
  },
  async (args) => {
    if (args.action === 'start') {
      const job = registry.antigravity.dispatch({
        prompt: args.prompt || args.title || 'Antigravity host task',
        title: args.title,
        cwd: args.cwd,
        complexity: args.complexity as ComplexityLevel | undefined,
        routingReason: args.routing_reason ?? 'Antigravity 直接执行',
        batchId: args.batch_id ?? null,
      });
      return {
        content: [{ type: 'text', text: `Started Antigravity host task ${job.id} ("${job.title}").` }],
      };
    }

    if (!args.job_id) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'job_id is required for update/complete/fail.' }],
      };
    }

    const updated = registry.antigravity.updateHostTask(args.job_id, {
      note: args.note,
      status:
        args.action === 'complete'
          ? 'completed'
          : args.action === 'fail'
            ? 'failed'
            : 'running',
      summary: args.summary,
      fileChanges: args.file_changes,
      errorMessage: args.error_message,
    });
    return {
      content: [{ type: 'text', text: `Updated Antigravity host task ${updated.id} -> ${updated.status}.` }],
    };
  },
);

// =========================================================================
// App-only tools (visibility: ["app"] — zero LLM context overhead)
// =========================================================================

const APP_ONLY_META = { ui: { visibility: ['app'] as Array<'app' | 'model'> } };

registerAppTool(
  server,
  'ui_get_snapshot',
  {
    title: 'UI Snapshot',
    description: 'Internal dashboard polling tool.',
    inputSchema: {
      job_id: z.string().optional(),
      batch_id: z.string().optional(),
      limit: z.number().int().min(1).max(80).optional(),
      force_refresh: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    if (args?.force_refresh) {
      await maybeRefreshExternalUsage(true);
    } else {
      await registry.refreshRuntimePresenceAsync(false);
    }
    const snapshot = buildDashboardSnapshot(
      args?.job_id,
      args?.batch_id,
      args?.limit ?? 40,
      Boolean(args?.force_refresh),
    );
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: snapshot as unknown as Record<string, unknown>,
    };
  },
);

registerAppTool(
  server,
  'ui_stop_background_agent',
  {
    title: 'UI Stop Standby Background Agent',
    description:
      'Safely terminate hidden background processes of an external agent when it is in standby state.',
    inputSchema: {
      agent: builtInAgentEnum,
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const settings = settingsStore.getSettings();
    const res = await registry.stopStandbyAgentAsync(
      args.agent as BuiltInAgentId,
      settings.usageGuard,
    );
    const snapshot = buildDashboardSnapshot(null, null, 40, true);
    return {
      content: [
        {
          type: 'text',
          text: res.ok
            ? `stopped ${args.agent} (${res.stoppedPids.join(',')})`
            : res.reason ?? `failed to stop ${args.agent}`,
        },
      ],
      structuredContent: {
        ...res,
        snapshot,
      } as unknown as Record<string, unknown>,
    };
  },
);

registerAppTool(
  server,
  'ui_update_settings',
  {
    title: 'UI Update Settings',
    description: 'Persist Syzygy routing, manual agent registration, and usage limit settings to disk immediately.',
    inputSchema: {
      settings: z.record(z.unknown()),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const updated = settingsStore.updateSettings(args.settings as Partial<SyzygySettings>);
    registry.syncRegisteredAgents(updated.registeredAgents, updated.agentBinaryOverrides);
    if (registry.isRegistered('codex')) {
      registry.codex.backfillExistingJobs();
    }
    await maybeRefreshExternalUsage(false);
    const snapshot = buildDashboardSnapshot(null, null, 40, true);
    return {
      content: [{ type: 'text', text: 'saved' }],
      structuredContent: snapshot as unknown as Record<string, unknown>,
    };
  },
);

registerAppTool(
  server,
  'ui_dispatch_job',
  {
    title: 'UI Dispatch Job',
    description: 'Internal dashboard tool to dispatch single, smart-routed, or parallel batch jobs.',
    inputSchema: {
      mode: z.enum(['single', 'batch']).optional(),
      prompt: z.string().optional(),
      title: z.string().optional(),
      cwd: z.string().optional(),
      agent: routeTargetSchema.optional(),
      complexity: complexityEnum.optional(),
      routing_reason: z.string().optional(),
      permission_mode: permissionEnum.optional(),
      approval_policy: approvalEnum.optional(),
      provider: z.string().optional(),
      model: z.string().optional(),
      reasoning_effort: z.string().optional(),
      ephemeral: z.boolean().optional(),
      worktree: z.boolean().optional(),
      add_dirs: z.array(z.string().min(1)).optional(),
      bypass_limit: z.boolean().optional(),
      batch_title: z.string().optional(),
      tasks: z
        .array(
          z.object({
            prompt: z.string().min(1),
            title: z.string().optional(),
            cwd: z.string().optional(),
            agent: routeTargetSchema.optional(),
            complexity: complexityEnum.optional(),
            routing_reason: z.string().optional(),
            permission_mode: permissionEnum.optional(),
            provider: z.string().optional(),
            model: z.string().optional(),
            reasoning_effort: z.string().optional(),
            worktree: z.boolean().optional(),
            add_dirs: z.array(z.string().min(1)).optional(),
          }),
        )
        .optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const res =
      args.mode === 'batch' && Array.isArray(args.tasks) && args.tasks.length > 0
        ? router.dispatchBatch(
            args.tasks.map((t) => ({
              prompt: t.prompt,
              title: t.title,
              cwd: t.cwd,
              agent: (t.agent ?? 'auto') as 'auto' | RouteTarget,
              complexity: t.complexity as ComplexityLevel | undefined,
              routingReason: t.routing_reason,
              permissionMode: t.permission_mode as PermissionMode | undefined,
              provider: t.provider,
              model: t.model,
              reasoningEffort: t.reasoning_effort,
              worktree: t.worktree,
              addDirs: t.add_dirs,
            })),
            {
              batchTitle: args.batch_title,
              cwd: args.cwd,
              bypassLimit: args.bypass_limit,
            },
          )
        : router.dispatch({
            prompt: args.prompt ?? '',
            title: args.title,
            cwd: args.cwd,
            agent: (args.agent ?? 'auto') as 'auto' | RouteTarget,
            complexity: args.complexity as ComplexityLevel | undefined,
            routingReason: args.routing_reason,
            permissionMode: args.permission_mode as PermissionMode | undefined,
            approvalPolicy: args.approval_policy as ApprovalPolicy | undefined,
            provider: args.provider,
            model: args.model,
            reasoningEffort: args.reasoning_effort,
            ephemeral: args.ephemeral,
            worktree: args.worktree,
            addDirs: args.add_dirs,
            bypassLimit: args.bypass_limit,
          });

    const snapshot = buildDashboardSnapshot(res.jobs[0]?.id, res.batchId);
    return {
      content: [{ type: 'text', text: `Dispatched ${res.jobs.length} job(s)` }],
      structuredContent: {
        ...snapshot,
        dispatchedJobs: res.jobs.map((j) => ({
          id: j.id,
          agentId: j.agentId,
          hostManaged: j.hostManaged,
          title: j.title,
          prompt: j.prompt,
          cwd: j.cwd,
        })),
        warnings: res.warnings,
      } as unknown as Record<string, unknown>,
    };
  },
);

registerAppTool(
  server,
  'ui_handoff_job',
  {
    title: 'UI Cross-Agent Handoff',
    description: 'Hand off a finished job context to another registered agent.',
    inputSchema: {
      source_job_id: z.string().min(1),
      target_agent: builtInAgentEnum,
      instruction: z.string().optional(),
      permission_mode: permissionEnum.optional(),
      provider: z.string().optional(),
      model: z.string().optional(),
      reasoning_effort: z.string().optional(),
      worktree: z.boolean().optional(),
      bypass_limit: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const res = router.handoff({
      sourceJobId: args.source_job_id,
      targetAgent: args.target_agent as BuiltInAgentId,
      instruction: args.instruction,
      permissionMode: args.permission_mode as PermissionMode | undefined,
      provider: args.provider,
      model: args.model,
      reasoningEffort: args.reasoning_effort,
      worktree: args.worktree,
      bypassLimit: args.bypass_limit,
    });
    const snapshot = buildDashboardSnapshot(res.jobs[0]?.id, res.batchId);
    return {
      content: [{ type: 'text', text: `Handed off to ${args.target_agent}` }],
      structuredContent: {
        ...snapshot,
        handoffPrompt: res.jobs[0]?.prompt ?? '',
        handoffJobId: res.jobs[0]?.id ?? null,
        targetAgent: args.target_agent,
        warnings: res.warnings,
      } as unknown as Record<string, unknown>,
    };
  },
);

registerAppTool(
  server,
  'ui_resume_job',
  {
    title: 'UI Resume Job',
    description: 'Internal dashboard tool to resume a session.',
    inputSchema: {
      job_id: z.string().min(1),
      prompt: z.string().min(1),
      bypass_limit: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const { job } = router.resume({
      jobId: args.job_id,
      prompt: args.prompt,
      bypassLimit: args.bypass_limit,
    });
    const snapshot = buildDashboardSnapshot(job.id, job.batchId);
    return {
      content: [{ type: 'text', text: `Resumed ${job.id}` }],
      structuredContent: snapshot as unknown as Record<string, unknown>,
    };
  },
);

registerAppTool(
  server,
  'ui_cancel_job',
  {
    title: 'UI Cancel Job',
    description: 'Internal dashboard tool to cancel a running job.',
    inputSchema: {
      job_id: z.string().min(1),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    router.cancel(args.job_id);
    registry.runtimeProbe.invalidateCache();
    await registry.refreshRuntimePresenceAsync(true);
    const snapshot = buildDashboardSnapshot(args.job_id);
    return {
      content: [{ type: 'text', text: 'cancelled' }],
      structuredContent: snapshot as unknown as Record<string, unknown>,
    };
  },
);

registerAppTool(
  server,
  'ui_clear_finished',
  {
    title: 'UI Clear Finished Jobs',
    description: 'Internal dashboard tool to clear finished jobs.',
    inputSchema: {
      agent: builtInAgentEnum.optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    store.clearFinished(args?.agent);
    const snapshot = buildDashboardSnapshot(null);
    return {
      content: [{ type: 'text', text: 'cleared' }],
      structuredContent: snapshot as unknown as Record<string, unknown>,
    };
  },
);

registerAppTool(
  server,
  'ui_list_local_sessions',
  {
    title: 'UI List Local Sessions',
    description: 'List local hidden Codex threads and DSH headless sessions.',
    inputSchema: {
      agent: z.enum(['all', 'codex', 'dsh']).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const scope = args?.agent ?? 'all';
    const sessions: LocalAgentSession[] = [];
    if ((scope === 'all' || scope === 'codex') && registry.isRegistered('codex')) {
      sessions.push(...registry.codex.listLocalSessions());
    }
    if ((scope === 'all' || scope === 'dsh') && registry.isRegistered('dsh')) {
      sessions.push(...registry.dsh.listLocalSessions());
    }
    sessions.sort((a, b) => b.updatedAt - a.updatedAt);
    const totalBytes = sessions.reduce((acc, s) => acc + s.diskBytes, 0);
    const snapshot = buildDashboardSnapshot(null, null, 40, true);
    return {
      content: [{ type: 'text', text: `${sessions.length} sessions` }],
      structuredContent: {
        sessions,
        totalBytes,
        snapshot,
      } as unknown as Record<string, unknown>,
    };
  },
);

registerAppTool(
  server,
  'ui_delete_local_sessions',
  {
    title: 'UI Delete Local Sessions',
    description: 'Delete selected local Codex threads or DSH headless sessions.',
    inputSchema: {
      agent: z.enum(['codex', 'dsh']),
      session_ids: z.array(z.string().min(1)).min(1),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const adapter = args.agent === 'codex' ? registry.codex : registry.dsh;
    const result = adapter.deleteLocalSessions(args.session_ids);
    const sessions: LocalAgentSession[] = [
      ...(registry.isRegistered('codex') ? registry.codex.listLocalSessions() : []),
      ...(registry.isRegistered('dsh') ? registry.dsh.listLocalSessions() : []),
    ].sort((a, b) => b.updatedAt - a.updatedAt);
    const totalBytes = sessions.reduce((acc, s) => acc + s.diskBytes, 0);
    const snapshot = buildDashboardSnapshot(null, null, 40, true);
    return {
      content: [{ type: 'text', text: `deleted ${result.deletedIds.length}` }],
      structuredContent: {
        ...result,
        sessions,
        totalBytes,
        snapshot,
      } as unknown as Record<string, unknown>,
    };
  },
);

const shutdown = () => {
  settingsStore.saveSync();
  store.saveSync();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

const transport = new StdioServerTransport();
await server.connect(transport);
