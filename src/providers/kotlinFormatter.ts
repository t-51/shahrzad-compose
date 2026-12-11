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
