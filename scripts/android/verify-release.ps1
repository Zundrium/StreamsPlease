[CmdletBinding()]
param(
    [ValidatePattern('^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$')]
    [string] $PreviousVersion
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\toolchain.ps1"
. "$PSScriptRoot\signing.ps1"
. "$PSScriptRoot\edition.ps1"

function Get-AndroidSigner([string] $Apk) {
    $result = & apksigner.bat verify --print-certs $Apk
    Assert-AndroidStep "Verify $Apk"
    $certificates = @($result | Select-String '^Signer #\d+ certificate SHA-256 digest: ([0-9a-f]{64})$')
    if ($certificates.Count -ne 1) { throw "Expected one signer on $Apk" }
    return $certificates[0].Matches[0].Groups[1].Value
}

function Get-AndroidPackageCode([string] $Apk) {
    $info = & aapt2.exe dump badging $Apk
    Assert-AndroidStep "Read version code of $Apk"
    if ($info[0] -notmatch " versionCode='(\d+)'") { throw "Missing version code on $Apk" }
    return [int] $Matches[1]
}

function Assert-AndroidUpgrade([string] $Apk, [string] $PreviousApk) {
    $code = Get-AndroidPackageCode $Apk
    $previous = Get-AndroidPackageCode $PreviousApk
    if ($code -le $previous) { throw "$Apk has version code $code, which must be above $previous" }
}

function Assert-AndroidLauncher([string] $Apk) {
    $info = & aapt2.exe dump badging $Apk
    Assert-AndroidStep "Check launchers on $Apk"
    if (!($info -match '^launchable-activity:')) { throw "Missing launcher on $Apk" }
    if (!($info -match '^leanback-launchable-activity:')) { throw "Missing TV launcher on $Apk" }
    if (!($info -match "^application: label='StreamsPlease'.*banner='res/")) { throw "Missing name or TV banner on $Apk" }
    foreach ($feature in 'software.leanback', 'hardware.touchscreen', 'hardware.camera', 'hardware.camera.autofocus') {
        if (!($info -match "uses-feature-not-required: name='android.$feature'")) { throw "$Apk requires $feature" }
    }
}

function Test-AndroidReleasePackage($Edition, [string] $Abi, [string] $Signer) {
    $name = "$(Get-AndroidPrefix $Edition)-$Abi.apk"
    $apk = (Get-Item -LiteralPath "artifacts\$name").FullName
    Assert-AndroidPackage $apk $Edition
    Assert-AndroidLauncher $apk
    if ((Get-AndroidSigner $apk) -ne $Signer) { throw "Unexpected signing certificate for $name" }
    $hash = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant()
    if ((Get-Content -LiteralPath "$apk.sha256" -Raw).Trim() -cne "$hash  $name") {
        throw "Unexpected checksum for $name"
    }
    Write-Output "Verified $name"
}

Push-Location (Join-Path $PSScriptRoot '..\..')
try {
    Set-AndroidPaths "$env:LOCALAPPDATA\StreamsPleaseTools"
    $reference = $PreviousVersion ? $PreviousVersion : (Get-AndroidEdition).version
    $referenceApk = "artifacts\StreamsPlease-$reference-android-arm64.apk"
    $signer = Get-AndroidSigner $referenceApk
    $edition = Get-AndroidEdition
    foreach ($abi in 'arm64', 'arm', 'x86_64', 'x86', 'universal') {
        Test-AndroidReleasePackage $edition $abi $signer
        if ($PreviousVersion) {
            Assert-AndroidUpgrade "artifacts\$(Get-AndroidPrefix $edition)-$abi.apk" $referenceApk
        }
    }
} finally {
    Pop-Location
}
