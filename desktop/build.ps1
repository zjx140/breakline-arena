#requires -Version 7.2
param(
    [string]$GameRoot = (Join-Path $PSScriptRoot '..'),
    [string]$BuildRoot = (Join-Path $PSScriptRoot '../.qa/desktop'),
    [string]$NugetPackage,
    [string]$NsisRoot,
    [switch]$Installer
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or -not [Environment]::Is64BitProcess) { throw 'Build with PowerShell 7 x64 on Windows.' }
$GameRoot = (Resolve-Path -LiteralPath $GameRoot).Path
$BuildRoot = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($BuildRoot)
$tools = Join-Path $BuildRoot 'tools'
$payload = Join-Path $BuildRoot 'player'
$dist = Join-Path $BuildRoot 'dist'
$assets = Join-Path $BuildRoot 'branding'
New-Item -ItemType Directory -Force -Path $tools,$payload,$dist,$assets | Out-Null
$ver = '1.0.4402.50'
$digest = 'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B'
if (!$NugetPackage) {
    $NugetPackage = Join-Path $tools "Microsoft.Web.WebView2.$ver.nupkg"
    if (!(Test-Path -LiteralPath $NugetPackage)) {
        Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$ver/microsoft.web.webview2.$ver.nupkg" -OutFile $NugetPackage -TimeoutSec 120
    }
}
if ((Get-FileHash -LiteralPath $NugetPackage -Algorithm SHA256).Hash -cne $digest) { throw 'Unexpected WebView2 SDK digest' }
$package = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $NugetPackage).Path)
try {
    $sdkFiles = @{
        'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
        'lib/net462/Microsoft.Web.WebView2.Wpf.dll' = 'Microsoft.Web.WebView2.Wpf.dll'
        'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
        'NOTICE.txt' = 'WebView2-NOTICE.txt'
        'LICENSE.txt' = 'WebView2-LICENSE.txt'
    }
    foreach($entry in $sdkFiles.Keys) {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($package.GetEntry($entry),(Join-Path $payload $sdkFiles[$entry]),$true)
    }
} finally { $package.Dispose() }
& node (Join-Path $PSScriptRoot 'branding.cjs') $assets
if ($LASTEXITCODE) { throw 'Failed to generate branding' }
$fx = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$refs = @("/reference:$fx\WPF\PresentationCore.dll","/reference:$fx\WPF\PresentationFramework.dll",
          "/reference:$fx\WPF\WindowsBase.dll","/reference:$fx\System.Xaml.dll","/reference:$fx\System.Drawing.dll",
          "/reference:$payload\Microsoft.Web.WebView2.Core.dll","/reference:$payload\Microsoft.Web.WebView2.Wpf.dll")
Push-Location -LiteralPath $PSScriptRoot
try {
    $params = @("/win32icon:$assets\icon.ico",'/win32manifest:Launcher.manifest',"/out:$payload\BREAKLINE.exe",
        '/resource:Launcher.xaml,launcher.xaml','/resource:Game.xaml,game.xaml',"/resource:$assets\icon.ico,icon.ico",
        "/resource:$GameRoot\assets\harbor.png,harbor.png")
    # A newly extracted DLL may be briefly unavailable while Windows scans it.
    for ($attempt=0; $attempt -lt 3; $attempt++) {
        $log = & "$fx\csc.exe" /target:winexe /platform:x64 /nologo /optimize+ /debug- /codepage:65001 /utf8output @params @refs Launcher.cs GameWindow.cs GameBrowser.cs
        if (!$LASTEXITCODE -or !($log -match 'CS0009')) { break }
        Start-Sleep -Milliseconds 600
    }
    $log | Write-Host
    if ($LASTEXITCODE) { throw 'Client build failed' }
    Copy-Item -LiteralPath "$GameRoot\index.html","$PSScriptRoot\使用说明.txt" -Destination $payload -Force
    $version = (Get-Item -LiteralPath "$payload\BREAKLINE.exe").VersionInfo.ProductVersion
    $portable = Join-Path $dist "BREAKLINE-WebView2-Portable-Win64-$version.zip"
    $zip = [IO.Compression.ZipFile]::Open($portable+'.tmp',[IO.Compression.ZipArchiveMode]::Create)
    try {
        # Ship only known payload files, even when reusing a build directory.
        foreach ($name in @('BREAKLINE.exe','index.html','使用说明.txt') + @($sdkFiles.Values | Sort-Object)) {
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,(Join-Path $payload $name),"BREAKLINE-WebView2/$name") | Out-Null
        }
    } finally { $zip.Dispose() }
    [IO.File]::Move($portable+'.tmp',$portable,$true)
    $artifacts = @($portable)
    if ($Installer) {
        if (!$NsisRoot) { $NsisRoot = Join-Path $tools 'nsis' }
        $saved = $env:NSISDIR
        try {
            $env:NSISDIR = (Resolve-Path -LiteralPath $NsisRoot).Path
            $compiler = Join-Path $env:NSISDIR 'Bin\makensis.exe'
            if (!(Test-Path -LiteralPath $compiler)) { $compiler = Join-Path $env:NSISDIR 'makensis.exe' }
            & $compiler /V3 /INPUTCHARSET UTF8 "/DPAYLOAD=$payload" "/DBRANDING=$assets" "/DDIST=$dist" Setup.nsi
            if ($LASTEXITCODE) { throw 'Installer build failed' }
            $artifacts += Join-Path $dist "BREAKLINE-WebView2-Setup-Win64-$version.exe"
        } finally { $env:NSISDIR = $saved }
    }
    $artifacts | ForEach-Object {
        (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash.ToLowerInvariant()+'  '+[IO.Path]::GetFileName($_)
    } | Set-Content -LiteralPath (Join-Path $dist 'SHA256SUMS.txt') -Encoding ascii
} finally { Pop-Location }
Write-Host "Client built in $payload"
