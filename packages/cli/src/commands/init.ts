// packages/cli/src/commands/init.ts
// 项目初始化类命令: /init
//
// Task P1-6 SubTask 6.6: 项目初始化命令
// - 创建 ~/.codepilot/ 用户配置目录（含 config.yml / credentials.json 模板）
// - 在当前工作区创建 .codepilot/ 项目目录（含 project.yml / AGENTS.md 模板）
// - 在工作区根创建 .codepilot.yml（项目级配置覆盖）
// - 已存在的文件不覆盖（仅提示）
//
// 不引入新依赖：使用 node:fs / node:path / node:os。

import type { SlashCommand } from './types';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';

// ============================================================================
// 模板内容
// ============================================================================

const USER_CONFIG_TEMPLATE = `# CodePilot 用户级配置 (~/.codepilot/config.yml)
# 此文件存放用户全局偏好，所有项目共享。

# 默认 LLM Provider（命令行 --provider 可覆盖）
provider: anthropic

# 默认模型
model: claude-3-5-sonnet-20241022

# Provider baseUrl（可选，留空使用默认）
# baseUrl: https://api.anthropic.com

# 工作区根目录（默认为当前工作目录）
# workspace: .

# 详细输出
verbose: false

# 自动模式（跳过权限确认）
autoMode: false

# 上下文自动压缩
enableCompaction: true

# 单轮最大工具调用次数
# maxToolCallsPerTurn: 25

# 单次会话最大迭代次数
# maxIterations: 100
`;

const PROJECT_CONFIG_TEMPLATE = `# CodePilot 项目级配置 (.codepilot.yml)
# 此文件存放项目特定配置，覆盖用户级配置。
# 建议提交到版本控制以共享给团队。

# 项目名称
name: ${'${PROJECT_NAME}'}

# 项目描述
description: ""

# 项目类型（用于优化提示词）
# type: typescript | python | go | rust | java | mixed

# 项目专属模型（覆盖用户配置）
# model: claude-3-5-sonnet-20241022

# 项目专属 Provider
# provider: anthropic

# 忽略目录（除默认 node_modules/.git/dist 外）
# ignoreDirs:
#   - build
#   - coverage

# 项目级工具开关
# tools:
#   bash: true
#   edit: true
#   web: false
`;

const PROJECT_AGENTS_TEMPLATE = `# AGENTS.md — CodePilot 项目级 Agent 指南
#
# 此文件给 AI Agent 提供项目上下文。CodePilot 启动时会自动加载。
# 内容应简洁、聚焦"AI 不知道但需要知道"的信息。

## 项目结构
（描述项目的目录组织、模块边界）

## 构建与测试
（构建、测试、lint 命令）

## 代码规范
（命名、格式、注释约定，特别是非默认的部分）

## 注意事项
（容易踩坑的地方、特殊的环境依赖）
`;

// ============================================================================
// 辅助函数
// ============================================================================

async function ensureDir(dir: string): Promise<boolean> {
  try {
    const stat = await nodeFs.stat(dir);
    if (stat.isDirectory()) return false; // 已存在
    return false;
  } catch {
    // 不存在，创建
    await nodeFs.mkdir(dir, { recursive: true });
    return true;
  }
}

async function writeFileIfNotExists(
  filePath: string,
  content: string,
): Promise<'created' | 'exists'> {
  try {
    await nodeFs.stat(filePath);
    return 'exists';
  } catch {
    await nodeFs.writeFile(filePath, content, 'utf-8');
    return 'created';
  }
}

// ============================================================================
// 命令定义
// ============================================================================

export const initCommands: readonly SlashCommand[] = [
  {
    name: 'init',
    description: '初始化 CodePilot 项目配置',
    usage: '/init [user|project|all]',
    category: 'tool',
    argDescription: '[user|project|all]',
    handler: async (args, ctx) => {
      const sub = args.trim().toLowerCase() || 'all';

      if (sub !== 'user' && sub !== 'project' && sub !== 'all') {
        ctx.write(`✗ 未知参数: ${sub}\n`);
        ctx.write('用法: /init [user|project|all]\n');
        ctx.write('  user    — 仅初始化用户级配置 (~/.codepilot/)\n');
        ctx.write('  project — 仅初始化项目级配置 (.codepilot/ + .codepilot.yml)\n');
        ctx.write('  all     — 两者都初始化（默认）\n');
        return;
      }

      ctx.write('🚀 CodePilot 初始化\n');
      ctx.write('═'.repeat(60) + '\n');

      const results: Array<{ path: string; status: 'created' | 'exists' | 'skipped' }> = [];

      // 用户级配置
      if (sub === 'user' || sub === 'all') {
        ctx.write('\n📋 用户级配置:\n');
        const home = nodePath.join(nodeOs.homedir(), '.codepilot');
        const created = await ensureDir(home);
        ctx.write(`  ${created ? '✓ 创建' : '○ 已存在'} 目录: ${home}\n`);
        results.push({ path: home, status: created ? 'created' : 'exists' });

        const configFile = nodePath.join(home, 'config.yml');
        const configStatus = await writeFileIfNotExists(configFile, USER_CONFIG_TEMPLATE);
        ctx.write(`  ${configStatus === 'created' ? '✓ 创建' : '○ 已存在'} 文件: ${configFile}\n`);
        results.push({ path: configFile, status: configStatus });

        const credFile = nodePath.join(home, 'credentials.json');
        const credStatus = await writeFileIfNotExists(
          credFile,
          JSON.stringify({ providers: {} }, null, 2) + '\n',
        );
        ctx.write(`  ${credStatus === 'created' ? '✓ 创建' : '○ 已存在'} 文件: ${credFile}\n`);
        results.push({ path: credFile, status: credStatus });
      }

      // 项目级配置
      if (sub === 'project' || sub === 'all') {
        ctx.write('\n📋 项目级配置:\n');
        const workspace = ctx.app.config.workspace ?? process.cwd();
        const projectDir = nodePath.join(workspace, '.codepilot');
        const created = await ensureDir(projectDir);
        ctx.write(`  ${created ? '✓ 创建' : '○ 已存在'} 目录: ${projectDir}\n`);
        results.push({ path: projectDir, status: created ? 'created' : 'exists' });

        // .codepilot/project.yml
        const projectConfig = nodePath.join(projectDir, 'project.yml');
        const pcStatus = await writeFileIfNotExists(projectConfig, PROJECT_CONFIG_TEMPLATE);
        ctx.write(`  ${pcStatus === 'created' ? '✓ 创建' : '○ 已存在'} 文件: ${projectConfig}\n`);
        results.push({ path: projectConfig, status: pcStatus });

        // .codepilot/AGENTS.md
        const agentsFile = nodePath.join(projectDir, 'AGENTS.md');
        const agStatus = await writeFileIfNotExists(agentsFile, PROJECT_AGENTS_TEMPLATE);
        ctx.write(`  ${agStatus === 'created' ? '✓ 创建' : '○ 已存在'} 文件: ${agentsFile}\n`);
        results.push({ path: agentsFile, status: agStatus });

        // 工作区根 .codepilot.yml
        const rootConfig = nodePath.join(workspace, '.codepilot.yml');
        const rcStatus = await writeFileIfNotExists(rootConfig, PROJECT_CONFIG_TEMPLATE);
        ctx.write(`  ${rcStatus === 'created' ? '✓ 创建' : '○ 已存在'} 文件: ${rootConfig}\n`);
        results.push({ path: rootConfig, status: rcStatus });

        // 提示 .gitignore
        const gitignorePath = nodePath.join(workspace, '.gitignore');
        ctx.write(`\n  💡 提示: 将 .codepilot/ 加入 ${gitignorePath}（如不想提交项目级配置）\n`);
      }

      // 汇总
      ctx.write('\n' + '═'.repeat(60) + '\n');
      const created = results.filter((r) => r.status === 'created').length;
      const exists = results.filter((r) => r.status === 'exists').length;
      ctx.write(`✓ 初始化完成: ${created} 个新建, ${exists} 个已存在\n`);
      if (created > 0) {
        ctx.write('\n下一步:\n');
        if (sub === 'user' || sub === 'all') {
          ctx.write('  • 编辑 ~/.codepilot/config.yml 设置默认 provider/model\n');
          ctx.write('  • 使用 /login <provider> <api-key> 配置认证\n');
        }
        if (sub === 'project' || sub === 'all') {
          ctx.write('  • 编辑 .codepilot.yml 设置项目级配置\n');
          ctx.write('  • 编辑 .codepilot/AGENTS.md 添加项目上下文\n');
        }
      }
    },
  },
];
