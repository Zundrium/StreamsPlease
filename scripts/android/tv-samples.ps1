function Add-Sample($Samples, [string] $Name, [string] $Unit, $Value, [switch] $HigherIsBetter) {
    if ($null -eq $Value) { return }
    if (-not $Samples.Contains($Name)) {
        $Samples[$Name] = @{ unit = $Unit; values = [Collections.Generic.List[double]]::new() }
        if ($HigherIsBetter) { $Samples[$Name].better = 'higher' }
    }
    $Samples[$Name].values.Add([double]$Value)
}

function Read-Counters([string[]] $Lines) {
    foreach ($line in $Lines) {
        if ($line -match '^counters (\{.*\})\s*$') { $Matches[1] | ConvertFrom-Json -AsHashtable }
    }
}

function Add-CounterSamples($Samples, [object[]] $Counters) {
    $previous = $null
    foreach ($item in $Counters) {
        Add-Sample $Samples 'video: output frame rate' 'fps' $item['estimated-vf-fps'] -HigherIsBetter
        Add-Sample $Samples 'video: buffered ahead' 's' $item['demuxer-cache-duration'] -HigherIsBetter
        Add-Sample $Samples 'video: waiting for cache' '0/1' ([int][bool]$item['paused-for-cache'])
        if ($null -ne $item.avsync) { Add-Sample $Samples 'video: audio offset' 'ms' ([Math]::Abs($item.avsync) * 1000) }
        if ($previous) { Add-DropSamples $Samples $previous $item }
        $previous = $item
    }
}

function Add-DropSamples($Samples, $Previous, $Current) {
    $names = [ordered]@{
        'frame-drop-count' = 'output drops'; 'decoder-frame-drop-count' = 'decoder drops'; 'vo-delayed-frame-count' = 'late frames'
    }
    foreach ($key in $names.Keys) {
        if ($null -eq $Previous[$key] -or $null -eq $Current[$key]) { continue }
        $value = $Current[$key] - $Previous[$key]
        if ($value -lt 0) { $value = $Current[$key] }
        Add-Sample $Samples "video: $($names[$key])" '/s' $value
    }
}

function Get-VideoFormats([object[]] $Counters) {
    $keys = 'hwdec-current', 'video-format', 'video-params/pixelformat', 'video-params/hw-pixelformat',
        'video-params/w', 'video-params/h', 'container-fps', 'current-vo'
    $formats = [ordered]@{}
    foreach ($key in $keys) { $formats[$key] = @($Counters | ForEach-Object { $_[$key] } | Where-Object { $null -ne $_ } | Sort-Object -Unique) }
    return $formats
}

function Read-ProcessTicks([string[]] $Lines) {
    $ticks = @{}
    foreach ($line in $Lines) {
        if ($line -notmatch '^(\d+) \(.*\) \S (.+)$') { continue }
        $id = $Matches[1]
        $fields = $Matches[2] -split ' '
        $ticks[$id] = [double]$fields[10] + [double]$fields[11]
    }
    return $ticks
}

function Read-Uptime([string[]] $Lines) {
    foreach ($line in $Lines) { if ($line -match '^(\d+\.\d+) \d+\.\d+$') { return [double]$Matches[1] } }
    throw 'The device did not report its uptime.'
}

function Add-CpuSamples($Samples, $Processes, $Previous, $Current) {
    $seconds = $Current.uptime - $Previous.uptime
    if ($seconds -le 0) { return }
    foreach ($id in $Processes.Keys) {
        if (-not ($Previous.ticks.ContainsKey($id) -and $Current.ticks.ContainsKey($id))) { continue }
        $percent = ($Current.ticks[$id] - $Previous.ticks[$id]) / $seconds
        Add-Sample $Samples "cpu: $($Processes[$id])" '% of a core' $percent
    }
}

function Add-MemorySamples($Samples, [string] $Process, [string[]] $Lines) {
    $text = $Lines -join "`n"
    $patterns = [ordered]@{ total = 'TOTAL(?: PSS)?:\s+(\d+)'; 'native heap' = 'Native Heap:\s+(\d+)'; graphics = 'Graphics:\s+(\d+)' }
    foreach ($name in $patterns.Keys) {
        if ($text -match $patterns[$name]) { Add-Sample $Samples "memory: $Process $name" 'MiB' ([double]$Matches[1] / 1024) }
    }
}

function Add-GraphicsSamples($Samples, [string[]] $Lines) {
    $text = $Lines -join "`n"
    if ($text -match 'Total frames rendered: (\d+)') { Add-Sample $Samples 'gfxinfo: frames' 'count' $Matches[1] -HigherIsBetter }
    if ($text -match 'Janky frames: \d+ \(([\d.]+)%\)') { Add-Sample $Samples 'gfxinfo: janky frames' '%' $Matches[1] }
    foreach ($percentile in '50th', '90th', '95th', '99th') {
        if ($text -match "(?m)^\s*$percentile percentile: (\d+)ms") {
            Add-Sample $Samples "gfxinfo: $percentile percentile frame" 'ms' $Matches[1]
        }
    }
}

function Add-FrameTimes($Times, [string[]] $Lines) {
    foreach ($line in $Lines) {
        if ($line -notmatch '^\d+\s+(\d+)\s+\d+$') { continue }
        $time = [long]$Matches[1]
        if ($time -gt 0 -and $time -lt [long]::MaxValue) { [void]$Times.Add($time) }
    }
}

function Add-FrameSamples($Samples, $Times) {
    $previous = 0
    foreach ($time in $Times) {
        if ($previous) { Add-Sample $Samples 'SurfaceFlinger: time between frames' 'ms' (($time - $previous) / 1e6) }
        $previous = $time
    }
}
