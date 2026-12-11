import * as vscode from 'vscode';
import { AdbService, DeviceFileEntry } from '../android/adbService';
import { AndroidStudioState } from '../core/state';

export class DeviceFileNode extends vscode.TreeItem {
  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly devicePath: string,
    public readonly isDir: boolean,
    public readonly runAsPackage?: string,
    size?: string
  ) {
    super(label, collapsibleState);
    this.tooltip = devicePath;
    if (size && !isDir) this.description = size;
    this.iconPath = new vscode.ThemeIcon(isDir ? 'folder' : 'file');
    this.contextValue = isDir ? 'deviceDir' : 'deviceFile';
    if (!isDir) {
      this.command = {
        command: 'androidStudio.openDeviceFile',
        title: 'Open Device File',
        arguments: [this],
      };
    }
  }
}

export class DeviceFileExplorerTreeProvider implements vscode.TreeDataProvider<DeviceFileNode> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<DeviceFileNode | undefined | void>();
  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  constructor(
    private readonly state: AndroidStudioState,
    private readonly adb: AdbService
  ) {
    this.state.on('selectionChanged', () => this.refresh());
  }

  refresh(): void {
    this.onDidChangeTreeDataEmitter.fire();
  }

  getTreeItem(element: DeviceFileNode): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: DeviceFileNode): Promise<DeviceFileNode[]> {
    const device = this.state.getActiveDevice();
    if (!device || device.state !== 'device') return [];

    if (!element) {
      const roots: DeviceFileNode[] = [
        new DeviceFileNode('/sdcard', vscode.TreeItemCollapsibleState.Collapsed, '/sdcard', true),
        new DeviceFileNode('/data/local/tmp', vscode.TreeItemCollapsibleState.Collapsed, '/data/local/tmp', true),
      ];
      const pkg = this.state.getActiveModule()?.applicationId;
      if (pkg) {
        roots.push(
          new DeviceFileNode(
            `/data/data/${pkg}`,
            vscode.TreeItemCollapsibleState.Collapsed,
            `/data/data/${pkg}`,
            true,
            pkg
          )
        );
      }
      return roots;
    }

    if (!element.isDir) return [];
    const entries: DeviceFileEntry[] = await this.adb.listFiles(
      device.serial,
      element.devicePath,
      element.runAsPackage,
      this.state.workspaceRoot
    );

    return entries.map(
      (e) =>
        new DeviceFileNode(
          e.name,
          e.isDirectory ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
          e.path,
          e.isDirectory,
          element.runAsPackage,
          e.size
        )
    );
  }
}

