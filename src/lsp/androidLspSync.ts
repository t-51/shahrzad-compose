import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { GradleRunner } from '../android/gradleRunner';
import type { AndroidProject } from '../android/projectParser';
import { getExtensionConfig } from '../core/config';
import { resolveAndroidEnvironment } from '../core/environment';
import {
  AndroidLspDump,
  KLS_CLASSPATH_WIN_DATA_FILE,
  buildAndroidLspInitScript,
  buildJetBrainsWorkspaceJson,
  buildKlsClasspathUnixScript,
  buildKlsClasspathWindowsData,
  buildKlsClasspathWindowsScript,
  buildOfflineAndroidLspDump,
  collectAllUniqueJars,
  ensureAndroidBootClasspath,
  ensureGitInfoExclude,
  mergePreservingExistingJars,
  parseKlsClasspathScript,
  parseKlsClasspathWindowsData,
} from './androidWorkspaceModel';

export interface AndroidLspSyncResult {
  workspaceJsonPath: string;
  klsClasspathPath: string;
  jarCount: number;
  hasRJar: boolean;
  changed: boolean;
  mode: 'gradle' | 'offline';
}

function capitalize(str: string): string {
  return str.length === 0 ? str : str[0].toUpperCase() + str.slice(1);
}

function sameStringSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  if (setA.size !== b.length) return false;
  return b.every((item) => setA.has(item));
}

export async function syncAndroidLspWorkspace(
  workspaceRoot: string,
  project: AndroidProject,
  variant: string,
  gradleRunner: GradleRunner,
  options: { runGradle?: boolean; log?: (msg: string) => void } = {}
): Promise<AndroidLspSyncResult> {
  const log = options.log ?? (() => undefined);
  const envInfo = resolveAndroidEnvironment(workspaceRoot);
  const klsFileName = process.platform === 'win32' ? 'kls-classpath.bat' : 'kls-classpath';
  const klsClasspathPath = path.join(workspaceRoot, klsFileName);
  const klsDataPath = path.join(workspaceRoot, KLS_CLASSPATH_WIN_DATA_FILE);
  const workspaceJsonPath = path.join(workspaceRoot, 'workspace.json');

  let existingJars: string[] = [];
  if (process.platform === 'win32' && fs.existsSync(klsDataPath)) {
    try {
      existingJars = parseKlsClasspathWindowsData(fs.readFileSync(klsDataPath, 'utf8'));
    } catch {
      existingJars = [];
    }
  } else if (fs.existsSync(klsClasspathPath)) {
    try {
      existingJars = parseKlsClasspathScript(fs.readFileSync(klsClasspathPath, 'utf8'));
    } catch {
      existingJars = [];
    }
  }

  let dump: AndroidLspDump | undefined;
  let mode: 'gradle' | 'offline' = 'offline';

  if (options.runGradle) {
    const hash = crypto.createHash('sha1').update(workspaceRoot).digest('hex').slice(0, 10);
    const initPath = path.join(os.tmpdir(), `ag-android-lsp-init-${hash}.gradle`);
    const outJsonPath = path.join(os.tmpdir(), `ag-android-lsp-model-${hash}.json`);

    try {
      fs.writeFileSync(initPath, buildAndroidLspInitScript(), 'utf8');
      if (fs.existsSync(outJsonPath)) fs.unlinkSync(outJsonPath);

      const capVariant = capitalize(variant);
      const rTasks = project.modules
        .filter((m) => m.isApplication || m.isLibrary)
        .map((m) => `${m.gradlePath}:process${capVariant}Resources`);

      log(`Syncing Android classpath & R.jar via Gradle (${variant})...`);
      const res = await gradleRunner.runTasks(
        workspaceRoot,
        [
          '--init-script',
          initPath,
          '--no-configuration-cache',
          '--continue',
          ...rTasks,
          'agDumpAndroidLspModel',
          `-PagLspVariant=${variant}`,
          `-PagLspOutputFile=${outJsonPath}`,
        ],
        { revealOutput: false, title: 'Sync Android Classpath' }
      );

      if (!fs.existsSync(outJsonPath)) {
        // Retry agDumpAndroidLspModel alone in case processResources failed
        await gradleRunner.runTasks(
          workspaceRoot,
          [
            '--init-script',
            initPath,
            '--no-configuration-cache',
            'agDumpAndroidLspModel',
            `-PagLspVariant=${variant}`,
            `-PagLspOutputFile=${outJsonPath}`,
          ],
          { revealOutput: false, title: 'Sync Android Classpath (Fallback)' }
        );
      }

      if (fs.existsSync(outJsonPath)) {
        const raw = fs.readFileSync(outJsonPath, 'utf8');
        dump = JSON.parse(raw) as AndroidLspDump;
        mode = 'gradle';
      } else if (!res.success) {
        log('Gradle classpath dump did not emit model file; falling back to offline scan.');
      }
    } catch (err) {
      log(
        `Gradle classpath sync failed (${err instanceof Error ? err.message : String(err)}); falling back to offline scan.`
      );
    } finally {
      try {
        if (fs.existsSync(initPath)) fs.unlinkSync(initPath);
        if (fs.existsSync(outJsonPath)) fs.unlinkSync(outJsonPath);
      } catch {
        // Ignore temp cleanup errors
      }
    }
  }

  if (!dump) {
    dump = buildOfflineAndroidLspDump(project, envInfo.sdkPath, variant);
    mode = 'offline';
  }

  const jvmTarget = getExtensionConfig().kotlinLspJvmTarget || '17';
  dump = ensureAndroidBootClasspath(dump, project, envInfo.sdkPath, variant, jvmTarget);

  if (mode === 'offline' && existingJars.length > 0) {
    dump = mergePreservingExistingJars(dump, existingJars);
  }

  const uniqueJarList = collectAllUniqueJars(dump);
  const changed =
    !fs.existsSync(workspaceJsonPath) ||
    !fs.existsSync(klsClasspathPath) ||
    (process.platform === 'win32' && !fs.existsSync(klsDataPath)) ||
    !sameStringSet(uniqueJarList, existingJars);
  const hasRJar = uniqueJarList.some((j) => path.basename(j) === 'R.jar');

  if (changed || options.runGradle) {
    const workspaceJson = buildJetBrainsWorkspaceJson(dump, envInfo.jdkPath);
    fs.writeFileSync(workspaceJsonPath, JSON.stringify(workspaceJson, null, 2) + '\n', 'utf8');
    ensureGitInfoExclude(workspaceRoot, 'workspace.json');

    if (process.platform === 'win32') {
      fs.writeFileSync(klsDataPath, buildKlsClasspathWindowsData(uniqueJarList), 'utf8');
      fs.writeFileSync(klsClasspathPath, buildKlsClasspathWindowsScript(), 'utf8');
    } else {
      fs.writeFileSync(klsClasspathPath, buildKlsClasspathUnixScript(uniqueJarList), 'utf8');
      fs.chmodSync(klsClasspathPath, 0o755);
    }
    ensureGitInfoExclude(workspaceRoot, 'kls-classpath');
    ensureGitInfoExclude(workspaceRoot, 'kls-classpath.bat');
    ensureGitInfoExclude(workspaceRoot, KLS_CLASSPATH_WIN_DATA_FILE);

    try {
      const markerPath = path.join(workspaceRoot, '.ag-lsp-sync.json');
      fs.writeFileSync(
        markerPath,
        JSON.stringify({ mode, variant, jarCount: uniqueJarList.length, hasRJar, updatedAt: new Date().toISOString() }, null, 2) + '\n',
        'utf8'
      );
      ensureGitInfoExclude(workspaceRoot, '.ag-lsp-sync.json');
    } catch {
      // Ignore marker write errors
    }

    const staleDb = path.join(workspaceRoot, 'kls_database.db');
    if (fs.existsSync(staleDb)) {
      try {
        fs.rmSync(staleDb, { force: true });
      } catch {
        // Ignore locked db cleanup error
      }
    }

    log(
      `Generated workspace.json & ${klsFileName} (${mode} mode): ${dump.modules.length} module(s), ${uniqueJarList.length} JARs/libraries, R.jar=${hasRJar}`
    );
  }

  return {
    workspaceJsonPath,
    klsClasspathPath,
    jarCount: uniqueJarList.length,
    hasRJar,
    changed,
    mode,
  };
}
