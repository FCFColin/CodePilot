@echo off
REM =============================================================================
REM CodePilot Installer (Windows) - .bat launcher
REM =============================================================================
REM This file contains two sections:
REM   1. cmd section (this one): locates powershell.exe and invokes embedded PS
REM   2. PowerShell section (after #PS_BEGIN# marker): real install logic
REM
REM The cmd section reads its own file via Get-Content, extracts the code after
REM #PS_BEGIN#, builds a ScriptBlock and runs it, forwarding all CLI args.
REM
REM Usage:
REM   install.bat
REM   install.bat -Version 1.0.0
REM   install.bat -DryRun
REM   install.bat -NoModifyPath
REM =============================================================================

setlocal enabledelayedexpansion

REM Prefer pwsh (PowerShell 7+), fall back to Windows PowerShell 5.1
set "PS_EXE="
where pwsh >nul 2>nul && set "PS_EXE=pwsh"
if not defined PS_EXE (
    where powershell >nul 2>nul && set "PS_EXE=powershell"
)
if not defined PS_EXE (
    echo [ERROR] Neither pwsh.exe nor powershell.exe was found in PATH.
    echo         Please install Windows PowerShell 5.1 or PowerShell 7+ and retry.
    exit /b 1
)

REM Pass .bat path to PowerShell via env var to avoid quote nesting around %~f0
REM Use [char]10 instead of `n to avoid backtick issues in cmd
REM Use Invoke-Command instead of & $sb so & is not parsed as cmd separator
REM Pass CLI args via CP_ARGS env var (split in PS) to avoid %* quote issues
set "CP_BAT_PATH=%~f0"
set "CP_ARGS=%*"
"%PS_EXE%" -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $f=$env:CP_BAT_PATH; $cliArgs=@($env:CP_ARGS -split ' ' | Where-Object { $_ -ne '' }); $l=Get-Content -LiteralPath $f -Encoding UTF8; $i=0; while($i -lt $l.Count -and $l[$i] -notmatch '^#PS_BEGIN#'){$i++}; if($i -ge $l.Count){ Write-Error 'PS_BEGIN marker not found'; exit 1 }; $i++; $p=($l[$i..($l.Count-1)] -join [char]10); $sb=[ScriptBlock]::Create($p); Invoke-Command -ScriptBlock $sb -ArgumentList $cliArgs"
set "PS_RC=%ERRORLEVEL%"

endlocal & exit /b %PS_RC%

REM =============================================================================
REM Below is the PowerShell script section. cmd never reaches here due to exit /b.
REM PowerShell reads this section via Get-Content above and executes it.
REM =============================================================================

#PS_BEGIN#
# =============================================================================
# CodePilot Installer (Windows PowerShell)
# =============================================================================
# 一键安装脚本，支持 .bat 双击或命令行调用：
#   install.bat
#   install.bat -Version 1.0.0
#   install.bat -DryRun
#
# 能力：
#   - 自动检测架构 (AMD64/ARM64) 与 Windows 10/11 版本
#   - x64 时检测 AVX2 指令集，选择 baseline 或 avx2 二进制
#   - 从 GitHub Releases 下载对应 zip 并解压
#   - 安装到 %LOCALAPPDATA%\CodePilot\bin (无需管理员权限)
#   - 通过 setx 持久化用户级 PATH (不修改系统级 PATH)
#   - 安装后运行 codepilot --version 校验
#
# 依赖：PowerShell 5.1+ (内置 Invoke-WebRequest / Expand-Archive / setx)
# =============================================================================

# 严格错误模式
$ErrorActionPreference = "Stop"

# ---------------------------------------------------------------------------
# 全局常量
# ---------------------------------------------------------------------------
$script:App           = "codepilot"
$script:AppExe        = "codepilot.exe"
$script:DefaultGhRepo = "codepilot-ai/codepilot"
$script:GhRepo        = if ($env:GH_REPO) { $env:GH_REPO } else { $script:DefaultGhRepo }
$script:MaxRetries    = 3
$script:RetryInterval = 2  # seconds

# ---------------------------------------------------------------------------
# ANSI 颜色 (PowerShell 5.1 不支持 $PSStyle, 手动构造转义序列)
# ---------------------------------------------------------------------------
$script:IsLegacyHost = ($PSVersionTable.PSVersion.Major -lt 6) -or -not $Host.UI.SupportsVirtualTerminal
if ($script:IsLegacyHost) {
    $script:RED = ""; $script:GREEN = ""; $script:YELLOW = ""
    $script:BLUE = ""; $script:MUTED = ""; $script:BOLD = ""; $script:NC = ""
} else {
    $esc = [char]27
    $script:RED    = "$esc[31m"
    $script:GREEN  = "$esc[32m"
    $script:YELLOW = "$esc[33m"
    $script:BLUE   = "$esc[34m"
    $script:MUTED  = "$esc[2m"
    $script:BOLD   = "$esc[1m"
    $script:NC     = "$esc[0m"
}

# ---------------------------------------------------------------------------
# 日志函数
# ---------------------------------------------------------------------------
function Write-Info    { param([string]$Msg) Write-Host "$($script:BLUE)[INFO]$($script:NC)  $Msg" }
function Write-Warn    { param([string]$Msg) Write-Host "$($script:YELLOW)[WARN]$($script:NC)  $Msg" }
function Write-Err     { param([string]$Msg) [Console]::Error.WriteLine("$($script:RED)[ERROR]$($script:NC) $Msg") }
function Write-Ok      { param([string]$Msg) Write-Host "$($script:GREEN)[OK]$($script:NC)    $Msg" }
function Write-Step    { param([string]$Msg) Write-Host ""; Write-Host "$($script:BOLD)=== $Msg ===$($script:NC)" }

# ---------------------------------------------------------------------------
# Show-Usage - 打印帮助信息
# ---------------------------------------------------------------------------
function Show-Usage {
    Write-Host @"
CodePilot Installer (Windows)

Usage: install.bat [options]

Options:
    -Version <version>     Install a specific version (e.g., 1.0.0 or v1.0.0)
    -DryRun                Print the plan without making any changes
    -NoModifyPath          Don't persist PATH via setx
    -InstallDir <dir>      Override the install directory
    -Help                  Display this help message

Environment:
    GH_REPO                Override GitHub repo (default: $($script:DefaultGhRepo))
    CODEPILOT_VERSION      Same as -Version

Examples:
    install.bat
    install.bat -Version 1.0.0
    install.bat -DryRun
"@
}

# ---------------------------------------------------------------------------
# Parse-Arguments - 解析命令行参数
# 输出: 哈希表 with keys: Version, DryRun, NoModifyPath, InstallDir
# ---------------------------------------------------------------------------
function Parse-Arguments {
    param([Parameter(ValueFromRemainingArguments=$true)][string[]]$Arguments)
    # $Arguments 接收父作用域透传的所有命令行参数
    if (-not $Arguments) { $Arguments = @() }
    $result = @{
        Version      = $env:CODEPILOT_VERSION
        DryRun       = $false
        NoModifyPath = $false
        InstallDir   = $null
    }
    $i = 0
    while ($i -lt $Arguments.Count) {
        $a = $Arguments[$i]
        switch -CaseSensitive ($a) {
            "-Help"   { Show-Usage; exit 0 }
            "-h"      { Show-Usage; exit 0 }
            "--help"  { Show-Usage; exit 0 }
            "-Version" {
                if ($i + 1 -ge $Arguments.Count) {
                    Write-Err "-Version requires a version argument (e.g., 1.0.0)"
                    exit 1
                }
                $result.Version = $Arguments[$i + 1]
                $i += 2; continue
            }
            "-DryRun"        { $result.DryRun = $true; $i++; continue }
            "-NoModifyPath"  { $result.NoModifyPath = $true; $i++; continue }
            "-InstallDir"    {
                if ($i + 1 -ge $Arguments.Count) {
                    Write-Err "-InstallDir requires a path argument"
                    exit 1
                }
                $result.InstallDir = $Arguments[$i + 1]
                $i += 2; continue
            }
            default {
                Write-Warn "Unknown option '$a' (ignored)"
                $i++; continue
            }
        }
    }
    return $result
}

# ---------------------------------------------------------------------------
# Detect-Arch - 检测 CPU 架构 (x64/arm64)
# 输出: $script:Arch
# ---------------------------------------------------------------------------
function Detect-Arch {
    $pa = $env:PROCESSOR_ARCHITECTURE
    if (-not $pa) {
        # 兜底: 通过 WMI / CIM 查询
        try {
            $cs = Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction Stop
            $pa = if ($cs.SystemType -match "ARM") { "ARM64" } else { "AMD64" }
        } catch {
            Write-Err "Cannot determine CPU architecture (PROCESSOR_ARCHITECTURE not set)"
            exit 1
        }
    }
    switch -CaseSensitive ($pa.ToUpper()) {
        "AMD64"     { $script:Arch = "x64" }
        "ARM64"     { $script:Arch = "arm64" }
        "X86"       {
            Write-Err "32-bit Windows is not supported. Please use a 64-bit installation."
            exit 1
        }
        default {
            Write-Err "Unsupported architecture: $pa (only AMD64/ARM64 are supported)"
            exit 1
        }
    }
    Write-Info "Detected architecture: $($script:Arch)"
}

# ---------------------------------------------------------------------------
# Detect-WindowsVersion - 检测 Windows 版本 (要求 10/11 = 10.0.10240+)
# ---------------------------------------------------------------------------
function Detect-WindowsVersion {
    try {
        $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop
        $ver = [Version]$os.Version
        $script:WinBuild = $os.BuildNumber
        if ($ver.Major -lt 10) {
            Write-Err "Windows $($ver.ToString()) is not supported. CodePilot requires Windows 10 (build 10240) or later."
            exit 1
        }
        if ($ver.Major -eq 10 -and $script:WinBuild -lt 10240) {
            Write-Err "Windows build $($script:WinBuild) is too old. CodePilot requires build 10240+ (Windows 10 RTM)."
            exit 1
        }
        $edition = if ($script:WinBuild -ge 22000) { "Windows 11" } else { "Windows 10" }
        Write-Info "Detected OS: $edition (build $($script:WinBuild))"
    } catch {
        Write-Warn "Cannot query Windows version via CIM: $($_.Exception.Message)"
        Write-Warn "Continuing without version check (assuming Windows 10+)."
        $script:WinBuild = 0
    }
}

# ---------------------------------------------------------------------------
# Test-Avx2 - 检测 CPU 是否支持 AVX2 (仅 x64)
# 通过 IsProcessorFeaturePresent(40 = PF_AVX2_INSTRUCTIONS_AVAILABLE)
# ---------------------------------------------------------------------------
function Test-Avx2 {
    $script:NeedsBaseline = $false
    if ($script:Arch -ne "x64") { return }

    $hasAvx2 = $false
    try {
        Add-Type -MemberDefinition @"
[System.Runtime.InteropServices.DllImport("kernel32.dll")]
public static extern bool IsProcessorFeaturePresent(int ProcessorFeature);
"@ -Name "Kernel32Helper" -Namespace "CodePilotInstall" -PassThru -ErrorAction Stop | Out-Null
        # PF_AVX2_INSTRUCTIONS_AVAILABLE = 40
        $hasAvx2 = [CodePilotInstall.Kernel32Helper]::IsProcessorFeaturePresent(40)
    } catch {
        Write-Warn "Cannot query AVX2 support via P/Invoke: $($_.Exception.Message)"
        Write-Warn "Assuming AVX2 is available (default binary). If startup fails, retry with a baseline build."
        $hasAvx2 = $true
    }

    if (-not $hasAvx2) {
        $script:NeedsBaseline = $true
        Write-Info "CPU lacks AVX2; selecting baseline binary"
    } else {
        Write-Info "CPU supports AVX2"
    }
}

# ---------------------------------------------------------------------------
# Compute-Target - 计算目标三元组与归档文件名
# 输出: $script:Target, $script:ArchiveExt, $script:FileName
# ---------------------------------------------------------------------------
function Compute-Target {
    $script:Target = "windows-$($script:Arch)"
    if ($script:NeedsBaseline) {
        $script:Target = "$($script:Target)-baseline"
    }
    # Windows 上不存在 musl 变体
    $script:ArchiveExt = ".zip"
    $script:FileName = "$($script:App)-$($script:Target)$($script:ArchiveExt)"
    Write-Info "Target: $($script:Target)"
    Write-Info "Archive: $($script:FileName)"
}

# ---------------------------------------------------------------------------
# Resolve-Version - 解析目标版本（latest 或显式版本号）
# 输出: $script:SpecificVersion, $script:DownloadUrl
# ---------------------------------------------------------------------------
function Resolve-Version {
    param([string]$RequestedVersion, [bool]$DryRun)

    if ($RequestedVersion) {
        # 去掉前导 'v'
        $ver = $RequestedVersion -replace '^v', ''
        if (-not $DryRun) {
            # 验证 release 是否存在
            try {
                Invoke-WebRequest -Uri "https://github.com/$($script:GhRepo)/releases/tag/v$ver" `
                    -Method Head -ErrorAction Stop -UseBasicParsing | Out-Null
            } catch {
                $code = 0
                if ($_.Exception.Response) { $code = $_.Exception.Response.StatusCode.value__ }
                if ($code -eq 404) {
                    Write-Err "Release v$ver not found in $($script:GhRepo)"
                    Write-Info "Available releases: https://github.com/$($script:GhRepo)/releases"
                    exit 1
                }
                Write-Err "Network error while verifying release v${ver}: $($_.Exception.Message)"
                exit 1
            }
        }
        $script:SpecificVersion = $ver
        $script:DownloadUrl = "https://github.com/$($script:GhRepo)/releases/download/v$ver/$($script:FileName)"
    } else {
        if (-not $DryRun) {
            Write-Info "Fetching latest release tag from $($script:GhRepo)..."
            try {
                $resp = Invoke-WebRequest -Uri "https://api.github.com/repos/$($script:GhRepo)/releases/latest" `
                    -UseBasicParsing -ErrorAction Stop -TimeoutSec 30
                $json = $resp.Content | ConvertFrom-Json
                $tag = $json.tag_name
                if (-not $tag) {
                    Write-Err "Failed to parse latest release tag from GitHub API"
                    exit 1
                }
                $script:SpecificVersion = $tag -replace '^v', ''
            } catch {
                Write-Err "Failed to fetch latest version information: $($_.Exception.Message)"
                Write-Info "You can specify a version explicitly: -Version 1.0.0"
                exit 1
            }
        } else {
            $script:SpecificVersion = "<latest>"
        }
        $script:DownloadUrl = "https://github.com/$($script:GhRepo)/releases/latest/download/$($script:FileName)"
    }
    Write-Info "Version: $($script:SpecificVersion)"
    Write-Info "Download URL: $($script:DownloadUrl)"
}

# ---------------------------------------------------------------------------
# Resolve-InstallDir - 决定安装目录
# 优先级: -InstallDir > %LOCALAPPDATA%\CodePilot\bin
# 输出: $script:InstallDir
# ---------------------------------------------------------------------------
function Resolve-InstallDir {
    param([string]$CustomInstallDir)

    if ($CustomInstallDir) {
        $script:InstallDir = $CustomInstallDir
    } else {
        # 用户级安装目录, 避免需要管理员权限
        $localAppData = $env:LOCALAPPDATA
        if (-not $localAppData) {
            $localAppData = [System.Environment]::GetFolderPath("LocalApplicationData")
        }
        if (-not $localAppData) {
            Write-Err "Cannot determine %LOCALAPPDATA%. Please specify -InstallDir explicitly."
            exit 1
        }
        $script:InstallDir = Join-Path $localAppData "CodePilot\bin"
    }
    Write-Info "Install directory: $($script:InstallDir)"
}

# ---------------------------------------------------------------------------
# Download-File - 下载文件（带重试）
# ---------------------------------------------------------------------------
function Download-File {
    param([string]$Url, [string]$Output)

    # 强制 TLS 1.2 (Windows PowerShell 5.1 默认 TLS 1.0)
    try {
        [System.Net.ServicePointManager]::SecurityProtocol = `
            [System.Net.SecurityProtocolType]::Tls12 -bor `
            [System.Net.SecurityProtocolType]::Tls13
    } catch {
        [System.Net.ServicePointManager]::SecurityProtocol = `
            [System.Net.SecurityProtocolType]::Tls12
    }

    $attempt = 1
    while ($attempt -le $script:MaxRetries) {
        Write-Info "Downloading (attempt $attempt/$($script:MaxRetries))..."
        try {
            # PowerShell 5.1: -UseBasicParsing 避免 IE 引擎依赖
            Invoke-WebRequest -Uri $Url -OutFile $Output -UseBasicParsing `
                -ErrorAction Stop -TimeoutSec 60
            Write-Ok "Download complete: $(Split-Path $Output -Leaf)"
            return
        } catch {
            Write-Warn "Download failed (attempt ${attempt}): $($_.Exception.Message)"
            if ($attempt -lt $script:MaxRetries) {
                Write-Info "Retrying in $($script:RetryInterval)s..."
                Start-Sleep -Seconds $script:RetryInterval
            }
            $attempt++
        }
    }
    Write-Err "Download failed after $($script:MaxRetries) attempts"
    Write-Info "Check your network connection and the URL:"
    Write-Info "  $Url"
    exit 1
}

# ---------------------------------------------------------------------------
# Expand-ArchiveSafe - 解压 zip 到目标目录
# ---------------------------------------------------------------------------
function Expand-ArchiveSafe {
    param([string]$Archive, [string]$Destination)

    try {
        if (Get-Command Expand-Archive -ErrorAction SilentlyContinue) {
            Expand-Archive -Path $Archive -DestinationPath $Destination -Force -ErrorAction Stop
        } else {
            # 兜底: 用 .NET ZipFile (PowerShell 5.0 以下)
            Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction Stop
            [System.IO.Compression.ZipFile]::ExtractToDirectory($Archive, $Destination)
        }
        Write-Ok "Extraction complete"
    } catch {
        Write-Err "Extraction failed: $($_.Exception.Message)"
        exit 1
    }
}

# ---------------------------------------------------------------------------
# Install-Binary - 执行下载/解压/安装
# ---------------------------------------------------------------------------
function Install-Binary {
    $tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) "codepilot_install_$([System.Guid]::NewGuid().ToString('N').Substring(0,8))"
    New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null

    try {
        $archivePath = Join-Path $tmpDir $script:FileName
        Download-File -Url $script:DownloadUrl -Output $archivePath

        Write-Info "Extracting to temporary directory: $tmpDir"
        Expand-ArchiveSafe -Archive $archivePath -Destination $tmpDir

        # 确保 INSTALL_DIR 存在
        if (-not (Test-Path $script:InstallDir)) {
            New-Item -ItemType Directory -Path $script:InstallDir -Force | Out-Null
        }

        # 定位解压后的 codepilot.exe (可能在子目录)
        $srcBinary = Join-Path $tmpDir $script:AppExe
        if (-not (Test-Path $srcBinary)) {
            $found = Get-ChildItem -Path $tmpDir -Filter $script:AppExe -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($found) {
                $srcBinary = $found.FullName
            } else {
                Write-Err "Binary '$($script:AppExe)' not found in archive"
                Write-Info "Archive contents:"
                Get-ChildItem -Path $tmpDir -Recurse | ForEach-Object { Write-Host "  $($_.FullName)" }
                exit 1
            }
        }

        $destBinary = Join-Path $script:InstallDir $script:AppExe
        Write-Info "Installing to: $destBinary"
        Copy-Item -Path $srcBinary -Destination $destBinary -Force -ErrorAction Stop
        Write-Ok "Binary installed: $destBinary"
    }
    finally {
        if (Test-Path $tmpDir) {
            Remove-Item -Path $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

# ---------------------------------------------------------------------------
# Add-ToPath - 通过 setx 持久化用户级 PATH (幂等)
# ---------------------------------------------------------------------------
function Add-ToPath {
    param([string]$DirToAdd)

    if ($script:NoModifyPath) {
        Write-Info "Skipping PATH modification (-NoModifyPath)"
        return
    }

    # 读取当前用户级 PATH (注册表 HKCU\Environment\Path)
    $userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
    if (-not $userPath) { $userPath = "" }

    # 检查是否已存在 (按 ; 分割, 大小写不敏感, 末尾反斜杠归一化)
    $normalizedAdd = $DirToAdd.TrimEnd('\')
    $parts = $userPath -split ';' | Where-Object { $_ -ne "" }
    $already = $false
    foreach ($p in $parts) {
        if ($p.TrimEnd('\') -ieq $normalizedAdd) { $already = $true; break }
    }

    if ($already) {
        Write-Info "$DirToAdd already in user PATH, skipping"
        # 仍同步当前进程 PATH 以便本次校验可用
        if ($env:PATH -notlike "*$DirToAdd*") {
            $env:PATH = "$DirToAdd;$env:PATH"
        }
        return
    }

    # 追加并写回 (setx 会截断超过 1024 字符的 PATH, 这里手动写入注册表以避免截断)
    $newPath = if ($userPath) { "$userPath;$DirToAdd" } else { $DirToAdd }
    try {
        [System.Environment]::SetEnvironmentVariable("Path", $newPath, "User")
        Write-Ok "Added $DirToAdd to user PATH"
    } catch {
        Write-Warn "Failed to persist PATH via registry: $($_.Exception.Message)"
        Write-Warn "Falling back to setx (warning: truncates PATH > 1024 chars)"
        & setx PATH "$newPath" 2>&1 | Out-Null
    }

    # 同步当前进程的 PATH 以便本次 verify 步骤可用
    $env:PATH = "$DirToAdd;$env:PATH"
    Write-Info "Note: open a new terminal for PATH changes to take effect globally."
}

# ---------------------------------------------------------------------------
# Verify-Install - 运行 codepilot --version 校验
# ---------------------------------------------------------------------------
function Verify-Install {
    $binaryPath = Join-Path $script:InstallDir $script:AppExe
    if (-not (Test-Path $binaryPath)) {
        Write-Err "Binary not found at: $binaryPath"
        exit 1
    }

    Write-Info "Verifying installation..."
    # 暂时关闭 ErrorActionPreference 以捕获非零退出码
    $prevEAP = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $output = & $binaryPath --version 2>&1
        $exitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEAP
    }
    if ($exitCode -ne 0) {
        Write-Err "Verification failed: 'codepilot --version' returned exit code $exitCode"
        Write-Info "Output:"
        Write-Host $output
        exit 1
    }
    Write-Ok "Verification passed: $output"
}

# ---------------------------------------------------------------------------
# Print-Banner - 打印安装成功的彩色横幅
# ---------------------------------------------------------------------------
function Print-Banner {
    Write-Host ""
    Write-Host "$($script:GREEN)$($script:BOLD)  ____            _ _         _   _       _     $($script:NC)"
    Write-Host "$($script:GREEN)$($script:BOLD) / ___|___  _ __ | (_) __ _  | | | |_   _| |__  $($script:NC)"
    Write-Host "$($script:GREEN)$($script:BOLD)| |   / _ \| '_ \| | |/ _\` | | |_| | | | | '_ \ $($script:NC)"
    Write-Host "$($script:GREEN)$($script:BOLD)| |__| (_) | |_) | | | (_| | |  _  | |_| | |_) |$($script:NC)"
    Write-Host "$($script:GREEN)$($script:BOLD) \____\___/| .__/|_|_|\__, | |_| |_|\__,_|_.__/ $($script:NC)"
    Write-Host "$($script:GREEN)$($script:BOLD)           |_|        |___/                      $($script:NC)"
    Write-Host ""
    Write-Host "$($script:MUTED)CodePilot has been installed successfully.$($script:NC)"
    Write-Host ""
    Write-Host "$($script:BOLD)Version:$($script:NC)     $($script:SpecificVersion)"
    Write-Host "$($script:BOLD)Binary:$($script:NC)       $(Join-Path $script:InstallDir $script:AppExe)"
    if (-not $script:NoModifyPath) {
        Write-Host "$($script:BOLD)PATH:$($script:NC)         updated (open a new terminal to refresh)"
    }
    Write-Host ""
    Write-Host "$($script:BOLD)Get started:$($script:NC)"
    Write-Host "  $($script:MUTED)cd <your-project>$($script:NC)"
    Write-Host "  $($script:BOLD)codepilot$($script:NC)"
    Write-Host ""
    Write-Host "$($script:MUTED)Documentation: https://codepilot.ai/docs$($script:NC)"
    Write-Host "$($script:MUTED)Issues:        https://github.com/$($script:GhRepo)/issues$($script:NC)"
    Write-Host ""
}

# =============================================================================
# 主流程
# =============================================================================

Write-Host "$($script:BOLD)CodePilot Installer$($script:NC) $($script:MUTED)(Windows)$($script:NC)"
Write-Host "$($script:MUTED)Repository: $($script:GhRepo)$($script:NC)"
Write-Host ""

$opts = Parse-Arguments @args
$script:NoModifyPath = $opts.NoModifyPath

Write-Step "1/6 Detecting environment"
Detect-WindowsVersion
Detect-Arch
Test-Avx2
Compute-Target

Write-Step "2/6 Resolving version"
Resolve-Version -RequestedVersion $opts.Version -DryRun $opts.DryRun

Write-Step "3/6 Resolving install directory"
Resolve-InstallDir -CustomInstallDir $opts.InstallDir

if ($opts.DryRun) {
    Write-Step "Dry-run plan (no changes will be made)"
    Write-Info "Arch:         $($script:Arch)"
    Write-Info "WinBuild:     $($script:WinBuild)"
    Write-Info "Baseline:     $($script:NeedsBaseline)"
    Write-Info "Target:       $($script:Target)"
    Write-Info "Archive:      $($script:FileName)"
    Write-Info "Version:      $($script:SpecificVersion)"
    Write-Info "URL:          $($script:DownloadUrl)"
    Write-Info "Install dir:  $($script:InstallDir)"
    Write-Info "Modify PATH:  $(if ($opts.NoModifyPath) { 'no' } else { 'yes' })"
    Write-Host ""
    Write-Host "$($script:GREEN)Dry-run complete. No files were modified.$($script:NC)"
    exit 0
}

Write-Step "4/6 Downloading & installing binary"
Install-Binary

Write-Step "5/6 Persisting PATH"
Add-ToPath -DirToAdd $script:InstallDir

Write-Step "6/6 Verifying installation"
Verify-Install

Print-Banner
