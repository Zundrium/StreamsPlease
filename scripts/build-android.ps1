[CmdletBinding()]
param(
    [ValidateSet('arm64', 'arm', 'x86_64', 'x86', 'universal', 'all')]
    [string] $Target = 'arm64',
    [ValidatePattern('^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$')]
    [string] $Version
)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or $PSVersionTable.PSVersion.Major -lt 7) {
    throw 'Build Android packages with PowerShell 7 on Windows.'
}

function Assert-AndroidStep([string] $Name) {
    if ($LASTEXITCODE -ne 0) { throw "$Name failed with exit code $LASTEXITCODE." }
}

function Get-AndroidSigningKey([string] $Directory) {
    $key = Join-Path $Directory 'streamsplease.p12'
    $password = Join-Path $Directory 'password.dpapi'
    if ((Test-Path $key) -ne (Test-Path $password)) {
        throw 'Restore the missing signing file before building an update.'
    }
    if (-not (Test-Path $key)) {
        $folder = New-Item -ItemType Directory -Force -Path $Directory
        $acl = [System.Security.AccessControl.DirectorySecurity]::new()
        $acl.SetAccessRuleProtection($true, $false)
        $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
        $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new(
            $user, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'
        ))
        Set-Acl -LiteralPath $folder.FullName -AclObject $acl
        $bytes = [byte[]]::new(32)
        [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
        $env:STREAMSPLEASE_SIGNING_PASSWORD = [Convert]::ToBase64String($bytes)
        $env:STREAMSPLEASE_SIGNING_PASSWORD | ConvertTo-SecureString -AsPlainText -Force |
            ConvertFrom-SecureString | Set-Content -LiteralPath $password
        & keytool.exe -genkeypair -storetype PKCS12 -keyalg RSA -keysize 3072 -dname 'CN=StreamsPlease Android' -alias streamsplease -validity 10000 -storepass:env STREAMSPLEASE_SIGNING_PASSWORD -keystore $key
        Assert-AndroidStep 'Key generation'
    } else {
        $env:STREAMSPLEASE_SIGNING_PASSWORD = Get-Content -LiteralPath $password |
            ConvertTo-SecureString | ConvertFrom-SecureString -AsPlainText
    }
    return $key
}

$versionFile = $null
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $tools = Join-Path $env:LOCALAPPDATA 'StreamsPleaseTools'
    if (-not $env:JAVA_HOME) { $env:JAVA_HOME = "$tools\jdk" }
    if (-not $env:ANDROID_HOME) {
        $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
        if (-not (Test-Path $env:ANDROID_HOME)) { $env:ANDROID_HOME = "$tools\open\aosp" }
    }
    if (-not $env:NDK_HOME) {
        $env:NDK_HOME = (Get-ChildItem "$env:ANDROID_HOME\ndk" -Directory |
            Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).FullName
    }
    $buildTools = (Get-ChildItem "$env:ANDROID_HOME\build-tools" -Directory |
        Where-Object Name -Match '^\d+\.\d+\.\d+$' |
        Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).FullName
    foreach ($file in @("$env:JAVA_HOME\bin\java.exe", "$env:ANDROID_HOME\platforms\android-36\android.jar",
                         "$env:NDK_HOME\source.properties", "$buildTools\apksigner.bat")) {
        if (-not (Test-Path $file)) { throw "Required Android build file missing at $file" }
    }
    $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
    $env:ANDROID_NDK_ROOT = $env:NDK_HOME
    $env:ANDROID_NDK = $env:NDK_HOME
    $env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$buildTools;$env:PATH"
    if (-not (Get-Command ninja.exe -ErrorAction SilentlyContinue)) {
        $ninja = Get-Item "$env:ProgramFiles\Microsoft Visual Studio\*\*\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja\ninja.exe" |
            Select-Object -First 1
        if ($ninja) { $env:PATH = "$($ninja.DirectoryName);$env:PATH" }
    }
    Get-Command cmake.exe, ninja.exe | Out-Null
    $env:CMAKE_GENERATOR = 'Ninja'
    $env:CMAKE_POLICY_VERSION_MINIMUM = '3.5'
    $env:GRADLE_USER_HOME = "$tools\gradle"
    $env:GRADLE_OPTS = '-Dorg.gradle.workers.max=6 -Dorg.gradle.project.android.builder.sdkDownload=false -Dorg.gradle.daemon=false'
    New-Item -ItemType Directory -Force "$env:GRADLE_USER_HOME\init.d" | Out-Null
    Copy-Item src-tauri\mobile\toolchain.gradle "$env:GRADLE_USER_HOME\init.d\streamsplease.gradle"
    if (-not (Test-Path 'src-tauri\gen\android\gradlew.bat')) {
        npm run tauri android init -- --ci --skip-targets-install
        Assert-AndroidStep 'Tauri Android initialization'
    }
    $architectures = @{ arm64 = 'aarch64'; arm = 'armv7'; x86 = 'i686'; x86_64 = 'x86_64' }
    [string[]] $options = @(switch ($Target) {
        'universal' { @() }
        'all' { @('--split-per-abi') }
        default { @('--split-per-abi', '--target', $architectures[$Target]) }
    })
    if ($Version) {
        $versionFile = Join-Path ([IO.Path]::GetTempPath()) "StreamsPlease-$([guid]::NewGuid()).json"
        @{ version = $Version } | ConvertTo-Json | Set-Content -LiteralPath $versionFile -Encoding utf8
        $options += @('--config', $versionFile)
    } else {
        $Version = (Get-Content 'src-tauri\tauri.conf.json' -Raw | ConvertFrom-Json).version
    }
    npm run tauri android build -- --ci --apk @options
    Assert-AndroidStep 'Tauri Android build'
    $output = New-Item -ItemType Directory -Force artifacts
    $packages = if ($Target -eq 'all') { $architectures.Keys } else { @($Target) }
    $key = Get-AndroidSigningKey "$tools\signing"
    foreach ($abi in $packages) {
        $unsigned = Get-Item "src-tauri\gen\android\app\build\outputs\apk\$abi\release\app-$abi-release-unsigned.apk"
        $manifest = & aapt2.exe dump badging $unsigned.FullName
        Assert-AndroidStep 'Read APK version'
        if (!$manifest[0].Contains("versionName='$Version'")) { throw "Unexpected APK version in $unsigned" }
        $apk = Join-Path $output.FullName "StreamsPlease-$Version-android-$abi.apk"
        & zipalign.exe -c -P 16 4 $unsigned.FullName
        Assert-AndroidStep 'APK alignment check'
        & apksigner.bat sign --ks $key --ks-key-alias streamsplease --ks-pass env:STREAMSPLEASE_SIGNING_PASSWORD --v4-signing-enabled false --out $apk $unsigned.FullName
        Assert-AndroidStep 'APK signing'
        & apksigner.bat verify --verbose --print-certs $apk
        Assert-AndroidStep 'APK signature verification'
        $hash = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash  $(Split-Path -Leaf $apk)" | Set-Content "$apk.sha256" -Encoding ascii
        Write-Output "Built $apk"
    }
} finally {
    Remove-Item Env:\STREAMSPLEASE_SIGNING_PASSWORD -ErrorAction SilentlyContinue
    if ($versionFile) { Remove-Item -LiteralPath $versionFile -ErrorAction SilentlyContinue }
    Pop-Location
}
