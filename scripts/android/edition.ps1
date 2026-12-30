function Get-AndroidEdition {
    $app = Get-Content -LiteralPath 'src-tauri\tauri.conf.json' -Raw | ConvertFrom-Json
    $android = Get-Content -LiteralPath 'src-tauri\tauri.android.conf.json' -Raw | ConvertFrom-Json
    return @{ identifier = $android.identifier; productName = $app.productName; version = $app.version }
}

function Get-AndroidVersionCode([string] $Version) {
    [int[]] $parts = ($Version -split '-')[0] -split '\.'
    if ($parts[1] -gt 999 -or $parts[2] -gt 999) { throw "No Android version code for $Version" }
    return 10000000 + $parts[0] * 1000000 + $parts[1] * 1000 + $parts[2]
}

function Get-AndroidPrefix($Edition) {
    return "$($Edition.productName.Replace(' ', '-'))-$($Edition.version)-android"
}
