param(
  [string]$OutExe = (Join-Path $PSScriptRoot "LogChecker.exe")
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$root = $PSScriptRoot
$iconScript = Join-Path $root "desktop\generate-icon.ps1"
$iconPath = Join-Path $root "desktop\app.ico"
$faviconPath = Join-Path $root "public\favicon.ico"
$programCs = Join-Path $root "desktop\Program.cs"

& $iconScript -OutPath $iconPath
Copy-Item -Path $iconPath -Destination $faviconPath -Force

# --- WebView2 SDK -----------------------------------------------------------
# The app window is a WinForms form hosting a WebView2 control (real desktop
# application, not an Edge --app window). The SDK assemblies are embedded
# into the exe as resources, so the built LogChecker.exe stays a single file.
# First build needs internet once to download the pinned NuGet package into
# desktop\.webview2\ (cached afterwards; delete that folder to re-download).
$webView2Version = "1.0.2903.40"
$webView2Cache = Join-Path $root "desktop\.webview2"
$webView2CoreDll = Join-Path $webView2Cache "Microsoft.Web.WebView2.Core.dll"
$webView2WinFormsDll = Join-Path $webView2Cache "Microsoft.Web.WebView2.WinForms.dll"
$webView2LoaderDll = Join-Path $webView2Cache "WebView2Loader.dll"

if (-not (Test-Path $webView2CoreDll) -or
    -not (Test-Path $webView2WinFormsDll) -or
    -not (Test-Path $webView2LoaderDll)) {
  Write-Output "Downloading Microsoft.Web.WebView2 $webView2Version SDK (first build only)..."
  New-Item -ItemType Directory -Force -Path $webView2Cache | Out-Null
  $nupkgPath = Join-Path $webView2Cache "microsoft.web.webview2.$webView2Version.nupkg"
  $zipPath = Join-Path $webView2Cache "microsoft.web.webview2.$webView2Version.zip"
  $extractDir = Join-Path $webView2Cache "pkg"
  $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$webView2Version/microsoft.web.webview2.$webView2Version.nupkg"
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $url -OutFile $nupkgPath -UseBasicParsing
  } catch {
    throw "Could not download the WebView2 SDK from nuget.org. Connect to the internet once for the first build, then run npm run build:exe again. ($($_.Exception.Message))"
  }
  Copy-Item -Path $nupkgPath -Destination $zipPath -Force
  if (Test-Path $extractDir) { Remove-Item -Recurse -Force $extractDir }
  Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force
  Copy-Item (Join-Path $extractDir "lib\net462\Microsoft.Web.WebView2.Core.dll") $webView2CoreDll -Force
  Copy-Item (Join-Path $extractDir "lib\net462\Microsoft.Web.WebView2.WinForms.dll") $webView2WinFormsDll -Force
  Copy-Item (Join-Path $extractDir "runtimes\win-x64\native\WebView2Loader.dll") $webView2LoaderDll -Force
  Remove-Item -Recurse -Force $extractDir
  Remove-Item -Force $zipPath
  Write-Output "WebView2 SDK cached in desktop\.webview2\"
}

$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) {
  $csc = "C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe"
}
if (-not (Test-Path $csc)) {
  throw "Could not find .NET Framework csc.exe compiler."
}

$resources = @(
  "$(Join-Path $root 'public\index.html'),index.html",
  "$(Join-Path $root 'public\styles.css'),styles.css",
  "$(Join-Path $root 'public\parser.js'),parser.js",
  "$(Join-Path $root 'public\analytics.js'),analytics.js",
  "$(Join-Path $root 'public\chart.js'),chart.js",
  "$(Join-Path $root 'public\app.js'),app.js",
  "$iconPath,app.ico",
  "$webView2CoreDll,Microsoft.Web.WebView2.Core.dll",
  "$webView2WinFormsDll,Microsoft.Web.WebView2.WinForms.dll",
  "$webView2LoaderDll,WebView2Loader.dll"
)

$cscArgs = @(
  "/nologo",
  "/target:winexe",
  "/platform:x64",
  "/optimize+",
  "/win32icon:$iconPath",
  "/out:$OutExe",
  "/reference:System.Windows.Forms.dll",
  "/reference:System.Drawing.dll",
  "/reference:$webView2CoreDll",
  "/reference:$webView2WinFormsDll"
)
foreach ($res in $resources) {
  $cscArgs += "/resource:$res"
}
$cscArgs += $programCs

& $csc @cscArgs
if ($LASTEXITCODE -ne 0) {
  throw "csc.exe failed with exit code $LASTEXITCODE"
}

$info = Get-Item $OutExe
Write-Output ("Built standalone executable: {0} ({1:N0} bytes)" -f $info.FullName, $info.Length)
