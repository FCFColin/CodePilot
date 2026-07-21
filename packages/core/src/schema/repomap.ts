// repomap 模块 Schema 定义 (T3.5 #86)
// 对应 repomap/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 供 repomap_cache 表持久化 + IPC 传输使用
import { Schema } from 'effect';

/** 符号种类 (对应 repomap/types.ts Symbol.kind)。 */
export const SymbolKind = Schema.Literal('class', 'def');
export type SymbolKind = Schema.Schema.Type<typeof SymbolKind>;

/** 提取到的符号信息 (对应 repomap/types.ts Symbol)。 */
export class RepoSymbol extends Schema.Class<RepoSymbol>('RepoSymbol')({
  name: Schema.String,
  kind: SymbolKind,
  line: Schema.Int.pipe(Schema.positive()),
  signature: Schema.String,
}) {}

/** RepoMap 单文件条目 (对应 repomap/types.ts RepoMapEntry)。 */
export class RepoMapEntry extends Schema.Class<RepoMapEntry>('RepoMapEntry')({
  path: Schema.String,
  symbols: Schema.Array(RepoSymbol),
}) {}

/** RepoMap 服务配置 (对应 repomap/types.ts RepoMapServiceConfig)。 */
export class RepoMapServiceConfig extends Schema.Class<RepoMapServiceConfig>(
  'RepoMapServiceConfig',
)({
  workspace_root: Schema.String,
  max_tokens: Schema.Int.pipe(Schema.positive()),
  db_url: Schema.String,
}) {}
