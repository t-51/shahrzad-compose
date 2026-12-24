import * as fs from 'fs';
import * as https from 'https';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  ExecutableOptions,
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
} from 'vscode-languageclient/node';
import type { GradleRunner } from '../android/gradleRunner';
import { getExtensionConfig } from '../core/config';
import { resolveAndroidEnvironment } from '../core/environment';
import { isJdkIncompatibleWithKls } from '../core/jdkSelector';
import { execTool } from '../core/processRunner';
import { AndroidStudioState } from '../core/state';
import { buildWindowsCmdInvocation, isWindowsBatchFile } from '../core/windowsShell';
import { formatKotlinDocument } from '../providers/kotlinFormatter';
import { syncAndroidLspWorkspace } from './androidLspSync';
import { KLS_CLASSPATH_WIN_DATA_FILE } from './androidWorkspaceModel';

interface ResolvedLspServer {
  kind: 'jetbrains-lsp' | 'kls' | 'custom';
  command: string;
  args: string[];
  label: string;
  isJetBrains?: boolean;
}

function isJetBrainsLspExecutable(filePath: string): boolean {
  const base = path.basename(filePath).toLowerCase();
  return (
    base.includes('kotlin-lsp') ||
    base.includes('kotlin-server') ||
    base.includes('intellij-server') ||
    base.includes('lsp-router')
  );
}

const EXTERNAL_KOTLIN_LSP_EXTENSIONS = [
  'jetbrains.kotlin-server',
  'jetbrains.kotlin',
  'fwcd.kotlin',
];

export class KotlinLspManager {
  private client: LanguageClient | undefined;
  private activeKind: 'jetbrains-lsp' | 'kls' | 'external' | 'custom' | undefined;
  private readonly outputChannel: vscode.OutputChannel;
  private syncInFlight = false;
  private autoInstallPrompted = false;
  private autoGradleSyncedRoots = new Set<string>();
  private readonly syntaxDiagnostics: vscode.DiagnosticCollection;
  private syntaxListeners: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly state: AndroidStudioState,
    private readonly gradleRunner: GradleRunner
  ) {
    this.outputChannel = vscode.window.createOutputChannel('Android Kotlin LSP');
    this.syntaxDiagnostics = vscode.languages.createDiagnosticCollection('android-kotlin-syntax');
  }

  async start(): Promise<void> {
    const cfg = getExtensionConfig();
    if (cfg.kotlinLspMode === 'disabled') {
      this.activeKind = undefined;
      this.state.setLspStatus({ state: 'idle', label: 'Kotlin LSP: Disabled' });
      return;
    }

    const klsFileName = process.platform === 'win32' ? 'kls-classpath.bat' : 'kls-classpath';
    const syncMarkerPath = this.state.workspaceRoot
      ? path.join(this.state.workspaceRoot, '.ag-lsp-sync.json')
      : undefined;
    let hasGradleSync = false;
    if (syncMarkerPath && fs.existsSync(syncMarkerPath)) {
      try {
        const marker = JSON.parse(fs.readFileSync(syncMarkerPath, 'utf8')) as { mode?: string };
        hasGradleSync = marker.mode === 'gradle';
      } catch {
        hasGradleSync = false;
      }
    }

    if (
      cfg.kotlinLspAutoSyncAndroidWorkspace &&
      this.state.workspaceRoot &&
      this.state.project &&
      (!fs.existsSync(path.join(this.state.workspaceRoot, 'workspace.json')) ||
        !fs.existsSync(path.join(this.state.workspaceRoot, klsFileName)) ||
        (process.platform === 'win32' &&
          !fs.existsSync(path.join(this.state.workspaceRoot, KLS_CLASSPATH_WIN_DATA_FILE))))
    ) {
      try {
        await syncAndroidLspWorkspace(
          this.state.workspaceRoot,
          this.state.project,
          this.state.selectedVariant || 'debug',
          this.gradleRunner,
          { runGradle: false, log: (m) => this.outputChannel.appendLine(m) }
        );
        this.state.notifyClasspathSynced();
      } catch {
        // Non-fatal offline workspace.json prep
      }
    }

    if (cfg.kotlinLspMode === 'auto') {
      const externalExt = EXTERNAL_KOTLIN_LSP_EXTENSIONS.find((id) =>
        vscode.extensions.getExtension(id)
      );
      if (externalExt) {
        this.activeKind = 'external';
        this.state.setLspStatus({
          state: 'external',
          label: 'Kotlin LSP: External',
          detail: `Managed by ${externalExt}`,
        });
        if (externalExt === 'fwcd.kotlin') {
          void vscode.window
            .showWarningMessage(
              'External extension "fwcd.kotlin" is active and often causes "Unresolved reference" errors on Android/Compose projects. Switch to JetBrains Kotlin LSP?',
              'Switch to JetBrains LSP',
              'Sync Classpath'
            )
            .then(async (choice) => {
              if (choice === 'Switch to JetBrains LSP') {
                await vscode.workspace
                  .getConfiguration('androidStudio')
                  .update('kotlinLsp.mode', 'jetbrains-lsp', vscode.ConfigurationTarget.Global);
                await this.restart();
              } else if (choice === 'Sync Classpath') {
                await this.syncAndroidWorkspace(true);
              }
            });
        }
        return;
      }
    }

    const resolved = this.resolveServerBinary();
    if (!resolved) {
      this.activeKind = undefined;
      this.state.setLspStatus({
        state: 'missing',
        label: 'Kotlin LSP: Not Installed',
        detail: 'Click to install JetBrains Kotlin LSP (recommended for Android) or sync classpath',
      });
      if (!this.autoInstallPrompted && this.state.project) {
        this.autoInstallPrompted = true;
        void vscode.window
          .showInformationMessage(
            'Kotlin Language Server is not installed. Install JetBrains Kotlin LSP to resolve AndroidX/Compose symbols without "Unresolved reference" errors.',
            'Install JetBrains Kotlin LSP',
            'LSP Menu'
          )
          .then((choice) => {
            if (choice === 'Install JetBrains Kotlin LSP') {
              void this.installJetBrainsLspDirect();
            } else if (choice === 'LSP Menu') {
              void this.showLspMenu();
            }
          });
      }
      return;
    }

    this.activeKind = resolved.kind;
    if (resolved.kind === 'kls' && this.state.project) {
      this.outputChannel.appendLine(
        '[Hint] fwcd/kotlin-language-server receives Android JARs via kls-classpath when you run "Sync Android Classpath". ' +
          'For full K2/Compose analysis, JetBrains Kotlin LSP is recommended.'
      );
    }

    await this.launchClient(resolved);

    // If workspace.json was only created offline, schedule one full Gradle classpath sync
    // so AndroidX (e.g. androidx.activity), Compose, and R.jar are resolved accurately.
    if (
      cfg.kotlinLspAutoSyncAndroidWorkspace &&
      this.state.workspaceRoot &&
      this.state.project &&
      !hasGradleSync &&
      !this.autoGradleSyncedRoots.has(this.state.workspaceRoot)
    ) {
      this.autoGradleSyncedRoots.add(this.state.workspaceRoot);
      void this.syncOnDependencyChange();
    }
  }

  async syncAndroidWorkspace(runGradle = true): Promise<void> {
    if (!this.state.workspaceRoot || !this.state.project) {
      vscode.window.showWarningMessage('Open an Android Gradle project first.');
      return;
    }

    const wasRunning = Boolean(this.client);
    if (wasRunning) {
      await this.stop();
    }

    const result = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: runGradle
          ? 'Syncing Android Classpath & R.jar for Kotlin LSP...'
          : 'Refreshing offline Android workspace.json...',
        cancellable: false,
      },
      async () =>
        syncAndroidLspWorkspace(
          this.state.workspaceRoot!,
          this.state.project!,
          this.state.selectedVariant || 'debug',
          this.gradleRunner,
          { runGradle, log: (m) => this.outputChannel.appendLine(m) }
        )
    );

    const storageDb = path.join(this.context.globalStorageUri.fsPath, 'kls_database.db');
    if (fs.existsSync(storageDb)) {
      try {
        fs.rmSync(storageDb, { force: true });
      } catch {
        // Ignore cleanup failure
      }
    }

    this.state.notifyClasspathSynced();

    if (wasRunning) {
      await this.start();
    }

    if (this.activeKind === 'external') {
      const choice = await vscode.window.showInformationMessage(
        `Synced workspace.json (${result.jarCount} JARs, R.jar=${result.hasRJar ? 'yes' : 'no'}). Reload window if external Kotlin LSP hasn't picked it up.`,
        'Reload Window'
      );
      if (choice === 'Reload Window') {
        await vscode.commands.executeCommand('workbench.action.reloadWindow');
      }
    } else if (!this.activeKind) {
      const choice = await vscode.window.showInformationMessage(
        `Synced workspace.json (${result.jarCount} JARs, R.jar=${result.hasRJar ? 'yes' : 'no'}). Install JetBrains Kotlin LSP for full Compose/AndroidX diagnostics.`,
        'Install Kotlin LSP'
      );
      if (choice === 'Install Kotlin LSP') {
        await this.promptAndInstall();
      }
    } else {
      vscode.window.showInformationMessage(
        `Android Classpath synced (${result.jarCount} JARs, R.jar=${result.hasRJar ? 'ready' : 'build app to generate'}).`
      );
    }
  }

  async refreshAfterBuild(): Promise<void> {
    if (!this.state.workspaceRoot || !this.state.project) return;
    try {
      const result = await syncAndroidLspWorkspace(
        this.state.workspaceRoot,
        this.state.project,
        this.state.selectedVariant || 'debug',
        this.gradleRunner,
        { runGradle: false, log: (m) => this.outputChannel.appendLine(m) }
      );
      this.state.notifyClasspathSynced();
      if (result.changed && this.client) {
        await this.stop();
        const storageDb = path.join(this.context.globalStorageUri.fsPath, 'kls_database.db');
        const wsDb = path.join(this.state.workspaceRoot, 'kls_database.db');
        for (const db of [storageDb, wsDb]) {
          if (fs.existsSync(db)) {
            try {
              fs.rmSync(db, { force: true });
            } catch {
              // Ignore cleanup failure
            }
          }
        }
        await this.start();
      }
    } catch {
      // Non-fatal post-build refresh
    }
  }

  async syncOnDependencyChange(): Promise<void> {
    if (!this.state.workspaceRoot || !this.state.project || this.syncInFlight) return;
    this.syncInFlight = true;
    try {
      const wasRunning = Boolean(this.client);
      if (wasRunning) {
        await this.stop();
      }

      const result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'New Gradle dependencies detected — syncing Kotlin LSP classpath...',
          cancellable: false,
        },
        async () =>
          syncAndroidLspWorkspace(
            this.state.workspaceRoot!,
            this.state.project!,
            this.state.selectedVariant || 'debug',
            this.gradleRunner,
            { runGradle: true, log: (m) => this.outputChannel.appendLine(m) }
          )
      );

      const storageDb = path.join(this.context.globalStorageUri.fsPath, 'kls_database.db');
      if (fs.existsSync(storageDb)) {
        try {
          fs.rmSync(storageDb, { force: true });
        } catch {
          // Ignore cleanup failure
        }
      }

      this.state.notifyClasspathSynced();
      this.outputChannel.appendLine(
        `[AutoSync] Classpath updated (${result.jarCount} JARs, R.jar=${result.hasRJar})`
      );

      if (wasRunning) {
        await this.start();
      }
    } catch (err) {
      this.outputChannel.appendLine(
        `[AutoSync] Dependency sync failed: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      this.syncInFlight = false;
    }
  }

  async showLspMenu(): Promise<void> {
    const items: Array<vscode.QuickPickItem & { actionId: string }> = [
      {
        actionId: 'syncGradle',
        label: '$(sync) Sync Android Classpath & R.jar (Fix androidx / R)',
        description: 'Resolves AAR libraries (Compose, Material3, Navigation) & generates workspace.json',
      },
      {
        actionId: 'restart',
        label: '$(refresh) Restart Kotlin Language Server',
        description: this.state.lspStatus.label,
      },
      {
        actionId: 'install',
        label: '$(cloud-download) Install / Switch Kotlin Language Server...',
        description: 'Recommended: JetBrains official kotlin-lsp for Android & Compose',
      },
      {
        actionId: 'diagnose',
        label: '$(bug) Diagnose Kotlin LSP & Classpath',
        description: 'Check active LSP, JDK, Android SDK, and workspace.json JARs',
      },
      {
        actionId: 'output',
        label: '$(output) Show Kotlin LSP Output',
      },
    ];

    const picked = await vscode.window.showQuickPick(items, {
      title: 'Kotlin Language Server (Android)',
      placeHolder: this.state.lspStatus.detail || this.state.lspStatus.label,
    });
    if (!picked) return;

    switch (picked.actionId) {
      case 'syncGradle':
        await this.syncAndroidWorkspace(true);
        break;
      case 'restart':
        await this.restart();
        break;
      case 'install':
        await this.promptAndInstall();
        break;
      case 'diagnose':
        await this.diagnoseLspAndClasspath();
        break;
      case 'output':
        this.outputChannel.show(true);
        break;
    }
  }

  async diagnoseLspAndClasspath(): Promise<void> {
    const cfg = getExtensionConfig();
    const envInfo = resolveAndroidEnvironment(this.state.workspaceRoot);
    const root = this.state.workspaceRoot;
    const wsJsonPath = root ? path.join(root, 'workspace.json') : undefined;
    const markerPath = root ? path.join(root, '.ag-lsp-sync.json') : undefined;

    let jarCount = 0;
    let hasAndroidJar = false;
    let hasKotlinStdlib = false;
    let hasActivity = false;
    let hasRJar = false;
    let syncMode = 'none';

    if (markerPath && fs.existsSync(markerPath)) {
      try {
        const m = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as { mode?: string };
        syncMode = m.mode ?? 'unknown';
      } catch {
        syncMode = 'invalid';
      }
    }

    if (wsJsonPath && fs.existsSync(wsJsonPath)) {
      try {
        const ws = JSON.parse(fs.readFileSync(wsJsonPath, 'utf8')) as {
          libraries?: Array<{ roots?: Array<{ path?: string }> }>;
        };
        const paths = (ws.libraries ?? []).flatMap((l) => (l.roots ?? []).map((r) => r.path ?? ''));
        jarCount = paths.length;
        hasAndroidJar = paths.some((p) => path.basename(p).toLowerCase() === 'android.jar');
        hasKotlinStdlib = paths.some((p) => /kotlin-stdlib/i.test(p));
        hasActivity = paths.some((p) => /androidx\.activity|activity-/i.test(p));
        hasRJar = paths.some((p) => path.basename(p) === 'R.jar');
      } catch {
        // Ignore parse error
      }
    }

    const installedExternals = EXTERNAL_KOTLIN_LSP_EXTENSIONS.filter((id) =>
      vscode.extensions.getExtension(id)
    );

    const lines = [
      '=== Kotlin LSP & Android Classpath Diagnostics ===',
      `Mode setting: ${cfg.kotlinLspMode}`,
      `Active LSP kind: ${this.activeKind ?? 'none'} (${this.state.lspStatus.label})`,
      `External Kotlin extensions: ${installedExternals.length > 0 ? installedExternals.join(', ') : 'none'}`,
      `JDK: ${envInfo.jdkPath ?? 'NOT FOUND'} (${envInfo.jdkVersion ?? '?'})`,
      `Android SDK: ${envInfo.sdkPath ?? 'NOT FOUND'}`,
      `Sync mode: ${syncMode}, workspace.json libraries: ${jarCount}`,
      `Key JARs: android.jar=${hasAndroidJar}, kotlin-stdlib=${hasKotlinStdlib}, androidx.activity=${hasActivity}, R.jar=${hasRJar}`,
      '==================================================',
    ];
    for (const line of lines) this.outputChannel.appendLine(line);
    this.outputChannel.show(true);

    const summary = `LSP: ${this.activeKind ?? 'none'} | Sync: ${syncMode} | JARs: ${jarCount} | activity=${hasActivity ? 'yes' : 'NO'} | android.jar=${hasAndroidJar ? 'yes' : 'NO'}`;
    const action = !this.activeKind || this.activeKind === 'kls'
      ? 'Install JetBrains LSP'
      : 'Sync Classpath (Gradle)';
    const picked = await vscode.window.showInformationMessage(summary, action);
    if (picked === 'Install JetBrains LSP') {
      await this.installJetBrainsLspDirect();
    } else if (picked === 'Sync Classpath (Gradle)') {
      await this.syncAndroidWorkspace(true);
    }
  }

  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  async stop(): Promise<void> {
    for (const d of this.syntaxListeners) d.dispose();
    this.syntaxListeners = [];
    this.syntaxDiagnostics.clear();
    if (this.client) {
      try {
        await this.client.stop();
      } catch {
        // Ignore stop errors
      }
      this.client = undefined;
    }
  }

  dispose(): void {
    void this.stop();
    this.syntaxDiagnostics.dispose();
    this.outputChannel.dispose();
  }

  private setupFastSyntaxDiagnostics(): void {
    for (const d of this.syntaxListeners) d.dispose();
    this.syntaxListeners = [];

    let timer: NodeJS.Timeout | undefined;
    const validateDoc = (doc: vscode.TextDocument) => {
      if (doc.languageId !== 'kotlin' && !doc.fileName.endsWith('.kt')) return;
      const diags = checkKotlinFastSyntax(doc);
      this.syntaxDiagnostics.set(doc.uri, diags);
    };

    for (const doc of vscode.workspace.textDocuments) {
      validateDoc(doc);
    }

    this.syntaxListeners.push(
      vscode.workspace.onDidOpenTextDocument(validateDoc),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document.languageId !== 'kotlin' && !e.document.fileName.endsWith('.kt')) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => validateDoc(e.document), 250);
      }),
      vscode.workspace.onDidCloseTextDocument((doc) => {
        this.syntaxDiagnostics.delete(doc.uri);
      })
    );
  }

  private findExecutablesOnPath(exeNames: string[]): string[] {
    const env = resolveAndroidEnvironment(this.state.workspaceRoot).env;
    const pathKey = Object.keys(env).find((k) => /^path$/i.test(k));
    const rawPath = (pathKey ? env[pathKey] : '') || '';
    const sep = process.platform === 'win32' ? ';' : ':';
    const results: string[] = [];
    for (const dir of rawPath.split(sep).filter(Boolean)) {
      for (const name of exeNames) {
        results.push(path.join(dir, name));
      }
    }
    return results;
  }

  private resolveServerBinary(): ResolvedLspServer | undefined {
    const cfg = getExtensionConfig();

    // 1. Custom path
    if (cfg.kotlinLspCustomPath && fs.existsSync(cfg.kotlinLspCustomPath)) {
      const isJetBrains = isJetBrainsLspExecutable(cfg.kotlinLspCustomPath);
      return {
        kind: 'custom',
        command: cfg.kotlinLspCustomPath,
        args: isJetBrains ? ['--stdio'] : [],
        label: path.basename(cfg.kotlinLspCustomPath),
        isJetBrains,
      };
    }

    // 2. System / Homebrew / PATH paths for JetBrains kotlin-lsp
    if (cfg.kotlinLspMode === 'auto' || cfg.kotlinLspMode === 'jetbrains-lsp') {
      const jbPathNames =
        process.platform === 'win32'
          ? ['kotlin-lsp.bat', 'kotlin-lsp.cmd', 'kotlin-lsp.exe', 'kotlin-server.bat', 'kotlin-server.cmd', 'kotlin-server.exe']
          : ['kotlin-lsp', 'kotlin-server'];
      const jbCandidates = [
        ...(process.platform === 'win32'
          ? []
          : ['/opt/homebrew/bin/kotlin-lsp', '/usr/local/bin/kotlin-lsp']),
        ...this.findManagedJetBrainsLsp(),
        ...this.findExecutablesOnPath(jbPathNames),
      ];
      for (const candidate of jbCandidates) {
        if (candidate && fs.existsSync(candidate)) {
          return {
            kind: 'jetbrains-lsp',
            command: candidate,
            args: ['--stdio'],
            label: 'JetBrains Kotlin LSP',
          };
        }
      }
    }

    // 3. Managed or PATH fwcd kotlin-language-server
    if (cfg.kotlinLspMode === 'auto' || cfg.kotlinLspMode === 'kls') {
      const klsPathNames =
        process.platform === 'win32'
          ? ['kotlin-language-server.bat', 'kotlin-language-server.cmd']
          : ['kotlin-language-server'];
      const klsCandidates = [
        ...this.findManagedKls(),
        ...(process.platform === 'win32'
          ? []
          : ['/opt/homebrew/bin/kotlin-language-server', '/usr/local/bin/kotlin-language-server']),
        ...this.findExecutablesOnPath(klsPathNames),
      ];
      for (const candidate of klsCandidates) {
        if (candidate && fs.existsSync(candidate)) {
          return {
            kind: 'kls',
            command: candidate,
            args: [],
            label: 'Kotlin Language Server',
          };
        }
      }
    }

    return undefined;
  }

  private getLspStorageRoots(): string[] {
    const roots = [this.context.globalStorageUri.fsPath];
    const parent = path.dirname(this.context.globalStorageUri.fsPath);
    try {
      for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.toLowerCase().endsWith('.android-studio-kotlin-vscode')) {
          const full = path.join(parent, entry.name);
          if (!roots.includes(full)) roots.push(full);
        }
      }
    } catch {
      // Ignore
    }
    return roots;
  }

  private findManagedJetBrainsLsp(): string[] {
    const results: string[] = [];
    const exeNames =
      process.platform === 'win32'
        ? [
            'intellij-server.exe',
            'kotlin-lsp.exe',
            'kotlin-server.exe',
            'kotlin-lsp.bat',
            'kotlin-lsp.cmd',
            'kotlin-server.bat',
            'kotlin-server.cmd',
          ]
        : ['intellij-server', 'kotlin-lsp.sh', 'kotlin-lsp', 'kotlin-server.sh', 'kotlin-server'];
    const pushCandidates = (dir: string) => {
      for (const exe of exeNames) {
        results.push(path.join(dir, exe));
        results.push(path.join(dir, 'bin', exe));
      }
    };
    for (const root of this.getLspStorageRoots()) {
      const base = path.join(root, 'kotlin-lsp', 'jetbrains');
      if (!fs.existsSync(base)) continue;
      pushCandidates(base);
      try {
        for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
          if (entry.isDirectory()) {
            pushCandidates(path.join(base, entry.name));
          }
        }
      } catch {
        // Ignore
      }
    }
    return results;
  }

  private findManagedKls(): string[] {
    const exe = process.platform === 'win32' ? 'kotlin-language-server.bat' : 'kotlin-language-server';
    const results: string[] = [];
    for (const root of this.getLspStorageRoots()) {
      const base = path.join(root, 'kotlin-lsp', 'kls');
      results.push(path.join(base, 'server', 'bin', exe), path.join(base, 'bin', exe));
    }
    return results;
  }

  private async launchClient(server: ResolvedLspServer): Promise<void> {
    const envInfo = resolveAndroidEnvironment(this.state.workspaceRoot);
    if (
      server.kind === 'kls' &&
      isJdkIncompatibleWithKls(envInfo.jdkVersion, envInfo.jdkMajor)
    ) {
      const jdkLabel = envInfo.jdkVersion ?? `JDK ${envInfo.jdkMajor}`;
      this.outputChannel.appendLine(
        `[Error] Active ${jdkLabel} at "${envInfo.jdkPath}" is incompatible with fwcd/kotlin-language-server ` +
          '(kotlin-compiler-2.1.0 JavaVersion.parse crashes on JDK 24+/4+ version segments). ' +
          'Install JDK 21 (Temurin) or switch to JetBrains Kotlin LSP / JDK 17-21.'
      );
      this.state.setLspStatus({
        state: 'error',
        label: `Kotlin LSP: Incompatible ${jdkLabel}`,
        detail: 'JDK 17 or 21 required — click to install JDK 21 automatically',
      });
      void vscode.window
        .showWarningMessage(
          `fwcd Kotlin Language Server cannot start on ${jdkLabel} (${envInfo.jdkPath}). Install JDK 21 (Temurin) or select JDK 17/21.`,
          'Install JDK 21 (Automatic)',
          'Select JDK Folder...'
        )
        .then((choice) => {
          if (choice === 'Install JDK 21 (Automatic)') {
            void vscode.commands.executeCommand('androidStudio.installJdk21');
          } else if (choice === 'Select JDK Folder...') {
            void vscode.commands.executeCommand('androidStudio.selectAndroidSdk');
          }
        });
      return;
    }

    const cfg = getExtensionConfig();
    const jvmTarget = cfg.kotlinLspJvmTarget || '17';
    const indent = cfg.formattingIndentSize || 4;
    const formattingSettings =
      cfg.formattingProvider === 'lsp'
        ? {
            formatter: 'ktfmt',
            ktfmt: {
              style: 'kotlinlang',
              indent,
              continuationIndent: indent,
              maxWidth: 120,
              removeUnusedImports: false,
            },
          }
        : {
            formatter: 'none',
          };
    const klsSettings = {
      kotlin: {
        compiler: {
          jvm: {
            target: jvmTarget,
          },
        },
        formatting: formattingSettings,
      },
    };

    this.state.setLspStatus({
      state: 'starting',
      label: `${server.label}: Starting...`,
    });

    let launchCommand = server.command;
    let launchArgs = server.args;
    let launchOptions: ExecutableOptions = { env: envInfo.env };
    if (process.platform === 'win32') {
      if (isWindowsBatchFile(server.command)) {
        const winCmd = buildWindowsCmdInvocation(server.command, server.args);
        launchCommand = winCmd.command;
        launchArgs = winCmd.args;
        launchOptions = {
          env: envInfo.env,
          windowsVerbatimArguments: true,
          windowsHide: true,
        } as ExecutableOptions;
      } else {
        launchOptions = {
          env: envInfo.env,
          windowsHide: true,
        } as ExecutableOptions;
      }
    }

    const serverOptions: ServerOptions = {
      run: {
        command: launchCommand,
        args: launchArgs,
        options: launchOptions,
      },
      debug: {
        command: launchCommand,
        args: launchArgs,
        options: launchOptions,
      },
    };

    const clientOptions: LanguageClientOptions = {
      documentSelector: [
        { scheme: 'file', language: 'kotlin' },
        { scheme: 'file', pattern: '**/*.kt' },
        { scheme: 'file', pattern: '**/*.kts' },
      ],
      outputChannel: this.outputChannel,
      initializationOptions: server.kind === 'kls' ? klsSettings : undefined,
      middleware: {
        provideCompletionItem: async (document, position, context, token, next) => {
          const linePrefix = document.lineAt(position).text.slice(0, position.character);
          const memberMatch = linePrefix.match(/([A-Za-z_][A-Za-z0-9_.]*)\.[A-Za-z0-9_]*$/);
          if (
            memberMatch &&
            /^(?:ButtonDefaults|CardDefaults|OutlinedTextFieldDefaults|TextFieldDefaults|TopAppBarDefaults|Color|Alignment|Arrangement|FontWeight|FontStyle|TextAlign|ContentScale|MaterialTheme|MaterialTheme\.colorScheme|MaterialTheme\.typography|Icons|Icons\.Default|Icons\.Filled|Icons\.Outlined|Icons\.Rounded|KeyboardType|ImeAction|R|R\.[a-z]+)$/.test(
              memberMatch[1]
            )
          ) {
            return [];
          }
          const res = await next(document, position, context, token);
          if (!res) return res;
          const isCompose = /@Composable|androidx\.compose\./.test(document.getText());
          const filterItems = (items: vscode.CompletionItem[]) =>
            items.filter((it) => {
              const detail = typeof it.detail === 'string' ? it.detail : '';
              const label = typeof it.label === 'string' ? it.label : it.label.label;
              if (detail.includes('javax.swing') || detail.includes('java.awt')) return false;
              if (isCompose && label === 'Image' && detail.includes('android.media')) return false;
              return true;
            });
          if (Array.isArray(res)) return filterItems(res);
          return new vscode.CompletionList(filterItems(res.items), res.isIncomplete);
        },
        provideDocumentFormattingEdits: (document, options, token, next) => {
          const mode = getExtensionConfig().formattingProvider;
          if (mode === 'android-studio') {
            return formatKotlinDocument(document, options);
          }
          if (mode === 'disabled') {
            return [];
          }
          return next(document, options, token);
        },
        provideDocumentRangeFormattingEdits: (document, range, options, token, next) => {
          const mode = getExtensionConfig().formattingProvider;
          if (mode === 'android-studio') {
            return formatKotlinDocument(document, options);
          }
          if (mode === 'disabled') {
            return [];
          }
          return next(document, range, options, token);
        },
      },
      synchronize: {
        fileEvents: vscode.workspace.createFileSystemWatcher('**/src/**/*.kt'),
      },
    };

    this.client = new LanguageClient(
      'androidStudioKotlinLsp',
      server.label,
      serverOptions,
      clientOptions
    );

    try {
      await this.client.start();
      if (server.kind === 'kls' || (server.kind === 'custom' && !server.isJetBrains)) {
        await this.client.sendNotification('workspace/didChangeConfiguration', {
          settings: klsSettings,
        });
        this.outputChannel.appendLine(
          `[Config] Applied Kotlin LSP JVM target: ${jvmTarget}, formatting: ${cfg.formattingProvider}`
        );
      }
      this.state.setLspStatus({
        state: 'running',
        label: `${server.label}: Ready`,
        detail: server.command,
      });

      this.setupFastSyntaxDiagnostics();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.outputChannel.appendLine(`Failed to start ${server.label}: ${msg}`);
      this.state.setLspStatus({
        state: 'error',
        label: 'Kotlin LSP: Error',
        detail: msg,
      });
      if (server.kind === 'jetbrains-lsp' || server.isJetBrains) {
        void vscode.window
          .showErrorMessage(
            `${server.label} failed to start (${msg}). On older CPUs without AVX/AVX2 (RocksDB crash), switch to fwcd/kotlin-language-server (kls).`,
            'Switch to Kotlin Language Server (kls)',
            'Show Output'
          )
          .then(async (choice) => {
            if (choice === 'Switch to Kotlin Language Server (kls)') {
              await vscode.workspace
                .getConfiguration('androidStudio')
                .update('kotlinLsp.mode', 'kls', vscode.ConfigurationTarget.Global);
              await vscode.workspace
                .getConfiguration('androidStudio')
                .update('kotlinLsp.customPath', '', vscode.ConfigurationTarget.Global);
              if (this.findManagedKls().every((p) => !fs.existsSync(p))) {
                await vscode.window.withProgress(
                  {
                    location: vscode.ProgressLocation.Notification,
                    title: 'Installing fwcd/kotlin-language-server...',
                    cancellable: false,
                  },
                  async (progress) => {
                    await this.downloadKls(progress);
                  }
                );
              }
              await this.restart();
            } else if (choice === 'Show Output') {
              this.outputChannel.show(true);
            }
          });
      }
    }
  }

  async promptAndInstall(): Promise<void> {
    const installOptions = [
      ...(process.platform === 'win32'
        ? []
        : [
            {
              id: 'jetbrains-brew',
              label: '$(cloud-download) JetBrains Kotlin LSP (Homebrew — macOS/Linux)',
              description: 'Runs brew install JetBrains/utils/kotlin-lsp',
            },
          ]),
      {
        id: 'jetbrains-github',
        label: '$(github) JetBrains Kotlin LSP (Download GitHub Release)',
        description: 'Downloads official Kotlin/kotlin-lsp archive into extension storage',
      },
      {
        id: 'kls-github',
        label: '$(package) fwcd/kotlin-language-server (Download ZIP)',
        description: 'Lightweight community Kotlin Language Server (requires JDK)',
      },
      {
        id: 'custom',
        label: '$(folder-opened) Select Local Kotlin LSP Executable...',
        description: 'Point to an existing kotlin-lsp or kotlin-language-server binary',
      },
    ];

    const choice = await vscode.window.showQuickPick(installOptions, {
      placeHolder: 'Choose how to install or configure Kotlin Language Server',
    });

    if (!choice) return;

    if (choice.id === 'custom') {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false,
        canSelectFiles: true,
        title: 'Select Kotlin LSP Executable',
      });
      if (picked && picked[0]) {
        await vscode.workspace
          .getConfiguration('androidStudio')
          .update('kotlinLsp.customPath', picked[0].fsPath, vscode.ConfigurationTarget.Global);
        await this.restart();
      }
      return;
    }

    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'Installing Kotlin Language Server...',
        cancellable: false,
      },
      async (progress) => {
        if (choice.id === 'jetbrains-brew') {
          progress.report({ message: 'Running brew install JetBrains/utils/kotlin-lsp...' });
          const res = await execTool('brew', ['install', 'JetBrains/utils/kotlin-lsp'], {
            timeoutMs: 300_000,
          });
          if (res.exitCode !== 0) {
            throw new Error(res.stderr || res.stdout || 'Homebrew install failed');
          }
        } else if (choice.id === 'jetbrains-github') {
          await this.downloadJetBrainsLsp(progress);
        } else if (choice.id === 'kls-github') {
          await this.downloadKls(progress);
        }
      }
    );

    await this.restart();
    vscode.window.showInformationMessage('Kotlin Language Server is installed and running.');
  }

  async installJetBrainsLspDirect(): Promise<void> {
    try {
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'Installing JetBrains Kotlin LSP...',
          cancellable: false,
        },
        async (progress) => {
          await this.downloadJetBrainsLsp(progress);
        }
      );
      await this.restart();
      vscode.window.showInformationMessage('JetBrains Kotlin LSP is installed and running.');
    } catch (err) {
      vscode.window.showErrorMessage(
        `Failed to install JetBrains Kotlin LSP: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private async downloadJetBrainsLsp(
    progress: vscode.Progress<{ message?: string }>
  ): Promise<void> {
    progress.report({ message: 'Fetching latest Kotlin/kotlin-lsp release metadata...' });
    const releaseJson = await fetchText('https://api.github.com/repos/Kotlin/kotlin-lsp/releases/latest');
    const release = JSON.parse(releaseJson) as {
      tag_name?: string;
      body?: string;
      assets?: Array<{ name: string; browser_download_url: string }>;
    };
    const assets = release.assets ?? [];
    const platformHints =
      process.platform === 'darwin'
        ? process.arch === 'arm64'
          ? ['mac-aarch64', 'macos-arm64', 'darwin-arm64', 'aarch64', 'arm64']
          : ['mac-x64', 'macos-x64', 'x86_64', 'amd64']
        : process.platform === 'win32'
          ? process.arch === 'arm64'
            ? ['win-aarch64', 'win-arm64', 'windows-arm64', 'aarch64.win', 'win']
            : ['win-x64', 'windows-x64', 'win64', '.win.zip', 'win']
          : ['linux'];

    const isArchive = (name: string) =>
      (name.endsWith('.zip') || name.endsWith('.sit') || name.endsWith('.tar.gz')) &&
      !name.endsWith('.vsix');

    let downloadUrl: string | undefined;
    let fileName: string | undefined;

    const matchedAsset =
      assets.find((a) => {
        const lower = a.name.toLowerCase();
        return isArchive(lower) && platformHints.some((h) => lower.includes(h));
      }) ?? assets.find((a) => isArchive(a.name.toLowerCase()));

    if (matchedAsset) {
      downloadUrl = matchedAsset.browser_download_url;
      fileName = matchedAsset.name;
    } else if (release.body) {
      // Newer Kotlin/kotlin-lsp releases host standalone archives on download.jetbrains.com in the release body
      const urlMatches = Array.from(
        release.body.matchAll(/https:\/\/download\.jetbrains\.com\/[^\s)"']+\.(?:win\.zip|tar\.gz|sit|zip)/gi)
      ).map((m) => m[0]);

      const pickBodyUrl = (): string | undefined => {
        if (process.platform === 'win32') {
          if (process.arch === 'arm64') {
            return urlMatches.find((u) => /aarch64\.win\.zip$/i.test(u)) ?? urlMatches.find((u) => /\.win\.zip$/i.test(u));
          }
          return urlMatches.find((u) => /\.win\.zip$/i.test(u) && !/aarch64/i.test(u));
        }
        if (process.platform === 'darwin') {
          if (process.arch === 'arm64') {
            return urlMatches.find((u) => /aarch64\.sit$/i.test(u)) ?? urlMatches.find((u) => /\.sit$/i.test(u));
          }
          return urlMatches.find((u) => /\.sit$/i.test(u) && !/aarch64/i.test(u));
        }
        if (process.arch === 'arm64') {
          return urlMatches.find((u) => /aarch64\.tar\.gz$/i.test(u)) ?? urlMatches.find((u) => /\.tar\.gz$/i.test(u));
        }
        return urlMatches.find((u) => /\.tar\.gz$/i.test(u) && !/aarch64/i.test(u));
      };

      downloadUrl = pickBodyUrl();
      if (downloadUrl) {
        fileName = path.basename(downloadUrl.split('?')[0]);
      }
    }

    if (!downloadUrl || !fileName) {
      throw new Error('Could not find a standalone JetBrains Kotlin LSP archive (.zip/.sit/.tar.gz) for this platform.');
    }

    const destDir = path.join(this.context.globalStorageUri.fsPath, 'kotlin-lsp', 'jetbrains');
    fs.mkdirSync(destDir, { recursive: true });
    const archivePath = path.join(destDir, fileName);
    progress.report({ message: `Downloading ${fileName}...` });
    await downloadFile(downloadUrl, archivePath);
    progress.report({ message: 'Extracting archive...' });
    await extractArchive(archivePath, destDir);
    fs.rmSync(archivePath, { force: true });
    chmodRecursiveExecutables(destDir);
  }

  private async downloadKls(
    progress: vscode.Progress<{ message?: string }>
  ): Promise<void> {
    const destDir = path.join(this.context.globalStorageUri.fsPath, 'kotlin-lsp', 'kls');
    fs.mkdirSync(destDir, { recursive: true });
    const zipPath = path.join(destDir, 'server.zip');
    progress.report({ message: 'Downloading fwcd/kotlin-language-server...' });
    await downloadFile(
      'https://github.com/fwcd/kotlin-language-server/releases/latest/download/server.zip',
      zipPath
    );
    progress.report({ message: 'Extracting archive...' });
    await extractArchive(zipPath, destDir);
    fs.rmSync(zipPath, { force: true });
    chmodRecursiveExecutables(destDir);
  }
}

function fetchText(url: string, redirects = 5): Promise<string> {
  return new Promise((resolve, reject) => {
    https
      .get(
        url,
        {
          headers: {
            'User-Agent': 'antigravity-android-studio',
            Accept: 'application/vnd.github+json',
          },
        },
        (res) => {
          if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
            resolve(fetchText(res.headers.location, redirects - 1));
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

function downloadFile(url: string, destPath: string, redirects = 5): Promise<void> {
  return new Promise((resolve, reject) => {
    https
      .get(
        url,
        {
          headers: { 'User-Agent': 'antigravity-android-studio' },
        },
        (res) => {
          if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
            resolve(downloadFile(res.headers.location, destPath, redirects - 1));
            return;
          }
          if (res.statusCode !== 200) {
            reject(new Error(`HTTP ${res.statusCode} downloading ${url}`));
            return;
          }
          const out = fs.createWriteStream(destPath);
          res.pipe(out);
          out.on('finish', () => {
            out.close();
            resolve();
          });
          out.on('error', reject);
        }
      )
      .on('error', reject);
  });
}

async function extractArchive(archivePath: string, destDir: string): Promise<void> {
  if (archivePath.toLowerCase().endsWith('.tar.gz') || archivePath.toLowerCase().endsWith('.tgz')) {
    const res = await execTool('tar', ['-xzf', archivePath, '-C', destDir], { timeoutMs: 120_000 });
    if (res.exitCode !== 0) throw new Error(res.stderr || res.stdout || 'Failed to extract tar.gz');
    return;
  }
  await extractZip(archivePath, destDir);
}

async function extractZip(zipPath: string, destDir: string): Promise<void> {
  if (process.platform === 'win32') {
    // Expand-Archive rejects .sit (JetBrains LSP ZIP archive), so use .NET ZipFile directly.
    const psZip = zipPath.replace(/'/g, "''");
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
      { timeoutMs: 120_000 }
    );
    if (res.exitCode !== 0) throw new Error(res.stderr || res.stdout || 'Failed to extract archive');
  } else {
    const res = await execTool('unzip', ['-o', zipPath, '-d', destDir], { timeoutMs: 120_000 });
    if (res.exitCode !== 0) throw new Error(res.stderr || 'Failed to extract zip');
  }
}

function chmodRecursiveExecutables(dir: string): void {
  if (process.platform === 'win32') return;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        chmodRecursiveExecutables(full);
      } else if (
        entry.name.endsWith('.sh') ||
        entry.name === 'kotlin-lsp' ||
        entry.name === 'kotlin-server' ||
        entry.name === 'kotlin-language-server'
      ) {
        fs.chmodSync(full, 0o755);
      }
    }
  } catch {
    // Ignore permission errors
  }
}

const TOP_LEVEL_KEYWORDS = new Set([
  'package',
  'import',
  'class',
  'interface',
  'object',
  'enum',
  'sealed',
  'data',
  'value',
  'inline',
  'fun',
  'val',
  'var',
  'typealias',
  'const',
  'lateinit',
  'private',
  'public',
  'internal',
  'protected',
  'open',
  'abstract',
  'override',
  'expect',
  'actual',
  'suspend',
  'operator',
  'infix',
  'tailrec',
  'external',
  'annotation',
  'final',
  'inner',
  'companion',
  'context',
  'expect',
  'actual',
]);

function checkKotlinFastSyntax(doc: vscode.TextDocument): vscode.Diagnostic[] {
  const text = doc.getText();
  const isScript = doc.fileName.toLowerCase().endsWith('.kts');
  const diags: vscode.Diagnostic[] = [];
  const stack: Array<{ ch: string; offset: number }> = [];
  const matching: Record<string, string> = { '{': '}', '(': ')', '[': ']' };
  const expectedOpen: Record<string, string> = { '}': '{', ')': '(', ']': '[' };

  let i = 0;
  let inBlockComment = false;
  let inRawString = false;

  const lineHasSyntax = new Set<number>();

  while (i < text.length) {
    if (inBlockComment) {
      if (text[i] === '*' && text[i + 1] === '/') {
        inBlockComment = false;
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    if (inRawString) {
      if (text[i] === '"' && text[i + 1] === '"' && text[i + 2] === '"') {
        inRawString = false;
        i += 3;
      } else {
        i++;
      }
      continue;
    }
    if (text[i] === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i + 2);
      i = nl === -1 ? text.length : nl + 1;
      continue;
    }
    if (text[i] === '/' && text[i + 1] === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (text[i] === '"' && text[i + 1] === '"' && text[i + 2] === '"') {
      inRawString = true;
      i += 3;
      continue;
    }
    if (text[i] === '"') {
      const start = i;
      i++;
      while (i < text.length && text[i] !== '"' && text[i] !== '\n') {
        if (text[i] === '\\') i++;
        i++;
      }
      if (i >= text.length || text[i] === '\n') {
        const pos = doc.positionAt(start);
        diags.push(
          new vscode.Diagnostic(
            new vscode.Range(pos, doc.positionAt(Math.min(i, text.length))),
            'Unterminated string literal',
            vscode.DiagnosticSeverity.Error
          )
        );
      } else {
        i++;
      }
      continue;
    }
    if (text[i] === "'") {
      i++;
      while (i < text.length && text[i] !== "'" && text[i] !== '\n') {
        if (text[i] === '\\') i++;
        i++;
      }
      if (text[i] === "'") i++;
      continue;
    }

    const ch = text[i];
    if (ch === '{' || ch === '(' || ch === '[') {
      stack.push({ ch, offset: i });
    } else if (ch === '}' || ch === ')' || ch === ']') {
      const top = stack[stack.length - 1];
      if (!top || top.ch !== expectedOpen[ch]) {
        const pos = doc.positionAt(i);
        diags.push(
          new vscode.Diagnostic(
            new vscode.Range(pos, pos.translate(0, 1)),
            `Unexpected '${ch}'`,
            vscode.DiagnosticSeverity.Error
          )
        );
      } else {
        stack.pop();
      }
    } else if (!isScript && stack.length === 0 && !/\s/.test(ch)) {
      const pos = doc.positionAt(i);
      if (!lineHasSyntax.has(pos.line)) {
        lineHasSyntax.add(pos.line);
        const lineText = doc.lineAt(pos.line).text;
        const trimmed = lineText.trim();
        if (trimmed && !trimmed.startsWith('@') && !trimmed.startsWith('/*') && !trimmed.startsWith('*') && !trimmed.startsWith('//')) {
          const firstWord = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)/)?.[1];
          const prevTrimmed = pos.line > 0 ? doc.lineAt(pos.line - 1).text.trim() : '';
          const prevContinues =
            prevTrimmed.endsWith('(') ||
            prevTrimmed.endsWith(',') ||
            prevTrimmed.endsWith('=') ||
            prevTrimmed.endsWith(':') ||
            prevTrimmed.endsWith('.');
          if (!prevContinues && (!firstWord || !TOP_LEVEL_KEYWORDS.has(firstWord))) {
            const firstNonWs = lineText.search(/\S/);
            const startPos = new vscode.Position(pos.line, Math.max(0, firstNonWs));
            const endPos = new vscode.Position(pos.line, lineText.length);
            diags.push(
              new vscode.Diagnostic(
                new vscode.Range(startPos, endPos),
                'Expecting a top level declaration',
                vscode.DiagnosticSeverity.Error
              )
            );
          }
        }
      }
    }
    i++;
  }

  for (const unclosed of stack) {
    const pos = doc.positionAt(unclosed.offset);
    diags.push(
      new vscode.Diagnostic(
        new vscode.Range(pos, pos.translate(0, 1)),
        `Missing '${matching[unclosed.ch]}' for '${unclosed.ch}'`,
        vscode.DiagnosticSeverity.Error
      )
    );
  }

  // Unused import detection for .kt files
  if (!isScript) {
    const lines = text.split(/\r?\n/);
    const importLines: Array<{ lineIdx: number; symbol: string; fqn: string }> = [];
    const codeLines: string[] = [];
    for (let li = 0; li < lines.length; li++) {
      const m = lines[li].match(/^\s*import\s+([A-Za-z0-9_.]+)(?:\s+as\s+([A-Za-z0-9_]+))?\s*;?\s*$/);
      if (m) {
        const fqn = m[1];
        if (!fqn.endsWith('.*')) {
          const sym = m[2] || fqn.split('.').pop() || '';
          if (sym) importLines.push({ lineIdx: li, symbol: sym, fqn });
        }
      } else if (!/^\s*package\s+/.test(lines[li])) {
        // Strip line comments for usage check
        codeLines.push(lines[li].replace(/\/\/.*$/, ''));
      }
    }
    const codeBody = codeLines.join('\n');
    for (const imp of importLines) {
      const used = new RegExp(`\\b${imp.symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(codeBody);
      if (!used) {
        const lineText = doc.lineAt(imp.lineIdx).text;
        const diag = new vscode.Diagnostic(
          new vscode.Range(imp.lineIdx, 0, imp.lineIdx, lineText.length),
          `Unused import '${imp.fqn}'`,
          vscode.DiagnosticSeverity.Warning
        );
        diag.tags = [vscode.DiagnosticTag.Unnecessary];
        diag.source = 'android-kotlin-syntax';
        diags.push(diag);
      }
    }
  }

  return diags;
}

const COMPOSE_AUTO_IMPORTS: Array<{ pattern: RegExp; symbol: string; fqn: string }> = [
  { pattern: /\bBox\s*[({]/, symbol: 'Box', fqn: 'androidx.compose.foundation.layout.Box' },
  { pattern: /\bColumn\s*[({]/, symbol: 'Column', fqn: 'androidx.compose.foundation.layout.Column' },
  { pattern: /\bRow\s*[({]/, symbol: 'Row', fqn: 'androidx.compose.foundation.layout.Row' },
  { pattern: /\bSpacer\s*\(/, symbol: 'Spacer', fqn: 'androidx.compose.foundation.layout.Spacer' },
  { pattern: /\bImage\s*\(/, symbol: 'Image', fqn: 'androidx.compose.foundation.Image' },
  { pattern: /\bpainterResource\s*\(/, symbol: 'painterResource', fqn: 'androidx.compose.ui.res.painterResource' },
  { pattern: /\bText\s*\(/, symbol: 'Text', fqn: 'androidx.compose.material3.Text' },
  { pattern: /\bButton\s*\(/, symbol: 'Button', fqn: 'androidx.compose.material3.Button' },
  { pattern: /\bButtonDefaults\b/, symbol: 'ButtonDefaults', fqn: 'androidx.compose.material3.ButtonDefaults' },
  { pattern: /\bCardDefaults\b/, symbol: 'CardDefaults', fqn: 'androidx.compose.material3.CardDefaults' },
  { pattern: /\bOutlinedTextFieldDefaults\b/, symbol: 'OutlinedTextFieldDefaults', fqn: 'androidx.compose.material3.OutlinedTextFieldDefaults' },
  { pattern: /\bTextFieldDefaults\b/, symbol: 'TextFieldDefaults', fqn: 'androidx.compose.material3.TextFieldDefaults' },
  { pattern: /\bTopAppBarDefaults\b/, symbol: 'TopAppBarDefaults', fqn: 'androidx.compose.material3.TopAppBarDefaults' },
  { pattern: /\bIconButton\s*\(/, symbol: 'IconButton', fqn: 'androidx.compose.material3.IconButton' },
  { pattern: /\bTextButton\s*\(/, symbol: 'TextButton', fqn: 'androidx.compose.material3.TextButton' },
  { pattern: /\bOutlinedButton\s*\(/, symbol: 'OutlinedButton', fqn: 'androidx.compose.material3.OutlinedButton' },
  { pattern: /\bElevatedButton\s*\(/, symbol: 'ElevatedButton', fqn: 'androidx.compose.material3.ElevatedButton' },
  { pattern: /\bOutlinedTextField\s*\(/, symbol: 'OutlinedTextField', fqn: 'androidx.compose.material3.OutlinedTextField' },
  { pattern: /\bCard\s*[({]/, symbol: 'Card', fqn: 'androidx.compose.material3.Card' },
  { pattern: /\bSurface\s*[({]/, symbol: 'Surface', fqn: 'androidx.compose.material3.Surface' },
  { pattern: /\bScaffold\s*[({]/, symbol: 'Scaffold', fqn: 'androidx.compose.material3.Scaffold' },
  { pattern: /\bFabPosition\b/, symbol: 'FabPosition', fqn: 'androidx.compose.material3.FabPosition' },
  { pattern: /\bFloatingActionButtonDefaults\b/, symbol: 'FloatingActionButtonDefaults', fqn: 'androidx.compose.material3.FloatingActionButtonDefaults' },
  { pattern: /\bNavigationBar\s*[({]/, symbol: 'NavigationBar', fqn: 'androidx.compose.material3.NavigationBar' },
  { pattern: /\bNavigationBarItem\s*\(/, symbol: 'NavigationBarItem', fqn: 'androidx.compose.material3.NavigationBarItem' },
  { pattern: /\bTextOverflow\b/, symbol: 'TextOverflow', fqn: 'androidx.compose.ui.text.style.TextOverflow' },
  { pattern: /\bTopAppBar\s*\(/, symbol: 'TopAppBar', fqn: 'androidx.compose.material3.TopAppBar' },
  { pattern: /\bIcon\s*\(/, symbol: 'Icon', fqn: 'androidx.compose.material3.Icon' },
  { pattern: /\bIcons\b/, symbol: 'Icons', fqn: 'androidx.compose.material.icons.Icons' },
  { pattern: /\bSwitch\s*\(/, symbol: 'Switch', fqn: 'androidx.compose.material3.Switch' },
  { pattern: /\bCheckbox\s*\(/, symbol: 'Checkbox', fqn: 'androidx.compose.material3.Checkbox' },
  { pattern: /\bFloatingActionButton\s*[({]/, symbol: 'FloatingActionButton', fqn: 'androidx.compose.material3.FloatingActionButton' },
  { pattern: /\bHorizontalDivider\s*\(/, symbol: 'HorizontalDivider', fqn: 'androidx.compose.material3.HorizontalDivider' },
  { pattern: /\bCircularProgressIndicator\s*\(/, symbol: 'CircularProgressIndicator', fqn: 'androidx.compose.material3.CircularProgressIndicator' },
  { pattern: /\bLazyColumn\s*[({]/, symbol: 'LazyColumn', fqn: 'androidx.compose.foundation.lazy.LazyColumn' },
  { pattern: /\bLazyRow\s*[({]/, symbol: 'LazyRow', fqn: 'androidx.compose.foundation.lazy.LazyRow' },
  { pattern: /\bComposable\b/, symbol: 'Composable', fqn: 'androidx.compose.runtime.Composable' },
  { pattern: /\bremember\s*[({]/, symbol: 'remember', fqn: 'androidx.compose.runtime.remember' },
  { pattern: /\bmutableStateOf\s*\(/, symbol: 'mutableStateOf', fqn: 'androidx.compose.runtime.mutableStateOf' },
  { pattern: /\bLaunchedEffect\s*\(/, symbol: 'LaunchedEffect', fqn: 'androidx.compose.runtime.LaunchedEffect' },
  { pattern: /\bcollectAsState\s*\(/, symbol: 'collectAsState', fqn: 'androidx.compose.runtime.collectAsState' },
  { pattern: /\bColor\b/, symbol: 'Color', fqn: 'androidx.compose.ui.graphics.Color' },
  { pattern: /\bFontWeight\b/, symbol: 'FontWeight', fqn: 'androidx.compose.ui.text.font.FontWeight' },
  { pattern: /\bFontStyle\b/, symbol: 'FontStyle', fqn: 'androidx.compose.ui.text.font.FontStyle' },
  { pattern: /\bTextAlign\b/, symbol: 'TextAlign', fqn: 'androidx.compose.ui.text.style.TextAlign' },
  { pattern: /\bContentScale\b/, symbol: 'ContentScale', fqn: 'androidx.compose.ui.layout.ContentScale' },
  { pattern: /\bRoundedCornerShape\s*\(/, symbol: 'RoundedCornerShape', fqn: 'androidx.compose.foundation.shape.RoundedCornerShape' },
  { pattern: /\bCircleShape\b/, symbol: 'CircleShape', fqn: 'androidx.compose.foundation.shape.CircleShape' },
  { pattern: /\bBorderStroke\s*\(/, symbol: 'BorderStroke', fqn: 'androidx.compose.foundation.BorderStroke' },
  { pattern: /\bKeyboardOptions\s*\(/, symbol: 'KeyboardOptions', fqn: 'androidx.compose.foundation.text.KeyboardOptions' },
  { pattern: /\bKeyboardType\b/, symbol: 'KeyboardType', fqn: 'androidx.compose.ui.text.input.KeyboardType' },
  { pattern: /\bImeAction\b/, symbol: 'ImeAction', fqn: 'androidx.compose.ui.text.input.ImeAction' },
  { pattern: /\bModifier\b/, symbol: 'Modifier', fqn: 'androidx.compose.ui.Modifier' },
  { pattern: /\bAlignment\b/, symbol: 'Alignment', fqn: 'androidx.compose.ui.Alignment' },
  { pattern: /\bArrangement\b/, symbol: 'Arrangement', fqn: 'androidx.compose.foundation.layout.Arrangement' },
  { pattern: /\.fillMaxSize\s*\(/, symbol: 'fillMaxSize', fqn: 'androidx.compose.foundation.layout.fillMaxSize' },
  { pattern: /\.fillMaxWidth\s*\(/, symbol: 'fillMaxWidth', fqn: 'androidx.compose.foundation.layout.fillMaxWidth' },
  { pattern: /\.fillMaxHeight\s*\(/, symbol: 'fillMaxHeight', fqn: 'androidx.compose.foundation.layout.fillMaxHeight' },
  { pattern: /\.padding\s*\(/, symbol: 'padding', fqn: 'androidx.compose.foundation.layout.padding' },
  { pattern: /\.size\s*\(/, symbol: 'size', fqn: 'androidx.compose.foundation.layout.size' },
  { pattern: /\.width\s*\(/, symbol: 'width', fqn: 'androidx.compose.foundation.layout.width' },
  { pattern: /\.height\s*\(/, symbol: 'height', fqn: 'androidx.compose.foundation.layout.height' },
  { pattern: /\.background\s*\(/, symbol: 'background', fqn: 'androidx.compose.foundation.background' },
  { pattern: /\.border\s*\(/, symbol: 'border', fqn: 'androidx.compose.foundation.border' },
  { pattern: /\.clickable\s*[({]/, symbol: 'clickable', fqn: 'androidx.compose.foundation.clickable' },
  { pattern: /\.clip\s*\(/, symbol: 'clip', fqn: 'androidx.compose.ui.draw.clip' },
  { pattern: /\.safeDrawingPadding\s*\(/, symbol: 'safeDrawingPadding', fqn: 'androidx.compose.foundation.layout.safeDrawingPadding' },
  { pattern: /\.statusBarsPadding\s*\(/, symbol: 'statusBarsPadding', fqn: 'androidx.compose.foundation.layout.statusBarsPadding' },
  { pattern: /\.navigationBarsPadding\s*\(/, symbol: 'navigationBarsPadding', fqn: 'androidx.compose.foundation.layout.navigationBarsPadding' },
  { pattern: /\b\d+\.dp\b/, symbol: 'dp', fqn: 'androidx.compose.ui.unit.dp' },
  { pattern: /\b\d+\.sp\b/, symbol: 'sp', fqn: 'androidx.compose.ui.unit.sp' },
  { pattern: /\benableEdgeToEdge\s*\(/, symbol: 'enableEdgeToEdge', fqn: 'androidx.activity.enableEdgeToEdge' },
];

export function computeComposeAutoImportEdits(doc: vscode.TextDocument): vscode.TextEdit[] {
  const text = doc.getText();
  if (!/@Composable|androidx\.compose\.|setContent\s*\{/.test(text)) {
    return [];
  }

  const edits: vscode.TextEdit[] = [];
  // Remove wrong desktop/media imports that shadow Compose symbols
  for (let i = 0; i < doc.lineCount; i++) {
    const lineText = doc.lineAt(i).text.trim();
    if (lineText === 'import javax.swing.Box' || lineText === 'import android.media.Image') {
      edits.push(vscode.TextEdit.delete(doc.lineAt(i).rangeIncludingLineBreak));
    }
  }

  const toAdd: string[] = [];
  for (const entry of COMPOSE_AUTO_IMPORTS) {
    if (entry.pattern.test(text) && !new RegExp(`^import\\s+${entry.fqn.replace(/\./g, '\\.')}\\s*$`, 'm').test(text)) {
      toAdd.push(`import ${entry.fqn}`);
    }
  }

  // Auto-import Icons.Default.<Name> / Icons.Filled.<Name> / Icons.Outlined.<Name> / Icons.Rounded.<Name>
  const iconMatches = text.matchAll(/\bIcons\.(Default|Filled|Outlined|Rounded)\.([A-Z][A-Za-z0-9_]*)\b/g);
  for (const im of iconMatches) {
    const styleDir = im[1] === 'Outlined' ? 'outlined' : im[1] === 'Rounded' ? 'rounded' : 'filled';
    const fqn = `androidx.compose.material.icons.${styleDir}.${im[2]}`;
    const stmt = `import ${fqn}`;
    if (!toAdd.includes(stmt) && !new RegExp(`^import\\s+${fqn.replace(/\./g, '\\.')}\\s*$`, 'm').test(text)) {
      toAdd.push(stmt);
    }
  }

  if (toAdd.length > 0) {
    let insertLine = 0;
    for (let i = 0; i < doc.lineCount; i++) {
      const t = doc.lineAt(i).text.trim();
      if (t.startsWith('package ') || t.startsWith('import ')) {
        insertLine = i + 1;
      } else if (t && !t.startsWith('//') && !t.startsWith('/*')) {
        break;
      }
    }
    const prefix = insertLine > 0 ? '' : '\n';
    edits.push(
      vscode.TextEdit.insert(new vscode.Position(insertLine, 0), `${prefix}${toAdd.join('\n')}\n`)
    );
  }

  return edits;
}

