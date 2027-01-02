import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';
import {
  ALL_AGENT_IDS,
  EXTERNAL_AGENT_IDS,
  formatRouteTarget,
  isGenericCliAgentId,
  parseRouteTarget,
  type AgentHealthSnapshot,
  type AgentId,
  type AgentModelPreference,
  type ApprovalPolicy,
  type BuiltInAgentId,
  type CommandRecord,
  type ComplexityLevel,
  type DashboardSnapshot,
  type DshModelInfo,
  type ExternalAgentId,
  type GenericCliAgentId,
  type LimitExceededPolicy,
  type LocalAgentSession,
  type PermissionMode,
  type RateLimitWindow,
  type RouteTarget,
  type RoutingMode,
  type SyzygyJob,
  type SyzygySettings,
  type TelemetryPoint,
  type ToolCallRecord,
  type UiLanguage,
  type UsageTotals,
} from '../types.js';
import { getStrings, type I18nStrings } from './i18n.js';

type NavView = 'overview' | 'processes' | 'routing' | 'sessions';
type DetailTab = 'commands' | 'tools' | 'performance' | 'timeline' | 'files';
type MetricScope = 'job' | 'all' | BuiltInAgentId;
type AgentFilter = 'all' | BuiltInAgentId;
type StatusFilter = 'all' | 'running' | 'completed' | 'failed';
type DispatchTab = 'smart' | 'single' | 'parallel' | 'blueprint';
type SessionAgentTab = 'all' | 'codex' | 'dsh';

const app = new App({ name: 'Syzygy', version: '2.2.9' }, {});

const SYZYGY_EMBLEM_SVG = `
<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <circle cx="12" cy="12" r="9.2" stroke="#22d3ee" stroke-width="1.2" stroke-dasharray="3.2 2.4" opacity="0.65"/>
  <line x1="3.8" y1="16.8" x2="20.2" y2="7.2" stroke="url(#syz_axis)" stroke-width="1.4" stroke-linecap="round"/>
  <circle cx="5.2" cy="16" r="2.2" fill="#34d399"/>
  <circle cx="12" cy="12" r="3.6" fill="#0b1220" stroke="#fbbf24" stroke-width="1.6"/>
  <circle cx="12" cy="12" r="1.5" fill="#fbbf24"/>
  <circle cx="18.8" cy="8" r="2.2" fill="#22d3ee"/>
  <defs>
    <linearGradient id="syz_axis" x1="3.8" y1="16.8" x2="20.2" y2="7.2" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#34d399"/>
      <stop offset="50%" stop-color="#fbbf24"/>
      <stop offset="100%" stop-color="#22d3ee"/>
    </linearGradient>
  </defs>
</svg>
`;

let snapshot: DashboardSnapshot | null = null;
let uiLang: UiLanguage = 'zh';
let selectedJobId: string | null = null;
let compareBatchId: string | null = null;
let activeView: NavView = 'overview';
let activeTab: DetailTab = 'commands';
let metricScope: MetricScope = 'job';
let queueAgentFilter: AgentFilter = 'all';
let processAgentFilter: AgentFilter = 'all';
let processStatusFilter: StatusFilter = 'all';
let processSearch = '';
let sessionAgentTab: SessionAgentTab = 'all';

let showDispatchDrawer = false;
let dispatchTab: DispatchTab = 'smart';
let selectedBlueprintId = 'dual-review';

let showHandoffPanelForJob: string | null = null;
let handoffTarget: BuiltInAgentId = 'antigravity';
let handoffPerm: PermissionMode = 'workspace-write';
let handoffModel = '';
let handoffEffort = '';
let handoffInstruction = '';
let editingPathAgent: ExternalAgentId | null = null;

// DEFAULT COLLAPSED: execution details panel & individual command/tool cards stay closed until clicked!
const expandedDetailJobs = new Set<string>();
const expandedCommands = new Set<string>();
const expandedTools = new Set<string>();

let sessionsList: LocalAgentSession[] = [];
let sessionsTotalBytes = 0;
let sessionsLoading = false;
let sessionsBusyId: string | null = null;
let confirmClearAllSessions = false;

let canSendMessage = false;
let canUpdateContext = false;
let isPolling = false;
let pendingForceRefresh = false;
let pendingPreferJobId: string | null | undefined = undefined;
let pendingPreferBatchId: string | null | undefined = undefined;
let pollTimer: number | null = null;
let busyAction = false;
let stoppingBgAgent: BuiltInAgentId | null = null;
let toastText: string | null = null;
let toastTimer: number | null = null;

const dispatchDraft = {
  cwd: '',
  title: '',
  prompt: '',
  complexity: 'high' as ComplexityLevel,
  singleAgent: 'antigravity' as BuiltInAgentId,
  permissionMode: 'read-only' as PermissionMode,
  approvalPolicy: 'never' as ApprovalPolicy,
  singleModel: '',
  singleEffort: '',
  worktree: false,
  ephemeral: false,
  addDirs: '',
  bypassLimit: false,
  parallelPrimary: 'antigravity' as BuiltInAgentId,
  parallelSecondary: '' as BuiltInAgentId | '',
  blueprintTopic: '',
};

const resumeDrafts = new Map<string, string>();
let lastResumeJobId: string | null = null;
let routingMounted = false;

// Mounted DOM refs
let mounted = false;
let railNavEl!: HTMLElement;
let railMetaEl!: HTMLElement;
let compactNavEl!: HTMLElement;
let topbarEl!: HTMLElement;
let stripEl!: HTMLElement;
let fleetEl!: HTMLElement;
let kpiEl!: HTMLElement;
let drawerHostEl!: HTMLElement;
let viewHostEl!: HTMLElement;
let toastHostEl!: HTMLElement;

let overviewMounted = false;
let jobListEl: HTMLElement | null = null;
let jobCountEl: HTMLElement | null = null;
let queueFilterEl: HTMLElement | null = null;
let detailHeaderEl: HTMLElement | null = null;
let detailDynamicEl: HTMLElement | null = null;
let resumeHostEl: HTMLElement | null = null;

function T(): I18nStrings {
  return getStrings(uiLang);
}

interface BlueprintDef {
  id: string;
  titleZh: string;
  titleEn: string;
  badge: string;
  descZh: string;
  descEn: string;
  buildTasks: (topic: string, cwd: string, settings: SyzygySettings) => Array<{
    title: string;
    prompt: string;
    agent: RouteTarget;
    complexity: ComplexityLevel;
    permission_mode: PermissionMode;
    worktree?: boolean;
  }>;
}

function getRegisteredAgents(): BuiltInAgentId[] {
  return snapshot?.registeredAgentIds?.length ? snapshot.registeredAgentIds : ['antigravity'];
}

function getDualReviewPair(): [BuiltInAgentId, BuiltInAgentId] {
  const reg = getRegisteredAgents();
  const ext = reg.filter((id) => id !== 'antigravity');
  if (ext.length >= 2) return [ext[0], ext[1]];
  if (ext.length === 1) return ['antigravity', ext[0]];
  return ['antigravity', 'antigravity'];
}

const BLUEPRINTS: BlueprintDef[] = [
  {
    id: 'dual-review',
    titleZh: '双审模式 · Dual Review',
    titleEn: 'Dual Review',
    badge: 'Dual Agents',
    descZh: '同时让两个已注册 Agent 以只读模式独立审查同一目标，完成后进入并排对比。',
    descEn: 'Run two registered agents concurrently in read-only mode to review the same target side-by-side.',
    buildTasks: (topic) => {
      const [a, b] = getDualReviewPair();
      if (a === b) {
        return [
          {
            title: `${agentShortLabel(a)} Review · ${topic.slice(0, 28)}`,
            prompt: `Perform a strict read-only code review focusing on architecture, edge cases, performance, and security risks:\n\n${topic}`,
            agent: a,
            complexity: 'high',
            permission_mode: 'read-only',
          },
        ];
      }
      return [
        {
          title: `${agentShortLabel(a)} Review · ${topic.slice(0, 28)}`,
          prompt: `Perform a strict read-only code review focusing on architecture, edge cases, performance, and security risks:\n\n${topic}`,
          agent: a,
          complexity: 'high',
          permission_mode: 'read-only',
        },
        {
          title: `${agentShortLabel(b)} Review · ${topic.slice(0, 28)}`,
          prompt: `Perform a strict read-only code review focusing on architecture, edge cases, performance, and security risks:\n\n${topic}`,
          agent: b,
          complexity: 'high',
          permission_mode: 'read-only',
        },
      ];
    },
  },
  {
    id: 'tri-synergy',
    titleZh: '三星协同 · Design → Build',
    titleEn: 'Syzygy Design & Build',
    badge: 'High + Low',
    descZh: '按当前复杂度配置同时启动 HIGH（架构设计）与 LOW（规范/测试/文档）并行协同。',
    descEn: 'Launch HIGH (architecture/design) and LOW (specs/tests/docs) tracks concurrently using your routing config.',
    buildTasks: (topic, _cwd, settings) => [
      {
        title: `HIGH Design · ${topic.slice(0, 24)}`,
        prompt: `[HIGH Design] Produce architecture design, key interfaces, data flow, and risk checklist for:\n\n${topic}`,
        agent: settings.complexityRoutes.high.target,
        complexity: 'high',
        permission_mode: 'read-only',
      },
      {
        title: `LOW Checklist · ${topic.slice(0, 24)}`,
        prompt: `[LOW Execution] Map relevant files, test outline, and implementation checklist for:\n\n${topic}`,
        agent: settings.complexityRoutes.low.target,
        complexity: 'low',
        permission_mode: 'read-only',
      },
    ],
  },
  {
    id: 'parallel-arena',
    titleZh: '双方案盲测 · Parallel Arena',
    titleEn: 'Parallel Arena',
    badge: 'Arena',
    descZh: '将同一复杂设计或排障问题同时发给两个已注册 Agent 各自独立给方案。',
    descEn: 'Send the same complex design or debugging challenge to two registered agents independently.',
    buildTasks: (topic) => {
      const [a, b] = getDualReviewPair();
      const tasks: Array<{
        title: string;
        prompt: string;
        agent: RouteTarget;
        complexity: ComplexityLevel;
        permission_mode: PermissionMode;
      }> = [
        {
          title: `Plan A (${agentShortLabel(a)}) · ${topic.slice(0, 24)}`,
          prompt: `Independently propose a complete technical solution with trade-offs and step-by-step plan:\n\n${topic}`,
          agent: a,
          complexity: 'high',
          permission_mode: 'read-only',
        },
      ];
      if (b !== a) {
        tasks.push({
          title: `Plan B (${agentShortLabel(b)}) · ${topic.slice(0, 24)}`,
          prompt: `Independently propose a complete technical solution with trade-offs and step-by-step plan:\n\n${topic}`,
          agent: b,
          complexity: 'high',
          permission_mode: 'read-only',
        });
      }
      return tasks;
    },
  },
  {
    id: 'medium-sprint',
    titleZh: '折中联调 · Medium Sprint',
    titleEn: 'Medium Balanced Sprint',
    badge: 'Medium + Low',
    descZh: '使用 MEDIUM 路由完成核心功能实现，同时用 LOW 路由生成单测与回归检查清单。',
    descEn: 'Use MEDIUM route for balanced feature implementation while LOW route prepares tests and regression checks.',
    buildTasks: (topic, _cwd, settings) => [
      {
        title: `MEDIUM Build · ${topic.slice(0, 22)}`,
        prompt: `[MEDIUM] Implement the requested multi-file feature/refactor cleanly:\n\n${topic}`,
        agent: settings.complexityRoutes.medium.target,
        complexity: 'medium',
        permission_mode: settings.complexityRoutes.medium.permissionMode,
      },
      {
        title: `LOW Verification · ${topic.slice(0, 22)}`,
        prompt: `[LOW] Without modifying source files, prepare a regression checklist and test plan for:\n\n${topic}`,
        agent: settings.complexityRoutes.low.target,
        complexity: 'low',
        permission_mode: 'read-only',
      },
    ],
  },
];

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '0';
  return Math.round(n).toLocaleString('en-US');
}

function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return fmtNum(n);
}

function fmtDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || ms < 0) return '0.0s';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${m}m ${rem}s`;
}

function fmtRemaining(ms: number): string {
  if (ms <= 0) return T().quotaResetPassed;
  const totalMin = Math.ceil(ms / 60_000);
  if (totalMin < 60) return uiLang === 'en' ? `${totalMin}m left` : `剩 ${totalMin}m`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours < 24) {
    const core = mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    return uiLang === 'en' ? `${core} left` : `剩 ${core}`;
  }
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  const core = remH > 0 ? `${days}d ${remH}h` : `${days}d`;
  return uiLang === 'en' ? `${core} left` : `剩 ${core}`;
}

function fmtTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

function fmtDateTimeShort(ts: number): string {
  if (!ts) return '—';
  try {
    const d = new Date(ts);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}/${dd} ${hh}:${mi}`;
  } catch {
    return '—';
  }
}

function fmtHitRate(rate: number | null): string {
  if (rate === null || rate === undefined) return '—';
  return `${rate.toFixed(1)}%`;
}

function fmtBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

const AGENT_SHORT_MAP: Record<string, string> = {
  antigravity: 'AGY',
  codex: 'Codex',
  dsh: 'DSH',
  opencode: 'OpenCode',
  'grok-build': 'Grok',
  'muse-code': 'Muse',
  zocode: 'ZCode',
  'kimi-work': 'Kimi',
  qoder: 'Qoder',
  hermes: 'Hermes',
  cursor: 'Cursor',
  'minimax-code': 'MiniMax',
};

const AGENT_FULL_MAP: Record<string, string> = {
  antigravity: 'Antigravity',
  codex: 'Codex',
  dsh: 'DeepSeek Harness',
  opencode: 'OpenCode',
  'grok-build': 'Grok Build',
  'muse-code': 'Muse Code',
  zocode: 'ZCode',
  'kimi-work': 'Kimi Work',
  qoder: 'Qoder',
  hermes: 'Hermes',
  cursor: 'Cursor',
  'minimax-code': 'MiniMax Code',
};

function agentShortLabel(agentId: AgentId): string {
  const fromSnap = snapshot?.agents?.[agentId as BuiltInAgentId]?.shortName;
  if (fromSnap) return fromSnap;
  return AGENT_SHORT_MAP[agentId] ?? String(agentId).toUpperCase();
}

function agentFullLabel(agentId: AgentId): string {
  const fromSnap = snapshot?.agents?.[agentId as BuiltInAgentId]?.displayName;
  if (fromSnap) return fromSnap;
  return AGENT_FULL_MAP[agentId] ?? String(agentId);
}

function routeTargetLabel(t: RouteTarget): string {
  const parallel = uiLang === 'en' ? 'Parallel' : '并行';
  const agents = parseRouteTarget(t);
  if (agents.length === 1) return agentFullLabel(agents[0]);
  return `${agentFullLabel(agents[0])} + ${agentFullLabel(agents[1])} (${parallel})`;
}

function routeTargetShort(t: RouteTarget): string {
  return parseRouteTarget(t).map(agentShortLabel).join('+');
}

function expandTargetAgents(t: RouteTarget): BuiltInAgentId[] {
  return parseRouteTarget(t);
}

function statusLabel(status: string): string {
  if (uiLang === 'en') {
    switch (status) {
      case 'running': return 'Running';
      case 'queued': return 'Queued';
      case 'completed': return 'Completed';
      case 'failed': return 'Failed';
      case 'cancelled': return 'Cancelled';
      case 'interrupted': return 'Interrupted';
      default: return status;
    }
  }
  switch (status) {
    case 'running': return '运行中';
    case 'queued': return '排队中';
    case 'completed': return '已完成';
    case 'failed': return '失败';
    case 'cancelled': return '已取消';
    case 'interrupted': return '已中断';
    default: return status;
  }
}

function showToast(msg: string): void {
  toastText = msg;
  if (toastHostEl) toastHostEl.innerHTML = `<div class="toast">${esc(msg)}</div>`;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastText = null;
    if (toastHostEl) toastHostEl.innerHTML = '';
  }, 2600);
}

function extractSnapshot(result: unknown): (DashboardSnapshot & {
  requestedView?: NavView | null;
  requestedBatchId?: string | null;
}) | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as { structuredContent?: unknown };
  if (r.structuredContent && typeof r.structuredContent === 'object') {
    const sc = r.structuredContent as Partial<DashboardSnapshot>;
    if (Array.isArray(sc.jobs) && sc.global && sc.settings && sc.agents) {
      return sc as DashboardSnapshot & {
        requestedView?: NavView | null;
        requestedBatchId?: string | null;
      };
    }
  }
  return null;
}

function applySnapshot(
  next: DashboardSnapshot & { requestedView?: NavView | null; requestedBatchId?: string | null },
  preferSelectedFromServer = false,
): void {
  snapshot = next;
  if (next.settings.language === 'zh' || next.settings.language === 'en') {
    uiLang = next.settings.language;
  }
  if (!dispatchDraft.cwd && next.defaultWorkspace) {
    dispatchDraft.cwd = next.defaultWorkspace;
  }
  if (next.requestedView) activeView = next.requestedView;
  if (next.requestedBatchId) compareBatchId = next.requestedBatchId;
  if (preferSelectedFromServer && next.selectedJobId) {
    selectedJobId = next.selectedJobId;
  } else if (!selectedJobId || !next.jobs.some((j) => j.id === selectedJobId)) {
    selectedJobId = next.selectedJobId ?? next.jobs[0]?.id ?? null;
  }
  renderAll();
  scheduleNextPoll();
}

async function fetchSnapshot(
  preferJobId?: string | null,
  forceRefresh = false,
  preferBatchId?: string | null,
): Promise<void> {
  if (isPolling) {
    if (forceRefresh || preferJobId !== undefined || preferBatchId !== undefined) {
      pendingForceRefresh = pendingForceRefresh || forceRefresh;
      if (preferJobId !== undefined) pendingPreferJobId = preferJobId;
      if (preferBatchId !== undefined) pendingPreferBatchId = preferBatchId;
    }
    return;
  }
  isPolling = true;
  try {
    const targetId = preferJobId !== undefined ? preferJobId : selectedJobId;
    const targetBatch = preferBatchId !== undefined ? preferBatchId : compareBatchId;
    const res = await app.callServerTool({
      name: 'ui_get_snapshot',
      arguments: {
        ...(targetId ? { job_id: targetId } : {}),
        ...(targetBatch ? { batch_id: targetBatch } : {}),
        ...(forceRefresh ? { force_refresh: true } : {}),
      },
    });
    const next = extractSnapshot(res);
    if (next) applySnapshot(next, Boolean(preferJobId));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!snapshot) {
      const root = document.getElementById('app');
      if (root) root.innerHTML = `<div class="content"><div class="alert">Syzygy connection error: ${esc(msg)}</div></div>`;
    }
  } finally {
    isPolling = false;
    if (
      pendingForceRefresh ||
      pendingPreferJobId !== undefined ||
      pendingPreferBatchId !== undefined
    ) {
      const nextForce = pendingForceRefresh;
      const nextJob = pendingPreferJobId;
      const nextBatch = pendingPreferBatchId;
      pendingForceRefresh = false;
      pendingPreferJobId = undefined;
      pendingPreferBatchId = undefined;
      void fetchSnapshot(nextJob, nextForce, nextBatch);
    }
  }
}

function scheduleNextPoll(): void {
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
  const hasRunning = (snapshot?.global.runningJobs ?? 0) > 0;
  const delay = hasRunning ? 900 : 3800;
  pollTimer = window.setTimeout(() => {
    void fetchSnapshot();
  }, delay);
}

// ============================================================================
// Dynamic Model & Thinking Effort Helpers
// ============================================================================

function parseDshKey(key: string): { provider: string; model: string } {
  if (!key.includes('::')) return { provider: '', model: '' };
  const [provider, model] = key.split('::');
  return { provider: provider || '', model: model || '' };
}

function getSupportedReasoningLevels(agentId: BuiltInAgentId, modelValue: string): string[] {
  if (!snapshot) return [];
  if (agentId === 'antigravity') {
    const list = snapshot.agents.antigravity.antigravityModels?.models ?? [];
    if (!modelValue) return ['low', 'medium', 'high'];
    const found = list.find((m) => m.id === modelValue);
    return found?.supportedReasoningLevels ?? [];
  }
  if (agentId === 'codex') {
    const cm = snapshot.agents.codex.codexModels;
    const list = cm?.models ?? [];
    const found = modelValue
      ? list.find((m) => m.slug === modelValue)
      : list.find((m) => m.isDefault);
    if (found) return found.supportedReasoningLevels ?? [];
    return cm?.defaultReasoningEffort ? ['low', 'medium', 'high'] : [];
  }
  if (agentId === 'dsh') {
    const dm = snapshot.agents.dsh.dshModels;
    const list = dm?.models ?? [];
    const parsed = parseDshKey(modelValue);
    const found = parsed.model
      ? list.find((m) => m.provider === parsed.provider && m.model === parsed.model)
      : list.find((m) => m.isDefault);
    return found?.supportedReasoningLevels ?? [];
  }
  const gm = snapshot.agents[agentId]?.genericModels;
  const list = gm?.models ?? [];
  const found = modelValue ? list.find((m) => m.id === modelValue) : list[0];
  return found?.supportedReasoningLevels ?? [];
}

function buildModelOptionsForAgent(agentId: BuiltInAgentId, selectedVal: string): string {
  const s = T();
  if (agentId === 'antigravity') {
    const list = snapshot?.agents.antigravity.antigravityModels?.models ?? [];
    const opts = list
      .map(
        (m) =>
          `<option value="${esc(m.id)}" ${selectedVal === m.id ? 'selected' : ''}>${esc(m.displayName)}</option>`,
      )
      .join('');
    return `<option value="" ${selectedVal === '' ? 'selected' : ''}>${esc(s.labelHostDefault)}</option>${opts}`;
  }
  if (agentId === 'codex') {
    const cm = snapshot?.agents.codex.codexModels;
    const models = cm?.models ?? [];
    const defText = cm?.defaultModel ? `${s.labelDefault} (${cm.defaultModel})` : s.labelDefault;
    const opts = models
      .map(
        (m) =>
          `<option value="${esc(m.slug)}" ${selectedVal === m.slug ? 'selected' : ''}>${esc(m.displayName !== m.slug ? `${m.displayName} (${m.slug})` : m.slug)}</option>`,
      )
      .join('');
    return `<option value="" ${selectedVal === '' ? 'selected' : ''}>${esc(defText)}</option>${opts}`;
  }
  if (agentId === 'dsh') {
    const dm = snapshot?.agents.dsh.dshModels;
    const models = dm?.models ?? [];
    const defText = dm ? `${s.labelDefault} (${dm.defaultProvider}/${dm.defaultModel})` : s.labelDefault;
    const byProv = new Map<string, DshModelInfo[]>();
    for (const m of models) {
      const arr = byProv.get(m.provider) ?? [];
      arr.push(m);
      byProv.set(m.provider, arr);
    }
    const groups = Array.from(byProv.entries())
      .map(([prov, list]) => {
        const label = list[0]?.providerLabel || prov;
        const opts = list
          .map((m) => {
            const val = `${m.provider}::${m.model}`;
            const text = m.displayName !== m.model ? `${m.displayName} (${m.model})` : m.model;
            return `<option value="${esc(val)}" ${selectedVal === val ? 'selected' : ''}>${esc(text)}</option>`;
          })
          .join('');
        return `<optgroup label="${esc(label)}">${opts}</optgroup>`;
      })
      .join('');
    return `<option value="" ${selectedVal === '' ? 'selected' : ''}>${esc(defText)}</option>${groups}`;
  }
  const gm = snapshot?.agents[agentId]?.genericModels;
  const models = gm?.models ?? [];
  const defText = gm?.defaultModel ? `${s.labelDefault} (${gm.defaultModel})` : s.labelDefault;
  const opts = models
    .map(
      (m) =>
        `<option value="${esc(m.id)}" ${selectedVal === m.id ? 'selected' : ''}>${esc(m.displayName !== m.id ? `${m.displayName} (${m.id})` : m.id)}</option>`,
    )
    .join('');
  return `<option value="" ${selectedVal === '' ? 'selected' : ''}>${esc(defText)}</option>${opts}`;
}

function formatEffortLabel(level: string): string {
  if (uiLang === 'en') return level.charAt(0).toUpperCase() + level.slice(1);
  switch (level.toLowerCase()) {
    case 'minimal': return '极低 (Minimal)';
    case 'low': return '低 (Low)';
    case 'medium': return '中 (Medium)';
    case 'high': return '高 (High)';
    case 'xhigh': return '极高 (XHigh)';
    default: return level;
  }
}

function renderModelAndEffortFields(opts: {
  modelSelectId: string;
  effortSelectId: string;
  agentId: BuiltInAgentId;
  modelValue: string;
  effortValue: string;
  showAgentTag?: boolean;
}): string {
  const s = T();
  const levels = getSupportedReasoningLevels(opts.agentId, opts.modelValue);
  const supportsEffort = levels.length > 0;
  const effectiveEffort = supportsEffort && levels.includes(opts.effortValue) ? opts.effortValue : '';

  const effortControl = supportsEffort
    ? `<select id="${esc(opts.effortSelectId)}" class="select">
         <option value="" ${effectiveEffort === '' ? 'selected' : ''}>${esc(s.labelDefault)}</option>
         ${levels.map((lvl) => `<option value="${esc(lvl)}" ${effectiveEffort === lvl ? 'selected' : ''}>${esc(formatEffortLabel(lvl))}</option>`).join('')}
       </select>`
    : `<select id="${esc(opts.effortSelectId)}" class="select" disabled><option value="">--</option></select>`;

  const inner = `
    <div class="model-pair-row">
      <div class="field">
        <label for="${esc(opts.modelSelectId)}">${esc(s.labelModel)}</label>
        <select id="${esc(opts.modelSelectId)}" class="select">
          ${buildModelOptionsForAgent(opts.agentId, opts.modelValue)}
        </select>
      </div>
      <div class="field">
        <label for="${esc(opts.effortSelectId)}">${esc(s.labelThinkingEffort)}</label>
        ${effortControl}
      </div>
    </div>
  `;

  if (opts.showAgentTag) {
    return `
      <div class="model-group-block">
        <span class="model-group-tag"><span class="badge agent-${esc(opts.agentId)}">${esc(agentFullLabel(opts.agentId))}</span></span>
        ${inner}
      </div>
    `;
  }
  return inner;
}

// ============================================================================
// Argus SVG Sparklines & Performance Graph
// ============================================================================

function renderSparklineSvg(
  values: number[],
  colorVar: string,
  idSuffix: string,
  maxOverride?: number,
): string {
  const w = 78;
  const h = 28;
  const padY = 3;
  const usableH = h - padY * 2;
  const pts = values.length > 0 ? values : [0, 0];
  const normalized = pts.length === 1 ? [pts[0], pts[0]] : pts;
  const maxVal = maxOverride ?? Math.max(1, ...normalized);

  const coords = normalized.map((v, i) => {
    const x = (i / Math.max(1, normalized.length - 1)) * w;
    const ratio = Math.max(0, Math.min(1, v / maxVal));
    const y = padY + usableH * (1 - ratio);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  const linePath = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x},${c.y}`).join(' ');
  const areaPath = `${linePath} L${w},${h} L0,${h} Z`;
  const last = coords[coords.length - 1];
  const gradId = `spg_${idSuffix}`;

  return `
    <svg class="sparkline-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${colorVar}" stop-opacity="0.32"/>
          <stop offset="100%" stop-color="${colorVar}" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      <path d="${areaPath}" fill="url(#${gradId})"/>
      <path d="${linePath}" fill="none" stroke="${colorVar}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${last.x}" cy="${last.y}" r="2.2" fill="${colorVar}"/>
    </svg>
  `;
}

function renderPerformanceGraph(series: TelemetryPoint[]): string {
  if (series.length === 0) {
    return `<div class="empty" style="padding:14px">${uiLang === 'en' ? 'No step telemetry yet' : '暂无步级遥测采样数据'}</div>`;
  }
  const w = 520;
  const h = 132;
  const padL = 36;
  const padR = 12;
  const padT = 12;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const pts = series.length === 1 ? [series[0], series[0]] : series;
  const maxTok = Math.max(1000, ...pts.map((p) => p.inputTokens));

  const mapX = (i: number) => padL + (i / Math.max(1, pts.length - 1)) * plotW;
  const mapY = (v: number) => padT + plotH * (1 - Math.max(0, Math.min(1, v / maxTok)));

  const inLine = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${mapX(i).toFixed(1)},${mapY(p.inputTokens).toFixed(1)}`).join(' ');
  const cacheLine = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${mapX(i).toFixed(1)},${mapY(p.cachedTokens).toFixed(1)}`).join(' ');
  const cacheArea = `${cacheLine} L${mapX(pts.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} L${padL},${(padT + plotH).toFixed(1)} Z`;

  const gridLines = [0, 0.5, 1]
    .map((f) => {
      const y = (padT + plotH * (1 - f)).toFixed(1);
      const val = fmtCompact(maxTok * f);
      return `
        <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border-subtle)" stroke-dasharray="3 3"/>
        <text x="${padL - 5}" y="${Number(y) + 3}" text-anchor="end" fill="var(--text-tertiary)" font-size="9.5" font-family="var(--font-mono)">${esc(val)}</text>
      `;
    })
    .join('');

  return `
    <svg class="perf-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <defs>
        <linearGradient id="perf_cache_fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--argus-cyan)" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="var(--argus-cyan)" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      ${gridLines}
      <path d="${cacheArea}" fill="url(#perf_cache_fill)"/>
      <path d="${inLine}" fill="none" stroke="var(--argus-purple)" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="${cacheLine}" fill="none" stroke="var(--argus-cyan)" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
  `;
}

// ============================================================================
// Shell Mount & Persistent Top Controls
// ============================================================================

function mountShell(): void {
  if (mounted) return;
  mounted = true;
  const root = document.getElementById('app');
  if (!root) return;

  root.innerHTML = `
    <aside class="argus-rail">
      <div class="rail-brand">
        <span class="brand-emblem">${SYZYGY_EMBLEM_SVG}</span>
        <div class="brand-text">
          <span class="brand-title">Syzygy</span>
        </div>
      </div>
      <nav id="rail-nav" class="rail-nav"></nav>
      <div class="rail-footer">
        <div id="rail-meta" class="rail-meta"></div>
      </div>
    </aside>
    <div class="argus-main">
      <header id="topbar" class="topbar"></header>
      <div id="compact-nav" class="compact-nav"></div>
      <main class="content">
        <div id="strip-host"></div>
        <section id="fleet-host"></section>
        <section id="kpi-grid" class="kpi-grid"></section>
        <div id="drawer-host"></div>
        <div id="view-host"></div>
      </main>
    </div>
    <div id="toast-host"></div>
  `;

  railNavEl = document.getElementById('rail-nav')!;
  railMetaEl = document.getElementById('rail-meta')!;
  compactNavEl = document.getElementById('compact-nav')!;
  topbarEl = document.getElementById('topbar')!;
  stripEl = document.getElementById('strip-host')!;
  fleetEl = document.getElementById('fleet-host')!;
  kpiEl = document.getElementById('kpi-grid')!;
  drawerHostEl = document.getElementById('drawer-host')!;
  viewHostEl = document.getElementById('view-host')!;
  toastHostEl = document.getElementById('toast-host')!;

  const handleNavClick = (e: Event) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-nav]');
    if (!btn?.dataset.nav) return;
    const target = btn.dataset.nav as NavView;
    if (target !== activeView) {
      activeView = target;
      overviewMounted = false;
      routingMounted = false;
      renderAll();
      if (target === 'sessions') void loadLocalSessions();
    }
  };
  railNavEl.addEventListener('click', handleNavClick);
  compactNavEl.addEventListener('click', handleNavClick);

  topbarEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!btn) return;
    const act = btn.dataset.action;
    if (act === 'refresh') {
      void fetchSnapshot(undefined, true);
      if (activeView === 'sessions') void loadLocalSessions();
    } else if (act === 'lang-zh' || act === 'lang-en') {
      const nextLang: UiLanguage = act === 'lang-en' ? 'en' : 'zh';
      if (nextLang !== uiLang) {
        uiLang = nextLang;
        overviewMounted = false;
        routingMounted = false;
        renderAll();
        if (showDispatchDrawer) renderDrawer();
        void saveSettingsPatch({ language: nextLang }, true);
      }
    }
  });

  stripEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-strip-action]');
    if (!btn || !snapshot) return;
    const act = btn.dataset.stripAction;
    if (act === 'toggle-dispatch') {
      showDispatchDrawer = !showDispatchDrawer;
      renderDrawer();
      renderTelemetryStrip();
    } else if (act === 'toggle-guard') {
      const nextEnabled = !snapshot.settings.usageGuard.enabled;
      void saveSettingsPatch({
        usageGuard: { ...snapshot.settings.usageGuard, enabled: nextEnabled },
      });
    } else if (act === 'open-routing') {
      activeView = 'routing';
      overviewMounted = false;
      routingMounted = false;
      renderAll();
    } else if (act?.startsWith('scope-')) {
      metricScope = act.slice('scope-'.length) as MetricScope;
      renderTelemetryStrip();
      renderKpis();
    }
  });

  stripEl.addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement;
    if (el.id === 'strip-scope-agent') {
      metricScope = (el.value || 'all') as MetricScope;
      renderTelemetryStrip();
      renderKpis();
    }
  });

  fleetEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-fleet-action]');
    if (!btn) return;
    if (btn.dataset.fleetAction === 'stop-bg') {
      const agentId = btn.dataset.agent as BuiltInAgentId | undefined;
      if (agentId && !stoppingBgAgent) {
        void stopBackgroundAgent(agentId);
      }
    }
  });
}

async function stopBackgroundAgent(agentId: BuiltInAgentId): Promise<void> {
  if (stoppingBgAgent) return;
  stoppingBgAgent = agentId;
  renderAgentFleetPanel();
  try {
    const res = await app.callServerTool({
      name: 'ui_stop_background_agent',
      arguments: { agent: agentId },
    });
    const sc = (res as {
      structuredContent?: {
        ok?: boolean;
        reason?: string;
        snapshot?: DashboardSnapshot;
      };
    })?.structuredContent;
    if (sc?.snapshot) {
      applySnapshot(sc.snapshot, false);
    } else {
      await fetchSnapshot(undefined, true);
    }
    if (sc?.ok) {
      showToast(T().toastStoppedBg(agentFullLabel(agentId)));
    } else {
      showToast(T().toastStopBgFailed(sc?.reason || 'unknown'));
    }
  } catch (err) {
    showToast(T().toastStopBgFailed(err instanceof Error ? err.message : String(err)));
  } finally {
    stoppingBgAgent = null;
    renderAgentFleetPanel();
  }
}

function renderAll(): void {
  mountShell();
  renderNav();
  renderTopbar();
  renderTelemetryStrip();
  renderAgentFleetPanel();
  renderKpis();
  if (showDispatchDrawer) renderDrawer();
  renderActiveView();
  if (toastText && toastHostEl) {
    toastHostEl.innerHTML = `<div class="toast">${esc(toastText)}</div>`;
  }
}

function renderNav(): void {
  const s = T();
  const running = snapshot?.global.runningJobs ?? 0;
  const totalJobs = snapshot?.global.totalJobs ?? 0;
  const hiddenCount = snapshot?.hiddenSessionTotal ?? 0;
  const guardOn = Boolean(snapshot?.settings.usageGuard.enabled);

  const items: Array<{ id: NavView; label: string; badge: string; icon: string }> = [
    {
      id: 'overview',
      label: s.navOverview,
      badge: running > 0 ? `<span class="badge cyan">${running}</span>` : '',
      icon: `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`,
    },
    {
      id: 'processes',
      label: s.navProcesses,
      badge: totalJobs > 0 ? `<span class="badge">${totalJobs}</span>` : '',
      icon: `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="4" rx="1"/><rect x="3" y="10" width="18" height="4" rx="1"/><rect x="3" y="16" width="18" height="4" rx="1"/></svg>`,
    },
    {
      id: 'routing',
      label: s.navSettings,
      badge: guardOn ? `<span class="badge rose">${esc(s.limitBadgeShort)}</span>` : '',
      icon: `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01A1.65 1.65 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
    },
    {
      id: 'sessions',
      label: s.navConversations,
      badge: hiddenCount > 0 ? `<span class="badge purple">${hiddenCount}</span>` : '',
      icon: `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/></svg>`,
    },
  ];

  railNavEl.innerHTML = items
    .map(
      (it) => `
      <button type="button" class="nav-item ${activeView === it.id ? 'active' : ''}" data-nav="${it.id}">
        <span class="nav-item-left">${it.icon}<span>${esc(it.label)}</span></span>
        ${it.badge}
      </button>
    `,
    )
    .join('');

  compactNavEl.innerHTML = items
    .map(
      (it) => `
      <button type="button" class="tab-btn ${activeView === it.id ? 'active' : ''}" data-nav="${it.id}">
        ${esc(it.label)} ${it.badge}
      </button>
    `,
    )
    .join('');

  const regCount = snapshot?.registeredAgentIds?.length ?? 1;
  railMetaEl.innerHTML = `<span>${regCount}/${ALL_AGENT_IDS.length} Agents</span><span>v2.2.9</span>`;
}

function renderTopbar(): void {
  const s = T();
  const running = snapshot?.global.runningJobs ?? 0;
  const pillClass = running > 0 ? 'live-pill running' : 'live-pill';
  const pillText = running > 0 ? `${s.statusRunningPrefix}${running}` : s.statusReady;
  const heading =
    activeView === 'overview'
      ? s.headingOverview
      : activeView === 'processes'
        ? s.headingProcesses
        : activeView === 'routing'
          ? s.headingSettings
          : s.headingConversations;

  topbarEl.innerHTML = `
    <div class="topbar-left">
      <span class="topbar-mobile-brand">
        <span class="brand-emblem">${SYZYGY_EMBLEM_SVG}</span>
        <span class="brand-title">Syzygy</span>
      </span>
      <h1 class="page-heading">${esc(heading)}</h1>
      <span class="${pillClass}"><span class="live-dot"></span>${esc(pillText)}</span>
    </div>
    <div class="topbar-actions">
      <div class="seg" role="tablist" aria-label="Language">
        <button type="button" data-action="lang-zh" class="${uiLang === 'zh' ? 'active' : ''}">简体中文</button>
        <button type="button" data-action="lang-en" class="${uiLang === 'en' ? 'active' : ''}">English</button>
      </div>
      <button type="button" data-action="refresh" class="btn">${esc(s.btnRefresh)}</button>
    </div>
  `;
}

function renderTelemetryStrip(): void {
  if (!snapshot) {
    stripEl.innerHTML = '';
    return;
  }
  const t = T();
  const s = snapshot.settings;

  const routeBadge =
    s.routingMode === 'fixed'
      ? `${t.routeFixedPrefix}${routeTargetShort(s.defaultAgent)}`
      : `H→${routeTargetShort(s.complexityRoutes.high.target)} · M→${routeTargetShort(s.complexityRoutes.medium.target)} · L→${routeTargetShort(s.complexityRoutes.low.target)}`;

  const guardPill = s.usageGuard.enabled
    ? `<button type="button" class="badge rose" style="border:none;cursor:pointer" data-strip-action="toggle-guard">${esc(t.limitOn)} (${esc(s.usageGuard.onLimitExceeded)})</button>`
    : `<button type="button" class="badge" style="border:none;cursor:pointer" data-strip-action="toggle-guard">${esc(t.limitOff)}</button>`;

  const regExt = getRegisteredAgents().filter((id) => id !== 'antigravity');
  let agentScopeControls = '';
  if (regExt.length <= 3) {
    agentScopeControls = regExt
      .map(
        (id) =>
          `<button type="button" data-strip-action="scope-${esc(id)}" class="${metricScope === id ? 'active' : ''}">${esc(agentShortLabel(id))}</button>`,
      )
      .join('');
  }

  const extraScopeSelect =
    regExt.length > 3
      ? `<select id="strip-scope-agent" class="select scope-select" aria-label="Agent Scope">
           <option value="all" ${metricScope === 'job' || metricScope === 'all' ? 'selected' : ''}>${esc(t.filterAllAgents)}</option>
           ${regExt
             .map(
               (id) =>
                 `<option value="${esc(id)}" ${metricScope === id ? 'selected' : ''}>${esc(agentFullLabel(id))}</option>`,
             )
             .join('')}
         </select>`
      : '';

  stripEl.innerHTML = `
    <div class="telemetry-strip">
      <div class="strip-group">
        <button type="button" class="badge purple" style="border:none;cursor:pointer" data-strip-action="open-routing">
          ${esc(t.routeLabel)} · ${esc(routeBadge)}
        </button>
        ${guardPill}
      </div>
      <div class="strip-group">
        <div class="seg" role="tablist" aria-label="Scope">
          <button type="button" data-strip-action="scope-job" class="${metricScope === 'job' ? 'active' : ''}">${esc(t.scopeCurrent)}</button>
          <button type="button" data-strip-action="scope-all" class="${metricScope === 'all' ? 'active' : ''}">${esc(t.scopeAll)}</button>
          ${agentScopeControls}
        </div>
        ${extraScopeSelect}
        <button type="button" data-strip-action="toggle-dispatch" class="btn btn-primary btn-sm">
          ${esc(showDispatchDrawer ? t.btnCloseDispatch : t.btnNewDispatch)}
        </button>
      </div>
    </div>
  `;
}

// ============================================================================
// NEW Agent Usage & Activity Status Module (Below Strip, Above 4 KPI Cards)
// ============================================================================

function formatQuotaWindowName(mins: number): string {
  const t = T();
  if (mins >= 1440 && mins % 1440 === 0) {
    const days = mins / 1440;
    return days === 7 ? t.quota7d : uiLang === 'en' ? `${days}d Window` : `${days} 天额度`;
  }
  if (mins >= 60 && mins % 60 === 0) {
    const hrs = mins / 60;
    return hrs === 5 ? t.quota5h : uiLang === 'en' ? `${hrs}h Window` : `${hrs} 小时额度`;
  }
  return uiLang === 'en' ? `${mins}m Window` : `${mins} 分钟额度`;
}

function renderCodexQuotaRow(win: RateLimitWindow, now: number): string {
  const t = T();
  const resetPassed = Boolean(win.resetsAt && now >= win.resetsAt);
  const used = resetPassed ? 0 : Math.max(0, Math.min(100, win.usedPercent));
  const remain = Math.max(0, 100 - used);
  const levelClass = resetPassed ? 'good' : used >= 85 ? 'danger' : used >= 60 ? 'warn' : 'good';
  const fillClass = resetPassed ? 'muted' : used >= 85 ? 'danger' : used >= 60 ? 'warn' : '';
  const resetText = win.resetsAt
    ? resetPassed
      ? t.quotaResetPassed
      : `${fmtDateTimeShort(win.resetsAt)} ${t.quotaResetSuffix} (${fmtRemaining(win.resetsAt - now)})`
    : t.quotaResetUnknown;

  return `
    <div class="quota-row">
      <div class="quota-row-head">
        <span class="quota-row-name">${esc(formatQuotaWindowName(win.windowMinutes))}</span>
        <span class="quota-row-pct ${levelClass}">${esc(t.quotaUsed)} ${used}% · ${esc(t.quotaRemain)} ${remain}%</span>
      </div>
      <div class="quota-meter">
        <div class="quota-fill ${fillClass}" style="width:${used}%"></div>
      </div>
      <div class="quota-row-sub">
        <span>${esc(resetText)}</span>
      </div>
    </div>
  `;
}

function getAgentCardStateClass(ag: AgentHealthSnapshot): string {
  const rt = ag.runtime;
  if (rt) {
    if (rt.state === 'working') {
      return rt.workSource === 'native' ? 'working-native' : 'working';
    }
    if (rt.state === 'standby') return 'standby';
    return '';
  }
  return ag.runningJobs > 0 ? 'working' : '';
}

function renderAgentStatePill(ag: AgentHealthSnapshot): string {
  const t = T();
  const rt = ag.runtime;

  if (!ag.available) {
    return `<span class="state-pill offline" title="${esc(rt?.detail ?? t.agentStateOffline)}"><span class="state-dot"></span>${esc(t.agentStateOffline)}</span>`;
  }

  const state =
    rt?.state ??
    (ag.runningJobs > 0 ? 'working' : ag.id === 'antigravity' ? 'online' : 'offline');
  const tooltip = rt?.detail ?? '';

  if (state === 'working') {
    const src = rt?.workSource ?? 'assigned';
    const assigned = rt?.assignedTaskCount ?? ag.runningJobs;
    const native = rt?.nativeTaskCount ?? 0;

    let suffix: string;
    let srcClass: string;
    if (src === 'both') {
      suffix = t.agentStateWorkBoth;
      srcClass = 'src-both';
    } else if (src === 'native') {
      suffix = native > 1 ? `${t.agentStateWorkNative}×${native}` : t.agentStateWorkNative;
      srcClass = 'src-native';
    } else {
      suffix = assigned > 1 ? `${t.agentStateWorkAssigned}×${assigned}` : t.agentStateWorkAssigned;
      srcClass = 'src-assigned';
    }

    return `<span class="state-pill working ${srcClass}" title="${esc(tooltip)}"><span class="state-dot"></span>${esc(t.agentStateWorking)} · ${esc(suffix)}</span>`;
  }

  if (state === 'online') {
    return `<span class="state-pill online" title="${esc(tooltip)}"><span class="state-dot"></span>${esc(t.agentStateOnline)}</span>`;
  }

  if (state === 'standby') {
    const canStop = ag.id !== 'antigravity' && (rt?.backgroundPids?.length ?? 0) > 0;
    const isStopping = stoppingBgAgent === ag.id;
    const closeBtn = canStop
      ? `<button type="button" class="state-close-btn" data-fleet-action="stop-bg" data-agent="${esc(ag.id)}" title="${esc(t.btnStopStandbyTitle)}" ${isStopping ? 'disabled' : ''}>${isStopping ? esc(t.btnStoppingStandby) : `× ${esc(t.btnStopStandby)}`}</button>`
      : '';
    return `<span class="state-pill-group"><span class="state-pill standby" title="${esc(tooltip)}"><span class="state-dot"></span>${esc(t.agentStateStandby)}</span>${closeBtn}</span>`;
  }

  return `<span class="state-pill offline" title="${esc(tooltip)}"><span class="state-dot"></span>${esc(t.agentStateOffline)}</span>`;
}

function renderGenericCliFleetCard(ag: AgentHealthSnapshot, s: SyzygySettings): string {
  const t = T();
  const u = ag.genericUsage;
  const bal = u?.balance ?? null;
  const lim = isGenericCliAgentId(ag.id) ? s.usageGuard.cliAgents?.[ag.id] : undefined;
  const jobsCap = lim?.maxDailyJobs;
  const jobsPct = jobsCap && jobsCap > 0 && u ? Math.min(100, (u.todayJobs / jobsCap) * 100) : null;

  const balCur = bal?.currency ? `${bal.currency} ` : '';
  const balDisplay = bal?.totalBalance
    ? `${balCur}${bal.totalBalance}`
    : bal?.detail
      ? bal.detail
      : null;

  const quotaBarsHtml =
    bal?.quotaWindows && bal.quotaWindows.length > 0
      ? `<div class="quota-stack">
           ${bal.quotaWindows
             .map((w) => {
               const used = Math.max(0, Math.min(100, w.usedPercent));
               const lvl = used >= 85 ? 'danger' : used >= 60 ? 'warn' : 'good';
               const fillCls = used >= 85 ? 'danger' : used >= 60 ? 'warn' : '';
               return `
                 <div class="quota-row">
                   <div class="quota-row-head">
                     <span class="quota-row-name">${esc(w.label)}</span>
                     <span class="quota-row-pct ${lvl}">${esc(t.quotaUsed)} ${used}%${w.remainingText ? ` · ${esc(w.remainingText)}` : ''}</span>
                   </div>
                   <div class="quota-meter">
                     <div class="quota-fill ${fillCls}" style="width:${used}%"></div>
                   </div>
                 </div>
               `;
             })
             .join('')}
         </div>`
      : '';

  return `
    <div class="agent-status-card ${getAgentCardStateClass(ag)}">
      <div class="agent-card-head">
        <span class="agent-card-title">
          <span class="badge agent-${esc(ag.id)}">${esc(ag.shortName)}</span>
          <span>${esc(ag.displayName)}</span>
          ${bal?.provider ? `<span class="badge">${esc(bal.provider)}</span>` : ''}
        </span>
        ${renderAgentStatePill(ag)}
      </div>
      <div class="dsh-metric-grid">
        ${
          balDisplay
            ? `<div class="dsh-metric-box">
                 <span class="dsh-metric-label">${esc(t.dshBalance)}</span>
                 <span class="dsh-metric-val" style="color:var(--argus-emerald)" title="${esc(bal?.detail ?? balDisplay)}">${esc(balDisplay)}</span>
               </div>`
            : `<div class="dsh-metric-box">
                 <span class="dsh-metric-label">${esc(t.cliTodayJobs)}</span>
                 <span class="dsh-metric-val">${u ? fmtNum(u.todayJobs) : '0'}</span>
               </div>`
        }
        <div class="dsh-metric-box">
          <span class="dsh-metric-label">${esc(t.cliTodayTok)}</span>
          <span class="dsh-metric-val">${u ? fmtCompact(u.todayTokens) : '0'}</span>
        </div>
        <div class="dsh-metric-box">
          <span class="dsh-metric-label">${esc(u && u.todayCostUsd > 0 ? t.cliTodayCost : balDisplay ? t.cliTodayJobs : t.cliMonthJobs)}</span>
          <span class="dsh-metric-val">${u && u.todayCostUsd > 0 ? `$${u.todayCostUsd.toFixed(2)}` : balDisplay ? fmtNum(u?.todayJobs ?? 0) : fmtNum(u?.monthJobs ?? 0)}</span>
        </div>
      </div>
      ${quotaBarsHtml}
      ${
        !quotaBarsHtml && jobsPct !== null
          ? `<div class="quota-meter"><div class="quota-fill ${jobsPct >= 90 ? 'danger' : jobsPct >= 65 ? 'warn' : 'cyan'}" style="width:${jobsPct.toFixed(1)}%"></div></div>`
          : ''
      }
    </div>
  `;
}

function renderAgentFleetPanel(): void {
  if (!snapshot) {
    fleetEl.innerHTML = '';
    return;
  }
  const t = T();
  const now = snapshot.serverTime;
  const s = snapshot.settings;
  const registeredIds = getRegisteredAgents();
  const cards: string[] = [];

  for (const id of registeredIds) {
    const ag = snapshot.agents[id];
    if (!ag) continue;

    if (id === 'antigravity') {
      const agyModel =
        s.defaultAgentModels?.antigravity?.model ||
        s.defaultAntigravityModel ||
        s.complexityRoutes.high.antigravityModel ||
        s.complexityRoutes.medium.antigravityModel ||
        s.complexityRoutes.low.antigravityModel ||
        t.labelHostDefault;
      cards.push(`
        <div class="agent-status-card ${getAgentCardStateClass(ag)}">
          <div class="agent-card-head">
            <span class="agent-card-title">
              <span class="badge agent-antigravity">AGY</span>
              <span>Antigravity</span>
            </span>
            ${renderAgentStatePill(ag)}
          </div>
          <div class="quota-row">
            <div class="quota-row-head">
              <span class="quota-row-name">${esc(t.labelModel)}</span>
              <span style="font-family:var(--font-mono);font-size:11px;color:var(--text-secondary)">${esc(agyModel)}</span>
            </div>
            <div class="quota-row-sub">
              <span>${esc(t.agyHostManaged)}</span>
              <span>${esc(t.agyCompletedJobs)} ${ag.completedJobs}</span>
            </div>
          </div>
        </div>
      `);
    } else if (id === 'codex') {
      const q = ag.codexQuota;
      const cxBody =
        q && (q.primary || q.secondary)
          ? `<div class="quota-stack">
               ${q.primary ? renderCodexQuotaRow(q.primary, now) : ''}
               ${q.secondary ? renderCodexQuotaRow(q.secondary, now) : ''}
             </div>`
          : `<div class="quota-row"><div class="quota-row-sub"><span>${esc(t.quotaNoSnapshot)}</span></div></div>`;
      cards.push(`
        <div class="agent-status-card ${getAgentCardStateClass(ag)}">
          <div class="agent-card-head">
            <span class="agent-card-title">
              <span class="badge agent-codex">Codex</span>
              ${q?.planType ? `<span class="badge">${esc(q.planType.toUpperCase())}</span>` : ''}
            </span>
            ${renderAgentStatePill(ag)}
          </div>
          ${cxBody}
        </div>
      `);
    } else if (id === 'dsh') {
      const du = ag.dshUsage;
      const bal = du?.balances?.[0];
      const curCode = bal?.currency ?? du?.currency ?? '';
      const cur = curCode ? `${curCode} ` : '';
      const est = du?.estimated ? '≈' : '';
      const dayCap = s.usageGuard.dsh.maxDailyCost;
      const dayPct =
        dayCap && dayCap > 0 && du ? Math.min(100, (du.todayCost / dayCap) * 100) : null;
      const dshBody = du
        ? `
          <div class="dsh-metric-grid">
            <div class="dsh-metric-box">
              <span class="dsh-metric-label">${esc(t.dshBalance)}</span>
              <span class="dsh-metric-val" style="color:var(--argus-emerald)">${bal?.totalBalance ? esc(`${cur}${bal.totalBalance}`) : '—'}</span>
            </div>
            <div class="dsh-metric-box">
              <span class="dsh-metric-label">${esc(t.dshToday)}${du.estimated ? (uiLang === 'en' ? ' (Est.)' : ' (估)') : ''}</span>
              <span class="dsh-metric-val">${esc(`${est}${cur}${du.todayCost.toFixed(2)}`)}</span>
            </div>
            <div class="dsh-metric-box">
              <span class="dsh-metric-label">${esc(t.dshMonth)}${du.estimated ? (uiLang === 'en' ? ' (Est.)' : ' (估)') : ''}</span>
              <span class="dsh-metric-val">${esc(`${est}${cur}${du.monthCost.toFixed(2)}`)}</span>
            </div>
          </div>
          ${
            dayPct !== null
              ? `<div class="quota-meter"><div class="quota-fill ${dayPct >= 90 ? 'danger' : dayPct >= 65 ? 'warn' : 'cyan'}" style="width:${dayPct.toFixed(1)}%"></div></div>`
              : ''
          }
        `
        : `<div class="quota-row"><div class="quota-row-sub"><span>${esc(t.dshNoUsage)}</span></div></div>`;
      cards.push(`
        <div class="agent-status-card ${getAgentCardStateClass(ag)}">
          <div class="agent-card-head">
            <span class="agent-card-title">
              <span class="badge agent-dsh">DSH</span>
              <span>DeepSeek Harness</span>
            </span>
            ${renderAgentStatePill(ag)}
          </div>
          ${dshBody}
        </div>
      `);
    } else {
      cards.push(renderGenericCliFleetCard(ag, s));
    }
  }

  fleetEl.innerHTML = `<div class="agent-fleet-grid">${cards.join('')}</div>`;
}

function renderKpis(): void {
  if (!snapshot) {
    kpiEl.innerHTML = '';
    return;
  }
  const t = T();
  const job = snapshot.selectedJob;
  const useJob = metricScope === 'job' && job !== null;
  const metrics =
    metricScope === 'all' || metricScope === 'job'
      ? snapshot.global
      : snapshot.byAgent[metricScope] ?? snapshot.global;

  const usage: UsageTotals = useJob ? job.usage : metrics.usage;
  const scopeTag = useJob
    ? `${agentShortLabel(job.agentId)} ${t.kpiCurrentTag}`
    : metricScope === 'all' || metricScope === 'job'
      ? t.kpiAllTasksTag(metrics.totalJobs)
      : `${agentShortLabel(metricScope)} (${metrics.totalJobs})`;

  const totalCmds = useJob ? job.commands.length : metrics.totalCommands;
  const runningCmds = useJob
    ? job.commands.filter((c) => c.status === 'in_progress').length
    : metrics.runningCommands;
  const failedCmds = useJob
    ? job.commands.filter((c) => c.status === 'failed' || (c.exitCode !== null && c.exitCode !== 0)).length
    : metrics.failedCommands;
  const totalTools = useJob ? job.toolCalls.length : metrics.totalToolCalls;

  const series = snapshot.telemetrySeries ?? [];
  const hitSeries = series.map((p) => p.cacheHitRate);
  const inSeries = series.map((p) => p.inputTokens);
  const outSeries = series.map((p) => p.outputTokens);
  const durSeries = series.map((p) => p.durationMs);

  const cachedPct =
    usage.inputTokens > 0 ? Math.min(100, (usage.cachedInputTokens / usage.inputTokens) * 100) : 0;
  const writePct =
    usage.inputTokens > 0
      ? Math.min(100 - cachedPct, (usage.cacheWriteInputTokens / usage.inputTokens) * 100)
      : 0;

  kpiEl.innerHTML = `
    <div class="kpi-card ch-cyan">
      <div class="kpi-head"><span>${esc(t.kpiCacheHit)}</span><span class="kpi-tag">${esc(scopeTag)}</span></div>
      <div class="kpi-main-row">
        <div class="kpi-value accent">${useJob && job.hostManaged ? 'HOST' : fmtHitRate(usage.cacheHitRate)}</div>
        <div class="sparkline-box">${renderSparklineSvg(hitSeries, 'var(--argus-cyan)', 'hit', 100)}</div>
      </div>
      <div class="meter">
        <div class="meter-seg-cyan" style="width:${cachedPct.toFixed(1)}%"></div>
        <div class="meter-seg-purple" style="width:${writePct.toFixed(1)}%"></div>
      </div>
      <div class="kpi-sub">
        <span>${esc(t.kpiHit)} ${fmtCompact(usage.cachedInputTokens)}</span>
        <span>${esc(t.kpiMiss)} ${fmtCompact(usage.uncachedInputTokens)}</span>
      </div>
    </div>

    <div class="kpi-card ch-purple">
      <div class="kpi-head"><span>${esc(t.kpiInputTok)}</span><span class="kpi-tag">${useJob ? `${job.turns.length} ${t.kpiSteps}` : t.kpiCumInput}</span></div>
      <div class="kpi-main-row">
        <div class="kpi-value">${fmtCompact(usage.inputTokens)}</div>
        <div class="sparkline-box">${renderSparklineSvg(inSeries, 'var(--argus-purple)', 'in')}</div>
      </div>
      <div class="kpi-sub">
        <span>${esc(t.kpiExact)} ${fmtNum(usage.inputTokens)}</span>
        <span>Prompt</span>
      </div>
    </div>

    <div class="kpi-card ch-emerald">
      <div class="kpi-head"><span>${esc(t.kpiOutputTok)}</span><span class="kpi-tag">${esc(t.kpiTotal)} ${fmtCompact(usage.totalTokens)}</span></div>
      <div class="kpi-main-row">
        <div class="kpi-value">${fmtCompact(usage.outputTokens)}</div>
        <div class="sparkline-box">${renderSparklineSvg(outSeries, 'var(--argus-emerald)', 'out')}</div>
      </div>
      <div class="kpi-sub">
        <span>${esc(t.kpiReasoning)} ${fmtCompact(usage.reasoningOutputTokens)}</span>
        <span>${useJob && job.perfStats?.decodeTokPerSec ? `${job.perfStats.decodeTokPerSec} t/s` : 'Completion'}</span>
      </div>
    </div>

    <div class="kpi-card ch-amber">
      <div class="kpi-head"><span>${esc(t.kpiCmdTool)}</span><span class="kpi-tag">${runningCmds > 0 ? `${runningCmds} ${t.filterRunning}` : 'Exec'}</span></div>
      <div class="kpi-main-row">
        <div class="kpi-value">${fmtNum(totalCmds + totalTools)}</div>
        <div class="sparkline-box">${renderSparklineSvg(durSeries, 'var(--argus-amber)', 'dur')}</div>
      </div>
      <div class="kpi-sub">
        <span>Shell ${totalCmds} · Tool ${totalTools}</span>
        ${failedCmds > 0 ? `<span style="color:var(--argus-rose)">${esc(t.kpiFailed)} ${failedCmds}</span>` : `<span>${esc(t.kpiFiles)} ${useJob ? job.fileChanges.length : snapshot.jobs.reduce((a, b) => a + b.fileChangeCount, 0)}</span>`}
      </div>
    </div>
  `;
}

// ============================================================================
// Dispatch Drawer
// ============================================================================

function renderDrawer(): void {
  if (!showDispatchDrawer || !snapshot) {
    drawerHostEl.innerHTML = '';
    return;
  }

  const t = T();
  const s = snapshot.settings;
  const regAgents = getRegisteredAgents();
  if (!regAgents.includes(dispatchDraft.singleAgent)) {
    dispatchDraft.singleAgent = regAgents[0] ?? 'antigravity';
  }
  if (!regAgents.includes(dispatchDraft.parallelPrimary)) {
    dispatchDraft.parallelPrimary = regAgents[0] ?? 'antigravity';
  }
  if (
    dispatchDraft.parallelSecondary &&
    (!regAgents.includes(dispatchDraft.parallelSecondary) ||
      dispatchDraft.parallelSecondary === dispatchDraft.parallelPrimary)
  ) {
    dispatchDraft.parallelSecondary = '';
  }

  let bodyHtml = '';

  if (dispatchTab === 'smart') {
    const resolvedTarget =
      s.routingMode === 'fixed'
        ? s.defaultAgent
        : s.complexityRoutes[dispatchDraft.complexity].target;
    bodyHtml = `
      <div class="form-grid">
        <div class="field">
          <label for="f-cwd">${esc(t.labelWorkspace)}</label>
          <input id="f-cwd" class="input" value="${esc(dispatchDraft.cwd || snapshot.defaultWorkspace)}" />
        </div>
        <div class="field">
          <label for="f-comp">${esc(t.labelComplexity)}</label>
          <select id="f-comp" class="select">
            <option value="high" ${dispatchDraft.complexity === 'high' ? 'selected' : ''}>${esc(t.dispatchHighOpt)}</option>
            <option value="medium" ${dispatchDraft.complexity === 'medium' ? 'selected' : ''}>${esc(t.dispatchMediumOpt)}</option>
            <option value="low" ${dispatchDraft.complexity === 'low' ? 'selected' : ''}>${esc(t.dispatchLowOpt)}</option>
          </select>
        </div>
        <div class="field">
          <label for="f-perm">${esc(t.labelPerm)}</label>
          <select id="f-perm" class="select">
            <option value="read-only" ${dispatchDraft.permissionMode === 'read-only' ? 'selected' : ''}>read-only</option>
            <option value="workspace-write" ${dispatchDraft.permissionMode === 'workspace-write' ? 'selected' : ''}>workspace-write</option>
            <option value="danger-full-access" ${dispatchDraft.permissionMode === 'danger-full-access' ? 'selected' : ''}>danger-full-access</option>
          </select>
        </div>
      </div>
      <div class="session-note">
        ${esc(t.dispatchPreviewPrefix)}<strong>${s.routingMode === 'fixed' ? esc(t.dispatchFixedMode) : `${dispatchDraft.complexity.toUpperCase()} ${esc(t.dispatchCompMode)}`}</strong> → <strong>${esc(routeTargetLabel(resolvedTarget))}</strong>
      </div>
      <div class="field">
        <label for="f-prompt">${esc(t.labelPrompt)}</label>
        <textarea id="f-prompt" class="textarea">${esc(dispatchDraft.prompt)}</textarea>
      </div>
    `;
  } else if (dispatchTab === 'single') {
    const ag = dispatchDraft.singleAgent;
    bodyHtml = `
      <div class="form-grid">
        <div class="field">
          <label for="f-single-agent">${esc(t.dispatchTargetAgent)}</label>
          <select id="f-single-agent" class="select">
            ${regAgents
              .map(
                (id) =>
                  `<option value="${esc(id)}" ${ag === id ? 'selected' : ''}>${esc(agentFullLabel(id))}</option>`,
              )
              .join('')}
          </select>
        </div>
        <div class="field">
          <label for="f-cwd">${esc(t.labelWorkspace)}</label>
          <input id="f-cwd" class="input" value="${esc(dispatchDraft.cwd || snapshot.defaultWorkspace)}" />
        </div>
        <div class="field">
          <label for="f-perm">${esc(t.labelPerm)}</label>
          <select id="f-perm" class="select">
            <option value="read-only" ${dispatchDraft.permissionMode === 'read-only' ? 'selected' : ''}>read-only</option>
            <option value="workspace-write" ${dispatchDraft.permissionMode === 'workspace-write' ? 'selected' : ''}>workspace-write</option>
            <option value="danger-full-access" ${dispatchDraft.permissionMode === 'danger-full-access' ? 'selected' : ''}>danger-full-access</option>
          </select>
        </div>
      </div>
      ${renderModelAndEffortFields({
        modelSelectId: 'f-single-model',
        effortSelectId: 'f-single-effort',
        agentId: ag,
        modelValue: dispatchDraft.singleModel,
        effortValue: dispatchDraft.singleEffort,
      })}
      ${
        ag === 'codex'
          ? `<div class="check-row">
               <label class="check-pill"><input type="checkbox" id="f-worktree" ${dispatchDraft.worktree ? 'checked' : ''}/> Git Worktree</label>
               <label class="check-pill"><input type="checkbox" id="f-ephemeral" ${dispatchDraft.ephemeral ? 'checked' : ''}/> Ephemeral</label>
             </div>`
          : ag === 'hermes'
            ? `<div class="check-row">
                 <label class="check-pill"><input type="checkbox" id="f-worktree" ${dispatchDraft.worktree ? 'checked' : ''}/> Git Worktree</label>
               </div>`
            : ag === 'dsh'
              ? `<div class="field"><label for="f-add-dirs">${esc(t.labelAddDirs)}</label><input id="f-add-dirs" class="input" value="${esc(dispatchDraft.addDirs)}"/></div>`
              : ''
      }
      <div class="field">
        <label for="f-prompt">${esc(t.labelPrompt)}</label>
        <textarea id="f-prompt" class="textarea">${esc(dispatchDraft.prompt)}</textarea>
      </div>
    `;
  } else if (dispatchTab === 'parallel') {
    const p1 = dispatchDraft.parallelPrimary;
    const p2 = dispatchDraft.parallelSecondary;
    const secondaryOpts = regAgents.filter((id) => id !== p1);
    const hasWorktreeCapable = p1 === 'codex' || p2 === 'codex' || p1 === 'hermes' || p2 === 'hermes';
    bodyHtml = `
      <div class="form-grid">
        <div class="field">
          <label for="f-cwd">${esc(t.labelWorkspace)}</label>
          <input id="f-cwd" class="input" value="${esc(dispatchDraft.cwd || snapshot.defaultWorkspace)}" />
        </div>
        <div class="field">
          <label for="f-perm">${esc(t.labelPerm)} (${esc(t.parallelHint)})</label>
          <select id="f-perm" class="select">
            <option value="read-only" ${dispatchDraft.permissionMode === 'read-only' ? 'selected' : ''}>read-only</option>
            <option value="workspace-write" ${dispatchDraft.permissionMode === 'workspace-write' ? 'selected' : ''}>workspace-write</option>
          </select>
        </div>
      </div>
      <div class="dual-agent-row">
        <div class="field">
          <label for="f-par-1">${esc(t.settingsPrimaryAgent)}</label>
          <select id="f-par-1" class="select">
            ${regAgents
              .map(
                (id) =>
                  `<option value="${esc(id)}" ${p1 === id ? 'selected' : ''}>${esc(agentFullLabel(id))}</option>`,
              )
              .join('')}
          </select>
        </div>
        <div class="field">
          <label for="f-par-2">${esc(t.settingsSecondaryAgent)}</label>
          <select id="f-par-2" class="select">
            <option value="" ${p2 === '' ? 'selected' : ''}>${esc(t.settingsSecondaryNone)}</option>
            ${secondaryOpts
              .map(
                (id) =>
                  `<option value="${esc(id)}" ${p2 === id ? 'selected' : ''}>${esc(agentFullLabel(id))}</option>`,
              )
              .join('')}
          </select>
        </div>
      </div>
      ${
        hasWorktreeCapable
          ? `<div class="check-row"><label class="check-pill"><input type="checkbox" id="f-worktree" ${dispatchDraft.worktree ? 'checked' : ''}/> Git Worktree</label></div>`
          : ''
      }
      <div class="field">
        <label for="f-prompt">${esc(t.labelPrompt)}</label>
        <textarea id="f-prompt" class="textarea">${esc(dispatchDraft.prompt)}</textarea>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="blueprint-grid">
        ${BLUEPRINTS.map(
          (bp) => `
          <button type="button" class="blueprint-card ${selectedBlueprintId === bp.id ? 'selected' : ''}" data-bp-id="${esc(bp.id)}">
            <div class="blueprint-title">
              <span>${esc(uiLang === 'en' ? bp.titleEn : bp.titleZh)}</span>
              <span class="badge cyan">${esc(bp.badge)}</span>
            </div>
            <div class="blueprint-desc">${esc(uiLang === 'en' ? bp.descEn : bp.descZh)}</div>
          </button>
        `,
        ).join('')}
      </div>
      <div class="form-grid">
        <div class="field">
          <label for="f-cwd">${esc(t.labelWorkspace)}</label>
          <input id="f-cwd" class="input" value="${esc(dispatchDraft.cwd || snapshot.defaultWorkspace)}" />
        </div>
      </div>
      <div class="field">
        <label for="f-bp-topic">${esc(t.dispatchBlueprintTopic)}</label>
        <textarea id="f-bp-topic" class="textarea" placeholder="${esc(t.dispatchBlueprintPlaceholder)}">${esc(dispatchDraft.blueprintTopic)}</textarea>
      </div>
    `;
  }

  drawerHostEl.innerHTML = `
    <form id="dispatch-form" class="drawer">
      <div class="drawer-header">
        <div class="seg" role="tablist">
          <button type="button" data-dtab="smart" class="${dispatchTab === 'smart' ? 'active' : ''}">${esc(t.dispatchTabSmart)}</button>
          <button type="button" data-dtab="single" class="${dispatchTab === 'single' ? 'active' : ''}">${esc(t.dispatchTabSingle)}</button>
          <button type="button" data-dtab="parallel" class="${dispatchTab === 'parallel' ? 'active' : ''}">${esc(t.dispatchTabParallel)}</button>
          <button type="button" data-dtab="blueprint" class="${dispatchTab === 'blueprint' ? 'active' : ''}">${esc(t.dispatchTabBlueprint)}</button>
        </div>
        <button type="button" id="btn-close-drawer" class="btn btn-ghost btn-sm">${esc(t.btnClose)}</button>
      </div>
      ${bodyHtml}
      <div class="drawer-footer">
        <label class="check-pill" style="padding:3px 8px;font-size:11px">
          <input type="checkbox" id="f-bypass" ${dispatchDraft.bypassLimit ? 'checked' : ''}/> ${esc(t.labelBypassLimit)}
        </label>
        <button type="submit" class="btn btn-primary" ${busyAction ? 'disabled' : ''}>
          ${esc(busyAction ? t.dispatchSubmitting : dispatchTab === 'blueprint' ? t.dispatchRunBlueprint : t.dispatchSubmit)}
        </button>
      </div>
    </form>
  `;

  drawerHostEl.querySelectorAll<HTMLElement>('[data-dtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      dispatchTab = btn.dataset.dtab as DispatchTab;
      renderDrawer();
    });
  });

  drawerHostEl.querySelectorAll<HTMLElement>('[data-bp-id]').forEach((card) => {
    card.addEventListener('click', () => {
      selectedBlueprintId = card.dataset.bpId || BLUEPRINTS[0].id;
      renderDrawer();
    });
  });

  (document.getElementById('f-cwd') as HTMLInputElement | null)?.addEventListener('input', (e) => {
    dispatchDraft.cwd = (e.target as HTMLInputElement).value;
  });
  (document.getElementById('f-comp') as HTMLSelectElement | null)?.addEventListener('change', (e) => {
    dispatchDraft.complexity = (e.target as HTMLSelectElement).value as ComplexityLevel;
    renderDrawer();
  });
  (document.getElementById('f-perm') as HTMLSelectElement | null)?.addEventListener('change', (e) => {
    dispatchDraft.permissionMode = (e.target as HTMLSelectElement).value as PermissionMode;
  });
  (document.getElementById('f-single-agent') as HTMLSelectElement | null)?.addEventListener('change', (e) => {
    dispatchDraft.singleAgent = (e.target as HTMLSelectElement).value as BuiltInAgentId;
    dispatchDraft.singleModel = '';
    dispatchDraft.singleEffort = '';
    renderDrawer();
  });
  (document.getElementById('f-single-model') as HTMLSelectElement | null)?.addEventListener('change', (e) => {
    dispatchDraft.singleModel = (e.target as HTMLSelectElement).value;
    dispatchDraft.singleEffort = '';
    renderDrawer();
  });
  (document.getElementById('f-single-effort') as HTMLSelectElement | null)?.addEventListener('change', (e) => {
    dispatchDraft.singleEffort = (e.target as HTMLSelectElement).value;
  });
  (document.getElementById('f-worktree') as HTMLInputElement | null)?.addEventListener('change', (e) => {
    dispatchDraft.worktree = (e.target as HTMLInputElement).checked;
  });
  (document.getElementById('f-ephemeral') as HTMLInputElement | null)?.addEventListener('change', (e) => {
    dispatchDraft.ephemeral = (e.target as HTMLInputElement).checked;
  });
  (document.getElementById('f-add-dirs') as HTMLInputElement | null)?.addEventListener('input', (e) => {
    dispatchDraft.addDirs = (e.target as HTMLInputElement).value;
  });
  (document.getElementById('f-par-1') as HTMLSelectElement | null)?.addEventListener('change', (e) => {
    dispatchDraft.parallelPrimary = (e.target as HTMLSelectElement).value as BuiltInAgentId;
    if (dispatchDraft.parallelSecondary === dispatchDraft.parallelPrimary) {
      dispatchDraft.parallelSecondary = '';
    }
    renderDrawer();
  });
  (document.getElementById('f-par-2') as HTMLSelectElement | null)?.addEventListener('change', (e) => {
    dispatchDraft.parallelSecondary = (e.target as HTMLSelectElement).value as BuiltInAgentId | '';
    renderDrawer();
  });
  (document.getElementById('f-prompt') as HTMLTextAreaElement | null)?.addEventListener('input', (e) => {
    dispatchDraft.prompt = (e.target as HTMLTextAreaElement).value;
  });
  (document.getElementById('f-bp-topic') as HTMLTextAreaElement | null)?.addEventListener('input', (e) => {
    dispatchDraft.blueprintTopic = (e.target as HTMLTextAreaElement).value;
  });
  (document.getElementById('f-bypass') as HTMLInputElement | null)?.addEventListener('change', (e) => {
    dispatchDraft.bypassLimit = (e.target as HTMLInputElement).checked;
  });

  document.getElementById('btn-close-drawer')?.addEventListener('click', () => {
    showDispatchDrawer = false;
    renderDrawer();
    renderTelemetryStrip();
  });

  document.getElementById('dispatch-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    void handleDispatchSubmit();
  });
}

// ============================================================================
// View Router
// ============================================================================

function renderActiveView(): void {
  if (activeView === 'overview') renderOverviewView();
  else if (activeView === 'processes') renderProcessesView();
  else if (activeView === 'routing') renderRoutingView();
  else renderSessionsView();
}

// ============================================================================
// Overview View
// ============================================================================

function mountOverviewLayout(): void {
  if (overviewMounted) return;
  overviewMounted = true;
  lastResumeJobId = null;
  const t = T();

  viewHostEl.innerHTML = `
    <section class="workspace">
      <aside class="panel">
        <div class="panel-header">
          <div class="panel-title">${esc(t.queueTitle)} <span id="job-count" class="badge">0</span></div>
          <button id="btn-clear-finished" class="btn btn-ghost btn-sm" type="button">${esc(t.clearHistory)}</button>
        </div>
        <div id="queue-filters" class="queue-filter-bar"></div>
        <div id="job-list" class="job-list"></div>
      </aside>
      <section class="panel">
        <div id="detail-header" class="panel-header"></div>
        <div class="detail-body">
          <div id="detail-dynamic"></div>
          <div id="resume-host"></div>
        </div>
      </section>
    </section>
  `;

  jobListEl = document.getElementById('job-list');
  jobCountEl = document.getElementById('job-count');
  queueFilterEl = document.getElementById('queue-filters');
  detailHeaderEl = document.getElementById('detail-header');
  detailDynamicEl = document.getElementById('detail-dynamic');
  resumeHostEl = document.getElementById('resume-host');

  document.getElementById('btn-clear-finished')?.addEventListener('click', () => {
    void handleClearFinished();
  });

  queueFilterEl?.addEventListener('click', (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-qfilter]');
    if (!chip?.dataset.qfilter) return;
    queueAgentFilter = chip.dataset.qfilter as AgentFilter;
    renderQueueFilters();
    renderJobList();
  });

  jobListEl?.addEventListener('click', (e) => {
    const batchBtn = (e.target as HTMLElement).closest<HTMLElement>('[data-open-batch]');
    if (batchBtn?.dataset.openBatch) {
      e.stopPropagation();
      compareBatchId = batchBtn.dataset.openBatch;
      void fetchSnapshot(undefined, false, compareBatchId);
      return;
    }
    const item = (e.target as HTMLElement).closest<HTMLElement>('[data-job-id]');
    if (!item?.dataset.jobId) return;
    compareBatchId = null;
    const nextId = item.dataset.jobId;
    if (nextId !== selectedJobId) {
      selectedJobId = nextId;
      showHandoffPanelForJob = null;
      void fetchSnapshot(nextId, false, null);
    } else {
      renderDetailHeader();
      renderDetailDynamic();
    }
  });

  detailHeaderEl?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!btn) return;
    const act = btn.dataset.action;
    if (act === 'close-compare') {
      compareBatchId = null;
      renderDetailHeader();
      renderDetailDynamic();
      return;
    }
    const job = snapshot?.selectedJob;
    if (!job) return;
    if (act === 'cancel-job') {
      void handleCancelJob(job.id);
    } else if (act === 'toggle-handoff') {
      showHandoffPanelForJob = showHandoffPanelForJob === job.id ? null : job.id;
      const reg = getRegisteredAgents();
      handoffTarget = reg.find((id) => id !== job.agentId) ?? reg[0] ?? 'antigravity';
      handoffModel = '';
      handoffEffort = '';
      handoffInstruction = '';
      renderDetailDynamic();
    } else if (act === 'attach-context') {
      void handleAttachContext(job);
    } else if (act === 'send-summary') {
      void handleSendSummary(job);
    } else if (act === 'open-batch-compare' && job.batchId) {
      compareBatchId = job.batchId;
      void fetchSnapshot(job.id, false, job.batchId);
    }
  });

  detailDynamicEl?.addEventListener('click', (e) => {
    const toggleDetails = (e.target as HTMLElement).closest<HTMLElement>('[data-toggle-details]');
    if (toggleDetails?.dataset.toggleDetails) {
      const jid = toggleDetails.dataset.toggleDetails;
      if (expandedDetailJobs.has(jid)) expandedDetailJobs.delete(jid);
      else expandedDetailJobs.add(jid);
      renderDetailDynamic();
      return;
    }

    const tabBtn = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]');
    if (tabBtn?.dataset.tab) {
      activeTab = tabBtn.dataset.tab as DetailTab;
      renderDetailDynamic();
      return;
    }

    const cmdToggle = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd-toggle]');
    if (cmdToggle?.dataset.cmdToggle) {
      const id = cmdToggle.dataset.cmdToggle;
      if (expandedCommands.has(id)) expandedCommands.delete(id);
      else expandedCommands.add(id);
      renderDetailDynamic();
      return;
    }

    const toolToggle = (e.target as HTMLElement).closest<HTMLElement>('[data-tool-toggle]');
    if (toolToggle?.dataset.toolToggle) {
      const id = toolToggle.dataset.toolToggle;
      if (expandedTools.has(id)) expandedTools.delete(id);
      else expandedTools.add(id);
      renderDetailDynamic();
      return;
    }

    const fileBtn = (e.target as HTMLElement).closest<HTMLElement>('[data-open-file]');
    if (fileBtn?.dataset.openFile) {
      void openWorkspaceFile(fileBtn.dataset.openFile);
      return;
    }

    const jumpJob = (e.target as HTMLElement).closest<HTMLElement>('[data-jump-job]');
    if (jumpJob?.dataset.jumpJob) {
      compareBatchId = null;
      selectedJobId = jumpJob.dataset.jumpJob;
      void fetchSnapshot(selectedJobId, false, null);
      return;
    }

    const cancelHandoff = (e.target as HTMLElement).closest<HTMLElement>('[data-handoff-cancel]');
    if (cancelHandoff) {
      showHandoffPanelForJob = null;
      renderDetailDynamic();
      return;
    }

    const submitHandoff = (e.target as HTMLElement).closest<HTMLElement>('[data-handoff-submit]');
    if (submitHandoff && snapshot?.selectedJob) {
      void handleHandoffSubmit(snapshot.selectedJob);
    }
  });

  detailDynamicEl?.addEventListener('change', (e) => {
    const el = e.target as HTMLElement;
    if (el.id === 'handoff-target') {
      handoffTarget = (el as HTMLSelectElement).value as BuiltInAgentId;
      handoffModel = '';
      handoffEffort = '';
      renderDetailDynamic();
    } else if (el.id === 'handoff-perm') {
      handoffPerm = (el as HTMLSelectElement).value as PermissionMode;
    } else if (el.id === 'handoff-model') {
      handoffModel = (el as HTMLSelectElement).value;
      handoffEffort = '';
      renderDetailDynamic();
    } else if (el.id === 'handoff-effort') {
      handoffEffort = (el as HTMLSelectElement).value;
    }
  });

  detailDynamicEl?.addEventListener('input', (e) => {
    const el = e.target as HTMLElement;
    if (el.id === 'handoff-instruction') handoffInstruction = (el as HTMLTextAreaElement).value;
  });
}

function renderOverviewView(): void {
  mountOverviewLayout();
  renderQueueFilters();
  renderJobList();
  renderDetailHeader();
  renderDetailDynamic();
  renderResumeBar();
}

function getFilterableAgentIds(): BuiltInAgentId[] {
  const set = new Set<BuiltInAgentId>(getRegisteredAgents());
  for (const j of snapshot?.jobs ?? []) {
    if (ALL_AGENT_IDS.includes(j.agentId as BuiltInAgentId)) {
      set.add(j.agentId as BuiltInAgentId);
    }
  }
  return ALL_AGENT_IDS.filter((id) => set.has(id));
}

function renderQueueFilters(): void {
  if (!queueFilterEl) return;
  const t = T();
  const chips: Array<{ id: AgentFilter; label: string }> = [
    { id: 'all', label: t.filterAll },
    ...getFilterableAgentIds().map((id) => ({ id, label: agentShortLabel(id) })),
  ];
  queueFilterEl.innerHTML = chips
    .map(
      (c) =>
        `<button type="button" class="filter-chip ${queueAgentFilter === c.id ? 'active' : ''}" data-qfilter="${c.id}">${esc(c.label)}</button>`,
    )
    .join('');
}

function renderJobList(): void {
  if (!jobListEl || !jobCountEl) return;
  const t = T();
  const all = snapshot?.jobs ?? [];
  const jobs =
    queueAgentFilter === 'all' ? all : all.filter((j) => j.agentId === queueAgentFilter);
  jobCountEl.textContent = String(jobs.length);

  if (jobs.length === 0) {
    jobListEl.innerHTML = `<div class="empty">${esc(t.queueEmpty)}<br/><span style="font-size:11px">${esc(t.queueEmptySub)}</span></div>`;
    return;
  }

  const batchSizes = new Map<string, number>();
  for (const b of snapshot?.batches ?? []) {
    batchSizes.set(b.batchId, b.jobIds.length);
  }

  jobListEl.innerHTML = jobs
    .map((j) => {
      const isActive = j.id === selectedJobId && !compareBatchId;
      const compBadge = j.complexity
        ? `<span class="badge comp-${j.complexity}">${j.complexity === 'high' ? 'H' : j.complexity === 'medium' ? 'M' : 'L'}</span>`
        : '';
      const bSize = j.batchId ? batchSizes.get(j.batchId) ?? 0 : 0;
      const batchBadge =
        bSize > 1 && j.batchId
          ? `<span class="badge purple" data-open-batch="${esc(j.batchId)}">${esc(t.compareBadge(bSize))}</span>`
          : '';
      return `
        <button type="button" class="job-item ${isActive ? 'active' : ''}" data-job-id="${esc(j.id)}">
          <div class="job-item-top">
            <span class="status-dot ${esc(j.status)}"></span>
            <span class="badge agent-${esc(j.agentId)}">${esc(agentShortLabel(j.agentId))}</span>
            ${compBadge}
            <span class="job-title" title="${esc(j.title)}">${esc(j.title)}</span>
            ${batchBadge}
          </div>
          <div class="job-meta">
            <span>${esc(j.workspaceName)} · ${j.commandCount} cmd</span>
            <span>${j.hostManaged ? 'Host' : `${fmtCompact(j.usage.totalTokens)} tok`} · ${fmtDuration(j.durationMs)}</span>
          </div>
        </button>
      `;
    })
    .join('');
}

function renderDetailHeader(): void {
  if (!detailHeaderEl) return;
  const t = T();
  if (compareBatchId) {
    const count = snapshot?.selectedBatchJobs?.length ?? 0;
    detailHeaderEl.innerHTML = `
      <div class="panel-title">
        <span class="badge purple">${esc(t.batchCompareTitle)}</span>
        <span style="font-family:var(--font-mono);font-size:11px">${esc(compareBatchId)} (${count})</span>
      </div>
      <button type="button" class="btn btn-sm" data-action="close-compare">${esc(t.backToSingle)}</button>
    `;
    return;
  }

  const job = snapshot?.selectedJob ?? null;
  if (!job) {
    detailHeaderEl.innerHTML = `<div class="panel-title">${esc(t.detailTitle)}</div>`;
    return;
  }

  const isRunning = job.status === 'running' || job.status === 'queued';
  const batchPeers =
    job.batchId && (snapshot?.selectedBatchJobs?.length ?? 0) > 1
      ? snapshot!.selectedBatchJobs.length
      : 0;

  detailHeaderEl.innerHTML = `
    <div class="panel-title">
      <span class="badge agent-${esc(job.agentId)}">${esc(agentShortLabel(job.agentId))}</span>
      <span class="badge ${esc(job.status)}">${esc(statusLabel(job.status))}</span>
      ${job.complexity ? `<span class="badge comp-${esc(job.complexity)}">${job.complexity.toUpperCase()}</span>` : ''}
      <span style="font-family:var(--font-mono);font-size:11px">${esc(job.id)}</span>
    </div>
    <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">
      ${batchPeers > 1 ? `<button type="button" class="btn btn-sm" data-action="open-batch-compare">${esc(t.btnCompareBatch(batchPeers))}</button>` : ''}
      ${isRunning ? `<button type="button" class="btn btn-danger btn-sm" data-action="cancel-job">${esc(t.btnCancel)}</button>` : ''}
      ${!isRunning ? `<button type="button" class="btn btn-sm" data-action="toggle-handoff">${esc(t.btnHandoff)}</button>` : ''}
      ${canUpdateContext ? `<button type="button" class="btn btn-sm" data-action="attach-context">${esc(t.btnAttachContext)}</button>` : ''}
      ${canSendMessage && !isRunning ? `<button type="button" class="btn btn-sm" data-action="send-summary">${esc(t.btnSendChat)}</button>` : ''}
    </div>
  `;
}

function renderBatchCompareView(jobs: SyzygyJob[]): string {
  const t = T();
  if (jobs.length === 0) return `<div class="empty">${esc(t.detailEmpty)}</div>`;
  const now = snapshot?.serverTime ?? Date.now();
  return `
    <div class="compare-grid">
      ${jobs
        .map((j) => {
          const elapsed = (j.completedAt ?? now) - (j.startedAt ?? j.createdAt);
          return `
            <div class="compare-col">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
                  <span class="badge agent-${esc(j.agentId)}">${esc(agentFullLabel(j.agentId))}</span>
                  <span class="badge ${esc(j.status)}">${esc(statusLabel(j.status))}</span>
                  ${j.complexity ? `<span class="badge comp-${esc(j.complexity)}">${j.complexity.toUpperCase()}</span>` : ''}
                </div>
                <button type="button" class="btn btn-ghost btn-sm" data-jump-job="${esc(j.id)}">${esc(t.convViewJob)}</button>
              </div>
              <div style="font-weight:650;font-size:12px">${esc(j.title)}</div>
              <div class="meta-chips">
                <span class="badge">${fmtDuration(elapsed)}</span>
                <span class="badge">${j.hostManaged ? 'Host' : `${fmtCompact(j.usage.totalTokens)} tok`}</span>
                ${!j.hostManaged ? `<span class="badge cyan">${esc(t.cacheLabel)} ${fmtHitRate(j.usage.cacheHitRate)}</span>` : ''}
                <span class="badge">${j.fileChanges.length} ${esc(t.fileCount)}</span>
              </div>
              ${j.errorMessage ? `<div class="alert">${esc(j.errorMessage)}</div>` : ''}
              <div class="response-box" style="max-height:260px">${esc(j.lastAgentMessage || (j.status === 'running' ? '…' : '—'))}</div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderDetailDynamic(): void {
  if (!detailDynamicEl) return;
  const t = T();
  if (compareBatchId) {
    detailDynamicEl.innerHTML = renderBatchCompareView(snapshot?.selectedBatchJobs ?? []);
    return;
  }

  const job = snapshot?.selectedJob ?? null;
  if (!job) {
    detailDynamicEl.innerHTML = `<div class="empty">${esc(t.detailEmpty)}</div>`;
    return;
  }

  const now = snapshot?.serverTime ?? Date.now();
  const elapsed = (job.completedAt ?? now) - (job.startedAt ?? job.createdAt);
  const modelLabel =
    job.hostManaged
      ? job.model && job.model !== 'host'
        ? job.model
        : 'Antigravity'
      : job.provider && job.model
        ? `${job.provider}/${job.model}`
        : job.model ?? 'default';

  const detailsOpen = expandedDetailJobs.has(job.id);
  const runningCmds = job.commands.filter((c) => c.status === 'in_progress').length;
  const runningTools = job.toolCalls.filter((tc) => tc.status === 'in_progress').length;

  let tabBody = '';
  if (detailsOpen) {
    if (activeTab === 'commands') tabBody = renderCommandsTab(job);
    else if (activeTab === 'tools') tabBody = renderToolsTab(job);
    else if (activeTab === 'performance') tabBody = renderPerformanceTab(job);
    else if (activeTab === 'timeline') tabBody = renderTimelineTab(job);
    else tabBody = renderFilesTab(job);
  }

  const handoffHtml =
    showHandoffPanelForJob === job.id
      ? `
        <div class="handoff-box">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <strong style="font-size:12px">${esc(t.handoffTitle)}</strong>
            <button type="button" class="btn btn-ghost btn-sm" data-handoff-cancel="1">${esc(t.btnCancelAction)}</button>
          </div>
          <div class="form-grid">
            <div class="field">
              <label for="handoff-target">${esc(t.handoffTarget)}</label>
              <select id="handoff-target" class="select">
                ${getRegisteredAgents()
                  .map(
                    (id) =>
                      `<option value="${esc(id)}" ${handoffTarget === id ? 'selected' : ''}>${esc(agentFullLabel(id))}</option>`,
                  )
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label for="handoff-perm">${esc(t.handoffPerm)}</label>
              <select id="handoff-perm" class="select">
                <option value="read-only" ${handoffPerm === 'read-only' ? 'selected' : ''}>read-only</option>
                <option value="workspace-write" ${handoffPerm === 'workspace-write' ? 'selected' : ''}>workspace-write</option>
                <option value="danger-full-access" ${handoffPerm === 'danger-full-access' ? 'selected' : ''}>danger-full-access</option>
              </select>
            </div>
          </div>
          ${renderModelAndEffortFields({
            modelSelectId: 'handoff-model',
            effortSelectId: 'handoff-effort',
            agentId: handoffTarget,
            modelValue: handoffModel,
            effortValue: handoffEffort,
          })}
          <div class="field">
            <label for="handoff-instruction">${esc(t.handoffInstruction)}</label>
            <textarea id="handoff-instruction" class="textarea" style="min-height:54px" placeholder="${esc(t.handoffPlaceholder)}">${esc(handoffInstruction)}</textarea>
          </div>
          <div style="display:flex;justify-content:flex-end">
            <button type="button" class="btn btn-primary btn-sm" data-handoff-submit="1">${esc(t.handoffSubmit)}</button>
          </div>
        </div>
      `
      : '';

  detailDynamicEl.innerHTML = `
    <div class="job-banner">
      <h3 class="job-banner-title">${esc(job.title)}</h3>
      <div class="meta-chips">
        <span class="badge">${esc(job.cwd)}</span>
        <span class="badge purple">${esc(modelLabel)}${job.reasoningEffort ? ` · ${esc(job.reasoningEffort)}` : ''}</span>
        <span class="badge">${esc(job.permissionMode)}</span>
        ${job.routingReason ? `<span class="badge cyan">${esc(job.routingReason)}</span>` : ''}
        ${job.sessionId ? `<span class="badge" title="${esc(job.sessionId)}">Session: ${esc(job.sessionId.slice(0, 12))}…</span>` : ''}
        <span class="badge">${fmtDuration(elapsed)}</span>
      </div>
      <div class="job-prompt-box">${esc(job.prompts[job.prompts.length - 1] ?? job.prompt)}</div>
      ${job.errorMessage ? `<div class="alert">${esc(job.errorMessage)}</div>` : ''}
      ${job.lastAgentMessage ? `<div class="response-box">${esc(job.lastAgentMessage)}</div>` : ''}
    </div>

    ${handoffHtml}

    <div class="details-disclosure">
      <button type="button" class="details-toggle-btn" data-toggle-details="${esc(job.id)}">
        <span class="details-toggle-left">
          <span>${esc(t.detailsHeader)}</span>
          <span class="badge ${runningCmds > 0 ? 'running' : ''}">${esc(t.cmdCount)} ${job.commands.length}</span>
          <span class="badge ${runningTools > 0 ? 'running' : ''}">${esc(t.toolCount)} ${job.toolCalls.length}</span>
          <span class="badge cyan">${esc(t.cacheLabel)} ${job.hostManaged ? 'Host' : fmtHitRate(job.usage.cacheHitRate)} · ${job.turns.length}</span>
          <span class="badge">${esc(t.eventCount)} ${job.timeline.length}</span>
          <span class="badge">${esc(t.fileCount)} ${job.fileChanges.length}</span>
        </span>
        <span class="details-toggle-right">${esc(detailsOpen ? t.detailsCollapse : t.detailsExpand)}</span>
      </button>
      ${
        detailsOpen
          ? `
        <div class="details-inner">
          <div class="tabs" role="tablist">
            <button type="button" class="tab-btn ${activeTab === 'commands' ? 'active' : ''}" data-tab="commands">
              ${esc(t.tabCommands)} <span class="badge ${runningCmds > 0 ? 'running' : ''}">${job.commands.length}</span>
            </button>
            <button type="button" class="tab-btn ${activeTab === 'tools' ? 'active' : ''}" data-tab="tools">
              ${esc(t.tabTools)} <span class="badge ${runningTools > 0 ? 'running' : ''}">${job.toolCalls.length}</span>
            </button>
            <button type="button" class="tab-btn ${activeTab === 'performance' ? 'active' : ''}" data-tab="performance">
              ${esc(t.tabPerf)} <span class="badge cyan">${job.turns.length}</span>
            </button>
            <button type="button" class="tab-btn ${activeTab === 'timeline' ? 'active' : ''}" data-tab="timeline">
              ${esc(t.tabTimeline)} <span class="badge">${job.timeline.length}</span>
            </button>
            <button type="button" class="tab-btn ${activeTab === 'files' ? 'active' : ''}" data-tab="files">
              ${esc(t.tabFiles)} <span class="badge">${job.fileChanges.length}</span>
            </button>
          </div>
          <div>${tabBody}</div>
        </div>
      `
          : ''
      }
    </div>
  `;
}

function renderCommandsTab(job: SyzygyJob): string {
  if (job.commands.length === 0) {
    return `<div class="empty">${uiLang === 'en' ? 'No shell commands recorded.' : '本次任务未执行 Shell 命令'}</div>`;
  }
  return `<div class="cmd-list">${job.commands.map((cmd) => renderCommandCard(cmd)).join('')}</div>`;
}

function renderCommandCard(cmd: CommandRecord): string {
  const open = expandedCommands.has(cmd.id);
  const badgeClass =
    cmd.status === 'in_progress'
      ? 'running'
      : cmd.status === 'failed' || (cmd.exitCode !== null && cmd.exitCode !== 0)
        ? 'failed'
        : 'completed';
  const badgeText =
    cmd.status === 'in_progress'
      ? `${(cmd.tool || 'shell').toUpperCase()} · RUN`
      : cmd.exitCode !== null
        ? `EXIT ${cmd.exitCode}`
        : cmd.status.toUpperCase();

  const outText = cmd.output
    ? `${cmd.outputTruncated ? '…(truncated)…\n' : ''}${cmd.output}`
    : cmd.status === 'in_progress'
      ? '(waiting for output…)'
      : '(no output)';

  return `
    <div class="cmd-card ${esc(cmd.status)}">
      <div class="cmd-header" data-cmd-toggle="${esc(cmd.id)}">
        <span class="badge ${badgeClass}">${esc(badgeText)}</span>
        <span class="cmd-line" title="${esc(cmd.command)}">${esc(cmd.command)}</span>
        <span class="cmd-meta">
          <span>${fmtDuration(cmd.durationMs)}</span>
          <span>${open ? '▾' : '▸'}</span>
        </span>
      </div>
      ${open ? `<pre class="cmd-output">${esc(outText)}</pre>` : ''}
    </div>
  `;
}

function renderToolsTab(job: SyzygyJob): string {
  if (job.toolCalls.length === 0) {
    return `<div class="empty">${uiLang === 'en' ? 'No tool calls recorded.' : '本次任务暂无工具调用记录'}</div>`;
  }
  return `<div class="cmd-list">${job.toolCalls.map((tc) => renderToolCard(tc)).join('')}</div>`;
}

function renderToolCard(tc: ToolCallRecord): string {
  const open = expandedTools.has(tc.id);
  const badgeClass =
    tc.status === 'in_progress' ? 'running' : tc.status === 'error' ? 'failed' : 'completed';
  return `
    <div class="cmd-card ${esc(tc.status)}">
      <div class="cmd-header" data-tool-toggle="${esc(tc.id)}">
        <span class="badge ${badgeClass}">${esc(tc.tool)}</span>
        <span class="cmd-line" title="${esc(tc.inputSummary)}">${esc(tc.inputSummary || '(no args)')}</span>
        <span class="cmd-meta">
          <span>${fmtDuration(tc.durationMs)}</span>
          <span>${open ? '▾' : '▸'}</span>
        </span>
      </div>
      ${open && tc.outputPreview ? `<pre class="cmd-output">${esc(tc.outputPreview)}</pre>` : ''}
    </div>
  `;
}

function renderContextPressureHtml(job: SyzygyJob): string {
  const cp = job.contextPressure;
  if (!cp) return '';
  const win = cp.contextWindow ?? 1_000_000;
  const used = cp.pressureTokens ?? cp.surfaceTokens;
  const pct = Math.min(100, (used / Math.max(1, win)) * 100);
  const sysPct = Math.min(100, (cp.systemTokens / Math.max(1, win)) * 100);
  const toolPct = Math.min(100 - sysPct, (cp.toolsTokens / Math.max(1, win)) * 100);
  const msgPct = Math.min(100 - sysPct - toolPct, (cp.messageTokens / Math.max(1, win)) * 100);

  return `
    <div class="ctx-bar-wrap">
      <div class="ctx-bar-head">
        <span>${uiLang === 'en' ? 'Context Pressure' : '上下文窗口压力'}</span>
        <span>${fmtCompact(used)} / ${fmtCompact(win)} (${pct.toFixed(2)}%)</span>
      </div>
      <div class="ctx-bar">
        <div class="meter-seg-purple" style="width:${Math.max(sysPct, cp.systemTokens > 0 ? 1 : 0).toFixed(2)}%"></div>
        <div class="meter-seg-amber" style="width:${Math.max(toolPct, cp.toolsTokens > 0 ? 1 : 0).toFixed(2)}%"></div>
        <div class="meter-seg-cyan" style="width:${Math.max(msgPct, cp.messageTokens > 0 ? 1 : 0).toFixed(2)}%"></div>
      </div>
    </div>
  `;
}

function renderPerformanceTab(job: SyzygyJob): string {
  if (job.hostManaged) {
    return `<div class="empty">${esc(T().agyHostManaged)}</div>`;
  }
  const series: TelemetryPoint[] = job.turns.map((t) => ({
    label: t.stepNumber ? `T${t.turnNumber}·S${t.stepNumber}` : `S${t.turnNumber}`,
    inputTokens: t.inputTokens,
    cachedTokens: t.cachedInputTokens,
    outputTokens: t.outputTokens,
    cacheHitRate: t.cacheHitRate ?? 0,
    durationMs: t.durationMs ?? 0,
  }));

  const chartCard = `
    <div class="perf-chart-card">
      <div class="perf-chart-head">
        <strong style="font-size:12px">${uiLang === 'en' ? 'Step Token & Cache Hit Curve' : '步级 Token & 缓存命中曲线'}</strong>
        <div class="perf-legend">
          <span class="legend-item"><span class="legend-swatch" style="background:var(--argus-purple)"></span>${uiLang === 'en' ? 'Input' : '总输入'}</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--argus-cyan)"></span>${uiLang === 'en' ? 'Cached' : '缓存命中'}</span>
        </div>
      </div>
      ${renderPerformanceGraph(series)}
      ${renderContextPressureHtml(job)}
    </div>
  `;

  if (job.turns.length === 0) {
    return `${chartCard}<div class="empty">${uiLang === 'en' ? 'No step token stats yet' : '暂无步级 Token 统计'}</div>`;
  }

  const rows = job.turns
    .map((t) => {
      const hitHeat =
        t.cacheHitRate === null
          ? 'heat-low'
          : t.cacheHitRate >= 70
            ? 'heat-cyan'
            : t.cacheHitRate >= 40
              ? 'heat-good'
              : 'heat-low';
      const inHeat =
        t.inputTokens >= 50_000 ? 'heat-high' : t.inputTokens >= 15_000 ? 'heat-med' : 'heat-low';
      return `
        <tr>
          <td style="font-family:var(--font-mono)">${t.stepNumber ? `T${t.turnNumber}·S${t.stepNumber}` : `S${t.turnNumber}`}</td>
          <td><span class="heat-cell ${inHeat}">${fmtNum(t.inputTokens)}</span></td>
          <td>${fmtNum(t.cachedInputTokens)}</td>
          <td><span class="heat-cell ${hitHeat}">${fmtHitRate(t.cacheHitRate)}</span></td>
          <td>${fmtNum(t.outputTokens)}</td>
          <td>${fmtNum(t.reasoningOutputTokens)}</td>
          <td>${fmtDuration(t.durationMs)}</td>
        </tr>
      `;
    })
    .join('');

  return `
    ${chartCard}
    <div class="argus-table-wrap">
      <table class="argus-table">
        <thead>
          <tr>
            <th>${uiLang === 'en' ? 'Step' : '步次'}</th>
            <th>${uiLang === 'en' ? 'Input' : '总输入'}</th>
            <th>${uiLang === 'en' ? 'Cached' : '缓存命中'}</th>
            <th>${uiLang === 'en' ? 'Hit %' : '命中率'}</th>
            <th>${uiLang === 'en' ? 'Output' : '输出'}</th>
            <th>${uiLang === 'en' ? 'Reasoning' : '推理'}</th>
            <th>${uiLang === 'en' ? 'Duration' : '耗时'}</th>
          </tr>
        </thead>
        <tbody>
          ${rows}
          <tr style="font-weight:700;background:var(--bg-mica)">
            <td>${uiLang === 'en' ? 'Total' : '合计'}</td>
            <td>${fmtNum(job.usage.inputTokens)}</td>
            <td>${fmtNum(job.usage.cachedInputTokens)}</td>
            <td><span class="heat-cell ${job.usage.cacheHitRate !== null && job.usage.cacheHitRate >= 50 ? 'heat-cyan' : 'heat-low'}">${fmtHitRate(job.usage.cacheHitRate)}</span></td>
            <td>${fmtNum(job.usage.outputTokens)}</td>
            <td>${fmtNum(job.usage.reasoningOutputTokens)}</td>
            <td>—</td>
          </tr>
        </tbody>
      </table>
    </div>
  `;
}

function renderTimelineTab(job: SyzygyJob): string {
  if (job.timeline.length === 0) {
    return `<div class="empty">${uiLang === 'en' ? 'No events yet' : '暂无事件记录'}</div>`;
  }
  const items = [...job.timeline].reverse();
  return `
    <div class="timeline">
      ${items
        .map((ev) => {
          const isMono = ev.kind === 'command' || ev.kind === 'turn_usage';
          return `
            <div class="tl-item ${esc(ev.kind)}">
              <div class="tl-head">
                <span class="tl-title">${esc(ev.title)}</span>
                <span class="tl-time">${fmtTime(ev.timestamp)}</span>
              </div>
              ${ev.detail ? `<div class="tl-detail ${isMono ? 'mono' : ''}">${esc(ev.detail)}</div>` : ''}
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderFilesTab(job: SyzygyJob): string {
  if (job.fileChanges.length === 0) {
    return `<div class="empty">${uiLang === 'en' ? 'No file changes recorded' : '本次任务暂无文件改动记录'}</div>`;
  }
  return `
    <div class="cmd-list">
      ${job.fileChanges
        .map(
          (f) => `
          <div class="file-chip">
            <button type="button" class="file-link" data-open-file="${esc(f.path)}">${esc(f.path)}</button>
            <span class="badge cyan">${esc(f.kind)}</span>
          </div>
        `,
        )
        .join('')}
    </div>
  `;
}

function renderResumeBar(): void {
  if (!resumeHostEl) return;
  const t = T();
  const job = compareBatchId ? null : snapshot?.selectedJob ?? null;
  const canResume = Boolean(
    job && !job.hostManaged && job.sessionId && job.status !== 'running' && job.status !== 'queued',
  );
  const nextKey = canResume && job ? `${job.id}:${uiLang}` : null;
  if (nextKey === lastResumeJobId) return;
  lastResumeJobId = nextKey;

  if (!canResume || !job) {
    resumeHostEl.innerHTML = '';
    return;
  }

  const draft = resumeDrafts.get(job.id) ?? '';
  resumeHostEl.innerHTML = `
    <form id="resume-form" class="resume-bar">
      <input id="resume-input" class="input" value="${esc(draft)}" placeholder="${esc(t.resumePlaceholder(agentShortLabel(job.agentId), job.sessionId!.slice(0, 12)))}" />
      <button type="submit" class="btn btn-primary">${esc(t.resumeSubmit)}</button>
    </form>
  `;

  const input = document.getElementById('resume-input') as HTMLInputElement;
  input.addEventListener('input', () => resumeDrafts.set(job.id, input.value));
  document.getElementById('resume-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const prompt = input.value.trim();
    if (!prompt) return;
    void handleResumeSubmit(job.id, prompt);
  });
}

// ============================================================================
// Processes View
// ============================================================================

function renderProcessesView(): void {
  overviewMounted = false;
  routingMounted = false;
  const t = T();
  const allJobs = snapshot?.jobs ?? [];
  const q = processSearch.trim().toLowerCase();

  const filtered = allJobs.filter((j) => {
    if (processAgentFilter !== 'all' && j.agentId !== processAgentFilter) return false;
    if (processStatusFilter === 'running' && j.status !== 'running' && j.status !== 'queued') return false;
    if (processStatusFilter === 'completed' && j.status !== 'completed') return false;
    if (processStatusFilter === 'failed' && j.status !== 'failed' && j.status !== 'interrupted') return false;
    if (q) {
      const hay = `${j.title} ${j.workspaceName} ${j.model ?? ''} ${j.agentId} ${j.id}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const rowsHtml =
    filtered.length === 0
      ? `<tr><td colspan="8"><div class="empty">${esc(t.noMatchProcess)}</div></td></tr>`
      : filtered
          .map((j) => {
            const tokHeat =
              j.usage.totalTokens >= 100_000
                ? 'heat-high'
                : j.usage.totalTokens >= 20_000
                  ? 'heat-med'
                  : 'heat-low';
            const hitHeat =
              j.usage.cacheHitRate === null
                ? 'heat-low'
                : j.usage.cacheHitRate >= 60
                  ? 'heat-cyan'
                  : j.usage.cacheHitRate >= 30
                    ? 'heat-good'
                    : 'heat-low';
            return `
              <tr class="clickable ${j.id === selectedJobId ? 'selected-row' : ''}" data-proc-job="${esc(j.id)}">
                <td><span class="badge agent-${esc(j.agentId)}">${esc(agentShortLabel(j.agentId))}</span></td>
                <td><span class="badge ${esc(j.status)}">${esc(statusLabel(j.status))}</span></td>
                <td>${j.complexity ? `<span class="badge comp-${esc(j.complexity)}">${j.complexity.toUpperCase()}</span>` : '—'}</td>
                <td style="max-width:220px;overflow:hidden;text-overflow:ellipsis">
                  <strong>${esc(j.title)}</strong>
                  <div style="font-size:10.5px;color:var(--text-tertiary)">${esc(j.workspaceName)} · ${esc(j.permissionMode)}</div>
                </td>
                <td style="font-family:var(--font-mono);font-size:11px">${esc(j.hostManaged ? (j.model && j.model !== 'host' ? j.model : 'host') : j.model ?? 'default')}</td>
                <td><span class="heat-cell ${tokHeat}">${j.hostManaged ? 'Host' : fmtCompact(j.usage.totalTokens)}</span></td>
                <td><span class="heat-cell ${hitHeat}">${j.hostManaged ? '—' : fmtHitRate(j.usage.cacheHitRate)}</span></td>
                <td style="font-family:var(--font-mono)">${fmtDuration(j.durationMs)}</td>
              </tr>
            `;
          })
          .join('');

  viewHostEl.innerHTML = `
    <section class="panel">
      <div class="panel-header">
        <div class="toolbar-row" style="width:100%">
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <div class="seg">
              <button type="button" data-pagent="all" class="${processAgentFilter === 'all' ? 'active' : ''}">${esc(t.filterAllAgents)}</button>
              ${getFilterableAgentIds()
                .map(
                  (id) =>
                    `<button type="button" data-pagent="${esc(id)}" class="${processAgentFilter === id ? 'active' : ''}">${esc(agentShortLabel(id))}</button>`,
                )
                .join('')}
            </div>
            <div class="seg">
              <button type="button" data-pstatus="all" class="${processStatusFilter === 'all' ? 'active' : ''}">${esc(t.filterAll)}</button>
              <button type="button" data-pstatus="running" class="${processStatusFilter === 'running' ? 'active' : ''}">${esc(t.filterRunning)}</button>
              <button type="button" data-pstatus="completed" class="${processStatusFilter === 'completed' ? 'active' : ''}">${esc(t.filterCompleted)}</button>
              <button type="button" data-pstatus="failed" class="${processStatusFilter === 'failed' ? 'active' : ''}">${esc(t.filterFailed)}</button>
            </div>
            <input id="proc-search" class="input search-input" value="${esc(processSearch)}" placeholder="${esc(t.searchPlaceholder)}" />
          </div>
          <button type="button" id="proc-clear-btn" class="btn btn-ghost btn-sm">${esc(t.clearProcesses)}</button>
        </div>
      </div>
      <div class="argus-table-wrap">
        <table class="argus-table">
          <thead>
            <tr>
              <th>${esc(t.colAgent)}</th>
              <th>${esc(t.colStatus)}</th>
              <th>${esc(t.colComplexity)}</th>
              <th>${esc(t.colTaskWorkspace)}</th>
              <th>${esc(t.colModel)}</th>
              <th>${esc(t.colTotalTok)}</th>
              <th>${esc(t.colCacheHit)}</th>
              <th>${esc(t.colDuration)}</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </section>
  `;

  const searchEl = document.getElementById('proc-search') as HTMLInputElement | null;
  searchEl?.addEventListener('input', () => {
    processSearch = searchEl.value;
    renderProcessesView();
    const nextSearch = document.getElementById('proc-search') as HTMLInputElement | null;
    if (nextSearch) {
      nextSearch.focus();
      nextSearch.setSelectionRange(nextSearch.value.length, nextSearch.value.length);
    }
  });

  document.getElementById('proc-clear-btn')?.addEventListener('click', () => {
    void handleClearFinished();
  });

  viewHostEl.querySelectorAll<HTMLElement>('[data-pagent]').forEach((b) => {
    b.addEventListener('click', () => {
      processAgentFilter = b.dataset.pagent as AgentFilter;
      renderProcessesView();
    });
  });
  viewHostEl.querySelectorAll<HTMLElement>('[data-pstatus]').forEach((b) => {
    b.addEventListener('click', () => {
      processStatusFilter = b.dataset.pstatus as StatusFilter;
      renderProcessesView();
    });
  });
  viewHostEl.querySelectorAll<HTMLElement>('[data-proc-job]').forEach((row) => {
    row.addEventListener('click', () => {
      const id = row.dataset.procJob;
      if (!id) return;
      selectedJobId = id;
      compareBatchId = null;
      activeView = 'overview';
      overviewMounted = false;
      renderNav();
      renderTopbar();
      void fetchSnapshot(id, false, null);
    });
  });
}

// ============================================================================
// Settings View (v2.0: Dual-Slot Pickers, High/Medium/Low, Connected-Only Limits, Manual Registration)
// ============================================================================

function renderAgentSlotOptions(
  selected: BuiltInAgentId | '',
  excludeId?: BuiltInAgentId,
  allowNone = false,
): string {
  const t = T();
  const reg = getRegisteredAgents();
  const list: BuiltInAgentId[] = [];
  for (const id of reg) {
    if (id !== excludeId) list.push(id);
  }
  if (selected && !list.includes(selected) && selected !== excludeId) {
    list.push(selected);
  }
  const noneOpt = allowNone
    ? `<option value="" ${selected === '' ? 'selected' : ''}>${esc(t.settingsSecondaryNone)}</option>`
    : '';
  const opts = list
    .map((id) => {
      const isReg = reg.includes(id);
      const label = isReg ? agentFullLabel(id) : `${agentFullLabel(id)}${t.unregisteredSuffix}`;
      return `<option value="${esc(id)}" ${selected === id ? 'selected' : ''}>${esc(label)}</option>`;
    })
    .join('');
  return `${noneOpt}${opts}`;
}

function getSlotModelValue(
  slot: SyzygySettings['complexityRoutes']['high'],
  ag: BuiltInAgentId,
): { modelVal: string; effortVal: string } {
  const pref = slot.agentModels?.[ag];
  if (ag === 'antigravity') {
    return {
      modelVal: pref?.model ?? slot.antigravityModel ?? '',
      effortVal: pref?.reasoningEffort ?? slot.antigravityReasoningEffort ?? '',
    };
  }
  if (ag === 'codex') {
    return {
      modelVal: pref?.model ?? slot.codexModel ?? '',
      effortVal: pref?.reasoningEffort ?? slot.codexReasoningEffort ?? '',
    };
  }
  if (ag === 'dsh') {
    const prov = pref?.provider ?? slot.dshProvider ?? '';
    const mod = pref?.model ?? slot.dshModel ?? '';
    return {
      modelVal: prov && mod ? `${prov}::${mod}` : '',
      effortVal: pref?.reasoningEffort ?? slot.dshReasoningEffort ?? '',
    };
  }
  return {
    modelVal: pref?.model ?? '',
    effortVal: pref?.reasoningEffort ?? '',
  };
}

function getFixedModelValue(
  s: SyzygySettings,
  ag: BuiltInAgentId,
): { modelVal: string; effortVal: string } {
  const pref = s.defaultAgentModels?.[ag];
  if (ag === 'antigravity') {
    return {
      modelVal: pref?.model ?? s.defaultAntigravityModel ?? '',
      effortVal: pref?.reasoningEffort ?? s.defaultAntigravityReasoningEffort ?? '',
    };
  }
  if (ag === 'codex') {
    return {
      modelVal: pref?.model ?? s.defaultCodexModel ?? '',
      effortVal: pref?.reasoningEffort ?? s.defaultCodexReasoningEffort ?? '',
    };
  }
  if (ag === 'dsh') {
    const prov = pref?.provider ?? s.defaultDshProvider ?? '';
    const mod = pref?.model ?? s.defaultDshModel ?? '';
    return {
      modelVal: prov && mod ? `${prov}::${mod}` : '',
      effortVal: pref?.reasoningEffort ?? s.defaultDshReasoningEffort ?? '',
    };
  }
  return {
    modelVal: pref?.model ?? '',
    effortVal: pref?.reasoningEffort ?? '',
  };
}

function renderDynamicSlotModelFields(
  slotKey: ComplexityLevel,
  slot: SyzygySettings['complexityRoutes']['high'],
): string {
  const agents = expandTargetAgents(slot.target);
  const showTag = agents.length > 1;
  return agents
    .map((ag) => {
      const { modelVal, effortVal } = getSlotModelValue(slot, ag);
      return renderModelAndEffortFields({
        modelSelectId: `cfg-${slotKey}-${ag}-model`,
        effortSelectId: `cfg-${slotKey}-${ag}-effort`,
        agentId: ag,
        modelValue: modelVal,
        effortValue: effortVal,
        showAgentTag: showTag,
      });
    })
    .join('');
}

function renderFixedAgentModelFields(s: SyzygySettings): string {
  const agents = expandTargetAgents(s.defaultAgent);
  const showTag = agents.length > 1;
  return agents
    .map((ag) => {
      const { modelVal, effortVal } = getFixedModelValue(s, ag);
      return renderModelAndEffortFields({
        modelSelectId: `cfg-def-${ag}-model`,
        effortSelectId: `cfg-def-${ag}-effort`,
        agentId: ag,
        modelValue: modelVal,
        effortValue: effortVal,
        showAgentTag: showTag,
      });
    })
    .join('');
}

function formatLocalizedLimitSummary(agentId: BuiltInAgentId): string {
  if (!snapshot) return '';
  const en = uiLang === 'en';
  const guard = snapshot.settings.usageGuard;
  const now = snapshot.serverTime;
  const ag = snapshot.agents[agentId];

  if (agentId === 'antigravity') {
    return en ? 'Host built-in (no external CLI limit)' : '宿主内置（不受外部 CLI 额度限制）';
  }
  if (!ag?.registered) {
    return '—';
  }

  if (agentId === 'codex') {
    const q = ag.codexQuota;
    const pUsed = q?.primary
      ? q.primary.resetsAt && q.primary.resetsAt <= now
        ? 0
        : q.primary.usedPercent
      : null;
    const sUsed = q?.secondary
      ? q.secondary.resetsAt && q.secondary.resetsAt <= now
        ? 0
        : q.secondary.usedPercent
      : null;
    const parts: string[] = [];
    if (pUsed !== null) parts.push(`5h: ${pUsed}%`);
    if (sUsed !== null) parts.push(`7d: ${sUsed}%`);
    const metrics = parts.length > 0 ? parts.join(' · ') : en ? 'No local quota snapshot' : '暂无本地配额采样';

    if (!guard.enabled || !guard.codex.enabled) {
      return en ? `Limit disabled (${metrics})` : `未启用限额 (${metrics})`;
    }

    const violations: string[] = [];
    if (guard.codex.maxPrimaryPercent !== null && pUsed !== null && pUsed >= guard.codex.maxPrimaryPercent) {
      violations.push(
        en
          ? `5h usage ${pUsed}% reached cap ${guard.codex.maxPrimaryPercent}%`
          : `5h 用量 ${pUsed}% 已达上限 ${guard.codex.maxPrimaryPercent}%`,
      );
    }
    if (guard.codex.maxSecondaryPercent !== null && sUsed !== null && sUsed >= guard.codex.maxSecondaryPercent) {
      violations.push(
        en
          ? `7d usage ${sUsed}% reached cap ${guard.codex.maxSecondaryPercent}%`
          : `7d 用量 ${sUsed}% 已达上限 ${guard.codex.maxSecondaryPercent}%`,
      );
    }
    if (violations.length > 0) return violations.join(en ? '; ' : '；');
    return en ? `Within limit (${metrics})` : `配额正常 (${metrics})`;
  }

  if (agentId === 'dsh') {
    const du = ag.dshUsage;
    const bal = du?.balances?.[0] ?? null;
    const curCode = bal?.currency ?? du?.currency ?? '';
    const cur = curCode ? `${curCode} ` : '';
    const est = du?.estimated ? '≈' : '';
    const todayCost = du?.todayCost ?? 0;
    const monthCost = du?.monthCost ?? 0;

    const parts: string[] = [
      en ? `Today ${est}${cur}${todayCost.toFixed(2)}` : `今日 ${est}${cur}${todayCost.toFixed(2)}`,
      en ? `Month ${est}${cur}${monthCost.toFixed(2)}` : `本月 ${est}${cur}${monthCost.toFixed(2)}`,
    ];
    if (bal?.totalBalance) {
      parts.push(en ? `Balance ${cur}${bal.totalBalance}` : `余额 ${cur}${bal.totalBalance}`);
    }
    const metrics = parts.join(' · ');

    if (!guard.enabled || !guard.dsh.enabled) {
      return en ? `Budget limit disabled (${metrics})` : `未启用费用限制 (${metrics})`;
    }

    const violations: string[] = [];
    if (guard.dsh.maxDailyCost !== null && todayCost >= guard.dsh.maxDailyCost) {
      violations.push(
        en
          ? `Daily cost ${cur}${todayCost.toFixed(2)} reached cap ${guard.dsh.maxDailyCost}`
          : `当日费用 ${cur}${todayCost.toFixed(2)} 已达上限 ${guard.dsh.maxDailyCost}`,
      );
    }
    if (guard.dsh.maxMonthlyCost !== null && monthCost >= guard.dsh.maxMonthlyCost) {
      violations.push(
        en
          ? `Monthly cost ${cur}${monthCost.toFixed(2)} reached cap ${guard.dsh.maxMonthlyCost}`
          : `本月费用 ${cur}${monthCost.toFixed(2)} 已达上限 ${guard.dsh.maxMonthlyCost}`,
      );
    }
    if (
      guard.dsh.minBalance !== null &&
      bal?.numericBalance !== null &&
      bal !== null &&
      bal.numericBalance <= guard.dsh.minBalance
    ) {
      violations.push(
        en
          ? `Balance ${cur}${bal.numericBalance.toFixed(2)} below floor ${guard.dsh.minBalance}`
          : `账户余额 ${cur}${bal.numericBalance.toFixed(2)} 低于保护线 ${guard.dsh.minBalance}`,
      );
    }
    if (violations.length > 0) return violations.join(en ? '; ' : '；');
    return en ? `Within budget (${metrics})` : `费用正常 (${metrics})`;
  }

  // Generic CLI agent
  const gu = ag.genericUsage;
  const bal = gu?.balance ?? null;
  const jobs = gu?.todayJobs ?? 0;
  const toks = gu?.todayTokens ?? 0;
  const cost = gu?.todayCostUsd ?? 0;
  const parts = [
    en ? `Today ${jobs} jobs` : `今日 ${jobs} 次`,
    `${fmtCompact(toks)} tok`,
  ];
  if (cost > 0) parts.push(`$${cost.toFixed(2)}`);
  if (bal?.totalBalance) {
    const bCur = bal.currency ? `${bal.currency} ` : '';
    parts.push(en ? `Balance ${bCur}${bal.totalBalance}` : `余额 ${bCur}${bal.totalBalance}`);
  } else if (bal?.quotaWindows?.length) {
    const w = bal.quotaWindows[0];
    parts.push(`${w.label}: ${w.usedPercent}%`);
  }
  const metrics = parts.join(' · ');

  const cfg = isGenericCliAgentId(agentId) ? guard.cliAgents?.[agentId] : undefined;
  if (!guard.enabled || !cfg?.enabled) {
    return en ? `Limit disabled (${metrics})` : `未启用限额 (${metrics})`;
  }
  const violations: string[] = [];
  if (cfg.maxDailyJobs !== null && jobs >= cfg.maxDailyJobs) {
    violations.push(en ? `Jobs ${jobs} >= ${cfg.maxDailyJobs}` : `今日任务 ${jobs} 已达上限 ${cfg.maxDailyJobs}`);
  }
  if (cfg.maxDailyTokens !== null && toks >= cfg.maxDailyTokens) {
    violations.push(
      en
        ? `Tokens ${fmtCompact(toks)} >= ${fmtCompact(cfg.maxDailyTokens)}`
        : `今日 Token ${fmtCompact(toks)} 已达上限 ${fmtCompact(cfg.maxDailyTokens)}`,
    );
  }
  if (cfg.maxDailyCostUsd !== null && cost >= cfg.maxDailyCostUsd) {
    violations.push(en ? `Cost $${cost.toFixed(2)} >= $${cfg.maxDailyCostUsd}` : `今日费用 $${cost.toFixed(2)} 已达上限 $${cfg.maxDailyCostUsd}`);
  }
  if (
    cfg.minBalance !== null &&
    cfg.minBalance !== undefined &&
    bal?.numericBalance !== null &&
    bal?.numericBalance !== undefined &&
    bal.numericBalance <= cfg.minBalance
  ) {
    const bCur = bal.currency ? `${bal.currency} ` : '';
    violations.push(
      en
        ? `Balance ${bCur}${bal.numericBalance.toFixed(2)} below floor ${cfg.minBalance}`
        : `账户余额 ${bCur}${bal.numericBalance.toFixed(2)} 低于保护线 ${cfg.minBalance}`,
    );
  }
  if (violations.length > 0) return violations.join(en ? '; ' : '；');
  return en ? `Within limit (${metrics})` : `用量正常 (${metrics})`;
}

function renderComplexityCard(
  slotKey: ComplexityLevel,
  title: string,
  badgeText: string,
  highlightClass: string,
  slot: SyzygySettings['complexityRoutes']['high'],
): string {
  const t = T();
  const [primary, secondary] = expandTargetAgents(slot.target);
  return `
    <div class="setting-card ${highlightClass}">
      <div class="setting-card-head">
        <span>${esc(title)}</span>
        <span class="badge comp-${slotKey}">${esc(badgeText)}</span>
      </div>
      <div class="dual-agent-row">
        <div class="field">
          <label for="cfg-${slotKey}-agent1">${esc(t.settingsPrimaryAgent)}</label>
          <select id="cfg-${slotKey}-agent1" class="select">
            ${renderAgentSlotOptions(primary)}
          </select>
        </div>
        <div class="field">
          <label for="cfg-${slotKey}-agent2">${esc(t.settingsSecondaryAgent)}</label>
          <select id="cfg-${slotKey}-agent2" class="select">
            ${renderAgentSlotOptions(secondary ?? '', primary, true)}
          </select>
        </div>
      </div>
      <div class="field">
        <label for="cfg-${slotKey}-perm">${esc(t.settingsDefaultPerm)}</label>
        <select id="cfg-${slotKey}-perm" class="select">
          <option value="read-only" ${slot.permissionMode === 'read-only' ? 'selected' : ''}>read-only</option>
          <option value="workspace-write" ${slot.permissionMode === 'workspace-write' ? 'selected' : ''}>workspace-write</option>
          <option value="danger-full-access" ${slot.permissionMode === 'danger-full-access' ? 'selected' : ''}>danger-full-access</option>
        </select>
      </div>
      ${renderDynamicSlotModelFields(slotKey, slot)}
    </div>
  `;
}

function renderConnectedLimitCards(s: SyzygySettings): string {
  if (!snapshot) return '';
  const t = T();
  const connectedIds = EXTERNAL_AGENT_IDS.filter(
    (id) => snapshot!.agents[id]?.registered && snapshot!.agents[id]?.available,
  );

  if (connectedIds.length === 0) {
    return `<div class="session-note">${esc(t.settingsLimitsNoConnected)}</div>`;
  }

  const cards = connectedIds.map((id) => {
    if (id === 'codex') {
      const cxQuota = snapshot!.agents.codex.codexQuota;
      return `
        <div class="setting-card highlight-guard">
          <div class="setting-card-head">
            <span>${esc(t.settingsCodexLimitTitle)}</span>
            <label class="switch">
              <input type="checkbox" id="cfg-guard-cx-on" ${s.usageGuard.codex.enabled ? 'checked' : ''} />
              <span>${esc(s.usageGuard.codex.enabled ? t.settingsSwitchOn : t.settingsSwitchOff)}</span>
            </label>
          </div>
          <div class="field-hint">${esc(t.settingsCurrentReadout)}${esc(formatLocalizedLimitSummary('codex'))}</div>
          <div class="form-grid">
            <div class="field">
              <label for="cfg-guard-cx-p">${esc(t.settingsCodex5hCap)}</label>
              <input id="cfg-guard-cx-p" type="number" min="1" max="100" class="input" value="${s.usageGuard.codex.maxPrimaryPercent ?? ''}" placeholder="85" />
            </div>
            <div class="field">
              <label for="cfg-guard-cx-s">${esc(t.settingsCodex7dCap)}</label>
              <input id="cfg-guard-cx-s" type="number" min="1" max="100" class="input" value="${s.usageGuard.codex.maxSecondaryPercent ?? ''}" placeholder="90" />
            </div>
          </div>
          ${
            cxQuota?.primary
              ? `<div class="meter"><div class="meter-seg-${cxQuota.primary.usedPercent >= (s.usageGuard.codex.maxPrimaryPercent ?? 101) ? 'rose' : 'emerald'}" style="width:${cxQuota.primary.usedPercent}%"></div></div>`
              : ''
          }
        </div>
      `;
    }

    if (id === 'dsh') {
      return `
        <div class="setting-card highlight-guard">
          <div class="setting-card-head">
            <span>${esc(t.settingsDshLimitTitle)}</span>
            <label class="switch">
              <input type="checkbox" id="cfg-guard-dsh-on" ${s.usageGuard.dsh.enabled ? 'checked' : ''} />
              <span>${esc(s.usageGuard.dsh.enabled ? t.settingsSwitchOn : t.settingsSwitchOff)}</span>
            </label>
          </div>
          <div class="field-hint">${esc(t.settingsCurrentReadout)}${esc(formatLocalizedLimitSummary('dsh'))}</div>
          <div class="form-grid">
            <div class="field">
              <label for="cfg-guard-dsh-day">${esc(t.settingsDshDayCap)}</label>
              <input id="cfg-guard-dsh-day" type="number" step="0.1" min="0" class="input" value="${s.usageGuard.dsh.maxDailyCost ?? ''}" placeholder="10" />
            </div>
            <div class="field">
              <label for="cfg-guard-dsh-month">${esc(t.settingsDshMonthCap)}</label>
              <input id="cfg-guard-dsh-month" type="number" step="1" min="0" class="input" value="${s.usageGuard.dsh.maxMonthlyCost ?? ''}" placeholder="100" />
            </div>
            <div class="field">
              <label for="cfg-guard-dsh-bal">${esc(t.settingsDshMinBal)}</label>
              <input id="cfg-guard-dsh-bal" type="number" step="1" min="0" class="input" value="${s.usageGuard.dsh.minBalance ?? ''}" placeholder="20" />
            </div>
          </div>
        </div>
      `;
    }

    const cliId = id as GenericCliAgentId;
    const cfg = s.usageGuard.cliAgents?.[cliId] ?? {
      enabled: false,
      maxDailyJobs: null,
      maxDailyTokens: null,
      maxDailyCostUsd: null,
      minBalance: null,
    };
    return `
      <div class="setting-card highlight-guard">
        <div class="setting-card-head">
          <span><span class="badge agent-${esc(cliId)}" style="margin-right:5px">${esc(agentShortLabel(cliId))}</span>${esc(agentFullLabel(cliId))}</span>
          <label class="switch">
            <input type="checkbox" data-cli-limit-on="${esc(cliId)}" ${cfg.enabled ? 'checked' : ''} />
            <span>${esc(cfg.enabled ? t.settingsSwitchOn : t.settingsSwitchOff)}</span>
          </label>
        </div>
        <div class="field-hint">${esc(t.settingsCurrentReadout)}${esc(formatLocalizedLimitSummary(cliId))}</div>
        <div class="form-grid">
          <div class="field">
            <label for="cfg-guard-cli-${esc(cliId)}-jobs">${esc(t.settingsCliDayJobsCap)}</label>
            <input id="cfg-guard-cli-${esc(cliId)}-jobs" data-cli-limit-field="${esc(cliId)}:maxDailyJobs" type="number" min="1" class="input" value="${cfg.maxDailyJobs ?? ''}" placeholder="30" />
          </div>
          <div class="field">
            <label for="cfg-guard-cli-${esc(cliId)}-tok">${esc(t.settingsCliDayTokCap)}</label>
            <input id="cfg-guard-cli-${esc(cliId)}-tok" data-cli-limit-field="${esc(cliId)}:maxDailyTokens" type="number" step="1000" min="100" class="input" value="${cfg.maxDailyTokens ?? ''}" placeholder="500000" />
          </div>
          <div class="field">
            <label for="cfg-guard-cli-${esc(cliId)}-cost">${esc(t.settingsCliDayCostCap)}</label>
            <input id="cfg-guard-cli-${esc(cliId)}-cost" data-cli-limit-field="${esc(cliId)}:maxDailyCostUsd" type="number" step="0.5" min="0" class="input" value="${cfg.maxDailyCostUsd ?? ''}" placeholder="5" />
          </div>
          <div class="field">
            <label for="cfg-guard-cli-${esc(cliId)}-bal">${esc(t.settingsCliMinBal)}</label>
            <input id="cfg-guard-cli-${esc(cliId)}-bal" data-cli-limit-field="${esc(cliId)}:minBalance" type="number" step="1" min="0" class="input" value="${cfg.minBalance ?? ''}" placeholder="5" />
          </div>
        </div>
      </div>
    `;
  });

  return `<div class="settings-grid">${cards.join('')}</div>`;
}

function renderRoutingView(): void {
  overviewMounted = false;
  if (!snapshot) return;

  const activeEl = document.activeElement as HTMLElement | null;
  if (
    routingMounted &&
    activeEl &&
    viewHostEl.contains(activeEl) &&
    (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')
  ) {
    return;
  }
  routingMounted = true;

  const t = T();
  const s = snapshot.settings;
  const [defPrimary, defSecondary] = expandTargetAgents(s.defaultAgent);

  const routingBodyHtml =
    s.routingMode === 'complexity'
      ? `
        <div class="settings-grid">
          ${renderComplexityCard('high', t.settingsHighTitle, 'HIGH', 'highlight-high', s.complexityRoutes.high)}
          ${renderComplexityCard('medium', t.settingsMediumTitle, 'MEDIUM', 'highlight-medium', s.complexityRoutes.medium)}
          ${renderComplexityCard('low', t.settingsLowTitle, 'LOW', 'highlight-low', s.complexityRoutes.low)}
        </div>
        <div class="field">
          <label for="cfg-guidance">${esc(t.settingsGuidanceLabel)}</label>
          <textarea id="cfg-guidance" class="textarea" style="min-height:74px">${esc(s.complexityGuidance)}</textarea>
        </div>
      `
      : `
        <div class="settings-grid">
          <div class="setting-card">
            <div class="setting-card-head">
              <span>${esc(t.settingsFixedTitle)}</span>
              <span class="badge agent-${esc(defPrimary)}">${esc(routeTargetShort(s.defaultAgent))}</span>
            </div>
            <div class="dual-agent-row">
              <div class="field">
                <label for="cfg-def-agent1">${esc(t.settingsPrimaryAgent)}</label>
                <select id="cfg-def-agent1" class="select">
                  ${renderAgentSlotOptions(defPrimary)}
                </select>
              </div>
              <div class="field">
                <label for="cfg-def-agent2">${esc(t.settingsSecondaryAgent)}</label>
                <select id="cfg-def-agent2" class="select">
                  ${renderAgentSlotOptions(defSecondary ?? '', defPrimary, true)}
                </select>
              </div>
            </div>
            <div class="field">
              <label for="cfg-def-perm">${esc(t.settingsDefaultPerm)}</label>
              <select id="cfg-def-perm" class="select">
                <option value="read-only" ${s.defaultPermissionMode === 'read-only' ? 'selected' : ''}>read-only</option>
                <option value="workspace-write" ${s.defaultPermissionMode === 'workspace-write' ? 'selected' : ''}>workspace-write</option>
                <option value="danger-full-access" ${s.defaultPermissionMode === 'danger-full-access' ? 'selected' : ''}>danger-full-access</option>
              </select>
            </div>
            ${renderFixedAgentModelFields(s)}
          </div>
        </div>
      `;

  viewHostEl.innerHTML = `
    <section class="panel">
      <div class="panel-header">
        <div class="panel-title">${esc(t.settingsRoutingTitle)}</div>
        <div class="seg">
          <button type="button" data-set-rmode="complexity" class="${s.routingMode === 'complexity' ? 'active' : ''}">${esc(t.settingsModeComplexity)}</button>
          <button type="button" data-set-rmode="fixed" class="${s.routingMode === 'fixed' ? 'active' : ''}">${esc(t.settingsModeFixed)}</button>
        </div>
      </div>
      <div class="detail-body">
        ${routingBodyHtml}
      </div>
    </section>

    <section class="panel" style="margin-top:10px">
      <div class="panel-header">
        <div class="panel-title">
          ${esc(t.settingsLimitsTitle)}
          <span class="badge ${s.usageGuard.enabled ? 'rose' : ''}">${esc(s.usageGuard.enabled ? t.settingsLimitsEnabled : t.settingsLimitsDisabled)}</span>
        </div>
        <label class="switch">
          <input type="checkbox" id="cfg-guard-enabled" ${s.usageGuard.enabled ? 'checked' : ''} />
          <span>${esc(s.usageGuard.enabled ? t.settingsLimitsSwitchOn : t.settingsLimitsSwitchOff)}</span>
        </label>
      </div>
      <div class="detail-body">
        <div class="form-grid">
          <div class="field">
            <label for="cfg-guard-policy">${esc(t.settingsLimitPolicy)}</label>
            <select id="cfg-guard-policy" class="select">
              <option value="block" ${s.usageGuard.onLimitExceeded === 'block' ? 'selected' : ''}>${esc(t.policyBlock)}</option>
              <option value="fallback" ${s.usageGuard.onLimitExceeded === 'fallback' ? 'selected' : ''}>${esc(t.policyFallback)}</option>
              <option value="warn" ${s.usageGuard.onLimitExceeded === 'warn' ? 'selected' : ''}>${esc(t.policyWarn)}</option>
            </select>
          </div>
        </div>
        ${renderConnectedLimitCards(s)}
      </div>
    </section>

    <section class="panel" style="margin-top:10px">
      <div class="panel-header">
        <div class="panel-title">
          ${esc(t.settingsRegisteredAgents)}
          <span class="badge cyan">${snapshot.registeredAgentIds.length}/${ALL_AGENT_IDS.length}</span>
        </div>
        <button type="button" id="btn-scan-agents" class="btn btn-sm">${esc(t.settingsScanInstalled)}</button>
      </div>
      <div class="detail-body" style="padding-bottom:6px">
        <div class="session-note">${esc(t.settingsManualRegNote)}</div>
      </div>
      <div class="argus-table-wrap">
        <table class="argus-table">
          <thead>
            <tr>
              <th>${esc(t.colAgent)}</th>
              <th>${esc(t.colType)}</th>
              <th>${esc(t.colInstallStatus)}</th>
              <th>${esc(t.colRegisterSwitch)}</th>
              <th>${esc(t.colDefaultModel)}</th>
              <th>${esc(t.colLimitStatus)}</th>
            </tr>
          </thead>
          <tbody>
            ${ALL_AGENT_IDS.map((id) => {
              const ag = snapshot!.agents[id];
              const isHost = id === 'antigravity';
              const isEditingPath = editingPathAgent === id;
              const installBadge = isHost
                ? `<span class="badge amber">${esc(t.statusAlwaysOn)}</span>`
                : ag.installed
                  ? `<span class="badge good" title="${esc(ag.binaryPath ?? '')}">${esc(t.statusInstalled)}</span>`
                  : `<span class="badge">${esc(t.statusNotInstalled)}</span>`;

              const pathEditor =
                !isHost && isEditingPath
                  ? `<div class="path-inline-row">
                       <input id="cfg-path-input-${esc(id)}" class="input" value="${esc(ag.binaryOverride ?? '')}" placeholder="${esc(t.pathPlaceholder)}" />
                       <button type="button" class="btn btn-primary btn-sm" data-save-path="${esc(id)}">${esc(t.btnSavePath)}</button>
                       <button type="button" class="btn btn-ghost btn-sm" data-cancel-path="1">${esc(t.btnCancelAction)}</button>
                     </div>`
                  : '';

              const regControl = isHost
                ? `<span class="badge amber">${esc(t.statusAlwaysOn)}</span>`
                : `<label class="switch" title="${esc(!ag.installed && !ag.registered ? t.statusNotInstalled : '')}">
                     <input type="checkbox" data-reg-toggle="${esc(id)}" ${ag.registered ? 'checked' : ''} ${!ag.installed && !ag.registered ? 'disabled' : ''} />
                     <span>${esc(ag.registered ? t.statusRegistered : t.statusUnregistered)}</span>
                   </label>`;

              return `
                <tr>
                  <td>
                    <span class="badge agent-${esc(id)}">${esc(ag.displayName)}</span>
                  </td>
                  <td>${esc(ag.vendor)} · ${esc(ag.kind === 'host' ? t.typeHost : t.typeCli)}</td>
                  <td>
                    <div style="display:flex;align-items:center;gap:6px">
                      ${installBadge}
                      ${!isHost ? `<button type="button" class="btn btn-ghost btn-sm" data-edit-path="${esc(id)}">${esc(t.btnEditPath)}</button>` : ''}
                    </div>
                    ${pathEditor}
                  </td>
                  <td>${regControl}</td>
                  <td style="font-family:var(--font-mono);font-size:11px" title="${esc(ag.cliCommandHint)}">${esc(ag.defaultModelLabel)} (${ag.modelCount})</td>
                  <td><span class="badge ${!ag.registered ? '' : ag.limitStatus.allowed ? 'good' : 'rose'}">${esc(formatLocalizedLimitSummary(id))}</span></td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;

  bindRoutingEvents();
}

function parseNullableInput(raw: string): number | null {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function readAgentModelPrefFromDom(
  prefix: string,
  ag: BuiltInAgentId,
  resetEffortFor?: BuiltInAgentId,
): AgentModelPreference | null {
  const modEl = document.getElementById(`${prefix}-${ag}-model`) as HTMLSelectElement | null;
  const effEl = document.getElementById(`${prefix}-${ag}-effort`) as HTMLSelectElement | null;
  if (!modEl && !effEl) return null;

  const effVal = resetEffortFor === ag ? '' : effEl?.value ?? '';
  if (ag === 'dsh') {
    const parsed = parseDshKey(modEl?.value ?? '');
    return { provider: parsed.provider, model: parsed.model, reasoningEffort: effVal };
  }
  return { model: modEl?.value ?? '', reasoningEffort: effVal };
}

function bindRoutingEvents(): void {
  if (!snapshot) return;

  viewHostEl.querySelectorAll<HTMLElement>('[data-set-rmode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.setRmode as RoutingMode;
      void saveSettingsPatch({ routingMode: mode });
    });
  });

  const bindSlot = (slotKey: ComplexityLevel) => {
    const saveSlot = (resetEffortFor?: BuiltInAgentId) => {
      if (!snapshot) return;
      const prev = snapshot.settings.complexityRoutes[slotKey];
      const agent1 = (document.getElementById(`cfg-${slotKey}-agent1`) as HTMLSelectElement)
        .value as BuiltInAgentId;
      const agent2Raw = (document.getElementById(`cfg-${slotKey}-agent2`) as HTMLSelectElement)
        .value as BuiltInAgentId | '';
      const target = formatRouteTarget(agent1, agent2Raw === agent1 ? '' : agent2Raw);
      const permissionMode = (document.getElementById(`cfg-${slotKey}-perm`) as HTMLSelectElement)
        .value as PermissionMode;

      const nextModels: Partial<Record<BuiltInAgentId, AgentModelPreference>> = {
        ...(prev.agentModels ?? {}),
      };
      for (const ag of expandTargetAgents(prev.target)) {
        const pref = readAgentModelPrefFromDom(`cfg-${slotKey}`, ag, resetEffortFor);
        if (pref) nextModels[ag] = pref;
      }

      const nextSlot = {
        ...prev,
        target,
        permissionMode,
        agentModels: nextModels,
        antigravityModel: nextModels.antigravity?.model ?? prev.antigravityModel,
        antigravityReasoningEffort:
          nextModels.antigravity?.reasoningEffort ?? prev.antigravityReasoningEffort,
        codexModel: nextModels.codex?.model ?? prev.codexModel,
        codexReasoningEffort: nextModels.codex?.reasoningEffort ?? prev.codexReasoningEffort,
        dshProvider: nextModels.dsh?.provider ?? prev.dshProvider,
        dshModel: nextModels.dsh?.model ?? prev.dshModel,
        dshReasoningEffort: nextModels.dsh?.reasoningEffort ?? prev.dshReasoningEffort,
      };

      void saveSettingsPatch({
        complexityRoutes: {
          ...snapshot.settings.complexityRoutes,
          [slotKey]: nextSlot,
        },
      });
    };

    document.getElementById(`cfg-${slotKey}-agent1`)?.addEventListener('change', () => saveSlot());
    document.getElementById(`cfg-${slotKey}-agent2`)?.addEventListener('change', () => saveSlot());
    document.getElementById(`cfg-${slotKey}-perm`)?.addEventListener('change', () => saveSlot());
    for (const ag of expandTargetAgents(snapshot!.settings.complexityRoutes[slotKey].target)) {
      document.getElementById(`cfg-${slotKey}-${ag}-model`)?.addEventListener('change', () => saveSlot(ag));
      document.getElementById(`cfg-${slotKey}-${ag}-effort`)?.addEventListener('change', () => saveSlot());
    }
  };

  bindSlot('high');
  bindSlot('medium');
  bindSlot('low');

  const saveFixed = (resetEffortFor?: BuiltInAgentId) => {
    if (!snapshot) return;
    const prev = snapshot.settings;
    const agent1 = (document.getElementById('cfg-def-agent1') as HTMLSelectElement)
      .value as BuiltInAgentId;
    const agent2Raw = (document.getElementById('cfg-def-agent2') as HTMLSelectElement)
      .value as BuiltInAgentId | '';
    const defaultAgent = formatRouteTarget(agent1, agent2Raw === agent1 ? '' : agent2Raw);
    const defaultPermissionMode = (document.getElementById('cfg-def-perm') as HTMLSelectElement)
      .value as PermissionMode;

    const nextModels: Partial<Record<BuiltInAgentId, AgentModelPreference>> = {
      ...(prev.defaultAgentModels ?? {}),
    };
    for (const ag of expandTargetAgents(prev.defaultAgent)) {
      const pref = readAgentModelPrefFromDom('cfg-def', ag, resetEffortFor);
      if (pref) nextModels[ag] = pref;
    }

    void saveSettingsPatch({
      defaultAgent,
      defaultPermissionMode,
      defaultAgentModels: nextModels,
      defaultAntigravityModel: nextModels.antigravity?.model ?? prev.defaultAntigravityModel,
      defaultAntigravityReasoningEffort:
        nextModels.antigravity?.reasoningEffort ?? prev.defaultAntigravityReasoningEffort,
      defaultCodexModel: nextModels.codex?.model ?? prev.defaultCodexModel,
      defaultCodexReasoningEffort:
        nextModels.codex?.reasoningEffort ?? prev.defaultCodexReasoningEffort,
      defaultDshProvider: nextModels.dsh?.provider ?? prev.defaultDshProvider,
      defaultDshModel: nextModels.dsh?.model ?? prev.defaultDshModel,
      defaultDshReasoningEffort: nextModels.dsh?.reasoningEffort ?? prev.defaultDshReasoningEffort,
    });
  };

  document.getElementById('cfg-def-agent1')?.addEventListener('change', () => saveFixed());
  document.getElementById('cfg-def-agent2')?.addEventListener('change', () => saveFixed());
  document.getElementById('cfg-def-perm')?.addEventListener('change', () => saveFixed());
  for (const ag of expandTargetAgents(snapshot.settings.defaultAgent)) {
    document.getElementById(`cfg-def-${ag}-model`)?.addEventListener('change', () => saveFixed(ag));
    document.getElementById(`cfg-def-${ag}-effort`)?.addEventListener('change', () => saveFixed());
  }

  const saveGuard = () => {
    if (!snapshot) return;
    const prev = snapshot.settings.usageGuard;
    const enabled = (document.getElementById('cfg-guard-enabled') as HTMLInputElement).checked;
    const onLimitExceeded = (document.getElementById('cfg-guard-policy') as HTMLSelectElement)
      .value as LimitExceededPolicy;

    const cxOnEl = document.getElementById('cfg-guard-cx-on') as HTMLInputElement | null;
    const cxPEl = document.getElementById('cfg-guard-cx-p') as HTMLInputElement | null;
    const cxSEl = document.getElementById('cfg-guard-cx-s') as HTMLInputElement | null;

    const dshOnEl = document.getElementById('cfg-guard-dsh-on') as HTMLInputElement | null;
    const dshDayEl = document.getElementById('cfg-guard-dsh-day') as HTMLInputElement | null;
    const dshMonthEl = document.getElementById('cfg-guard-dsh-month') as HTMLInputElement | null;
    const dshBalEl = document.getElementById('cfg-guard-dsh-bal') as HTMLInputElement | null;

    const nextCliAgents = { ...(prev.cliAgents ?? {}) };
    viewHostEl.querySelectorAll<HTMLInputElement>('[data-cli-limit-on]').forEach((cb) => {
      const cliId = cb.dataset.cliLimitOn as GenericCliAgentId;
      const cur = nextCliAgents[cliId] ?? {
        enabled: false,
        maxDailyJobs: null,
        maxDailyTokens: null,
        maxDailyCostUsd: null,
      };
      nextCliAgents[cliId] = { ...cur, enabled: cb.checked };
    });
    viewHostEl.querySelectorAll<HTMLInputElement>('[data-cli-limit-field]').forEach((inp) => {
      const [cliId, field] = (inp.dataset.cliLimitField ?? '').split(':') as [
        GenericCliAgentId,
        'maxDailyJobs' | 'maxDailyTokens' | 'maxDailyCostUsd' | 'minBalance',
      ];
      if (!cliId || !field) return;
      const cur = nextCliAgents[cliId] ?? {
        enabled: false,
        maxDailyJobs: null,
        maxDailyTokens: null,
        maxDailyCostUsd: null,
        minBalance: null,
      };
      nextCliAgents[cliId] = { ...cur, [field]: parseNullableInput(inp.value) };
    });

    void saveSettingsPatch({
      usageGuard: {
        ...prev,
        enabled,
        onLimitExceeded,
        codex: cxOnEl
          ? {
              enabled: cxOnEl.checked,
              maxPrimaryPercent: parseNullableInput(cxPEl?.value ?? ''),
              maxSecondaryPercent: parseNullableInput(cxSEl?.value ?? ''),
            }
          : prev.codex,
        dsh: dshOnEl
          ? {
              enabled: dshOnEl.checked,
              maxDailyCost: parseNullableInput(dshDayEl?.value ?? ''),
              maxMonthlyCost: parseNullableInput(dshMonthEl?.value ?? ''),
              minBalance: parseNullableInput(dshBalEl?.value ?? ''),
            }
          : prev.dsh,
        cliAgents: nextCliAgents,
      },
    });
  };

  for (const id of [
    'cfg-guard-enabled',
    'cfg-guard-policy',
    'cfg-guard-cx-on',
    'cfg-guard-cx-p',
    'cfg-guard-cx-s',
    'cfg-guard-dsh-on',
    'cfg-guard-dsh-day',
    'cfg-guard-dsh-month',
    'cfg-guard-dsh-bal',
  ]) {
    document.getElementById(id)?.addEventListener('change', saveGuard);
  }
  viewHostEl.querySelectorAll<HTMLElement>('[data-cli-limit-on], [data-cli-limit-field]').forEach((el) => {
    el.addEventListener('change', saveGuard);
  });

  document.getElementById('cfg-guidance')?.addEventListener('change', (e) => {
    void saveSettingsPatch({ complexityGuidance: (e.target as HTMLTextAreaElement).value });
  });

  // Scan installed local agents button
  document.getElementById('btn-scan-agents')?.addEventListener('click', () => {
    routingMounted = false;
    void fetchSnapshot(undefined, true).then(() => showToast(T().toastScanned));
  });

  // Manual Agent Registration switches
  viewHostEl.querySelectorAll<HTMLInputElement>('[data-reg-toggle]').forEach((cb) => {
    cb.addEventListener('change', () => {
      if (!snapshot) return;
      const extId = cb.dataset.regToggle as ExternalAgentId;
      const current = new Set<ExternalAgentId>(snapshot.settings.registeredAgents);
      if (cb.checked) current.add(extId);
      else current.delete(extId);
      void saveSettingsPatch({ registeredAgents: Array.from(current) });
    });
  });

  // Inline custom CLI path editor
  viewHostEl.querySelectorAll<HTMLElement>('[data-edit-path]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const extId = btn.dataset.editPath as ExternalAgentId;
      editingPathAgent = editingPathAgent === extId ? null : extId;
      routingMounted = false;
      renderRoutingView();
    });
  });

  viewHostEl.querySelectorAll<HTMLElement>('[data-cancel-path]').forEach((btn) => {
    btn.addEventListener('click', () => {
      editingPathAgent = null;
      routingMounted = false;
      renderRoutingView();
    });
  });

  viewHostEl.querySelectorAll<HTMLElement>('[data-save-path]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!snapshot) return;
      const extId = btn.dataset.savePath as ExternalAgentId;
      const inp = document.getElementById(`cfg-path-input-${extId}`) as HTMLInputElement | null;
      const nextOverrides = { ...(snapshot.settings.agentBinaryOverrides ?? {}) };
      const val = inp?.value.trim() ?? '';
      if (val) nextOverrides[extId] = val;
      else delete nextOverrides[extId];
      editingPathAgent = null;
      void saveSettingsPatch({ agentBinaryOverrides: nextOverrides });
    });
  });
}

// ============================================================================
// Conversations View (Local Hidden Threads & Headless Sessions)
// ============================================================================

function renderSessionsView(): void {
  overviewMounted = false;
  routingMounted = false;
  const t = T();

  const filtered =
    sessionAgentTab === 'all'
      ? sessionsList
      : sessionsList.filter((s) => s.agentId === sessionAgentTab);
  const deletable = filtered.filter((s) => !s.isRunning);

  let bodyHtml = '';
  if (sessionsLoading && sessionsList.length === 0) {
    bodyHtml = `<div class="empty">${esc(t.convScanning)}</div>`;
  } else if (filtered.length === 0) {
    bodyHtml = `<div class="empty">${esc(t.convEmpty)}</div>`;
  } else {
    bodyHtml = `
      <div class="session-list">
        ${filtered
          .map((s) => {
            const busy = sessionsBusyId === s.id || sessionsBusyId === '__all__';
            return `
              <div class="session-row">
                <div class="session-row-main">
                  <div class="session-row-title" title="${esc(s.title)}">
                    <span class="badge agent-${esc(s.agentId)}" style="margin-right:5px">${esc(agentShortLabel(s.agentId))}</span>
                    ${esc(s.title)}
                  </div>
                  <div class="session-row-meta">
                    <span class="badge" title="${esc(s.id)}">${esc(s.id.slice(0, 14))}…</span>
                    ${s.isRunning ? `<span class="badge running">${esc(t.filterRunning)}</span>` : ''}
                    <span>${fmtCompact(s.tokensUsed)} tok</span>
                    <span>${fmtBytes(s.diskBytes)}</span>
                    <span>${esc(fmtDateTimeShort(s.updatedAt))}</span>
                    <span title="${esc(s.cwd)}">${esc(s.cwd)}</span>
                  </div>
                </div>
                <div style="display:flex;gap:6px;align-items:center;flex-shrink:0">
                  ${
                    s.linkedJobId
                      ? `<button type="button" class="btn btn-ghost btn-sm" data-sess-action="focus-job" data-job-id="${esc(s.linkedJobId)}">${esc(t.convViewJob)}</button>`
                      : ''
                  }
                  <button
                    type="button"
                    class="btn btn-danger btn-sm"
                    data-sess-action="delete-one"
                    data-sess-id="${esc(s.id)}"
                    data-sess-agent="${esc(s.agentId)}"
                    ${s.isRunning || busy ? 'disabled' : ''}
                  >
                    ${esc(busy ? t.convDeleting : t.convDelete)}
                  </button>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  viewHostEl.innerHTML = `
    <section class="panel">
      <div class="panel-header">
        <div class="panel-title">
          ${esc(t.convTitle)}
          <span class="badge purple">${filtered.length} · ${fmtBytes(sessionsTotalBytes)}</span>
        </div>
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
          <div class="seg">
            <button type="button" data-stab="all" class="${sessionAgentTab === 'all' ? 'active' : ''}">${esc(t.filterAll)}</button>
            <button type="button" data-stab="codex" class="${sessionAgentTab === 'codex' ? 'active' : ''}">Codex</button>
            <button type="button" data-stab="dsh" class="${sessionAgentTab === 'dsh' ? 'active' : ''}">DSH</button>
          </div>
          <button type="button" class="btn btn-sm" data-sess-action="refresh" ${sessionsLoading ? 'disabled' : ''}>${esc(t.convRescan)}</button>
          ${
            deletable.length > 0 && sessionAgentTab !== 'all'
              ? confirmClearAllSessions
                ? `<button type="button" class="btn btn-danger btn-sm" data-sess-action="clear-all">${esc(t.convConfirmClear(deletable.length))}</button>
                   <button type="button" class="btn btn-ghost btn-sm" data-sess-action="cancel-clear-all">${esc(t.btnCancelAction)}</button>`
                : `<button type="button" class="btn btn-danger btn-sm" data-sess-action="clear-all" ${sessionsBusyId ? 'disabled' : ''}>${esc(t.convClearTab(deletable.length))}</button>`
              : ''
          }
        </div>
      </div>
      <div class="detail-body">
        <div class="session-note">${esc(t.convNote)}</div>
        ${bodyHtml}
      </div>
    </section>
  `;

  viewHostEl.querySelectorAll<HTMLElement>('[data-stab]').forEach((b) => {
    b.addEventListener('click', () => {
      sessionAgentTab = b.dataset.stab as SessionAgentTab;
      confirmClearAllSessions = false;
      renderSessionsView();
    });
  });

  viewHostEl.querySelectorAll<HTMLElement>('[data-sess-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.sessAction;
      if (act === 'refresh') {
        confirmClearAllSessions = false;
        void loadLocalSessions();
      } else if (act === 'delete-one' && btn.dataset.sessId && btn.dataset.sessAgent) {
        confirmClearAllSessions = false;
        void handleDeleteSessions(btn.dataset.sessAgent as 'codex' | 'dsh', [btn.dataset.sessId]);
      } else if (act === 'clear-all' && sessionAgentTab !== 'all') {
        if (!confirmClearAllSessions) {
          confirmClearAllSessions = true;
          renderSessionsView();
          return;
        }
        confirmClearAllSessions = false;
        const ids = deletable.map((s) => s.id);
        if (ids.length > 0) void handleDeleteSessions(sessionAgentTab, ids);
      } else if (act === 'cancel-clear-all') {
        confirmClearAllSessions = false;
        renderSessionsView();
      } else if (act === 'focus-job' && btn.dataset.jobId) {
        selectedJobId = btn.dataset.jobId;
        compareBatchId = null;
        activeView = 'overview';
        overviewMounted = false;
        renderNav();
        renderTopbar();
        void fetchSnapshot(btn.dataset.jobId, false, null);
      }
    });
  });
}

// ============================================================================
// Server Actions
// ============================================================================

async function saveSettingsPatch(patch: Partial<SyzygySettings>, silent = false): Promise<void> {
  try {
    const res = await app.callServerTool({
      name: 'ui_update_settings',
      arguments: { settings: patch as unknown as Record<string, unknown> },
    });
    const next = extractSnapshot(res);
    if (next) {
      routingMounted = false;
      applySnapshot(next);
    }
    if (!silent) showToast(T().toastSaved);
  } catch (err) {
    showToast(`${err instanceof Error ? err.message : String(err)}`);
  }
}

async function handleDispatchSubmit(): Promise<void> {
  if (!snapshot) return;
  const t = T();
  const cwd = dispatchDraft.cwd.trim() || snapshot.defaultWorkspace;

  let toolArgs: Record<string, unknown> = {};

  if (dispatchTab === 'blueprint') {
    const topic = dispatchDraft.blueprintTopic.trim();
    if (!topic) return;
    const bp = BLUEPRINTS.find((b) => b.id === selectedBlueprintId) ?? BLUEPRINTS[0];
    const tasks = bp.buildTasks(topic, cwd, snapshot.settings);
    toolArgs = {
      mode: 'batch',
      batch_title: `${uiLang === 'en' ? bp.titleEn : bp.titleZh} · ${topic.slice(0, 32)}`,
      cwd,
      bypass_limit: dispatchDraft.bypassLimit,
      tasks,
    };
  } else if (dispatchTab === 'parallel') {
    const prompt = dispatchDraft.prompt.trim();
    if (!prompt) return;
    const targets: BuiltInAgentId[] = [dispatchDraft.parallelPrimary];
    if (
      dispatchDraft.parallelSecondary &&
      dispatchDraft.parallelSecondary !== dispatchDraft.parallelPrimary
    ) {
      targets.push(dispatchDraft.parallelSecondary);
    }
    toolArgs = {
      mode: 'batch',
      batch_title: `${targets.map(agentShortLabel).join(' + ')}`,
      cwd,
      bypass_limit: dispatchDraft.bypassLimit,
      tasks: targets.map((ag) => ({
        prompt,
        title: `${agentShortLabel(ag)} · ${prompt.slice(0, 36)}`,
        agent: ag,
        permission_mode: dispatchDraft.permissionMode,
        ...((ag === 'codex' || ag === 'hermes') && dispatchDraft.worktree ? { worktree: true } : {}),
      })),
    };
  } else if (dispatchTab === 'single') {
    const prompt = dispatchDraft.prompt.trim();
    if (!prompt) return;
    const ag = dispatchDraft.singleAgent;
    const dsh = ag === 'dsh' ? parseDshKey(dispatchDraft.singleModel) : { provider: '', model: '' };
    const addDirs = dispatchDraft.addDirs
      .split(/[;\r\n]+/)
      .map((x) => x.trim())
      .filter(Boolean);

    toolArgs = {
      mode: 'single',
      prompt,
      cwd,
      agent: ag,
      permission_mode: dispatchDraft.permissionMode,
      approval_policy: dispatchDraft.approvalPolicy,
      ...(ag === 'dsh'
        ? dsh.provider
          ? { provider: dsh.provider, model: dsh.model }
          : {}
        : dispatchDraft.singleModel
          ? { model: dispatchDraft.singleModel }
          : {}),
      ...(dispatchDraft.singleEffort ? { reasoning_effort: dispatchDraft.singleEffort } : {}),
      ...(ag === 'codex' ? { worktree: dispatchDraft.worktree, ephemeral: dispatchDraft.ephemeral } : {}),
      ...(ag === 'dsh' && addDirs.length > 0 ? { add_dirs: addDirs } : {}),
      bypass_limit: dispatchDraft.bypassLimit,
    };
  } else {
    const prompt = dispatchDraft.prompt.trim();
    if (!prompt) return;
    toolArgs = {
      mode: 'single',
      prompt,
      cwd,
      agent: 'auto',
      complexity: dispatchDraft.complexity,
      permission_mode: dispatchDraft.permissionMode,
      bypass_limit: dispatchDraft.bypassLimit,
    };
  }

  busyAction = true;
  renderDrawer();
  try {
    const res = await app.callServerTool({ name: 'ui_dispatch_job', arguments: toolArgs });
    const sc = (res as { structuredContent?: Record<string, unknown> })?.structuredContent;
    const dispatched = Array.isArray(sc?.dispatchedJobs)
      ? (sc!.dispatchedJobs as Array<{ id: string; agentId: string; hostManaged: boolean; title: string; prompt: string; cwd: string }>)
      : [];
    const warnings = Array.isArray(sc?.warnings) ? (sc!.warnings as string[]) : [];

    const hostJobs = dispatched.filter((j) => j.hostManaged);
    if (hostJobs.length > 0 && canSendMessage) {
      const hostText = hostJobs
        .map(
          (hj) =>
            `[Syzygy -> Antigravity ${hj.id}]\ncwd: ${hj.cwd}\nPrompt:\n${hj.prompt}\n\nCall syzygy_host_task({ action: "complete", job_id: "${hj.id}", summary: "..." }) when done.`,
        )
        .join('\n\n---\n\n');
      try {
        await app.sendMessage({ role: 'user', content: [{ type: 'text', text: hostText }] });
      } catch {
        // Ignore on global view
      }
    }

    dispatchDraft.prompt = '';
    dispatchDraft.blueprintTopic = '';
    showDispatchDrawer = false;
    activeView = 'overview';
    overviewMounted = false;
    renderDrawer();

    const next = extractSnapshot(res);
    if (next) {
      compareBatchId = dispatched.length > 1 && next.selectedJob?.batchId ? next.selectedJob.batchId : null;
      applySnapshot(next, true);
    } else {
      await fetchSnapshot();
    }
    showToast(warnings.length > 0 ? warnings[0] : t.toastDispatched(dispatched.length || 1));
  } catch (err) {
    showToast(`${err instanceof Error ? err.message : String(err)}`);
  } finally {
    busyAction = false;
    if (showDispatchDrawer) renderDrawer();
  }
}

async function handleHandoffSubmit(sourceJob: SyzygyJob): Promise<void> {
  const t = T();
  const dsh = handoffTarget === 'dsh' ? parseDshKey(handoffModel) : { provider: '', model: '' };
  try {
    const res = await app.callServerTool({
      name: 'ui_handoff_job',
      arguments: {
        source_job_id: sourceJob.id,
        target_agent: handoffTarget,
        permission_mode: handoffPerm,
        ...(handoffTarget === 'dsh'
          ? dsh.provider
            ? { provider: dsh.provider, model: dsh.model }
            : {}
          : handoffModel
            ? { model: handoffModel }
            : {}),
        ...(handoffEffort ? { reasoning_effort: handoffEffort } : {}),
        ...(handoffInstruction.trim() ? { instruction: handoffInstruction.trim() } : {}),
      },
    });
    const sc = (res as { structuredContent?: Record<string, unknown> })?.structuredContent;
    const handoffPrompt = typeof sc?.handoffPrompt === 'string' ? sc.handoffPrompt : '';
    const handoffJobId = typeof sc?.handoffJobId === 'string' ? sc.handoffJobId : '';

    if (handoffTarget === 'antigravity' && canSendMessage && handoffPrompt) {
      const modelNote = handoffModel ? ` [Model: ${handoffModel}${handoffEffort ? ` / ${handoffEffort}` : ''}]` : '';
      await app.sendMessage({
        role: 'user',
        content: [
          {
            type: 'text',
            text: `${handoffPrompt}\n\n(Syzygy Host Job: ${handoffJobId}${modelNote})`,
          },
        ],
      });
    }

    showHandoffPanelForJob = null;
    compareBatchId = null;
    const next = extractSnapshot(res);
    if (next) applySnapshot(next, true);
    else await fetchSnapshot();
    showToast(t.toastHandoffDone(agentFullLabel(handoffTarget)));
  } catch (err) {
    showToast(`${err instanceof Error ? err.message : String(err)}`);
  }
}

async function handleAttachContext(job: SyzygyJob): Promise<void> {
  if (!canUpdateContext) return;
  const text = [
    `[Syzygy] ${job.id} (${agentFullLabel(job.agentId)} · ${statusLabel(job.status)})`,
    `Title: ${job.title}`,
    `Workspace: ${job.cwd}`,
    job.fileChanges.length > 0
      ? `Files:\n${job.fileChanges.map((f) => `- [${f.kind}] ${f.path}`).join('\n')}`
      : '',
    job.lastAgentMessage ? `\nResult:\n${job.lastAgentMessage}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    await app.updateModelContext({
      content: [
        {
          type: 'text',
          text,
          _meta: {
            'com.google.antigravity/ui': {
              label: `Syzygy · ${agentShortLabel(job.agentId)}: ${job.title.slice(0, 24)}`,
              description: `${job.id} (${statusLabel(job.status)})`,
            },
          },
        } as unknown as { type: 'text'; text: string },
      ],
    });
    showToast(T().toastAttached);
  } catch (err) {
    showToast(`${err instanceof Error ? err.message : String(err)}`);
  }
}

async function handleSendSummary(job: SyzygyJob): Promise<void> {
  if (!canSendMessage) return;
  const text = [
    `Syzygy (${job.id} · ${agentFullLabel(job.agentId)} · ${statusLabel(job.status)})`,
    `- ${job.title}`,
    `- Token: ${job.hostManaged ? 'Host' : `In ${fmtNum(job.usage.inputTokens)} / Cached ${fmtNum(job.usage.cachedInputTokens)} (${fmtHitRate(job.usage.cacheHitRate)}) / Out ${fmtNum(job.usage.outputTokens)}`}`,
    job.lastAgentMessage ? `\n${job.lastAgentMessage}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] });
    showToast(T().toastSentChat);
  } catch (err) {
    showToast(`${err instanceof Error ? err.message : String(err)}`);
  }
}

async function handleResumeSubmit(jobId: string, prompt: string): Promise<void> {
  try {
    const res = await app.callServerTool({
      name: 'ui_resume_job',
      arguments: { job_id: jobId, prompt },
    });
    resumeDrafts.delete(jobId);
    lastResumeJobId = null;
    const next = extractSnapshot(res);
    if (next) applySnapshot(next, true);
    else await fetchSnapshot(jobId);
    showToast(T().toastResumed);
  } catch (err) {
    showToast(`${err instanceof Error ? err.message : String(err)}`);
  }
}

async function handleCancelJob(jobId: string): Promise<void> {
  try {
    const res = await app.callServerTool({ name: 'ui_cancel_job', arguments: { job_id: jobId } });
    const next = extractSnapshot(res);
    if (next) applySnapshot(next);
    showToast(T().toastCancelled);
  } catch (err) {
    showToast(`${err instanceof Error ? err.message : String(err)}`);
  }
}

async function handleClearFinished(): Promise<void> {
  try {
    const res = await app.callServerTool({ name: 'ui_clear_finished', arguments: {} });
    const next = extractSnapshot(res);
    if (next) applySnapshot(next, true);
    showToast(T().toastCleared);
  } catch (err) {
    showToast(`${err instanceof Error ? err.message : String(err)}`);
  }
}

async function loadLocalSessions(): Promise<void> {
  sessionsLoading = true;
  if (activeView === 'sessions') renderSessionsView();
  try {
    const res = await app.callServerTool({
      name: 'ui_list_local_sessions',
      arguments: { agent: 'all' },
    });
    const sc = (res as { structuredContent?: Record<string, unknown> })?.structuredContent;
    if (sc && Array.isArray(sc.sessions)) {
      sessionsList = sc.sessions as LocalAgentSession[];
      sessionsTotalBytes = Number(sc.totalBytes ?? 0);
      if (sc.snapshot && typeof sc.snapshot === 'object') {
        applySnapshot(sc.snapshot as DashboardSnapshot);
      }
    }
  } catch (err) {
    showToast(`${err instanceof Error ? err.message : String(err)}`);
  } finally {
    sessionsLoading = false;
    if (activeView === 'sessions') renderSessionsView();
  }
}

async function handleDeleteSessions(agent: 'codex' | 'dsh', sessionIds: string[]): Promise<void> {
  if (sessionIds.length === 0) return;
  sessionsBusyId = sessionIds.length === 1 ? sessionIds[0] : '__all__';
  if (activeView === 'sessions') renderSessionsView();
  try {
    const res = await app.callServerTool({
      name: 'ui_delete_local_sessions',
      arguments: { agent, session_ids: sessionIds },
    });
    const sc = (res as { structuredContent?: Record<string, unknown> })?.structuredContent;
    const deleted = Array.isArray(sc?.deletedIds) ? sc.deletedIds.length : 0;
    if (sc && Array.isArray(sc.sessions)) {
      sessionsList = sc.sessions as LocalAgentSession[];
      sessionsTotalBytes = Number(sc.totalBytes ?? 0);
    }
    if (sc?.snapshot && typeof sc.snapshot === 'object') {
      applySnapshot(sc.snapshot as DashboardSnapshot);
    } else {
      await fetchSnapshot();
    }
    showToast(T().toastDeletedSessions(deleted, agentShortLabel(agent)));
  } catch (err) {
    showToast(`${err instanceof Error ? err.message : String(err)}`);
  } finally {
    sessionsBusyId = null;
    if (activeView === 'sessions') renderSessionsView();
  }
}

async function openWorkspaceFile(filePath: string): Promise<void> {
  const normalized = filePath.replace(/\\/g, '/');
  const uri = normalized.startsWith('file://')
    ? normalized
    : normalized.startsWith('/')
      ? `file://${normalized}`
      : `file:///${normalized}`;
  try {
    const requester = app as unknown as {
      request: <T>(req: Record<string, unknown>, schema: z.ZodType<T>) => Promise<T>;
    };
    await requester.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri },
      },
      z.object({ isError: z.boolean().optional() }).passthrough(),
    );
  } catch {
    // Ignore on unsupported surfaces
  }
}

// ============================================================================
// MCP App Handshake
// ============================================================================

app.ontoolinput = () => {
  mountShell();
};

app.ontoolresult = (result) => {
  const next = extractSnapshot(result);
  if (next) applySnapshot(next, true);
  else void fetchSnapshot();
};

app.ontoolcancelled = () => {
  void fetchSnapshot();
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot(): Promise<void> {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  const caps = app.getHostCapabilities() as Record<string, unknown> | undefined;
  canSendMessage = Boolean(caps && caps.message);
  canUpdateContext = Boolean(caps && caps.updateModelContext);

  mountShell();
  if (!snapshot) await fetchSnapshot();
}

void boot();
