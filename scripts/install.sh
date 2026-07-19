#!/usr/bin/env bash
# =============================================================================
# CodePilot Installer (Unix: Linux / macOS)
# =============================================================================
# 一键安装脚本，支持 curl|bash 调用：
#   curl -fsSL https://codepilot.ai/install | bash
#   curl -fsSL https://codepilot.ai/install | bash -s -- --version 1.0.0
#   curl -fsSL https://codepilot.ai/install | bash -s -- --dry-run
#
# 能力：
#   - 自动检测 OS (darwin/linux) 与 libc (glibc/musl)
#   - 自动检测架构 (x64/arm64)，macOS x64 检测 Rosetta 翻译
#   - Linux x64 检测 AVX2 指令集，选择 baseline 或 avx2 二进制
#   - 从 GitHub Releases 下载对应预编译二进制并解压
#   - 优先安装到 /usr/local/bin，权限不足时回退 ~/.codepilot/bin
#   - 幂等修改 shell 配置文件 (.bashrc/.zshrc/.profile/config.fish)
#   - 安装后运行 codepilot --version 校验
#
# 依赖：curl, tar(unzip), uname, grep, sed
# =============================================================================
set -euo pipefail

# ---------------------------------------------------------------------------
# 全局常量
# ---------------------------------------------------------------------------
APP="codepilot"
# GitHub 仓库（可通过环境变量 GH_REPO 覆盖，格式 owner/repo）
DEFAULT_GH_REPO="codepilot-ai/codepilot"
GH_REPO="${GH_REPO:-$DEFAULT_GH_REPO}"
# 用户级安装目录（系统级不可写时回退此处）
USER_INSTALL_DIR="$HOME/.codepilot/bin"
# 系统级安装目录（首选）
SYSTEM_INSTALL_DIR="/usr/local/bin"
# 最大重试次数
MAX_RETRIES=3
# 重试间隔（秒）
RETRY_INTERVAL=2

# ---------------------------------------------------------------------------
# ANSI 颜色（自动检测 TTY，非 TTY 时禁用）
# ---------------------------------------------------------------------------
if [[ -t 1 ]]; then
    RED='\033[0;31m'
    GREEN='\033[0;32m'
    YELLOW='\033[0;33m'
    BLUE='\033[0;34m'
    MUTED='\033[0;2m'
    BOLD='\033[1m'
    NC='\033[0m'
else
    RED='' GREEN='' YELLOW='' BLUE='' MUTED='' BOLD='' NC=''
fi

# ---------------------------------------------------------------------------
# 日志输出函数
# ---------------------------------------------------------------------------
# info: 打印普通信息（蓝色前缀）
info()  { printf "${BLUE}[INFO]${NC}  %b\n" "$*"; }
# warn: 打印警告信息（黄色前缀）
warn()  { printf "${YELLOW}[WARN]${NC}  %b\n" "$*" >&2; }
# error: 打印错误信息（红色前缀）到 stderr
error() { printf "${RED}[ERROR]${NC} %b\n" "$*" >&2; }
# success: 打印成功信息（绿色前缀）
success() { printf "${GREEN}[OK]${NC}    %b\n" "$*"; }
# step: 打印步骤标题（粗体）
step()  { printf "\n${BOLD}=== %b ===${NC}\n" "$*"; }

# =============================================================================
# usage - 打印帮助信息
# =============================================================================
usage() {
    cat <<EOF
CodePilot Installer

Usage: install.sh [options]

Options:
    -h, --help              Display this help message
    -v, --version <version> Install a specific version (e.g., 1.0.0 or v1.0.0)
        --dry-run           Print the plan without making any changes
        --no-modify-path    Don't modify shell config files (.zshrc, .bashrc, etc.)
        --install-dir <dir> Override the install directory

Environment:
    GH_REPO                 Override GitHub repo (default: ${DEFAULT_GH_REPO})
    CODEPILOT_VERSION       Same as --version

Examples:
    curl -fsSL https://codepilot.ai/install | bash
    curl -fsSL https://codepilot.ai/install | bash -s -- --version 1.0.0
    curl -fsSL https://codepilot.ai/install | bash -s -- --dry-run
    ./install.sh --install-dir /opt/codepilot/bin
EOF
}

# =============================================================================
# 参数解析
# =============================================================================
requested_version="${CODEPILOT_VERSION:-}"
no_modify_path=false
dry_run=false
custom_install_dir=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        -h|--help)
            usage
            exit 0
            ;;
        -v|--version)
            if [[ -n "${2:-}" ]]; then
                requested_version="$2"
                shift 2
            else
                error "--version requires a version argument (e.g., 1.0.0)"
                exit 1
            fi
            ;;
        --dry-run)
            dry_run=true
            shift
            ;;
        --no-modify-path)
            no_modify_path=true
            shift
            ;;
        --install-dir)
            if [[ -n "${2:-}" ]]; then
                custom_install_dir="$2"
                shift 2
            else
                error "--install-dir requires a path argument"
                exit 1
            fi
            ;;
        *)
            warn "Unknown option '$1' (ignored)"
            shift
            ;;
    esac
done

# =============================================================================
# detect_os - 检测操作系统 (darwin/linux/windows-mingw)
# 输出: 全局变量 OS
# =============================================================================
detect_os() {
    local raw_os
    raw_os="$(uname -s)"
    case "$raw_os" in
        Darwin)            OS="darwin" ;;
        Linux)             OS="linux" ;;
        MINGW*|MSYS*|CYGWIN*)
            error "Windows detected. Please use install.bat instead: https://codepilot.ai/install.bat"
            exit 1
            ;;
        FreeBSD|OpenBSD)
            error "Unsupported OS: $raw_os (only Linux/macOS are supported)"
            exit 1
            ;;
        *)
            error "Unsupported OS: $raw_os"
            exit 1
            ;;
    esac
    info "Detected OS: ${OS}"
}

# =============================================================================
# detect_arch - 检测 CPU 架构 (x64/arm64)，处理 macOS Rosetta 翻译
# 输出: 全局变量 ARCH, IS_ROSETTA
# =============================================================================
detect_arch() {
    ARCH="$(uname -m)"
    IS_ROSETTA=false

    case "$ARCH" in
        x86_64|amd64)   ARCH="x64" ;;
        aarch64|arm64)  ARCH="arm64" ;;
        *)
            error "Unsupported architecture: $ARCH (only x64/arm64 are supported)"
            exit 1
            ;;
    esac

    # macOS x64 进程可能运行在 Rosetta 翻译下，arm64 硬件上跑 x64 内核
    # 此时应当安装 arm64 二进制，但提示用户可能需要原生终端
    if [[ "$OS" == "darwin" && "$ARCH" == "x64" ]]; then
        local rosetta_flag
        rosetta_flag="$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)"
        if [[ "$rosetta_flag" == "1" ]]; then
            IS_ROSETTA=true
            ARCH="arm64"
            warn "Running under Rosetta on Apple Silicon. Installing arm64 binary."
            warn "For best performance, consider using a native arm64 terminal."
        fi
    fi

    info "Detected architecture: ${ARCH}"
}

# =============================================================================
# detect_libc - 检测 Linux libc 变体 (glibc/musl)
# 输出: 全局变量 IS_MUSL
# =============================================================================
detect_libc() {
    IS_MUSL=false
    if [[ "$OS" != "linux" ]]; then
        return 0
    fi

    # 1. Alpine 标志文件
    if [[ -f /etc/alpine-release ]]; then
        IS_MUSL=true
        info "Detected musl libc (Alpine Linux)"
        return 0
    fi

    # 2. ldd 输出特征
    if command -v ldd >/dev/null 2>&1; then
        if ldd --version 2>&1 | grep -qi musl; then
            IS_MUSL=true
            info "Detected musl libc (via ldd)"
            return 0
        fi
    fi

    info "Detected glibc"
}

# =============================================================================
# detect_avx2 - 检测 CPU 是否支持 AVX2 (仅 Linux x64 / macOS x64)
# 输出: 全局变量 NEEDS_BASELINE
# 依据: 无 AVX2 时 Bun 二进制需要 -baseline 变体
# =============================================================================
detect_avx2() {
    NEEDS_BASELINE=false
    if [[ "$ARCH" != "x64" ]]; then
        return 0
    fi

    if [[ "$OS" == "linux" ]]; then
        if ! grep -qwi avx2 /proc/cpuinfo 2>/dev/null; then
            NEEDS_BASELINE=true
        fi
    elif [[ "$OS" == "darwin" ]]; then
        local avx2
        avx2="$(sysctl -n hw.optional.avx2_0 2>/dev/null || echo 0)"
        if [[ "$avx2" != "1" ]]; then
            NEEDS_BASELINE=true
        fi
    fi

    if [[ "$NEEDS_BASELINE" == "true" ]]; then
        info "CPU lacks AVX2; selecting baseline binary"
    else
        info "CPU supports AVX2 (or detection N/A on this arch)"
    fi
}

# =============================================================================
# compute_target - 综合上述检测结果计算目标三元组与归档文件名
# 输出: 全局变量 TARGET, ARCHIVE_EXT, FILENAME
# =============================================================================
compute_target() {
    TARGET="${OS}-${ARCH}"
    if [[ "$NEEDS_BASELINE" == "true" ]]; then
        TARGET="${TARGET}-baseline"
    fi
    if [[ "$IS_MUSL" == "true" ]]; then
        TARGET="${TARGET}-musl"
    fi

    # Linux 用 tar.gz，macOS 用 zip
    if [[ "$OS" == "linux" ]]; then
        ARCHIVE_EXT=".tar.gz"
    else
        ARCHIVE_EXT=".zip"
    fi

    FILENAME="${APP}-${TARGET}${ARCHIVE_EXT}"
    info "Target: ${TARGET}"
    info "Archive: ${FILENAME}"
}

# =============================================================================
# resolve_version - 解析目标版本（latest 或显式版本号）
# 输出: 全局变量 SPECIFIC_VERSION, DOWNLOAD_URL
# =============================================================================
resolve_version() {
    # 归一化版本号：去掉前导 'v'
    if [[ -n "$requested_version" ]]; then
        local ver="${requested_version#v}"
        # 验证 release 是否存在（仅当非 dry-run 时强制校验，dry-run 时跳过网络）
        if [[ "$dry_run" == "false" ]]; then
            local http_status
            http_status="$(curl -sI -o /dev/null -w "%{http_code}" \
                "https://github.com/${GH_REPO}/releases/tag/v${ver}" || echo "000")"
            if [[ "$http_status" == "404" ]]; then
                error "Release v${ver} not found in ${GH_REPO}"
                info "Available releases: https://github.com/${GH_REPO}/releases"
                exit 1
            elif [[ "$http_status" == "000" ]]; then
                error "Network error while verifying release v${ver}"
                exit 1
            fi
        fi
        SPECIFIC_VERSION="$ver"
        DOWNLOAD_URL="https://github.com/${GH_REPO}/releases/download/v${ver}/${FILENAME}"
    else
        if [[ "$dry_run" == "false" ]]; then
            info "Fetching latest release tag from ${GH_REPO}..."
            SPECIFIC_VERSION="$(curl -fsSL "https://api.github.com/repos/${GH_REPO}/releases/latest" \
                | sed -n 's/.*"tag_name": *"v\([^"]*\)".*/\1/p' || echo "")"
            if [[ -z "$SPECIFIC_VERSION" ]]; then
                error "Failed to fetch latest version information from GitHub API"
                info "You can specify a version explicitly: --version 1.0.0"
                exit 1
            fi
        else
            SPECIFIC_VERSION="<latest>"
        fi
        DOWNLOAD_URL="https://github.com/${GH_REPO}/releases/latest/download/${FILENAME}"
    fi
    info "Version: ${SPECIFIC_VERSION}"
    info "Download URL: ${DOWNLOAD_URL}"
}

# =============================================================================
# resolve_install_dir - 决定最终安装目录
# 优先级: --install-dir > /usr/local/bin (若可写) > ~/.codepilot/bin
# 输出: 全局变量 INSTALL_DIR, USING_SYSTEM_DIR
# =============================================================================
resolve_install_dir() {
    if [[ -n "$custom_install_dir" ]]; then
        INSTALL_DIR="$custom_install_dir"
        USING_SYSTEM_DIR=false
        info "Using custom install directory: ${INSTALL_DIR}"
        return 0
    fi

    # /usr/local/bin 可写（或可通过 sudo 写入）时优先使用
    if [[ -w "$SYSTEM_INSTALL_DIR" ]] || [[ -w "$(dirname "$SYSTEM_INSTALL_DIR")" ]]; then
        INSTALL_DIR="$SYSTEM_INSTALL_DIR"
        USING_SYSTEM_DIR=true
        info "Using system install directory: ${INSTALL_DIR}"
        return 0
    fi

    # 检查是否具备 sudo（无密码）权限
    if command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
        INSTALL_DIR="$SYSTEM_INSTALL_DIR"
        USING_SYSTEM_DIR=true
        info "Using system install directory (via sudo): ${INSTALL_DIR}"
        return 0
    fi

    # 回退到用户级目录
    INSTALL_DIR="$USER_INSTALL_DIR"
    USING_SYSTEM_DIR=false
    warn "System directory not writable, falling back to: ${INSTALL_DIR}"
}

# =============================================================================
# download - 下载归档文件到指定路径（带重试）
# 参数: $1 = URL, $2 = 输出文件路径
# =============================================================================
download() {
    local url="$1"
    local output="$2"
    local attempt=1
    local rc=0

    while [[ $attempt -le $MAX_RETRIES ]]; do
        info "Downloading (attempt ${attempt}/${MAX_RETRIES})..."
        # -f: HTTP 错误时返回非零；-L: 跟随重定向；-S: 显示错误；-#: 进度条
        # 用 || 捕获退出码以兼容 set -e
        curl -fL --retry 3 --retry-delay 2 --connect-timeout 30 \
             -# -o "$output" "$url" || rc=$?
        if [[ $rc -eq 0 ]]; then
            success "Download complete: $(basename "$output")"
            return 0
        fi
        warn "Download failed (attempt ${attempt}, curl exit ${rc})"
        rc=0
        if [[ $attempt -lt $MAX_RETRIES ]]; then
            info "Retrying in ${RETRY_INTERVAL}s..."
            sleep "$RETRY_INTERVAL"
        fi
        attempt=$((attempt + 1))
    done

    error "Download failed after ${MAX_RETRIES} attempts"
    info "Check your network connection and the URL:"
    info "  ${url}"
    return 1
}

# =============================================================================
# extract - 解压归档文件到指定目录
# 参数: $1 = 归档路径, $2 = 目标目录
# =============================================================================
extract() {
    local archive="$1"
    local dest="$2"

    case "$ARCHIVE_EXT" in
        .tar.gz)
            if ! command -v tar >/dev/null 2>&1; then
                error "'tar' is required but not installed"
                exit 1
            fi
            tar -xzf "$archive" -C "$dest"
            ;;
        .zip)
            if ! command -v unzip >/dev/null 2>&1; then
                error "'unzip' is required but not installed on macOS"
                info "Install via: brew install unzip"
                exit 1
            fi
            unzip -q "$archive" -d "$dest"
            ;;
    esac
    success "Extraction complete"
}

# =============================================================================
# install_binary - 实际执行下载/解压/安装流程
# =============================================================================
install_binary() {
    local tmp_dir
    # 使用 mktemp 跨平台兼容
    tmp_dir="$(mktemp -d 2>/dev/null || mktemp -d -t codepilot_install)"
    # 退出时清理临时目录
    trap 'rm -rf "$tmp_dir"' EXIT

    local archive_path="${tmp_dir}/${FILENAME}"
    download "$DOWNLOAD_URL" "$archive_path"

    info "Extracting to temporary directory: ${tmp_dir}"
    extract "$archive_path" "$tmp_dir"

    # 确保 INSTALL_DIR 存在
    if [[ ! -d "$INSTALL_DIR" ]]; then
        if [[ "$USING_SYSTEM_DIR" == "true" ]] && [[ ! -w "$INSTALL_DIR" ]]; then
            sudo mkdir -p "$INSTALL_DIR"
        else
            mkdir -p "$INSTALL_DIR"
        fi
    fi

    # 移动二进制到目标位置
    local src_binary="${tmp_dir}/${APP}"
    local dest_binary="${INSTALL_DIR}/${APP}"
    if [[ ! -f "$src_binary" ]]; then
        # 某些归档可能解压到子目录
        local found
        found="$(find "$tmp_dir" -type f -name "$APP" -print -quit 2>/dev/null || true)"
        if [[ -n "$found" ]]; then
            src_binary="$found"
        else
            error "Binary '${APP}' not found in archive"
            info "Archive contents:"
            ls -la "$tmp_dir" >&2 || true
            exit 1
        fi
    fi

    info "Installing to: ${dest_binary}"
    if [[ "$USING_SYSTEM_DIR" == "true" ]] && [[ ! -w "$INSTALL_DIR" ]]; then
        sudo install -m 755 "$src_binary" "$dest_binary"
    else
        install -m 755 "$src_binary" "$dest_binary"
    fi
    success "Binary installed: ${dest_binary}"
}

# =============================================================================
# add_to_path - 幂等地将 PATH export 行追加到 shell 配置文件
# 参数: $1 = 配置文件路径, $2 = 待写入的命令字符串
# =============================================================================
add_to_path() {
    local config_file="$1"
    local command_line="$2"

    if [[ ! -f "$config_file" ]]; then
        # 文件不存在则创建（仅当父目录存在时）
        if [[ -d "$(dirname "$config_file")" ]]; then
            : > "$config_file"
        else
            warn "Cannot create $config_file (parent dir missing)"
            return 0
        fi
    fi

    if grep -Fq "$command_line" "$config_file" 2>/dev/null; then
        info "PATH export already present in ${config_file}, skipping"
        return 0
    fi

    if [[ -w "$config_file" ]]; then
        {
            echo ""
            echo "# codepilot"
            echo "$command_line"
        } >> "$config_file"
        success "Added PATH export to ${config_file}"
    else
        warn "Cannot write to ${config_file} (permission denied)"
        warn "Manually add the following line to your shell config:"
        info "  ${command_line}"
    fi
}

# =============================================================================
# persist_path - 修改 shell 配置文件以持久化 PATH
# =============================================================================
persist_path() {
    if [[ "$no_modify_path" == "true" ]]; then
        info "Skipping PATH modification (--no-modify-path)"
        return 0
    fi

    # 若 INSTALL_DIR 已在 PATH 中，无需修改
    if [[ ":${PATH}:" == *":${INSTALL_DIR}:"* ]]; then
        info "${INSTALL_DIR} already in PATH for current session"
        # 仍可能需要持久化到配置文件，继续后续逻辑
    fi

    local xdg_config_home="${XDG_CONFIG_HOME:-$HOME/.config}"
    local current_shell
    current_shell="$(basename "${SHELL:-sh}")"

    local config_files=""
    case "$current_shell" in
        fish)
            config_files="${xdg_config_home}/fish/config.fish"
            ;;
        zsh)
            config_files="${ZDOTDIR:-$HOME}/.zshrc ${ZDOTDIR:-$HOME}/.zshenv ${xdg_config_home}/zsh/.zshrc ${xdg_config_home}/zsh/.zshenv"
            ;;
        bash)
            config_files="$HOME/.bashrc $HOME/.bash_profile $HOME/.profile ${xdg_config_home}/bash/.bashrc ${xdg_config_home}/bash/.bash_profile"
            ;;
        ash|sh)
            config_files="$HOME/.ashrc $HOME/.profile /etc/profile"
            ;;
        *)
            config_files="$HOME/.bashrc $HOME/.bash_profile $HOME/.profile ${xdg_config_home}/bash/.bashrc"
            ;;
    esac

    local chosen_config=""
    for f in $config_files; do
        if [[ -f "$f" ]]; then
            chosen_config="$f"
            break
        fi
    done

    if [[ -z "$chosen_config" ]]; then
        # 没有任何配置文件存在时，按当前 shell 创建默认一个
        case "$current_shell" in
            fish) chosen_config="${xdg_config_home}/fish/config.fish" ;;
            zsh)  chosen_config="${ZDOTDIR:-$HOME}/.zshrc" ;;
            *)    chosen_config="$HOME/.bashrc" ;;
        esac
        info "No existing shell config found; will create: ${chosen_config}"
    fi

    case "$current_shell" in
        fish)
            add_to_path "$chosen_config" "fish_add_path ${INSTALL_DIR}"
            ;;
        *)
            add_to_path "$chosen_config" "export PATH=\"${INSTALL_DIR}:\$PATH\""
            ;;
    esac

    # GitHub Actions 环境：写入 GITHUB_PATH
    if [[ -n "${GITHUB_ACTIONS:-}" ]] && [[ "${GITHUB_ACTIONS}" == "true" ]] && [[ -n "${GITHUB_PATH:-}" ]]; then
        echo "$INSTALL_DIR" >> "$GITHUB_PATH"
        info "Added ${INSTALL_DIR} to \$GITHUB_PATH"
    fi
}

# =============================================================================
# verify - 安装后校验：运行 codepilot --version
# =============================================================================
verify() {
    local binary_path="${INSTALL_DIR}/${APP}"
    if [[ ! -x "$binary_path" ]]; then
        error "Binary not executable: ${binary_path}"
        exit 1
    fi

    info "Verifying installation..."
    local version_output
    if ! version_output="$("$binary_path" --version 2>&1)"; then
        error "Verification failed: 'codepilot --version' returned non-zero exit code"
        info "Output:"
        printf '%s\n' "$version_output" >&2
        exit 1
    fi
    success "Verification passed: ${version_output}"
}

# =============================================================================
# print_banner - 打印安装成功的彩色横幅
# =============================================================================
print_banner() {
    printf "\n"
    printf "${GREEN}${BOLD}  ____            _ _         _   _       _     ${NC}\n"
    printf "${GREEN}${BOLD} / ___|___  _ __ | (_) __ _  | | | |_   _| |__  ${NC}\n"
    printf "${GREEN}${BOLD}| |   / _ \\| '_ \\| | |/ _\` | | |_| | | | | '_ \\ ${NC}\n"
    printf "${GREEN}${BOLD}| |__| (_) | |_) | | | (_| | |  _  | |_| | |_) |${NC}\n"
    printf "${GREEN}${BOLD} \\____\\___/| .__/|_|_|\\__, | |_| |_|\\__,_|_.__/ ${NC}\n"
    printf "${GREEN}${BOLD}           |_|        |___/                      ${NC}\n"
    printf "\n"
    printf "${MUTED}CodePilot has been installed successfully.${NC}\n"
    printf "\n"
    printf "${BOLD}Version:${NC}     %s\n" "$SPECIFIC_VERSION"
    printf "${BOLD}Binary:${NC}       %s/${APP}\n" "$INSTALL_DIR"
    if [[ "$no_modify_path" != "true" ]] && [[ "$USING_SYSTEM_DIR" == "false" ]]; then
        printf "${BOLD}Shell config:${NC} %s\n" "(updated; restart your shell or run: source ~/.bashrc)"
    fi
    printf "\n"
    printf "${BOLD}Get started:${NC}\n"
    printf "  ${MUTED}cd <your-project>${NC}\n"
    printf "  ${BOLD}codepilot${NC}\n"
    printf "\n"
    printf "${MUTED}Documentation: https://codepilot.ai/docs${NC}\n"
    printf "${MUTED}Issues:        https://github.com/${GH_REPO}/issues${NC}\n"
    printf "\n"
}

# =============================================================================
# 主流程
# =============================================================================
main() {
    printf "${BOLD}CodePilot Installer${NC} ${MUTED}(Unix)${NC}\n"
    printf "${MUTED}Repository: ${GH_REPO}${NC}\n\n"

    step "1/6 Detecting environment"
    detect_os
    detect_arch
    detect_libc
    detect_avx2
    compute_target

    step "2/6 Resolving version"
    resolve_version

    step "3/6 Resolving install directory"
    resolve_install_dir

    if [[ "$dry_run" == "true" ]]; then
        step "Dry-run plan (no changes will be made)"
        info "OS:           ${OS}"
        info "Arch:         ${ARCH}"
        info "Musl:         ${IS_MUSL}"
        info "Baseline:     ${NEEDS_BASELINE}"
        info "Target:       ${TARGET}"
        info "Archive:      ${FILENAME}"
        info "Version:      ${SPECIFIC_VERSION}"
        info "URL:          ${DOWNLOAD_URL}"
        info "Install dir:  ${INSTALL_DIR} (system=${USING_SYSTEM_DIR})"
        info "Modify PATH:  $([[ "$no_modify_path" == "true" ]] && echo "no" || echo "yes")"
        printf "\n${GREEN}Dry-run complete. No files were modified.${NC}\n"
        exit 0
    fi

    step "4/6 Downloading & installing binary"
    install_binary

    step "5/6 Persisting PATH"
    persist_path

    step "6/6 Verifying installation"
    verify

    print_banner
}

# 仅当直接执行（非 source）时运行 main
if [[ "${BASH_SOURCE[0]:-$0}" == "${0}" ]]; then
    main "$@"
fi
