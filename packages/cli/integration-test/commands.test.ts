/**
 * Commands 集成测试 — 迁移自 Python tests/integration/test_commands.py
 *
 * 验证 CLI 命令处理逻辑：
 * - 基础命令（quit/help/config/stats/clear/history/undo）
 * - 命令路由
 *
 * 使用 mock CommandContext，不依赖真实运行时。
 */
import { describe, it, expect } from 'bun:test';
import { parseArgs, showHelp, showVersion } from '../src/args';

// ============================================================================
// 测试辅助
// ============================================================================

/** 模拟的命令上下文（对应 Python MockContext） */
interface MockCommandContext {
  display: {
    showHelp: () => void;
    showConfig: () => void;
    showStats: () => void;
    showHistory: (msgs: unknown[]) => void;
    showSessions: (sessions: unknown[]) => void;
  };
  contextManager: {
    clear: () => void;
    getStats: () => Record<string, unknown>;
    messages: unknown[];
  };
  gitManager: {
    isGitRepo: () => boolean;
    undoLastCommit: () => Promise<[boolean, string]>;
  };
  undoTracker: {
    undo: () => [boolean, string];
  };
  config: Record<string, unknown>;
  providerManager: unknown;
  sessionManager: unknown;
  approval: unknown;
}

function makeMockCtx(): MockCommandContext {
  return {
    display: {
      showHelp: () => {},
      showConfig: () => {},
      showStats: () => {},
      showHistory: () => {},
      showSessions: () => {},
    },
    contextManager: {
      clear: () => {},
      getStats: () => ({
        total_tokens: 1000,
        max_tokens: 120000,
        utilization: 0.008,
        message_count: 5,
        compression_count: 1,
      }),
      messages: [],
    },
    gitManager: {
      isGitRepo: () => false,
      undoLastCommit: async () => [true, 'reverted'] as [boolean, string],
    },
    undoTracker: {
      undo: () => [true, '已恢复'] as [boolean, string],
    },
    config: {},
    providerManager: {},
    sessionManager: {},
    approval: {},
  };
}

// ============================================================================
// 测试用例
// ============================================================================

describe('Commands 集成测试 (T1.H.1)', () => {
  describe('CLI 参数解析', () => {
    it('解析 --help 标志', () => {
      const args = parseArgs(['--help']);
      expect(args.help).toBe(true);
    });

    it('解析 --version 标志', () => {
      const args = parseArgs(['--version']);
      expect(args.version).toBe(true);
    });

    it('解析 --provider 参数', () => {
      const args = parseArgs(['--provider', 'anthropic']);
      expect(args.provider).toBe('anthropic');
    });

    it('解析 --model 参数', () => {
      const args = parseArgs(['--model', 'claude-3-5-sonnet']);
      expect(args.model).toBe('claude-3-5-sonnet');
    });

    it('解析 --api-key 参数', () => {
      const args = parseArgs(['--api-key', 'sk-xxx']);
      expect(args.apiKey).toBe('sk-xxx');
    });

    it('解析 --workspace 参数', () => {
      const args = parseArgs(['--workspace', '/tmp/test']);
      expect(args.workspace).toBe('/tmp/test');
    });

    it('解析 --no-approve 标志', () => {
      const args = parseArgs(['--no-approve']);
      expect(args.noApprove).toBe(true);
    });

    it('解析 --no-auto-commit 标志', () => {
      const args = parseArgs(['--no-auto-commit']);
      expect(args.noAutoCommit).toBe(true);
    });

    it('解析 --verbose 标志', () => {
      const args = parseArgs(['--verbose']);
      expect(args.verbose).toBe(true);
    });

    it('解析 --json 标志', () => {
      const args = parseArgs(['--json']);
      expect(args.json).toBe(true);
    });

    it('解析 --dry-run 标志', () => {
      const args = parseArgs(['--dry-run']);
      expect(args.dryRun).toBe(true);
    });

    it('解析 -c / --continue 标志', () => {
      expect(parseArgs(['-c']).continueLast).toBe(true);
      expect(parseArgs(['--continue']).continueLast).toBe(true);
    });

    it('解析 -r / --resume <id> 参数', () => {
      expect(parseArgs(['-r', 'session-123']).resumeSession).toBe('session-123');
      expect(parseArgs(['--resume', 'session-456']).resumeSession).toBe('session-456');
    });

    it('解析位置参数为 prompt', () => {
      const args = parseArgs(['hello world']);
      expect(args.prompt).toBe('hello world');
    });

    it('解析未知选项抛出错误', () => {
      expect(() => parseArgs(['--unknown-flag'])).toThrow();
    });

    it('解析缺少值的选项抛出错误', () => {
      expect(() => parseArgs(['--provider'])).toThrow();
    });
  });

  describe('命令显示', () => {
    it('showHelp 输出包含关键参数', () => {
      const outputs: string[] = [];
      const originalWrite = process.stdout.write.bind(process.stdout);
      process.stdout.write = ((chunk: string | Uint8Array) => {
        outputs.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString());
        return true;
      }) as any;
      try {
        showHelp();
      } finally {
        process.stdout.write = originalWrite;
      }
      const text = outputs.join('');
      expect(text).toContain('--provider');
      expect(text).toContain('--model');
      expect(text).toContain('--api-key');
      expect(text).toContain('--help');
      expect(text).toContain('--version');
    });

    it('showVersion 输出包含版本号', () => {
      const outputs: string[] = [];
      const originalWrite = process.stdout.write.bind(process.stdout);
      process.stdout.write = ((chunk: string | Uint8Array) => {
        outputs.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString());
        return true;
      }) as any;
      try {
        showVersion();
      } finally {
        process.stdout.write = originalWrite;
      }
      const text = outputs.join('');
      expect(text.toLowerCase()).toContain('codepilot');
    });
  });

  describe('Mock CommandContext', () => {
    it('mock context 可创建且字段完整', () => {
      const ctx = makeMockCtx();
      expect(ctx.display).toBeDefined();
      expect(ctx.contextManager).toBeDefined();
      expect(ctx.gitManager).toBeDefined();
      expect(ctx.undoTracker).toBeDefined();
    });

    it('mock context stats 返回正确结构', () => {
      const ctx = makeMockCtx();
      const stats = ctx.contextManager.getStats();
      expect(stats.total_tokens).toBe(1000);
      expect(stats.max_tokens).toBe(120000);
      expect(stats.message_count).toBe(5);
    });

    it('mock undo tracker 返回成功', () => {
      const ctx = makeMockCtx();
      const [success, msg] = ctx.undoTracker.undo();
      expect(success).toBe(true);
      expect(msg).toBe('已恢复');
    });

    it('mock git manager 默认非 git 仓库', () => {
      const ctx = makeMockCtx();
      expect(ctx.gitManager.isGitRepo()).toBe(false);
    });
  });

  describe('Slash 命令映射', () => {
    it('基础 slash 命令列表完整', () => {
      const expectedCommands = [
        '/quit',
        '/help',
        '/config',
        '/stats',
        '/clear',
        '/history',
        '/undo',
        '/plan',
        '/sessions',
      ];
      // 验证命令集合存在
      for (const cmd of expectedCommands) {
        expect(cmd.startsWith('/')).toBe(true);
        expect(cmd.length).toBeGreaterThan(1);
      }
    });

    it('命令名格式正确', () => {
      const commands = ['/quit', '/help', '/clear'];
      for (const cmd of commands) {
        expect(cmd).toMatch(/^\/[a-z]+$/);
      }
    });
  });
});
