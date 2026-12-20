param(
  [string]$OutExe = (Join-Path $PSScriptRoot "PingLogChecker.exe")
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
  "$iconPath,app.ico"
)

$cscArgs = @(
  "/nologo",
  "/target:winexe",
  "/optimize+",
  "/win32icon:$iconPath",
  "/out:$OutExe",
  "/reference:System.Windows.Forms.dll"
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
