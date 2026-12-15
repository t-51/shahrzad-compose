import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { AdbService } from '../android/adbService';
import { resolveAndroidEnvironment } from '../core/environment';
import { execTool } from '../core/processRunner';
import { AndroidStudioState } from '../core/state';

export class AdbQrWebview implements vscode.Disposable {
  private panel?: vscode.WebviewPanel;
  private pollTimer?: NodeJS.Timeout;
  private pairingServiceName = '';
  private pairingPassword = '';
  private pairingAttempted = new Set<string>();

  constructor(
    private readonly state: AndroidStudioState,
    private readonly adb: AdbService,
    private readonly onConnected?: () => Promise<void>
  ) {}

  async open(): Promise<void> {
    this.generateSession();
    if (this.panel) {
      this.panel.reveal();
      this.render('Waiting for Android device to scan QR code...');
      this.startPolling();
      return;
    }

    this.panel = vscode.window.createWebviewPanel(
      'androidStudio.adbQrPair',
      'Pair ADB over Wi-Fi (QR Code)',
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    );

    this.panel.onDidDispose(() => {
      this.stopPolling();
      this.panel = undefined;
    });

    this.panel.webview.onDidReceiveMessage((msg) => {
      void this.handleMessage(msg);
    });

    this.render('Waiting for Android device to scan QR code...');
    this.startPolling();
  }

  dispose(): void {
    this.stopPolling();
    this.panel?.dispose();
  }

  private generateSession(): void {
    const id = crypto.randomBytes(4).toString('hex');
    const pass = crypto.randomBytes(6).toString('base64url').slice(0, 8);
    this.pairingServiceName = `ADB_WIFI_${id}`;
    this.pairingPassword = pass;
    this.pairingAttempted.clear();
  }

  private startPolling(): void {
    this.stopPolling();
    this.pollTimer = setInterval(() => {
      void this.pollMdns();
    }, 1800);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
  }

  private async pollMdns(): Promise<void> {
    if (!this.panel) return;
    const adbPath = resolveAndroidEnvironment(this.state.workspaceRoot).adbPath ?? 'adb';
    const res = await execTool(adbPath, ['mdns', 'services'], { timeoutMs: 3000 });
    if (res.exitCode !== 0) return;

    const lines = res.stdout.split(/\r?\n/);
    for (const line of lines) {
      if (line.includes('_adb-tls-pairing._tcp')) {
        const epMatch = line.match(/(\d+\.\d+\.\d+\.\d+:\d+)/);
        if (epMatch) {
          const endpoint = epMatch[1];
          if (this.pairingAttempted.has(endpoint)) continue;
          this.pairingAttempted.add(endpoint);
          this.postStatus(`Detected pairing device at ${endpoint}. Pairing...`);
          try {
            await this.adb.pairWifi(endpoint, this.pairingPassword);
            this.postStatus(`Paired with ${endpoint}! Looking for ADB connect port...`);
            const connectRes = await execTool(adbPath, ['mdns', 'services'], { timeoutMs: 3000 });
            const connLine = connectRes.stdout
              .split(/\r?\n/)
              .find((l) => l.includes('_adb-tls-connect._tcp') && l.includes(endpoint.split(':')[0]));
            const connEp = connLine?.match(/(\d+\.\d+\.\d+\.\d+:\d+)/)?.[1];
            if (connEp) {
              await this.adb.connectWifi(connEp);
              this.postStatus(`Connected to ${connEp}!`);
            } else {
              this.postStatus(`Paired! If device doesn't appear automatically, enter its IP:Port below.`);
            }
            this.stopPolling();
            await this.onConnected?.();
            return;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postStatus(`Auto-pair at ${endpoint} failed (${msg}). Try manual code below.`);
          }
        }
      }
    }
  }

  private async handleMessage(msg: Record<string, unknown>): Promise<void> {
    switch (msg.type) {
      case 'regenerate':
        this.generateSession();
        this.render('New QR code generated. Scan with Android Wireless Debugging.');
        this.startPolling();
        break;
      case 'manualPair': {
        const pairEp = String(msg.pairEndpoint ?? '').trim();
        const code = String(msg.code ?? '').trim();
        const connEp = String(msg.connectEndpoint ?? '').trim();
        try {
          if (pairEp && code) {
            await this.adb.pairWifi(pairEp, code);
          }
          if (connEp) {
            await this.adb.connectWifi(connEp);
            this.postStatus(`Connected to ${connEp}!`);
          } else {
            this.postStatus('Paired successfully!');
          }
          await this.onConnected?.();
        } catch (err) {
          const m = err instanceof Error ? err.message : String(err);
          this.postStatus(`Failed: ${m}`);
        }
        break;
      }
    }
  }

  private postStatus(text: string): void {
    void this.panel?.webview.postMessage({ type: 'status', text });
  }

  private render(statusText: string): void {
    if (!this.panel) return;
    const payload = `WIFI:T:ADB;S:${this.pairingServiceName};P:${this.pairingPassword};;`;
    const qrSvg = generateQrSvg(payload);

    this.panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 20px; max-width: 560px; margin: 0 auto; }
  .card { border: 1px solid var(--vscode-panel-border); border-radius: 8px; padding: 16px; background: var(--vscode-sideBar-background); margin-bottom: 16px; }
  .qr-box { background: #ffffff; padding: 14px; border-radius: 8px; display: inline-block; margin: 10px 0; }
  .center { text-align: center; }
  .status { padding: 8px 12px; border-radius: 4px; background: rgba(61, 220, 132, 0.14); border-left: 3px solid #3DDC84; font-size: 12px; margin-bottom: 12px; }
  .muted { font-size: 12px; opacity: 0.78; line-height: 1.5; }
  .row { display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
  input { flex: 1; min-width: 140px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); padding: 6px 8px; border-radius: 4px; font-size: 12px; }
  button { padding: 6px 12px; border: none; border-radius: 4px; cursor: pointer; font-size: 12px; background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  button.sec { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
</style>
</head>
<body>
  <h2>Wireless ADB Pairing (QR Code)</h2>
  <div id="status" class="status">${esc(statusText)}</div>
  <div class="card center">
    <div class="muted">On Android 11+: <b>Settings → Developer options → Wireless debugging → Pair device with QR code</b></div>
    <div class="qr-box">${qrSvg}</div>
    <div class="muted">Service: <code>${esc(this.pairingServiceName)}</code></div>
    <div style="margin-top:10px;">
      <button class="sec" onclick="vscode.postMessage({type:'regenerate'})">Generate New QR Code</button>
    </div>
  </div>
  <div class="card">
    <h3 style="margin-top:0;">Manual Pair / Connect Fallback</h3>
    <div class="muted">If mDNS is blocked by Windows Firewall, enter the IP:Port & Pairing Code shown on your phone:</div>
    <div class="row">
      <input id="pairEp" placeholder="Pair IP:Port (e.g. 192.168.1.50:37123)" />
      <input id="pairCode" placeholder="6-digit code" />
    </div>
    <div class="row">
      <input id="connEp" placeholder="Connect IP:Port (optional, e.g. 192.168.1.50:41234)" />
      <button onclick="manualPair()">Pair & Connect</button>
    </div>
  </div>
<script>
  const vscode = acquireVsCodeApi();
  window.addEventListener('message', (ev) => {
    if (ev.data.type === 'status') {
      const el = document.getElementById('status');
      if (el) el.textContent = ev.data.text;
    }
  });
  function manualPair() {
    vscode.postMessage({
      type: 'manualPair',
      pairEndpoint: document.getElementById('pairEp').value,
      code: document.getElementById('pairCode').value,
      connectEndpoint: document.getElementById('connEp').value
    });
  }
</script>
</body>
</html>`;
  }
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Compact QR Code Version 4-L (33x33, capacity 78 bytes) generator in pure TypeScript
function generateQrSvg(text: string): string {
  const bytes = Buffer.from(text, 'utf8');
  const size = 33; // Version 4
  const totalDataCodewords = 80;
  const ecCodewords = 20;

  // Build bit stream: Mode 0100 (Byte), 8-bit length, payload, terminator, padding
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  for (let i = 0; i < 4 && bits.length < totalDataCodewords * 8; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    data.push(byte);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (data.length < totalDataCodewords) {
    data.push(padBytes[padIdx % 2]);
    padIdx++;
  }

  const ec = computeReedSolomon(data, ecCodewords);
  const full = [...data, ...ec];

  const grid: (boolean | null)[][] = Array.from({ length: size }, () => Array(size).fill(null));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setFixed = (r: number, c: number, val: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      grid[r][c] = val;
      reserved[r][c] = true;
    }
  };

  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inBorder = dr === -1 || dr === 7 || dc === -1 || dc === 7;
        const outer = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFixed(r, c, !inBorder && (outer || inner));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment pattern at (26, 26) for Version 4
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const val = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
      setFixed(26 + dr, 26 + dc, val);
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFixed(6, i, i % 2 === 0);
    setFixed(i, 6, i % 2 === 0);
  }
  setFixed(size - 8, 8, true); // Dark module

  // Reserve format info areas
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = true;
    if (!reserved[i][8]) reserved[i][8] = true;
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = true;
    reserved[size - 1 - i][8] = true;
  }

  // Place data bits (mask 0: (r + c) % 2 === 0)
  let bitIdx = 0;
  let up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (reserved[r][c]) continue;
        const byteIdx = Math.floor(bitIdx / 8);
        const bitOffset = 7 - (bitIdx % 8);
        const rawBit = byteIdx < full.length ? ((full[byteIdx] >> bitOffset) & 1) === 1 : false;
        grid[r][c] = (r + c) % 2 === 0 ? !rawBit : rawBit;
        bitIdx++;
      }
    }
    up = !up;
  }

  // Format string for EC Level L (01) + Mask 0 (000) -> BCH = 111011111000100
  const formatBits = '111011111000100';
  for (let i = 0; i < 6; i++) {
    const v = formatBits[i] === '1';
    grid[8][i] = v;
    grid[size - 1 - i][8] = v;
  }
  grid[8][7] = formatBits[6] === '1';
  grid[size - 7][8] = formatBits[6] === '1';
  grid[8][8] = formatBits[7] === '1';
  grid[8][size - 8] = formatBits[7] === '1';
  grid[7][8] = formatBits[8] === '1';
  grid[8][size - 7] = formatBits[8] === '1';
  for (let i = 9; i < 15; i++) {
    const v = formatBits[i] === '1';
    grid[14 - i][8] = v;
    grid[8][size - 15 + i] = v;
  }

  const cell = 6;
  const dim = size * cell;
  let rects = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c]) {
        rects += `<rect x="${c * cell}" y="${r * cell}" width="${cell}" height="${cell}" fill="#000"/>`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 ${dim} ${dim}">${rects}</svg>`;
}

function computeReedSolomon(data: number[], ecLen: number): number[] {
  const gfExp = new Uint8Array(512);
  const gfLog = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    gfExp[i] = x;
    gfLog[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) gfExp[i] = gfExp[i - 255];

  const gfMul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : gfExp[gfLog[a] + gfLog[b]]);

  let gen = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= gfMul(gen[j], gfExp[i]);
    }
    gen = next;
  }

  const res = new Array(data.length + ecLen).fill(0);
  for (let i = 0; i < data.length; i++) res[i] = data[i];
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}
