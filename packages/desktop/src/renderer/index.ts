// Renderer — SolidJS app layer (platform-agnostic, uses platformAPI props)

export * from './App';
export * from './context';
export * from './pages';
export * from './wsl';
// Desktop-specific business components (Task 3.5 双层架构：本目录为业务组件层，
// 基础 UI 库层在 src/ui/components/。详见 src/ui/components/index.ts 头注释)
export { Updater } from './components/Updater';
export { ProviderConfig } from './components/ProviderConfig';
export { Onboarding } from './components/Onboarding';
export { FileTree } from './components/FileTree';
