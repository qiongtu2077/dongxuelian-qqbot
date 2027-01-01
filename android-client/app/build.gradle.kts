import java.time.Instant
import java.net.URI

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// 发行元数据只由构建参数提供，禁止从配对服务器或设备资料推断。
val originalRepo = providers.gradleProperty("lian.originalRepository")
    .getOrElse("https://github.com/qiongtu2077/dongxuelian-qqbot").trimEnd('/')
val releaseRepo = providers.gradleProperty("lian.repository").getOrElse(originalRepo).trimEnd('/')
val releaseId = providers.gradleProperty("lian.applicationId").getOrElse("app.lian.mobile")
// 派生包沿用源码命名空间，安装身份、存储和文件共享授权随 applicationId 隔离。
require(releaseId.matches(Regex("[A-Za-z][A-Za-z0-9_]*(?:[.][A-Za-z][A-Za-z0-9_]*)+"))) {
    "lian.applicationId 需要至少两段以字母开头的应用标识"
}
val manifestUrl = providers.gradleProperty("lian.updateManifest")
    .getOrElse("$releaseRepo/releases/latest/download/latest.json")
val autoUpdate = providers.gradleProperty("lian.autoUpdate").orNull?.toBooleanStrict()
val builtAt = providers.environmentVariable("SOURCE_DATE_EPOCH").orNull?.let { Instant.ofEpochSecond(it.toLong()) } ?: Instant.now()

android {
    namespace = "app.lian.mobile"
    compileSdk = 36

    defaultConfig {
        applicationId = releaseId
        minSdk = 28
        targetSdk = 36
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        versionCode = providers.gradleProperty("lian.versionCode").getOrElse("25").toInt()
        versionName = providers.gradleProperty("lian.versionName").getOrElse("2.1.1")
        manifestPlaceholders["displayName"] = providers.gradleProperty("lian.name").getOrElse("莲莲控制台")
        manifestPlaceholders["iconName"] = providers.gradleProperty("lian.icon").getOrElse("@drawable/lianlian")
        val links = mapOf(
            "ORIGINAL_REPO" to originalRepo,
            "REPOSITORY" to releaseRepo,
            "FEEDBACK" to providers.gradleProperty("lian.feedback").getOrElse("$releaseRepo/issues"),
            "UPDATE_MANIFEST" to manifestUrl,
            "UPDATES" to providers.gradleProperty("lian.updates").getOrElse("$releaseRepo/releases")
        )
        links.forEach { (name, url) ->
            val uri = URI(url)
            require(uri.toASCIIString() == url && uri.scheme == "https" && uri.host != null &&
                uri.port in -1..65535 && uri.port != 0 && uri.userInfo == null && uri.query == null && uri.fragment == null)
            buildConfigField("String", name, "\"$url\"")
        }
        buildConfigField("String", "BUILD_TIME", "\"$builtAt\"")
    }
    buildTypes {
        debug {
            buildConfigField("boolean", "AUTO_UPDATE", (autoUpdate ?: false).toString())
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
            manifestPlaceholders["displayName"] = providers.gradleProperty("lian.name").getOrElse("莲莲控制台") + " · 测试"
        }
        release {
            buildConfigField("boolean", "AUTO_UPDATE", (autoUpdate ?: true).toString())
            // 构建未签名发行包，原发行证书只在本机发布时使用。
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation(platform("androidx.compose:compose-bom:2025.10.01"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-core:1.7.8")
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.4")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")
    implementation("androidx.work:work-runtime:2.10.5")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    implementation("com.google.zxing:core:3.5.3")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
    androidTestImplementation(platform("androidx.compose:compose-bom:2025.10.01"))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
}
