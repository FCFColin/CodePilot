# CodePilot Background Dev Server Starter
# 在后台启动 Vite 开发服务器等终端服务，不占用前台窗口
param(
    [ValidateSet("desktop", "cli-server", "all")]
    [string]$Target = "all",
    [switch]$Stop
)

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$DesktopDir = Join-Path $ProjectRoot "packages\desktop"
$LogDir = Join-Path $ProjectRoot "logs"

if (-not (Test-Path $LogDir)) {
    New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}

# 停止已有的后台 dev 服务器
function Stop-ExistingServers {
    $killed = 0
    Get-CimInstance -ClassName Win32_Process | Where-Object {
        ($_.Name -match "^(electron|bun|node)$") -and
        ($_.CommandLine -match "electron-vite|vite\.config|packages\\\\desktop")
    } | ForEach-Object {
        Write-Host "[stop] PID $($_.ProcessId)"
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
        $killed++
    }
    if ($killed -eq 0) {
        Write-Host "[info] No running dev servers found"
    }
}

if ($Stop) {
    Stop-ExistingServers
    Write-Host "[done] All dev servers stopped"
    exit 0
}

# 先停止已有进程
Stop-ExistingServers
Start-Sleep -Milliseconds 300

# 启动 Desktop Vite dev server
function Start-DesktopDevServer {
    $logFile = Join-Path $LogDir "desktop-vite.log"
    Write-Host "[start] Desktop Vite dev server -> logs\desktop-vite.log"

    # 使用 ProcessStartInfo 精确控制进程启动
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "cmd.exe"
    $psi.Arguments = "/c cd /d `"$DesktopDir`" && bun run dev > `"$logFile`" 2>&1"
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $false
    $psi.RedirectStandardError = $false

    $proc = [System.Diagnostics.Process]::Start($psi)
    Write-Host "[ok] Desktop Vite started (PID: $($proc.Id))"
}

# 启动 CLI server
function Start-CLIServer {
    param([int]$Port = 3100)
    $logFile = Join-Path $LogDir "cli-server.log"
    Write-Host "[start] CLI server port=$Port -> logs\cli-server.log"

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "cmd.exe"
    $psi.Arguments = "/c cd /d `"$ProjectRoot`" && bun run packages/cli/src/index.ts --server --port $Port > `"$logFile`" 2>&1"
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true

    $proc = [System.Diagnostics.Process]::Start($psi)
    Write-Host "[ok] CLI server started (PID: $($proc.Id))"
}

switch ($Target) {
    "desktop"    { Start-DesktopDevServer }
    "cli-server" { Start-CLIServer }
    "all"        { Start-DesktopDevServer }
}

Write-Host ""
Write-Host "[done] Use '.\scripts\dev-background.ps1 -Stop' to kill"