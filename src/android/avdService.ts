import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getExtensionConfig } from '../core/config';
import { resolveAndroidEnvironment } from '../core/environment';
import { execTool, spawnTool } from '../core/processRunner';
import { applyOptimizedAvdConfigIni, buildEmulatorLaunchArgs } from './avdConfig';

export interface AvdInfo {
  name: string;
  displayName: string;
  target?: string;
  abi?: string;
  deviceProfile?: string;
  ramMb?: string;
}

function resolveAvdHomeCandidates(): string[] {
  const candidates: string[] = [];
  if (process.env.ANDROID_AVD_HOME) candidates.push(process.env.ANDROID_AVD_HOME);
  if (process.env.ANDROID_USER_HOME) {
    candidates.push(path.join(process.env.ANDROID_USER_HOME, 'avd'));
  }
  candidates.push(path.join(os.homedir(), '.android', 'avd'));
  return candidates;
}

function findAvdIniPath(avdName: string): string | undefined {
  return resolveAvdHomeCandidates()
    .map((dir) => path.join(dir, `${avdName}.avd`, 'config.ini'))
    .find((p) => fs.existsSync(p));
}

function optimizeAvdIniOnDisk(
  avdName: string,
  memoryMb: number,
  disableSnapshots: boolean
): void {
  const iniPath = findAvdIniPath(avdName);
  if (!iniPath) return;
  try {
    const raw = fs.readFileSync(iniPath, 'utf8');
    const updated = applyOptimizedAvdConfigIni(raw, memoryMb, disableSnapshots);
    if (updated !== raw) {
      fs.writeFileSync(iniPath, updated, 'utf8');
    }
  } catch {
    // Non-fatal config.ini optimization error
  }
}

function readAvdConfig(avdName: string): Partial<AvdInfo> {
  const iniPath = findAvdIniPath(avdName);
  if (!iniPath) return {};
  try {
    const raw = fs.readFileSync(iniPath, 'utf8');
    const get = (key: string): string | undefined => {
      const m = raw.match(new RegExp(`^${key}\\s*=\\s*(.+)$`, 'm'));
      return m?.[1]?.trim();
    };
    return {
      displayName: get('avd.ini.displayname') || avdName.replace(/_/g, ' '),
      target: get('tag.display') || get('image.sysdir.1'),
      abi: get('abi.type'),
      deviceProfile: get('hw.device.name'),
      ramMb: get('hw.ramSize'),
    };
  } catch {
    return {};
  }
}

export class AvdService {
  async listAvds(workspaceRoot?: string): Promise<AvdInfo[]> {
    const envInfo = resolveAndroidEnvironment(workspaceRoot);
    const emulator = envInfo.emulatorPath ?? 'emulator';
    const cwd = envInfo.emulatorPath ? path.dirname(envInfo.emulatorPath) : undefined;
    try {
      const res = await execTool(emulator, ['-list-avds'], {
        cwd,
        env: envInfo.env,
        timeoutMs: 10_000,
      });
      if (res.exitCode !== 0) return [];
      const names = res.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !s.startsWith('INFO'));
      return names.map((name) => {
        const meta = readAvdConfig(name);
        return {
          name,
          displayName: meta.displayName || name.replace(/_/g, ' '),
          target: meta.target,
          abi: meta.abi,
          deviceProfile: meta.deviceProfile,
          ramMb: meta.ramMb,
        };
      });
    } catch {
      return [];
    }
  }

  launchAvd(
    avdName: string,
    options: { coldBoot?: boolean; wipeData?: boolean; headless?: boolean; workspaceRoot?: string } = {}
  ): void {
    const cfg = getExtensionConfig();
    const envInfo = resolveAndroidEnvironment(options.workspaceRoot);
    const emulator = envInfo.emulatorPath ?? 'emulator';

    optimizeAvdIniOnDisk(avdName, cfg.emulatorMemoryMb, cfg.emulatorDisableSnapshots);

    const args = buildEmulatorLaunchArgs(avdName, {
      memoryMb: cfg.emulatorMemoryMb,
      disableSnapshots: cfg.emulatorDisableSnapshots,
      disableBootAnim: cfg.emulatorDisableBootAnim,
      coldBoot: options.coldBoot,
      wipeData: options.wipeData,
      headless: options.headless,
      extraArgs: cfg.emulatorExtraArgs,
    });

    const child = spawnTool(emulator, args, {
      cwd: envInfo.emulatorPath ? path.dirname(envInfo.emulatorPath) : undefined,
      env: envInfo.env,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
  }

  async stopEmulator(serial: string, workspaceRoot?: string): Promise<void> {
    const envInfo = resolveAndroidEnvironment(workspaceRoot);
    const adb = envInfo.adbPath ?? 'adb';
    await execTool(adb, ['-s', serial, 'emu', 'kill'], { env: envInfo.env, timeoutMs: 10_000 });
  }

  async createAvd(
    name: string,
    systemImage: string,
    deviceProfile?: string,
    workspaceRoot?: string
  ): Promise<void> {
    const envInfo = resolveAndroidEnvironment(workspaceRoot);
    const avdmanager = envInfo.avdmanagerPath;
    if (!avdmanager) {
      throw new Error('avdmanager not found. Please install Android SDK Command-line Tools in SDK Manager.');
    }

    const args = ['create', 'avd', '-n', name, '-k', systemImage, '--force'];
    if (deviceProfile) {
      args.push('-d', deviceProfile);
    }

    await new Promise<void>((resolve, reject) => {
      const child = spawnTool(avdmanager, args, {
        env: envInfo.env,
      });
      let stderr = '';
      child.stdin?.write(process.platform === 'win32' ? 'no\r\n' : 'no\n');
      child.stdin?.end();
      child.stderr?.on('data', (d: Buffer) => {
        stderr += d.toString('utf8');
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) {
          const cfg = getExtensionConfig();
          optimizeAvdIniOnDisk(name, cfg.emulatorMemoryMb, cfg.emulatorDisableSnapshots);
          resolve();
        } else {
          reject(new Error(stderr || `avdmanager exited with code ${code}`));
        }
      });
    });
  }
}

