import fs from 'node:fs';

function allow() {
  process.stdout.write(JSON.stringify({ decision: 'allow' }));
}

function deny(reason) {
  process.stdout.write(JSON.stringify({ decision: 'deny', reason }));
}

function stripWrappingQuotes(token) {
  if (
    (token.startsWith('"') && token.endsWith('"')) ||
    (token.startsWith("'") && token.endsWith("'"))
  ) {
    return token.slice(1, -1);
  }
  return token;
}

function isBinaryToken(token, baseName) {
  const clean = stripWrappingQuotes(token).replace(/\\/g, '/').toLowerCase();
  return (
    clean === baseName ||
    clean === `${baseName}.cmd` ||
    clean === `${baseName}.exe` ||
    clean.endsWith(`/${baseName}`) ||
    clean.endsWith(`/${baseName}.cmd`) ||
    clean.endsWith(`/${baseName}.exe`)
  );
}

function splitFirstToken(segment) {
  const trimmed = segment.trim();
  if (!trimmed) return { first: '', rest: '' };
  if (trimmed[0] === '"' || trimmed[0] === "'") {
    const q = trimmed[0];
    const end = trimmed.indexOf(q, 1);
    if (end !== -1) {
      return { first: trimmed.slice(0, end + 1), rest: trimmed.slice(end + 1).trim() };
    }
  }
  const m = /^(\S+)([\s\S]*)$/.exec(trimmed);
  return m ? { first: m[1], rest: m[2].trim() } : { first: trimmed, rest: '' };
}

function detectRawAgentCli(commandLine) {
  if (!commandLine || typeof commandLine !== 'string') return null;
  const segments = commandLine.split(/(?:\r?\n|\|\||&&|[|;])/);
  for (const rawSeg of segments) {
    let seg = rawSeg.trim();
    if (!seg) continue;
    while (/^(?:&|\.)\s+/.test(seg)) {
      seg = seg.replace(/^(?:&|\.)\s+/, '').trim();
    }
    const { first, rest } = splitFirstToken(seg);

    if (isBinaryToken(first, 'codex')) {
      if (/^(?:--version|-V|--help|-h)\b/.test(rest)) continue;
      if (/\bexec\s+(?:--help|-h)\b/.test(rest)) continue;
      if (/^(?:(?:-[a-zA-Z]+|--[a-zA-Z0-9-]+)(?:=\S+|\s+\S+)?\s+)*exec(?:\s|$)/.test(rest)) {
        return 'codex';
      }
    }

    if (isBinaryToken(first, 'dsh')) {
      if (
        /(?:^|\s)(?:--version|-V|--help|-h|--dump-config|--dump-default-config|--dump-config-schema)(?:\s|$)/.test(
          rest,
        )
      ) {
        continue;
      }
      if (/^(?:--profile(?:=|\s+))?headless(?:\s|$)/.test(rest)) return 'dsh';
      if (/\s--profile(?:=|\s+)headless(?:\s|$)/.test(rest)) return 'dsh';
    }
  }
  return null;
}

try {
  const raw = fs.readFileSync(0, 'utf8').trim();
  if (!raw) {
    allow();
    process.exit(0);
  }
  const payload = JSON.parse(raw);
  const args = payload?.toolCall?.args ?? {};
  const cmd = args.CommandLine ?? args.commandLine ?? args.command ?? '';

  const hit = detectRawAgentCli(cmd);
  if (hit === 'codex') {
    deny(
      '已拦截直接通过终端运行 `codex exec`：请改用 `syzygy_hub` MCP 工具（`syzygy_dispatch` → `open_syzygy_monitor` → `syzygy_wait`，续聊用 `syzygy_resume`），确保所有委派任务都在 Syzygy 面板中受限额护栏与实时遥测管控。',
    );
  } else if (hit === 'dsh') {
    deny(
      '已拦截直接通过终端运行 `dsh --profile headless`：请改用 `syzygy_hub` MCP 工具（`syzygy_dispatch` → `open_syzygy_monitor` → `syzygy_wait`，续聊用 `syzygy_resume`），确保所有 DeepSeek Harness 任务都在 Syzygy 面板中受限额护栏与实时遥测管控。',
    );
  } else {
    allow();
  }
} catch {
  allow();
}
