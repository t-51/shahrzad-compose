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
import { scanComposeCalls } from '../preview/composeMutator';
import { COMPOSE_API_DOCS } from './composeDocsCatalog';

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

    // 3b. Compose & Kotlin Member / Property completions (ButtonDefaults., Color., Alignment., Modifier., etc.)
    const memberMatch = linePrefix.match(/([A-Za-z_][A-Za-z0-9_.]*)\.([A-Za-z0-9_]*)$/);
    if (memberMatch) {
      const receiver = memberMatch[1];
      const memberPrefix = memberMatch[2].toLowerCase();
      const memberDefs = COMPOSE_MEMBER_COMPLETIONS[receiver];
      if (memberDefs && memberDefs.length > 0) {
        const docText = document.getText();
        const rootSymbol = receiver.split('.')[0];
        const rootFqn = COMPOSE_RECEIVER_IMPORTS[receiver] ?? COMPOSE_RECEIVER_IMPORTS[rootSymbol];
        const importEdit = rootFqn ? createImportEditIfMissing(document, docText, rootFqn) : undefined;
        return memberDefs
          .filter((m) => !memberPrefix || m.name.toLowerCase().startsWith(memberPrefix))
          .map((m, idx) => {
            const item = new vscode.CompletionItem(
              m.name,
              m.isMethod ? vscode.CompletionItemKind.Method : vscode.CompletionItemKind.Property
            );
            item.detail = m.detail;
            item.sortText = `${String(idx).padStart(3, '0')}_${m.name}`;
            if (m.snippet) {
              item.insertText = new vscode.SnippetString(m.snippet);
            }
            if (importEdit) {
              item.additionalTextEdits = [importEdit];
            }
            return item;
          });
      }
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

    const range = document.getWordRangeAtPosition(position, /\bR\.[a-z]+\.[A-Za-z0-9_]+/);
    if (range && mod) {
      const expr = document.getText(range);
      const m = expr.match(/^R\.([a-z]+)\.([A-Za-z0-9_]+)$/);
      if (m) {
        const target = this.getResourcesForModule(mod.dir).find(
          (r) => r.type === m[1] && r.name === m[2]
        );
        if (target) {
          const pos = new vscode.Position(Math.max(0, target.line - 1), 0);
          return new vscode.Location(vscode.Uri.file(target.filePath), pos);
        }
      }
    }

    const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z_][A-Za-z0-9_]*/);
    if (wordRange) {
      const word = document.getText(wordRange);
      const docEntry = COMPOSE_API_DOCS[word];
      if (docEntry) {
        const stubUri = vscode.Uri.parse(`android-studio-stub://compose/${docEntry.symbol}.kt`);
        return new vscode.Location(stubUri, new vscode.Position(0, 0));
      }
    }
    return undefined;
  }

  provideHover(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Hover | undefined {
    const mod = this.getModuleForDocument(document);

    const range = document.getWordRangeAtPosition(position, /\bR\.[a-z]+\.[A-Za-z0-9_]+/);
    if (range && mod) {
      const expr = document.getText(range);
      const m = expr.match(/^R\.([a-z]+)\.([A-Za-z0-9_]+)$/);
      if (m) {
        const target = this.getResourcesForModule(mod.dir).find(
          (r) => r.type === m[1] && r.name === m[2]
        );
        if (target) {
          const md = new vscode.MarkdownString();
          md.appendCodeblock(`R.${target.type}.${target.name}`, 'kotlin');
          if (target.preview) md.appendMarkdown(`\n**Value:** \`${target.preview}\`\n`);
          md.appendMarkdown(`\nSource: \`${path.relative(mod.dir, target.filePath)}:${target.line}\``);
          return new vscode.Hover(md, range);
        }
      }
    }

    const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z_][A-Za-z0-9_]*/);
    if (wordRange) {
      const word = document.getText(wordRange);
      const api = COMPOSE_API_DOCS[word];
      if (api) {
        const md = new vscode.MarkdownString();
        md.isTrusted = true;
        if (api.experimental) {
          md.appendMarkdown(`⚠️ **Experimental / Beta API** (\`@${api.experimental}\`) — requires \`@OptIn(${api.experimental}::class)\`\n\n`);
        }
        md.appendCodeblock(api.signature, 'kotlin');
        md.appendMarkdown(`\n${api.summary}\n`);
        if (api.params && api.params.length > 0) {
          md.appendMarkdown(`\n**Parameters:**\n`);
          for (const p of api.params) {
            md.appendMarkdown(`- \`${p.name}\`: ${p.desc}\n`);
          }
        }
        md.appendMarkdown(`\n\`${api.fqn}\` · *Ctrl+Click to open stub*`);
        return new vscode.Hover(md, wordRange);
      }
    }

    return undefined;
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
    if (mergedCandidates.length === 0 && !lineText.trim().startsWith('import ')) {
      // Still continue to Compose Refactor actions below
    } else {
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
    }

    // 3. Remove unused imports Quick Fix (when cursor is on an import line)
    if (/^\s*import\s+/.test(lineText)) {
      const remSingle = new vscode.CodeAction('Remove unused import', vscode.CodeActionKind.QuickFix);
      remSingle.edit = new vscode.WorkspaceEdit();
      remSingle.edit.delete(document.uri, document.lineAt(range.start.line).rangeIncludingLineBreak);
      actions.push(remSingle);

      const optAll = new vscode.CodeAction('Optimize & Remove All Unused Imports', vscode.CodeActionKind.QuickFix);
      optAll.command = { command: 'androidStudio.optimizeImports', title: 'Optimize Kotlin Imports' };
      actions.push(optAll);
    }

    // 3b. Experimental / Beta API @OptIn Quick Fix
    const expDoc = COMPOSE_API_DOCS[word];
    if (expDoc?.experimental) {
      const docText = document.getText();
      const optInName = expDoc.experimental;
      if (!docText.includes(`@OptIn(${optInName}::class)`)) {
        let compLine = -1;
        for (let l = range.start.line; l >= 0; l--) {
          if (/^\s*@Composable\b/.test(document.lineAt(l).text)) {
            compLine = l;
            break;
          }
        }
        if (compLine >= 0) {
          const optAction = new vscode.CodeAction(
            `Add @OptIn(${optInName}::class)`,
            vscode.CodeActionKind.QuickFix
          );
          optAction.isPreferred = true;
          const edit = new vscode.WorkspaceEdit();
          const indent = document.lineAt(compLine).text.match(/^[ \t]*/)?.[0] ?? '';
          edit.insert(document.uri, new vscode.Position(compLine, 0), `${indent}@OptIn(${optInName}::class)\n`);
          const expPkg = optInName === 'ExperimentalFoundationApi'
            ? 'androidx.compose.foundation.ExperimentalFoundationApi'
            : 'androidx.compose.material3.ExperimentalMaterial3Api';
          const impEdit = createImportEditIfMissing(document, docText, expPkg);
          if (impEdit) edit.insert(document.uri, impEdit.range.start, impEdit.newText);
          optAction.edit = edit;
          actions.push(optAction);
        }
      }
    }

    // 4. Flutter-style Compose Refactorings (Wrap with Column/Row/Box/Card, Convert Row<->Column<->Box, Center, Unwrap)
    if (document.languageId === 'kotlin' || document.fileName.endsWith('.kt')) {
      const docText = document.getText();
      const cursorLine = range.start.line + 1;
      const spans = scanComposeCalls(docText);
      const targetSpan = spans
        .filter((s) => s.line === cursorLine || (cursorLine >= s.line && docText.slice(s.callStart, s.callEnd).includes('\n') && cursorLine <= docText.slice(0, s.callEnd).split('\n').length))
        .sort((a, b) => b.callStart - a.callStart)[0];

      if (targetSpan) {
        const snippet = docText.slice(targetSpan.callStart, targetSpan.callEnd);
        const lineStartOffset = docText.lastIndexOf('\n', Math.max(0, targetSpan.callStart - 1)) + 1;
        const indentMatch = docText.slice(lineStartOffset, targetSpan.callStart).match(/^[ \t]*/);
        const indent = indentMatch ? indentMatch[0] : '    ';
        const indentedSnippet = snippet
          .split('\n')
          .map((l, idx) => (idx === 0 ? `${indent}    ${l}` : `    ${l}`))
          .join('\n');
        const spanRange = new vscode.Range(
          document.positionAt(targetSpan.callStart),
          document.positionAt(targetSpan.callEnd)
        );

        for (const wrapper of [
          { name: 'Column', fqn: 'androidx.compose.foundation.layout.Column' },
          { name: 'Row', fqn: 'androidx.compose.foundation.layout.Row' },
          { name: 'Box', fqn: 'androidx.compose.foundation.layout.Box' },
          { name: 'Card', fqn: 'androidx.compose.material3.Card' },
          { name: 'Surface', fqn: 'androidx.compose.material3.Surface' },
        ]) {
          const wrapAction = new vscode.CodeAction(
            `Wrap with ${wrapper.name}`,
            vscode.CodeActionKind.Refactor
          );
          const edit = new vscode.WorkspaceEdit();
          edit.replace(document.uri, spanRange, `${wrapper.name} {\n${indentedSnippet}\n${indent}}`);
          const impEdit = createImportEditIfMissing(document, docText, wrapper.fqn);
          if (impEdit) edit.insert(document.uri, impEdit.range.start, impEdit.newText);
          wrapAction.edit = edit;
          actions.push(wrapAction);
        }

        if (targetSpan.callee === 'Row' || targetSpan.callee === 'Column' || targetSpan.callee === 'Box') {
          const swapTargets = [
            { name: 'Column', fqn: 'androidx.compose.foundation.layout.Column' },
            { name: 'Row', fqn: 'androidx.compose.foundation.layout.Row' },
            { name: 'Box', fqn: 'androidx.compose.foundation.layout.Box' },
          ].filter((x) => x.name !== targetSpan.callee);

          for (const st of swapTargets) {
            const convertAction = new vscode.CodeAction(
              `Convert ${targetSpan.callee} to ${st.name}`,
              vscode.CodeActionKind.Refactor
            );
            const edit = new vscode.WorkspaceEdit();
            const calleeRange = new vscode.Range(
              document.positionAt(targetSpan.callStart),
              document.positionAt(targetSpan.callStart + targetSpan.callee.length)
            );
            edit.replace(document.uri, calleeRange, st.name);
            const impEdit = createImportEditIfMissing(document, docText, st.fqn);
            if (impEdit) edit.insert(document.uri, impEdit.range.start, impEdit.newText);
            convertAction.edit = edit;
            actions.push(convertAction);
          }

          if (targetSpan.lambdaStart !== undefined && targetSpan.lambdaEnd !== undefined) {
            const inner = docText
              .slice(targetSpan.lambdaStart + 1, targetSpan.lambdaEnd - 1)
              .replace(/^\r?\n/, '')
              .replace(/\r?\n[ \t]*$/, '');
            const dedented = inner
              .split('\n')
              .map((l) => (l.startsWith('    ') ? l.slice(4) : l))
              .join('\n')
              .trimStart();
            const unwrapAction = new vscode.CodeAction(
              `Remove ${targetSpan.callee} (unwrap children)`,
              vscode.CodeActionKind.Refactor
            );
            unwrapAction.edit = new vscode.WorkspaceEdit();
            unwrapAction.edit.replace(document.uri, spanRange, dedented);
            actions.push(unwrapAction);
          }
        }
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

interface MemberCompletionDef {
  name: string;
  detail: string;
  isMethod?: boolean;
  snippet?: string;
}

const COMPOSE_RECEIVER_IMPORTS: Record<string, string> = {
  ButtonDefaults: 'androidx.compose.material3.ButtonDefaults',
  CardDefaults: 'androidx.compose.material3.CardDefaults',
  OutlinedTextFieldDefaults: 'androidx.compose.material3.OutlinedTextFieldDefaults',
  TextFieldDefaults: 'androidx.compose.material3.TextFieldDefaults',
  TopAppBarDefaults: 'androidx.compose.material3.TopAppBarDefaults',
  Color: 'androidx.compose.ui.graphics.Color',
  Alignment: 'androidx.compose.ui.Alignment',
  Arrangement: 'androidx.compose.foundation.layout.Arrangement',
  FontWeight: 'androidx.compose.ui.text.font.FontWeight',
  FontStyle: 'androidx.compose.ui.text.font.FontStyle',
  TextAlign: 'androidx.compose.ui.text.style.TextAlign',
  ContentScale: 'androidx.compose.ui.layout.ContentScale',
  MaterialTheme: 'androidx.compose.material3.MaterialTheme',
  Modifier: 'androidx.compose.ui.Modifier',
  Icons: 'androidx.compose.material.icons.Icons',
  'Icons.Default': 'androidx.compose.material.icons.Icons',
  'Icons.Filled': 'androidx.compose.material.icons.Icons',
  'Icons.Outlined': 'androidx.compose.material.icons.Icons',
  'Icons.Rounded': 'androidx.compose.material.icons.Icons',
  KeyboardType: 'androidx.compose.ui.text.input.KeyboardType',
  ImeAction: 'androidx.compose.ui.text.input.ImeAction',
};

const COMPOSE_MEMBER_COMPLETIONS: Record<string, MemberCompletionDef[]> = {
  ButtonDefaults: [
    { name: 'buttonColors', detail: 'ButtonColors (containerColor, contentColor)', isMethod: true, snippet: 'buttonColors(containerColor = ${1:Color.Blue}, contentColor = ${2:Color.White})' },
    { name: 'outlinedButtonColors', detail: 'ButtonColors for OutlinedButton', isMethod: true, snippet: 'outlinedButtonColors(contentColor = ${1:MaterialTheme.colorScheme.primary})' },
    { name: 'textButtonColors', detail: 'ButtonColors for TextButton', isMethod: true, snippet: 'textButtonColors(contentColor = ${1:MaterialTheme.colorScheme.primary})' },
    { name: 'elevatedButtonColors', detail: 'ButtonColors for ElevatedButton', isMethod: true, snippet: 'elevatedButtonColors()' },
    { name: 'filledTonalButtonColors', detail: 'ButtonColors for FilledTonalButton', isMethod: true, snippet: 'filledTonalButtonColors()' },
    { name: 'buttonElevation', detail: 'ButtonElevation', isMethod: true, snippet: 'buttonElevation(defaultElevation = ${1:4.dp})' },
    { name: 'outlinedButtonBorder', detail: 'BorderStroke for OutlinedButton', isMethod: true, snippet: 'outlinedButtonBorder()' },
    { name: 'shape', detail: 'Shape (ButtonDefaults.shape)' },
    { name: 'ContentPadding', detail: 'PaddingValues (ButtonDefaults.ContentPadding)' },
    { name: 'MinWidth', detail: 'Dp (ButtonDefaults.MinWidth)' },
    { name: 'MinHeight', detail: 'Dp (ButtonDefaults.MinHeight)' },
    { name: 'IconSize', detail: 'Dp (ButtonDefaults.IconSize)' },
    { name: 'IconSpacing', detail: 'Dp (ButtonDefaults.IconSpacing)' },
  ],
  CardDefaults: [
    { name: 'cardColors', detail: 'CardColors (containerColor, contentColor)', isMethod: true, snippet: 'cardColors(containerColor = ${1:MaterialTheme.colorScheme.surfaceVariant})' },
    { name: 'elevatedCardColors', detail: 'CardColors for ElevatedCard', isMethod: true, snippet: 'elevatedCardColors()' },
    { name: 'outlinedCardColors', detail: 'CardColors for OutlinedCard', isMethod: true, snippet: 'outlinedCardColors()' },
    { name: 'cardElevation', detail: 'CardElevation', isMethod: true, snippet: 'cardElevation(defaultElevation = ${1:4.dp})' },
    { name: 'outlinedCardBorder', detail: 'BorderStroke', isMethod: true, snippet: 'outlinedCardBorder()' },
    { name: 'shape', detail: 'Shape (CardDefaults.shape)' },
  ],
  OutlinedTextFieldDefaults: [
    { name: 'colors', detail: 'TextFieldColors', isMethod: true, snippet: 'colors(focusedBorderColor = ${1:MaterialTheme.colorScheme.primary})' },
    { name: 'shape', detail: 'Shape' },
  ],
  TextFieldDefaults: [
    { name: 'colors', detail: 'TextFieldColors', isMethod: true, snippet: 'colors()' },
    { name: 'shape', detail: 'Shape' },
  ],
  TopAppBarDefaults: [
    { name: 'topAppBarColors', detail: 'TopAppBarColors', isMethod: true, snippet: 'topAppBarColors(containerColor = ${1:MaterialTheme.colorScheme.primaryContainer})' },
    { name: 'centerAlignedTopAppBarColors', detail: 'TopAppBarColors', isMethod: true, snippet: 'centerAlignedTopAppBarColors()' },
    { name: 'pinnedScrollBehavior', detail: 'TopAppBarScrollBehavior', isMethod: true, snippet: 'pinnedScrollBehavior()' },
    { name: 'enterAlwaysScrollBehavior', detail: 'TopAppBarScrollBehavior', isMethod: true, snippet: 'enterAlwaysScrollBehavior()' },
  ],
  Color: [
    { name: 'White', detail: 'Color(0xFFFFFFFF)' },
    { name: 'Black', detail: 'Color(0xFF000000)' },
    { name: 'Red', detail: 'Color(0xFFFF0000)' },
    { name: 'Green', detail: 'Color(0xFF00FF00)' },
    { name: 'Blue', detail: 'Color(0xFF0000FF)' },
    { name: 'Yellow', detail: 'Color(0xFFFFFF00)' },
    { name: 'Cyan', detail: 'Color(0xFF00FFFF)' },
    { name: 'Magenta', detail: 'Color(0xFFFF00FF)' },
    { name: 'Gray', detail: 'Color(0xFF888888)' },
    { name: 'LightGray', detail: 'Color(0xFFCCCCCC)' },
    { name: 'DarkGray', detail: 'Color(0xFF444444)' },
    { name: 'Transparent', detail: 'Color(0x00000000)' },
    { name: 'Unspecified', detail: 'Color.Unspecified' },
  ],
  Alignment: [
    { name: 'Center', detail: 'Alignment (Box / 2D)' },
    { name: 'TopStart', detail: 'Alignment (Box / 2D)' },
    { name: 'TopCenter', detail: 'Alignment (Box / 2D)' },
    { name: 'TopEnd', detail: 'Alignment (Box / 2D)' },
    { name: 'CenterStart', detail: 'Alignment (Box / 2D)' },
    { name: 'CenterEnd', detail: 'Alignment (Box / 2D)' },
    { name: 'BottomStart', detail: 'Alignment (Box / 2D)' },
    { name: 'BottomCenter', detail: 'Alignment (Box / 2D)' },
    { name: 'BottomEnd', detail: 'Alignment (Box / 2D)' },
    { name: 'CenterHorizontally', detail: 'Alignment.Horizontal (Column)' },
    { name: 'Start', detail: 'Alignment.Horizontal (Column)' },
    { name: 'End', detail: 'Alignment.Horizontal (Column)' },
    { name: 'CenterVertically', detail: 'Alignment.Vertical (Row)' },
    { name: 'Top', detail: 'Alignment.Vertical (Row)' },
    { name: 'Bottom', detail: 'Alignment.Vertical (Row)' },
  ],
  Arrangement: [
    { name: 'Center', detail: 'Arrangement.HorizontalOrVertical' },
    { name: 'Start', detail: 'Arrangement.Horizontal' },
    { name: 'End', detail: 'Arrangement.Horizontal' },
    { name: 'Top', detail: 'Arrangement.Vertical' },
    { name: 'Bottom', detail: 'Arrangement.Vertical' },
    { name: 'SpaceBetween', detail: 'Arrangement.HorizontalOrVertical' },
    { name: 'SpaceAround', detail: 'Arrangement.HorizontalOrVertical' },
    { name: 'SpaceEvenly', detail: 'Arrangement.HorizontalOrVertical' },
    { name: 'spacedBy', detail: 'Arrangement.spacedBy(space: Dp)', isMethod: true, snippet: 'spacedBy(${1:8.dp})' },
  ],
  FontWeight: [
    { name: 'Thin', detail: 'FontWeight(100)' },
    { name: 'ExtraLight', detail: 'FontWeight(200)' },
    { name: 'Light', detail: 'FontWeight(300)' },
    { name: 'Normal', detail: 'FontWeight(400)' },
    { name: 'Medium', detail: 'FontWeight(500)' },
    { name: 'SemiBold', detail: 'FontWeight(600)' },
    { name: 'Bold', detail: 'FontWeight(700)' },
    { name: 'ExtraBold', detail: 'FontWeight(800)' },
    { name: 'Black', detail: 'FontWeight(900)' },
  ],
  FontStyle: [
    { name: 'Normal', detail: 'FontStyle.Normal' },
    { name: 'Italic', detail: 'FontStyle.Italic' },
  ],
  TextAlign: [
    { name: 'Start', detail: 'TextAlign.Start' },
    { name: 'Center', detail: 'TextAlign.Center' },
    { name: 'End', detail: 'TextAlign.End' },
    { name: 'Justify', detail: 'TextAlign.Justify' },
    { name: 'Left', detail: 'TextAlign.Left' },
    { name: 'Right', detail: 'TextAlign.Right' },
  ],
  ContentScale: [
    { name: 'Crop', detail: 'ContentScale.Crop' },
    { name: 'Fit', detail: 'ContentScale.Fit' },
    { name: 'FillBounds', detail: 'ContentScale.FillBounds' },
    { name: 'FillWidth', detail: 'ContentScale.FillWidth' },
    { name: 'FillHeight', detail: 'ContentScale.FillHeight' },
    { name: 'Inside', detail: 'ContentScale.Inside' },
    { name: 'None', detail: 'ContentScale.None' },
  ],
  MaterialTheme: [
    { name: 'colorScheme', detail: 'ColorScheme (Material 3)' },
    { name: 'typography', detail: 'Typography (Material 3)' },
    { name: 'shapes', detail: 'Shapes (Material 3)' },
  ],
  'MaterialTheme.colorScheme': [
    { name: 'primary', detail: 'Color' },
    { name: 'onPrimary', detail: 'Color' },
    { name: 'primaryContainer', detail: 'Color' },
    { name: 'onPrimaryContainer', detail: 'Color' },
    { name: 'secondary', detail: 'Color' },
    { name: 'onSecondary', detail: 'Color' },
    { name: 'background', detail: 'Color' },
    { name: 'onBackground', detail: 'Color' },
    { name: 'surface', detail: 'Color' },
    { name: 'onSurface', detail: 'Color' },
    { name: 'surfaceVariant', detail: 'Color' },
    { name: 'error', detail: 'Color' },
    { name: 'outline', detail: 'Color' },
  ],
  'MaterialTheme.typography': [
    { name: 'displayLarge', detail: 'TextStyle' },
    { name: 'headlineLarge', detail: 'TextStyle' },
    { name: 'headlineMedium', detail: 'TextStyle' },
    { name: 'headlineSmall', detail: 'TextStyle' },
    { name: 'titleLarge', detail: 'TextStyle' },
    { name: 'titleMedium', detail: 'TextStyle' },
    { name: 'titleSmall', detail: 'TextStyle' },
    { name: 'bodyLarge', detail: 'TextStyle' },
    { name: 'bodyMedium', detail: 'TextStyle' },
    { name: 'bodySmall', detail: 'TextStyle' },
    { name: 'labelLarge', detail: 'TextStyle' },
    { name: 'labelMedium', detail: 'TextStyle' },
    { name: 'labelSmall', detail: 'TextStyle' },
  ],
  Modifier: [
    { name: 'fillMaxSize', detail: 'Modifier.fillMaxSize(fraction)', isMethod: true, snippet: 'fillMaxSize()' },
    { name: 'fillMaxWidth', detail: 'Modifier.fillMaxWidth(fraction)', isMethod: true, snippet: 'fillMaxWidth()' },
    { name: 'fillMaxHeight', detail: 'Modifier.fillMaxHeight(fraction)', isMethod: true, snippet: 'fillMaxHeight()' },
    { name: 'padding', detail: 'Modifier.padding(all: Dp)', isMethod: true, snippet: 'padding(${1:16.dp})' },
    { name: 'size', detail: 'Modifier.size(size: Dp)', isMethod: true, snippet: 'size(${1:48.dp})' },
    { name: 'width', detail: 'Modifier.width(width: Dp)', isMethod: true, snippet: 'width(${1:120.dp})' },
    { name: 'height', detail: 'Modifier.height(height: Dp)', isMethod: true, snippet: 'height(${1:48.dp})' },
    { name: 'background', detail: 'Modifier.background(color)', isMethod: true, snippet: 'background(${1:Color.Gray})' },
    { name: 'clip', detail: 'Modifier.clip(shape)', isMethod: true, snippet: 'clip(${1:RoundedCornerShape(12.dp)})' },
    { name: 'clickable', detail: 'Modifier.clickable { }', isMethod: true, snippet: 'clickable { $0 }' },
    { name: 'align', detail: 'Modifier.align(alignment)', isMethod: true, snippet: 'align(${1:Alignment.Center})' },
    { name: 'weight', detail: 'Modifier.weight(weight: Float)', isMethod: true, snippet: 'weight(${1:1f})' },
    { name: 'safeDrawingPadding', detail: 'Modifier.safeDrawingPadding()', isMethod: true, snippet: 'safeDrawingPadding()' },
    { name: 'statusBarsPadding', detail: 'Modifier.statusBarsPadding()', isMethod: true, snippet: 'statusBarsPadding()' },
  ],
  Icons: [
    { name: 'Default', detail: 'Icons.Filled' },
    { name: 'Filled', detail: 'Icons.Filled' },
    { name: 'Outlined', detail: 'Icons.Outlined' },
    { name: 'Rounded', detail: 'Icons.Rounded' },
  ],
  'Icons.Default': [
    'Add', 'ArrowBack', 'Check', 'Close', 'Delete', 'Edit', 'Email', 'Favorite',
    'Home', 'Info', 'Lock', 'Menu', 'MoreVert', 'Notifications', 'Person',
    'Phone', 'Refresh', 'Search', 'Settings', 'Share', 'ShoppingCart', 'Star',
    'Visibility', 'VisibilityOff', 'Warning',
  ].map((n) => ({ name: n, detail: `ImageVector (Icons.Default.${n})` })),
  KeyboardType: [
    { name: 'Text', detail: 'KeyboardType.Text' },
    { name: 'Number', detail: 'KeyboardType.Number' },
    { name: 'Email', detail: 'KeyboardType.Email' },
    { name: 'Password', detail: 'KeyboardType.Password' },
    { name: 'Phone', detail: 'KeyboardType.Phone' },
    { name: 'Uri', detail: 'KeyboardType.Uri' },
    { name: 'Decimal', detail: 'KeyboardType.Decimal' },
  ],
  ImeAction: [
    { name: 'Done', detail: 'ImeAction.Done' },
    { name: 'Next', detail: 'ImeAction.Next' },
    { name: 'Search', detail: 'ImeAction.Search' },
    { name: 'Send', detail: 'ImeAction.Send' },
    { name: 'Go', detail: 'ImeAction.Go' },
    { name: 'Previous', detail: 'ImeAction.Previous' },
  ],
};
