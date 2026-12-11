import { EventEmitter } from 'events';
import type { AndroidProject } from '../android/projectParser';
import type { AndroidDevice } from '../android/adbService';
import type { AvdInfo } from '../android/avdService';
import type { InstalledAndroidPlatform } from '../android/sdkSelector';

export type LspStatusState = 'idle' | 'starting' | 'running' | 'external' | 'missing' | 'error';

export interface LspStatus {
  state: LspStatusState;
  label: string;
  detail?: string;
}

export class AndroidStudioState extends EventEmitter {
  workspaceRoot?: string;
  project?: AndroidProject;
  selectedModule?: string;
  selectedVariant = 'debug';
  selectedDeviceId?: string;
  devices: AndroidDevice[] = [];
  avds: AvdInfo[] = [];
  sdkPath?: string;
  installedPlatforms: InstalledAndroidPlatform[] = [];
  lspStatus: LspStatus = { state: 'idle', label: 'Kotlin LSP: Idle' };

  setSdkInfo(sdkPath: string | undefined, platforms: InstalledAndroidPlatform[]): void {
    this.sdkPath = sdkPath;
    this.installedPlatforms = platforms;
    this.emit('sdkChanged');
    this.emit('selectionChanged');
  }

  isCompileSdkMissing(): boolean {
    const mod = this.getActiveModule();
    if (!mod?.compileSdk) return false;
    return !this.installedPlatforms.some((p) => p.apiLevel === mod.compileSdk);
  }

  setProject(workspaceRoot: string | undefined, project: AndroidProject | undefined): void {
    this.workspaceRoot = workspaceRoot;
    this.project = project;

    if (project && project.modules.length > 0) {
      const currentExists = project.modules.some((m) => m.name === this.selectedModule);
      if (!currentExists) {
        const appModule = project.modules.find((m) => m.isApplication) ?? project.modules[0];
        this.selectedModule = appModule.name;
      }
      const mod = this.getActiveModule();
      if (mod && mod.variants.length > 0 && !mod.variants.includes(this.selectedVariant)) {
        this.selectedVariant = mod.variants.find((v) => v.toLowerCase().endsWith('debug')) ?? mod.variants[0];
      }
    } else {
      this.selectedModule = undefined;
    }

    this.emit('projectChanged', project);
    this.emit('selectionChanged');
  }

  setSelectedModule(moduleName: string): void {
    this.selectedModule = moduleName;
    const mod = this.getActiveModule();
    if (mod && mod.variants.length > 0 && !mod.variants.includes(this.selectedVariant)) {
      this.selectedVariant = mod.variants.find((v) => v.toLowerCase().endsWith('debug')) ?? mod.variants[0];
    }
    this.emit('selectionChanged');
  }

  setSelectedVariant(variant: string): void {
    this.selectedVariant = variant;
    this.emit('selectionChanged');
  }

  setSelectedDeviceId(serial: string | undefined): void {
    this.selectedDeviceId = serial;
    this.emit('selectionChanged');
  }

  setDevicesAndAvds(devices: AndroidDevice[], avds: AvdInfo[]): void {
    this.devices = devices;
    this.avds = avds;
    const onlineDevices = devices.filter((d) => d.state === 'device');
    if (
      (!this.selectedDeviceId || !onlineDevices.some((d) => d.serial === this.selectedDeviceId)) &&
      onlineDevices.length > 0
    ) {
      this.selectedDeviceId = onlineDevices[0].serial;
    } else if (onlineDevices.length === 0) {
      this.selectedDeviceId = undefined;
    }
    this.emit('devicesChanged');
    this.emit('selectionChanged');
  }

  setLspStatus(status: LspStatus): void {
    this.lspStatus = status;
    this.emit('lspChanged', status);
  }

  notifyClasspathSynced(): void {
    this.emit('classpathSynced');
  }

  getActiveModule() {
    if (!this.project) return undefined;
    return (
      this.project.modules.find((m) => m.name === this.selectedModule) ??
      this.project.modules.find((m) => m.isApplication) ??
      this.project.modules[0]
    );
  }

  getActiveDevice(): AndroidDevice | undefined {
    if (!this.selectedDeviceId) return undefined;
    return this.devices.find((d) => d.serial === this.selectedDeviceId);
  }
}

