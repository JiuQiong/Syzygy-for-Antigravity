import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface DetectedBinary {
  installed: boolean;
  command: string | null;
  displayPath: string | null;
  useShell: boolean;
  version: string | null;
}

const isWin = process.platform === 'win32';

function getSearchDirs(): string[] {
  const dirs: string[] = [];
  const seen = new Set<string>();

  const add = (dir: string | undefined) => {
    if (!dir) return;
    const trimmed = dir.trim().replace(/^"|"$/g, '');
    if (!trimmed) return;
    const key = isWin ? trimmed.toLowerCase() : trimmed;
    if (seen.has(key)) return;
    seen.add(key);
    dirs.push(trimmed);
  };

  const envPath = process.env.PATH || process.env.Path || '';
  for (const part of envPath.split(path.delimiter)) {
    add(part);
  }

  const home = os.homedir();
  if (isWin) {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    add(path.join(appData, 'npm'));
    add(path.join(home, '.local', 'bin'));
    add(path.join(home, '.cargo', 'bin'));
    add(path.join(home, '.bun', 'bin'));
    add(path.join(localAppData, 'Microsoft', 'WinGet', 'Links'));
    add(path.join(localAppData, 'Microsoft', 'WindowsApps'));
    add(path.join(localAppData, 'Programs'));
  } else {
    add(path.join(home, '.local', 'bin'));
    add(path.join(home, '.cargo', 'bin'));
    add(path.join(home, '.bun', 'bin'));
    add(path.join(home, '.npm-global', 'bin'));
    add('/usr/local/bin');
    add('/opt/homebrew/bin');
  }
  return dirs;
}

function expandCandidateFiles(name: string): string[] {
  if (!isWin) return [name];
  if (/\.(exe|cmd|bat|com)$/i.test(name)) return [name];
  return [`${name}.exe`, `${name}.cmd`, `${name}.bat`, `${name}.com`, name];
}

function isUsableFile(filePath: string): boolean {
  try {
    const st = fs.statSync(filePath);
    return st.isFile();
  } catch {
    return false;
  }
}

function lookupInDirs(candidate: string, dirs: string[]): string | null {
  const files = expandCandidateFiles(candidate);
  for (const dir of dirs) {
    for (const file of files) {
      const full = path.join(dir, file);
      if (isUsableFile(full)) {
        return full;
      }
    }
  }
  return null;
}

/**
 * Pure-JS zero-subprocess PATH + common-bin executable detector.
 * Runs in < 2ms per agent with no blocking shell spawns.
 */
export function detectBinaryOnDisk(opts: {
  candidates: string[];
  envVar?: string;
  customOverride?: string | null;
  extraPaths?: string[];
}): DetectedBinary {
  const dirs = getSearchDirs();

  const makeResult = (fullPath: string): DetectedBinary => ({
    installed: true,
    command: fullPath,
    displayPath: fullPath,
    useShell: isWin && /\.(cmd|bat)$/i.test(fullPath),
    version: null,
  });

  const override = opts.customOverride?.trim();
  if (override) {
    if (isUsableFile(override)) return makeResult(override);
    const resolved = lookupInDirs(override, dirs);
    if (resolved) return makeResult(resolved);
  }

  const envPath = opts.envVar ? process.env[opts.envVar]?.trim() : undefined;
  if (envPath && isUsableFile(envPath)) {
    return makeResult(envPath);
  }

  for (const extra of opts.extraPaths ?? []) {
    if (extra && isUsableFile(extra)) {
      return makeResult(extra);
    }
  }

  for (const candidate of opts.candidates) {
    const found = lookupInDirs(candidate, dirs);
    if (found) return makeResult(found);
  }

  return {
    installed: false,
    command: null,
    displayPath: null,
    useShell: false,
    version: null,
  };
}
