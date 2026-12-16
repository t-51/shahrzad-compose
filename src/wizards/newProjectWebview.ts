import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { ensureGradleWrapper } from '../android/gradleWrapper';
import { listInstalledAndroidPlatforms, writeLocalPropertiesSdkDir } from '../android/sdkSelector';
import { resolveAndroidEnvironment } from '../core/environment';
import {
  buildAndroidProjectFiles,
  PROJECT_TEMPLATE_CATALOG,
  ProjectTemplateKind,
} from './templates';

interface CreateProjectPayload {
  template: ProjectTemplateKind;
  appName: string;
  packageName: string;
  parentDir: string;
  minSdk: number;
  compileSdk: number;
  downloadWrapper: boolean;
  openInNewWindow: boolean;
}

export class NewProjectWebview {
  private static instance: NewProjectWebview | undefined;
  private panel: vscode.WebviewPanel | undefined;

  static show(): void {
    if (!NewProjectWebview.instance) {
      NewProjectWebview.instance = new NewProjectWebview();
    }
    NewProjectWebview.instance.open();
  }

  private open(): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Active);
      return;
    }

    this.panel = vscode.window.createWebviewPanel(
      'androidStudioNewProject',
      'New Android Project',
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true }
    );

    const envInfo = resolveAndroidEnvironment();
    const installedPlatforms = listInstalledAndroidPlatforms(envInfo.sdkPath);
    const defaultParentDir = path.join(os.homedir(), 'AndroidStudioProjects');
    const nonce = crypto.randomBytes(16).toString('hex');

    this.panel.webview.html = this.buildHtml(nonce, {
      templates: PROJECT_TEMPLATE_CATALOG,
      defaultParentDir,
      sdkPath: envInfo.sdkPath,
      installedApis: installedPlatforms.map((p) => ({
        apiLevel: p.apiLevel,
        label: p.label,
      })),
    });

    this.panel.webview.onDidReceiveMessage((msg: Record<string, unknown>) => {
      void this.handleMessage(msg);
    });

    this.panel.onDidDispose(() => {
      this.panel = undefined;
    });
  }

  private async handleMessage(msg: Record<string, unknown>): Promise<void> {
    switch (msg.type) {
      case 'browseFolder': {
        const current = typeof msg.currentPath === 'string' && fs.existsSync(msg.currentPath)
          ? vscode.Uri.file(msg.currentPath)
          : vscode.Uri.file(os.homedir());
        const picked = await vscode.window.showOpenDialog({
          defaultUri: current,
          canSelectFiles: false,
          canSelectFolders: true,
          canSelectMany: false,
          openLabel: 'Select Save Location',
        });
        if (picked && picked[0]) {
          void this.panel?.webview.postMessage({
            type: 'folderSelected',
            path: picked[0].fsPath,
          });
        }
        break;
      }

      case 'createProject': {
        const payload = msg.payload as CreateProjectPayload | undefined;
        if (!payload) return;
        await this.createProject(payload);
        break;
      }

      case 'cancel': {
        this.panel?.dispose();
        break;
      }
    }
  }

  private postError(message: string): void {
    void this.panel?.webview.postMessage({ type: 'error', message });
  }

  private async createProject(payload: CreateProjectPayload): Promise<void> {
    const appName = (payload.appName || '').trim();
    const packageName = (payload.packageName || '').trim();
    const parentDir = (payload.parentDir || '').trim();
    const minSdk = Number(payload.minSdk) || 26;
    const compileSdk = Number(payload.compileSdk) || 35;

    if (!appName) {
      this.postError('Application name is required.');
      return;
    }
    if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageName)) {
      this.postError('Enter a valid reverse-domain package name (e.g., com.example.myapp).');
      return;
    }
    if (!parentDir) {
      this.postError('Save location folder is required.');
      return;
    }
    const folderName = appName.replace(/[\s/\\:*?"<>|]+/g, '') || 'MyAndroidApp';
    const projectDir = path.join(parentDir, folderName);

    try {
      if (fs.existsSync(projectDir)) {
        const stat = fs.statSync(projectDir);
        if (!stat.isDirectory()) {
          this.postError(`A file already exists at ${projectDir}.`);
          return;
        }
        if (fs.readdirSync(projectDir).length > 0) {
          this.postError(`Directory is not empty: ${projectDir}. Choose another name or folder.`);
          return;
        }
      }

      const files = buildAndroidProjectFiles({
        appName,
        packageName,
        minSdk,
        compileSdk,
        targetSdk: compileSdk,
        template: payload.template,
      });

      fs.mkdirSync(projectDir, { recursive: true });
      for (const f of files) {
        const dest = path.join(projectDir, f.relativePath);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, f.content, 'utf8');
      }

      const envInfo = resolveAndroidEnvironment(projectDir);
      if (envInfo.sdkPath) {
        writeLocalPropertiesSdkDir(projectDir, envInfo.sdkPath);
      }

      if (payload.downloadWrapper) {
        await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: 'Downloading Gradle Wrapper for new project...',
            cancellable: false,
          },
          async () => {
            try {
              await ensureGradleWrapper(projectDir);
            } catch (err) {
              vscode.window.showWarningMessage(
                `Project created, but Gradle Wrapper download failed (you can retry later): ${
                  err instanceof Error ? err.message : String(err)
                }`
              );
            }
          }
        );
      }

      this.panel?.dispose();
      await vscode.commands.executeCommand(
        'vscode.openFolder',
        vscode.Uri.file(projectDir),
        Boolean(payload.openInNewWindow)
      );
    } catch (err) {
      this.postError(err instanceof Error ? err.message : String(err));
    }
  }

  private buildHtml(
    nonce: string,
    initData: {
      templates: typeof PROJECT_TEMPLATE_CATALOG;
      defaultParentDir: string;
      sdkPath?: string;
      installedApis: Array<{ apiLevel: number; label: string }>;
    }
  ): string {
    const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
    const serializedData = JSON.stringify(initData).replace(/</g, '\\u003c');

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style nonce="${nonce}">
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    height: 100vh;
    display: flex;
    flex-direction: column;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 22px;
    border-bottom: 1px solid var(--vscode-panel-border);
    background: var(--vscode-sideBar-background);
  }
  .header-title {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .header-title h1 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }
  .stepper {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 12px;
  }
  .step-pill {
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid var(--vscode-panel-border);
    opacity: 0.65;
  }
  .step-pill.active {
    opacity: 1;
    font-weight: 600;
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border-color: var(--vscode-button-background);
  }
  .main {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .sidebar {
    width: 210px;
    padding: 16px 12px;
    border-right: 1px solid var(--vscode-panel-border);
    background: var(--vscode-sideBar-background);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .sidebar-label {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    opacity: 0.65;
    padding: 4px 10px 8px;
  }
  .cat-btn {
    display: flex;
    justify-content: space-between;
    align-items: center;
    width: 100%;
    text-align: left;
    padding: 8px 10px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: var(--vscode-foreground);
    font-size: 13px;
    cursor: pointer;
  }
  .cat-btn:hover { background: var(--vscode-list-hoverBackground); }
  .cat-btn.active {
    background: var(--vscode-list-activeSelectionBackground);
    color: var(--vscode-list-activeSelectionForeground);
    font-weight: 600;
  }
  .cat-count {
    font-size: 11px;
    opacity: 0.75;
  }
  .content {
    flex: 1;
    overflow: auto;
    padding: 18px 24px;
  }
  .search-bar {
    display: flex;
    gap: 12px;
    align-items: center;
    margin-bottom: 16px;
  }
  .search-bar input {
    flex: 1;
    max-width: 380px;
    padding: 7px 12px;
    border-radius: 6px;
    border: 1px solid var(--vscode-input-border);
    background: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    font-size: 13px;
  }
  .sdk-status {
    font-size: 12px;
    opacity: 0.8;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(235px, 1fr));
    gap: 14px;
  }
  .card {
    border: 2px solid var(--vscode-panel-border);
    border-radius: 10px;
    padding: 12px;
    background: var(--vscode-sideBar-background);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 10px;
    transition: border-color 0.12s ease, transform 0.1s ease;
  }
  .card:hover {
    border-color: var(--vscode-focusBorder);
  }
  .card.selected {
    border-color: var(--vscode-button-background);
    box-shadow: 0 0 0 1px var(--vscode-button-background);
  }
  .card-preview {
    height: 112px;
    border-radius: 8px;
    background: var(--vscode-editor-background);
    border: 1px solid var(--vscode-panel-border);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 6px;
  }
  .card-meta {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
  }
  .badge {
    font-size: 10px;
    padding: 2px 6px;
    border-radius: 4px;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
    font-weight: 600;
  }
  .rec-tag {
    font-size: 10px;
    color: #3ddc84;
    font-weight: 600;
  }
  .card-title {
    font-size: 14px;
    font-weight: 600;
    margin: 0;
  }
  .card-desc {
    font-size: 12px;
    opacity: 0.8;
    line-height: 1.4;
    margin: 0;
    flex: 1;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .chip {
    font-size: 10px;
    padding: 2px 6px;
    border-radius: 4px;
    border: 1px solid var(--vscode-panel-border);
    opacity: 0.85;
  }
  .config-wrap {
    max-width: 680px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .selected-summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 14px;
    border-radius: 8px;
    border: 1px solid var(--vscode-panel-border);
    background: var(--vscode-sideBar-background);
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .field label {
    font-size: 12px;
    font-weight: 600;
  }
  .field input[type="text"], .field select {
    padding: 7px 10px;
    border-radius: 6px;
    border: 1px solid var(--vscode-input-border);
    background: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    font-size: 13px;
    width: 100%;
  }
  .row-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
  }
  .browse-row {
    display: flex;
    gap: 8px;
  }
  .browse-row input { flex: 1; }
  .hint {
    font-size: 11px;
    opacity: 0.72;
  }
  .hint.invalid {
    color: var(--vscode-errorForeground);
    opacity: 1;
  }
  .chk-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    cursor: pointer;
    padding-top: 4px;
  }
  .error-banner {
    padding: 10px 12px;
    border-radius: 6px;
    background: var(--vscode-inputValidation-errorBackground);
    border: 1px solid var(--vscode-inputValidation-errorBorder);
    color: var(--vscode-errorForeground);
    font-size: 12px;
    display: none;
  }
  .error-banner.visible { display: block; }
  .footer {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
    padding: 12px 22px;
    border-top: 1px solid var(--vscode-panel-border);
    background: var(--vscode-sideBar-background);
  }
  button.primary {
    padding: 7px 16px;
    border: none;
    border-radius: 6px;
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  button.primary:hover { background: var(--vscode-button-hoverBackground); }
  button.primary:disabled { opacity: 0.55; cursor: not-allowed; }
  button.secondary {
    padding: 7px 14px;
    border: 1px solid var(--vscode-panel-border);
    border-radius: 6px;
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    font-size: 13px;
    cursor: pointer;
  }
  .hidden { display: none !important; }
</style>
</head>
<body>
  <div class="header">
    <div class="header-title">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M17.6 9.48l1.84-3.18c.16-.31.04-.69-.26-.85-.29-.15-.65-.06-.83.22l-1.88 3.24a11.43 11.43 0 00-8.94 0L5.65 5.67c-.19-.28-.54-.37-.83-.22-.3.16-.42.54-.26.85l1.84 3.18C4.08 10.76 2.48 13.07 2 15.8h20c-.48-2.73-2.08-5.04-4.4-6.32zM9 13.5a1 1 0 110-2 1 1 0 010 2zm6 0a1 1 0 110-2 1 1 0 010 2z" fill="#3DDC84"/>
      </svg>
      <h1>New Android Project</h1>
    </div>
    <div class="stepper">
      <span id="step1Pill" class="step-pill active">1. Choose Template</span>
      <span>→</span>
      <span id="step2Pill" class="step-pill">2. Configure Project</span>
    </div>
  </div>

  <div id="step1View" class="main">
    <div id="categorySidebar" class="sidebar"></div>
    <div class="content">
      <div class="search-bar">
        <input id="searchInput" type="text" placeholder="Filter templates (Compose, Navigation, MVVM, XML...)" />
        <span id="sdkStatusLabel" class="sdk-status"></span>
      </div>
      <div id="templateGrid" class="grid"></div>
    </div>
  </div>

  <div id="step2View" class="main hidden">
    <div class="content">
      <div class="config-wrap">
        <div class="selected-summary">
          <div>
            <div style="font-size:11px;opacity:0.7;">Selected Template</div>
            <div id="chosenTemplateName" style="font-size:15px;font-weight:600;"></div>
            <div id="chosenTemplateDesc" style="font-size:12px;opacity:0.8;"></div>
          </div>
          <button id="backInlineBtn" class="secondary" type="button">Change Template</button>
        </div>

        <div id="errorBanner" class="error-banner"></div>

        <div class="row-2">
          <div class="field">
            <label for="appNameInput">Application Name</label>
            <input id="appNameInput" type="text" value="MyAndroidApp" />
          </div>
          <div class="field">
            <label for="packageInput">Package Name (applicationId)</label>
            <input id="packageInput" type="text" value="com.example.myandroidapp" />
            <span id="pkgHint" class="hint">Reverse domain format, e.g. com.example.myapp</span>
          </div>
        </div>

        <div class="field">
          <label for="parentDirInput">Save Location</label>
          <div class="browse-row">
            <input id="parentDirInput" type="text" />
            <button id="browseBtn" class="secondary" type="button">Browse...</button>
          </div>
          <span id="fullPathPreview" class="hint"></span>
        </div>

        <div class="row-2">
          <div class="field">
            <label for="minSdkSelect">Minimum SDK</label>
            <select id="minSdkSelect">
              <option value="24">API 24 (Android 7.0 Nougat) — ~98% devices</option>
              <option value="26" selected>API 26 (Android 8.0 Oreo) — Recommended</option>
              <option value="28">API 28 (Android 9 Pie)</option>
              <option value="29">API 29 (Android 10)</option>
              <option value="31">API 31 (Android 12 Material You)</option>
              <option value="33">API 33 (Android 13)</option>
              <option value="34">API 34 (Android 14)</option>
            </select>
          </div>
          <div class="field">
            <label for="compileSdkSelect">Compile &amp; Target SDK</label>
            <select id="compileSdkSelect"></select>
          </div>
        </div>

        <div class="row-2">
          <div class="field">
            <label for="openModeSelect">After Creation</label>
            <select id="openModeSelect">
              <option value="current">Open in Current Window</option>
              <option value="new">Open in New Window</option>
            </select>
          </div>
          <div class="field" style="justify-content:center;">
            <label class="chk-row">
              <input id="wrapperChk" type="checkbox" checked />
              <span>Auto-download Gradle Wrapper (<code>gradle-wrapper.jar</code>)</span>
            </label>
          </div>
        </div>
      </div>
    </div>
  </div>

  <div class="footer">
    <button id="cancelBtn" class="secondary" type="button">Cancel</button>
    <button id="backBtn" class="secondary hidden" type="button">← Back</button>
    <button id="nextBtn" class="primary" type="button">Next →</button>
    <button id="createBtn" class="primary hidden" type="button">Create Project</button>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const INIT = ${serializedData};

    const WIREFRAMES = {
      'compose-empty': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="4" y="2" width="56" height="92" rx="8" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/><rect x="8" y="10" width="48" height="12" rx="2" fill="#3DDC84" fill-opacity="0.28"/><rect x="14" y="34" width="36" height="6" rx="2" fill="currentColor" fill-opacity="0.45"/><rect x="14" y="46" width="28" height="10" rx="4" fill="#3DDC84" fill-opacity="0.7"/></svg>',
      'compose-bottom-nav': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="4" y="2" width="56" height="92" rx="8" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/><rect x="8" y="10" width="48" height="10" rx="2" fill="#3DDC84" fill-opacity="0.28"/><rect x="12" y="28" width="40" height="22" rx="3" fill="currentColor" fill-opacity="0.16"/><rect x="8" y="74" width="48" height="12" rx="2" fill="#3DDC84" fill-opacity="0.28"/><circle cx="18" cy="80" r="2.5" fill="#3DDC84"/><circle cx="32" cy="80" r="2.5" fill="currentColor" fill-opacity="0.5"/><circle cx="46" cy="80" r="2.5" fill="currentColor" fill-opacity="0.5"/></svg>',
      'compose-drawer': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="4" y="2" width="56" height="92" rx="8" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/><rect x="6" y="6" width="26" height="84" rx="4" fill="#3DDC84" fill-opacity="0.25"/><rect x="10" y="18" width="18" height="4" rx="2" fill="#3DDC84"/><rect x="10" y="28" width="16" height="4" rx="2" fill="currentColor" fill-opacity="0.45"/><rect x="10" y="38" width="16" height="4" rx="2" fill="currentColor" fill-opacity="0.45"/><rect x="36" y="10" width="20" height="10" rx="2" fill="currentColor" fill-opacity="0.2"/></svg>',
      'compose-list-detail': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="4" y="2" width="56" height="92" rx="8" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/><rect x="10" y="10" width="44" height="9" rx="3" fill="currentColor" fill-opacity="0.22"/><rect x="10" y="25" width="44" height="14" rx="3" fill="#3DDC84" fill-opacity="0.28"/><rect x="10" y="43" width="44" height="14" rx="3" fill="currentColor" fill-opacity="0.18"/><rect x="10" y="61" width="44" height="14" rx="3" fill="currentColor" fill-opacity="0.18"/></svg>',
      'compose-mvvm': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="4" y="2" width="56" height="92" rx="8" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/><rect x="12" y="12" width="40" height="14" rx="4" fill="#3DDC84" fill-opacity="0.35"/><path d="M32 28v8" stroke="#3DDC84" stroke-width="2"/><rect x="12" y="38" width="40" height="14" rx="4" fill="currentColor" fill-opacity="0.25"/><path d="M32 54v8" stroke="#3DDC84" stroke-width="2"/><rect x="12" y="64" width="40" height="14" rx="4" fill="currentColor" fill-opacity="0.18"/></svg>',
      'compose-login': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="4" y="2" width="56" height="92" rx="8" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/><circle cx="32" cy="22" r="7" fill="#3DDC84" fill-opacity="0.45"/><rect x="12" y="36" width="40" height="9" rx="3" fill="currentColor" fill-opacity="0.2"/><rect x="12" y="49" width="40" height="9" rx="3" fill="currentColor" fill-opacity="0.2"/><rect x="12" y="64" width="40" height="11" rx="4" fill="#3DDC84" fill-opacity="0.8"/></svg>',
      'xml-views': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="4" y="2" width="56" height="92" rx="8" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/><rect x="10" y="14" width="44" height="18" rx="3" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-dasharray="3 2"/><rect x="14" y="40" width="36" height="12" rx="3" fill="currentColor" fill-opacity="0.25"/></svg>',
      'xml-bottom-nav': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="4" y="2" width="56" height="92" rx="8" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/><rect x="10" y="14" width="44" height="52" rx="3" fill="none" stroke="currentColor" stroke-opacity="0.35" stroke-dasharray="3 2"/><rect x="8" y="74" width="48" height="12" rx="2" fill="currentColor" fill-opacity="0.25"/></svg>',
      'compose-clean-arch': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="4" y="2" width="56" height="92" rx="8" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/><rect x="12" y="14" width="40" height="18" rx="4" fill="#3DDC84" fill-opacity="0.28"/><rect x="12" y="38" width="40" height="18" rx="4" fill="#7F52FF" fill-opacity="0.28"/><rect x="12" y="62" width="40" height="18" rx="4" fill="currentColor" fill-opacity="0.22"/></svg>',
      'compose-mvi': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="4" y="2" width="56" height="92" rx="8" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/><circle cx="32" cy="30" r="12" fill="none" stroke="#3DDC84" stroke-width="2.5"/><rect x="14" y="52" width="36" height="24" rx="4" fill="currentColor" fill-opacity="0.2"/></svg>',
      'java-android': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="4" y="2" width="56" height="92" rx="8" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/><rect x="10" y="16" width="44" height="16" rx="4" fill="#E76F00" fill-opacity="0.35"/><rect x="10" y="38" width="44" height="36" rx="4" fill="currentColor" fill-opacity="0.16"/></svg>',
      'kmp-compose': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="4" y="8" width="38" height="72" rx="6" fill="none" stroke="#7F52FF" stroke-width="2"/><rect x="22" y="16" width="38" height="72" rx="6" fill="#3DDC84" fill-opacity="0.18" stroke="#3DDC84" stroke-width="2"/></svg>',
      'kotlin-jvm': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="6" y="14" width="52" height="68" rx="6" fill="none" stroke="#7F52FF" stroke-width="2"/><path d="M18 34 L30 48 L18 62 M34 62 L46 62" stroke="#7F52FF" stroke-width="3" fill="none" stroke-linecap="round"/></svg>',
      'java-jvm': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="6" y="14" width="52" height="68" rx="6" fill="none" stroke="#E76F00" stroke-width="2"/><path d="M18 34 L30 48 L18 62 M34 62 L46 62" stroke="#E76F00" stroke-width="3" fill="none" stroke-linecap="round"/></svg>',
      'no-activity': '<svg viewBox="0 0 64 96" width="56" height="84"><rect x="4" y="2" width="56" height="92" rx="8" fill="none" stroke="currentColor" stroke-opacity="0.35" stroke-dasharray="4 3" stroke-width="2"/><line x1="20" y1="48" x2="44" y2="48" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/></svg>'
    };

    const CATEGORIES = [
      { id: 'all', label: 'All Templates' },
      { id: 'compose', label: 'Jetpack Compose' },
      { id: 'views', label: 'Android Views & Java' },
      { id: 'architecture', label: 'Architectures (MVVM / Clean / MVI)' },
      { id: 'multiplatform', label: 'Kotlin Multiplatform (KMP)' },
      { id: 'jvm', label: 'Pure Kotlin & Java' },
      { id: 'minimal', label: 'Minimal' }
    ];

    let selectedCategory = 'all';
    let selectedTemplateId = INIT.templates[0].id;
    let packageManuallyEdited = false;

    const step1View = document.getElementById('step1View');
    const step2View = document.getElementById('step2View');
    const step1Pill = document.getElementById('step1Pill');
    const step2Pill = document.getElementById('step2Pill');
    const backBtn = document.getElementById('backBtn');
    const nextBtn = document.getElementById('nextBtn');
    const createBtn = document.getElementById('createBtn');
    const categorySidebar = document.getElementById('categorySidebar');
    const templateGrid = document.getElementById('templateGrid');
    const searchInput = document.getElementById('searchInput');
    const sdkStatusLabel = document.getElementById('sdkStatusLabel');

    const appNameInput = document.getElementById('appNameInput');
    const packageInput = document.getElementById('packageInput');
    const pkgHint = document.getElementById('pkgHint');
    const parentDirInput = document.getElementById('parentDirInput');
    const fullPathPreview = document.getElementById('fullPathPreview');
    const minSdkSelect = document.getElementById('minSdkSelect');
    const compileSdkSelect = document.getElementById('compileSdkSelect');
    const openModeSelect = document.getElementById('openModeSelect');
    const wrapperChk = document.getElementById('wrapperChk');
    const errorBanner = document.getElementById('errorBanner');
    const chosenTemplateName = document.getElementById('chosenTemplateName');
    const chosenTemplateDesc = document.getElementById('chosenTemplateDesc');

    parentDirInput.value = INIT.defaultParentDir;
    if (INIT.sdkPath) {
      const apisText = INIT.installedApis.length > 0
        ? 'APIs: ' + INIT.installedApis.map((a) => a.apiLevel).join(', ')
        : 'no platforms installed';
      sdkStatusLabel.textContent = 'SDK detected (' + apisText + ')';
    } else {
      sdkStatusLabel.textContent = 'No local SDK detected (can configure after creation)';
    }

    const compileOptions = INIT.installedApis.length > 0
      ? INIT.installedApis.map((a) => ({ apiLevel: a.apiLevel, text: 'API ' + a.apiLevel + ' — ' + a.label + ' (Installed)' }))
      : [{ apiLevel: 35, text: 'API 35 (Android 15) — Default' }, { apiLevel: 34, text: 'API 34 (Android 14)' }];
    if (!compileOptions.some((o) => o.apiLevel === 35)) {
      compileOptions.push({ apiLevel: 35, text: 'API 35 (Android 15)' });
    }
    for (const opt of compileOptions) {
      const el = document.createElement('option');
      el.value = String(opt.apiLevel);
      el.textContent = opt.text;
      compileSdkSelect.appendChild(el);
    }
    compileSdkSelect.value = String(compileOptions[0].apiLevel);

    function renderCategories() {
      categorySidebar.replaceChildren();
      const label = document.createElement('div');
      label.className = 'sidebar-label';
      label.textContent = 'Templates';
      categorySidebar.appendChild(label);

      for (const cat of CATEGORIES) {
        const count = cat.id === 'all'
          ? INIT.templates.length
          : INIT.templates.filter((t) => t.category === cat.id).length;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cat-btn' + (selectedCategory === cat.id ? ' active' : '');
        const left = document.createElement('span');
        left.textContent = cat.label;
        const right = document.createElement('span');
        right.className = 'cat-count';
        right.textContent = String(count);
        btn.append(left, right);
        btn.addEventListener('click', () => {
          selectedCategory = cat.id;
          renderCategories();
          renderGrid();
        });
        categorySidebar.appendChild(btn);
      }
    }

    function renderGrid() {
      const q = searchInput.value.trim().toLowerCase();
      const filtered = INIT.templates.filter((t) => {
        if (selectedCategory !== 'all' && t.category !== selectedCategory) return false;
        if (!q) return true;
        return (
          t.name.toLowerCase().includes(q) ||
          t.shortDescription.toLowerCase().includes(q) ||
          t.badge.toLowerCase().includes(q) ||
          t.features.some((f) => f.toLowerCase().includes(q))
        );
      });

      templateGrid.replaceChildren();
      for (const tpl of filtered) {
        const card = document.createElement('div');
        card.className = 'card' + (tpl.id === selectedTemplateId ? ' selected' : '');

        const preview = document.createElement('div');
        preview.className = 'card-preview';
        preview.innerHTML = WIREFRAMES[tpl.id] || '';

        const meta = document.createElement('div');
        meta.className = 'card-meta';
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = tpl.badge;
        meta.appendChild(badge);
        if (tpl.recommended) {
          const rec = document.createElement('span');
          rec.className = 'rec-tag';
          rec.textContent = '★ Recommended';
          meta.appendChild(rec);
        }

        const title = document.createElement('h3');
        title.className = 'card-title';
        title.textContent = tpl.name;

        const desc = document.createElement('p');
        desc.className = 'card-desc';
        desc.textContent = tpl.shortDescription;

        const chips = document.createElement('div');
        chips.className = 'chips';
        for (const feat of tpl.features) {
          const chip = document.createElement('span');
          chip.className = 'chip';
          chip.textContent = feat;
          chips.appendChild(chip);
        }

        card.append(preview, meta, title, desc, chips);
        card.addEventListener('click', () => {
          selectedTemplateId = tpl.id;
          renderGrid();
        });
        card.addEventListener('dblclick', () => {
          selectedTemplateId = tpl.id;
          goToStep(2);
        });
        templateGrid.appendChild(card);
      }
    }

    function updateDerivedFields() {
      const rawName = appNameInput.value.trim();
      const pkgSlug = rawName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'myapp';
      if (!packageManuallyEdited) {
        packageInput.value = 'com.example.' + pkgSlug;
      }
      const folderName = rawName.replace(/[\\s/\\\\:*?"<>|]+/g, '') || 'MyAndroidApp';
      const sep = parentDirInput.value.includes('\\\\') ? '\\\\' : '/';
      const base = parentDirInput.value.replace(/[\\/]+$/, '');
      fullPathPreview.textContent = 'Project folder: ' + (base ? base + sep + folderName : folderName);

      const pkgValid = /^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$/.test(packageInput.value.trim());
      pkgHint.textContent = pkgValid
        ? 'Valid Android package ID'
        : 'Invalid package name (example: com.example.myapp)';
      pkgHint.className = pkgValid ? 'hint' : 'hint invalid';
    }

    function showError(msg) {
      errorBanner.textContent = msg;
      errorBanner.classList.add('visible');
      createBtn.disabled = false;
      createBtn.textContent = 'Create Project';
    }

    function clearError() {
      errorBanner.textContent = '';
      errorBanner.classList.remove('visible');
    }

    function goToStep(step) {
      clearError();
      if (step === 1) {
        step1View.classList.remove('hidden');
        step2View.classList.add('hidden');
        step1Pill.classList.add('active');
        step2Pill.classList.remove('active');
        backBtn.classList.add('hidden');
        nextBtn.classList.remove('hidden');
        createBtn.classList.add('hidden');
      } else {
        const tpl = INIT.templates.find((t) => t.id === selectedTemplateId) || INIT.templates[0];
        chosenTemplateName.textContent = tpl.name + ' (' + tpl.badge + ')';
        chosenTemplateDesc.textContent = tpl.shortDescription;
        step1View.classList.add('hidden');
        step2View.classList.remove('hidden');
        step1Pill.classList.remove('active');
        step2Pill.classList.add('active');
        backBtn.classList.remove('hidden');
        nextBtn.classList.add('hidden');
        createBtn.classList.remove('hidden');
        updateDerivedFields();
      }
    }

    searchInput.addEventListener('input', renderGrid);
    appNameInput.addEventListener('input', updateDerivedFields);
    packageInput.addEventListener('input', () => {
      packageManuallyEdited = true;
      updateDerivedFields();
    });
    parentDirInput.addEventListener('input', updateDerivedFields);

    document.getElementById('browseBtn').addEventListener('click', () => {
      vscode.postMessage({ type: 'browseFolder', currentPath: parentDirInput.value });
    });
    document.getElementById('cancelBtn').addEventListener('click', () => {
      vscode.postMessage({ type: 'cancel' });
    });
    document.getElementById('backInlineBtn').addEventListener('click', () => goToStep(1));
    backBtn.addEventListener('click', () => goToStep(1));
    nextBtn.addEventListener('click', () => goToStep(2));

    createBtn.addEventListener('click', () => {
      clearError();
      createBtn.disabled = true;
      createBtn.textContent = 'Creating Project...';
      vscode.postMessage({
        type: 'createProject',
        payload: {
          template: selectedTemplateId,
          appName: appNameInput.value,
          packageName: packageInput.value,
          parentDir: parentDirInput.value,
          minSdk: Number(minSdkSelect.value),
          compileSdk: Number(compileSdkSelect.value),
          downloadWrapper: wrapperChk.checked,
          openInNewWindow: openModeSelect.value === 'new'
        }
      });
    });

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.type === 'folderSelected' && msg.path) {
        parentDirInput.value = msg.path;
        updateDerivedFields();
      } else if (msg.type === 'error' && msg.message) {
        showError(msg.message);
      }
    });

    renderCategories();
    renderGrid();
    updateDerivedFields();
  </script>
</body>
</html>`;
  }
}

