import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AndroidProject } from '../android/projectParser';

export interface AndroidLspSourceRoot {
  path: string;
  isTest: boolean;
}

export interface AndroidLspModuleDump {
  name: string;
  gradlePath: string;
  dir: string;
  namespace?: string;
  compileSdk?: number;
  sourceRoots: AndroidLspSourceRoot[];
  classpathJars: string[];
  generatedJars: string[];
  bootClasspathJars: string[];
  compilerPluginJars: string[];
  moduleDependencies: string[];
  jvmTarget: string;
}

export interface AndroidLspDump {
  modules: AndroidLspModuleDump[];
}

export function buildAndroidLspInitScript(): string {
  return `import org.gradle.api.attributes.Attribute
import groovy.json.JsonOutput

gradle.projectsEvaluated {
    def rootProj = gradle.rootProject
    def moduleResults = java.util.Collections.synchronizedList([])
    def perProjectTasks = []

    rootProj.allprojects.each { proj ->
        def hasAndroidApp = proj.plugins.hasPlugin("com.android.application")
        def hasAndroidLib = proj.plugins.hasPlugin("com.android.library")
        def hasJavaOrKotlin = proj.plugins.hasPlugin("java") || proj.plugins.hasPlugin("org.jetbrains.kotlin.jvm")
        if (!hasAndroidApp && !hasAndroidLib && !hasJavaOrKotlin) {
            return
        }

        def modTask = proj.tasks.register("agDumpAndroidLspModuleModel") {
            doLast {
                def variant = rootProj.findProperty("agLspVariant")?.toString() ?: "debug"
                def sourceRoots = []
                def addSourceRoot = { File f, boolean isTest ->
                    if (f != null && f.exists()) {
                        def abs = f.absolutePath
                        if (!sourceRoots.any { it.path == abs }) {
                            sourceRoots.add([path: abs, isTest: isTest])
                        }
                    }
                }

                addSourceRoot(new File(proj.projectDir, "src/main/java"), false)
                addSourceRoot(new File(proj.projectDir, "src/main/kotlin"), false)
                addSourceRoot(new File(proj.projectDir, "src/" + variant + "/java"), false)
                addSourceRoot(new File(proj.projectDir, "src/" + variant + "/kotlin"), false)
                addSourceRoot(new File(proj.projectDir, "src/test/java"), true)
                addSourceRoot(new File(proj.projectDir, "src/test/kotlin"), true)

                def buildDirFile = proj.layout.buildDirectory.asFile.getOrNull() ?: proj.buildDir
                def genSourceDir = new File(buildDirFile, "generated/source")
                if (genSourceDir.exists()) {
                    genSourceDir.eachDir { sub ->
                        if (sub.name in ["buildConfig", "viewBinding", "dataBinding", "ksp", "kapt"]) {
                            sub.eachDir { vDir -> addSourceRoot(vDir, false) }
                        }
                    }
                }

                def classpathJars = new LinkedHashSet<String>()
                def generatedJars = new LinkedHashSet<String>()
                def bootClasspathJars = new LinkedHashSet<String>()
                def compilerPluginJars = new LinkedHashSet<String>()
                def moduleDeps = new LinkedHashSet<String>()

                if (hasAndroidApp || hasAndroidLib) {
                    try {
                        def androidExt = proj.extensions.findByName("android")
                        if (androidExt != null && androidExt.hasProperty("bootClasspath")) {
                            androidExt.bootClasspath.each { File f ->
                                if (f != null && f.exists()) bootClasspathJars.add(f.absolutePath)
                            }
                        }
                    } catch (Throwable ignored) {}
                    try {
                        def acExt = proj.extensions.findByName("androidComponents")
                        def bc = acExt?.sdkComponents?.bootClasspath?.getOrNull()
                        if (bc != null) {
                            bc.each { regFile ->
                                def f = regFile?.asFile
                                if (f != null && f.exists()) bootClasspathJars.add(f.absolutePath)
                            }
                        }
                    } catch (Throwable ignored) {}

                    def cpNames = [
                        variant + "CompileClasspath",
                        "debugCompileClasspath",
                        "compileClasspath",
                        variant + "UnitTestCompileClasspath",
                        "testCompileClasspath"
                    ]
                    cpNames.each { cfgName ->
                        def cfg = proj.configurations.findByName(cfgName)
                        if (cfg == null) return
                        ["android-classes-jar", "jar"].each { artType ->
                            try {
                                def view = cfg.incoming.artifactView {
                                    lenient = true
                                    attributes {
                                        attribute(Attribute.of("artifactType", String), artType)
                                    }
                                }
                                view.files.each { File f ->
                                    if (f != null && f.exists() && f.name.endsWith(".jar")) {
                                        classpathJars.add(f.absolutePath)
                                    }
                                }
                            } catch (Throwable ignored) {}
                        }
                        try {
                            cfg.incoming.artifactView { lenient = true }.files.each { File f ->
                                if (f != null && f.exists() && f.name.endsWith(".jar")) {
                                    classpathJars.add(f.absolutePath)
                                }
                            }
                        } catch (Throwable ignored) {}
                    }

                    def interDir = new File(buildDirFile, "intermediates")
                    if (interDir.exists()) {
                        interDir.eachFileRecurse { File f ->
                            if (f.isFile() && (f.name == "R.jar" || f.name == "classes.jar")) {
                                def p = f.absolutePath
                                if (p.contains("r_class_jar") || p.contains("compile_library_classes_jar") || p.contains("full_jar") || f.name == "R.jar") {
                                    generatedJars.add(p)
                                }
                            }
                        }
                        ["javac", "kotlin", "compile_symbol_list"].each { subName ->
                            def sub = new File(interDir, subName)
                            if (sub.exists()) {
                                def varDir = new File(sub, variant)
                                if (varDir.exists()) generatedJars.add(varDir.absolutePath)
                            }
                        }
                    }
                } else {
                    ["compileClasspath", "testCompileClasspath"].each { cfgName ->
                        def cfg = proj.configurations.findByName(cfgName)
                        if (cfg == null) return
                        try {
                            cfg.incoming.artifactView { lenient = true }.files.each { File f ->
                                if (f != null && f.exists() && f.name.endsWith(".jar")) {
                                    classpathJars.add(f.absolutePath)
                                }
                            }
                        } catch (Throwable ignored) {}
                    }
                }

                proj.configurations.each { cfg ->
                    if (cfg.name.startsWith("kotlinCompilerPluginClasspath")) {
                        try {
                            cfg.incoming.artifactView { lenient = true }.files.each { File f ->
                                if (f != null && f.exists() && f.name.endsWith(".jar")) {
                                    compilerPluginJars.add(f.absolutePath)
                                }
                            }
                        } catch (Throwable ignored) {}
                    }
                    try {
                        cfg.dependencies.withType(org.gradle.api.artifacts.ProjectDependency).each { dep ->
                            def depPath = dep.hasProperty("dependencyProject") ? dep.dependencyProject.path : dep.path
                            if (depPath != null) {
                                moduleDeps.add(depPath.replaceFirst("^:", ""))
                            }
                        }
                    } catch (Throwable ignored) {}
                }

                def modName = proj.path == ":" ? proj.name : proj.path.replaceFirst("^:", "")
                moduleResults.add([
                    name: modName,
                    gradlePath: proj.path,
                    dir: proj.projectDir.absolutePath,
                    namespace: null,
                    compileSdk: null,
                    sourceRoots: sourceRoots,
                    classpathJars: classpathJars.toList(),
                    generatedJars: generatedJars.toList(),
                    bootClasspathJars: bootClasspathJars.toList(),
                    compilerPluginJars: compilerPluginJars.toList(),
                    moduleDependencies: moduleDeps.toList(),
                    jvmTarget: "17"
                ])
            }
        }
        perProjectTasks.add(modTask)
    }

    rootProj.tasks.register("agDumpAndroidLspModel") {
        dependsOn(perProjectTasks)
        doLast {
            def outFileProp = rootProj.findProperty("agLspOutputFile")?.toString()
            def sorted = moduleResults.sort { a, b -> (a.gradlePath ?: "") <=> (b.gradlePath ?: "") }
            def json = JsonOutput.prettyPrint(JsonOutput.toJson([modules: sorted]))
            if (outFileProp) {
                def outFile = new File(outFileProp)
                outFile.parentFile?.mkdirs()
                outFile.setText(json, "UTF-8")
            } else {
                println("AG_LSP_MODEL_JSON:" + json)
            }
        }
    }
}
`;
}

function collectJarsBounded(dir: string, maxDepth: number, matches: string[]): void {
  if (maxDepth < 0 || !fs.existsSync(dir)) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      collectJarsBounded(full, maxDepth - 1, matches);
    } else if (e.isFile() && (e.name === 'R.jar' || e.name === 'classes.jar')) {
      matches.push(full);
    }
  }
}

export function findGeneratedAndroidJars(moduleDir: string, variant = 'debug'): string[] {
  const interDir = path.join(moduleDir, 'build', 'intermediates');
  if (!fs.existsSync(interDir)) return [];

  const found: string[] = [];
  collectJarsBounded(interDir, 6, found);

  const lowerVar = variant.toLowerCase();
  return found.sort((a, b) => {
    const aIsR = path.basename(a) === 'R.jar' ? 0 : 1;
    const bIsR = path.basename(b) === 'R.jar' ? 0 : 1;
    if (aIsR !== bIsR) return aIsR - bIsR;
    const aMatch = a.toLowerCase().includes(lowerVar) ? 0 : 1;
    const bMatch = b.toLowerCase().includes(lowerVar) ? 0 : 1;
    return aMatch - bMatch || a.localeCompare(b);
  });
}

function findCachedGradleTransformJars(transformLimit = 1200, moduleJarLimit = 1200): string[] {
  const transformsDirs = [
    path.join(os.homedir(), '.gradle', 'caches', 'transforms-4'),
    path.join(os.homedir(), '.gradle', 'caches', 'transforms-3'),
    path.join(os.homedir(), '.gradle', 'caches', 'transforms-2'),
  ];
  const results: string[] = [];
  const seen = new Set<string>();
  const pushJar = (p: string) => {
    if (!seen.has(p)) {
      seen.add(p);
      results.push(p);
    }
  };

  let transformCount = 0;
  for (const root of transformsDirs) {
    if (!fs.existsSync(root) || transformCount >= transformLimit) continue;
    try {
      for (const hashDir of fs.readdirSync(root, { withFileTypes: true })) {
        if (!hashDir.isDirectory() || transformCount >= transformLimit) break;
        const transformed = path.join(root, hashDir.name, 'transformed');
        if (!fs.existsSync(transformed)) continue;
        for (const item of fs.readdirSync(transformed, { withFileTypes: true })) {
          const classesJar = path.join(transformed, item.name, 'jars', 'classes.jar');
          if (fs.existsSync(classesJar)) {
            pushJar(classesJar);
            transformCount++;
            if (transformCount >= transformLimit) break;
          }
        }
      }
    } catch {
      // Ignore cache scan issues
    }
  }

  // Always scan pure JAR dependencies in modules-2/files-2.1 (e.g. androidx.activity, kotlin-stdlib, compose)
  const modulesDir = path.join(os.homedir(), '.gradle', 'caches', 'modules-2', 'files-2.1');
  let moduleJarCount = 0;
  if (fs.existsSync(modulesDir)) {
    const priorityGroups = ['androidx.', 'org.jetbrains.kotlin', 'org.jetbrains.kotlinx', 'com.google.'];
    try {
      const groups = fs.readdirSync(modulesDir, { withFileTypes: true }).filter((d) => d.isDirectory());
      groups.sort((a, b) => {
        const ap = priorityGroups.some((p) => a.name.startsWith(p)) ? 0 : 1;
        const bp = priorityGroups.some((p) => b.name.startsWith(p)) ? 0 : 1;
        return ap - bp;
      });
      for (const group of groups) {
        if (moduleJarCount >= moduleJarLimit) break;
        const groupPath = path.join(modulesDir, group.name);
        for (const artifact of fs.readdirSync(groupPath, { withFileTypes: true })) {
          if (!artifact.isDirectory() || moduleJarCount >= moduleJarLimit) break;
          const artPath = path.join(groupPath, artifact.name);
          for (const ver of fs.readdirSync(artPath, { withFileTypes: true })) {
            if (!ver.isDirectory() || moduleJarCount >= moduleJarLimit) break;
            const verPath = path.join(artPath, ver.name);
            for (const hash of fs.readdirSync(verPath, { withFileTypes: true })) {
              if (!hash.isDirectory() || moduleJarCount >= moduleJarLimit) break;
              const hashPath = path.join(verPath, hash.name);
              for (const f of fs.readdirSync(hashPath, { withFileTypes: true })) {
                if (
                  f.isFile() &&
                  f.name.endsWith('.jar') &&
                  !f.name.endsWith('-sources.jar') &&
                  !f.name.endsWith('-javadoc.jar')
                ) {
                  pushJar(path.join(hashPath, f.name));
                  moduleJarCount++;
                  if (moduleJarCount >= moduleJarLimit) break;
                }
              }
            }
          }
        }
      }
    } catch {
      // Ignore modules-2 scan issues
    }
  }

  return results;
}

export function resolveAndroidPlatformJar(
  sdkPath: string | undefined,
  compileSdk?: number
): string | undefined {
  if (!sdkPath) return undefined;
  if (compileSdk) {
    const exact = path.join(sdkPath, 'platforms', `android-${compileSdk}`, 'android.jar');
    if (fs.existsSync(exact)) return exact;
  }

  const platformsDir = path.join(sdkPath, 'platforms');
  if (!fs.existsSync(platformsDir)) return undefined;
  try {
    const plats = fs
      .readdirSync(platformsDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort((a, b) => {
        const na = parseFloat(a.replace(/^android-/, ''));
        const nb = parseFloat(b.replace(/^android-/, ''));
        if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return nb - na;
        return b.localeCompare(a);
      });
    for (const p of plats) {
      const androidJar = path.join(platformsDir, p, 'android.jar');
      if (fs.existsSync(androidJar)) return androidJar;
    }
  } catch {
    // Ignore unreadable platforms directory
  }
  return undefined;
}

export function ensureAndroidBootClasspath(
  dump: AndroidLspDump,
  project: AndroidProject,
  sdkPath: string | undefined,
  variant = 'debug',
  jvmTarget = '17'
): AndroidLspDump {
  return {
    modules: dump.modules.map((mod) => {
      const matched = project.modules.find(
        (m) => m.name === mod.name || m.gradlePath === mod.gradlePath
      );
      const isAndroid = matched ? matched.isApplication || matched.isLibrary : true;
      const bootClasspathJars = [...mod.bootClasspathJars];
      if (isAndroid && !bootClasspathJars.some((j) => path.basename(j) === 'android.jar')) {
        const androidJar = resolveAndroidPlatformJar(sdkPath, mod.compileSdk ?? matched?.compileSdk);
        if (androidJar) bootClasspathJars.push(androidJar);
      }

      const generatedJars = [...mod.generatedJars];
      if (isAndroid && !generatedJars.some((j) => path.basename(j) === 'R.jar')) {
        for (const jar of findGeneratedAndroidJars(mod.dir, variant)) {
          if (!generatedJars.includes(jar)) generatedJars.push(jar);
        }
      }

      return {
        ...mod,
        namespace: mod.namespace ?? matched?.namespace,
        compileSdk: mod.compileSdk ?? matched?.compileSdk,
        bootClasspathJars,
        generatedJars,
        jvmTarget: jvmTarget || mod.jvmTarget || '17',
      };
    }),
  };
}

export function buildOfflineAndroidLspDump(
  project: AndroidProject,
  sdkPath: string | undefined,
  variant = 'debug'
): AndroidLspDump {
  const cachedJars = findCachedGradleTransformJars(1200, 1200);

  const modules: AndroidLspModuleDump[] = project.modules.map((mod) => {
    const sourceRoots: AndroidLspSourceRoot[] = [];
    const candidateRoots: Array<{ rel: string; isTest: boolean }> = [
      { rel: 'src/main/java', isTest: false },
      { rel: 'src/main/kotlin', isTest: false },
      { rel: `src/${variant}/java`, isTest: false },
      { rel: `src/${variant}/kotlin`, isTest: false },
      { rel: 'src/test/java', isTest: true },
      { rel: 'src/test/kotlin', isTest: true },
    ];
    for (const c of candidateRoots) {
      const full = path.join(mod.dir, c.rel);
      if (fs.existsSync(full)) sourceRoots.push({ path: full, isTest: c.isTest });
    }

    const bootClasspathJars: string[] = [];
    const androidJar = resolveAndroidPlatformJar(sdkPath, mod.compileSdk);
    if (androidJar) bootClasspathJars.push(androidJar);

    return {
      name: mod.name,
      gradlePath: mod.gradlePath,
      dir: mod.dir,
      namespace: mod.namespace,
      compileSdk: mod.compileSdk,
      sourceRoots,
      classpathJars: cachedJars,
      generatedJars: findGeneratedAndroidJars(mod.dir, variant),
      bootClasspathJars,
      compilerPluginJars: [],
      moduleDependencies: [],
      jvmTarget: '17',
    };
  });

  return { modules };
}

function findMatchingSourcesJar(jarPath: string): string | undefined {
  const dir = path.dirname(jarPath);
  const base = path.basename(jarPath, '.jar');
  const direct = path.join(dir, `${base}-sources.jar`);
  if (fs.existsSync(direct)) return direct;
  return undefined;
}

function deriveLibraryName(jarPath: string, index: number): string {
  const parts = jarPath.split(/[\\/]/);
  const baseName = parts[parts.length - 1] ?? path.basename(jarPath);
  if (baseName === 'R.jar') {
    return `android-r-class-${index}`;
  }
  if (baseName === 'android.jar') {
    const plat = parts[parts.length - 2] ?? 'android';
    return `android-sdk-${plat}`;
  }
  if (baseName === 'classes.jar') {
    // Typical Gradle transformed path: .../transformed/jetified-material3-1.3.0/jars/classes.jar
    const candidate = parts[parts.length - 3];
    if (candidate && candidate !== 'transformed') return `${candidate}-${index}`;
  }
  return `${baseName.replace(/\.jar$/i, '')}-${index}`;
}

export function buildJetBrainsWorkspaceJson(
  dump: AndroidLspDump,
  jdkPath?: string
): Record<string, unknown> {
  const libraryMap = new Map<string, { name: string; roots: Array<{ path: string; type: string }> }>();
  let libCounter = 1;

  const registerLibrary = (jarPath: string): string => {
    const existing = libraryMap.get(jarPath);
    if (existing) return existing.name;

    const name = deriveLibraryName(jarPath, libCounter++);
    const roots: Array<{ path: string; type: string }> = [{ path: jarPath, type: 'CLASSES' }];
    const sourcesJar = findMatchingSourcesJar(jarPath);
    if (sourcesJar) {
      roots.push({ path: sourcesJar, type: 'SOURCES' });
    }
    libraryMap.set(jarPath, { name, roots });
    return name;
  };

  const modulesJson = dump.modules.map((mod) => {
    const deps: Array<Record<string, string>> = [{ type: 'moduleSource' }];
    if (jdkPath) {
      deps.push({ type: 'inheritedSdk' });
    }

    for (const depMod of mod.moduleDependencies) {
      deps.push({ type: 'module', name: depMod });
    }

    const allJars = [
      ...mod.generatedJars,
      ...mod.bootClasspathJars,
      ...mod.classpathJars,
    ];
    for (const jar of allJars) {
      const libName = registerLibrary(jar);
      deps.push({ type: 'library', name: libName });
    }

    return {
      name: mod.name,
      dependencies: deps,
      contentRoots: [
        {
          path: mod.dir,
          sourceRoots: mod.sourceRoots.map((sr) => ({
            path: sr.path,
            type: sr.isTest ? 'java-test' : 'java-source',
          })),
        },
      ],
      facets: [],
    };
  });

  const librariesJson = Array.from(libraryMap.values()).map((lib) => ({
    name: lib.name,
    type: 'java-imported',
    roots: lib.roots,
    properties: {},
  }));

  const sdksJson = jdkPath
    ? [
        {
          name: 'JDK',
          type: 'JavaSDK',
          homePath: jdkPath,
          additionalData: '',
        },
      ]
    : [];

  const kotlinSettingsJson = dump.modules.map((mod) => {
    const compilerArgs = ['-jvm-target', mod.jvmTarget || '17'];
    for (const pluginJar of mod.compilerPluginJars) {
      compilerArgs.push(`-Xplugin=${pluginJar}`);
    }
    return {
      name: 'Kotlin',
      sourceRoots: mod.sourceRoots.map((sr) => sr.path),
      configFileItems: [],
      module: mod.name,
      useProjectSettings: false,
      compilerArguments: compilerArgs,
    };
  });

  return {
    modules: modulesJson,
    libraries: librariesJson,
    sdks: sdksJson,
    kotlinSettings: kotlinSettingsJson,
  };
}

export function ensureGitInfoExclude(workspaceRoot: string, entry: string): void {
  const gitInfoDir = path.join(workspaceRoot, '.git', 'info');
  if (!fs.existsSync(gitInfoDir)) return;
  const excludeFile = path.join(gitInfoDir, 'exclude');
  try {
    const existing = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, 'utf8') : '';
    const lines = existing.split(/\r?\n/).map((l) => l.trim());
    if (lines.includes(entry)) return;
    const prefix = existing.length === 0 || existing.endsWith('\n') ? '' : '\n';
    fs.writeFileSync(excludeFile, `${existing}${prefix}${entry}\n`, 'utf8');
  } catch {
    // Ignore git exclude write errors
  }
}

export function collectAllUniqueJars(dump: AndroidLspDump): string[] {
  const seen = new Set<string>();
  const jars: string[] = [];
  const others: string[] = [];

  for (const mod of dump.modules) {
    for (const p of [...mod.generatedJars, ...mod.bootClasspathJars, ...mod.classpathJars]) {
      const cleaned = p.trim();
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      if (cleaned.toLowerCase().endsWith('.jar')) {
        jars.push(cleaned);
      } else {
        others.push(cleaned);
      }
    }
  }

  return [...jars, ...others];
}

export const KLS_CLASSPATH_WIN_DATA_FILE = 'kls-classpath.txt';

export function buildKlsClasspathUnixScript(jars: string[]): string {
  const joined = jars.join(':').replace(/'/g, "'\\''");
  return `#!/bin/sh
# Auto-generated by Android Studio for Antigravity
printf '%s\\n' '${joined}'
`;
}

export function buildKlsClasspathWindowsData(jars: string[]): string {
  return `${jars.join(';')}\r\n`;
}

export function buildKlsClasspathWindowsScript(_jars?: string[]): string {
  // Read from companion data file to avoid cmd.exe's 8,191-character command-line limit.
  return `@echo off\r\ntype "%~dp0${KLS_CLASSPATH_WIN_DATA_FILE}"\r\n`;
}

export function parseKlsClasspathWindowsData(content: string): string[] {
  return content
    .split(/\r?\n/)
    .flatMap((line) => line.split(';'))
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseKlsClasspathScript(content: string): string[] {
  const unixMatch = content.match(/printf\s+'%s\\n'\s+'([\s\S]*)'/);
  if (unixMatch) {
    const unescaped = unixMatch[1].replace(/'\\''/g, "'");
    return unescaped
      .split(':')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const winMatch = content.match(/^\s*echo\s+(.+)$/m);
  if (winMatch) {
    return winMatch[1]
      .trim()
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const rawLines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^@?echo\b/i.test(l) && !/^type\b/i.test(l) && !l.startsWith('#'));
  if (rawLines.length > 0) {
    return rawLines
      .flatMap((l) => l.split(';'))
      .map((s) => s.trim())
      .filter(Boolean);
  }

  return [];
}

export function mergePreservingExistingJars(
  dump: AndroidLspDump,
  existingJars: string[]
): AndroidLspDump {
  if (existingJars.length === 0) return dump;
  const validExisting = existingJars.filter((p) => p.length > 0 && fs.existsSync(p));
  if (validExisting.length === 0) return dump;

  return {
    modules: dump.modules.map((mod) => {
      const present = new Set<string>([
        ...mod.generatedJars,
        ...mod.bootClasspathJars,
        ...mod.classpathJars,
      ]);
      const extra = validExisting.filter((p) => !present.has(p));
      return {
        ...mod,
        classpathJars: [...mod.classpathJars, ...extra],
      };
    }),
  };
}

