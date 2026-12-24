param([switch]$NoBrowser)

$ErrorActionPreference = "SilentlyContinue"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$port = 8788

$listening = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
if (-not $listening) {
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $node) {
        Write-Host "未找到 Node.js，请先安装 Node.js 20+ 并确保 node 在 PATH 中。"
        exit 1
    }
    Start-Process -FilePath $node -ArgumentList "src\dashboard.js" -WorkingDirectory $root -WindowStyle Hidden
    Start-Sleep -Seconds 2
}

if (-not $NoBrowser) {
    Start-Process "http://127.0.0.1:$port"
}
