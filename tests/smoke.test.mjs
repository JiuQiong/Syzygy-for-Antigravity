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
fs.mkdirSync(testDataDir, { recursive: true });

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
  { stdio: ['pipe', 'pipe', 'pipe'] },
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
    clientInfo: { name: 'syzygy-smoke', version: '1.0.0' },
  });
  assert.equal(initRes.result?.serverInfo?.name, 'syzygy');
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

  const cfgRes = await rpc('tools/call', { name: 'syzygy_get_config', arguments: {} });
  const cfgText = cfgRes.result?.content?.[0]?.text ?? '';
  assert.ok(cfgText.includes('Fixed Default Agent: antigravity'));
  assert.ok(cfgText.includes('Complexity HIGH -> antigravity'));
  assert.ok(cfgText.includes('Complexity LOW  -> antigravity'));
  assert.ok(cfgText.includes('Usage Guard: DISABLED'));
  console.log('[PASS] First-boot defaults (all Antigravity, Usage Limits OFF)');

  const updRes = await rpc('tools/call', {
    name: 'ui_update_settings',
    arguments: {
      settings: {
        language: 'en',
        complexityRoutes: {
          high: {
            target: 'codex',
            permissionMode: 'read-only',
            antigravityModel: '',
            antigravityReasoningEffort: '',
            codexModel: '',
            codexReasoningEffort: 'high',
            dshProvider: '',
            dshModel: '',
            dshReasoningEffort: '',
          },
          low: {
            target: 'dsh',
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
        usageGuard: {
          enabled: true,
          onLimitExceeded: 'block',
          codex: { enabled: true, maxPrimaryPercent: 1, maxSecondaryPercent: 1 },
          dsh: { enabled: true, maxDailyCost: 0, maxMonthlyCost: null, minBalance: null },
        },
      },
    },
  });
  assert.ok(!updRes.result?.isError, 'ui_update_settings should succeed');
  const saved = JSON.parse(fs.readFileSync(path.join(testDataDir, 'settings.json'), 'utf8'));
  assert.equal(saved.language, 'en');
  assert.equal(saved.complexityRoutes.high.target, 'codex');
  assert.equal(saved.complexityRoutes.high.codexReasoningEffort, 'high');
  assert.equal(saved.usageGuard.enabled, true);
  console.log('[PASS] Settings persistence verified');

  const blockRes = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: { prompt: 'test budget block', agent: 'dsh', cwd: repoRoot },
  });
  const blockText = blockRes.result?.content?.[0]?.text ?? blockRes.error?.message ?? '';
  assert.ok(blockRes.result?.isError || blockRes.error || blockText.includes('用量限制'));
  console.log('[PASS] Usage limit hard-block verified');

  const agyDisp = await rpc('tools/call', {
    name: 'syzygy_dispatch',
    arguments: {
      prompt: 'Design module architecture',
      title: 'Architecture Design',
      agent: 'antigravity',
      complexity: 'high',
      cwd: repoRoot,
    },
  });
  const agyJobId = agyDisp.result?.structuredContent?.selectedJobId;
  assert.ok(agyJobId && agyJobId.startsWith('agy_'));
  const agyDone = await rpc('tools/call', {
    name: 'syzygy_host_task',
    arguments: { action: 'complete', job_id: agyJobId, summary: 'Done.' },
  });
  assert.ok(!agyDone.result?.isError);
  console.log(`[PASS] Antigravity host task lifecycle (${agyJobId})`);
} finally {
  child.kill();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
