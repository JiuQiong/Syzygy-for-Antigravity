import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_AGENT_IDS,
  AgentModelPreference,
  BuiltInAgentId,
  ComplexityRouteSlot,
  ExternalAgentId,
  formatRouteTarget,
  GENERIC_CLI_AGENT_IDS,
  GenericCliAgentId,
  GenericCliLimitConfig,
  isBuiltInAgentId,
  isExternalAgentId,
  isGenericCliAgentId,
  isUnsupportedBlockedAgent,
  LimitExceededPolicy,
  parseRouteTarget,
  PermissionMode,
  RouteTarget,
  RoutingMode,
  SyzygySettings,
  UiLanguage,
} from './types.js';

const VALID_PERMS = new Set<PermissionMode>(['read-only', 'workspace-write', 'danger-full-access']);
const VALID_ROUTING_MODES = new Set<RoutingMode>(['complexity', 'fixed']);
const VALID_LIMIT_POLICIES = new Set<LimitExceededPolicy>(['block', 'fallback', 'warn']);
const VALID_LANGS = new Set<UiLanguage>(['zh', 'en']);

const LEGACY_V1_COMPLEXITY_GUIDANCE =
  'high：深度架构设计、复杂疑难排障、跨模块影响分析、安全/性能深度审查；low：目标明确的执行任务（按规格编码、单测、文档撰写、常规重构）。';

export const DEFAULT_COMPLEXITY_GUIDANCE =
  'high：深度架构设计、系统级技术选型、疑难根因排障、跨模块影响分析、安全与性能深度审查；\nmedium：折中平衡的常规研发——多文件功能实现、模块重构、接口/模块联调、需要一定上下文推理与方案权衡的任务；\nlow：目标明确、边界清晰的标准执行——按既定规格编码、单元测试补全、文档与注释撰写、局部机械式修改。';

function createEmptySlot(permissionMode: PermissionMode): ComplexityRouteSlot {
  return {
    target: 'antigravity',
    permissionMode,
    agentModels: {},
    antigravityModel: '',
    antigravityReasoningEffort: '',
    codexModel: '',
    codexReasoningEffort: '',
    dshProvider: '',
    dshModel: '',
    dshReasoningEffort: '',
  };
}

export function createDefaultCliLimitConfig(): GenericCliLimitConfig {
  return {
    enabled: false,
    maxDailyJobs: null,
    maxDailyTokens: null,
    maxDailyCostUsd: null,
    minBalance: null,
  };
}

function createDefaultCliAgentsLimits(): Record<GenericCliAgentId, GenericCliLimitConfig> {
  const out = {} as Record<GenericCliAgentId, GenericCliLimitConfig>;
  for (const id of GENERIC_CLI_AGENT_IDS) {
    out[id] = createDefaultCliLimitConfig();
  }
  return out;
}

export function createDefaultSettings(): SyzygySettings {
  return {
    version: 2,
    language: 'zh',
    // v2.0: NO auto-registration of external agents. User manually toggles installed agents in Settings.
    registeredAgents: [],
    agentBinaryOverrides: {},
    routingMode: 'complexity',
    defaultAgent: 'antigravity',
    defaultPermissionMode: 'read-only',
    defaultAgentModels: {},
    defaultAntigravityModel: '',
    defaultAntigravityReasoningEffort: '',
    defaultCodexModel: '',
    defaultCodexReasoningEffort: '',
    defaultDshProvider: '',
    defaultDshModel: '',
    defaultDshReasoningEffort: '',
    complexityRoutes: {
      high: createEmptySlot('read-only'),
      medium: createEmptySlot('workspace-write'),
      low: createEmptySlot('workspace-write'),
    },
    complexityGuidance: DEFAULT_COMPLEXITY_GUIDANCE,
    usageGuard: {
      enabled: false,
      onLimitExceeded: 'block',
      fallbackOrder: [...ALL_AGENT_IDS],
      codex: {
        enabled: false,
        maxPrimaryPercent: 85,
        maxSecondaryPercent: 90,
      },
      dsh: {
        enabled: false,
        maxDailyCost: 10,
        maxMonthlyCost: null,
        minBalance: null,
      },
      cliAgents: createDefaultCliAgentsLimits(),
    },
    updatedAt: Date.now(),
  };
}

function sanitizeNullableNumber(val: unknown, min: number, max?: number): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  if (n < min) return min;
  if (max !== undefined && n > max) return max;
  return Number(n.toFixed(4));
}

function sanitizeNullableInt(val: unknown, min: number, max?: number): number | null {
  const n = sanitizeNullableNumber(val, min, max);
  return n === null ? null : Math.floor(n);
}

function sanitizeStr(val: unknown, fallback: string): string {
  return typeof val === 'string' ? val.trim() : fallback;
}

function sanitizeRouteTarget(val: unknown, fallback: RouteTarget): RouteTarget {
  if (typeof val !== 'string' || !val.trim()) return fallback;
  const parts = val
    .split('+')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  if (parts.some((p) => isUnsupportedBlockedAgent(p))) {
    throw new Error('Claude Code is not supported by Syzygy.');
  }
  const parsed = parseRouteTarget(val);
  return formatRouteTarget(parsed[0], parsed[1]);
}

function sanitizeAgentModelsMap(
  raw: unknown,
  fallback: Partial<Record<BuiltInAgentId, AgentModelPreference>>,
): Partial<Record<BuiltInAgentId, AgentModelPreference>> {
  const result: Partial<Record<BuiltInAgentId, AgentModelPreference>> = {};
  for (const [k, v] of Object.entries(fallback ?? {})) {
    if (isBuiltInAgentId(k) && v && typeof v === 'object') {
      result[k] = {
        ...(v.provider ? { provider: v.provider } : {}),
        ...(v.model ? { model: v.model } : {}),
        ...(v.reasoningEffort ? { reasoningEffort: v.reasoningEffort } : {}),
      };
    }
  }
  if (!raw || typeof raw !== 'object') return result;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!isBuiltInAgentId(k) || !v || typeof v !== 'object') continue;
    const obj = v as Record<string, unknown>;
    const pref: AgentModelPreference = {
      provider: sanitizeStr(obj.provider, result[k]?.provider ?? ''),
      model: sanitizeStr(obj.model, result[k]?.model ?? ''),
      reasoningEffort: sanitizeStr(obj.reasoningEffort, result[k]?.reasoningEffort ?? ''),
    };
    result[k] = pref;
  }
  return result;
}

function syncLegacySlotFields(slot: ComplexityRouteSlot): ComplexityRouteSlot {
  const agy = slot.agentModels.antigravity;
  const cx = slot.agentModels.codex;
  const dsh = slot.agentModels.dsh;

  slot.antigravityModel = agy?.model ?? slot.antigravityModel ?? '';
  slot.antigravityReasoningEffort = agy?.reasoningEffort ?? slot.antigravityReasoningEffort ?? '';
  slot.codexModel = cx?.model ?? slot.codexModel ?? '';
  slot.codexReasoningEffort = cx?.reasoningEffort ?? slot.codexReasoningEffort ?? '';
  slot.dshProvider = dsh?.provider ?? slot.dshProvider ?? '';
  slot.dshModel = dsh?.model ?? slot.dshModel ?? '';
  slot.dshReasoningEffort = dsh?.reasoningEffort ?? slot.dshReasoningEffort ?? '';

  slot.agentModels.antigravity = {
    model: slot.antigravityModel,
    reasoningEffort: slot.antigravityReasoningEffort,
  };
  slot.agentModels.codex = {
    model: slot.codexModel,
    reasoningEffort: slot.codexReasoningEffort,
  };
  slot.agentModels.dsh = {
    provider: slot.dshProvider,
    model: slot.dshModel,
    reasoningEffort: slot.dshReasoningEffort,
  };
  return slot;
}

function sanitizeSlot(
  raw: Partial<ComplexityRouteSlot> | undefined,
  fallback: ComplexityRouteSlot,
): ComplexityRouteSlot {
  if (!raw || typeof raw !== 'object') {
    return syncLegacySlotFields({
      ...fallback,
      agentModels: sanitizeAgentModelsMap(undefined, fallback.agentModels),
    });
  }

  const mergedModels = sanitizeAgentModelsMap(raw.agentModels, fallback.agentModels);

  // Merge legacy fields if explicitly passed without agentModels overriding them
  if ('antigravityModel' in raw || 'antigravityReasoningEffort' in raw) {
    mergedModels.antigravity = {
      model: sanitizeStr(raw.antigravityModel, mergedModels.antigravity?.model ?? fallback.antigravityModel),
      reasoningEffort: sanitizeStr(
        raw.antigravityReasoningEffort,
        mergedModels.antigravity?.reasoningEffort ?? fallback.antigravityReasoningEffort,
      ),
    };
  }
  if ('codexModel' in raw || 'codexReasoningEffort' in raw) {
    mergedModels.codex = {
      model: sanitizeStr(raw.codexModel, mergedModels.codex?.model ?? fallback.codexModel),
      reasoningEffort: sanitizeStr(
        raw.codexReasoningEffort,
        mergedModels.codex?.reasoningEffort ?? fallback.codexReasoningEffort,
      ),
    };
  }
  if ('dshProvider' in raw || 'dshModel' in raw || 'dshReasoningEffort' in raw) {
    mergedModels.dsh = {
      provider: sanitizeStr(raw.dshProvider, mergedModels.dsh?.provider ?? fallback.dshProvider),
      model: sanitizeStr(raw.dshModel, mergedModels.dsh?.model ?? fallback.dshModel),
      reasoningEffort: sanitizeStr(
        raw.dshReasoningEffort,
        mergedModels.dsh?.reasoningEffort ?? fallback.dshReasoningEffort,
      ),
    };
  }

  const slot: ComplexityRouteSlot = {
    target: sanitizeRouteTarget(raw.target, fallback.target),
    permissionMode: VALID_PERMS.has(raw.permissionMode as PermissionMode)
      ? (raw.permissionMode as PermissionMode)
      : fallback.permissionMode,
    agentModels: mergedModels,
    antigravityModel: '',
    antigravityReasoningEffort: '',
    codexModel: '',
    codexReasoningEffort: '',
    dshProvider: '',
    dshModel: '',
    dshReasoningEffort: '',
  };
  return syncLegacySlotFields(slot);
}

function sanitizeRegisteredAgents(raw: unknown, fallback: ExternalAgentId[]): ExternalAgentId[] {
  if (!Array.isArray(raw)) return [...fallback];
  const out: ExternalAgentId[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const norm = item.trim().toLowerCase();
    if (isUnsupportedBlockedAgent(norm)) {
      throw new Error('Claude Code is not supported by Syzygy.');
    }
    if (isExternalAgentId(norm) && !out.includes(norm)) {
      out.push(norm);
    }
  }
  return out;
}

function sanitizeBinaryOverrides(
  raw: unknown,
  fallback: Partial<Record<ExternalAgentId, string>>,
): Partial<Record<ExternalAgentId, string>> {
  const out: Partial<Record<ExternalAgentId, string>> = { ...fallback };
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const norm = k.trim().toLowerCase();
    if (!isExternalAgentId(norm)) continue;
    if (typeof v === 'string') {
      const cleaned = v.trim();
      if (cleaned) out[norm] = cleaned;
      else delete out[norm];
    } else if (v === null) {
      delete out[norm];
    }
  }
  return out;
}

function sanitizeCliAgentLimits(
  raw: unknown,
  fallback: Partial<Record<GenericCliAgentId, GenericCliLimitConfig>>,
): Record<GenericCliAgentId, GenericCliLimitConfig> {
  const out = createDefaultCliAgentsLimits();
  for (const id of GENERIC_CLI_AGENT_IDS) {
    const prev = fallback?.[id];
    if (prev) {
      out[id] = {
        enabled: Boolean(prev.enabled),
        maxDailyJobs: prev.maxDailyJobs ?? null,
        maxDailyTokens: prev.maxDailyTokens ?? null,
        maxDailyCostUsd: prev.maxDailyCostUsd ?? null,
        minBalance: prev.minBalance ?? null,
      };
    }
  }
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const norm = k.trim().toLowerCase();
    if (!isGenericCliAgentId(norm) || !v || typeof v !== 'object') continue;
    const obj = v as Partial<GenericCliLimitConfig>;
    const prev = out[norm];
    out[norm] = {
      enabled: typeof obj.enabled === 'boolean' ? obj.enabled : prev.enabled,
      maxDailyJobs: 'maxDailyJobs' in obj ? sanitizeNullableInt(obj.maxDailyJobs, 1) : prev.maxDailyJobs,
      maxDailyTokens: 'maxDailyTokens' in obj ? sanitizeNullableInt(obj.maxDailyTokens, 100) : prev.maxDailyTokens,
      maxDailyCostUsd:
        'maxDailyCostUsd' in obj ? sanitizeNullableNumber(obj.maxDailyCostUsd, 0) : prev.maxDailyCostUsd,
      minBalance: 'minBalance' in obj ? sanitizeNullableNumber(obj.minBalance, 0) : prev.minBalance ?? null,
    };
  }
  return out;
}

export class SettingsStore {
  private readonly filePath: string;
  private settings: SyzygySettings;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'settings.json');
    this.settings = createDefaultSettings();
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!fs.existsSync(this.filePath)) {
      this.saveSync();
      return;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<SyzygySettings>;
      let needsSave = (raw.version ?? 1) < 2;
      if (raw.complexityGuidance?.trim() === LEGACY_V1_COMPLEXITY_GUIDANCE) {
        raw.complexityGuidance = DEFAULT_COMPLEXITY_GUIDANCE;
        needsSave = true;
      }
      this.settings = this.mergeSettings(this.settings, raw);
      if (needsSave) {
        this.settings.version = 2;
        this.saveSync();
      }
    } catch {
      this.settings = createDefaultSettings();
    }
  }

  private mergeSettings(base: SyzygySettings, patch: Partial<SyzygySettings>): SyzygySettings {
    const defaultAgentModels = sanitizeAgentModelsMap(
      patch.defaultAgentModels,
      base.defaultAgentModels,
    );

    if ('defaultAntigravityModel' in patch || 'defaultAntigravityReasoningEffort' in patch) {
      defaultAgentModels.antigravity = {
        model: sanitizeStr(
          patch.defaultAntigravityModel,
          defaultAgentModels.antigravity?.model ?? base.defaultAntigravityModel,
        ),
        reasoningEffort: sanitizeStr(
          patch.defaultAntigravityReasoningEffort,
          defaultAgentModels.antigravity?.reasoningEffort ?? base.defaultAntigravityReasoningEffort,
        ),
      };
    }
    if ('defaultCodexModel' in patch || 'defaultCodexReasoningEffort' in patch) {
      defaultAgentModels.codex = {
        model: sanitizeStr(
          patch.defaultCodexModel,
          defaultAgentModels.codex?.model ?? base.defaultCodexModel,
        ),
        reasoningEffort: sanitizeStr(
          patch.defaultCodexReasoningEffort,
          defaultAgentModels.codex?.reasoningEffort ?? base.defaultCodexReasoningEffort,
        ),
      };
    }
    if (
      'defaultDshProvider' in patch ||
      'defaultDshModel' in patch ||
      'defaultDshReasoningEffort' in patch
    ) {
      defaultAgentModels.dsh = {
        provider: sanitizeStr(
          patch.defaultDshProvider,
          defaultAgentModels.dsh?.provider ?? base.defaultDshProvider,
        ),
        model: sanitizeStr(
          patch.defaultDshModel,
          defaultAgentModels.dsh?.model ?? base.defaultDshModel,
        ),
        reasoningEffort: sanitizeStr(
          patch.defaultDshReasoningEffort,
          defaultAgentModels.dsh?.reasoningEffort ?? base.defaultDshReasoningEffort,
        ),
      };
    }

    const defAgyModel = defaultAgentModels.antigravity?.model ?? base.defaultAntigravityModel;
    const defAgyEffort =
      defaultAgentModels.antigravity?.reasoningEffort ?? base.defaultAntigravityReasoningEffort;
    const defCxModel = defaultAgentModels.codex?.model ?? base.defaultCodexModel;
    const defCxEffort =
      defaultAgentModels.codex?.reasoningEffort ?? base.defaultCodexReasoningEffort;
    const defDshProv = defaultAgentModels.dsh?.provider ?? base.defaultDshProvider;
    const defDshModel = defaultAgentModels.dsh?.model ?? base.defaultDshModel;
    const defDshEffort =
      defaultAgentModels.dsh?.reasoningEffort ?? base.defaultDshReasoningEffort;

    const next: SyzygySettings = {
      ...base,
      version: 2,
      language: VALID_LANGS.has(patch.language as UiLanguage)
        ? (patch.language as UiLanguage)
        : base.language,
      registeredAgents: sanitizeRegisteredAgents(patch.registeredAgents, base.registeredAgents),
      agentBinaryOverrides: sanitizeBinaryOverrides(
        patch.agentBinaryOverrides,
        base.agentBinaryOverrides,
      ),
      routingMode: VALID_ROUTING_MODES.has(patch.routingMode as RoutingMode)
        ? (patch.routingMode as RoutingMode)
        : base.routingMode,
      defaultAgent: sanitizeRouteTarget(patch.defaultAgent, base.defaultAgent),
      defaultPermissionMode: VALID_PERMS.has(patch.defaultPermissionMode as PermissionMode)
        ? (patch.defaultPermissionMode as PermissionMode)
        : base.defaultPermissionMode,
      defaultAgentModels,
      defaultAntigravityModel: defAgyModel,
      defaultAntigravityReasoningEffort: defAgyEffort,
      defaultCodexModel: defCxModel,
      defaultCodexReasoningEffort: defCxEffort,
      defaultDshProvider: defDshProv,
      defaultDshModel: defDshModel,
      defaultDshReasoningEffort: defDshEffort,
      complexityRoutes: {
        high: sanitizeSlot(patch.complexityRoutes?.high, base.complexityRoutes.high),
        medium: sanitizeSlot(patch.complexityRoutes?.medium, base.complexityRoutes.medium),
        low: sanitizeSlot(patch.complexityRoutes?.low, base.complexityRoutes.low),
      },
      complexityGuidance:
        typeof patch.complexityGuidance === 'string'
          ? patch.complexityGuidance.trim()
          : base.complexityGuidance,
      usageGuard: {
        enabled:
          typeof patch.usageGuard?.enabled === 'boolean'
            ? patch.usageGuard.enabled
            : base.usageGuard.enabled,
        onLimitExceeded: VALID_LIMIT_POLICIES.has(
          patch.usageGuard?.onLimitExceeded as LimitExceededPolicy,
        )
          ? (patch.usageGuard!.onLimitExceeded as LimitExceededPolicy)
          : base.usageGuard.onLimitExceeded,
        fallbackOrder: Array.isArray(patch.usageGuard?.fallbackOrder)
          ? (patch.usageGuard!.fallbackOrder.filter((x) =>
              typeof x === 'string' && isBuiltInAgentId(x),
            ) as BuiltInAgentId[])
          : [...base.usageGuard.fallbackOrder],
        codex: {
          enabled:
            typeof patch.usageGuard?.codex?.enabled === 'boolean'
              ? patch.usageGuard.codex.enabled
              : base.usageGuard.codex.enabled,
          maxPrimaryPercent:
            patch.usageGuard?.codex && 'maxPrimaryPercent' in patch.usageGuard.codex
              ? sanitizeNullableNumber(patch.usageGuard.codex.maxPrimaryPercent, 1, 100)
              : base.usageGuard.codex.maxPrimaryPercent,
          maxSecondaryPercent:
            patch.usageGuard?.codex && 'maxSecondaryPercent' in patch.usageGuard.codex
              ? sanitizeNullableNumber(patch.usageGuard.codex.maxSecondaryPercent, 1, 100)
              : base.usageGuard.codex.maxSecondaryPercent,
        },
        dsh: {
          enabled:
            typeof patch.usageGuard?.dsh?.enabled === 'boolean'
              ? patch.usageGuard.dsh.enabled
              : base.usageGuard.dsh.enabled,
          maxDailyCost:
            patch.usageGuard?.dsh && 'maxDailyCost' in patch.usageGuard.dsh
              ? sanitizeNullableNumber(patch.usageGuard.dsh.maxDailyCost, 0)
              : base.usageGuard.dsh.maxDailyCost,
          maxMonthlyCost:
            patch.usageGuard?.dsh && 'maxMonthlyCost' in patch.usageGuard.dsh
              ? sanitizeNullableNumber(patch.usageGuard.dsh.maxMonthlyCost, 0)
              : base.usageGuard.dsh.maxMonthlyCost,
          minBalance:
            patch.usageGuard?.dsh && 'minBalance' in patch.usageGuard.dsh
              ? sanitizeNullableNumber(patch.usageGuard.dsh.minBalance, 0)
              : base.usageGuard.dsh.minBalance,
        },
        cliAgents: sanitizeCliAgentLimits(patch.usageGuard?.cliAgents, base.usageGuard.cliAgents),
      },
      updatedAt: Date.now(),
    };

    if (next.usageGuard.fallbackOrder.length === 0) {
      next.usageGuard.fallbackOrder = [...ALL_AGENT_IDS];
    }
    return next;
  }

  getSettings(): SyzygySettings {
    return structuredClone(this.settings);
  }

  updateSettings(patch: Partial<SyzygySettings>): SyzygySettings {
    this.settings = this.mergeSettings(this.settings, patch);
    this.saveSync();
    return this.getSettings();
  }

  saveSync(): void {
    try {
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.settings, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Ignore transient write failures
    }
  }
}
