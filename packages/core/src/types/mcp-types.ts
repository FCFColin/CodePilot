/**
 * MCP 共享类型（纯类型文件）。
 *
 * 目的：打破 `tool-framework ↔ mcp-client` 循环依赖。
 * 依赖方向约束（AGENTS.md "Dependency Direction"）：`mcp → tool` 是允许方向，
 * `tool → mcp` 不允许。`tool-framework/types.ts` 此前通过 `import type { McpClientService }`
 * 从 `../mcp-client`（barrel）导入，触发 `tool-framework → mcp-client → tool-framework` 循环。
 *
 * 本文件持有 `McpClientInterface`（服务形状）与 `McpClientService` 类型别名，
 * 供 `tool-framework` 在 `ToolRequirements` 联合类型中引用，无需导入 mcp-client。
 *
 * 运行时 `McpClientService` Tag（Context.Tag 类，含 `of` / `Context` 标识符）仍定义在
 * `mcp-client/client.ts`——它是运行时值，不能放入纯类型文件。本文件的 `McpClientService`
 * 类型别名与该 Tag 的实例类型（= McpClientInterface）结构一致。
 *
 * 仅 type-only 导入：从 `effect` 引入 `Effect` 命名空间（类型位置使用），
 * 从 `../mcp-client/types` 引入叶子类型（该文件仅依赖 `effect`，不反向依赖 tool-framework）。
 */
import type { Effect } from 'effect';
import type {
  McpClientStatus,
  McpHealthReport,
  McpError,
  McpServerConfig,
  McpToolInfo,
  McpToolResult,
} from '../mcp-client/types';

/**
 * MCP 客户端服务接口（服务形状）。
 *
 * 从 `mcp-client/client.ts` 提取至此，作为 `tool-framework` 与 `mcp-client` 共享的中立真相源。
 * `mcp-client/client.ts` 中的 `McpClientService` Context.Tag 以此为 Service 类型。
 */
export interface McpClientInterface {
  readonly connectAll: () => Effect.Effect<
    Readonly<Record<string, ReadonlyArray<McpToolInfo>>>,
    McpError
  >;
  readonly connectServer: (
    name: string,
    config: McpServerConfig,
  ) => Effect.Effect<ReadonlyArray<McpToolInfo>, McpError>;
  readonly callTool: (
    prefixedName: string,
    args: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<McpToolResult, McpError>;
  readonly listAllTools: () => Effect.Effect<ReadonlyArray<McpToolInfo>, never>;
  readonly getStatus: () => Effect.Effect<McpClientStatus, never>;
  readonly reconnect: (name: string) => Effect.Effect<boolean, McpError>;
  readonly reconnectAll: () => Effect.Effect<number, McpError>;
  readonly disconnect: (name: string) => Effect.Effect<boolean, McpError>;
  readonly addServer: (name: string, config: McpServerConfig) => Effect.Effect<boolean, McpError>;
  readonly removeServer: (name: string) => Effect.Effect<boolean, McpError>;
  readonly disconnectAll: () => Effect.Effect<void, McpError>;
  /** 对每个已配置 MCP server 执行实时健康探测 (P3-B-3)。 */
  readonly healthCheck: () => Effect.Effect<McpHealthReport, never>;
}

/**
 * `McpClientService` 类型别名（= 服务形状），供 `tool-framework/types.ts` 的
 * `ToolRequirements` 联合类型引用。与 `mcp-client/client.ts` 中 Context.Tag 类的
 * 实例类型结构一致。注意：`ToolRequirements` 联合末位为 `unknown`，整体解析为 `unknown`，
 * 此处类型仅作依赖声明/文档用途。
 */
export type McpClientService = McpClientInterface;
