// @codepilot/llm — OpenAI 兼容 Provider 预设配置表
//
// Task P2-1：合并 9 个薄 wrapper（deepseek / openai / groq / lmstudio / mistral /
// together / grok / openrouter / azure）为单一 config-driven provider。
// 各 provider 的差异通过 OPENAI_COMPAT_PRESETS 配置表描述。
//
// Task P2-4：删除 V1 makeOpenAICompatLive / convertMessagesForOpenAI / OpenAICompatConfig。
// 所有 provider 现走 V2 Route 路径（v2-adapter.ts configToRoute）。
// 此文件仅保留预设配置数据，供 v2-adapter.ts 构造 Route 时查表使用。

// ============================================================================
// OpenAI 兼容 Provider 预设配置表
// ============================================================================

/** Azure OpenAI API 默认版本（迁移自原 azure.ts）。 */
export const AZURE_API_VERSION = '2024-10-21';

/**
 * OpenAI 兼容 Provider 预设。
 *
 * 描述每个薄 wrapper 与默认 OpenAI-compat 实现的差异：
 * - `baseUrl`：API 默认 base URL
 * - `id`：Provider 标识
 * - `displayName?`：人类可读名称
 * - `apiVersion?`：API 版本（Azure 必填，其他可选）
 * - `defaultApiKey?`：apiKey 缺省值（LM Studio 使用占位 "lm-studio"）
 */
export interface OpenAICompatPreset {
  readonly baseUrl: string;
  readonly id: string;
  readonly displayName?: string;
  readonly apiVersion?: string;
  readonly defaultApiKey?: string;
}

/**
 * 9 个 OpenAI 兼容 Provider 的预设配置表。
 *
 * v2-adapter.ts 的 configToRoute 在运行时查表构造 Route（endpoint + auth）。
 */
export const OPENAI_COMPAT_PRESETS: Readonly<Record<string, OpenAICompatPreset>> = {
  openai: {
    baseUrl: 'https://api.openai.com',
    id: 'openai',
    displayName: 'OpenAI',
  },
  groq: {
    baseUrl: 'https://api.groq.com/openai',
    id: 'groq',
    displayName: 'Groq',
  },
  deepseek: {
    baseUrl: 'https://api.deepseek.com/v1',
    id: 'deepseek',
    displayName: 'DeepSeek',
  },
  lmstudio: {
    baseUrl: 'http://localhost:1234/v1',
    id: 'lmstudio',
    displayName: 'LM Studio',
    defaultApiKey: 'lm-studio',
  },
  mistral: {
    baseUrl: 'https://api.mistral.ai/v1',
    id: 'mistral',
    displayName: 'Mistral',
  },
  together: {
    baseUrl: 'https://api.together.xyz/v1',
    id: 'together',
    displayName: 'Together AI',
  },
  grok: {
    baseUrl: 'https://api.x.ai',
    id: 'grok',
    displayName: 'Grok (xAI)',
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api',
    id: 'openrouter',
    displayName: 'OpenRouter',
  },
  azure: {
    baseUrl: 'https://your-resource.openai.azure.com',
    id: 'azure',
    displayName: 'Azure OpenAI',
    apiVersion: AZURE_API_VERSION,
  },
  sensenova: {
    baseUrl: 'https://token.sensenova.cn/v1',
    id: 'sensenova',
    displayName: 'SenseNova',
  },
};

/**
 * 根据预设类型与用户配置构造预设信息。
 *
 * - 若 preset 在 OPENAI_COMPAT_PRESETS 中找到，返回该预设
 * - 若 preset 未找到，返回 null
 */
export function getPreset(presetType: string): OpenAICompatPreset | null {
  return OPENAI_COMPAT_PRESETS[presetType] ?? null;
}
