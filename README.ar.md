<div align="center">

<img src="resources/icon.png" alt="Shahrzad Compose" width="96" />

# Shahrzad Compose — Android Studio & Kotlin Pro

**بيئة متكاملة وسريعة لتطوير تطبيقات Android و Kotlin و Jetpack Compose داخل VS Code و VSCodium و Antigravity IDE**

**[English](readme.md) | [فارسی](README.fa.md) | [العربية](README.ar.md)**

*تصميم مرئي، معاينة فورية، بناء وتوقيع ونشر التطبيقات، تصحيح أخطاء JDWP، بث شاشة الهاتف، والاتصال اللاسلكي عبر رمز QR — أخف وأسرع من بيئات التطوير الثقيلة.*

</div>

---

## الميزات الرئيسية

### ١. المعاينة التفاعلية لـ Compose و XML + المصمم المرئي (Drag & Drop) + البث المباشر للهاتف
- **معاينة حية لـ `@Preview @Composable` وملفات XML**: اعرض واجهاتك مباشرة بجانب الكود عبر CodeLens `Preview Composable`.
- **السحب والإفلات (Drag & Drop) في Compose و XML**: اسحب العناصر من لوحة **Widgets** القابلة للطي، أو **اسحب عناصر Compose الحالية لإعادة ترتيبها أو نقلها داخل الحاويات (`Column`, `Row`, `Box`, `Card`, ...)** مع تحديث كود Kotlin تلقائياً، وعدّل الخصائص من لوحة **Inspector** القابلة للطي.
- **البث المباشر لشاشة الهاتف (Live Stream & Snapshot)**: اضغط **▶ Live** لعرض شاشة الهاتف أو المحاكي مباشرة مع التفاعل باللمس وأزرار **Back / Home** والتقاط لقطات الشاشة.
- **إطارات الأجهزة والسمات**: بدّل بين إطارات **Pixel 9** و **Pixel Fold** و **Pixel Tablet** و **Wear OS** و **Android TV** والوضع الفاتح/الداكن.

### ٢. مركز الأدوات والبناء والنشر (`Toolchain, Build & Release Center`)
يمكن فتحه مباشرة من شريط المعاينة (**⚙ Build & Signing**) أو من لوحة **Gradle & Variants**:
- **إدارة إصدارات Gradle و AGP**: عرض النسخ المحفوظة محلياً (`~/.gradle/wrapper/dists`)، التبديل بين إصدارات متوافقة من Gradle + AGP، أو تنزيل وتطبيق إصدار جديد بنقرة واحدة.
- **إدارة Kotlin و Java (JDK)**: تعديل إصدار Kotlin ومستوى التوافق لـ Java/JVM (`8 / 11 / 17 / 21`) في ملفات المشروع، أو تنزيل وتثبيت **Temurin JDK 17 / 21** تلقائياً.
- **البناء والنشر وتقسيم المعالجات (Publish & ABI Splits)**: بناء **Debug APK** و **Release APK** و **Release AAB** بنقرة واحدة، مع إعداد رسومي لـ **ABI Splits** (`arm64-v8a`, `armeabi-v7a`, `x86_64`, `x86`, `Universal APK`).
- **إنشاء المفاتيح وتوقيع الإصدار (Keystore & Signing)**: إنشاء ملف `.jks` عبر `keytool` أو اختيار مفتاح موجود، وتكوين `keystore.properties` و `signingConfigs` في `app/build.gradle(.kts)` تلقائياً.

### ٣. الاتصال اللاسلكي بـ ADB عبر رمز QR
- استخدم الأمر **`Android Studio: Pair ADB over Wi-Fi (QR Code)...`** للاقتران اللاسلكي بأجهزة Android 11+ عبر مسح رمز QR مع الاكتشاف والاتصال التلقائي عبر mDNS أو الإدخال اليدوي.

### ٤. سمات وخطوط Android Studio الرسمية
- يتضمن ٤ سمات مدمجة: **Android Studio Dark (New UI)**، **Android Studio Darcula**، **Android Studio Light (IntelliJ)**، و **Android Studio High Contrast** مع دعم خط `JetBrains Mono` عبر الأمر **`Android Studio: Apply Android Studio Theme & Font...`**.

### ٥. ذكاء اصطناعي للكود (Kotlin LSP + اختصارات Snippets)
- دعم مزدوج لـ **JetBrains `kotlin-lsp`** و **`fwcd/kotlin-language-server`** مع مزامنة تلقائية لمكتبات Gradle (متوافق مع Gradle 8 و 9) ومحلل أخطاء نحوية فوري.
- مصحح أخطاء **JDWP**، عارض **Logcat** المباشر، مستكشف ملفات الجهاز، ومعالج إنشاء مشاريع جديدة بـ ٩ قوالب جاهزة.

---

## لقطات الشاشة

### المصمم المرئي ومعاينة Jetpack Compose
![Jetpack Compose Preview & Visual Designer](images/compose-preview-designer.png)

### المصمم المرئي ومعاينة XML
![XML Layout Preview & Visual Designer](images/xml-preview-designer.png)

### إدارة إصدارات Gradle و AGP
![Gradle & AGP Version Manager](images/toolchain-gradle-agp.png)

### بناء ونشر التطبيق وتقسيم المعالجات (ABI Splits)
![Publish & ABI Splits](images/publish-abi-splits.png)

### إنشاء المفاتيح وتوقيع الإصدار (Keystore)
![App Signing & Keystore](images/signing-keystore.png)

### سمات Android Studio وخط JetBrains Mono
![Android Studio Themes Showcase](images/themes-showcase.png)

### معالج المشروع والأجهزة ومصحح الأخطاء
![New Android Project Wizard](images/image1.png)

![Visual Designer & Devices](images/image2.png)

![Project Tools & Debugger](images/image3.png)

---

## اختصارات الكود (Code Snippets)

### Jetpack Compose (`.kt`)
- `comp`، `prev`، `prevdark`، `compscreen`، `col`، `row`، `box`، `lazycol`، `lazyrow`، `ctext`، `cbtn`، `ccard`، `textfield`، `scaffold`، `dialog`، `navhost`، `rem`، `collect`، `leffect`، `perm`

### Android و Kotlin (`.kt`)
- `act`، `vm`، `hiltvm`، `hiltmod`، `rooment`، `roomdao`، `roomdb`، `retro`، `sealedui`، `toast`، `intent`، `logd`، `loge`، `main`، `fun`، `sfun`، `class`، `dclass`، `sealed`، `enum`، `iface`، `obj`، `compobj`، `when`، `try`، `for`، `lazy`، `launch`، `flow`، `test`، `runtest`

### XML (`.xml`)
- `clroot`، `ll`، `tv`، `btn`، `et`، `iv`، `rv`، `str`، `clr`
