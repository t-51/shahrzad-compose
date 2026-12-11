import * as os from 'os';
import * as path from 'path';

/** Returns Google's official Android Command-line Tools archive URL for the host OS. */
export function getCmdlineToolsDownloadInfo(
  platform: NodeJS.Platform = process.platform
): { url: string; fileName: string } {
  const osTag = platform === 'win32' ? 'win' : platform === 'darwin' ? 'mac' : 'linux';
  const fileName = `commandlinetools-${osTag}-11076708_latest.zip`;
  return {
    url: `https://dl.google.com/android/repository/${fileName}`,
    fileName,
  };
}

/** Returns the standard Android Studio SDK directory for the current OS. */
export function getDefaultAndroidSdkDir(
  platform: NodeJS.Platform = process.platform,
  homeDir: string = os.homedir(),
  localAppData?: string
): string {
  if (platform === 'win32') {
    const base = localAppData || path.join(homeDir, 'AppData', 'Local');
    return path.win32.join(base, 'Android', 'Sdk');
  }
  if (platform === 'darwin') {
    return path.posix.join(homeDir, 'Library', 'Android', 'sdk');
  }
  return path.posix.join(homeDir, 'Android', 'Sdk');
}

/** Returns the default SDK package IDs installed for a target Android API level. */
export function getDefaultSdkPackages(apiLevel: number, includeEmulator = false): string[] {
  const packages = [
    'platform-tools',
    `platforms;android-${apiLevel}`,
    `build-tools;${apiLevel}.0.0`,
  ];
  if (includeEmulator) {
    packages.push('emulator');
  }
  return packages;
}

