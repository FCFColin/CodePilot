// packages/cli/src/commands/auth.ts
// 认证管理类命令: /login /logout
//
// Task P1-6 SubTask 6.8: Provider API key 管理
// - /login <provider> <api-key> [baseUrl]  存储 API key 到 ~/.codepilot/credentials.json
// - /login list                            列出已配置的 provider
// - /login <provider> --show               显示指定 provider 的 key（脱敏）
// - /logout <provider>                     移除指定 provider 的 key
// - /logout all                            清空所有 credentials
//
// 实现:
// - credentials.json 格式: { providers: { anthropic: { apiKey, baseUrl, savedAt } } }
// - 不依赖 SecretStr（CLI 边界，明文存储；用户自行保管文件权限）
// - 文件权限设为 0600（仅所有者可读写），Windows 上 chmod 是 no-op 但不报错

import type { SlashCommand } from './types';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';

// ============================================================================
// 常量与类型
// ============================================================================

const CREDENTIALS_FILE = nodePath.join(nodeOs.homedir(), '.codepilot', 'credentials.json');

const SUPPORTED_PROVIDERS: ReadonlyArray<string> = [
  'anthropic',
  'openai',
  'openai-compat',
  'deepseek',
  'groq',
  'mistral',
  'together',
  'azure',
  'google',
  'google-ai',
  'grok',
  'openrouter',
  'ollama',
  'lmstudio',
  'sensenova',
];

interface ProviderCredential {
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly savedAt: string;
}

interface CredentialsFile {
  readonly providers: Record<string, ProviderCredential>;
}

// ============================================================================
// 辅助函数
// ============================================================================

async function readCredentials(): Promise<CredentialsFile> {
  try {
    const content = await nodeFs.readFile(CREDENTIALS_FILE, 'utf-8');
    const parsed = JSON.parse(content) as CredentialsFile;
    if (!parsed.providers || typeof parsed.providers !== 'object') {
      return { providers: {} };
    }
    return parsed;
  } catch {
    return { providers: {} };
  }
}

async function writeCredentials(creds: CredentialsFile): Promise<void> {
  const dir = nodePath.dirname(CREDENTIALS_FILE);
  await nodeFs.mkdir(dir, { recursive: true });
  await nodeFs.writeFile(CREDENTIALS_FILE, JSON.stringify(creds, null, 2) + '\n', 'utf-8');
  // 设置文件权限为 0600（仅所有者可读写）
  try {
    await nodeFs.chmod(CREDENTIALS_FILE, 0o600);
  } catch {
    // Windows 上 chmod 是 no-op，忽略错误
  }
}

/** 脱敏 API key：保留前 4 + 后 4 字符，中间用 **** 替换 */
function maskApiKey(key: string): string {
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}****${key.slice(-4)}`;
}

// ============================================================================
// 命令定义
// ============================================================================

export const authCommands: readonly SlashCommand[] = [
  // ==========================================================================
  // /login — 配置 Provider API key
  // ==========================================================================
  {
    name: 'login',
    description: '配置 Provider API key',
    usage: '/login <provider> <api-key> [baseUrl] | /login list | /login <provider> --show',
    category: 'config',
    argDescription: '<provider> <api-key> [baseUrl] | list | <provider> --show',
    handler: async (args, ctx) => {
      const parts = args.trim().split(/\s+/).filter(Boolean);

      // /login list
      if (parts.length === 0 || parts[0] === 'list') {
        const creds = await readCredentials();
        const providers = Object.keys(creds.providers);

        ctx.write('🔑 已配置的 Provider:\n');
        ctx.write('─'.repeat(50) + '\n');

        if (providers.length === 0) {
          ctx.write('  (无)\n');
          ctx.write('  使用 /login <provider> <api-key> 配置\n');
        } else {
          for (const p of providers) {
            const c = creds.providers[p];
            ctx.write(`  • ${p}\n`);
            ctx.write(`      key: ${maskApiKey(c.apiKey)}\n`);
            if (c.baseUrl) ctx.write(`      baseUrl: ${c.baseUrl}\n`);
            ctx.write(`      saved: ${c.savedAt}\n`);
          }
        }
        ctx.write('─'.repeat(50) + '\n');
        ctx.write(`  支持的 provider: ${SUPPORTED_PROVIDERS.join(', ')}\n`);
        return;
      }

      const provider = parts[0];

      // /login <provider> --show
      if (parts.length === 2 && parts[1] === '--show') {
        const creds = await readCredentials();
        const cred = creds.providers[provider];
        if (!cred) {
          ctx.write(`✗ 未配置 provider: ${provider}\n`);
          return;
        }
        ctx.write(`🔑 ${provider}:\n`);
        ctx.write(`  apiKey:  ${maskApiKey(cred.apiKey)}\n`);
        ctx.write(`  baseUrl: ${cred.baseUrl ?? '(默认)'}\n`);
        ctx.write(`  savedAt: ${cred.savedAt}\n`);
        return;
      }

      // /login <provider> <api-key> [baseUrl]
      if (parts.length < 2) {
        ctx.write('用法: /login <provider> <api-key> [baseUrl]\n');
        ctx.write('  或: /login list\n');
        ctx.write('  或: /login <provider> --show\n');
        ctx.write(`\n支持的 provider: ${SUPPORTED_PROVIDERS.join(', ')}\n`);
        return;
      }

      const apiKey = parts[1];
      const baseUrl = parts[2]; // 可选

      if (!SUPPORTED_PROVIDERS.includes(provider)) {
        ctx.write(`⚠ 未知 provider: ${provider}\n`);
        ctx.write(`  支持的 provider: ${SUPPORTED_PROVIDERS.join(', ')}\n`);
        ctx.write('  仍会保存，但启动时可能无法识别\n');
      }

      // 写入 credentials.json
      const creds = await readCredentials();
      const newCred: ProviderCredential = {
        apiKey,
        ...(baseUrl ? { baseUrl } : {}),
        savedAt: new Date().toISOString(),
      };
      const updated: CredentialsFile = {
        providers: { ...creds.providers, [provider]: newCred },
      };
      await writeCredentials(updated);

      ctx.write(`✓ 已保存 ${provider} 凭据到 ${CREDENTIALS_FILE}\n`);
      ctx.write(`  apiKey:  ${maskApiKey(apiKey)}\n`);
      if (baseUrl) ctx.write(`  baseUrl: ${baseUrl}\n`);
      ctx.write('\n  下次启动时通过 CODEPILOT_PROVIDER / CODEPILOT_API_KEY 环境变量使用，\n');
      ctx.write('  或手动编辑配置文件切换 provider。\n');
    },
  },

  // ==========================================================================
  // /logout — 移除 Provider API key
  // ==========================================================================
  {
    name: 'logout',
    description: '移除 Provider API key',
    usage: '/logout <provider> | /logout all',
    category: 'config',
    argDescription: '<provider> | all',
    handler: async (args, ctx) => {
      const target = args.trim();

      if (!target) {
        ctx.write('用法: /logout <provider>\n');
        ctx.write('  或: /logout all\n');
        ctx.write('\n使用 /login list 查看已配置的 provider\n');
        return;
      }

      const creds = await readCredentials();

      // /logout all
      if (target === 'all') {
        const count = Object.keys(creds.providers).length;
        if (count === 0) {
          ctx.write('○ 无已配置的 provider\n');
          return;
        }
        await writeCredentials({ providers: {} });
        ctx.write(`✓ 已清空所有凭据（移除 ${count} 个 provider）\n`);
        ctx.write(`  文件保留: ${CREDENTIALS_FILE}\n`);
        return;
      }

      // /logout <provider>
      if (!creds.providers[target]) {
        ctx.write(`✗ 未配置 provider: ${target}\n`);
        ctx.write('使用 /login list 查看已配置的 provider\n');
        return;
      }

      const { [target]: _removed, ...rest } = creds.providers;
      await writeCredentials({ providers: rest });
      ctx.write(`✓ 已移除 provider: ${target}\n`);
    },
  },
];
