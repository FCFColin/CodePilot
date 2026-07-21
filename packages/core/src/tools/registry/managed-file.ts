/**
 * Managed Tool Output File (Task 15: bridge-benchmark-gaps-v1)
 *
 * 设计目的：
 * - 当工具输出超过阈值（默认 100KB），写入临时文件，返回 `managed://<id>` 引用，
 *   避免 LLM context 爆炸。
 * - LLM 仅看到 `managed://<id>` URI（不含文件系统路径，避免泄露信息）。
 * - 实际文件路径由 ManagedFiles Service 内部维护（in-memory Map<id, ref>）。
 *
 * 集成点（在 Task 17 测试时验证，Task 16 迁移工具时接入）：
 * - Tool.settle 执行 execute 后，得到 output
 * - 若 output 是 string 且 ManagedFiles.shouldManage(output)，调用 write(output) 得到 ManagedFileRef
 * - toModelOutput 收到 ManagedFileRef，转成 `managed://<id>` 引用给 LLM
 *
 * globally unique names flat 目录（SubTask 15.1）：
 * - 所有 Managed File 放在 baseDir 下的 flat 目录（不分子目录）
 * - 文件名：`<nameHint>-<uuid>.txt`（nameHint 可选，无则纯 `<uuid>.txt`）
 * - id 用 crypto.randomUUID()（避免引入 nanoid 等依赖）
 * - LLM 看到的引用：`managed://<id>`（仅含 id，不含路径）
 *
 * AGENTS.md 约束：
 * - 所有 errors 用 Schema.TaggedError ✓（ManagedFileError）
 * - 所有 services 用 Context.Tag("Name")<Self, Interface>() ✓
 * - Live 实现用 Layer.effect ✓
 * - 所有 paths 必须经过 sandbox.validatePath —— 见下方 TODO 注释
 *
 * TODO(sandbox): AGENTS.md 约束"所有 paths 必须经过 sandbox.validatePath"。
 *   ManagedFiles 内部生成文件路径（baseDir + 自生成 uuid 文件名），不接受用户输入路径，
 *   属于 service-internal 路径，不是用户输入。SandboxService 旨在校验用户输入的路径是否在
 *   workspace 内；managed files 的 baseDir 是 service 配置（如 os.tmpdir()/codepilot-managed），
 *   按设计在 workspace 之外。集成点应在 Tool.settle 层（用户工具输入经 sandbox 校验），
 *   ManagedFiles 本身只写自生成路径，故暂不引入 SandboxService 依赖。
 *   如需在 Layer 装配时校验 baseDir，可在 Task 17 集成时添加。
 *
 * P5-7 Decision (2026-07): Evaluated during codebase-deep-slim-v1 P5-7. NOT implementing
 *   sandbox.validatePath here — would break service (paths are intentionally outside workspace),
 *   require SandboxService dependency injection (signature change), and is semantically wrong
 *   (these are service-internal paths, not user input). Sandbox validation belongs at the
 *   Tool.settle layer where user tool input is validated. Kept as TODO for future audit.
 *
 * 位置：原 `core/src/tool/managed-file.ts`，core-internal-cleanup-v1 D6-A 合并至
 * `core/src/tools/registry/`，与 tools/ 子目录统一。
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { Context, Effect, Layer, Ref, Schema } from 'effect';

// ============================================================================
// ManagedFileRef — LLM 可读的 Managed File 引用
// ============================================================================

/**
 * Managed File 引用（Service 内部 + 调用方使用，不直接暴露给 LLM）。
 *
 * LLM 仅看到 `managed://<id>` URI（通过 toManagedUri(ref) 转换）。
 * `path` 字段供 Service 内部 read/delete 使用，不应进入 LLM context。
 */
export interface ManagedFileRef {
  /** 固定为 "managed"（标识 scheme）。 */
  readonly scheme: 'managed';
  /** globally unique id（crypto.randomUUID()）。 */
  readonly id: string;
  /** 实际文件路径（内部使用，不暴露给 LLM）。 */
  readonly path: string;
  /** 文件大小（bytes）。 */
  readonly size: number;
  /** 创建时间（unix timestamp ms）。 */
  readonly createdAt: number;
}

// ============================================================================
// ManagedFileError — Schema.TaggedError
// ============================================================================

/**
 * ManagedFiles Service 错误。
 *
 * 覆盖场景：baseDir 创建失败、文件写入/读取/删除失败、id 未找到。
 */
export class ManagedFileError extends Schema.TaggedError<ManagedFileError>()('ManagedFileError', {
  message: Schema.String,
  path: Schema.optional(Schema.String),
}) {}

// ============================================================================
// ManagedFilesConfig
// ============================================================================

/**
 * ManagedFiles Service 配置。
 */
export interface ManagedFilesConfig {
  /** Managed File 根目录（flat，不分子目录）。 */
  readonly baseDir: string;
  /** 触发 Managed File 写入的字节阈值（超过则写入）。 */
  readonly threshold: number;
}

/** 默认 baseDir：`<os.tmpdir()>/codepilot-managed`。 */
export const DEFAULT_BASE_DIR: string = path.join(os.tmpdir(), 'codepilot-managed');

/** 默认阈值：100KB（100 * 1024 bytes）。 */
export const DEFAULT_THRESHOLD: number = 100 * 1024;

// ============================================================================
// ManagedFiles Service — Context.Tag
// ============================================================================

/**
 * Managed Tool Output File Service。
 *
 * 提供 flat 目录下的 globally-unique-names 文件管理：
 * - write: 写入 content 到 `<baseDir>/<nameHint>-<uuid>.txt`，返回 ManagedFileRef
 * - read: 按 id 读取文件内容
 * - delete: 按 id 删除文件
 * - list: 列出所有 ManagedFileRef
 * - shouldManage: 判断 content 是否超过阈值（决定是否写入 Managed File）
 *
 * 元数据映射（id → ManagedFileRef）维护在 Ref<Map> 中，避免每次扫描目录。
 * 注意：元数据是 in-memory，进程重启后丢失（managed files 本身是临时文件，可接受）。
 */
export class ManagedFiles extends Context.Tag('ManagedFiles')<
  ManagedFiles,
  {
    /** 写入 content 到 Managed File，返回引用。 */
    readonly write: (
      content: string,
      opts?: { readonly nameHint?: string },
    ) => Effect.Effect<ManagedFileRef, ManagedFileError>;

    /** 按 id 读取 Managed File 内容。 */
    readonly read: (id: string) => Effect.Effect<string, ManagedFileError>;

    /** 按 id 删除 Managed File。 */
    readonly delete: (id: string) => Effect.Effect<void, ManagedFileError>;

    /** 列出所有 Managed File 引用。 */
    readonly list: () => Effect.Effect<readonly ManagedFileRef[], ManagedFileError>;

    /** 判断 content 字节大小是否超过阈值（true → 应写入 Managed File）。 */
    readonly shouldManage: (content: string) => boolean;
  }
>() {}

// ============================================================================
// makeManagedFilesLive — 工厂函数
// ============================================================================

/**
 * 构造 ManagedFiles Live Layer。
 *
 * 内部状态：Ref<Map<id, ManagedFileRef>>（in-memory 元数据映射）。
 * 副作用：Layer 装配时确保 baseDir 存在（mkdir recursive）。
 *
 * @param config - baseDir + threshold
 */
export const makeManagedFilesLive = (
  config: ManagedFilesConfig,
): Layer.Layer<ManagedFiles, ManagedFileError, never> =>
  Layer.effect(
    ManagedFiles,
    Effect.gen(function* () {
      // in-memory 元数据映射：id → ManagedFileRef（避免每次扫描目录）
      const metadataRef = yield* Ref.make<Map<string, ManagedFileRef>>(new Map());

      // 确保 baseDir 存在（幂等：recursive 不报错已存在）
      yield* Effect.tryPromise({
        try: () => fs.mkdir(config.baseDir, { recursive: true }),
        catch: (err) =>
          new ManagedFileError({
            message: `Failed to create baseDir: ${String(err)}`,
            path: config.baseDir,
          }),
      });

      /**
       * 构造 flat 目录下的文件名：`<safe-nameHint>-<uuid>.txt` 或 `<uuid>.txt`。
       *
       * nameHint 清洗规则：
       * - 仅保留 [A-Za-z0-9_-]，其余替换为 _
       * - 截断至 32 字符（避免过长文件名）
       * - 空字符串视为无 nameHint
       */
      const buildFilename = (nameHint: string | undefined, id: string): string => {
        if (!nameHint) return `${id}.txt`;
        const safe = nameHint.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32);
        return safe ? `${safe}-${id}.txt` : `${id}.txt`;
      };

      return ManagedFiles.of({
        write: (content, opts) =>
          Effect.gen(function* () {
            const id = randomUUID();
            const filename = buildFilename(opts?.nameHint, id);
            const filePath = path.join(config.baseDir, filename);
            const size = Buffer.byteLength(content, 'utf8');
            const createdAt = Date.now();

            yield* Effect.tryPromise({
              try: () => fs.writeFile(filePath, content, 'utf8'),
              catch: (err) =>
                new ManagedFileError({
                  message: `Failed to write managed file: ${String(err)}`,
                  path: filePath,
                }),
            });

            const ref: ManagedFileRef = {
              scheme: 'managed',
              id,
              path: filePath,
              size,
              createdAt,
            };
            // 更新 in-memory 元数据
            yield* Ref.update(metadataRef, (m) => {
              const next = new Map(m);
              next.set(id, ref);
              return next;
            });
            return ref;
          }),

        read: (id) =>
          Effect.gen(function* () {
            const metadata = yield* Ref.get(metadataRef);
            const ref = metadata.get(id);
            if (!ref) {
              return yield* Effect.fail(
                new ManagedFileError({
                  message: `Managed file not found: ${id}`,
                }),
              );
            }
            // 元数据命中后，文件可能被外部删除；read 失败则返回错误
            return yield* Effect.tryPromise({
              try: () => fs.readFile(ref.path, 'utf8'),
              catch: (err) =>
                new ManagedFileError({
                  message: `Failed to read managed file: ${String(err)}`,
                  path: ref.path,
                }),
            });
          }),

        delete: (id) =>
          Effect.gen(function* () {
            const metadata = yield* Ref.get(metadataRef);
            const ref = metadata.get(id);
            if (!ref) {
              return yield* Effect.fail(
                new ManagedFileError({
                  message: `Managed file not found: ${id}`,
                }),
              );
            }
            yield* Effect.tryPromise({
              try: () => fs.unlink(ref.path),
              catch: (err) =>
                new ManagedFileError({
                  message: `Failed to delete managed file: ${String(err)}`,
                  path: ref.path,
                }),
            });
            // unlink 成功后才从元数据移除（失败时保留，便于重试/排查）
            yield* Ref.update(metadataRef, (m) => {
              const next = new Map(m);
              next.delete(id);
              return next;
            });
          }),

        list: () =>
          Effect.gen(function* () {
            const metadata = yield* Ref.get(metadataRef);
            return Array.from(metadata.values());
          }),

        shouldManage: (content) => Buffer.byteLength(content, 'utf8') > config.threshold,
      });
    }),
  );

// ============================================================================
// ManagedFilesLive — 默认配置 Layer
// ============================================================================

/**
 * 默认 ManagedFiles Live Layer。
 *
 * 使用 DEFAULT_BASE_DIR（os.tmpdir()/codepilot-managed）和 DEFAULT_THRESHOLD（100KB）。
 */
export const ManagedFilesLive: Layer.Layer<ManagedFiles, ManagedFileError, never> =
  makeManagedFilesLive({
    baseDir: DEFAULT_BASE_DIR,
    threshold: DEFAULT_THRESHOLD,
  });

// ============================================================================
// managed:// URI 工具函数
// ============================================================================

/**
 * 将 ManagedFileRef 转为 LLM 可读的 `managed://<id>` URI。
 *
 * 不暴露文件系统路径，仅含 globally-unique id。
 * 集成点：Tool.settle 中 toModelOutput 收到 ManagedFileRef 时调用此函数。
 */
export function toManagedUri(ref: ManagedFileRef): string {
  return `managed://${ref.id}`;
}

/**
 * 从 `managed://<id>` URI 提取 id。
 *
 * @returns id（合法时）或 null（格式不匹配）
 */
export function parseManagedUri(uri: string): string | null {
  // crypto.randomUUID() 格式：8-4-4-4-12 hex
  const m =
    /^managed:\/\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/.exec(
      uri,
    );
  return m ? m[1] : null;
}
