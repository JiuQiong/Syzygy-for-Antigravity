import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CodexModelInfo, CodexModelsState } from '../../types.js';

interface RawReasoningLevel {
  effort?: unknown;
}

interface RawCachedModel {
  slug?: unknown;
  display_name?: unknown;
  description?: unknown;
  visibility?: unknown;
  supported_in_api?: unknown;
  priority?: unknown;
  default_reasoning_level?: unknown;
  supported_reasoning_levels?: unknown;
}

interface RawModelsCache {
  fetched_at?: unknown;
  models?: unknown;
}

export function resolveCodexHome(): string {
  const envHome = process.env.CODEX_HOME?.trim();
  return envHome || path.join(os.homedir(), '.codex');
}

function getFileMtimeMs(filePath: string): number | null {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return null;
  }
}

function parseTopLevelTomlString(content: string, key: string): string | null {
  const lines = content.split(/\r?\n/);
  const keyPattern = new RegExp(`^${key}\\s*=\\s*(?:"([^"\\r\\n]+)"|'([^'\\r\\n]+)')`);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) break;
    const match = keyPattern.exec(line);
    if (match) {
      return (match[1] ?? match[2] ?? '').trim() || null;
    }
  }
  return null;
}

export class CodexConfigReader {
  private lastConfigMtime: number | null | undefined = undefined;
  private lastCacheMtime: number | null | undefined = undefined;
  private cachedState: CodexModelsState | null = null;

  readModelsState(): CodexModelsState {
    const codexHome = resolveCodexHome();
    const configPath = path.join(codexHome, 'config.toml');
    const cachePath = path.join(codexHome, 'models_cache.json');

    const configMtime = getFileMtimeMs(configPath);
    const cacheMtime = getFileMtimeMs(cachePath);

    if (
      this.cachedState &&
      configMtime === this.lastConfigMtime &&
      cacheMtime === this.lastCacheMtime
    ) {
      return this.cachedState;
    }

    let defaultModel: string | null = null;
    let defaultReasoningEffort: string | null = null;

    if (configMtime !== null) {
      try {
        const tomlText = fs.readFileSync(configPath, 'utf8');
        defaultModel = parseTopLevelTomlString(tomlText, 'model');
        defaultReasoningEffort = parseTopLevelTomlString(tomlText, 'model_reasoning_effort');
      } catch {
        // Ignore unreadable config.toml
      }
    }

    let fetchedAt: string | null = null;
    const modelsMap = new Map<string, CodexModelInfo>();

    if (cacheMtime !== null) {
      try {
        const raw = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as RawModelsCache;
        if (typeof raw.fetched_at === 'string' && raw.fetched_at.trim()) {
          fetchedAt = raw.fetched_at.trim();
        }
        if (Array.isArray(raw.models)) {
          for (const entry of raw.models as RawCachedModel[]) {
            const slug = typeof entry?.slug === 'string' ? entry.slug.trim() : '';
            if (!slug || modelsMap.has(slug)) continue;
            if (entry.supported_in_api === false) continue;

            const displayName =
              typeof entry.display_name === 'string' && entry.display_name.trim()
                ? entry.display_name.trim()
                : slug;
            const description =
              typeof entry.description === 'string' ? entry.description.trim() : '';
            const visibility =
              typeof entry.visibility === 'string' && entry.visibility.trim()
                ? entry.visibility.trim()
                : 'list';
            const priority =
              typeof entry.priority === 'number' && Number.isFinite(entry.priority)
                ? entry.priority
                : 999;
            const defaultReasoningLevel =
              typeof entry.default_reasoning_level === 'string' &&
              entry.default_reasoning_level.trim()
                ? entry.default_reasoning_level.trim()
                : null;
            const supportedReasoningLevels: string[] = [];
            if (Array.isArray(entry.supported_reasoning_levels)) {
              for (const lvl of entry.supported_reasoning_levels as RawReasoningLevel[]) {
                const eff = typeof lvl?.effort === 'string' ? lvl.effort.trim() : '';
                if (eff) supportedReasoningLevels.push(eff);
              }
            }

            modelsMap.set(slug, {
              slug,
              displayName,
              description,
              visibility,
              priority,
              defaultReasoningLevel,
              supportedReasoningLevels,
              isDefault: Boolean(defaultModel && slug === defaultModel),
            });
          }
        }
      } catch {
        // Ignore malformed models_cache.json
      }
    }

    if (defaultModel && !modelsMap.has(defaultModel)) {
      modelsMap.set(defaultModel, {
        slug: defaultModel,
        displayName: defaultModel,
        description: '~/.codex/config.toml 中配置的默认模型',
        visibility: 'list',
        priority: 0,
        defaultReasoningLevel: defaultReasoningEffort,
        supportedReasoningLevels: defaultReasoningEffort ? [defaultReasoningEffort] : [],
        isDefault: true,
      });
    }

    const models = Array.from(modelsMap.values()).sort((a, b) => {
      const aListed = a.visibility === 'list' ? 0 : 1;
      const bListed = b.visibility === 'list' ? 0 : 1;
      if (aListed !== bListed) return aListed - bListed;
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.slug.localeCompare(b.slug);
    });

    const source: CodexModelsState['source'] =
      cacheMtime !== null && models.length > 0 ? 'cache' : defaultModel ? 'config' : 'none';

    const state: CodexModelsState = {
      defaultModel,
      defaultReasoningEffort,
      fetchedAt,
      source,
      models,
    };

    this.lastConfigMtime = configMtime;
    this.lastCacheMtime = cacheMtime;
    this.cachedState = state;
    return state;
  }
}
