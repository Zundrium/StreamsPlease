import java.awt.Color
import java.awt.Font
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import javax.imageio.ImageIO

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

fun tvBanner(logo: BufferedImage): BufferedImage {
    val banner = BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB)
    val paint = banner.createGraphics()
    paint.color = Color(17, 17, 17)
    paint.fillRect(0, 0, banner.width, banner.height)
    paint.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC)
    paint.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON)
    paint.drawImage(logo, 82, 12, 156, 102, null)
    paint.color = Color.WHITE
    paint.font = Font("SansSerif", Font.BOLD, 26)
    val title = "StreamsPlease"
    paint.drawString(title, (banner.width - paint.fontMetrics.stringWidth(title)) / 2, 148)
    paint.dispose()
    return banner
}

val prepareTvBanner = tasks.register("prepareTvBanner") {
    val logo = file("../../../src/lib/assets/logo.png")
    val banner = brandResources.map { it.file("drawable-xhdpi/streamsplease_banner.png") }
    inputs.file(logo)
    outputs.file(banner)
    doLast {
        val target = banner.get().asFile
        target.parentFile.mkdirs()
        ImageIO.write(tvBanner(ImageIO.read(logo)), "png", target)
    }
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
    dependsOn(prepareLauncherIcon, prepareTvBanner)
}

dependencies {
    implementation(project(":tauri-android"))
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("dev.jdtech.mpv:libmpv:1.0.0")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
}
