import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getExtensionConfig } from './config';
import { parseJavaReleaseVersion, scoreJdkCompatibility } from './jdkSelector';
import { mergePathEnv } from './windowsShell';

export interface AndroidEnvironment {
  sdkPath?: string;
  jdkPath?: string;
  jdkVersion?: string;
  jdkMajor?: number;
  adbPath?: string;
  emulatorPath?: string;
  avdmanagerPath?: string;
  sdkmanagerPath?: string;
  aapt2Path?: string;
  env: NodeJS.ProcessEnv;
}

let managedStoragePath: string | undefined;

/** Registers extension globalStorage path so managed tools (e.g. JDK 21) are auto-detected. */
export function setManagedStoragePath(storagePath: string): void {
  managedStoragePath = storagePath;
}

function isDir(p: string | undefined): p is string {
  if (!p) return false;
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(p: string | undefined): p is string {
  if (!p) return false;
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function readSdkFromLocalProperties(workspaceRoot?: string): string | undefined {
  if (!workspaceRoot) return undefined;
  const propsPath = path.join(workspaceRoot, 'local.properties');
  if (!isFile(propsPath)) return undefined;
  try {
    const content = fs.readFileSync(propsPath, 'utf8');
    const match = content.match(/^sdk\.dir\s*=\s*(.+)$/m);
    if (!match) return undefined;
    const raw = match[1].trim().replace(/\\\\/g, '\\').replace(/\\:/g, ':');
    return isDir(raw) ? raw : undefined;
  } catch {
    return undefined;
  }
}

export function detectAndroidSdk(configuredPath?: string, workspaceRoot?: string): string | undefined {
  const candidates: (string | undefined)[] = [
    configuredPath,
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    readSdkFromLocalProperties(workspaceRoot),
  ];

  const home = os.homedir();
  if (process.platform === 'darwin') {
    candidates.push(path.join(home, 'Library', 'Android', 'sdk'));
  } else if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    candidates.push(
      path.join(localAppData, 'Android', 'Sdk'),
      'C:\\Android\\Sdk',
      'C:\\Android\\android-sdk',
      'C:\\Program Files\\Android\\Sdk',
      'D:\\Android\\Sdk',
      path.join(home, 'Android', 'Sdk')
    );
  } else {
    candidates.push(path.join(home, 'Android', 'Sdk'));
    candidates.push('/opt/android-sdk');
  }

  return candidates.find((c) => isDir(c));
}

function collectSortedSubdirs(parentDir: string): string[] {
  if (!isDir(parentDir)) return [];
  try {
    return fs
      .readdirSync(parentDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((name) => path.join(parentDir, name));
  } catch {
    return [];
  }
}

function readJdkRelease(jdkHome: string): { raw: string; major: number } | undefined {
  const releasePath = path.join(jdkHome, 'release');
  if (!isFile(releasePath)) return undefined;
  try {
    return parseJavaReleaseVersion(fs.readFileSync(releasePath, 'utf8'));
  } catch {
    return undefined;
  }
}

function detectJdkInfo(configuredPath?: string): {
  path: string;
  version?: string;
  major?: number;
} | undefined {
  const ext = process.platform === 'win32' ? '.exe' : '';

  if (configuredPath && isDir(configuredPath)) {
    const javaBin = path.join(configuredPath, 'bin', `java${ext}`);
    if (isFile(javaBin)) {
      const rel = readJdkRelease(configuredPath);
      return { path: configuredPath, version: rel?.raw, major: rel?.major };
    }
  }

  const candidates: (string | undefined)[] = [];
  if (managedStoragePath) {
    const managedBase = path.join(managedStoragePath, 'jdk-21');
    candidates.push(managedBase);
    for (const sub of collectSortedSubdirs(managedBase)) {
      candidates.push(sub);
      if (process.platform === 'darwin') {
        candidates.push(path.join(sub, 'Contents', 'Home'));
      }
      for (const nested of collectSortedSubdirs(sub)) {
        candidates.push(nested);
        if (process.platform === 'darwin') {
          candidates.push(path.join(nested, 'Contents', 'Home'));
        }
      }
    }
  }

  candidates.push(process.env.JAVA_HOME);

  const home = os.homedir();
  if (process.platform === 'darwin') {
    candidates.push('/Applications/Android Studio.app/Contents/jbr/Contents/Home');
    candidates.push(path.join(home, 'Applications/Android Studio.app/Contents/jbr/Contents/Home'));
    try {
      const out = execFileSync('/usr/libexec/java_home', [], { encoding: 'utf8', timeout: 2000 }).trim();
      if (out) candidates.push(out);
    } catch {
      // Ignore if java_home fails
    }
    candidates.push(
      '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home',
      '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home',
      ...collectSortedSubdirs('/Library/Java/JavaVirtualMachines').map((d) =>
        path.join(d, 'Contents', 'Home')
      )
    );
  } else if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    candidates.push(
      path.join(programFiles, 'Android', 'Android Studio', 'jbr'),
      path.join(programFiles, 'Android', 'Android Studio', 'jre'),
      path.join(localAppData, 'Programs', 'Android Studio', 'jbr'),
      path.join(localAppData, 'Programs', 'Android Studio', 'jre')
    );
    const vendorRoots = [
      path.join(programFiles, 'Java'),
      path.join(programFiles, 'Eclipse Adoptium'),
      path.join(programFiles, 'Microsoft'),
      path.join(programFiles, 'Zulu'),
      path.join(programFiles, 'Amazon Corretto'),
      path.join(programFiles, 'JetBrains'),
      path.join(home, '.jdks'),
    ];
    for (const root of vendorRoots) {
      candidates.push(...collectSortedSubdirs(root));
    }
    try {
      const whereOut = execFileSync('where', ['java'], {
        encoding: 'utf8',
        timeout: 2000,
        windowsHide: true,
      });
      for (const rawLine of whereOut.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
          const resolved = fs.realpathSync(line);
          candidates.push(path.dirname(path.dirname(resolved)));
        } catch {
          candidates.push(path.dirname(path.dirname(line)));
        }
      }
    } catch {
      // Ignore if where java fails
    }
  } else {
    candidates.push('/opt/android-studio/jbr');
    candidates.push(path.join(home, 'android-studio/jbr'));
    candidates.push(...collectSortedSubdirs('/usr/lib/jvm'));
  }

  let best:
    | { path: string; version?: string; major?: number; score: number }
    | undefined;
  const seen = new Set<string>();

  for (const rawCandidate of candidates) {
    if (!isDir(rawCandidate)) continue;
    const resolved = path.resolve(rawCandidate);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    seen.add(key);

    const javaBin = path.join(resolved, 'bin', `java${ext}`);
    if (!isFile(javaBin)) continue;

    const hasJavac = isFile(path.join(resolved, 'bin', `javac${ext}`));
    const rel = readJdkRelease(resolved);
    const score = scoreJdkCompatibility(rel?.major, hasJavac);

    if (!best || score > best.score) {
      best = {
        path: resolved,
        version: rel?.raw,
        major: rel?.major,
        score,
      };
    }
  }

  return best ? { path: best.path, version: best.version, major: best.major } : undefined;
}

export function detectJdk(configuredPath?: string): string | undefined {
  return detectJdkInfo(configuredPath)?.path;
}

function findBinaryInSdk(sdkPath: string | undefined, candidates: string[]): string | undefined {
  if (!sdkPath) return undefined;
  for (const rel of candidates) {
    const full = path.join(sdkPath, rel);
    if (isFile(full)) return full;
  }
  return undefined;
}

function findLatestAapt2(sdkPath: string | undefined): string | undefined {
  if (!sdkPath) return undefined;
  const btDir = path.join(sdkPath, 'build-tools');
  if (!isDir(btDir)) return undefined;
  try {
    const versions = fs.readdirSync(btDir).sort().reverse();
    const binName = process.platform === 'win32' ? 'aapt2.exe' : 'aapt2';
    for (const v of versions) {
      const candidate = path.join(btDir, v, binName);
      if (isFile(candidate)) return candidate;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function findLatestCmdlineTool(sdkPath: string | undefined, toolName: string): string | undefined {
  if (!sdkPath) return undefined;
  const ext = process.platform === 'win32' ? '.bat' : '';
  const cmdlineDir = path.join(sdkPath, 'cmdline-tools');
  const candidates: string[] = [];
  if (isDir(cmdlineDir)) {
    try {
      const versions = fs
        .readdirSync(cmdlineDir)
        .sort((a, b) => (a === 'latest' ? -1 : b === 'latest' ? 1 : b.localeCompare(a)));
      for (const v of versions) {
        candidates.push(path.join('cmdline-tools', v, 'bin', `${toolName}${ext}`));
      }
    } catch {
      // Ignore
    }
  }
  candidates.push(path.join('tools', 'bin', `${toolName}${ext}`));
  return findBinaryInSdk(sdkPath, candidates);
}

export function resolveAndroidEnvironment(workspaceRoot?: string): AndroidEnvironment {
  const cfg = getExtensionConfig();
  const sdkPath = detectAndroidSdk(cfg.sdkPath || undefined, workspaceRoot);
  const jdkInfo = detectJdkInfo(cfg.jdkPath || undefined);
  const jdkPath = jdkInfo?.path;

  const exe = process.platform === 'win32' ? '.exe' : '';
  const adbPath = findBinaryInSdk(sdkPath, [path.join('platform-tools', `adb${exe}`)]);
  const emulatorPath = findBinaryInSdk(sdkPath, [
    path.join('emulator', `emulator${exe}`),
    path.join('tools', `emulator${exe}`),
  ]);
  const avdmanagerPath = findLatestCmdlineTool(sdkPath, 'avdmanager');
  const sdkmanagerPath = findLatestCmdlineTool(sdkPath, 'sdkmanager');
  const aapt2Path = findLatestAapt2(sdkPath);

  const extraPaths: string[] = [];
  if (jdkPath) extraPaths.push(path.join(jdkPath, 'bin'));
  if (sdkPath) {
    extraPaths.push(path.join(sdkPath, 'platform-tools'));
    extraPaths.push(path.join(sdkPath, 'emulator'));
    if (sdkmanagerPath) extraPaths.push(path.dirname(sdkmanagerPath));
  }

  const env = mergePathEnv(process.env, extraPaths);

  if (sdkPath) {
    env.ANDROID_HOME = sdkPath;
    env.ANDROID_SDK_ROOT = sdkPath;
  }
  if (jdkPath) {
    env.JAVA_HOME = jdkPath;
  }

  return {
    sdkPath,
    jdkPath,
    jdkVersion: jdkInfo?.version,
    jdkMajor: jdkInfo?.major,
    adbPath,
    emulatorPath,
    avdmanagerPath,
    sdkmanagerPath,
    aapt2Path,
    env,
  };
}
