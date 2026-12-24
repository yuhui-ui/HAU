$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$startup = [Environment]::GetFolderPath("Startup")
$shortcutPath = Join-Path $startup "ClassGrabberDashboard.lnk"
$script = Join-Path $root "start-dashboard.ps1"

if (-not (Test-Path -LiteralPath $script)) {
    throw "找不到 start-dashboard.ps1：$script"
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "找不到 Node.js，请先安装 Node.js 20+ 并确保 node 在 PATH 中"
}
if (-not (Get-Command powershell.exe -ErrorAction SilentlyContinue)) {
    throw "找不到 powershell.exe"
}

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = "powershell.exe"
$shortcut.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`" -NoBrowser"
$shortcut.WorkingDirectory = $root
$shortcut.Description = "class-grabber-mcp 本地数据面板"
$shortcut.Save()

Write-Host "已安装当前用户登录自启动："
Write-Host "  $shortcutPath"
Write-Host "下次登录 Windows 后会自动启动 http://127.0.0.1:8788"
