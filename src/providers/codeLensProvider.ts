import * as vscode from 'vscode';

export class KotlinAndroidCodeLensProvider implements vscode.CodeLensProvider {
  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (document.languageId !== 'kotlin') return [];

    const text = document.getText();
    const lenses: vscode.CodeLens[] = [];

    const pkgMatch = text.match(/^\s*package\s+([A-Za-z0-9_.]+)/m);
    const pkg = pkgMatch?.[1];
    const classMatch = text.match(/\bclass\s+([A-Za-z_][A-Za-z0-9_]*)/);
    const className = classMatch?.[1];
    const fqcn = pkg && className ? `${pkg}.${className}` : className;

    // @Preview lenses
    const previewRegex = /@Preview(?:\([^)]*\))?[\s\S]{0,200}?@Composable[\s\S]{0,100}?\bfun\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
    let pm: RegExpExecArray | null;
    while ((pm = previewRegex.exec(text)) !== null) {
      const pos = document.positionAt(pm.index);
      const range = new vscode.Range(pos, pos);
      lenses.push(
        new vscode.CodeLens(range, {
          title: '$(preview) Preview Composable',
          command: 'androidStudio.openPreview',
          arguments: [document.uri, pm[1]],
        })
      );
    }

    // @Test lenses
    const testRegex = /@Test\b[\s\S]{0,120}?\bfun\s+(?:`([^`]+)`|([A-Za-z_][A-Za-z0-9_]*))\s*\(/g;
    let tm: RegExpExecArray | null;
    while ((tm = testRegex.exec(text)) !== null) {
      const methodName = tm[1] ?? tm[2];
      const testFilter = fqcn ? `${fqcn}.${methodName}` : methodName;
      const pos = document.positionAt(tm.index);
      const range = new vscode.Range(pos, pos);
      lenses.push(
        new vscode.CodeLens(range, {
          title: '$(play) Run Test',
          command: 'androidStudio.runUnitTest',
          arguments: [testFilter, document.uri],
        }),
        new vscode.CodeLens(range, {
          title: '$(debug-alt) Debug Test',
          command: 'androidStudio.debugUnitTest',
          arguments: [testFilter, document.uri],
        })
      );
    }

    return lenses;
  }
}

