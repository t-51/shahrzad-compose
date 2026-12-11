import { execFile, spawn, ChildProcess, SpawnOptions } from 'child_process';
import * as vscode from 'vscode';
import { buildWindowsCmdInvocation, isWindowsBatchFile } from './windowsShell';

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function resolveInvocation(
  command: string,
  args: string[],
  options: { shell?: boolean | string; windowsHide?: boolean } = {}
): {
  command: string;
  args: string[];
  shell?: boolean | string;
  windowsVerbatimArguments?: boolean;
  windowsHide?: boolean;
} {
  if (process.platform === 'win32') {
    const windowsHide = options.windowsHide ?? true;
    if (isWindowsBatchFile(command) || options.shell === true) {
      const winCmd = buildWindowsCmdInvocation(command, args);
      return {
        command: winCmd.command,
        args: winCmd.args,
        shell: false,
        windowsVerbatimArguments: true,
        windowsHide,
      };
    }
    return {
      command,
      args,
      shell: typeof options.shell === 'string' ? options.shell : false,
      windowsHide,
    };
  }

  return {
    command,
    args,
    shell: options.shell,
    windowsHide: options.windowsHide,
  };
}

/** Terminates a spawned child process and any child processes it created (safe on Windows). */
export function killProcessTree(child: ChildProcess | undefined): void {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {
      // Ignore errors if process already exited
    });
    try {
      child.kill();
    } catch {
      // Ignore errors
    }
    return;
  }
  try {
    child.kill('SIGTERM');
  } catch {
    // Ignore errors
  }
}

export function execTool(
  command: string,
  args: string[],
  options: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
    token?: vscode.CancellationToken;
    shell?: boolean;
  } = {}
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const inv = resolveInvocation(command, args, { shell: options.shell });
    const child = execFile(
      inv.command,
      inv.args,
      {
        cwd: options.cwd,
        env: options.env,
        timeout: options.timeoutMs ?? 60_000,
        maxBuffer: 20 * 1024 * 1024,
        encoding: 'utf8',
        shell: typeof inv.shell === 'string' ? inv.shell : undefined,
        windowsHide: inv.windowsHide,
        windowsVerbatimArguments: inv.windowsVerbatimArguments,
      } as Parameters<typeof execFile>[2],
      (err, stdout, stderr) => {
        if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
          reject(new Error(`Executable not found: ${command}`));
          return;
        }
        const exitCode = typeof err?.code === 'number' ? err.code : err ? 1 : 0;
        resolve({
          stdout: typeof stdout === 'string' ? stdout : (stdout?.toString('utf8') ?? ''),
          stderr: typeof stderr === 'string' ? stderr : (stderr?.toString('utf8') ?? ''),
          exitCode,
        });
      }
    );

    if (options.token) {
      const sub = options.token.onCancellationRequested(() => {
        killProcessTree(child);
        sub.dispose();
      });
    }
  });
}

export function execToolBuffer(
  command: string,
  args: string[],
  options: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
  } = {}
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const inv = resolveInvocation(command, args);
    execFile(
      inv.command,
      inv.args,
      {
        cwd: options.cwd,
        env: options.env,
        timeout: options.timeoutMs ?? 30_000,
        maxBuffer: 50 * 1024 * 1024,
        encoding: 'buffer',
        windowsHide: inv.windowsHide,
        windowsVerbatimArguments: inv.windowsVerbatimArguments,
      } as Parameters<typeof execFile>[2],
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr?.toString('utf8') || err.message));
          return;
        }
        resolve(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout));
      }
    );
  });
}

export function spawnTool(
  command: string,
  args: string[],
  options: SpawnOptions = {}
): ChildProcess {
  const inv = resolveInvocation(command, args, {
    shell: options.shell,
    windowsHide: options.windowsHide,
  });
  const spawnOptions: SpawnOptions = {
    ...options,
    shell: inv.shell,
    windowsHide: inv.windowsHide,
    windowsVerbatimArguments: inv.windowsVerbatimArguments ?? options.windowsVerbatimArguments,
  };
  return spawn(inv.command, inv.args, spawnOptions);
}
