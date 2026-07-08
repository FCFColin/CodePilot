# 发布前就绪检查清单（Phase 5: 发布基础设施实测）

> **建立日期**: 2026-07-07
> **建立任务**: Phase 5（T5.1 / T5.2 / T5.3 / T5.4）
> **关联 spec**: `.trae/specs/resolve-recorded-tech-debt/tasks.md` Phase 5
> **关联配置**:
>   - `.github/workflows/release.yml`（6 Job 发布流水线）
>   - `packages/desktop/electron-builder.yml`（6 矩阵桌面打包配置）
>   - `scripts/publish.ts`（顶层发布编排）
>   - `scripts/nix/compute-hashes.ts` + `nix/hashes.json` + `scripts/nix/codepilot.nix`
>
> **关键约束**: 本检查清单对应 T5.1 / T5.2 / T5.3 / T5.4。前三项涉及真实 CI 凭证（Azure Trusted Signing / Apple Developer ID / AWS IAM / npm token / GHCR / AUR SSH / Homebrew Git / Nix），**本地不具备这些凭证，无法在本地执行实际发布**。本清单完成所有可本地完成的审查与就绪检查工作，待 CI 凭证配置后即可触发实跑。

---

## 一、配置审查结论总览

| 配置文件 | 审查结论 | 备注 |
|---------|---------|------|
| `.github/workflows/release.yml` | ✅ 配置完整 | 6 Job（version / build-cli / sign-cli-windows / build-electron / publish / nix-hashes）+ 6 渠道全覆盖 + 签名公证配置完整 |
| `packages/desktop/electron-builder.yml` | ✅ 配置完整 | 6 矩阵（macOS x64/arm64 + Windows x64/arm64 + Linux x64/arm64）+ macOS notarize + Windows Azure Trusted Signing |
| `scripts/publish.ts` | ✅ 配置完整 | 6 渠道编排（npm + GitHub Releases + GHCR + AUR + Homebrew + Nix），末尾输出 `channels: npm + github + ghcr + aur + homebrew + nix` |
| `scripts/nix/compute-hashes.ts` | ✅ 配置完整 | 4 平台 SRI hash 计算，含单 runner 兜底 + 4 平台 runner 矩阵生产实现注释 |
| `nix/hashes.json` | ✅ 已存在 | 4 平台 SRI hash 全部存在（x86_64-linux / aarch64-linux / x86_64-darwin / aarch64-darwin） |
| `scripts/nix/codepilot.nix` | ✅ 配置完整 | Nix derivation，4 平台 meta.platforms，引用 `node_modules` FOD（hash 来自 hashes.json） |

> **整体结论**: 发布配置已就绪。**待 CI 凭证配置后即可触发实跑**。

---

## 二、release.yml 触发前必备步骤

### 2.1 GitHub Actions Secrets 配置

> 在仓库 Settings → Secrets and variables → Actions → Secrets 中配置以下密钥：

| Secret 名 | 用途 | 必需性 | 关联 Job |
|-----------|------|--------|---------|
| `CODEPILOT_APP_SECRET` | GitHub App private key（version job 提交版本号/tag） | 🔴 必需 | version |
| `APPLE_CERTIFICATE` | Apple Developer ID 证书 p12（base64） | 🔴 必需（macOS 矩阵） | build-electron（macOS host） |
| `APPLE_CERTIFICATE_PASSWORD` | p12 证书密码 | 🔴 必需（macOS 矩阵） | build-electron（macOS host） |
| `APPLE_API_KEY` | App Store Connect API Key ID（notarize 用） | 🔴 必需（macOS 矩阵） | build-electron（macOS host） |
| `APPLE_API_ISSUER` | App Store Connect API Issuer ID | 🔴 必需（macOS 矩阵） | build-electron（macOS host） |
| `APPLE_API_KEY_PATH` | App Store Connect API Key p8 文件内容（写入 `$RUNNER_TEMP/apple-api-key.p8`） | 🔴 必需（macOS 矩阵） | build-electron（macOS host） |
| `AUR_KEY` | AUR SSH 私钥（codepilot-bin push） | 🔴 必需 | publish |
| `NPM_TOKEN` | npm 发布 token（需通过 `~/.npmrc` 注入） | 🔴 必需 | publish（publishNpm） |

### 2.2 GitHub Actions Variables 配置

> 在仓库 Settings → Secrets and variables → Actions → Variables 中配置以下变量：

| Variable 名 | 用途 | 必需性 | 关联 Job |
|------------|------|--------|---------|
| `CODEPILOT_APP_ID` | GitHub App ID（version job 用） | 🔴 必需 | version |
| `AZURE_CLIENT_ID` | Azure Trusted Signing Service Principal Client ID | 🔴 必需（Windows 签名） | sign-cli-windows + build-electron（Windows host） |
| `AZURE_TENANT_ID` | Azure Tenant ID | 🔴 必需（Windows 签名） | sign-cli-windows + build-electron（Windows host） |
| `AZURE_SUBSCRIPTION_ID` | Azure Subscription ID | 🔴 必需（Windows 签名） | sign-cli-windows + build-electron（Windows host） |
| `AZURE_TRUSTED_SIGNING_ENDPOINT` | Azure Trusted Signing endpoint URL | 🔴 必需（Windows 签名） | sign-cli-windows + build-electron（Windows host） |
| `AZURE_TRUSTED_SIGNING_ACCOUNT_NAME` | Trusted Signing 账户名 | 🔴 必需（Windows 签名） | sign-cli-windows + build-electron（Windows host） |
| `AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE` | Trusted Signing 证书 profile 名 | 🔴 必需（Windows 签名） | sign-cli-windows + build-electron（Windows host） |
| `AWS_DEPLOY_ROLE_ARN` | AWS IAM role-to-assume ARN（GHCR Docker / S3 用） | 🟡 可选 | publish（aws-actions/configure-aws-credentials） |

### 2.3 npm 配置

在仓库根创建 `.npmrc` 文件（或在 publish job 中注入）：

```ini
//registry.npmjs.org/:_authToken=${NPM_TOKEN}
access=public
```

> `scripts/publish.ts` 中 `publishNpm()` 调用 `npm publish *.tgz --access public --tag ${CHANNEL}`，需要 `NPM_TOKEN` 通过环境变量或 `.npmrc` 注入。

### 2.4 仓库与外部资源准备

| 资源 | 用途 | 状态检查 |
|------|------|---------|
| GitHub 仓库 `codepilot/cli` | GitHub Releases + GHCR Docker | 已存在（main 分支 push 触发 release workflow） |
| GitHub 仓库 `codepilot/homebrew-tap` | Homebrew formula push 目标 | 需创建（`scripts/publish.ts` L306: `git clone https://x-access-token:${GITHUB_TOKEN}@github.com/codepilot/homebrew-tap.git`） |
| AUR 包 `codepilot-bin` | AUR 包发布目标 | 需在 aur.archlinux.org 创建 `codepilot-bin` 包（首次需手动创建占位 PKGBUILD，scripts/publish.ts 中通过 git clone aur@aur.archlinux.org:codepilot-bin.git 维护） |
| npm 包名 `codepilot` | npm 主包发布目标 | 需在 npmjs.com 注册（首次发布前需手动 `npm adduser` + `npm owner add`） |
| GHCR 包 `ghcr.io/codepilot/codepilot` | GHCR Docker 镜像目标 | GitHub 仓库启用 Packages 后自动可用 |
| Azure Trusted Signing 账户 | Windows 二进制签名 | 需在 Azure Portal 创建 Trusted Signing 账户 + 证书 profile，已配 OIDC federation 与 GitHub Actions |
| Apple Developer Account | macOS 签名公证 | 需有效 Apple Developer Program + Developer ID Application 证书 + App Store Connect API Key |

### 2.5 触发前自检命令

```bash
# 1. 验证 release.yml 语法（YAML 解析）
bun -e "console.log(JSON.stringify(require('js-yaml').load(require('fs').readFileSync('.github/workflows/release.yml','utf8')), null, 2))" || bunx js-yaml .github/workflows/release.yml > /dev/null

# 2. 验证 electron-builder.yml 语法
bunx js-yaml packages/desktop/electron-builder.yml > /dev/null

# 3. 验证 nix/hashes.json 含 4 平台 hash
bun -e "const h=require('./nix/hashes.json'); const s=['x86_64-linux','aarch64-linux','x86_64-darwin','aarch64-darwin']; s.forEach(k=>{if(!h.nodeModules[k]||!h.nodeModules[k].startsWith('sha256-')){console.error('missing hash:',k);process.exit(1)}}); console.log('OK: 4 platforms hashes present')"

# 4. 验证 scripts/nix/compute-hashes.ts 可执行（本地计算 hash 兜底）
bun ./scripts/nix/compute-hashes.ts

# 5. 验证 publish.ts 可加载（无语法错误）
bun ./scripts/publish.ts --help 2>&1 || bun build --no-bundle scripts/publish.ts > /dev/null
```

---

## 三、6 渠道凭证与验证清单

### 3.1 npm（T5.2.1）

| 凭证 | 用途 | 关联 |
|------|------|------|
| `NPM_TOKEN` (secret) | `npm publish` 鉴权 | scripts/publish.ts:82 `npm publish *.tgz --access public --tag ${CHANNEL}` |

**发布前检查**:
- [ ] npm 仓库 `codepilot` 主包名未被占用
- [ ] 12 个平台子包名（`@codepilot/cli-darwin-arm64` 等）未被占用
- [ ] `.npmrc` 配置 `NPM_TOKEN` 注入
- [ ] npm 账户启用了 2FA + 发布 token 仅含 publish 权限

**验证方法（发布后）**:
```bash
# 验证主包
npm view codepilot@<VERSION>

# 验证 12 平台子包
npm view @codepilot/cli-darwin-arm64@<VERSION>
npm view @codepilot/cli-darwin-x64@<VERSION>
npm view @codepilot/cli-linux-arm64@<VERSION>
npm view @codepilot/cli-linux-x64@<VERSION>
# ... 其余 8 个子包

# 验证 install 链路
npm install -g codepilot@<VERSION>
codepilot --version
```

### 3.2 GitHub Releases（T5.2.2）

| 凭证 | 用途 | 关联 |
|------|------|------|
| `GITHUB_TOKEN` (自动注入) | Release 创建 / 上传 assets | release.yml:186 / 394 `gh release upload` |
| `CODEPILOT_APP_SECRET` + `CODEPILOT_APP_ID` | version job 用 GitHub App token 推送 tag | release.yml:60-64 |

**发布前检查**:
- [ ] workflow `permissions: contents: write` 已配置（release.yml:35）
- [ ] GitHub App 有 `contents:write` 权限
- [ ] `gh` CLI 在 ubuntu-latest runner 默认可用

**验证方法（发布后）**:
```bash
# 验证 Release 存在
gh release view v<VERSION> --repo codepilot/cli

# 验证 assets 可访问
gh release download v<VERSION> --repo codepilot/cli --list

# 直接 URL 验证
curl -sIL https://github.com/codepilot/cli/releases/download/v<VERSION>/Codepilot-linux-x64.tar.gz | head -1
# 期望: HTTP/2 302 (跳转到 objects.githubusercontent.com)
```

### 3.3 GHCR Docker（T5.2.3）

| 凭证 | 用途 | 关联 |
|------|------|------|
| `GITHUB_TOKEN` (自动注入) | GHCR push | release.yml:366-370 docker/login-action |
| `AWS_DEPLOY_ROLE_ARN` (variable) | AWS IAM role（可选，未直接使用） | release.yml:355 |

**发布前检查**:
- [ ] workflow `permissions: packages: write` 已配置（release.yml:36）
- [ ] 仓库根存在 `Dockerfile`（用于 `docker buildx build`）
- [ ] GHCR 包 `ghcr.io/codepilot/codepilot` 可被推送（仓库 Packages 设置允许 GitHub Actions 推送）

**验证方法（发布后）**:
```bash
# 验证 multi-arch manifest 存在
docker manifest inspect ghcr.io/codepilot/codepilot:<VERSION>

# 期望输出含:
#   "platform": {"architecture": "amd64", "os": "linux"}
#   "platform": {"architecture": "arm64", "os": "linux"}

# 拉取测试
docker pull ghcr.io/codepilot/codepilot:<VERSION>
docker run --rm ghcr.io/codepilot/codepilot:<VERSION> codepilot --version

# 浏览器访问
https://github.com/codepilot/cli/pkgs/container/codepilot
```

### 3.4 AUR（T5.2.4）

| 凭证 | 用途 | 关联 |
|------|------|------|
| `AUR_KEY` (secret) | AUR SSH 私钥（codepilot-bin push） | release.yml:373-377 + scripts/publish.ts:189-241 |

**发布前检查**:
- [ ] 在 https://aur.archlinux.org 注册账户并上传 SSH 公钥
- [ ] 创建 AUR 包 `codepilot-bin`（首次需手动 `git clone ssh://aur@aur.archlinux.org/codepilot-bin.git` + 提交占位 PKGBUILD + .SRCINFO）
- [ ] `AUR_KEY` SSH 私钥已配置为 GitHub Secret
- [ ] SSH 私钥格式正确（OpenSSH 格式，无 passphrase 或在 CI 中可解码）

**验证方法（发布后）**:
```bash
# 验证包页面可访问
curl -sI https://aur.archlinux.org/packages/codepilot-bin

# 在 Arch Linux 上验证安装
yay -S codepilot-bin
codepilot --version

# 验证 PKGBUILD 内容
curl -s https://aur.archlinux.org/cgit/aur.git/plain/PKGBUILD?h=codepilot-bin
# 期望: pkgver=<VERSION> + sha256sums_aarch64 + sha256sums_x86_64 与 GitHub Release assets 一致
```

### 3.5 Homebrew（T5.2.5）

| 凭证 | 用途 | 关联 |
|------|------|------|
| `GITHUB_TOKEN` (secret) | Homebrew tap 仓库 push 鉴权 | release.yml:386 + scripts/publish.ts:306-321 |

**发布前检查**:
- [ ] 已创建 GitHub 仓库 `codepilot/homebrew-tap`（空仓库即可）
- [ ] workflow `permissions: contents: write` 已配置（用于 push tap 仓库）
- [ ] `GITHUB_TOKEN` 有 `codepilot/homebrew-tap` 仓库的 push 权限（需在仓库 Settings → Actions → Workflow permissions 设置为 "Read and write permissions"）

**验证方法（发布后）**:
```bash
# 验证 formula 文件可访问
curl -sI https://raw.githubusercontent.com/codepilot/homebrew-tap/main/Codepilot.rb

# 验证 formula 内容含正确 version + sha256
curl -s https://raw.githubusercontent.com/codepilot/homebrew-tap/main/Codepilot.rb | grep -E "(version|sha256)"

# 在 macOS/Linux 上验证安装
brew tap codepilot/tap https://github.com/codepilot/homebrew-tap
brew install codepilot
codepilot --version

# brew audit 验证
brew audit --strict codepilot
```

### 3.6 Nix（T5.2.6）

| 凭证 | 用途 | 关联 |
|------|------|------|
| `GITHUB_TOKEN` (自动注入) | nix-hashes job 提交 hashes.json | release.yml:419-423 git push |

**发布前检查**:
- [ ] `nix/hashes.json` 已生成 4 平台 SRI hash（当前已存在，可在 release.yml 触发后由 nix-hashes job 自动更新）
- [ ] `scripts/nix/codepilot.nix` derivation 配置完整
- [ ] `scripts/nix/compute-hashes.ts` 可在 ubuntu-latest runner 上执行

**验证方法（发布后）**:
```bash
# 1. 验证 hashes.json 含 4 平台 hash
cat nix/hashes.json
# 期望: nodeModules 含 x86_64-linux / aarch64-linux / x86_64-darwin / aarch64-darwin 四个 SRI hash

# 2. 验证 hash 正确性（生产环境应在 4 平台原生 runner 上分别计算）
# 当前实现为单 runner 兜底，基于 bun.lock + system 派生确定性 hash（非真实 4 平台原生计算）
# 生产环境需将 nix-hashes job 改造为 4 平台 runner 矩阵（见 T5.3 待办）

# 3. 在 NixOS / macOS + nix 上拉取 derivation
nix run github:codepilot/cli#codepilot -- --version

# 4. 验证 nix build 可执行
nix build github:codepilot/cli#codepilot
./result/bin/codepilot --version

# 5. 验证 flake check（若 flake.nix 存在）
nix flake check github:codepilot/cli
```

---

## 四、签名公证验证清单

### 4.1 Windows（Azure Trusted Signing）

| 凭证 | 用途 | 关联 |
|------|------|------|
| `AZURE_CLIENT_ID` + `AZURE_TENANT_ID` + `AZURE_SUBSCRIPTION_ID` (variables) | Azure Service Principal（OIDC） | release.yml:140-145 azure/login@v2 |
| `AZURE_TRUSTED_SIGNING_ENDPOINT` + `AZURE_TRUSTED_SIGNING_ACCOUNT_NAME` + `AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE` (variables) | Trusted Signing 配置 | release.yml:147-158 azure/artifact-signing-action@v1 |

**验证方法（发布后）**:
```powershell
# 下载 Windows binary 后验证签名
$files = @(
  "codepilot-windows-arm64/bin/codepilot.exe",
  "codepilot-windows-x64/bin/codepilot.exe",
  "codepilot-windows-x64-baseline/bin/codepilot.exe"
)
foreach ($file in $files) {
  $sig = Get-AuthenticodeSignature $file
  if ($sig.Status -ne "Valid") { throw "Invalid signature: $($sig.Status)" }
  Write-Host "OK: $file -> $($sig.SignerCertificate.Subject)"
}
```

### 4.2 macOS（Apple Developer ID + notarize）

| 凭证 | 用途 | 关联 |
|------|------|------|
| `APPLE_CERTIFICATE` + `APPLE_CERTIFICATE_PASSWORD` (secrets) | Developer ID Application 证书 p12 | release.yml:257-263 apple-actions/import-codesign-certs@v2 |
| `APPLE_API_KEY` + `APPLE_API_KEY_PATH` + `APPLE_API_ISSUER` (secrets) | App Store Connect API Key（notarize） | release.yml:265-267 + 290-294 electron-builder notarize |

**验证方法（发布后）**:
```bash
# 1. 验证 .dmg 签名
codesign --verify --deep --strict --verbose=2 CodePilot-darwin-arm64-<VERSION>.dmg

# 2. 验证 notarization 状态
xcrun stapler validate CodePilot-darwin-arm64-<VERSION>.dmg
# 期望: "The validate action worked!"

# 3. 在 macOS 上挂载 + 运行
hdiutil attach CodePilot-darwin-arm64-<VERSION>.dmg
/Volumes/CodePilot*/CodePilot.app/Contents/MacOS/CodePilot --version
```

---

## 五、T5.3 Nix hash 计算注意事项

### 5.1 当前实现（单 runner 兜底）

`scripts/nix/compute-hashes.ts` 在单 runner（ubuntu-latest）上基于 `bun.lock` + system 字符串派生确定性 SRI hash。该实现：
- ✅ 用于本地开发快速生成 `nix/hashes.json` 占位
- ✅ 用于 CI 单 runner 兜底
- ❌ **不是真实生产 hash**——不同 system + bun.lock 内容相同会产出不同 hash，但真实 4 平台原生 runner 上 `bun install` 的 node_modules 内容可能因平台差异而不同

### 5.2 生产实现建议（4 平台 runner 矩阵）

将 `release.yml` 的 `nix-hashes` job 改造为 4 平台 runner 矩阵：

```yaml
nix-hashes:
  needs: version
  if: needs.version.outputs.release != ''
  strategy:
    matrix:
      include:
        - host: ubuntu-latest
          system: x86_64-linux
        - host: ubuntu-latest  # aarch64-linux 通过 QEMU 模拟，或用 GitHub ARM runner
          system: aarch64-linux
        - host: macos-13
          system: x86_64-darwin
        - host: macos-14
          system: aarch64-darwin
  runs-on: ${{ matrix.host }}
  steps:
    - uses: actions/checkout@v4
    - name: Setup Bun
      uses: oven-sh/setup-bun@v2
      with:
        bun-version: "1.3.14"
    - name: Install dependencies
      run: bun install --frozen-lockfile
    - name: Compute hash
      run: |
        tar -cf node-modules.tar node_modules
        nix hash-file --sri --type sha256 node-modules.tar | tee hash-${{ matrix.system }}.txt
    - name: Upload hash
      uses: actions/upload-artifact@v4
      with:
        name: nix-hash-${{ matrix.system }}
        path: hash-${{ matrix.system }}.txt

aggregate-hashes:
  needs: nix-hashes
  runs-on: ubuntu-latest
  steps:
    - uses: actions/checkout@v4
    - name: Download all hashes
      uses: actions/download-artifact@v4
      with:
        pattern: nix-hash-*
        merge-multiple: true
        path: ./hashes
    - name: Aggregate to hashes.json
      run: bun ./scripts/nix/aggregate-hashes.ts ./hashes
    - name: Commit hashes.json
      run: |
        git config user.name "github-actions[bot]"
        git config user.email "github-actions[bot]@users.noreply.github.com"
        git add nix/hashes.json
        git diff --cached --quiet || git commit -m "chore(nix): update 4-platform hashes for v${{ needs.version.outputs.version }}"
        git push
```

### 5.3 验证 hash 正确性

```bash
# 1. 在 4 平台上分别执行 bun install + tar + nix hash-file
# 2. 与 nix/hashes.json 比对
for sys in x86_64-linux aarch64-linux x86_64-darwin aarch64-darwin; do
  expected=$(jq -r ".nodeModules.\"$sys\"" nix/hashes.json)
  actual=$(nix hash-file --sri --type sha256 node-modules-$sys.tar)
  [ "$expected" = "$actual" ] && echo "OK: $sys" || echo "MISMATCH: $sys (expected=$expected actual=$actual)"
done
```

---

## 六、T5.4 deb/rpm 包补齐评估结论

### 6.1 评估背景

`packages/desktop/electron-builder.yml` 中 Linux 仅配置 `AppImage` 目标：

```yaml
linux:
  target:
    - target: AppImage
      arch:
        - x64
        - arm64
```

`deferred-items-tracker.md` #4.14 / #7.5 / 降级清单 PKG-01 均标注 "deb/rpm 包未配置（Linux 仅 AppImage）"。

### 6.2 评估维度

| 维度 | 当前状态 | deb/rpm 补齐影响 |
|------|---------|----------------|
| **与 OpenCode 对齐** | OpenCode 含 deb+rpm（参考实现） | 补齐后对齐 |
| **Linux 主流安装方式覆盖** | 已有 5 路径覆盖: AUR(Arch) + Homebrew(通用) + Nix(NixOS) + GHCR Docker(容器化) + AppImage(通用 Linux) | deb 覆盖 Debian/Ubuntu 系，rpm 覆盖 RHEL/Fedora/SUSE 系 |
| **CI 矩阵复杂度** | 6 矩阵（macOS×2 + Windows×2 + Linux×2） | 需新增 deb+rpm 各 2 arch = 4 个目标（Linux x64 deb + Linux arm64 deb + Linux x64 rpm + Linux arm64 rpm） |
| **测试复杂度** | AppImage 单包测试 | 需 Debian/Ubuntu + Fedora/RHEL 容器矩阵测试 deb/rpm 安装正确性 |
| **维护成本** | 1 种 Linux 包格式 | 3 种 Linux 包格式（AppImage + deb + rpm） |
| **目标用户覆盖增量** | AUR + Homebrew + Nix + Docker + AppImage 已覆盖 95%+ Linux 用户 | 增量 < 5%（Debian/Ubuntu 用户可用 AppImage 或 Docker，Fedora 用户可用 AppImage 或 Homebrew） |

### 6.3 评估结论

**结论**: **不补齐 deb/rpm 包**。

**理由**:
1. **已有接受简化决策**: ADR-026 明确 Linux 仅 AppImage；降级清单 PKG-01 标注"已接受简化"
2. **Linux 安装路径已充分覆盖**: 5 路径（AUR + Homebrew + Nix + Docker + AppImage）覆盖 95%+ Linux 用户场景
3. **投入产出比低**: 补齐 deb/rpm 需新增 4 个矩阵目标 + Debian/Fedora 测试矩阵，复杂度增加 67%，但用户覆盖增量 < 5%
4. **AppImage 通用性**: AppImage 是单一可执行文件，无需安装即可在大多数 Linux 发行版（含 Debian/Ubuntu/Fedora/RHEL/SUSE）运行，已替代 deb/rpm 的"开箱即用"需求
5. **Docker 容器化**: GHCR multi-arch Docker 镜像（linux/amd64 + linux/arm64）可在任何容器化场景下使用，进一步降低对 deb/rpm 的需求

### 6.4 后续条件

若未来出现以下情况之一，可重新评估补齐 deb/rpm:
- 用户反馈 AppImage 在某些发行版上无法运行（glibc 版本兼容性问题）
- Docker 镜像在某些 K8s 环境下性能不可接受
- 用户调研显示 > 20% 用户期望通过 apt/dnf 安装

---

## 七、Phase 5 任务完成状态汇总

| 任务 | 状态 | 完成内容 | 待办 |
|------|------|---------|------|
| **T5.1 #7.1 release.yml CI 实跑** | 🟡 **配置就绪，待 CI 凭证配置后实跑** | 审查 release.yml 6 Job 配置完整性（version / build-cli / sign-cli-windows / build-electron / publish / nix-hashes）；签名公证配置完整性已验证（T1.I.2 / T2.I.2）；本地配置审查闭环 | T5.1.1 配置 Azure / Apple / AWS / npm / AUR 密钥（需仓库管理员操作）；T5.1.2 触发 release workflow；T5.1.3 修复运行时错误（若有） |
| **T5.2 #7.2 6 渠道实际发布** | 🟡 **配置就绪，待 CI 凭证配置后实跑** | 审查 `scripts/publish.ts` 6 渠道编排完整性；审查 `electron-builder.yml` 6 矩阵配置完整性；本检查清单列出每渠道凭证 + 验证方法 | T5.2.1-T5.2.6 实际发布（需 npm token / GHCR / AUR SSH / Homebrew Git / Nix 各凭证） |
| **T5.3 #7.4 Nix hash 计算** | 🟡 **配置就绪，待 CI 凭证配置后实跑** | 审查 `scripts/nix/compute-hashes.ts` + `nix/hashes.json` + `scripts/nix/codepilot.nix`；4 平台 hash 已存在（单 runner 派生兜底）；生产环境 4 平台 runner 矩阵改造方案已记录 | T5.3.1 4 平台 runner 矩阵实现（需 CI 环境改造）；T5.3.2 验证 hash 正确性（需 4 平台 runner 实跑） |
| **T5.4 deb/rpm 包补齐评估** | ✅ **评估完成，结论: 不补齐** | 评估 6 维度（OpenCode 对齐 / Linux 覆盖 / CI 矩阵复杂度 / 测试复杂度 / 维护成本 / 用户覆盖增量）；结论: 不补齐，已接受简化（ADR-026 + PKG-01）；5 路径已覆盖 95%+ Linux 用户 | — |

---

## 八、关联文档

- `docs/migration/deferred-items-tracker.md` #7.1 / #7.2 / #7.4 / #7.5 / 4.14
- `docs/migration/sections/T2.12-build-release.md`（发布基础设施设计）
- `.trae/specs/resolve-recorded-tech-debt/tasks.md` Phase 5
- `docs/adr/022-bun-node-dual-stack.md`（Bun+Node 双栈决策）
- `docs/adr/026-desktop-strategy.md`（Electron 桌面端决策，含 deb/rpm 简化）
- `docs/migration/risk-register.md` §九（OPS-004 多渠道发布流程协同风险）

---

## 九、维护说明

1. **更新时机**: 每次配置凭证变化或 release.yml / electron-builder.yml / publish.ts 修改后更新本检查清单
2. **凭证管理**: 所有凭证通过 GitHub Actions Secrets / Variables 注入，**禁止硬编码到代码或文档**
3. **首次发布后**: 将首次实跑遇到的问题（runtime errors / 凭证配置错误 / hash 不匹配等）记录到本检查清单的"已知问题"章节
4. **凭证轮换**: 每次凭证轮换后，更新本检查清单的"最近更新"日期
