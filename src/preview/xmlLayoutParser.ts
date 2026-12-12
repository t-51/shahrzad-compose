import * as fs from 'fs';
import * as path from 'path';

export interface PreviewNode {
  kind: string;
  line: number;
  text?: string;
  hint?: string;
  attrs: Record<string, string>;
  children: PreviewNode[];
  rawTag?: string;
  startOffset?: number;
  openTagEndOffset?: number;
  endOffset?: number;
}

export interface DrawableShapeStyle {
  background?: string;
  borderRadius?: string;
  borderWidth?: string;
  borderColor?: string;
}

export interface AndroidResourcesMap {
  strings: Record<string, string>;
  colors: Record<string, string>;
  dimens: Record<string, string>;
  drawables: Record<string, DrawableShapeStyle>;
}

export function loadAndroidResources(resDir?: string): AndroidResourcesMap {
  const map: AndroidResourcesMap = { strings: {}, colors: {}, dimens: {}, drawables: {} };
  if (!resDir || !fs.existsSync(resDir)) return map;

  const valuesDir = path.join(resDir, 'values');
  if (fs.existsSync(valuesDir)) {
    try {
      for (const file of fs.readdirSync(valuesDir)) {
        if (!file.endsWith('.xml')) continue;
        const xml = fs.readFileSync(path.join(valuesDir, file), 'utf8');

        for (const m of xml.matchAll(/<string\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/string>/g)) {
          map.strings[m[1]] = m[2].trim();
        }
        for (const m of xml.matchAll(/<color\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/color>/g)) {
          map.colors[m[1]] = m[2].trim();
        }
        for (const m of xml.matchAll(/<dimen\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/dimen>/g)) {
          map.dimens[m[1]] = m[2].trim();
        }
      }
    } catch {
      // Ignore read errors
    }
  }

  const drawableDir = path.join(resDir, 'drawable');
  if (fs.existsSync(drawableDir)) {
    try {
      for (const file of fs.readdirSync(drawableDir)) {
        if (!file.endsWith('.xml')) continue;
        const name = file.slice(0, -4);
        const xml = fs.readFileSync(path.join(drawableDir, file), 'utf8');
        if (!/<shape\b/.test(xml)) continue;

        const style: DrawableShapeStyle = {};
        const shapeType = xml.match(/android:shape=["']([^"']+)["']/)?.[1];
        if (shapeType === 'oval') {
          style.borderRadius = '9999px';
        }
        const solidColor = xml.match(/<solid[^>]*android:color=["']([^"']+)["']/)?.[1];
        if (solidColor) {
          style.background = resolveResourceRef(solidColor, map);
        }
        const cornerRadius = xml.match(/<corners[^>]*android:radius=["']([^"']+)["']/)?.[1];
        if (cornerRadius && shapeType !== 'oval') {
          style.borderRadius = cornerRadius.replace(/dp|sp/g, 'px');
        }
        const strokeWidth = xml.match(/<stroke[^>]*android:width=["']([^"']+)["']/)?.[1];
        const strokeColor = xml.match(/<stroke[^>]*android:color=["']([^"']+)["']/)?.[1];
        if (strokeWidth) {
          style.borderWidth = strokeWidth.replace(/dp|sp/g, 'px');
        }
        if (strokeColor) {
          style.borderColor = resolveResourceRef(strokeColor, map);
        }
        map.drawables[name] = style;
      }
    } catch {
      // Ignore read errors
    }
  }

  return map;
}

export function resolveResourceRef(value: string, res: AndroidResourcesMap): string {
  if (value.startsWith('@string/')) {
    return res.strings[value.slice('@string/'.length)] ?? value;
  }
  if (value.startsWith('@color/')) {
    return res.colors[value.slice('@color/'.length)] ?? value;
  }
  if (value.startsWith('@dimen/')) {
    return res.dimens[value.slice('@dimen/'.length)] ?? value;
  }
  return value;
}

export function findResDirForLayout(layoutFilePath: string): string | undefined {
  let current = path.dirname(layoutFilePath);
  for (let i = 0; i < 4; i++) {
    if (path.basename(current) === 'res') return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

function lineNumberAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i++) {
    if (source[i] === '\n') line++;
  }
  return line;
}

function parseXmlAttributes(rawAttrs: string, res: AndroidResourcesMap): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRegex.exec(rawAttrs)) !== null) {
    const fullKey = m[1];
    const shortKey = fullKey.includes(':') ? fullKey.split(':')[1] : fullKey;
    const rawVal = m[2] ?? m[3] ?? '';
    const resolved = resolveResourceRef(rawVal, res);
    attrs[shortKey] = resolved;
  }

  if (attrs.background?.startsWith('@drawable/')) {
    const drawableName = attrs.background.slice('@drawable/'.length);
    const drawable = res.drawables[drawableName];
    if (drawable) {
      attrs.backgroundDrawable = attrs.background;
      if (drawable.background) attrs.background = drawable.background;
      if (drawable.borderRadius) attrs.borderRadius = drawable.borderRadius;
      if (drawable.borderWidth) attrs.borderWidth = drawable.borderWidth;
      if (drawable.borderColor) attrs.borderColor = drawable.borderColor;
    }
  }

  if (attrs.textStyle) {
    if (attrs.textStyle.includes('bold')) attrs.fontWeight = '700';
    if (attrs.textStyle.includes('italic')) attrs.fontStyle = 'italic';
  }
  if (attrs.cardCornerRadius && !attrs.borderRadius) {
    attrs.borderRadius = attrs.cardCornerRadius.replace(/dp|sp/g, 'px');
  }
  if (attrs.cardBackgroundColor && !attrs.background) {
    attrs.background = attrs.cardBackgroundColor;
  }
  if (attrs.layout_margin && !attrs.margin) attrs.margin = attrs.layout_margin;
  if (attrs.layout_marginStart && !attrs.marginLeft) attrs.marginLeft = attrs.layout_marginStart;
  if (attrs.layout_marginLeft && !attrs.marginLeft) attrs.marginLeft = attrs.layout_marginLeft;
  if (attrs.layout_marginTop && !attrs.marginTop) attrs.marginTop = attrs.layout_marginTop;
  if (attrs.layout_marginEnd && !attrs.marginRight) attrs.marginRight = attrs.layout_marginEnd;
  if (attrs.layout_marginRight && !attrs.marginRight) attrs.marginRight = attrs.layout_marginRight;
  if (attrs.layout_marginBottom && !attrs.marginBottom) attrs.marginBottom = attrs.layout_marginBottom;

  return attrs;
}

export function parseAndroidXmlLayout(
  xmlContent: string,
  resources: AndroidResourcesMap = { strings: {}, colors: {}, dimens: {}, drawables: {} }
): PreviewNode | undefined {
  const stack: PreviewNode[] = [];
  let root: PreviewNode | undefined;

  const tagRegex = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z0-9_.$:-]+)([\s\S]*?)(\/?)>/g;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(xmlContent)) !== null) {
    const isClosing = match[1] === '/';
    const rawTag = match[2];
    if (!rawTag) continue;
    const isSelfClosing = match[4] === '/';

    if (isClosing) {
      const closed = stack.pop();
      if (closed) {
        closed.endOffset = match.index + match[0].length;
      }
      continue;
    }

    const shortKind = rawTag.includes('.') ? rawTag.split('.').pop()! : rawTag;
    const attrs = parseXmlAttributes(match[3] ?? '', resources);
    const node: PreviewNode = {
      kind: shortKind,
      line: lineNumberAt(xmlContent, match.index),
      text: attrs.text,
      hint: attrs.hint,
      attrs,
      children: [],
      rawTag,
      startOffset: match.index,
      openTagEndOffset: match.index + match[0].length,
      endOffset: isSelfClosing ? match.index + match[0].length : undefined,
    };

    if (stack.length === 0) {
      root = node;
    } else {
      stack[stack.length - 1].children.push(node);
    }

    if (!isSelfClosing) {
      stack.push(node);
    }
  }

  return root;
}

