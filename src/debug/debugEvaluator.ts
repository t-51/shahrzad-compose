export type AccessPathSegment =
  | { kind: 'ident'; name: string }
  | { kind: 'index'; index: number };

const PRIMITIVE_JNI_NAMES: Record<string, string> = {
  B: 'Byte',
  C: 'Char',
  D: 'Double',
  F: 'Float',
  I: 'Int',
  J: 'Long',
  S: 'Short',
  V: 'Unit',
  Z: 'Boolean',
};

/** Converts a JNI type signature (e.g. `I`, `Ljava/lang/String;`, `[I`) into a readable Kotlin name. */
export function formatJniSignature(signature: string): string {
  if (!signature) return 'Any';
  let dims = 0;
  let idx = 0;
  while (signature[idx] === '[') {
    dims++;
    idx++;
  }
  const base = signature.slice(idx);
  let baseName: string;
  if (PRIMITIVE_JNI_NAMES[base]) {
    if (dims === 1) {
      return `${PRIMITIVE_JNI_NAMES[base]}Array`;
    }
    baseName = PRIMITIVE_JNI_NAMES[base];
  } else if (base.startsWith('L') && base.endsWith(';')) {
    const fqn = base.slice(1, -1).replace(/\//g, '.');
    const lastDot = fqn.lastIndexOf('.');
    baseName = lastDot >= 0 ? fqn.slice(lastDot + 1) : fqn;
  } else {
    baseName = base;
  }

  let wrapped = baseName;
  for (let i = 0; i < dims; i++) {
    wrapped = `Array<${wrapped}>`;
  }
  return wrapped;
}

/** Parses expressions like `user.items[0].title` into property/index lookup segments. */
export function parseAccessPath(expr: string): AccessPathSegment[] | undefined {
  const cleaned = expr.trim();
  if (!cleaned) return undefined;

  const segments: AccessPathSegment[] = [];
  let i = 0;
  while (i < cleaned.length) {
    if (cleaned[i] === '.') {
      i++;
      if (i >= cleaned.length) return undefined;
    }
    if (cleaned[i] === '[') {
      const closeIdx = cleaned.indexOf(']', i + 1);
      if (closeIdx < 0) return undefined;
      const rawIdx = cleaned.slice(i + 1, closeIdx).trim();
      if (!/^\d+$/.test(rawIdx)) return undefined;
      segments.push({ kind: 'index', index: Number(rawIdx) });
      i = closeIdx + 1;
      continue;
    }

    const rest = cleaned.slice(i);
    const identMatch = rest.match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
    if (!identMatch) return undefined;
    segments.push({ kind: 'ident', name: identMatch[0] });
    i += identMatch[0].length;
  }

  return segments.length > 0 ? segments : undefined;
}

/** Evaluates a breakpoint hit-count condition (`3`, `>= 3`, `> 2`, `<= 5`, `< 4`, `% 5`, `% 5 == 0`). */
export function matchesHitCondition(hitCount: number, hitCondition: string): boolean {
  const trimmed = hitCondition.trim();
  if (!trimmed) return true;

  const modMatch = trimmed.match(/^%\s*(\d+)(?:\s*==\s*(\d+))?$/);
  if (modMatch) {
    const divisor = Number(modMatch[1]);
    const remTarget = modMatch[2] ? Number(modMatch[2]) : 0;
    return divisor > 0 && hitCount % divisor === remTarget;
  }

  const opMatch = trimmed.match(/^(>=|<=|==|>|<)?\s*(\d+)$/);
  if (!opMatch) return true;
  const op = opMatch[1] ?? '==';
  const target = Number(opMatch[2]);
  switch (op) {
    case '>=':
      return hitCount >= target;
    case '<=':
      return hitCount <= target;
    case '>':
      return hitCount > target;
    case '<':
      return hitCount < target;
    default:
      return hitCount === target;
  }
}

type CondToken =
  | { type: 'op'; value: '||' | '&&' | '==' | '!=' | '>=' | '<=' | '>' | '<' | '!' | '(' | ')' }
  | { type: 'literal'; value: string | number | boolean | null }
  | { type: 'path'; value: string };

function tokenizeCondition(expr: string): CondToken[] {
  const tokens: CondToken[] = [];
  let i = 0;

  while (i < expr.length) {
    if (/\s/.test(expr[i])) {
      i++;
      continue;
    }

    const two = expr.slice(i, i + 2);
    if (two === '||' || two === '&&' || two === '==' || two === '!=' || two === '>=' || two === '<=') {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }

    const one = expr[i];
    if (one === '!' || one === '>' || one === '<' || one === '(' || one === ')') {
      tokens.push({ type: 'op', value: one });
      i++;
      continue;
    }

    if (one === '"' || one === "'") {
      const quote = one;
      i++;
      let str = '';
      while (i < expr.length && expr[i] !== quote) {
        if (expr[i] === '\\' && i + 1 < expr.length) {
          str += expr[i + 1];
          i += 2;
        } else {
          str += expr[i];
          i++;
        }
      }
      if (i < expr.length && expr[i] === quote) i++;
      tokens.push({ type: 'literal', value: str });
      continue;
    }

    const numMatch = expr.slice(i).match(/^-?\d+(?:\.\d+)?/);
    if (numMatch) {
      tokens.push({ type: 'literal', value: Number(numMatch[0]) });
      i += numMatch[0].length;
      continue;
    }

    const pathMatch = expr.slice(i).match(/^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*|\[\d+\])*/);
    if (pathMatch) {
      const raw = pathMatch[0];
      if (raw === 'true') tokens.push({ type: 'literal', value: true });
      else if (raw === 'false') tokens.push({ type: 'literal', value: false });
      else if (raw === 'null') tokens.push({ type: 'literal', value: null });
      else tokens.push({ type: 'path', value: raw });
      i += raw.length;
      continue;
    }

    throw new Error(`Unexpected token in condition near "${expr.slice(i, i + 10)}"`);
  }

  return tokens;
}

/**
 * Evaluates a conditional breakpoint expression supporting `||`, `&&`, `!`,
 * comparisons (`==`, `!=`, `>=`, `<=`, `>`, `<`), literals, and dotted/indexed paths.
 */
export async function evaluateConditionExpression(
  expr: string,
  resolvePath: (path: string) => Promise<unknown>
): Promise<boolean> {
  const trimmed = expr.trim();
  if (!trimmed) return true;

  const tokens = tokenizeCondition(trimmed);
  let cursor = 0;

  const peek = () => tokens[cursor];
  const consume = () => tokens[cursor++];

  const toComparable = (v: unknown): unknown => (typeof v === 'bigint' ? Number(v) : v);

  const isTruthy = (v: unknown): boolean => {
    if (v === null || v === undefined || v === false || v === 0 || v === 0n || v === '') {
      return false;
    }
    return true;
  };

  const parsePrimary = async (): Promise<unknown> => {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end of condition');
    if (tok.type === 'op' && tok.value === '(') {
      consume();
      const val = await parseOr();
      const close = consume();
      if (!close || close.type !== 'op' || close.value !== ')') {
        throw new Error('Missing closing parenthesis');
      }
      return val;
    }
    if (tok.type === 'literal') {
      consume();
      return tok.value;
    }
    if (tok.type === 'path') {
      consume();
      return resolvePath(tok.value);
    }
    throw new Error('Unexpected token in expression');
  };

  const parseUnary = async (): Promise<unknown> => {
    const tok = peek();
    if (tok && tok.type === 'op' && tok.value === '!') {
      consume();
      return !isTruthy(await parseUnary());
    }
    return parsePrimary();
  };

  const parseComparison = async (): Promise<unknown> => {
    let left = await parseUnary();
    const tok = peek();
    if (
      tok &&
      tok.type === 'op' &&
      (tok.value === '==' ||
        tok.value === '!=' ||
        tok.value === '>=' ||
        tok.value === '<=' ||
        tok.value === '>' ||
        tok.value === '<')
    ) {
      consume();
      const right = await parseUnary();
      const l = toComparable(left);
      const r = toComparable(right);
      switch (tok.value) {
        case '==':
          return l === r;
        case '!=':
          return l !== r;
        case '>=':
          return Number(l) >= Number(r);
        case '<=':
          return Number(l) <= Number(r);
        case '>':
          return Number(l) > Number(r);
        case '<':
          return Number(l) < Number(r);
      }
    }
    return left;
  };

  const parseAnd = async (): Promise<unknown> => {
    let left = await parseComparison();
    while (peek()?.type === 'op' && peek()?.value === '&&') {
      consume();
      const right = await parseComparison();
      left = isTruthy(left) && isTruthy(right);
    }
    return left;
  };

  const parseOr = async (): Promise<unknown> => {
    let left = await parseAnd();
    while (peek()?.type === 'op' && peek()?.value === '||') {
      consume();
      const right = await parseAnd();
      left = isTruthy(left) || isTruthy(right);
    }
    return left;
  };

  return isTruthy(await parseOr());
}

/** Interpolates `{expr}` placeholders inside logpoint messages sequentially. */
export async function interpolateLogMessage(
  template: string,
  resolveExpr: (expr: string) => Promise<string>
): Promise<string> {
  const regex = /\{([^{}]+)\}/g;
  let out = '';
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(template)) !== null) {
    out += template.slice(lastIdx, m.index);
    const expr = m[1].trim();
    out += await resolveExpr(expr);
    lastIdx = m.index + m[0].length;
  }
  out += template.slice(lastIdx);
  return out;
}

/** Parses a literal entered by the user during live `setVariable` editing. */
export function parseLiteralForTag(
  rawValue: string,
  tag: number
): { ok: true; value: number | bigint | boolean | string | null } | { ok: false; error: string } {
  const trimmed = rawValue.trim();

  switch (tag) {
    case 90: {
      // 'Z' boolean
      if (trimmed === 'true') return { ok: true, value: true };
      if (trimmed === 'false') return { ok: true, value: false };
      return { ok: false, error: 'Expected true or false' };
    }
    case 66: // 'B' byte
    case 83: // 'S' short
    case 73: {
      // 'I' int
      if (!/^-?\d+$/.test(trimmed)) return { ok: false, error: 'Expected integer literal' };
      const num = Number.parseInt(trimmed, 10);
      if (!Number.isSafeInteger(num)) return { ok: false, error: 'Integer out of range' };
      return { ok: true, value: num };
    }
    case 74: {
      // 'J' long
      const cleanLong = trimmed.replace(/[lL]$/, '');
      if (!/^-?\d+$/.test(cleanLong)) return { ok: false, error: 'Expected Long integer literal' };
      return { ok: true, value: BigInt(cleanLong) };
    }
    case 70: // 'F' float
    case 68: {
      // 'D' double
      const cleanFloat = trimmed.replace(/[fFdD]$/, '');
      const num = Number(cleanFloat);
      if (!Number.isFinite(num) || cleanFloat.length === 0) {
        return { ok: false, error: 'Expected floating-point number' };
      }
      return { ok: true, value: num };
    }
    case 67: {
      // 'C' char
      const charMatch = trimmed.match(/^'(.)'$/);
      if (charMatch) return { ok: true, value: charMatch[1].charCodeAt(0) };
      if (trimmed.length === 1) return { ok: true, value: trimmed.charCodeAt(0) };
      return { ok: false, error: "Expected character literal (e.g. 'a')" };
    }
    default: {
      if (trimmed === 'null') return { ok: true, value: null };
      if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
        return { ok: true, value: trimmed.slice(1, -1) };
      }
      return { ok: true, value: trimmed };
    }
  }
}

