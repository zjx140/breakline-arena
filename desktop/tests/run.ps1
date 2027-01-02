#requires -Version 7.2
param([string]$BuildRoot=(Join-Path $PSScriptRoot '../../.qa/desktop'))
$ErrorActionPreference='Stop'
$base=(Resolve-Path -LiteralPath $BuildRoot).Path
$fx=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$refs=@("/reference:$fx\WPF\PresentationCore.dll","/reference:$fx\WPF\PresentationFramework.dll","/reference:$fx\WPF\WindowsBase.dll","/reference:$fx\System.Xaml.dll")
$program=Join-Path $base 'ClientChecks.exe'
& "$fx\csc.exe" /target:exe /platform:x64 /nologo /codepage:65001 /utf8output "/out:$program" @refs "$PSScriptRoot\ClientChecks.cs"
if($LASTEXITCODE){ throw 'Test compilation failed' }
Push-Location -LiteralPath $base
try {
    & $program (Join-Path $base 'player\BREAKLINE.exe')
    if($LASTEXITCODE){ throw 'Client checks failed' }
    foreach ($line in Get-Content -LiteralPath "$base\dist\SHA256SUMS.txt") {
        $hash,$file=$line -split '  '
        if ((Get-FileHash -LiteralPath (Join-Path "$base\dist" $file)).Hash -ne $hash) { throw 'Unexpected asset digest' }
    }
    Write-Host 'PASS distribution checksums'
} finally { Pop-Location }
