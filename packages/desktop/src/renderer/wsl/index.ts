// wsl/index.ts — WSL 子系统入口 (P8-2)
//
// 导出:
// - types: WslDistro / WslDetectionResult / WslOperationResult / PlatformWslAPI
// - context: WslProvider / useWsl / WslContext
// - dialog: WslDialog

export * from './types';
export * from './context';
export { WslDialog, type WslDialogProps } from './dialog';
