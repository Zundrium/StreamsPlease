plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

val brandResources = layout.buildDirectory.dir("generated/branding")
val prepareLauncherIcon = tasks.register<Copy>("prepareLauncherIcon") {
    from(file("../../icons/icon.png"))
    rename { "streamsplease.png" }
    into(brandResources.map { it.dir("drawable-nodpi") })
}

android {
    namespace = "app.streamsplease.bridge"
    compileSdk = 36
    sourceSets["main"].res.srcDir(brandResources)

    defaultConfig {
        minSdk = 26
        consumerProguardFiles("consumer-rules.pro")
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}

kotlin {
    compilerOptions.jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_1_8)
}

tasks.named("preBuild").configure {
    dependsOn(prepareLauncherIcon)
}

dependencies {
    implementation(project(":tauri-android"))
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("dev.jdtech.mpv:libmpv:1.0.0")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
}
