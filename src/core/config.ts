import * as vscode from 'vscode';

export type KotlinLspMode = 'auto' | 'jetbrains-lsp' | 'kls' | 'custom' | 'disabled';
export type LogLevel = 'V' | 'D' | 'I' | 'W' | 'E' | 'A';
export type PreviewDevicePreset =
  | 'pixel9'
  | 'pixel9pro'
  | 'pixelFold'
  | 'pixelTablet'
  | 'tabletSmall'
  | 'tablet10'
  | 'tablet12'
  | 'tv1080p'
  | 'tv4k'
  | 'wearOsRound'
  | 'wearOsSmallRound'
  | 'wearOsSquare'
  | 'galaxyS24Ultra'
  | 'galaxyS24'
  | 'galaxyZFold6'
  | 'galaxyA55'
  | 'xiaomi14Ultra'
  | 'redmiNote13Pro'
  | 'iphone16ProMax'
  | 'iphone16'
  | 'iphoneSE';

export type FormattingProviderMode = 'android-studio' | 'lsp' | 'disabled';

export interface ExtensionConfig {
  sdkPath: string;
  jdkPath: string;
  gradleArgs: string[];
  gradleAutoDownloadWrapper: boolean;
  kotlinLspMode: KotlinLspMode;
  kotlinLspCustomPath: string;
  kotlinLspAutoSyncAndroidWorkspace: boolean;
  kotlinLspJvmTarget: string;
  formattingProvider: FormattingProviderMode;
  formattingIndentSize: number;
  logcatMaxLines: number;
  logcatDefaultLevel: LogLevel;
  previewDefaultDevice: PreviewDevicePreset;
  previewAutoRefresh: boolean;
  debugJdwpPort: number;
  emulatorMemoryMb: number;
  emulatorDisableSnapshots: boolean;
  emulatorDisableBootAnim: boolean;
  emulatorExtraArgs: string[];
}

export function getExtensionConfig(): ExtensionConfig {
  const cfg = vscode.workspace.getConfiguration('androidStudio');
  return {
    sdkPath: cfg.get<string>('sdkPath', '').trim(),
    jdkPath: cfg.get<string>('jdkPath', '').trim(),
    gradleArgs: cfg.get<string[]>('gradleArgs', []),
    gradleAutoDownloadWrapper: cfg.get<boolean>('gradle.autoDownloadWrapper', true),
    kotlinLspMode: cfg.get<KotlinLspMode>('kotlinLsp.mode', 'auto'),
    kotlinLspCustomPath: cfg.get<string>('kotlinLsp.customPath', '').trim(),
    kotlinLspAutoSyncAndroidWorkspace: cfg.get<boolean>('kotlinLsp.autoSyncAndroidWorkspace', true),
    kotlinLspJvmTarget: cfg.get<string>('kotlinLsp.jvmTarget', '17').trim() || '17',
    formattingProvider: cfg.get<FormattingProviderMode>('formatting.provider', 'android-studio'),
    formattingIndentSize: cfg.get<number>('formatting.indentSize', 4),
    logcatMaxLines: cfg.get<number>('logcat.maxLines', 3000),
    logcatDefaultLevel: cfg.get<LogLevel>('logcat.defaultLevel', 'V'),
    previewDefaultDevice: cfg.get<PreviewDevicePreset>('preview.defaultDevice', 'pixel9'),
    previewAutoRefresh: cfg.get<boolean>('preview.autoRefresh', true),
    debugJdwpPort: cfg.get<number>('debug.jdwpPort', 8700),
    emulatorMemoryMb: cfg.get<number>('emulator.memoryMb', 2048),
    emulatorDisableSnapshots: cfg.get<boolean>('emulator.disableSnapshots', true),
    emulatorDisableBootAnim: cfg.get<boolean>('emulator.disableBootAnim', true),
    emulatorExtraArgs: cfg.get<string[]>('emulator.extraArgs', []),
  };
}

export async function updateExtensionConfig<K extends keyof ExtensionConfig>(
  section: string,
  value: unknown,
  global = false
): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('androidStudio');
  await cfg.update(section, value, global ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace);
}

