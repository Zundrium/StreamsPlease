[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$')]
    [string] $FromVersion
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\edition.ps1"

function Read-ArchiveText($Archive, [string] $Name) {
    $stream = $Archive.GetEntry($Name).Open()
    $reader = [IO.StreamReader]::new($stream)
    try { return $reader.ReadToEnd() } finally { $reader.Dispose() }
}

function Get-ArchiveHash($Entry) {
    $stream = $Entry.Open()
    try {
        $digest = [Security.Cryptography.SHA256]::HashData($stream)
        return [Convert]::ToHexString($digest).ToLowerInvariant()
    } finally {
        $stream.Dispose()
    }
}

function Assert-PlayerSources($Archive) {
    $index = Read-ArchiveText $Archive 'index.json' | ConvertFrom-Json
    $sums = (Read-ArchiveText $Archive 'SHA256SUMS.txt') -split '\r?\n'
    $sources = @($Archive.Entries | Where-Object FullName -like 'sources/*')
    if (!$index.Count -or $sources.Count -ne $index.Count) { throw 'Incomplete player source index.' }
    foreach ($item in $index) {
        $digest = Get-ArchiveHash $Archive.GetEntry($item.file)
        if ($digest -ne $item.sha256 -or $sums -cnotcontains "$digest  $($item.file)") {
            throw "Player source checksum mismatch for $($item.file)"
        }
    }
}

function Assert-PlayerBuild([string] $Readme) {
    $gradle = Get-Content -LiteralPath 'src-tauri\mobile\android\build.gradle.kts' -Raw
    if ($gradle -notmatch 'dev\.jdtech\.mpv:libmpv:([0-9.]+)"') { throw 'Unknown Android player dependency.' }
    $version = $Matches[1]
    $modules = "$env:LOCALAPPDATA\StreamsPleaseTools\gradle\caches\modules-2\files-2.1"
    $binding = @(Get-ChildItem "$modules\dev.jdtech.mpv\libmpv\$version\*\libmpv-$version.aar")
    if ($binding.Count -ne 1) { throw 'Build Android first and check the Gradle cache for the player AAR.' }
    $hash = (Get-FileHash -LiteralPath $binding[0].FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    if (!$Readme.Contains("dev.jdtech.mpv:libmpv:$version.") -or !$Readme.Contains($hash)) {
        throw 'The Android player changed. Collect new sources and notices before releasing.'
    }
}

function Update-PlayerReadme($Archive, $Edition) {
    $readme = Read-ArchiveText $Archive 'README.txt'
    Assert-PlayerBuild $readme
    if ($readme -notmatch '^StreamsPlease (\S+) for Android') { throw 'Unrecognized player archive.' }
    $previous = $Matches[1]
    $readme = $readme.Replace("StreamsPlease $previous for Android", "$($Edition.productName) $($Edition.version) for Android")
    foreach ($path in 'tree', 'blob') {
        $readme = $readme.Replace("StreamsPlease/$path/v$previous", "StreamsPlease/$path/v$($Edition.version)")
    }
    $Archive.GetEntry('README.txt').Delete()
    $writer = [IO.StreamWriter]::new($Archive.CreateEntry('README.txt').Open())
    try { $writer.Write($readme) } finally { $writer.Dispose() }
}

function Write-PlayerArchive([string] $Source, [string] $Destination, $Edition) {
    $temporary = "$Destination.$([guid]::NewGuid()).tmp"
    try {
        Copy-Item -LiteralPath $Source -Destination $temporary
        $archive = [IO.Compression.ZipFile]::Open($temporary, 'Update')
        try {
            Assert-PlayerSources $archive
            Update-PlayerReadme $archive $Edition
        } finally { $archive.Dispose() }
        [IO.File]::Move($temporary, $Destination)
    } finally {
        if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary }
    }
}

Push-Location (Join-Path $PSScriptRoot '..\..')
try {
    $edition = Get-AndroidEdition
    $artifacts = (Resolve-Path 'artifacts').Path
    $source = Join-Path $artifacts "StreamsPlease-$FromVersion-android-player-sources.zip"
    $destination = Join-Path $artifacts "$(Get-AndroidPrefix $edition)-player-sources.zip"
    Write-PlayerArchive $source $destination $edition
    Get-FileHash -LiteralPath $destination -Algorithm SHA256
} finally {
    Pop-Location
}
