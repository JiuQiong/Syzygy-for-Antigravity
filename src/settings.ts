import fs from 'node:fs';
import path from 'node:path';
import type {
  BuiltInAgentId,
  ComplexityRouteSlot,
  LimitExceededPolicy,
  PermissionMode,
  RouteTarget,
  RoutingMode,
  SyzygySettings,
  UiLanguage,
} from './types.js';

const VALID_AGENTS = new Set<BuiltInAgentId>(['antigravity', 'codex', 'dsh']);
const VALID_ROUTE_TARGETS = new Set<RouteTarget>([
  'antigravity',
  'codex',
  'dsh',
  'codex+dsh',
  'antigravity+codex',
  'antigravity+dsh',
]);
const VALID_PERMS = new Set<PermissionMode>(['read-only', 'workspace-write', 'danger-full-access']);
const VALID_ROUTING_MODES = new Set<RoutingMode>(['complexity', 'fixed']);
const VALID_LIMIT_POLICIES = new Set<LimitExceededPolicy>(['block', 'fallback', 'warn']);
const VALID_LANGS = new Set<UiLanguage>(['zh', 'en']);

export function createDefaultSettings(): SyzygySettings {
  return {
    version: 1,
    language: 'zh',
    routingMode: 'complexity',
    defaultAgent: 'antigravity',
    defaultPermissionMode: 'read-only',
    defaultAntigravityModel: '',
    defaultAntigravityReasoningEffort: '',
    defaultCodexModel: '',
    defaultCodexReasoningEffort: '',
    defaultDshProvider: '',
    defaultDshModel: '',
    defaultDshReasoningEffort: '',
    complexityRoutes: {
      high: {
        target: 'antigravity',
        permissionMode: 'read-only',
        antigravityModel: '',
        antigravityReasoningEffort: '',
        codexModel: '',
        codexReasoningEffort: '',
        dshProvider: '',
        dshModel: '',
        dshReasoningEffort: '',
      },
      low: {
        target: 'antigravity',
        permissionMode: 'workspace-write',
        antigravityModel: '',
        antigravityReasoningEffort: '',
        codexModel: '',
        codexReasoningEffort: '',
        dshProvider: '',
        dshModel: '',
        dshReasoningEffort: '',
      },
    },
    complexityGuidance:
      'high：深度架构设计、复杂疑难排障、跨模块影响分析、安全/性能深度审查；low：目标明确的执行任务（按规格编码、单测、文档撰写、常规重构）。',
    usageGuard: {
      enabled: false,
      onLimitExceeded: 'block',
      fallbackOrder: ['antigravity', 'dsh', 'codex'],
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

function sanitizeStr(val: unknown, fallback: string): string {
  return typeof val === 'string' ? val.trim() : fallback;
}

function sanitizeSlot(
  raw: Partial<ComplexityRouteSlot> | undefined,
  fallback: ComplexityRouteSlot,
): ComplexityRouteSlot {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  return {
    target: VALID_ROUTE_TARGETS.has(raw.target as RouteTarget)
      ? (raw.target as RouteTarget)
      : fallback.target,
    permissionMode: VALID_PERMS.has(raw.permissionMode as PermissionMode)
      ? (raw.permissionMode as PermissionMode)
      : fallback.permissionMode,
    antigravityModel: sanitizeStr(raw.antigravityModel, fallback.antigravityModel),
    antigravityReasoningEffort: sanitizeStr(
      raw.antigravityReasoningEffort,
      fallback.antigravityReasoningEffort,
    ),
    codexModel: sanitizeStr(raw.codexModel, fallback.codexModel),
    codexReasoningEffort: sanitizeStr(raw.codexReasoningEffort, fallback.codexReasoningEffort),
    dshProvider: sanitizeStr(raw.dshProvider, fallback.dshProvider),
    dshModel: sanitizeStr(raw.dshModel, fallback.dshModel),
    dshReasoningEffort: sanitizeStr(raw.dshReasoningEffort, fallback.dshReasoningEffort),
  };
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
      this.settings = this.mergeSettings(this.settings, raw);
    } catch {
      this.settings = createDefaultSettings();
    }
  }

  private mergeSettings(base: SyzygySettings, patch: Partial<SyzygySettings>): SyzygySettings {
    const next: SyzygySettings = {
      ...base,
      language: VALID_LANGS.has(patch.language as UiLanguage)
        ? (patch.language as UiLanguage)
        : base.language,
      routingMode: VALID_ROUTING_MODES.has(patch.routingMode as RoutingMode)
        ? (patch.routingMode as RoutingMode)
        : base.routingMode,
      defaultAgent: VALID_AGENTS.has(patch.defaultAgent as BuiltInAgentId)
        ? (patch.defaultAgent as BuiltInAgentId)
        : base.defaultAgent,
      defaultPermissionMode: VALID_PERMS.has(patch.defaultPermissionMode as PermissionMode)
        ? (patch.defaultPermissionMode as PermissionMode)
        : base.defaultPermissionMode,
      defaultAntigravityModel: sanitizeStr(
        patch.defaultAntigravityModel,
        base.defaultAntigravityModel,
      ),
      defaultAntigravityReasoningEffort: sanitizeStr(
        patch.defaultAntigravityReasoningEffort,
        base.defaultAntigravityReasoningEffort,
      ),
      defaultCodexModel: sanitizeStr(patch.defaultCodexModel, base.defaultCodexModel),
      defaultCodexReasoningEffort: sanitizeStr(
        patch.defaultCodexReasoningEffort,
        base.defaultCodexReasoningEffort,
      ),
      defaultDshProvider: sanitizeStr(patch.defaultDshProvider, base.defaultDshProvider),
      defaultDshModel: sanitizeStr(patch.defaultDshModel, base.defaultDshModel),
      defaultDshReasoningEffort: sanitizeStr(
        patch.defaultDshReasoningEffort,
        base.defaultDshReasoningEffort,
      ),
      complexityRoutes: {
        high: sanitizeSlot(patch.complexityRoutes?.high, base.complexityRoutes.high),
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
              VALID_AGENTS.has(x as BuiltInAgentId),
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
      },
      updatedAt: Date.now(),
    };

    if (next.usageGuard.fallbackOrder.length === 0) {
      next.usageGuard.fallbackOrder = ['antigravity', 'dsh', 'codex'];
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
