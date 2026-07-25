// sidecar-token-p1.test.ts — P1-3 Sidecar IPC Token 测试
//
// 验证点:
//   1. token 生成: randomBytes(32).toString('hex') → 64 hex 字符
//   2. 无 Authorization header 请求被 checkAuth 拒绝（password 非空时）
//   3. 有效 token（Basic base64(:token)）请求被 checkAuth 接受
//   4. token 不落盘: sidecar-entry.ts 无 fs.writeFile 写 token 的代码
//   5. sidecar-client token 全局状态管理: setSidecarToken/getSidecarToken/clearSidecarEndpoint

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { checkAuth } from '@codepilot/core';
import {
  setSidecarClient,
  setSidecarToken,
  getSidecarToken,
  getSidecarEndpoint,
  clearSidecarEndpoint,
} from '../sidecar-client';

// ── 辅助: 构造 mock IncomingMessage（checkAuth 仅读 req.headers.authorization）──
function mockReq(headers: Record<string, string | undefined> = {}): IncomingMessage {
  return { headers } as unknown as IncomingMessage;
}

// ── 辅助: 生成与 sidecar-entry.ts 一致格式的 token ──
function generateToken(): string {
  return randomBytes(32).toString('hex');
}

// ── 辅助: 构造 Basic Auth header（与 http-client.ts HttpClient 一致: base64(:token)）──
function basicAuthHeader(token: string): string {
  return `Basic ${Buffer.from(`:${token}`).toString('base64')}`;
}

describe('P1-3 Sidecar IPC Token', () => {
  describe('token 生成格式', () => {
    it('randomBytes(32).toString("hex") 生成长度 64 的 hex 字符串', () => {
      const token = generateToken();
      expect(token).toHaveLength(64);
      expect(token).toMatch(/^[0-9a-f]{64}$/);
    });

    it('每次生成的 token 不同（随机性）', () => {
      const tokens = new Set<string>();
      for (let i = 0; i < 100; i++) tokens.add(generateToken());
      expect(tokens.size).toBe(100);
    });

    it('sidecar-entry.ts 使用 randomBytes(32).toString("hex") 生成 token', () => {
      const entryPath = join(__dirname, '..', 'sidecar-entry.ts');
      const src = readFileSync(entryPath, 'utf-8');
      expect(src).toContain("randomBytes(32).toString('hex')");
      expect(src).toContain('SIDECAR_TOKEN');
    });
  });

  describe('checkAuth — HTTP Server Basic Auth 守卫', () => {
    it('password 为 undefined 时放行所有请求（向后兼容）', () => {
      const req = mockReq({});
      expect(checkAuth(req, undefined)).toBe(true);
    });

    it('password 非空时拒绝无 Authorization header 的请求', () => {
      const token = generateToken();
      const req = mockReq({});
      expect(checkAuth(req, token)).toBe(false);
    });

    it('password 非空时拒绝非 Basic 格式的 Authorization header', () => {
      const token = generateToken();
      const req = mockReq({ authorization: `Bearer ${token}` });
      expect(checkAuth(req, token)).toBe(false);
    });

    it('password 非空时拒绝错误 token 的 Basic 请求', () => {
      const token = generateToken();
      const wrongToken = generateToken();
      const req = mockReq({ authorization: basicAuthHeader(wrongToken) });
      expect(checkAuth(req, token)).toBe(false);
    });

    it('password 非空时接受正确 token 的 Basic 请求（base64(:token) 格式）', () => {
      const token = generateToken();
      const req = mockReq({ authorization: basicAuthHeader(token) });
      expect(checkAuth(req, token)).toBe(true);
    });

    it('接受 base64(user:token) 格式（user 部分被忽略）', () => {
      const token = generateToken();
      const auth = `Basic ${Buffer.from(`sidecar:${token}`).toString('base64')}`;
      const req = mockReq({ authorization: auth });
      expect(checkAuth(req, token)).toBe(true);
    });

    it('使用 timingSafeEqual 比较（长度不同时拒绝）', () => {
      const token = generateToken();
      const shortReq = mockReq({
        authorization: `Basic ${Buffer.from(':short').toString('base64')}`,
      });
      expect(checkAuth(shortReq, token)).toBe(false);
    });
  });

  describe('token 不落盘验证', () => {
    it('sidecar-entry.ts 不含 fs.writeFile 写 token 的代码', () => {
      const entryPath = join(__dirname, '..', 'sidecar-entry.ts');
      const src = readFileSync(entryPath, 'utf-8');
      // token 仅存内存 const，不应通过 fs 写入磁盘
      expect(src).not.toMatch(/writeFile.*token|token.*writeFile/i);
      expect(src).not.toMatch(/writeFileSync.*token|token.*writeFileSync/i);
      // SIDECAR_TOKEN 声明为 const（内存），不涉及 fs 持久化
      expect(src).toMatch(/const SIDECAR_TOKEN/);
    });

    it('sidecar-entry.ts 不导入 fs 的 writeFile 相关 API', () => {
      const entryPath = join(__dirname, '..', 'sidecar-entry.ts');
      const src = readFileSync(entryPath, 'utf-8');
      // 仅允许 randomBytes 导入，不允许 fs.writeFile
      expect(src).not.toContain('writeFileSync');
      expect(src).not.toMatch(/from\s+['"]node:fs['"]/);
    });
  });

  describe('sidecar-client token 全局状态管理', () => {
    beforeEach(() => {
      clearSidecarEndpoint();
    });
    afterEach(() => {
      clearSidecarEndpoint();
    });

    it('初始状态 getSidecarToken 返回 null', () => {
      expect(getSidecarToken()).toBeNull();
    });

    it('setSidecarToken 存储 token 后 getSidecarToken 返回该值', () => {
      const token = generateToken();
      setSidecarToken(token);
      expect(getSidecarToken()).toBe(token);
    });

    it('setSidecarToken(null) 清除 token', () => {
      const token = generateToken();
      setSidecarToken(token);
      setSidecarToken(null);
      expect(getSidecarToken()).toBeNull();
    });

    it('setSidecarToken 同步更新 getSidecarEndpoint().password', () => {
      const token = generateToken();
      setSidecarToken(token);
      expect(getSidecarEndpoint().password).toBe(token);
    });

    it('clearSidecarEndpoint 重置 token 为 null', () => {
      const token = generateToken();
      setSidecarToken(token);
      clearSidecarEndpoint();
      expect(getSidecarToken()).toBeNull();
      expect(getSidecarEndpoint().password).toBeNull();
    });

    it('setSidecarClient(null) 重置 token 为 null', () => {
      const token = generateToken();
      setSidecarToken(token);
      setSidecarClient(null);
      expect(getSidecarToken()).toBeNull();
    });
  });

  describe('ready event payload 携带 token', () => {
    it('sidecar-entry.ts 的 readyEvent payload 包含 token 字段', () => {
      const entryPath = join(__dirname, '..', 'sidecar-entry.ts');
      const src = readFileSync(entryPath, 'utf-8');
      expect(src).toMatch(/token:\s*SIDECAR_TOKEN/);
      expect(src).toMatch(/password:\s*SIDECAR_TOKEN/);
    });

    it('sidecar-entry.ts 的 readyEvent payload 包含 otlp 字段（P1-4 合并）', () => {
      const entryPath = join(__dirname, '..', 'sidecar-entry.ts');
      const src = readFileSync(entryPath, 'utf-8');
      expect(src).toMatch(/otlp:\s*\{/);
    });
  });
});
