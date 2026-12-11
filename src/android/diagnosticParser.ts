import * as path from 'path';

export interface ParsedDiagnostic {
  filePath: string;
  line: number; // 1-based
  column: number; // 1-based
  severity: 'error' | 'warning';
  message: string;
  source: 'kotlinc' | 'javac' | 'aapt2';
}

export function parseGradleDiagnostics(output: string, workspaceRoot?: string): ParsedDiagnostic[] {
  const results: ParsedDiagnostic[] = [];
  const seen = new Set<string>();
  const lines = output.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Kotlin compiler format: e: file:///path/File.kt:42:10 Unresolved reference: foo
    // or older format: e: /path/File.kt: (42, 10): message
    let m = line.match(/^([ew]):\s+(file:\/\/)?(.+?):(\d+):(\d+)\s+(.+)$/);
    if (m) {
      const severity = m[1] === 'e' ? 'error' : 'warning';
      const filePath = normalizeDiagnosticPath(m[3], workspaceRoot, Boolean(m[2]));
      const item: ParsedDiagnostic = {
        filePath,
        line: Number(m[4]),
        column: Number(m[5]),
        severity,
        message: m[6].trim(),
        source: 'kotlinc',
      };
      addUnique(results, seen, item);
      continue;
    }

    m = line.match(/^([ew]):\s+(file:\/\/)?(.+?):\s*\((\d+),\s*(\d+)\):\s*(.+)$/);
    if (m) {
      const severity = m[1] === 'e' ? 'error' : 'warning';
      const filePath = normalizeDiagnosticPath(m[3], workspaceRoot, Boolean(m[2]));
      const item: ParsedDiagnostic = {
        filePath,
        line: Number(m[4]),
        column: Number(m[5]),
        severity,
        message: m[6].trim(),
        source: 'kotlinc',
      };
      addUnique(results, seen, item);
      continue;
    }

    // Java compiler format: /path/File.java:12: error: ';' expected
    m = line.match(/^(.+?\.java):(\d+):\s+(error|warning):\s+(.+)$/);
    if (m) {
      const item: ParsedDiagnostic = {
        filePath: normalizeDiagnosticPath(m[1], workspaceRoot),
        line: Number(m[2]),
        column: 1,
        severity: m[3] === 'error' ? 'error' : 'warning',
        message: m[4].trim(),
        source: 'javac',
      };
      addUnique(results, seen, item);
      continue;
    }

    // AAPT2 XML error format: /path/activity_main.xml:15: AAPT: error: attribute ...
    m = line.match(/^(.+?\.xml):(\d+)(?::(\d+))?:\s+(?:AAPT:\s+)?(error|warning):\s+(.+)$/i);
    if (m) {
      const item: ParsedDiagnostic = {
        filePath: normalizeDiagnosticPath(m[1], workspaceRoot),
        line: Number(m[2]),
        column: m[3] ? Number(m[3]) : 1,
        severity: m[4].toLowerCase() === 'error' ? 'error' : 'warning',
        message: m[5].trim(),
        source: 'aapt2',
      };
      addUnique(results, seen, item);
    }
  }

  return results;
}

function normalizeDiagnosticPath(rawPath: string, workspaceRoot?: string, isFileUri = false): string {
  let cleaned = rawPath.trim();
  if (isFileUri) {
    try {
      cleaned = decodeURIComponent(cleaned);
    } catch {
      // Keep raw string if URI decoding fails
    }
  }
  cleaned = cleaned.replace(/^\/([A-Za-z]:[\\/])/, '$1');
  if (/^[A-Za-z]:[\\/]/.test(cleaned)) {
    return path.win32.normalize(cleaned);
  }
  if (path.isAbsolute(cleaned) || !workspaceRoot) {
    return cleaned;
  }
  return path.join(workspaceRoot, cleaned);
}

function addUnique(list: ParsedDiagnostic[], seen: Set<string>, item: ParsedDiagnostic): void {
  const key = `${item.filePath}:${item.line}:${item.column}:${item.severity}:${item.message}`;
  if (!seen.has(key)) {
    seen.add(key);
    list.push(item);
  }
}

