import { ChildProcess } from 'child_process';
import * as crypto from 'crypto';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { AdbService } from '../android/adbService';
import {
  filterLogcatEntries,
  LogcatEntry,
  LogcatFilter,
  LogcatLevel,
  parseLogcatLine,
} from '../android/logcatParser';
import { getExtensionConfig } from '../core/config';
import { resolveAndroidEnvironment } from '../core/environment';
import { killProcessTree, spawnTool } from '../core/processRunner';
import { AndroidStudioState } from '../core/state';

export class LogcatViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  private view?: vscode.WebviewView;
  private proc?: ChildProcess;
  private entries: LogcatEntry[] = [];
  private paused = false;
  private filterAppOnly = false;
  private activeAppPid: string | undefined;
  private filter: LogcatFilter = {
    minLevel: getExtensionConfig().logcatDefaultLevel,
    query: '',
    isRegex: false,
  };
  private flushTimer?: NodeJS.Timeout;
  private pidPollTimer?: NodeJS.Timeout;

  constructor(
    private readonly state: AndroidStudioState,
    private readonly adb: AdbService
  ) {
    this.state.on('selectionChanged', () => {
      this.restartStreamIfVisible();
    });
  }

  dispose(): void {
    this.stopStream();
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.pidPollTimer) clearInterval(this.pidPollTimer);
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    const nonce = crypto.randomBytes(16).toString('hex');
    webviewView.webview.html = this.buildHtml(nonce);

    webviewView.webview.onDidReceiveMessage((msg) => {
      void this.handleMessage(msg);
    });

    webviewView.onDidDispose(() => {
      this.view = undefined;
      this.stopStream();
    });

    this.startStream();
  }

  private async handleMessage(msg: Record<string, unknown>): Promise<void> {
    switch (msg.type) {
      case 'setLevel':
        this.filter.minLevel = String(msg.level ?? 'V') as LogcatLevel;
        this.postFilteredEntries();
        break;
      case 'setQuery':
        this.filter.query = String(msg.query ?? '');
        this.filter.isRegex = Boolean(msg.isRegex);
        this.postFilteredEntries();
        break;
      case 'toggleAppOnly':
        this.filterAppOnly = Boolean(msg.enabled);
        await this.refreshAppPid();
        this.postFilteredEntries();
        break;
      case 'togglePause':
        this.paused = !this.paused;
        this.postState();
        break;
      case 'clear': {
        this.entries = [];
        const device = this.state.getActiveDevice();
        if (device) {
          try {
            const env = resolveAndroidEnvironment(this.state.workspaceRoot);
            spawnTool(env.adbPath ?? 'adb', ['-s', device.serial, 'logcat', '-c'], { env: env.env });
          } catch {
            // Ignore
          }
        }
        this.postFilteredEntries();
        break;
      }
      case 'export':
        await this.exportLogs();
        break;
      case 'openLocation': {
        const fileName = String(msg.fileName ?? '');
        const line = Number(msg.line ?? 1);
        await this.openSourceLocation(fileName, line);
        break;
      }
    }
  }

  private async openSourceLocation(fileName: string, line: number): Promise<void> {
    if (!fileName) return;
    const files = await vscode.workspace.findFiles(`**/${fileName}`, '**/build/**', 5);
    if (files.length === 0) {
      vscode.window.showWarningMessage(`Could not find ${fileName} in workspace.`);
      return;
    }
    const doc = await vscode.workspace.openTextDocument(files[0]);
    const editor = await vscode.window.showTextDocument(doc);
    const pos = new vscode.Position(Math.max(0, line - 1), 0);
    editor.selection = new vscode.Selection(pos, pos);
    editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
  }

  private async exportLogs(): Promise<void> {
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(path.join(os.homedir(), 'android-logcat.log')),
      filters: { 'Log files': ['log', 'txt'] },
    });
    if (!uri) return;
    const filtered = this.getFiltered();
    const text = filtered
      .map((e) => `${e.timestamp} ${e.pid} ${e.tid} ${e.level} ${e.tag}: ${e.message}`)
      .join('\n');
    await vscode.workspace.fs.writeFile(uri, Buffer.from(text, 'utf8'));
    vscode.window.showInformationMessage(`Exported ${filtered.length} Logcat lines.`);
  }

  private restartStreamIfVisible(): void {
    if (!this.view) return;
    this.startStream();
  }

  private startStream(): void {
    this.stopStream();
    const device = this.state.getActiveDevice();
    if (!device || device.state !== 'device') {
      this.postState();
      return;
    }

    const envInfo = resolveAndroidEnvironment(this.state.workspaceRoot);
    const adb = envInfo.adbPath ?? 'adb';
    let remainder = '';

    this.proc = spawnTool(adb, ['-s', device.serial, 'logcat', '-v', 'threadtime', '-T', '300'], {
      env: envInfo.env,
    });

    this.proc.stdout?.on('data', (chunk: Buffer) => {
      if (this.paused) return;
      const text = remainder + chunk.toString('utf8');
      const lines = text.split(/\r?\n/);
      remainder = lines.pop() ?? '';
      const maxLines = getExtensionConfig().logcatMaxLines;

      let added = false;
      for (const line of lines) {
        const entry = parseLogcatLine(line);
        if (entry) {
          this.entries.push(entry);
          added = true;
        }
      }
      if (this.entries.length > maxLines) {
        this.entries = this.entries.slice(this.entries.length - maxLines);
      }
      if (added) this.scheduleFlush();
    });

    void this.refreshAppPid();
    this.pidPollTimer = setInterval(() => {
      if (this.filterAppOnly) void this.refreshAppPid();
    }, 3000);
    this.postState();
  }

  private stopStream(): void {
    if (this.proc) {
      killProcessTree(this.proc);
      this.proc = undefined;
    }
    if (this.pidPollTimer) {
      clearInterval(this.pidPollTimer);
      this.pidPollTimer = undefined;
    }
  }

  private async refreshAppPid(): Promise<void> {
    const device = this.state.getActiveDevice();
    const pkg = this.state.getActiveModule()?.applicationId;
    if (!device || !pkg) {
      this.activeAppPid = undefined;
      return;
    }
    const pid = await this.adb.getPid(device.serial, pkg, this.state.workspaceRoot);
    this.activeAppPid = pid ? String(pid) : undefined;
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      this.postFilteredEntries();
    }, 100);
  }

  private getFiltered(): LogcatEntry[] {
    return filterLogcatEntries(this.entries, {
      ...this.filter,
      pidFilter: this.filterAppOnly ? this.activeAppPid : undefined,
    });
  }

  private postState(): void {
    const device = this.state.getActiveDevice();
    const pkg = this.state.getActiveModule()?.applicationId;
    void this.view?.webview.postMessage({
      type: 'state',
      deviceLabel: device ? `${device.model} (${device.serial})` : 'No device connected',
      appPkg: pkg ?? '',
      paused: this.paused,
    });
  }

  private postFilteredEntries(): void {
    if (!this.view) return;
    const rows = this.getFiltered().slice(-1500);
    void this.view.webview.postMessage({
      type: 'entries',
      entries: rows,
    });
  }

  private buildHtml(nonce: string): string {
    const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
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
    font-family: var(--vscode-editor-font-family), monospace;
    font-size: 12px;
    color: var(--vscode-editor-foreground);
    background: var(--vscode-panel-background);
    display: flex;
    flex-direction: column;
    height: 100vh;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    padding: 6px 10px;
    border-bottom: 1px solid var(--vscode-panel-border);
    background: var(--vscode-sideBar-background);
    font-family: -apple-system, BlinkMacSystemFont, sans-serif;
  }
  .toolbar input[type="text"] {
    flex: 1;
    min-width: 160px;
    background: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    border: 1px solid var(--vscode-input-border);
    border-radius: 4px;
    padding: 4px 8px;
    font-size: 12px;
  }
  .toolbar select, .toolbar button {
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border: 1px solid var(--vscode-panel-border);
    border-radius: 4px;
    padding: 4px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .toolbar label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    cursor: pointer;
  }
  .device-badge {
    font-size: 11px;
    opacity: 0.8;
    padding: 2px 6px;
    border-radius: 4px;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
  }
  .logs {
    flex: 1;
    overflow: auto;
    padding: 4px 0;
  }
  .row {
    display: grid;
    grid-template-columns: 125px 54px 20px 140px 1fr;
    gap: 6px;
    padding: 1px 10px;
    line-height: 1.45;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .row:hover { background: var(--vscode-list-hoverBackground); }
  .ts { opacity: 0.6; }
  .pid { opacity: 0.65; }
  .lvl { font-weight: 700; text-align: center; border-radius: 3px; }
  .lvl-V { color: #9e9e9e; }
  .lvl-D { color: #4fc3f7; }
  .lvl-I { color: #81c784; }
  .lvl-W { color: #ffb74d; }
  .lvl-E, .lvl-A { color: #ff5252; font-weight: 800; }
  .tag { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .msg-E, .msg-A { color: #ff8a80; }
  .msg-W { color: #ffd180; }
  .loc-link {
    color: var(--vscode-textLink-foreground);
    text-decoration: underline;
    cursor: pointer;
    margin-left: 6px;
  }
</style>
</head>
<body>
  <div class="toolbar">
    <span id="deviceBadge" class="device-badge">No device</span>
    <select id="levelSelect">
      <option value="V">Verbose (V)</option>
      <option value="D">Debug (D)</option>
      <option value="I">Info (I)</option>
      <option value="W">Warn (W)</option>
      <option value="E">Error (E)</option>
      <option value="A">Assert (A)</option>
    </select>
    <input id="queryInput" type="text" placeholder="Filter by tag or message..." />
    <label><input id="regexChk" type="checkbox" /> Regex</label>
    <label><input id="appOnlyChk" type="checkbox" /> App PID only</label>
    <label><input id="scrollChk" type="checkbox" checked /> Auto-scroll</label>
    <button id="pauseBtn">Pause</button>
    <button id="clearBtn">Clear</button>
    <button id="exportBtn">Export</button>
  </div>
  <div id="logs" class="logs"></div>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const logsEl = document.getElementById('logs');
    const levelSelect = document.getElementById('levelSelect');
    const queryInput = document.getElementById('queryInput');
    const regexChk = document.getElementById('regexChk');
    const appOnlyChk = document.getElementById('appOnlyChk');
    const scrollChk = document.getElementById('scrollChk');
    const pauseBtn = document.getElementById('pauseBtn');
    const deviceBadge = document.getElementById('deviceBadge');

    function emitQuery() {
      vscode.postMessage({ type: 'setQuery', query: queryInput.value, isRegex: regexChk.checked });
    }
    levelSelect.addEventListener('change', () => vscode.postMessage({ type: 'setLevel', level: levelSelect.value }));
    queryInput.addEventListener('input', emitQuery);
    regexChk.addEventListener('change', emitQuery);
    appOnlyChk.addEventListener('change', () => vscode.postMessage({ type: 'toggleAppOnly', enabled: appOnlyChk.checked }));
    pauseBtn.addEventListener('click', () => vscode.postMessage({ type: 'togglePause' }));
    document.getElementById('clearBtn').addEventListener('click', () => vscode.postMessage({ type: 'clear' }));
    document.getElementById('exportBtn').addEventListener('click', () => vscode.postMessage({ type: 'export' }));

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.type === 'state') {
        deviceBadge.textContent = msg.deviceLabel;
        pauseBtn.textContent = msg.paused ? 'Resume' : 'Pause';
      } else if (msg.type === 'entries') {
        const frag = document.createDocumentFragment();
        for (const e of msg.entries) {
          const row = document.createElement('div');
          row.className = 'row';

          const ts = document.createElement('span');
          ts.className = 'ts';
          ts.textContent = e.timestamp || '';

          const pid = document.createElement('span');
          pid.className = 'pid';
          pid.textContent = e.pid || '';

          const lvl = document.createElement('span');
          lvl.className = 'lvl lvl-' + e.level;
          lvl.textContent = e.level;

          const tag = document.createElement('span');
          tag.className = 'tag';
          tag.textContent = e.tag;

          const body = document.createElement('span');
          body.className = 'msg-' + e.level;
          body.textContent = e.message;

          if (e.location) {
            const link = document.createElement('span');
            link.className = 'loc-link';
            link.textContent = e.location.raw;
            link.addEventListener('click', () => {
              vscode.postMessage({ type: 'openLocation', fileName: e.location.fileName, line: e.location.line });
            });
            body.appendChild(link);
          }

          row.append(ts, pid, lvl, tag, body);
          frag.appendChild(row);
        }
        logsEl.replaceChildren(frag);
        if (scrollChk.checked) {
          logsEl.scrollTop = logsEl.scrollHeight;
        }
      }
    });
  </script>
</body>
</html>`;
  }
}

