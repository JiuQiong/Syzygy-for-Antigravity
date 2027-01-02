import type { JobStore } from '../store.js';
import {
  AgentHealthSnapshot,
  AgentId,
  ALL_AGENT_IDS,
  BuiltInAgentId,
  EXTERNAL_AGENT_IDS,
  ExternalAgentId,
  GENERIC_CLI_AGENT_IDS,
  isExternalAgentId,
  isUnsupportedBlockedAgent,
  UsageGuardSettings,
} from '../types.js';
import { AntigravityAdapter } from './antigravity/antigravity-adapter.js';
import type { AgentAdapter } from './base.js';
import { CodexAdapter } from './codex/codex-adapter.js';
import { DshAdapter } from './dsh/dsh-adapter.js';
import { GenericCliAdapter } from './generic-cli/generic-cli-adapter.js';
import { CLI_AGENT_PROFILES } from './generic-cli/profiles.js';
import {
  AgentRuntimeProbe,
  type RuntimeClassificationContext,
  type StopBackgroundResult,
} from './runtime-probe.js';

export class AdapterRegistry {
  /** Active registered adapters that can be dispatched and monitored. */
  private readonly adapters = new Map<AgentId, AgentAdapter>();
  /** Complete catalog of all 12 built-in adapter instances (for detection & manual registration). */
  private readonly catalog = new Map<BuiltInAgentId, AgentAdapter>();
  private readonly store: JobStore;
  readonly runtimeProbe = new AgentRuntimeProbe();

  readonly antigravity: AntigravityAdapter;
  readonly codex: CodexAdapter;
  readonly dsh: DshAdapter;

  constructor(store: JobStore) {
    this.store = store;
    this.antigravity = new AntigravityAdapter(store);
    this.codex = new CodexAdapter(store);
    this.dsh = new DshAdapter(store);

    this.catalog.set('antigravity', this.antigravity);
    this.catalog.set('codex', this.codex);
    this.catalog.set('dsh', this.dsh);

    for (const id of GENERIC_CLI_AGENT_IDS) {
      this.catalog.set(id, new GenericCliAdapter(CLI_AGENT_PROFILES[id], store));
    }

    // v2.0: ONLY Antigravity host adapter is registered by default.
    // External agents are NOT auto-registered; call syncRegisteredAgents() with persisted user choices.
    this.register(this.antigravity);
  }

  register(adapter: AgentAdapter): void {
    const normalized = String(adapter.id).trim().toLowerCase();
    if (isUnsupportedBlockedAgent(normalized)) {
      throw new Error('Claude Code is not supported by Syzygy.');
    }
    this.adapters.set(adapter.id, adapter);
  }

  unregister(id: AgentId): void {
    if (id === 'antigravity') return;
    this.adapters.delete(id);
  }

  isRegistered(id: AgentId): boolean {
    return this.adapters.has(id);
  }

  listRegisteredIds(): BuiltInAgentId[] {
    return ALL_AGENT_IDS.filter((id) => this.adapters.has(id));
  }

  /**
   * Synchronize active registered external agents and custom binary overrides from saved settings.
   */
  syncRegisteredAgents(
    registeredExternalIds: ExternalAgentId[],
    binaryOverrides: Partial<Record<ExternalAgentId, string>> = {},
  ): void {
    const want = new Set<ExternalAgentId>();
    for (const rawId of registeredExternalIds) {
      if (isUnsupportedBlockedAgent(rawId)) {
        throw new Error('Claude Code is not supported by Syzygy.');
      }
      if (isExternalAgentId(rawId)) {
        want.add(rawId);
      }
    }

    for (const extId of EXTERNAL_AGENT_IDS) {
      const adapter = this.catalog.get(extId);
      if (!adapter) continue;
      adapter.setBinaryOverride?.(binaryOverrides[extId] ?? null);
      if (want.has(extId)) {
        if (!this.adapters.has(extId)) {
          this.register(adapter);
        }
      } else if (this.adapters.has(extId)) {
        this.unregister(extId);
      }
    }
  }

  get(id: AgentId): AgentAdapter {
    if (isUnsupportedBlockedAgent(id)) {
      throw new Error('Claude Code is not supported by Syzygy.');
    }
    const adapter = this.adapters.get(id);
    if (!adapter) {
      if (this.catalog.has(id as BuiltInAgentId)) {
        throw new Error(
          `Agent "${id}" is not registered in Syzygy. Please manually enable and register it in Syzygy Settings first.`,
        );
      }
      throw new Error(`Unknown Syzygy agent adapter: ${id}`);
    }
    return adapter;
  }

  getFromCatalog(id: BuiltInAgentId): AgentAdapter | undefined {
    return this.catalog.get(id);
  }

  list(): AgentAdapter[] {
    return Array.from(this.adapters.values());
  }

  syncAllActive(): void {
    for (const adapter of this.adapters.values()) {
      adapter.syncActiveJobs();
    }
  }

  async refreshAllRegisteredUsage(forceRefresh = false): Promise<void> {
    const tasks: Array<Promise<void>> = [this.runtimeProbe.refreshAsync(forceRefresh)];
    for (const adapter of this.adapters.values()) {
      if (adapter.refreshUsageAsync) {
        tasks.push(adapter.refreshUsageAsync(forceRefresh));
      }
    }
    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }
  }

  async refreshRuntimePresenceAsync(forceRefresh = false): Promise<void> {
    await this.runtimeProbe.refreshAsync(forceRefresh);
  }

  private buildRuntimeContext(
    installedByAgent: Partial<Record<BuiltInAgentId, boolean>>,
  ): RuntimeClassificationContext {
    const syzygyPidsByAgent: Partial<Record<BuiltInAgentId, Set<number>>> = {};
    const syzygySessionIdsByAgent: Partial<Record<BuiltInAgentId, Set<string>>> = {};
    const assignedCountsByAgent: Partial<Record<BuiltInAgentId, number>> = {};
    const now = Date.now();
    const RECENT_PID_GRACE_MS = 30_000;
    const RECENT_SESSION_GRACE_MS = 600_000;

    for (const job of this.store.listRawJobs()) {
      const aid = job.agentId as BuiltInAgentId;
      const isActive = job.status === 'running' || job.status === 'queued';
      const endedAt = job.completedAt ?? job.startedAt ?? job.createdAt;
      const ageSinceEnd = Math.max(0, now - endedAt);

      if (isActive) {
        assignedCountsByAgent[aid] = (assignedCountsByAgent[aid] ?? 0) + 1;
      }

      // Keep recently finished/cancelled Syzygy PIDs in exclusion set briefly so stale cached
      // processes or async exiting children never flicker as "working · native".
      if ((isActive || ageSinceEnd <= RECENT_PID_GRACE_MS) && typeof job.pid === 'number' && job.pid > 0) {
        let pids = syzygyPidsByAgent[aid];
        if (!pids) {
          pids = new Set<number>();
          syzygyPidsByAgent[aid] = pids;
        }
        pids.add(job.pid);
      }

      // Keep recently finished/cancelled Syzygy sessions in exclusion set so interrupted rollouts
      // or DSH projcache files with open turns never trigger false native activity.
      if ((isActive || ageSinceEnd <= RECENT_SESSION_GRACE_MS) && job.sessionId) {
        let sids = syzygySessionIdsByAgent[aid];
        if (!sids) {
          sids = new Set<string>();
          syzygySessionIdsByAgent[aid] = sids;
        }
        sids.add(job.sessionId);
      }
    }

    return {
      syzygyPidsByAgent,
      syzygySessionIdsByAgent,
      assignedCountsByAgent,
      installedByAgent,
    };
  }

  async stopStandbyAgentAsync(
    agentId: BuiltInAgentId,
    guard: UsageGuardSettings,
  ): Promise<StopBackgroundResult> {
    const installedByAgent: Partial<Record<BuiltInAgentId, boolean>> = {};
    for (const id of ALL_AGENT_IDS) {
      const adapter = this.catalog.get(id);
      if (adapter) {
        installedByAgent[id] = adapter.getHealthSnapshot(guard, false, this.adapters.has(id)).installed;
      }
    }
    const ctx = this.buildRuntimeContext(installedByAgent);
    return this.runtimeProbe.stopStandbyAgent(agentId, ctx);
  }

  getAllHealthSnapshots(
    guard: UsageGuardSettings,
    forceRefresh = false,
  ): Record<BuiltInAgentId, AgentHealthSnapshot> {
    const out = {} as Record<BuiltInAgentId, AgentHealthSnapshot>;
    const installedByAgent: Partial<Record<BuiltInAgentId, boolean>> = {};
    for (const id of ALL_AGENT_IDS) {
      const adapter = this.catalog.get(id)!;
      const isReg = this.adapters.has(id);
      const snap = adapter.getHealthSnapshot(guard, forceRefresh, isReg);
      out[id] = snap;
      installedByAgent[id] = snap.installed;
    }

    const runtimes = this.runtimeProbe.classifyAll(this.buildRuntimeContext(installedByAgent));
    for (const id of ALL_AGENT_IDS) {
      if (out[id]) {
        out[id].runtime = runtimes[id];
      }
    }
    return out;
  }
}
