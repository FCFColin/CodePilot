# ADR-003: TUI 架构——OpenTUI + SolidJS

## 状态

Accepted (Implemented)

## 决策

TUI 层使用 OpenTUI（`@opentui/core` + `@opentui/solid`）+ SolidJS 组件树实现原生终端渲染。

- 主运行时为 Bun（`bun:ffi` 内置，无 flag 要求）
- Node.js 26+ 作为 Electron sidecar 运行时（`node:ffi` 实验性，需 `--experimental-ffi`）
- 渲染器三态自适应：FFI 原生 → Bun native → fallback ANSI

## 理由

- OpenTUI 提供 60fps 原生渲染、原生 Renderable、音频支持
- SolidJS 的响应式原语与 Effect-TS 的 Stream 模型互补
- 三态降级确保跨平台可用性（FFI 不可用时回退到 ANSI 序列）
