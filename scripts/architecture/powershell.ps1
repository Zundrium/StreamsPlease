using namespace System.Management.Automation.Language

param([int] $Limit, [Parameter(ValueFromRemainingArguments)] [string[]] $Paths)

$ErrorActionPreference = 'Stop'

function Find-Definitions([Ast] $Node) {
    if ($Node -is [FunctionMemberAst] -or $Node -is [ScriptBlockExpressionAst]) { return $true }
    return $Node -is [FunctionDefinitionAst] -and $Node.Parent -isnot [FunctionMemberAst]
}

function Get-ScriptIssues([string] $Path) {
    $failures = $null
    $ast = [Parser]::ParseFile((Resolve-Path -LiteralPath $Path).Path, [ref] $null, [ref] $failures)
    foreach ($failure in $failures) { "${Path}:$($failure.Extent.StartLineNumber) $($failure.Message)" }
    foreach ($method in $ast.FindAll({ param($node) Find-Definitions $node }, $true)) {
        $start = $method.Extent.StartLineNumber
        $lines = $method.Extent.EndLineNumber - $start + 1
        if ($lines -le $Limit) { continue }
        $name = $method.Name ?? 'Script block'
        "${Path}:${start} $name spans $lines lines (max $Limit)"
    }
}

foreach ($path in $Paths) { Get-ScriptIssues $path }
