$ErrorActionPreference = "Stop"
$startup = [Environment]::GetFolderPath("Startup")
$shortcutPath = Join-Path $startup "ClassGrabberDashboard.lnk"
if (Test-Path -LiteralPath $shortcutPath) {
    Remove-Item -LiteralPath $shortcutPath -Force
    Write-Host "已移除登录自启动：$shortcutPath"
} else {
    Write-Host "没有找到登录自启动快捷方式：$shortcutPath"
}
