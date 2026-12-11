import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

export interface KnownAndroidDependency {
  packagePrefix: string;
  group: string;
  artifact: string;
  fallbackVersion: string;
  usesComposeBom?: boolean;
  coordinateLabel: string;
  matchTokens: string[];
}

export const KNOWN_ANDROID_DEPENDENCIES: KnownAndroidDependency[] = [
  {
    packagePrefix: 'androidx.navigation',
    group: 'androidx.navigation',
    artifact: 'navigation-compose',
    fallbackVersion: '2.8.5',
    coordinateLabel: 'androidx.navigation:navigation-compose:2.8.5',
    matchTokens: [
      'navigation-compose',
      'navigation.compose',
      'navigation-fragment',
      'navigation.fragment',
      'navigation-runtime',
      'navigation.runtime',
      'navigation-ui',
    ],
  },
  {
    packagePrefix: 'androidx.compose.material.icons',
    group: 'androidx.compose.material',
    artifact: 'material-icons-extended',
    fallbackVersion: '1.7.6',
    usesComposeBom: true,
    coordinateLabel: 'androidx.compose.material:material-icons-extended',
    matchTokens: [
      'material-icons-extended',
      'material.icons.extended',
      'material-icons-core',
      'material.icons.core',
    ],
  },
  {
    packagePrefix: 'androidx.lifecycle.viewmodel.compose',
    group: 'androidx.lifecycle',
    artifact: 'lifecycle-viewmodel-compose',
    fallbackVersion: '2.8.7',
    coordinateLabel: 'androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7',
    matchTokens: ['lifecycle-viewmodel-compose', 'lifecycle.viewmodel.compose'],
  },
  {
    packagePrefix: 'androidx.lifecycle.compose',
    group: 'androidx.lifecycle',
    artifact: 'lifecycle-runtime-compose',
    fallbackVersion: '2.8.7',
    coordinateLabel: 'androidx.lifecycle:lifecycle-runtime-compose:2.8.7',
    matchTokens: ['lifecycle-runtime-compose', 'lifecycle.runtime.compose'],
  },
  {
    packagePrefix: 'androidx.room',
    group: 'androidx.room',
    artifact: 'room-ktx',
    fallbackVersion: '2.6.1',
    coordinateLabel: 'androidx.room:room-ktx:2.6.1',
    matchTokens: ['room-ktx', 'room.ktx', 'room-runtime', 'room.runtime'],
  },
  {
    packagePrefix: 'androidx.datastore',
    group: 'androidx.datastore',
    artifact: 'datastore-preferences',
    fallbackVersion: '1.1.1',
    coordinateLabel: 'androidx.datastore:datastore-preferences:1.1.1',
    matchTokens: ['datastore-preferences', 'datastore.preferences', 'datastore-core'],
  },
  {
    packagePrefix: 'androidx.work',
    group: 'androidx.work',
    artifact: 'work-runtime-ktx',
    fallbackVersion: '2.10.0',
    coordinateLabel: 'androidx.work:work-runtime-ktx:2.10.0',
    matchTokens: ['work-runtime-ktx', 'work.runtime.ktx', 'work-runtime'],
  },
  {
    packagePrefix: 'coil',
    group: 'io.coil-kt',
    artifact: 'coil-compose',
    fallbackVersion: '2.7.0',
    coordinateLabel: 'io.coil-kt:coil-compose:2.7.0',
    matchTokens: ['coil-compose', 'coil.compose', 'io.coil-kt:coil'],
  },
  {
    packagePrefix: 'retrofit2',
    group: 'com.squareup.retrofit2',
    artifact: 'retrofit',
    fallbackVersion: '2.11.0',
    coordinateLabel: 'com.squareup.retrofit2:retrofit:2.11.0',
    matchTokens: ['com.squareup.retrofit2', 'retrofit'],
  },
  {
    packagePrefix: 'kotlinx.serialization',
    group: 'org.jetbrains.kotlinx',
    artifact: 'kotlinx-serialization-json',
    fallbackVersion: '1.7.3',
    coordinateLabel: 'org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3',
    matchTokens: ['kotlinx-serialization-json', 'kotlinx.serialization.json'],
  },
  {
    packagePrefix: 'com.google.gson',
    group: 'com.google.code.gson',
    artifact: 'gson',
    fallbackVersion: '2.11.0',
    coordinateLabel: 'com.google.code.gson:gson:2.11.0',
    matchTokens: ['com.google.code.gson', 'gson'],
  },
  {
    packagePrefix: 'androidx.fragment',
    group: 'androidx.fragment',
    artifact: 'fragment-ktx',
    fallbackVersion: '1.8.5',
    coordinateLabel: 'androidx.fragment:fragment-ktx:1.8.5',
    matchTokens: ['fragment-ktx', 'fragment.ktx'],
  },
  {
    packagePrefix: 'androidx.recyclerview',
    group: 'androidx.recyclerview',
    artifact: 'recyclerview',
    fallbackVersion: '1.3.2',
    coordinateLabel: 'androidx.recyclerview:recyclerview:1.3.2',
    matchTokens: ['recyclerview'],
  },
  {
    packagePrefix: 'androidx.constraintlayout',
    group: 'androidx.constraintlayout',
    artifact: 'constraintlayout',
    fallbackVersion: '2.2.0',
    coordinateLabel: 'androidx.constraintlayout:constraintlayout:2.2.0',
    matchTokens: ['constraintlayout'],
  },
];

const SORTED_DEPS = [...KNOWN_ANDROID_DEPENDENCIES].sort(
  (a, b) => b.packagePrefix.length - a.packagePrefix.length
);

function hasTokenInBuildOrToml(
  token: string,
  buildGradleContent: string,
  libsVersionsTomlContent?: string
): boolean {
  const lowerGradle = buildGradleContent.toLowerCase();
  const lowerToken = token.toLowerCase();
  if (lowerGradle.includes(lowerToken)) return true;

  if (libsVersionsTomlContent) {
    const lowerToml = libsVersionsTomlContent.toLowerCase();
    // Match lines like: androidx-navigation-compose = { ... "navigation-compose" ... }
    const regex = new RegExp(`^\\s*([a-z0-9_-]+)\\s*=.*${escapeRegex(lowerToken)}`, 'gm');
    let m: RegExpExecArray | null;
    while ((m = regex.exec(lowerToml)) !== null) {
      const aliasDotted = m[1].replace(/-/g, '.');
      if (lowerGradle.includes(`libs.${aliasDotted}`) || lowerGradle.includes(`libs.${m[1]}`)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Checks whether an import path belongs to a known optional Android library that
 * is not yet declared in `build.gradle(.kts)` or `gradle/libs.versions.toml`.
 */
export function findMissingDependencyForImport(
  importPath: string,
  buildGradleContent: string,
  libsVersionsTomlContent?: string
): KnownAndroidDependency | undefined {
  const clean = importPath.trim();
  if (!clean) return undefined;

  const matched = SORTED_DEPS.find(
    (d) => clean === d.packagePrefix || clean.startsWith(`${d.packagePrefix}.`)
  );
  if (!matched) return undefined;

  const satisfied = matched.matchTokens.some((tok) =>
    hasTokenInBuildOrToml(tok, buildGradleContent, libsVersionsTomlContent)
  );
  return satisfied ? undefined : matched;
}

/** Inserts an `implementation(...)` dependency into a module's `build.gradle(.kts)` `dependencies { ... }` block. */
export function insertGradleDependency(
  buildGradleContent: string,
  dep: KnownAndroidDependency,
  isKotlinDsl: boolean
): { updated: string; added: boolean; coordinate: string } {
  const hasBom =
    buildGradleContent.includes('compose-bom') || buildGradleContent.includes('compose.bom');
  const coordinate =
    dep.usesComposeBom && hasBom
      ? `${dep.group}:${dep.artifact}`
      : `${dep.group}:${dep.artifact}:${dep.fallbackVersion}`;

  if (buildGradleContent.includes(`${dep.group}:${dep.artifact}`)) {
    return { updated: buildGradleContent, added: false, coordinate };
  }

  const lineBreak = buildGradleContent.includes('\r\n') ? '\r\n' : '\n';
  const stmt = isKotlinDsl
    ? `    implementation("${coordinate}")`
    : `    implementation '${coordinate}'`;

  const depsMatch = /\bdependencies\s*\{/g.exec(buildGradleContent);
  if (!depsMatch) {
    const sep = buildGradleContent.endsWith('\n') || buildGradleContent.length === 0 ? '' : lineBreak;
    const block = `${buildGradleContent}${sep}${lineBreak}dependencies {${lineBreak}${stmt}${lineBreak}}${lineBreak}`;
    return { updated: block, added: true, coordinate };
  }

  // Walk brace depth to locate the closing `}` of the `dependencies { ... }` block
  const openBraceIdx = depsMatch.index + depsMatch[0].length - 1;
  let depth = 0;
  let closeIdx = -1;
  for (let i = openBraceIdx; i < buildGradleContent.length; i++) {
    const ch = buildGradleContent[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        closeIdx = i;
        break;
      }
    }
  }

  if (closeIdx < 0) {
    return { updated: buildGradleContent, added: false, coordinate };
  }

  const before = buildGradleContent.slice(0, closeIdx);
  const after = buildGradleContent.slice(closeIdx);
  const needsLeadingNewline = before.length > 0 && !before.endsWith('\n');
  const insertion = `${needsLeadingNewline ? lineBreak : ''}${stmt}${lineBreak}`;
  return {
    updated: `${before}${insertion}${after}`,
    added: true,
    coordinate,
  };
}

/** Computes a SHA-1 fingerprint of `gradle/libs.versions.toml` and module `build.gradle(.kts)` files. */
export function computeDependencyFingerprint(workspaceRoot: string, moduleDirs: string[]): string {
  const hash = crypto.createHash('sha1');
  const candidateFiles = [
    path.join(workspaceRoot, 'gradle', 'libs.versions.toml'),
    path.join(workspaceRoot, 'build.gradle.kts'),
    path.join(workspaceRoot, 'build.gradle'),
  ];
  for (const dir of moduleDirs) {
    candidateFiles.push(path.join(dir, 'build.gradle.kts'));
    candidateFiles.push(path.join(dir, 'build.gradle'));
  }

  const seen = new Set<string>();
  for (const file of candidateFiles) {
    if (seen.has(file)) continue;
    seen.add(file);
    hash.update(file);
    if (fs.existsSync(file)) {
      try {
        hash.update(fs.readFileSync(file, 'utf8'));
      } catch {
        // Ignore unreadable file
      }
    }
    hash.update('\0');
  }
  return hash.digest('hex');
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

