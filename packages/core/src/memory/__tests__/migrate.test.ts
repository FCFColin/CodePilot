// T8.4: Markdown → JSON 迁移函数测试
// 验证 parseMarkdownToEntries / migrateMarkdownFile / migrateMarkdownDirectory
//
// 覆盖:
// - T8.4.1: 检测旧 .md 文件
// - T8.4.2: 转换为 JSON 格式
// - T8.4.3: 备份原 .md 文件
// - 验证: 迁移函数测试通过
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect } from 'effect';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  parseMarkdownToEntries,
  isLegacyMarkdownFile,
  isLegacyMarkdownContent,
  migrateMarkdownFile,
  migrateMarkdownDirectory,
} from '../migrate';

// ============================================================================
// 辅助：创建临时目录
// ============================================================================

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'memory-migrate-test-'));
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

// ============================================================================
// T8.4.1: 检测旧 Markdown 文件
// ============================================================================

describe('T8.4.1: 检测旧 Markdown 文件', () => {
  it('isLegacyMarkdownFile: .md 文件返回 true', () => {
    expect(isLegacyMarkdownFile('/path/to/memories.md')).toBe(true);
  });

  it('isLegacyMarkdownFile: .md.bak 文件返回 false（已备份）', () => {
    expect(isLegacyMarkdownFile('/path/to/memories.md.bak')).toBe(false);
  });

  it('isLegacyMarkdownFile: .json 文件返回 false', () => {
    expect(isLegacyMarkdownFile('/path/to/memories.json')).toBe(false);
  });

  it('isLegacyMarkdownContent: 标准 Markdown 头匹配', () => {
    expect(isLegacyMarkdownContent('# Project Memories\n- item')).toBe(true);
    expect(isLegacyMarkdownContent('# project memories\n- item')).toBe(true);
    expect(isLegacyMarkdownContent('# Memory\n- item')).toBe(true);
    expect(isLegacyMarkdownContent('# memories\n- item')).toBe(true);
  });

  it('isLegacyMarkdownContent: 非 Markdown 头不匹配', () => {
    expect(isLegacyMarkdownContent('not a header')).toBe(false);
    expect(isLegacyMarkdownContent('[Project Memory]\n- item')).toBe(false);
    expect(isLegacyMarkdownContent('')).toBe(false);
  });
});

// ============================================================================
// T8.4.2: 解析旧 Markdown 为 JSON 条目
// ============================================================================

describe('T8.4.2: parseMarkdownToEntries', () => {
  it('解析标准 Markdown 格式', () => {
    const content = `# Project Memories

- memory text 1
- memory text 2
- memory text 3`;
    const entries = parseMarkdownToEntries(content);
    expect(entries.length).toBe(3);
    expect(entries[0].content).toBe('memory text 1');
    expect(entries[1].content).toBe('memory text 2');
    expect(entries[2].content).toBe('memory text 3');
  });

  it('自动生成 key 为 migrated-<序号>', () => {
    const content = `- a
- b`;
    const entries = parseMarkdownToEntries(content);
    expect(entries[0].key).toBe('migrated-1');
    expect(entries[1].key).toBe('migrated-2');
  });

  it('每条含 scope/created_at/tags/schema_version 字段', () => {
    const content = `- test memory`;
    const entries = parseMarkdownToEntries(content);
    expect(entries[0].scope).toBe('project');
    expect(entries[0].created_at).toBeTruthy();
    expect(entries[0].updated_at).toBeTruthy();
    expect(entries[0].schema_version).toBe(1);
    expect(entries[0].tags).toEqual([]);
  });

  it('跳过空行与标题行', () => {
    const content = `# Project Memories

- real memory


# Another header
- another memory`;
    const entries = parseMarkdownToEntries(content);
    expect(entries.length).toBe(2);
    expect(entries[0].content).toBe('real memory');
    expect(entries[1].content).toBe('another memory');
  });

  it('支持 * 列表标记', () => {
    const content = `* star item 1
* star item 2`;
    const entries = parseMarkdownToEntries(content);
    expect(entries.length).toBe(2);
    expect(entries[0].content).toBe('star item 1');
  });

  it('空内容返回空数组', () => {
    expect(parseMarkdownToEntries('')).toEqual([]);
    expect(parseMarkdownToEntries('# only header\n')).toEqual([]);
    expect(parseMarkdownToEntries('\n\n\n')).toEqual([]);
  });

  it('scope 参数正确传递', () => {
    const content = `- test`;
    const entries = parseMarkdownToEntries(content, 'general');
    expect(entries[0].scope).toBe('general');
  });
});

// ============================================================================
// T8.4.2 + T8.4.3: migrateMarkdownFile 完整迁移
// ============================================================================

describe('T8.4.2+T8.4.3: migrateMarkdownFile', () => {
  it('读取 .md 文件并返回 JSON 字符串', async () => {
    const mdPath = path.join(tmpDir, 'memories.md');
    await fs.writeFile(mdPath, '# Project Memories\n\n- memory 1\n- memory 2', 'utf-8');

    const result = await Effect.runPromise(migrateMarkdownFile(mdPath, '/workspace'));

    const parsed = JSON.parse(result.json);
    expect(parsed.length).toBe(2);
    expect(parsed[0].content).toBe('memory 1');
    expect(parsed[1].content).toBe('memory 2');
    expect(result.count).toBe(2);
  });

  it('备份原 .md 文件为 .md.bak（T8.4.3）', async () => {
    const mdPath = path.join(tmpDir, 'memories.md');
    const originalContent = '# Project Memories\n\n- important memory';
    await fs.writeFile(mdPath, originalContent, 'utf-8');

    const result = await Effect.runPromise(migrateMarkdownFile(mdPath, '/workspace'));

    // 验证 .bak 文件已创建
    const backupExists = await fs
      .access(result.backupPath)
      .then(() => true)
      .catch(() => false);
    expect(backupExists).toBe(true);

    // 验证备份内容与原文件一致
    const backupContent = await fs.readFile(result.backupPath, 'utf-8');
    expect(backupContent).toBe(originalContent);
  });

  it('已存在 .bak 文件时不覆盖备份', async () => {
    const mdPath = path.join(tmpDir, 'memories.md');
    const bakPath = `${mdPath}.bak`;
    await fs.writeFile(mdPath, '# Project Memories\n\n- new content', 'utf-8');
    await fs.writeFile(bakPath, 'old backup content', 'utf-8');

    const result = await Effect.runPromise(migrateMarkdownFile(mdPath, '/workspace'));

    // backupPath 应为原 mdPath（未创建新备份）
    expect(result.backupPath).toBe(mdPath);
    // .bak 内容不变
    const backupContent = await fs.readFile(bakPath, 'utf-8');
    expect(backupContent).toBe('old backup content');
  });

  it('workspace_root 写入 JSON 条目（scope=project）', async () => {
    const mdPath = path.join(tmpDir, 'memories.md');
    await fs.writeFile(mdPath, '- test memory', 'utf-8');

    const result = await Effect.runPromise(migrateMarkdownFile(mdPath, '/my/workspace'));

    const parsed = JSON.parse(result.json);
    expect(parsed[0].workspace_root).toBe('/my/workspace');
  });

  it('不存在的文件路径抛 MemoryError', async () => {
    const badPath = path.join(tmpDir, 'nonexistent.md');
    await expect(Effect.runPromise(migrateMarkdownFile(badPath))).rejects.toThrow();
  });
});

// ============================================================================
// T8.4: migrateMarkdownDirectory 批量迁移
// ============================================================================

describe('T8.4: migrateMarkdownDirectory', () => {
  it('目录无 .md 文件时返回空结果', async () => {
    const result = await Effect.runPromise(migrateMarkdownDirectory(tmpDir, '/workspace'));
    expect(result.files.length).toBe(0);
    expect(result.totalCount).toBe(0);
  });

  it('目录有 memories.md 时迁移为 memories.json', async () => {
    const mdPath = path.join(tmpDir, 'memories.md');
    const jsonPath = path.join(tmpDir, 'memories.json');
    await fs.writeFile(mdPath, '# Project Memories\n\n- memory 1\n- memory 2', 'utf-8');

    const result = await Effect.runPromise(migrateMarkdownDirectory(tmpDir, '/workspace'));

    expect(result.files.length).toBe(1);
    expect(result.totalCount).toBe(2);
    expect(result.files[0].mdPath).toBe(mdPath);
    expect(result.files[0].jsonPath).toBe(jsonPath);

    // 验证 .json 文件已写入
    const jsonContent = await fs.readFile(jsonPath, 'utf-8');
    const parsed = JSON.parse(jsonContent);
    expect(parsed.length).toBe(2);
    expect(parsed[0].content).toBe('memory 1');
  });

  it('迁移后 .md.bak 备份存在', async () => {
    const mdPath = path.join(tmpDir, 'memories.md');
    const bakPath = `${mdPath}.bak`;
    await fs.writeFile(mdPath, '# Project Memories\n\n- backup test', 'utf-8');

    await Effect.runPromise(migrateMarkdownDirectory(tmpDir, '/workspace'));

    const bakExists = await fs
      .access(bakPath)
      .then(() => true)
      .catch(() => false);
    expect(bakExists).toBe(true);
  });
});
