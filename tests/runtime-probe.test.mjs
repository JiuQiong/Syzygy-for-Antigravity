import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

// Bundle runtime-probe.ts in-memory to a temp ESM file so tests run directly against TS source
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'syzygy-rt-test-'));
const bundlePath = path.join(repoRoot, 'tests', `.tmp-runtime-probe-${process.pid}.mjs`);

try {
  await esbuild.build({
    entryPoints: [path.join(repoRoot, 'src', 'adapters', 'runtime-probe.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    outfile: bundlePath,
    packages: 'external',
    logLevel: 'silent',
  });

  const {
    classifyAllAgentRuntimes,
    detectCodexNativeSessionTasks,
    detectDshNativeSessionTasks,
  } = await import(`file://${bundlePath.replace(/\\/g, '/')}`);

  const baseInstalled = {
    antigravity: true,
    codex: true,
    dsh: true,
    cursor: true,
    opencode: true,
  };

  // 1. Offline (sandbox service alone must NOT mark Codex standby)
  const rOffline = classifyAllAgentRuntimes(
    [
      {
        pid: 1001,
        ppid: 400,
        name: 'codex-windows-sandbox-service.exe',
        exe: '',
        cmd: '',
        hwnd: 0,
        title: '',
      },
    ],
    {
      syzygyPidsByAgent: {},
      syzygySessionIdsByAgent: {},
      assignedCountsByAgent: {},
      installedByAgent: baseInstalled,
      nativeSessionActivityByAgent: { codex: 0, dsh: 0 },
      selfPid: 99999,
    },
  );
  assert.equal(rOffline.antigravity.state, 'online');
  assert.equal(rOffline.codex.state, 'offline');
  assert.equal(rOffline.codex.backgroundPids.length, 0);
  assert.equal(rOffline.dsh.state, 'offline');
  console.log('[PASS] Offline detection (ignores codex-windows-sandbox-service)');

  // 2. Standby (hidden Codex Desktop + child app-server/exec-server; hidden DSH Desktop)
  const rStandby = classifyAllAgentRuntimes(
    [
      {
        pid: 2001,
        ppid: 500,
        name: 'ChatGPT.exe',
        exe: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_example\\app\\ChatGPT.exe',
        cmd: '"C:\\Program Files\\WindowsApps\\OpenAI.Codex_example\\app\\ChatGPT.exe" --codex-update-attempt=mock',
        hwnd: 0,
        title: '',
      },
      {
        pid: 2002,
        ppid: 2001,
        name: 'ChatGPT.exe',
        exe: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_example\\app\\ChatGPT.exe',
        cmd: '"C:\\Program Files\\WindowsApps\\OpenAI.Codex_example\\app\\ChatGPT.exe" --type=gpu-process',
        hwnd: 0,
        title: '',
      },
      {
        pid: 2003,
        ppid: 2001,
        name: 'ChatGPT.exe',
        exe: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_example\\app\\ChatGPT.exe',
        cmd: '"C:\\Program Files\\WindowsApps\\OpenAI.Codex_example\\app\\ChatGPT.exe" --type=renderer',
        hwnd: 0,
        title: '',
      },
      {
        pid: 2004,
        ppid: 2003,
        name: 'codex.exe',
        exe: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_example\\app\\resources\\codex.exe',
        cmd: '"codex.exe" app-server',
        hwnd: 0,
        title: '',
      },
      {
        pid: 3001,
        ppid: 500,
        name: 'DeepSeek Harness.exe',
        exe: 'C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe',
        cmd: '"C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe"',
        hwnd: 0,
        title: '',
      },
      {
        pid: 3002,
        ppid: 3001,
        name: 'DeepSeek Harness.exe',
        exe: 'C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe',
        cmd: '"C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe" --expose-internals dsh-desktop-host',
        hwnd: 0,
        title: '',
      },
    ],
    {
      syzygyPidsByAgent: {},
      syzygySessionIdsByAgent: {},
      assignedCountsByAgent: {},
      installedByAgent: baseInstalled,
      nativeSessionActivityByAgent: { codex: 0, dsh: 0 },
      selfPid: 99999,
    },
  );
  assert.equal(rStandby.codex.state, 'standby');
  assert.deepEqual(rStandby.codex.backgroundPids, [2001], 'Should collect only top-level desktop root PID');
  assert.equal(rStandby.dsh.state, 'standby');
  assert.deepEqual(rStandby.dsh.backgroundPids, [3001], 'Should collect only top-level DSH root PID');
  console.log('[PASS] Standby detection with clean root backgroundPids');

  // 3. Online (visible desktop client window -> NO backgroundPids exposed for close button)
  const rOnline = classifyAllAgentRuntimes(
    [
      {
        pid: 3001,
        ppid: 500,
        name: 'DeepSeek Harness.exe',
        exe: 'C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe',
        cmd: '"C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe"',
        hwnd: 123456,
        title: 'DeepSeek Harness',
      },
      {
        pid: 3003,
        ppid: 3001,
        name: 'DeepSeek Harness.exe',
        exe: 'C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe',
        cmd: '"C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe" --type=gpu-process',
        hwnd: 0,
        title: '',
      },
    ],
    {
      syzygyPidsByAgent: {},
      syzygySessionIdsByAgent: {},
      assignedCountsByAgent: {},
      installedByAgent: baseInstalled,
      nativeSessionActivityByAgent: { codex: 0, dsh: 0 },
      selfPid: 99999,
    },
  );
  assert.equal(rOnline.dsh.state, 'online');
  assert.equal(rOnline.dsh.backgroundPids.length, 0, 'Online state must never expose standby close PIDs');
  console.log('[PASS] Online detection (visible window suppresses standby close)');

  // 4. Working: assigned vs native vs both
  const rWorking = classifyAllAgentRuntimes(
    [
      // Syzygy-owned codex exec (must be counted ONLY as assigned, NOT native)
      {
        pid: 4001,
        ppid: 9000,
        name: 'codex.exe',
        exe: 'codex.exe',
        cmd: 'codex.exe exec -C /workspace/demo --json -',
        hwnd: 0,
        title: '',
      },
      // Non-Syzygy native dsh headless task
      {
        pid: 4002,
        ppid: 8000,
        name: 'dsh.exe',
        exe: 'dsh.exe',
        cmd: 'dsh.exe --profile headless --json -',
        hwnd: 0,
        title: '',
      },
      // Non-Syzygy native opencode run + Syzygy-assigned opencode task -> BOTH
      {
        pid: 4003,
        ppid: 7000,
        name: 'opencode.exe',
        exe: 'opencode.exe',
        cmd: 'opencode.exe run "fix bug"',
        hwnd: 0,
        title: '',
      },
    ],
    {
      syzygyPidsByAgent: { codex: new Set([4001]), opencode: new Set([4099]) },
      syzygySessionIdsByAgent: {},
      assignedCountsByAgent: { codex: 1, opencode: 1 },
      installedByAgent: baseInstalled,
      nativeSessionActivityByAgent: { codex: 0, dsh: 0 },
      selfPid: 9000,
    },
  );
  assert.equal(rWorking.codex.state, 'working');
  assert.equal(rWorking.codex.workSource, 'assigned');
  assert.equal(rWorking.codex.assignedTaskCount, 1);
  assert.equal(rWorking.codex.nativeTaskCount, 0);

  assert.equal(rWorking.dsh.state, 'working');
  assert.equal(rWorking.dsh.workSource, 'native');
  assert.equal(rWorking.dsh.assignedTaskCount, 0);
  assert.equal(rWorking.dsh.nativeTaskCount, 1);

  assert.equal(rWorking.opencode.state, 'working');
  assert.equal(rWorking.opencode.workSource, 'both');
  assert.equal(rWorking.opencode.assignedTaskCount, 1);
  assert.equal(rWorking.opencode.nativeTaskCount, 1);
  console.log('[PASS] Working source differentiation (assigned / native / both)');

  // 5. Session file detection for Codex rollout & DSH session_projcache
  const fakeCodexHome = path.join(tmpDir, 'codex-home');
  const now = Date.now();
  const d = new Date(now);
  const pad2 = (n) => String(n).padStart(2, '0');
  const codexDayDir = path.join(
    fakeCodexHome,
    'sessions',
    String(d.getFullYear()),
    pad2(d.getMonth() + 1),
    pad2(d.getDate()),
  );
  fs.mkdirSync(codexDayDir, { recursive: true });
  fs.writeFileSync(
    path.join(codexDayDir, 'rollout-2026-12-29T15-00-00-native-thread-1.jsonl'),
    [
      JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'token_count' } }),
    ].join('\n') + '\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(codexDayDir, 'rollout-2026-12-29T15-00-00-syzygy-thread-2.jsonl'),
    JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } }) + '\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(codexDayDir, 'rollout-2026-12-29T15-00-00-finished-thread-3.jsonl'),
    [
      JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete' } }),
    ].join('\n') + '\n',
    'utf8',
  );

  const prevCodexHome = process.env.CODEX_HOME;
  process.env.CODEX_HOME = fakeCodexHome;
  const codexNativeCount = detectCodexNativeSessionTasks(new Set(['syzygy-thread-2']), now);
  if (prevCodexHome === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = prevCodexHome;
  assert.equal(codexNativeCount, 1, 'Should detect 1 open native Codex thread and skip Syzygy & finished threads');

  const fakeDshHome = path.join(tmpDir, 'dsh-home');
  const dshProjDir = path.join(fakeDshHome, 'storages', 'session_projcache', 'sessions');
  fs.mkdirSync(dshProjDir, { recursive: true });
  fs.writeFileSync(
    path.join(dshProjDir, 'session-native-open.json'),
    JSON.stringify({
      record: {
        rows: {
          turnBoundary: { val: { openTurnStartSeq: 42, lastStepBoundary: { kind: 'start', seq: 43 } } },
          sessionStats: { val: { openStep: { step: 1 }, pendingCalls: {} } },
        },
      },
    }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(dshProjDir, 'session-syzygy-open.json'),
    JSON.stringify({
      record: {
        rows: {
          turnBoundary: { val: { openTurnStartSeq: 10 } },
          sessionStats: { val: { openStep: null, pendingCalls: {} } },
        },
      },
    }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(dshProjDir, 'session-idle.json'),
    JSON.stringify({
      record: {
        rows: {
          turnBoundary: { val: { openTurnStartSeq: null, lastStepBoundary: { kind: 'end', seq: 9 } } },
          sessionStats: { val: { openStep: null, pendingCalls: {} } },
        },
      },
    }),
    'utf8',
  );

  const prevDshHome = process.env.DSH_HOME;
  process.env.DSH_HOME = fakeDshHome;
  const dshNativeCount = detectDshNativeSessionTasks(new Set(['session-syzygy-open']), now);
  if (prevDshHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = prevDshHome;
  assert.equal(dshNativeCount, 1, 'Should detect 1 open native DSH session and skip Syzygy & idle sessions');
  console.log('[PASS] Codex rollout & DSH session_projcache native task detection');
} finally {
  fs.rmSync(bundlePath, { force: true });
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
