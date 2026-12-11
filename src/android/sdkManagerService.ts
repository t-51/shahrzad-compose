import { resolveAndroidEnvironment } from '../core/environment';
import { execTool, spawnTool } from '../core/processRunner';
import { parseSdkManagerList, SdkPackage } from './sdkParser';

export type { SdkCategory, SdkPackage } from './sdkParser';
export { parseSdkManagerList } from './sdkParser';

export class SdkManagerService {
  private getSdkManager(workspaceRoot?: string) {
    const envInfo = resolveAndroidEnvironment(workspaceRoot);
    if (!envInfo.sdkmanagerPath) {
      throw new Error(
        'sdkmanager was not found. Configure androidStudio.sdkPath or install Android SDK Command-line Tools.'
      );
    }
    return { sdkmanager: envInfo.sdkmanagerPath, env: envInfo.env };
  }

  async listPackages(workspaceRoot?: string): Promise<SdkPackage[]> {
    const { sdkmanager, env } = this.getSdkManager(workspaceRoot);
    const res = await execTool(sdkmanager, ['--list'], { env, timeoutMs: 45_000 });
    return parseSdkManagerList(res.stdout);
  }

  async installPackages(
    packageIds: string[],
    onOutput: (chunk: string) => void,
    workspaceRoot?: string
  ): Promise<void> {
    if (packageIds.length === 0) return;
    const { sdkmanager, env } = this.getSdkManager(workspaceRoot);

    await new Promise<void>((resolve, reject) => {
      const child = spawnTool(sdkmanager, packageIds, {
        env,
      });

      // Accept licenses automatically when prompted
      const yesPrompt = process.platform === 'win32' ? 'y\r\n' : 'y\n';
      const licenseInterval = setInterval(() => {
        try {
          child.stdin?.write(yesPrompt);
        } catch {
          // Ignore closed stdin
        }
      }, 400);

      child.stdout?.on('data', (d: Buffer) => onOutput(d.toString('utf8')));
      child.stderr?.on('data', (d: Buffer) => onOutput(d.toString('utf8')));
      child.on('error', (err) => {
        clearInterval(licenseInterval);
        reject(err);
      });
      child.on('close', (code) => {
        clearInterval(licenseInterval);
        if (code === 0) resolve();
        else reject(new Error(`sdkmanager exited with code ${code}`));
      });
    });
  }

  async uninstallPackages(
    packageIds: string[],
    onOutput: (chunk: string) => void,
    workspaceRoot?: string
  ): Promise<void> {
    if (packageIds.length === 0) return;
    const { sdkmanager, env } = this.getSdkManager(workspaceRoot);
    const res = await execTool(sdkmanager, ['--uninstall', ...packageIds], { env, timeoutMs: 60_000 });
    onOutput(res.stdout + res.stderr);
    if (res.exitCode !== 0) {
      throw new Error(res.stderr || `sdkmanager --uninstall exited with code ${res.exitCode}`);
    }
  }
}

