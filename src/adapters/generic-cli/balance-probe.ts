import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import type {
  AgentBalanceSnapshot,
  AgentQuotaWindow,
  GenericCliAgentId,
} from '../../types.js';

const FETCH_TIMEOUT_MS = 3200;

function readTextSafe(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function readJsonSafe(filePath: string): Record<string, unknown> | null {
  const txt = readTextSafe(filePath);
  if (!txt) return null;
  try {
    // Strip simple // comments for jsonc files without breaking URLs
    const cleaned = txt.replace(/(^|\s)\/\/.*$/gm, '');
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function readYamlSafe(filePath: string): Record<string, unknown> | null {
  const txt = readTextSafe(filePath);
  if (!txt) return null;
  try {
    const parsed = YAML.parse(txt, { strict: false });
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function parseDotEnvFile(filePath: string): Record<string, string> {
  const txt = readTextSafe(filePath);
  const out: Record<string, string> = {};
  if (!txt) return out;
  for (const rawLine of txt.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && val) out[key] = val;
  }
  return out;
}

function extractTomlKeyValue(txt: string, keyNames: string[]): string | null {
  for (const key of keyNames) {
    const re = new RegExp(`^\\s*${key}\\s*=\\s*["']([^"'\\r\\n]+)["']`, 'im');
    const m = re.exec(txt);
    if (m?.[1]?.trim()) return m[1].trim();
  }
  return null;
}

function findStringRecursive(obj: unknown, keys: string[], minLen = 10): string | null {
  if (!obj || typeof obj !== 'object') return null;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const hit = findStringRecursive(item, keys, minLen);
      if (hit) return hit;
    }
    return null;
  }
  const rec = obj as Record<string, unknown>;
  for (const k of keys) {
    const v = rec[k];
    if (typeof v === 'string') {
      const t = v.trim();
      if (t.length >= minLen && !t.startsWith('${') && !t.includes(' ')) return t;
    }
  }
  for (const v of Object.values(rec)) {
    if (v && typeof v === 'object') {
      const hit = findStringRecursive(v, keys, minLen);
      if (hit) return hit;
    }
  }
  return null;
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit = {},
): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// ============================================================================
// Shared Provider Balance Queries (Moonshot, OpenRouter, DeepSeek, Zhipu, MiniMax, xAI, Cursor)
// ============================================================================

async function queryMoonshotBalance(
  apiKey: string,
  baseUrlOverride?: string | null,
): Promise<AgentBalanceSnapshot | null> {
  const base = (
    baseUrlOverride ||
    process.env.MOONSHOT_API_BASE_URL?.trim() ||
    'https://api.moonshot.cn/v1'
  ).replace(/\/+$/, '');
  const endpoint = base.endsWith('/v1')
    ? `${base}/users/me/balance`
    : `${base}/v1/users/me/balance`;

  const body = await fetchJsonWithTimeout(endpoint, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
  });
  const data = (body?.data ?? body) as Record<string, unknown> | undefined;
  const avail = Number(data?.available_balance);
  if (!Number.isFinite(avail)) return null;

  const isIntl = endpoint.includes('moonshot.ai');
  const currency = isIntl ? 'USD' : 'CNY';
  const cash = Number(data?.cash_balance);
  const voucher = Number(data?.voucher_balance);
  const parts: string[] = [];
  if (Number.isFinite(cash)) parts.push(`Cash ${cash.toFixed(2)}`);
  if (Number.isFinite(voucher) && voucher > 0) parts.push(`Voucher ${voucher.toFixed(2)}`);

  return {
    provider: 'Moonshot API',
    totalBalance: avail.toFixed(2),
    numericBalance: Number(avail.toFixed(4)),
    currency,
    detail: parts.length > 0 ? parts.join(' · ') : null,
    updatedAt: Date.now(),
  };
}

async function queryOpenRouterBalance(
  apiKey: string,
  baseUrlOverride?: string | null,
): Promise<AgentBalanceSnapshot | null> {
  const base = (
    baseUrlOverride ||
    process.env.OPENROUTER_API_BASE_URL?.trim() ||
    'https://openrouter.ai/api/v1'
  ).replace(/\/+$/, '');
  const body = await fetchJsonWithTimeout(`${base}/credits`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
  });
  const data = (body?.data ?? body) as Record<string, unknown> | undefined;
  const totalCredits = Number(data?.total_credits);
  const totalUsage = Number(data?.total_usage ?? 0);
  if (!Number.isFinite(totalCredits)) return null;

  const remain = Math.max(0, totalCredits - (Number.isFinite(totalUsage) ? totalUsage : 0));
  return {
    provider: 'OpenRouter',
    totalBalance: remain.toFixed(2),
    numericBalance: Number(remain.toFixed(4)),
    currency: 'USD',
    detail: `Used $${(Number.isFinite(totalUsage) ? totalUsage : 0).toFixed(2)} / $${totalCredits.toFixed(2)}`,
    updatedAt: Date.now(),
  };
}

async function queryDeepSeekOfficialBalance(
  apiKey: string,
  baseUrlOverride?: string | null,
): Promise<AgentBalanceSnapshot | null> {
  const base = (
    baseUrlOverride ||
    process.env.DEEPSEEK_API_BASE_URL?.trim() ||
    'https://api.deepseek.com'
  ).replace(/\/+$/, '');
  const body = await fetchJsonWithTimeout(`${base}/user/balance`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
  });
  const infos = Array.isArray(body?.balance_infos)
    ? (body!.balance_infos as Array<Record<string, unknown>>)
    : [];
  if (infos.length === 0) return null;
  const preferred = infos.find((x) => x.currency === 'CNY') ?? infos[0];
  const totalStr = preferred?.total_balance !== undefined ? String(preferred.total_balance) : null;
  if (!totalStr) return null;
  const num = Number(totalStr.replace(/[^0-9.-]/g, ''));
  return {
    provider: 'DeepSeek API',
    totalBalance: totalStr,
    numericBalance: Number.isFinite(num) ? num : null,
    currency: typeof preferred.currency === 'string' ? preferred.currency : 'CNY',
    updatedAt: Date.now(),
  };
}

async function queryZhipuCodingQuota(
  apiKey: string,
  baseUrlOverride?: string | null,
): Promise<AgentBalanceSnapshot | null> {
  const base = (
    baseUrlOverride ||
    process.env.ZHIPU_API_BASE_URL?.trim() ||
    'https://open.bigmodel.cn'
  ).replace(/\/+$/, '');
  const origin = base.replace(/\/api\/.*$/i, '');
  const body = await fetchJsonWithTimeout(`${origin}/api/monitor/usage/quota/limit`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
  });
  const data = (body?.data ?? body) as Record<string, unknown> | undefined;
  const limits = Array.isArray(data?.limits)
    ? (data!.limits as Array<Record<string, unknown>>)
    : [];
  if (limits.length === 0) return null;

  const windows: AgentQuotaWindow[] = [];
  for (const item of limits) {
    const type = String(item.type ?? '');
    const unit = Number(item.unit);
    const pct = Number(item.percentage ?? item.usedPercent ?? item.usage_percent);
    const used = Number(item.currentValue ?? item.usage ?? 0);
    const total = Number(item.usage_limit ?? item.total ?? item.limit ?? 0);
    let computedPct = Number.isFinite(pct) ? pct : total > 0 ? (used / total) * 100 : NaN;
    if (!Number.isFinite(computedPct)) continue;
    computedPct = Math.max(0, Math.min(100, Math.round(computedPct)));

    let label = type === 'TIME_LIMIT' ? 'Tools' : 'Quota';
    if (type === 'TOKENS_LIMIT' && unit === 3) label = '5h';
    else if (type === 'TOKENS_LIMIT' && unit === 6) label = '7d';
    else if (type === 'TIME_LIMIT' && unit === 5) label = 'Monthly';

    const resetRaw = Number(item.nextResetTime ?? item.resetTime);
    const resetsAt = Number.isFinite(resetRaw) && resetRaw > 0
      ? resetRaw < 10_000_000_000 ? resetRaw * 1000 : resetRaw
      : null;

    windows.push({
      label,
      usedPercent: computedPct,
      remainingText: `${Math.max(0, 100 - computedPct)}% left`,
      resetsAt,
    });
  }

  if (windows.length === 0) return null;
  const primary = windows[0];
  return {
    provider: origin.includes('z.ai') ? 'Z.ai Coding Plan' : 'BigModel Coding Plan',
    totalBalance: null,
    numericBalance: null,
    currency: null,
    quotaWindows: windows.slice(0, 2),
    detail: `${primary.label} ${primary.usedPercent}% used`,
    updatedAt: Date.now(),
  };
}

async function queryMiniMaxCodingQuota(
  apiKey: string,
  baseUrlOverride?: string | null,
): Promise<AgentBalanceSnapshot | null> {
  const candidates = baseUrlOverride
    ? [`${baseUrlOverride.replace(/\/+$/, '')}/v1/api/openplatform/coding_plan/remains`]
    : process.env.MINIMAX_API_BASE_URL?.trim()
      ? [`${process.env.MINIMAX_API_BASE_URL.trim().replace(/\/+$/, '')}/v1/api/openplatform/coding_plan/remains`]
      : [
          'https://www.minimaxi.com/v1/api/openplatform/coding_plan/remains',
          'https://api.minimax.io/v1/api/openplatform/coding_plan/remains',
        ];

  for (const url of candidates) {
    const body = await fetchJsonWithTimeout(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    });
    if (!body) continue;
    const baseResp = body.base_resp as Record<string, unknown> | undefined;
    if (baseResp && Number(baseResp.status_code ?? 0) !== 0) continue;

    const list = Array.isArray(body.model_remains)
      ? (body.model_remains as Array<Record<string, unknown>>)
      : [];
    if (list.length === 0) continue;

    const first = list[0];
    const total = Number(first.current_interval_total_count ?? 0);
    // Note: MiniMax's `current_interval_usage_count` field reports REMAINING count.
    const remaining = Number(first.current_interval_usage_count ?? 0);
    if (total <= 0) continue;

    const used = Math.max(0, total - remaining);
    const usedPct = Math.max(0, Math.min(100, Math.round((used / total) * 100)));
    const endTime = Number(first.end_time ?? 0);
    const resetsAt = endTime > 0 ? (endTime < 10_000_000_000 ? endTime * 1000 : endTime) : null;

    const windows: AgentQuotaWindow[] = [
      {
        label: '5h',
        usedPercent: usedPct,
        remainingText: `${remaining}/${total}`,
        resetsAt,
      },
    ];
    return {
      provider: 'MiniMax Coding Plan',
      totalBalance: null,
      numericBalance: null,
      currency: null,
      quotaWindows: windows,
      detail: `${remaining}/${total} left`,
      updatedAt: Date.now(),
    };
  }
  return null;
}

async function queryXaiPrepaidBalance(
  mgmtApiKey: string,
  teamId: string,
  baseUrlOverride?: string | null,
): Promise<AgentBalanceSnapshot | null> {
  const base = (
    baseUrlOverride ||
    process.env.XAI_MANAGEMENT_API_BASE_URL?.trim() ||
    'https://management-api.x.ai'
  ).replace(/\/+$/, '');
  const body = await fetchJsonWithTimeout(
    `${base}/v1/billing/teams/${encodeURIComponent(teamId)}/prepaid/balance`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${mgmtApiKey}`, Accept: 'application/json' },
    },
  );
  if (!body) return null;

  const totalObj = body.total as Record<string, unknown> | undefined;
  const rawVal =
    totalObj?.val ??
    body.balance ??
    body.prepaid_balance ??
    body.remaining_balance ??
    (body.data as Record<string, unknown> | undefined)?.balance;
  if (rawVal === undefined || rawVal === null) return null;

  let num = Number(String(rawVal).replace(/[^0-9.-]/g, ''));
  if (!Number.isFinite(num)) return null;
  // xAI prepaid balance `total.val` is often returned in cents or micro-dollars when integer; preserve if decimal or small
  if (totalObj?.val !== undefined && Number.isInteger(num) && Math.abs(num) >= 1000) {
    num = Math.abs(num) / 100;
  }
  return {
    provider: 'xAI Billing',
    totalBalance: num.toFixed(2),
    numericBalance: Number(num.toFixed(4)),
    currency: 'USD',
    updatedAt: Date.now(),
  };
}

async function queryCursorTeamSpend(
  adminApiKey: string,
  baseUrlOverride?: string | null,
): Promise<AgentBalanceSnapshot | null> {
  const base = (
    baseUrlOverride ||
    process.env.CURSOR_API_BASE_URL?.trim() ||
    'https://api.cursor.com'
  ).replace(/\/+$/, '');
  const auth = Buffer.from(`${adminApiKey}:`).toString('base64');
  const body = await fetchJsonWithTimeout(`${base}/teams/spend`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ page: 1, pageSize: 20 }),
  });
  if (!body) return null;

  const members = Array.isArray(body.teamMemberSpend)
    ? (body.teamMemberSpend as Array<Record<string, unknown>>)
    : [];
  const totalSpendCents = members.reduce((sum, m) => sum + Number(m.spendCents ?? 0), 0);
  const hardLimitDollars = Number(members[0]?.hardLimitOverrideDollars ?? body.hardLimitDollars ?? 0);
  const spendUsd = totalSpendCents / 100;

  if (hardLimitDollars > 0) {
    const remain = Math.max(0, hardLimitDollars - spendUsd);
    const usedPct = Math.max(0, Math.min(100, Math.round((spendUsd / hardLimitDollars) * 100)));
    return {
      provider: 'Cursor Team API',
      totalBalance: remain.toFixed(2),
      numericBalance: Number(remain.toFixed(4)),
      currency: 'USD',
      quotaWindows: [
        {
          label: 'Cycle',
          usedPercent: usedPct,
          remainingText: `$${remain.toFixed(2)} left`,
        },
      ],
      detail: `Spent $${spendUsd.toFixed(2)} / $${hardLimitDollars.toFixed(2)}`,
      updatedAt: Date.now(),
    };
  }

  return {
    provider: 'Cursor Team API',
    totalBalance: null,
    numericBalance: null,
    currency: 'USD',
    detail: `Cycle Spend $${spendUsd.toFixed(2)}`,
    updatedAt: Date.now(),
  };
}

// ============================================================================
// Per-Agent Local Credential Discovery + Probe Dispatcher
// ============================================================================

async function probeKimiWork(home: string): Promise<AgentBalanceSnapshot | null> {
  let apiKey = process.env.MOONSHOT_API_KEY?.trim() || process.env.KIMI_API_KEY?.trim() || null;
  let baseUrl: string | null = null;

  const tomlPaths = [
    path.join(home, '.kimi-code', 'config.toml'),
    path.join(home, '.kimi', 'config.toml'),
  ];
  for (const fp of tomlPaths) {
    const txt = readTextSafe(fp);
    if (!txt) continue;
    if (!apiKey) apiKey = extractTomlKeyValue(txt, ['api_key', 'apiKey', 'token']);
    if (!baseUrl) baseUrl = extractTomlKeyValue(txt, ['base_url', 'baseUrl']);
    if (apiKey) break;
  }

  if (!apiKey) return null;
  return queryMoonshotBalance(apiKey, baseUrl);
}

async function probeZCode(home: string): Promise<AgentBalanceSnapshot | null> {
  let apiKey =
    process.env.ZHIPU_API_KEY?.trim() ||
    process.env.BIGMODEL_API_KEY?.trim() ||
    process.env.ZAI_API_KEY?.trim() ||
    null;
  let baseUrl: string | null = process.env.ZAI_API_KEY?.trim() ? 'https://api.z.ai' : null;

  const files = [
    path.join(home, '.zcode', 'v2', 'credentials.json'),
    path.join(home, '.zcode', 'v2', 'provider_config.json'),
    path.join(home, '.zcode', 'v2', 'config.json'),
    path.join(home, '.zcode', 'cli', 'config.json'),
  ];
  for (const fp of files) {
    const obj = readJsonSafe(fp);
    if (!obj) continue;
    if (!apiKey) apiKey = findStringRecursive(obj, ['apiKey', 'api_key', 'token', 'key']);
    if (!baseUrl) {
      const foundBase = findStringRecursive(obj, ['baseUrl', 'base_url', 'endpoint'], 8);
      if (foundBase && /^https?:\/\//i.test(foundBase)) baseUrl = foundBase;
    }
    if (apiKey) break;
  }

  if (!apiKey) return null;
  return queryZhipuCodingQuota(apiKey, baseUrl);
}

async function probeMiniMaxCode(home: string): Promise<AgentBalanceSnapshot | null> {
  const dataDir = process.env.MINIMAX_DATA_DIR?.trim() || path.join(home, '.minimax');
  let apiKey =
    process.env.MINIMAX_SUBSCRIPTION_KEY?.trim() ||
    process.env.MINIMAX_API_KEY?.trim() ||
    null;

  for (const fp of [
    path.join(dataDir, 'credentials.json'),
    path.join(dataDir, 'auth.json'),
  ]) {
    if (apiKey) break;
    const obj = readJsonSafe(fp);
    if (obj) apiKey = findStringRecursive(obj, ['subscriptionKey', 'apiKey', 'api_key', 'token']);
  }
  if (!apiKey) {
    const yml = readYamlSafe(path.join(dataDir, 'config.yaml'));
    if (yml) apiKey = findStringRecursive(yml, ['subscriptionKey', 'apiKey', 'api_key', 'token']);
  }

  if (!apiKey) return null;
  return queryMiniMaxCodingQuota(apiKey);
}

async function probeOpenCode(home: string): Promise<AgentBalanceSnapshot | null> {
  const authPath = path.join(home, '.local', 'share', 'opencode', 'auth.json');
  const auth = readJsonSafe(authPath);

  const pickAuthKey = (providerNames: string[]): string | null => {
    if (!auth) return null;
    for (const p of providerNames) {
      const entry = auth[p];
      if (typeof entry === 'string' && entry.trim().length >= 12) return entry.trim();
      if (entry && typeof entry === 'object') {
        const k = findStringRecursive(entry, ['key', 'apiKey', 'api_key', 'token', 'access']);
        if (k) return k;
      }
    }
    return null;
  };

  const openRouterKey = pickAuthKey(['openrouter']) || process.env.OPENROUTER_API_KEY?.trim() || null;
  if (openRouterKey) {
    const res = await queryOpenRouterBalance(openRouterKey);
    if (res) return res;
  }

  const deepseekKey = pickAuthKey(['deepseek', 'deepseek-official']) || process.env.DEEPSEEK_API_KEY?.trim() || null;
  if (deepseekKey) {
    const res = await queryDeepSeekOfficialBalance(deepseekKey);
    if (res) return res;
  }

  const moonshotKey = pickAuthKey(['moonshot', 'moonshotai', 'kimi']) || process.env.MOONSHOT_API_KEY?.trim() || null;
  if (moonshotKey) {
    const res = await queryMoonshotBalance(moonshotKey);
    if (res) return res;
  }

  return null;
}

async function probeHermes(home: string): Promise<AgentBalanceSnapshot | null> {
  const dotEnv = parseDotEnvFile(path.join(home, '.hermes', '.env'));
  const cfg = readYamlSafe(path.join(home, '.hermes', 'config.yaml'));
  const configuredProvider = String(
    (cfg?.model as Record<string, unknown> | undefined)?.provider ?? '',
  ).toLowerCase();

  const getEnv = (name: string): string | null =>
    dotEnv[name]?.trim() || process.env[name]?.trim() || null;

  const tryOpenRouter = async () => {
    const k = getEnv('OPENROUTER_API_KEY');
    return k ? queryOpenRouterBalance(k) : null;
  };
  const tryDeepSeek = async () => {
    const k = getEnv('DEEPSEEK_API_KEY');
    return k ? queryDeepSeekOfficialBalance(k) : null;
  };
  const tryMoonshot = async () => {
    const k = getEnv('MOONSHOT_API_KEY') || getEnv('KIMI_API_KEY');
    return k ? queryMoonshotBalance(k) : null;
  };
  const tryXai = async () => {
    const k = getEnv('XAI_MANAGEMENT_API_KEY');
    const team = getEnv('XAI_TEAM_ID');
    return k && team ? queryXaiPrepaidBalance(k, team) : null;
  };

  if (configuredProvider.includes('deepseek')) {
    const r = await tryDeepSeek();
    if (r) return r;
  } else if (configuredProvider.includes('moonshot') || configuredProvider.includes('kimi')) {
    const r = await tryMoonshot();
    if (r) return r;
  } else if (configuredProvider.includes('xai')) {
    const r = await tryXai();
    if (r) return r;
  }

  return (
    (await tryOpenRouter()) ??
    (await tryDeepSeek()) ??
    (await tryMoonshot()) ??
    (await tryXai())
  );
}

async function probeGrokBuild(home: string): Promise<AgentBalanceSnapshot | null> {
  let mgmtKey = process.env.XAI_MANAGEMENT_API_KEY?.trim() || null;
  let teamId = process.env.XAI_TEAM_ID?.trim() || null;

  for (const fp of [
    path.join(home, '.grok', 'config.json'),
    path.join(home, '.config', 'grok', 'config.json'),
  ]) {
    const obj = readJsonSafe(fp);
    if (!obj) continue;
    if (!mgmtKey) mgmtKey = findStringRecursive(obj, ['managementApiKey', 'management_api_key']);
    if (!teamId) teamId = findStringRecursive(obj, ['teamId', 'team_id'], 4);
  }

  if (!mgmtKey || !teamId) return null;
  return queryXaiPrepaidBalance(mgmtKey, teamId);
}

async function probeCursor(home: string): Promise<AgentBalanceSnapshot | null> {
  let adminKey = process.env.CURSOR_ADMIN_API_KEY?.trim() || null;
  if (!adminKey) {
    const cfg = readJsonSafe(path.join(home, '.cursor', 'config.json'));
    if (cfg) adminKey = findStringRecursive(cfg, ['adminApiKey', 'admin_api_key']);
  }
  if (!adminKey) return null;
  return queryCursorTeamSpend(adminKey);
}

async function probeLocalQuotaFile(
  candidatePaths: string[],
  providerLabel: string,
  defaultCurrency = 'Credits',
): Promise<AgentBalanceSnapshot | null> {
  for (const fp of candidatePaths) {
    const obj = readJsonSafe(fp);
    if (!obj) continue;
    const rem = Number(
      obj.remainingCredits ?? obj.remaining_credits ?? obj.remaining ?? obj.balance ?? obj.credits,
    );
    const total = Number(obj.totalCredits ?? obj.total_credits ?? obj.limit ?? obj.quota ?? 0);
    if (Number.isFinite(rem)) {
      const usedPct =
        total > 0 ? Math.max(0, Math.min(100, Math.round(((total - rem) / total) * 100))) : null;
      return {
        provider: providerLabel,
        totalBalance: Number.isInteger(rem) ? String(rem) : rem.toFixed(2),
        numericBalance: rem,
        currency: typeof obj.currency === 'string' ? obj.currency : defaultCurrency,
        ...(usedPct !== null
          ? {
              quotaWindows: [
                { label: 'Quota', usedPercent: usedPct, remainingText: `${rem}/${total}` },
              ],
            }
          : {}),
        updatedAt: Date.now(),
      };
    }
  }
  return null;
}

/**
 * Probe live balance or coding-plan quota for a given GenericCliAgentId.
 * Never throws; returns null when credentials are absent or the upstream endpoint is unreachable.
 */
export async function probeGenericAgentBalance(
  agentId: GenericCliAgentId,
  homeOverride?: string,
): Promise<AgentBalanceSnapshot | null> {
  const home = homeOverride || os.homedir();
  switch (agentId) {
    case 'kimi-work':
      return probeKimiWork(home);
    case 'zocode':
      return probeZCode(home);
    case 'minimax-code':
      return probeMiniMaxCode(home);
    case 'opencode':
      return probeOpenCode(home);
    case 'hermes':
      return probeHermes(home);
    case 'grok-build':
      return probeGrokBuild(home);
    case 'cursor':
      return probeCursor(home);
    case 'qoder':
      return probeLocalQuotaFile(
        [
          path.join(home, '.qoder', 'usage.json'),
          path.join(home, '.qoder', 'quota.json'),
          path.join(home, '.qodercli', 'usage.json'),
        ],
        'Qoder Credits',
        'Credits',
      );
    case 'muse-code':
      return probeLocalQuotaFile(
        [
          path.join(home, '.config', 'muse', 'usage.json'),
          path.join(home, '.config', 'muse', 'quota.json'),
        ],
        'Muse Code',
        'Credits',
      );
    default:
      return null;
  }
}
