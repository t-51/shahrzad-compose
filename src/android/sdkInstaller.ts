import * as fs from 'fs';
import * as https from 'https';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { resolveAndroidEnvironment, setManagedStoragePath } from '../core/environment';
import { getTemurinJdk21DownloadInfo, isJdkIncompatibleWithKls, parseJavaReleaseVersion } from '../core/jdkSelector';
import { execTool, spawnTool } from '../core/processRunner';
import { getCmdlineToolsDownloadInfo, getDefaultSdkPackages } from './sdkInstallerHelpers';
import { writeLocalPropertiesSdkDir } from './sdkSelector';

export async function downloadWithProgress(
  url: string,
  destPath: string,
  onProgress?: (pct: number) => void,
  redirects = 8
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    https
      .get(
        url,
        {
          headers: { 'User-Agent': 'vscodium-android-studio' },
          timeout: 60_000,
        },
        (res) => {
          if (
            res.statusCode &&
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location &&
            redirects > 0
          ) {
            res.resume();
            const nextUrl = new URL(res.headers.location, url).toString();
            resolve(downloadWithProgress(nextUrl, destPath, onProgress, redirects - 1));
            return;
          }
          if (res.statusCode !== 200) {
            res.resume();
            reject(new Error(`HTTP ${res.statusCode} while downloading ${url}`));
            return;
          }

          const total = Number(res.headers['content-length'] || 0);
          let received = 0;
          let lastPct = -1;
          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          const out = fs.createWriteStream(destPath);

          res.on('data', (chunk: Buffer) => {
            received += chunk.length;
            if (total > 0 && onProgress) {
              const pct = Math.min(100, Math.floor((received / total) * 100));
              if (pct !== lastPct) {
                lastPct = pct;
                onProgress(pct);
              }
            }
          });
          res.on('error', (err) => {
            out.destroy();
            reject(err);
          });
          out.on('error', reject);
          out.on('finish', () => {
            out.close();
            resolve();
          });
          res.pipe(out);
        }
      )
      .on('error', reject)
      .on('timeout', function (this: { destroy: (err?: Error) => void }) {
        this.destroy(new Error(`Download timed out for ${url}`));
      });
  });
}

export async function extractArchive(archivePath: string, destDir: string): Promise<void> {
  fs.mkdirSync(destDir, { recursive: true });
  if (archivePath.toLowerCase().endsWith('.tar.gz') || archivePath.toLowerCase().endsWith('.tgz')) {
    const res = await execTool('tar', ['-xzf', archivePath, '-C', destDir], { timeoutMs: 300_000 });
    if (res.exitCode !== 0) {
      throw new Error(res.stderr || res.stdout || 'Failed to extract .tar.gz archive');
    }
    return;
  }

  if (process.platform === 'win32') {
    const psZip = archivePath.replace(/'/g, "''");
    const psDest = destDir.replace(/'/g, "''");
    const psScript = [
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      `$zip = [System.IO.Compression.ZipFile]::OpenRead('${psZip}')`,
      'try {',
      '  foreach ($entry in $zip.Entries) {',
      `    $dest = Join-Path '${psDest}' $entry.FullName`,
      "    if ($entry.FullName.EndsWith('/') -or $entry.FullName.EndsWith('\\')) {",
      '      [System.IO.Directory]::CreateDirectory($dest) | Out-Null',
      '    } else {',
      '      [System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($dest)) | Out-Null',
      '      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $true)',
      '    }',
      '  }',
      '} finally {',
      '  $zip.Dispose()',
      '}',
    ].join('; ');
    const res = await execTool(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      { timeoutMs: 300_000 }
    );
    if (res.exitCode !== 0) {
      throw new Error(res.stderr || res.stdout || 'Failed to extract zip archive');
    }
    return;
  }

  const res = await execTool('unzip', ['-q', '-o', archivePath, '-d', destDir], { timeoutMs: 300_000 });
  if (res.exitCode !== 0) {
    throw new Error(res.stderr || res.stdout || 'Failed to extract zip archive');
  }
}

function findJdkHomeInside(dir: string, depth = 0): string | undefined {
  if (depth > 3 || !fs.existsSync(dir)) return undefined;
  const ext = process.platform === 'win32' ? '.exe' : '';
  if (fs.existsSync(path.join(dir, 'bin', `javac${ext}`))) {
    return dir;
  }
  const macHome = path.join(dir, 'Contents', 'Home');
  if (fs.existsSync(path.join(macHome, 'bin', `javac${ext}`))) {
    return macHome;
  }
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const found = findJdkHomeInside(path.join(dir, entry.name), depth + 1);
      if (found) return found;
    }
  } catch {
    // Ignore unreadable dirs
  }
  return undefined;
}

export async function installManagedJdk21(
  globalStorageDir: string,
  onLog: (msg: string) => void = () => undefined
): Promise<string> {
  const jdkRoot = path.join(globalStorageDir, 'jdk-21');
  fs.mkdirSync(jdkRoot, { recursive: true });

  const existingHome = findJdkHomeInside(jdkRoot);
  if (existingHome) {
    let compatible = true;
    const relPath = path.join(existingHome, 'release');
    if (fs.existsSync(relPath)) {
      try {
        const rel = parseJavaReleaseVersion(fs.readFileSync(relPath, 'utf8'));
        compatible = !isJdkIncompatibleWithKls(rel?.raw, rel?.major);
      } catch {
        // Assume compatible if javac exists
      }
    }
    if (compatible) {
      setManagedStoragePath(globalStorageDir);
      onLog(`Compatible JDK 21 already installed at: ${existingHome}\n`);
      return existingHome;
    }
  }

  const { url, archiveExt } = getTemurinJdk21DownloadInfo();
  const extractTarget = path.join(jdkRoot, `install-${Date.now()}`);
  fs.mkdirSync(extractTarget, { recursive: true });

  const archivePath = path.join(os.tmpdir(), `ag-temurin-jdk21-${Date.now()}.${archiveExt}`);
  onLog(`Downloading Eclipse Temurin JDK 21...\n`);
  let lastLoggedBucket = -1;
  try {
    await downloadWithProgress(url, archivePath, (pct) => {
      const bucket = Math.floor(pct / 20) * 20;
      if (bucket > lastLoggedBucket) {
        lastLoggedBucket = bucket;
        onLog(`  Download progress: ${pct}%\n`);
      }
    });
    onLog('Extracting JDK 21 archive...\n');
    await extractArchive(archivePath, extractTarget);
  } finally {
    fs.rmSync(archivePath, { force: true });
  }

  const jdkHome = findJdkHomeInside(extractTarget);
  if (!jdkHome) {
    throw new Error(`JDK 21 extracted into ${extractTarget}, but bin/javac was not found.`);
  }

  if (process.platform !== 'win32') {
    const binDir = path.join(jdkHome, 'bin');
    try {
      for (const f of fs.readdirSync(binDir)) {
        fs.chmodSync(path.join(binDir, f), 0o755);
      }
    } catch {
      // Ignore chmod issues
    }
  }

  setManagedStoragePath(globalStorageDir);
  onLog(`JDK 21 installed at: ${jdkHome}\n`);
  return jdkHome;
}

function moveDirSafe(srcDir: string, destDir: string): void {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  try {
    fs.renameSync(srcDir, destDir);
  } catch {
    fs.cpSync(srcDir, destDir, { recursive: true });
    fs.rmSync(srcDir, { recursive: true, force: true });
  }
}

async function runSdkManagerStep(
  sdkmanagerBin: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  autoAcceptLicenses: boolean,
  onLog: (msg: string) => void
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawnTool(sdkmanagerBin, args, { env });
    let licenseTimer: NodeJS.Timeout | undefined;
    if (autoAcceptLicenses) {
      const yesInput = process.platform === 'win32' ? 'y\r\n' : 'y\n';
      licenseTimer = setInterval(() => {
        try {
          child.stdin?.write(yesInput);
        } catch {
          // Ignore closed stdin
        }
      }, 350);
    }

    child.stdout?.on('data', (d: Buffer) => onLog(d.toString('utf8')));
    child.stderr?.on('data', (d: Buffer) => onLog(d.toString('utf8')));
    child.on('error', (err) => {
      if (licenseTimer) clearInterval(licenseTimer);
      reject(err);
    });
    child.on('close', (code) => {
      if (licenseTimer) clearInterval(licenseTimer);
      if (code === 0) resolve();
      else reject(new Error(`sdkmanager exited with code ${code}`));
    });
  });
}

export async function installAndroidSdkFromScratch(options: {
  targetDir: string;
  apiLevel: number;
  includeEmulator?: boolean;
  workspaceRoot?: string;
  onLog: (msg: string) => void;
}): Promise<string> {
  const { targetDir, apiLevel, includeEmulator = false, workspaceRoot, onLog } = options;
  const envInfo = resolveAndroidEnvironment(workspaceRoot);
  if (!envInfo.jdkPath) {
    throw new Error(
      'No compatible JDK detected. Click "Install JDK 21 (Temurin)" first, or select an existing JDK folder.'
    );
  }

  const { url, fileName } = getCmdlineToolsDownloadInfo();
  const tmpZip = path.join(os.tmpdir(), `ag-${Date.now()}-${fileName}`);
  const tmpExtract = path.join(os.tmpdir(), `ag-sdk-extract-${Date.now()}`);

  onLog(`Downloading Android Command-line Tools (${fileName})...\n`);
  let lastBucket = -1;
  try {
    await downloadWithProgress(url, tmpZip, (pct) => {
      const bucket = Math.floor(pct / 20) * 20;
      if (bucket > lastBucket) {
        lastBucket = bucket;
        onLog(`  Download progress: ${pct}%\n`);
      }
    });

    onLog(`Extracting Command-line Tools into ${targetDir}...\n`);
    await extractArchive(tmpZip, tmpExtract);

    const extractedCmdline = path.join(tmpExtract, 'cmdline-tools');
    if (!fs.existsSync(extractedCmdline)) {
      throw new Error('Unexpected Android Command-line Tools archive layout (missing cmdline-tools folder).');
    }

    const latestDir = path.join(targetDir, 'cmdline-tools', 'latest');
    moveDirSafe(extractedCmdline, latestDir);
  } finally {
    fs.rmSync(tmpZip, { force: true });
    fs.rmSync(tmpExtract, { recursive: true, force: true });
  }

  const binDir = path.join(targetDir, 'cmdline-tools', 'latest', 'bin');
  if (process.platform !== 'win32' && fs.existsSync(binDir)) {
    for (const f of fs.readdirSync(binDir)) {
      fs.chmodSync(path.join(binDir, f), 0o755);
    }
  }

  const sdkmanagerBin = path.join(
    binDir,
    process.platform === 'win32' ? 'sdkmanager.bat' : 'sdkmanager'
  );
  if (!fs.existsSync(sdkmanagerBin)) {
    throw new Error(`sdkmanager not found at ${sdkmanagerBin}`);
  }

  const sdkEnv: NodeJS.ProcessEnv = {
    ...envInfo.env,
    ANDROID_HOME: targetDir,
    ANDROID_SDK_ROOT: targetDir,
  };

  onLog('Accepting Android SDK licenses...\n');
  await runSdkManagerStep(
    sdkmanagerBin,
    [`--sdk_root=${targetDir}`, '--licenses'],
    sdkEnv,
    true,
    onLog
  );

  const packages = getDefaultSdkPackages(apiLevel, includeEmulator);
  onLog(`Installing SDK packages: ${packages.join(', ')}...\n`);
  await runSdkManagerStep(
    sdkmanagerBin,
    [`--sdk_root=${targetDir}`, ...packages],
    sdkEnv,
    true,
    onLog
  );

  await vscode.workspace
    .getConfiguration('androidStudio')
    .update('sdkPath', targetDir, vscode.ConfigurationTarget.Global);
  if (workspaceRoot && fs.existsSync(workspaceRoot)) {
    writeLocalPropertiesSdkDir(workspaceRoot, targetDir);
  }

  onLog(`\nAndroid SDK installed successfully at ${targetDir}!\n`);
  return targetDir;
}

