import type { JobStore } from '../store.js';
import type { AgentHealthSnapshot, AgentId, BuiltInAgentId, UsageGuardSettings } from '../types.js';
import { AntigravityAdapter } from './antigravity/antigravity-adapter.js';
import type { AgentAdapter } from './base.js';
import { CodexAdapter } from './codex/codex-adapter.js';
import { DshAdapter } from './dsh/dsh-adapter.js';

export class AdapterRegistry {
  private readonly adapters = new Map<AgentId, AgentAdapter>();
  readonly antigravity: AntigravityAdapter;
  readonly codex: CodexAdapter;
  readonly dsh: DshAdapter;

  constructor(store: JobStore) {
    this.antigravity = new AntigravityAdapter(store);
    this.codex = new CodexAdapter(store);
    this.dsh = new DshAdapter(store);

    this.register(this.antigravity);
    this.register(this.codex);
    this.register(this.dsh);
  }

  register(adapter: AgentAdapter): void {
    const normalized = String(adapter.id).trim().toLowerCase();
    if (normalized === 'claude' || normalized === 'claude-code' || normalized.includes('claude-code')) {
      throw new Error('Claude Code is not supported by Syzygy.');
    }
    this.adapters.set(adapter.id, adapter);
  }

  get(id: AgentId): AgentAdapter {
    const adapter = this.adapters.get(id);
    if (!adapter) {
      throw new Error(`Unknown Syzygy agent adapter: ${id}`);
    }
    return adapter;
  }

  list(): AgentAdapter[] {
    return Array.from(this.adapters.values());
  }

  syncAllActive(): void {
    for (const adapter of this.adapters.values()) {
      adapter.syncActiveJobs();
    }
  }

  getBuiltInHealthSnapshots(
    guard: UsageGuardSettings,
    forceRefresh = false,
  ): Record<BuiltInAgentId, AgentHealthSnapshot> {
    return {
      antigravity: this.antigravity.getHealthSnapshot(guard, forceRefresh),
      codex: this.codex.getHealthSnapshot(guard, forceRefresh),
      dsh: this.dsh.getHealthSnapshot(guard, forceRefresh),
    };
  }
}
