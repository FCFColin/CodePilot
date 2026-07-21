// settings-merger.test.ts — P7-6: Settings 5 层合并测试
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect } from 'effect';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';
import * as nodeCrypto from 'node:crypto';
import {
  SettingsMergeError,
  SETTINGS_PRIORITY,
  loadSettingsLayer,
  mergeSettings,
  resolveSettings,
  type SettingsLayer,
} from '../settings-merger';

// ============================================================================
// 临时目录辅助
// ============================================================================

let tmpDir: string;

beforeEach(async () => {
  tmpDir = nodePath.join(nodeOs.tmpdir(), `cp-settings-${nodeCrypto.randomUUID()}`);
  await nodeFs.mkdir(tmpDir, { recursive: true });
});

afterEach(async () => {
  await nodeFs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
});

const writeJson = async (filePath: string, data: unknown): Promise<void> => {
  await nodeFs.mkdir(nodePath.dirname(filePath), { recursive: true });
  await nodeFs.writeFile(filePath, JSON.stringify(data));
};

const runEffect = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect);

// ============================================================================
// loadSettingsLayer
// ============================================================================

describe('loadSettingsLayer', () => {
  it('文件存在时返回 SettingsLayer', async () => {
    const p = nodePath.join(tmpDir, 's.json');
    await writeJson(p, { theme: 'dark' });
    const layer = await runEffect(loadSettingsLayer(p, 'userSettings', 1));
    expect(layer).not.toBeNull();
    expect(layer!.source).toBe('userSettings');
    expect(layer!.priority).toBe(1);
    expect(layer!.data).toEqual({ theme: 'dark' });
  });

  it('文件不存在时返回 null（不报错）', async () => {
    const p = nodePath.join(tmpDir, 'missing.json');
    const layer = await runEffect(loadSettingsLayer(p, 'userSettings', 1));
    expect(layer).toBeNull();
  });

  it('空文件返回 null', async () => {
    const p = nodePath.join(tmpDir, 'empty.json');
    await nodeFs.writeFile(p, '   \n  ');
    const layer = await runEffect(loadSettingsLayer(p, 'userSettings', 1));
    expect(layer).toBeNull();
  });

  it('无效 JSON 抛出 SettingsMergeError', async () => {
    const p = nodePath.join(tmpDir, 'bad.json');
    await nodeFs.writeFile(p, '{ not valid json }');
    const result = await Effect.runPromise(Effect.either(loadSettingsLayer(p, 'userSettings', 1)));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(SettingsMergeError);
      expect(result.left.message).toContain(p);
    }
  });
});

// ============================================================================
// mergeSettings — 合并策略
// ============================================================================

describe('mergeSettings', () => {
  it('空层数组返回空对象', () => {
    expect(mergeSettings([])).toEqual({});
  });

  it('单层直接返回数据（深拷贝语义）', () => {
    const layers: SettingsLayer[] = [
      { source: 'userSettings', priority: 1, data: { a: 1, b: { c: 2 } } },
    ];
    expect(mergeSettings(layers)).toEqual({ a: 1, b: { c: 2 } });
  });

  it('基本类型：高优先级覆盖低优先级', () => {
    const layers: SettingsLayer[] = [
      { source: 'userSettings', priority: 1, data: { theme: 'light', port: 3000 } },
      { source: 'policySettings', priority: 5, data: { theme: 'dark' } },
    ];
    expect(mergeSettings(layers)).toEqual({ theme: 'dark', port: 3000 });
  });

  it('对象：递归合并（非整体替换）', () => {
    const layers: SettingsLayer[] = [
      {
        source: 'userSettings',
        priority: 1,
        data: { ui: { theme: 'light', font: 'mono' } },
      },
      {
        source: 'projectSettings',
        priority: 2,
        data: { ui: { theme: 'dark' } },
      },
    ];
    // theme 被覆盖，font 保留
    expect(mergeSettings(layers)).toEqual({ ui: { theme: 'dark', font: 'mono' } });
  });

  it('数组：concat + 去重', () => {
    const layers: SettingsLayer[] = [
      {
        source: 'userSettings',
        priority: 1,
        data: { allowed_dirs: ['/a', '/b'] },
      },
      {
        source: 'projectSettings',
        priority: 2,
        data: { allowed_dirs: ['/b', '/c'] },
      },
    ];
    expect(mergeSettings(layers)).toEqual({ allowed_dirs: ['/a', '/b', '/c'] });
  });

  it('数组对象元素去重', () => {
    const layers: SettingsLayer[] = [
      {
        source: 'userSettings',
        priority: 1,
        data: { servers: [{ name: 'a' }, { name: 'b' }] },
      },
      {
        source: 'projectSettings',
        priority: 2,
        data: { servers: [{ name: 'b' }, { name: 'c' }] },
      },
    ];
    expect(mergeSettings(layers)).toEqual({
      servers: [{ name: 'a' }, { name: 'b' }, { name: 'c' }],
    });
  });

  it('null 值不覆盖已有值', () => {
    const layers: SettingsLayer[] = [
      { source: 'userSettings', priority: 1, data: { theme: 'light', port: 3000 } },
      { source: 'projectSettings', priority: 2, data: { theme: null } },
    ];
    // theme 保持 "light"，不被 null 覆盖
    expect(mergeSettings(layers)).toEqual({ theme: 'light', port: 3000 });
  });

  it('undefined 值不覆盖已有值', () => {
    const layers: SettingsLayer[] = [
      { source: 'userSettings', priority: 1, data: { theme: 'light' } },
      // 通过 as 断言构造含 undefined 的 data（JSON 中无 undefined，但运行时可能存在）
      {
        source: 'projectSettings',
        priority: 2,
        data: { theme: undefined } as unknown as Record<string, unknown>,
      },
    ];
    expect(mergeSettings(layers)).toEqual({ theme: 'light' });
  });

  it('null 值不覆盖嵌套对象已有值', () => {
    const layers: SettingsLayer[] = [
      { source: 'userSettings', priority: 1, data: { ui: { theme: 'light', font: 'mono' } } },
      { source: 'projectSettings', priority: 2, data: { ui: { theme: null, size: 14 } } },
    ];
    // theme 保持 "light"，size 新增
    expect(mergeSettings(layers)).toEqual({ ui: { theme: 'light', font: 'mono', size: 14 } });
  });

  it('多层嵌套对象递归合并', () => {
    const layers: SettingsLayer[] = [
      {
        source: 'userSettings',
        priority: 1,
        data: { a: { b: { c: 1, d: 2 } } },
      },
      {
        source: 'projectSettings',
        priority: 2,
        data: { a: { b: { c: 10 } } },
      },
    ];
    expect(mergeSettings(layers)).toEqual({ a: { b: { c: 10, d: 2 } } });
  });

  it('层数组顺序无关（按 priority 排序）', () => {
    // 故意逆序传入
    const reversed: SettingsLayer[] = [
      { source: 'policySettings', priority: 5, data: { theme: 'dark' } },
      { source: 'userSettings', priority: 1, data: { theme: 'light' } },
    ];
    const ordered: SettingsLayer[] = [
      { source: 'userSettings', priority: 1, data: { theme: 'light' } },
      { source: 'policySettings', priority: 5, data: { theme: 'dark' } },
    ];
    expect(mergeSettings(reversed)).toEqual(mergeSettings(ordered));
  });
});

// ============================================================================
// resolveSettings — 5 层优先级集成
// ============================================================================

describe('resolveSettings', () => {
  it('5 层全缺失时返回空设置', async () => {
    const result = await runEffect(resolveSettings({ cwd: tmpDir }));
    expect(result.settings).toEqual({});
    expect(result.sources).toHaveLength(0);
  });

  it('单层存在时加载该层', async () => {
    const userPath = nodePath.join(tmpDir, 'user.json');
    await writeJson(userPath, { theme: 'light' });
    const result = await runEffect(
      resolveSettings({
        cwd: tmpDir,
        paths: {
          userSettings: userPath,
          projectSettings: nodePath.join(tmpDir, 'no-project.json'),
          localSettings: nodePath.join(tmpDir, 'no-local.json'),
          policySettings: nodePath.join(tmpDir, 'no-policy.json'),
        },
      }),
    );
    expect(result.settings).toEqual({ theme: 'light' });
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].source).toBe('userSettings');
  });

  it('5 层优先级：policy > flag > local > project > user', async () => {
    const userPath = nodePath.join(tmpDir, 'user.json');
    const projectPath = nodePath.join(tmpDir, 'project.json');
    const localPath = nodePath.join(tmpDir, 'local.json');
    const policyPath = nodePath.join(tmpDir, 'policy.json');

    await writeJson(userPath, { theme: 'user-theme', port: 1000, level: 'low' });
    await writeJson(projectPath, { theme: 'project-theme', port: 2000 });
    await writeJson(localPath, { theme: 'local-theme' });
    await writeJson(policyPath, { port: 9999, level: 'high' });

    const result = await runEffect(
      resolveSettings({
        cwd: tmpDir,
        flagSettings: { theme: 'flag-theme' },
        paths: {
          userSettings: userPath,
          projectSettings: projectPath,
          localSettings: localPath,
          policySettings: policyPath,
        },
      }),
    );

    // theme: user(1) < project(2) < local(3) < flag(4), policy 未设 → flag 胜出
    expect(result.settings.theme).toBe('flag-theme');
    // port: user(1) < project(2) < policy(5), flag/local 未设 → policy 胜出
    expect(result.settings.port).toBe(9999);
    // level: user(1) < policy(5) → policy 胜出
    expect(result.settings.level).toBe('high');

    // 5 层全部加载
    expect(result.sources).toHaveLength(5);
    // sources 按 priority 升序
    const priorities = result.sources.map((s) => s.priority);
    expect(priorities).toEqual([1, 2, 3, 4, 5]);
  });

  it('flagSettings 为文件路径时加载文件', async () => {
    const flagPath = nodePath.join(tmpDir, 'flag.json');
    await writeJson(flagPath, { theme: 'flag-from-file' });
    const userPath = nodePath.join(tmpDir, 'user.json');
    await writeJson(userPath, { theme: 'user-theme' });

    const result = await runEffect(
      resolveSettings({
        cwd: tmpDir,
        flagSettings: flagPath,
        paths: {
          userSettings: userPath,
          projectSettings: nodePath.join(tmpDir, 'no-project.json'),
          localSettings: nodePath.join(tmpDir, 'no-local.json'),
          policySettings: nodePath.join(tmpDir, 'no-policy.json'),
        },
      }),
    );
    // flag (priority 4) 覆盖 user (priority 1)
    expect(result.settings.theme).toBe('flag-from-file');
    expect(result.sources).toHaveLength(2);
  });

  it('flagSettings 内联对象覆盖 project 但被 policy 覆盖', async () => {
    const projectPath = nodePath.join(tmpDir, 'project.json');
    const policyPath = nodePath.join(tmpDir, 'policy.json');
    await writeJson(projectPath, { theme: 'project-theme' });
    await writeJson(policyPath, { theme: 'policy-theme' });

    const result = await runEffect(
      resolveSettings({
        cwd: tmpDir,
        flagSettings: { theme: 'flag-theme' },
        paths: {
          userSettings: nodePath.join(tmpDir, 'no-user.json'),
          projectSettings: projectPath,
          localSettings: nodePath.join(tmpDir, 'no-local.json'),
          policySettings: policyPath,
        },
      }),
    );
    // policy (5) > flag (4) > project (2)
    expect(result.settings.theme).toBe('policy-theme');
  });

  it('缺失的层自动跳过', async () => {
    const onlyProject = nodePath.join(tmpDir, 'project.json');
    await writeJson(onlyProject, { theme: 'project' });

    const result = await runEffect(
      resolveSettings({
        cwd: tmpDir,
        paths: {
          userSettings: nodePath.join(tmpDir, 'no-user.json'),
          projectSettings: onlyProject,
          localSettings: nodePath.join(tmpDir, 'no-local.json'),
          policySettings: nodePath.join(tmpDir, 'no-policy.json'),
        },
      }),
    );
    expect(result.settings).toEqual({ theme: 'project' });
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].source).toBe('projectSettings');
  });

  it('数组跨层 concat + 去重', async () => {
    const userPath = nodePath.join(tmpDir, 'user.json');
    const projectPath = nodePath.join(tmpDir, 'project.json');
    await writeJson(userPath, { allowed_dirs: ['/home', '/tmp'] });
    await writeJson(projectPath, { allowed_dirs: ['/tmp', '/workspace'] });

    const result = await runEffect(
      resolveSettings({
        cwd: tmpDir,
        paths: {
          userSettings: userPath,
          projectSettings: projectPath,
          localSettings: nodePath.join(tmpDir, 'no-local.json'),
          policySettings: nodePath.join(tmpDir, 'no-policy.json'),
        },
      }),
    );
    expect(result.settings.allowed_dirs).toEqual(['/home', '/tmp', '/workspace']);
  });

  it('对象跨层递归合并', async () => {
    const userPath = nodePath.join(tmpDir, 'user.json');
    const projectPath = nodePath.join(tmpDir, 'project.json');
    await writeJson(userPath, { ui: { theme: 'light', font: 'mono' } });
    await writeJson(projectPath, { ui: { theme: 'dark', size: 14 } });

    const result = await runEffect(
      resolveSettings({
        cwd: tmpDir,
        paths: {
          userSettings: userPath,
          projectSettings: projectPath,
          localSettings: nodePath.join(tmpDir, 'no-local.json'),
          policySettings: nodePath.join(tmpDir, 'no-policy.json'),
        },
      }),
    );
    expect(result.settings.ui).toEqual({ theme: 'dark', font: 'mono', size: 14 });
  });

  it('无效 JSON 文件抛出 SettingsMergeError', async () => {
    const badPath = nodePath.join(tmpDir, 'bad.json');
    await nodeFs.writeFile(badPath, '{ broken');

    const result = await Effect.runPromise(
      Effect.either(
        resolveSettings({
          cwd: tmpDir,
          paths: {
            userSettings: badPath,
            projectSettings: nodePath.join(tmpDir, 'no-project.json'),
            localSettings: nodePath.join(tmpDir, 'no-local.json'),
            policySettings: nodePath.join(tmpDir, 'no-policy.json'),
          },
        }),
      ),
    );
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(SettingsMergeError);
    }
  });
});

// ============================================================================
// SETTINGS_PRIORITY 常量
// ============================================================================

describe('SETTINGS_PRIORITY', () => {
  it('5 层优先级严格递增', () => {
    expect(SETTINGS_PRIORITY.userSettings).toBeLessThan(SETTINGS_PRIORITY.projectSettings);
    expect(SETTINGS_PRIORITY.projectSettings).toBeLessThan(SETTINGS_PRIORITY.localSettings);
    expect(SETTINGS_PRIORITY.localSettings).toBeLessThan(SETTINGS_PRIORITY.flagSettings);
    expect(SETTINGS_PRIORITY.flagSettings).toBeLessThan(SETTINGS_PRIORITY.policySettings);
  });

  it('policySettings 优先级最高', () => {
    const max = Math.max(...Object.values(SETTINGS_PRIORITY));
    expect(SETTINGS_PRIORITY.policySettings).toBe(max);
  });

  it('userSettings 优先级最低', () => {
    const min = Math.min(...Object.values(SETTINGS_PRIORITY));
    expect(SETTINGS_PRIORITY.userSettings).toBe(min);
  });
});
