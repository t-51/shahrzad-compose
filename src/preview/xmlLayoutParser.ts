import * as fs from 'fs';
import * as path from 'path';

export interface PreviewNode {
  kind: string;
  line: number;
  text?: string;
  hint?: string;
  attrs: Record<string, string>;
  children: PreviewNode[];
}

export interface AndroidResourcesMap {
  strings: Record<string, string>;
  colors: Record<string, string>;
  dimens: Record<string, string>;
}

export function loadAndroidResources(resDir?: string): AndroidResourcesMap {
  const map: AndroidResourcesMap = { strings: {}, colors: {}, dimens: {} };
  if (!resDir || !fs.existsSync(resDir)) return map;

  const valuesDir = path.join(resDir, 'values');
  if (!fs.existsSync(valuesDir)) return map;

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
    const resolved = resolveResourceRef(m[2] ?? m[3] ?? '', res);
    attrs[shortKey] = resolved;
  }
  return attrs;
}

export function parseAndroidXmlLayout(
  xmlContent: string,
  resources: AndroidResourcesMap = { strings: {}, colors: {}, dimens: {} }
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
      if (stack.length > 0) stack.pop();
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

