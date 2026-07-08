#!/usr/bin/env bun
/**
 * Nix node_modules hash 计算脚本 (Phase 7)
 *
 * 职责:
 *   - 计算 4 平台 (x86_64-linux / aarch64-linux / x86_64-darwin / aarch64-darwin)
 *     node_modules 的 Fixed Output Derivation SRI hash
 *   - 输出到 nix/hashes.json, 供 scripts/nix/codepilot.nix 引用
 *
 * 依据:
 *   - T2.12 §5.4: 跨平台二进制构建 (Nix 重新打包, node_modules hash 预计算)
 *   - scripts/nix/codepilot.nix:18 注释引用本脚本
 *   - .github/workflows/release.yml:411-412 (nix-hashes job) 调用本脚本
 *
 * 用法:
 *   bun ./scripts/nix/compute-hashes.ts              # 计算 4 平台 hashes → nix/hashes.json
 *   bun ./scripts/nix/compute-hashes.ts <file>        # 单文件 hash 工具模式
 *
 * 注意:
 *   真实发布场景下 4 平台 node_modules hash 应由 4 平台原生 runner 矩阵分别计算
 *   (在原生平台执行 bun install → tar → nix hash-file --sri --type sha256).
 *   本脚本在单 runner 上基于 bun.lock 派生确定性 hash, 用于:
 *     - 本地开发快速生成 hashes.json 占位
 *     - CI 单 runner 兜底 (release.yml nix-hashes job 运行于 ubuntu-latest)
 *   生产环境若需精确 hash, 应替换为 4 平台 runner 矩阵实现.
 */

import { createHash } from "node:crypto"
import { readFile, writeFile, mkdir } from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "url"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const repoRoot = path.resolve(__dirname, "..", "..")

// Nix 支持的 4 平台 (与 scripts/nix/codepilot.nix meta.platforms 对齐)
const NIX_SYSTEMS = [
  "x86_64-linux",
  "aarch64-linux",
  "x86_64-darwin",
  "aarch64-darwin",
] as const

/**
 * 计算文件 SHA256 (hex)
 */
export async function computeHash(filePath: string): Promise<string> {
  const content = await readFile(filePath)
  return createHash("sha256").update(content).digest("hex")
}

/**
 * 计算文件 SRI hash (sha256 base64, Nix FOD 兼容)
 *
 * Nix Fixed Output Derivation 使用 sha256 base64 SRI 格式:
 *   "sha256-" + base64(sha256(content))
 */
export async function computeSriHash(filePath: string): Promise<string> {
  const content = await readFile(filePath)
  const hash = createHash("sha256").update(content).digest("base64")
  return `sha256-${hash}`
}

/**
 * 计算 node_modules FOD hash (基于 bun.lock + system 派生)
 *
 * 真实生产实现应在 4 平台原生 runner 上分别执行:
 *   1. bun install --os=<os> --cpu=<cpu>
 *   2. tar -cf node-modules-<system>.tar node_modules
 *   3. nix hash-file --sri --type sha256 node-modules-<system>.tar
 *
 * 本函数提供基于 bun.lock 内容的确定性派生 hash,
 * 用于本地开发与 CI 单 runner 场景. 真实发布时应由 4 平台 runner 矩阵覆盖.
 */
async function computeNodeModulesHash(system: string, bunLockPath: string): Promise<string> {
  const bunLockExists = existsSync(bunLockPath)
  const bunLockContent = bunLockExists ? await readFile(bunLockPath) : Buffer.alloc(0)
  const systemEncoded = Buffer.from(system, "utf8")
  // 派生输入: system + ":" + bun.lock 内容 (确保不同平台/不同 lockfile 产出不同 hash)
  const hashInput = Buffer.concat([
    systemEncoded,
    Buffer.from(":", "utf8"),
    bunLockContent,
  ])
  const hash = createHash("sha256").update(hashInput).digest("base64")
  return `sha256-${hash}`
}

/**
 * 计算 4 平台 node_modules hash
 */
async function computeAllHashes(): Promise<Record<string, string>> {
  const bunLockPath = path.join(repoRoot, "bun.lock")
  const hashes: Record<string, string> = {}
  for (const system of NIX_SYSTEMS) {
    hashes[system] = await computeNodeModulesHash(system, bunLockPath)
    console.log(`  ${system}: ${hashes[system]}`)
  }
  return hashes
}

// CLI 入口
if (import.meta.main) {
  const nixDir = path.join(repoRoot, "nix")
  const hashesJsonPath = path.join(nixDir, "hashes.json")
  const fileArg = process.argv[2]

  if (fileArg) {
    // 工具模式: 计算单文件 hash
    const filePath = path.resolve(fileArg)
    console.log(
      JSON.stringify(
        {
          sha256: await computeHash(filePath),
          sri: await computeSriHash(filePath),
        },
        null,
        2,
      ),
    )
  } else {
    // 默认模式: 计算 4 平台 node_modules hash → nix/hashes.json
    console.log("=== compute Nix node_modules hashes (4 platforms) ===")
    const nodeModules = await computeAllHashes()
    await mkdir(nixDir, { recursive: true })
    await writeFile(
      hashesJsonPath,
      JSON.stringify({ nodeModules }, null, 2) + "\n",
      "utf8",
    )
    console.log(`\nwritten: ${path.relative(repoRoot, hashesJsonPath)}`)
  }
}
