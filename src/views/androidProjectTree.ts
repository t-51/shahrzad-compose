import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { AndroidModule } from '../android/projectParser';
import { AndroidStudioState } from '../core/state';

export class ProjectNode extends vscode.TreeItem {
  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly fsPath?: string,
    public readonly isDir = false,
    icon?: string,
    description?: string
  ) {
    super(label, collapsibleState);
    if (description) this.description = description;
    if (fsPath) {
      this.resourceUri = vscode.Uri.file(fsPath);
      if (!isDir) {
        this.command = {
          command: 'vscode.open',
          title: 'Open File',
          arguments: [vscode.Uri.file(fsPath)],
        };
      } else {
        this.contextValue = 'androidDir';
      }
    }
    if (icon) this.iconPath = new vscode.ThemeIcon(icon);
  }
}

export class AndroidProjectTreeProvider implements vscode.TreeDataProvider<ProjectNode> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<ProjectNode | undefined | void>();
  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  constructor(private readonly state: AndroidStudioState) {
    this.state.on('projectChanged', () => this.refresh());
    this.state.on('selectionChanged', () => this.refresh());
  }

  refresh(): void {
    this.onDidChangeTreeDataEmitter.fire();
  }

  getTreeItem(element: ProjectNode): vscode.TreeItem {
    return element;
  }

  getChildren(element?: ProjectNode): ProjectNode[] {
    const project = this.state.project;
    if (!project) return [];

    if (!element) {
      const nodes: ProjectNode[] = project.modules.map((mod) => {
        const isSelected = mod.name === this.state.selectedModule;
        const n = new ProjectNode(
          mod.name,
          vscode.TreeItemCollapsibleState.Expanded,
          mod.dir,
          true,
          mod.isApplication ? 'device-mobile' : 'package',
          isSelected ? `active (${this.state.selectedVariant})` : mod.namespace
        );
        n.contextValue = `androidModule:${mod.name}`;
        return n;
      });
      nodes.push(new ProjectNode('Gradle Scripts', vscode.TreeItemCollapsibleState.Collapsed, project.rootDir, true, 'tools'));
      return nodes;
    }

    if (element.label === 'Gradle Scripts') {
      return this.getGradleScripts(project.rootDir, project.modules);
    }

    if (element.contextValue?.startsWith('androidModule:')) {
      const modName = element.contextValue.slice('androidModule:'.length);
      const mod = project.modules.find((m) => m.name === modName);
      if (!mod) return [];
      return this.getModuleSections(mod);
    }

    if (element.fsPath && element.isDir && fs.existsSync(element.fsPath)) {
      return this.readDirectoryNodes(element.fsPath);
    }

    return [];
  }

  private getModuleSections(mod: AndroidModule): ProjectNode[] {
    const out: ProjectNode[] = [];
    const manifestPath = path.join(mod.dir, 'src', 'main', 'AndroidManifest.xml');
    if (fs.existsSync(manifestPath)) {
      const manifestsGroup = new ProjectNode(
        'manifests',
        vscode.TreeItemCollapsibleState.Collapsed,
        path.dirname(manifestPath),
        true,
        'file-code'
      );
      manifestsGroup.contextValue = 'androidManifestGroup';
      out.push(manifestsGroup);
    }

    const kotlinDir = path.join(mod.dir, 'src', 'main', 'kotlin');
    const javaDir = path.join(mod.dir, 'src', 'main', 'java');
    const srcRoot = fs.existsSync(kotlinDir) ? kotlinDir : fs.existsSync(javaDir) ? javaDir : undefined;
    if (srcRoot) {
      out.push(new ProjectNode('kotlin+java', vscode.TreeItemCollapsibleState.Expanded, srcRoot, true, 'symbol-class'));
    }

    const testKotlin = path.join(mod.dir, 'src', 'test', 'kotlin');
    const testJava = path.join(mod.dir, 'src', 'test', 'java');
    const testRoot = fs.existsSync(testKotlin) ? testKotlin : fs.existsSync(testJava) ? testJava : undefined;
    if (testRoot) {
      out.push(new ProjectNode('test (unit)', vscode.TreeItemCollapsibleState.Collapsed, testRoot, true, 'beaker'));
    }

    const resDir = path.join(mod.dir, 'src', 'main', 'res');
    if (fs.existsSync(resDir)) {
      out.push(new ProjectNode('res', vscode.TreeItemCollapsibleState.Collapsed, resDir, true, 'file-media'));
    }

    return out;
  }

  private readDirectoryNodes(dirPath: string): ProjectNode[] {
    try {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true })
        .filter((e) => !e.name.startsWith('.'))
        .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));

      return entries.map((e) => {
        const full = path.join(dirPath, e.name);
        return new ProjectNode(
          e.name,
          e.isDirectory() ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
          full,
          e.isDirectory()
        );
      });
    } catch {
      return [];
    }
  }

  private getGradleScripts(rootDir: string, modules: AndroidModule[]): ProjectNode[] {
    const candidates: Array<{ label: string; file: string; desc?: string }> = [
      { label: 'build.gradle.kts', file: path.join(rootDir, 'build.gradle.kts'), desc: 'Project' },
      { label: 'build.gradle', file: path.join(rootDir, 'build.gradle'), desc: 'Project' },
      { label: 'settings.gradle.kts', file: path.join(rootDir, 'settings.gradle.kts') },
      { label: 'settings.gradle', file: path.join(rootDir, 'settings.gradle') },
      { label: 'libs.versions.toml', file: path.join(rootDir, 'gradle', 'libs.versions.toml'), desc: 'Version Catalog' },
      { label: 'gradle.properties', file: path.join(rootDir, 'gradle.properties') },
      { label: 'local.properties', file: path.join(rootDir, 'local.properties') },
    ];

    for (const m of modules) {
      candidates.push({ label: `build.gradle.kts`, file: path.join(m.dir, 'build.gradle.kts'), desc: `Module :${m.name}` });
      candidates.push({ label: `build.gradle`, file: path.join(m.dir, 'build.gradle'), desc: `Module :${m.name}` });
      candidates.push({ label: `proguard-rules.pro`, file: path.join(m.dir, 'proguard-rules.pro'), desc: `Module :${m.name}` });
    }

    const nodes: ProjectNode[] = [];
    for (const c of candidates) {
      if (fs.existsSync(c.file)) {
        nodes.push(new ProjectNode(c.label, vscode.TreeItemCollapsibleState.None, c.file, false, 'settings-gear', c.desc));
      }
    }
    return nodes;
  }
}

