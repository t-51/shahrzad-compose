<div align="center">

<img src="resources/icon.png" alt="Shahrzad Compose" width="96" />

# Shahrzad Compose — Android Studio & Kotlin Pro

**مجموعهٔ کامل، سریع و بهینه برای توسعهٔ اندروید، Kotlin و Jetpack Compose در VS Code، VSCodium و Antigravity IDE**

**[English](readme.md) | [فارسی](README.fa.md) | [العربية](README.ar.md)**

*طراحی بصری، پیش‌نمایش زنده، بیلد، امضای انتشار، دیباگ، استریم صفحه گوشی و اتصال بی‌سیم با QR Code — سبک‌تر و سریع‌تر از IDEهای سنگین.*

</div>

---

## قابلیت‌های کلیدی

### ۱. پیش‌نمایش تعاملی Compose و XML + طراح بصری (Drag & Drop) + نمایش زندهٔ گوشی
- **پیش‌نمایش هم‌زمان `@Preview @Composable` و فایل‌های XML**: با کلیک روی CodeLens `Preview Composable` یا آیکون پیش‌نمایش، خروجی UI را کنار کد ببینید.
- **کشیدن و رها کردن (Drag & Drop) در Compose و XML**: ویجت‌ها را از پنل جمع‌شوندهٔ سمت چپ به صفحه بکشید، **ویجت‌های موجود در Compose را برای تغییر ترتیب یا انتقال به داخل کانتینرها (`Column`, `Row`, `Box`, `Card`, ...)** جابه‌جا کنید تا کد Kotlin به‌طور خودکار آپدیت شود، و ویژگی‌ها (متن، رنگ، فونت، شکل، Padding و اندازه) را در پنل Inspector ویرایش کنید.
- **نمایش زندهٔ صفحه گوشی (Live Stream & Snapshot)**: با دکمهٔ **▶ Live** صفحهٔ گوشی یا شبیه‌ساز متصل را به‌صورت زنده در پیش‌نمایش ببینید، مستقیم روی آن لمس/کلیک کنید، از دکمه‌های **Back / Home** استفاده کنید یا اسکرین‌شات فوری بگیرید.
- **قاب دستگاه‌ها و تم‌ها**: تغییر قاب گوشی (**Pixel 9**، **Pixel Fold**، **Pixel Tablet**، **Wear OS**، **Android TV**)، حالت روشن/تیره، چرخش افقی/عمودی و زوم.

### ۲. مرکز مدیریت ابزارها، بیلد و انتشار (`Toolchain, Build & Release Center`)
از نوار بالای پیش‌نمایش (**⚙ Build & Signing**) یا بالای پنل **Gradle & Variants** قابل دسترسی است:
- **مدیریت نسخهٔ Gradle و AGP**: مشاهدهٔ نسخه‌های کش‌شده روی سیستم (`~/.gradle/wrapper/dists`)، انتخاب جفت‌های سازگار Gradle + AGP، یا دانلود و اعمال نسخهٔ جدید با یک کلیک.
- **مدیریت نسخهٔ Kotlin و Java (JDK)**: تغییر نسخهٔ پلاگین Kotlin و سطح سازگاری Java/JVM (`8 / 11 / 17 / 21`) در فایل‌های پروژه، انتخاب JDKهای نصب‌شده یا دانلود و نصب خودکار **Temurin JDK 17 / 21**.
- **ساخت خروجی و Split پردازنده‌ها (Publish & ABI Splits)**: ساخت **Debug APK**، **Release APK** و **Release AAB** (گوگل‌پلی) با یک کلیک، به همراه تنظیم گرافیکی **ABI Splits** (`arm64-v8a`, `armeabi-v7a`, `x86_64`, `x86` و `Universal APK`) و نصب مستقیم خروجی روی دستگاه.
- **ساخت کلید و امضای انتشار اپ (Keystore & Signing)**: ساخت گرافیکی فایل `.jks` با `keytool` یا انتخاب کلید موجود، ایجاد خودکار `keystore.properties` (و افزودن به `.gitignore`) و پیکربندی `signingConfigs` در `app/build.gradle(.kts)`.

### ۳. اتصال بی‌سیم به ADB با QR Code
- با دستور **`Android Studio: Pair ADB over Wi-Fi (QR Code)...`** (یا آیکون موبایل در پنل **Devices & Emulators**)، کد QR جفت‌سازی اندروید ۱۱+ را اسکن کنید تا از طریق mDNS به‌صورت خودکار `adb pair` و `adb connect` انجام شود (همراه با فرم اتصال دستی).

### ۴. تم‌ها و فونت‌های رسمی اندروید استودیو
- دارای ۴ تم کامل با رنگ‌بندی محیط و کدهای Kotlin/Java/XML:
  - **Android Studio Dark (New UI)**
  - **Android Studio Darcula**
  - **Android Studio Light (IntelliJ)**
  - **Android Studio High Contrast**
- دستور **`Android Studio: Apply Android Studio Theme & Font...`** تم انتخابی را همراه با فونت `JetBrains Mono` و `fontLigatures` اعمال می‌کند.

### ۵. هوش مصنوعی کدنویسی (Kotlin LSP + Quick Fix + اسنیپت‌ها)
- پشتیبانی دوگانه از **JetBrains `kotlin-lsp`** و **`fwcd/kotlin-language-server`** با سینک خودکار کلاس‌پث Gradle (سازگار با Gradle 8 و Gradle 9) و `R.jar`، به‌همراه تحلیلگر سریع نحوی برای نمایش فوری خطاها.
- دیباگر کامل **JDWP**، لاگ‌کت زنده (**Logcat**)، مدیریت فایل‌های دستگاه (**Device File Explorer**) و ویزارد ساخت پروژهٔ جدید با ۹ قالب آماده.

---

## تصاویر محیط افزونه

### پیش‌نمایش و طراح بصری Jetpack Compose (Drag & Drop)
![Jetpack Compose Preview & Visual Designer](images/compose-preview-designer.png)

### پیش‌نمایش و طراح بصری XML
![XML Layout Preview & Visual Designer](images/xml-preview-designer.png)

### مدیریت نسخهٔ Gradle و AGP
![Gradle & AGP Version Manager](images/toolchain-gradle-agp.png)

### پابلیش خروجی APK / AAB و Split پردازنده‌ها
![Publish & ABI Splits](images/publish-abi-splits.png)

### ساخت کلید و امضای انتشار اپ (Keystore)
![App Signing & Keystore](images/signing-keystore.png)

### تم‌های اندروید استودیو و فونت JetBrains Mono
![Android Studio Themes Showcase](images/themes-showcase.png)

### ویزارد پروژه، دستگاه‌ها و دیباگر
![New Android Project Wizard](images/image1.png)

![Visual Designer & Devices](images/image2.png)

![Project Tools & Debugger](images/image3.png)

---

## اسنیپت‌های آماده (Code Snippets)

### Jetpack Compose (`.kt`)
- `comp`: تابع `@Composable`
- `prev` / `prevdark`: پیش‌نمایش `@Preview` و حالت دوگانه Light/Dark
- `compscreen`: صفحه کامل با `Scaffold` + `TopAppBar` + `@Preview`
- `col` / `row` / `box` / `lazycol` / `lazyrow`: چیدمان‌ها و لیست‌های Compose
- `ctext` / `cbtn` / `ccard` / `textfield` / `scaffold` / `dialog`: کامپوننت‌های Material 3
- `navhost` / `rem` / `collect` / `leffect` / `perm`: ناوبری، State، سایدافکت و مجوزها

### Android، معماری، دیتابیس و Kotlin (`.kt`)
- `act` / `vm` / `hiltvm` / `hiltmod`: اکتیویتی، ViewModel + StateFlow و Hilt
- `rooment` / `roomdao` / `roomdb` / `retro`: Room و Retrofit
- `sealedui` / `toast` / `intent` / `logd` / `loge`: ابزارهای اندروید
- `main` / `fun` / `sfun` / `class` / `dclass` / `sealed` / `enum` / `iface` / `obj` / `compobj` / `when` / `try` / `for` / `lazy` / `launch` / `flow` / `test` / `runtest`

### XML اندروید (`.xml`)
- `clroot` / `ll` / `tv` / `btn` / `et` / `iv` / `rv` / `str` / `clr`
