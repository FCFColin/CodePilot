// 共享 ToolRegistry 适配器 — 从 V2 ToolV2[] 构造同步 ToolRegistry 接口
//
// Task 1.8 (codebase-deep-slim-v2): V1 makeToolRegistryAdapter（接收 ToolDefinition[]）已删除。
// V1 Layer 全部删除后，工具唯一来源是 LocationRegistry.list() 返回的 V2 ToolV2[]，
// 本文件仅保留 makeToolRegistryFromV2 桥接 V2→V1 ToolRegistry。

import {
  Tool,
  type ToolCallContext,
  type ToolContext,
  type ToolDefinition,
  type ToolV2,
} from '../tool-framework';
import type { ToolRegistry } from './loop';

/**
 * 从 V2 ToolV2[] 构造同步 ToolRegistry 接口（Task 1.7 / codebase-deep-slim-v2）。
 *
 * - V2 ToolV2 是 opaque 类型，仅 name 公开
 * - 通过 Tool.info(tool) 读取 {name, description, inputSchema} 投影到 LLM tools 数组
 * - get(name) 返回 ToolDefinition stub（含 name/description/inputSchema + execute），
 *   execute 调用 Tool.settle 执行 V2 工具。
 *
 * 设计原因：删除 V1 Layer 后，LocationRegistry.list() 返回的 ToolV2[] 是工具唯一来源。
 * SessionRunner 的 formatToolsForLLM/get 接口需要 V1 兼容 shape，本适配器桥接 V2→V1。
 * execute 桥接：V1 ToolContext → V2 ToolCallContext（与 v2-bridge.ts:toLegacyToolContext 反向），
 * 然后调用 Tool.settle 执行 V2 工具，返回 ToolResult。
 *
 * 注意：ToolExecutorServiceLive 通过 V1 ToolRegistryService 查找工具（按 name），
 * 调用方需确保 stub ToolDefinition 也注册到 V1 ToolRegistryService（见 sidecar-layer.ts
 * initSidecarToolRegistry / cli app.ts 的注册逻辑）。
 * loop.ts executeTool 的 serviceOption(ToolExecutorService) fallback 路径（None 分支）
 * 直接调用 def.execute(input, ctx)，亦走 Tool.settle 路径。
 *
 * @param tools V2 ToolV2 数组（由 LocationRegistry.list() 返回）
 * @returns 实现 ToolRegistry 接口的同步适配器
 */
export function makeToolRegistryFromV2(tools: ReadonlyArray<ToolV2>): ToolRegistry {
  // 预计算每个 V2 工具的 info（name/description/inputSchema），缓存避免重复 JSONSchema.make
  const toolMap = new Map(tools.map((t) => [Tool.info(t).name, t]));
  const infos = tools.map((t) => Tool.info(t));

  // V1 ToolContext → V2 ToolCallContext 桥接（与 v2-bridge.ts:toLegacyToolContext 反向）。
  // ADR-009: agentID/messageID/workdir 透传，缺失时由 V2 工具内部回退处理。
  const toV2CallContext = (ctx: ToolContext): ToolCallContext => ({
    sessionId: ctx.sessionID,
    requestId: ctx.toolCallID,
    agentID: ctx.agentID,
    messageID: ctx.messageID,
    workdir: ctx.workdir,
  });

  // 构造带 execute 的 ToolDefinition stub，execute 调用 Tool.settle 执行 V2 工具。
  // 供两条执行路径使用：
  // 1. ToolExecutorServiceLive.execute → registry.get(name) → tool.execute(input, ctx)
  //    （需调用方将 stub 注册到 V1 ToolRegistryService）
  // 2. loop.ts executeTool None 分支 → def.execute(input, ctx)（直接调用 stub）
  const toToolDefinition = (
    info: {
      readonly name: string;
      readonly description: string;
      readonly inputSchema: Record<string, unknown>;
    },
    tool: ToolV2,
  ): ToolDefinition => ({
    name: info.name,
    description: info.description,
    inputSchema: info.inputSchema,
    execute: ((input: unknown, ctx: ToolContext) =>
      Tool.settle(tool, { input }, toV2CallContext(ctx))) as unknown as ToolDefinition['execute'],
  });

  // 预计算所有 ToolDefinition（list/filterByPolicy 复用，避免每次调用重复构造）
  const allDefs = infos.map((info) => toToolDefinition(info, toolMap.get(info.name)!));

  return {
    get: (name: string) => {
      const tool = toolMap.get(name);
      if (!tool) return undefined;
      const info = Tool.info(tool);
      return toToolDefinition(info, tool);
    },
    list: () => allDefs,
    // V2 工具的 readonly 元数据在 ToolPermission 装饰器层（info 不暴露），
    // 此处保守返回全部工具（与 V1 fallback 行为一致：readonly=false 时返回全部）
    filterByPolicy: (opts: { readonly readonly: boolean }) => (opts.readonly ? [] : allDefs),
    formatToolsForLLM: () =>
      infos.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema,
      })),
  };
}
