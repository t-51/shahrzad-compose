import * as fs from 'fs';
import * as https from 'https';
import * as os from 'os';
import * as path from 'path';
import { execTool } from '../core/processRunner';
import { resolveAndroidEnvironment } from '../core/environment';
import { parseJavaReleaseVersion } from '../core/jdkSelector';
import { buildDefaultWrapperProperties, parseGradleVersionFromProperties } from './gradleWrapper';
import { downloadWithProgress } from './sdkInstaller';

export interface GradleAgpPreset {
  label: string;
  gradle: string;
  agp: string;
}

export const GRADLE_AGP_PRESETS: GradleAgpPreset[] = [
  { label: 'Gradle 9.6.0 + AGP 9.0.0 (Latest)', gradle: '9.6.0', agp: '9.0.0' },
  { label: 'Gradle 8.13 + AGP 8.9.1', gradle: '8.13', agp: '8.9.1' },
  { label: 'Gradle 8.11.1 + AGP 8.7.3 (Recommended LTS)', gradle: '8.11.1', agp: '8.7.3' },
  { label: 'Gradle 8.9 + AGP 8.6.1', gradle: '8.9', agp: '8.6.1' },
  { label: 'Gradle 8.7 + AGP 8.5.2', gradle: '8.7', agp: '8.5.2' },
  { label: 'Gradle 8.4 + AGP 8.3.2', gradle: '8.4', agp: '8.3.2' },
];

export interface LocalJdkInfo {
  path: string;
  version: string;
  label: string;
}

export interface AbiSplitsConfig {
  enabled: boolean;
  abis: string[];
  universalApk: boolean;
}

export interface SigningConfigInfo {
  configured: boolean;
  keystorePath?: string;
  keyAlias?: string;
}

export interface BuildOutputArtifact {
  name: string;
  path: string;
  kind: 'apk' | 'aab';
  variant: string;
  sizeBytes: number;
  mtimeMs: number;
}

export interface ProjectToolchainInfo {
  workspaceRoot: string;
  appModuleDir?: string;
  isKts: boolean;
  gradleVersion: string;
  agpVersion: string;
  kotlinVersion: string;
  javaVersion: string;
  activeJdkPath?: string;
  activeJdkVersion?: string;
  localGradleVersions: string[];
  localJdks: LocalJdkInfo[];
  abiSplits: AbiSplitsConfig;
  signing: SigningConfigInfo;
  outputs: BuildOutputArtifact[];
}

export function listLocalGradleDistributions(): string[] {
  const distsDir = path.join(os.homedir(), '.gradle', 'wrapper', 'dists');
  if (!fs.existsSync(distsDir)) return [];
  const versions = new Set<string>();
  try {
    for (const entry of fs.readdirSync(distsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const m = entry.name.match(/^gradle-([0-9]+(?:\.[0-9]+){1,2})-(?:bin|all)$/);
      if (m) versions.add(m[1]);
    }
  } catch {
    // Ignore unreadable gradle dists dir
  }
  return Array.from(versions).sort((a, b) => compareSemver(b, a));
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function listLocalJdks(globalStorageDir?: string): LocalJdkInfo[] {
  const candidates = new Set<string>();
  const addCandidate = (p?: string) => {
    if (!p) return;
    const norm = path.normalize(p);
    const javaExe = path.join(norm, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
    if (fs.existsSync(javaExe)) candidates.add(norm);
  };

  addCandidate(process.env.JAVA_HOME);
  if (globalStorageDir) {
    const jdksDir = path.join(globalStorageDir, 'jdks');
    if (fs.existsSync(jdksDir)) {
      for (const e of fs.readdirSync(jdksDir, { withFileTypes: true })) {
        if (e.isDirectory()) addCandidate(path.join(jdksDir, e.name));
      }
    }
  }

  if (process.platform === 'win32') {
    for (const root of [
      'C:\\Program Files\\Java',
      'C:\\Program Files\\Eclipse Adoptium',
      'C:\\Program Files\\Microsoft',
      'C:\\Program Files\\BellSoft',
    ]) {
      if (fs.existsSync(root)) {
        try {
          for (const e of fs.readdirSync(root, { withFileTypes: true })) {
            if (e.isDirectory()) addCandidate(path.join(root, e.name));
          }
        } catch {
          // Ignore
        }
      }
    }
    addCandidate('C:\\Program Files\\Android\\Android Studio\\jbr');
  } else if (process.platform === 'darwin') {
    const jvmDir = '/Library/Java/JavaVirtualMachines';
    if (fs.existsSync(jvmDir)) {
      try {
        for (const e of fs.readdirSync(jvmDir, { withFileTypes: true })) {
          if (e.isDirectory()) addCandidate(path.join(jvmDir, e.name, 'Contents', 'Home'));
        }
      } catch {
        // Ignore
      }
    }
    addCandidate('/Applications/Android Studio.app/Contents/jbr/Contents/Home');
  } else {
    const jvmDir = '/usr/lib/jvm';
    if (fs.existsSync(jvmDir)) {
      try {
        for (const e of fs.readdirSync(jvmDir, { withFileTypes: true })) {
          if (e.isDirectory()) addCandidate(path.join(jvmDir, e.name));
        }
      } catch {
        // Ignore
      }
    }
  }

  const results: LocalJdkInfo[] = [];
  for (const jdkPath of candidates) {
    const relPath = path.join(jdkPath, 'release');
    let version = 'unknown';
    if (fs.existsSync(relPath)) {
      try {
        const raw = fs.readFileSync(relPath, 'utf8');
        const parsed = parseJavaReleaseVersion(raw);
        if (parsed?.raw) version = parsed.raw;
      } catch {
        // Ignore
      }
    }
    results.push({
      path: jdkPath,
      version,
      label: `${path.basename(jdkPath)} (JDK ${version})`,
    });
  }
  return results;
}

function readTomlVersions(workspaceRoot: string): { agp?: string; kotlin?: string } {
  const tomlPath = path.join(workspaceRoot, 'gradle', 'libs.versions.toml');
  if (!fs.existsSync(tomlPath)) return {};
  const content = fs.readFileSync(tomlPath, 'utf8');
  const agpMatch = content.match(/^\s*(?:agp|androidGradlePlugin)\s*=\s*["']([^"']+)["']/m);
  const kotlinMatch = content.match(/^\s*kotlin\s*=\s*["']([^"']+)["']/m);
  return {
    agp: agpMatch?.[1],
    kotlin: kotlinMatch?.[1],
  };
}

function readAppBuildInfo(appModuleDir?: string): {
  isKts: boolean;
  javaVersion: string;
  abiSplits: AbiSplitsConfig;
} {
  const defaultInfo = {
    isKts: true,
    javaVersion: '17',
    abiSplits: {
      enabled: false,
      abis: ['arm64-v8a', 'armeabi-v7a'],
      universalApk: true,
    },
  };
  if (!appModuleDir) return defaultInfo;
  const kts = path.join(appModuleDir, 'build.gradle.kts');
  const groovy = path.join(appModuleDir, 'build.gradle');
  const file = fs.existsSync(kts) ? kts : fs.existsSync(groovy) ? groovy : undefined;
  if (!file) return defaultInfo;

  const isKts = file.endsWith('.kts');
  const content = fs.readFileSync(file, 'utf8');

  let javaVersion = '17';
  const javaMatch =
    content.match(/sourceCompatibility\s*=?\s*JavaVersion\.VERSION_(\d+(?:_\d+)?)/) ??
    content.match(/jvmTarget\s*=?\s*["'](\d+(?:\.\d+)?)["']/) ??
    content.match(/JvmTarget\.JVM_(\d+)/);
  if (javaMatch) {
    javaVersion = javaMatch[1].replace('_', '.');
  }

  let enabled = false;
  let abis = ['arm64-v8a', 'armeabi-v7a'];
  let universalApk = true;
  const abiBlockMatch = content.match(/splits\s*\{[\s\S]*?abi\s*\{([\s\S]*?)\}/);
  if (abiBlockMatch) {
    const body = abiBlockMatch[1];
    enabled = /(?:isEnable|enable)\s*=?\s*true/.test(body);
    universalApk = !/(?:isUniversalApk|universalApk)\s*=?\s*false/.test(body);
    const incMatch = body.match(/include\s*\(([^)]+)\)|include\s+([^\r\n]+)/);
    if (incMatch) {
      const raw = incMatch[1] ?? incMatch[2] ?? '';
      const parsed = Array.from(raw.matchAll(/["']([^"']+)["']/g)).map((m) => m[1]);
      if (parsed.length > 0) abis = parsed;
    }
  }

  return {
    isKts,
    javaVersion,
    abiSplits: { enabled, abis, universalApk },
  };
}

export function readProjectSigningInfo(workspaceRoot: string): SigningConfigInfo {
  const propsPath = path.join(workspaceRoot, 'keystore.properties');
  if (!fs.existsSync(propsPath)) return { configured: false };
  try {
    const raw = fs.readFileSync(propsPath, 'utf8');
    const storeFile = raw.match(/^\s*storeFile\s*=\s*(.+)$/m)?.[1]?.trim();
    const keyAlias = raw.match(/^\s*keyAlias\s*=\s*(.+)$/m)?.[1]?.trim();
    return {
      configured: Boolean(storeFile && keyAlias),
      keystorePath: storeFile,
      keyAlias,
    };
  } catch {
    return { configured: false };
  }
}

export function findBuildOutputs(appModuleDir?: string): BuildOutputArtifact[] {
  if (!appModuleDir) return [];
  const outputs: BuildOutputArtifact[] = [];
  const scanDir = (dir: string, kind: 'apk' | 'aab', variant: string) => {
    if (!fs.existsSync(dir)) return;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDir(full, kind, variant);
        } else if (entry.isFile() && entry.name.endsWith(`.${kind}`)) {
          const stat = fs.statSync(full);
          outputs.push({
            name: entry.name,
            path: full,
            kind,
            variant,
            sizeBytes: stat.size,
            mtimeMs: stat.mtimeMs,
          });
        }
      }
    } catch {
      // Ignore scan errors
    }
  };

  scanDir(path.join(appModuleDir, 'build', 'outputs', 'apk', 'debug'), 'apk', 'debug');
  scanDir(path.join(appModuleDir, 'build', 'outputs', 'apk', 'release'), 'apk', 'release');
  scanDir(path.join(appModuleDir, 'build', 'outputs', 'bundle', 'release'), 'aab', 'release');

  return outputs.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export function getProjectToolchainInfo(
  workspaceRoot: string,
  appModuleDir?: string,
  globalStorageDir?: string
): ProjectToolchainInfo {
  const envInfo = resolveAndroidEnvironment(workspaceRoot);
  const propsPath = path.join(workspaceRoot, 'gradle', 'wrapper', 'gradle-wrapper.properties');
  let gradleVersion = 'unknown';
  if (fs.existsSync(propsPath)) {
    gradleVersion = parseGradleVersionFromProperties(fs.readFileSync(propsPath, 'utf8')) ?? 'unknown';
  }

  const toml = readTomlVersions(workspaceRoot);
  let agpVersion = toml.agp ?? '';
  let kotlinVersion = toml.kotlin ?? '';

  if (!agpVersion || !kotlinVersion) {
    for (const fname of ['build.gradle.kts', 'build.gradle']) {
      const f = path.join(workspaceRoot, fname);
      if (!fs.existsSync(f)) continue;
      const txt = fs.readFileSync(f, 'utf8');
      if (!agpVersion) {
        const m =
          txt.match(/com\.android\.application["']\s*\)\s*version\s*["']([^"']+)["']/) ??
          txt.match(/com\.android\.tools\.build:gradle:([^"'\s]+)/);
        if (m) agpVersion = m[1];
      }
      if (!kotlinVersion) {
        const m =
          txt.match(/org\.jetbrains\.kotlin\.[a-z.]+["']\s*\)\s*version\s*["']([^"']+)["']/) ??
          txt.match(/kotlin-gradle-plugin:([^"'\s]+)/);
        if (m) kotlinVersion = m[1];
      }
    }
  }

  const appInfo = readAppBuildInfo(appModuleDir);

  return {
    workspaceRoot,
    appModuleDir,
    isKts: appInfo.isKts,
    gradleVersion,
    agpVersion: agpVersion || 'unknown',
    kotlinVersion: kotlinVersion || 'unknown',
    javaVersion: appInfo.javaVersion,
    activeJdkPath: envInfo.jdkPath,
    activeJdkVersion: envInfo.jdkVersion,
    localGradleVersions: listLocalGradleDistributions(),
    localJdks: listLocalJdks(globalStorageDir),
    abiSplits: appInfo.abiSplits,
    signing: readProjectSigningInfo(workspaceRoot),
    outputs: findBuildOutputs(appModuleDir),
  };
}

export function updateGradleVersionInProject(workspaceRoot: string, gradleVersion: string): void {
  const clean = gradleVersion.trim();
  if (!clean) return;
  const propsPath = path.join(workspaceRoot, 'gradle', 'wrapper', 'gradle-wrapper.properties');
  fs.mkdirSync(path.dirname(propsPath), { recursive: true });
  if (!fs.existsSync(propsPath)) {
    fs.writeFileSync(propsPath, buildDefaultWrapperProperties(clean), 'utf8');
    return;
  }
  const content = fs.readFileSync(propsPath, 'utf8');
  const nextUrl = `https\\://services.gradle.org/distributions/gradle-${clean}-bin.zip`;
  const updated = /distributionUrl\s*=/.test(content)
    ? content.replace(/distributionUrl\s*=.*$/m, `distributionUrl=${nextUrl}`)
    : `${content.trimEnd()}\ndistributionUrl=${nextUrl}\n`;
  fs.writeFileSync(propsPath, updated, 'utf8');
}

export function updateAgpVersionInProject(workspaceRoot: string, agpVersion: string): boolean {
  const clean = agpVersion.trim();
  if (!clean) return false;
  let changed = false;

  const tomlPath = path.join(workspaceRoot, 'gradle', 'libs.versions.toml');
  if (fs.existsSync(tomlPath)) {
    const content = fs.readFileSync(tomlPath, 'utf8');
    const updated = content.replace(
      /^(\s*(?:agp|androidGradlePlugin)\s*=\s*["'])([^"']+)(["'])/gm,
      `$1${clean}$3`
    );
    if (updated !== content) {
      fs.writeFileSync(tomlPath, updated, 'utf8');
      changed = true;
    }
  }

  for (const fname of ['build.gradle.kts', 'build.gradle']) {
    const f = path.join(workspaceRoot, fname);
    if (!fs.existsSync(f)) continue;
    const content = fs.readFileSync(f, 'utf8');
    let updated = content.replace(
      /(com\.android\.(?:application|library)["']\s*\)?\s*version\s*["'])([^"']+)(["'])/g,
      `$1${clean}$3`
    );
    updated = updated.replace(
      /(com\.android\.tools\.build:gradle:)([^"'\s]+)/g,
      `$1${clean}`
    );
    if (updated !== content) {
      fs.writeFileSync(f, updated, 'utf8');
      changed = true;
    }
  }
  return changed;
}

export function updateKotlinVersionInProject(workspaceRoot: string, kotlinVersion: string): boolean {
  const clean = kotlinVersion.trim();
  if (!clean) return false;
  let changed = false;

  const tomlPath = path.join(workspaceRoot, 'gradle', 'libs.versions.toml');
  if (fs.existsSync(tomlPath)) {
    const content = fs.readFileSync(tomlPath, 'utf8');
    const updated = content.replace(
      /^(\s*kotlin\s*=\s*["'])([^"']+)(["'])/gm,
      `$1${clean}$3`
    );
    if (updated !== content) {
      fs.writeFileSync(tomlPath, updated, 'utf8');
      changed = true;
    }
  }

  for (const fname of ['build.gradle.kts', 'build.gradle']) {
    const f = path.join(workspaceRoot, fname);
    if (!fs.existsSync(f)) continue;
    const content = fs.readFileSync(f, 'utf8');
    let updated = content.replace(
      /(org\.jetbrains\.kotlin\.[a-z.]+["']\s*\)?\s*version\s*["'])([^"']+)(["'])/g,
      `$1${clean}$3`
    );
    updated = updated.replace(
      /(org\.jetbrains\.kotlin:kotlin-gradle-plugin:)([^"'\s]+)/g,
      `$1${clean}`
    );
    if (updated !== content) {
      fs.writeFileSync(f, updated, 'utf8');
      changed = true;
    }
  }
  return changed;
}

export function updateJavaVersionInProject(appModuleDir: string, javaVersion: string): boolean {
  const clean = javaVersion.trim().replace(/^1\./, '');
  const enumSuffix = clean === '8' ? '1_8' : clean;
  const kts = path.join(appModuleDir, 'build.gradle.kts');
  const groovy = path.join(appModuleDir, 'build.gradle');
  const file = fs.existsSync(kts) ? kts : fs.existsSync(groovy) ? groovy : undefined;
  if (!file) return false;

  const content = fs.readFileSync(file, 'utf8');
  let updated = content
    .replace(
      /(sourceCompatibility\s*=?\s*JavaVersion\.VERSION_)[0-9_]+/g,
      `$1${enumSuffix}`
    )
    .replace(
      /(targetCompatibility\s*=?\s*JavaVersion\.VERSION_)[0-9_]+/g,
      `$1${enumSuffix}`
    )
    .replace(
      /(jvmTarget\s*=?\s*["'])([^"']+)(["'])/g,
      `$1${clean === '8' ? '1.8' : clean}$3`
    )
    .replace(/(JvmTarget\.JVM_)\d+/g, `$1${clean}`);

  if (updated !== content) {
    fs.writeFileSync(file, updated, 'utf8');
    return true;
  }
  return false;
}

export async function installTemurinJdk(
  majorVersion: 17 | 21,
  globalStorageDir: string,
  onProgress?: (msg: string) => void
): Promise<string> {
  const archMap: Record<string, string> = {
    x64: 'x64',
    arm64: 'aarch64',
  };
  const osMap: Record<string, string> = {
    win32: 'windows',
    darwin: 'mac',
    linux: 'linux',
  };
  const arch = archMap[process.arch] ?? 'x64';
  const osName = osMap[process.platform] ?? 'linux';
  const ext = process.platform === 'win32' ? 'zip' : 'tar.gz';

  const apiUrl = `https://api.adoptium.net/v3/assets/latest/${majorVersion}/hotspot?architecture=${arch}&image_type=jdk&os=${osName}&vendor=eclipse`;
  onProgress?.(`Querying Adoptium JDK ${majorVersion} release...`);
  const jsonText = await fetchJsonText(apiUrl);
  const assets = JSON.parse(jsonText) as Array<{
    binary?: { package?: { link?: string; name?: string } };
  }>;
  const downloadUrl = assets?.[0]?.binary?.package?.link;
  if (!downloadUrl) {
    throw new Error(`Could not find Temurin JDK ${majorVersion} package for ${osName}/${arch}.`);
  }

  const jdksRoot = path.join(globalStorageDir, 'jdks');
  const targetDir = path.join(jdksRoot, `temurin-${majorVersion}`);
  fs.mkdirSync(jdksRoot, { recursive: true });
  const archivePath = path.join(jdksRoot, `temurin-${majorVersion}.${ext}`);

  await downloadWithProgress(downloadUrl, archivePath, (pct) => {
    onProgress?.(`Downloading Temurin JDK ${majorVersion}... ${pct}%`);
  });

  onProgress?.(`Extracting Temurin JDK ${majorVersion}...`);
  if (fs.existsSync(targetDir)) {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
  fs.mkdirSync(targetDir, { recursive: true });

  if (ext === 'zip') {
    const psCmd = `Expand-Archive -Path '${archivePath.replace(/'/g, "''")}' -DestinationPath '${targetDir.replace(/'/g, "''")}' -Force`;
    const res = await execTool('powershell', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
      timeoutMs: 120_000,
    });
    if (res.exitCode !== 0) throw new Error(res.stderr || 'Failed to extract JDK zip');
  } else {
    const res = await execTool('tar', ['-xzf', archivePath, '-C', targetDir], { timeoutMs: 120_000 });
    if (res.exitCode !== 0) throw new Error(res.stderr || 'Failed to extract JDK tar.gz');
  }
  fs.rmSync(archivePath, { force: true });

  // Unwrap single top-level jdk-* directory if present
  const entries = fs.readdirSync(targetDir, { withFileTypes: true }).filter((e) => e.isDirectory());
  if (entries.length === 1) {
    const inner = path.join(targetDir, entries[0].name);
    const macHome = path.join(inner, 'Contents', 'Home');
    return fs.existsSync(macHome) ? macHome : inner;
  }
  return targetDir;
}

function fetchJsonText(url: string, redirects = 5): Promise<string> {
  return new Promise((resolve, reject) => {
    https
      .get(
        url,
        { headers: { 'User-Agent': 'shahrzad-compose', Accept: 'application/json' } },
        (res) => {
          if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
            resolve(fetchJsonText(res.headers.location, redirects - 1));
            return;
          }
          if (res.statusCode !== 200) {
            reject(new Error(`HTTP ${res.statusCode} fetching ${url}`));
            return;
          }
          let data = '';
          res.on('data', (c) => (data += c));
          res.on('end', () => resolve(data));
        }
      )
      .on('error', reject);
  });
}

export function configureAbiSplits(appModuleDir: string, cfg: AbiSplitsConfig): boolean {
  const kts = path.join(appModuleDir, 'build.gradle.kts');
  const groovy = path.join(appModuleDir, 'build.gradle');
  const file = fs.existsSync(kts) ? kts : fs.existsSync(groovy) ? groovy : undefined;
  if (!file) return false;

  const isKts = file.endsWith('.kts');
  const content = fs.readFileSync(file, 'utf8');
  const abisList = cfg.abis.map((a) => `"${a}"`).join(', ');

  const block = isKts
    ? `    splits {\n        abi {\n            isEnable = ${cfg.enabled}\n            reset()\n            include(${abisList})\n            isUniversalApk = ${cfg.universalApk}\n        }\n    }`
    : `    splits {\n        abi {\n            enable ${cfg.enabled}\n            reset()\n            include ${abisList}\n            universalApk ${cfg.universalApk}\n        }\n    }`;

  const existingAbiRegex = /^[ \t]*splits\s*\{[\s\S]*?abi\s*\{[\s\S]*?\}\s*\}/m;
  let updated: string;
  if (existingAbiRegex.test(content)) {
    updated = content.replace(existingAbiRegex, block);
  } else {
    const androidClose = findClosingBraceForBlock(content, /\bandroid\s*\{/);
    if (androidClose === -1) return false;
    updated = content.slice(0, androidClose) + `\n${block}\n` + content.slice(androidClose);
  }

  if (updated !== content) {
    fs.writeFileSync(file, updated, 'utf8');
    return true;
  }
  return false;
}

export interface KeystoreGenerateParams {
  keystorePath: string;
  storePassword: string;
  keyAlias: string;
  keyPassword: string;
  validityYears: number;
  cn: string;
  ou?: string;
  o?: string;
  l?: string;
  st?: string;
  c?: string;
}

export async function generateAndroidKeystore(
  jdkPath: string | undefined,
  params: KeystoreGenerateParams
): Promise<void> {
  const keytoolName = process.platform === 'win32' ? 'keytool.exe' : 'keytool';
  const keytool = jdkPath ? path.join(jdkPath, 'bin', keytoolName) : keytoolName;
  fs.mkdirSync(path.dirname(params.keystorePath), { recursive: true });
  if (fs.existsSync(params.keystorePath)) {
    throw new Error(`Keystore already exists at ${params.keystorePath}`);
  }

  const dnameParts = [
    `CN=${params.cn || 'Android Developer'}`,
    params.ou ? `OU=${params.ou}` : '',
    params.o ? `O=${params.o}` : '',
    params.l ? `L=${params.l}` : '',
    params.st ? `ST=${params.st}` : '',
    params.c ? `C=${params.c}` : '',
  ].filter(Boolean);

  const days = Math.max(1, Math.round((params.validityYears || 25) * 365));
  const res = await execTool(
    keytool,
    [
      '-genkeypair',
      '-v',
      '-keystore',
      params.keystorePath,
      '-alias',
      params.keyAlias,
      '-keyalg',
      'RSA',
      '-keysize',
      '2048',
      '-validity',
      String(days),
      '-storepass',
      params.storePassword,
      '-keypass',
      params.keyPassword,
      '-dname',
      dnameParts.join(', '),
    ],
    { timeoutMs: 30_000 }
  );
  if (res.exitCode !== 0) {
    throw new Error(res.stderr || res.stdout || 'keytool failed');
  }
}

export function configureProjectReleaseSigning(
  workspaceRoot: string,
  appModuleDir: string,
  params: {
    keystorePath: string;
    storePassword: string;
    keyAlias: string;
    keyPassword: string;
  }
): boolean {
  const propsPath = path.join(workspaceRoot, 'keystore.properties');
  const relKeystore = path.isAbsolute(params.keystorePath)
    ? path.relative(workspaceRoot, params.keystorePath).replace(/\\/g, '/')
    : params.keystorePath.replace(/\\/g, '/');

  const propsContent = [
    `storeFile=${relKeystore}`,
    `storePassword=${params.storePassword}`,
    `keyAlias=${params.keyAlias}`,
    `keyPassword=${params.keyPassword}`,
    '',
  ].join('\n');
  fs.writeFileSync(propsPath, propsContent, 'utf8');

  const gitignorePath = path.join(workspaceRoot, '.gitignore');
  if (fs.existsSync(gitignorePath)) {
    const gi = fs.readFileSync(gitignorePath, 'utf8');
    if (!gi.split(/\r?\n/).some((l) => l.trim() === 'keystore.properties')) {
      fs.writeFileSync(gitignorePath, `${gi.trimEnd()}\nkeystore.properties\n*.jks\n*.keystore\n`, 'utf8');
    }
  }

  const kts = path.join(appModuleDir, 'build.gradle.kts');
  const groovy = path.join(appModuleDir, 'build.gradle');
  const file = fs.existsSync(kts) ? kts : fs.existsSync(groovy) ? groovy : undefined;
  if (!file) return false;

  const isKts = file.endsWith('.kts');
  let content = fs.readFileSync(file, 'utf8');

  if (!content.includes('keystore.properties')) {
    if (isKts) {
      const importLine = 'import java.util.Properties\n';
      if (!content.includes('java.util.Properties')) {
        content = importLine + content;
      }
      const signingBlock =
        `    signingConfigs {\n` +
        `        create("release") {\n` +
        `            val props = Properties()\n` +
        `            val propsFile = rootProject.file("keystore.properties")\n` +
        `            if (propsFile.exists()) {\n` +
        `                props.load(propsFile.inputStream())\n` +
        `                storeFile = rootProject.file(props.getProperty("storeFile"))\n` +
        `                storePassword = props.getProperty("storePassword")\n` +
        `                keyAlias = props.getProperty("keyAlias")\n` +
        `                keyPassword = props.getProperty("keyPassword")\n` +
        `            }\n` +
        `        }\n` +
        `    }`;
      const buildTypesMatch = content.match(/^[ \t]*buildTypes\s*\{/m);
      if (buildTypesMatch && buildTypesMatch.index !== undefined) {
        content =
          content.slice(0, buildTypesMatch.index) +
          signingBlock +
          '\n' +
          content.slice(buildTypesMatch.index);
      } else {
        const androidClose = findClosingBraceForBlock(content, /\bandroid\s*\{/);
        if (androidClose !== -1) {
          content = content.slice(0, androidClose) + `\n${signingBlock}\n` + content.slice(androidClose);
        }
      }

      if (!content.includes('signingConfigs.getByName("release")')) {
        const relMatch = content.match(/buildTypes\s*\{[\s\S]*?(?:release|getByName\("release"\))\s*\{/);
        if (relMatch && relMatch.index !== undefined) {
          const insertAt = relMatch.index + relMatch[0].length;
          content =
            content.slice(0, insertAt) +
            `\n            signingConfig = signingConfigs.getByName("release")` +
            content.slice(insertAt);
        }
      }
    } else {
      const signingBlock =
        `    signingConfigs {\n` +
        `        release {\n` +
        `            def props = new Properties()\n` +
        `            def propsFile = rootProject.file("keystore.properties")\n` +
        `            if (propsFile.exists()) {\n` +
        `                props.load(propsFile.newDataInputStream())\n` +
        `                storeFile rootProject.file(props.getProperty("storeFile"))\n` +
        `                storePassword props.getProperty("storePassword")\n` +
        `                keyAlias props.getProperty("keyAlias")\n` +
        `                keyPassword props.getProperty("keyPassword")\n` +
        `            }\n` +
        `        }\n` +
        `    }`;
      const buildTypesMatch = content.match(/^[ \t]*buildTypes\s*\{/m);
      if (buildTypesMatch && buildTypesMatch.index !== undefined) {
        content =
          content.slice(0, buildTypesMatch.index) +
          signingBlock +
          '\n' +
          content.slice(buildTypesMatch.index);
      }
      if (!content.includes('signingConfigs.release')) {
        const relMatch = content.match(/buildTypes\s*\{[\s\S]*?release\s*\{/);
        if (relMatch && relMatch.index !== undefined) {
          const insertAt = relMatch.index + relMatch[0].length;
          content =
            content.slice(0, insertAt) +
            `\n            signingConfig signingConfigs.release` +
            content.slice(insertAt);
        }
      }
    }
    fs.writeFileSync(file, content, 'utf8');
  }
  return true;
}

function findClosingBraceForBlock(content: string, headerRegex: RegExp): number {
  const m = headerRegex.exec(content);
  if (!m) return -1;
  let depth = 0;
  for (let i = m.index + m[0].length - 1; i < content.length; i++) {
    if (content[i] === '{') depth++;
    else if (content[i] === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
