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

. "$PSScriptRoot\android\toolchain.ps1"
. "$PSScriptRoot\android\signing.ps1"
. "$PSScriptRoot\android\edition.ps1"

$architectures = @{ arm64 = 'aarch64'; arm = 'armv7'; x86 = 'i686'; x86_64 = 'x86_64' }

function Invoke-AndroidBuild([string] $Target, [string] $VersionFile) {
    [string[]] $options = @(switch ($Target) {
        'universal' { @() }
        'all' { @('--split-per-abi') }
        default { @('--split-per-abi', '--target', $architectures[$Target]) }
    })
    $options += @('--config', $VersionFile)
    npm run tauri android build -- --ci --apk @options
    Assert-AndroidStep 'Tauri Android build'
}

function Write-AndroidVersion([string] $Version) {
    $file = Join-Path ([IO.Path]::GetTempPath()) "StreamsPlease-$([guid]::NewGuid()).json"
    @{ version = $Version; bundle = @{ android = @{ versionCode = Get-AndroidVersionCode $Version } } } |
        ConvertTo-Json -Depth 3 | Set-Content -LiteralPath $file -Encoding utf8
    return $file
}

function Write-AndroidPackages([string] $Target, $Edition, [string] $Tools) {
    $output = New-Item -ItemType Directory -Force artifacts
    $packages = if ($Target -eq 'all') { $architectures.Keys } else { @($Target) }
    $key = Get-AndroidSigningKey "$Tools\signing"
    foreach ($abi in $packages) {
        Write-AndroidPackage $abi $Edition $key $output.FullName
    }
}

$versionFile = $null
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $tools = Join-Path $env:LOCALAPPDATA 'StreamsPleaseTools'
    Initialize-AndroidBuild $tools
    $edition = Get-AndroidEdition
    if ($Version) { $edition.version = $Version }
    $versionFile = Write-AndroidVersion $edition.version
    Invoke-AndroidBuild $Target $versionFile
    Write-AndroidPackages $Target $edition $tools
} finally {
    Remove-Item Env:\STREAMSPLEASE_SIGNING_PASSWORD -ErrorAction SilentlyContinue
    if ($versionFile) { Remove-Item -LiteralPath $versionFile -ErrorAction SilentlyContinue }
    Pop-Location
}
