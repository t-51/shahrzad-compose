import * as vscode from 'vscode';
import { AndroidStudioState } from '../core/state';

export class StatusBarManager implements vscode.Disposable {
  private readonly deviceItem: vscode.StatusBarItem;
  private readonly variantItem: vscode.StatusBarItem;
  private readonly sdkItem: vscode.StatusBarItem;
  private readonly runItem: vscode.StatusBarItem;
  private readonly debugItem: vscode.StatusBarItem;
  private readonly buildItem: vscode.StatusBarItem;
  private readonly lspItem: vscode.StatusBarItem;

  constructor(private readonly state: AndroidStudioState) {
    this.deviceItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 105);
    this.deviceItem.command = 'androidStudio.selectDevice';

    this.variantItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 104);
    this.variantItem.command = 'androidStudio.selectVariant';

    this.sdkItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 103.5);
    this.sdkItem.command = 'androidStudio.selectAndroidSdk';

    this.runItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 103);
    this.runItem.command = 'androidStudio.runApp';
    this.runItem.text = '$(play) Run';
    this.runItem.tooltip = 'Build, Install & Launch Android App';

    this.debugItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 102);
    this.debugItem.command = 'androidStudio.debugApp';
    this.debugItem.text = '$(debug-alt) Debug';
    this.debugItem.tooltip = 'Debug Android App (JDWP)';

    this.buildItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 101);
    this.buildItem.command = 'androidStudio.buildApp';
    this.buildItem.text = '$(tools)';
    this.buildItem.tooltip = 'Assemble Android APK';

    this.lspItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 95);
    this.lspItem.command = 'androidStudio.kotlinLspMenu';

    this.state.on('projectChanged', () => this.update());
    this.state.on('selectionChanged', () => this.update());
    this.state.on('devicesChanged', () => this.update());
    this.state.on('sdkChanged', () => this.update());
    this.state.on('lspChanged', () => this.update());

    this.update();
  }

  update(): void {
    const isAndroid = Boolean(this.state.project);
    if (isAndroid) {
      const mod = this.state.getActiveModule();
      const dev = this.state.getActiveDevice();

      this.deviceItem.text = dev
        ? `$(device-mobile) ${dev.model}`
        : '$(device-mobile) No Device';
      this.deviceItem.tooltip = dev ? `Target: ${dev.serial}` : 'Click to select or launch an Android device';

      this.variantItem.text = `$(package) ${mod?.name ?? 'app'}:${this.state.selectedVariant}`;
      this.variantItem.tooltip = 'Click to switch Gradle Build Variant';

      const installedApis = this.state.installedPlatforms.map((p) => p.apiLevel);
      const installedSummary = installedApis.length > 0 ? installedApis.join(', ') : 'none';
      if (!this.state.sdkPath) {
        this.sdkItem.text = '$(warning) No Android SDK';
        this.sdkItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
        this.sdkItem.tooltip = 'Android SDK not found — Click to select SDK folder';
      } else if (this.state.isCompileSdkMissing()) {
        this.sdkItem.text = `$(warning) SDK: API ${mod?.compileSdk} missing`;
        this.sdkItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
        this.sdkItem.tooltip = `SDK: ${this.state.sdkPath}\nInstalled APIs: ${installedSummary}\nClick to switch API or SDK folder`;
      } else {
        const displayApi = mod?.compileSdk ?? installedApis[0];
        this.sdkItem.text = displayApi ? `$(library) SDK: API ${displayApi}` : '$(library) Android SDK';
        this.sdkItem.backgroundColor = undefined;
        this.sdkItem.tooltip = `SDK: ${this.state.sdkPath}\nInstalled APIs: ${installedSummary}\nClick to switch Android SDK / API version`;
      }

      this.deviceItem.show();
      this.variantItem.show();
      this.sdkItem.show();
      this.runItem.show();
      this.debugItem.show();
      this.buildItem.show();
    } else {
      this.deviceItem.hide();
      this.variantItem.hide();
      this.sdkItem.hide();
      this.runItem.hide();
      this.debugItem.hide();
      this.buildItem.hide();
    }

    const lsp = this.state.lspStatus;
    const icon =
      lsp.state === 'running' || lsp.state === 'external'
        ? '$(check)'
        : lsp.state === 'starting'
          ? '$(sync~spin)'
          : lsp.state === 'error'
            ? '$(error)'
            : '$(warning)';
    this.lspItem.text = `${icon} ${lsp.label}`;
    this.lspItem.tooltip = lsp.detail || 'Click to install or configure Kotlin Language Server';
    if (isAndroid || vscode.window.activeTextEditor?.document.languageId === 'kotlin') {
      this.lspItem.show();
    } else {
      this.lspItem.hide();
    }
  }

  dispose(): void {
    this.deviceItem.dispose();
    this.variantItem.dispose();
    this.sdkItem.dispose();
    this.runItem.dispose();
    this.debugItem.dispose();
    this.buildItem.dispose();
    this.lspItem.dispose();
  }
}

