import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { installAndroidSdkFromScratch, installManagedJdk21 } from '../android/sdkInstaller';
import { getDefaultAndroidSdkDir } from '../android/sdkInstallerHelpers';
import { SdkManagerService, SdkPackage } from '../android/sdkManagerService';
import { resolveAndroidEnvironment } from '../core/environment';
import { isJdkIncompatibleWithKls } from '../core/jdkSelector';
import { AndroidStudioState } from '../core/state';

export interface SdkManagerWebviewOptions {
  globalStorageDir?: string;
  onInstalled?: () => Promise<void>;
}

export class SdkManagerWebview {
  private panel?: vscode.WebviewPanel;
  private packages: SdkPackage[] = [];

  constructor(
    private readonly state: AndroidStudioState,
    private readonly sdkManager: SdkManagerService,
    private readonly options: SdkManagerWebviewOptions = {}
  ) {}

  async open(opts: { forceInstallView?: boolean } = {}): Promise<void> {
    if (this.panel) {
      this.panel.reveal();
      if (opts.forceInstallView) {
        this.renderInstallerView('Install Android SDK directly into your system.');
      }
      return;
    }

    this.panel = vscode.window.createWebviewPanel(
      'androidStudio.sdkManager',
      'Android SDK Manager',
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    );

    this.panel.onDidDispose(() => {
      this.panel = undefined;
    });

    this.panel.webview.onDidReceiveMessage((msg) => {
      void this.handleMessage(msg);
    });

    if (opts.forceInstallView) {
      this.renderInstallerView('Install Android SDK directly into your system.');
      return;
    }

    this.renderLoading();
    await this.reloadPackages();
  }

  private renderLoading(): void {
    if (!this.panel) return;
    const nonce = crypto.randomBytes(16).toString('hex');
    this.panel.webview.html = this.buildHtml(nonce, [], 'Loading Android SDK packages via sdkmanager...');
  }

  private renderInstallerView(message: string): void {
    if (!this.panel) return;
    const nonce = crypto.randomBytes(16).toString('hex');
    this.panel.webview.html = this.buildInstallerHtml(nonce, message);
  }

  private async reloadPackages(): Promise<void> {
    if (!this.panel) return;
    const nonce = crypto.randomBytes(16).toString('hex');
    try {
      this.packages = await this.sdkManager.listPackages(this.state.workspaceRoot);
      this.panel.webview.html = this.buildHtml(nonce, this.packages);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.panel.webview.html = this.buildInstallerHtml(nonce, msg);
    }
  }

  private async handleMessage(msg: Record<string, unknown>): Promise<void> {
    if (msg.type === 'refresh') {
      this.renderLoading();
      await this.reloadPackages();
      return;
    }

    if (msg.type === 'showInstaller') {
      this.renderInstallerView('Download and configure a fresh Android SDK installation.');
      return;
    }

    if (msg.type === 'browseSdkDest') {
      const current =
        typeof msg.currentPath === 'string' && fs.existsSync(msg.currentPath)
          ? vscode.Uri.file(msg.currentPath)
          : vscode.Uri.file(os.homedir());
      const picked = await vscode.window.showOpenDialog({
        defaultUri: current,
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        openLabel: 'Select Android SDK Destination',
      });
      if (picked && picked[0]) {
        void this.panel?.webview.postMessage({ type: 'sdkDestSelected', path: picked[0].fsPath });
      }
      return;
    }

    const sendLog = (text: string) => {
      void this.panel?.webview.postMessage({ type: 'log', text });
    };

    if (msg.type === 'installJdk21') {
      if (!this.options.globalStorageDir) {
        sendLog('Error: extension storage directory is unavailable.\n');
        return;
      }
      try {
        const jdkHome = await installManagedJdk21(this.options.globalStorageDir, sendLog);
        await vscode.workspace
          .getConfiguration('androidStudio')
          .update('jdkPath', jdkHome, vscode.ConfigurationTarget.Global);
        await this.options.onInstalled?.();
        void this.panel?.webview.postMessage({ type: 'jdkInstalled', jdkHome });
      } catch (err) {
        sendLog(`\nJDK installation failed: ${err instanceof Error ? err.message : String(err)}\n`);
        void this.panel?.webview.postMessage({ type: 'installError' });
      }
      return;
    }

    if (msg.type === 'installFreshSdk') {
      const targetDir = String(msg.targetDir || '').trim() || getDefaultAndroidSdkDir();
      const apiLevel = Number(msg.apiLevel) || 35;
      const includeEmulator = Boolean(msg.includeEmulator);

      try {
        const envInfo = resolveAndroidEnvironment(this.state.workspaceRoot);
        if (!envInfo.jdkPath && this.options.globalStorageDir) {
          sendLog('No JDK detected — installing compatible JDK 21 (Temurin) first...\n');
          const jdkHome = await installManagedJdk21(this.options.globalStorageDir, sendLog);
          await vscode.workspace
            .getConfiguration('androidStudio')
            .update('jdkPath', jdkHome, vscode.ConfigurationTarget.Global);
        }

        await installAndroidSdkFromScratch({
          targetDir,
          apiLevel,
          includeEmulator,
          workspaceRoot: this.state.workspaceRoot,
          onLog: sendLog,
        });
        await this.options.onInstalled?.();
        vscode.window.showInformationMessage(`Android SDK (API ${apiLevel}) installed at ${targetDir}`);
        await this.reloadPackages();
      } catch (err) {
        sendLog(`\nSDK installation failed: ${err instanceof Error ? err.message : String(err)}\n`);
        void this.panel?.webview.postMessage({ type: 'installError' });
      }
      return;
    }

    const ids = Array.isArray(msg.ids) ? msg.ids.map(String) : [];
    if (ids.length === 0) return;

    try {
      if (msg.type === 'install') {
        sendLog(`Installing: ${ids.join(', ')}\n`);
        await this.sdkManager.installPackages(ids, sendLog, this.state.workspaceRoot);
        await this.options.onInstalled?.();
        sendLog('\nDone!\n');
      } else if (msg.type === 'uninstall') {
        sendLog(`Uninstalling: ${ids.join(', ')}\n`);
        await this.sdkManager.uninstallPackages(ids, sendLog, this.state.workspaceRoot);
        await this.options.onInstalled?.();
        sendLog('\nDone!\n');
      }
      await this.reloadPackages();
    } catch (err) {
      sendLog(`\nError: ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }

  private buildInstallerHtml(nonce: string, statusMsg: string): string {
    const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
    const defaultSdkDir = getDefaultAndroidSdkDir();
    const envInfo = resolveAndroidEnvironment(this.state.workspaceRoot);
    const jdkIncompatible = isJdkIncompatibleWithKls(envInfo.jdkVersion, envInfo.jdkMajor);
    const jdkStatus = !envInfo.jdkPath
      ? 'No JDK detected — JDK 21 (Temurin) will be downloaded automatically if needed.'
      : jdkIncompatible
        ? `Warning: Active JDK ${envInfo.jdkVersion ?? envInfo.jdkMajor} can crash Kotlin LSP. Installing JDK 21 is recommended.`
        : `Compatible JDK detected: ${envInfo.jdkVersion ?? `JDK ${envInfo.jdkMajor ?? '?'}`} (${envInfo.jdkPath})`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style nonce="${nonce}">
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; padding: 24px; color: var(--vscode-editor-foreground); background: var(--vscode-editor-background); max-width: 760px; margin: 0 auto; }
  h2 { margin: 0 0 6px; font-size: 18px; }
  p.sub { margin: 0 0 18px; opacity: 0.8; font-size: 13px; }
  .card { border: 1px solid var(--vscode-panel-border); border-radius: 10px; padding: 18px; background: var(--vscode-sideBar-background); display: flex; flex-direction: column; gap: 14px; }
  .banner { padding: 10px 12px; border-radius: 6px; font-size: 12px; border: 1px solid var(--vscode-panel-border); background: var(--vscode-editor-background); display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .banner.warn { border-color: #cca700; }
  .field { display: flex; flex-direction: column; gap: 6px; }
  .field label { font-size: 12px; font-weight: 600; }
  .row { display: flex; gap: 8px; }
  input[type="text"], select { flex: 1; padding: 7px 10px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); border-radius: 6px; font-size: 13px; }
  button { padding: 7px 14px; border-radius: 6px; border: 1px solid var(--vscode-panel-border); background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); cursor: pointer; font-size: 13px; }
  button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border-color: var(--vscode-button-background); font-weight: 600; }
  button:disabled { opacity: 0.55; cursor: not-allowed; }
  .chk { display: flex; align-items: center; gap: 8px; font-size: 13px; cursor: pointer; }
  .actions { display: flex; gap: 10px; align-items: center; margin-top: 4px; }
  pre { background: var(--vscode-terminal-background, #111); color: #ddd; padding: 12px; border-radius: 8px; max-height: 260px; overflow: auto; font-size: 11px; margin-top: 16px; white-space: pre-wrap; }
  .hidden { display: none; }
</style>
</head>
<body>
  <h2>Install Android SDK</h2>
  <p class="sub">${escapeHtml(statusMsg)}</p>

  <div class="card">
    <div id="jdkBanner" class="banner ${!envInfo.jdkPath || jdkIncompatible ? 'warn' : ''}">
      <span id="jdkStatusText">${escapeHtml(jdkStatus)}</span>
      ${!envInfo.jdkPath || jdkIncompatible ? '<button id="installJdkBtn" type="button">Install JDK 21 (Temurin)</button>' : ''}
    </div>

    <div class="field">
      <label for="sdkDestInput">Android SDK Install Location</label>
      <div class="row">
        <input id="sdkDestInput" type="text" value="${escapeHtml(defaultSdkDir)}" />
        <button id="browseBtn" type="button">Browse...</button>
      </div>
    </div>

    <div class="field">
      <label for="apiSelect">Initial Android Platform &amp; Build-Tools</label>
      <select id="apiSelect">
        <option value="35" selected>API 35 — Android 15 (Recommended)</option>
        <option value="36">API 36 — Android 16</option>
        <option value="34">API 34 — Android 14</option>
        <option value="33">API 33 — Android 13</option>
      </select>
    </div>

    <label class="chk">
      <input id="emuChk" type="checkbox" checked />
      <span>Also install Android Emulator binary (<code>emulator</code>)</span>
    </label>

    <div class="actions">
      <button id="installSdkBtn" class="primary" type="button">Download &amp; Install Android SDK</button>
      <button id="retryBtn" type="button">Check Existing SDK</button>
    </div>
  </div>

  <pre id="consoleOut" class="hidden"></pre>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const sdkDestInput = document.getElementById('sdkDestInput');
    const apiSelect = document.getElementById('apiSelect');
    const emuChk = document.getElementById('emuChk');
    const installSdkBtn = document.getElementById('installSdkBtn');
    const installJdkBtn = document.getElementById('installJdkBtn');
    const consoleOut = document.getElementById('consoleOut');
    const jdkStatusText = document.getElementById('jdkStatusText');

    document.getElementById('browseBtn').addEventListener('click', () => {
      vscode.postMessage({ type: 'browseSdkDest', currentPath: sdkDestInput.value });
    });

    document.getElementById('retryBtn').addEventListener('click', () => {
      vscode.postMessage({ type: 'refresh' });
    });

    if (installJdkBtn) {
      installJdkBtn.addEventListener('click', () => {
        installJdkBtn.disabled = true;
        consoleOut.classList.remove('hidden');
        vscode.postMessage({ type: 'installJdk21' });
      });
    }

    installSdkBtn.addEventListener('click', () => {
      installSdkBtn.disabled = true;
      installSdkBtn.textContent = 'Installing Android SDK...';
      consoleOut.classList.remove('hidden');
      consoleOut.textContent = '';
      vscode.postMessage({
        type: 'installFreshSdk',
        targetDir: sdkDestInput.value,
        apiLevel: Number(apiSelect.value),
        includeEmulator: emuChk.checked
      });
    });

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.type === 'sdkDestSelected' && msg.path) {
        sdkDestInput.value = msg.path;
      } else if (msg.type === 'log') {
        consoleOut.classList.remove('hidden');
        consoleOut.textContent += msg.text;
        consoleOut.scrollTop = consoleOut.scrollHeight;
      } else if (msg.type === 'jdkInstalled' && msg.jdkHome) {
        jdkStatusText.textContent = 'JDK 21 installed: ' + msg.jdkHome;
        if (installJdkBtn) installJdkBtn.remove();
      } else if (msg.type === 'installError') {
        installSdkBtn.disabled = false;
        installSdkBtn.textContent = 'Download & Install Android SDK';
        if (installJdkBtn) installJdkBtn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
  }

  private buildHtml(nonce: string, packages: SdkPackage[], statusMsg?: string): string {
    const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
    const categories = Array.from(new Set(packages.map((p) => p.category)));

    const sectionsHtml = categories
      .map((cat) => {
        const items = packages.filter((p) => p.category === cat);
        const rows = items
          .map(
            (p) => `<tr class="pkg-row" data-search="${escapeHtml((p.id + ' ' + p.description).toLowerCase())}">
              <td><input type="checkbox" class="pkg-check" value="${escapeHtml(p.id)}" data-installed="${p.installed}" /></td>
              <td><code>${escapeHtml(p.id)}</code></td>
              <td>${escapeHtml(p.version)}</td>
              <td>${escapeHtml(p.description)}</td>
              <td><span class="badge ${p.installed ? 'installed' : 'avail'}">${p.installed ? 'Installed' : 'Available'}</span></td>
            </tr>`
          )
          .join('');
        return `<h3>${escapeHtml(cat)} (${items.length})</h3>
        <table><thead><tr><th></th><th>Package ID</th><th>Version</th><th>Description</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>`;
      })
      .join('');

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style nonce="${nonce}">
  body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 16px; color: var(--vscode-editor-foreground); background: var(--vscode-editor-background); }
  .bar { display: flex; gap: 8px; align-items: center; margin-bottom: 14px; position: sticky; top: 0; background: var(--vscode-editor-background); padding: 8px 0; border-bottom: 1px solid var(--vscode-panel-border); }
  input[type="text"] { flex: 1; padding: 6px 10px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); border-radius: 4px; }
  button { padding: 6px 12px; border-radius: 4px; border: 1px solid var(--vscode-panel-border); background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); cursor: pointer; }
  button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  table { width: 100%; border-collapse: collapse; margin-bottom: 18px; font-size: 12px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--vscode-panel-border); }
  .badge { padding: 2px 6px; border-radius: 4px; font-size: 11px; }
  .badge.installed { background: rgba(61,220,132,0.2); color: #3DDC84; }
  .badge.avail { background: rgba(128,128,128,0.2); }
  pre { background: var(--vscode-terminal-background, #111); padding: 10px; border-radius: 6px; max-height: 180px; overflow: auto; font-size: 11px; }
  .hidden { display: none; }
</style>
</head>
<body>
  <div class="bar">
    <input id="searchBox" type="text" placeholder="Filter SDK packages (e.g. android-35, build-tools, arm64)..." />
    <button id="refreshBtn">Refresh</button>
    <button id="freshInstallBtn">Install SDK to New Folder...</button>
    <button id="installBtn" class="primary">Install Selected</button>
    <button id="uninstallBtn">Uninstall Selected</button>
  </div>
  ${statusMsg ? `<p>${escapeHtml(statusMsg)}</p>` : ''}
  <pre id="consoleOut" class="hidden"></pre>
  ${sectionsHtml}
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const consoleOut = document.getElementById('consoleOut');
    document.getElementById('searchBox').addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase();
      document.querySelectorAll('.pkg-row').forEach((row) => {
        const hay = row.getAttribute('data-search') || '';
        row.style.display = hay.includes(q) ? '' : 'none';
      });
    });
    function selectedIds() {
      return Array.from(document.querySelectorAll('.pkg-check:checked')).map((el) => el.value);
    }
    document.getElementById('refreshBtn').addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
    document.getElementById('freshInstallBtn').addEventListener('click', () => vscode.postMessage({ type: 'showInstaller' }));
    document.getElementById('installBtn').addEventListener('click', () => {
      const ids = selectedIds();
      if (ids.length) { consoleOut.classList.remove('hidden'); vscode.postMessage({ type: 'install', ids }); }
    });
    document.getElementById('uninstallBtn').addEventListener('click', () => {
      const ids = selectedIds();
      if (ids.length) { consoleOut.classList.remove('hidden'); vscode.postMessage({ type: 'uninstall', ids }); }
    });
    window.addEventListener('message', (event) => {
      if (event.data.type === 'log') {
        consoleOut.classList.remove('hidden');
        consoleOut.textContent += event.data.text;
        consoleOut.scrollTop = consoleOut.scrollHeight;
      }
    });
  </script>
</body>
</html>`;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
