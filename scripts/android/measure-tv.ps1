[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $Label,
    [ValidateRange(5, 3600)] [int] $Seconds = 60,
    [ValidateRange(1, 20)] [int] $Starts = 3,
    [ValidateRange(10, 3600)] [int] $WaitSeconds = 300,
    [string] $Serial
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\toolchain.ps1"
. "$PSScriptRoot\edition.ps1"
. "$PSScriptRoot\tv-samples.ps1"

$tag = 'log.tag.StreamsPlease'
$notes = @(
    'Cold start ends at the first window frame Android reports, before the library is usable.',
    'CPU is the share of one core, so several busy threads can exceed 100%.',
    'Memory is read before and after playback because dumpsys briefly pauses the app.',
    'Counters read mpv on the Android main thread once per second and add a small load.',
    'The episode, its position, the network and the TV temperature must match for a comparison.'
)

function Find-Television {
    $devices = @(adb devices | Select-Object -Skip 1 | Where-Object { $_ -match '\S' -and (-not $Serial -or $_ -match "^$([regex]::Escape($Serial))\s") })
    Assert-AndroidStep 'List Android devices'
    $ready = @($devices | Where-Object { $_ -match '^\S+\s+device$' })
    if ($ready.Count -eq 1) { return ($ready[0] -split '\s+')[0] }
    if ($ready.Count) { throw 'Several Android devices are connected. Choose one with -Serial.' }
    if ($devices) { throw "The Android device is not ready: $($devices -join ', '). Allow debugging on the TV." }
    throw 'No Android device is connected. Connect the TV with adb first, then run this script again.'
}

function Invoke-Device([string] $Command) {
    $output = adb -s $script:device shell $Command
    Assert-AndroidStep "Run '$Command' on the device"
    return $output
}

function Get-WebViewProcesses {
    return @(Invoke-Device 'ps -A -o PID,NAME' | ForEach-Object { if ($_ -match '^\s*(\d+)\s+\S*webview\S*:sandboxed_process') { $Matches[1] } })
}

function Measure-ColdStarts($Samples, [string] $App) {
    foreach ($start in 1..$Starts) {
        Invoke-Device "am force-stop $App" | Out-Null
        Start-Sleep -Seconds 2
        $script:otherViews = Get-WebViewProcesses
        $result = (Invoke-Device "am start -S -W -n $App/.MainActivity") -join "`n"
        if ($result -notmatch 'TotalTime: (\d+)') { throw "Android did not report a start time: $result" }
        Add-Sample $Samples 'cold start: first frame' 'ms' $Matches[1]
        Start-Sleep -Seconds 5
    }
}

function Wait-Playback([string] $Log) {
    Write-Host "Start the test episode on the TV. Waiting up to $WaitSeconds seconds for playback..."
    $deadline = (Get-Date).AddSeconds($WaitSeconds)
    while (-not (Read-Counters (Get-Content -LiteralPath $Log))) {
        if ((Get-Date) -gt $deadline) { throw 'No playback counters appeared. Play an episode with an app version that has them.' }
        Start-Sleep -Seconds 1
    }
    Write-Host "Measuring for $Seconds seconds. Leave the remote alone."
}

function Get-AppProcesses([string] $App) {
    $processes = [ordered]@{}
    $processes[(Invoke-Device "pidof $App").Trim().Split(' ')[0]] = 'app'
    foreach ($id in Get-WebViewProcesses) { if ($id -notin $script:otherViews) { $processes[$id] = 'web page' } }
    return $processes
}

function Get-Layer([string] $App) {
    $layers = @(Invoke-Device 'dumpsys SurfaceFlinger --list' | Where-Object { $_ -match [regex]::Escape("$App/") })
    $names = @($layers | ForEach-Object { if ($_ -match '^RequestedLayerState\{(\S+)') { $Matches[1] } else { $_.Trim() } })
    return ($names | Where-Object { $_ -match "^$([regex]::Escape($App))/" } | Select-Object -Last 1)
}

function Read-Usage($Processes, [string] $Layer, $Times) {
    $files = ($Processes.Keys | ForEach-Object { "/proc/$_/stat" }) -join ' '
    $latency = $Layer ? "; dumpsys SurfaceFlinger --latency '$Layer'" : ''
    $lines = Invoke-Device "cat /proc/uptime $files$latency"
    Add-FrameTimes $Times $lines
    return @{ uptime = Read-Uptime $lines; ticks = Read-ProcessTicks $lines }
}

function Read-Memory($Samples, $Processes) {
    foreach ($id in $Processes.Keys) { Add-MemorySamples $Samples $Processes[$id] (Invoke-Device "dumpsys meminfo $id") }
}

function Measure-Usage($Samples, $Processes, [string] $App) {
    $layer = Get-Layer $App
    $times = [Collections.Generic.SortedSet[long]]::new()
    Invoke-Device "dumpsys gfxinfo $App reset" | Out-Null
    $previous = Read-Usage $Processes $layer ([Collections.Generic.SortedSet[long]]::new())
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 1
        $current = Read-Usage $Processes $layer $times
        Add-CpuSamples $Samples $Processes $previous $current
        $previous = $current
    }
    Add-GraphicsSamples $Samples (Invoke-Device "dumpsys gfxinfo $App")
    Add-FrameSamples $Samples $times
}

function Measure-Playback($Samples, [string] $App, [string] $Log) {
    Wait-Playback $Log
    $processes = Get-AppProcesses $App
    Read-Memory $Samples $processes
    $skipped = @(Read-Counters (Get-Content -LiteralPath $Log)).Count
    Measure-Usage $Samples $processes $App
    $counters = @(Read-Counters (Get-Content -LiteralPath $Log) | Select-Object -Skip $skipped)
    Read-Memory $Samples $processes
    if (-not $counters) { throw 'Playback stopped before the measurement finished.' }
    Add-CounterSamples $Samples $counters
    return @{ video = Get-VideoFormats $counters; counters = $counters }
}

function Get-DeviceDetails([string] $App) {
    $package = (Invoke-Device "dumpsys package $App") -join "`n"
    if ($package -notmatch 'versionName=(\S+)') { throw "$App is not installed on this device." }
    return [ordered]@{
        app = $Matches[1]; device = Invoke-Device 'getprop ro.product.model'; android = Invoke-Device 'getprop ro.build.version.release'
        display = (Invoke-Device 'wm size') -join ', '; density = (Invoke-Device 'wm density') -join ', '; seconds = $Seconds
    }
}

function Save-Report($Samples, $Environment, $Details) {
    $file = New-TemporaryFile
    try {
        @{ kind = 'tv'; samples = $Samples; environment = $Environment; notes = $notes; details = $Details } |
            ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $file -Encoding utf8NoBOM
        node tests/performance/run.ts --import $file.FullName $Label
        Assert-AndroidStep 'Write the TV report'
    } finally {
        Remove-Item -LiteralPath $file
    }
}

function Start-Log([string] $File) {
    $now = (Invoke-Device 'date +%s.000').Trim()
    $arguments = "-s $script:device logcat -v raw -T $now -s StreamsPlease:D"
    return Start-Process adb -ArgumentList $arguments -RedirectStandardOutput $File -NoNewWindow -PassThru
}

function Measure-Television([string] $App) {
    $environment = Get-DeviceDetails $App
    $previousTag = "$(Invoke-Device "getprop $tag")".Trim()
    $log = (New-TemporaryFile).FullName
    $samples = [ordered]@{}
    try {
        Invoke-Device "setprop $tag DEBUG" | Out-Null
        $reader = Start-Log $log
        Measure-ColdStarts $samples $App
        $details = Measure-Playback $samples $App $log
    } finally {
        try { Stop-Log $reader $log } finally { Invoke-Device "setprop $tag '$previousTag'" | Out-Null }
    }
    Save-Report $samples $environment $details
}

function Stop-Log($Reader, [string] $File) {
    if ($Reader) {
        Stop-Process -InputObject $Reader -ErrorAction SilentlyContinue
        $Reader.WaitForExit()
    }
    Remove-Item -LiteralPath $File -ErrorAction SilentlyContinue
}

$startsServer = -not (Get-Process adb -ErrorAction SilentlyContinue)
Push-Location (Join-Path $PSScriptRoot '..\..')
try {
    node tests/performance/run.ts --check $Label
    Assert-AndroidStep 'Check the label'
    Set-AndroidPaths "$env:LOCALAPPDATA\StreamsPleaseTools"
    if ($startsServer) { $env:ADB_MDNS_AUTO_CONNECT = '0' }
    $device = Find-Television
    Measure-Television (Get-AndroidEdition).identifier
} finally {
    if ($startsServer -and (Get-Process adb -ErrorAction SilentlyContinue)) { adb kill-server }
    Pop-Location
}
