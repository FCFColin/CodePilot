/**
 * SystemPromptEngine — 系统提示词工程化模块。
 *
 * 对齐 langcli 的 system_prompt.py / agents/* 模式：
 * 1. 动态组装 system prompt（base + tool descriptions + env context + provider template）
 * 2. Provider 特化模板（Anthropic / OpenAI / DeepSeek 各有不同格式偏好）
 * 3. 模式感知（code / plan / ask）
 * 4. 环境感知（OS / shell / workspace / git status）
 * 5. Token 预算管理（截断策略）
 */
import type { AgentModeName } from "../agent/types"
import {
  DEFAULT_SYSTEM_PROMPT,
  ASK_SYSTEM_PROMPT,
  PLAN_SYSTEM_PROMPT,
  buildGoalSystemPromptSuffix,
  GOAL_ACHIEVED_MARKER,
} from "../agent/pipeline"

// ============================================================================
// 类型定义
// ============================================================================

export interface SystemPromptContext {
  readonly mode: AgentModeName
  readonly workspaceRoot: string
  readonly os: "darwin" | "linux" | "win32"
  readonly shell: string
  readonly gitBranch?: string
  readonly gitStatus?: "clean" | "dirty"
  readonly tools: ReadonlyArray<{ readonly name: string; readonly description: string }>
  readonly provider: string
  readonly model: string
  readonly customInstructions?: string
  readonly maxTokens?: number
  readonly goalMode?: boolean
  readonly goal?: string
}

export interface SystemPromptResult {
  readonly base: string
  readonly toolSection: string
  readonly envSection: string
  readonly modeSection: string
  readonly providerSection: string
  readonly customSection: string
  readonly goalSection: string
  readonly full: string
}

// ============================================================================
// Provider 特化模板
// ============================================================================

const PROVIDER_TEMPLATES: Record<string, string> = {
  anthropic: `## Provider Notes (Anthropic Claude)
- Use XML tags for structured output: <thinking>, <plan>, <summary>
- Provide clear reasoning before each tool call
- Batch multiple read operations for efficiency`,

  openai: `## Provider Notes (OpenAI)
- Use function calling for tool invocations
- Provide concise reasoning before tool calls
- Batch independent operations when possible`,

  "openai-compat": `## Provider Notes (OpenAI-compatible)
- Use function calling format specified by the API
- Follow the provider's tool_call schema`,

  deepseek: `## Provider Notes (DeepSeek)
- For reasoning models (deepseek-r1, deepseek-reasoner), use thinking channel for step-by-step reasoning
- Provide clear structured output`,

  google: `## Provider Notes (Google Gemini)
- Use function calling for tool invocations
- Leverage multimodal capabilities when relevant`,

  groq: `## Provider Notes (Groq)
- Optimized for fast inference
- Keep responses concise and actionable`,

  openrouter: `## Provider Notes (OpenRouter)
- Use function calling format as specified by the routed model`,

  ollama: `## Provider Notes (Ollama)
- Running on local hardware, keep responses efficient`,
}

// ============================================================================
// 环境信息
// ============================================================================

function buildEnvSection(ctx: SystemPromptContext): string {
  const osName = ctx.os === "darwin" ? "macOS" : ctx.os === "win32" ? "Windows" : "Linux"
  const lines: string[] = [
    `## Environment`,
    `- OS: ${osName}`,
    `- Shell: ${ctx.shell}`,
    `- Workspace: ${ctx.workspaceRoot}`,
  ]
  if (ctx.gitBranch) {
    lines.push(`- Git branch: ${ctx.gitBranch}`)
    if (ctx.gitStatus) {
      lines.push(`- Git status: ${ctx.gitStatus}`)
    }
  }
  return lines.join("\n")
}

// ============================================================================
// 工具说明
// ============================================================================

function buildToolSection(
  tools: ReadonlyArray<{ name: string; description: string }>,
  maxTokens?: number,
): string {
  if (tools.length === 0) return ""
  const maxTools = maxTokens ? Math.floor(maxTokens / 80) : tools.length
  const visibleTools = tools.slice(0, maxTools)
  const truncated = tools.length - visibleTools.length

  const lines: string[] = [
    `## Available Tools (${tools.length} total)`,
    ...visibleTools.map((t) => `- **${t.name}**: ${t.description}`),
  ]
  if (truncated > 0) {
    lines.push(`- ... and ${truncated} more tools`)
  }
  return lines.join("\n")
}

// ============================================================================
// 模式 Prompt 选择
// ============================================================================

function getBasePromptForMode(mode: AgentModeName): string {
  switch (mode) {
    case "ask": return ASK_SYSTEM_PROMPT
    case "plan": return PLAN_SYSTEM_PROMPT
    default: return DEFAULT_SYSTEM_PROMPT
  }
}

// ============================================================================
// 主入口：组装 system prompt
// ============================================================================

export function buildSystemPrompt(ctx: SystemPromptContext): SystemPromptResult {
  const base = getBasePromptForMode(ctx.mode)
  const modeSection = `## Current Mode: ${ctx.mode}`
  const envSection = buildEnvSection(ctx)
  const toolSection = buildToolSection(ctx.tools, ctx.maxTokens)
  const providerSection = PROVIDER_TEMPLATES[ctx.provider.toLowerCase()] ?? ""
  const customSection = ctx.customInstructions
    ? `## Custom Instructions\n${ctx.customInstructions}`
    : ""
  const goalSection = ctx.goalMode && ctx.goal
    ? buildGoalSystemPromptSuffix(ctx.goal, GOAL_ACHIEVED_MARKER)
    : ""

  const sections = [
    base,
    modeSection,
    envSection,
    toolSection,
    providerSection,
    customSection,
    goalSection,
  ].filter((s) => s.length > 0)

  return {
    base,
    toolSection,
    envSection,
    modeSection,
    providerSection,
    customSection,
    goalSection,
    full: sections.join("\n\n"),
  }
}

// ============================================================================
// 辅助：从当前运行环境构建上下文
// ============================================================================

export function detectOS(): "darwin" | "linux" | "win32" {
  if (process.platform === "win32") return "win32"
  if (process.platform === "darwin") return "darwin"
  return "linux"
}

export function detectShell(): string {
  if (process.platform === "win32") {
    return process.env.COMSPEC ?? "powershell.exe"
  }
  return process.env.SHELL ?? "/bin/bash"
}
