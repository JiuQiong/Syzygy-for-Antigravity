import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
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
// Simulate a standalone DSH CLI environment (NO dsh-usage/ directory, only session_projcache tokens)
const projSessionsDir = path.join(testDshHome, 'storages', 'session_projcache', 'sessions');
fs.mkdirSync(projSessionsDir, { recursive: true });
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
    env: { ...process.env, DSH_HOME: testDshHome, DEEPSEEK_API_KEY: '' },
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
    clientInfo: { name: 'syzygy-smoke', version: '2.0.0' },
  });
  assert.equal(initRes.result?.serverInfo?.name, 'syzygy');
  assert.equal(initRes.result?.serverInfo?.version, '2.0.1');
  child.stdin.write(
    `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`,
  );

  const toolsRes = await rpc('tools/list');
  const toolNames = (toolsRes.result?.tools ?? []).map((t) => t.name);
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
  ]) {
    assert.ok(toolNames.includes(name), `missing tool ${name}`);
  }
  console.log(`[PASS] tools/list (${toolNames.length} tools)`);

  const resRead = await rpc('resources/read', { uri: 'ui://syzygy/dashboard.html' });
  const html = resRead.result?.contents?.[0]?.text ?? '';
  assert.ok(html.includes('Syzygy') && html.length > 10_000, 'UI HTML resource must be non-empty');
  console.log(`[PASS] resources/read ui://syzygy/dashboard.html (${html.length} chars)`);

  // First-boot defaults: ONLY Antigravity registered (zero auto-registered external agents), H/M/L all Antigravity, Usage Guard OFF
  const cfgRes = await rpc('tools/call', { name: 'syzygy_get_config', arguments: {} });
  const cfgText = cfgRes.result?.content?.[0]?.text ?? '';
  assert.ok(cfgText.includes('Registered Agents (1): antigravity'), `unexpected registered agents: ${cfgText}`);
  assert.ok(cfgText.includes('Fixed Default Agent: antigravity'));
  assert.ok(cfgText.includes('Complexity HIGH   -> antigravity'));
  assert.ok(cfgText.includes('Complexity MEDIUM -> antigravity'));
  assert.ok(cfgText.includes('Complexity LOW    -> antigravity'));
  assert.ok(cfgText.includes('Usage Guard: DISABLED'));
  console.log('[PASS] First-boot defaults (no auto-registration, H/M/L Antigravity, Limits OFF)');

  // Dispatching an unregistered external agent must be rejected clearly
  const unregRes = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: { prompt: 'hello', agent: 'opencode', cwd: repoRoot },
  });
  const unregText = unregRes.result?.content?.[0]?.text ?? unregRes.error?.message ?? '';
  assert.ok(
    unregRes.result?.isError || unregRes.error || unregText.includes('not registered'),
    'unregistered agent should be rejected',
  );
  console.log('[PASS] Unregistered external agent dispatch rejected');

  // Claude Code must be strictly rejected
  const claudeRes = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: { prompt: 'hello', agent: 'claude-code', cwd: repoRoot },
  });
  assert.ok(claudeRes.result?.isError || claudeRes.error, 'claude-code should be rejected');
  console.log('[PASS] Claude Code explicitly blocked');

  // 3-agent parallel target must be rejected (max 2 parallel agents)
  const triRes = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: { prompt: 'hello', agent: 'antigravity+codex+dsh', cwd: repoRoot },
  });
  assert.ok(triRes.result?.isError || triRes.error, '3-agent parallel route should be rejected');
  console.log('[PASS] 3-agent parallel target blocked (dual-agent max enforced)');

  // Manually register dsh + opencode + cursor + kimi-work + minimax-code, configure H/M/L + dual-slot + multi-agent limits
  const updRes = await rpc('tools/call', {
    name: 'ui_update_settings',
    arguments: {
      settings: {
        language: 'en',
        registeredAgents: ['codex', 'dsh', 'opencode', 'grok-build', 'muse-code', 'zocode', 'kimi-work', 'qoder', 'hermes', 'cursor', 'minimax-code'],
        complexityRoutes: {
          high: {
            target: 'antigravity+codex',
            permissionMode: 'read-only',
            agentModels: {
              codex: { model: 'gpt-5.4', reasoningEffort: 'high' },
            },
          },
          medium: {
            target: 'opencode+cursor',
            permissionMode: 'workspace-write',
            agentModels: {
              opencode: { model: 'openai/gpt-5.4', reasoningEffort: 'medium' },
              cursor: { model: 'composer-1', reasoningEffort: 'medium' },
            },
          },
          low: {
            target: 'dsh',
            permissionMode: 'workspace-write',
          },
        },
        usageGuard: {
          enabled: true,
          onLimitExceeded: 'block',
          codex: { enabled: true, maxPrimaryPercent: 1, maxSecondaryPercent: 1 },
          dsh: { enabled: true, maxDailyCost: 0, maxMonthlyCost: null, minBalance: null },
          cliAgents: {
            opencode: { enabled: true, maxDailyJobs: 0, maxDailyTokens: null, maxDailyCostUsd: null },
          },
        },
      },
    },
  });
  assert.ok(!updRes.result?.isError, 'ui_update_settings should succeed');
  const snapSc = updRes.result?.structuredContent;
  assert.equal(snapSc?.registeredAgentIds?.length, 12, 'all 12 built-in agents should be registered now');

  // Verify standalone DSH CLI session-based cost estimation fallback (when dsh-usage/ does not exist)
  const dshUsage = snapSc?.agents?.dsh?.dshUsage;
  assert.ok(dshUsage, 'DSH CLI-only fallback should produce dshUsage even without dsh-usage/');
  assert.equal(dshUsage.estimated, true, 'DSH CLI-only cost should be marked estimated');
  assert.equal(dshUsage.source, 'sessions-estimated');
  assert.ok(dshUsage.todayCost > 0 && dshUsage.monthCost > 0, 'DSH CLI-only today/month estimated cost should be > 0');
  console.log(`[PASS] DSH CLI-only session cost estimation fallback (today≈${dshUsage.currency} ${dshUsage.todayCost})`);

  const saved = JSON.parse(fs.readFileSync(path.join(testDataDir, 'settings.json'), 'utf8'));
  assert.equal(saved.version, 2);
  assert.equal(saved.language, 'en');
  assert.equal(saved.complexityRoutes.high.target, 'antigravity+codex');
  assert.equal(saved.complexityRoutes.medium.target, 'opencode+cursor');
  assert.equal(saved.complexityRoutes.low.target, 'dsh');
  assert.equal(saved.usageGuard.enabled, true);
  assert.equal(saved.usageGuard.cliAgents.opencode.enabled, true);
  console.log('[PASS] Manual registration (12 agents), H/M/L dual-slot routing, and settings persistence');

  // Verify usage limit hard-block on DSH
  const blockDshRes = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: { prompt: 'test budget block', agent: 'dsh', cwd: repoRoot },
  });
  assert.ok(blockDshRes.result?.isError || blockDshRes.error, 'DSH usage limit should hard-block');

  // Verify usage limit hard-block on Generic CLI agent (OpenCode daily job cap = 1, simulate or cap = 0 -> min 1, so check maxDailyCostUsd: 0)
  await rpc('tools/call', {
    name: 'ui_update_settings',
    arguments: {
      settings: {
        usageGuard: {
          enabled: true,
          onLimitExceeded: 'block',
          cliAgents: {
            opencode: { enabled: true, maxDailyJobs: null, maxDailyTokens: null, maxDailyCostUsd: 0 },
          },
        },
      },
    },
  });
  const blockOcRes = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: { prompt: 'test opencode cost block', agent: 'opencode', cwd: repoRoot },
  });
  assert.ok(blockOcRes.result?.isError || blockOcRes.error, 'OpenCode usage limit should hard-block');
  console.log('[PASS] Multi-agent usage limit hard-block verified (DSH + OpenCode)');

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
} finally {
  child.kill();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
