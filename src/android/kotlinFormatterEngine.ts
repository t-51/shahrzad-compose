export interface KotlinFormatOptions {
  indentSize?: number;
  insertSpaces?: boolean;
}

interface DelimiterFrame {
  ch: '{' | '(' | '[';
  baseIndent: number;
  childIndent: number;
}

interface LexedLine {
  normalizedCode: string;
  leadingClosers: string[];
  unmatchedOpens: Array<'{' | '(' | '['>;
  endsWithContinuation: boolean;
  startsWithChainOrOp: boolean;
  inRawStringAfter: boolean;
  blockCommentDepthAfter: number;
}

function makeIndent(levels: number, indentSize: number, insertSpaces: boolean): string {
  if (levels <= 0) return '';
  return insertSpaces ? ' '.repeat(levels * indentSize) : '\t'.repeat(levels);
}

function isCloserFor(openCh: '{' | '(' | '[', closeCh: string): boolean {
  return (
    (openCh === '{' && closeCh === '}') ||
    (openCh === '(' && closeCh === ')') ||
    (openCh === '[' && closeCh === ']')
  );
}

/**
 * Normalizes spacing outside strings/comments and computes delimiter balance for one line.
 */
function lexAndNormalizeLine(
  trimmedLine: string,
  inRawStringStart: boolean,
  blockCommentDepthStart: number
): LexedLine {
  let i = 0;
  let inRawString = inRawStringStart;
  let blockCommentDepth = blockCommentDepthStart;
  let out = '';
  let codeOnly = '';

  const n = trimmedLine.length;
  while (i < n) {
    if (inRawString) {
      if (trimmedLine.startsWith('"""', i)) {
        out += '"""';
        inRawString = false;
        i += 3;
      } else {
        out += trimmedLine[i];
        i++;
      }
      continue;
    }

    if (blockCommentDepth > 0) {
      if (trimmedLine.startsWith('/*', i)) {
        out += '/*';
        blockCommentDepth++;
        i += 2;
      } else if (trimmedLine.startsWith('*/', i)) {
        out += '*/';
        blockCommentDepth--;
        i += 2;
      } else {
        out += trimmedLine[i];
        i++;
      }
      continue;
    }

    // Line comment
    if (trimmedLine.startsWith('//', i)) {
      out += trimmedLine.slice(i);
      break;
    }

    // Block comment start
    if (trimmedLine.startsWith('/*', i)) {
      out += '/*';
      blockCommentDepth++;
      i += 2;
      continue;
    }

    // Triple-quoted raw string
    if (trimmedLine.startsWith('"""', i)) {
      out += '"""';
      codeOnly += '""';
      inRawString = true;
      i += 3;
      continue;
    }

    // Double-quoted string
    if (trimmedLine[i] === '"') {
      let s = '"';
      i++;
      while (i < n) {
        const ch = trimmedLine[i];
        s += ch;
        i++;
        if (ch === '\\' && i < n) {
          s += trimmedLine[i];
          i++;
        } else if (ch === '"') {
          break;
        }
      }
      out += s;
      codeOnly += '""';
      continue;
    }

    // Char literal
    if (trimmedLine[i] === "'") {
      let s = "'";
      i++;
      while (i < n) {
        const ch = trimmedLine[i];
        s += ch;
        i++;
        if (ch === '\\' && i < n) {
          s += trimmedLine[i];
          i++;
        } else if (ch === "'") {
          break;
        }
      }
      out += s;
      codeOnly += "''";
      continue;
    }

    const ch = trimmedLine[i];

    // Normalize space after comma: `Color(185,33,72)` -> `Color(185, 33, 72)`
    if (ch === ',') {
      out += ',';
      codeOnly += ',';
      if (i + 1 < n && trimmedLine[i + 1] !== ' ' && trimmedLine[i + 1] !== '\t') {
        out += ' ';
      }
      i++;
      continue;
    }

    // Normalize space after colon for types/params (`modifier:Modifier` -> `modifier: Modifier`)
    // Avoid `::`, `?:`, or trailing colon before space/end
    if (ch === ':') {
      const prev = i > 0 ? trimmedLine[i - 1] : '';
      const next = i + 1 < n ? trimmedLine[i + 1] : '';
      out += ':';
      codeOnly += ':';
      if (
        prev !== ':' &&
        prev !== '?' &&
        next !== ':' &&
        next !== ' ' &&
        next !== '\t' &&
        next !== ''
      ) {
        out += ' ';
      }
      i++;
      continue;
    }

    // Ensure single space before `{` after `)` or identifier/keyword (`fun foo(){` -> `fun foo() {`)
    if (ch === '{') {
      if (out.length > 0 && /[A-Za-z0-9_)\]]$/.test(out)) {
        out += ' {';
      } else {
        out += '{';
      }
      codeOnly += '{';
      i++;
      continue;
    }

    out += ch;
    codeOnly += ch;
    i++;
  }

  const trimmedCode = codeOnly.trim();
  const leadingClosers: string[] = [];
  for (let k = 0; k < trimmedCode.length; k++) {
    const c = trimmedCode[k];
    if (c === '}' || c === ')' || c === ']') {
      leadingClosers.push(c);
    } else if (!/\s/.test(c)) {
      break;
    }
  }

  // Track unmatched opens left on this line (after cancelling in-line open/close pairs)
  const lineStack: Array<'{' | '(' | '['> = [];
  let leadingConsumed = 0;
  for (let k = 0; k < trimmedCode.length; k++) {
    const c = trimmedCode[k];
    if (leadingConsumed < leadingClosers.length && (c === '}' || c === ')' || c === ']')) {
      leadingConsumed++;
      continue;
    }
    if (c === '{' || c === '(' || c === '[') {
      lineStack.push(c);
    } else if (c === '}' || c === ')' || c === ']') {
      if (lineStack.length > 0 && isCloserFor(lineStack[lineStack.length - 1], c)) {
        lineStack.pop();
      }
    }
  }

  const endsWithContinuation =
    /(?:=|\|\||&&|\+|-|\*|\/|\?:|\.|->)$/.test(trimmedCode) &&
    !trimmedCode.endsWith('++') &&
    !trimmedCode.endsWith('--');

  const startsWithChainOrOp =
    /^(?:\.|\?\.|\?:|&&|\|\||:|\+|-|\*|\/)/.test(trimmedCode) &&
    !trimmedCode.startsWith('...') &&
    !trimmedCode.startsWith('..');

  return {
    normalizedCode: out.replace(/[ \t]+$/, ''),
    leadingClosers,
    unmatchedOpens: lineStack,
    endsWithContinuation,
    startsWithChainOrOp,
    inRawStringAfter: inRawString,
    blockCommentDepthAfter: blockCommentDepth,
  };
}

export function formatKotlinCode(source: string, options: KotlinFormatOptions = {}): string {
  const indentSize = options.indentSize ?? 4;
  const insertSpaces = options.insertSpaces ?? true;
  const eol = source.includes('\r\n') ? '\r\n' : '\n';

  const rawLines = source.split(/\r?\n/);
  const stack: DelimiterFrame[] = [];
  const formattedLines: string[] = [];

  let inRawString = false;
  let blockCommentDepth = 0;
  let prevWasContinuation = false;
  let consecutiveBlanks = 0;

  for (let idx = 0; idx < rawLines.length; idx++) {
    const rawLine = rawLines[idx];

    // Preserve raw multiline string interior verbatim
    if (inRawString) {
      const lexed = lexAndNormalizeLine(rawLine, true, blockCommentDepth);
      formattedLines.push(rawLine.replace(/[ \t]+$/, ''));
      inRawString = lexed.inRawStringAfter;
      blockCommentDepth = lexed.blockCommentDepthAfter;
      consecutiveBlanks = 0;
      continue;
    }

    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      consecutiveBlanks++;
      if (consecutiveBlanks <= 1 && formattedLines.length > 0) {
        formattedLines.push('');
      }
      continue;
    }
    consecutiveBlanks = 0;

    // Inside block comment / KDoc
    if (blockCommentDepth > 0) {
      const baseIndent = stack.length > 0 ? stack[stack.length - 1].childIndent : 0;
      const lexed = lexAndNormalizeLine(trimmed, false, blockCommentDepth);
      const prefix = makeIndent(baseIndent, indentSize, insertSpaces);
      const commentLine = trimmed.startsWith('*') ? `${prefix} ${trimmed}` : `${prefix}${trimmed}`;
      formattedLines.push(commentLine);
      inRawString = lexed.inRawStringAfter;
      blockCommentDepth = lexed.blockCommentDepthAfter;
      continue;
    }

    const lexed = lexAndNormalizeLine(trimmed, false, 0);

    // Pop any leading closing delimiters (`}`, `)`, `]`, `))`, `).apply {`)
    let poppedBaseIndent: number | undefined;
    for (const closeCh of lexed.leadingClosers) {
      for (let s = stack.length - 1; s >= 0; s--) {
        if (isCloserFor(stack[s].ch, closeCh)) {
          poppedBaseIndent = stack[s].baseIndent;
          stack.splice(s);
          break;
        }
      }
    }

    let lineIndent: number;
    if (poppedBaseIndent !== undefined) {
      lineIndent = poppedBaseIndent;
    } else {
      lineIndent = stack.length > 0 ? stack[stack.length - 1].childIndent : 0;
    }

    // Apply single-level continuation indent (never stack recursively)
    const addContinuation =
      poppedBaseIndent === undefined && (prevWasContinuation || lexed.startsWithChainOrOp);
    const effectiveIndent = lineIndent + (addContinuation ? 1 : 0);

    formattedLines.push(
      `${makeIndent(effectiveIndent, indentSize, insertSpaces)}${lexed.normalizedCode}`
    );

    // Push unmatched opening delimiters on this line.
    // Crucial Android Studio rule: multiple opens on the same line (e.g. `setColors(listOf(`)
    // share the same `childIndent = effectiveIndent + 1` so nested args indent by 4 spaces, not 8.
    const nextChildIndent = effectiveIndent + 1;
    for (const openCh of lexed.unmatchedOpens) {
      stack.push({
        ch: openCh,
        baseIndent: effectiveIndent,
        childIndent: nextChildIndent,
      });
    }

    inRawString = lexed.inRawStringAfter;
    blockCommentDepth = lexed.blockCommentDepthAfter;
    prevWasContinuation = lexed.unmatchedOpens.length === 0 && lexed.endsWithContinuation;
  }

  while (formattedLines.length > 0 && formattedLines[formattedLines.length - 1] === '') {
    formattedLines.pop();
  }

  return formattedLines.join(eol) + eol;
}

