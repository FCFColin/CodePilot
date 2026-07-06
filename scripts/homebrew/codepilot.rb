# typed: false
# frozen_string_literal: true

# Homebrew formula for codepilot (Phase 7)
#
# 依据:
#   - T2.12 §7.3: Homebrew formula 模板
#   - 由 scripts/publish.ts 在发布时动态填充 sha256 + version 后 push 到 homebrew-tap 仓库
#
# 安装:
#   brew tap codepilot/tap
#   brew install codepilot
# 或直接:
#   brew install codepilot/tap/codepilot

class Codepilot < Formula
  desc "AI coding agent built for the terminal"
  homepage "https://github.com/codepilot/cli"
  # version 与 sha256 由 scripts/publish.ts 在发布时动态替换
  version "0.0.0"

  depends_on "ripgrep"

  on_macos do
    if Hardware::CPU.intel?
      url "https://github.com/codepilot/cli/releases/download/v0.0.0/codepilot-darwin-x64.zip"
      sha256 "0000000000000000000000000000000000000000000000000000000000000000"

      def install
        bin.install "codepilot"
      end
    end

    if Hardware::CPU.arm?
      url "https://github.com/codepilot/cli/releases/download/v0.0.0/codepilot-darwin-arm64.zip"
      sha256 "0000000000000000000000000000000000000000000000000000000000000000"

      def install
        bin.install "codepilot"
      end
    end
  end

  on_linux do
    if Hardware::CPU.intel? and Hardware::CPU.is_64_bit?
      url "https://github.com/codepilot/cli/releases/download/v0.0.0/codepilot-linux-x64.tar.gz"
      sha256 "0000000000000000000000000000000000000000000000000000000000000000"

      def install
        bin.install "codepilot"
      end
    end

    if Hardware::CPU.arm? and Hardware::CPU.is_64_bit?
      url "https://github.com/codepilot/cli/releases/download/v0.0.0/codepilot-linux-arm64.tar.gz"
      sha256 "0000000000000000000000000000000000000000000000000000000000000000"

      def install
        bin.install "codepilot"
      end
    end
  end

  test do
    assert_match "codepilot version", shell_output("#{bin}/codepilot --version")
  end
end
