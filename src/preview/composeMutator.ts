export interface ComposeCallSpan {
  callee: string;
  line: number;
  callStart: number;
  argsStart: number;
  argsEnd: number;
  lambdaStart?: number;
  lambdaEnd?: number;
  callEnd: number;
}

export interface ComposeUpdatePayload {
  text?: string;
  fontSize?: string;
  fontWeight?: string;
  textColor?: string;
  background?: string;
  cornerRadius?: string;
  shapeType?: 'rounded' | 'circle' | 'rectangle';
  borderWidth?: string;
  borderColor?: string;
  padding?: string;
  width?: string;
  height?: string;
  horizontalAlignment?: string;
  verticalArrangement?: string;
  spacedBy?: string;
}

const COMPOSE_CONTAINERS = new Set([
  'Column',
  'Row',
  'Box',
  'Card',
  'ElevatedCard',
  'OutlinedCard',
  'Surface',
  'Scaffold',
  'LazyColumn',
  'LazyRow',
]);

function lineNumberAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i++) {
    if (source[i] === '\n') line++;
  }
  return line;
}

function getIndentAt(source: string, offset: number): string {
  const lineStart = source.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  const m = source.slice(lineStart, offset).match(/^[ \t]*/);
  return m ? m[0] : '';
}

function skipStringOrComment(source: string, i: number): number {
  if (source[i] === '/' && source[i + 1] === '/') {
    const nl = source.indexOf('\n', i + 2);
    return nl === -1 ? source.length : nl + 1;
  }
  if (source[i] === '/' && source[i + 1] === '*') {
    const end = source.indexOf('*/', i + 2);
    return end === -1 ? source.length : end + 2;
  }
  if (source[i] === '"') {
    if (source.slice(i, i + 3) === '"""') {
      const end = source.indexOf('"""', i + 3);
      return end === -1 ? source.length : end + 3;
    }
    let j = i + 1;
    while (j < source.length) {
      if (source[j] === '\\') {
        j += 2;
        continue;
      }
      if (source[j] === '"') return j + 1;
      j++;
    }
    return source.length;
  }
  return i;
}

function readBalancedRange(
  source: string,
  startIdx: number,
  openChar: string,
  closeChar: string
): { start: number; end: number } | undefined {
  if (source[startIdx] !== openChar) return undefined;
  let depth = 0;
  let i = startIdx;
  while (i < source.length) {
    const skipped = skipStringOrComment(source, i);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    if (source[i] === openChar) depth++;
    else if (source[i] === closeChar) {
      depth--;
      if (depth === 0) return { start: startIdx, end: i + 1 };
    }
    i++;
  }
  return undefined;
}

function skipWs(source: string, i: number): number {
  while (i < source.length && /\s/.test(source[i])) i++;
  return i;
}

export function scanComposeCalls(source: string): ComposeCallSpan[] {
  const spans: ComposeCallSpan[] = [];
  let i = 0;
  while (i < source.length) {
    const skipped = skipStringOrComment(source, i);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    if (/[A-Z]/.test(source[i]) && (i === 0 || !/[A-Za-z0-9_.]/.test(source[i - 1]))) {
      const idMatch = source.slice(i).match(/^[A-Z][A-Za-z0-9_]*/);
      if (idMatch) {
        const callee = idMatch[0];
        let cursor = skipWs(source, i + callee.length);
        let argsStart = -1;
        let argsEnd = -1;
        let lambdaStart: number | undefined;
        let lambdaEnd: number | undefined;

        if (source[cursor] === '(') {
          const paren = readBalancedRange(source, cursor, '(', ')');
          if (paren) {
            argsStart = paren.start;
            argsEnd = paren.end;
            cursor = skipWs(source, paren.end);
          }
        }
        if (source[cursor] === '{') {
          const brace = readBalancedRange(source, cursor, '{', '}');
          if (brace) {
            lambdaStart = brace.start;
            lambdaEnd = brace.end;
            cursor = brace.end;
          }
        }
        if (argsStart !== -1 || lambdaStart !== undefined) {
          spans.push({
            callee,
            line: lineNumberAt(source, i),
            callStart: i,
            argsStart,
            argsEnd,
            lambdaStart,
            lambdaEnd,
            callEnd: cursor,
          });
        }
      }
    }
    i++;
  }
  return spans;
}

function findSpanAtLine(source: string, line: number): ComposeCallSpan | undefined {
  const spans = scanComposeCalls(source);
  const exact = spans.find((s) => s.line === line);
  if (exact) return exact;
  return spans.find((s) => line >= s.line && line <= lineNumberAt(source, s.callEnd));
}

function hexToComposeColor(hex: string): string {
  const clean = hex.replace('#', '').toUpperCase();
  if (clean.length === 6) return `Color(0xFF${clean})`;
  if (clean.length === 8) return `Color(0x${clean})`;
  return `Color(0xFF6750A4)`;
}

function ensureComposeImports(source: string, needed: string[]): string {
  const importMap: Record<string, string> = {
    Color: 'import androidx.compose.ui.graphics.Color',
    RoundedCornerShape: 'import androidx.compose.foundation.shape.RoundedCornerShape',
    CircleShape: 'import androidx.compose.foundation.shape.CircleShape',
    RectangleShape: 'import androidx.compose.ui.graphics.RectangleShape',
    BorderStroke: 'import androidx.compose.foundation.BorderStroke',
    FontWeight: 'import androidx.compose.ui.text.font.FontWeight',
    ButtonDefaults: 'import androidx.compose.material3.ButtonDefaults',
    CardDefaults: 'import androidx.compose.material3.CardDefaults',
    Arrangement: 'import androidx.compose.foundation.layout.Arrangement',
    Alignment: 'import androidx.compose.ui.Alignment',
    Modifier: 'import androidx.compose.ui.Modifier',
    dp: 'import androidx.compose.ui.unit.dp',
    sp: 'import androidx.compose.ui.unit.sp',
    background: 'import androidx.compose.foundation.background',
    border: 'import androidx.compose.foundation.border',
    padding: 'import androidx.compose.foundation.layout.padding',
    fillMaxWidth: 'import androidx.compose.foundation.layout.fillMaxWidth',
    fillMaxSize: 'import androidx.compose.foundation.layout.fillMaxSize',
    width: 'import androidx.compose.foundation.layout.width',
    height: 'import androidx.compose.foundation.layout.height',
    size: 'import androidx.compose.foundation.layout.size',
    clip: 'import androidx.compose.ui.draw.clip',
    Switch: 'import androidx.compose.material3.Switch',
    Checkbox: 'import androidx.compose.material3.Checkbox',
    OutlinedTextField: 'import androidx.compose.material3.OutlinedTextField',
    Card: 'import androidx.compose.material3.Card',
    Spacer: 'import androidx.compose.foundation.layout.Spacer',
    Box: 'import androidx.compose.foundation.layout.Box',
    Row: 'import androidx.compose.foundation.layout.Row',
    Column: 'import androidx.compose.foundation.layout.Column',
    FloatingActionButton: 'import androidx.compose.material3.FloatingActionButton',
  };

  const toAdd: string[] = [];
  for (const key of needed) {
    const imp = importMap[key];
    if (imp && !source.includes(imp)) {
      toAdd.push(imp);
    }
  }
  if (toAdd.length === 0) return source;

  const lastImport = [...source.matchAll(/^import\s+[^\r\n]+/gm)].pop();
  if (lastImport && lastImport.index !== undefined) {
    const insertAt = lastImport.index + lastImport[0].length;
    return source.slice(0, insertAt) + '\n' + toAdd.join('\n') + source.slice(insertAt);
  }
  const pkgMatch = source.match(/^package\s+[^\r\n]+/m);
  if (pkgMatch && pkgMatch.index !== undefined) {
    const insertAt = pkgMatch.index + pkgMatch[0].length;
    return source.slice(0, insertAt) + '\n\n' + toAdd.join('\n') + source.slice(insertAt);
  }
  return toAdd.join('\n') + '\n\n' + source;
}

function buildComposeWidgetSnippet(widgetType: string, indent: string): { code: string; imports: string[] } {
  const i1 = `${indent}    `;
  switch (widgetType) {
    case 'Text':
      return {
        code: `${indent}Text(\n${i1}text = "New Text",\n${i1}fontSize = 16.sp\n${indent})`,
        imports: ['sp'],
      };
    case 'Button':
      return {
        code: `${indent}Button(\n${i1}onClick = {},\n${i1}shape = RoundedCornerShape(12.dp)\n${indent}) {\n${i1}Text(text = "Button")\n${indent}}`,
        imports: ['RoundedCornerShape', 'dp'],
      };
    case 'OutlinedTextField':
      return {
        code: `${indent}OutlinedTextField(\n${i1}value = "",\n${i1}onValueChange = {},\n${i1}label = { Text("Enter text") }\n${indent})`,
        imports: ['OutlinedTextField'],
      };
    case 'Column':
      return {
        code: `${indent}Column(\n${i1}modifier = Modifier\n${i1}    .fillMaxWidth()\n${i1}    .padding(12.dp),\n${i1}verticalArrangement = Arrangement.spacedBy(8.dp)\n${indent}) {\n${i1}Text(text = "Column Item")\n${indent}}`,
        imports: ['Column', 'Modifier', 'fillMaxWidth', 'padding', 'dp', 'Arrangement'],
      };
    case 'Row':
      return {
        code: `${indent}Row(\n${i1}modifier = Modifier\n${i1}    .fillMaxWidth()\n${i1}    .padding(12.dp),\n${i1}horizontalArrangement = Arrangement.spacedBy(8.dp),\n${i1}verticalAlignment = Alignment.CenterVertically\n${indent}) {\n${i1}Text(text = "Row Item")\n${indent}}`,
        imports: ['Row', 'Modifier', 'fillMaxWidth', 'padding', 'dp', 'Arrangement', 'Alignment'],
      };
    case 'Box':
      return {
        code: `${indent}Box(\n${i1}modifier = Modifier\n${i1}    .size(120.dp)\n${i1}    .background(Color(0xFFE7E0EC), RoundedCornerShape(12.dp))\n${indent}) {\n${i1}Text(text = "Box", modifier = Modifier.padding(8.dp))\n${indent}}`,
        imports: ['Box', 'Modifier', 'size', 'dp', 'background', 'Color', 'RoundedCornerShape', 'padding'],
      };
    case 'Card':
      return {
        code: `${indent}Card(\n${i1}modifier = Modifier\n${i1}    .fillMaxWidth()\n${i1}    .padding(8.dp),\n${i1}shape = RoundedCornerShape(12.dp)\n${indent}) {\n${i1}Text(\n${i1}    text = "Card Content",\n${i1}    modifier = Modifier.padding(16.dp)\n${i1})\n${indent}}`,
        imports: ['Card', 'Modifier', 'fillMaxWidth', 'padding', 'dp', 'RoundedCornerShape'],
      };
    case 'Switch':
      return {
        code: `${indent}Switch(\n${i1}checked = true,\n${i1}onCheckedChange = {}\n${indent})`,
        imports: ['Switch'],
      };
    case 'Checkbox':
      return {
        code: `${indent}Checkbox(\n${i1}checked = true,\n${i1}onCheckedChange = {}\n${indent})`,
        imports: ['Checkbox'],
      };
    case 'Spacer':
      return {
        code: `${indent}Spacer(modifier = Modifier.height(16.dp))`,
        imports: ['Spacer', 'Modifier', 'height', 'dp'],
      };
    case 'FloatingActionButton':
      return {
        code: `${indent}FloatingActionButton(onClick = {}) {\n${i1}Text("+")\n${indent}}`,
        imports: ['FloatingActionButton'],
      };
    default:
      return {
        code: `${indent}Text(text = "${widgetType}")`,
        imports: [],
      };
  }
}

export function insertComposeWidget(
  source: string,
  targetLine: number | undefined,
  widgetType: string,
  placement: 'before' | 'after' | 'inside' = 'inside',
  alignCenter = false
): string {
  const spans = scanComposeCalls(source);
  const clicked = targetLine !== undefined ? findSpanAtLine(source, targetLine) : undefined;
  let container: ComposeCallSpan | undefined;

  if (clicked) {
    if (COMPOSE_CONTAINERS.has(clicked.callee) && clicked.lambdaStart !== undefined && placement === 'inside') {
      container = clicked;
    } else if (placement === 'before' || placement === 'after') {
      const targetIndent = getIndentAt(source, clicked.callStart);
      const { code, imports } = buildComposeWidgetSnippet(widgetType, targetIndent);
      const actualTargetEnd = clicked.lambdaEnd ?? (clicked.argsEnd !== -1 ? clicked.argsEnd : clicked.callEnd);
      if (placement === 'before') {
        let lineStart = clicked.callStart;
        while (lineStart > 0 && (source[lineStart - 1] === ' ' || source[lineStart - 1] === '\t')) lineStart--;
        const nextSource = source.slice(0, lineStart) + `${targetIndent}${code}\n` + source.slice(lineStart);
        return ensureComposeImports(nextSource, imports);
      } else {
        const nextSource = source.slice(0, actualTargetEnd) + `\n${targetIndent}${code}` + source.slice(actualTargetEnd);
        return ensureComposeImports(nextSource, imports);
      }
    } else {
      const enclosing = spans
        .filter(
          (s) =>
            COMPOSE_CONTAINERS.has(s.callee) &&
            s.lambdaStart !== undefined &&
            s.lambdaEnd !== undefined &&
            s.lambdaStart < clicked.callStart &&
            s.lambdaEnd > clicked.callEnd
        )
        .sort((a, b) => a.callStart - b.callStart)
        .pop();
      container = enclosing;
    }
  }

  if (!container) {
    // Prefer Column/Row/Box inside the file, else Scaffold
    container =
      spans.find((s) => (s.callee === 'Column' || s.callee === 'Row' || s.callee === 'Box') && s.lambdaStart !== undefined) ??
      spans.find((s) => COMPOSE_CONTAINERS.has(s.callee) && s.lambdaStart !== undefined);
  }

  if (!container || container.lambdaStart === undefined || container.lambdaEnd === undefined) {
    return source;
  }

  const baseIndent = getIndentAt(source, container.callStart);
  const childIndent = `${baseIndent}    `;
  const built = buildComposeWidgetSnippet(widgetType, childIndent);
  let code = built.code;
  const imports = [...built.imports];

  if (alignCenter && (container.callee === 'Box' || container.callee === 'Column')) {
    const alignExpr = container.callee === 'Box' ? 'Alignment.Center' : 'Alignment.CenterHorizontally';
    if (!code.includes('.align(')) {
      if (code.includes('modifier = Modifier')) {
        code = code.replace('modifier = Modifier', `modifier = Modifier.align(${alignExpr})`);
      } else if (code.includes('(')) {
        code = code.replace('(', `(modifier = Modifier.align(${alignExpr}), `);
      }
      imports.push('Modifier', 'Alignment');
    }
  }

  const insertPos = container.lambdaEnd - 1;
  const beforeClose = source.slice(0, insertPos);
  const needsLeadingNl = !beforeClose.endsWith('\n');
  const trimmedBefore = beforeClose.replace(/[ \t]+$/, '');
  const nextSource =
    trimmedBefore +
    `${needsLeadingNl ? '\n' : ''}${code}\n${baseIndent}` +
    source.slice(insertPos);

  return ensureComposeImports(nextSource, imports);
}

function setNamedArgInParen(
  source: string,
  argsStart: number,
  argsEnd: number,
  argName: string,
  argExpr: string | undefined,
  baseIndent: string
): string {
  const inner = source.slice(argsStart + 1, argsEnd - 1);
  // Find top-level argName = ...
  let i = 0;
  let parenDepth = 0;
  let braceDepth = 0;
  while (i < inner.length) {
    const skipped = skipStringOrComment(inner, i);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    const ch = inner[i];
    if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth--;
    else if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth--;
    else if (parenDepth === 0 && braceDepth === 0) {
      const m = inner.slice(i).match(new RegExp(`^${argName}\\s*=\\s*`));
      if (m && (i === 0 || /[\s,(]/.test(inner[i - 1]))) {
        const valStart = i + m[0].length;
        let j = valStart;
        let pD = 0;
        let bD = 0;
        while (j < inner.length) {
          const sk = skipStringOrComment(inner, j);
          if (sk !== j) {
            j = sk;
            continue;
          }
          if (inner[j] === '(') pD++;
          else if (inner[j] === ')') pD--;
          else if (inner[j] === '{') bD++;
          else if (inner[j] === '}') bD--;
          else if (pD === 0 && bD === 0 && inner[j] === ',') break;
          j++;
        }
        if (argExpr === undefined) {
          // Remove arg and trailing comma/whitespace
          let rmStart = i;
          while (rmStart > 0 && /[ \t]/.test(inner[rmStart - 1])) rmStart--;
          if (rmStart > 0 && inner[rmStart - 1] === '\n') rmStart--;
          let rmEnd = j;
          if (inner[rmEnd] === ',') rmEnd++;
          const nextInner = inner.slice(0, rmStart) + inner.slice(rmEnd);
          return source.slice(0, argsStart + 1) + nextInner + source.slice(argsEnd - 1);
        }
        const nextInner = inner.slice(0, valStart) + argExpr + inner.slice(j);
        return source.slice(0, argsStart + 1) + nextInner + source.slice(argsEnd - 1);
      }
    }
    i++;
  }

  if (argExpr === undefined) return source;

  const trimmed = inner.trim();
  const childIndent = `${baseIndent}    `;
  let nextInner: string;
  if (!trimmed) {
    nextInner = `\n${childIndent}${argName} = ${argExpr}\n${baseIndent}`;
  } else if (inner.includes('\n')) {
    const withoutTrailingWs = inner.replace(/\s+$/, '');
    const needsComma = !withoutTrailingWs.endsWith(',');
    nextInner = `${withoutTrailingWs}${needsComma ? ',' : ''}\n${childIndent}${argName} = ${argExpr}\n${baseIndent}`;
  } else {
    nextInner = `${trimmed}, ${argName} = ${argExpr}`;
  }
  return source.slice(0, argsStart + 1) + nextInner + source.slice(argsEnd - 1);
}

function updateModifierChain(
  modExpr: string,
  dotName: string,
  newCall: string | undefined
): string {
  const regex = new RegExp(`\\.${dotName}\\([^)]*\\)`, 'g');
  const cleaned = modExpr.replace(regex, '');
  if (!newCall) return cleaned;
  return `${cleaned}.${newCall}`;
}

function getArgValue(inner: string, argName: string): string | undefined {
  let i = 0;
  let pD = 0;
  let bD = 0;
  while (i < inner.length) {
    const sk = skipStringOrComment(inner, i);
    if (sk !== i) {
      i = sk;
      continue;
    }
    if (inner[i] === '(') pD++;
    else if (inner[i] === ')') pD--;
    else if (inner[i] === '{') bD++;
    else if (inner[i] === '}') bD--;
    else if (pD === 0 && bD === 0) {
      const m = inner.slice(i).match(new RegExp(`^${argName}\\s*=\\s*`));
      if (m && (i === 0 || /[\s,(]/.test(inner[i - 1]))) {
        const valStart = i + m[0].length;
        let j = valStart;
        let p2 = 0;
        let b2 = 0;
        while (j < inner.length) {
          const sk2 = skipStringOrComment(inner, j);
          if (sk2 !== j) {
            j = sk2;
            continue;
          }
          if (inner[j] === '(') p2++;
          else if (inner[j] === ')') p2--;
          else if (inner[j] === '{') b2++;
          else if (inner[j] === '}') b2--;
          else if (p2 === 0 && b2 === 0 && inner[j] === ',') break;
          j++;
        }
        return inner.slice(valStart, j).trim();
      }
    }
    i++;
  }
  return undefined;
}

export function updateComposeNode(
  source: string,
  nodeLine: number,
  updates: ComposeUpdatePayload
): string {
  let span = findSpanAtLine(source, nodeLine);
  if (!span) return source;

  const imports: string[] = [];
  let next = source;

  const ensureParen = () => {
    span = findSpanAtLine(next, nodeLine);
    if (!span) return false;
    if (span.argsStart === -1) {
      const insertAt = span.callStart + span.callee.length;
      next = next.slice(0, insertAt) + '()' + next.slice(insertAt);
      span = findSpanAtLine(next, nodeLine);
    }
    return !!span && span.argsStart !== -1;
  };

  if (!ensureParen() || !span) return source;
  const baseIndent = getIndentAt(next, span.callStart);

  // Text update
  if (updates.text !== undefined) {
    if (span.callee === 'Button' || span.callee === 'FloatingActionButton') {
      // Update inner Text(...) if present
      if (span.lambdaStart !== undefined && span.lambdaEnd !== undefined) {
        const innerSpans = scanComposeCalls(next.slice(span.lambdaStart, span.lambdaEnd));
        const innerText = innerSpans.find((s) => s.callee === 'Text');
        if (innerText) {
          const absLine = lineNumberAt(next, span.lambdaStart + innerText.callStart);
          next = updateComposeNode(next, absLine, { text: updates.text });
        }
      }
    } else {
      const inner = next.slice(span.argsStart + 1, span.argsEnd - 1);
      const positionalMatch = inner.match(/^(\s*)"([^"]*)"/);
      if (positionalMatch && !/\btext\s*=/.test(inner)) {
        const escaped = updates.text.replace(/"/g, '\\"');
        const replaced = inner.replace(/^(\s*)"([^"]*)"/, `$1"${escaped}"`);
        next = next.slice(0, span.argsStart + 1) + replaced + next.slice(span.argsEnd - 1);
      } else {
        const escaped = updates.text.replace(/"/g, '\\"');
        next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'text', `"${escaped}"`, baseIndent);
      }
    }
  }

  const refreshSpan = () => {
    span = findSpanAtLine(next, nodeLine);
    return !!span && span.argsStart !== -1;
  };

  if (updates.fontSize !== undefined && refreshSpan() && span) {
    const val = updates.fontSize.trim();
    if (val) {
      imports.push('sp');
      next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'fontSize', `${val}.sp`, baseIndent);
    } else {
      next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'fontSize', undefined, baseIndent);
    }
  }

  if (updates.fontWeight !== undefined && refreshSpan() && span) {
    if (updates.fontWeight) {
      imports.push('FontWeight');
      next = setNamedArgInParen(
        next,
        span.argsStart,
        span.argsEnd,
        'fontWeight',
        `FontWeight.${updates.fontWeight}`,
        baseIndent
      );
    } else {
      next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'fontWeight', undefined, baseIndent);
    }
  }

  if (updates.textColor !== undefined && refreshSpan() && span) {
    imports.push('Color');
    const cExpr = hexToComposeColor(updates.textColor);
    if (span.callee === 'Button' || span.callee === 'FloatingActionButton') {
      imports.push('ButtonDefaults');
      const inner = next.slice(span.argsStart + 1, span.argsEnd - 1);
      const curColors = getArgValue(inner, 'colors');
      const curBg = curColors?.match(/containerColor\s*=\s*([^,)\n]+)/)?.[1]?.trim();
      const parts = [
        curBg ? `containerColor = ${curBg}` : undefined,
        `contentColor = ${cExpr}`,
      ].filter(Boolean);
      next = setNamedArgInParen(
        next,
        span.argsStart,
        span.argsEnd,
        'colors',
        `ButtonDefaults.buttonColors(${parts.join(', ')})`,
        baseIndent
      );
    } else {
      next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'color', cExpr, baseIndent);
    }
  }

  // Shape / Corner Radius
  if ((updates.shapeType !== undefined || updates.cornerRadius !== undefined) && refreshSpan() && span) {
    const shapeType = updates.shapeType ?? 'rounded';
    const r = Number(updates.cornerRadius ?? 12);
    let shapeExpr = 'RoundedCornerShape(12.dp)';
    if (shapeType === 'circle') {
      shapeExpr = 'CircleShape';
      imports.push('CircleShape');
    } else if (shapeType === 'rectangle') {
      shapeExpr = 'RectangleShape';
      imports.push('RectangleShape');
    } else {
      shapeExpr = `RoundedCornerShape(${isNaN(r) ? 12 : r}.dp)`;
      imports.push('RoundedCornerShape', 'dp');
    }

    if (
      span.callee === 'Button' ||
      span.callee === 'Card' ||
      span.callee === 'ElevatedCard' ||
      span.callee === 'OutlinedCard' ||
      span.callee === 'Surface' ||
      span.callee === 'FloatingActionButton'
    ) {
      next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'shape', shapeExpr, baseIndent);
    }
  }

  // Background
  if (updates.background !== undefined && refreshSpan() && span) {
    if (updates.background === '') {
      if (span.callee === 'Button') {
        next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'colors', undefined, baseIndent);
      } else if (span.callee === 'Card' || span.callee === 'ElevatedCard' || span.callee === 'OutlinedCard') {
        next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'colors', undefined, baseIndent);
      } else if (span.callee === 'Surface') {
        next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'color', undefined, baseIndent);
      } else {
        const inner = next.slice(span.argsStart + 1, span.argsEnd - 1);
        const mod = getArgValue(inner, 'modifier') ?? 'Modifier';
        const updatedMod = updateModifierChain(mod, 'background', undefined);
        next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'modifier', updatedMod, baseIndent);
      }
    } else {
      imports.push('Color');
      const cExpr = hexToComposeColor(updates.background);
      if (span.callee === 'Button') {
        imports.push('ButtonDefaults');
        const inner = next.slice(span.argsStart + 1, span.argsEnd - 1);
        const curColors = getArgValue(inner, 'colors');
        const curContent = curColors?.match(/contentColor\s*=\s*([^,)\n]+)/)?.[1]?.trim() ?? 'Color.White';
        next = setNamedArgInParen(
          next,
          span.argsStart,
          span.argsEnd,
          'colors',
          `ButtonDefaults.buttonColors(containerColor = ${cExpr}, contentColor = ${curContent})`,
          baseIndent
        );
      } else if (span.callee === 'FloatingActionButton') {
        next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'containerColor', cExpr, baseIndent);
      } else if (span.callee === 'Card' || span.callee === 'ElevatedCard' || span.callee === 'OutlinedCard') {
        imports.push('CardDefaults');
        next = setNamedArgInParen(
          next,
          span.argsStart,
          span.argsEnd,
          'colors',
          `CardDefaults.cardColors(containerColor = ${cExpr})`,
          baseIndent
        );
      } else if (span.callee === 'Surface') {
        next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'color', cExpr, baseIndent);
      } else {
        imports.push('Modifier', 'background');
        const inner = next.slice(span.argsStart + 1, span.argsEnd - 1);
        const mod = getArgValue(inner, 'modifier') ?? 'Modifier';
        let shapeSuffix = '';
        if (updates.shapeType === 'circle') {
          shapeSuffix = ', CircleShape';
          imports.push('CircleShape');
        } else if (updates.cornerRadius && Number(updates.cornerRadius) > 0) {
          shapeSuffix = `, RoundedCornerShape(${Number(updates.cornerRadius)}.dp)`;
          imports.push('RoundedCornerShape', 'dp');
        }
        const updatedMod = updateModifierChain(mod, 'background', `background(${cExpr}${shapeSuffix})`);
        next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'modifier', updatedMod, baseIndent);
      }
    }
  }

  // Border
  if (updates.borderWidth !== undefined && refreshSpan() && span) {
    const bw = Number(updates.borderWidth);
    const bc = hexToComposeColor(updates.borderColor ?? '#1D1B20');
    if (
      span.callee === 'Button' ||
      span.callee === 'Card' ||
      span.callee === 'OutlinedCard' ||
      span.callee === 'Surface'
    ) {
      if (bw > 0) {
        imports.push('BorderStroke', 'dp', 'Color');
        next = setNamedArgInParen(
          next,
          span.argsStart,
          span.argsEnd,
          'border',
          `BorderStroke(${bw}.dp, ${bc})`,
          baseIndent
        );
      } else {
        next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'border', undefined, baseIndent);
      }
    } else {
      const inner = next.slice(span.argsStart + 1, span.argsEnd - 1);
      const mod = getArgValue(inner, 'modifier') ?? 'Modifier';
      if (bw > 0) {
        imports.push('Modifier', 'border', 'dp', 'Color');
        const r = Number(updates.cornerRadius ?? 0);
        const shapeSuffix = r > 0 ? `, RoundedCornerShape(${r}.dp)` : '';
        if (r > 0) imports.push('RoundedCornerShape');
        const updatedMod = updateModifierChain(mod, 'border', `border(${bw}.dp, ${bc}${shapeSuffix})`);
        next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'modifier', updatedMod, baseIndent);
      } else {
        const updatedMod = updateModifierChain(mod, 'border', undefined);
        next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'modifier', updatedMod, baseIndent);
      }
    }
  }

  // Padding / Width / Height on modifier
  if (
    (updates.padding !== undefined || updates.width !== undefined || updates.height !== undefined) &&
    refreshSpan() &&
    span
  ) {
    const inner = next.slice(span.argsStart + 1, span.argsEnd - 1);
    let mod = getArgValue(inner, 'modifier') ?? 'Modifier';
    imports.push('Modifier');

    if (updates.padding !== undefined) {
      const p = Number(updates.padding);
      if (p > 0) {
        imports.push('padding', 'dp');
        mod = updateModifierChain(mod, 'padding', `padding(${p}.dp)`);
      } else {
        mod = updateModifierChain(mod, 'padding', undefined);
      }
    }
    if (updates.width !== undefined) {
      mod = mod.replace(/\.fillMaxWidth\([^)]*\)/g, '').replace(/\.width\([^)]*\)/g, '');
      if (updates.width === 'match_parent' || updates.width === 'fillMaxWidth') {
        imports.push('fillMaxWidth');
        mod += '.fillMaxWidth()';
      } else if (/^\d+$/.test(updates.width.trim())) {
        imports.push('width', 'dp');
        mod += `.width(${updates.width.trim()}.dp)`;
      }
    }
    if (updates.height !== undefined) {
      mod = mod.replace(/\.fillMaxHeight\([^)]*\)/g, '').replace(/\.height\([^)]*\)/g, '');
      if (/^\d+$/.test(updates.height.trim())) {
        imports.push('height', 'dp');
        mod += `.height(${updates.height.trim()}.dp)`;
      }
    }
    next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'modifier', mod, baseIndent);
  }

  // Column / Row alignment & spacing
  if (updates.horizontalAlignment !== undefined && refreshSpan() && span) {
    if (updates.horizontalAlignment) {
      imports.push('Alignment');
      next = setNamedArgInParen(
        next,
        span.argsStart,
        span.argsEnd,
        'horizontalAlignment',
        `Alignment.${updates.horizontalAlignment}`,
        baseIndent
      );
    } else {
      next = setNamedArgInParen(next, span.argsStart, span.argsEnd, 'horizontalAlignment', undefined, baseIndent);
    }
  }

  if (updates.spacedBy !== undefined && refreshSpan() && span) {
    const gap = Number(updates.spacedBy);
    const argName = span.callee === 'Row' ? 'horizontalArrangement' : 'verticalArrangement';
    if (gap > 0) {
      imports.push('Arrangement', 'dp');
      next = setNamedArgInParen(
        next,
        span.argsStart,
        span.argsEnd,
        argName,
        `Arrangement.spacedBy(${gap}.dp)`,
        baseIndent
      );
    } else {
      next = setNamedArgInParen(next, span.argsStart, span.argsEnd, argName, undefined, baseIndent);
    }
  }

  return ensureComposeImports(next, imports);
}

export function deleteComposeNode(source: string, nodeLine: number): string {
  const span = findSpanAtLine(source, nodeLine);
  if (!span) return source;
  let start = span.callStart;
  let end = span.callEnd;
  while (start > 0 && (source[start - 1] === ' ' || source[start - 1] === '\t')) start--;
  if (source[end] === '\r') end++;
  if (source[end] === '\n') end++;
  return source.slice(0, start) + source.slice(end);
}

export function duplicateComposeNode(source: string, nodeLine: number): string {
  const span = findSpanAtLine(source, nodeLine);
  if (!span) return source;
  const indent = getIndentAt(source, span.callStart);
  const snippet = source.slice(span.callStart, span.callEnd);
  return source.slice(0, span.callEnd) + `\n${indent}${snippet}` + source.slice(span.callEnd);
}

export function moveComposeNode(source: string, nodeLine: number, direction: 'up' | 'down'): string {
  const spans = scanComposeCalls(source);
  const target = spans.find((s) => s.line === nodeLine);
  if (!target) return source;

  const parent = spans
    .filter(
      (s) =>
        s.lambdaStart !== undefined &&
        s.lambdaEnd !== undefined &&
        s.lambdaStart < target.callStart &&
        s.lambdaEnd > target.callEnd
    )
    .sort((a, b) => a.callStart - b.callStart)
    .pop();

  if (!parent || parent.lambdaStart === undefined || parent.lambdaEnd === undefined) return source;

  // Direct children of parent (not enclosed in another span inside parent)
  const inside = spans.filter(
    (s) =>
      s.callStart > parent.lambdaStart! &&
      s.callEnd < parent.lambdaEnd! &&
      s !== parent
  );
  const directChildren = inside.filter(
    (s) => !inside.some((other) => other !== s && other.callStart < s.callStart && other.callEnd > s.callEnd)
  );

  const idx = directChildren.findIndex((s) => s.line === target.line);
  if (idx < 0) return source;
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= directChildren.length) return source;

  const a = directChildren[Math.min(idx, swapIdx)];
  const b = directChildren[Math.max(idx, swapIdx)];
  const sliceA = source.slice(a.callStart, a.callEnd);
  const between = source.slice(a.callEnd, b.callStart);
  const sliceB = source.slice(b.callStart, b.callEnd);

  return source.slice(0, a.callStart) + sliceB + between + sliceA + source.slice(b.callEnd);
}

function findEnclosingBlockEnd(source: string, offset: number): number {
  let depth = 0;
  let i = offset;
  while (i < source.length) {
    const skipped = skipStringOrComment(source, i);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      if (depth === 0) return i;
      depth--;
    }
    i++;
  }
  return -1;
}

export function repositionComposeNode(
  source: string,
  draggedLine: number,
  targetLine: number | undefined,
  placement: 'before' | 'after' | 'inside' = 'after'
): string {
  const spans = scanComposeCalls(source);
  const dragged = spans.find((s) => s.line === draggedLine);
  if (!dragged) return source;

  const target = targetLine !== undefined ? spans.find((s) => s.line === targetLine) : undefined;
  if (target) {
    if (target.line === dragged.line) return source;
    if (target.callStart >= dragged.callStart && target.callEnd <= dragged.callEnd) {
      return source;
    }
  }

  const actualEnd = (s: ComposeCallSpan): number =>
    s.lambdaEnd !== undefined ? s.lambdaEnd : s.argsEnd !== -1 ? s.argsEnd : s.callEnd;

  let insertPos: number;
  let targetIndent: string;
  let effectivePlacement: 'before' | 'after' | 'inside';

  if (
    target &&
    placement === 'inside' &&
    COMPOSE_CONTAINERS.has(target.callee) &&
    target.lambdaStart !== undefined &&
    target.lambdaEnd !== undefined
  ) {
    insertPos = target.lambdaEnd - 1;
    targetIndent = getIndentAt(source, target.callStart) + '    ';
    effectivePlacement = 'inside';
  } else if (target) {
    targetIndent = getIndentAt(source, target.callStart);
    if (placement === 'before') {
      let lineStart = target.callStart;
      while (lineStart > 0 && (source[lineStart - 1] === ' ' || source[lineStart - 1] === '\t')) {
        lineStart--;
      }
      insertPos = lineStart;
      effectivePlacement = 'before';
    } else {
      insertPos = actualEnd(target);
      effectivePlacement = 'after';
    }
  } else {
    // Dropped on empty canvas: stay inside dragged's own enclosing container,
    // or if top-level in a @Composable function, move to the end of that function's body.
    const enclosingContainers = spans.filter(
      (s) =>
        COMPOSE_CONTAINERS.has(s.callee) &&
        s.lambdaStart !== undefined &&
        s.lambdaEnd !== undefined &&
        s.lambdaStart < dragged.callStart &&
        s.lambdaEnd > dragged.callEnd
    );
    const rootContainer = enclosingContainers.sort((a, b) => a.callStart - b.callStart).pop();
    if (rootContainer && rootContainer.lambdaEnd !== undefined && rootContainer.line !== dragged.line) {
      insertPos = rootContainer.lambdaEnd - 1;
      targetIndent = getIndentAt(source, rootContainer.callStart) + '    ';
      effectivePlacement = 'inside';
    } else {
      const fnBodyEnd = findEnclosingBlockEnd(source, dragged.callStart);
      if (fnBodyEnd === -1) return source;
      insertPos = fnBodyEnd;
      targetIndent = getIndentAt(source, dragged.callStart);
      effectivePlacement = 'inside';
    }
  }

  const draggedEnd = actualEnd(dragged);
  const oldIndent = getIndentAt(source, dragged.callStart);
  const rawSnippet = source.slice(dragged.callStart, draggedEnd);
  const reindented = rawSnippet
    .split(/\r?\n/)
    .map((ln, idx) => {
      if (idx === 0) return ln;
      if (oldIndent && ln.startsWith(oldIndent)) {
        return targetIndent + ln.slice(oldIndent.length);
      }
      return ln;
    })
    .join('\n');

  let removeStart = dragged.callStart;
  while (removeStart > 0 && (source[removeStart - 1] === ' ' || source[removeStart - 1] === '\t')) {
    removeStart--;
  }
  let removeEnd = draggedEnd;
  if (source[removeEnd] === '\r') removeEnd++;
  if (source[removeEnd] === '\n') removeEnd++;

  let insertedBlock: string;
  if (effectivePlacement === 'before') {
    insertedBlock = `${targetIndent}${reindented}\n`;
  } else if (effectivePlacement === 'after') {
    insertedBlock = `\n${targetIndent}${reindented}`;
  } else {
    const lineStartBeforeClose = source.lastIndexOf('\n', Math.max(0, insertPos - 1)) + 1;
    if (source.slice(lineStartBeforeClose, insertPos).trim().length === 0) {
      insertPos = lineStartBeforeClose;
      insertedBlock = `${targetIndent}${reindented}\n`;
    } else {
      insertedBlock = `\n${targetIndent}${reindented}\n`;
    }
  }

  if (insertPos <= removeStart) {
    return (
      source.slice(0, insertPos) +
      insertedBlock +
      source.slice(insertPos, removeStart) +
      source.slice(removeEnd)
    );
  }
  if (insertPos >= removeEnd) {
    return (
      source.slice(0, removeStart) +
      source.slice(removeEnd, insertPos) +
      insertedBlock +
      source.slice(insertPos)
    );
  }
  return source;
}
