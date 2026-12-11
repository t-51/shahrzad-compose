import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  ClasspathSymbolIndex,
  collectWorkspaceClasspathJars,
  indexWorkspaceKotlinSymbols,
} from '../android/classpathIndexer';
import {
  findMissingDependencyForImport,
  KnownAndroidDependency,
} from '../android/dependencyResolver';
import {
  AndroidImportSymbol,
  AndroidResourceSymbol,
  AndroidResourceType,
  indexModuleResources,
  lookupAndroidImports,
} from '../android/resourceIndexer';
import { AndroidStudioState } from '../core/state';
import { pathStartsWith } from '../core/windowsShell';

const RESOURCE_TYPES: Array<{ type: AndroidResourceType; detail: string }> = [
  { type: 'string', detail: 'res/values/strings.xml' },
  { type: 'drawable', detail: 'res/drawable/*' },
  { type: 'id', detail: 'View IDs (@+id/...)' },
  { type: 'color', detail: 'res/values/colors.xml' },
  { type: 'layout', detail: 'res/layout/*.xml' },
  { type: 'dimen', detail: 'res/values/dimens.xml' },
  { type: 'mipmap', detail: 'res/mipmap-*/*' },
  { type: 'style', detail: 'res/values/styles.xml / themes.xml' },
  { type: 'raw', detail: 'res/raw/*' },
  { type: 'font', detail: 'res/font/*' },
  { type: 'xml', detail: 'res/xml/*' },
  { type: 'bool', detail: 'res/values/bools.xml' },
  { type: 'integer', detail: 'res/values/integers.xml' },
  { type: 'array', detail: 'res/values/arrays.xml' },
];

export class AndroidKotlinIntelliSenseProvider
  implements
    vscode.CompletionItemProvider,
    vscode.DefinitionProvider,
    vscode.HoverProvider,
    vscode.CodeActionProvider
{
  private cache = new Map<string, AndroidResourceSymbol[]>();
  private classpathIndex: ClasspathSymbolIndex | undefined;

  constructor(private readonly state: AndroidStudioState) {}

  invalidateCache(moduleDir?: string): void {
    if (moduleDir) {
      this.cache.delete(moduleDir);
    } else {
      this.cache.clear();
    }
  }

  invalidateClasspathCache(): void {
    this.classpathIndex = undefined;
  }

  private getClasspathIndex(): ClasspathSymbolIndex {
    if (!this.classpathIndex) {
      const root = this.state.workspaceRoot;
      const sourceRoots: string[] = [];
      if (this.state.project) {
        for (const mod of this.state.project.modules) {
          sourceRoots.push(path.join(mod.dir, 'src', 'main', 'kotlin'));
          sourceRoots.push(path.join(mod.dir, 'src', 'main', 'java'));
        }
      }
      const workspaceSymbols =
        sourceRoots.length > 0 ? indexWorkspaceKotlinSymbols(sourceRoots) : [];
      const jarPaths = root ? collectWorkspaceClasspathJars(root) : [];
      this.classpathIndex = new ClasspathSymbolIndex(workspaceSymbols, jarPaths);
    }
    return this.classpathIndex;
  }

  private getModuleForDocument(doc: vscode.TextDocument) {
    const project = this.state.project;
    if (!project) return this.state.getActiveModule();
    return (
      project.modules.find((m) => pathStartsWith(doc.fileName, m.dir)) ??
      this.state.getActiveModule()
    );
  }

  private getResourcesForModule(moduleDir: string): AndroidResourceSymbol[] {
    let items = this.cache.get(moduleDir);
    if (!items) {
      items = indexModuleResources(moduleDir);
      this.cache.set(moduleDir, items);
    }
    return items;
  }

  private readModuleGradleAndToml(moduleDir: string): {
    gradleContent: string;
    gradleFileName: string;
    tomlContent?: string;
  } {
    const ktsPath = path.join(moduleDir, 'build.gradle.kts');
    const groovyPath = path.join(moduleDir, 'build.gradle');
    let gradleContent = '';
    let gradleFileName = 'build.gradle.kts';
    if (fs.existsSync(ktsPath)) {
      gradleFileName = 'build.gradle.kts';
      try {
        gradleContent = fs.readFileSync(ktsPath, 'utf8');
      } catch {
        // Ignore
      }
    } else if (fs.existsSync(groovyPath)) {
      gradleFileName = 'build.gradle';
      try {
        gradleContent = fs.readFileSync(groovyPath, 'utf8');
      } catch {
        // Ignore
      }
    }

    let tomlContent: string | undefined;
    if (this.state.workspaceRoot) {
      const tomlPath = path.join(this.state.workspaceRoot, 'gradle', 'libs.versions.toml');
      if (fs.existsSync(tomlPath)) {
        try {
          tomlContent = fs.readFileSync(tomlPath, 'utf8');
        } catch {
          // Ignore
        }
      }
    }
    return { gradleContent, gradleFileName, tomlContent };
  }

  provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.CompletionItem[] {
    const mod = this.getModuleForDocument(document);
    const linePrefix = document.lineAt(position).text.slice(0, position.character);

    // 1. Hierarchical `import <pkg>.<subpkg_or_symbol>` completion across catalog, project, and JARs
    const anyImportMatch = linePrefix.match(/^\s*import\s+([A-Za-z0-9_.]*)$/);
    if (anyImportMatch) {
      const typedAfterImport = anyImportMatch[1];
      const entries = this.getClasspathIndex().completeImportPath(typedAfterImport);
      const items: vscode.CompletionItem[] = entries.map((entry) => {
        const kind =
          entry.kind === 'package'
            ? vscode.CompletionItemKind.Module
            : vscode.CompletionItemKind.Class;
        const item = new vscode.CompletionItem(entry.label, kind);
        item.detail = entry.detail;
        item.insertText = entry.label;
        item.filterText = entry.label;
        item.sortText = `${entry.kind === 'package' ? '0' : '1'}_${entry.label}`;
        return item;
      });

      if (mod?.namespace && typedAfterImport === `${mod.namespace}.`) {
        if (!entries.some((e) => e.label === 'R')) {
          const rItem = new vscode.CompletionItem('R', vscode.CompletionItemKind.Class);
          rItem.detail = `${mod.namespace}.R (Android generated resources)`;
          rItem.sortText = '0_R';
          items.unshift(rItem);
        }
        if (!entries.some((e) => e.label === 'BuildConfig')) {
          const bcItem = new vscode.CompletionItem('BuildConfig', vscode.CompletionItemKind.Class);
          bcItem.detail = `${mod.namespace}.BuildConfig`;
          bcItem.sortText = '0_BuildConfig';
          items.push(bcItem);
        }
      }

      return items;
    }

    // 2. `R.<type>.` -> suggest indexed resource entries
    const resMemberMatch = linePrefix.match(/\bR\.([a-z]+)\.[A-Za-z0-9_]*$/);
    if (resMemberMatch && mod) {
      const resType = resMemberMatch[1] as AndroidResourceType;
      const resources = this.getResourcesForModule(mod.dir).filter((r) => r.type === resType);
      return resources.map((r) => {
        const item = new vscode.CompletionItem(r.name, vscode.CompletionItemKind.Constant);
        item.detail = `R.${r.type}.${r.name}`;
        item.documentation = r.preview
          ? `${r.preview}\n(${path.basename(r.filePath)}:${r.line})`
          : path.basename(r.filePath);
        return item;
      });
    }

    // 3. `R.` -> suggest resource types
    if (/\bR\.$/.test(linePrefix)) {
      return RESOURCE_TYPES.map((rt) => {
        const item = new vscode.CompletionItem(rt.type, vscode.CompletionItemKind.Module);
        item.detail = rt.detail;
        return item;
      });
    }

    // 4. Auto-import completions across catalog, workspace Kotlin sources, and synced JARs
    if (/^\s*import\s+/.test(linePrefix)) return [];
    const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z_][A-Za-z0-9_]*/);
    const prefix = wordRange ? document.getText(wordRange) : '';
    if (prefix.length < 2) return [];

    const docText = document.getText();
    const items: vscode.CompletionItem[] = [];

    if (mod?.namespace && 'R'.startsWith(prefix)) {
      const fqn = `${mod.namespace}.R`;
      const item = new vscode.CompletionItem('R', vscode.CompletionItemKind.Class);
      item.detail = fqn;
      const edit = createImportEditIfMissing(document, docText, fqn);
      if (edit) item.additionalTextEdits = [edit];
      items.push(item);
    }

    const candidates = this.getClasspathIndex().searchAutoImportSymbols(prefix, 60);
    for (let i = 0; i < candidates.length; i++) {
      const sym = candidates[i];
      const item = new vscode.CompletionItem(sym.symbol, vscode.CompletionItemKind.Class);
      item.detail = `${sym.fqn} (${sym.category})`;
      item.sortText = `${String(i).padStart(3, '0')}_${sym.symbol}`;
      const edit = createImportEditIfMissing(document, docText, sym.fqn);
      if (edit) {
        item.additionalTextEdits = [edit];
      }
      items.push(item);
    }

    return items;
  }

  provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Location | undefined {
    const mod = this.getModuleForDocument(document);
    if (!mod) return undefined;

    const range = document.getWordRangeAtPosition(position, /\bR\.[a-z]+\.[A-Za-z0-9_]+/);
    if (!range) return undefined;
    const expr = document.getText(range);
    const m = expr.match(/^R\.([a-z]+)\.([A-Za-z0-9_]+)$/);
    if (!m) return undefined;

    const target = this.getResourcesForModule(mod.dir).find(
      (r) => r.type === m[1] && r.name === m[2]
    );
    if (!target) return undefined;

    const pos = new vscode.Position(Math.max(0, target.line - 1), 0);
    return new vscode.Location(vscode.Uri.file(target.filePath), pos);
  }

  provideHover(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Hover | undefined {
    const mod = this.getModuleForDocument(document);
    if (!mod) return undefined;

    const range = document.getWordRangeAtPosition(position, /\bR\.[a-z]+\.[A-Za-z0-9_]+/);
    if (!range) return undefined;
    const expr = document.getText(range);
    const m = expr.match(/^R\.([a-z]+)\.([A-Za-z0-9_]+)$/);
    if (!m) return undefined;

    const target = this.getResourcesForModule(mod.dir).find(
      (r) => r.type === m[1] && r.name === m[2]
    );
    if (!target) return undefined;

    const md = new vscode.MarkdownString();
    md.appendCodeblock(`R.${target.type}.${target.name}`, 'kotlin');
    if (target.preview) md.appendMarkdown(`\n**Value:** \`${target.preview}\`\n`);
    md.appendMarkdown(`\nSource: \`${path.relative(mod.dir, target.filePath)}:${target.line}\``);
    return new vscode.Hover(md, range);
  }

  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range
  ): vscode.CodeAction[] {
    const mod = this.getModuleForDocument(document);
    const actions: vscode.CodeAction[] = [];
    const gradleInfo = mod ? this.readModuleGradleAndToml(mod.dir) : undefined;

    // 1. Quick Fix when on an `import <pkg>` line whose Gradle dependency is missing
    const lineText = document.lineAt(range.start.line).text;
    const importLineMatch = lineText.match(/^\s*import\s+([A-Za-z0-9_.]+)/);
    if (importLineMatch && mod && gradleInfo && gradleInfo.gradleContent) {
      const missingDep = findMissingDependencyForImport(
        importLineMatch[1],
        gradleInfo.gradleContent,
        gradleInfo.tomlContent
      );
      if (missingDep) {
        const depAction = new vscode.CodeAction(
          `Add dependency '${missingDep.coordinateLabel}' to ${mod.name}/${gradleInfo.gradleFileName} & Sync`,
          vscode.CodeActionKind.QuickFix
        );
        depAction.isPreferred = true;
        depAction.command = {
          command: 'androidStudio.addGradleDependency',
          title: 'Add Gradle Dependency',
          arguments: [mod.dir, missingDep],
        };
        actions.push(depAction);
      }
      return actions;
    }

    // 2. Quick Fix for unresolved symbols: offer Import and/or Add Dependency + Import
    const wordRange = document.getWordRangeAtPosition(range.start, /[A-Za-z_][A-Za-z0-9_]*/);
    if (!wordRange) return actions;
    const word = document.getText(wordRange);
    if (!word) return actions;

    const seenFqns = new Set<string>();
    const mergedCandidates: AndroidImportSymbol[] = [];
    for (const c of [
      ...lookupAndroidImports(word, mod?.namespace),
      ...this.getClasspathIndex().lookupExactSymbol(word),
    ]) {
      if (!seenFqns.has(c.fqn)) {
        seenFqns.add(c.fqn);
        mergedCandidates.push(c);
      }
    }
    if (mergedCandidates.length === 0) return actions;

    const docText = document.getText();
    const seenDeps = new Set<string>();
    for (const c of mergedCandidates.slice(0, 12)) {
      const edit = createImportEditIfMissing(document, docText, c.fqn);
      const missingDep: KnownAndroidDependency | undefined =
        mod && gradleInfo && gradleInfo.gradleContent
          ? findMissingDependencyForImport(c.fqn, gradleInfo.gradleContent, gradleInfo.tomlContent)
          : undefined;

      if (missingDep && mod && gradleInfo) {
        const depKey = `${missingDep.group}:${missingDep.artifact}:${c.fqn}`;
        if (!seenDeps.has(depKey)) {
          seenDeps.add(depKey);
          const addAndImport = new vscode.CodeAction(
            `Add dependency '${missingDep.coordinateLabel}' & Import ${c.fqn}`,
            vscode.CodeActionKind.QuickFix
          );
          addAndImport.isPreferred = true;
          if (edit) {
            addAndImport.edit = new vscode.WorkspaceEdit();
            addAndImport.edit.set(document.uri, [edit]);
          }
          addAndImport.command = {
            command: 'androidStudio.addGradleDependency',
            title: 'Add Gradle Dependency',
            arguments: [mod.dir, missingDep],
          };
          actions.push(addAndImport);
        }
      }

      if (edit) {
        const action = new vscode.CodeAction(
          `Import ${c.fqn}`,
          vscode.CodeActionKind.QuickFix
        );
        action.edit = new vscode.WorkspaceEdit();
        action.edit.set(document.uri, [edit]);
        actions.push(action);
      }
    }

    return actions;
  }
}

export function createImportEditIfMissing(
  document: vscode.TextDocument,
  docText: string,
  fqn: string
): vscode.TextEdit | undefined {
  const pkg = fqn.slice(0, fqn.lastIndexOf('.'));
  const exactRegex = new RegExp(`^\\s*import\\s+${escapeRegex(fqn)}\\s*$`, 'm');
  const starRegex = new RegExp(`^\\s*import\\s+${escapeRegex(pkg)}\\.\\*\\s*$`, 'm');
  if (exactRegex.test(docText) || starRegex.test(docText)) {
    return undefined;
  }

  let insertLine = 0;
  let hasImports = false;
  let packageLine = -1;

  for (let i = 0; i < document.lineCount; i++) {
    const text = document.lineAt(i).text;
    if (/^\s*package\s+/.test(text)) {
      packageLine = i;
    } else if (/^\s*import\s+/.test(text)) {
      hasImports = true;
      insertLine = i + 1;
    }
  }

  if (!hasImports) {
    insertLine = packageLine >= 0 ? packageLine + 1 : 0;
    const prefix = packageLine >= 0 ? '\n' : '';
    return vscode.TextEdit.insert(new vscode.Position(insertLine, 0), `${prefix}import ${fqn}\n`);
  }

  return vscode.TextEdit.insert(new vscode.Position(insertLine, 0), `import ${fqn}\n`);
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
