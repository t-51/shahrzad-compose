import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { AndroidStudioState } from '../core/state';
import { buildComponentContent, ComponentKind, inferPackageFromDir } from './templates';

export async function runNewComponentWizard(
  state: AndroidStudioState,
  targetArg?: { fsPath?: string } | vscode.Uri
): Promise<void> {
  const kindPick = await vscode.window.showQuickPick(
    [
      { label: '$(device-mobile) Jetpack Compose Screen + @Preview', componentType: 'compose-screen' as ComponentKind },
      { label: '$(symbol-class) ViewModel (StateFlow)', componentType: 'viewmodel' as ComponentKind },
      { label: '$(window) ComponentActivity (Compose)', componentType: 'activity' as ComponentKind },
      { label: '$(layers) Fragment', componentType: 'fragment' as ComponentKind },
      { label: '$(gear) Android Service', componentType: 'service' as ComponentKind },
      { label: '$(radio-tower) BroadcastReceiver', componentType: 'receiver' as ComponentKind },
      { label: '$(file-code) XML Layout Resource', componentType: 'xml-layout' as ComponentKind },
    ],
    { placeHolder: 'Select Android / Kotlin component to generate' }
  );
  if (!kindPick) return;

  const defaultName =
    kindPick.componentType === 'compose-screen'
      ? 'ProfileScreen'
      : kindPick.componentType === 'viewmodel'
        ? 'ProfileViewModel'
        : kindPick.componentType === 'activity'
          ? 'DetailActivity'
          : kindPick.componentType === 'fragment'
            ? 'DetailFragment'
            : kindPick.componentType === 'service'
              ? 'SyncService'
              : kindPick.componentType === 'receiver'
                ? 'BootReceiver'
                : 'fragment_detail';

  const name = await vscode.window.showInputBox({
    prompt: 'Enter component name',
    value: defaultName,
    validateInput: (v) => (v.trim().length > 0 ? undefined : 'Name is required'),
  });
  if (!name) return;

  let baseDir: string | undefined;
  if (targetArg instanceof vscode.Uri) {
    baseDir = fs.statSync(targetArg.fsPath).isDirectory() ? targetArg.fsPath : path.dirname(targetArg.fsPath);
  } else if (targetArg?.fsPath) {
    baseDir = fs.statSync(targetArg.fsPath).isDirectory() ? targetArg.fsPath : path.dirname(targetArg.fsPath);
  } else if (vscode.window.activeTextEditor) {
    baseDir = path.dirname(vscode.window.activeTextEditor.document.fileName);
  } else {
    const mod = state.getActiveModule();
    if (mod) {
      const pkgRel = (mod.namespace ?? 'com.example.app').replace(/\./g, path.sep);
      const ktDir = path.join(mod.dir, 'src', 'main', 'kotlin', pkgRel);
      const jvDir = path.join(mod.dir, 'src', 'main', 'java', pkgRel);
      baseDir = fs.existsSync(ktDir) ? ktDir : jvDir;
    }
  }

  if (!baseDir) {
    vscode.window.showErrorMessage('Select a target folder inside an Android module first.');
    return;
  }

  if (kindPick.componentType === 'xml-layout') {
    const mod = state.getActiveModule();
    if (mod) {
      baseDir = path.join(mod.dir, 'src', 'main', 'res', 'layout');
    }
  }

  const pkg = inferPackageFromDir(baseDir) ?? state.getActiveModule()?.namespace ?? 'com.example.app';
  const generated = buildComponentContent(kindPick.componentType, name.trim(), pkg);
  const fullPath = path.join(baseDir, generated.fileName);

  if (fs.existsSync(fullPath)) {
    const overwrite = await vscode.window.showWarningMessage(
      `${generated.fileName} already exists. Overwrite?`,
      'Overwrite',
      'Cancel'
    );
    if (overwrite !== 'Overwrite') return;
  }

  fs.mkdirSync(baseDir, { recursive: true });
  fs.writeFileSync(fullPath, generated.content, 'utf8');
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(fullPath));
  await vscode.window.showTextDocument(doc);
}
