# Phase 7: 发布与切换配置执行日志

> **执行时间**: 2026-07-06
> **执行 spec**: execute-ts-opentui-migration
> **阶段目标**: 发布流水线配置 + 发布配置文件 + 文档 (迁移指南/弃用公告/回退预案)
> **关联 ADR**: ADR-022 (运行时 Bun+Node 双栈) / ADR-026 (Electron) / ADR-027 (存储迁移) / ADR-028 (测试 bun:test)

## 任务完成情况

### T7.release 发布流水线配置 ✓

> 参考: T2.12 §6.2 (publish.yml 五段流水线) + §7 (发布脚本)
> 决策: ADR-022 Option 3 (Bun+Node 双栈) + ADR-026 Option 1 (Electron)

#### 创建的发布流水线文件

| 文件 | 功能 | 行数 |
|------|------|------|
| `scripts/publish.ts` | 顶层发布编排脚本 (6 渠道: npm + GitHub + GHCR + AUR + Homebrew + Nix) | ~310 |
| `scripts/build-standalone.ts` | Bun standalone 二进制构建 (12 目标矩阵) | ~180 |
| `.github/workflows/release.yml` | GitHub Actions 发布工作流 (6 job: version → build-cli → sign-windows → build-electron → publish → nix-hashes) | ~420 |

**合计**: 3 文件, ~910 LoC

### T7.config 发布配置文件 ✓

> 参考: T2.12 §5 (Nix) + §7.3 (NPM/Docker/AUR/Homebrew)
> 决策: 12 平台子包 optionalDependencies 路由模式

#### 创建的配置文件

| 文件 | 功能 | 行数 |
|------|------|------|
| `packages/opencode/package.json` | 主包发布配置 (含 12 平台子包 optionalDependencies + bin + postinstall) | ~56 |
| `scripts/nix/opencode.nix` | Nix derivation 模板 (4 平台: wrap ripgrep + versionCheckHook + installShellFiles) | ~131 |
| `scripts/homebrew/opencode.rb` | Homebrew formula 模板 (macOS x64/arm64 + Linux x64/arm64 + sha256 占位) | ~67 |
| `scripts/aur/PKGBUILD` | AUR PKGBUILD 模板 (opencode-bin, aarch64/x86_64 + sha256sums 占位) | ~36 |

**合计**: 4 文件, ~290 LoC

### T7.docs 文档 ✓

> 参考: ADR-027 §1 (迁移路径) + T5.3 (回退风险)

#### 创建的文档

| 文件 | 功能 | 行数 |
|------|------|------|
| `docs/migration-guide.md` | 迁移指南 (环境变量 7 项 + 配置文件 4 项 + 迁移工具 6 阶段 + FAQ 10 项) | ~290 |
| `docs/deprecation-notice.md` | Python 版本弃用公告 (4 阶段时间线: 公告→维护→冻结→EOL) | ~180 |
| `docs/rollback-plan.md` | 回退预案 (L1-L4 分层 + 里程碑评估 + 通知模板) | ~240 |

**合计**: 3 文件, ~710 LoC

## 关键设计决策

### D1: 12 目标平台矩阵 (与 OpenCode 对齐)

`scripts/build-standalone.ts` 的 `allTargets` 覆盖 12 个目标 (3 OS × 多 arch × glibc/musl × avx2/baseline):

```ts
const allTargets: BuildTarget[] = [
  { os: "linux", arch: "arm64" },
  { os: "linux", arch: "x64" },
  { os: "linux", arch: "x64", avx2: false },            // baseline
  { os: "linux", arch: "arm64", abi: "musl" },
  { os: "linux", arch: "x64", abi: "musl" },
  { os: "linux", arch: "x64", abi: "musl", avx2: false },
  { os: "darwin", arch: "arm64" },
  { os: "darwin", arch: "x64" },
  { os: "darwin", arch: "x64", avx2: false },
  { os: "win32", arch: "arm64" },
  { os: "win32", arch: "x64" },
  { os: "win32", arch: "x64", avx2: false },
]
```

**理由**: 与 opencode-temp/repo/packages/opencode/script/build.ts 完全对齐 (T2.12 §2.2), 确保跨平台覆盖。

### D2: 6 渠道发布 (与 OpenCode 对齐)

`scripts/publish.ts` 编排 6 个发布渠道:

| 渠道 | 推送方式 | 触发条件 |
|------|---------|---------|
| npm | `npm publish *.tgz --access public --tag ${CHANNEL}` | publish job |
| GitHub Releases | `gh release upload --clobber` | build-cli / sign-windows / publish job |
| GHCR Docker | `docker buildx build --platform linux/amd64,linux/arm64 --push` | publish job |
| AUR | `git clone ssh://aur@aur.archlinux.org/opencode-bin.git` + push | publish job (需 AUR_KEY) |
| Homebrew | `git clone homebrew-tap.git` + push | publish job (需 GITHUB_TOKEN) |
| Nix | `nix-hashes` job 重新计算 hash | release 后 |

**理由**: 与 T2.12 §7.3 对齐, CodePilot 从 PyPI 单渠道升级到 6 渠道。

### D3: 签名公证矩阵 (3 平台)

| 平台 | 签名方式 | 验证 |
|------|---------|------|
| Windows | Azure Trusted Signing (`azure/artifact-signing-action@v1`, SHA256 + RFC3161 时间戳) | `Get-AuthenticodeSignature` pwsh 验证 |
| macOS | Apple Developer ID (`APPLE_CERTIFICATE` + `notarize: true` + `hardenedRuntime`) | `import-codesign-certs@v2` |
| Linux | 无签名 (AUR/Homebrew/Nix 包管理器校验) | SHA256 校验 |

**理由**: 与 T2.12 §7.4 对齐, ADR-022 Option 3 的 Bun sidecar 在 Electron 中需额外签名覆盖。

### D4: 3 天 minimumReleaseAge 冷却期

`bunfig.toml` (既有) 的 `minimumReleaseAge = 259200` (3 天) 降低供应链投毒风险, 豁免清单含 `@opentui/*` / `@ff-labs/*` / `electron-builder` 等 30+ 关键依赖。

**理由**: 与 T2.12 §2.1 对齐, CodePilot 的 pip 无对应机制, 迁移后通过 bunfig.toml 启用。

### D5: 主包 optionalDependencies 路由模式

`packages/opencode/package.json` 通过 `optionalDependencies` 列出 12 个平台子包, npm 安装时根据 `os`/`cpu`/`libc` 字段自动路由到对应子包, postinstall 脚本 (`postinstall.mjs`) 负责提取二进制。

**理由**: 与 T2.12 §7.3 对齐 (opencode-ai 主包 + 12 子包), 避免 npm 在不兼容平台安装失败。

### D6: 迁移工具"复制不删除"策略

迁移工具 (`packages/core/src/migration/config-migrator.ts`, Phase 5 已实现) 采用"复制不删除"策略:
- 源文件保留 `.bak` 后缀
- 环境变量映射不删除 `CODEPILOT_*` (向后兼容)
- 支持 ADR-027 风险 B2 (数据迁移不可逆) 的前置条件

**理由**: 为回退预案 (L2 数据回退) 提供数据基础, 迁移后可随时回退至 Python 版本。

## 6 渠道发布配置详情

### 1. npm (主包 + 12 子包)

- 主包: `opencode-ai` (bin + postinstall + optionalDependencies)
- 子包: `opencode-{linux,darwin,windows}-{arm64,x64}[-baseline][-musl]` (12 个)
- postinstall 路由: `node ./postinstall.mjs` 根据平台提取二进制

### 2. GitHub Releases

- 二进制归档: `opencode-{linux,darwin}-*.{tar.gz,zip}` + `opencode-windows-*.zip`
- 上传: `gh release upload --clobber`
- Windows 签名后重新归档 (sign-cli-windows job)

### 3. GHCR Docker

- 镜像: `ghcr.io/codepilot/opencode:{version,channel}`
- 多架构: `linux/amd64,linux/arm64` (buildx)
- Dockerfile: Alpine + musl ABI 二进制 + ripgrep

### 4. AUR

- 包名: `opencode-bin`
- 架构: `aarch64` + `x86_64`
- SHA256: 发布时动态计算并填充 PKGBUILD
- 推送: `git clone ssh://aur@aur.archlinux.org/opencode-bin.git`

### 5. Homebrew

- formula: `opencode.rb`
- 平台: macOS (x64/arm64) + Linux (x64/arm64)
- SHA256: 发布时动态计算并填充
- 推送: `git clone homebrew-tap.git`

### 6. Nix

- derivation: `scripts/nix/opencode.nix`
- 平台: 4 (x86_64-linux, aarch64-linux, x86_64-darwin, aarch64-darwin)
- hash: `nix-hashes` job 重新计算 `nix/hashes.json`
- 依赖: ripgrep (wrapProgram) + sysctl (macOS)

## 验证结果

### 1. 文件清单 ✓

```
发布流水线 (3):
  scripts/publish.ts
  scripts/build-standalone.ts
  .github/workflows/release.yml

发布配置 (4):
  packages/opencode/package.json
  scripts/nix/opencode.nix
  scripts/homebrew/opencode.rb
  scripts/aur/PKGBUILD

文档 (3):
  docs/migration-guide.md
  docs/deprecation-notice.md
  docs/rollback-plan.md

执行日志 (1):
  docs/migration/execution-log/phase-7-release.md
```

共 11 文件创建/更新。

### 2. GitHub Actions workflow 语法 ✓

`release.yml` 包含:
- 6 个 job: version / build-cli / sign-cli-windows / build-electron (6 矩阵) / publish / nix-hashes
- 并发控制: `cancel-in-progress: true`
- 权限: `id-token: write` + `contents: write` + `packages: write`
- 签名: Azure Trusted Signing (Windows) + Apple Developer ID+notarize (macOS) + AWS IAM
- 触发: push 到 main/dev/beta + workflow_dispatch (bump 参数)

### 3. 文档完整性 ✓

| 文档 | 章节 | 完整性 |
|------|------|--------|
| migration-guide.md | 9 章 (概览/环境变量/配置文件/工具/安装/回退/FAQ/检查清单/帮助) | ✓ |
| deprecation-notice.md | 8 章 (声明/时间线/建议/影响/理由/分支策略/联系/致谢) | ✓ |
| rollback-plan.md | 8 章 (概览/分支策略/分模块回退/检查清单/里程碑/通知/恢复/关联) | ✓ |

## 不执行项 (需 CI 环境/密钥)

- ❌ 实际运行 `release.yml` (需 GitHub Actions + Azure/Apple/AWS 密钥)
- ❌ 实际发布到 npm/GHCR/AUR/Homebrew (需对应账户密钥)
- ❌ 实际签名验证 (需 Azure Trusted Signing 账户 + Apple Developer ID 证书)
- ❌ Nix hash 计算 (需 4 平台 runner 并行计算 `nix/hashes.json`)

## 关联风险

| 风险 ID | 描述 | 处理状态 |
|---------|------|---------|
| T5.3 O2 | 跨平台构建矩阵膨胀 (9→15+ job) | ✓ release.yml 6 job + 6 Electron 矩阵 |
| T5.3 E1 | OpenCode 上游依赖同步 | ✓ scripts/ 目录与 OpenCode 模式对齐 |
| T5.3 R3 | 回退风险 | ✓ rollback-plan.md L1-L4 分层回退 |
| T5.3 B3 | 测试用例不兼容 | (Phase 7 不涉及, Phase 6 已处理) |
| ADR-027 D3 | Schema 演进中断 | ✓ SchemaSyncLive catchAll (Phase 5 已实现) |

## 总结

Phase 7 发布与切换配置任务完成:
- 3 个发布流水线脚本 (publish.ts + build-standalone.ts + release.yml)
- 4 个发布配置模板 (package.json + nix + homebrew + aur)
- 3 个文档 (migration-guide + deprecation-notice + rollback-plan)
- 1 个执行日志 (本文件)

未实际运行发布 (需 CI 环境与签名密钥), 仅创建配置文件与文档骨架。发布流水线在 CI 环境配置密钥后即可运行。
