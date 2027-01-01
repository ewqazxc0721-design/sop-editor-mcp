#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Editor,
    [string]$Cli,
    [string]$BenchmarkOutput,
    [string]$ReadOnlySample
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!$IsWindows) { throw '请在 Windows x64 上运行验收。' }
$editorPath = (Resolve-Path -LiteralPath $Editor).Path
$cliPath = if ($Cli) { (Resolve-Path -LiteralPath $Cli).Path }
$report = if ($BenchmarkOutput) { [IO.Path]::GetFullPath($BenchmarkOutput) }
$sample = if ($ReadOnlySample) { (Resolve-Path -LiteralPath $ReadOnlySample).Path }
if ($report -and (Test-Path -LiteralPath $report)) { throw '测速报告已存在，请换一个新路径。' }
$previous = @{}
foreach ($key in 'SOP_TEST_EDITOR','SOP_TEST_CLI','SOP_BENCH_SAMPLE','CGO_ENABLED') {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key)
}
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $env:SOP_TEST_EDITOR = $editorPath
    $env:SOP_BENCH_SAMPLE = $sample
    $env:CGO_ENABLED = '0'
    go vet ./...
    if ($LASTEXITCODE) {throw 'go vet failed'}
    go test -count=1 ./...
    if ($LASTEXITCODE) {throw 'go test failed'}
    if (!$cliPath) {
        $cliPath = Join-Path (Get-Location) 'sop.exe'
        go build -buildvcs=false -trimpath -ldflags "-s -w" -o $cliPath ./cmd/sop
        if ($LASTEXITCODE) {throw 'build failed'}
    }
    $env:SOP_TEST_CLI = $cliPath
    & $cliPath --version
    if ($LASTEXITCODE) {throw 'sop --version failed'}
    node --test tests/offline.test.js tests/desktop.test.js tests/install.test.js
    if ($LASTEXITCODE) {throw 'CLI acceptance failed'}
    if ($report) {
        $output = node tests/benchmark.js
        if ($LASTEXITCODE) {throw 'benchmark failed'}
        if (($output | ConvertFrom-Json).results.Count -ne 7) {throw 'benchmark results missing'}
        $output | Out-File -LiteralPath $report -Encoding utf8 -NoClobber
    }
    Get-FileHash -LiteralPath $cliPath -Algorithm SHA256 | Format-List Hash
} finally {
    Pop-Location
    foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key]) }
}
