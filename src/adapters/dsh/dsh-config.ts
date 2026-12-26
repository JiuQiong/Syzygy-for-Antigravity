import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import type { DshModelInfo, DshModelsState } from '../../types.js';

export interface ResolvedDshLaunch {
  command: string;
  prefixArgs: string[];
  extraEnv: Record<string, string>;
  useShell: boolean;
  displayPath: string;
  version: string | null;
}

export function resolveDshHome(): string {
  const envHome = process.env.DSH_HOME?.trim();
  return envHome || path.join(os.homedir(), '.dsh');
}

/**
 * Discover all cordis.patch.yml files across DSH home and profiles (desktop, web, cli, tui, headless, etc.).
 */
export function discoverDshPatchFiles(dshHome = resolveDshHome()): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (fp: string) => {
    const key = process.platform === 'win32' ? fp.toLowerCase() : fp;
    if (seen.has(key)) return;
    if (fs.existsSync(fp)) {
      seen.add(key);
      ordered.push(fp);
    }
  };

  add(path.join(dshHome, 'cordis.patch.yml'));
  const profilesDir = path.join(dshHome, 'profiles');
  if (fs.existsSync(profilesDir)) {
    const priority = ['headless', 'cli', 'tui', 'default', 'web', 'desktop'];
    for (const p of priority) {
      add(path.join(profilesDir, p, 'cordis.patch.yml'));
    }
    try {
      for (const entry of fs.readdirSync(profilesDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        add(path.join(profilesDir, entry.name, 'cordis.patch.yml'));
      }
    } catch {
      // Ignore unreadable profiles directory
    }
  }
  return ordered;
}

function findApiKeyInValue(val: unknown, preferDeepSeek = false): string | null {
  if (!val || typeof val !== 'object') return null;
  if (Array.isArray(val)) {
    // First pass: entries explicitly mentioning deepseek
    for (const item of val) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const idStr = `${String(rec.id ?? '')} ${String(rec.name ?? '')} ${String(rec.provider ?? '')}`.toLowerCase();
      if (idStr.includes('deepseek')) {
        const hit = findApiKeyInValue(rec.config ?? rec, false);
        if (hit) return hit;
      }
    }
    if (!preferDeepSeek) {
      for (const item of val) {
        const hit = findApiKeyInValue(item, false);
        if (hit) return hit;
      }
    }
    return null;
  }

  const obj = val as Record<string, unknown>;
  // Check deepseek-official / deepseek nested provider objects first
  for (const key of ['deepseek-official', 'deepseek', 'deepseek-api']) {
    if (obj[key] && typeof obj[key] === 'object') {
      const hit = findApiKeyInValue(obj[key], false);
      if (hit) return hit;
    }
  }
  if (!preferDeepSeek) {
    for (const key of ['apiKey', 'api_key', 'apikey', 'token', 'key']) {
      const v = obj[key];
      if (typeof v === 'string') {
        const trimmed = v.trim();
        if (trimmed.length >= 16 && !trimmed.startsWith('${') && !trimmed.includes(' ')) {
          return trimmed;
        }
      }
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    if (!v || typeof v !== 'object') continue;
    const isDeepSeekBranch = k.toLowerCase().includes('deepseek');
    if (preferDeepSeek && !isDeepSeekBranch && k !== 'providers' && k !== 'config') continue;
    const hit = findApiKeyInValue(v, preferDeepSeek && !isDeepSeekBranch);
    if (hit) return hit;
  }
  return null;
}

/**
 * Resolve DeepSeek Official API key for read-only balance query (`GET /user/balance`).
 * Checked in order: DEEPSEEK_API_KEY env var -> all DSH cordis.patch.yml files -> DSH credential JSON files.
 * Never persisted or logged.
 */
export function resolveDeepSeekApiKey(dshHome = resolveDshHome()): string | null {
  const envKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (envKey && envKey.length >= 16) return envKey;

  for (const fp of discoverDshPatchFiles(dshHome)) {
    try {
      const parsed = YAML.parse(fs.readFileSync(fp, 'utf8'), { strict: false });
      const key = findApiKeyInValue(parsed, true);
      if (key) return key;
    } catch {
      // Ignore malformed YAML
    }
  }

  const credCandidates = [
    path.join(dshHome, 'credentials.json'),
    path.join(dshHome, 'storages', 'credentials.json'),
    path.join(dshHome, 'storages', 'secrets.json'),
  ];
  for (const fp of credCandidates) {
    if (!fs.existsSync(fp)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
      const key = findApiKeyInValue(parsed, true);
      if (key) return key;
    } catch {
      // Ignore malformed JSON
    }
  }

  return null;
}

function getFileMtimeMs(filePath: string): number | null {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return null;
  }
}

function probeDshCliVersion(exePath: string, cliJsPath: string): string | null {
  try {
    const out = execFileSync(exePath, ['--expose-internals', cliJsPath, '--version'], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    }).trim();
    const first = out.split(/\r?\n/)[0]?.trim();
    return first && /^[0-9]+\.[0-9]+/.test(first) ? first : null;
  } catch {
    return null;
  }
}

function buildDesktopDirectLaunch(installRoot: string): ResolvedDshLaunch | null {
  const exePath = path.join(installRoot, 'DeepSeek Harness.exe');
  const cliJsPath = path.join(
    installRoot,
    'resources',
    'app.asar',
    'dsh',
    'node_modules',
    '@deepseek-ai',
    'dsh-desktop-host',
    'lib',
    'cli.js',
  );
  const cmdPath = path.join(installRoot, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd');

  if (fs.existsSync(exePath) && fs.existsSync(path.join(installRoot, 'resources', 'app.asar'))) {
    return {
      command: exePath,
      prefixArgs: ['--expose-internals', cliJsPath],
      extraEnv: { ELECTRON_RUN_AS_NODE: '1' },
      useShell: false,
      displayPath: fs.existsSync(cmdPath) ? cmdPath : exePath,
      version: probeDshCliVersion(exePath, cliJsPath),
    };
  }
  return null;
}

function tryResolveFromCmdPath(cmdPath: string): ResolvedDshLaunch | null {
  if (!fs.existsSync(cmdPath)) return null;
  const maybeRoot = path.resolve(path.dirname(cmdPath), '..', '..', '..', '..');
  const direct = buildDesktopDirectLaunch(maybeRoot);
  if (direct) return direct;
  return {
    command: cmdPath,
    prefixArgs: [],
    extraEnv: {},
    useShell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmdPath),
    displayPath: cmdPath,
    version: null,
  };
}

function findWindowsInstallRoots(): string[] {
  const roots = new Set<string>();
  const localAppData = process.env.LOCALAPPDATA ?? '';
  const programFiles = process.env.PROGRAMFILES ?? 'C:\\Program Files';
  const programFilesX86 = process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)';

  const staticCandidates = [
    path.join(localAppData, 'Programs', 'DeepSeek Harness'),
    path.join(localAppData, 'Programs', 'deepseek-harness'),
    path.join(localAppData, 'DeepSeek Harness'),
    path.join(programFiles, 'DeepSeek Harness'),
    path.join(programFilesX86, 'DeepSeek Harness'),
  ];

  for (const c of staticCandidates) {
    if (c && fs.existsSync(c)) roots.add(c);
  }

  if (process.platform === 'win32' && roots.size === 0) {
    for (const psExe of ['pwsh.exe', 'powershell.exe']) {
      try {
        const out = execFileSync(
          psExe,
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            "Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match 'DeepSeek.*Harness' } | Select-Object -First 1 -ExpandProperty InstallLocation",
          ],
          { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] },
        ).trim();
        if (out && fs.existsSync(out)) {
          roots.add(out);
          break;
        }
      } catch {
        // Ignore
      }
    }
  }

  return Array.from(roots);
}

const BUILTIN_MODELS: Array<{
  provider: string;
  providerLabel: string;
  model: string;
  displayName: string;
  contextWindow: number;
  maxTokens: number;
}> = [
  {
    provider: 'deepseek-account',
    providerLabel: 'DeepSeek Account',
    model: 'deepseek-flash',
    displayName: 'DeepSeek V4.1 Flash',
    contextWindow: 1_000_000,
    maxTokens: 384_000,
  },
  {
    provider: 'deepseek-account',
    providerLabel: 'DeepSeek Account',
    model: 'deepseek-v4-pro',
    displayName: 'DeepSeek V4 Pro',
    contextWindow: 1_000_000,
    maxTokens: 384_000,
  },
  {
    provider: 'deepseek-official',
    providerLabel: 'DeepSeek API',
    model: 'deepseek-flash',
    displayName: 'DeepSeek Flash (API)',
    contextWindow: 1_000_000,
    maxTokens: 384_000,
  },
  {
    provider: 'deepseek-official',
    providerLabel: 'DeepSeek API',
    model: 'deepseek-v4-pro',
    displayName: 'DeepSeek V4 Pro (API)',
    contextWindow: 1_000_000,
    maxTokens: 384_000,
  },
];

interface PatchRow {
  id?: unknown;
  name?: unknown;
  disabled?: unknown;
  config?: Record<string, unknown>;
}

export class DshConfigReader {
  private cachedLaunch: ResolvedDshLaunch | null = null;
  private lastPatchSig = '';
  private cachedModels: DshModelsState | null = null;
  private cachedPiAiProviders: Record<string, unknown> | null = null;

  resolveDshBinary(): ResolvedDshLaunch {
    if (this.cachedLaunch && (this.cachedLaunch.useShell || fs.existsSync(this.cachedLaunch.command))) {
      return this.cachedLaunch;
    }

    const envBin = process.env.DSH_BIN?.trim();
    if (envBin) {
      const resolved = tryResolveFromCmdPath(envBin);
      if (resolved) {
        this.cachedLaunch = resolved;
        return resolved;
      }
    }

    try {
      const finder = process.platform === 'win32' ? 'where.exe' : 'which';
      const out = execFileSync(finder, ['dsh'], {
        encoding: 'utf8',
        timeout: 3000,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (const hit of out) {
        const resolved = tryResolveFromCmdPath(hit);
        if (resolved) {
          this.cachedLaunch = resolved;
          return resolved;
        }
      }
    } catch {
      // Continue
    }

    if (process.platform === 'win32') {
      for (const root of findWindowsInstallRoots()) {
        const direct = buildDesktopDirectLaunch(root);
        if (direct) {
          this.cachedLaunch = direct;
          return direct;
        }
      }
      this.cachedLaunch = {
        command: 'dsh',
        prefixArgs: [],
        extraEnv: {},
        useShell: true,
        displayPath: 'dsh',
        version: null,
      };
      return this.cachedLaunch;
    }

    this.cachedLaunch = {
      command: 'dsh',
      prefixArgs: [],
      extraEnv: {},
      useShell: false,
      displayPath: 'dsh',
      version: null,
    };
    return this.cachedLaunch;
  }

  getCachedBinaryInfo(): { binary: string | null; version: string | null } {
    if (!this.cachedLaunch) this.resolveDshBinary();
    return {
      binary: this.cachedLaunch?.displayPath ?? null,
      version: this.cachedLaunch?.version ?? null,
    };
  }

  private parsePatchFile(filePath: string): PatchRow[] {
    try {
      if (!fs.existsSync(filePath)) return [];
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = YAML.parse(raw, { strict: false });
      return Array.isArray(parsed) ? (parsed as PatchRow[]) : [];
    } catch {
      return [];
    }
  }

  readModelsState(): DshModelsState {
    const dshHome = resolveDshHome();
    const patchFiles = discoverDshPatchFiles(dshHome);
    const patchSig = patchFiles.map((fp) => `${fp}:${getFileMtimeMs(fp) ?? 0}`).join('|');

    if (this.cachedModels && patchSig === this.lastPatchSig) {
      return this.cachedModels;
    }

    let defaultProvider = 'deepseek-account';
    let defaultModel = 'deepseek-flash';
    const mergedPiAiProviders: Record<string, unknown> = {};
    const modelsMap = new Map<string, DshModelInfo>();

    for (const b of BUILTIN_MODELS) {
      modelsMap.set(`${b.provider}::${b.model}`, {
        provider: b.provider,
        providerLabel: b.providerLabel,
        model: b.model,
        displayName: b.displayName,
        contextWindow: b.contextWindow,
        maxTokens: b.maxTokens,
        isDefault: false,
        source: 'builtin',
      });
    }

    let sourcePath: string | null = null;
    for (const fp of patchFiles) {
      const rows = this.parsePatchFile(fp);
      if (rows.length === 0) continue;
      sourcePath = fp;

      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        if (row.id === 'agent-default-model' && row.config && typeof row.config === 'object') {
          if (typeof row.config.provider === 'string' && row.config.provider.trim()) {
            defaultProvider = row.config.provider.trim();
          }
          if (typeof row.config.model === 'string' && row.config.model.trim()) {
            defaultModel = row.config.model.trim();
          }
        }
        if (row.id === 'llm-pi-ai' && row.config && typeof row.config === 'object') {
          const providersObj = row.config.providers;
          if (providersObj && typeof providersObj === 'object' && !Array.isArray(providersObj)) {
            for (const [provId, provRaw] of Object.entries(providersObj as Record<string, unknown>)) {
              if (!provRaw || typeof provRaw !== 'object') continue;
              mergedPiAiProviders[provId] = provRaw;
              const provCfg = provRaw as Record<string, unknown>;
              const provLabel =
                typeof provCfg.displayName === 'string' && provCfg.displayName.trim()
                  ? provCfg.displayName.trim()
                  : provId;
              const list = Array.isArray(provCfg.models) ? provCfg.models : [];
              for (const entry of list) {
                if (!entry || typeof entry !== 'object') continue;
                const m = entry as Record<string, unknown>;
                const mId = typeof m.id === 'string' ? m.id.trim() : '';
                if (!mId) continue;
                const mName = typeof m.name === 'string' && m.name.trim() ? m.name.trim() : mId;
                const ctxWin = typeof m.contextWindow === 'number' ? m.contextWindow : null;
                const maxTok = typeof m.maxTokens === 'number' ? m.maxTokens : null;
                modelsMap.set(`${provId}::${mId}`, {
                  provider: provId,
                  providerLabel: provLabel,
                  model: mId,
                  displayName: mName,
                  contextWindow: ctxWin,
                  maxTokens: maxTok,
                  isDefault: false,
                  source: 'desktop-patch',
                });
              }
            }
          }
        }
      }
    }

    const defaultKey = `${defaultProvider}::${defaultModel}`;
    if (!modelsMap.has(defaultKey)) {
      modelsMap.set(defaultKey, {
        provider: defaultProvider,
        providerLabel: defaultProvider,
        model: defaultModel,
        displayName: defaultModel,
        contextWindow: null,
        maxTokens: null,
        isDefault: true,
        source: 'desktop-patch',
      });
    }

    for (const [k, info] of modelsMap.entries()) {
      info.isDefault = k === defaultKey;
    }

    const models = Array.from(modelsMap.values()).sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      if (a.provider !== b.provider) {
        if (a.provider === defaultProvider) return -1;
        if (b.provider === defaultProvider) return 1;
        return a.provider.localeCompare(b.provider);
      }
      return a.model.localeCompare(b.model);
    });

    const providerCounts = new Map<string, { id: string; label: string; modelCount: number }>();
    for (const m of models) {
      const existing = providerCounts.get(m.provider);
      if (existing) existing.modelCount += 1;
      else providerCounts.set(m.provider, { id: m.provider, label: m.providerLabel, modelCount: 1 });
    }

    this.lastPatchSig = patchSig;
    this.cachedPiAiProviders =
      Object.keys(mergedPiAiProviders).length > 0 ? mergedPiAiProviders : null;
    this.cachedModels = {
      defaultProvider,
      defaultModel,
      models,
      providers: Array.from(providerCounts.values()),
      sourcePath,
    };

    return this.cachedModels;
  }

  writeRunPatchFile(
    patchDir: string,
    jobId: string,
    opts: { provider?: string | null; model?: string | null },
  ): { patchPath: string; effectiveProvider: string; effectiveModel: string } {
    const modelsState = this.readModelsState();
    let effectiveProvider = opts.provider?.trim() || '';
    let effectiveModel = opts.model?.trim() || '';

    if (!effectiveProvider && effectiveModel.includes('/')) {
      const slashIdx = effectiveModel.indexOf('/');
      const maybeProv = effectiveModel.slice(0, slashIdx).trim();
      const maybeMod = effectiveModel.slice(slashIdx + 1).trim();
      if (maybeProv && maybeMod) {
        effectiveProvider = maybeProv;
        effectiveModel = maybeMod;
      }
    }

    if (!effectiveProvider && effectiveModel) {
      const matches = modelsState.models.filter((m) => m.model === effectiveModel);
      if (matches.length === 1) {
        effectiveProvider = matches[0].provider;
      } else if (matches.some((m) => m.provider === modelsState.defaultProvider)) {
        effectiveProvider = modelsState.defaultProvider;
      }
    }

    if (!effectiveProvider) effectiveProvider = modelsState.defaultProvider;
    if (!effectiveModel) effectiveModel = modelsState.defaultModel;

    const patchEntries: Array<Record<string, unknown>> = [
      { id: 'credentials', disabled: false },
      { id: 'authorization', disabled: false },
      { id: 'deepseek-account', disabled: false },
    ];

    if (this.cachedPiAiProviders && Object.keys(this.cachedPiAiProviders).length > 0) {
      patchEntries.push({
        id: 'llm-pi-ai',
        name: '@deepseek-ai/dsh-llm-pi-ai',
        config: { providers: this.cachedPiAiProviders },
      });
    }

    patchEntries.push({
      id: 'agent-default-model',
      name: '@deepseek-ai/dsh-agent-default-model',
      config: { provider: effectiveProvider, model: effectiveModel },
    });

    fs.mkdirSync(patchDir, { recursive: true });
    const patchPath = path.join(patchDir, `patch_${jobId}_${Date.now().toString(36)}.yml`);
    fs.writeFileSync(patchPath, YAML.stringify(patchEntries), 'utf8');

    return { patchPath, effectiveProvider, effectiveModel };
  }
}
