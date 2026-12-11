import * as fs from 'fs';
import * as path from 'path';
import { resolveAndroidEnvironment } from '../core/environment';
import { execTool, execToolBuffer } from '../core/processRunner';

function resolveRunAsPackage(remotePath: string, explicitPackage?: string): string | undefined {
  if (explicitPackage) return explicitPackage;
  const m = remotePath.match(/^\/data\/(?:data|user\/\d+)\/([A-Za-z0-9_.]+)(?:\/|$)/);
  return m?.[1];
}

export interface AndroidDevice {
  serial: string;
  state: 'device' | 'offline' | 'unauthorized' | 'unknown';
  model: string;
  device?: string;
  product?: string;
  transportId?: string;
  isEmulator: boolean;
  apiLevel?: string;
}

export interface DeviceFileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size?: string;
  permissions?: string;
  modified?: string;
}

export class AdbService {
  private getAdb(workspaceRoot?: string): { adb: string; env: NodeJS.ProcessEnv } {
    const envInfo = resolveAndroidEnvironment(workspaceRoot);
    return {
      adb: envInfo.adbPath ?? 'adb',
      env: envInfo.env,
    };
  }

  async listDevices(workspaceRoot?: string): Promise<AndroidDevice[]> {
    const { adb, env } = this.getAdb(workspaceRoot);
    try {
      const res = await execTool(adb, ['devices', '-l'], { env, timeoutMs: 10_000 });
      if (res.exitCode !== 0) return [];
      const devices: AndroidDevice[] = [];
      for (const line of res.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('List of devices')) continue;
        const parts = trimmed.split(/\s+/);
        if (parts.length < 2) continue;
        const serial = parts[0];
        const rawState = parts[1];
        const state: AndroidDevice['state'] =
          rawState === 'device' || rawState === 'offline' || rawState === 'unauthorized'
            ? rawState
            : 'unknown';

        const props: Record<string, string> = {};
        for (const token of parts.slice(2)) {
          const idx = token.indexOf(':');
          if (idx > 0) props[token.slice(0, idx)] = token.slice(idx + 1);
        }

        const isEmulator = serial.startsWith('emulator-');
        let apiLevel: string | undefined;
        if (state === 'device') {
          try {
            const sdkRes = await execTool(adb, ['-s', serial, 'shell', 'getprop', 'ro.build.version.sdk'], {
              env,
              timeoutMs: 3000,
            });
            if (sdkRes.exitCode === 0) apiLevel = sdkRes.stdout.trim();
          } catch {
            // Ignore
          }
        }

        devices.push({
          serial,
          state,
          model: (props.model || props.device || serial).replace(/_/g, ' '),
          device: props.device,
          product: props.product,
          transportId: props.transport_id,
          isEmulator,
          apiLevel,
        });
      }
      return devices;
    } catch {
      return [];
    }
  }

  async connectWifi(hostPort: string, workspaceRoot?: string): Promise<string> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const res = await execTool(adb, ['connect', hostPort], { env, timeoutMs: 15_000 });
    return (res.stdout || res.stderr).trim();
  }

  async pairWifi(hostPort: string, code: string, workspaceRoot?: string): Promise<string> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const res = await execTool(adb, ['pair', hostPort, code], { env, timeoutMs: 15_000 });
    return (res.stdout || res.stderr).trim();
  }

  async restartServer(workspaceRoot?: string): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    await execTool(adb, ['kill-server'], { env, timeoutMs: 10_000 });
    await execTool(adb, ['start-server'], { env, timeoutMs: 15_000 });
  }

  async installApk(serial: string, apkPath: string, workspaceRoot?: string): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const res = await execTool(adb, ['-s', serial, 'install', '-r', '-t', apkPath], {
      env,
      timeoutMs: 60_000,
    });
    if (res.exitCode !== 0 || res.stdout.includes('Failure')) {
      throw new Error((res.stderr || res.stdout).trim());
    }
  }

  async launchActivity(
    serial: string,
    packageName: string,
    activityName?: string,
    waitForDebugger = false,
    workspaceRoot?: string
  ): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    if (activityName) {
      const normalizedAct = activityName.startsWith('.')
        ? `${packageName}${activityName}`
        : activityName.includes('.')
          ? activityName
          : `${packageName}.${activityName}`;
      const args = ['-s', serial, 'shell', 'am', 'start'];
      if (waitForDebugger) args.push('-D');
      args.push('-n', `${packageName}/${normalizedAct}`);
      const res = await execTool(adb, args, { env, timeoutMs: 15_000 });
      if (res.exitCode !== 0 || res.stderr.includes('Error')) {
        throw new Error((res.stderr || res.stdout).trim());
      }
      return;
    }

    // Fallback: use monkey to launch MAIN/LAUNCHER intent
    const res = await execTool(
      adb,
      ['-s', serial, 'shell', 'monkey', '-p', packageName, '-c', 'android.intent.category.LAUNCHER', '1'],
      { env, timeoutMs: 15_000 }
    );
    if (res.exitCode !== 0) {
      throw new Error((res.stderr || res.stdout).trim());
    }
  }

  async forceStop(serial: string, packageName: string, workspaceRoot?: string): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    await execTool(adb, ['-s', serial, 'shell', 'am', 'force-stop', packageName], { env });
  }

  async clearAppData(serial: string, packageName: string, workspaceRoot?: string): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    await execTool(adb, ['-s', serial, 'shell', 'pm', 'clear', packageName], { env });
  }

  async getPid(serial: string, packageName: string, workspaceRoot?: string): Promise<number | undefined> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const res = await execTool(adb, ['-s', serial, 'shell', 'pidof', '-s', packageName], {
      env,
      timeoutMs: 5000,
    });
    if (res.exitCode === 0) {
      const parsed = Number(res.stdout.trim());
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return undefined;
  }

  async listJdwpPids(serial: string, workspaceRoot?: string): Promise<number[]> {
    const { adb, env } = this.getAdb(workspaceRoot);
    // adb jdwp hangs waiting for new processes, so use a short timeout or ps
    try {
      const res = await execTool(adb, ['-s', serial, 'shell', 'ps', '-A', '-o', 'PID,NAME'], {
        env,
        timeoutMs: 5000,
      });
      if (res.exitCode !== 0) return [];
      const pids: number[] = [];
      for (const line of res.stdout.split(/\r?\n/)) {
        const m = line.trim().match(/^(\d+)\s+/);
        if (m) pids.push(Number(m[1]));
      }
      return pids;
    } catch {
      return [];
    }
  }

  async listProcesses(serial: string, workspaceRoot?: string): Promise<Array<{ pid: number; name: string }>> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const res = await execTool(adb, ['-s', serial, 'shell', 'ps', '-A', '-o', 'PID,NAME'], {
      env,
      timeoutMs: 5000,
    });
    if (res.exitCode !== 0) return [];
    const list: Array<{ pid: number; name: string }> = [];
    for (const line of res.stdout.split(/\r?\n/)) {
      const m = line.trim().match(/^(\d+)\s+(\S+)$/);
      if (m && m[2].includes('.')) {
        list.push({ pid: Number(m[1]), name: m[2] });
      }
    }
    return list;
  }

  async forwardJdwp(serial: string, localPort: number, pid: number, workspaceRoot?: string): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const res = await execTool(adb, ['-s', serial, 'forward', `tcp:${localPort}`, `jdwp:${pid}`], {
      env,
      timeoutMs: 10_000,
    });
    if (res.exitCode !== 0) {
      throw new Error((res.stderr || res.stdout).trim() || `Failed to forward tcp:${localPort} -> jdwp:${pid}`);
    }
  }

  async removeForward(serial: string, localPort: number, workspaceRoot?: string): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    await execTool(adb, ['-s', serial, 'forward', '--remove', `tcp:${localPort}`], { env, timeoutMs: 5000 });
  }

  async takeScreenshot(serial: string, workspaceRoot?: string): Promise<Buffer> {
    const { adb, env } = this.getAdb(workspaceRoot);
    return execToolBuffer(adb, ['-s', serial, 'exec-out', 'screencap', '-p'], {
      env,
      timeoutMs: 15_000,
    });
  }

  async sendDeepLink(serial: string, uri: string, workspaceRoot?: string): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const res = await execTool(
      adb,
      ['-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', uri],
      { env, timeoutMs: 10_000 }
    );
    if (res.exitCode !== 0) {
      throw new Error((res.stderr || res.stdout).trim());
    }
  }

  async toggleLayoutBounds(serial: string, workspaceRoot?: string): Promise<boolean> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const current = await execTool(adb, ['-s', serial, 'shell', 'getprop', 'debug.layout'], { env });
    const next = current.stdout.trim() !== 'true';
    await execTool(adb, ['-s', serial, 'shell', 'setprop', 'debug.layout', String(next)], { env });
    await execTool(adb, ['-s', serial, 'shell', 'service', 'call', 'activity', '1599295570'], { env });
    return next;
  }

  async toggleDarkMode(serial: string, workspaceRoot?: string): Promise<boolean> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const current = await execTool(adb, ['-s', serial, 'shell', 'cmd', 'uimode', 'night'], { env });
    const nextDark = !current.stdout.includes('yes');
    await execTool(adb, ['-s', serial, 'shell', 'cmd', 'uimode', 'night', nextDark ? 'yes' : 'no'], { env });
    return nextDark;
  }

  async listFiles(
    serial: string,
    dirPath: string,
    runAsPackage?: string,
    workspaceRoot?: string
  ): Promise<DeviceFileEntry[]> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const shellArgs = runAsPackage
      ? ['-s', serial, 'shell', 'run-as', runAsPackage, 'ls', '-la', dirPath]
      : ['-s', serial, 'shell', 'ls', '-la', dirPath];
    const res = await execTool(adb, shellArgs, { env, timeoutMs: 10_000 });
    if (res.exitCode !== 0) return [];

    const entries: DeviceFileEntry[] = [];
    for (const raw of res.stdout.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('total ')) continue;
      // drwxrwx--x 2 u0_a123 u0_a123 4096 2026-10-15 12:00 files
      const m = line.match(/^([dlrwxstST-]{10})\s+\d+\s+\S+\s+\S+\s+(\d+)?\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})\s+(.+)$/);
      if (!m) continue;
      const perms = m[1];
      let name = m[4].trim();
      if (perms.startsWith('l') && name.includes(' -> ')) {
        name = name.split(' -> ')[0].trim();
      }
      if (name === '.' || name === '..') continue;
      const fullPath = dirPath === '/' ? `/${name}` : `${dirPath.replace(/\/$/, '')}/${name}`;
      entries.push({
        name,
        path: fullPath,
        isDirectory: perms.startsWith('d') || perms.startsWith('l'),
        size: m[2],
        permissions: perms,
        modified: m[3],
      });
    }
    return entries.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));
  }

  async pullFile(
    serial: string,
    remotePath: string,
    localPath: string,
    workspaceRoot?: string,
    runAsPackage?: string
  ): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const pkg = resolveRunAsPackage(remotePath, runAsPackage);
    if (pkg) {
      const data = await execToolBuffer(adb, ['-s', serial, 'exec-out', 'run-as', pkg, 'cat', remotePath], {
        env,
        timeoutMs: 60_000,
      });
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      fs.writeFileSync(localPath, data);
      return;
    }
    const res = await execTool(adb, ['-s', serial, 'pull', remotePath, localPath], { env, timeoutMs: 60_000 });
    if (res.exitCode !== 0) throw new Error((res.stderr || res.stdout).trim());
  }

  async pushFile(
    serial: string,
    localPath: string,
    remotePath: string,
    workspaceRoot?: string,
    runAsPackage?: string
  ): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const pkg = resolveRunAsPackage(remotePath, runAsPackage);
    if (pkg) {
      const tmpRemote = `/data/local/tmp/ag-push-${Date.now()}`;
      const pushRes = await execTool(adb, ['-s', serial, 'push', localPath, tmpRemote], {
        env,
        timeoutMs: 60_000,
      });
      if (pushRes.exitCode !== 0) {
        throw new Error((pushRes.stderr || pushRes.stdout).trim());
      }
      try {
        const cpRes = await execTool(adb, ['-s', serial, 'shell', 'run-as', pkg, 'cp', tmpRemote, remotePath], {
          env,
          timeoutMs: 30_000,
        });
        if (cpRes.exitCode !== 0) {
          throw new Error((cpRes.stderr || cpRes.stdout).trim() || `Failed to copy into ${remotePath}`);
        }
      } finally {
        await execTool(adb, ['-s', serial, 'shell', 'rm', '-f', tmpRemote], { env, timeoutMs: 10_000 });
      }
      return;
    }
    const res = await execTool(adb, ['-s', serial, 'push', localPath, remotePath], { env, timeoutMs: 60_000 });
    if (res.exitCode !== 0) throw new Error((res.stderr || res.stdout).trim());
  }

  async deleteFile(
    serial: string,
    remotePath: string,
    isDir: boolean,
    workspaceRoot?: string,
    runAsPackage?: string
  ): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const pkg = resolveRunAsPackage(remotePath, runAsPackage);
    const rmFlags = isDir ? '-rf' : '-f';
    const args = pkg
      ? ['-s', serial, 'shell', 'run-as', pkg, 'rm', rmFlags, remotePath]
      : ['-s', serial, 'shell', 'rm', rmFlags, remotePath];
    const res = await execTool(adb, args, { env, timeoutMs: 15_000 });
    if (res.exitCode !== 0) throw new Error((res.stderr || res.stdout).trim());
  }

  async makeDir(
    serial: string,
    remotePath: string,
    workspaceRoot?: string,
    runAsPackage?: string
  ): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    const pkg = resolveRunAsPackage(remotePath, runAsPackage);
    const args = pkg
      ? ['-s', serial, 'shell', 'run-as', pkg, 'mkdir', '-p', remotePath]
      : ['-s', serial, 'shell', 'mkdir', '-p', remotePath];
    const res = await execTool(adb, args, { env, timeoutMs: 10_000 });
    if (res.exitCode !== 0) throw new Error((res.stderr || res.stdout).trim());
  }

  async sendTap(serial: string, x: number, y: number, workspaceRoot?: string): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    await execTool(adb, ['-s', serial, 'shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))], {
      env,
      timeoutMs: 5000,
    });
  }

  async sendSwipe(
    serial: string,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs = 250,
    workspaceRoot?: string
  ): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    await execTool(
      adb,
      [
        '-s',
        serial,
        'shell',
        'input',
        'swipe',
        String(Math.round(x1)),
        String(Math.round(y1)),
        String(Math.round(x2)),
        String(Math.round(y2)),
        String(Math.round(durationMs)),
      ],
      { env, timeoutMs: 5000 }
    );
  }

  async sendKeyEvent(serial: string, keyCode: number, workspaceRoot?: string): Promise<void> {
    const { adb, env } = this.getAdb(workspaceRoot);
    await execTool(adb, ['-s', serial, 'shell', 'input', 'keyevent', String(keyCode)], {
      env,
      timeoutMs: 5000,
    });
  }

  getAdbPath(workspaceRoot?: string): string {
    return this.getAdb(workspaceRoot).adb;
  }
}

