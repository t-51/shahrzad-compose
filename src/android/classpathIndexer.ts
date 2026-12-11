import * as fs from 'fs';
import * as path from 'path';
import { KLS_CLASSPATH_WIN_DATA_FILE, parseKlsClasspathScript, parseKlsClasspathWindowsData } from '../lsp/androidWorkspaceModel';
import { ANDROID_IMPORT_CATALOG, AndroidImportSymbol } from './resourceIndexer';

export interface ImportCompletionEntry {
  label: string;
  kind: 'package' | 'symbol';
  fqn: string;
  detail: string;
}

const EOCD_SIGNATURE = 0x06054b50;
const CEN_SIGNATURE = 0x02014b50;
const MAX_EOCD_SCAN = 65_557;

/**
 * Reads `.class` entry names directly from a JAR/ZIP Central Directory without
 * decompressing entries, skipping `META-INF`, metadata classes, and `$` inner classes.
 */
export function readJarClassEntries(jarPath: string): string[] {
  let fd: number | undefined;
  try {
    const stat = fs.statSync(jarPath);
    if (!stat.isFile() || stat.size < 22) return [];

    fd = fs.openSync(jarPath, 'r');
    const tailLen = Math.min(stat.size, MAX_EOCD_SCAN);
    const tailOffset = stat.size - tailLen;
    const tail = Buffer.allocUnsafe(tailLen);
    fs.readSync(fd, tail, 0, tailLen, tailOffset);

    let eocdPos = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIGNATURE) {
        const commentLen = tail.readUInt16LE(i + 20);
        if (i + 22 + commentLen <= tailLen) {
          eocdPos = i;
          break;
        }
      }
    }
    if (eocdPos < 0) return [];

    const totalEntries = tail.readUInt16LE(eocdPos + 10);
    const cdSize = tail.readUInt32LE(eocdPos + 12);
    const cdOffset = tail.readUInt32LE(eocdPos + 16);
    if (cdSize === 0 || cdSize > stat.size || cdOffset + cdSize > stat.size) {
      return [];
    }

    const cdBuf = Buffer.allocUnsafe(cdSize);
    fs.readSync(fd, cdBuf, 0, cdSize, cdOffset);

    const results: string[] = [];
    let pos = 0;
    for (let count = 0; count < totalEntries && pos + 46 <= cdBuf.length; count++) {
      if (cdBuf.readUInt32LE(pos) !== CEN_SIGNATURE) break;
      const nameLen = cdBuf.readUInt16LE(pos + 28);
      const extraLen = cdBuf.readUInt16LE(pos + 30);
      const commentLen = cdBuf.readUInt16LE(pos + 32);
      const nameEnd = pos + 46 + nameLen;
      if (nameEnd > cdBuf.length) break;

      const entryName = cdBuf.toString('utf8', pos + 46, nameEnd);
      pos = nameEnd + extraLen + commentLen;

      if (!entryName.endsWith('.class')) continue;
      if (entryName.startsWith('META-INF/')) continue;
      if (entryName.includes('$')) continue;
      const base = entryName.slice(entryName.lastIndexOf('/') + 1);
      if (base === 'module-info.class' || base === 'package-info.class') continue;

      results.push(entryName);
    }
    return results;
  } catch {
    return [];
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error
      }
    }
  }
}

interface JarCacheEntry {
  mtimeMs: number;
  symbols: AndroidImportSymbol[];
}

const jarSymbolCache = new Map<string, JarCacheEntry>();

/** Extracts importable top-level class/object symbols from a `.jar` file (cached by mtime). */
export function indexJarSymbols(jarPath: string): AndroidImportSymbol[] {
  let mtimeMs = 0;
  try {
    const stat = fs.statSync(jarPath);
    if (!stat.isFile()) return [];
    mtimeMs = stat.mtimeMs;
    const cached = jarSymbolCache.get(jarPath);
    if (cached && cached.mtimeMs === mtimeMs) {
      return cached.symbols;
    }
  } catch {
    return [];
  }

  const entries = readJarClassEntries(jarPath);
  const category = path.basename(jarPath);
  const seenFqn = new Set<string>();
  const symbols: AndroidImportSymbol[] = [];

  for (const entry of entries) {
    const withoutExt = entry.slice(0, -'.class'.length);
    const fqn = withoutExt.replace(/\//g, '.');
    const lastDot = fqn.lastIndexOf('.');
    const pkg = lastDot >= 0 ? fqn.slice(0, lastDot) : '';
    const rawName = lastDot >= 0 ? fqn.slice(lastDot + 1) : fqn;

    if (!rawName || rawName.length < 2) continue;

    // Strip `Kt` suffix on Kotlin file facades in Material Icons / Compose / Navigation packages
    const isIconFacade =
      pkg.startsWith('androidx.compose.material.icons.') &&
      rawName.endsWith('Kt') &&
      rawName.length > 2;

    const cleanName = isIconFacade ? rawName.slice(0, -2) : rawName;
    const cleanFqn = pkg ? `${pkg}.${cleanName}` : cleanName;
    if (!seenFqn.has(cleanFqn)) {
      seenFqn.add(cleanFqn);
      symbols.push({ symbol: cleanName, fqn: cleanFqn, category });
    }
  }

  jarSymbolCache.set(jarPath, { mtimeMs, symbols });
  return symbols;
}

/** Recursively indexes top-level Kotlin symbols declared inside the workspace source roots. */
export function indexWorkspaceKotlinSymbols(
  sourceRoots: string[],
  maxFiles = 400
): AndroidImportSymbol[] {
  const ktFiles: string[] = [];

  const walk = (dir: string, depth: number) => {
    if (depth > 8 || ktFiles.length >= maxFiles || !fs.existsSync(dir)) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (ktFiles.length >= maxFiles) break;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'build' && !e.name.startsWith('.')) {
          walk(full, depth + 1);
        }
      } else if (e.isFile() && e.name.endsWith('.kt')) {
        ktFiles.push(full);
      }
    }
  };

  for (const root of sourceRoots) {
    walk(root, 0);
  }

  const seenFqn = new Set<string>();
  const symbols: AndroidImportSymbol[] = [];
  const declRegex =
    /^(?:@(?:Composable|[A-Za-z0-9_]+)\s+)*(?:(?:public|internal|open|abstract|sealed|data|enum|annotation|value|inline|suspend)\s+)*(?:class|interface|object|fun|val|var|typealias)\s+([A-Za-z_][A-Za-z0-9_]*)/gm;

  for (const file of ktFiles) {
    let content = '';
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const pkgMatch = content.match(/^\s*package\s+([A-Za-z0-9_.]+)/m);
    const pkg = pkgMatch?.[1]?.trim();
    if (!pkg) continue;

    declRegex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = declRegex.exec(content)) !== null) {
      const symbol = m[1];
      const fqn = `${pkg}.${symbol}`;
      if (!seenFqn.has(fqn)) {
        seenFqn.add(fqn);
        symbols.push({
          symbol,
          fqn,
          category: 'Project Source',
          detail: path.basename(file),
        });
      }
    }
  }

  return symbols;
}

/** Collects synced Android/Gradle classpath JAR paths from workspace.json and kls-classpath files. */
export function collectWorkspaceClasspathJars(workspaceRoot: string): string[] {
  const seen = new Set<string>();
  const jars: string[] = [];
  const pushJar = (p: string) => {
    const trimmed = p.trim();
    if (!trimmed || seen.has(trimmed)) return;
    if (trimmed.toLowerCase().endsWith('.jar') && fs.existsSync(trimmed)) {
      seen.add(trimmed);
      jars.push(trimmed);
    }
  };

  const klsDataPath = path.join(workspaceRoot, KLS_CLASSPATH_WIN_DATA_FILE);
  if (fs.existsSync(klsDataPath)) {
    try {
      for (const j of parseKlsClasspathWindowsData(fs.readFileSync(klsDataPath, 'utf8'))) {
        pushJar(j);
      }
    } catch {
      // Ignore unreadable kls-classpath.txt
    }
  }

  for (const scriptName of ['kls-classpath', 'kls-classpath.bat']) {
    const scriptPath = path.join(workspaceRoot, scriptName);
    if (!fs.existsSync(scriptPath)) continue;
    try {
      for (const j of parseKlsClasspathScript(fs.readFileSync(scriptPath, 'utf8'))) {
        pushJar(j);
      }
    } catch {
      // Ignore unreadable kls-classpath script
    }
  }

  const wsJsonPath = path.join(workspaceRoot, 'workspace.json');
  if (fs.existsSync(wsJsonPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(wsJsonPath, 'utf8')) as {
        libraries?: Array<{ roots?: Array<{ path?: string; type?: string }> }>;
      };
      for (const lib of parsed.libraries ?? []) {
        for (const root of lib.roots ?? []) {
          if ((!root.type || root.type === 'CLASSES') && root.path) {
            pushJar(root.path);
          }
        }
      }
    } catch {
      // Ignore invalid workspace.json
    }
  }

  return jars;
}

/** Fast hierarchical package & symbol index across catalog, workspace Kotlin sources, and classpath JARs. */
export class ClasspathSymbolIndex {
  private readonly childrenByPackage = new Map<string, Map<string, ImportCompletionEntry>>();
  private readonly orderedSymbols: AndroidImportSymbol[] = [];
  private readonly seenFqns = new Set<string>();
  private readonly exactSymbolMap = new Map<string, AndroidImportSymbol[]>();

  constructor(workspaceSymbols: AndroidImportSymbol[], jarPaths: string[]) {
    for (const sym of ANDROID_IMPORT_CATALOG) {
      this.addSymbol(sym);
    }
    for (const sym of workspaceSymbols) {
      this.addSymbol(sym);
    }
    for (const jar of jarPaths) {
      for (const sym of indexJarSymbols(jar)) {
        this.addSymbol(sym);
      }
    }
  }

  private addSymbol(sym: AndroidImportSymbol): void {
    if (this.seenFqns.has(sym.fqn)) return;
    this.seenFqns.add(sym.fqn);
    this.orderedSymbols.push(sym);

    const exact = this.exactSymbolMap.get(sym.symbol) ?? [];
    exact.push(sym);
    this.exactSymbolMap.set(sym.symbol, exact);

    const segments = sym.fqn.split('.');
    for (let i = 0; i < segments.length; i++) {
      const parentPkg = segments.slice(0, i).join('.');
      const seg = segments[i];
      if (!seg) continue;
      let children = this.childrenByPackage.get(parentPkg);
      if (!children) {
        children = new Map<string, ImportCompletionEntry>();
        this.childrenByPackage.set(parentPkg, children);
      }

      const isLeaf = i === segments.length - 1;
      const existing = children.get(seg);
      if (!existing || isLeaf) {
        children.set(seg, {
          label: seg,
          kind: isLeaf ? 'symbol' : 'package',
          fqn: isLeaf ? sym.fqn : parentPkg ? `${parentPkg}.${seg}` : seg,
          detail: isLeaf ? `${sym.fqn} (${sym.category})` : `package ${parentPkg ? `${parentPkg}.${seg}` : seg}`,
        });
      }
    }
  }

  /** Completes next package segment or symbol on an `import <typedAfterImport>` line. */
  completeImportPath(typedAfterImport: string): ImportCompletionEntry[] {
    const lastDot = typedAfterImport.lastIndexOf('.');
    const parentPkg = lastDot >= 0 ? typedAfterImport.slice(0, lastDot) : '';
    const segmentPrefix = (lastDot >= 0 ? typedAfterImport.slice(lastDot + 1) : typedAfterImport).toLowerCase();

    const children = this.childrenByPackage.get(parentPkg);
    if (!children) return [];

    const matches: ImportCompletionEntry[] = [];
    for (const entry of children.values()) {
      if (!segmentPrefix || entry.label.toLowerCase().startsWith(segmentPrefix)) {
        matches.push(entry);
      }
    }

    return matches.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'package' ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
  }

  /** Searches auto-import symbol candidates matching a code word prefix (catalog/workspace first). */
  searchAutoImportSymbols(wordPrefix: string, limit = 60): AndroidImportSymbol[] {
    const q = wordPrefix.toLowerCase();
    if (!q) return [];
    const exactStarts: AndroidImportSymbol[] = [];
    const caseInsensitive: AndroidImportSymbol[] = [];

    for (const sym of this.orderedSymbols) {
      if (sym.symbol.startsWith(wordPrefix)) {
        exactStarts.push(sym);
      } else if (sym.symbol.toLowerCase().startsWith(q)) {
        caseInsensitive.push(sym);
      }
      if (exactStarts.length >= limit) break;
    }

    return [...exactStarts, ...caseInsensitive].slice(0, limit);
  }

  /** Looks up all exact symbol FQN matches across catalog, workspace sources, and JARs. */
  lookupExactSymbol(symbolName: string): AndroidImportSymbol[] {
    return this.exactSymbolMap.get(symbolName) ?? [];
  }
}

