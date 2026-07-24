// Agent — AgentLoopService, SessionStore, AgentEventBus, pipeline
//
// Task P1-5: Replaced export * with curated explicit exports.
// Only symbols consumed by external packages (cli/desktop) + core integration tests
// + internal core code (via ../agent) are exported.
// Internal core code imports directly from ./agent/{loop,types,event-bus,...} for non-listed symbols.
//
// Modules NOT re-exported (zero external agent consumers):
// - ./pipeline: DEFAULT_SYSTEM_PROMPT / MAX_ITERATIONS / MODE_PRESETS / ... — import from @codepilot/core/agent/pipeline if needed
// - ./llm-adapter: adaptLLMClientToRunner / makeRunnerProvider / mapLLMEventToAgentEvent — already re-exported from core/src/index.ts
// - ./plan-mode-v2: deleted (codebase-deep-slim-v4 Wave 1 — empty stub removed)

// ── from ./types ──
export {
  AgentEvent,
  AgentLoopError,
  isCriticalEvent,
  type UICallback,
  type ToolCall,
  type CriticalAgentEvent,
  type BestEffortAgentEvent,
} from './types';

// ── from ./loop ──
export {
  AgentLoopService,
  type Provider,
  type ToolRegistry,
  type ToolDefinition,
  makeAgentLoopLive,
} from './loop';

// ── from ../session/store (re-export) ──
export {
  SessionStore,
  makeSessionId,
  SessionStoreLive,
  SessionStoreTestLive,
  type SessionId,
  type SessionInfo,
  type SessionMessage,
  type SessionStoreInterface,
} from '../session/store';

// ── from ./event-bus ──
export { AgentEventBus, AgentEventBusLive, AgentEventBusTestLive } from './event-bus';

// ── from ./agent-registry (Task 3: AgentV2 轻量注册表) ──
export {
  AgentV2,
  AgentV2Live,
  AgentNotFoundError,
  DuplicateAgentError,
  type AgentDefinition,
  type AgentMode,
  type AgentV2Interface,
} from './agent-registry';

// ── from ./tool-registry-adapter ──
// Task 1.8 (codebase-deep-slim-v2): V1 makeToolRegistryAdapter 已删除。
// V2 makeToolRegistryFromV2 由 core/src/index.ts 直接 re-export，此处不再重复导出。