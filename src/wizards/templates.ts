export type ProjectTemplateKind =
  | 'compose-empty'
  | 'compose-bottom-nav'
  | 'compose-drawer'
  | 'compose-list-detail'
  | 'compose-mvvm'
  | 'compose-clean-arch'
  | 'compose-mvi'
  | 'compose-login'
  | 'xml-views'
  | 'xml-bottom-nav'
  | 'java-android'
  | 'kmp-compose'
  | 'kotlin-jvm'
  | 'java-jvm'
  | 'no-activity';

export type ProjectTemplateCategory =
  | 'compose'
  | 'views'
  | 'architecture'
  | 'multiplatform'
  | 'jvm'
  | 'minimal';

export interface ProjectTemplateMetadata {
  id: ProjectTemplateKind;
  name: string;
  category: ProjectTemplateCategory;
  badge: string;
  shortDescription: string;
  features: string[];
  recommended?: boolean;
}

export const PROJECT_TEMPLATE_CATALOG: ProjectTemplateMetadata[] = [
  {
    id: 'compose-empty',
    name: 'Empty Activity (Compose)',
    category: 'compose',
    badge: 'Compose • M3',
    shortDescription: 'Modern Jetpack Compose & Material 3 starter with Scaffold, TopAppBar, Theme and @Preview.',
    features: ['Jetpack Compose', 'Material 3', 'Kotlin DSL', '@Preview'],
    recommended: true,
  },
  {
    id: 'compose-bottom-nav',
    name: 'Bottom Navigation App',
    category: 'compose',
    badge: 'Compose • Navigation',
    shortDescription: 'Multi-tab Material 3 app using NavigationBar and Jetpack Navigation Compose (Home, Explore, Profile).',
    features: ['NavigationBar', 'NavHost', '3 Screens', 'Material Icons'],
  },
  {
    id: 'compose-drawer',
    name: 'Navigation Drawer App',
    category: 'compose',
    badge: 'Compose • Drawer',
    shortDescription: 'Slide-out ModalNavigationDrawer paired with TopAppBar menu toggle and switchable destinations.',
    features: ['ModalNavigationDrawer', 'TopAppBar', 'Coroutines', 'Material 3'],
  },
  {
    id: 'compose-list-detail',
    name: 'List & Detail App',
    category: 'compose',
    badge: 'Compose • Master/Detail',
    shortDescription: 'Searchable LazyColumn list of Cards navigating cleanly to a dedicated Detail screen with ViewModel state.',
    features: ['LazyColumn', 'Search Filter', 'NavHost', 'ViewModel'],
  },
  {
    id: 'compose-mvvm',
    name: 'MVVM + ViewModel App',
    category: 'architecture',
    badge: 'Architecture • MVVM',
    shortDescription: 'Clean MVVM starter with Repository, ViewModel, StateFlow UiState, and reactive Compose screen.',
    features: ['ViewModel', 'StateFlow', 'Repository', 'Compose UI'],
  },
  {
    id: 'compose-clean-arch',
    name: 'Clean Architecture App',
    category: 'architecture',
    badge: 'Architecture • Clean',
    shortDescription: '3-layer Clean Architecture (Domain UseCases, Data Repository, Presentation ViewModel + Compose UI).',
    features: ['Domain Layer', 'UseCases', 'Repository', 'Compose UI'],
  },
  {
    id: 'compose-mvi',
    name: 'MVI Architecture App',
    category: 'architecture',
    badge: 'Architecture • MVI',
    shortDescription: 'Unidirectional Model-View-Intent (Contract: State, Intent, Effect) with ViewModel and Compose UI.',
    features: ['MVI Contract', 'StateFlow', 'Side Effects', 'Compose UI'],
  },
  {
    id: 'compose-login',
    name: 'Login & Auth App',
    category: 'architecture',
    badge: 'Compose • Auth',
    shortDescription: 'Material 3 authentication flow with form validation, password toggle, and signed-in home screen.',
    features: ['Form Validation', 'Password Toggle', 'Auth Flow', 'Material 3'],
  },
  {
    id: 'xml-views',
    name: 'Empty Views Activity (XML)',
    category: 'views',
    badge: 'Views • XML',
    shortDescription: 'Classic AppCompatActivity with XML layouts, Material 3 DayNight theme, and ViewBinding enabled.',
    features: ['AppCompatActivity', 'activity_main.xml', 'ViewBinding', 'Material 3'],
  },
  {
    id: 'xml-bottom-nav',
    name: 'Bottom Navigation Views (XML)',
    category: 'views',
    badge: 'Views • Fragments',
    shortDescription: 'XML Activity hosting BottomNavigationView with 3 Fragments and ViewBinding.',
    features: ['BottomNavigationView', '3 Fragments', 'ViewBinding', 'XML Menus'],
  },
  {
    id: 'java-android',
    name: 'Empty Views Activity (Java)',
    category: 'views',
    badge: 'Android • Java',
    shortDescription: 'Classic Android AppCompatActivity written in Java with XML layout and ViewBinding.',
    features: ['Java', 'AppCompatActivity', 'activity_main.xml', 'ViewBinding'],
  },
  {
    id: 'kmp-compose',
    name: 'Kotlin Multiplatform (Compose KMP)',
    category: 'multiplatform',
    badge: 'KMP • Android + iOS + Desktop',
    shortDescription: 'Shared Compose Multiplatform UI across Android, iOS, and Desktop targets with commonMain.',
    features: ['commonMain', 'androidMain', 'iosMain', 'Compose Multiplatform'],
  },
  {
    id: 'kotlin-jvm',
    name: 'Empty Kotlin Project (JVM)',
    category: 'jvm',
    badge: 'Pure Kotlin • Console',
    shortDescription: 'Lightweight pure Kotlin Gradle project with Main.kt and JUnit test — ideal for learning & CLI apps.',
    features: ['Pure Kotlin', 'Gradle Kotlin DSL', 'Main.kt', 'JUnit 5'],
  },
  {
    id: 'java-jvm',
    name: 'Empty Java Project (JVM)',
    category: 'jvm',
    badge: 'Pure Java • Console',
    shortDescription: 'Lightweight pure Java Gradle project with Main.java and JUnit test — no Android dependencies.',
    features: ['Pure Java', 'Gradle Kotlin DSL', 'Main.java', 'JUnit 5'],
  },
  {
    id: 'no-activity',
    name: 'No Activity',
    category: 'minimal',
    badge: 'Minimal • Gradle',
    shortDescription: 'Blank Android Gradle project configured with Kotlin DSL, Version Catalog, and unit test setup.',
    features: ['Minimal Setup', 'No UI Boilerplate', 'Version Catalog', 'JUnit'],
  },
];

export interface ProjectTemplateOptions {
  appName: string;
  packageName: string;
  minSdk: number;
  template: ProjectTemplateKind;
  compileSdk?: number;
  targetSdk?: number;
}

export interface GeneratedFile {
  relativePath: string;
  content: string;
}

export type ComponentKind =
  | 'compose-screen'
  | 'viewmodel'
  | 'activity'
  | 'fragment'
  | 'service'
  | 'receiver'
  | 'xml-layout';

function isXmlTemplate(template: ProjectTemplateKind): boolean {
  return template === 'xml-views' || template === 'xml-bottom-nav' || template === 'java-android';
}

function isComposeTemplate(template: ProjectTemplateKind): boolean {
  return (
    !isXmlTemplate(template) &&
    template !== 'no-activity' &&
    template !== 'kotlin-jvm' &&
    template !== 'java-jvm' &&
    template !== 'kmp-compose'
  );
}

function usesNavigationCompose(template: ProjectTemplateKind): boolean {
  return (
    template === 'compose-bottom-nav' ||
    template === 'compose-drawer' ||
    template === 'compose-list-detail' ||
    template === 'compose-login'
  );
}

function usesViewModelCompose(template: ProjectTemplateKind): boolean {
  return (
    template === 'compose-mvvm' ||
    template === 'compose-list-detail' ||
    template === 'compose-clean-arch' ||
    template === 'compose-mvi'
  );
}

export function buildAndroidProjectFiles(opts: ProjectTemplateOptions): GeneratedFile[] {
  const pkgPath = opts.packageName.replace(/\./g, '/');
  const safeName = opts.appName.replace(/[^A-Za-z0-9]/g, '') || 'MyAndroidApp';

  if (opts.template === 'kotlin-jvm') {
    return buildKotlinJvmFiles(opts, pkgPath);
  }
  if (opts.template === 'java-jvm') {
    return buildJavaJvmFiles(opts, pkgPath);
  }
  if (opts.template === 'kmp-compose') {
    return buildKmpComposeFiles(opts, pkgPath, safeName);
  }
  const compileSdk = opts.compileSdk ?? 35;
  const targetSdk = opts.targetSdk ?? compileSdk;
  const useCompose = isComposeTemplate(opts.template);
  const useXml = isXmlTemplate(opts.template);
  const needNavCompose = usesNavigationCompose(opts.template);
  const needVmCompose = usesViewModelCompose(opts.template);
  const needFragmentKtx = opts.template === 'xml-bottom-nav';

  const extraTomlVersions: string[] = [];
  const extraTomlLibraries: string[] = [];
  const extraAppDeps: string[] = [];

  if (useCompose) {
    extraAppDeps.push(
      '    implementation(libs.androidx.activity.compose)',
      '    implementation(platform(libs.androidx.compose.bom))',
      '    implementation(libs.androidx.ui)',
      '    implementation(libs.androidx.ui.graphics)',
      '    implementation(libs.androidx.ui.tooling.preview)',
      '    implementation(libs.androidx.material3)'
    );
    if (needNavCompose) {
      extraTomlVersions.push('navigationCompose = "2.8.5"');
      extraTomlLibraries.push(
        'androidx-navigation-compose = { group = "androidx.navigation", name = "navigation-compose", version.ref = "navigationCompose" }',
        'androidx-material-icons-extended = { group = "androidx.compose.material", name = "material-icons-extended" }'
      );
      extraAppDeps.push(
        '    implementation(libs.androidx.navigation.compose)',
        '    implementation(libs.androidx.material.icons.extended)'
      );
    }
    if (needVmCompose) {
      extraTomlLibraries.push(
        'androidx-lifecycle-viewmodel-compose = { group = "androidx.lifecycle", name = "lifecycle-viewmodel-compose", version.ref = "lifecycleRuntimeKtx" }'
      );
      extraAppDeps.push('    implementation(libs.androidx.lifecycle.viewmodel.compose)');
    }
    extraAppDeps.push('    debugImplementation(libs.androidx.ui.tooling)');
  } else if (useXml) {
    extraAppDeps.push('    implementation(libs.androidx.appcompat)', '    implementation(libs.material)');
    if (needFragmentKtx) {
      extraTomlVersions.push('fragmentKtx = "1.8.5"');
      extraTomlLibraries.push(
        'androidx-fragment-ktx = { group = "androidx.fragment", name = "fragment-ktx", version.ref = "fragmentKtx" }'
      );
      extraAppDeps.push('    implementation(libs.androidx.fragment.ktx)');
    }
  }

  const buildFeaturesLines: string[] = [];
  if (useCompose) buildFeaturesLines.push('        compose = true');
  if (useXml) buildFeaturesLines.push('        viewBinding = true');
  const buildFeaturesBlock =
    buildFeaturesLines.length > 0 ? `    buildFeatures {\n${buildFeaturesLines.join('\n')}\n    }\n` : '';

  const manifestAppBody =
    opts.template === 'no-activity'
      ? `    <application
        android:allowBackup="true"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@style/Theme.${safeName}" />`
      : `    <application
        android:allowBackup="true"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@style/Theme.${safeName}">
        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>`;

  const files: GeneratedFile[] = [
    {
      relativePath: '.gitignore',
      content: `*.iml
.gradle
/local.properties
/.idea
/.vscode
.DS_Store
/build
*/build
/captures
.externalNativeBuild
.cxx
workspace.json
kls-classpath
kls-classpath.bat
kls-classpath.txt
`,
    },
    {
      relativePath: 'settings.gradle.kts',
      content: `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "${opts.appName}"
include(":app")
`,
    },
    {
      relativePath: 'gradle.properties',
      content: `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
kotlin.code.style=official
android.nonTransitiveRClass=true
`,
    },
    {
      relativePath: 'gradle/wrapper/gradle-wrapper.properties',
      content: `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-8.11.1-bin.zip
networkTimeout=10000
validateDistributionUrl=true
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`,
    },
    {
      relativePath: 'gradle/libs.versions.toml',
      content: `[versions]
agp = "8.7.3"
kotlin = "2.1.0"
coreKtx = "1.15.0"
junit = "4.13.2"
lifecycleRuntimeKtx = "2.8.7"
activityCompose = "1.9.3"
composeBom = "2024.11.00"
appcompat = "1.7.0"
material = "1.12.0"
${extraTomlVersions.length > 0 ? extraTomlVersions.join('\n') + '\n' : ''}
[libraries]
androidx-core-ktx = { group = "androidx.core", name = "core-ktx", version.ref = "coreKtx" }
junit = { group = "junit", name = "junit", version.ref = "junit" }
androidx-lifecycle-runtime-ktx = { group = "androidx.lifecycle", name = "lifecycle-runtime-ktx", version.ref = "lifecycleRuntimeKtx" }
androidx-activity-compose = { group = "androidx.activity", name = "activity-compose", version.ref = "activityCompose" }
androidx-compose-bom = { group = "androidx.compose", name = "compose-bom", version.ref = "composeBom" }
androidx-ui = { group = "androidx.compose.ui", name = "ui" }
androidx-ui-graphics = { group = "androidx.compose.ui", name = "ui-graphics" }
androidx-ui-tooling = { group = "androidx.compose.ui", name = "ui-tooling" }
androidx-ui-tooling-preview = { group = "androidx.compose.ui", name = "ui-tooling-preview" }
androidx-material3 = { group = "androidx.compose.material3", name = "material3" }
androidx-appcompat = { group = "androidx.appcompat", name = "appcompat", version.ref = "appcompat" }
material = { group = "com.google.android.material", name = "material", version.ref = "material" }
${extraTomlLibraries.length > 0 ? extraTomlLibraries.join('\n') + '\n' : ''}
[plugins]
android-application = { id = "com.android.application", version.ref = "agp" }
kotlin-android = { id = "org.jetbrains.kotlin.android", version.ref = "kotlin" }
kotlin-compose = { id = "org.jetbrains.kotlin.plugin.compose", version.ref = "kotlin" }
`,
    },
    {
      relativePath: 'build.gradle.kts',
      content: `plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.android) apply false
${useCompose ? '    alias(libs.plugins.kotlin.compose) apply false\n' : ''}}
`,
    },
    {
      relativePath: 'app/build.gradle.kts',
      content: `plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
${useCompose ? '    alias(libs.plugins.kotlin.compose)\n' : ''}}

android {
    namespace = "${opts.packageName}"
    compileSdk = ${compileSdk}

    defaultConfig {
        applicationId = "${opts.packageName}"
        minSdk = ${opts.minSdk}
        targetSdk = ${targetSdk}
        versionCode = 1
        versionName = "1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
${buildFeaturesBlock}}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
${extraAppDeps.length > 0 ? extraAppDeps.join('\n') + '\n' : ''}    testImplementation(libs.junit)
}
`,
    },
    {
      relativePath: 'app/proguard-rules.pro',
      content: `# Add project specific ProGuard rules here.\n`,
    },
    {
      relativePath: 'app/src/main/AndroidManifest.xml',
      content: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

${manifestAppBody}

</manifest>
`,
    },
    {
      relativePath: 'app/src/main/res/values/strings.xml',
      content: `<resources>
    <string name="app_name">${opts.appName}</string>
</resources>
`,
    },
    {
      relativePath: 'app/src/main/res/values/colors.xml',
      content: `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="primary">#6750A4</color>
    <color name="on_primary">#FFFFFF</color>
    <color name="surface">#FFFBFE</color>
</resources>
`,
    },
    {
      relativePath: 'app/src/main/res/values/themes.xml',
      content: `<resources>
    <style name="Theme.${safeName}" parent="${useCompose ? 'android:Theme.Material.Light.NoActionBar' : 'Theme.Material3.DayNight.NoActionBar'}" />
</resources>
`,
    },
    {
      relativePath: `app/src/test/java/${pkgPath}/ExampleUnitTest.kt`,
      content: `package ${opts.packageName}

import org.junit.Assert.assertEquals
import org.junit.Test

class ExampleUnitTest {
    @Test
    fun addition_isCorrect() {
        assertEquals(4, 2 + 2)
    }
}
`,
    },
  ];

  if (useCompose) {
    files.push({
      relativePath: `app/src/main/java/${pkgPath}/ui/theme/Theme.kt`,
      content: `package ${opts.packageName}.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable

private val DarkColors = darkColorScheme()
private val LightColors = lightColorScheme()

@Composable
fun ${safeName}Theme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkColors else LightColors,
        content = content
    )
}
`,
    });

    files.push(...buildComposeTemplateFiles(opts, pkgPath, safeName));
  } else if (opts.template === 'xml-views') {
    files.push(...buildXmlViewsFiles(opts, pkgPath));
  } else if (opts.template === 'xml-bottom-nav') {
    files.push(...buildXmlBottomNavFiles(opts, pkgPath));
  } else if (opts.template === 'java-android') {
    files.push(...buildJavaAndroidFiles(opts, pkgPath));
  }

  return files;
}

function buildComposeTemplateFiles(
  opts: ProjectTemplateOptions,
  pkgPath: string,
  safeName: string
): GeneratedFile[] {
  switch (opts.template) {
    case 'compose-clean-arch':
      return buildCleanArchFiles(opts, pkgPath, safeName);
    case 'compose-mvi':
      return buildMviFiles(opts, pkgPath, safeName);
    case 'compose-bottom-nav':
      return [
        {
          relativePath: `app/src/main/java/${pkgPath}/MainActivity.kt`,
          content: `package ${opts.packageName}

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Explore
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import ${opts.packageName}.ui.theme.${safeName}Theme

private enum class AppTab(val route: String, val label: String, val icon: ImageVector) {
    Home("home", "Home", Icons.Default.Home),
    Explore("explore", "Explore", Icons.Default.Explore),
    Profile("profile", "Profile", Icons.Default.Person),
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ${safeName}Theme {
                MainScaffold()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainScaffold() {
    val navController = rememberNavController()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route

    Scaffold(
        modifier = Modifier.fillMaxSize(),
        topBar = { TopAppBar(title = { Text("${opts.appName}") }) },
        bottomBar = {
            NavigationBar {
                AppTab.entries.forEach { tab ->
                    NavigationBarItem(
                        selected = currentRoute == tab.route,
                        onClick = {
                            navController.navigate(tab.route) {
                                popUpTo(navController.graph.findStartDestination().id) {
                                    saveState = true
                                }
                                launchSingleTop = true
                                restoreState = true
                            }
                        },
                        icon = { Icon(tab.icon, contentDescription = tab.label) },
                        label = { Text(tab.label) }
                    )
                }
            }
        }
    ) { innerPadding ->
        NavHost(
            navController = navController,
            startDestination = AppTab.Home.route,
            modifier = Modifier.padding(innerPadding)
        ) {
            composable(AppTab.Home.route) {
                TabScreen("Home", "Welcome to ${opts.appName}")
            }
            composable(AppTab.Explore.route) {
                TabScreen("Explore", "Discover new content here.")
            }
            composable(AppTab.Profile.route) {
                TabScreen("Profile", "Manage your account and preferences.")
            }
        }
    }
}

@Composable
private fun TabScreen(title: String, subtitle: String) {
    Column(
        modifier = Modifier.fillMaxSize().padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text(text = title, style = MaterialTheme.typography.headlineSmall)
        Text(text = subtitle, style = MaterialTheme.typography.bodyMedium)
    }
}

@Preview(showBackground = true)
@Composable
fun MainScaffoldPreview() {
    ${safeName}Theme {
        MainScaffold()
    }
}
`,
        },
      ];

    case 'compose-drawer':
      return [
        {
          relativePath: `app/src/main/java/${pkgPath}/MainActivity.kt`,
          content: `package ${opts.packageName}

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import ${opts.packageName}.ui.theme.${safeName}Theme

private enum class DrawerDestination(val title: String, val icon: ImageVector) {
    Dashboard("Dashboard", Icons.Default.Home),
    Favorites("Favorites", Icons.Default.Star),
    Settings("Settings", Icons.Default.Settings),
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ${safeName}Theme {
                DrawerApp()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DrawerApp() {
    val drawerState = rememberDrawerState(initialValue = DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    var selected by remember { mutableStateOf(DrawerDestination.Dashboard) }

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ModalDrawerSheet {
                Spacer(modifier = Modifier.height(16.dp))
                Text(
                    text = "${opts.appName}",
                    style = MaterialTheme.typography.titleLarge,
                    modifier = Modifier.padding(horizontal = 24.dp, vertical = 12.dp)
                )
                DrawerDestination.entries.forEach { dest ->
                    NavigationDrawerItem(
                        label = { Text(dest.title) },
                        selected = selected == dest,
                        onClick = {
                            selected = dest
                            scope.launch { drawerState.close() }
                        },
                        icon = { Icon(dest.icon, contentDescription = dest.title) },
                        modifier = Modifier.padding(horizontal = 12.dp)
                    )
                }
            }
        }
    ) {
        Scaffold(
            modifier = Modifier.fillMaxSize(),
            topBar = {
                TopAppBar(
                    title = { Text(selected.title) },
                    navigationIcon = {
                        IconButton(onClick = { scope.launch { drawerState.open() } }) {
                            Icon(Icons.Default.Menu, contentDescription = "Open menu")
                        }
                    }
                )
            }
        ) { innerPadding ->
            Column(
                modifier = Modifier.padding(innerPadding).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text(text = selected.title, style = MaterialTheme.typography.headlineSmall)
                Text(text = "Open the navigation drawer from the top-left menu button.")
            }
        }
    }
}

@Preview(showBackground = true)
@Composable
fun DrawerAppPreview() {
    ${safeName}Theme {
        DrawerApp()
    }
}
`,
        },
      ];

    case 'compose-list-detail':
      return [
        {
          relativePath: `app/src/main/java/${pkgPath}/ui/CatalogViewModel.kt`,
          content: `package ${opts.packageName}.ui

import androidx.lifecycle.ViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class CatalogItem(
    val id: Int,
    val title: String,
    val subtitle: String,
    val details: String,
)

class CatalogViewModel : ViewModel() {
    private val allItems = listOf(
        CatalogItem(1, "Jetpack Compose", "Declarative UI toolkit", "Build native Android UI faster with less code."),
        CatalogItem(2, "Material Design 3", "Dynamic color & components", "Use Scaffold, Cards, NavigationBar and expressive typography."),
        CatalogItem(3, "Kotlin Coroutines", "Structured concurrency", "Handle asynchronous streams cleanly with Flow and StateFlow."),
        CatalogItem(4, "Navigation Compose", "Single-activity navigation", "Define type-safe composable destinations inside NavHost."),
    )

    private val _query = MutableStateFlow("")
    val query: StateFlow<String> = _query.asStateFlow()

    fun updateQuery(newQuery: String) {
        _query.value = newQuery
    }

    fun filteredItems(search: String): List<CatalogItem> {
        val q = search.trim()
        if (q.isEmpty()) return allItems
        return allItems.filter {
            it.title.contains(q, ignoreCase = true) || it.subtitle.contains(q, ignoreCase = true)
        }
    }

    fun findById(id: Int): CatalogItem? = allItems.find { it.id == id }
}
`,
        },
        {
          relativePath: `app/src/main/java/${pkgPath}/MainActivity.kt`,
          content: `package ${opts.packageName}

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import ${opts.packageName}.ui.CatalogItem
import ${opts.packageName}.ui.CatalogViewModel
import ${opts.packageName}.ui.theme.${safeName}Theme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ${safeName}Theme {
                ListDetailApp()
            }
        }
    }
}

@Composable
fun ListDetailApp(vm: CatalogViewModel = viewModel()) {
    val navController = rememberNavController()
    NavHost(navController = navController, startDestination = "list") {
        composable("list") {
            val query by vm.query.collectAsState()
            val items = vm.filteredItems(query)
            ItemListScreen(
                query = query,
                onQueryChange = vm::updateQuery,
                items = items,
                onItemClick = { item -> navController.navigate("detail/\${item.id}") }
            )
        }
        composable(
            route = "detail/{itemId}",
            arguments = listOf(navArgument("itemId") { type = NavType.IntType })
        ) { entry ->
            val id = entry.arguments?.getInt("itemId") ?: 0
            ItemDetailScreen(
                item = vm.findById(id),
                onBack = { navController.popBackStack() }
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ItemListScreen(
    query: String,
    onQueryChange: (String) -> Unit,
    items: List<CatalogItem>,
    onItemClick: (CatalogItem) -> Unit
) {
    Scaffold(
        topBar = { TopAppBar(title = { Text("${opts.appName}") }) }
    ) { innerPadding ->
        Column(modifier = Modifier.fillMaxSize().padding(innerPadding)) {
            OutlinedTextField(
                value = query,
                onValueChange = onQueryChange,
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = "Search") },
                placeholder = { Text("Search items...") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)
            )
            LazyColumn(
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                items(items, key = { it.id }) { item ->
                    Card(
                        modifier = Modifier.fillMaxWidth().clickable { onItemClick(item) }
                    ) {
                        Column(modifier = Modifier.padding(16.dp)) {
                            Text(text = item.title, style = MaterialTheme.typography.titleMedium)
                            Text(text = item.subtitle, style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ItemDetailScreen(item: CatalogItem?, onBack: () -> Unit) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(item?.title ?: "Details") },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                    }
                }
            )
        }
    ) { innerPadding ->
        Column(
            modifier = Modifier.padding(innerPadding).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(text = item?.subtitle ?: "", style = MaterialTheme.typography.titleMedium)
            Text(text = item?.details ?: "Item not found.", style = MaterialTheme.typography.bodyLarge)
        }
    }
}

@Preview(showBackground = true)
@Composable
fun ListPreview() {
    ${safeName}Theme {
        ListDetailApp()
    }
}
`,
        },
      ];

    case 'compose-mvvm':
      return [
        {
          relativePath: `app/src/main/java/${pkgPath}/data/TaskRepository.kt`,
          content: `package ${opts.packageName}.data

data class TaskItem(
    val id: Int,
    val title: String,
    val completed: Boolean = false,
)

class TaskRepository {
    fun getInitialTasks(): List<TaskItem> = listOf(
        TaskItem(1, "Configure Android SDK & Gradle"),
        TaskItem(2, "Implement ViewModel with StateFlow"),
        TaskItem(3, "Run app on Emulator or Device"),
    )
}
`,
        },
        {
          relativePath: `app/src/main/java/${pkgPath}/ui/MainViewModel.kt`,
          content: `package ${opts.packageName}.ui

import androidx.lifecycle.ViewModel
import ${opts.packageName}.data.TaskItem
import ${opts.packageName}.data.TaskRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

data class MainUiState(
    val tasks: List<TaskItem> = emptyList(),
    val newTaskTitle: String = "",
)

class MainViewModel(
    private val repository: TaskRepository = TaskRepository()
) : ViewModel() {
    private val _uiState = MutableStateFlow(MainUiState(tasks = repository.getInitialTasks()))
    val uiState: StateFlow<MainUiState> = _uiState.asStateFlow()

    fun onNewTaskTitleChanged(value: String) {
        _uiState.update { it.copy(newTaskTitle = value) }
    }

    fun addTask() {
        val title = _uiState.value.newTaskTitle.trim()
        if (title.isEmpty()) return
        _uiState.update { state ->
            val nextId = (state.tasks.maxOfOrNull { it.id } ?: 0) + 1
            state.copy(
                tasks = state.tasks + TaskItem(nextId, title),
                newTaskTitle = ""
            )
        }
    }

    fun toggleTask(id: Int) {
        _uiState.update { state ->
            state.copy(
                tasks = state.tasks.map { task ->
                    if (task.id == id) task.copy(completed = !task.completed) else task
                }
            )
        }
    }
}
`,
        },
        {
          relativePath: `app/src/main/java/${pkgPath}/MainActivity.kt`,
          content: `package ${opts.packageName}

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import ${opts.packageName}.ui.MainViewModel
import ${opts.packageName}.ui.theme.${safeName}Theme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ${safeName}Theme {
                MvvmTaskScreen()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MvvmTaskScreen(vm: MainViewModel = viewModel()) {
    val state by vm.uiState.collectAsState()

    Scaffold(
        modifier = Modifier.fillMaxSize(),
        topBar = { TopAppBar(title = { Text("${opts.appName} (MVVM)") }) }
    ) { innerPadding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(innerPadding).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = state.newTaskTitle,
                    onValueChange = vm::onNewTaskTitleChanged,
                    label = { Text("New task") },
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
                Button(onClick = vm::addTask) {
                    Text("Add")
                }
            }

            LazyColumn(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                items(state.tasks, key = { it.id }) { task ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Checkbox(
                            checked = task.completed,
                            onCheckedChange = { vm.toggleTask(task.id) }
                        )
                        Text(text = task.title)
                    }
                }
            }
        }
    }
}

@Preview(showBackground = true)
@Composable
fun MvvmTaskScreenPreview() {
    ${safeName}Theme {
        MvvmTaskScreen()
    }
}
`,
        },
      ];

    case 'compose-login':
      return [
        {
          relativePath: `app/src/main/java/${pkgPath}/MainActivity.kt`,
          content: `package ${opts.packageName}

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import ${opts.packageName}.ui.theme.${safeName}Theme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ${safeName}Theme {
                AuthApp()
            }
        }
    }
}

@Composable
fun AuthApp() {
    val navController = rememberNavController()
    var signedInEmail by remember { mutableStateOf("") }

    NavHost(navController = navController, startDestination = "login") {
        composable("login") {
            LoginScreen(
                onLoginSuccess = { email ->
                    signedInEmail = email
                    navController.navigate("home") {
                        popUpTo("login") { inclusive = true }
                    }
                }
            )
        }
        composable("home") {
            SignedInHomeScreen(
                email = signedInEmail,
                onSignOut = {
                    signedInEmail = ""
                    navController.navigate("login") {
                        popUpTo("home") { inclusive = true }
                    }
                }
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LoginScreen(onLoginSuccess: (String) -> Unit) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    Scaffold(
        topBar = { TopAppBar(title = { Text("${opts.appName}") }) }
    ) { innerPadding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(innerPadding).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(text = "Sign In", style = MaterialTheme.typography.headlineMedium)
            OutlinedTextField(
                value = email,
                onValueChange = { email = it; errorMessage = null },
                label = { Text("Email") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedTextField(
                value = password,
                onValueChange = { password = it; errorMessage = null },
                label = { Text("Password") },
                singleLine = true,
                visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                trailingIcon = {
                    IconButton(onClick = { showPassword = !showPassword }) {
                        Icon(
                            imageVector = if (showPassword) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                            contentDescription = "Toggle password"
                        )
                    }
                },
                modifier = Modifier.fillMaxWidth()
            )
            if (errorMessage != null) {
                Text(text = errorMessage!!, color = MaterialTheme.colorScheme.error)
            }
            Button(
                onClick = {
                    when {
                        !email.contains("@") -> errorMessage = "Enter a valid email address."
                        password.length < 4 -> errorMessage = "Password must be at least 4 characters."
                        else -> onLoginSuccess(email.trim())
                    }
                },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Continue")
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SignedInHomeScreen(email: String, onSignOut: () -> Unit) {
    Scaffold(
        topBar = { TopAppBar(title = { Text("Welcome") }) }
    ) { innerPadding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(innerPadding).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(text = "Signed in as $email", style = MaterialTheme.typography.titleLarge)
            OutlinedButton(onClick = onSignOut) {
                Text("Sign Out")
            }
        }
    }
}

@Preview(showBackground = true)
@Composable
fun LoginScreenPreview() {
    ${safeName}Theme {
        LoginScreen(onLoginSuccess = {})
    }
}
`,
        },
      ];

    case 'compose-empty':
    default:
      return [
        {
          relativePath: `app/src/main/java/${pkgPath}/MainActivity.kt`,
          content: `package ${opts.packageName}

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import ${opts.packageName}.ui.theme.${safeName}Theme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ${safeName}Theme {
                GreetingScreen(name = "Android")
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GreetingScreen(name: String, modifier: Modifier = Modifier) {
    Scaffold(
        modifier = modifier.fillMaxSize(),
        topBar = { TopAppBar(title = { Text("${opts.appName}") }) }
    ) { innerPadding ->
        Column(
            modifier = Modifier.padding(innerPadding).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(text = "Hello $name!")
            Button(onClick = {}) {
                Text("Get Started")
            }
        }
    }
}

@Preview(showBackground = true)
@Composable
fun GreetingPreview() {
    ${safeName}Theme {
        GreetingScreen("Antigravity")
    }
}
`,
        },
      ];
  }
}

function buildXmlViewsFiles(opts: ProjectTemplateOptions, pkgPath: string): GeneratedFile[] {
  return [
    {
      relativePath: `app/src/main/java/${pkgPath}/MainActivity.kt`,
      content: `package ${opts.packageName}

import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import ${opts.packageName}.databinding.ActivityMainBinding

class MainActivity : AppCompatActivity() {
    private lateinit var binding: ActivityMainBinding
    private var clickCount = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        binding.actionButton.setOnClickListener {
            clickCount++
            binding.titleText.text = "Clicked $clickCount time(s)"
        }
    }
}
`,
    },
    {
      relativePath: 'app/src/main/res/layout/activity_main.xml',
      content: `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:padding="20dp">

    <TextView
        android:id="@+id/titleText"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:text="@string/app_name"
        android:textSize="22sp" />

    <Button
        android:id="@+id/actionButton"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:layout_marginTop="12dp"
        android:text="Click Me" />

</LinearLayout>
`,
    },
  ];
}

function buildXmlBottomNavFiles(opts: ProjectTemplateOptions, pkgPath: string): GeneratedFile[] {
  return [
    {
      relativePath: `app/src/main/java/${pkgPath}/MainActivity.kt`,
      content: `package ${opts.packageName}

import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import androidx.fragment.app.Fragment
import ${opts.packageName}.databinding.ActivityMainBinding

class MainActivity : AppCompatActivity() {
    private lateinit var binding: ActivityMainBinding

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        if (savedInstanceState == null) {
            switchFragment(HomeFragment())
        }

        binding.bottomNavigation.setOnItemSelectedListener { item ->
            val fragment: Fragment = when (item.itemId) {
                R.id.nav_home -> HomeFragment()
                R.id.nav_dashboard -> DashboardFragment()
                R.id.nav_notifications -> NotificationsFragment()
                else -> HomeFragment()
            }
            switchFragment(fragment)
            true
        }
    }

    private fun switchFragment(fragment: Fragment) {
        supportFragmentManager.beginTransaction()
            .replace(R.id.fragmentContainer, fragment)
            .commit()
    }
}
`,
    },
    {
      relativePath: `app/src/main/java/${pkgPath}/HomeFragment.kt`,
      content: `package ${opts.packageName}

import android.os.Bundle
import android.view.View
import android.widget.TextView
import androidx.fragment.app.Fragment

class HomeFragment : Fragment(R.layout.fragment_section) {
    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        view.findViewById<TextView>(R.id.sectionTitle).text = "Home"
    }
}
`,
    },
    {
      relativePath: `app/src/main/java/${pkgPath}/DashboardFragment.kt`,
      content: `package ${opts.packageName}

import android.os.Bundle
import android.view.View
import android.widget.TextView
import androidx.fragment.app.Fragment

class DashboardFragment : Fragment(R.layout.fragment_section) {
    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        view.findViewById<TextView>(R.id.sectionTitle).text = "Dashboard"
    }
}
`,
    },
    {
      relativePath: `app/src/main/java/${pkgPath}/NotificationsFragment.kt`,
      content: `package ${opts.packageName}

import android.os.Bundle
import android.view.View
import android.widget.TextView
import androidx.fragment.app.Fragment

class NotificationsFragment : Fragment(R.layout.fragment_section) {
    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        view.findViewById<TextView>(R.id.sectionTitle).text = "Notifications"
    }
}
`,
    },
    {
      relativePath: 'app/src/main/res/layout/activity_main.xml',
      content: `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:app="http://schemas.android.com/apk/res-auto"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical">

    <androidx.fragment.app.FragmentContainerView
        android:id="@+id/fragmentContainer"
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1" />

    <com.google.android.material.bottomnavigation.BottomNavigationView
        android:id="@+id/bottomNavigation"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        app:menu="@menu/bottom_nav_menu" />

</LinearLayout>
`,
    },
    {
      relativePath: 'app/src/main/res/layout/fragment_section.xml',
      content: `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:gravity="center"
    android:orientation="vertical"
    android:padding="24dp">

    <TextView
        android:id="@+id/sectionTitle"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:text="@string/app_name"
        android:textSize="24sp" />

</LinearLayout>
`,
    },
    {
      relativePath: 'app/src/main/res/menu/bottom_nav_menu.xml',
      content: `<?xml version="1.0" encoding="utf-8"?>
<menu xmlns:android="http://schemas.android.com/apk/res/android">
    <item
        android:id="@+id/nav_home"
        android:icon="@android:drawable/ic_menu_view"
        android:title="Home" />
    <item
        android:id="@+id/nav_dashboard"
        android:icon="@android:drawable/ic_menu_agenda"
        android:title="Dashboard" />
    <item
        android:id="@+id/nav_notifications"
        android:icon="@android:drawable/ic_menu_info_details"
        android:title="Notifications" />
</menu>
`,
    },
  ];
}

export function inferPackageFromDir(dirPath: string): string | undefined {
  const normalized = dirPath.replace(/\\/g, '/');
  const match = normalized.match(/\/src\/(?:main|test|androidTest)\/(?:kotlin|java)\/(.+)$/);
  if (!match) return undefined;
  return match[1].replace(/\//g, '.');
}

export function buildComponentContent(
  kind: ComponentKind,
  name: string,
  packageName: string
): { fileName: string; content: string } {
  const cleanName = name.replace(/\.(kt|xml)$/, '');
  switch (kind) {
    case 'compose-screen':
      return {
        fileName: `${cleanName}.kt`,
        content: `package ${packageName}

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ${cleanName}(modifier: Modifier = Modifier) {
    Scaffold(
        modifier = modifier.fillMaxSize(),
        topBar = { TopAppBar(title = { Text("${cleanName}") }) }
    ) { innerPadding ->
        Column(modifier = Modifier.padding(innerPadding).padding(16.dp)) {
            Text(text = "${cleanName}")
        }
    }
}

@Preview(showBackground = true)
@Composable
private fun ${cleanName}Preview() {
    ${cleanName}()
}
`,
      };
    case 'viewmodel':
      return {
        fileName: `${cleanName}.kt`,
        content: `package ${packageName}

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

data class ${cleanName}UiState(
    val isLoading: Boolean = false,
    val error: String? = null
)

class ${cleanName} : ViewModel() {
    private val _uiState = MutableStateFlow(${cleanName}UiState())
    val uiState: StateFlow<${cleanName}UiState> = _uiState.asStateFlow()

    fun refresh() {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isLoading = false)
        }
    }
}
`,
      };
    case 'activity':
      return {
        fileName: `${cleanName}.kt`,
        content: `package ${packageName}

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text

class ${cleanName} : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Text("${cleanName}")
            }
        }
    }
}
`,
      };
    case 'fragment':
      return {
        fileName: `${cleanName}.kt`,
        content: `package ${packageName}

import android.os.Bundle
import android.view.View
import androidx.fragment.app.Fragment

class ${cleanName} : Fragment() {
    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
    }
}
`,
      };
    case 'service':
      return {
        fileName: `${cleanName}.kt`,
        content: `package ${packageName}

import android.app.Service
import android.content.Intent
import android.os.IBinder

class ${cleanName} : Service() {
    override fun onBind(intent: Intent?): IBinder? = null
}
`,
      };
    case 'receiver':
      return {
        fileName: `${cleanName}.kt`,
        content: `package ${packageName}

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class ${cleanName} : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        // Handle broadcast
    }
}
`,
    };
    case 'xml-layout':
      return {
        fileName: `${cleanName.toLowerCase()}.xml`,
        content: `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:padding="16dp">

    <TextView
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:text="${cleanName}"
        android:textSize="18sp" />

</LinearLayout>
`,
      };
  }
}

function buildKotlinJvmFiles(opts: ProjectTemplateOptions, pkgPath: string): GeneratedFile[] {
  return [
    {
      relativePath: 'settings.gradle.kts',
      content: `rootProject.name = "${opts.appName}"\n`,
    },
    {
      relativePath: 'gradle.properties',
      content: `org.gradle.jvmargs=-Xmx1024m\nkotlin.code.style=official\n`,
    },
    {
      relativePath: 'build.gradle.kts',
      content: `plugins {
    kotlin("jvm") version "2.1.0"
    application
}

group = "${opts.packageName}"
version = "1.0.0"

repositories {
    mavenCentral()
}

dependencies {
    testImplementation(kotlin("test"))
}

tasks.test {
    useJUnitPlatform()
}

kotlin {
    jvmToolchain(17)
}

application {
    mainClass.set("${opts.packageName}.MainKt")
}
`,
    },
    {
      relativePath: `src/main/kotlin/${pkgPath}/Main.kt`,
      content: `package ${opts.packageName}

fun main() {
    println("Hello from ${opts.appName} (Kotlin JVM)!")
}
`,
    },
    {
      relativePath: `src/test/kotlin/${pkgPath}/MainTest.kt`,
      content: `package ${opts.packageName}

import kotlin.test.Test
import kotlin.test.assertEquals

class MainTest {
    @Test
    fun sampleTest() {
        assertEquals(4, 2 + 2)
    }
}
`,
    },
  ];
}

function buildJavaJvmFiles(opts: ProjectTemplateOptions, pkgPath: string): GeneratedFile[] {
  return [
    {
      relativePath: 'settings.gradle.kts',
      content: `rootProject.name = "${opts.appName}"\n`,
    },
    {
      relativePath: 'gradle.properties',
      content: `org.gradle.jvmargs=-Xmx1024m\n`,
    },
    {
      relativePath: 'build.gradle.kts',
      content: `plugins {
    java
    application
}

group = "${opts.packageName}"
version = "1.0.0"

repositories {
    mavenCentral()
}

dependencies {
    testImplementation("org.junit.jupiter:junit-jupiter:5.11.3")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

java {
    toolchain {
        languageVersion.set(JavaLanguageVersion.of(17))
    }
}

tasks.test {
    useJUnitPlatform()
}

application {
    mainClass.set("${opts.packageName}.Main")
}
`,
    },
    {
      relativePath: `src/main/java/${pkgPath}/Main.java`,
      content: `package ${opts.packageName};

public class Main {
    public static void main(String[] args) {
        System.out.println("Hello from ${opts.appName} (Java JVM)!");
    }
}
`,
    },
    {
      relativePath: `src/test/java/${pkgPath}/MainTest.java`,
      content: `package ${opts.packageName};

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

class MainTest {
    @Test
    void sampleTest() {
        assertEquals(4, 2 + 2);
    }
}
`,
    },
  ];
}

function buildKmpComposeFiles(
  opts: ProjectTemplateOptions,
  pkgPath: string,
  safeName: string
): GeneratedFile[] {
  const compileSdk = opts.compileSdk ?? 35;
  const targetSdk = opts.targetSdk ?? compileSdk;
  return [
    {
      relativePath: 'settings.gradle.kts',
      content: `rootProject.name = "${safeName}"
enableFeaturePreview("TYPESAFE_PROJECT_ACCESSORS")

pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}

include(":composeApp")
`,
    },
    {
      relativePath: 'gradle.properties',
      content: `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
kotlin.code.style=official
android.useAndroidX=true
android.nonTransitiveRClass=true
`,
    },
    {
      relativePath: 'gradle/libs.versions.toml',
      content: `[versions]
agp = "8.7.3"
kotlin = "2.1.0"
compose-multiplatform = "1.7.3"
androidx-activityCompose = "1.9.3"

[libraries]
androidx-activity-compose = { module = "androidx.activity:activity-compose", version.ref = "androidx-activityCompose" }

[plugins]
androidApplication = { id = "com.android.application", version.ref = "agp" }
composeMultiplatform = { id = "org.jetbrains.compose", version.ref = "compose-multiplatform" }
composeCompiler = { id = "org.jetbrains.kotlin.plugin.compose", version.ref = "kotlin" }
kotlinMultiplatform = { id = "org.jetbrains.kotlin.multiplatform", version.ref = "kotlin" }
`,
    },
    {
      relativePath: 'build.gradle.kts',
      content: `plugins {
    alias(libs.plugins.androidApplication) apply false
    alias(libs.plugins.composeMultiplatform) apply false
    alias(libs.plugins.composeCompiler) apply false
    alias(libs.plugins.kotlinMultiplatform) apply false
}
`,
    },
    {
      relativePath: 'composeApp/build.gradle.kts',
      content: `import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.androidApplication)
    alias(libs.plugins.composeMultiplatform)
    alias(libs.plugins.composeCompiler)
}

kotlin {
    androidTarget {
        compilerOptions {
            jvmTarget.set(JvmTarget.JVM_17)
        }
    }

    listOf(
        iosX64(),
        iosArm64(),
        iosSimulatorArm64()
    ).forEach { iosTarget ->
        iosTarget.binaries.framework {
            baseName = "ComposeApp"
            isStatic = true
        }
    }

    jvm("desktop")

    sourceSets {
        commonMain.dependencies {
            implementation(compose.runtime)
            implementation(compose.foundation)
            implementation(compose.material3)
            implementation(compose.ui)
        }
        androidMain.dependencies {
            implementation(libs.androidx.activity.compose)
        }
    }
}

android {
    namespace = "${opts.packageName}"
    compileSdk = ${compileSdk}

    defaultConfig {
        applicationId = "${opts.packageName}"
        minSdk = ${opts.minSdk}
        targetSdk = ${targetSdk}
        versionCode = 1
        versionName = "1.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
`,
    },
    {
      relativePath: 'composeApp/src/androidMain/AndroidManifest.xml',
      content: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application
        android:label="${opts.appName}"
        android:theme="@android:style/Theme.Material.Light.NoActionBar">
        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`,
    },
    {
      relativePath: `composeApp/src/commonMain/kotlin/${pkgPath}/App.kt`,
      content: `package ${opts.packageName}

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
fun App() {
    MaterialTheme {
        var count by remember { mutableStateOf(0) }
        Column(
            modifier = Modifier.fillMaxSize().padding(24.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text("Shahrzad Compose KMP", style = MaterialTheme.typography.headlineSmall)
            Button(onClick = { count++ }, modifier = Modifier.padding(top = 12.dp)) {
                Text("Clicked \$count times")
            }
        }
    }
}
`,
    },
    {
      relativePath: `composeApp/src/androidMain/kotlin/${pkgPath}/MainActivity.kt`,
      content: `package ${opts.packageName}

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            App()
        }
    }
}
`,
    },
    {
      relativePath: `composeApp/src/iosMain/kotlin/${pkgPath}/MainViewController.kt`,
      content: `package ${opts.packageName}

import androidx.compose.ui.window.ComposeUIViewController

fun MainViewController() = ComposeUIViewController { App() }
`,
    },
  ];
}

function buildJavaAndroidFiles(opts: ProjectTemplateOptions, pkgPath: string): GeneratedFile[] {
  return [
    {
      relativePath: 'app/src/main/res/layout/activity_main.xml',
      content: `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:gravity="center"
    android:orientation="vertical"
    android:padding="24dp">

    <TextView
        android:id="@+id/titleText"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:text="${opts.appName} (Java)"
        android:textSize="22sp"
        android:textStyle="bold" />

    <com.google.android.material.button.MaterialButton
        android:id="@+id/actionBtn"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:layout_marginTop="16dp"
        android:text="Click Me" />

</LinearLayout>
`,
    },
    {
      relativePath: `app/src/main/java/${pkgPath}/MainActivity.java`,
      content: `package ${opts.packageName};

import android.os.Bundle;
import androidx.appcompat.app.AppCompatActivity;
import ${opts.packageName}.databinding.ActivityMainBinding;

public class MainActivity extends AppCompatActivity {
    private ActivityMainBinding binding;
    private int count = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivityMainBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

        binding.actionBtn.setOnClickListener(v -> {
            count++;
            binding.titleText.setText("Clicked " + count + " times");
        });
    }
}
`,
    },
  ];
}

function buildCleanArchFiles(
  opts: ProjectTemplateOptions,
  pkgPath: string,
  safeName: string
): GeneratedFile[] {
  return [
    {
      relativePath: `app/src/main/java/${pkgPath}/domain/model/TaskItem.kt`,
      content: `package ${opts.packageName}.domain.model

data class TaskItem(
    val id: Int,
    val title: String,
    val completed: Boolean = false
)
`,
    },
    {
      relativePath: `app/src/main/java/${pkgPath}/domain/repository/TaskRepository.kt`,
      content: `package ${opts.packageName}.domain.repository

import ${opts.packageName}.domain.model.TaskItem

interface TaskRepository {
    suspend fun getTasks(): List<TaskItem>
}
`,
    },
    {
      relativePath: `app/src/main/java/${pkgPath}/domain/usecase/GetTasksUseCase.kt`,
      content: `package ${opts.packageName}.domain.usecase

import ${opts.packageName}.domain.model.TaskItem
import ${opts.packageName}.domain.repository.TaskRepository

class GetTasksUseCase(private val repository: TaskRepository) {
    suspend operator fun invoke(): List<TaskItem> = repository.getTasks()
}
`,
    },
    {
      relativePath: `app/src/main/java/${pkgPath}/data/repository/TaskRepositoryImpl.kt`,
      content: `package ${opts.packageName}.data.repository

import ${opts.packageName}.domain.model.TaskItem
import ${opts.packageName}.domain.repository.TaskRepository

class TaskRepositoryImpl : TaskRepository {
    override suspend fun getTasks(): List<TaskItem> = listOf(
        TaskItem(1, "Domain Layer Ready", true),
        TaskItem(2, "Data Repository Ready", true),
        TaskItem(3, "Presentation Compose UI", false)
    )
}
`,
    },
    {
      relativePath: `app/src/main/java/${pkgPath}/presentation/TaskViewModel.kt`,
      content: `package ${opts.packageName}.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ${opts.packageName}.data.repository.TaskRepositoryImpl
import ${opts.packageName}.domain.model.TaskItem
import ${opts.packageName}.domain.usecase.GetTasksUseCase
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

class TaskViewModel(
    private val getTasksUseCase: GetTasksUseCase = GetTasksUseCase(TaskRepositoryImpl())
) : ViewModel() {
    private val _tasks = MutableStateFlow<List<TaskItem>>(emptyList())
    val tasks: StateFlow<List<TaskItem>> = _tasks.asStateFlow()

    init {
        viewModelScope.launch {
            _tasks.value = getTasksUseCase()
        }
    }
}
`,
    },
    {
      relativePath: `app/src/main/java/${pkgPath}/MainActivity.kt`,
      content: `package ${opts.packageName}

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import ${opts.packageName}.presentation.TaskViewModel
import ${opts.packageName}.ui.theme.${safeName}Theme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ${safeName}Theme {
                CleanArchScreen()
            }
        }
    }
}

@Composable
fun CleanArchScreen(vm: TaskViewModel = viewModel()) {
    val tasks by vm.tasks.collectAsState()
    Scaffold { innerPadding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(innerPadding).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text("Clean Architecture", style = MaterialTheme.typography.headlineSmall)
            tasks.forEach { task ->
                Card(modifier = Modifier.fillMaxWidth()) {
                    Text(task.title, modifier = Modifier.padding(16.dp))
                }
            }
        }
    }
}

@Preview(showBackground = true)
@Composable
fun CleanArchPreview() {
    ${safeName}Theme {
        CleanArchScreen()
    }
}
`,
    },
  ];
}

function buildMviFiles(
  opts: ProjectTemplateOptions,
  pkgPath: string,
  safeName: string
): GeneratedFile[] {
  return [
    {
      relativePath: `app/src/main/java/${pkgPath}/mvi/CounterContract.kt`,
      content: `package ${opts.packageName}.mvi

data class CounterState(
    val count: Int = 0
)

sealed interface CounterIntent {
    data object Increment : CounterIntent
    data object Decrement : CounterIntent
    data object Reset : CounterIntent
}

sealed interface CounterEffect {
    data class ShowMessage(val text: String) : CounterEffect
}
`,
    },
    {
      relativePath: `app/src/main/java/${pkgPath}/mvi/CounterViewModel.kt`,
      content: `package ${opts.packageName}.mvi

import androidx.lifecycle.ViewModel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update

class CounterViewModel : ViewModel() {
    private val _state = MutableStateFlow(CounterState())
    val state: StateFlow<CounterState> = _state.asStateFlow()

    private val _effects = Channel<CounterEffect>(Channel.BUFFERED)
    val effects = _effects.receiveAsFlow()

    fun onIntent(intent: CounterIntent) {
        when (intent) {
            CounterIntent.Increment -> _state.update { it.copy(count = it.count + 1) }
            CounterIntent.Decrement -> _state.update { it.copy(count = maxOf(0, it.count - 1)) }
            CounterIntent.Reset -> {
                _state.value = CounterState(0)
                _effects.trySend(CounterEffect.ShowMessage("Counter reset"))
            }
        }
    }
}
`,
    },
    {
      relativePath: `app/src/main/java/${pkgPath}/MainActivity.kt`,
      content: `package ${opts.packageName}

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import ${opts.packageName}.mvi.CounterIntent
import ${opts.packageName}.mvi.CounterViewModel
import ${opts.packageName}.ui.theme.${safeName}Theme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ${safeName}Theme {
                MviCounterScreen()
            }
        }
    }
}

@Composable
fun MviCounterScreen(vm: CounterViewModel = viewModel()) {
    val state by vm.state.collectAsState()
    Scaffold { innerPadding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(innerPadding).padding(24.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text("MVI Count: \${state.count}", style = MaterialTheme.typography.headlineMedium)
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.padding(top = 16.dp)) {
                Button(onClick = { vm.onIntent(CounterIntent.Decrement) }) { Text("-") }
                Button(onClick = { vm.onIntent(CounterIntent.Increment) }) { Text("+") }
                Button(onClick = { vm.onIntent(CounterIntent.Reset) }) { Text("Reset") }
            }
        }
    }
}

@Preview(showBackground = true)
@Composable
fun MviCounterPreview() {
    ${safeName}Theme {
        MviCounterScreen()
    }
}
`,
    },
  ];
}
