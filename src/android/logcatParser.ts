export type LogcatLevel = 'V' | 'D' | 'I' | 'W' | 'E' | 'A';

export interface StackTraceLocation {
  fileName: string;
  line: number;
  raw: string;
}

export interface LogcatEntry {
  id: number;
  timestamp: string;
  pid: string;
  tid: string;
  level: LogcatLevel;
  tag: string;
  message: string;
  location?: StackTraceLocation;
}

export interface LogcatFilter {
  minLevel: LogcatLevel;
  query: string;
  isRegex?: boolean;
  pidFilter?: string;
}

const LEVEL_ORDER: Record<LogcatLevel, number> = {
  V: 0,
  D: 1,
  I: 2,
  W: 3,
  E: 4,
  A: 5,
};

let nextEntryId = 1;

export function extractStackTraceLocation(message: string): StackTraceLocation | undefined {
  const m = message.match(/\(([A-Za-z0-9_.$]+\.(?:kt|java)):(\d+)\)/);
  if (!m) return undefined;
  return {
    fileName: m[1],
    line: Number(m[2]),
    raw: m[0],
  };
}

export function parseLogcatLine(rawLine: string): LogcatEntry | undefined {
  const line = rawLine.replace(/\r$/, '');
  if (!line || line.startsWith('--------- beginning of')) return undefined;

  // Format: 11-25 15:40:12.345  1234  5678 D MyTag   : Message text
  const m = line.match(
    /^(\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d{3})\s+(\d+)\s+(\d+)\s+([VDIWEAF])\s+(.*?):\s?(.*)$/
  );
  if (m) {
    const rawLevel = m[4] === 'F' ? 'A' : (m[4] as LogcatLevel);
    const message = m[6];
    return {
      id: nextEntryId++,
      timestamp: m[1],
      pid: m[2],
      tid: m[3],
      level: rawLevel,
      tag: m[5].trim(),
      message,
      location: extractStackTraceLocation(message),
    };
  }

  // Fallback for continuation or non-standard lines
  return {
    id: nextEntryId++,
    timestamp: '',
    pid: '',
    tid: '',
    level: 'I',
    tag: 'logcat',
    message: line,
    location: extractStackTraceLocation(line),
  };
}

export function filterLogcatEntries(entries: LogcatEntry[], filter: LogcatFilter): LogcatEntry[] {
  const minRank = LEVEL_ORDER[filter.minLevel] ?? 0;
  const trimmedQuery = filter.query.trim();
  let regex: RegExp | undefined;
  if (trimmedQuery && filter.isRegex) {
    try {
      regex = new RegExp(trimmedQuery, 'i');
    } catch {
      regex = undefined;
    }
  }
  const lowerQuery = trimmedQuery.toLowerCase();

  return entries.filter((e) => {
    if ((LEVEL_ORDER[e.level] ?? 0) < minRank) return false;
    if (filter.pidFilter && e.pid && e.pid !== filter.pidFilter) return false;
    if (!trimmedQuery) return true;
    if (regex) {
      return regex.test(e.tag) || regex.test(e.message);
    }
    return e.tag.toLowerCase().includes(lowerQuery) || e.message.toLowerCase().includes(lowerQuery);
  });
}

