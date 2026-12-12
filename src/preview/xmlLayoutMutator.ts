import * as fs from 'fs';
import * as path from 'path';
import { findResDirForLayout, parseAndroidXmlLayout, PreviewNode } from './xmlLayoutParser';

export interface ShapeDrawableOptions {
  shapeType: 'rectangle' | 'oval';
  fillColor: string;
  cornerRadiusDp: number;
  strokeWidthDp: number;
  strokeColor: string;
}

const CONTAINER_KINDS = new Set([
  'LinearLayout',
  'ConstraintLayout',
  'RelativeLayout',
  'FrameLayout',
  'ScrollView',
  'NestedScrollView',
  'CardView',
  'MaterialCardView',
  'CoordinatorLayout',
]);

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function generateUniqueId(xmlContent: string, base: string): string {
  const existing = new Set<string>();
  for (const m of xmlContent.matchAll(/android:id=["']@\+?id\/([A-Za-z0-9_]+)["']/g)) {
    existing.add(m[1]);
  }
  let idx = 1;
  while (existing.has(`${base}${idx}`)) {
    idx++;
  }
  return `${base}${idx}`;
}

function getIndentAtOffset(xmlContent: string, offset: number): string {
  const lineStart = xmlContent.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  const lineText = xmlContent.slice(lineStart, offset);
  const m = lineText.match(/^[ \t]*/);
  return m ? m[0] : '';
}

function findNodeAndParent(
  node: PreviewNode,
  targetLine: number,
  parent?: PreviewNode
): { node: PreviewNode; parent?: PreviewNode } | undefined {
  if (node.line === targetLine) return { node, parent };
  for (const child of node.children) {
    const found = findNodeAndParent(child, targetLine, node);
    if (found) return found;
  }
  return undefined;
}

function ensureAppNamespace(xmlContent: string): string {
  if (/xmlns:app=/.test(xmlContent)) return xmlContent;
  return xmlContent.replace(
    /(xmlns:android=["'][^"']+["'])/,
    '$1\n    xmlns:app="http://schemas.android.com/apk/res-auto"'
  );
}

function buildWidgetTag(
  widgetType: string,
  xmlContent: string,
  indent: string,
  parentKind: string,
  dropX?: number,
  dropY?: number
): { xml: string; needsAppNs: boolean } {
  const isConstraintParent = parentKind === 'ConstraintLayout';
  let needsAppNs = isConstraintParent;

  const extraConstraintAttrs: string[] = [];
  if (isConstraintParent) {
    const mx = Math.max(0, Math.round(dropX ?? 24));
    const my = Math.max(0, Math.round(dropY ?? 24));
    extraConstraintAttrs.push(
      `android:layout_marginStart="${mx}dp"`,
      `android:layout_marginTop="${my}dp"`,
      `app:layout_constraintStart_toStartOf="parent"`,
      `app:layout_constraintTop_toTopOf="parent"`
    );
  }

  let tagName = widgetType;
  let idBase = widgetType.charAt(0).toLowerCase() + widgetType.slice(1);
  let width = 'wrap_content';
  let height = 'wrap_content';
  const attrs: string[] = [];
  let isContainer = false;

  switch (widgetType) {
    case 'TextView':
      attrs.push('android:text="TextView"', 'android:textSize="16sp"');
      break;
    case 'Button':
      attrs.push('android:text="Button"');
      break;
    case 'EditText':
      width = isConstraintParent ? '220dp' : 'match_parent';
      attrs.push('android:hint="Enter text..."', 'android:inputType="text"');
      break;
    case 'ImageView':
      width = '96dp';
      height = '96dp';
      attrs.push('android:background="#E7E0EC"', 'android:contentDescription="Image"');
      break;
    case 'CheckBox':
      attrs.push('android:text="CheckBox"');
      break;
    case 'Switch':
      attrs.push('android:text="Switch"');
      break;
    case 'ProgressBar':
      break;
    case 'LinearLayout':
      isContainer = true;
      width = isConstraintParent ? '240dp' : 'match_parent';
      height = isConstraintParent ? '160dp' : 'wrap_content';
      attrs.push('android:orientation="vertical"', 'android:padding="12dp"');
      break;
    case 'LinearLayoutH':
      tagName = 'LinearLayout';
      idBase = 'linearLayout';
      isContainer = true;
      width = isConstraintParent ? '260dp' : 'match_parent';
      height = 'wrap_content';
      attrs.push('android:orientation="horizontal"', 'android:padding="8dp"');
      break;
    case 'ConstraintLayout':
      tagName = 'androidx.constraintlayout.widget.ConstraintLayout';
      idBase = 'constraintLayout';
      isContainer = true;
      width = isConstraintParent ? '260dp' : 'match_parent';
      height = '180dp';
      break;
    case 'FrameLayout':
      isContainer = true;
      width = isConstraintParent ? '240dp' : 'match_parent';
      height = '160dp';
      break;
    case 'CardView':
      tagName = 'androidx.cardview.widget.CardView';
      idBase = 'cardView';
      isContainer = true;
      needsAppNs = true;
      width = isConstraintParent ? '260dp' : 'match_parent';
      height = 'wrap_content';
      attrs.push('app:cardCornerRadius="12dp"', 'app:cardElevation="2dp"', 'android:padding="12dp"');
      break;
    case 'ScrollView':
      isContainer = true;
      width = 'match_parent';
      height = '200dp';
      break;
    case 'RecyclerView':
      tagName = 'androidx.recyclerview.widget.RecyclerView';
      idBase = 'recyclerView';
      width = 'match_parent';
      height = '200dp';
      break;
    default:
      attrs.push(`android:text="${escapeXmlAttr(widgetType)}"`);
      break;
  }

  const id = generateUniqueId(xmlContent, idBase);
  const allAttrs = [
    `android:id="@+id/${id}"`,
    `android:layout_width="${width}"`,
    `android:layout_height="${height}"`,
    ...attrs,
    ...extraConstraintAttrs,
  ];

  const attrLines = allAttrs.map((a) => `${indent}    ${a}`).join('\n');
  const xml = isContainer
    ? `${indent}<${tagName}\n${attrLines}>\n\n${indent}</${tagName}>`
    : `${indent}<${tagName}\n${attrLines} />`;

  return { xml, needsAppNs };
}

export function insertWidgetInXml(
  xmlContent: string,
  targetLine: number | undefined,
  widgetType: string,
  dropX?: number,
  dropY?: number
): string {
  const root = parseAndroidXmlLayout(xmlContent);
  if (!root) return xmlContent;

  let container = root;
  if (targetLine !== undefined) {
    const found = findNodeAndParent(root, targetLine);
    if (found) {
      if (CONTAINER_KINDS.has(found.node.kind)) {
        container = found.node;
      } else if (found.parent) {
        container = found.parent;
      }
    }
  }

  if (container.startOffset === undefined || container.openTagEndOffset === undefined || container.endOffset === undefined) {
    return xmlContent;
  }

  const parentIndent = getIndentAtOffset(xmlContent, container.startOffset);
  const childIndent = `${parentIndent}    `;
  const { xml: widgetXml, needsAppNs } = buildWidgetTag(
    widgetType,
    xmlContent,
    childIndent,
    container.kind,
    dropX,
    dropY
  );

  const openTag = xmlContent.slice(container.startOffset, container.openTagEndOffset);
  let nextXml: string;

  if (openTag.trimEnd().endsWith('/>')) {
    const expandedOpen = openTag.replace(/\s*\/>$/, '>');
    const closingTag = `</${container.rawTag ?? container.kind}>`;
    nextXml =
      xmlContent.slice(0, container.startOffset) +
      expandedOpen +
      '\n' +
      widgetXml +
      '\n' +
      parentIndent +
      closingTag +
      xmlContent.slice(container.endOffset);
  } else {
    const closingStart = xmlContent.lastIndexOf('</', container.endOffset);
    if (closingStart < container.openTagEndOffset) return xmlContent;
    const beforeClose = xmlContent.slice(0, closingStart);
    const needsLeadingNl = !beforeClose.endsWith('\n');
    const insertStr = `${needsLeadingNl ? '\n' : ''}${widgetXml}\n${parentIndent}`;
    const trimmedBefore = beforeClose.replace(/[ \t]+$/, '');
    nextXml = trimmedBefore + insertStr + xmlContent.slice(closingStart);
  }

  return needsAppNs ? ensureAppNamespace(nextXml) : nextXml;
}

export function updateXmlNodeAttributes(
  xmlContent: string,
  nodeLine: number,
  updates: Record<string, string>
): string {
  const root = parseAndroidXmlLayout(xmlContent);
  if (!root) return xmlContent;
  const found = findNodeAndParent(root, nodeLine);
  if (!found || found.node.startOffset === undefined || found.node.openTagEndOffset === undefined) {
    return xmlContent;
  }

  let openTag = xmlContent.slice(found.node.startOffset, found.node.openTagEndOffset);
  const baseIndent = getIndentAtOffset(xmlContent, found.node.startOffset);
  let needsAppNs = false;

  for (const [attrName, rawValue] of Object.entries(updates)) {
    const value = rawValue;
    const attrPattern = new RegExp(`([ \\t\\r\\n]*)${escapeRegex(attrName)}\\s*=\\s*(?:"[^"]*"|'[^']*')`);
    if (value === '') {
      openTag = openTag.replace(attrPattern, '');
      continue;
    }

    if (attrName.startsWith('app:')) needsAppNs = true;
    const escapedVal = escapeXmlAttr(value);

    if (attrPattern.test(openTag)) {
      openTag = openTag.replace(attrPattern, `$1${attrName}="${escapedVal}"`);
    } else {
      const closingMatch = openTag.match(/\s*(\/?>)$/);
      if (closingMatch && closingMatch.index !== undefined) {
        const bracket = closingMatch[1];
        openTag =
          openTag.slice(0, closingMatch.index) +
          `\n${baseIndent}    ${attrName}="${escapedVal}"` +
          (bracket === '/>' ? ' />' : '>');
      }
    }
  }

  let nextXml =
    xmlContent.slice(0, found.node.startOffset) +
    openTag +
    xmlContent.slice(found.node.openTagEndOffset);

  if (needsAppNs) {
    nextXml = ensureAppNamespace(nextXml);
  }
  return nextXml;
}

export function deleteXmlNode(xmlContent: string, nodeLine: number): string {
  const root = parseAndroidXmlLayout(xmlContent);
  if (!root || root.line === nodeLine) return xmlContent;
  const found = findNodeAndParent(root, nodeLine);
  if (!found || found.node.startOffset === undefined || found.node.endOffset === undefined) {
    return xmlContent;
  }

  let start = found.node.startOffset;
  let end = found.node.endOffset;
  while (start > 0 && (xmlContent[start - 1] === ' ' || xmlContent[start - 1] === '\t')) {
    start--;
  }
  if (xmlContent[end] === '\r') end++;
  if (xmlContent[end] === '\n') end++;

  return xmlContent.slice(0, start) + xmlContent.slice(end);
}

export function duplicateXmlNode(xmlContent: string, nodeLine: number): string {
  const root = parseAndroidXmlLayout(xmlContent);
  if (!root || root.line === nodeLine) return xmlContent;
  const found = findNodeAndParent(root, nodeLine);
  if (!found || found.node.startOffset === undefined || found.node.endOffset === undefined) {
    return xmlContent;
  }

  const indent = getIndentAtOffset(xmlContent, found.node.startOffset);
  let snippet = xmlContent.slice(found.node.startOffset, found.node.endOffset);
  const idMatch = snippet.match(/android:id=["']@\+?id\/([A-Za-z0-9_]+)["']/);
  if (idMatch) {
    const newId = generateUniqueId(xmlContent, idMatch[1].replace(/\d+$/, '') || 'view');
    snippet = snippet.replace(
      /android:id=["']@\+?id\/[A-Za-z0-9_]+["']/,
      `android:id="@+id/${newId}"`
    );
  }

  return (
    xmlContent.slice(0, found.node.endOffset) +
    `\n${indent}${snippet}` +
    xmlContent.slice(found.node.endOffset)
  );
}

export function moveXmlNode(
  xmlContent: string,
  nodeLine: number,
  direction: 'up' | 'down'
): string {
  const root = parseAndroidXmlLayout(xmlContent);
  if (!root) return xmlContent;
  const found = findNodeAndParent(root, nodeLine);
  if (!found || !found.parent) return xmlContent;

  const siblings = found.parent.children;
  const idx = siblings.findIndex((c) => c.line === nodeLine);
  if (idx < 0) return xmlContent;

  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= siblings.length) return xmlContent;

  const a = siblings[Math.min(idx, swapIdx)];
  const b = siblings[Math.max(idx, swapIdx)];
  if (
    a.startOffset === undefined ||
    a.endOffset === undefined ||
    b.startOffset === undefined ||
    b.endOffset === undefined
  ) {
    return xmlContent;
  }

  const sliceA = xmlContent.slice(a.startOffset, a.endOffset);
  const between = xmlContent.slice(a.endOffset, b.startOffset);
  const sliceB = xmlContent.slice(b.startOffset, b.endOffset);

  return (
    xmlContent.slice(0, a.startOffset) +
    sliceB +
    between +
    sliceA +
    xmlContent.slice(b.endOffset)
  );
}

export function writeShapeDrawableXml(
  layoutFilePath: string,
  drawableName: string,
  opts: ShapeDrawableOptions
): string {
  const resDir =
    findResDirForLayout(layoutFilePath) ?? path.dirname(path.dirname(layoutFilePath));
  const drawableDir = path.join(resDir, 'drawable');
  fs.mkdirSync(drawableDir, { recursive: true });

  const safeName = drawableName.replace(/[^a-z0-9_]/gi, '_').toLowerCase() || 'bg_custom_shape';
  const filePath = path.join(drawableDir, `${safeName}.xml`);

  const lines: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<shape xmlns:android="http://schemas.android.com/apk/res/android"`,
    `    android:shape="${opts.shapeType}">`,
    `    <solid android:color="${opts.fillColor || '#6750A4'}" />`,
  ];

  if (opts.shapeType === 'rectangle' && opts.cornerRadiusDp > 0) {
    lines.push(`    <corners android:radius="${Math.round(opts.cornerRadiusDp)}dp" />`);
  }
  if (opts.strokeWidthDp > 0 && opts.strokeColor) {
    lines.push(
      `    <stroke android:width="${Math.round(opts.strokeWidthDp)}dp" android:color="${opts.strokeColor}" />`
    );
  }
  lines.push('</shape>', '');

  fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
  return `@drawable/${safeName}`;
}
