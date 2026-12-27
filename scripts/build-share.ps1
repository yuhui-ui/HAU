param([string]$ZipName = "class-grabber-mcp-share.zip")
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$releaseRoot = Join-Path $root "release"
$stage = Join-Path $releaseRoot "class-grabber-mcp"
$zip = Join-Path $releaseRoot $ZipName

if (Test-Path $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
if (Test-Path $zip) { Remove-Item -LiteralPath $zip -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

foreach ($dir in @("src", "profiles", "public", "test", "examples", "docs", "mobile")) {
    Copy-Item -LiteralPath (Join-Path $root $dir) -Destination (Join-Path $stage $dir) -Recurse -Force
}

New-Item -ItemType Directory -Force -Path (Join-Path $stage "scripts") | Out-Null
foreach ($file in @(
    "hau-cas-login.mjs",
    "hau-msign-login.mjs",
    "hau-pu-login.mjs",
    "hau-evo-login.mjs",
    "hau-portal-login.mjs",
    "switch-account.mjs",
    "make-config.mjs",
    "sync-readme.mjs",
    "mobile-start.mjs",
    "install-autostart.ps1",
    "remove-autostart.ps1"
)) {
    Copy-Item -LiteralPath (Join-Path $root "scripts\$file") -Destination (Join-Path $stage "scripts\$file") -Force
}

foreach ($file in @(
    "README.md",
    "DEPLOY.md",
    "MOBILE.md",
    "FEATURES.md",
    "LICENSE",
    "SECURITY.md",
    "CONTRIBUTING.md",
    "package.json",
    "package-lock.json",
    ".gitignore",
    ".gitattributes",
    ".editorconfig",
    ".nvmrc",
    "setup.cmd",
    "start-dashboard.cmd",
    "start-dashboard.ps1",
    "switch-account.cmd"
)) {
    Copy-Item -LiteralPath (Join-Path $root $file) -Destination (Join-Path $stage $file) -Force
}

Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zip -Force
Write-Host "分享包已生成：$zip"
Get-Item -LiteralPath $zip | Select-Object FullName, Length, LastWriteTime
