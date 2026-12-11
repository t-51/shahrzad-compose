import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface InstalledAndroidPlatform {
  id: string;
  apiLevel: number;
  label: string;
  dir: string;
}

export interface DiscoveredAndroidSdk {
  path: string;
  source: string;
  platforms: InstalledAndroidPlatform[];
}

function isDir(p: string | undefined): p is string {
  if (!p) return false;
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function looksLikeAndroidSdk(dir: string): boolean {
  return (
    isDir(path.join(dir, 'platforms')) ||
    isDir(path.join(dir, 'platform-tools')) ||
    isDir(path.join(dir, 'cmdline-tools'))
  );
}

export function listInstalledAndroidPlatforms(sdkPath: string | undefined): InstalledAndroidPlatform[] {
  if (!sdkPath) return [];
  const platformsDir = path.join(sdkPath, 'platforms');
  if (!isDir(platformsDir)) return [];

  const result: InstalledAndroidPlatform[] = [];
  try {
    for (const entry of fs.readdirSync(platformsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const m = entry.name.match(/^android-(\d+)(?:-.+)?$/);
      if (!m) continue;
      const apiLevel = Number(m[1]);
      const dir = path.join(platformsDir, entry.name);
      let label = `Android API ${apiLevel}`;

      const srcProps = path.join(dir, 'source.properties');
      if (fs.existsSync(srcProps)) {
        try {
          const propsText = fs.readFileSync(srcProps, 'utf8');
          const desc = propsText.match(/^Pkg\.Desc\s*=\s*(.+)$/m)?.[1]?.trim();
          const versionCode = propsText.match(/^Platform\.Version\s*=\s*(.+)$/m)?.[1]?.trim();
          if (desc && versionCode) {
            label = `${desc} (Android ${versionCode}, API ${apiLevel})`;
          } else if (desc) {
            label = `${desc} (API ${apiLevel})`;
          }
        } catch {
          // Ignore malformed source.properties
        }
      }

      result.push({
        id: entry.name,
        apiLevel,
        label,
        dir,
      });
    }
  } catch {
    return [];
  }

  return result.sort((a, b) => b.apiLevel - a.apiLevel);
}

function readSdkFromLocalProperties(workspaceRoot?: string): string | undefined {
  if (!workspaceRoot) return undefined;
  const propsPath = path.join(workspaceRoot, 'local.properties');
  if (!fs.existsSync(propsPath)) return undefined;
  try {
    const content = fs.readFileSync(propsPath, 'utf8');
    const match = content.match(/^sdk\.dir\s*=\s*(.+)$/m);
    if (!match) return undefined;
    return match[1].trim().replace(/\\\\/g, '\\').replace(/\\:/g, ':');
  } catch {
    return undefined;
  }
}

export function discoverAndroidSdkCandidates(
  workspaceRoot?: string,
  configuredPath?: string
): DiscoveredAndroidSdk[] {
  const home = os.homedir();
  const rawCandidates: Array<{ path?: string; source: string }> = [
    { path: configuredPath, source: 'Extension setting (androidStudio.sdkPath)' },
    { path: process.env.ANDROID_HOME, source: 'ANDROID_HOME' },
    { path: process.env.ANDROID_SDK_ROOT, source: 'ANDROID_SDK_ROOT' },
    { path: readSdkFromLocalProperties(workspaceRoot), source: 'local.properties' },
  ];

  if (process.platform === 'darwin') {
    rawCandidates.push(
      { path: path.join(home, 'Library', 'Android', 'sdk'), source: 'macOS default' },
      { path: '/Users/Shared/Android/sdk', source: 'Shared macOS SDK' },
      { path: '/opt/android-sdk', source: 'System SDK' }
    );
  } else if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    rawCandidates.push(
      { path: path.join(localAppData, 'Android', 'Sdk'), source: 'Windows default' },
      { path: 'C:\\Android\\Sdk', source: 'System SDK (C:\\Android\\Sdk)' },
      { path: 'C:\\Android\\android-sdk', source: 'System SDK (C:\\Android\\android-sdk)' },
      { path: 'C:\\Program Files\\Android\\Sdk', source: 'Program Files SDK' },
      { path: 'D:\\Android\\Sdk', source: 'System SDK (D:\\Android\\Sdk)' },
      { path: path.join(home, 'Android', 'Sdk'), source: 'User Android SDK' }
    );
  } else {
    rawCandidates.push(
      { path: path.join(home, 'Android', 'Sdk'), source: 'Linux default' },
      { path: '/opt/android-sdk', source: 'System SDK' },
      { path: '/usr/lib/android-sdk', source: 'Distro SDK' }
    );
  }

  const seen = new Set<string>();
  const discovered: DiscoveredAndroidSdk[] = [];
  for (const c of rawCandidates) {
    if (!c.path) continue;
    const resolved = path.resolve(c.path);
    const dedupKey = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(dedupKey)) continue;
    if (!isDir(resolved) || !looksLikeAndroidSdk(resolved)) continue;
    seen.add(dedupKey);
    discovered.push({
      path: resolved,
      source: c.source,
      platforms: listInstalledAndroidPlatforms(resolved),
    });
  }
  return discovered;
}

export function writeLocalPropertiesSdkDir(workspaceRoot: string, sdkPath: string): void {
  const propsPath = path.join(workspaceRoot, 'local.properties');
  const escaped =
    process.platform === 'win32'
      ? path.win32.normalize(sdkPath).replace(/\\/g, '\\\\').replace(/:/g, '\\:')
      : sdkPath;
  const newLine = `sdk.dir=${escaped}`;

  if (!fs.existsSync(propsPath)) {
    fs.writeFileSync(
      propsPath,
      `# Auto-updated by Android Studio for Antigravity\n${newLine}\n`,
      'utf8'
    );
    return;
  }

  const existing = fs.readFileSync(propsPath, 'utf8');
  if (/^sdk\.dir\s*=.*$/m.test(existing)) {
    const updated = existing.replace(/^sdk\.dir\s*=.*$/m, newLine);
    fs.writeFileSync(propsPath, updated, 'utf8');
  } else {
    const sep = existing.endsWith('\n') || existing.length === 0 ? '' : '\n';
    fs.writeFileSync(propsPath, `${existing}${sep}${newLine}\n`, 'utf8');
  }
}

export function updateModuleCompileSdk(
  buildGradlePath: string,
  apiLevel: number,
  updateTargetSdk = false
): boolean {
  if (!fs.existsSync(buildGradlePath)) return false;
  const original = fs.readFileSync(buildGradlePath, 'utf8');
  let next = original;

  // Kotlin DSL & Groovy DSL patterns for compileSdk
  next = next.replace(/(\bcompileSdk\s*=\s*)\d+/g, `$1${apiLevel}`);
  next = next.replace(/(\bcompileSdk\s+)\d+/g, `$1${apiLevel}`);
  next = next.replace(/(\bcompileSdkVersion\s*\(\s*)\d+(\s*\))/g, `$1${apiLevel}$2`);
  next = next.replace(/(\bcompileSdkVersion\s+)\d+/g, `$1${apiLevel}`);

  if (updateTargetSdk) {
    next = next.replace(/(\btargetSdk\s*=\s*)\d+/g, `$1${apiLevel}`);
    next = next.replace(/(\btargetSdk\s+)\d+/g, `$1${apiLevel}`);
    next = next.replace(/(\btargetSdkVersion\s*\(\s*)\d+(\s*\))/g, `$1${apiLevel}$2`);
    next = next.replace(/(\btargetSdkVersion\s+)\d+/g, `$1${apiLevel}`);
  }

  if (next === original) return false;
  fs.writeFileSync(buildGradlePath, next, 'utf8');
  return true;
}

