import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'syzygy-smoke-'));
const testDataDir = path.join(tmpDir, 'data');
const testDshHome = path.join(tmpDir, 'dsh-home');
fs.mkdirSync(testDataDir, { recursive: true });

// Simulate a standalone DSH CLI environment (NO dsh-usage/ directory, only session_projcache + cordis.patch.yml)
const projSessionsDir = path.join(testDshHome, 'storages', 'session_projcache', 'sessions');
const cliProfileDir = path.join(testDshHome, 'profiles', 'cli');
fs.mkdirSync(projSessionsDir, { recursive: true });
fs.mkdirSync(cliProfileDir, { recursive: true });
fs.writeFileSync(
  path.join(cliProfileDir, 'cordis.patch.yml'),
  `- id: deepseek-official\n  config:\n    apiKey: sk-test-deepseek-key-1234567890\n`,
  'utf8',
);
fs.writeFileSync(
  path.join(projSessionsDir, 'cli_sess_1.json'),
  JSON.stringify({
    record: {
      identity: { createdAt: Date.now(), model: 'deepseek-flash' },
      rows: {
        tokenUsage: {
          val: {
            totals: {
              uncachedInputTokens: 250_000,
              cacheReadTokens: 1_000_000,
              cacheWriteTokens: 0,
              outputTokens: 50_000,
            },
          },
        },
        sessionStats: { val: { turns: 4 } },
      },
    },
  }),
  'utf8',
);

// Local mock balance API server (tests all official provider balance/quota endpoints completely offline)
const mockApiServer = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const url = req.url || '';
  if (url === '/user/balance') {
    res.end(
      JSON.stringify({
        is_available: true,
        balance_infos: [{ currency: 'CNY', total_balance: '88.50', granted_balance: '0.00', topped_up_balance: '88.50' }],
      }),
    );
    return;
  }
  if (url === '/v1/users/me/balance') {
    res.end(
      JSON.stringify({
        code: 0,
        status: true,
        data: { available_balance: 49.58, cash_balance: 3.0, voucher_balance: 46.58 },
      }),
    );
    return;
  }
  if (url === '/api/monitor/usage/quota/limit') {
    res.end(
      JSON.stringify({
        data: {
          limits: [
            { type: 'TOKENS_LIMIT', unit: 3, percentage: 35 },
            { type: 'TOKENS_LIMIT', unit: 6, percentage: 12 },
          ],
        },
      }),
    );
    return;
  }
  if (url === '/v1/api/openplatform/coding_plan/remains') {
    res.end(
      JSON.stringify({
        base_resp: { status_code: 0 },
        model_remains: [{ current_interval_total_count: 200, current_interval_usage_count: 150 }],
      }),
    );
    return;
  }
  if (url === '/credits') {
    res.end(JSON.stringify({ data: { total_credits: 25.0, total_usage: 7.5 } }));
    return;
  }
  if (url.startsWith('/v1/billing/teams/')) {
    res.end(JSON.stringify({ total: { val: 4200 } }));
    return;
  }
  if (url === '/teams/spend') {
    res.end(JSON.stringify({ teamMemberSpend: [{ spendCents: 1200, hardLimitOverrideDollars: 50 }] }));
    return;
  }
  res.statusCode = 404;
  res.end('{}');
});

await new Promise((resolve) => mockApiServer.listen(0, '127.0.0.1', resolve));
const mockAddr = mockApiServer.address();
const mockBaseUrl = `http://127.0.0.1:${typeof mockAddr === 'object' && mockAddr ? mockAddr.port : 0}`;

// 1. PreToolUse guard hook tests
function runGuard(cmd) {
  const out = execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'guard-agent-exec.mjs')], {
    input: JSON.stringify({ toolCall: { args: { CommandLine: cmd } } }),
    encoding: 'utf8',
  });
  return JSON.parse(out);
}

assert.equal(runGuard('codex exec "hi"').decision, 'deny', 'should block raw codex exec');
assert.equal(
  runGuard('dsh --profile headless --json -').decision,
  'deny',
  'should block raw dsh headless',
);
assert.equal(runGuard('codex --version').decision, 'allow', 'should allow codex --version');
assert.equal(runGuard('dsh --version').decision, 'allow', 'should allow dsh --version');
assert.equal(runGuard('git status').decision, 'allow', 'should allow git status');
console.log('[PASS] PreToolUse guard hook');

// 2. MCP Server stdio JSON-RPC smoke tests
const serverEntry = path.join(repoRoot, 'dist', 'server.mjs');
assert.ok(fs.existsSync(serverEntry), 'dist/server.mjs must exist (run `npm run build` first)');

const child = spawn(
  process.execPath,
  [serverEntry, '--data-dir', testDataDir, '--cwd', repoRoot],
  {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      SYZYGY_DISABLE_RUNTIME_PROBE: '1',
      DSH_HOME: testDshHome,
      DEEPSEEK_API_KEY: '',
      DEEPSEEK_API_BASE_URL: mockBaseUrl,
      MOONSHOT_API_KEY: 'sk-test-moonshot-1234567890',
      MOONSHOT_API_BASE_URL: `${mockBaseUrl}/v1`,
      ZHIPU_API_KEY: 'sk-test-zhipu-1234567890',
      ZHIPU_API_BASE_URL: mockBaseUrl,
      MINIMAX_API_KEY: 'sk-test-minimax-1234567890',
      MINIMAX_API_BASE_URL: mockBaseUrl,
      OPENROUTER_API_KEY: 'sk-test-openrouter-1234567890',
      OPENROUTER_API_BASE_URL: mockBaseUrl,
      XAI_MANAGEMENT_API_KEY: 'sk-test-xai-mgmt-1234567890',
      XAI_TEAM_ID: 'team-test-1',
      XAI_MANAGEMENT_API_BASE_URL: mockBaseUrl,
      CURSOR_ADMIN_API_KEY: 'key-test-cursor-admin-1234567890',
      CURSOR_API_BASE_URL: mockBaseUrl,
    },
  },
);

let buf = '';
const pending = new Map();
let nextId = 1;
let stderrText = '';

child.stdout.on('data', (chunk) => {
  buf += chunk.toString('utf8');
  let idx;
  while ((idx = buf.indexOf('\n')) !== -1) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.id && pending.has(msg.id)) {
      const { resolve } = pending.get(msg.id);
      pending.delete(msg.id);
      resolve(msg);
    }
  }
});

child.stderr.on('data', (c) => {
  stderrText += c.toString('utf8');
});

function rpc(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`RPC timeout on ${method}. stderr=${stderrText}`)),
      10_000,
    );
    pending.set(id, {
      resolve: (msg) => {
        clearTimeout(timer);
        resolve(msg);
      },
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}

try {
  const initRes = await rpc('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'syzygy-smoke', version: '2.2.0' },
  });
  assert.equal(initRes.result?.serverInfo?.name, 'syzygy');
  assert.equal(initRes.result?.serverInfo?.version, '2.2.0');
  child.stdin.write(
    `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`,
  );

  const toolsRes = await rpc('tools/list');
  const toolsList = toolsRes.result?.tools ?? [];
  const toolNames = toolsList.map((t) => t.name);
  for (const name of [
    'open_syzygy_monitor',
    'syzygy_get_config',
    'syzygy_dispatch',
    'syzygy_dispatch_batch',
    'syzygy_resume',
    'syzygy_wait',
    'syzygy_get_job',
    'syzygy_list_jobs',
    'syzygy_cancel',
    'syzygy_host_task',
    'ui_update_settings',
    'ui_handoff_job',
    'ui_stop_background_agent',
  ]) {
    assert.ok(toolNames.includes(name), `missing tool ${name}`);
  }
  const byName = new Map(toolsList.map((t) => [t.name, t]));
  const openMeta = byName.get('open_syzygy_monitor')?._meta ?? {};
  assert.equal(openMeta?.ui?.resourceUri, 'ui://syzygy/dashboard.html', 'open_syzygy_monitor must bind dashboard UI');
  const entrypoints = openMeta?.['com.google.antigravity/ui']?.entrypoints ?? [];
  assert.ok(
    entrypoints.some((e) => e.type === 'aux_pane') && entrypoints.some((e) => e.type === 'global'),
    'open_syzygy_monitor must declare aux_pane and global entrypoints',
  );
  for (const nonInline of ['syzygy_dispatch', 'syzygy_dispatch_batch', 'syzygy_resume']) {
    const m = byName.get(nonInline)?._meta ?? {};
    assert.equal(m?.ui?.resourceUri, undefined, `${nonInline} must NOT embed inline chat UI`);
    assert.equal(m?.['ui/resourceUri'], undefined, `${nonInline} must NOT embed legacy inline chat UI`);
  }
  console.log(`[PASS] tools/list (${toolNames.length} tools · side-pane only, no inline chat iframe)`);

  const resRead = await rpc('resources/read', { uri: 'ui://syzygy/dashboard.html' });
  const html = resRead.result?.contents?.[0]?.text ?? '';
  assert.ok(html.includes('Syzygy') && html.length > 10_000, 'UI HTML resource must be non-empty');
  console.log(`[PASS] resources/read ui://syzygy/dashboard.html (${html.length} chars)`);

  // First-boot defaults: ONLY Antigravity registered (zero auto-registered external agents)
  const cfgRes = await rpc('tools/call', { name: 'syzygy_get_config', arguments: {} });
  const cfgText = cfgRes.result?.content?.[0]?.text ?? '';
  assert.ok(cfgText.includes('Registered Agents (1): antigravity'), `unexpected registered agents: ${cfgText}`);
  assert.ok(cfgText.includes('Fixed Default Agent: antigravity'));
  assert.ok(cfgText.includes('Complexity HIGH   -> antigravity'));
  assert.ok(cfgText.includes('Complexity MEDIUM -> antigravity'));
  assert.ok(cfgText.includes('Complexity LOW    -> antigravity'));
  assert.ok(cfgText.includes('Usage Guard: DISABLED'));
  console.log('[PASS] First-boot defaults (no auto-registration, H/M/L Antigravity, Limits OFF)');

  // Unregistered external agent dispatch must be rejected
  const unregRes = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: { prompt: 'hello', agent: 'opencode', cwd: repoRoot },
  });
  const unregText = unregRes.result?.content?.[0]?.text ?? unregRes.error?.message ?? '';
  assert.ok(unregRes.result?.isError || unregRes.error || unregText.includes('not registered'));
  console.log('[PASS] Unregistered external agent dispatch rejected');

  // Claude Code must be strictly rejected
  const claudeRes = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: { prompt: 'hello', agent: 'claude-code', cwd: repoRoot },
  });
  assert.ok(claudeRes.result?.isError || claudeRes.error, 'claude-code should be rejected');
  console.log('[PASS] Claude Code explicitly blocked');

  // 3-agent parallel target must be rejected
  const triRes = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: { prompt: 'hello', agent: 'antigravity+codex+dsh', cwd: repoRoot },
  });
  assert.ok(triRes.result?.isError || triRes.error, '3-agent parallel route should be rejected');
  console.log('[PASS] 3-agent parallel target blocked (dual-agent max enforced)');

  // Manually register all 11 external agents and verify live balance/quota probes + settings persistence
  const updRes = await rpc('tools/call', {
    name: 'ui_update_settings',
    arguments: {
      settings: {
        language: 'en',
        registeredAgents: [
          'codex',
          'dsh',
          'opencode',
          'grok-build',
          'muse-code',
          'zocode',
          'kimi-work',
          'qoder',
          'hermes',
          'cursor',
          'minimax-code',
        ],
        complexityRoutes: {
          high: { target: 'antigravity+codex', permissionMode: 'read-only' },
          medium: { target: 'opencode+cursor', permissionMode: 'workspace-write' },
          low: { target: 'dsh', permissionMode: 'workspace-write' },
        },
        usageGuard: {
          enabled: true,
          onLimitExceeded: 'block',
          codex: { enabled: true, maxPrimaryPercent: 1, maxSecondaryPercent: 1 },
          dsh: { enabled: true, maxDailyCost: 0, maxMonthlyCost: null, minBalance: null },
          cliAgents: {
            opencode: { enabled: true, maxDailyJobs: null, maxDailyTokens: null, maxDailyCostUsd: 0, minBalance: null },
            'kimi-work': { enabled: true, maxDailyJobs: null, maxDailyTokens: null, maxDailyCostUsd: null, minBalance: 50 },
          },
        },
      },
    },
  });
  assert.ok(!updRes.result?.isError, 'ui_update_settings should succeed');
  const snapSc = updRes.result?.structuredContent;
  assert.equal(snapSc?.registeredAgentIds?.length, 12, 'all 12 built-in agents should be registered');

  // Verify standalone DSH CLI live DeepSeek API balance + session cost estimation
  const dshUsage = snapSc?.agents?.dsh?.dshUsage;
  assert.ok(dshUsage, 'DSH CLI-only fallback should produce dshUsage');
  assert.equal(dshUsage.balances?.[0]?.totalBalance, '88.50', 'DSH should fetch live balance via cordis.patch.yml apiKey');
  assert.equal(dshUsage.estimated, true, 'DSH CLI-only cost should be marked estimated');
  assert.equal(dshUsage.source, 'api-and-sessions');
  assert.ok(dshUsage.todayCost > 0 && dshUsage.monthCost > 0);
  console.log(`[PASS] DSH CLI-only live API balance (CNY ${dshUsage.balances[0].totalBalance}) + session cost (≈${dshUsage.todayCost})`);

  // Verify all other agents' live balance & coding-plan quota probes
  const kimiBal = snapSc?.agents?.['kimi-work']?.genericUsage?.balance;
  assert.equal(kimiBal?.totalBalance, '49.58', 'Kimi Work should fetch Moonshot balance');
  const zcodeBal = snapSc?.agents?.zocode?.genericUsage?.balance;
  assert.equal(zcodeBal?.quotaWindows?.[0]?.usedPercent, 35, 'ZCode should fetch 5h coding plan quota');
  const mmBal = snapSc?.agents?.['minimax-code']?.genericUsage?.balance;
  assert.equal(mmBal?.quotaWindows?.[0]?.usedPercent, 25, 'MiniMax should fetch coding plan remains');
  const ocBal = snapSc?.agents?.opencode?.genericUsage?.balance;
  assert.equal(ocBal?.totalBalance, '17.50', 'OpenCode should fetch OpenRouter credits balance');
  const hermesBal = snapSc?.agents?.hermes?.genericUsage?.balance;
  assert.equal(hermesBal?.totalBalance, '17.50', 'Hermes should fetch OpenRouter credits balance');
  const grokBal = snapSc?.agents?.['grok-build']?.genericUsage?.balance;
  assert.equal(grokBal?.totalBalance, '42.00', 'Grok Build should fetch xAI prepaid balance');
  const curBal = snapSc?.agents?.cursor?.genericUsage?.balance;
  assert.equal(curBal?.totalBalance, '38.00', 'Cursor should compute remaining cycle limit from /teams/spend');
  console.log('[PASS] Live balance & quota probes verified (Kimi, ZCode, MiniMax, OpenCode, Hermes, Grok, Cursor)');

  // Verify usage limit hard-block on DSH, OpenCode (cost), and Kimi Work (minBalance floor 50 > 49.58)
  const blockDshRes = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: { prompt: 'test dsh block', agent: 'dsh', cwd: repoRoot },
  });
  assert.ok(blockDshRes.result?.isError || blockDshRes.error, 'DSH limit should hard-block');

  const blockOcRes = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: { prompt: 'test opencode block', agent: 'opencode', cwd: repoRoot },
  });
  assert.ok(blockOcRes.result?.isError || blockOcRes.error, 'OpenCode limit should hard-block');

  const blockKimiRes = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: { prompt: 'test kimi minBalance block', agent: 'kimi-work', cwd: repoRoot },
  });
  assert.ok(blockKimiRes.result?.isError || blockKimiRes.error, 'Kimi minBalance floor should hard-block');
  console.log('[PASS] Multi-agent usage limit & minBalance hard-block verified (DSH + OpenCode + Kimi)');

  // Verify Antigravity host task lifecycle with MEDIUM complexity
  const agyDisp = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: {
      prompt: 'Refactor module structure',
      title: 'Medium Refactor',
      agent: 'antigravity',
      complexity: 'medium',
      cwd: repoRoot,
    },
  });
  const agyJobId = agyDisp.result?.structuredContent?.selectedJobId;
  assert.ok(agyJobId && agyJobId.startsWith('agy_'));
  const agyDone = await rpc('tools/call', {
    name: 'syzygy_host_task',
    arguments: { action: 'complete', job_id: agyJobId, summary: 'Refactored cleanly.' },
  });
  assert.ok(!agyDone.result?.isError);
  console.log(`[PASS] Antigravity host task lifecycle with MEDIUM complexity (${agyJobId})`);

  // Verify runtime snapshot structure & standby-stop safety guardrails
  const snapRes = await rpc('tools/call', { name: 'ui_get_snapshot', arguments: {} });
  const rtAgy = snapRes.result?.structuredContent?.agents?.antigravity?.runtime;
  const rtCodex = snapRes.result?.structuredContent?.agents?.codex?.runtime;
  assert.equal(rtAgy?.state, 'online', 'Antigravity host should be online when idle');
  assert.equal(rtCodex?.state, 'offline', 'Codex should be offline when runtime probe disabled & no jobs');

  const stopHostRes = await rpc('tools/call', {
    name: 'ui_stop_background_agent',
    arguments: { agent: 'antigravity' },
  });
  assert.equal(stopHostRes.result?.structuredContent?.ok, false, 'Must never allow stopping host agent');

  const stopOfflineRes = await rpc('tools/call', {
    name: 'ui_stop_background_agent',
    arguments: { agent: 'codex' },
  });
  assert.equal(stopOfflineRes.result?.structuredContent?.ok, false, 'Must not stop offline agent');
  console.log('[PASS] Runtime presence snapshots & standby-stop safety guardrails');
} finally {
  child.kill();
  mockApiServer.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
