import * as vscode from 'vscode';
import { AndroidDevice } from '../android/adbService';
import { AvdInfo } from '../android/avdService';
import { AndroidStudioState } from '../core/state';

export class DeviceTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly kind: 'section' | 'device' | 'avd' | 'empty',
    public readonly device?: AndroidDevice,
    public readonly avd?: AvdInfo
  ) {
    super(label, collapsibleState);
  }
}

export class DevicesTreeProvider implements vscode.TreeDataProvider<DeviceTreeItem> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<DeviceTreeItem | undefined | void>();
  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  constructor(private readonly state: AndroidStudioState) {
    this.state.on('devicesChanged', () => this.refresh());
    this.state.on('selectionChanged', () => this.refresh());
  }

  refresh(): void {
    this.onDidChangeTreeDataEmitter.fire();
  }

  getTreeItem(element: DeviceTreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: DeviceTreeItem): DeviceTreeItem[] {
    if (!element) {
      return [
        new DeviceTreeItem(
          `Connected Devices (${this.state.devices.length})`,
          vscode.TreeItemCollapsibleState.Expanded,
          'section'
        ),
        new DeviceTreeItem(
          `Virtual Devices / AVDs (${this.state.avds.length})`,
          vscode.TreeItemCollapsibleState.Expanded,
          'section'
        ),
      ];
    }

    if (element.label?.toString().startsWith('Connected Devices')) {
      if (this.state.devices.length === 0) {
        const empty = new DeviceTreeItem('No devices connected', vscode.TreeItemCollapsibleState.None, 'empty');
        empty.description = 'Plug USB, connect Wi-Fi, or launch an AVD';
        return [empty];
      }
      return this.state.devices.map((d) => {
        const isActive = d.serial === this.state.selectedDeviceId;
        const item = new DeviceTreeItem(
          isActive ? `✓ ${d.model}` : d.model,
          vscode.TreeItemCollapsibleState.None,
          'device',
          d
        );
        const api = d.apiLevel ? `API ${d.apiLevel}` : '';
        item.description = [d.serial, api, d.state !== 'device' ? d.state : ''].filter(Boolean).join(' • ');
        item.tooltip = `${d.model}\nSerial: ${d.serial}\nState: ${d.state}`;
        item.iconPath = new vscode.ThemeIcon(
          d.isEmulator ? 'vm-running' : 'device-mobile',
          isActive ? new vscode.ThemeColor('charts.green') : undefined
        );
        item.contextValue = d.isEmulator ? 'emulatorConnected' : 'deviceConnected';
        item.command = {
          command: 'androidStudio.selectDevice',
          title: 'Select Target Device',
          arguments: [item],
        };
        return item;
      });
    }

    if (element.label?.toString().startsWith('Virtual Devices')) {
      if (this.state.avds.length === 0) {
        const empty = new DeviceTreeItem('No AVDs found', vscode.TreeItemCollapsibleState.None, 'empty');
        empty.description = 'Click + to create an emulator';
        return [empty];
      }
      return this.state.avds.map((avd) => {
        const item = new DeviceTreeItem(
          avd.displayName,
          vscode.TreeItemCollapsibleState.None,
          'avd',
          undefined,
          avd
        );
        item.description = [avd.target, avd.abi].filter(Boolean).join(' • ');
        item.tooltip = `AVD: ${avd.name}\nProfile: ${avd.deviceProfile ?? 'default'}\nABI: ${avd.abi ?? 'unknown'}`;
        item.iconPath = new vscode.ThemeIcon('vm');
        item.contextValue = 'avdStopped';
        return item;
      });
    }

    return [];
  }
}

