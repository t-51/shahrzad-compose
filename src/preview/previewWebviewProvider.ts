import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { AdbService } from '../android/adbService';
import { getExtensionConfig, PreviewDevicePreset } from '../core/config';
import { AndroidStudioState } from '../core/state';
import {
  ComposeUpdatePayload,
  deleteComposeNode,
  duplicateComposeNode,
  insertComposeWidget,
  moveComposeNode,
  repositionComposeNode,
  updateComposeNode,
} from './composeMutator';
import { ComposePreviewDefinition, parseComposePreviews } from './composePreviewParser';
import {
  deleteXmlNode,
  duplicateXmlNode,
  insertWidgetInXml,
  moveXmlNode,
  updateXmlNodeAttributes,
  writeShapeDrawableXml,
} from './xmlLayoutMutator';
import {
  findResDirForLayout,
  loadAndroidResources,
  parseAndroidXmlLayout,
  PreviewNode,
} from './xmlLayoutParser';

type DeviceCategory = 'phone' | 'foldable' | 'tablet' | 'tv' | 'watch';

interface DevicePresetSpec {
  width: number;
  height: number;
  label: string;
  category: DeviceCategory;
  isRound?: boolean;
}

const DEVICE_PRESETS: Record<PreviewDevicePreset, DevicePresetSpec> = {
  pixel9: { width: 390, height: 844, label: 'Google Pixel 9', category: 'phone' },
  pixel9pro: { width: 412, height: 892, label: 'Google Pixel 9 Pro XL', category: 'phone' },
  galaxyS24Ultra: { width: 412, height: 915, label: 'Samsung Galaxy S24 Ultra', category: 'phone' },
  galaxyS24: { width: 360, height: 780, label: 'Samsung Galaxy S24', category: 'phone' },
  galaxyA55: { width: 384, height: 854, label: 'Samsung Galaxy A55', category: 'phone' },
  xiaomi14Ultra: { width: 412, height: 915, label: 'Xiaomi 14 Ultra', category: 'phone' },
  redmiNote13Pro: { width: 393, height: 873, label: 'Redmi Note 13 Pro', category: 'phone' },
  iphone16ProMax: { width: 440, height: 956, label: 'iPhone 16 Pro Max', category: 'phone' },
  iphone16: { width: 393, height: 852, label: 'iPhone 16', category: 'phone' },
  iphoneSE: { width: 375, height: 667, label: 'iPhone SE', category: 'phone' },
  pixelFold: { width: 640, height: 740, label: 'Google Pixel Fold', category: 'foldable' },
  galaxyZFold6: { width: 680, height: 820, label: 'Samsung Galaxy Z Fold 6', category: 'foldable' },
  tabletSmall: { width: 600, height: 960, label: '7" Compact Tablet (600×960)', category: 'tablet' },
  pixelTablet: { width: 820, height: 560, label: 'Google Pixel Tablet (820×560)', category: 'tablet' },
  tablet10: { width: 800, height: 1280, label: '10.1" Tablet (800×1280)', category: 'tablet' },
  tablet12: { width: 1024, height: 640, label: '12.4" Galaxy Tab S9+ (1024×640)', category: 'tablet' },
  tv1080p: { width: 960, height: 540, label: 'Android TV 1080p (16:9)', category: 'tv' },
  tv4k: { width: 1280, height: 720, label: 'Android TV 4K (16:9)', category: 'tv' },
  wearOsRound: { width: 227, height: 227, label: 'Wear OS Large Round (454px)', category: 'watch', isRound: true },
  wearOsSmallRound: { width: 192, height: 192, label: 'Wear OS Small Round (384px)', category: 'watch', isRound: true },
  wearOsSquare: { width: 210, height: 230, label: 'Wear OS Square', category: 'watch' },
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
  private showPalette = true;
  private showInspector = true;
  private designMode = true;
  private interactiveMode = false;
  private layoutBounds = false;
  private fontScale = 1;
  private selectedNodeLine: number | undefined;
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
      case 'toggleDesignMode':
        this.designMode = !this.designMode;
        if (this.designMode) this.interactiveMode = false;
        await this.refreshCurrent();
        break;
      case 'toggleInteractiveMode':
        this.interactiveMode = !this.interactiveMode;
        if (this.interactiveMode) this.designMode = false;
        await this.refreshCurrent();
        break;
      case 'toggleLayoutBounds':
        this.layoutBounds = !this.layoutBounds;
        await this.refreshCurrent();
        break;
      case 'setFontScale':
        this.fontScale = Number(msg.scale) || 1;
        await this.refreshCurrent();
        break;
      case 'togglePalette':
        this.showPalette = !this.showPalette;
        await this.refreshCurrent();
        break;
      case 'toggleInspector':
        this.showInspector = !this.showInspector;
        await this.refreshCurrent();
        break;
      case 'openBuildReleaseCenter':
        await vscode.commands.executeCommand('androidStudio.openBuildReleaseCenter');
        break;
      case 'selectNode': {
        const line = Math.max(1, Number(msg.line ?? 1));
        this.selectedNodeLine = line;
        if (this.activeDocumentUri) {
          const doc = await vscode.workspace.openTextDocument(this.activeDocumentUri);
          const editor = await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
          const lineIdx = Math.min(doc.lineCount - 1, line - 1);
          const lineRange = doc.lineAt(lineIdx).range;
          editor.selection = new vscode.Selection(lineRange.start, lineRange.end);
          editor.revealRange(lineRange, vscode.TextEditorRevealType.InCenter);
        }
        await this.refreshCurrent();
        break;
      }
      case 'xmlInsertWidget': {
        const widgetType = String(msg.widgetType ?? 'TextView');
        const targetLine = msg.targetLine !== undefined ? Number(msg.targetLine) : undefined;
        const dropX = msg.dropX !== undefined ? Number(msg.dropX) : undefined;
        const dropY = msg.dropY !== undefined ? Number(msg.dropY) : undefined;
        await this.applyXmlMutation((xml) => insertWidgetInXml(xml, targetLine, widgetType, dropX, dropY));
        break;
      }
      case 'xmlUpdateAttrs': {
        const nodeLine = Number(msg.nodeLine ?? this.selectedNodeLine ?? 0);
        const updates = (msg.updates ?? {}) as Record<string, string>;
        if (!nodeLine) return;
        this.selectedNodeLine = nodeLine;
        await this.applyXmlMutation((xml) => updateXmlNodeAttributes(xml, nodeLine, updates));
        break;
      }
      case 'xmlDeleteNode': {
        const nodeLine = Number(msg.nodeLine ?? this.selectedNodeLine ?? 0);
        if (!nodeLine) return;
        this.selectedNodeLine = undefined;
        await this.applyXmlMutation((xml) => deleteXmlNode(xml, nodeLine));
        break;
      }
      case 'xmlDuplicateNode': {
        const nodeLine = Number(msg.nodeLine ?? this.selectedNodeLine ?? 0);
        if (!nodeLine) return;
        await this.applyXmlMutation((xml) => duplicateXmlNode(xml, nodeLine));
        break;
      }
      case 'xmlMoveNode': {
        const nodeLine = Number(msg.nodeLine ?? this.selectedNodeLine ?? 0);
        const direction = msg.direction === 'up' ? 'up' : 'down';
        if (!nodeLine) return;
        await this.applyXmlMutation((xml) => moveXmlNode(xml, nodeLine, direction));
        break;
      }
      case 'xmlApplyShape': {
        if (!this.activeDocumentUri) return;
        const nodeLine = Number(msg.nodeLine ?? this.selectedNodeLine ?? 0);
        if (!nodeLine) return;
        const drawableName = `bg_shape_line_${nodeLine}`;
        const ref = writeShapeDrawableXml(this.activeDocumentUri.fsPath, drawableName, {
          shapeType: msg.shapeType === 'oval' ? 'oval' : 'rectangle',
          fillColor: String(msg.fillColor ?? '#6750A4'),
          cornerRadiusDp: Number(msg.cornerRadiusDp ?? 12),
          strokeWidthDp: Number(msg.strokeWidthDp ?? 0),
          strokeColor: String(msg.strokeColor ?? '#000000'),
        });
        this.selectedNodeLine = nodeLine;
        await this.applyXmlMutation((xml) =>
          updateXmlNodeAttributes(xml, nodeLine, {
            'android:background': ref,
            'app:backgroundTint': '@null',
          })
        );
        break;
      }
      case 'composeInsertWidget': {
        const widgetType = String(msg.widgetType ?? 'Text');
        const targetLine = msg.targetLine !== undefined ? Number(msg.targetLine) : undefined;
        const placement =
          msg.placement === 'before' || msg.placement === 'after' ? msg.placement : 'inside';
        const alignCenter = Boolean(msg.alignCenter);
        await this.applyComposeMutation((kt) =>
          insertComposeWidget(kt, targetLine, widgetType, placement, alignCenter)
        );
        break;
      }
      case 'composeUpdateAttrs': {
        const nodeLine = Number(msg.nodeLine ?? this.selectedNodeLine ?? 0);
        const updates = (msg.updates ?? {}) as ComposeUpdatePayload;
        if (!nodeLine) return;
        this.selectedNodeLine = nodeLine;
        await this.applyComposeMutation((kt) => updateComposeNode(kt, nodeLine, updates));
        break;
      }
      case 'composeDeleteNode': {
        const nodeLine = Number(msg.nodeLine ?? this.selectedNodeLine ?? 0);
        if (!nodeLine) return;
        this.selectedNodeLine = undefined;
        await this.applyComposeMutation((kt) => deleteComposeNode(kt, nodeLine));
        break;
      }
      case 'composeDuplicateNode': {
        const nodeLine = Number(msg.nodeLine ?? this.selectedNodeLine ?? 0);
        if (!nodeLine) return;
        await this.applyComposeMutation((kt) => duplicateComposeNode(kt, nodeLine));
        break;
      }
      case 'composeMoveNode': {
        const nodeLine = Number(msg.nodeLine ?? this.selectedNodeLine ?? 0);
        const direction = msg.direction === 'up' ? 'up' : 'down';
        if (!nodeLine) return;
        await this.applyComposeMutation((kt) => moveComposeNode(kt, nodeLine, direction));
        break;
      }
      case 'composeRepositionNode': {
        const draggedLine = Number(msg.draggedLine ?? 0);
        const targetLine = msg.targetLine !== undefined ? Number(msg.targetLine) : undefined;
        const placement =
          msg.placement === 'before' || msg.placement === 'inside' ? msg.placement : 'after';
        if (!draggedLine) return;
        await this.applyComposeMutation((kt) =>
          repositionComposeNode(kt, draggedLine, targetLine, placement)
        );
        break;
      }
    }
  }

  private async applyComposeMutation(mutator: (kt: string) => string): Promise<void> {
    if (!this.activeDocumentUri) return;
    const doc = await vscode.workspace.openTextDocument(this.activeDocumentUri);
    if (doc.languageId !== 'kotlin') return;
    const original = doc.getText();
    const updated = mutator(original);
    if (updated === original) return;

    const edit = new vscode.WorkspaceEdit();
    const fullRange = new vscode.Range(doc.positionAt(0), doc.positionAt(original.length));
    edit.replace(doc.uri, fullRange, updated);
    await vscode.workspace.applyEdit(edit);
    await this.refreshCurrent();
  }

  private async applyXmlMutation(mutator: (xml: string) => string): Promise<void> {
    if (!this.activeDocumentUri) return;
    const doc = await vscode.workspace.openTextDocument(this.activeDocumentUri);
    if (doc.languageId !== 'xml') return;
    const original = doc.getText();
    const updated = mutator(original);
    if (updated === original) return;

    const edit = new vscode.WorkspaceEdit();
    const fullRange = new vscode.Range(doc.positionAt(0), doc.positionAt(original.length));
    edit.replace(doc.uri, fullRange, updated);
    await vscode.workspace.applyEdit(edit);
    await this.refreshCurrent();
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

  private getDeviceDimensions(activePreview?: ComposePreviewDefinition): {
    width: number;
    height: number;
    label: string;
    category: DeviceCategory;
    isRound?: boolean;
  } {
    if (activePreview?.widthDp || activePreview?.heightDp) {
      const w = activePreview.widthDp ?? 390;
      const h = activePreview.heightDp ?? 844;
      return this.landscape
        ? { width: h, height: w, label: `${w}×${h}dp (Land)`, category: 'phone' }
        : { width: w, height: h, label: `${w}×${h}dp`, category: 'phone' };
    }
    const base = DEVICE_PRESETS[this.devicePreset] ?? DEVICE_PRESETS.pixel9;

    return this.landscape
      ? { ...base, width: base.height, height: base.width, label: `${base.label} (Land)` }
      : base;
  }

  private findNodeByLine(node: PreviewNode | undefined, line: number | undefined): PreviewNode | undefined {
    if (!node || line === undefined) return undefined;
    if (node.line === line) return node;
    for (const c of node.children) {
      const found = this.findNodeByLine(c, line);
      if (found) return found;
    }
    return undefined;
  }

  private renderInspectorPanel(selected: PreviewNode | undefined): string {
    if (!selected) {
      return `<div class="inspector-empty">
        <div class="insp-title">Inspector</div>
        <p>Click any element on the screen to edit its text, size, colors, margins, or shape.</p>
        <p>Drag widgets from the left Palette onto the screen to add them to your XML.</p>
      </div>`;
    }
    const a = selected.attrs;
    const textVal = a.text ?? '';
    const hintVal = a.hint ?? '';
    const widthVal = a.layout_width ?? 'wrap_content';
    const heightVal = a.layout_height ?? 'wrap_content';
    const textSizeVal = (a.textSize ?? '15sp').replace(/sp|dp|px/g, '');
    const textColorVal = /^#[0-9a-fA-F]{6}$/.test(a.textColor ?? '') ? a.textColor : '#1D1B20';
    const bgVal = /^#[0-9a-fA-F]{6}$/.test(a.background ?? '') ? a.background : '#6750A4';
    const isBold = (a.textStyle ?? '').includes('bold') || a.fontWeight === '700';
    const isItalic = (a.textStyle ?? '').includes('italic') || a.fontStyle === 'italic';
    const padVal = (a.padding ?? '').replace(/dp|px/g, '');
    const mStartVal = (a.layout_marginStart ?? a.marginLeft ?? '').replace(/dp|px/g, '');
    const mTopVal = (a.layout_marginTop ?? a.marginTop ?? '').replace(/dp|px/g, '');
    const mEndVal = (a.layout_marginEnd ?? a.marginRight ?? '').replace(/dp|px/g, '');
    const mBottomVal = (a.layout_marginBottom ?? a.marginBottom ?? '').replace(/dp|px/g, '');
    const cornerVal = (a.borderRadius ?? '12').replace(/dp|px|%/g, '');
    const strokeWVal = (a.borderWidth ?? '0').replace(/dp|px/g, '');
    const strokeCVal = /^#[0-9a-fA-F]{6}$/.test(a.borderColor ?? '') ? a.borderColor : '#1D1B20';

    return `<div class="insp-header">
        <div>
          <div class="insp-kind">${escapeHtml(selected.kind)}</div>
          <div class="insp-line">Line ${selected.line}</div>
        </div>
        <div class="insp-actions">
          <button id="inspMoveUp" title="Move Up">↑</button>
          <button id="inspMoveDown" title="Move Down">↓</button>
          <button id="inspDup" title="Duplicate">⧉</button>
          <button id="inspDel" class="danger" title="Delete">🗑</button>
        </div>
      </div>

      <div class="insp-section">
        <div class="insp-sec-title">Content</div>
        <label>Text <input type="text" id="attrText" value="${escapeHtml(textVal)}" placeholder="android:text" /></label>
        <label>Hint <input type="text" id="attrHint" value="${escapeHtml(hintVal)}" placeholder="android:hint" /></label>
      </div>

      <div class="insp-section">
        <div class="insp-sec-title">Size</div>
        <div class="insp-row">
          <label>Width
            <select id="attrWidthPreset">
              <option value="wrap_content" ${widthVal === 'wrap_content' ? 'selected' : ''}>wrap</option>
              <option value="match_parent" ${widthVal === 'match_parent' ? 'selected' : ''}>match</option>
              <option value="custom" ${widthVal !== 'wrap_content' && widthVal !== 'match_parent' ? 'selected' : ''}>dp</option>
            </select>
          </label>
          <label>Custom <input type="text" id="attrWidthCustom" value="${escapeHtml(widthVal)}" placeholder="120dp" /></label>
        </div>
        <div class="insp-row">
          <label>Height
            <select id="attrHeightPreset">
              <option value="wrap_content" ${heightVal === 'wrap_content' ? 'selected' : ''}>wrap</option>
              <option value="match_parent" ${heightVal === 'match_parent' ? 'selected' : ''}>match</option>
              <option value="custom" ${heightVal !== 'wrap_content' && heightVal !== 'match_parent' ? 'selected' : ''}>dp</option>
            </select>
          </label>
          <label>Custom <input type="text" id="attrHeightCustom" value="${escapeHtml(heightVal)}" placeholder="48dp" /></label>
        </div>
      </div>

      <div class="insp-section">
        <div class="insp-sec-title">Typography</div>
        <div class="insp-row">
          <label>Size (sp) <input type="number" id="attrTextSize" value="${escapeHtml(textSizeVal)}" min="8" max="72" /></label>
          <label>Color <input type="color" id="attrTextColor" value="${escapeHtml(textColorVal)}" /></label>
        </div>
        <div class="insp-row">
          <label class="chk"><input type="checkbox" id="attrBold" ${isBold ? 'checked' : ''} /> Bold</label>
          <label class="chk"><input type="checkbox" id="attrItalic" ${isItalic ? 'checked' : ''} /> Italic</label>
        </div>
        <label>Gravity
          <select id="attrGravity">
            <option value="">Default</option>
            <option value="start" ${a.gravity === 'start' ? 'selected' : ''}>Start</option>
            <option value="center" ${a.gravity === 'center' ? 'selected' : ''}>Center</option>
            <option value="end" ${a.gravity === 'end' ? 'selected' : ''}>End</option>
          </select>
        </label>
      </div>

      <div class="insp-section">
        <div class="insp-sec-title">Spacing (dp)</div>
        <div class="insp-row">
          <label>Padding <input type="number" id="attrPadding" value="${escapeHtml(padVal)}" min="0" placeholder="0" /></label>
          <label>Margin Top <input type="number" id="attrMarginTop" value="${escapeHtml(mTopVal)}" min="0" placeholder="0" /></label>
        </div>
        <div class="insp-row">
          <label>Start <input type="number" id="attrMarginStart" value="${escapeHtml(mStartVal)}" min="0" placeholder="0" /></label>
          <label>End <input type="number" id="attrMarginEnd" value="${escapeHtml(mEndVal)}" min="0" placeholder="0" /></label>
          <label>Bottom <input type="number" id="attrMarginBottom" value="${escapeHtml(mBottomVal)}" min="0" placeholder="0" /></label>
        </div>
      </div>

      <div class="insp-section">
        <div class="insp-sec-title">Background &amp; Shape</div>
        <div class="insp-row">
          <label>Solid BG <input type="color" id="attrBgColor" value="${escapeHtml(bgVal)}" /></label>
          <button id="applySolidBgBtn" class="insp-btn-sm">Set BG</button>
          <button id="clearBgBtn" class="insp-btn-sm">Clear</button>
        </div>
        <div class="insp-sub">Shape Drawable Generator</div>
        <div class="insp-row">
          <label>Shape
            <select id="shapeType">
              <option value="rectangle">Rectangle</option>
              <option value="oval">Oval / Circle</option>
            </select>
          </label>
          <label>Fill <input type="color" id="shapeFill" value="${escapeHtml(bgVal)}" /></label>
        </div>
        <div class="insp-row">
          <label>Radius (dp) <input type="number" id="shapeRadius" value="${escapeHtml(cornerVal)}" min="0" max="100" /></label>
          <label>Border (dp) <input type="number" id="shapeStrokeW" value="${escapeHtml(strokeWVal)}" min="0" max="20" /></label>
          <label>Border <input type="color" id="shapeStrokeC" value="${escapeHtml(strokeCVal)}" /></label>
        </div>
        <button id="applyShapeBtn" class="insp-btn-primary">Apply Shape Drawable</button>
      </div>

      <div class="insp-section">
        <div class="insp-sec-title">Quick Constraints</div>
        <div class="insp-row">
          <button id="cCenterH" class="insp-btn-sm">Center H</button>
          <button id="cCenterV" class="insp-btn-sm">Center V</button>
          <button id="cTopStart" class="insp-btn-sm">Top-Start</button>
        </div>
      </div>`;
  }

  private renderComposeInspectorPanel(selected: PreviewNode | undefined): string {
    if (!selected) {
      return `<div class="inspector-empty">
        <div class="insp-title">Compose Inspector</div>
        <p>Click any Composable on the screen to edit its text, font, colors, shape, padding, or size in Kotlin.</p>
        <p>Drag Compose widgets from the left Palette onto the screen to insert Kotlin code.</p>
      </div>`;
    }
    const a = selected.attrs;
    const textVal = selected.text ?? selected.children.find((c) => c.kind === 'TextView')?.text ?? '';
    const textSizeVal = (a.textSize ?? '15sp').replace(/sp|dp|px/g, '');
    const textColorVal = /^#[0-9a-fA-F]{6}$/.test(a.textColor ?? '') ? a.textColor : '#1D1B20';
    const bgVal = /^#[0-9a-fA-F]{6}$/.test(a.background ?? '') ? a.background : '#6750A4';
    const fontWeightVal = a.fontWeight ?? '';
    const padVal = (a.padding ?? '').replace(/dp|px/g, '');
    const widthVal = a.layout_width ?? '';
    const heightVal = a.layout_height ?? '';
    const cornerVal = (a.borderRadius ?? '12').replace(/dp|px|%/g, '');
    const strokeWVal = (a.borderWidth ?? '0').replace(/dp|px/g, '');
    const strokeCVal = /^#[0-9a-fA-F]{6}$/.test(a.borderColor ?? '') ? a.borderColor : '#1D1B20';
    const gapVal = (a.gap ?? '').replace(/dp|px/g, '');

    return `<div class="insp-header">
        <div>
          <div class="insp-kind">${escapeHtml(selected.kind)}</div>
          <div class="insp-line">Line ${selected.line} (Compose)</div>
        </div>
        <div class="insp-actions">
          <button id="cMoveUp" title="Move Up">↑</button>
          <button id="cMoveDown" title="Move Down">↓</button>
          <button id="cDup" title="Duplicate">⧉</button>
          <button id="cDel" class="danger" title="Delete">🗑</button>
        </div>
      </div>

      <div class="insp-section">
        <div class="insp-sec-title">Content &amp; Typography</div>
        <label>Text <input type="text" id="cText" value="${escapeHtml(textVal)}" placeholder="Text" /></label>
        <div class="insp-row">
          <label>Size (sp) <input type="number" id="cFontSize" value="${escapeHtml(textSizeVal)}" min="8" max="72" /></label>
          <label>Color <input type="color" id="cTextColor" value="${escapeHtml(textColorVal)}" /></label>
        </div>
        <label>Font Weight
          <select id="cFontWeight">
            <option value="">Default</option>
            <option value="Normal" ${fontWeightVal === '400' ? 'selected' : ''}>Normal</option>
            <option value="Medium" ${fontWeightVal === '500' ? 'selected' : ''}>Medium</option>
            <option value="SemiBold" ${fontWeightVal === '600' ? 'selected' : ''}>SemiBold</option>
            <option value="Bold" ${fontWeightVal === '700' ? 'selected' : ''}>Bold</option>
          </select>
        </label>
      </div>

      <div class="insp-section">
        <div class="insp-sec-title">Modifier Size &amp; Padding</div>
        <div class="insp-row">
          <label>Width
            <select id="cWidthPreset">
              <option value="">Default</option>
              <option value="fillMaxWidth" ${widthVal === 'match_parent' ? 'selected' : ''}>fillMaxWidth</option>
              <option value="custom">Custom dp</option>
            </select>
          </label>
          <label>Width (dp) <input type="number" id="cWidthDp" value="${escapeHtml(widthVal.endsWith('dp') ? widthVal.replace('dp', '') : '')}" placeholder="dp" /></label>
        </div>
        <div class="insp-row">
          <label>Height (dp) <input type="number" id="cHeightDp" value="${escapeHtml(heightVal.endsWith('dp') ? heightVal.replace('dp', '') : '')}" placeholder="dp" /></label>
          <label>Padding (dp) <input type="number" id="cPadding" value="${escapeHtml(padVal)}" min="0" placeholder="0" /></label>
        </div>
      </div>

      <div class="insp-section">
        <div class="insp-sec-title">Background, Shape &amp; Border</div>
        <div class="insp-row">
          <label>Background <input type="color" id="cBgColor" value="${escapeHtml(bgVal)}" /></label>
          <button id="cApplyBg" class="insp-btn-sm">Set Color</button>
          <button id="cClearBg" class="insp-btn-sm">Clear</button>
        </div>
        <div class="insp-row">
          <label>Shape
            <select id="cShapeType">
              <option value="rounded">Rounded</option>
              <option value="circle">Circle</option>
              <option value="rectangle">Rectangle</option>
            </select>
          </label>
          <label>Radius (dp) <input type="number" id="cRadius" value="${escapeHtml(cornerVal)}" min="0" max="100" /></label>
        </div>
        <div class="insp-row">
          <label>Border (dp) <input type="number" id="cBorderW" value="${escapeHtml(strokeWVal)}" min="0" max="20" /></label>
          <label>Border <input type="color" id="cBorderC" value="${escapeHtml(strokeCVal)}" /></label>
        </div>
        <button id="cApplyStyleBtn" class="insp-btn-primary">Apply Shape &amp; Border</button>
      </div>

      <div class="insp-section">
        <div class="insp-sec-title">Container Alignment</div>
        <div class="insp-row">
          <label>Horizontal
            <select id="cAlignH">
              <option value="">Default</option>
              <option value="Start">Start</option>
              <option value="CenterHorizontally">Center</option>
              <option value="End">End</option>
            </select>
          </label>
          <label>Gap (dp) <input type="number" id="cGap" value="${escapeHtml(gapVal)}" min="0" placeholder="8" /></label>
        </div>
      </div>`;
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

    const categories: { id: DeviceCategory; title: string }[] = [
      { id: 'phone', title: 'Phones' },
      { id: 'foldable', title: 'Foldables' },
      { id: 'tablet', title: 'Tablets' },
      { id: 'tv', title: 'Android TV' },
      { id: 'watch', title: 'Wear OS Watches' },
    ];
    const deviceOptions = categories
      .map((cat) => {
        const items = (Object.keys(DEVICE_PRESETS) as PreviewDevicePreset[])
          .filter((key) => DEVICE_PRESETS[key].category === cat.id)
          .map(
            (key) =>
              `<option value="${key}" ${this.devicePreset === key ? 'selected' : ''}>${escapeHtml(DEVICE_PRESETS[key].label)}</option>`
          )
          .join('');
        return `<optgroup label="${cat.title}">${items}</optgroup>`;
      })
      .join('');

    const showDesigner =
      (opts.mode === 'xml' || opts.mode === 'compose') &&
      this.designMode &&
      !this.deviceSnapshotDataUrl;
    const isComposeDesigner = showDesigner && opts.mode === 'compose';
    const isXmlDesigner = showDesigner && opts.mode === 'xml';
    const selectedNode = showDesigner ? this.findNodeByLine(opts.rootNode, this.selectedNodeLine) : undefined;
    const shellClasses = [
      'phone-shell',
      dims.isRound ? 'device-round' : '',
      dims.category === 'tv' ? 'device-tv' : '',
      dims.category === 'tablet' ? 'device-tablet' : '',
    ]
      .filter(Boolean)
      .join(' ');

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
    gap: 5px;
    align-items: center;
    padding: 5px 8px;
    border-bottom: 1px solid var(--vscode-panel-border);
    background: var(--vscode-sideBar-background);
    font-size: 11px;
  }
  .tb-title {
    font-weight: 600;
    font-size: 11px;
    padding: 0 4px;
    opacity: 0.9;
    max-width: 120px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tb-group {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 2px 4px;
    border-radius: 5px;
    background: rgba(128,128,128,0.1);
  }
  .toolbar select, .toolbar button {
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border: 1px solid var(--vscode-panel-border);
    border-radius: 4px;
    padding: 2px 6px;
    height: 24px;
    font-size: 11px;
    line-height: 1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .toolbar select { max-width: 135px; }
  .toolbar button:hover { filter: brightness(1.1); }
  .toolbar button.primary {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border-color: transparent;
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
  .node-FrameLayout {
    display: grid;
    grid-template-areas: "stack";
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    align-content: stretch;
    justify-items: start;
    align-items: start;
    position: relative;
  }
  .node-FrameLayout > .android-node {
    grid-area: stack;
  }
  .node-ConstraintLayout, .node-RelativeLayout { display: flex; flex-direction: column; gap: 6px; position: relative; }
  ${this.designMode ? `.node-LinearLayout, .node-RowLayout, .node-FrameLayout, .node-CardView { min-height: 36px; padding: 8px; outline: 1px dotted rgba(61, 220, 132, 0.35); }` : ''}
  ${this.layoutBounds ? `.android-node { outline: 1px solid rgba(255, 64, 129, 0.75) !important; outline-offset: -1px; } .node-LinearLayout, .node-RowLayout, .node-FrameLayout { outline: 1px dashed rgba(0, 229, 255, 0.85) !important; }` : ''}
  ${this.interactiveMode ? `.node-Button, .node-FloatingActionButton, .node-Switch, .node-CheckBox { cursor: pointer; transition: transform 0.08s ease, filter 0.1s ease; } .node-Button:active, .node-FloatingActionButton:active { transform: scale(0.96); filter: brightness(0.92); }` : ''}
  .preview-live-input { width: 100%; border: none; background: transparent; color: inherit; font: inherit; outline: none; }
  .preview-toast { position: absolute; bottom: 14px; left: 16px; right: 16px; background: rgba(30, 31, 34, 0.92); color: #fff; padding: 8px 12px; border-radius: 8px; font-size: 12px; text-align: center; pointer-events: none; opacity: 0; transition: opacity 0.18s ease; z-index: 50; box-shadow: 0 4px 12px rgba(0,0,0,0.3); }
  .preview-toast.show { opacity: 1; }
  .screen-body { font-size: ${Math.round(14 * this.fontScale)}px; }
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
  .designer-workspace {
    flex: 1;
    display: flex;
    overflow: hidden;
    min-height: 0;
  }
  .palette-panel {
    width: 134px;
    flex-shrink: 0;
    background: var(--vscode-sideBar-background);
    border-right: 1px solid var(--vscode-panel-border);
    padding: 6px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .pal-title {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    opacity: 0.7;
    margin: 4px 2px 2px;
  }
  .pal-item {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 4px 6px;
    border-radius: 4px;
    border: 1px solid var(--vscode-panel-border);
    background: var(--vscode-editor-background);
    font-size: 11px;
    cursor: grab;
    user-select: none;
  }
  .pal-item:hover {
    border-color: #3DDC84;
    background: rgba(61, 220, 132, 0.08);
  }
  .collapsed-rail {
    width: 24px;
    flex-shrink: 0;
    background: var(--vscode-sideBar-background);
    border-right: 1px solid var(--vscode-panel-border);
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 6px 0;
    cursor: pointer;
    user-select: none;
    gap: 8px;
  }
  .collapsed-rail.right {
    border-right: none;
    border-left: 1px solid var(--vscode-panel-border);
  }
  .collapsed-rail:hover { background: rgba(128,128,128,0.14); }
  .rail-label {
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    font-size: 10px;
    font-weight: 600;
    opacity: 0.75;
    letter-spacing: 0.5px;
  }
  .inspector-panel {
    width: 204px;
    flex-shrink: 0;
    background: var(--vscode-sideBar-background);
    border-left: 1px solid var(--vscode-panel-border);
    padding: 8px;
    overflow-y: auto;
    font-size: 11px;
  }
  .inspector-empty { opacity: 0.75; line-height: 1.5; }
  .insp-title { font-size: 13px; font-weight: 700; margin-bottom: 6px; }
  .insp-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--vscode-panel-border);
    margin-bottom: 8px;
  }
  .insp-kind { font-weight: 700; font-size: 13px; color: #3DDC84; }
  .insp-line { font-size: 11px; opacity: 0.7; }
  .insp-actions { display: flex; gap: 4px; }
  .insp-actions button, .insp-btn-sm {
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border: 1px solid var(--vscode-panel-border);
    border-radius: 4px;
    padding: 3px 6px;
    font-size: 11px;
    cursor: pointer;
  }
  .insp-actions button.danger { background: #932020; color: #fff; border-color: #c62828; }
  .insp-btn-primary {
    width: 100%;
    margin-top: 6px;
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border: none;
    border-radius: 4px;
    padding: 6px 8px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .insp-section {
    padding: 8px 0;
    border-bottom: 1px solid var(--vscode-panel-border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .insp-sec-title { font-size: 11px; font-weight: 700; text-transform: uppercase; opacity: 0.75; }
  .insp-sub { font-size: 11px; font-weight: 600; margin-top: 4px; opacity: 0.85; }
  .insp-section label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 11px;
    flex: 1;
  }
  .insp-section label.chk {
    flex-direction: row;
    align-items: center;
    gap: 5px;
  }
  .insp-section input[type="text"],
  .insp-section input[type="number"],
  .insp-section select {
    width: 100%;
    background: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    border: 1px solid var(--vscode-input-border, var(--vscode-panel-border));
    border-radius: 3px;
    padding: 3px 5px;
    font-size: 11px;
  }
  .insp-section input[type="color"] {
    width: 100%;
    height: 24px;
    padding: 0;
    border: 1px solid var(--vscode-panel-border);
    background: transparent;
    cursor: pointer;
  }
  .insp-row { display: flex; gap: 6px; align-items: flex-end; }
  .drop-hover { outline: 2px dashed #3DDC84 !important; background-color: rgba(61, 220, 132, 0.14) !important; }
  .drop-before { box-shadow: inset 0 3px 0 0 #3DDC84 !important; }
  .drop-after { box-shadow: inset 0 -3px 0 0 #3DDC84 !important; }
  .phone-shell.device-round { border-radius: 50%; border-width: 12px; }
  .phone-shell.device-round .status-bar { justify-content: center; gap: 8px; font-size: 10px; }
  .phone-shell.device-tv { border-radius: 10px; border-width: 10px; }
  .phone-shell.device-tablet { border-radius: 20px; border-width: 10px; }
  ${nodeStyles.join('\n  ')}
</style>
</head>
<body>
  <div class="toolbar">
    <span class="tb-title" title="${escapeHtml(opts.fileName)}">${escapeHtml(opts.fileName)}</span>
    <span class="tb-group">
      ${opts.composePreviews.length > 0 ? `<select id="composeSelect" title="Compose Preview">${previewOptions}</select>` : ''}
      <select id="deviceSelect" title="Device Model">${deviceOptions}</select>
    </span>
    <span class="tb-group">
      <button id="themeBtn" title="Toggle Light / Dark Theme">${this.darkTheme ? '🌙' : '☀️'}</button>
      <button id="orientBtn" title="Rotate Portrait / Landscape">${this.landscape ? '⬌' : '⬍'}</button>
      <span class="zoom-group">
        <button id="zoomOutBtn" title="Zoom Out">-</button>
        <select id="zoomSelect" title="Zoom">${zoomOptions}</select>
        <button id="zoomInBtn" title="Zoom In">+</button>
      </span>
    </span>
    <span class="tb-group">
      ${opts.mode === 'xml' || opts.mode === 'compose' ? `<button id="designBtn" class="${this.designMode ? 'primary' : ''}" title="Toggle Visual UI Designer">🎨 Design</button><button id="interactiveBtn" class="${this.interactiveMode ? 'primary' : ''}" title="Interactive Test Mode (Click buttons, type in fields, toggle switches)">▶ Test</button><button id="boundsBtn" class="${this.layoutBounds ? 'primary' : ''}" title="Show Layout Bounds">⊞</button><select id="fontScaleSelect" title="Font Scale">${[0.85, 1, 1.15, 1.3].map((s) => `<option value="${s}" ${this.fontScale === s ? 'selected' : ''}>Aa ${s}x</option>`).join('')}</select>` : ''}
      ${isXmlDesigner || isComposeDesigner ? `<button id="togglePaletteBtn" class="${this.showPalette ? 'primary' : ''}" title="Show / Hide Widgets">◧</button><button id="toggleInspectorBtn" class="${this.showInspector ? 'primary' : ''}" title="Show / Hide Inspector">◨</button>` : ''}
      <button id="refreshBtn" title="Refresh Preview">↻</button>
    </span>
    <span class="tb-group">
      <button id="streamBtn" class="${this.streaming ? 'streaming' : 'primary'}" title="Stream live Android device/emulator screen">${this.streaming ? '⏹ Stop' : '▶ Live'}</button>
      <button id="captureBtn" title="Take Device Snapshot">📷</button>
      ${this.deviceSnapshotDataUrl && !this.streaming ? '<button id="clearSnapBtn" title="Back to Layout">↩</button>' : ''}
    </span>
    <button id="buildCenterBtn" title="Gradle, AGP, Kotlin/JDK, APK/AAB Publish & Keystore Signing">⚙ Build & Signing</button>
  </div>
  <div class="designer-workspace">
    ${
      isXmlDesigner && !this.showPalette
        ? `<div class="collapsed-rail close-palette-btn" title="Expand Widgets"><span>▶</span><span class="rail-label">Widgets</span></div>`
        : isComposeDesigner && !this.showPalette
          ? `<div class="collapsed-rail close-palette-btn" title="Expand Widgets"><span>▶</span><span class="rail-label">Widgets</span></div>`
          : ''
    }
    ${
      isXmlDesigner && this.showPalette
        ? `<aside class="palette-panel">
            <div class="pal-title" style="display:flex;justify-content:space-between;align-items:center;"><span>XML Widgets</span><button class="insp-btn-sm close-palette-btn" title="Collapse Widgets">✕</button></div>
            <div class="pal-item" draggable="true" data-widget="TextView">𝐓 TextView</div>
            <div class="pal-item" draggable="true" data-widget="Button">▭ Button</div>
            <div class="pal-item" draggable="true" data-widget="EditText">✎ EditText</div>
            <div class="pal-item" draggable="true" data-widget="ImageView">🖼 ImageView</div>
            <div class="pal-item" draggable="true" data-widget="CheckBox">☑ CheckBox</div>
            <div class="pal-item" draggable="true" data-widget="Switch">Toggle Switch</div>
            <div class="pal-item" draggable="true" data-widget="ProgressBar">◌ ProgressBar</div>
            <div class="pal-title">XML Layouts</div>
            <div class="pal-item" draggable="true" data-widget="LinearLayout">☰ LinearLayout (V)</div>
            <div class="pal-item" draggable="true" data-widget="LinearLayoutH">⫼ LinearLayout (H)</div>
            <div class="pal-item" draggable="true" data-widget="ConstraintLayout">⊞ ConstraintLayout</div>
            <div class="pal-item" draggable="true" data-widget="FrameLayout">▢ FrameLayout</div>
            <div class="pal-item" draggable="true" data-widget="CardView">🃏 CardView</div>
            <div class="pal-item" draggable="true" data-widget="ScrollView">↕ ScrollView</div>
            <div class="pal-item" draggable="true" data-widget="RecyclerView">≣ RecyclerView</div>
          </aside>`
        : isComposeDesigner && this.showPalette
          ? `<aside class="palette-panel">
              <div class="pal-title" style="display:flex;justify-content:space-between;align-items:center;"><span>Compose UI</span><button class="insp-btn-sm close-palette-btn" title="Collapse Widgets">✕</button></div>
              <div class="pal-item" draggable="true" data-widget="Text">𝐓 Text</div>
              <div class="pal-item" draggable="true" data-widget="Button">▭ Button</div>
              <div class="pal-item" draggable="true" data-widget="OutlinedTextField">✎ TextField</div>
              <div class="pal-item" draggable="true" data-widget="Switch">Toggle Switch</div>
              <div class="pal-item" draggable="true" data-widget="Checkbox">☑ Checkbox</div>
              <div class="pal-item" draggable="true" data-widget="FloatingActionButton">⊕ FAB</div>
              <div class="pal-item" draggable="true" data-widget="Spacer">↕ Spacer</div>
              <div class="pal-title">Compose Layouts</div>
              <div class="pal-item" draggable="true" data-widget="Column">☰ Column</div>
              <div class="pal-item" draggable="true" data-widget="Row">⫼ Row</div>
              <div class="pal-item" draggable="true" data-widget="Box">▢ Box</div>
              <div class="pal-item" draggable="true" data-widget="Card">🃏 Card</div>
            </aside>`
          : ''
    }
    <div class="canvas">
      <div class="${shellClasses}">
        ${
          this.deviceSnapshotDataUrl
            ? ''
            : `<div class="status-bar"><span>9:41</span><span>${escapeHtml(dims.label)}</span></div>`
        }
        <div class="screen-body" id="screenBody">${contentHtml}<div id="previewToast" class="preview-toast"></div></div>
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
    ${
      isXmlDesigner && this.showInspector
        ? `<aside class="inspector-panel"><div style="display:flex;justify-content:flex-end;margin-bottom:4px;"><button class="insp-btn-sm close-inspector-btn" title="Collapse Inspector">✕ Hide</button></div>${this.renderInspectorPanel(selectedNode)}</aside>`
        : isComposeDesigner && this.showInspector
          ? `<aside class="inspector-panel"><div style="display:flex;justify-content:flex-end;margin-bottom:4px;"><button class="insp-btn-sm close-inspector-btn" title="Collapse Inspector">✕ Hide</button></div>${this.renderComposeInspectorPanel(selectedNode)}</aside>`
          : (isXmlDesigner || isComposeDesigner) && !this.showInspector
            ? `<div class="collapsed-rail right close-inspector-btn" title="Expand Inspector"><span>◀</span><span class="rail-label">Inspector</span></div>`
            : ''
    }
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
    document.getElementById('designBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'toggleDesignMode' });
    });
    document.getElementById('interactiveBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'toggleInteractiveMode' });
    });
    document.getElementById('boundsBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'toggleLayoutBounds' });
    });
    document.getElementById('fontScaleSelect')?.addEventListener('change', (e) => {
      vscode.postMessage({ type: 'setFontScale', scale: Number(e.target.value) });
    });
    document.getElementById('togglePaletteBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'togglePalette' });
    });
    document.getElementById('toggleInspectorBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'toggleInspector' });
    });
    document.querySelectorAll('.close-palette-btn').forEach((b) => {
      b.addEventListener('click', () => vscode.postMessage({ type: 'togglePalette' }));
    });
    document.querySelectorAll('.close-inspector-btn').forEach((b) => {
      b.addEventListener('click', () => vscode.postMessage({ type: 'toggleInspector' }));
    });
    document.getElementById('buildCenterBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'openBuildReleaseCenter' });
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

    const isDesignMode = ${showDesigner ? 'true' : 'false'};
    const isInteractiveMode = ${this.interactiveMode ? 'true' : 'false'};
    const isComposeMode = ${isComposeDesigner ? 'true' : 'false'};
    const selectedLine = ${this.selectedNodeLine ?? 'null'};

    let toastTimer = null;
    const showPreviewToast = (msg) => {
      const t = document.getElementById('previewToast');
      if (!t) return;
      t.textContent = msg;
      t.classList.add('show');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
    };

    document.querySelectorAll('[data-line]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (isInteractiveMode) {
          const line = Number(el.getAttribute('data-line'));
          if (el.classList.contains('node-Switch') || el.classList.contains('node-CheckBox')) {
            const cur = el.getAttribute('data-checked') === 'true';
            const next = !cur;
            el.setAttribute('data-checked', String(next));
            const label = el.getAttribute('data-label') || 'Toggle';
            const icon = el.classList.contains('node-Switch') ? (next ? '[●]' : '[○]') : (next ? '[✓]' : '[☐]');
            el.textContent = icon + ' ' + label;
            showPreviewToast(label + ': ' + (next ? 'ON' : 'OFF'));
            return;
          }
          if (el.classList.contains('node-Button') || el.classList.contains('node-FloatingActionButton')) {
            const label = (el.textContent || 'Button').trim();
            showPreviewToast('Clicked "' + label + '" (line ' + line + ')');
            return;
          }
          if (el.classList.contains('node-EditText')) {
            return;
          }
          showPreviewToast('Tapped element at line ' + line);
          return;
        }
        document.querySelectorAll('.selected-node').forEach((n) => n.classList.remove('selected-node'));
        el.classList.add('selected-node');
        const line = Number(el.getAttribute('data-line'));
        if (isDesignMode) {
          vscode.postMessage({ type: 'selectNode', line });
        } else {
          vscode.postMessage({ type: 'jumpToLine', line });
        }
      });
    });

    if (isDesignMode) {
      let draggedWidget = null;
      let draggedNodeLine = null;
      let dragStartPos = null;

      document.querySelectorAll('.pal-item[data-widget]').forEach((item) => {
        item.addEventListener('dragstart', (ev) => {
          draggedWidget = item.getAttribute('data-widget');
          draggedNodeLine = null;
          if (ev.dataTransfer) {
            ev.dataTransfer.setData('text/plain', draggedWidget || '');
            ev.dataTransfer.effectAllowed = 'copy';
          }
        });
        item.addEventListener('dblclick', () => {
          const w = item.getAttribute('data-widget');
          if (w) {
            vscode.postMessage({
              type: isComposeMode ? 'composeInsertWidget' : 'xmlInsertWidget',
              widgetType: w,
              targetLine: selectedLine ?? undefined,
            });
          }
        });
      });

      document.querySelectorAll('.android-node[data-line]').forEach((nodeEl) => {
        nodeEl.setAttribute('draggable', 'true');
        nodeEl.addEventListener('dragstart', (ev) => {
          ev.stopPropagation();
          draggedWidget = null;
          draggedNodeLine = Number(nodeEl.getAttribute('data-line'));
          dragStartPos = { x: ev.clientX, y: ev.clientY };
          if (ev.dataTransfer) {
            ev.dataTransfer.setData('text/plain', String(draggedNodeLine));
            ev.dataTransfer.effectAllowed = 'move';
          }
        });
      });

      const composeContainers = new Set([
        'Column', 'Row', 'Box', 'Card', 'ElevatedCard', 'OutlinedCard',
        'Surface', 'Scaffold', 'LazyColumn', 'LazyRow',
        'LinearLayout', 'RowLayout', 'FrameLayout', 'CardView', 'ScrollView', 'NestedScrollView'
      ]);
      const getComposeDropPlacement = (target, ev) => {
        const targetLineAttr = target.getAttribute('data-line');
        if (!targetLineAttr) return 'inside';
        const rect = target.getBoundingClientRect();
        const isContainer = Array.from(target.classList).some(
          (c) => c.startsWith('node-') && composeContainers.has(c.slice(5))
        );
        const relY = rect.height > 0 ? (ev.clientY - rect.top) / rect.height : 0.5;
        if (isContainer) {
          const hasChildNodes = target.querySelector('.android-node[data-line]') !== null;
          if (!hasChildNodes || (relY >= 0.2 && relY <= 0.8) || ev.altKey || ev.shiftKey) {
            return 'inside';
          }
        }
        const parentRow = target.parentElement?.classList.contains('node-Row') || target.parentElement?.classList.contains('node-RowLayout');
        if (parentRow && rect.width > 0) {
          return (ev.clientX - rect.left) < rect.width / 2 ? 'before' : 'after';
        }
        return relY < 0.5 ? 'before' : 'after';
      };
      const isCenterDrop = (target, ev) => {
        const rect = target.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        const rx = (ev.clientX - rect.left) / rect.width;
        const ry = (ev.clientY - rect.top) / rect.height;
        return rx >= 0.33 && rx <= 0.67 && ry >= 0.25 && ry <= 0.75;
      };
      const clearDropClasses = (el) => {
        el.classList.remove('drop-hover', 'drop-before', 'drop-after');
      };

      const dropTargets = [document.getElementById('screenBody'), ...Array.from(document.querySelectorAll('.android-node[data-line]'))].filter(Boolean);
      dropTargets.forEach((target) => {
        target.addEventListener('dragover', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          clearDropClasses(target);
          if (isComposeMode && (draggedNodeLine || draggedWidget)) {
            const targetLine = target.getAttribute('data-line') ? Number(target.getAttribute('data-line')) : undefined;
            if (draggedNodeLine && targetLine === draggedNodeLine) return;
            const placement = getComposeDropPlacement(target, ev);
            if (placement === 'before') target.classList.add('drop-before');
            else if (placement === 'after') target.classList.add('drop-after');
            else target.classList.add('drop-hover');
          } else {
            target.classList.add('drop-hover');
          }
        });
        target.addEventListener('dragleave', (ev) => {
          ev.stopPropagation();
          clearDropClasses(target);
        });
        target.addEventListener('drop', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          clearDropClasses(target);
          const rect = target.getBoundingClientRect();
          const dropX = Math.max(0, Math.round(ev.clientX - rect.left));
          const dropY = Math.max(0, Math.round(ev.clientY - rect.top));
          if (draggedWidget) {
            const targetLine = target.getAttribute('data-line') ? Number(target.getAttribute('data-line')) : undefined;
            const placement = isComposeMode ? getComposeDropPlacement(target, ev) : 'inside';
            const alignCenter = isComposeMode && placement === 'inside' && isCenterDrop(target, ev);
            vscode.postMessage({
              type: isComposeMode ? 'composeInsertWidget' : 'xmlInsertWidget',
              widgetType: draggedWidget,
              targetLine,
              placement,
              alignCenter,
              dropX,
              dropY,
            });
            draggedWidget = null;
          } else if (draggedNodeLine && isComposeMode) {
            const targetLine = target.getAttribute('data-line') ? Number(target.getAttribute('data-line')) : undefined;
            if (targetLine !== draggedNodeLine) {
              const placement = getComposeDropPlacement(target, ev);
              vscode.postMessage({
                type: 'composeRepositionNode',
                draggedLine: draggedNodeLine,
                targetLine,
                placement,
              });
            }
            draggedNodeLine = null;
            dragStartPos = null;
          } else if (draggedNodeLine && dragStartPos && !isComposeMode) {
            const parentRect = (target.closest('.node-ConstraintLayout') || document.getElementById('screenBody'))?.getBoundingClientRect();
            if (parentRect) {
              const mx = Math.max(0, Math.round(ev.clientX - parentRect.left - 24));
              const my = Math.max(0, Math.round(ev.clientY - parentRect.top - 16));
              vscode.postMessage({
                type: 'xmlUpdateAttrs',
                nodeLine: draggedNodeLine,
                updates: {
                  'android:layout_marginStart': mx + 'dp',
                  'android:layout_marginTop': my + 'dp',
                  'app:layout_constraintStart_toStartOf': 'parent',
                  'app:layout_constraintTop_toTopOf': 'parent',
                },
              });
            }
            draggedNodeLine = null;
            dragStartPos = null;
          }
        });
      });

      const sendAttr = (updates) => {
        if (!selectedLine) return;
        vscode.postMessage({ type: 'xmlUpdateAttrs', nodeLine: selectedLine, updates });
      };
      document.getElementById('attrText')?.addEventListener('change', (e) => sendAttr({ 'android:text': e.target.value }));
      document.getElementById('attrHint')?.addEventListener('change', (e) => sendAttr({ 'android:hint': e.target.value }));
      document.getElementById('attrWidthPreset')?.addEventListener('change', (e) => {
        if (e.target.value !== 'custom') sendAttr({ 'android:layout_width': e.target.value });
      });
      document.getElementById('attrWidthCustom')?.addEventListener('change', (e) => sendAttr({ 'android:layout_width': e.target.value }));
      document.getElementById('attrHeightPreset')?.addEventListener('change', (e) => {
        if (e.target.value !== 'custom') sendAttr({ 'android:layout_height': e.target.value });
      });
      document.getElementById('attrHeightCustom')?.addEventListener('change', (e) => sendAttr({ 'android:layout_height': e.target.value }));
      document.getElementById('attrTextSize')?.addEventListener('change', (e) => sendAttr({ 'android:textSize': e.target.value ? e.target.value + 'sp' : '' }));
      document.getElementById('attrTextColor')?.addEventListener('change', (e) => sendAttr({ 'android:textColor': e.target.value }));

      const updateTextStyle = () => {
        const b = document.getElementById('attrBold')?.checked;
        const it = document.getElementById('attrItalic')?.checked;
        const val = b && it ? 'bold|italic' : b ? 'bold' : it ? 'italic' : '';
        sendAttr({ 'android:textStyle': val });
      };
      document.getElementById('attrBold')?.addEventListener('change', updateTextStyle);
      document.getElementById('attrItalic')?.addEventListener('change', updateTextStyle);
      document.getElementById('attrGravity')?.addEventListener('change', (e) => sendAttr({ 'android:gravity': e.target.value }));
      document.getElementById('attrPadding')?.addEventListener('change', (e) => sendAttr({ 'android:padding': e.target.value ? e.target.value + 'dp' : '' }));
      document.getElementById('attrMarginStart')?.addEventListener('change', (e) => sendAttr({ 'android:layout_marginStart': e.target.value ? e.target.value + 'dp' : '' }));
      document.getElementById('attrMarginTop')?.addEventListener('change', (e) => sendAttr({ 'android:layout_marginTop': e.target.value ? e.target.value + 'dp' : '' }));
      document.getElementById('attrMarginEnd')?.addEventListener('change', (e) => sendAttr({ 'android:layout_marginEnd': e.target.value ? e.target.value + 'dp' : '' }));
      document.getElementById('attrMarginBottom')?.addEventListener('change', (e) => sendAttr({ 'android:layout_marginBottom': e.target.value ? e.target.value + 'dp' : '' }));
      document.getElementById('applySolidBgBtn')?.addEventListener('click', () => {
        const c = document.getElementById('attrBgColor')?.value || '#6750A4';
        sendAttr({ 'android:background': c, 'app:backgroundTint': c });
      });
      document.getElementById('clearBgBtn')?.addEventListener('click', () => {
        sendAttr({ 'android:background': '', 'app:backgroundTint': '' });
      });
      document.getElementById('applyShapeBtn')?.addEventListener('click', () => {
        if (!selectedLine) return;
        vscode.postMessage({
          type: 'xmlApplyShape',
          nodeLine: selectedLine,
          shapeType: document.getElementById('shapeType')?.value || 'rectangle',
          fillColor: document.getElementById('shapeFill')?.value || '#6750A4',
          cornerRadiusDp: Number(document.getElementById('shapeRadius')?.value || 12),
          strokeWidthDp: Number(document.getElementById('shapeStrokeW')?.value || 0),
          strokeColor: document.getElementById('shapeStrokeC')?.value || '#1D1B20',
        });
      });
      document.getElementById('cCenterH')?.addEventListener('click', () => sendAttr({
        'app:layout_constraintStart_toStartOf': 'parent',
        'app:layout_constraintEnd_toEndOf': 'parent',
        'android:layout_marginStart': '',
      }));
      document.getElementById('cCenterV')?.addEventListener('click', () => sendAttr({
        'app:layout_constraintTop_toTopOf': 'parent',
        'app:layout_constraintBottom_toBottomOf': 'parent',
        'android:layout_marginTop': '',
      }));
      document.getElementById('cTopStart')?.addEventListener('click', () => sendAttr({
        'app:layout_constraintStart_toStartOf': 'parent',
        'app:layout_constraintTop_toTopOf': 'parent',
        'app:layout_constraintEnd_toEndOf': '',
        'app:layout_constraintBottom_toBottomOf': '',
      }));
      document.getElementById('inspMoveUp')?.addEventListener('click', () => {
        if (selectedLine) vscode.postMessage({ type: 'xmlMoveNode', nodeLine: selectedLine, direction: 'up' });
      });
      document.getElementById('inspMoveDown')?.addEventListener('click', () => {
        if (selectedLine) vscode.postMessage({ type: 'xmlMoveNode', nodeLine: selectedLine, direction: 'down' });
      });
      document.getElementById('inspDup')?.addEventListener('click', () => {
        if (selectedLine) vscode.postMessage({ type: 'xmlDuplicateNode', nodeLine: selectedLine });
      });
      document.getElementById('inspDel')?.addEventListener('click', () => {
        if (selectedLine) vscode.postMessage({ type: 'xmlDeleteNode', nodeLine: selectedLine });
      });

      const sendCompose = (updates) => {
        if (!selectedLine) return;
        vscode.postMessage({ type: 'composeUpdateAttrs', nodeLine: selectedLine, updates });
      };
      document.getElementById('cText')?.addEventListener('change', (e) => sendCompose({ text: e.target.value }));
      document.getElementById('cFontSize')?.addEventListener('change', (e) => sendCompose({ fontSize: e.target.value }));
      document.getElementById('cTextColor')?.addEventListener('change', (e) => sendCompose({ textColor: e.target.value }));
      document.getElementById('cFontWeight')?.addEventListener('change', (e) => sendCompose({ fontWeight: e.target.value }));
      document.getElementById('cWidthPreset')?.addEventListener('change', (e) => {
        if (e.target.value !== 'custom') sendCompose({ width: e.target.value });
      });
      document.getElementById('cWidthDp')?.addEventListener('change', (e) => sendCompose({ width: e.target.value }));
      document.getElementById('cHeightDp')?.addEventListener('change', (e) => sendCompose({ height: e.target.value }));
      document.getElementById('cPadding')?.addEventListener('change', (e) => sendCompose({ padding: e.target.value }));
      document.getElementById('cApplyBg')?.addEventListener('click', () => {
        sendCompose({
          background: document.getElementById('cBgColor')?.value || '#6750A4',
          shapeType: document.getElementById('cShapeType')?.value || 'rounded',
          cornerRadius: document.getElementById('cRadius')?.value || '12',
        });
      });
      document.getElementById('cClearBg')?.addEventListener('click', () => sendCompose({ background: '' }));
      document.getElementById('cApplyStyleBtn')?.addEventListener('click', () => {
        sendCompose({
          background: document.getElementById('cBgColor')?.value || '#6750A4',
          shapeType: document.getElementById('cShapeType')?.value || 'rounded',
          cornerRadius: document.getElementById('cRadius')?.value || '12',
          borderWidth: document.getElementById('cBorderW')?.value || '0',
          borderColor: document.getElementById('cBorderC')?.value || '#1D1B20',
        });
      });
      document.getElementById('cAlignH')?.addEventListener('change', (e) => sendCompose({ horizontalAlignment: e.target.value }));
      document.getElementById('cGap')?.addEventListener('change', (e) => sendCompose({ spacedBy: e.target.value }));
      document.getElementById('cMoveUp')?.addEventListener('click', () => {
        if (selectedLine) vscode.postMessage({ type: 'composeMoveNode', nodeLine: selectedLine, direction: 'up' });
      });
      document.getElementById('cMoveDown')?.addEventListener('click', () => {
        if (selectedLine) vscode.postMessage({ type: 'composeMoveNode', nodeLine: selectedLine, direction: 'down' });
      });
      document.getElementById('cDup')?.addEventListener('click', () => {
        if (selectedLine) vscode.postMessage({ type: 'composeDuplicateNode', nodeLine: selectedLine });
      });
      document.getElementById('cDel')?.addEventListener('click', () => {
        if (selectedLine) vscode.postMessage({ type: 'composeDeleteNode', nodeLine: selectedLine });
      });
    }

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
    if (node.attrs.margin) styles.push(`margin: ${cssVal(node.attrs.margin)}`);
    if (node.attrs.marginLeft) styles.push(`margin-left: ${cssVal(node.attrs.marginLeft)}`);
    if (node.attrs.marginTop) styles.push(`margin-top: ${cssVal(node.attrs.marginTop)}`);
    if (node.attrs.marginRight) styles.push(`margin-right: ${cssVal(node.attrs.marginRight)}`);
    if (node.attrs.marginBottom) styles.push(`margin-bottom: ${cssVal(node.attrs.marginBottom)}`);
    if (node.attrs.gravity === 'center') styles.push('text-align: center; justify-content: center; align-items: center');
    else if (node.attrs.gravity === 'end' || node.attrs.gravity === 'right') styles.push('text-align: right; justify-content: flex-end');
    if (node.attrs.layout_constraintStart_toStartOf === 'parent' && node.attrs.layout_constraintEnd_toEndOf === 'parent') {
      styles.push('align-self: center');
    }
    if (node.attrs.justifyContent) {
      styles.push(`justify-content: ${node.attrs.justifyContent}`);
      if (node.kind === 'FrameLayout') {
        styles.push(`justify-items: ${node.attrs.justifyContent}`);
      }
    }
    if (node.attrs.alignItems) {
      styles.push(`align-items: ${node.attrs.alignItems}`);
    }
    if (node.attrs.alignSelf) {
      styles.push(`align-self: ${node.attrs.alignSelf}`);
      styles.push(`justify-self: ${node.attrs.alignSelf}`);
    }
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
      if (node.attrs.borderRadius === '9999px' && node.attrs.layout_width && node.attrs.layout_width === node.attrs.layout_height) {
        styles.push('padding: 0');
      }
    }
    if (node.attrs.cutCorner) {
      const [ts, te, be, bs] = node.attrs.cutCorner.split(',');
      styles.push('border-radius: 0');
      styles.push(
        `clip-path: polygon(${ts} 0, calc(100% - ${te}) 0, 100% ${te}, 100% calc(100% - ${be}), calc(100% - ${be}) 100%, ${bs} 100%, 0 calc(100% - ${bs}), 0 ${ts})`
      );
    }
    if (node.attrs.elevation) {
      styles.push('box-shadow: 0 3px 8px rgba(0,0,0,0.22)');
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
    else if (node.attrs.layout_height === 'match_parent') styles.push('flex: 1; height: 100%');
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
      if (this.interactiveMode) {
        const ph = escapeHtml(node.hint || node.text || 'Input');
        const val = node.text && node.text !== node.hint ? escapeHtml(node.text) : '';
        inner = `<input class="preview-live-input" type="text" placeholder="${ph}" value="${val}" />`;
      } else {
        inner = escapeHtml(node.text || node.hint || 'Input');
      }
    } else if (node.kind === 'ImageView') {
      inner = node.attrs.iconLabel
        ? `★ ${escapeHtml(node.attrs.iconLabel)}`
        : node.attrs.src
          ? this.resolveDrawableHtml(node.attrs.src, node.text || 'Image')
          : 'Image';
    } else if (node.kind === 'Switch' || node.kind === 'CheckBox') {
      const box = node.kind === 'Switch' ? '[●]' : '[✓]';
      inner = `${box} ${escapeHtml(node.text || node.kind)}`;
    } else if (node.kind === 'RecyclerView' && node.children.length === 0) {
      inner = '<div>Item 1</div><div>Item 2</div><div>Item 3</div>';
    } else if (node.text && node.children.length === 0) {
      inner = escapeHtml(node.text);
    }

    const selectedCls = this.selectedNodeLine === node.line ? ' selected-node' : '';
    const extraData =
      node.kind === 'Switch' || node.kind === 'CheckBox'
        ? ` data-checked="true" data-label="${escapeHtml(node.text || node.kind)}"`
        : '';
    return `<div class="android-node node-${escapeHtml(node.kind)}${extraClass}${selectedCls}" data-line="${node.line}"${extraData} title="${escapeHtml(node.kind)} (line ${node.line})">${inner}${childrenHtml}</div>`;
  }

  private resolveDrawableHtml(srcRef: string, altText: string): string {
    const cleanName = srcRef.replace(/^@(?:drawable|mipmap)\//, '').trim();
    if (!cleanName) return 'Image';

    const resDirs: string[] = [];
    if (this.activeDocumentUri) {
      let cur = path.dirname(this.activeDocumentUri.fsPath);
      for (let i = 0; i < 8; i++) {
        const mainRes = path.join(cur, 'src', 'main', 'res');
        if (fs.existsSync(mainRes)) {
          resDirs.push(mainRes);
          break;
        }
        const parent = path.dirname(cur);
        if (parent === cur) break;
        cur = parent;
      }
    }
    if (this.state.project) {
      for (const m of this.state.project.modules) {
        const r = path.join(m.dir, 'src', 'main', 'res');
        if (fs.existsSync(r) && !resDirs.includes(r)) resDirs.push(r);
      }
    }

    const folderPriority = [
      'drawable-xxxhdpi',
      'drawable-xxhdpi',
      'drawable-xhdpi',
      'drawable-hdpi',
      'drawable-mdpi',
      'drawable',
      'drawable-v24',
      'mipmap-xxxhdpi',
      'mipmap-xxhdpi',
      'mipmap-xhdpi',
      'mipmap-hdpi',
      'mipmap',
    ];

    for (const resDir of resDirs) {
      let subDirs: string[] = [];
      try {
        subDirs = fs
          .readdirSync(resDir, { withFileTypes: true })
          .filter((d) => d.isDirectory() && (d.name.startsWith('drawable') || d.name.startsWith('mipmap')))
          .map((d) => d.name)
          .sort((a, b) => {
            const ia = folderPriority.indexOf(a);
            const ib = folderPriority.indexOf(b);
            return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
          });
      } catch {
        continue;
      }

      for (const sub of subDirs) {
        const dirPath = path.join(resDir, sub);
        for (const ext of ['.png', '.jpg', '.jpeg', '.webp', '.gif']) {
          const candidate = path.join(dirPath, `${cleanName}${ext}`);
          if (fs.existsSync(candidate)) {
            try {
              const mime = ext === '.jpg' ? 'jpeg' : ext.slice(1);
              const b64 = fs.readFileSync(candidate).toString('base64');
              return `<img src="data:image/${mime};base64,${b64}" alt="${escapeHtml(altText)}" style="max-width:100%;max-height:140px;object-fit:contain;display:block;" />`;
            } catch {
              // Ignore read error
            }
          }
        }
        const xmlCandidate = path.join(dirPath, `${cleanName}.xml`);
        if (fs.existsSync(xmlCandidate)) {
          try {
            const xml = fs.readFileSync(xmlCandidate, 'utf8');
            if (xml.includes('<vector')) {
              const vw = xml.match(/android:viewportWidth\s*=\s*["']([^"']+)["']/)?.[1] ?? '24';
              const vh = xml.match(/android:viewportHeight\s*=\s*["']([^"']+)["']/)?.[1] ?? '24';
              const paths = Array.from(xml.matchAll(/<path\b([^>]*)\/?>/g)).map((m) => {
                const attrs = m[1];
                const d = attrs.match(/android:pathData\s*=\s*["']([^"']+)["']/)?.[1] ?? '';
                const fill = attrs.match(/android:fillColor\s*=\s*["']([^"']+)["']/)?.[1] ?? '#3DDC84';
                const stroke = attrs.match(/android:strokeColor\s*=\s*["']([^"']+)["']/)?.[1];
                const sw = attrs.match(/android:strokeWidth\s*=\s*["']([^"']+)["']/)?.[1];
                const normColor = (c: string) => (c.startsWith('#') && c.length === 9 ? `#${c.slice(3)}${c.slice(1, 3)}` : c.startsWith('@') ? '#3DDC84' : c);
                return `<path d="${escapeHtml(d)}" fill="${escapeHtml(normColor(fill))}"${stroke ? ` stroke="${escapeHtml(normColor(stroke))}"` : ''}${sw ? ` stroke-width="${escapeHtml(sw)}"` : ''}/>`;
              });
              if (paths.length > 0) {
                return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${escapeHtml(vw)} ${escapeHtml(vh)}" style="width:64px;height:64px;display:block;">${paths.join('')}</svg>`;
              }
            }
          } catch {
            // Ignore XML read error
          }
        }
      }
    }

    return escapeHtml(cleanName);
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
