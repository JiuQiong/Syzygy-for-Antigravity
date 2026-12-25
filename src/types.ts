export type BuiltInAgentId = 'antigravity' | 'codex' | 'dsh';
export type AgentId = BuiltInAgentId | (string & {});
export type UiLanguage = 'zh' | 'en';

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
export type PermissionMode = 'read-only' | 'workspace-write' | 'danger-full-access';
export type ApprovalPolicy = 'never' | 'ask';
export type ComplexityLevel = 'high' | 'low';

export type RoutingMode = 'complexity' | 'fixed';
export type RouteTarget =
  | 'antigravity'
  | 'codex'
  | 'dsh'
  | 'codex+dsh'
  | 'antigravity+codex'
  | 'antigravity+dsh';

export type LimitExceededPolicy = 'block' | 'fallback' | 'warn';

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

export interface ComplexityRouteSlot {
  target: RouteTarget;
  permissionMode: PermissionMode;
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

export interface UsageGuardSettings {
  enabled: boolean;
  onLimitExceeded: LimitExceededPolicy;
  fallbackOrder: BuiltInAgentId[];
  codex: CodexLimitConfig;
  dsh: DshLimitConfig;
}

export interface SyzygySettings {
  version: number;
  language: UiLanguage;
  routingMode: RoutingMode;
  defaultAgent: BuiltInAgentId;
  defaultPermissionMode: PermissionMode;
  defaultAntigravityModel: string;
  defaultAntigravityReasoningEffort: string;
  defaultCodexModel: string;
  defaultCodexReasoningEffort: string;
  defaultDshProvider: string;
  defaultDshModel: string;
  defaultDshReasoningEffort: string;
  complexityRoutes: {
    high: ComplexityRouteSlot;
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

export interface AgentHealthSnapshot {
  id: AgentId;
  displayName: string;
  kind: 'host' | 'cli';
  available: boolean;
  binaryPath: string | null;
  version: string | null;
  modelCount: number;
  defaultModelLabel: string;
  hiddenSessionCount: number;
  runningJobs: number;
  completedJobs: number;
  activeInRouting: boolean;
  limitStatus: UsageLimitCheckResult;
  antigravityModels?: AntigravityModelsState;
  codexModels?: CodexModelsState;
  codexQuota?: CodexQuotaState | null;
  dshModels?: DshModelsState;
  dshUsage?: DshUsageState | null;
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
  agents: {
    antigravity: AgentHealthSnapshot;
    codex: AgentHealthSnapshot;
    dsh: AgentHealthSnapshot;
  };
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
