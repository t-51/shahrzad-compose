import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { AdbService } from './android/adbService';
import { AvdService } from './android/avdService';
import {
  computeDependencyFingerprint,
  insertGradleDependency,
  KnownAndroidDependency,
} from './android/dependencyResolver';
import { extractGradleFailureSummary, GradleRunner } from './android/gradleRunner';
import { checkGradleWrapperStatus, ensureGradleWrapper } from './android/gradleWrapper';
import { parseAndroidProject } from './android/projectParser';
import { installManagedJdk21 } from './android/sdkInstaller';
import { SdkManagerService } from './android/sdkManagerService';
import { listInstalledAndroidPlatforms } from './android/sdkSelector';
import { getExtensionConfig } from './core/config';
import { resolveAndroidEnvironment, setManagedStoragePath } from './core/environment';
import { AndroidStudioState } from './core/state';
import { pathStartsWith } from './core/windowsShell';
import {
  AndroidDebugAdapterDescriptorFactory,
  AndroidDebugConfigurationProvider,
} from './debug/androidDebugAdapter';
import { computeComposeAutoImportEdits, KotlinLspManager } from './lsp/kotlinLspManager';
import { COMPOSE_API_DOCS, renderComposeStubFile } from './providers/composeDocsCatalog';
import { AndroidPreviewWebviewProvider } from './preview/previewWebviewProvider';
import { AndroidKotlinIntelliSenseProvider } from './providers/androidCompletionProvider';
import { AndroidColorProvider, AndroidGutterDecorator } from './providers/androidGutterAndColorProvider';
import { KotlinAndroidCodeLensProvider } from './providers/codeLensProvider';
import {
  formatAndroidXml,
  formatKotlinDocument,
  KotlinAndroidFormattingProvider,
  optimizeKotlinImports,
  XmlAndroidFormattingProvider,
} from './providers/kotlinFormatter';
import { StatusBarManager } from './providers/statusBarManager';
import { AndroidProjectTreeProvider } from './views/androidProjectTree';
import { DeviceFileExplorerTreeProvider, DeviceFileNode } from './views/deviceFileExplorerTree';
import { DevicesTreeProvider, DeviceTreeItem } from './views/devicesTree';
import { GradleTasksTreeProvider, GradleTreeItem } from './views/gradleTasksTree';
import { LogcatViewProvider } from './views/logcatViewProvider';
import { BuildReleaseWebview } from './views/buildReleaseWebview';
import { AdbQrWebview } from './views/adbQrWebview';
import { SdkManagerWebview } from './views/sdkManagerWebview';
import { showAndroidSdkMenu } from './views/sdkPickerMenu';
import { runNewComponentWizard } from './wizards/componentGenerator';
import { runNewProjectWizard } from './wizards/projectGenerator';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  setManagedStoragePath(context.globalStorageUri.fsPath);
  const state = new AndroidStudioState();
  const adb = new AdbService();
  const avd = new AvdService();
  const gradle = new GradleRunner();
  const sdkManager = new SdkManagerService();
  const lspManager = new KotlinLspManager(context, state, gradle);
  const intelliSenseProvider = new AndroidKotlinIntelliSenseProvider(state);
  const formattingProvider = new KotlinAndroidFormattingProvider();
  const xmlFormattingProvider = new XmlAndroidFormattingProvider();
  const colorProvider = new AndroidColorProvider();
  const gutterDecorator = new AndroidGutterDecorator(state);
  const previewProvider = new AndroidPreviewWebviewProvider(state, adb);
  const logcatProvider = new LogcatViewProvider(state, adb);
  const sdkManagerWebview = new SdkManagerWebview(state, sdkManager, {
    globalStorageDir: context.globalStorageUri.fsPath,
    onInstalled: async () => {
      await syncProject();
      await refreshDevices();
    },
  });
  const buildReleaseWebview = new BuildReleaseWebview(state, gradle, adb, {
    globalStorageDir: context.globalStorageUri.fsPath,
    onProjectChanged: async () => {
      await syncProject();
      await lspManager.syncAndroidWorkspace(true);
      buildReleaseWebview.refresh();
    },
  });
  const adbQrWebview = new AdbQrWebview(state, adb, async () => {
    await refreshDevices();
  });
  const statusBar = new StatusBarManager(state);

  const projectTree = new AndroidProjectTreeProvider(state);
  const devicesTree = new DevicesTreeProvider(state);
  const gradleTree = new GradleTasksTreeProvider(state);
  const deviceFilesTree = new DeviceFileExplorerTreeProvider(state, adb);

  context.subscriptions.push(
    gradle,
    lspManager,
    previewProvider,
    adbQrWebview,
    gutterDecorator,
    logcatProvider,
    statusBar,
    vscode.window.registerTreeDataProvider('androidStudio.projectView', projectTree),
    vscode.window.registerTreeDataProvider('androidStudio.devices', devicesTree),
    vscode.window.registerTreeDataProvider('androidStudio.gradle', gradleTree),
    vscode.window.registerTreeDataProvider('androidStudio.deviceFiles', deviceFilesTree),
    vscode.window.registerWebviewViewProvider('androidStudio.logcatView', logcatProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.languages.registerCodeLensProvider({ language: 'kotlin' }, new KotlinAndroidCodeLensProvider()),
    vscode.languages.registerCompletionItemProvider(
      { language: 'kotlin' },
      intelliSenseProvider,
      '.'
    ),
    vscode.languages.registerDefinitionProvider({ language: 'kotlin' }, intelliSenseProvider),
    vscode.languages.registerHoverProvider({ language: 'kotlin' }, intelliSenseProvider),
    vscode.languages.registerCodeActionsProvider({ language: 'kotlin' }, intelliSenseProvider, {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.Refactor],
    }),
    vscode.languages.registerDocumentFormattingEditProvider(
      { language: 'kotlin' },
      formattingProvider
    ),
    vscode.languages.registerDocumentRangeFormattingEditProvider(
      { language: 'kotlin' },
      formattingProvider
    ),
    vscode.languages.registerDocumentFormattingEditProvider(
      { language: 'xml' },
      xmlFormattingProvider
    ),
    vscode.languages.registerColorProvider(
      [{ language: 'kotlin' }, { language: 'xml' }],
      colorProvider
    ),
    vscode.debug.registerDebugConfigurationProvider(
      'android-kotlin',
      new AndroidDebugConfigurationProvider(state)
    ),
    vscode.debug.registerDebugAdapterDescriptorFactory(
      'android-kotlin',
      new AndroidDebugAdapterDescriptorFactory(state, adb, gradle)
    ),
    vscode.workspace.registerTextDocumentContentProvider('android-studio-stub', {
      provideTextDocumentContent(uri: vscode.Uri): string {
        const sym = path.basename(uri.path, '.kt');
        const doc = COMPOSE_API_DOCS[sym];
        return doc ? renderComposeStubFile(doc) : `// Stub not found for ${sym}`;
      },
    }),
    vscode.workspace.onWillSaveTextDocument((e) => {
      if (e.document.languageId !== 'kotlin' && !e.document.fileName.endsWith('.kt')) return;
      const edits = computeComposeAutoImportEdits(e.document);
      if (edits.length > 0) {
        e.waitUntil(Promise.resolve(edits));
      }
    }),
    (() => {
      let autoImportTimer: NodeJS.Timeout | undefined;
      return vscode.workspace.onDidChangeTextDocument((e) => {
        const doc = e.document;
        if (doc.languageId !== 'kotlin' && !doc.fileName.endsWith('.kt')) return;
        if (e.contentChanges.length === 0) return;
        if (autoImportTimer) clearTimeout(autoImportTimer);
        autoImportTimer = setTimeout(async () => {
          const edits = computeComposeAutoImportEdits(doc);
          if (edits.length > 0) {
            const wsEdit = new vscode.WorkspaceEdit();
            wsEdit.set(doc.uri, edits);
            await vscode.workspace.applyEdit(wsEdit);
          }
        }, 900);
      });
    })()
  );

  const wrapperAutoAttempted = new Set<string>();
  const sdkMismatchWarned = new Set<string>();

  const maybeAutoDownloadWrapper = async (root: string): Promise<void> => {
    if (!getExtensionConfig().gradleAutoDownloadWrapper) return;
    if (wrapperAutoAttempted.has(root)) return;
    const status = checkGradleWrapperStatus(root);
    if (!status.needsDownload) return;

    wrapperAutoAttempted.add(root);
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `Downloading missing Gradle Wrapper (Gradle ${status.gradleVersion})...`,
        cancellable: false,
      },
      async () => {
        try {
          const res = await ensureGradleWrapper(root);
          if (res.downloaded.length > 0) {
            vscode.window.showInformationMessage(
              `Downloaded Gradle Wrapper (${res.downloaded.join(', ')}) for Gradle ${res.gradleVersion}.`
            );
          }
        } catch (err) {
          vscode.window.showWarningMessage(
            `Could not auto-download gradle-wrapper.jar: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    );
  };

  const syncProject = async () => {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const project = root ? parseAndroidProject(root) : undefined;
    state.setProject(root, project);

    const envInfo = resolveAndroidEnvironment(root);
    const platforms = listInstalledAndroidPlatforms(envInfo.sdkPath);
    state.setSdkInfo(envInfo.sdkPath, platforms);

    await vscode.commands.executeCommand('setContext', 'androidStudio.isAndroidProject', Boolean(project));

    if (root && project) {
      void maybeAutoDownloadWrapper(root);

      const mod = state.getActiveModule();
      if (mod?.compileSdk && state.isCompileSdkMissing()) {
        const key = `${root}:${mod.name}:${mod.compileSdk}`;
        if (!sdkMismatchWarned.has(key)) {
          sdkMismatchWarned.add(key);
          const installedStr = platforms.length > 0
            ? platforms.map((p) => `API ${p.apiLevel}`).join(', ')
            : 'none';
          const choice = await vscode.window.showWarningMessage(
            `Module :${mod.name} targets compileSdk ${mod.compileSdk}, which is not installed in the active SDK (installed: ${installedStr}).`,
            'Select SDK / Switch API',
            'Open SDK Manager'
          );
          if (choice === 'Select SDK / Switch API') {
            await vscode.commands.executeCommand('androidStudio.selectAndroidSdk');
          } else if (choice === 'Open SDK Manager') {
            await vscode.commands.executeCommand('androidStudio.openSdkManager');
          }
        }
      }
    }
  };

  const refreshDevices = async () => {
    const [devices, avds] = await Promise.all([
      adb.listDevices(state.workspaceRoot),
      avd.listAvds(state.workspaceRoot),
    ]);
    state.setDevicesAndAvds(devices, avds);
  };

  const ensureDevice = async (): Promise<string | undefined> => {
    await refreshDevices();
    const active = state.getActiveDevice();
    if (active && active.state === 'device') return active.serial;

    const online = state.devices.filter((d) => d.state === 'device');
    if (online.length > 0) {
      state.setSelectedDeviceId(online[0].serial);
      return online[0].serial;
    }

    if (state.avds.length > 0) {
      const picked = await vscode.window.showQuickPick(
        state.avds.map((a) => ({ label: `Launch ${a.displayName}`, description: a.abi, avd: a })),
        { placeHolder: 'No running device. Select an AVD to launch:' }
      );
      if (picked) {
        avd.launchAvd(picked.avd.name, { workspaceRoot: state.workspaceRoot });
        vscode.window.showInformationMessage(`Launching emulator ${picked.avd.displayName}...`);
      }
    } else {
      vscode.window.showWarningMessage('No Android device or emulator connected.');
    }
    return undefined;
  };

  // Register Commands
  context.subscriptions.push(
    vscode.commands.registerCommand('androidStudio.syncProject', async () => {
      await syncProject();
      await refreshDevices();
    }),

    vscode.commands.registerCommand('androidStudio.selectModule', async () => {
      if (!state.project) return;
      const pick = await vscode.window.showQuickPick(
        state.project.modules.map((m) => ({
          label: m.name,
          description: m.applicationId ?? m.namespace ?? m.gradlePath,
          mod: m,
        })),
        { placeHolder: 'Select Active Android Module' }
      );
      if (pick) state.setSelectedModule(pick.mod.name);
    }),

    vscode.commands.registerCommand('androidStudio.selectVariant', async () => {
      const mod = state.getActiveModule();
      if (!mod) return;
      const pick = await vscode.window.showQuickPick(mod.variants, {
        placeHolder: `Select Build Variant for :${mod.name}`,
      });
      if (pick) state.setSelectedVariant(pick);
    }),

    vscode.commands.registerCommand('androidStudio.selectDevice', async (item?: DeviceTreeItem) => {
      if (item?.device) {
        state.setSelectedDeviceId(item.device.serial);
        return;
      }
      await refreshDevices();
      const online = state.devices.filter((d) => d.state === 'device');
      if (online.length === 0) {
        vscode.window.showInformationMessage('No connected Android devices found.');
        return;
      }
      const pick = await vscode.window.showQuickPick(
        online.map((d) => ({ label: d.model, description: `${d.serial} (API ${d.apiLevel ?? '?'})`, serial: d.serial })),
        { placeHolder: 'Select Target Android Device' }
      );
      if (pick) state.setSelectedDeviceId(pick.serial);
    }),

    vscode.commands.registerCommand('androidStudio.buildApp', async () => {
      const mod = state.getActiveModule();
      if (!state.workspaceRoot || !mod) {
        vscode.window.showWarningMessage('No Android module detected in this workspace.');
        return;
      }
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Building :${mod.name} (${state.selectedVariant})...`,
          cancellable: true,
        },
        async (_p, token) => {
          const res = await gradle.assembleVariant(
            state.workspaceRoot!,
            mod.gradlePath,
            state.selectedVariant,
            token
          );
          if (res.success) {
            if (getExtensionConfig().kotlinLspAutoSyncAndroidWorkspace) {
              void lspManager.refreshAfterBuild();
            }
            vscode.window.showInformationMessage(`Build succeeded: :${mod.name} (${state.selectedVariant})`);
          } else {
            vscode.window.showErrorMessage('Gradle build failed. Check Problems or Android Gradle output.');
          }
        }
      );
    }),

    vscode.commands.registerCommand('androidStudio.runApp', async () => {
      const mod = state.getActiveModule();
      if (!state.workspaceRoot || !mod) {
        vscode.window.showWarningMessage('No Android module detected in this workspace.');
        return;
      }
      const serial = await ensureDevice();
      if (!serial) return;

      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Running :${mod.name} (${state.selectedVariant}) on ${serial}...`,
          cancellable: true,
        },
        async (progress, token) => {
          progress.report({ message: 'Installing APK via Gradle...' });
          const res = await gradle.installVariant(
            state.workspaceRoot!,
            mod.gradlePath,
            state.selectedVariant,
            serial,
            token
          );
          if (!res.success) {
            gradle.showOutput();
            vscode.window.showErrorMessage(`Gradle install failed: ${extractGradleFailureSummary(res.output)}`);
            return;
          }
          const pkg = mod.applicationId || mod.namespace;
          if (pkg) {
            progress.report({ message: `Launching ${pkg}...` });
            await adb.launchActivity(
              serial,
              pkg,
              mod.manifest?.launcherActivity,
              false,
              state.workspaceRoot
            );
            vscode.window.showInformationMessage(`Launched ${pkg} on ${serial}`);
            if (getExtensionConfig().kotlinLspAutoSyncAndroidWorkspace) {
              void lspManager.refreshAfterBuild();
            }
          }
        }
      );
    }),

    vscode.commands.registerCommand('androidStudio.debugApp', async () => {
      await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
        type: 'android-kotlin',
        name: 'Debug Android App',
        request: 'launch',
      });
    }),

    vscode.commands.registerCommand('androidStudio.attachDebugger', async () => {
      await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
        type: 'android-kotlin',
        name: 'Attach to Android Process',
        request: 'attach',
      });
    }),

    vscode.commands.registerCommand('androidStudio.cleanProject', async () => {
      if (!state.workspaceRoot) return;
      await gradle.clean(state.workspaceRoot);
    }),

    vscode.commands.registerCommand('androidStudio.runGradleTask', async (item?: GradleTreeItem) => {
      if (!state.workspaceRoot) return;
      let task = item?.taskCommand;
      if (!task) {
        task = await vscode.window.showInputBox({
          prompt: 'Enter Gradle task(s) to run (e.g., :app:assembleDebug)',
          value: `${state.getActiveModule()?.gradlePath ?? ':app'}:assembleDebug`,
        });
      }
      if (!task) return;
      await gradle.runTasks(state.workspaceRoot, task.split(/\s+/));
    }),

    vscode.commands.registerCommand('androidStudio.ensureGradleWrapper', async () => {
      const root = state.workspaceRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!root) {
        vscode.window.showWarningMessage('Open a Gradle / Android project folder first.');
        return;
      }
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'Downloading / Repairing Gradle Wrapper...',
          cancellable: false,
        },
        async () => {
          try {
            const res = await ensureGradleWrapper(root, { force: true });
            await syncProject();
            vscode.window.showInformationMessage(
              `Gradle Wrapper ready (Gradle ${res.gradleVersion}): ${res.downloaded.join(', ')}`
            );
          } catch (err) {
            vscode.window.showErrorMessage(
              `Failed to download Gradle Wrapper: ${err instanceof Error ? err.message : String(err)}`
            );
          }
        }
      );
    }),

    vscode.commands.registerCommand('androidStudio.selectAndroidSdk', async () => {
      await showAndroidSdkMenu(state, async () => {
        await syncProject();
        await refreshDevices();
      });
    }),

    vscode.commands.registerCommand('androidStudio.runUnitTest', async (testFilter?: string, docUri?: vscode.Uri) => {
      if (!state.workspaceRoot) return;
      let mod = state.getActiveModule();
      if (docUri && state.project) {
        const matched = state.project.modules.find((m) => pathStartsWith(docUri.fsPath, m.dir));
        if (matched) mod = matched;
      }
      if (!mod) return;
      await gradle.runUnitTest(state.workspaceRoot, mod.gradlePath, state.selectedVariant, testFilter);
    }),

    vscode.commands.registerCommand('androidStudio.debugUnitTest', async (testFilter?: string) => {
      if (!state.workspaceRoot) return;
      const mod = state.getActiveModule();
      if (!mod) return;
      const term = vscode.window.createTerminal({
        name: `Debug Test ${testFilter ?? ''}`,
        cwd: state.workspaceRoot,
        env: resolveAndroidEnvironment(state.workspaceRoot).env,
      });
      term.show();
      const cap = state.selectedVariant[0].toUpperCase() + state.selectedVariant.slice(1);
      const filterArg = testFilter ? ` --tests "${testFilter}"` : '';
      const wrapperCmd = process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew';
      term.sendText(`${wrapperCmd} ${mod.gradlePath}:test${cap}UnitTest${filterArg} --debug-jvm`);
    }),

    vscode.commands.registerCommand('androidStudio.refreshDevices', refreshDevices),

    vscode.commands.registerCommand('androidStudio.launchAvd', async (item?: DeviceTreeItem) => {
      const avdName = item?.avd?.name;
      if (!avdName) return;
      avd.launchAvd(avdName, { workspaceRoot: state.workspaceRoot });
      vscode.window.showInformationMessage(`Starting AVD ${avdName}...`);
      setTimeout(() => void refreshDevices(), 4000);
    }),

    vscode.commands.registerCommand('androidStudio.launchAvdCold', async (item?: DeviceTreeItem) => {
      if (!item?.avd) return;
      avd.launchAvd(item.avd.name, { coldBoot: true, workspaceRoot: state.workspaceRoot });
      setTimeout(() => void refreshDevices(), 4000);
    }),

    vscode.commands.registerCommand('androidStudio.wipeAvdData', async (item?: DeviceTreeItem) => {
      if (!item?.avd) return;
      const ok = await vscode.window.showWarningMessage(
        `Wipe all user data on emulator ${item.avd.displayName}?`,
        'Wipe & Boot',
        'Cancel'
      );
      if (ok !== 'Wipe & Boot') return;
      avd.launchAvd(item.avd.name, { wipeData: true, workspaceRoot: state.workspaceRoot });
      setTimeout(() => void refreshDevices(), 4000);
    }),

    vscode.commands.registerCommand('androidStudio.stopEmulator', async (item?: DeviceTreeItem) => {
      const serial = item?.device?.serial ?? state.getActiveDevice()?.serial;
      if (!serial) return;
      await avd.stopEmulator(serial, state.workspaceRoot);
      setTimeout(() => void refreshDevices(), 1500);
    }),

    vscode.commands.registerCommand('androidStudio.createAvd', async () => {
      const name = await vscode.window.showInputBox({
        prompt: 'New AVD Name (no spaces)',
        value: 'Pixel_9_API_35',
      });
      if (!name) return;
      const sysImg = await vscode.window.showInputBox({
        prompt: 'System Image ID (must be installed in SDK Manager)',
        value:
          process.arch === 'arm64'
            ? 'system-images;android-35;google_apis;arm64-v8a'
            : 'system-images;android-35;google_apis;x86_64',
      });
      if (!sysImg) return;
      try {
        await avd.createAvd(name.trim(), sysImg.trim(), 'pixel_9', state.workspaceRoot);
        await refreshDevices();
        vscode.window.showInformationMessage(`Created AVD ${name}`);
      } catch (err) {
        vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
      }
    }),

    vscode.commands.registerCommand('androidStudio.connectWifiAdb', async () => {
      const hostPort = await vscode.window.showInputBox({
        prompt: 'Enter device IP:Port (e.g., 192.168.1.42:5555)',
      });
      if (!hostPort) return;
      const msg = await adb.connectWifi(hostPort.trim(), state.workspaceRoot);
      vscode.window.showInformationMessage(msg);
      await refreshDevices();
    }),

    vscode.commands.registerCommand('androidStudio.pairWifiAdb', async () => {
      const hostPort = await vscode.window.showInputBox({
        prompt: 'Enter Wireless Debugging pairing IP:Port (e.g., 192.168.1.42:37123)',
      });
      if (!hostPort) return;
      const code = await vscode.window.showInputBox({ prompt: 'Enter 6-digit pairing code' });
      if (!code) return;
      const msg = await adb.pairWifi(hostPort.trim(), code.trim(), state.workspaceRoot);
      vscode.window.showInformationMessage(msg);
    }),

    vscode.commands.registerCommand('androidStudio.restartAdb', async () => {
      await adb.restartServer(state.workspaceRoot);
      await refreshDevices();
      vscode.window.showInformationMessage('ADB Server restarted.');
    }),

    vscode.commands.registerCommand('androidStudio.takeScreenshot', async (item?: DeviceTreeItem) => {
      const serial = item?.device?.serial ?? state.getActiveDevice()?.serial;
      if (!serial) return;
      const png = await adb.takeScreenshot(serial, state.workspaceRoot);
      const saveUri = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(path.join(os.homedir(), `android-screenshot-${Date.now()}.png`)),
        filters: { PNG: ['png'] },
      });
      if (saveUri) {
        await vscode.workspace.fs.writeFile(saveUri, png);
        await vscode.commands.executeCommand('vscode.open', saveUri);
      }
    }),

    vscode.commands.registerCommand('androidStudio.openAdbShell', (item?: DeviceTreeItem) => {
      const serial = item?.device?.serial ?? state.getActiveDevice()?.serial;
      if (!serial) return;
      const term = vscode.window.createTerminal({
        name: `ADB Shell (${serial})`,
        cwd: state.workspaceRoot,
        shellPath: adb.getAdbPath(state.workspaceRoot),
        shellArgs: ['-s', serial, 'shell'],
        env: resolveAndroidEnvironment(state.workspaceRoot).env,
      });
      term.show();
    }),

    vscode.commands.registerCommand('androidStudio.forceStopApp', async (item?: DeviceTreeItem) => {
      const serial = item?.device?.serial ?? state.getActiveDevice()?.serial;
      const pkg = state.getActiveModule()?.applicationId;
      if (!serial || !pkg) return;
      await adb.forceStop(serial, pkg, state.workspaceRoot);
      vscode.window.showInformationMessage(`Force-stopped ${pkg}`);
    }),

    vscode.commands.registerCommand('androidStudio.clearAppData', async (item?: DeviceTreeItem) => {
      const serial = item?.device?.serial ?? state.getActiveDevice()?.serial;
      const pkg = state.getActiveModule()?.applicationId;
      if (!serial || !pkg) return;
      await adb.clearAppData(serial, pkg, state.workspaceRoot);
      vscode.window.showInformationMessage(`Cleared app data for ${pkg}`);
    }),

    vscode.commands.registerCommand('androidStudio.sendDeepLink', async (item?: DeviceTreeItem) => {
      const serial = item?.device?.serial ?? state.getActiveDevice()?.serial;
      if (!serial) return;
      const uri = await vscode.window.showInputBox({ prompt: 'Enter Deep Link URI (e.g. myapp://profile/42)' });
      if (!uri) return;
      await adb.sendDeepLink(serial, uri.trim(), state.workspaceRoot);
    }),

    vscode.commands.registerCommand('androidStudio.toggleLayoutBounds', async () => {
      const serial = state.getActiveDevice()?.serial;
      if (!serial) return;
      const enabled = await adb.toggleLayoutBounds(serial, state.workspaceRoot);
      vscode.window.showInformationMessage(`Layout Bounds ${enabled ? 'enabled' : 'disabled'} on ${serial}`);
    }),

    vscode.commands.registerCommand('androidStudio.toggleDeviceDarkMode', async () => {
      const serial = state.getActiveDevice()?.serial;
      if (!serial) return;
      const dark = await adb.toggleDarkMode(serial, state.workspaceRoot);
      vscode.window.showInformationMessage(`Device Dark Mode: ${dark ? 'ON' : 'OFF'}`);
    }),

    vscode.commands.registerCommand('androidStudio.openLogcat', async () => {
      await vscode.commands.executeCommand('androidStudio.logcatView.focus');
    }),

    vscode.commands.registerCommand('androidStudio.openPreview', async (uri?: vscode.Uri, previewName?: string) => {
      await previewProvider.openPreview(uri, previewName);
    }),

    vscode.commands.registerCommand('androidStudio.openSdkManager', async () => {
      await sdkManagerWebview.open();
    }),

    vscode.commands.registerCommand('androidStudio.openBuildReleaseCenter', async () => {
      await buildReleaseWebview.open();
    }),

    vscode.commands.registerCommand('androidStudio.pairWifiAdbQr', async () => {
      await adbQrWebview.open();
    }),

    vscode.commands.registerCommand('androidStudio.reformatCode', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const doc = editor.document;
      const indentSize = getExtensionConfig().formattingIndentSize || 4;
      let edits: vscode.TextEdit[] = [];
      if (doc.languageId === 'kotlin' || doc.fileName.endsWith('.kt') || doc.fileName.endsWith('.kts')) {
        edits = formatKotlinDocument(doc, { tabSize: indentSize, insertSpaces: true });
      } else if (doc.languageId === 'xml' || doc.fileName.endsWith('.xml')) {
        const orig = doc.getText();
        const next = formatAndroidXml(orig, indentSize);
        if (next !== orig) {
          const last = doc.lineCount - 1;
          edits = [vscode.TextEdit.replace(new vscode.Range(0, 0, last, doc.lineAt(last).text.length), next)];
        }
      }
      if (edits.length > 0) {
        const wsEdit = new vscode.WorkspaceEdit();
        wsEdit.set(doc.uri, edits);
        await vscode.workspace.applyEdit(wsEdit);
      }
    }),

    vscode.commands.registerCommand('androidStudio.optimizeImports', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const doc = editor.document;
      if (doc.languageId !== 'kotlin' && !doc.fileName.endsWith('.kt')) return;
      const orig = doc.getText();
      const next = optimizeKotlinImports(orig);
      if (next !== orig) {
        const wsEdit = new vscode.WorkspaceEdit();
        const last = doc.lineCount - 1;
        wsEdit.replace(doc.uri, new vscode.Range(0, 0, last, doc.lineAt(last).text.length), next);
        await vscode.workspace.applyEdit(wsEdit);
      }
    }),

    vscode.commands.registerCommand('androidStudio.applyThemeAndFont', async () => {
      const choice = await vscode.window.showQuickPick(
        [
          { label: 'Android Studio Dark (New UI)', theme: 'Android Studio Dark (New UI)', font: "'JetBrains Mono', 'Fira Code', Consolas, monospace" },
          { label: 'Android Studio Darcula', theme: 'Android Studio Darcula', font: "'JetBrains Mono', 'Fira Code', Consolas, monospace" },
          { label: 'Android Studio Light (IntelliJ)', theme: 'Android Studio Light (IntelliJ)', font: "'JetBrains Mono', 'Fira Code', Consolas, monospace" },
          { label: 'Android Studio High Contrast', theme: 'Android Studio High Contrast', font: "'JetBrains Mono', 'Fira Code', Consolas, monospace" },
        ],
        { placeHolder: 'Select an Android Studio Theme & JetBrains Mono Font' }
      );
      if (!choice) return;
      await vscode.workspace.getConfiguration('workbench').update('colorTheme', choice.theme, vscode.ConfigurationTarget.Global);
      const applyFont = await vscode.window.showQuickPick(
        ['Yes — Apply JetBrains Mono / Android Studio font & ligatures', 'No — Keep my current editor font'],
        { placeHolder: 'Also apply Android Studio editor font & code ligatures?' }
      );
      if (applyFont?.startsWith('Yes')) {
        const edCfg = vscode.workspace.getConfiguration('editor');
        await edCfg.update('fontFamily', choice.font, vscode.ConfigurationTarget.Global);
        await edCfg.update('fontLigatures', true, vscode.ConfigurationTarget.Global);
        await edCfg.update('lineHeight', 1.5, vscode.ConfigurationTarget.Global);
      }
      vscode.window.showInformationMessage(`Applied ${choice.theme}.`);
    }),

    vscode.commands.registerCommand('androidStudio.installAndroidSdk', async () => {
      await sdkManagerWebview.open({ forceInstallView: true });
    }),

    vscode.commands.registerCommand('androidStudio.installJdk21', async () => {
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'Installing Eclipse Temurin JDK 21...',
          cancellable: false,
        },
        async (progress) => {
          try {
            const jdkHome = await installManagedJdk21(context.globalStorageUri.fsPath, (msg) => {
              const trimmed = msg.trim();
              if (trimmed) progress.report({ message: trimmed });
            });
            await vscode.workspace
              .getConfiguration('androidStudio')
              .update('jdkPath', jdkHome, vscode.ConfigurationTarget.Global);
            await syncProject();
            await lspManager.restart();
            vscode.window.showInformationMessage(`Installed JDK 21 and updated Kotlin LSP: ${jdkHome}`);
          } catch (err) {
            vscode.window.showErrorMessage(
              `Failed to install JDK 21: ${err instanceof Error ? err.message : String(err)}`
            );
          }
        }
      );
    }),

    vscode.commands.registerCommand('androidStudio.createProject', async () => {
      await runNewProjectWizard();
    }),

    vscode.commands.registerCommand('androidStudio.newComponent', async (arg?: { fsPath?: string } | vscode.Uri) => {
      await runNewComponentWizard(state, arg);
    }),

    vscode.commands.registerCommand('androidStudio.installKotlinLsp', async () => {
      await lspManager.promptAndInstall();
    }),

    vscode.commands.registerCommand('androidStudio.restartKotlinLsp', async () => {
      await lspManager.restart();
    }),

    vscode.commands.registerCommand('androidStudio.syncKotlinLsp', async () => {
      await lspManager.syncAndroidWorkspace(true);
    }),

    vscode.commands.registerCommand(
      'androidStudio.addGradleDependency',
      async (moduleDir?: string, dep?: KnownAndroidDependency) => {
        if (!moduleDir || !dep) return;
        const ktsPath = path.join(moduleDir, 'build.gradle.kts');
        const groovyPath = path.join(moduleDir, 'build.gradle');
        const isKts = fs.existsSync(ktsPath);
        const gradlePath = isKts ? ktsPath : fs.existsSync(groovyPath) ? groovyPath : undefined;
        if (!gradlePath) {
          vscode.window.showWarningMessage(`Could not find build.gradle(.kts) in ${moduleDir}`);
          return;
        }
        const current = fs.readFileSync(gradlePath, 'utf8');
        const res = insertGradleDependency(current, dep, isKts);
        if (res.added) {
          fs.writeFileSync(gradlePath, res.updated, 'utf8');
          vscode.window.showInformationMessage(
            `Added implementation("${res.coordinate}") to ${path.basename(gradlePath)}. Syncing Gradle...`
          );
          await syncProject();
          lastDepFingerprint = getDepFingerprint();
          await lspManager.syncAndroidWorkspace(true);
        } else {
          await lspManager.syncAndroidWorkspace(true);
        }
      }
    ),

    vscode.commands.registerCommand('androidStudio.kotlinLspMenu', async () => {
      await lspManager.showLspMenu();
    }),

    // Device File Explorer commands
    vscode.commands.registerCommand('androidStudio.refreshDeviceFiles', () => deviceFilesTree.refresh()),

    vscode.commands.registerCommand('androidStudio.openDeviceFile', async (node?: DeviceFileNode) => {
      const serial = state.getActiveDevice()?.serial;
      if (!serial || !node || node.isDir) return;
      try {
        const tmpDest = path.join(os.tmpdir(), `ag-android-${path.basename(node.devicePath)}`);
        await adb.pullFile(serial, node.devicePath, tmpDest, state.workspaceRoot, node.runAsPackage);
        await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(tmpDest));
      } catch (err) {
        vscode.window.showErrorMessage(
          `Failed to open ${node.devicePath}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),

    vscode.commands.registerCommand('androidStudio.pullDeviceFile', async (node?: DeviceFileNode) => {
      const serial = state.getActiveDevice()?.serial;
      if (!serial || !node) return;
      const saveUri = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(path.join(os.homedir(), path.basename(node.devicePath))),
      });
      if (!saveUri) return;
      try {
        await adb.pullFile(serial, node.devicePath, saveUri.fsPath, state.workspaceRoot, node.runAsPackage);
        vscode.window.showInformationMessage(`Pulled to ${saveUri.fsPath}`);
      } catch (err) {
        vscode.window.showErrorMessage(
          `Failed to pull ${node.devicePath}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),

    vscode.commands.registerCommand('androidStudio.pushDeviceFile', async (node?: DeviceFileNode) => {
      const serial = state.getActiveDevice()?.serial;
      if (!serial || !node) return;
      const picked = await vscode.window.showOpenDialog({ canSelectMany: false });
      if (!picked || !picked[0]) return;
      const dest = `${node.devicePath.replace(/\/$/, '')}/${path.basename(picked[0].fsPath)}`;
      try {
        await adb.pushFile(serial, picked[0].fsPath, dest, state.workspaceRoot, node.runAsPackage);
        deviceFilesTree.refresh();
      } catch (err) {
        vscode.window.showErrorMessage(
          `Failed to push to ${dest}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),

    vscode.commands.registerCommand('androidStudio.deleteDeviceFile', async (node?: DeviceFileNode) => {
      const serial = state.getActiveDevice()?.serial;
      if (!serial || !node) return;
      const ok = await vscode.window.showWarningMessage(
        `Delete ${node.devicePath} on device?`,
        'Delete',
        'Cancel'
      );
      if (ok !== 'Delete') return;
      try {
        await adb.deleteFile(serial, node.devicePath, node.isDir, state.workspaceRoot, node.runAsPackage);
        deviceFilesTree.refresh();
      } catch (err) {
        vscode.window.showErrorMessage(
          `Failed to delete ${node.devicePath}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),

    vscode.commands.registerCommand('androidStudio.mkdirDevice', async (node?: DeviceFileNode) => {
      const serial = state.getActiveDevice()?.serial;
      if (!serial || !node) return;
      const folderName = await vscode.window.showInputBox({ prompt: 'New directory name on device' });
      if (!folderName) return;
      try {
        await adb.makeDir(
          serial,
          `${node.devicePath.replace(/\/$/, '')}/${folderName.trim()}`,
          state.workspaceRoot,
          node.runAsPackage
        );
        deviceFilesTree.refresh();
      } catch (err) {
        vscode.window.showErrorMessage(
          `Failed to create directory: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    })
  );

  const getDepFingerprint = (): string => {
    if (!state.workspaceRoot || !state.project) return '';
    return computeDependencyFingerprint(
      state.workspaceRoot,
      state.project.modules.map((m) => m.dir)
    );
  };
  let lastDepFingerprint = '';
  let depSyncTimer: NodeJS.Timeout | undefined;

  const handleGradleFileEvent = async () => {
    await syncProject();
    const nextFp = getDepFingerprint();
    if (nextFp && nextFp !== lastDepFingerprint) {
      lastDepFingerprint = nextFp;
      if (getExtensionConfig().kotlinLspAutoSyncAndroidWorkspace) {
        if (depSyncTimer) clearTimeout(depSyncTimer);
        depSyncTimer = setTimeout(() => {
          void lspManager.syncOnDependencyChange();
        }, 2000);
      }
    }
  };

  // Watch Gradle / Version Catalog / Manifest / Settings changes to re-sync automatically
  const gradleWatcher = vscode.workspace.createFileSystemWatcher(
    '**/{build.gradle,build.gradle.kts,settings.gradle,settings.gradle.kts,libs.versions.toml,AndroidManifest.xml,local.properties}'
  );
  const resWatcher = vscode.workspace.createFileSystemWatcher('**/src/main/res/**');
  state.on('classpathSynced', () => intelliSenseProvider.invalidateClasspathCache());
  state.on('projectChanged', () => intelliSenseProvider.invalidateClasspathCache());
  context.subscriptions.push(
    gradleWatcher,
    resWatcher,
    { dispose: () => { if (depSyncTimer) clearTimeout(depSyncTimer); } },
    resWatcher.onDidChange(() => intelliSenseProvider.invalidateCache()),
    resWatcher.onDidCreate(() => intelliSenseProvider.invalidateCache()),
    resWatcher.onDidDelete(() => intelliSenseProvider.invalidateCache()),
    gradleWatcher.onDidChange(() => void handleGradleFileEvent()),
    gradleWatcher.onDidCreate(() => void handleGradleFileEvent()),
    gradleWatcher.onDidDelete(() => void handleGradleFileEvent()),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.fileName.endsWith('.kt')) {
        intelliSenseProvider.invalidateClasspathCache();
      }
    }),
    vscode.workspace.onDidChangeConfiguration((ev) => {
      if (ev.affectsConfiguration('androidStudio.sdkPath') || ev.affectsConfiguration('androidStudio.jdkPath')) {
        void syncProject();
        void refreshDevices();
      }
      if (
        ev.affectsConfiguration('androidStudio.formatting.provider') ||
        ev.affectsConfiguration('androidStudio.formatting.indentSize') ||
        ev.affectsConfiguration('androidStudio.kotlinLsp.jvmTarget')
      ) {
        void lspManager.restart();
      }
    })
  );

  await syncProject();
  lastDepFingerprint = getDepFingerprint();
  await refreshDevices();
  void lspManager.start();

  // Periodic lightweight device refresh
  const deviceTimer = setInterval(() => {
    void refreshDevices();
  }, 8000);
  context.subscriptions.push({ dispose: () => clearInterval(deviceTimer) });
}

export function deactivate(): void {
  // Disposables are cleaned up via context.subscriptions
}

