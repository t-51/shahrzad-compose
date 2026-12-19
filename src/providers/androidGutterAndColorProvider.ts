import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { AndroidStudioState } from '../core/state';

function parseArgbHex(hex: string): vscode.Color | undefined {
  const clean = hex.replace(/^0x/i, '').replace(/^#/, '');
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return new vscode.Color(r, g, b, 1);
  }
  if (clean.length === 8) {
    const a = parseInt(clean.slice(0, 2), 16) / 255;
    const r = parseInt(clean.slice(2, 4), 16) / 255;
    const g = parseInt(clean.slice(4, 6), 16) / 255;
    const b = parseInt(clean.slice(6, 8), 16) / 255;
    return new vscode.Color(r, g, b, a);
  }
  return undefined;
}

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n * 255)))
    .toString(16)
    .toUpperCase()
    .padStart(2, '0');
}

function colorToCssHex(c: vscode.Color): string {
  return `#${toHexByte(c.red)}${toHexByte(c.green)}${toHexByte(c.blue)}`;
}

function svgDataUri(svg: string): vscode.Uri {
  return vscode.Uri.parse(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`);
}

const COMPOSABLE_GUTTER_ICON = svgDataUri(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="#4285F4"/><path d="M5.5 6.2L8 4.8l2.5 1.4v3.6L8 11.2 5.5 9.8V6.2z" fill="#fff"/></svg>'
);

const PREVIEW_GUTTER_ICON = svgDataUri(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="3" y="1.5" width="10" height="13" rx="2" fill="#3DDC84"/><rect x="4.8" y="3.5" width="6.4" height="8.5" rx="0.8" fill="#0F172A"/></svg>'
);

const MATERIAL_ICON_GUTTER = svgDataUri(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="12" rx="3" fill="#7C4DFF"/><path d="M8 4.2l1.1 2.4 2.6.3-1.9 1.8.5 2.6L8 10l-2.3 1.3.5-2.6-1.9-1.8 2.6-.3z" fill="#fff"/></svg>'
);

const DRAWABLE_GUTTER_ICON = svgDataUri(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="#26A69A"/><circle cx="5.5" cy="6.2" r="1.4" fill="#fff"/><path d="M3 11.5l3.2-3.2 2.3 2.1 2-2.2 2.5 3.3H3z" fill="#fff"/></svg>'
);

export class AndroidColorProvider implements vscode.DocumentColorProvider {
  provideDocumentColors(document: vscode.TextDocument): vscode.ColorInformation[] {
    const text = document.getText();
    const results: vscode.ColorInformation[] = [];

    if (document.languageId === 'kotlin') {
      const composeColorRe = /Color\(\s*(0x[0-9A-Fa-f]{6,8})\s*\)/g;
      let m: RegExpExecArray | null;
      while ((m = composeColorRe.exec(text)) !== null) {
        const color = parseArgbHex(m[1]);
        if (!color) continue;
        const start = document.positionAt(m.index);
        const end = document.positionAt(m.index + m[0].length);
        results.push(new vscode.ColorInformation(new vscode.Range(start, end), color));
      }

      const namedColors: Record<string, string> = {
        White: '0xFFFFFFFF',
        Black: '0xFF000000',
        Red: '0xFFFF0000',
        Green: '0xFF00FF00',
        Blue: '0xFF0000FF',
        Yellow: '0xFFFFFF00',
        Cyan: '0xFF00FFFF',
        Magenta: '0xFFFF00FF',
        Gray: '0xFF888888',
        LightGray: '0xFFCCCCCC',
        DarkGray: '0xFF444444',
        Transparent: '0x00000000',
      };
      const namedColorRe = /\bColor\.(White|Black|Red|Green|Blue|Yellow|Cyan|Magenta|Gray|LightGray|DarkGray|Transparent)\b/g;
      while ((m = namedColorRe.exec(text)) !== null) {
        const hex = namedColors[m[1]];
        const color = hex ? parseArgbHex(hex) : undefined;
        if (!color) continue;
        const start = document.positionAt(m.index);
        const end = document.positionAt(m.index + m[0].length);
        results.push(new vscode.ColorInformation(new vscode.Range(start, end), color));
      }
    } else if (document.languageId === 'xml') {
      const xmlColorRe = /#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})\b/g;
      let m: RegExpExecArray | null;
      while ((m = xmlColorRe.exec(text)) !== null) {
        const color = parseArgbHex(m[1]);
        if (!color) continue;
        const start = document.positionAt(m.index);
        const end = document.positionAt(m.index + m[0].length);
        results.push(new vscode.ColorInformation(new vscode.Range(start, end), color));
      }
    }

    return results;
  }

  provideColorPresentations(
    color: vscode.Color,
    context: { document: vscode.TextDocument; range: vscode.Range }
  ): vscode.ColorPresentation[] {
    const a = toHexByte(color.alpha);
    const r = toHexByte(color.red);
    const g = toHexByte(color.green);
    const b = toHexByte(color.blue);

    if (context.document.languageId === 'kotlin') {
      return [new vscode.ColorPresentation(`Color(0x${a}${r}${g}${b})`)];
    }

    const hex = color.alpha < 0.999 ? `#${a}${r}${g}${b}` : `#${r}${g}${b}`;
    return [new vscode.ColorPresentation(hex)];
  }
}

export class AndroidGutterDecorator implements vscode.Disposable {
  private readonly composableDec = vscode.window.createTextEditorDecorationType({
    gutterIconPath: COMPOSABLE_GUTTER_ICON,
    gutterIconSize: 'contain',
  });
  private readonly previewDec = vscode.window.createTextEditorDecorationType({
    gutterIconPath: PREVIEW_GUTTER_ICON,
    gutterIconSize: 'contain',
  });
  private readonly materialIconDec = vscode.window.createTextEditorDecorationType({
    gutterIconPath: MATERIAL_ICON_GUTTER,
    gutterIconSize: 'contain',
  });
  private readonly drawableFallbackDec = vscode.window.createTextEditorDecorationType({
    gutterIconPath: DRAWABLE_GUTTER_ICON,
    gutterIconSize: 'contain',
  });

  private dynamicDecorations: vscode.TextEditorDecorationType[] = [];
  private timer: NodeJS.Timeout | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly state: AndroidStudioState) {
    this.disposables.push(
      this.composableDec,
      this.previewDec,
      this.materialIconDec,
      this.drawableFallbackDec,
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor) this.scheduleUpdate(editor);
      }),
      vscode.workspace.onDidChangeTextDocument((ev) => {
        const active = vscode.window.activeTextEditor;
        if (active && active.document.uri.toString() === ev.document.uri.toString()) {
          this.scheduleUpdate(active);
        }
      })
    );

    if (vscode.window.activeTextEditor) {
      this.scheduleUpdate(vscode.window.activeTextEditor);
    }
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.clearDynamicDecorations();
    for (const d of this.disposables) d.dispose();
  }

  private clearDynamicDecorations(): void {
    for (const dec of this.dynamicDecorations) dec.dispose();
    this.dynamicDecorations = [];
  }

  private scheduleUpdate(editor: vscode.TextEditor): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.updateEditor(editor), 150);
  }

  private findDrawableFile(resName: string, filePath: string): vscode.Uri | undefined {
    const mod = this.state.project?.modules.find((m) =>
      filePath.toLowerCase().startsWith(m.dir.toLowerCase())
    );
    const resDir = mod ? path.join(mod.dir, 'src', 'main', 'res') : undefined;
    if (!resDir || !fs.existsSync(resDir)) return undefined;

    try {
      for (const dirEntry of fs.readdirSync(resDir, { withFileTypes: true })) {
        if (!dirEntry.isDirectory()) continue;
        if (!dirEntry.name.startsWith('drawable') && !dirEntry.name.startsWith('mipmap')) continue;
        const folder = path.join(resDir, dirEntry.name);
        for (const ext of ['.png', '.webp', '.jpg', '.jpeg']) {
          const candidate = path.join(folder, `${resName}${ext}`);
          if (fs.existsSync(candidate)) return vscode.Uri.file(candidate);
        }
      }
    } catch {
      // Ignore unreadable res directory
    }
    return undefined;
  }

  private updateEditor(editor: vscode.TextEditor): void {
    const doc = editor.document;
    if (doc.languageId !== 'kotlin' && doc.languageId !== 'xml') {
      editor.setDecorations(this.composableDec, []);
      editor.setDecorations(this.previewDec, []);
      editor.setDecorations(this.materialIconDec, []);
      editor.setDecorations(this.drawableFallbackDec, []);
      this.clearDynamicDecorations();
      return;
    }

    const text = doc.getText();
    const composableRanges: vscode.DecorationOptions[] = [];
    const previewRanges: vscode.DecorationOptions[] = [];
    const materialRanges: vscode.DecorationOptions[] = [];
    const drawableFallbackRanges: vscode.DecorationOptions[] = [];
    const colorBuckets = new Map<string, vscode.DecorationOptions[]>();
    const drawableBuckets = new Map<string, { uri: vscode.Uri; ranges: vscode.DecorationOptions[] }>();

    if (doc.languageId === 'kotlin') {
      for (const m of text.matchAll(/@Preview\b/g)) {
        const pos = doc.positionAt(m.index ?? 0);
        previewRanges.push({ range: new vscode.Range(pos, pos), hoverMessage: 'Jetpack Compose @Preview' });
      }
      for (const m of text.matchAll(/@Composable\b/g)) {
        const pos = doc.positionAt(m.index ?? 0);
        composableRanges.push({ range: new vscode.Range(pos, pos), hoverMessage: 'Jetpack Compose @Composable' });
      }
      for (const m of text.matchAll(/\bIcons\.(?:Default|Filled|Outlined|Rounded|Sharp|TwoTone)\.([A-Za-z0-9_]+)/g)) {
        const pos = doc.positionAt(m.index ?? 0);
        materialRanges.push({
          range: new vscode.Range(pos, pos),
          hoverMessage: `Material Icon: ${m[1]}`,
        });
      }
      for (const m of text.matchAll(/Color\(\s*(0x[0-9A-Fa-f]{6,8})\s*\)/g)) {
        const parsed = parseArgbHex(m[1]);
        if (!parsed) continue;
        const hex = colorToCssHex(parsed);
        const pos = doc.positionAt(m.index ?? 0);
        const list = colorBuckets.get(hex) ?? [];
        list.push({ range: new vscode.Range(pos, pos), hoverMessage: `Color ${m[1]} (${hex})` });
        colorBuckets.set(hex, list);
      }
      for (const m of text.matchAll(/\bR\.(?:drawable|mipmap)\.([A-Za-z0-9_]+)/g)) {
        const pos = doc.positionAt(m.index ?? 0);
        const fileUri = this.findDrawableFile(m[1], doc.fileName);
        if (fileUri) {
          const key = fileUri.toString();
          const bucket = drawableBuckets.get(key) ?? { uri: fileUri, ranges: [] };
          bucket.ranges.push({ range: new vscode.Range(pos, pos), hoverMessage: `Drawable: ${m[1]}` });
          drawableBuckets.set(key, bucket);
        } else {
          drawableFallbackRanges.push({ range: new vscode.Range(pos, pos), hoverMessage: `Drawable: ${m[1]}` });
        }
      }
    } else if (doc.languageId === 'xml') {
      for (const m of text.matchAll(/#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})\b/g)) {
        const parsed = parseArgbHex(m[1]);
        if (!parsed) continue;
        const hex = colorToCssHex(parsed);
        const pos = doc.positionAt(m.index ?? 0);
        const list = colorBuckets.get(hex) ?? [];
        list.push({ range: new vscode.Range(pos, pos), hoverMessage: `Color #${m[1]}` });
        colorBuckets.set(hex, list);
      }
      for (const m of text.matchAll(/@(?:drawable|mipmap)\/([A-Za-z0-9_]+)/g)) {
        const pos = doc.positionAt(m.index ?? 0);
        const fileUri = this.findDrawableFile(m[1], doc.fileName);
        if (fileUri) {
          const key = fileUri.toString();
          const bucket = drawableBuckets.get(key) ?? { uri: fileUri, ranges: [] };
          bucket.ranges.push({ range: new vscode.Range(pos, pos), hoverMessage: `Drawable: ${m[1]}` });
          drawableBuckets.set(key, bucket);
        } else {
          drawableFallbackRanges.push({ range: new vscode.Range(pos, pos), hoverMessage: `Drawable: ${m[1]}` });
        }
      }
    }

    editor.setDecorations(this.previewDec, previewRanges);
    editor.setDecorations(this.composableDec, composableRanges);
    editor.setDecorations(this.materialIconDec, materialRanges);
    editor.setDecorations(this.drawableFallbackDec, drawableFallbackRanges);

    this.clearDynamicDecorations();
    for (const [hex, ranges] of colorBuckets) {
      const iconUri = svgDataUri(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="12" rx="3" fill="${hex}" stroke="#ffffff" stroke-width="1.2"/></svg>`
      );
      const dec = vscode.window.createTextEditorDecorationType({
        gutterIconPath: iconUri,
        gutterIconSize: 'contain',
      });
      this.dynamicDecorations.push(dec);
      editor.setDecorations(dec, ranges);
    }

    for (const bucket of drawableBuckets.values()) {
      const dec = vscode.window.createTextEditorDecorationType({
        gutterIconPath: bucket.uri,
        gutterIconSize: 'contain',
      });
      this.dynamicDecorations.push(dec);
      editor.setDecorations(dec, bucket.ranges);
    }
  }
}
