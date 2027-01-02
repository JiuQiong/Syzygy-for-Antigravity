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
    AgentRuntimeProbe,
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

  // 6. Codex Desktop NTFS frozen mtimeMs + >100KB post-task_started tail + codex_exec/subagent filtering
  const fakeCodexHome2 = path.join(tmpDir, 'codex-home-2');
  const codexDayDir2 = path.join(
    fakeCodexHome2,
    'sessions',
    String(d.getFullYear()),
    pad2(d.getMonth() + 1),
    pad2(d.getDate()),
  );
  fs.mkdirSync(codexDayDir2, { recursive: true });

  // Active Codex Desktop turn with >100KB of output after task_started AND frozen mtime 20 min ago
  const largeDesktopPath = path.join(codexDayDir2, 'rollout-2027-01-02T18-00-00-desktop-large.jsonl');
  const bigChunk = 'x'.repeat(20_000);
  const desktopLines = [
    JSON.stringify({
      timestamp: new Date(now - 1_200_000).toISOString(),
      type: 'session_meta',
      payload: { id: 'desktop-large', originator: 'Codex Desktop', source: 'vscode' },
    }),
    JSON.stringify({
      timestamp: new Date(now - 1_199_000).toISOString(),
      type: 'event_msg',
      payload: { type: 'task_started' },
    }),
  ];
  for (let i = 0; i < 6; i += 1) {
    desktopLines.push(
      JSON.stringify({
        timestamp: new Date(now - 60_000 + i * 5000).toISOString(),
        type: 'response_item',
        payload: { type: 'function_call_output', output: bigChunk },
      }),
    );
  }
  desktopLines.push(
    JSON.stringify({
      timestamp: new Date(now - 3000).toISOString(),
      type: 'event_msg',
      payload: { type: 'token_count' },
    }),
  );
  fs.writeFileSync(largeDesktopPath, desktopLines.join('\n') + '\n', 'utf8');
  const frozenDate = new Date(now - 1_200_000);
  fs.utimesSync(largeDesktopPath, frozenDate, frozenDate);

  // Unclosed codex_exec rollout (e.g. Syzygy before sessionId arrives or cancelled) -> MUST be skipped
  fs.writeFileSync(
    path.join(codexDayDir2, 'rollout-2027-01-02T18-00-01-exec-unclosed.jsonl'),
    [
      JSON.stringify({
        timestamp: new Date(now - 2000).toISOString(),
        type: 'session_meta',
        payload: { id: 'exec-unclosed', originator: 'codex_exec', source: 'exec' },
      }),
      JSON.stringify({
        timestamp: new Date(now - 1000).toISOString(),
        type: 'event_msg',
        payload: { type: 'task_started' },
      }),
    ].join('\n') + '\n',
    'utf8',
  );

  // Unclosed guardian subagent rollout -> MUST be skipped
  fs.writeFileSync(
    path.join(codexDayDir2, 'rollout-2027-01-02T18-00-02-guardian-sub.jsonl'),
    [
      JSON.stringify({
        timestamp: new Date(now - 2000).toISOString(),
        type: 'session_meta',
        payload: { id: 'guardian-sub', originator: 'codex_exec', source: { subagent: { other: 'guardian' } } },
      }),
      JSON.stringify({
        timestamp: new Date(now - 1000).toISOString(),
        type: 'event_msg',
        payload: { type: 'task_started' },
      }),
    ].join('\n') + '\n',
    'utf8',
  );

  const prevCodexHome2 = process.env.CODEX_HOME;
  process.env.CODEX_HOME = fakeCodexHome2;
  const codexDesktopLargeCount = detectCodexNativeSessionTasks(new Set(), now);
  if (prevCodexHome2 === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = prevCodexHome2;
  assert.equal(
    codexDesktopLargeCount,
    1,
    'Should detect large Codex Desktop turn despite frozen NTFS mtimeMs & >100KB tail, and ignore codex_exec & subagents',
  );
  console.log('[PASS] Codex Desktop NTFS frozen mtimeMs + >100KB backward scan + codex_exec/subagent filter');

  // 7. Probe timeout/failure must preserve previous cached processes (no false offline flicker)
  const standbySnapshot = [
    {
      pid: 6001,
      ppid: 500,
      name: 'ChatGPT.exe',
      exe: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_example\\app\\ChatGPT.exe',
      cmd: '"C:\\Program Files\\WindowsApps\\OpenAI.Codex_example\\app\\ChatGPT.exe"',
      hwnd: 0,
      title: '',
    },
  ];
  let mockQueryMode = 'standby';
  const probe = new AgentRuntimeProbe(async () => {
    if (mockQueryMode === 'standby') return standbySnapshot;
    if (mockQueryMode === 'fail') return null;
    return [];
  });
  const baseCtx = {
    syzygyPidsByAgent: {},
    syzygySessionIdsByAgent: {},
    assignedCountsByAgent: {},
    installedByAgent: baseInstalled,
    nativeSessionActivityByAgent: { codex: 0, dsh: 0 },
    selfPid: 99999,
  };
  await probe.refreshAsync(true);
  assert.equal(probe.classifyAll(baseCtx).codex.state, 'standby');

  mockQueryMode = 'fail';
  await probe.refreshAsync(true);
  assert.equal(
    probe.classifyAll(baseCtx).codex.state,
    'standby',
    'Transient probe failure (null) must preserve last valid cached processes instead of flickering offline',
  );
  const stopBlocked = await probe.stopStandbyAgent('codex', baseCtx);
  assert.equal(stopBlocked.ok, false, 'stopStandbyAgent must refuse to act when live probe failed');

  mockQueryMode = 'empty';
  await probe.refreshAsync(true);
  assert.equal(
    probe.classifyAll(baseCtx).codex.state,
    'offline',
    'Genuine empty process scan ([]) must transition agent to offline',
  );
  console.log('[PASS] Probe failure preserves cache (no false offline) & guards stopStandbyAgent');

  // 8. Syzygy ownership via direct selfPid / missing cmd.exe parent & post-cancel grace
  const rOwned = classifyAllAgentRuntimes(
    [
      // Direct child of selfPid (selfPid is NOT in processes list)
      {
        pid: 7001,
        ppid: 99999,
        name: 'codex.exe',
        exe: 'codex.exe',
        cmd: 'codex.exe exec -C D:\\Codex --json -',
        hwnd: 0,
        title: '',
      },
      // Child of cmd.exe wrapper whose PID (7050) is in syzygyPids but cmd.exe itself is absent from processes
      {
        pid: 7051,
        ppid: 7050,
        name: 'node.exe',
        exe: 'node.exe',
        cmd: 'node.exe "C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\opencode\\bin\\opencode.js" run "audit"',
        hwnd: 0,
        title: '',
      },
    ],
    {
      syzygyPidsByAgent: { opencode: new Set([7050]) },
      syzygySessionIdsByAgent: {},
      assignedCountsByAgent: { codex: 1, opencode: 1 },
      installedByAgent: baseInstalled,
      nativeSessionActivityByAgent: { codex: 0, dsh: 0 },
      selfPid: 99999,
    },
  );
  assert.equal(rOwned.codex.workSource, 'assigned', 'Direct child of selfPid must NOT double-count as native');
  assert.equal(rOwned.opencode.workSource, 'assigned', 'Child of wrapper PID in syzygyPids must NOT double-count as native');
  console.log('[PASS] Syzygy ownership handles missing selfPid / wrapper parent in process map');

  // 9. Windows standalone DSH Electron-as-Node CLI vs DSH Desktop standby
  const rDshCliInteractive = classifyAllAgentRuntimes(
    [
      {
        pid: 8001,
        ppid: 500,
        name: 'DeepSeek Harness.exe',
        exe: 'C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe',
        cmd: '"C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe" --expose-internals "C:\\Program Files\\DeepSeek Harness\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js"',
        hwnd: 0,
        title: '',
      },
    ],
    baseCtx,
  );
  assert.equal(rDshCliInteractive.dsh.state, 'online', 'Interactive Windows DSH CLI must be online, not standby');
  assert.deepEqual(rDshCliInteractive.dsh.backgroundPids, [], 'Interactive Windows DSH CLI must never expose killable backgroundPids');

  const rDshCliHeadless = classifyAllAgentRuntimes(
    [
      {
        pid: 8002,
        ppid: 500,
        name: 'DeepSeek Harness.exe',
        exe: 'C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe',
        cmd: '"C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe" --expose-internals "C:\\Program Files\\DeepSeek Harness\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js" --profile headless --json -',
        hwnd: 0,
        title: '',
      },
    ],
    baseCtx,
  );
  assert.equal(rDshCliHeadless.dsh.state, 'working');
  assert.equal(rDshCliHeadless.dsh.workSource, 'native');

  const rDshVersionProbe = classifyAllAgentRuntimes(
    [
      {
        pid: 8003,
        ppid: 500,
        name: 'DeepSeek Harness.exe',
        exe: 'C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe',
        cmd: '"C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe" --expose-internals "C:\\Program Files\\DeepSeek Harness\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js" --version',
        hwnd: 0,
        title: '',
      },
    ],
    baseCtx,
  );
  assert.equal(rDshVersionProbe.dsh.state, 'offline', '--version probe must not mark DSH standby or online');
  console.log('[PASS] Windows DSH Electron-as-Node CLI properly distinguished from DSH Desktop standby');

  // 10. Workspace path & subcommand false-positive immunity
  const rNoFalsePos = classifyAllAgentRuntimes(
    [
      {
        pid: 9001,
        ppid: 500,
        name: 'node.exe',
        exe: 'C:\\Program Files\\nodejs\\node.exe',
        cmd: '"C:\\Program Files\\nodejs\\node.exe" server.js --cwd "D:\\Codex"',
        hwnd: 0,
        title: '',
      },
      {
        pid: 9002,
        ppid: 500,
        name: 'node.exe',
        exe: 'C:\\Program Files\\nodejs\\node.exe',
        cmd: '"C:\\Program Files\\nodejs\\node.exe" "D:\\Codex\\my-app.js"',
        hwnd: 0,
        title: '',
      },
      {
        pid: 9003,
        ppid: 500,
        name: 'python.exe',
        exe: 'C:\\Python\\python.exe',
        cmd: '"C:\\Python\\python.exe" -B "D:\\hermes\\train.py" -q',
        hwnd: 0,
        title: '',
      },
      {
        pid: 9004,
        ppid: 500,
        name: 'node.exe',
        exe: 'C:\\Program Files\\nodejs\\node.exe',
        cmd: '"C:\\Program Files\\nodejs\\node.exe" "D:\\opencode\\app.js" run',
        hwnd: 0,
        title: '',
      },
    ],
    {
      ...baseCtx,
      installedByAgent: { ...baseInstalled, hermes: true },
    },
  );
  assert.equal(rNoFalsePos.codex.state, 'offline', 'Workspace path D:\\Codex must NOT trigger Codex online');
  assert.equal(rNoFalsePos.hermes.state, 'offline', 'User script D:\\hermes\\train.py must NOT trigger Hermes working');
  assert.equal(rNoFalsePos.opencode.state, 'offline', 'User script D:\\opencode\\app.js must NOT trigger OpenCode working');

  const rSubcmd = classifyAllAgentRuntimes(
    [
      // Interactive codex opened in a folder named "exec" -> must be online, NOT working
      {
        pid: 9010,
        ppid: 500,
        name: 'codex.exe',
        exe: 'codex.exe',
        cmd: '"codex.exe" -C "D:\\exec\\project"',
        hwnd: 0,
        title: '',
      },
      // Real python -m hermes_cli chat -q -> must be working(native)
      {
        pid: 9011,
        ppid: 500,
        name: 'python.exe',
        exe: 'python.exe',
        cmd: '"python.exe" -m hermes_cli chat -q "summarize"',
        hwnd: 0,
        title: '',
      },
    ],
    {
      ...baseCtx,
      installedByAgent: { ...baseInstalled, hermes: true },
    },
  );
  assert.equal(rSubcmd.codex.state, 'online', 'codex -C D:\\exec\\project is interactive online, not exec');
  assert.equal(rSubcmd.hermes.state, 'working');
  assert.equal(rSubcmd.hermes.workSource, 'native');
  console.log('[PASS] Workspace path & subcommand false-positive immunity verified');
} finally {
  fs.rmSync(bundlePath, { force: true });
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
