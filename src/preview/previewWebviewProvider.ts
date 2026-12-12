import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { AdbService } from '../android/adbService';
import { getExtensionConfig, PreviewDevicePreset } from '../core/config';
import { AndroidStudioState } from '../core/state';
import { ComposePreviewDefinition, parseComposePreviews } from './composePreviewParser';
import {
  findResDirForLayout,
  loadAndroidResources,
  parseAndroidXmlLayout,
  PreviewNode,
} from './xmlLayoutParser';

const DEVICE_PRESETS: Record<PreviewDevicePreset, { width: number; height: number; label: string }> = {
  pixel9: { width: 390, height: 844, label: 'Google Pixel 9' },
  pixel9pro: { width: 412, height: 892, label: 'Google Pixel 9 Pro XL' },
  pixelFold: { width: 640, height: 740, label: 'Google Pixel Fold' },
  pixelTablet: { width: 820, height: 560, label: 'Google Pixel Tablet' },
  galaxyS24Ultra: { width: 412, height: 915, label: 'Samsung Galaxy S24 Ultra' },
  galaxyS24: { width: 360, height: 780, label: 'Samsung Galaxy S24' },
  galaxyZFold6: { width: 680, height: 820, label: 'Samsung Galaxy Z Fold 6' },
  galaxyA55: { width: 384, height: 854, label: 'Samsung Galaxy A55' },
  xiaomi14Ultra: { width: 412, height: 915, label: 'Xiaomi 14 Ultra' },
  redmiNote13Pro: { width: 393, height: 873, label: 'Redmi Note 13 Pro' },
  iphone16ProMax: { width: 440, height: 956, label: 'iPhone 16 Pro Max' },
  iphone16: { width: 393, height: 852, label: 'iPhone 16' },
  iphoneSE: { width: 375, height: 667, label: 'iPhone SE' },
};

export class AndroidPreviewWebviewProvider implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private activeDocumentUri: vscode.Uri | undefined;
  private selectedComposeIndex = 0;
  private darkTheme = false;
  private themeExplicitlyToggled = false;
  private landscape = false;
  private devicePreset: PreviewDevicePreset = getExtensionConfig().previewDefaultDevice;
  private zoom = 100;
  private deviceSnapshotDataUrl: string | undefined;
  private streaming = false;
  private streamTimer: NodeJS.Timeout | undefined;
  private streamInFlight = false;
  private refreshTimer: NodeJS.Timeout | undefined;
  private highlightTimer: NodeJS.Timeout | undefined;
  private readonly highlightDecoration = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: 'rgba(61, 220, 132, 0.22)',
    borderWidth: '0 0 0 3px',
    borderStyle: 'solid',
    borderColor: '#3DDC84',
    overviewRulerColor: '#3DDC84',
    overviewRulerLane: vscode.OverviewRulerLane.Full,
  });
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly state: AndroidStudioState,
    private readonly adb: AdbService
  ) {
    this.disposables.push(
      this.highlightDecoration,
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (!this.panel || !editor) return;
        const lang = editor.document.languageId;
        if (lang === 'xml' || lang === 'kotlin') {
          this.activeDocumentUri = editor.document.uri;
          this.selectedComposeIndex = 0;
          if (!this.streaming) {
            this.deviceSnapshotDataUrl = undefined;
            this.renderFromDocument(editor.document);
          }
        }
      }),
      vscode.workspace.onDidChangeTextDocument((ev) => {
        if (!this.panel || this.streaming || !getExtensionConfig().previewAutoRefresh) return;
        const isActive = this.activeDocumentUri?.toString() === ev.document.uri.toString();
        const isProjectResource = ev.document.languageId === 'kotlin' || ev.document.languageId === 'xml';
        if (isActive || isProjectResource) {
          if (this.refreshTimer) clearTimeout(this.refreshTimer);
          this.refreshTimer = setTimeout(() => {
            void this.refreshCurrent();
          }, 250);
        }
      })
    );
  }

  dispose(): void {
    this.stopStreamLoop();
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    if (this.highlightTimer) clearTimeout(this.highlightTimer);
    this.panel?.dispose();
    for (const d of this.disposables) d.dispose();
  }

  async openPreview(targetUri?: vscode.Uri, focusPreviewName?: string): Promise<void> {
    const doc = targetUri
      ? await vscode.workspace.openTextDocument(targetUri)
      : vscode.window.activeTextEditor?.document;

    if (!doc) {
      vscode.window.showInformationMessage('Open an Android XML layout or Jetpack Compose .kt file first.');
      return;
    }

    this.activeDocumentUri = doc.uri;
    this.stopStreamLoop();
    this.deviceSnapshotDataUrl = undefined;

    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel(
        'androidStudio.preview',
        'Android UI Preview',
        vscode.ViewColumn.Beside,
        {
          enableScripts: true,
          retainContextWhenHidden: true,
        }
      );

      this.panel.onDidDispose(() => {
        this.stopStreamLoop();
        this.panel = undefined;
      });

      this.panel.webview.onDidReceiveMessage(async (msg) => {
        await this.handleMessage(msg);
      });
    } else {
      this.panel.reveal(vscode.ViewColumn.Beside, true);
    }

    if (focusPreviewName && doc.languageId === 'kotlin') {
      const previews = parseComposePreviews(doc.getText(), this.collectModuleKotlinSources(doc.fileName));
      const idx = previews.findIndex((p) => p.functionName === focusPreviewName || p.previewName === focusPreviewName);
      if (idx >= 0) this.selectedComposeIndex = idx;
    }

    this.renderFromDocument(doc);
  }

  private async handleMessage(msg: Record<string, unknown>): Promise<void> {
    switch (msg.type) {
      case 'jumpToLine': {
        const line = Math.max(1, Number(msg.line ?? 1));
        if (!this.activeDocumentUri) return;
        const doc = await vscode.workspace.openTextDocument(this.activeDocumentUri);
        const editor = await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
        const lineIdx = Math.min(doc.lineCount - 1, line - 1);
        const lineRange = doc.lineAt(lineIdx).range;
        editor.selection = new vscode.Selection(lineRange.start, lineRange.end);
        editor.revealRange(lineRange, vscode.TextEditorRevealType.InCenter);
        editor.setDecorations(this.highlightDecoration, [lineRange]);
        if (this.highlightTimer) clearTimeout(this.highlightTimer);
        this.highlightTimer = setTimeout(() => {
          editor.setDecorations(this.highlightDecoration, []);
        }, 5000);
        break;
      }
      case 'selectPreview':
        this.selectedComposeIndex = Number(msg.index ?? 0);
        this.themeExplicitlyToggled = false;
        this.stopStreamLoop();
        this.deviceSnapshotDataUrl = undefined;
        await this.refreshCurrent();
        break;
      case 'setDevice':
        this.devicePreset = String(msg.device ?? 'pixel9') as PreviewDevicePreset;
        await this.refreshCurrent();
        break;
      case 'toggleTheme':
        this.darkTheme = !this.darkTheme;
        this.themeExplicitlyToggled = true;
        await this.refreshCurrent();
        break;
      case 'toggleOrientation':
        this.landscape = !this.landscape;
        await this.refreshCurrent();
        break;
      case 'setZoom': {
        const nextZoom = Number(msg.zoom ?? 100);
        this.zoom = Math.max(25, Math.min(200, nextZoom));
        await this.refreshCurrent();
        break;
      }
      case 'zoomIn':
        this.zoom = Math.min(200, this.zoom + 15);
        await this.refreshCurrent();
        break;
      case 'zoomOut':
        this.zoom = Math.max(25, this.zoom - 15);
        await this.refreshCurrent();
        break;
      case 'refresh':
        this.stopStreamLoop();
        this.deviceSnapshotDataUrl = undefined;
        await this.refreshCurrent();
        break;
      case 'captureDevice': {
        this.stopStreamLoop();
        const device = this.state.getActiveDevice();
        if (!device || device.state !== 'device') {
          vscode.window.showWarningMessage('Connect or launch an Android device/emulator first.');
          return;
        }
        try {
          const png = await this.adb.takeScreenshot(device.serial, this.state.workspaceRoot);
          this.deviceSnapshotDataUrl = `data:image/png;base64,${png.toString('base64')}`;
          await this.refreshCurrent();
        } catch (err) {
          vscode.window.showErrorMessage(`Screenshot failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        break;
      }
      case 'toggleStream': {
        if (this.streaming) {
          this.stopStreamLoop();
          this.deviceSnapshotDataUrl = undefined;
          await this.refreshCurrent();
        } else {
          await this.startStream();
        }
        break;
      }
      case 'tapDevice': {
        const device = this.state.getActiveDevice();
        if (!device || device.state !== 'device') return;
        const x = Number(msg.x ?? 0);
        const y = Number(msg.y ?? 0);
        try {
          await this.adb.sendTap(device.serial, x, y, this.state.workspaceRoot);
          void this.captureSingleStreamFrame(device.serial);
        } catch {
          // Ignore transient tap failure
        }
        break;
      }
      case 'swipeDevice': {
        const device = this.state.getActiveDevice();
        if (!device || device.state !== 'device') return;
        const x1 = Number(msg.x1 ?? 0);
        const y1 = Number(msg.y1 ?? 0);
        const x2 = Number(msg.x2 ?? 0);
        const y2 = Number(msg.y2 ?? 0);
        try {
          await this.adb.sendSwipe(device.serial, x1, y1, x2, y2, 250, this.state.workspaceRoot);
          void this.captureSingleStreamFrame(device.serial);
        } catch {
          // Ignore transient swipe failure
        }
        break;
      }
      case 'keyDevice': {
        const device = this.state.getActiveDevice();
        if (!device || device.state !== 'device') return;
        const keyCode = Number(msg.keyCode ?? 4);
        try {
          await this.adb.sendKeyEvent(device.serial, keyCode, this.state.workspaceRoot);
          void this.captureSingleStreamFrame(device.serial);
        } catch {
          // Ignore transient key failure
        }
        break;
      }
      case 'clearSnapshot':
        this.stopStreamLoop();
        this.deviceSnapshotDataUrl = undefined;
        await this.refreshCurrent();
        break;
    }
  }

  private async startStream(): Promise<void> {
    const device = this.state.getActiveDevice();
    if (!device || device.state !== 'device') {
      vscode.window.showWarningMessage('Connect or launch an Android device/emulator first.');
      return;
    }
    this.streaming = true;
    try {
      const png = await this.adb.takeScreenshot(device.serial, this.state.workspaceRoot);
      this.deviceSnapshotDataUrl = `data:image/png;base64,${png.toString('base64')}`;
    } catch (err) {
      this.streaming = false;
      vscode.window.showErrorMessage(`Live stream failed: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    await this.refreshCurrent();
    this.scheduleNextStreamFrame();
  }

  private stopStreamLoop(): void {
    this.streaming = false;
    if (this.streamTimer) {
      clearTimeout(this.streamTimer);
      this.streamTimer = undefined;
    }
  }

  private scheduleNextStreamFrame(): void {
    if (!this.streaming || !this.panel) return;
    this.streamTimer = setTimeout(async () => {
      if (!this.streaming || !this.panel) return;
      const device = this.state.getActiveDevice();
      if (!device || device.state !== 'device') {
        this.stopStreamLoop();
        await this.refreshCurrent();
        return;
      }
      await this.captureSingleStreamFrame(device.serial);
      this.scheduleNextStreamFrame();
    }, 350);
  }

  private async captureSingleStreamFrame(serial: string): Promise<void> {
    if (this.streamInFlight || !this.panel) return;
    this.streamInFlight = true;
    try {
      const png = await this.adb.takeScreenshot(serial, this.state.workspaceRoot);
      const dataUrl = `data:image/png;base64,${png.toString('base64')}`;
      this.deviceSnapshotDataUrl = dataUrl;
      void this.panel.webview.postMessage({ type: 'streamFrame', dataUrl });
    } catch {
      // Skip dropped frame
    } finally {
      this.streamInFlight = false;
    }
  }

  private async refreshCurrent(): Promise<void> {
    if (!this.activeDocumentUri) return;
    const doc = await vscode.workspace.openTextDocument(this.activeDocumentUri);
    this.renderFromDocument(doc);
  }

  private renderFromDocument(doc: vscode.TextDocument): void {
    if (!this.panel) return;
    const fileName = path.basename(doc.fileName);
    this.panel.title = this.streaming ? `Live Stream: ${fileName}` : `Preview: ${fileName}`;

    let mode: 'xml' | 'compose' | 'empty' = 'empty';
    let rootNode: PreviewNode | undefined;
    let composePreviews: ComposePreviewDefinition[] = [];
    let statusMessage = '';

    if (doc.languageId === 'xml') {
      mode = 'xml';
      const resDir = findResDirForLayout(doc.fileName);
      const resources = loadAndroidResources(resDir);
      rootNode = parseAndroidXmlLayout(doc.getText(), resources);
      if (!rootNode) statusMessage = 'No Android XML layout root found in this file.';
    } else if (doc.languageId === 'kotlin') {
      const extraSources = this.collectModuleKotlinSources(doc.fileName);
      composePreviews = parseComposePreviews(doc.getText(), extraSources);
      if (composePreviews.length > 0) {
        mode = 'compose';
        if (this.selectedComposeIndex >= composePreviews.length) this.selectedComposeIndex = 0;
        rootNode = composePreviews[this.selectedComposeIndex].root;
        if (!rootNode) {
          statusMessage = `Could not parse Compose UI tree for @Preview ${composePreviews[this.selectedComposeIndex].previewName}.`;
        }
      } else {
        statusMessage = 'Add a @Preview @Composable function to preview Jetpack Compose UI here.';
      }
    } else {
      statusMessage = 'Open an Android XML layout or Kotlin Compose file to preview.';
    }

    const nonce = crypto.randomBytes(16).toString('hex');
    this.panel.webview.html = this.buildHtml({
      nonce,
      fileName,
      mode,
      rootNode,
      composePreviews,
      statusMessage,
    });
  }

  private collectModuleKotlinSources(activeFilePath: string): string[] {
    const sources: string[] = [];
    const activeNorm = path.normalize(activeFilePath).toLowerCase();
    const mod = this.state.project?.modules.find((m) =>
      path.normalize(activeFilePath).toLowerCase().startsWith(path.normalize(m.dir).toLowerCase())
    );
    const searchRoots = mod
      ? [path.join(mod.dir, 'src', 'main', 'java'), path.join(mod.dir, 'src', 'main', 'kotlin')]
      : [path.dirname(activeFilePath)];

    const walk = (dir: string, depth: number) => {
      if (depth > 6 || sources.length >= 40 || !fs.existsSync(dir)) return;
      try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (sources.length >= 40) return;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full, depth + 1);
          } else if (
            entry.isFile() &&
            entry.name.endsWith('.kt') &&
            path.normalize(full).toLowerCase() !== activeNorm
          ) {
            sources.push(fs.readFileSync(full, 'utf8'));
          }
        }
      } catch {
        // Ignore unreadable directories
      }
    };

    for (const root of searchRoots) walk(root, 0);
    return sources;
  }

  private getDeviceDimensions(activePreview?: ComposePreviewDefinition): { width: number; height: number; label: string } {
    if (activePreview?.widthDp || activePreview?.heightDp) {
      const w = activePreview.widthDp ?? 390;
      const h = activePreview.heightDp ?? 844;
      return this.landscape
        ? { width: h, height: w, label: `${w}×${h}dp (Land)` }
        : { width: w, height: h, label: `${w}×${h}dp` };
    }
    const base = DEVICE_PRESETS[this.devicePreset] ?? DEVICE_PRESETS.pixel9;

    return this.landscape
      ? { width: base.height, height: base.width, label: `${base.label} (Land)` }
      : base;
  }

  private buildHtml(opts: {
    nonce: string;
    fileName: string;
    mode: 'xml' | 'compose' | 'empty';
    rootNode?: PreviewNode;
    composePreviews: ComposePreviewDefinition[];
    statusMessage: string;
  }): string {
    const activePreview =
      opts.mode === 'compose' ? opts.composePreviews[this.selectedComposeIndex] : undefined;
    const dims = this.getDeviceDimensions(activePreview);
    const scale = this.zoom / 100;
    const csp = `default-src 'none'; img-src data:; style-src 'nonce-${opts.nonce}'; script-src 'nonce-${opts.nonce}';`;

    const bg =
      !this.themeExplicitlyToggled && activePreview?.backgroundColor
        ? activePreview.backgroundColor
        : this.darkTheme
          ? '#141218'
          : '#FEF7FF';
    const fg = this.darkTheme ? '#E6E0E9' : '#1D1B20';
    const surfaceVariant = this.darkTheme ? '#2B2930' : '#E7E0EC';
    const primary = this.darkTheme ? '#D0BCFF' : '#6750A4';
    const onPrimary = this.darkTheme ? '#381E72' : '#FFFFFF';
    const outline = this.darkTheme ? '#938F99' : '#79747E';

    const previewOptions = opts.composePreviews
      .map(
        (p, idx) =>
          `<option value="${idx}" ${idx === this.selectedComposeIndex ? 'selected' : ''}>${escapeHtml(p.previewName)}</option>`
      )
      .join('');

    const deviceOptions = (Object.keys(DEVICE_PRESETS) as PreviewDevicePreset[])
      .map(
        (key) =>
          `<option value="${key}" ${this.devicePreset === key ? 'selected' : ''}>${escapeHtml(DEVICE_PRESETS[key].label)}</option>`
      )
      .join('');

    const zoomPresets = [25, 50, 75, 100, 125, 150, 200];
    const zoomOptions = zoomPresets
      .map((z) => `<option value="${z}" ${this.zoom === z ? 'selected' : ''}>${z}%</option>`)
      .join('') + (!zoomPresets.includes(this.zoom) ? `<option value="${this.zoom}" selected>${this.zoom}%</option>` : '');

    const nodeStyles: string[] = [];
    const contentHtml = this.deviceSnapshotDataUrl
      ? `<div class="snapshot-wrap"><img id="streamImg" src="${this.deviceSnapshotDataUrl}" alt="Device Screen" class="snapshot-img ${this.streaming ? 'interactive' : ''}" draggable="false" /></div>`
      : opts.rootNode
        ? this.renderNode(opts.rootNode, nodeStyles)
        : `<div class="empty-msg">${escapeHtml(opts.statusMessage)}</div>`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style nonce="${opts.nonce}">
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--vscode-editor-background);
    color: var(--vscode-editor-foreground);
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    padding: 8px 12px;
    border-bottom: 1px solid var(--vscode-panel-border);
    background: var(--vscode-sideBar-background);
    font-size: 12px;
  }
  .toolbar select, .toolbar button {
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border: 1px solid var(--vscode-panel-border);
    border-radius: 4px;
    padding: 4px 8px;
    font-size: 12px;
    cursor: pointer;
  }
  .toolbar button.primary {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
  }
  .toolbar button.streaming {
    background: #c62828;
    color: #ffffff;
    border-color: #e53935;
  }
  .zoom-group {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .canvas {
    flex: 1;
    overflow: auto;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding: 24px;
    background-image: radial-gradient(rgba(128,128,128,0.18) 1px, transparent 1px);
    background-size: 16px 16px;
  }
  .phone-shell {
    margin: 0 auto;
    width: ${dims.width}px;
    min-height: ${dims.height}px;
    zoom: ${scale};
    background: ${bg};
    color: ${fg};
    border-radius: 32px;
    border: 8px solid #22252e;
    box-shadow: 0 20px 50px rgba(0,0,0,0.38);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
  }
  .status-bar {
    height: 26px;
    padding: 0 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    font-weight: 600;
    opacity: 0.85;
    border-bottom: 1px solid rgba(128,128,128,0.16);
  }
  .screen-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow: auto;
    position: relative;
  }
  .nav-bar-controls {
    display: flex;
    justify-content: space-around;
    align-items: center;
    padding: 8px 16px;
    background: #141418;
    border-top: 1px solid #2b2b33;
  }
  .nav-bar-controls button {
    background: #2b2b33;
    color: #e6e0e9;
    border: none;
    border-radius: 6px;
    padding: 5px 14px;
    font-size: 12px;
    cursor: pointer;
  }
  .nav-bar-controls button:hover { background: #3b3b46; }
  .android-node {
    transition: outline 0.1s ease;
    cursor: pointer;
  }
  .android-node:hover {
    outline: 1.5px dashed #3DDC84;
    outline-offset: -1px;
  }
  .android-node.selected-node {
    outline: 2px solid #3DDC84;
    outline-offset: -1px;
    background-color: rgba(61, 220, 132, 0.12);
  }
  .node-LinearLayout { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
  .node-RowLayout { display: flex; flex-direction: row; align-items: center; gap: 8px; flex-wrap: wrap; }
  .node-FrameLayout, .node-ConstraintLayout, .node-RelativeLayout { display: flex; flex-direction: column; gap: 6px; position: relative; }
  .node-ScrollView, .node-NestedScrollView { display: flex; flex-direction: column; gap: 6px; overflow-y: auto; }
  .node-CardView {
    background: ${surfaceVariant};
    border-radius: 12px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    box-shadow: 0 1px 3px rgba(0,0,0,0.15);
  }
  .node-Toolbar {
    background: ${primary};
    color: ${onPrimary};
    padding: 14px 16px;
    font-size: 18px;
    font-weight: 600;
    display: flex;
    align-items: center;
    width: 100%;
    flex-shrink: 0;
  }
  .node-TextView { font-size: 15px; line-height: 1.4; }
  .node-Button {
    background: ${primary};
    color: ${onPrimary};
    border-radius: 20px;
    padding: 10px 20px;
    font-weight: 600;
    font-size: 14px;
    text-align: center;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .node-EditText {
    border: 1.5px solid ${outline};
    border-radius: 6px;
    padding: 10px 12px;
    font-size: 14px;
    opacity: 0.85;
  }
  .node-ImageView {
    background: ${surfaceVariant};
    border-radius: 8px;
    min-width: 40px;
    min-height: 40px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 11px;
    opacity: 0.8;
  }
  .node-FloatingActionButton {
    width: 52px;
    height: 52px;
    border-radius: 16px;
    background: ${primary};
    color: ${onPrimary};
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 22px;
    font-weight: 600;
    align-self: flex-end;
    box-shadow: 0 4px 12px rgba(0,0,0,0.25);
  }
  .node-RecyclerView {
    border: 1px dashed ${outline};
    border-radius: 8px;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .node-Switch, .node-CheckBox {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
  }
  .node-ProgressBar {
    height: 4px;
    border-radius: 2px;
    background: ${surfaceVariant};
    overflow: hidden;
  }
  .node-ProgressBar::after {
    content: "";
    display: block;
    width: 45%;
    height: 100%;
    background: ${primary};
  }
  .empty-msg {
    padding: 32px 20px;
    text-align: center;
    opacity: 0.75;
    font-size: 13px;
  }
  .snapshot-wrap { width: 100%; height: 100%; background: #000; }
  .snapshot-img { width: 100%; height: auto; display: block; user-select: none; }
  .snapshot-img.interactive { cursor: crosshair; }
  ${nodeStyles.join('\n  ')}
</style>
</head>
<body>
  <div class="toolbar">
    <strong>${escapeHtml(opts.fileName)}</strong>
    ${opts.composePreviews.length > 0 ? `<select id="composeSelect">${previewOptions}</select>` : ''}
    <select id="deviceSelect" title="Device Model">${deviceOptions}</select>
    <button id="themeBtn" title="Toggle Light / Dark Theme">${this.darkTheme ? 'Dark 🌙' : 'Light ☀️'}</button>
    <button id="orientBtn" title="Rotate Portrait / Landscape">${this.landscape ? 'Landscape ⟳' : 'Portrait ⟳'}</button>
    <span class="zoom-group">
      <button id="zoomOutBtn" title="Zoom Out">-</button>
      <select id="zoomSelect" title="Zoom">${zoomOptions}</select>
      <button id="zoomInBtn" title="Zoom In">+</button>
    </span>
    <button id="refreshBtn" title="Refresh Preview">Refresh</button>
    <button id="streamBtn" class="${this.streaming ? 'streaming' : 'primary'}" title="Stream live Android device/emulator screen with touch input">${this.streaming ? '⏹ Stop Stream' : '▶ Live Stream'}</button>
    <button id="captureBtn" title="Take single device screenshot">Snapshot</button>
    ${this.deviceSnapshotDataUrl && !this.streaming ? '<button id="clearSnapBtn">Back to Layout</button>' : ''}
  </div>
  <div class="canvas">
    <div class="phone-shell">
      ${
        this.deviceSnapshotDataUrl
          ? ''
          : `<div class="status-bar"><span>9:41</span><span>${escapeHtml(dims.label)}</span></div>`
      }
      <div class="screen-body">${contentHtml}</div>
      ${
        this.streaming
          ? `<div class="nav-bar-controls">
              <button id="navBackBtn" title="Android Back">◀ Back</button>
              <button id="navHomeBtn" title="Android Home">● Home</button>
              <button id="navRecentsBtn" title="Recent Apps">■ Recents</button>
            </div>`
          : ''
      }
    </div>
  </div>
  <script nonce="${opts.nonce}">
    const vscode = acquireVsCodeApi();
    document.getElementById('composeSelect')?.addEventListener('change', (e) => {
      vscode.postMessage({ type: 'selectPreview', index: Number(e.target.value) });
    });
    document.getElementById('deviceSelect')?.addEventListener('change', (e) => {
      vscode.postMessage({ type: 'setDevice', device: e.target.value });
    });
    document.getElementById('themeBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'toggleTheme' });
    });
    document.getElementById('orientBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'toggleOrientation' });
    });
    document.getElementById('zoomOutBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'zoomOut' });
    });
    document.getElementById('zoomInBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'zoomIn' });
    });
    document.getElementById('zoomSelect')?.addEventListener('change', (e) => {
      vscode.postMessage({ type: 'setZoom', zoom: Number(e.target.value) });
    });
    document.getElementById('refreshBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'refresh' });
    });
    document.getElementById('streamBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'toggleStream' });
    });
    document.getElementById('captureBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'captureDevice' });
    });
    document.getElementById('clearSnapBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'clearSnapshot' });
    });
    document.getElementById('navBackBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'keyDevice', keyCode: 4 });
    });
    document.getElementById('navHomeBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'keyDevice', keyCode: 3 });
    });
    document.getElementById('navRecentsBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'keyDevice', keyCode: 187 });
    });

    document.querySelectorAll('[data-line]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        document.querySelectorAll('.selected-node').forEach((n) => n.classList.remove('selected-node'));
        el.classList.add('selected-node');
        vscode.postMessage({ type: 'jumpToLine', line: Number(el.getAttribute('data-line')) });
      });
    });

    const streamImg = document.getElementById('streamImg');
    if (streamImg && streamImg.classList.contains('interactive')) {
      let downPos = null;
      streamImg.addEventListener('mousedown', (ev) => {
        const rect = streamImg.getBoundingClientRect();
        downPos = {
          x: ((ev.clientX - rect.left) / rect.width) * (streamImg.naturalWidth || rect.width),
          y: ((ev.clientY - rect.top) / rect.height) * (streamImg.naturalHeight || rect.height),
          clientX: ev.clientX,
          clientY: ev.clientY,
        };
      });
      streamImg.addEventListener('mouseup', (ev) => {
        if (!downPos) return;
        const rect = streamImg.getBoundingClientRect();
        const upX = ((ev.clientX - rect.left) / rect.width) * (streamImg.naturalWidth || rect.width);
        const upY = ((ev.clientY - rect.top) / rect.height) * (streamImg.naturalHeight || rect.height);
        const dist = Math.hypot(ev.clientX - downPos.clientX, ev.clientY - downPos.clientY);
        if (dist < 8) {
          vscode.postMessage({ type: 'tapDevice', x: upX, y: upY });
        } else {
          vscode.postMessage({ type: 'swipeDevice', x1: downPos.x, y1: downPos.y, x2: upX, y2: upY });
        }
        downPos = null;
      });
    }

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg && msg.type === 'streamFrame' && msg.dataUrl) {
        const img = document.getElementById('streamImg');
        if (img) img.src = msg.dataUrl;
      }
    });
  </script>
</body>
</html>`;
  }

  private renderNode(node: PreviewNode, nodeStyles: string[]): string {
    const styles: string[] = [];
    if (node.attrs.orientation === 'horizontal') styles.push('flex-direction: row');
    if (node.attrs.padding) styles.push(`padding: ${cssVal(node.attrs.padding)}`);
    if (node.attrs.paddingHorizontal) {
      styles.push(`padding-left: ${cssVal(node.attrs.paddingHorizontal)}`);
      styles.push(`padding-right: ${cssVal(node.attrs.paddingHorizontal)}`);
    }
    if (node.attrs.paddingVertical) {
      styles.push(`padding-top: ${cssVal(node.attrs.paddingVertical)}`);
      styles.push(`padding-bottom: ${cssVal(node.attrs.paddingVertical)}`);
    }
    if (node.attrs.paddingLeft) styles.push(`padding-left: ${cssVal(node.attrs.paddingLeft)}`);
    if (node.attrs.paddingRight) styles.push(`padding-right: ${cssVal(node.attrs.paddingRight)}`);
    if (node.attrs.paddingTop) styles.push(`padding-top: ${cssVal(node.attrs.paddingTop)}`);
    if (node.attrs.paddingBottom) styles.push(`padding-bottom: ${cssVal(node.attrs.paddingBottom)}`);
    if (node.attrs.justifyContent) styles.push(`justify-content: ${node.attrs.justifyContent}`);
    if (node.attrs.alignItems) styles.push(`align-items: ${node.attrs.alignItems}`);
    if (node.attrs.alignSelf) styles.push(`align-self: ${node.attrs.alignSelf}`);
    if (node.attrs.gap) styles.push(`gap: ${node.attrs.gap}`);
    if (node.attrs.flexWeight) styles.push(`flex: ${node.attrs.flexWeight}`);
    if (node.attrs.offsetX || node.attrs.offsetY) {
      styles.push(`transform: translate(${node.attrs.offsetX || '0px'}, ${node.attrs.offsetY || '0px'})`);
    }
    if (node.attrs.background && (/^#[0-9a-fA-F]{3,8}$/.test(node.attrs.background) || /^rgba?\(/.test(node.attrs.background) || node.attrs.background === 'transparent')) {
      styles.push(`background: ${node.attrs.background}`);
    }
    if (node.attrs.textColor && (/^#[0-9a-fA-F]{3,8}$/.test(node.attrs.textColor) || /^rgba?\(/.test(node.attrs.textColor))) {
      styles.push(`color: ${node.attrs.textColor}`);
    }
    if (node.attrs.borderRadius) {
      styles.push(`border-radius: ${node.attrs.borderRadius}`);
      styles.push('overflow: hidden');
    }
    if (node.attrs.borderWidth) {
      styles.push(`border: ${node.attrs.borderWidth} solid ${node.attrs.borderColor || 'currentColor'}`);
    }
    if (node.attrs.textSize) {
      styles.push(`font-size: ${cssVal(node.attrs.textSize)}`);
    }
    if (node.attrs.fontWeight) styles.push(`font-weight: ${node.attrs.fontWeight}`);
    if (node.attrs.fontStyle) styles.push(`font-style: ${node.attrs.fontStyle}`);
    if (node.attrs.textAlign) styles.push(`text-align: ${node.attrs.textAlign}`);
    if (node.attrs.widthPercent) styles.push(`width: ${node.attrs.widthPercent}`);
    else if (node.attrs.layout_width === 'match_parent') styles.push('width: 100%');
    else if (node.attrs.layout_width?.endsWith('dp')) styles.push(`width: ${cssVal(node.attrs.layout_width)}`);

    if (node.attrs.heightPercent) styles.push(`height: ${node.attrs.heightPercent}`);
    else if (node.attrs.layout_height === 'match_parent') styles.push('flex: 1');
    else if (node.attrs.layout_height?.endsWith('dp')) styles.push(`height: ${cssVal(node.attrs.layout_height)}`);

    if (node.attrs.isSpacer === 'true') styles.push('flex-shrink: 0');

    let extraClass = '';
    if (styles.length > 0) {
      extraClass = ` n-${nodeStyles.length}`;
      nodeStyles.push(`.${extraClass.trim()} { ${styles.join('; ')} }`);
    }
    const childrenHtml = node.children.map((c) => this.renderNode(c, nodeStyles)).join('');

    let inner = '';
    if (node.kind === 'EditText') {
      inner = escapeHtml(node.text || node.hint || 'Input');
    } else if (node.kind === 'ImageView') {
      inner = node.attrs.iconLabel
        ? `★ ${escapeHtml(node.attrs.iconLabel)}`
        : node.attrs.src
          ? escapeHtml(node.attrs.src.replace('@drawable/', ''))
          : 'Image';
    } else if (node.kind === 'Switch' || node.kind === 'CheckBox') {
      const box = node.kind === 'Switch' ? '[●]' : '[✓]';
      inner = `${box} ${escapeHtml(node.text || node.kind)}`;
    } else if (node.kind === 'RecyclerView' && node.children.length === 0) {
      inner = '<div>Item 1</div><div>Item 2</div><div>Item 3</div>';
    } else if (node.text && node.children.length === 0) {
      inner = escapeHtml(node.text);
    }

    return `<div class="android-node node-${escapeHtml(node.kind)}${extraClass}" data-line="${node.line}" title="${escapeHtml(node.kind)} (line ${node.line})">${inner}${childrenHtml}</div>`;
  }
}

function cssVal(val: string): string {
  return val.replace(/dp|sp/g, 'px');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
