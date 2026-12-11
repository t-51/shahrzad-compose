import * as path from 'path';

const CMD_META_REGEX = /[ \t"&|<>^()!;,=]/;
const CMD_EXE_META_REGEX = /[ \t\\"&|<>^()!;,=]/;

export interface WindowsCmdInvocation {
  command: string;
  args: string[];
  windowsVerbatimArguments: true;
}

/** Returns true when a command targets a Windows batch script (.bat or .cmd). */
export function isWindowsBatchFile(command: string): boolean {
  return /\.(bat|cmd)$/i.test(command.trim());
}

function wrapCmdDoubleQuotes(token: string): string {
  // Escape internal quotes and double trailing backslashes before the closing quote.
  const escaped = token.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1');
  return `"${escaped}"`;
}

/** Safely quotes an argument for `cmd.exe /d /s /c "..."`. */
export function quoteCmdToken(token: string): string {
  if (token.length === 0) return '""';
  if (!CMD_META_REGEX.test(token)) return token;
  return wrapCmdDoubleQuotes(token);
}

/**
 * Builds a safe `cmd.exe /d /s /c "..."` invocation that works on Node 20+
 * (avoiding `spawn EINVAL` on .bat/.cmd) while preserving spaces and metacharacters.
 */
export function buildWindowsCmdInvocation(
  command: string,
  args: string[],
  comSpec?: string
): WindowsCmdInvocation {
  const quotedCmd =
    command.length === 0
      ? '""'
      : CMD_EXE_META_REGEX.test(command)
        ? wrapCmdDoubleQuotes(command)
        : command;
  const quotedArgs = args.map((arg) => quoteCmdToken(arg));
  const cmdLine = [quotedCmd, ...quotedArgs].join(' ');
  return {
    command: comSpec || process.env.ComSpec || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${cmdLine}"`],
    windowsVerbatimArguments: true,
  };
}

/**
 * Prepends tool directories to PATH without creating duplicate `Path`/`PATH`
 * keys on Windows (where `process.env` commonly uses `Path`).
 */
export function mergePathEnv(
  baseEnv: NodeJS.ProcessEnv,
  extraPaths: string[],
  platform: NodeJS.Platform = process.platform
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  const cleanedExtras = extraPaths.filter((p) => p.length > 0);

  if (platform === 'win32') {
    const pathKeys = Object.keys(env).filter((k) => /^path$/i.test(k));
    let canonicalKey = pathKeys[0] ?? 'PATH';
    let currentPath = '';
    for (const key of pathKeys) {
      const val = env[key];
      if (!currentPath && typeof val === 'string' && val.length > 0) {
        currentPath = val;
        canonicalKey = key;
      }
      delete env[key];
    }
    env[canonicalKey] = [...cleanedExtras, currentPath].filter(Boolean).join(';');
    return env;
  }

  const currentPath = env.PATH || '';
  env.PATH = [...cleanedExtras, currentPath].filter(Boolean).join(':');
  return env;
}

function normalizeForPlatform(p: string, platform: NodeJS.Platform): string {
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  let normalized = pathImpl.normalize(p);
  const root = pathImpl.parse(normalized).root;
  while (normalized.length > root.length && (normalized.endsWith('/') || normalized.endsWith('\\'))) {
    normalized = normalized.slice(0, -1);
  }
  return platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/** Checks if `filePath` equals or is located inside `dirPath` (case-insensitive on Windows). */
export function pathStartsWith(
  filePath: string,
  dirPath: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (!filePath || !dirPath) return false;
  const normFile = normalizeForPlatform(filePath, platform);
  const normDir = normalizeForPlatform(dirPath, platform);
  if (normFile === normDir) return true;
  const sep = platform === 'win32' ? '\\' : '/';
  const dirWithSep = normDir.endsWith(sep) ? normDir : `${normDir}${sep}`;
  return normFile.startsWith(dirWithSep);
}

/** Compares two filesystem paths for equality (case-insensitive on Windows). */
export function pathsEqual(
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (!a || !b) return a === b;
  return normalizeForPlatform(a, platform) === normalizeForPlatform(b, platform);
}

