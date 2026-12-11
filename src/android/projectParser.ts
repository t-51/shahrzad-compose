import * as fs from 'fs';
import * as path from 'path';

export interface AndroidManifestInfo {
  packageName?: string;
  launcherActivity?: string;
  activities: string[];
  permissions: string[];
  manifestPath: string;
}

export interface AndroidModule {
  name: string;
  gradlePath: string;
  dir: string;
  isApplication: boolean;
  isLibrary: boolean;
  hasCompose: boolean;
  namespace?: string;
  applicationId?: string;
  compileSdk?: number;
  minSdk?: number;
  targetSdk?: number;
  buildTypes: string[];
  productFlavors: Record<string, string[]>;
  variants: string[];
  manifest?: AndroidManifestInfo;
}

export interface AndroidProject {
  rootDir: string;
  rootName: string;
  hasGradleWrapper: boolean;
  modules: AndroidModule[];
  versionCatalogPath?: string;
}

function readIfExists(filePath: string): string | undefined {
  try {
    return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : undefined;
  } catch {
    return undefined;
  }
}

export function parseSettingsGradle(content: string): { rootName?: string; includes: string[] } {
  const rootMatch = content.match(/rootProject\.name\s*=\s*["']([^"']+)["']/);
  const includes: string[] = [];
  const includeRegex = /\binclude\s*\(([^)]+)\)|\binclude\s+([^\r\n;]+)/g;
  let match: RegExpExecArray | null;
  while ((match = includeRegex.exec(content)) !== null) {
    const args = match[1] ?? match[2] ?? '';
    const strRegex = /["']([^"']+)["']/g;
    let strMatch: RegExpExecArray | null;
    while ((strMatch = strRegex.exec(args)) !== null) {
      const raw = strMatch[1].trim();
      const normalized = raw.startsWith(':') ? raw : `:${raw}`;
      if (!includes.includes(normalized)) {
        includes.push(normalized);
      }
    }
  }
  return { rootName: rootMatch?.[1], includes };
}

function extractBalancedBlock(content: string, blockName: string): string {
  const regex = new RegExp(`\\b${blockName}\\s*\\{`, 'g');
  const m = regex.exec(content);
  if (!m) return '';
  let depth = 1;
  let i = m.index + m[0].length;
  const start = i;
  while (i < content.length && depth > 0) {
    if (content[i] === '{') depth++;
    else if (content[i] === '}') depth--;
    i++;
  }
  return content.slice(start, i - 1);
}

function parseTopLevelBlockNames(blockContent: string): string[] {
  const names: string[] = [];
  let depth = 0;
  let token = '';
  for (let i = 0; i < blockContent.length; i++) {
    const ch = blockContent[i];
    if (ch === '{') {
      if (depth === 0) {
        const cleaned = token
          .trim()
          .replace(/^(create|register|maybeCreate|getByName)\s*\(\s*["']([^"']+)["']\s*\).*$/, '$2')
          .replace(/^named\s+["']([^"']+)["'].*$/, '$1')
          .split(/\s+/)
          .pop();
        if (cleaned && /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(cleaned) && !names.includes(cleaned)) {
          names.push(cleaned);
        }
      }
      token = '';
      depth++;
    } else if (ch === '}') {
      depth = Math.max(0, depth - 1);
      token = '';
    } else if (depth === 0) {
      if (ch === '\n' || ch === ';') token = '';
      else token += ch;
    }
  }
  return names;
}

export function computeBuildVariants(
  buildTypes: string[],
  productFlavors: Record<string, string[]>
): string[] {
  const types = buildTypes.length > 0 ? buildTypes : ['debug', 'release'];
  const dims = Object.values(productFlavors).filter((arr) => arr.length > 0);
  if (dims.length === 0) {
    return types;
  }

  let combos: string[] = [''];
  for (const dimValues of dims) {
    const next: string[] = [];
    for (const prefix of combos) {
      for (const val of dimValues) {
        next.push(prefix ? `${prefix}${capitalize(val)}` : val);
      }
    }
    combos = next;
  }

  const variants: string[] = [];
  for (const flavorCombo of combos) {
    for (const bt of types) {
      variants.push(`${flavorCombo}${capitalize(bt)}`);
    }
  }
  return variants;
}

function capitalize(str: string): string {
  return str.length === 0 ? str : str[0].toUpperCase() + str.slice(1);
}

export function parseAndroidManifestContent(content: string, manifestPath: string): AndroidManifestInfo {
  const pkgMatch = content.match(/<manifest[^>]*\bpackage\s*=\s*["']([^"']+)["']/);
  const permissions: string[] = [];
  const permRegex = /<uses-permission[^>]*android:name\s*=\s*["']([^"']+)["']/g;
  let pm: RegExpExecArray | null;
  while ((pm = permRegex.exec(content)) !== null) {
    permissions.push(pm[1]);
  }

  const activities: string[] = [];
  let launcherActivity: string | undefined;
  const activityRegex = /<activity\b([^>]*)(?:\/>|>([\s\S]*?)<\/activity>)/g;
  let am: RegExpExecArray | null;
  while ((am = activityRegex.exec(content)) !== null) {
    const attrs = am[1];
    const inner = am[2] ?? '';
    const nameMatch = attrs.match(/android:name\s*=\s*["']([^"']+)["']/);
    if (!nameMatch) continue;
    const actName = nameMatch[1];
    activities.push(actName);
    if (
      inner.includes('android.intent.action.MAIN') &&
      inner.includes('android.intent.category.LAUNCHER')
    ) {
      launcherActivity = actName;
    }
  }

  return {
    packageName: pkgMatch?.[1],
    launcherActivity,
    activities,
    permissions,
    manifestPath,
  };
}

export function parseModuleBuildGradle(
  content: string,
  moduleDir: string,
  gradlePath: string
): AndroidModule {
  const isApplication =
    /com\.android\.application/.test(content) ||
    /libs\.plugins\.android\.application/.test(content) ||
    /alias\(.*android.*application.*\)/.test(content);
  const isLibrary =
    !isApplication &&
    (/com\.android\.library/.test(content) ||
      /libs\.plugins\.android\.library/.test(content) ||
      /alias\(.*android.*library.*\)/.test(content));

  const hasCompose =
    /compose\s*=\s*true/.test(content) ||
    /compose\s+true/.test(content) ||
    /libs\.plugins\.kotlin\.compose/.test(content) ||
    /androidx\.compose/.test(content);

  const namespace = content.match(/\bnamespace\s*=?\s*["']([^"']+)["']/)?.[1];
  const applicationId = content.match(/\bapplicationId\s*=?\s*["']([^"']+)["']/)?.[1];
  const compileSdkStr = content.match(/\bcompileSdk(?:Version)?\s*(?:=|\s)\s*(?:libs\.versions\.[a-zA-Z0-9_.]+\.get\(\)\.toInt\(\)|(\d+))/)?.[1];
  const minSdkStr = content.match(/\bminSdk(?:Version)?\s*(?:=|\s)\s*(\d+)/)?.[1];
  const targetSdkStr = content.match(/\btargetSdk(?:Version)?\s*(?:=|\s)\s*(\d+)/)?.[1];

  const btBlock = extractBalancedBlock(content, 'buildTypes');
  const parsedBuildTypes = parseTopLevelBlockNames(btBlock);
  const buildTypes = Array.from(new Set(['debug', 'release', ...parsedBuildTypes]));

  const dimsMatch = content.match(/flavorDimensions\s*(?:\+=|=|\s)\s*([^\r\n]+)/);
  const dimensionOrder: string[] = [];
  if (dimsMatch) {
    const strRegex = /["']([^"']+)["']/g;
    let m: RegExpExecArray | null;
    while ((m = strRegex.exec(dimsMatch[1])) !== null) {
      dimensionOrder.push(m[1]);
    }
  }

  const pfBlock = extractBalancedBlock(content, 'productFlavors');
  const flavorNames = parseTopLevelBlockNames(pfBlock);
  const productFlavors: Record<string, string[]> = {};
  for (const fn of flavorNames) {
    const inner = extractBalancedBlock(pfBlock, fn);
    const dim = inner.match(/\bdimension\s*=?\s*["']([^"']+)["']/)?.[1] ?? dimensionOrder[0] ?? 'default';
    if (!productFlavors[dim]) productFlavors[dim] = [];
    productFlavors[dim].push(fn);
  }

  const manifestPath = path.join(moduleDir, 'src', 'main', 'AndroidManifest.xml');
  const manifestContent = readIfExists(manifestPath);
  const manifest = manifestContent ? parseAndroidManifestContent(manifestContent, manifestPath) : undefined;

  const name = gradlePath.replace(/^:/, '');
  return {
    name,
    gradlePath,
    dir: moduleDir,
    isApplication,
    isLibrary,
    hasCompose,
    namespace: namespace ?? manifest?.packageName,
    applicationId: applicationId ?? namespace ?? manifest?.packageName,
    compileSdk: compileSdkStr ? Number(compileSdkStr) : undefined,
    minSdk: minSdkStr ? Number(minSdkStr) : undefined,
    targetSdk: targetSdkStr ? Number(targetSdkStr) : undefined,
    buildTypes,
    productFlavors,
    variants: computeBuildVariants(buildTypes, productFlavors),
    manifest,
  };
}

export function parseAndroidProject(rootDir: string): AndroidProject | undefined {
  const settingsKts = readIfExists(path.join(rootDir, 'settings.gradle.kts'));
  const settingsGroovy = readIfExists(path.join(rootDir, 'settings.gradle'));
  const settingsContent = settingsKts ?? settingsGroovy;

  const hasGradleWrapper =
    fs.existsSync(path.join(rootDir, 'gradlew')) || fs.existsSync(path.join(rootDir, 'gradlew.bat'));

  let rootName = path.basename(rootDir);
  let includes: string[] = [];

  if (settingsContent) {
    const parsed = parseSettingsGradle(settingsContent);
    if (parsed.rootName) rootName = parsed.rootName;
    includes = parsed.includes;
  }

  if (includes.length === 0 && (fs.existsSync(path.join(rootDir, 'app', 'build.gradle.kts')) || fs.existsSync(path.join(rootDir, 'app', 'build.gradle')))) {
    includes = [':app'];
  }

  const modules: AndroidModule[] = [];
  for (const gradlePath of includes) {
    const relDir = gradlePath.replace(/^:/, '').replace(/:/g, path.sep);
    const modDir = path.join(rootDir, relDir);
    const buildContent =
      readIfExists(path.join(modDir, 'build.gradle.kts')) ??
      readIfExists(path.join(modDir, 'build.gradle'));
    if (!buildContent) continue;
    modules.push(parseModuleBuildGradle(buildContent, modDir, gradlePath));
  }

  // Fallback for single-module root projects
  if (modules.length === 0) {
    const rootBuild =
      readIfExists(path.join(rootDir, 'build.gradle.kts')) ??
      readIfExists(path.join(rootDir, 'build.gradle'));
    if (rootBuild && (/com\.android\.(application|library)/.test(rootBuild) || fs.existsSync(path.join(rootDir, 'src', 'main', 'AndroidManifest.xml')))) {
      modules.push(parseModuleBuildGradle(rootBuild, rootDir, ':app'));
    }
  }

  if (modules.length === 0 && !settingsContent) {
    return undefined;
  }

  const tomlPath = path.join(rootDir, 'gradle', 'libs.versions.toml');
  return {
    rootDir,
    rootName,
    hasGradleWrapper,
    modules,
    versionCatalogPath: fs.existsSync(tomlPath) ? tomlPath : undefined,
  };
}
