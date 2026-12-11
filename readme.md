<div align="center">

<img src="https://git.levalex01.ca/Levalex01/android-studio-sur-vscodium/raw/branch/main/resources/icon.png" alt="Android Studio for VSCODIUM" width="96" />

# Android Studio for VSCODIUM

**The complete Kotlin & Jetpack Compose Android development suite — built natively for VSCodium, VS Code, and Antigravity IDE.**

[![Version](https://img.shields.io/badge/version-0.9.1-3DDC84?style=flat-square)](https://git.levalex01.ca/Levalex01/android-studio-sur-vscodium)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue?style=flat-square)](#requirements)
[![Kotlin](https://img.shields.io/badge/Kotlin-2.x%20%2F%20Compose-7F52FF?style=flat-square)](#smart-kotlin--androidx-intellisense)
[![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square)](https://git.levalex01.ca/Levalex01/android-studio-sur-vscodium/src/branch/main/LICENSE)

*Build, run, debug, preview, inspect devices, and install Android SDK & JDK 21 in one click — without opening heavy JetBrains IDEs.*

</div>

---

## Why Android Studio for VSCODIUM?

Traditional Android development locks you into multi-gigabyte IDE installs. **Android Studio for VSCODIUM** brings a complete, zero-compromise Android workflow directly into your lightweight editor:

- **Zero-Setup Environment** — Built-in **1-click installer for Android SDK & Eclipse Temurin JDK 21**, plus automatic `gradle-wrapper.jar` recovery and API level switching for school, lab, or fresh machines.
- **Full Native Kotlin & AndroidX Support** — JetBrains Kotlin LSP & KLS integration with automatic AAR/JAR classpath indexing, `androidx.*` & Material Icons auto-import, `R.*` go-to-definition, and Android Studio 4-space code formatting.
- **Real JDWP Step-by-Step Debugger** — Set breakpoints inside Kotlin classes, lambdas, and `@Composable` functions, inspect expandable objects & arrays, evaluate Watch expressions, edit variables live, and catch exceptions.
- **Cross-Platform Out of the Box** — Engineered for **Windows 10/11**, **macOS (Apple Silicon & Intel)**, and **Linux**.

---

## Key Features

### Visual New Project Wizard (9 Ready-to-Run Templates)
Launch **`Android Studio: New Android Kotlin Project...`** (or click the **+** button in the **Android Project** view) for an Android Studio-style 2-step gallery wizard:
- **Jetpack Compose (Material 3)**: Empty Activity, Bottom Navigation (`NavHost`), Navigation Drawer (`ModalNavigationDrawer`), Searchable List & Detail, MVVM + `ViewModel`/`StateFlow`, and Login & Auth Flow.
- **Android Views (XML)**: Empty Views Activity (`ViewBinding`) and Bottom Navigation (`BottomNavigationView` + 3 `Fragment`s).
- **Minimal**: Blank Android Gradle project (`No Activity`).
- Automatically writes `local.properties`, selects your installed `compileSdk`, and downloads the Gradle Wrapper if enabled.

### 1-Click Android SDK & JDK 21 Installer + SDK Manager
No Android Studio installed? Start immediately from the editor:
- **Install Android SDK Automatically**: Downloads official Google Command-line Tools, accepts licenses, installs `platform-tools`, `platforms;android-*`, `build-tools`, and optional `emulator`, and configures `androidStudio.sdkPath`.
- **Smart JDK Compatibility Guard & Temurin JDK 21 Installer**: Automatically detects and prioritizes Android-compatible LTS JDKs (21 / 17) over incompatible JDK 24/25 runtimes, with 1-click Temurin JDK 21 setup.
- **SDK & API Switcher**: Switch SDK folders or update module `compileSdk` / `targetSdk` directly from the status bar (`SDK: API XX`).
- **Visual SDK Manager Webview**: Search, install, and uninstall Android platforms, system images, build tools, and NDK packages.

### Smart Kotlin & AndroidX IntelliSense
- **Dual LSP Support**: Works with **JetBrains `kotlin-lsp`** (`workspace.json`) and **`fwcd/kotlin-language-server`** (`kls-classpath`), with a guided installer (`Android Studio: Install / Update Kotlin Language Server`).
- **Auto-Sync Dependencies**: Watches `build.gradle`, `build.gradle.kts`, and `gradle/libs.versions.toml` and automatically re-syncs your Android classpath & `R.jar` when libraries are added.
- **Full Package & Import Completion**: Real-time hierarchical completion after `import ` for `androidx.navigation.*`, `androidx.compose.material.icons.*`, project `.kt` files, and synced `.jar` libraries.
- **1-Click Missing Dependency Quick Fixes**: Importing or using `NavHost`, `Icons.Default.*`, Room, DataStore, Coil, or Retrofit offers a Quick Fix to add the library to `build.gradle(.kts)` and sync Gradle automatically.
- **Native `R.*` IntelliSense & 4-Space Formatter**: Auto-complete and `Cmd/Ctrl+Click` `R.string.*`, `R.color.*`, `R.drawable.*`, `R.layout.*`, and `R.id.*`, plus clean 4-space Android Studio Kotlin formatting.

### Full Android JDWP Debugger
Debug live on physical USB/Wi-Fi devices and emulators (`type: "android-kotlin"`):
- **Launch & Attach**: One-click **Debug** from the editor toolbar/status bar, or **Attach Debugger to Android Process...** from the Devices view.
- **Kotlin Breakpoints**: Place breakpoints in `.kt` and `.java` files — including lambdas, coroutines, and `ComposableSingletons` — with automatic verification when classes load.
- **Conditional Breakpoints, Hit Counts & Logpoints**: Filter hits (`count > 5 && name == "Alex"`, `>= 3`, `% 5 == 0`) or log interpolated expressions (`Clicked {user.name}`) to the Debug Console without pausing.
- **Deep Variable Inspection**: Expand **Locals**, **`this`**, **Statics**, objects (including inherited fields), and arrays (`[0]`, `[1]`, ...).
- **Watch, Hover & Live Edit**: Evaluate dotted/indexed expressions (`user.items[0].title`) and modify primitives or `String` values live with `setVariable`.
- **Exception Breakpoints**: Break on caught or uncaught exceptions with exception type and message details.

### Gradle Build, Run, Test & Status Bar
- Multi-module Gradle awareness (`.kts` and Groovy DSL), build variants (`debug`, `release`, `productFlavors`), and **Gradle & Variants** sidebar view.
- Automatic `gradle-wrapper.jar` & script recovery on project open/build.
- Inline **Problems** diagnostics for Kotlin (`kotlinc`), Java (`javac`), and XML (`aapt2`).
- **Run Test** / **Debug Test** CodeLens directly above `@Test` functions.

### Devices, Emulators (AVD), Logcat & Device File Explorer
- **Devices & Emulators**: Boot AVDs (normal, Cold Boot, Wipe Data), create new AVDs, pair/connect ADB over Wi-Fi (`adb pair` / `adb connect`), take screenshots, open ADB shell, send Deep Links, toggle Layout Bounds, and switch Device Dark Mode.
- **Real-Time Logcat Panel**: Filter by log level (`V/D/I/W/E/A`), text or Regex, **App PID only**, pause/resume, export `.log`, and click stacktrace links to jump straight to `(File.kt:line)`.
- **Device File Explorer**: Browse, upload, download, create folders, and delete files on connected devices (`/sdcard`, `/data/local/tmp`, and `/data/data/<package>`).

### Interactive Compose & XML UI Preview
- Preview `@Preview @Composable` functions (via CodeLens **Preview Composable**) and Android XML layouts side-by-side.
- Switch device frames (**Pixel 9**, **Pixel 9 Pro XL**, **Pixel Fold**, **Pixel Tablet**), Light/Dark Material 3 theme, orientation, zoom, jump to source on click, or capture a live **Device Snapshot**.

---

## Quick Start

### Install from Marketplace
Search for **`Android Studio for VSCODIUM`** (`levalex01.vscodium-android-studio`) in the **Extensions** panel of **VS Code**, **VSCodium**, or **Antigravity IDE**, or install via CLI:

```bash
code --install-extension levalex01.vscodium-android-studio
```

```bash
codium --install-extension levalex01.vscodium-android-studio
```

### Build & Run Your First App
1. Open the **Android Studio** icon in the Activity Bar.
2. Click **New Android Project** to scaffold an app from 9 templates (or open an existing Android Gradle project).
3. If prompted for an Android SDK or JDK 21, click **Install Android SDK Automatically...** / **Install JDK 21 (Automatic)** right inside the IDE.
4. Select your device/emulator in the status bar and press **Run** (`Cmd+Shift+R` / `Ctrl+Shift+R`) or **Debug** (`Cmd+Shift+D` / `Ctrl+Shift+D`).

---

## Keyboard Shortcuts

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| **Run Android App** | `Cmd+Shift+R` | `Ctrl+Shift+R` |
| **Debug Android App** | `Cmd+Shift+D` | `Ctrl+Shift+D` |
| **Open Logcat** | `Cmd+6` | `Alt+6` |
| **Open UI Preview** | `Cmd+Alt+P` | `Ctrl+Shift+P` *(or CodeLens)* |

---

## Key Extension Settings

| Setting | Default | Description |
| --- | --- | --- |
| `androidStudio.sdkPath` | `""` | Custom Android SDK path (auto-detected if empty) |
| `androidStudio.jdkPath` | `""` | Custom JDK / JBR home path (auto-selects LTS 21/17 if empty) |
| `androidStudio.gradle.autoDownloadWrapper` | `true` | Auto-download missing `gradle-wrapper.jar` & wrapper scripts |
| `androidStudio.kotlinLsp.mode` | `"auto"` | LSP engine (`auto`, `jetbrains-lsp`, `kls`, `custom`, `disabled`) |
| `androidStudio.kotlinLsp.autoSyncAndroidWorkspace` | `true` | Auto-sync `workspace.json` / classpath & `R.jar` on dependency changes |
| `androidStudio.kotlinLsp.jvmTarget` | `"17"` | JVM bytecode target (`1.8`, `11`, `17`, `21`) |
| `androidStudio.formatting.provider` | `"android-studio"` | 4-space Android Studio formatter (`android-studio`, `lsp`, `disabled`) |
| `androidStudio.debug.jdwpPort` | `8700` | Local TCP port for ADB JDWP debugging |

---

## Requirements

- **VSCodium**, **Visual Studio Code (`>= 1.95.0`)**, or **Antigravity IDE**
- **Windows 10/11**, **macOS**, or **Linux**
- **JDK 17 or JDK 21** & **Android SDK** *(both can be installed automatically from inside the extension)*

---

## Source & License

- **Repository**: [git.levalex01.ca/Levalex01/android-studio-sur-vscodium](https://git.levalex01.ca/Levalex01/android-studio-sur-vscodium)
- **License**: [MIT](https://git.levalex01.ca/Levalex01/android-studio-sur-vscodium/src/branch/main/LICENSE)
