import type {
  AgentHealthSnapshot,
  AgentId,
  DispatchOptions,
  LocalAgentSession,
  ResumeOptions,
  SyzygyJob,
  UsageGuardSettings,
  UsageLimitCheckResult,
} from '../types.js';

export interface AgentAdapter {
  readonly id: AgentId;
  readonly displayName: string;
  readonly kind: 'host' | 'cli';

  syncActiveJobs(): void;
  refreshUsageAsync?(forceRefresh?: boolean): Promise<void>;
  getHealthSnapshot(
    guard: UsageGuardSettings,
    forceRefresh?: boolean,
    registered?: boolean,
  ): AgentHealthSnapshot;
  checkUsageLimit(guard: UsageGuardSettings, forceRefresh?: boolean): UsageLimitCheckResult;

  setBinaryOverride?(binaryPath: string | null): void;

  dispatch(opts: DispatchOptions): SyzygyJob;
  resume(opts: ResumeOptions): SyzygyJob;
  waitForJob(jobId: string, timeoutMs?: number): Promise<{ job: SyzygyJob; timedOut: boolean }>;
  cancel(jobId: string): { cancelled: boolean; reason?: string };

  listLocalSessions?(): LocalAgentSession[];
  deleteLocalSessions?(sessionIds: string[]): {
    deletedIds: string[];
    skippedRunning: string[];
    errors: string[];
  };
}
