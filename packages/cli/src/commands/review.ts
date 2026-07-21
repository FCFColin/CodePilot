// packages/cli/src/commands/review.ts
// 代码审查类命令: /review
//
// Task P1-6 SubTask 6.2: 代码审查命令
// - 获取当前工作区 git diff
// - 传给 LLM 进行代码审查
// - 输出改进建议（不自动修改代码）
//
// 实现:
// - 通过 GitService 获取 status + diff
// - 通过 _shared.callLLMForText 调用 LLM 生成审查报告
// - 支持 /review [staged|all] 选择审查范围（默认: 工作区全部变更）
// - diff 过长时自动截断（避免超出 LLM 上下文窗口）

import type { SlashCommand } from './types';
import type { AppRuntime } from '../app';
import { Effect } from 'effect';
import { git as gitMod } from '@codepilot/core';
import { callLLMForText, runInLayer } from './_shared';

const { GitService } = gitMod;

// ============================================================================
// 常量
// ============================================================================

/** diff 最大字符数（避免超出 LLM 上下文窗口，约 30K tokens） */
const MAX_DIFF_CHARS = 120_000;

const REVIEW_SYSTEM_PROMPT = `你是一位资深代码审查工程师。请对提供的 git diff 进行严格但建设性的代码审查。

审查维度:
1. 代码正确性 — 逻辑错误、边界条件、空指针、资源泄漏
2. 安全性 — 注入、敏感信息泄漏、权限问题
3. 性能 — 不必要的复杂度、N+1 查询、内存泄漏
4. 可读性 — 命名、注释、复杂度、模式一致性
5. 测试覆盖 — 是否需要新增或更新测试

输出格式（Markdown）:
## 概要
（1-2 句话说明本变更做了什么）

## 严重问题
（必须修复的 bug 或安全问题；若无写"无"）

## 改进建议
（按优先级排序的具体建议，每条带文件名+行号引用）

## 优点
（值得肯定的设计或实现）

请用中文输出。如果 diff 为空或仅为格式调整，请直接说明。`;

// ============================================================================
// 命令定义
// ============================================================================

export const reviewCommands: readonly SlashCommand[] = [
  {
    name: 'review',
    description: '用 LLM 审查 git diff 并输出改进建议',
    usage: '/review [staged|all]',
    category: 'tool',
    argDescription: '[staged|all]',
    handler: async (args, ctx) => {
      const sub = args.trim().toLowerCase();

      // 1. 获取 git status + diff
      const gitResult = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const gitOpt = yield* Effect.serviceOption(GitService);
          if (gitOpt._tag === 'None') {
            return { available: false as const };
          }
          const isRepo = yield* gitOpt.value.isGitRepo();
          if (!isRepo) {
            return { available: true as const, isRepo: false as const };
          }
          const status = yield* gitOpt.value.status();
          const diff = yield* gitOpt.value.diff();
          const head = yield* gitOpt.value.headShort();
          return {
            available: true as const,
            isRepo: true as const,
            status,
            diff,
            head,
          };
        }),
        ctx.write,
        '获取 git diff 失败',
      );
      if (!gitResult) return;

      if (!gitResult.available) {
        ctx.write('⚠ Git 服务不可用\n');
        return;
      }
      if (!gitResult.isRepo) {
        ctx.write('⚠ 当前工作区不是 git 仓库\n');
        return;
      }

      const { status, diff, head } = gitResult;

      if (status.dirtyFiles.length === 0) {
        ctx.write('○ 工作区干净，没有变更可审查\n');
        return;
      }

      // 参数提示
      if (sub && sub !== 'staged' && sub !== 'all') {
        ctx.write(`⚠ 未知参数: ${sub}（支持: staged | all，默认 all）\n`);
        return;
      }

      ctx.write(
        `🔍 代码审查 (HEAD: ${head ?? 'unknown'}, ${status.dirtyFiles.length} 个文件变更)\n`,
      );
      ctx.write('─'.repeat(60) + '\n');

      // 列出变更文件
      for (const entry of status.entries.slice(0, 20)) {
        const icon = entry.status.includes('M')
          ? 'M'
          : entry.status.includes('A')
            ? 'A'
            : entry.status.includes('D')
              ? 'D'
              : entry.status.includes('??')
                ? '?'
                : entry.status.trim();
        ctx.write(`  ${icon} ${entry.path}\n`);
      }
      if (status.entries.length > 20) {
        ctx.write(`  ... 还有 ${status.entries.length - 20} 个文件\n`);
      }
      ctx.write('─'.repeat(60) + '\n');

      if (!diff.trim()) {
        ctx.write('○ 无文本 diff（可能仅有未跟踪文件）\n');
        ctx.write('  提示: 使用 git add 暂存变更后再审查\n');
        return;
      }

      // 2. 截断过长的 diff
      let truncatedDiff = diff;
      if (diff.length > MAX_DIFF_CHARS) {
        truncatedDiff =
          diff.slice(0, MAX_DIFF_CHARS) + `\n\n... (diff 已截断，原始长度 ${diff.length} 字符)\n`;
        ctx.write(`⚠ diff 过长 (${diff.length} 字符)，已截断至 ${MAX_DIFF_CHARS} 字符\n`);
        ctx.write('─'.repeat(60) + '\n');
      }

      // 3. 调用 LLM 审查
      ctx.write('🤖 正在调用 LLM 进行审查...\n\n');

      const userPrompt = `请审查以下 git diff:

\`\`\`diff
${truncatedDiff}
\`\`\`

变更文件列表:
${status.dirtyFiles.map((f) => `- ${f}`).join('\n')}`;

      const review = await callLLMForText(ctx.app, REVIEW_SYSTEM_PROMPT, userPrompt, {
        maxTokens: 4096,
        temperature: 0.2,
        write: ctx.write,
      });

      if (!review) {
        return;
      }

      // 4. 输出审查结果
      ctx.write(review.trim() + '\n');
      ctx.write('─'.repeat(60) + '\n');
      ctx.write('○ 审查完成（不会自动修改代码，请手动决定是否采纳建议）\n');
    },
  },
];
