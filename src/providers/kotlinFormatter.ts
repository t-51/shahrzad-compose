import * as vscode from 'vscode';
import { formatKotlinCode } from '../android/kotlinFormatterEngine';
import { getExtensionConfig } from '../core/config';

export function formatKotlinDocument(
  document: vscode.TextDocument,
  options: vscode.FormattingOptions
): vscode.TextEdit[] {
  const cfg = getExtensionConfig();
  if (cfg.formattingProvider !== 'android-studio') {
    return [];
  }

  const original = document.getText();
  const formatted = formatKotlinCode(original, {
    indentSize: cfg.formattingIndentSize || options.tabSize || 4,
    insertSpaces: options.insertSpaces ?? true,
  });

  if (formatted === original) return [];
  const lastLine = document.lineCount - 1;
  const fullRange = new vscode.Range(
    0,
    0,
    lastLine,
    document.lineAt(lastLine).text.length
  );
  return [vscode.TextEdit.replace(fullRange, formatted)];
}

export class KotlinAndroidFormattingProvider
  implements vscode.DocumentFormattingEditProvider, vscode.DocumentRangeFormattingEditProvider
{
  provideDocumentFormattingEdits(
    document: vscode.TextDocument,
    options: vscode.FormattingOptions
  ): vscode.TextEdit[] {
    return formatKotlinDocument(document, options);
  }

  provideDocumentRangeFormattingEdits(
    document: vscode.TextDocument,
    _range: vscode.Range,
    options: vscode.FormattingOptions
  ): vscode.TextEdit[] {
    return formatKotlinDocument(document, options);
  }
}

export function formatAndroidXml(xml: string, indentSize = 4): string {
  const indentUnit = ' '.repeat(Math.max(2, indentSize));
  const normalized = xml.replace(/\r\n/g, '\n').trim();
  if (!normalized) return xml;

  const tokens = normalized
    .replace(/>\s+</g, '>\n<')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const lines: string[] = [];
  let depth = 0;

  for (const token of tokens) {
    if (token.startsWith('<?') || token.startsWith('<!')) {
      lines.push(`${indentUnit.repeat(depth)}${token}`);
      continue;
    }
    if (token.startsWith('</')) {
      depth = Math.max(0, depth - 1);
      lines.push(`${indentUnit.repeat(depth)}${token}`);
      continue;
    }

    const isSelfClosing = token.endsWith('/>');
    const hasInlineClose = !isSelfClosing && /^<[^>]+>.*<\/[^>]+>$/.test(token);
    const pad = indentUnit.repeat(depth);

    if (!hasInlineClose && token.startsWith('<')) {
      const tagMatch = token.match(/^<([A-Za-z0-9_.:-]+)\s+([\s\S]*?)(\/?>)$/);
      if (tagMatch) {
        const [, tagName, rawAttrs, closer] = tagMatch;
        const attrs = Array.from(
          rawAttrs.matchAll(/([A-Za-z0-9_.:-]+)\s*=\s*("[^"]*"|'[^']*')/g)
        ).map((m) => `${m[1]}=${m[2]}`);

        if (attrs.length > 1) {
          const priority = (a: string) => {
            if (a.startsWith('xmlns:')) return 0;
            if (a.startsWith('android:id=')) return 1;
            if (a.startsWith('android:layout_width=')) return 2;
            if (a.startsWith('android:layout_height=')) return 3;
            return 4;
          };
          attrs.sort((a, b) => priority(a) - priority(b));
          lines.push(`${pad}<${tagName}`);
          for (let idx = 0; idx < attrs.length; idx++) {
            const suffix = idx === attrs.length - 1 ? closer : '';
            lines.push(`${pad}${indentUnit}${attrs[idx]}${suffix}`);
          }
          if (!isSelfClosing) depth++;
          continue;
        }
      }
    }

    lines.push(`${pad}${token}`);
    if (!isSelfClosing && !hasInlineClose && token.startsWith('<')) {
      depth++;
    }
  }

  return lines.join('\n') + '\n';
}

export class XmlAndroidFormattingProvider implements vscode.DocumentFormattingEditProvider {
  provideDocumentFormattingEdits(
    document: vscode.TextDocument,
    options: vscode.FormattingOptions
  ): vscode.TextEdit[] {
    const original = document.getText();
    const formatted = formatAndroidXml(original, options.tabSize || 4);
    if (formatted === original) return [];
    const lastLine = document.lineCount - 1;
    const fullRange = new vscode.Range(0, 0, lastLine, document.lineAt(lastLine).text.length);
    return [vscode.TextEdit.replace(fullRange, formatted)];
  }
}

export function optimizeKotlinImports(source: string): string {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const importIndices: number[] = [];
  const imports: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*import\s+([^\s;]+)\s*;?\s*$/);
    if (m) {
      importIndices.push(i);
      imports.push(m[1]);
    }
  }
  if (importIndices.length === 0) return source;

  const nonImportText = lines
    .filter((_, idx) => !importIndices.includes(idx))
    .join('\n');

  const usedUnique = Array.from(new Set(imports)).filter((fqn) => {
    if (fqn.endsWith('.*')) return true;
    const simple = fqn.split('.').pop();
    if (!simple) return true;
    return new RegExp(`\\b${simple.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(nonImportText);
  });

  usedUnique.sort((a, b) => a.localeCompare(b));

  const firstImport = importIndices[0];
  const lastImport = importIndices[importIndices.length - 1];
  const before = lines.slice(0, firstImport);
  const after = lines.slice(lastImport + 1);
  const importLines = usedUnique.map((u) => `import ${u}`);
  return [...before, ...importLines, ...after].join('\n');
}
