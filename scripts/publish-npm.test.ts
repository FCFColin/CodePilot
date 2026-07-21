// scripts/publish-npm.test.ts
// 测试 npm 发布脚本的纯函数逻辑

import { describe, expect, it } from 'bun:test';
import { parsePublishArgs, parseSemver, bumpVersion, type BumpType } from './publish-npm';

// ============================================================================
// parsePublishArgs
// ============================================================================

describe('parsePublishArgs', () => {
  it('应返回默认值 (无参数)', () => {
    const args = parsePublishArgs([]);
    expect(args.dryRun).toBe(false);
    expect(args.tag).toBe('latest');
    expect(args.bump).toBeUndefined();
    expect(args.skipBuild).toBe(false);
    expect(args.skipTest).toBe(false);
    expect(args.packageDir).toBe('packages/cli');
    expect(args.help).toBe(false);
  });

  it('应解析 --dry-run', () => {
    const args = parsePublishArgs(['--dry-run']);
    expect(args.dryRun).toBe(true);
  });

  it('应解析 --tag <name>', () => {
    const args = parsePublishArgs(['--tag', 'beta']);
    expect(args.tag).toBe('beta');
  });

  it('应解析 --bump patch', () => {
    const args = parsePublishArgs(['--bump', 'patch']);
    expect(args.bump).toBe('patch');
  });

  it('应解析 --bump minor', () => {
    const args = parsePublishArgs(['--bump', 'minor']);
    expect(args.bump).toBe('minor');
  });

  it('应解析 --bump major', () => {
    const args = parsePublishArgs(['--bump', 'major']);
    expect(args.bump).toBe('major');
  });

  it('应解析 --skip-build', () => {
    const args = parsePublishArgs(['--skip-build']);
    expect(args.skipBuild).toBe(true);
  });

  it('应解析 --skip-test', () => {
    const args = parsePublishArgs(['--skip-test']);
    expect(args.skipTest).toBe(true);
  });

  it('应解析 --package <dir>', () => {
    const args = parsePublishArgs(['--package', 'packages/core']);
    expect(args.packageDir).toBe('packages/core');
  });

  it('应解析 -h 和 --help', () => {
    expect(parsePublishArgs(['-h']).help).toBe(true);
    expect(parsePublishArgs(['--help']).help).toBe(true);
  });

  it('应同时解析多个选项', () => {
    const args = parsePublishArgs([
      '--dry-run',
      '--tag',
      'beta',
      '--bump',
      'minor',
      '--skip-test',
      '--package',
      'packages/tui',
    ]);
    expect(args.dryRun).toBe(true);
    expect(args.tag).toBe('beta');
    expect(args.bump).toBe('minor');
    expect(args.skipTest).toBe(true);
    expect(args.skipBuild).toBe(false);
    expect(args.packageDir).toBe('packages/tui');
  });

  it('应在 --tag 缺少值时抛出错误', () => {
    expect(() => parsePublishArgs(['--tag'])).toThrow('需要一个值');
  });

  it('应在 --bump 缺少值时抛出错误', () => {
    expect(() => parsePublishArgs(['--bump'])).toThrow('需要一个值');
  });

  it('应在 --bump 值无效时抛出错误', () => {
    expect(() => parsePublishArgs(['--bump', 'invalid'])).toThrow('仅支持 patch | minor | major');
  });

  it('应在 --package 缺少值时抛出错误', () => {
    expect(() => parsePublishArgs(['--package'])).toThrow('需要一个值');
  });

  it('应在未知选项时抛出错误', () => {
    expect(() => parsePublishArgs(['--unknown'])).toThrow('未知选项');
  });
});

// ============================================================================
// parseSemver
// ============================================================================

describe('parseSemver', () => {
  it('应解析标准 semver', () => {
    expect(parseSemver('1.2.3')).toEqual([1, 2, 3, undefined]);
  });

  it('应解析带预发布后缀的 semver', () => {
    expect(parseSemver('1.0.0-beta.1')).toEqual([1, 0, 0, 'beta.1']);
  });

  it('应解析 0.0.0', () => {
    expect(parseSemver('0.0.0')).toEqual([0, 0, 0, undefined]);
  });

  it('应解析大版本号', () => {
    expect(parseSemver('10.20.30')).toEqual([10, 20, 30, undefined]);
  });

  it('应在无效版本时返回 null', () => {
    expect(parseSemver('invalid')).toBeNull();
  });

  it('应在缺失补丁号时返回 null', () => {
    expect(parseSemver('1.2')).toBeNull();
  });

  it('应在含字母的版本号时返回 null', () => {
    expect(parseSemver('1.2.3a')).toBeNull();
  });
});

// ============================================================================
// bumpVersion
// ============================================================================

describe('bumpVersion', () => {
  it('patch 升级: 1.2.3 → 1.2.4', () => {
    expect(bumpVersion('1.2.3', 'patch')).toBe('1.2.4');
  });

  it('minor 升级: 1.2.3 → 1.3.0', () => {
    expect(bumpVersion('1.2.3', 'minor')).toBe('1.3.0');
  });

  it('major 升级: 1.2.3 → 2.0.0', () => {
    expect(bumpVersion('1.2.3', 'major')).toBe('2.0.0');
  });

  it('patch 升级: 0.1.0 → 0.1.1', () => {
    expect(bumpVersion('0.1.0', 'patch')).toBe('0.1.1');
  });

  it('minor 升级: 0.1.0 → 0.2.0', () => {
    expect(bumpVersion('0.1.0', 'minor')).toBe('0.2.0');
  });

  it('major 升级: 0.1.0 → 1.0.0', () => {
    expect(bumpVersion('0.1.0', 'major')).toBe('1.0.0');
  });

  it('patch 升级应正确处理进位: 1.2.9 → 1.2.10', () => {
    expect(bumpVersion('1.2.9', 'patch')).toBe('1.2.10');
  });

  it('minor 升级应正确处理进位: 1.9.3 → 1.10.0', () => {
    expect(bumpVersion('1.9.3', 'minor')).toBe('1.10.0');
  });

  it('major 升级应正确处理进位: 9.2.3 → 10.0.0', () => {
    expect(bumpVersion('9.2.3', 'major')).toBe('10.0.0');
  });

  it('升级时清除预发布后缀: 1.0.0-beta.1 → patch → 1.0.1', () => {
    expect(bumpVersion('1.0.0-beta.1', 'patch')).toBe('1.0.1');
  });

  it('升级时清除预发布后缀: 1.0.0-beta.1 → minor → 1.1.0', () => {
    expect(bumpVersion('1.0.0-beta.1', 'minor')).toBe('1.1.0');
  });

  it('应在无效版本号时抛出错误', () => {
    expect(() => bumpVersion('invalid', 'patch')).toThrow('无效的 semver 版本号');
  });

  it('应支持所有 BumpType 值', () => {
    const types: BumpType[] = ['patch', 'minor', 'major'];
    for (const t of types) {
      const result = bumpVersion('1.0.0', t);
      expect(result).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });
});
