import { PreviewNode } from './xmlLayoutParser';

export interface ComposePreviewDefinition {
  functionName: string;
  previewName: string;
  showBackground: boolean;
  showSystemUi: boolean;
  widthDp?: number;
  heightDp?: number;
  backgroundColor?: string;
  line: number;
  root?: PreviewNode;
}

interface ComposableParam {
  name: string;
  defaultValue?: string;
}

interface ComposableFn {
  name: string;
  params: ComposableParam[];
  body: string;
  bodyStartIndex: number;
  annotationsText: string;
  declarationIndex: number;
  source: string;
}

function lineNumberAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i++) {
    if (source[i] === '\n') line++;
  }
  return line;
}

function readBalanced(
  source: string,
  startIdx: number,
  openCh: string,
  closeCh: string
): { content: string; endIdx: number } {
  let depth = 0;
  let i = startIdx;
  let inString = false;
  let escaped = false;
  while (i < source.length) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      i++;
      continue;
    }
    if (ch === '"') {
      inString = true;
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      const nl = source.indexOf('\n', i);
      i = nl === -1 ? source.length : nl + 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const endC = source.indexOf('*/', i + 2);
      i = endC === -1 ? source.length : endC + 2;
      continue;
    }
    if (ch === openCh) {
      depth++;
    } else if (ch === closeCh) {
      depth--;
      if (depth === 0) {
        return { content: source.slice(startIdx + 1, i), endIdx: i };
      }
    }
    i++;
  }
  return { content: source.slice(startIdx + 1), endIdx: source.length - 1 };
}

function splitTopLevelArgs(argsStr: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < argsStr.length; i++) {
    const ch = argsStr[i];
    if (inString) {
      cur += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cur += ch;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === ',' && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function parseComposableParams(paramsStr: string): ComposableParam[] {
  const result: ComposableParam[] = [];
  for (const p of splitTopLevelArgs(paramsStr)) {
    const nameMatch = p.match(/^\s*(?:vararg\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*:/);
    if (!nameMatch) continue;
    const eqIdx = p.indexOf('=');
    let defaultValue: string | undefined;
    if (eqIdx !== -1) {
      const rawDef = p.slice(eqIdx + 1).trim();
      const strM = rawDef.match(/^"([^"]*)"$/);
      if (strM) defaultValue = strM[1];
    }
    result.push({ name: nameMatch[1], defaultValue });
  }
  return result;
}

function buildParamEnv(
  params: ComposableParam[],
  callArgsStr: string,
  outerEnv: Record<string, string>
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const p of params) {
    if (p.defaultValue !== undefined) env[p.name] = p.defaultValue;
  }

  const args = splitTopLevelArgs(callArgsStr);
  let posIdx = 0;
  for (const arg of args) {
    const namedMatch = arg.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([\s\S]+)$/);
    let paramName: string | undefined;
    let rawVal: string;
    if (namedMatch) {
      paramName = namedMatch[1];
      rawVal = namedMatch[2].trim();
    } else {
      paramName = params[posIdx]?.name;
      rawVal = arg.trim();
      posIdx++;
    }
    if (!paramName) continue;
    const strM = rawVal.match(/^"([^"]*)"$/);
    if (strM) {
      env[paramName] = resolveTemplate(strM[1], outerEnv);
    } else if (outerEnv[rawVal] !== undefined) {
      env[paramName] = outerEnv[rawVal];
    }
  }
  return env;
}

function resolveTemplate(text: string, env: Record<string, string>): string {
  return text
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (full, name) => env[name] ?? full)
    .replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (full, name) => env[name] ?? full);
}

function extractBalancedNamedLambda(argsStr: string, propName: string): string | undefined {
  const re = new RegExp(`\\b${propName}\\s*=\\s*\\{`);
  const m = re.exec(argsStr);
  if (!m) return undefined;
  const braceIdx = m.index + m[0].length - 1;
  return readBalanced(argsStr, braceIdx, '{', '}').content;
}

function extractComposables(source: string): Map<string, ComposableFn> {
  const map = new Map<string, ComposableFn>();
  const funRegex = /\bfun\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = funRegex.exec(source)) !== null) {
    const lookbackStart = Math.max(0, m.index - 450);
    const prefix = source.slice(lookbackStart, m.index);
    // Cut prefix at previous closing brace or semicolon/package/import so unrelated annotations don't bleed in
    const boundaryIdx = Math.max(prefix.lastIndexOf('}'), prefix.lastIndexOf(';'));
    const annBlock = boundaryIdx >= 0 ? prefix.slice(boundaryIdx + 1) : prefix;
    if (!/@Composable\b/.test(annBlock)) continue;

    const name = m[1];
    const paramsOpen = m.index + m[0].length - 1;
    const params = readBalanced(source, paramsOpen, '(', ')');
    // Find '{' after optional return type; skip if expression body '='
    let afterParams = params.endIdx + 1;
    while (afterParams < source.length && /\s/.test(source[afterParams])) afterParams++;
    if (source[afterParams] === ':') {
      const bracePos = source.indexOf('{', afterParams);
      const eqPos = source.indexOf('=', afterParams);
      if (eqPos !== -1 && (bracePos === -1 || eqPos < bracePos)) continue;
    }
    const braceIdx = source.indexOf('{', params.endIdx);
    if (braceIdx === -1) continue;
    const bodyRes = readBalanced(source, braceIdx, '{', '}');
    const previewOffset = annBlock.search(/@Preview/);
    const declarationIndex =
      previewOffset >= 0
        ? lookbackStart + (boundaryIdx >= 0 ? boundaryIdx + 1 : 0) + previewOffset
        : m.index;

    map.set(name, {
      name,
      params: parseComposableParams(params.content),
      body: bodyRes.content,
      bodyStartIndex: braceIdx + 1,
      annotationsText: annBlock,
      declarationIndex,
      source,
    });
  }
  return map;
}

const NAMED_COMPOSE_COLORS: Record<string, string> = {
  Black: '#000000',
  DarkGray: '#444444',
  Gray: '#888888',
  LightGray: '#CCCCCC',
  White: '#FFFFFF',
  Red: '#F44336',
  Green: '#4CAF50',
  Blue: '#2196F3',
  Yellow: '#FFEB3B',
  Cyan: '#00BCD4',
  Magenta: '#E91E63',
  Transparent: 'transparent',
};

const MATERIAL_COLOR_SCHEME_LIGHT: Record<string, string> = {
  primary: '#6750A4',
  onPrimary: '#FFFFFF',
  primaryContainer: '#EADDFF',
  onPrimaryContainer: '#21005D',
  secondary: '#625B71',
  onSecondary: '#FFFFFF',
  secondaryContainer: '#E8DEF8',
  tertiary: '#7D5260',
  background: '#FEF7FF',
  onBackground: '#1D1B20',
  surface: '#FEF7FF',
  onSurface: '#1D1B20',
  surfaceVariant: '#E7E0EC',
  onSurfaceVariant: '#49454F',
  error: '#B3261E',
  onError: '#FFFFFF',
  outline: '#79747E',
};

function extractColorVariables(sources: string[]): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const src of sources) {
    for (const m of src.matchAll(/\b(?:val|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*Color\s*)?=\s*(Color\([^)]*\)|Color\.[A-Za-z]+)/g)) {
      const resolved = resolveComposeColorExpr(m[2], vars);
      if (resolved) vars[m[1]] = resolved;
    }
  }
  return vars;
}

function resolveComposeColorExpr(expr: string, colorVars: Record<string, string> = {}): string | undefined {
  const hexM = expr.match(/Color\(\s*0x([0-9A-Fa-f]{6,8})\s*\)/);
  if (hexM) {
    const hex = hexM[1];
    if (hex.length === 8) {
      const a = parseInt(hex.slice(0, 2), 16) / 255;
      const r = parseInt(hex.slice(2, 4), 16);
      const g = parseInt(hex.slice(4, 6), 16);
      const b = parseInt(hex.slice(6, 8), 16);
      return a >= 0.99 ? `#${hex.slice(2)}` : `rgba(${r},${g},${b},${a.toFixed(2)})`;
    }
    return `#${hex}`;
  }

  const namedM = expr.match(/\bColor\.([A-Za-z]+)\b/);
  if (namedM && NAMED_COMPOSE_COLORS[namedM[1]]) {
    return NAMED_COMPOSE_COLORS[namedM[1]];
  }

  const schemeM = expr.match(/\bMaterialTheme\.colorScheme\.([A-Za-z]+)\b/);
  if (schemeM && MATERIAL_COLOR_SCHEME_LIGHT[schemeM[1]]) {
    return MATERIAL_COLOR_SCHEME_LIGHT[schemeM[1]];
  }

  const rgbIntM = expr.match(/Color\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*(\d+))?\s*\)/);
  if (rgbIntM) {
    const r = Number(rgbIntM[1]);
    const g = Number(rgbIntM[2]);
    const b = Number(rgbIntM[3]);
    const a = rgbIntM[4] !== undefined ? Number(rgbIntM[4]) / 255 : 1;
    return `rgba(${r},${g},${b},${a.toFixed(2)})`;
  }

  const identM = expr.trim().match(/^(?:[a-z]+\s*=\s*)?([A-Za-z_][A-Za-z0-9_]*)$/);
  if (identM && colorVars[identM[1]]) {
    return colorVars[identM[1]];
  }

  return undefined;
}

function parseModifierAttrs(
  argsStr: string,
  callee = '',
  colorVars: Record<string, string> = {}
): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (/fillMaxSize/.test(argsStr)) {
    attrs.layout_width = 'match_parent';
    attrs.layout_height = 'match_parent';
  }
  if (/fillMaxWidth/.test(argsStr)) {
    attrs.layout_width = 'match_parent';
  }
  if (/fillMaxHeight/.test(argsStr)) {
    attrs.layout_height = 'match_parent';
  }
  const padAll = argsStr.match(/\.padding\(\s*(\d+(?:\.\d+)?)\.dp\s*\)/);
  if (padAll) attrs.padding = `${padAll[1]}dp`;

  const cpAll = argsStr.match(/\bcontentPadding\s*=\s*PaddingValues\(\s*(\d+(?:\.\d+)?)\.dp\s*\)/);
  if (cpAll) attrs.padding = `${cpAll[1]}dp`;
  const cpH = argsStr.match(/\bcontentPadding\s*=\s*PaddingValues\([^)]*horizontal\s*=\s*(\d+(?:\.\d+)?)\.dp/);
  if (cpH) attrs.paddingHorizontal = `${cpH[1]}dp`;
  const cpV = argsStr.match(/\bcontentPadding\s*=\s*PaddingValues\([^)]*vertical\s*=\s*(\d+(?:\.\d+)?)\.dp/);
  if (cpV) attrs.paddingVertical = `${cpV[1]}dp`;

  const padH = argsStr.match(/\.padding\([^)]*horizontal\s*=\s*(\d+(?:\.\d+)?)\.dp/);
  if (padH) attrs.paddingHorizontal = `${padH[1]}dp`;

  const padV = argsStr.match(/\.padding\([^)]*vertical\s*=\s*(\d+(?:\.\d+)?)\.dp/);
  if (padV) attrs.paddingVertical = `${padV[1]}dp`;

  const padStart = argsStr.match(/\.padding\([^)]*(?:start|left)\s*=\s*(\d+(?:\.\d+)?)\.dp/);
  if (padStart) attrs.paddingLeft = `${padStart[1]}dp`;
  const padEnd = argsStr.match(/\.padding\([^)]*(?:end|right)\s*=\s*(\d+(?:\.\d+)?)\.dp/);
  if (padEnd) attrs.paddingRight = `${padEnd[1]}dp`;
  const padTop = argsStr.match(/\.padding\([^)]*top\s*=\s*(\d+(?:\.\d+)?)\.dp/);
  if (padTop) attrs.paddingTop = `${padTop[1]}dp`;
  const padBottom = argsStr.match(/\.padding\([^)]*bottom\s*=\s*(\d+(?:\.\d+)?)\.dp/);
  if (padBottom) attrs.paddingBottom = `${padBottom[1]}dp`;

  const fillWFrac = argsStr.match(/fillMaxWidth\(\s*([0-9.]+)f?\s*\)/);
  if (fillWFrac) attrs.widthPercent = `${Math.round(Number(fillWFrac[1]) * 100)}%`;

  const fillHFrac = argsStr.match(/fillMaxHeight\(\s*([0-9.]+)f?\s*\)/);
  if (fillHFrac) attrs.heightPercent = `${Math.round(Number(fillHFrac[1]) * 100)}%`;

  const sizeTwoMatch = argsStr.match(/\.size\(\s*(?:width\s*=\s*)?(\d+(?:\.\d+)?)\.dp\s*,\s*(?:height\s*=\s*)?(\d+(?:\.\d+)?)\.dp\s*\)/);
  if (sizeTwoMatch) {
    attrs.layout_width = `${sizeTwoMatch[1]}dp`;
    attrs.layout_height = `${sizeTwoMatch[2]}dp`;
  } else {
    const sizeMatch = argsStr.match(/\.size\(\s*(\d+(?:\.\d+)?)\.dp\s*\)/);
    if (sizeMatch) {
      attrs.layout_width = `${sizeMatch[1]}dp`;
      attrs.layout_height = `${sizeMatch[1]}dp`;
    }
  }
  const heightMatch = argsStr.match(/\.height\(\s*(\d+(?:\.\d+)?)\.dp\s*\)/);
  if (heightMatch) attrs.layout_height = `${heightMatch[1]}dp`;

  const widthMatch = argsStr.match(/\.width\(\s*(\d+(?:\.\d+)?)\.dp\s*\)/);
  if (widthMatch) attrs.layout_width = `${widthMatch[1]}dp`;

  const weightMatch = argsStr.match(/\.weight\(\s*([0-9.]+)f?/);
  if (weightMatch) attrs.flexWeight = weightMatch[1];

  const offsetMatch = argsStr.match(/\.offset\(\s*(?:x\s*=\s*)?(-?\d+(?:\.\d+)?)\.dp(?:\s*,\s*(?:y\s*=\s*)?(-?\d+(?:\.\d+)?)\.dp)?/);
  if (offsetMatch) {
    attrs.offsetX = `${offsetMatch[1]}px`;
    if (offsetMatch[2]) attrs.offsetY = `${offsetMatch[2]}px`;
  }

  // Arrangement & Alignment
  const vArr = argsStr.match(/verticalArrangement\s*=\s*Arrangement\.([A-Za-z]+)/);
  if (vArr) {
    if (vArr[1] === 'Center') attrs.justifyContent = 'center';
    else if (vArr[1] === 'Bottom') attrs.justifyContent = 'flex-end';
    else if (vArr[1] === 'Top') attrs.justifyContent = 'flex-start';
    else if (vArr[1] === 'SpaceBetween') attrs.justifyContent = 'space-between';
    else if (vArr[1] === 'SpaceAround') attrs.justifyContent = 'space-around';
    else if (vArr[1] === 'SpaceEvenly') attrs.justifyContent = 'space-evenly';
  }
  const hArr = argsStr.match(/horizontalArrangement\s*=\s*Arrangement\.([A-Za-z]+)/);
  if (hArr) {
    if (hArr[1] === 'Center') attrs.justifyContent = 'center';
    else if (hArr[1] === 'End') attrs.justifyContent = 'flex-end';
    else if (hArr[1] === 'Start') attrs.justifyContent = 'flex-start';
    else if (hArr[1] === 'SpaceBetween') attrs.justifyContent = 'space-between';
    else if (hArr[1] === 'SpaceAround') attrs.justifyContent = 'space-around';
    else if (hArr[1] === 'SpaceEvenly') attrs.justifyContent = 'space-evenly';
  }
  const spacedBy = argsStr.match(/Arrangement\.spacedBy\(\s*(\d+(?:\.\d+)?)\.dp(?:\s*,\s*Alignment\.([A-Za-z]+))?/);
  if (spacedBy) {
    attrs.gap = `${spacedBy[1]}px`;
    if (spacedBy[2]) {
      if (spacedBy[2].includes('Center')) attrs.justifyContent = 'center';
      else if (spacedBy[2] === 'Bottom' || spacedBy[2] === 'End') attrs.justifyContent = 'flex-end';
      else if (spacedBy[2] === 'Top' || spacedBy[2] === 'Start') attrs.justifyContent = 'flex-start';
    }
  }

  const hAlign = argsStr.match(/horizontalAlignment\s*=\s*Alignment\.([A-Za-z]+)/);
  if (hAlign) {
    if (hAlign[1] === 'CenterHorizontally') attrs.alignItems = 'center';
    else if (hAlign[1] === 'End') attrs.alignItems = 'flex-end';
    else if (hAlign[1] === 'Start') attrs.alignItems = 'flex-start';
  }
  const vAlign = argsStr.match(/verticalAlignment\s*=\s*Alignment\.([A-Za-z]+)/);
  if (vAlign) {
    if (vAlign[1] === 'CenterVertically') attrs.alignItems = 'center';
    else if (vAlign[1] === 'Bottom') attrs.alignItems = 'flex-end';
    else if (vAlign[1] === 'Top') attrs.alignItems = 'flex-start';
  }
  const boxAlign = argsStr.match(/contentAlignment\s*=\s*Alignment\.([A-Za-z]+)/);
  if (boxAlign) {
    if (boxAlign[1] === 'Center') {
      attrs.justifyContent = 'center';
      attrs.alignItems = 'center';
    } else if (boxAlign[1] === 'TopCenter') {
      attrs.justifyContent = 'flex-start';
      attrs.alignItems = 'center';
    } else if (boxAlign[1] === 'TopEnd') {
      attrs.justifyContent = 'flex-start';
      attrs.alignItems = 'flex-end';
    } else if (boxAlign[1] === 'CenterStart') {
      attrs.justifyContent = 'center';
      attrs.alignItems = 'flex-start';
    } else if (boxAlign[1] === 'CenterEnd') {
      attrs.justifyContent = 'center';
      attrs.alignItems = 'flex-end';
    } else if (boxAlign[1] === 'BottomStart') {
      attrs.justifyContent = 'flex-end';
      attrs.alignItems = 'flex-start';
    } else if (boxAlign[1] === 'BottomCenter') {
      attrs.justifyContent = 'flex-end';
      attrs.alignItems = 'center';
    } else if (boxAlign[1] === 'BottomEnd') {
      attrs.justifyContent = 'flex-end';
      attrs.alignItems = 'flex-end';
    }
  }
  const modAlign = argsStr.match(/\.align\(\s*Alignment\.([A-Za-z]+)\s*\)/);
  if (modAlign) {
    if (modAlign[1].includes('Center')) attrs.alignSelf = 'center';
    else if (modAlign[1].includes('End')) attrs.alignSelf = 'flex-end';
    else if (modAlign[1].includes('Start')) attrs.alignSelf = 'flex-start';
  }

  // Default styling per Material 3 button variant (applied before explicit overrides)
  if (callee === 'OutlinedButton') {
    attrs.background = 'transparent';
    attrs.textColor = '#6750A4';
    attrs.borderWidth = '1px';
    attrs.borderColor = '#79747E';
  } else if (callee === 'TextButton') {
    attrs.background = 'transparent';
    attrs.textColor = '#6750A4';
  } else if (callee === 'ElevatedButton') {
    attrs.background = '#F7F2FA';
    attrs.textColor = '#6750A4';
    attrs.elevation = '4px';
  } else if (callee === 'FilledTonalButton') {
    attrs.background = '#E8DEF8';
    attrs.textColor = '#1D192B';
  }

  const bgDotMatch = argsStr.match(/\.background\(\s*(Color\([^)]*\)|[^,)]+)/);
  if (bgDotMatch) {
    const c = resolveComposeColorExpr(bgDotMatch[1], colorVars);
    if (c) attrs.background = c;
  }

  const containerColorMatch = argsStr.match(/\bcontainerColor\s*=\s*(Color\([^)]*\)|[^,)]+)/);
  if (containerColorMatch) {
    const c = resolveComposeColorExpr(containerColorMatch[1], colorVars);
    if (c) attrs.background = c;
  }

  const contentColorMatch = argsStr.match(/\bcontentColor\s*=\s*(Color\([^)]*\)|[^,)]+)/);
  if (contentColorMatch) {
    const c = resolveComposeColorExpr(contentColorMatch[1], colorVars);
    if (c) attrs.textColor = c;
  }

  if (/\benabled\s*=\s*false\b/.test(argsStr)) {
    attrs.background = '#E3E3E6';
    attrs.textColor = '#9E9E9E';
  }

  const fontSizeMatch = argsStr.match(/\bfontSize\s*=\s*(\d+(?:\.\d+)?)\.sp/);
  if (fontSizeMatch) {
    attrs.textSize = `${fontSizeMatch[1]}sp`;
  } else if (/displayLarge/.test(argsStr)) {
    attrs.textSize = '36sp';
  } else if (/displayMedium/.test(argsStr)) {
    attrs.textSize = '32sp';
  } else if (/headlineLarge/.test(argsStr)) {
    attrs.textSize = '28sp';
  } else if (/headlineMedium/.test(argsStr)) {
    attrs.textSize = '24sp';
  } else if (/headlineSmall|titleLarge/.test(argsStr)) {
    attrs.textSize = '20sp';
  } else if (/titleMedium/.test(argsStr)) {
    attrs.textSize = '16sp';
  } else if (/bodySmall|labelSmall/.test(argsStr)) {
    attrs.textSize = '12sp';
  }

  const fontWeightMatch = argsStr.match(/\bfontWeight\s*=\s*FontWeight\.([A-Za-z0-9]+)/);
  if (fontWeightMatch) {
    const fw = fontWeightMatch[1];
    if (fw === 'Bold' || fw === 'W700') attrs.fontWeight = '700';
    else if (fw === 'SemiBold' || fw === 'W600') attrs.fontWeight = '600';
    else if (fw === 'Medium' || fw === 'W500') attrs.fontWeight = '500';
    else if (fw === 'Light' || fw === 'W300') attrs.fontWeight = '300';
    else if (fw === 'Thin' || fw === 'W100') attrs.fontWeight = '100';
    else if (fw === 'ExtraBold' || fw === 'W800' || fw === 'Black' || fw === 'W900') attrs.fontWeight = '800';
  }
  if (/FontStyle\.Italic/.test(argsStr)) attrs.fontStyle = 'italic';

  const textAlignMatch = argsStr.match(/\btextAlign\s*=\s*TextAlign\.([A-Za-z]+)/);
  if (textAlignMatch) {
    if (textAlignMatch[1] === 'Center') attrs.textAlign = 'center';
    else if (textAlignMatch[1] === 'End' || textAlignMatch[1] === 'Right') attrs.textAlign = 'right';
    else if (textAlignMatch[1] === 'Start' || textAlignMatch[1] === 'Left') attrs.textAlign = 'left';
  }

  const colorMatch = argsStr.match(/\b(?:color|tint)\s*=\s*(Color\([^)]*\)|[^,)]+)/);
  if (colorMatch) {
    const c = resolveComposeColorExpr(colorMatch[1], colorVars);
    if (c) {
      if (callee === 'Surface' || callee === 'Card' || callee === 'ElevatedCard' || callee === 'OutlinedCard') {
        attrs.background = c;
      } else {
        attrs.textColor = c;
      }
    }
  }

  if (/CircleShape/.test(argsStr)) {
    attrs.borderRadius = '9999px';
  } else if (/CutCornerShape\s*\(/.test(argsStr)) {
    const cutCall = argsStr.match(/CutCornerShape\s*\(([^)]*)\)/)?.[1] ?? '';
    const uniform = cutCall.match(/^\s*(\d+)\.dp\s*$/);
    if (uniform) {
      const c = `${uniform[1]}px`;
      attrs.cutCorner = `${c},${c},${c},${c}`;
    } else {
      const ts = cutCall.match(/topStart\s*=\s*(\d+)\.dp/)?.[1] ?? '0';
      const te = cutCall.match(/topEnd\s*=\s*(\d+)\.dp/)?.[1] ?? '0';
      const be = cutCall.match(/bottomEnd\s*=\s*(\d+)\.dp/)?.[1] ?? '0';
      const bs = cutCall.match(/bottomStart\s*=\s*(\d+)\.dp/)?.[1] ?? '0';
      attrs.cutCorner = `${ts}px,${te}px,${be}px,${bs}px`;
    }
  } else {
    const rcsDp = argsStr.match(/RoundedCornerShape\(\s*(\d+)\.dp\s*\)/);
    if (rcsDp) {
      attrs.borderRadius = `${rcsDp[1]}px`;
    } else {
      const rcsPct = argsStr.match(/RoundedCornerShape\(\s*(\d+)\s*\)/);
      if (rcsPct) {
        const pctVal = Number(rcsPct[1]);
        attrs.borderRadius = pctVal >= 50 ? '9999px' : `${pctVal}px`;
      } else {
        const rcsAnyDp = argsStr.match(/RoundedCornerShape\([^)]*?(\d+)\.dp/);
        if (rcsAnyDp) {
          attrs.borderRadius = `${rcsAnyDp[1]}px`;
        } else if (/RectangleShape/.test(argsStr)) {
          attrs.borderRadius = '0px';
        }
      }
    }
  }

  const borderMatch = argsStr.match(/\.border\(\s*(\d+)\.dp\s*,\s*(Color\([^)]*\)|[^,)]+)/);
  if (borderMatch) {
    attrs.borderWidth = `${borderMatch[1]}px`;
    const bc = resolveComposeColorExpr(borderMatch[2], colorVars);
    if (bc) attrs.borderColor = bc;
  }

  const borderStrokeMatch = argsStr.match(/\bBorderStroke\(\s*(\d+)\.dp\s*,\s*(Color\([^)]*\)|[^,)]+)/);
  if (borderStrokeMatch) {
    attrs.borderWidth = `${borderStrokeMatch[1]}px`;
    const bc = resolveComposeColorExpr(borderStrokeMatch[2], colorVars);
    if (bc) attrs.borderColor = bc;
  }

  return attrs;
}

const KNOWN_COMPOSE_PRIMITIVES = new Set([
  'Column',
  'Row',
  'Box',
  'Scaffold',
  'TopAppBar',
  'CenterAlignedTopAppBar',
  'Surface',
  'Card',
  'ElevatedCard',
  'OutlinedCard',
  'Text',
  'Button',
  'OutlinedButton',
  'ElevatedButton',
  'TextButton',
  'FilledTonalButton',
  'TextField',
  'OutlinedTextField',
  'Icon',
  'IconButton',
  'Spacer',
  'Divider',
  'HorizontalDivider',
  'LazyColumn',
  'LazyRow',
  'FloatingActionButton',
  'NavigationBar',
  'NavigationBarItem',
  'Switch',
  'Checkbox',
  'LinearProgressIndicator',
  'CircularProgressIndicator',
  'Image',
  'MaterialTheme',
]);

function mapComposeKindToPreviewKind(name: string): string {
  switch (name) {
    case 'Column':
    case 'LazyColumn':
      return 'LinearLayout';
    case 'Row':
    case 'LazyRow':
    case 'NavigationBar':
      return 'RowLayout';
    case 'Box':
    case 'Surface':
      return 'FrameLayout';
    case 'Card':
    case 'ElevatedCard':
    case 'OutlinedCard':
      return 'CardView';
    case 'Text':
      return 'TextView';
    case 'Button':
    case 'OutlinedButton':
    case 'ElevatedButton':
    case 'TextButton':
    case 'FilledTonalButton':
      return 'Button';
    case 'TextField':
    case 'OutlinedTextField':
      return 'EditText';
    case 'TopAppBar':
    case 'CenterAlignedTopAppBar':
      return 'Toolbar';
    case 'FloatingActionButton':
      return 'FloatingActionButton';
    case 'Divider':
    case 'HorizontalDivider':
      return 'View';
    case 'CircularProgressIndicator':
    case 'LinearProgressIndicator':
      return 'ProgressBar';
    case 'Image':
    case 'Icon':
    case 'IconButton':
      return 'ImageView';
    default:
      return name;
  }
}

function parseComposeBlock(
  block: string,
  fullSource: string,
  blockOffset: number,
  composables: Map<string, ComposableFn>,
  visited: Set<string>,
  env: Record<string, string> = {},
  colorVars: Record<string, string> = {}
): PreviewNode[] {
  const nodes: PreviewNode[] = [];
  let i = 0;

  while (i < block.length) {
    if (block[i] === '/' && block[i + 1] === '/') {
      const nl = block.indexOf('\n', i);
      i = nl === -1 ? block.length : nl + 1;
      continue;
    }
    if (block[i] === '/' && block[i + 1] === '*') {
      const endC = block.indexOf('*/', i + 2);
      i = endC === -1 ? block.length : endC + 2;
      continue;
    }
    if (block[i] === '"') {
      i++;
      while (i < block.length) {
        if (block[i] === '\\') i += 2;
        else if (block[i] === '"') {
          i++;
          break;
        } else i++;
      }
      continue;
    }

    const rest = block.slice(i);
    const callMatch = rest.match(/^([A-Z][A-Za-z0-9_]*)\s*(\(|\{)/);
    if (!callMatch) {
      i++;
      continue;
    }

    // Ensure it's not part of a qualified name like Color.White or Icons.Default.Add
    if (i > 0 && /[A-Za-z0-9_.]/.test(block[i - 1])) {
      i++;
      continue;
    }

    const callee = callMatch[1];
    const callAbsOffset = blockOffset + i;
    let cursor = i + callee.length;
    while (cursor < block.length && /\s/.test(block[cursor])) cursor++;

    let argsStr = '';
    if (block[cursor] === '(') {
      const paren = readBalanced(block, cursor, '(', ')');
      argsStr = paren.content;
      cursor = paren.endIdx + 1;
      while (cursor < block.length && /\s/.test(block[cursor])) cursor++;
    }

    let lambdaBody = '';
    let lambdaOffset = callAbsOffset;
    if (block[cursor] === '{') {
      lambdaOffset = blockOffset + cursor + 1;
      const brace = readBalanced(block, cursor, '{', '}');
      lambdaBody = brace.content;
      cursor = brace.endIdx + 1;
    }

    if (callee === 'MaterialTheme' || callee === 'Scaffold') {
      const innerNodes = parseComposeBlock(lambdaBody, fullSource, lambdaOffset, composables, visited, env, colorVars);
      if (callee === 'Scaffold') {
        const topBarBody = extractBalancedNamedLambda(argsStr, 'topBar');
        const bottomBarBody = extractBalancedNamedLambda(argsStr, 'bottomBar');
        const fabBody = extractBalancedNamedLambda(argsStr, 'floatingActionButton');
        const topNodes = topBarBody
          ? parseComposeBlock(topBarBody, fullSource, callAbsOffset, composables, visited, env, colorVars)
          : [];
        const bottomNodes = bottomBarBody
          ? parseComposeBlock(bottomBarBody, fullSource, callAbsOffset, composables, visited, env, colorVars)
          : [];
        const fabNodes = fabBody
          ? parseComposeBlock(fabBody, fullSource, callAbsOffset, composables, visited, env, colorVars)
          : [];
        nodes.push({
          kind: 'LinearLayout',
          line: lineNumberAt(fullSource, callAbsOffset),
          attrs: { orientation: 'vertical', layout_width: 'match_parent', layout_height: 'match_parent' },
          children: [...topNodes, ...innerNodes, ...fabNodes, ...bottomNodes],
        });
      } else {
        nodes.push(...innerNodes);
      }
      i = cursor;
      continue;
    }

    if (KNOWN_COMPOSE_PRIMITIVES.has(callee)) {
      const attrs = parseModifierAttrs(argsStr, callee, colorVars);
      if (callee === 'Column' || callee === 'LazyColumn') attrs.orientation = 'vertical';
      if (callee === 'Row' || callee === 'LazyRow' || callee === 'NavigationBar') {
        attrs.orientation = 'horizontal';
      }
      if (callee === 'Spacer') {
        attrs.isSpacer = 'true';
      }
      if (callee === 'Divider' || callee === 'HorizontalDivider') {
        attrs.layout_width = 'match_parent';
        attrs.layout_height = '1dp';
        attrs.background = '#CAC4D0';
      }

      const rawTextArg =
        argsStr.match(/\btext\s*=\s*"([^"]*)"/)?.[1] ??
        argsStr.match(/^\s*"([^"]*)"/)?.[1];
      const textArg = rawTextArg !== undefined ? resolveTemplate(rawTextArg, env) : undefined;
      const labelArg =
        argsStr.match(/\bplaceholder\s*=\s*\{\s*Text\(\s*"([^"]*)"/)?.[1] ??
        argsStr.match(/\blabel\s*=\s*\{\s*Text\(\s*"([^"]*)"/)?.[1];

      const children = lambdaBody
        ? parseComposeBlock(lambdaBody, fullSource, lambdaOffset, composables, visited, env, colorVars)
        : [];

      if (callee === 'Icon' || callee === 'Image') {
        const iconName = argsStr.match(/\bIcons\.(?:Default|Filled|Outlined|Rounded|Sharp|TwoTone)\.([A-Za-z0-9_]+)/)?.[1];
        const drawableName = argsStr.match(/\bR\.(?:drawable|mipmap)\.([A-Za-z0-9_]+)/)?.[1];
        if (iconName) attrs.iconLabel = iconName;
        else if (drawableName) attrs.src = `@drawable/${drawableName}`;
      }

      if (callee === 'TopAppBar' || callee === 'CenterAlignedTopAppBar') {
        const titleBody = extractBalancedNamedLambda(argsStr, 'title');
        const titleNodes = titleBody
          ? parseComposeBlock(titleBody, fullSource, callAbsOffset, composables, visited, env, colorVars)
          : [];
        nodes.push({
          kind: 'Toolbar',
          line: lineNumberAt(fullSource, callAbsOffset),
          text: titleNodes.length === 0 ? 'App' : undefined,
          attrs,
          children: titleNodes,
        });
      } else {
        nodes.push({
          kind: mapComposeKindToPreviewKind(callee),
          line: lineNumberAt(fullSource, callAbsOffset),
          text: textArg ?? (callee === 'FloatingActionButton' ? '+' : undefined),
          hint: labelArg ? resolveTemplate(labelArg, env) : undefined,
          attrs,
          children,
        });
      }
      i = cursor;
      continue;
    }

    // Expand local or workspace @Composable
    const helper = composables.get(callee);
    if (helper && !visited.has(callee)) {
      const nextVisited = new Set(visited);
      nextVisited.add(callee);
      const nextEnv = buildParamEnv(helper.params, argsStr, env);
      const expanded = parseComposeBlock(
        helper.body,
        helper.source,
        helper.bodyStartIndex,
        composables,
        nextVisited,
        nextEnv,
        colorVars
      );
      if (expanded.length > 0) {
        nodes.push(...expanded);
      } else if (lambdaBody) {
        nodes.push(
          ...parseComposeBlock(lambdaBody, fullSource, lambdaOffset, composables, visited, env, colorVars)
        );
      }
      i = cursor;
      continue;
    }

    // Unknown wrapper composable with trailing lambda (e.g., TestTheme { ... }, AnimatedVisibility { ... })
    if (lambdaBody) {
      nodes.push(
        ...parseComposeBlock(lambdaBody, fullSource, lambdaOffset, composables, visited, env, colorVars)
      );
    }

    i = cursor;
  }

  return nodes;
}

function extractPreviewAnnotationArgs(annotationsText: string): string | undefined {
  const m = /@Preview(?:LightDark|ScreenSizes|FontScale|DynamicColors)?\b/.exec(annotationsText);
  if (!m) return undefined;
  let idx = m.index + m[0].length;
  while (idx < annotationsText.length && /\s/.test(annotationsText[idx])) idx++;
  if (annotationsText[idx] === '(') {
    return readBalanced(annotationsText, idx, '(', ')').content;
  }
  return '';
}

export function parseComposePreviews(
  kotlinSource: string,
  extraSources: string[] = []
): ComposePreviewDefinition[] {
  const allComposables = new Map<string, ComposableFn>();
  for (const extra of extraSources) {
    for (const [k, v] of extractComposables(extra)) {
      if (!allComposables.has(k)) allComposables.set(k, v);
    }
  }
  const localComposables = extractComposables(kotlinSource);
  for (const [k, v] of localComposables) {
    allComposables.set(k, v);
  }

  const colorVars = extractColorVariables([...extraSources, kotlinSource]);
  const previews: ComposePreviewDefinition[] = [];

  for (const fn of localComposables.values()) {
    const annArgs = extractPreviewAnnotationArgs(fn.annotationsText);
    if (annArgs === undefined) continue;

    const previewName = annArgs.match(/name\s*=\s*"([^"]+)"/)?.[1] ?? fn.name;
    const showBackground = !/showBackground\s*=\s*false/.test(annArgs);
    const showSystemUi = /showSystemUi\s*=\s*true/.test(annArgs);
    const widthDpStr = annArgs.match(/widthDp\s*=\s*(\d+)/)?.[1];
    const heightDpStr = annArgs.match(/heightDp\s*=\s*(\d+)/)?.[1];
    const bgHex = annArgs.match(/backgroundColor\s*=\s*0x([0-9A-Fa-f]+)/)?.[1];

    const children = parseComposeBlock(
      fn.body,
      kotlinSource,
      fn.bodyStartIndex,
      allComposables,
      new Set([fn.name]),
      buildParamEnv(fn.params, '', {}),
      colorVars
    );

    const root: PreviewNode | undefined =
      children.length === 1
        ? children[0]
        : children.length > 1
          ? {
              kind: 'LinearLayout',
              line: lineNumberAt(kotlinSource, fn.declarationIndex),
              attrs: {
                orientation: 'vertical',
                layout_width: 'match_parent',
                layout_height: 'match_parent',
              },
              children,
            }
          : undefined;

    previews.push({
      functionName: fn.name,
      previewName,
      showBackground,
      showSystemUi,
      widthDp: widthDpStr ? Number(widthDpStr) : undefined,
      heightDp: heightDpStr ? Number(heightDpStr) : undefined,
      backgroundColor: bgHex ? `#${bgHex.length === 8 ? bgHex.slice(2) : bgHex}` : undefined,
      line: lineNumberAt(kotlinSource, fn.declarationIndex),
      root,
    });
  }

  // Fallback: if no @Preview function exists, preview setContent { ... } (common in MainActivity.kt)
  if (previews.length === 0) {
    const setContentMatch = /\bsetContent\s*\{/.exec(kotlinSource);
    if (setContentMatch) {
      const braceIdx = setContentMatch.index + setContentMatch[0].length - 1;
      const brace = readBalanced(kotlinSource, braceIdx, '{', '}');
      const children = parseComposeBlock(
        brace.content,
        kotlinSource,
        braceIdx + 1,
        allComposables,
        new Set(),
        {},
        colorVars
      );
      if (children.length > 0) {
        const root: PreviewNode =
          children.length === 1
            ? children[0]
            : {
                kind: 'LinearLayout',
                line: lineNumberAt(kotlinSource, setContentMatch.index),
                attrs: {
                  orientation: 'vertical',
                  layout_width: 'match_parent',
                  layout_height: 'match_parent',
                },
                children,
              };
        previews.push({
          functionName: 'setContent',
          previewName: 'setContent (Live)',
          showBackground: true,
          showSystemUi: true,
          line: lineNumberAt(kotlinSource, setContentMatch.index),
          root,
        });
      }
    }
  }

  return previews;
}
