export type HostAgentId = 'antigravity';

export type GenericCliAgentId =
  | 'opencode'
  | 'grok-build'
  | 'muse-code'
  | 'zocode'
  | 'kimi-work'
  | 'qoder'
  | 'hermes'
  | 'cursor'
  | 'minimax-code';

export type ExternalAgentId = 'codex' | 'dsh' | GenericCliAgentId;
export type BuiltInAgentId = HostAgentId | ExternalAgentId;
export type AgentId = BuiltInAgentId | (string & {});
export type UiLanguage = 'zh' | 'en';

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
export type PermissionMode = 'read-only' | 'workspace-write' | 'danger-full-access';
export type ApprovalPolicy = 'never' | 'ask';
export type ComplexityLevel = 'high' | 'medium' | 'low';

export type RoutingMode = 'complexity' | 'fixed';

/**
 * Single agent ID ("antigravity", "codex", "opencode", ...) or dual-agent parallel pair ("codex+dsh", "opencode+cursor").
 * Maximum 2 distinct agents are supported; 3+ agents are not allowed.
 */
export type RouteTarget = string;

export type LimitExceededPolicy = 'block' | 'fallback' | 'warn';

export const HOST_AGENT_ID: HostAgentId = 'antigravity';

export const GENERIC_CLI_AGENT_IDS: readonly GenericCliAgentId[] = [
  'opencode',
  'grok-build',
  'muse-code',
  'zocode',
  'kimi-work',
  'qoder',
  'hermes',
  'cursor',
  'minimax-code',
] as const;

export const EXTERNAL_AGENT_IDS: readonly ExternalAgentId[] = [
  'codex',
  'dsh',
  ...GENERIC_CLI_AGENT_IDS,
] as const;

export const ALL_AGENT_IDS: readonly BuiltInAgentId[] = [
  HOST_AGENT_ID,
  ...EXTERNAL_AGENT_IDS,
] as const;

const ALL_AGENT_SET = new Set<string>(ALL_AGENT_IDS);
const EXTERNAL_AGENT_SET = new Set<string>(EXTERNAL_AGENT_IDS);
const GENERIC_CLI_SET = new Set<string>(GENERIC_CLI_AGENT_IDS);

export function isBuiltInAgentId(id: string): id is BuiltInAgentId {
  return ALL_AGENT_SET.has(id);
}

export function isExternalAgentId(id: string): id is ExternalAgentId {
  return EXTERNAL_AGENT_SET.has(id);
}

export function isGenericCliAgentId(id: string): id is GenericCliAgentId {
  return GENERIC_CLI_SET.has(id);
}

export function isUnsupportedBlockedAgent(id: string): boolean {
  const n = String(id ?? '').trim().toLowerCase();
  return n === 'claude' || n === 'claude-code' || n.includes('claude-code');
}

/**
 * Parse a RouteTarget ("a" or "a+b") into at most 2 distinct valid BuiltInAgentIds.
 */
export function parseRouteTarget(target: string | undefined | null): BuiltInAgentId[] {
  if (!target || typeof target !== 'string') return ['antigravity'];
  const parts = target
    .split('+')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is BuiltInAgentId => isBuiltInAgentId(s));
  const unique: BuiltInAgentId[] = [];
  for (const p of parts) {
    if (!unique.includes(p)) unique.push(p);
    if (unique.length >= 2) break;
  }
  return unique.length > 0 ? unique : ['antigravity'];
}

export function formatRouteTarget(
  primary: BuiltInAgentId,
  secondary?: BuiltInAgentId | '' | null,
): RouteTarget {
  if (!secondary || secondary === primary || !isBuiltInAgentId(secondary)) {
    return primary;
  }
  return `${primary}+${secondary}`;
}

export interface UsageTotals {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  uncachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
  cacheHitRate: number | null;
}

export interface TurnUsage extends UsageTotals {
  turnNumber: number;
  stepNumber?: number;
  startedAt: number;
  completedAt: number | null;
  durationMs: number | null;
}

export interface ContextPressureSnapshot {
  surfaceTokens: number;
  contextWindow: number | null;
  pressureTokens: number | null;
  systemTokens: number;
  toolsTokens: number;
  messageTokens: number;
}

export interface SessionPerfStats {
  llmMs: number;
  toolMs: number;
  ttftMs: number;
  ttftSteps: number;
  decodeMs: number;
  decodeTokens: number;
  decodeTokPerSec: number | null;
}

export interface CommandRecord {
  id: string;
  tool: string;
  command: string;
  status: 'in_progress' | 'completed' | 'failed' | 'declined';
  exitCode: number | null;
  output: string;
  outputTruncated: boolean;
  startedAt: number;
  completedAt: number | null;
  durationMs: number | null;
}

export interface ToolCallRecord {
  id: string;
  tool: string;
  inputSummary: string;
  status: 'in_progress' | 'completed' | 'error';
  outputPreview: string;
  startedAt: number;
  completedAt: number | null;
  durationMs: number | null;
}

export interface FileChangeRecord {
  id: string;
  path: string;
  kind: string;
  timestamp: number;
}

export type TimelineItemKind =
  | 'status'
  | 'command'
  | 'agent_message'
  | 'reasoning'
  | 'file_change'
  | 'tool_call'
  | 'warning'
  | 'error'
  | 'turn_usage';

export interface TimelineEvent {
  id: string;
  kind: TimelineItemKind;
  timestamp: number;
  title: string;
  detail?: string;
  status?: string;
  exitCode?: number | null;
  commandId?: string;
  filePath?: string;
  usage?: UsageTotals;
}

export interface SyzygyJob {
  id: string;
  agentId: AgentId;
  title: string;
  prompt: string;
  prompts: string[];
  cwd: string;
  permissionMode: PermissionMode;
  approvalPolicy: ApprovalPolicy;
  provider: string | null;
  model: string | null;
  reasoningEffort: string | null;
  ephemeral: boolean;
  worktree: boolean;
  addDirs: string[];
  status: JobStatus;
  sessionId: string | null;
  pid: number | null;
  complexity: ComplexityLevel | null;
  routingReason: string | null;
  batchId: string | null;
  batchTitle: string | null;
  handoffFromJobId: string | null;
  hostManaged: boolean;
  costUsd?: number | null;
  createdAt: number;
  startedAt: number | null;
  completedAt: number | null;
  exitCode: number | null;
  errorMessage: string | null;
  lastAgentMessage: string | null;
  usage: UsageTotals;
  turns: TurnUsage[];
  commands: CommandRecord[];
  toolCalls: ToolCallRecord[];
  fileChanges: FileChangeRecord[];
  timeline: TimelineEvent[];
  stderrTail: string[];
  contextPressure: ContextPressureSnapshot | null;
  perfStats: SessionPerfStats | null;
}

export interface JobSummary {
  id: string;
  agentId: AgentId;
  title: string;
  promptPreview: string;
  cwd: string;
  workspaceName: string;
  permissionMode: PermissionMode;
  provider: string | null;
  model: string | null;
  reasoningEffort: string | null;
  status: JobStatus;
  sessionId: string | null;
  complexity: ComplexityLevel | null;
  routingReason: string | null;
  batchId: string | null;
  batchTitle: string | null;
  handoffFromJobId: string | null;
  hostManaged: boolean;
  costUsd?: number | null;
  createdAt: number;
  startedAt: number | null;
  completedAt: number | null;
  durationMs: number;
  commandCount: number;
  runningCommandCount: number;
  failedCommandCount: number;
  toolCallCount: number;
  fileChangeCount: number;
  turnCount: number;
  usage: UsageTotals;
  errorMessage: string | null;
}

export interface BatchSummary {
  batchId: string;
  title: string;
  createdAt: number;
  jobIds: string[];
  agents: AgentId[];
  runningCount: number;
  completedCount: number;
  failedCount: number;
}

export interface GlobalMetrics {
  totalJobs: number;
  runningJobs: number;
  completedJobs: number;
  failedJobs: number;
  totalCommands: number;
  runningCommands: number;
  failedCommands: number;
  totalToolCalls: number;
  usage: UsageTotals;
}

export interface AntigravityModelInfo {
  id: string;
  displayName: string;
  supportedReasoningLevels: string[];
  defaultReasoningLevel: string | null;
}

export interface AntigravityModelsState {
  defaultModel: string;
  models: AntigravityModelInfo[];
}

export interface GenericAgentModelInfo {
  id: string;
  displayName: string;
  supportedReasoningLevels: string[];
  defaultReasoningLevel: string | null;
}

export interface GenericAgentModelsState {
  defaultModel: string;
  models: GenericAgentModelInfo[];
}

export interface AgentQuotaWindow {
  label: string;
  usedPercent: number;
  remainingText?: string | null;
  resetsAt?: number | null;
}

export interface AgentBalanceSnapshot {
  provider: string;
  totalBalance: string | null;
  numericBalance: number | null;
  currency: string | null;
  quotaWindows?: AgentQuotaWindow[];
  detail?: string | null;
  updatedAt: number;
}

export interface GenericAgentUsageState {
  todayDate: string;
  todayJobs: number;
  todayTokens: number;
  todayCostUsd: number;
  monthPrefix: string;
  monthJobs: number;
  monthTokens: number;
  monthCostUsd: number;
  balance?: AgentBalanceSnapshot | null;
  updatedAt: number;
}

export interface CodexModelInfo {
  slug: string;
  displayName: string;
  description: string;
  visibility: string;
  priority: number;
  defaultReasoningLevel: string | null;
  supportedReasoningLevels: string[];
  isDefault: boolean;
}

export interface CodexModelsState {
  defaultModel: string | null;
  defaultReasoningEffort: string | null;
  fetchedAt: string | null;
  source: 'cache' | 'config' | 'none';
  models: CodexModelInfo[];
}

export interface RateLimitWindow {
  usedPercent: number;
  windowMinutes: number;
  resetsAt: number | null;
}

export interface CodexQuotaState {
  planType: string | null;
  limitId: string | null;
  primary: RateLimitWindow | null;
  secondary: RateLimitWindow | null;
  creditsBalance: string | null;
  hasCredits: boolean;
  unlimited: boolean;
  updatedAt: number | null;
  sourceThreadId: string | null;
}

export interface DshModelInfo {
  provider: string;
  providerLabel: string;
  model: string;
  displayName: string;
  contextWindow: number | null;
  maxTokens: number | null;
  isDefault: boolean;
  source: 'desktop-patch' | 'builtin';
  supportedReasoningLevels?: string[];
}

export interface DshModelsState {
  defaultProvider: string;
  defaultModel: string;
  models: DshModelInfo[];
  providers: Array<{ id: string; label: string; modelCount: number }>;
  sourcePath: string | null;
}

export interface ProviderBalanceSnapshot {
  provider: string;
  displayName: string;
  currency: string | null;
  totalBalance: string | null;
  numericBalance: number | null;
  updatedAt: number | null;
}

export interface DailyLedgerSummary {
  date: string;
  calls: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  cost: number;
}

export interface DshUsageState {
  balances: ProviderBalanceSnapshot[];
  latestDay: DailyLedgerSummary | null;
  todayDate: string;
  todayCost: number;
  todayCalls: number;
  monthPrefix: string;
  monthCost: number;
  monthCalls: number;
  totalRecordedCost: number;
  totalRecordedCalls: number;
  updatedAt: number | null;
  /** Currency inferred for today/month spend (e.g. CNY or USD) */
  currency?: string | null;
  /** True when today/month spend was estimated from local session token logs (CLI-only DSH without usage-ledger.json) */
  estimated?: boolean;
  source?: 'desktop' | 'api-and-sessions' | 'sessions-estimated' | 'api-only';
}

export interface LocalAgentSession {
  id: string;
  agentId: AgentId;
  title: string;
  cwd: string;
  model: string | null;
  tokensUsed: number;
  cachedTokens: number;
  turns: number;
  createdAt: number;
  updatedAt: number;
  diskBytes: number;
  isRunning: boolean;
  linkedJobId: string | null;
}

export interface AgentModelPreference {
  provider?: string;
  model?: string;
  reasoningEffort?: string;
}

export interface ComplexityRouteSlot {
  target: RouteTarget;
  permissionMode: PermissionMode;
  agentModels: Partial<Record<BuiltInAgentId, AgentModelPreference>>;
  /** Legacy v1 convenience fields kept in sync for backward compatibility */
  antigravityModel: string;
  antigravityReasoningEffort: string;
  codexModel: string;
  codexReasoningEffort: string;
  dshProvider: string;
  dshModel: string;
  dshReasoningEffort: string;
}

export interface CodexLimitConfig {
  enabled: boolean;
  /** Max allowed 5h primary window usage percent (1..100), null = unlimited */
  maxPrimaryPercent: number | null;
  /** Max allowed 7d secondary window usage percent (1..100), null = unlimited */
  maxSecondaryPercent: number | null;
}

export interface DshLimitConfig {
  enabled: boolean;
  /** Max allowed daily spend in account currency, null = unlimited */
  maxDailyCost: number | null;
  /** Max allowed monthly spend in account currency, null = unlimited */
  maxMonthlyCost: number | null;
  /** Min allowed account balance floor, null = unlimited */
  minBalance: number | null;
}

export interface GenericCliLimitConfig {
  enabled: boolean;
  /** Max allowed jobs per calendar day, null = unlimited */
  maxDailyJobs: number | null;
  /** Max allowed total tokens per calendar day, null = unlimited */
  maxDailyTokens: number | null;
  /** Max allowed reported USD cost per calendar day, null = unlimited */
  maxDailyCostUsd: number | null;
  /** Min allowed account balance floor (when live balance API is available), null = unlimited */
  minBalance?: number | null;
}

export interface UsageGuardSettings {
  enabled: boolean;
  onLimitExceeded: LimitExceededPolicy;
  fallbackOrder: BuiltInAgentId[];
  codex: CodexLimitConfig;
  dsh: DshLimitConfig;
  cliAgents: Partial<Record<GenericCliAgentId, GenericCliLimitConfig>>;
}

export interface SyzygySettings {
  version: number;
  language: UiLanguage;
  /** External agents explicitly enabled & registered by the user (Antigravity is always active). */
  registeredAgents: ExternalAgentId[];
  /** Optional custom CLI binary path overrides per external agent. */
  agentBinaryOverrides: Partial<Record<ExternalAgentId, string>>;
  routingMode: RoutingMode;
  /** Single agent or dual parallel pair (Slot 1 + optional Slot 2). */
  defaultAgent: RouteTarget;
  defaultPermissionMode: PermissionMode;
  defaultAgentModels: Partial<Record<BuiltInAgentId, AgentModelPreference>>;
  /** Legacy v1 convenience fields kept in sync */
  defaultAntigravityModel: string;
  defaultAntigravityReasoningEffort: string;
  defaultCodexModel: string;
  defaultCodexReasoningEffort: string;
  defaultDshProvider: string;
  defaultDshModel: string;
  defaultDshReasoningEffort: string;
  complexityRoutes: {
    high: ComplexityRouteSlot;
    medium: ComplexityRouteSlot;
    low: ComplexityRouteSlot;
  };
  complexityGuidance: string;
  usageGuard: UsageGuardSettings;
  updatedAt: number;
}

export interface UsageLimitCheckResult {
  agentId: AgentId;
  allowed: boolean;
  enforced: boolean;
  action: 'allow' | 'block' | 'fallback' | 'warn';
  violations: string[];
  summary: string;
}

export type AgentRuntimeState = 'offline' | 'standby' | 'online' | 'working';
export type AgentWorkSource = 'none' | 'assigned' | 'native' | 'both';

export interface AgentRuntimeSnapshot {
  /** 4-level runtime presence: offline (未启动) | standby (隐藏后台在线) | online (显式客户端在线) | working (运行任务中) */
  state: AgentRuntimeState;
  /** Distinguishes Syzygy-assigned tasks vs agent's own native tasks when state === 'working' */
  workSource: AgentWorkSource;
  /** Number of Syzygy-dispatched active jobs for this agent */
  assignedTaskCount: number;
  /** Number of detected native (non-Syzygy) active tasks for this agent */
  nativeTaskCount: number;
  /** True if a visible desktop client window or interactive foreground CLI is running */
  hasVisibleClient: boolean;
  /** True if hidden/background client or daemon processes are running without a visible window */
  hasBackgroundProcess: boolean;
  /** Root PIDs eligible for safe termination ONLY while in standby state */
  backgroundPids: number[];
  /** Human-readable process/task hint for UI tooltip */
  detail: string | null;
}

export interface AgentHealthSnapshot {
  id: BuiltInAgentId;
  displayName: string;
  shortName: string;
  vendor: string;
  kind: 'host' | 'cli';
  /** Whether the user manually enabled/registered this agent in Syzygy. */
  registered: boolean;
  /** Whether a usable CLI binary / host runtime was detected on this machine. */
  installed: boolean;
  /** True when registered AND installed/connected. */
  available: boolean;
  binaryPath: string | null;
  binaryOverride: string | null;
  cliCommandHint: string;
  version: string | null;
  modelCount: number;
  defaultModelLabel: string;
  hiddenSessionCount: number;
  runningJobs: number;
  completedJobs: number;
  activeInRouting: boolean;
  limitMode: 'host' | 'codex-quota' | 'dsh-budget' | 'cli-usage';
  limitStatus: UsageLimitCheckResult;
  runtime?: AgentRuntimeSnapshot;
  antigravityModels?: AntigravityModelsState;
  codexModels?: CodexModelsState;
  codexQuota?: CodexQuotaState | null;
  dshModels?: DshModelsState;
  dshUsage?: DshUsageState | null;
  genericModels?: GenericAgentModelsState;
  genericUsage?: GenericAgentUsageState | null;
}

export interface TelemetryPoint {
  label: string;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  durationMs: number;
}

export interface DashboardSnapshot {
  serverTime: number;
  defaultWorkspace: string;
  settings: SyzygySettings;
  registeredAgentIds: BuiltInAgentId[];
  agents: Record<BuiltInAgentId, AgentHealthSnapshot>;
  hiddenSessionTotal: number;
  global: GlobalMetrics;
  byAgent: Record<BuiltInAgentId, GlobalMetrics>;
  jobs: JobSummary[];
  batches: BatchSummary[];
  selectedJobId: string | null;
  selectedJob: SyzygyJob | null;
  selectedBatchJobs: SyzygyJob[];
  telemetrySeries: TelemetryPoint[];
}

export interface DispatchOptions {
  prompt: string;
  title?: string;
  cwd?: string;
  permissionMode?: PermissionMode;
  approvalPolicy?: ApprovalPolicy;
  provider?: string;
  model?: string;
  reasoningEffort?: string;
  ephemeral?: boolean;
  worktree?: boolean;
  addDirs?: string[];
  complexity?: ComplexityLevel | null;
  routingReason?: string | null;
  batchId?: string | null;
  batchTitle?: string | null;
  handoffFromJobId?: string | null;
}

export interface ResumeOptions {
  jobId?: string;
  sessionId?: string;
  prompt: string;
  cwd?: string;
  permissionMode?: PermissionMode;
  approvalPolicy?: ApprovalPolicy;
  provider?: string;
  model?: string;
  reasoningEffort?: string;
}

export function createEmptyUsage(): UsageTotals {
  return {
    inputTokens: 0,
    cachedInputTokens: 0,
    cacheWriteInputTokens: 0,
    uncachedInputTokens: 0,
    outputTokens: 0,
    reasoningOutputTokens: 0,
    totalTokens: 0,
    cacheHitRate: null,
  };
}

/**
 * Compute normalized totals when `inputTokens` already includes `cachedInputTokens` (Codex style).
 */
export function computeCodexUsageTotals(raw: {
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens?: number;
  reasoningOutputTokens?: number;
}): UsageTotals {
  const inputTokens = Math.max(0, Math.floor(raw.inputTokens ?? 0));
  const cachedInputTokens = Math.max(0, Math.min(inputTokens, Math.floor(raw.cachedInputTokens ?? 0)));
  const cacheWriteInputTokens = Math.max(0, Math.floor(raw.cacheWriteInputTokens ?? 0));
  const uncachedInputTokens = Math.max(0, inputTokens - cachedInputTokens);
  const outputTokens = Math.max(0, Math.floor(raw.outputTokens ?? 0));
  const reasoningOutputTokens = Math.max(0, Math.floor(raw.reasoningOutputTokens ?? 0));
  const totalTokens = inputTokens + outputTokens;
  const cacheHitRate = inputTokens > 0 ? Number(((cachedInputTokens / inputTokens) * 100).toFixed(2)) : null;

  return {
    inputTokens,
    cachedInputTokens,
    cacheWriteInputTokens,
    uncachedInputTokens,
    outputTokens,
    reasoningOutputTokens,
    totalTokens,
    cacheHitRate,
  };
}

/**
 * Compute normalized totals when `uncachedInputTokens` is separate from `cachedInputTokens` and `cacheWriteInputTokens` (DSH style).
 */
export function computeDshUsageTotals(raw: {
  uncachedInputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens?: number;
  reasoningOutputTokens?: number;
}): UsageTotals {
  const uncachedInputTokens = Math.max(0, Math.floor(raw.uncachedInputTokens ?? 0));
  const cachedInputTokens = Math.max(0, Math.floor(raw.cachedInputTokens ?? 0));
  const cacheWriteInputTokens = Math.max(0, Math.floor(raw.cacheWriteInputTokens ?? 0));
  const inputTokens = uncachedInputTokens + cachedInputTokens + cacheWriteInputTokens;
  const outputTokens = Math.max(0, Math.floor(raw.outputTokens ?? 0));
  const reasoningOutputTokens = Math.max(0, Math.floor(raw.reasoningOutputTokens ?? 0));
  const totalTokens = inputTokens + outputTokens;
  const cacheDenominator = uncachedInputTokens + cachedInputTokens;
  const cacheHitRate =
    cacheDenominator > 0 ? Number(((cachedInputTokens / cacheDenominator) * 100).toFixed(2)) : null;

  return {
    inputTokens,
    cachedInputTokens,
    cacheWriteInputTokens,
    uncachedInputTokens,
    outputTokens,
    reasoningOutputTokens,
    totalTokens,
    cacheHitRate,
  };
}

export function sumUsageTotals(items: UsageTotals[]): UsageTotals {
  let uncachedInputTokens = 0;
  let cachedInputTokens = 0;
  let cacheWriteInputTokens = 0;
  let outputTokens = 0;
  let reasoningOutputTokens = 0;

  for (const item of items) {
    uncachedInputTokens += Math.max(0, item.uncachedInputTokens ?? 0);
    cachedInputTokens += Math.max(0, item.cachedInputTokens ?? 0);
    cacheWriteInputTokens += Math.max(0, item.cacheWriteInputTokens ?? 0);
    outputTokens += Math.max(0, item.outputTokens ?? 0);
    reasoningOutputTokens += Math.max(0, item.reasoningOutputTokens ?? 0);
  }

  return computeDshUsageTotals({
    uncachedInputTokens,
    cachedInputTokens,
    cacheWriteInputTokens,
    outputTokens,
    reasoningOutputTokens,
  });
}
