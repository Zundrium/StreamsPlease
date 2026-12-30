function Assert-AndroidStep([string] $Name) {
    if ($LASTEXITCODE -ne 0) { throw "$Name failed with exit code $LASTEXITCODE." }
}

function Find-AndroidVersion([string] $Directory) {
    $latest = Get-ChildItem -LiteralPath $Directory -Directory |
        Where-Object Name -Match '^\d+\.\d+\.\d+$' |
        Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
    if (-not $latest) { throw "No installed version found in $Directory." }
    return $latest.FullName
}

function Set-AndroidPaths([string] $Tools) {
    if (-not $env:JAVA_HOME) { $env:JAVA_HOME = "$Tools\jdk" }
    if (-not $env:ANDROID_HOME) {
        $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
        if (-not (Test-Path $env:ANDROID_HOME)) { $env:ANDROID_HOME = "$Tools\open\aosp" }
    }
    if (-not $env:NDK_HOME) { $env:NDK_HOME = Find-AndroidVersion "$env:ANDROID_HOME\ndk" }
    $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
    $env:ANDROID_NDK_ROOT = $env:NDK_HOME
    $env:ANDROID_NDK = $env:NDK_HOME
    $buildTools = Find-AndroidVersion "$env:ANDROID_HOME\build-tools"
    $env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$buildTools;$env:PATH"
    Assert-AndroidFiles $buildTools
}

function Assert-AndroidFiles([string] $BuildTools) {
    $required = @(
        "$env:JAVA_HOME\bin\java.exe", "$env:ANDROID_HOME\platforms\android-36\android.jar",
        "$env:NDK_HOME\source.properties", "$BuildTools\apksigner.bat"
    )
    foreach ($file in $required) {
        if (-not (Test-Path -LiteralPath $file)) { throw "Required Android build file missing at $file" }
    }
}

function Set-AndroidCMake {
    if (-not (Get-Command ninja.exe -ErrorAction SilentlyContinue)) {
        $ninja = Get-Item "$env:ProgramFiles\Microsoft Visual Studio\*\*\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja\ninja.exe" |
            Select-Object -First 1
        if ($ninja) { $env:PATH = "$($ninja.DirectoryName);$env:PATH" }
    }
    Get-Command cmake.exe, ninja.exe | Out-Null
    $env:CMAKE_GENERATOR = 'Ninja'
    $env:CMAKE_POLICY_VERSION_MINIMUM = '3.5'
}

function Initialize-AndroidBuild([string] $Tools) {
    Set-AndroidPaths $Tools
    Set-AndroidCMake
    $env:GRADLE_USER_HOME = "$Tools\gradle"
    $env:GRADLE_OPTS = '-Dorg.gradle.workers.max=6 -Dorg.gradle.project.android.builder.sdkDownload=false -Dorg.gradle.daemon=false'
    New-Item -ItemType Directory -Force "$env:GRADLE_USER_HOME\init.d" | Out-Null
    Copy-Item src-tauri\mobile\toolchain.gradle "$env:GRADLE_USER_HOME\init.d\streamsplease.gradle"
    if (-not (Test-Path 'src-tauri\gen\android\gradlew.bat')) {
        npm run tauri android init -- --ci --skip-targets-install
        Assert-AndroidStep 'Tauri Android initialization'
    }
}
