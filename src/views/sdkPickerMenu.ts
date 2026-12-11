import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  discoverAndroidSdkCandidates,
  listInstalledAndroidPlatforms,
  updateModuleCompileSdk,
  writeLocalPropertiesSdkDir,
} from '../android/sdkSelector';
import { getExtensionConfig } from '../core/config';
import { resolveAndroidEnvironment } from '../core/environment';
import { AndroidStudioState } from '../core/state';
import { pathsEqual } from '../core/windowsShell';

interface SdkMenuItem extends vscode.QuickPickItem {
  actionType?:
    | 'setApi'
    | 'switchSdk'
    | 'browseSdk'
    | 'openSdkManager'
    | 'installSdkFresh'
    | 'installJdk21'
    | 'browseJdk';
  apiLevel?: number;
  sdkDir?: string;
}

export async function showAndroidSdkMenu(
  state: AndroidStudioState,
  onAfterChange: () => Promise<void>
): Promise<void> {
  const cfg = getExtensionConfig();
  const envInfo = resolveAndroidEnvironment(state.workspaceRoot);
  const currentSdk = envInfo.sdkPath;
  const installedPlatforms = listInstalledAndroidPlatforms(currentSdk);
  const candidates = discoverAndroidSdkCandidates(state.workspaceRoot, cfg.sdkPath || undefined);
  const mod = state.getActiveModule();
  const currentCompileSdk = mod?.compileSdk;

  const items: SdkMenuItem[] = [];

  // Section 1: Installed API levels in the active SDK
  items.push({
    label: currentSdk
      ? `Installed Android APIs (${currentSdk})`
      : 'Installed Android APIs (No SDK configured)',
    kind: vscode.QuickPickItemKind.Separator,
  });

  if (installedPlatforms.length > 0) {
    for (const p of installedPlatforms) {
      const isProjectSdk = currentCompileSdk === p.apiLevel;
      items.push({
        label: `${isProjectSdk ? '$(check) ' : '$(library) '}API ${p.apiLevel} (${p.id})`,
        description: isProjectSdk
          ? `Active in :${mod?.name ?? 'app'}`
          : mod
            ? `Switch :${mod.name} compileSdk to ${p.apiLevel}`
            : undefined,
        detail: p.label,
        actionType: 'setApi',
        apiLevel: p.apiLevel,
      });
    }
  } else {
    items.push({
      label: '$(warning) No Android platforms found in current SDK',
      description: 'Open SDK Manager or select another SDK folder below',
      actionType: 'openSdkManager',
    });
  }

  // Section 2: Switch Android SDK directory
  items.push({
    label: 'Switch Android SDK Folder',
    kind: vscode.QuickPickItemKind.Separator,
  });

  for (const c of candidates) {
    const isCurrent = Boolean(currentSdk && pathsEqual(path.resolve(currentSdk), c.path));
    const apisText =
      c.platforms.length > 0
        ? c.platforms.map((p) => `API ${p.apiLevel}`).join(', ')
        : 'no platforms';
    items.push({
      label: `${isCurrent ? '$(check) ' : '$(folder) '}${c.path}`,
      description: `${c.source} • ${apisText}`,
      actionType: 'switchSdk',
      sdkDir: c.path,
    });
  }

  items.push({
    label: '$(folder-opened) Browse for Android SDK folder...',
    description: 'Select a custom Android SDK directory on this machine',
    actionType: 'browseSdk',
  });

  // Section 3: Tools & JDK
  items.push({
    label: 'SDK & JDK Tools',
    kind: vscode.QuickPickItemKind.Separator,
  });

  items.push({
    label: '$(cloud-download) Install Android SDK Automatically...',
    description: 'Download Android Command-line Tools, Platform Tools & API 35/34 into this PC',
    actionType: 'installSdkFresh',
  });

  items.push({
    label: '$(tools) Open Android SDK Manager',
    description: 'Install or uninstall Android SDK platforms, build-tools & system images',
    actionType: 'openSdkManager',
  });

  items.push({
    label: '$(coffee) Install Compatible JDK 21 (Temurin)...',
    description: 'Fixes Kotlin LSP / Gradle crashes on JDK 24/25',
    actionType: 'installJdk21',
  });

  items.push({
    label: '$(folder-opened) Select JDK / JBR Folder...',
    description: envInfo.jdkPath
      ? `Current: ${envInfo.jdkPath}${envInfo.jdkVersion ? ` (${envInfo.jdkVersion})` : ''}`
      : 'Not detected — select JDK 17/21',
    actionType: 'browseJdk',
  });

  const picked = await vscode.window.showQuickPick(items, {
    title: 'Android SDK & API Version',
    placeHolder: currentCompileSdk
      ? `Module :${mod?.name} requires compileSdk ${currentCompileSdk}`
      : 'Select an installed Android API level or SDK folder',
    matchOnDescription: true,
    matchOnDetail: true,
  });

  if (!picked || !picked.actionType) return;

  if (picked.actionType === 'openSdkManager') {
    await vscode.commands.executeCommand('androidStudio.openSdkManager');
    return;
  }

  if (picked.actionType === 'installSdkFresh') {
    await vscode.commands.executeCommand('androidStudio.installAndroidSdk');
    return;
  }

  if (picked.actionType === 'installJdk21') {
    await vscode.commands.executeCommand('androidStudio.installJdk21');
    return;
  }

  if (picked.actionType === 'browseJdk') {
    const dir = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      title: 'Select JDK / JetBrains Runtime (JBR) Home Folder',
    });
    if (dir && dir[0]) {
      const target = vscode.workspace.workspaceFolders?.length
        ? vscode.ConfigurationTarget.Workspace
        : vscode.ConfigurationTarget.Global;
      await vscode.workspace.getConfiguration('androidStudio').update('jdkPath', dir[0].fsPath, target);
      await onAfterChange();
      vscode.window.showInformationMessage(`JDK path set to ${dir[0].fsPath}`);
    }
    return;
  }

  if (picked.actionType === 'browseSdk' || picked.actionType === 'switchSdk') {
    let chosenDir = picked.sdkDir;
    if (picked.actionType === 'browseSdk') {
      const dir = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        title: 'Select Android SDK Directory',
      });
      if (!dir || !dir[0]) return;
      chosenDir = dir[0].fsPath;
    }
    if (!chosenDir) return;

    const target = vscode.workspace.workspaceFolders?.length
      ? vscode.ConfigurationTarget.Workspace
      : vscode.ConfigurationTarget.Global;
    await vscode.workspace.getConfiguration('androidStudio').update('sdkPath', chosenDir, target);

    if (state.workspaceRoot) {
      writeLocalPropertiesSdkDir(state.workspaceRoot, chosenDir);
    }

    await onAfterChange();
    const apis = listInstalledAndroidPlatforms(chosenDir).map((p) => p.apiLevel);
    vscode.window.showInformationMessage(
      `Android SDK set to ${chosenDir}${apis.length ? ` (APIs: ${apis.join(', ')})` : ''}`
    );
    return;
  }

  if (picked.actionType === 'setApi' && picked.apiLevel) {
    if (!mod) {
      vscode.window.showInformationMessage(`Active SDK has API ${picked.apiLevel} installed.`);
      return;
    }

    const scopeChoice = await vscode.window.showQuickPick(
      [
        {
          label: `Update compileSdk = ${picked.apiLevel} only`,
          description: `Recommended to keep existing targetSdk (${mod.targetSdk ?? 'unchanged'})`,
          updateTarget: false,
        },
        {
          label: `Update compileSdk = ${picked.apiLevel} and targetSdk = ${picked.apiLevel}`,
          description: `Updates both compileSdk and targetSdk in :${mod.name}`,
          updateTarget: true,
        },
      ],
      { placeHolder: `Apply Android API ${picked.apiLevel} to module :${mod.name}?` }
    );
    if (!scopeChoice) return;

    const ktsPath = path.join(mod.dir, 'build.gradle.kts');
    const groovyPath = path.join(mod.dir, 'build.gradle');
    const gradleFile = fs.existsSync(ktsPath) ? ktsPath : fs.existsSync(groovyPath) ? groovyPath : undefined;
    if (!gradleFile) {
      vscode.window.showWarningMessage(`Could not find build.gradle(.kts) for module :${mod.name}`);
      return;
    }

    const updated = updateModuleCompileSdk(gradleFile, picked.apiLevel, scopeChoice.updateTarget);
    if (updated) {
      await onAfterChange();
      vscode.window.showInformationMessage(
        `Updated :${mod.name} (${path.basename(gradleFile)}) to Android API ${picked.apiLevel}.`
      );
    } else {
      vscode.window.showInformationMessage(
        `No numeric compileSdk entry was modified in ${path.basename(gradleFile)} (it may use a version catalog or already be ${picked.apiLevel}).`
      );
    }
  }
}

