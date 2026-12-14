import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { AdbService } from '../android/adbService';
import { GradleRunner } from '../android/gradleRunner';
import {
  GRADLE_AGP_PRESETS,
  ProjectToolchainInfo,
  configureAbiSplits,
  configureProjectReleaseSigning,
  generateAndroidKeystore,
  getProjectToolchainInfo,
  installTemurinJdk,
  updateAgpVersionInProject,
  updateGradleVersionInProject,
  updateJavaVersionInProject,
  updateKotlinVersionInProject,
} from '../android/toolchainManager';
import { AndroidStudioState } from '../core/state';

export class BuildReleaseWebview {
  private panel?: vscode.WebviewPanel;
  private activeTab: 'gradle' | 'kotlin' | 'publish' | 'signing' = 'gradle';
  private statusBanner = '';

  constructor(
    private readonly state: AndroidStudioState,
    private readonly gradle: GradleRunner,
    private readonly adb: AdbService,
    private readonly options: {
      globalStorageDir: string;
      onProjectChanged?: () => Promise<void>;
    }
  ) {}

  async open(initialTab?: 'gradle' | 'kotlin' | 'publish' | 'signing'): Promise<void> {
    if (initialTab) this.activeTab = initialTab;
    if (this.panel) {
      this.panel.reveal();
      this.refresh();
      return;
    }

    this.panel = vscode.window.createWebviewPanel(
      'androidStudio.buildReleaseCenter',
      'Android Toolchain, Build & Release Center',
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    );

    this.panel.onDidDispose(() => {
      this.panel = undefined;
    });

    this.panel.webview.onDidReceiveMessage((msg) => {
      void this.handleMessage(msg);
    });

    this.refresh();
  }

  refresh(): void {
    if (!this.panel) return;
    if (!this.state.workspaceRoot) {
      this.panel.webview.html = this.renderNoProject();
      return;
    }
    const appMod =
      this.state.project?.modules.find((m) => m.name === this.state.selectedModule) ??
      this.state.project?.modules.find((m) => m.isApplication) ??
      this.state.project?.modules[0];

    const info = getProjectToolchainInfo(
      this.state.workspaceRoot,
      appMod?.dir ?? path.join(this.state.workspaceRoot, 'app'),
      this.options.globalStorageDir
    );
    this.panel.webview.html = this.renderHtml(info);
  }

  private async handleMessage(msg: Record<string, unknown>): Promise<void> {
    const root = this.state.workspaceRoot;
    if (!root) return;

    const appMod =
      this.state.project?.modules.find((m) => m.name === this.state.selectedModule) ??
      this.state.project?.modules.find((m) => m.isApplication) ??
      this.state.project?.modules[0];
    const appDir = appMod?.dir ?? path.join(root, 'app');
    const modulePrefix = appMod?.gradlePath && appMod.gradlePath !== ':' ? `${appMod.gradlePath}:` : ':app:';

    try {
      switch (msg.type) {
        case 'switchTab': {
          const tab = String(msg.tab ?? 'gradle');
          if (tab === 'gradle' || tab === 'kotlin' || tab === 'publish' || tab === 'signing') {
            this.activeTab = tab;
          }
          break;
        }
        case 'applyGradleAgp': {
          const gradleVer = String(msg.gradleVersion ?? '').trim();
          const agpVer = String(msg.agpVersion ?? '').trim();
          const downloadNow = Boolean(msg.downloadNow);
          if (gradleVer) updateGradleVersionInProject(root, gradleVer);
          if (agpVer) updateAgpVersionInProject(root, agpVer);
          if (downloadNow && gradleVer) {
            this.setBanner(`Downloading & verifying Gradle ${gradleVer}...`);
            const res = await this.gradle.runTasks(root, ['--version'], {
              title: `Download Gradle ${gradleVer}`,
            });
            this.setBanner(
              res.success
                ? `Gradle ${gradleVer}${agpVer ? ` + AGP ${agpVer}` : ''} downloaded and applied.`
                : `Updated files; Gradle returned exit code ${res.exitCode}.`
            );
          } else {
            this.setBanner(
              `Applied Gradle ${gradleVer || '(unchanged)'}${agpVer ? ` + AGP ${agpVer}` : ''}.`
            );
          }
          await this.options.onProjectChanged?.();
          break;
        }
        case 'applyKotlinJava': {
          const kotlinVer = String(msg.kotlinVersion ?? '').trim();
          const javaVer = String(msg.javaVersion ?? '').trim();
          if (kotlinVer) updateKotlinVersionInProject(root, kotlinVer);
          if (javaVer) {
            updateJavaVersionInProject(appDir, javaVer);
            await vscode.workspace
              .getConfiguration('androidStudio')
              .update('kotlinLsp.jvmTarget', javaVer, vscode.ConfigurationTarget.Global);
          }
          this.setBanner(
            `Updated Kotlin=${kotlinVer || 'unchanged'}, Java=${javaVer || 'unchanged'}.`
          );
          await this.options.onProjectChanged?.();
          break;
        }
        case 'selectJdk': {
          const jdkPath = String(msg.jdkPath ?? '').trim();
          if (!jdkPath || !fs.existsSync(jdkPath)) return;
          await vscode.workspace
            .getConfiguration('androidStudio')
            .update('jdkPath', jdkPath, vscode.ConfigurationTarget.Global);
          this.setBanner(`Active JDK set to ${jdkPath}`);
          await this.options.onProjectChanged?.();
          break;
        }
        case 'installJdk': {
          const major = Number(msg.major) === 17 ? 17 : 21;
          await vscode.window.withProgress(
            {
              location: vscode.ProgressLocation.Notification,
              title: `Installing Temurin JDK ${major}...`,
              cancellable: false,
            },
            async (progress) => {
              const installedPath = await installTemurinJdk(
                major,
                this.options.globalStorageDir,
                (m) => progress.report({ message: m })
              );
              await vscode.workspace
                .getConfiguration('androidStudio')
                .update('jdkPath', installedPath, vscode.ConfigurationTarget.Global);
              this.setBanner(`Temurin JDK ${major} installed and activated: ${installedPath}`);
            }
          );
          await this.options.onProjectChanged?.();
          break;
        }
        case 'saveAbiSplits': {
          const enabled = Boolean(msg.enabled);
          const abis = Array.isArray(msg.abis) ? msg.abis.map(String) : ['arm64-v8a', 'armeabi-v7a'];
          const universalApk = Boolean(msg.universalApk);
          configureAbiSplits(appDir, {
            enabled,
            abis: abis.length > 0 ? abis : ['arm64-v8a'],
            universalApk,
          });
          this.setBanner(
            `ABI Splits ${enabled ? `enabled (${abis.join(', ')})` : 'disabled'} in app build script.`
          );
          this.refresh();
          break;
        }
        case 'runPublishBuild': {
          const mode = String(msg.mode ?? 'debug');
          if (msg.splits) {
            const s = msg.splits as { enabled?: boolean; abis?: string[]; universalApk?: boolean };
            configureAbiSplits(appDir, {
              enabled: Boolean(s.enabled),
              abis: Array.isArray(s.abis) && s.abis.length > 0 ? s.abis.map(String) : ['arm64-v8a'],
              universalApk: Boolean(s.universalApk),
            });
          }
          const task =
            mode === 'aab'
              ? `${modulePrefix}bundleRelease`
              : mode === 'release'
                ? `${modulePrefix}assembleRelease`
                : `${modulePrefix}assembleDebug`;
          this.setBanner(`Building ${task}...`);
          const res = await this.gradle.runTasks(root, [task], {
            title: `Build ${mode.toUpperCase()}`,
          });
          this.setBanner(
            res.success
              ? `Build succeeded (${task}).`
              : `Build failed (${task}, exit code ${res.exitCode}). Check Gradle output.`
          );
          this.refresh();
          break;
        }
        case 'revealOutput': {
          const filePath = String(msg.path ?? '');
          if (filePath && fs.existsSync(filePath)) {
            await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(filePath));
          }
          break;
        }
        case 'installOutputApk': {
          const filePath = String(msg.path ?? '');
          const dev = this.state.selectedDeviceId;
          if (!dev) {
            vscode.window.showWarningMessage('Select a target device or emulator first.');
            return;
          }
          if (filePath && fs.existsSync(filePath)) {
            await this.adb.installApk(dev, filePath);
            vscode.window.showInformationMessage(`Installed ${path.basename(filePath)} on ${dev}.`);
          }
          break;
        }
        case 'browseKeystore': {
          const picked = await vscode.window.showOpenDialog({
            canSelectMany: false,
            canSelectFiles: true,
            filters: { Keystore: ['jks', 'keystore', 'p12', 'pfx'] },
            title: 'Select Android Signing Keystore',
          });
          if (picked && picked[0] && this.panel) {
            void this.panel.webview.postMessage({
              type: 'keystorePathSelected',
              path: picked[0].fsPath,
            });
          }
          break;
        }
        case 'generateAndApplyKeystore': {
          const keystorePath =
            String(msg.keystorePath ?? '').trim() || path.join(root, 'release-keystore.jks');
          const resolvedKeystore = path.isAbsolute(keystorePath)
            ? keystorePath
            : path.join(root, keystorePath);
          const storePassword = String(msg.storePassword ?? '');
          const keyAlias = String(msg.keyAlias ?? 'release').trim() || 'release';
          const keyPassword = String(msg.keyPassword ?? '') || storePassword;
          if (!storePassword || storePassword.length < 6) {
            throw new Error('Store password must be at least 6 characters.');
          }
          const info = getProjectToolchainInfo(root, appDir, this.options.globalStorageDir);
          await generateAndroidKeystore(info.activeJdkPath, {
            keystorePath: resolvedKeystore,
            storePassword,
            keyAlias,
            keyPassword,
            validityYears: Number(msg.validityYears ?? 25) || 25,
            cn: String(msg.cn ?? 'Android Developer'),
            ou: String(msg.ou ?? ''),
            o: String(msg.o ?? ''),
            l: String(msg.l ?? ''),
            st: String(msg.st ?? ''),
            c: String(msg.c ?? ''),
          });
          configureProjectReleaseSigning(root, appDir, {
            keystorePath: resolvedKeystore,
            storePassword,
            keyAlias,
            keyPassword,
          });
          this.setBanner(`Keystore created and release signing configured: ${resolvedKeystore}`);
          this.refresh();
          break;
        }
        case 'applyExistingKeystore': {
          const keystorePath = String(msg.keystorePath ?? '').trim();
          const storePassword = String(msg.storePassword ?? '');
          const keyAlias = String(msg.keyAlias ?? '').trim();
          const keyPassword = String(msg.keyPassword ?? '') || storePassword;
          if (!keystorePath || !keyAlias || !storePassword) {
            throw new Error('Keystore path, alias, and store password are required.');
          }
          configureProjectReleaseSigning(root, appDir, {
            keystorePath,
            storePassword,
            keyAlias,
            keyPassword,
          });
          this.setBanner(`Release signing configured using ${keystorePath}`);
          this.refresh();
          break;
        }
      }
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      this.setBanner(`Error: ${m}`);
      vscode.window.showErrorMessage(m);
      this.refresh();
    }
  }

  private setBanner(text: string): void {
    this.statusBanner = text;
    if (this.panel) {
      void this.panel.webview.postMessage({ type: 'statusBanner', text });
    }
  }

  private renderNoProject(): string {
    return `<!DOCTYPE html><html><body style="font-family:var(--vscode-font-family);padding:24px;color:var(--vscode-foreground);">
      <h2>Android Toolchain, Build & Release Center</h2>
      <p>Open an Android Gradle project workspace first to manage Gradle/AGP, Kotlin/JDK, ABI splits, signing keys, and release builds.</p>
    </body></html>`;
  }

  private renderHtml(info: ProjectToolchainInfo): string {
    const presetRows = GRADLE_AGP_PRESETS.map(
      (p) => `
      <div class="card-row">
        <div><strong>${esc(p.label)}</strong><div class="muted">Gradle ${esc(p.gradle)} · AGP ${esc(p.agp)}</div></div>
        <div class="btn-group">
          <button class="btn-sec" onclick="applyGradleAgp('${esc(p.gradle)}','${esc(p.agp)}',false)">Apply</button>
          <button class="btn-pri" onclick="applyGradleAgp('${esc(p.gradle)}','${esc(p.agp)}',true)">Download & Apply</button>
        </div>
      </div>`
    ).join('');

    const localGradleRows =
      info.localGradleVersions.length > 0
        ? info.localGradleVersions
            .map(
              (v) => `
          <div class="chip-row">
            <span>Gradle ${esc(v)}</span>
            <button class="btn-sec" onclick="applyGradleAgp('${esc(v)}','',false)">Use</button>
          </div>`
            )
            .join('')
        : '<div class="muted">No cached Gradle distributions found in ~/.gradle/wrapper/dists.</div>';

    const localJdkRows =
      info.localJdks.length > 0
        ? info.localJdks
            .map((j) => {
              const isActive = info.activeJdkPath && path.normalize(info.activeJdkPath).toLowerCase() === path.normalize(j.path).toLowerCase();
              return `
              <div class="card-row">
                <div>
                  <strong>${esc(j.label)}</strong> ${isActive ? '<span class="badge">Active</span>' : ''}
                  <div class="muted">${esc(j.path)}</div>
                </div>
                <button class="btn-sec" onclick="selectJdk('${escJs(j.path)}')">${isActive ? 'Selected' : 'Use JDK'}</button>
              </div>`;
            })
            .join('')
        : '<div class="muted">No local JDKs detected.</div>';

    const abiList = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'];
    const abiCheckboxes = abiList
      .map(
        (abi) =>
          `<label class="chk"><input type="checkbox" name="abiItem" value="${abi}" ${info.abiSplits.abis.includes(abi) ? 'checked' : ''}/> ${abi}</label>`
      )
      .join('');

    const outputRows =
      info.outputs.length > 0
        ? info.outputs
            .map((o) => {
              const mb = (o.sizeBytes / (1024 * 1024)).toFixed(2);
              return `
              <div class="card-row">
                <div>
                  <strong>${esc(o.name)}</strong> <span class="badge">${esc(o.variant.toUpperCase())} ${esc(o.kind.toUpperCase())}</span>
                  <div class="muted">${mb} MB · ${esc(o.path)}</div>
                </div>
                <div class="btn-group">
                  <button class="btn-sec" onclick="revealOutput('${escJs(o.path)}')">Folder</button>
                  ${o.kind === 'apk' ? `<button class="btn-pri" onclick="installOutput('${escJs(o.path)}')">Install</button>` : ''}
                </div>
              </div>`;
            })
            .join('')
        : '<div class="muted">No APK/AAB build outputs found yet. Click a build button above.</div>';

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); margin: 0; padding: 16px; }
  .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; flex-wrap: wrap; gap: 8px; }
  .tabs { display: flex; gap: 6px; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 8px; margin-bottom: 16px; flex-wrap: wrap; }
  .tab { padding: 6px 12px; border: 1px solid var(--vscode-panel-border); background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); cursor: pointer; border-radius: 4px; }
  .tab.active { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border-color: var(--vscode-button-background); }
  .panel { display: none; }
  .panel.active { display: block; }
  .section { border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 14px; margin-bottom: 14px; background: var(--vscode-sideBar-background); }
  .section h3 { margin: 0 0 10px 0; font-size: 14px; }
  .card-row { display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--vscode-panel-border); gap: 10px; }
  .card-row:last-child { border-bottom: none; }
  .chip-row { display: inline-flex; align-items: center; gap: 8px; padding: 4px 10px; border: 1px solid var(--vscode-panel-border); border-radius: 4px; margin: 4px 6px 4px 0; }
  .btn-group { display: flex; gap: 6px; flex-wrap: wrap; }
  button { padding: 6px 11px; border: none; border-radius: 4px; cursor: pointer; font-size: 12px; }
  .btn-pri { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  .btn-sec { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  input, select { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); padding: 5px 8px; border-radius: 4px; font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px; }
  .field { display: flex; flex-direction: column; gap: 4px; }
  .field label { font-size: 11px; opacity: 0.85; }
  .muted { font-size: 11px; opacity: 0.72; word-break: break-all; }
  .badge { font-size: 10px; padding: 2px 6px; border-radius: 10px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  .banner { padding: 8px 12px; margin-bottom: 12px; border-radius: 4px; background: var(--vscode-editorInfo-background, rgba(0,122,204,0.18)); border-left: 3px solid var(--vscode-textLink-foreground); font-size: 12px; }
  .chk { display: inline-flex; align-items: center; gap: 6px; margin-right: 14px; font-size: 12px; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <h2 style="margin:0;">Android Toolchain, Build & Release Center</h2>
      <div class="muted">Gradle: <b>${esc(info.gradleVersion)}</b> · AGP: <b>${esc(info.agpVersion)}</b> · Kotlin: <b>${esc(info.kotlinVersion)}</b> · Java: <b>${esc(info.javaVersion)}</b> · Signing: <b>${info.signing.configured ? 'Configured' : 'Debug only'}</b></div>
    </div>
  </div>
  <div id="banner" class="banner" style="${this.statusBanner ? '' : 'display:none;'}">${esc(this.statusBanner)}</div>

  <div class="tabs">
    <button class="tab ${this.activeTab === 'gradle' ? 'active' : ''}" onclick="switchTab('gradle')">Gradle & AGP</button>
    <button class="tab ${this.activeTab === 'kotlin' ? 'active' : ''}" onclick="switchTab('kotlin')">Kotlin & Java (JDK)</button>
    <button class="tab ${this.activeTab === 'publish' ? 'active' : ''}" onclick="switchTab('publish')">Publish & ABI Splits</button>
    <button class="tab ${this.activeTab === 'signing' ? 'active' : ''}" onclick="switchTab('signing')">App Signing & Keystore</button>
  </div>

  <!-- TAB 1: GRADLE & AGP -->
  <div id="tab-gradle" class="panel ${this.activeTab === 'gradle' ? 'active' : ''}">
    <div class="section">
      <h3>Custom Gradle & AGP Version</h3>
      <div class="grid">
        <div class="field"><label>Gradle Version</label><input id="customGradle" value="${esc(info.gradleVersion === 'unknown' ? '8.11.1' : info.gradleVersion)}" /></div>
        <div class="field"><label>Android Gradle Plugin (AGP) Version</label><input id="customAgp" value="${esc(info.agpVersion === 'unknown' ? '8.7.3' : info.agpVersion)}" /></div>
      </div>
      <div class="btn-group" style="margin-top:10px;">
        <button class="btn-sec" onclick="applyCustomGradleAgp(false)">Apply to Project</button>
        <button class="btn-pri" onclick="applyCustomGradleAgp(true)">Download Gradle & Apply</button>
      </div>
    </div>
    <div class="section">
      <h3>Compatible Gradle + AGP Presets</h3>
      ${presetRows}
    </div>
    <div class="section">
      <h3>Locally Cached Gradle Distributions (~/.gradle/wrapper/dists)</h3>
      ${localGradleRows}
    </div>
  </div>

  <!-- TAB 2: KOTLIN & JAVA -->
  <div id="tab-kotlin" class="panel ${this.activeTab === 'kotlin' ? 'active' : ''}">
    <div class="section">
      <h3>Project Kotlin & Java Compatibility</h3>
      <div class="grid">
        <div class="field"><label>Kotlin Plugin Version</label><input id="kotlinVerInput" value="${esc(info.kotlinVersion === 'unknown' ? '2.1.0' : info.kotlinVersion)}" /></div>
        <div class="field">
          <label>Java / JVM Target Version</label>
          <select id="javaVerSelect">
            ${['8', '11', '17', '21'].map((v) => `<option value="${v}" ${info.javaVersion === v ? 'selected' : ''}>Java ${v}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="btn-group" style="margin-top:10px;">
        <button class="btn-pri" onclick="applyKotlinJava()">Update Project Kotlin & Java Settings</button>
      </div>
    </div>
    <div class="section">
      <h3>Install Managed Temurin JDK</h3>
      <div class="btn-group">
        <button class="btn-pri" onclick="installJdk(21)">Download & Activate JDK 21 (Temurin)</button>
        <button class="btn-sec" onclick="installJdk(17)">Download & Activate JDK 17 (Temurin)</button>
      </div>
    </div>
    <div class="section">
      <h3>Detected Local JDKs</h3>
      ${localJdkRows}
    </div>
  </div>

  <!-- TAB 3: PUBLISH & ABI SPLITS -->
  <div id="tab-publish" class="panel ${this.activeTab === 'publish' ? 'active' : ''}">
    <div class="section">
      <h3>Build & Publish App</h3>
      <div class="btn-group">
        <button class="btn-sec" onclick="runBuild('debug')">Build Debug APK</button>
        <button class="btn-pri" onclick="runBuild('release')">Build Release APK</button>
        <button class="btn-pri" onclick="runBuild('aab')">Build Release AAB (Play Store)</button>
      </div>
    </div>
    <div class="section">
      <h3>CPU Architecture Splits (ABI Splits)</h3>
      <div style="margin-bottom:8px;">
        <label class="chk"><input type="checkbox" id="abiEnabled" ${info.abiSplits.enabled ? 'checked' : ''}/> Enable ABI Splits (separate smaller APK per CPU)</label>
        <label class="chk"><input type="checkbox" id="abiUniversal" ${info.abiSplits.universalApk ? 'checked' : ''}/> Also generate Universal APK</label>
      </div>
      <div style="margin-bottom:10px;">${abiCheckboxes}</div>
      <div class="btn-group">
        <button class="btn-sec" onclick="saveSplits()">Save ABI Splits Config</button>
        <button class="btn-pri" onclick="runBuild('release', true)">Save & Build Split Release APKs</button>
      </div>
    </div>
    <div class="section">
      <h3>Generated APK / AAB Outputs</h3>
      ${outputRows}
    </div>
  </div>

  <!-- TAB 4: SIGNING & KEYSTORE -->
  <div id="tab-signing" class="panel ${this.activeTab === 'signing' ? 'active' : ''}">
    <div class="section">
      <h3>Current Project Signing Status</h3>
      <div class="muted">${info.signing.configured ? `Configured: keystore=${esc(info.signing.keystorePath || '')}, alias=${esc(info.signing.keyAlias || '')}` : 'Release signing is not configured yet for this project.'}</div>
    </div>
    <div class="section">
      <h3>Create New Release Keystore (.jks) & Configure Signing</h3>
      <div class="grid">
        <div class="field"><label>Keystore File Path</label><input id="ksPath" value="release-keystore.jks" /></div>
        <div class="field"><label>Key Alias</label><input id="ksAlias" value="release" /></div>
        <div class="field"><label>Store Password (min 6 chars)</label><input id="ksStorePass" type="password" /></div>
        <div class="field"><label>Key Password (optional, defaults to store)</label><input id="ksKeyPass" type="password" /></div>
        <div class="field"><label>Validity (Years)</label><input id="ksValidity" type="number" value="25" /></div>
        <div class="field"><label>First & Last Name (CN)</label><input id="ksCn" value="Android Developer" /></div>
        <div class="field"><label>Organization (O)</label><input id="ksO" placeholder="Company" /></div>
        <div class="field"><label>Org Unit (OU)</label><input id="ksOu" placeholder="Mobile" /></div>
        <div class="field"><label>City / Locality (L)</label><input id="ksL" /></div>
        <div class="field"><label>State (ST)</label><input id="ksSt" /></div>
        <div class="field"><label>Country Code (C, 2 letters)</label><input id="ksC" placeholder="US" maxlength="2" /></div>
      </div>
      <div class="btn-group" style="margin-top:12px;">
        <button class="btn-pri" onclick="generateAndApplyKeystore()">Generate Keystore & Configure Project</button>
        <button class="btn-sec" onclick="vscode.postMessage({type:'browseKeystore'})">Browse Existing Keystore...</button>
        <button class="btn-sec" onclick="applyExistingKeystore()">Use Existing Keystore</button>
      </div>
    </div>
  </div>

<script>
  const vscode = acquireVsCodeApi();
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (m.type === 'statusBanner') {
      const b = document.getElementById('banner');
      if (b) { b.textContent = m.text; b.style.display = m.text ? 'block' : 'none'; }
    } else if (m.type === 'keystorePathSelected') {
      const el = document.getElementById('ksPath');
      if (el) el.value = m.path;
    }
  });
  function switchTab(tab) {
    document.querySelectorAll('.tab').forEach((t, i) => {
      const names = ['gradle', 'kotlin', 'publish', 'signing'];
      t.classList.toggle('active', names[i] === tab);
    });
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    document.getElementById('tab-' + tab)?.classList.add('active');
    vscode.postMessage({ type: 'switchTab', tab });
  }
  function applyGradleAgp(gradleVersion, agpVersion, downloadNow) {
    vscode.postMessage({ type: 'applyGradleAgp', gradleVersion, agpVersion, downloadNow });
  }
  function applyCustomGradleAgp(downloadNow) {
    applyGradleAgp(document.getElementById('customGradle').value, document.getElementById('customAgp').value, downloadNow);
  }
  function applyKotlinJava() {
    vscode.postMessage({
      type: 'applyKotlinJava',
      kotlinVersion: document.getElementById('kotlinVerInput').value,
      javaVersion: document.getElementById('javaVerSelect').value
    });
  }
  function selectJdk(jdkPath) { vscode.postMessage({ type: 'selectJdk', jdkPath }); }
  function installJdk(major) { vscode.postMessage({ type: 'installJdk', major }); }
  function getSplitsState() {
    const abis = Array.from(document.querySelectorAll('input[name="abiItem"]:checked')).map((c) => c.value);
    return {
      enabled: document.getElementById('abiEnabled').checked,
      universalApk: document.getElementById('abiUniversal').checked,
      abis
    };
  }
  function saveSplits() { vscode.postMessage({ type: 'saveAbiSplits', ...getSplitsState() }); }
  function runBuild(mode, withSplits = false) {
    vscode.postMessage({ type: 'runPublishBuild', mode, splits: withSplits ? getSplitsState() : undefined });
  }
  function revealOutput(p) { vscode.postMessage({ type: 'revealOutput', path: p }); }
  function installOutput(p) { vscode.postMessage({ type: 'installOutputApk', path: p }); }
  function generateAndApplyKeystore() {
    vscode.postMessage({
      type: 'generateAndApplyKeystore',
      keystorePath: document.getElementById('ksPath').value,
      keyAlias: document.getElementById('ksAlias').value,
      storePassword: document.getElementById('ksStorePass').value,
      keyPassword: document.getElementById('ksKeyPass').value,
      validityYears: Number(document.getElementById('ksValidity').value || 25),
      cn: document.getElementById('ksCn').value,
      o: document.getElementById('ksO').value,
      ou: document.getElementById('ksOu').value,
      l: document.getElementById('ksL').value,
      st: document.getElementById('ksSt').value,
      c: document.getElementById('ksC').value
    });
  }
  function applyExistingKeystore() {
    vscode.postMessage({
      type: 'applyExistingKeystore',
      keystorePath: document.getElementById('ksPath').value,
      keyAlias: document.getElementById('ksAlias').value,
      storePassword: document.getElementById('ksStorePass').value,
      keyPassword: document.getElementById('ksKeyPass').value
    });
  }
</script>
</body>
</html>`;
  }
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escJs(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
