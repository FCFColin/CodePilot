// project-instructions.ts - 项目级指令文件加载器
// 迁移自 legacy/python/codepilot/context/project_instructions.py
//
// 设计:
// - 基于 Effect + node:fs 实现异步文件加载
// - 从 3 个位置按优先级加载 CODEPILOT.md:
//   1. ~/.codepilot/CODEPILOT.md (全局用户指令)
//   2. 项目根目录 CODEPILOT.md
//   3. .codepilot/CODEPILOT.md (项目级覆盖)
// - 内容追加到系统提示尾部
//
// Python 等价:
//   def load_project_instructions(workspace_root: str) -> str
//   def get_loaded_instruction_files(workspace_root: str) -> list[str]

import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { Context, Effect, Layer, Schema } from "effect"

// ---------------------------------------------------------------------------
// 错误类型
// ---------------------------------------------------------------------------

export class InstructionError extends Schema.TaggedError<InstructionError>()("InstructionError", {
  message: Schema.String,
}) {}

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 指令文件名 (与 Python 一致: CODEPILOT.md) */
export const INSTRUCTION_FILENAME = "CODEPILOT.md"

/** 全局指令目录 (~/.codepilot/) */
export const GLOBAL_INSTRUCTION_DIR = ".codepilot"

/** 项目级覆盖指令目录 (.codepilot/) */
export const PROJECT_OVERRIDE_DIR = ".codepilot"

// ---------------------------------------------------------------------------
// 指令文件路径配置
// ---------------------------------------------------------------------------

export interface InstructionPath {
  /** 文件绝对路径 */
  readonly path: string
  /** 区块标题 (出现在合并结果中) */
  readonly sectionTitle: string
}

/**
 * 计算 3 个指令文件路径 (与 Python load_project_instructions 顺序一致)
 *
 * 1. ~/.codepilot/CODEPILOT.md (全局用户指令)
 * 2. {workspace_root}/CODEPILOT.md (项目根目录)
 * 3. {workspace_root}/.codepilot/CODEPILOT.md (项目级覆盖)
 */
export function getInstructionPaths(workspaceRoot: string): ReadonlyArray<InstructionPath> {
  return [
    {
      path: join(homedir(), GLOBAL_INSTRUCTION_DIR, INSTRUCTION_FILENAME),
      sectionTitle: "[Global Instructions]",
    },
    {
      path: join(workspaceRoot, INSTRUCTION_FILENAME),
      sectionTitle: "[Project Instructions]",
    },
    {
      path: join(workspaceRoot, PROJECT_OVERRIDE_DIR, INSTRUCTION_FILENAME),
      sectionTitle: "[Project Override Instructions]",
    },
  ]
}

// ---------------------------------------------------------------------------
// 文件读取 Effect (单文件)
// ---------------------------------------------------------------------------

/**
 * 读取单个指令文件, 文件不存在时返回 undefined (不抛错)
 * 对应 Python: Path.is_file() + read_text(encoding="utf-8").strip()
 */
export function readInstructionFile(filePath: string): Effect.Effect<string | undefined, never> {
  return Effect.promise(() =>
    readFile(filePath, "utf-8")
      .then((content) => content.trim() || undefined)
      .catch(() => undefined),
  )
}

// ---------------------------------------------------------------------------
// 核心函数: loadProjectInstructions (对应 Python load_project_instructions)
// ---------------------------------------------------------------------------

/**
 * 加载所有 CODEPILOT.md 文件内容, 按优先级合并。
 *
 * 对应 Python: load_project_instructions(workspace_root: str) -> str
 *
 * - 空内容文件被跳过 (Python: if content:)
 * - 每个非空文件以 [sectionTitle] 标题包围
 * - 合并结果以 "\n\n" 连接 (Python: "\n\n".join(parts))
 */
export function loadProjectInstructions(
  workspaceRoot: string,
): Effect.Effect<string, never> {
  return Effect.gen(function* () {
    const paths = getInstructionPaths(workspaceRoot)
    const parts: string[] = []

    for (const { path, sectionTitle } of paths) {
      const content = yield* readInstructionFile(path)
      if (content) {
        parts.push(`${sectionTitle}\n${content}`)
      }
    }

    return parts.join("\n\n")
  })
}

// ---------------------------------------------------------------------------
// 核心函数: getLoadedInstructionFiles (对应 Python get_loaded_instruction_files)
// ---------------------------------------------------------------------------

/**
 * 返回已找到的指令文件路径列表 (按优先级顺序)。
 *
 * 对应 Python: get_loaded_instruction_files(workspace_root: str) -> list[str]
 */
export function getLoadedInstructionFiles(
  workspaceRoot: string,
): Effect.Effect<ReadonlyArray<string>, never> {
  return Effect.gen(function* () {
    const paths = getInstructionPaths(workspaceRoot)
    const found: string[] = []
    for (const { path } of paths) {
      const content = yield* readInstructionFile(path)
      // Python: path.is_file() (只检查存在, 不检查内容)
      // 但 Python 的 is_file 在文件存在但无读取权限时返回 False
      // 这里用能读到内容 (即使是空字符串 trim 后也是空) 作为存在判断更严格
      // 但为了与 Python 行为一致 (is_file 只检查存在), 这里检查 content !== undefined
      if (content !== undefined) {
        found.push(path)
      }
    }
    return found
  })
}

// ---------------------------------------------------------------------------
// InstructionService Effect Service (可选, 用于 Layer 装配)
// ---------------------------------------------------------------------------

export class InstructionService extends Context.Tag("InstructionService")<
  InstructionService,
  {
    /** 加载并合并所有指令文件 (loadProjectInstructions 的 Service 版本) */
    readonly load: (workspaceRoot: string) => Effect.Effect<string, never>
    /** 返回已找到的指令文件路径列表 (getLoadedInstructionFiles 的 Service 版本) */
    readonly listFiles: (workspaceRoot: string) => Effect.Effect<ReadonlyArray<string>, never>
  }
>() {}

/**
 * InstructionLive - 默认实现 (使用 node:fs)
 */
export const InstructionLive = Layer.succeed(
  InstructionService,
  InstructionService.of({
    load: (workspaceRoot: string) => loadProjectInstructions(workspaceRoot),
    listFiles: (workspaceRoot: string) => getLoadedInstructionFiles(workspaceRoot),
  }),
)

/**
 * 创建测试用 InstructionLive (注入 mock 文件读取函数)
 */
export function makeInstructionLayer(opts: {
  readonly readFileMock?: (path: string) => Effect.Effect<string | undefined, never>
} = {}): Layer.Layer<InstructionService, never, never> {
  const readFileFn = opts.readFileMock ?? readInstructionFile
  return Layer.succeed(
    InstructionService,
    InstructionService.of({
      load: (workspaceRoot: string) =>
        Effect.gen(function* () {
          const paths = getInstructionPaths(workspaceRoot)
          const parts: string[] = []
          for (const { path, sectionTitle } of paths) {
            const content = yield* readFileFn(path)
            if (content) {
              parts.push(`${sectionTitle}\n${content}`)
            }
          }
          return parts.join("\n\n")
        }),
      listFiles: (workspaceRoot: string) =>
        Effect.gen(function* () {
          const paths = getInstructionPaths(workspaceRoot)
          const found: string[] = []
          for (const { path } of paths) {
            const content = yield* readFileFn(path)
            if (content !== undefined) {
              found.push(path)
            }
          }
          return found
        }),
    }),
  )
}
