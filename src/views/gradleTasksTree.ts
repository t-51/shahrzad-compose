import * as vscode from 'vscode';
import { AndroidStudioState } from '../core/state';

export class GradleTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly taskCommand?: string,
    icon?: string,
    description?: string
  ) {
    super(label, collapsibleState);
    if (description) this.description = description;
    if (icon) this.iconPath = new vscode.ThemeIcon(icon);
  }
}

interface TaskCategory {
  title: string;
  tasks: Array<{ label: string; task: string; desc?: string }>;
}

export class GradleTasksTreeProvider implements vscode.TreeDataProvider<GradleTreeItem> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<GradleTreeItem | undefined | void>();
  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  constructor(private readonly state: AndroidStudioState) {
    this.state.on('projectChanged', () => this.refresh());
    this.state.on('selectionChanged', () => this.refresh());
    this.state.on('sdkChanged', () => this.refresh());
  }

  refresh(): void {
    this.onDidChangeTreeDataEmitter.fire();
  }

  getTreeItem(element: GradleTreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: GradleTreeItem): GradleTreeItem[] {
    if (!this.state.project) return [];

    const mod = this.state.getActiveModule();
    const modPath = mod?.gradlePath ?? ':app';
    const variant = this.state.selectedVariant || 'debug';
    const capVariant = variant[0].toUpperCase() + variant.slice(1);

    const categories: TaskCategory[] = [
      {
        title: 'Build',
        tasks: [
          { label: `assemble${capVariant}`, task: `${modPath}:assemble${capVariant}`, desc: 'Build APK' },
          { label: `bundle${capVariant}`, task: `${modPath}:bundle${capVariant}`, desc: 'Build AAB' },
          { label: 'clean', task: 'clean', desc: 'Clean build dirs' },
        ],
      },
      {
        title: 'Install',
        tasks: [
          { label: `install${capVariant}`, task: `${modPath}:install${capVariant}`, desc: 'Install on target' },
          { label: `uninstall${capVariant}`, task: `${modPath}:uninstall${capVariant}` },
        ],
      },
      {
        title: 'Tests',
        tasks: [
          { label: `test${capVariant}UnitTest`, task: `${modPath}:test${capVariant}UnitTest`, desc: 'JVM unit tests' },
          { label: `connected${capVariant}AndroidTest`, task: `${modPath}:connected${capVariant}AndroidTest`, desc: 'Instrumented' },
        ],
      },
      {
        title: 'Lint & Quality',
        tasks: [
          { label: `lint${capVariant}`, task: `${modPath}:lint${capVariant}`, desc: 'Android Lint' },
          { label: 'dependencies', task: `${modPath}:dependencies`, desc: 'Dependency tree' },
        ],
      },
    ];

    if (!element) {
      const buildCenterItem = new GradleTreeItem(
        'Toolchain, Build & Release Center',
        vscode.TreeItemCollapsibleState.None,
        undefined,
        'tools',
        'Gradle/AGP · JDK · APK/AAB · Signing'
      );
      buildCenterItem.command = {
        command: 'androidStudio.openBuildReleaseCenter',
        title: 'Open Toolchain, Build & Release Center',
      };

      const modItem = new GradleTreeItem(
        `Active Module: ${mod?.name ?? 'none'}`,
        vscode.TreeItemCollapsibleState.None,
        undefined,
        'package',
        'Click to switch'
      );
      modItem.command = { command: 'androidStudio.selectModule', title: 'Select Active Module' };

      const varItem = new GradleTreeItem(
        `Build Variant: ${variant}`,
        vscode.TreeItemCollapsibleState.None,
        undefined,
        'layers',
        'Click to switch'
      );
      varItem.command = { command: 'androidStudio.selectVariant', title: 'Select Build Variant' };

      const installedCount = this.state.installedPlatforms.length;
      const sdkLabel = !this.state.sdkPath
        ? 'Android SDK: Not found'
        : this.state.isCompileSdkMissing()
          ? `Android SDK: API ${mod?.compileSdk} missing!`
          : `Android SDK: API ${mod?.compileSdk ?? this.state.installedPlatforms[0]?.apiLevel ?? '?'}`;
      const sdkDesc = !this.state.sdkPath
        ? 'Click to configure'
        : this.state.isCompileSdkMissing()
          ? 'Click to switch API/SDK'
          : `${installedCount} API(s) installed`;
      const sdkItem = new GradleTreeItem(
        sdkLabel,
        vscode.TreeItemCollapsibleState.None,
        undefined,
        this.state.isCompileSdkMissing() || !this.state.sdkPath ? 'warning' : 'library',
        sdkDesc
      );
      sdkItem.command = { command: 'androidStudio.selectAndroidSdk', title: 'Select Android SDK / API Version' };

      const catItems = categories.map(
        (c) => new GradleTreeItem(c.title, vscode.TreeItemCollapsibleState.Expanded, undefined, 'folder')
      );
      return [buildCenterItem, modItem, varItem, sdkItem, ...catItems];
    }

    const cat = categories.find((c) => c.title === element.label);
    if (!cat) return [];
    return cat.tasks.map((t) => {
      const item = new GradleTreeItem(
        t.label,
        vscode.TreeItemCollapsibleState.None,
        t.task,
        'play',
        t.desc
      );
      item.contextValue = 'gradleTask';
      item.command = {
        command: 'androidStudio.runGradleTask',
        title: 'Run Gradle Task',
        arguments: [item],
      };
      return item;
    });
  }
}

