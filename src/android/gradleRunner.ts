import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { getExtensionConfig } from '../core/config';
import { resolveAndroidEnvironment } from '../core/environment';
import { killProcessTree, spawnTool } from '../core/processRunner';
import { parseGradleDiagnostics } from './diagnosticParser';
import { checkGradleWrapperStatus, ensureGradleWrapper } from './gradleWrapper';

export interface GradleRunResult {
  success: boolean;
  exitCode: number;
  output: string;
}

function capitalize(str: string): string {
  return str.length === 0 ? str : str[0].toUpperCase() + str.slice(1);
}

export function extractGradleFailureSummary(output: string): string {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const whatIdx = lines.findIndex((l) => l.startsWith('* What went wrong:'));
  if (whatIdx >= 0) {
    const snippet = lines.slice(whatIdx + 1, whatIdx + 4).join(' | ');
    if (snippet) return snippet;
  }
  const errLine = lines.find((l) =>
    /INSTALL_FAILED_|Execution failed for task|Could not|SDK location not found|JAVA_HOME|Unsupported class file major version/i.test(l)
  );
  if (errLine) return errLine;
  return lines.slice(-3).join(' | ') || 'Unknown Gradle error';
}

export class GradleRunner {
  private readonly outputChannel: vscode.OutputChannel;
  private readonly diagnostics: vscode.DiagnosticCollection;

  constructor() {
    this.outputChannel = vscode.window.createOutputChannel('Android Gradle');
    this.diagnostics = vscode.languages.createDiagnosticCollection('android-gradle');
  }

  dispose(): void {
    this.outputChannel.dispose();
    this.diagnostics.dispose();
  }

  showOutput(): void {
    this.outputChannel.show(true);
  }

  async runTasks(
    workspaceRoot: string,
    tasks: string[],
    options: { title?: string; token?: vscode.CancellationToken; revealOutput?: boolean } = {}
  ): Promise<GradleRunResult> {
    const cfg = getExtensionConfig();
    const envInfo = resolveAndroidEnvironment(workspaceRoot);

    this.outputChannel.clear();
    if (options.revealOutput !== false) {
      this.outputChannel.show(true);
    }

    if (cfg.gradleAutoDownloadWrapper && checkGradleWrapperStatus(workspaceRoot).needsDownload) {
      try {
        this.outputChannel.appendLine('Gradle wrapper incomplete/missing — downloading automatically...');
        await ensureGradleWrapper(workspaceRoot, {
          log: (m) => this.outputChannel.appendLine(m),
        });
      } catch (err) {
        this.outputChannel.appendLine(
          `Warning: auto-download of gradle-wrapper.jar failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    const wrapperName = process.platform === 'win32' ? 'gradlew.bat' : 'gradlew';
    const wrapperPath = path.join(workspaceRoot, wrapperName);
    const executable = fs.existsSync(wrapperPath) ? wrapperPath : 'gradle';

    if (process.platform !== 'win32' && fs.existsSync(wrapperPath)) {
      try {
        fs.chmodSync(wrapperPath, 0o755);
      } catch {
        // Ignore chmod failure
      }
    }

    const args = [...tasks, '--console=plain', ...cfg.gradleArgs];
    this.outputChannel.appendLine(`> ${executable} ${args.join(' ')}`);
    if (envInfo.jdkPath) this.outputChannel.appendLine(`  JAVA_HOME=${envInfo.jdkPath}`);
    if (envInfo.sdkPath) this.outputChannel.appendLine(`  ANDROID_HOME=${envInfo.sdkPath}`);
    this.outputChannel.appendLine('');

    let fullOutput = '';
    const exitCode = await new Promise<number>((resolve) => {
      const child = spawnTool(executable, args, {
        cwd: workspaceRoot,
        env: envInfo.env,
      });

      const cancelSub = options.token?.onCancellationRequested(() => {
        killProcessTree(child);
      });

      child.stdout?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        fullOutput += text;
        this.outputChannel.append(text);
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        fullOutput += text;
        this.outputChannel.append(text);
      });

      child.on('error', (err) => {
        const msg = `\nFailed to start Gradle: ${err.message}\n`;
        fullOutput += msg;
        this.outputChannel.append(msg);
        cancelSub?.dispose();
        resolve(1);
      });

      child.on('close', (code) => {
        cancelSub?.dispose();
        resolve(code ?? 1);
      });
    });

    this.applyDiagnostics(fullOutput, workspaceRoot);
    this.outputChannel.appendLine('');
    this.outputChannel.appendLine(exitCode === 0 ? 'BUILD SUCCESSFUL' : `BUILD FAILED (exit code ${exitCode})`);

    return {
      success: exitCode === 0,
      exitCode,
      output: fullOutput,
    };
  }

  async assembleVariant(
    workspaceRoot: string,
    moduleGradlePath: string,
    variant: string,
    token?: vscode.CancellationToken
  ): Promise<GradleRunResult> {
    const task = `${moduleGradlePath}:assemble${capitalize(variant)}`;
    return this.runTasks(workspaceRoot, [task], { title: `Assemble ${variant}`, token });
  }

  async installVariant(
    workspaceRoot: string,
    moduleGradlePath: string,
    variant: string,
    deviceSerial?: string,
    token?: vscode.CancellationToken
  ): Promise<GradleRunResult> {
    const task = `${moduleGradlePath}:install${capitalize(variant)}`;
    // Note: ANDROID_SERIAL targets a specific device when multiple devices are connected
    const previousSerial = process.env.ANDROID_SERIAL;
    if (deviceSerial) {
      process.env.ANDROID_SERIAL = deviceSerial;
    }
    try {
      return await this.runTasks(workspaceRoot, [task], { title: `Install ${variant}`, token });
    } finally {
      if (deviceSerial) {
        if (previousSerial === undefined) delete process.env.ANDROID_SERIAL;
        else process.env.ANDROID_SERIAL = previousSerial;
      }
    }
  }

  async clean(workspaceRoot: string, token?: vscode.CancellationToken): Promise<GradleRunResult> {
    return this.runTasks(workspaceRoot, ['clean'], { title: 'Clean Project', token });
  }

  async runUnitTest(
    workspaceRoot: string,
    moduleGradlePath: string,
    variant: string,
    testFilter?: string,
    token?: vscode.CancellationToken
  ): Promise<GradleRunResult> {
    const task = `${moduleGradlePath}:test${capitalize(variant)}UnitTest`;
    const args = testFilter ? [task, '--tests', testFilter] : [task];
    return this.runTasks(workspaceRoot, args, { title: `Unit Test ${testFilter ?? variant}`, token });
  }

  private applyDiagnostics(output: string, workspaceRoot: string): void {
    this.diagnostics.clear();
    const parsed = parseGradleDiagnostics(output, workspaceRoot);
    const byFile = new Map<string, vscode.Diagnostic[]>();

    for (const d of parsed) {
      const lineIdx = Math.max(0, d.line - 1);
      const colIdx = Math.max(0, d.column - 1);
      const range = new vscode.Range(lineIdx, colIdx, lineIdx, colIdx + 120);
      const severity =
        d.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning;
      const diag = new vscode.Diagnostic(range, d.message, severity);
      diag.source = d.source;
      const list = byFile.get(d.filePath) ?? [];
      list.push(diag);
      byFile.set(d.filePath, list);
    }

    for (const [filePath, list] of byFile.entries()) {
      this.diagnostics.set(vscode.Uri.file(filePath), list);
    }
  }
}

