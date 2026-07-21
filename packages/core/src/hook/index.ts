// Hook — HookService + 14 events / 8 domains + P1-8 enhancements

export * from './types';
export * from './service';
export * from './registry';
export * from './builtin/lint';
export * from './builtin/git-commit';
// P1-8: shell 命令执行 + 工厂函数（shellHook / promptHook / agentHook）
export * from './shell-exec';
export * from './factories';
// P1-17: Stop Hooks（独立阶段，与 HookEvent.TurnEnd 并存）
export * from './stop-hooks';
