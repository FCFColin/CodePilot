# 安全策略与模块协作约定

> 本文档固化 CodePilot CLI 的安全模型关键设计决策与模块间协作约定，
> 覆盖 SSRF 防护层校验差异、`validateUrlAgainstSsrf` 模块间协作约定、
> 以及 ProviderConfig.api_key Secret brand 保护策略。
>
> **关联问题**: audit-v2-report.md #66 / #82 / #83（P2/P3）
> **最后更新**: 2026-07-07
> **变更来源**: `.trae/specs/resolve-audit-v2-findings/tasks.md` T2.5

---

## 1. ProviderConfig.api_key Secret brand 保护（#66 — P2）

### 1.1 设计要点

`ProviderConfig.api_key` 采用 **双层保护**：

| 层级 | 机制 | 实现位置 | 作用 |
|---|---|---|---|
| 编译期 | `Schema.brand("Secret")` | `packages/core/src/config/schema.ts` `SecretBranded` | 类型 `SafeSecret & Brand<"Secret">` 与 `string` 不兼容，误将 `api_key` 传给 `string` 参数时编译失败 |
| 运行时 | `SafeSecret` 类 | `packages/core/src/config/schema.ts` `SafeSecret` (T2.3) | `toString()` / `toJSON()` / `util.inspect` 均返回 `[REDACTED]`，防止日志/错误信息泄露明文 |

### 1.2 与 T2.3 SecretStr 实现的关系

- **T2.3 (#18)**: 实现 `SafeSecret` 类的运行时保护（`SECRET_SYMBOL` 包装 + `toString`/`toJSON`/`inspect` 拦截）；当时判定 `Schema.brand` 非必需
- **T2.5 (#66)**: 在 `SecretStr` 基础上派生 `SecretBranded = SecretStr.pipe(Schema.brand("Secret"))`，附加编译期类型标记

两者并存不冲突：
- `SecretBranded` 的运行时值仍为 `SafeSecret` 实例（brand 仅类型层面）
- `getSecretValue()` / `getSecret()` 等访问路径不受影响
- 现有 T2.3 运行时保护测试全部保持通过

### 1.3 使用约定

- **声明字段**: 使用 `SecretBranded`（如 `ProviderConfig.api_key`）
- **构造明文**: 使用 `makeSecretBranded(value)` 或 `makeSecretStr(value)`
- **读取明文**: 使用 `getSecretValue(s)` 或 `s.getSecret()`
- **禁止**: 直接将 `api_key` 赋值给 `string` 类型变量（编译期拦截）

---

## 2. PinnedDnsNoResolveLive 校验差异（#82 — P3）

### 2.1 现状描述

`PinnedDnsService` 提供两个 Layer 实现，校验强度存在差异：

| 校验项 | `PinnedDnsLive`（生产） | `PinnedDnsNoResolveLive`（测试） |
|---|---|---|
| scheme 校验（http/https） | ✅ | ✅ |
| hostname 非空校验 | ✅ | ❌（依赖 URL 构造异常） |
| 端口白名单校验（默认 80/443） | ✅ | ❌ |
| DNS 解析 | ✅ 真实 `dns.promises.lookup` | ❌ 直接跳过 |
| 私有 IP 拦截 | ✅（解析后逐 IP 检查） | ❌（不解析，无 IP 可检查） |
| DNS 钉扎缓存（防 rebinding） | ✅（5 分钟 TTL） | ❌ |
| `validatePeerIp` | ✅ | ✅（纯函数，不依赖 DNS） |

### 2.2 差异来源与可接受性

**差异来源**：`PinnedDnsNoResolveLive` 定位为"测试用纯校验 Live"，避免单元测试依赖网络 DNS。
其 `validateUrlAgainstSsrf` 实现仅做 URL 解析 + scheme 校验，跳过端口白名单与 DNS 解析，
以保证测试在无网络环境下稳定运行。

**可接受性**（audit-v2 #82 判定）：
- 测试环境差异可接受，不影响生产安全
- `PinnedDnsNoResolveLive` 仅用于单元测试（`ssrf.test.ts`），不进入生产装配图
- 生产环境必须使用 `PinnedDnsLive`（在 CLI Layer / Provider 装配时注入）
- `validatePeerIp` 在两个版本中行为一致（纯函数，不依赖 DNS），可跨版本共用

### 2.3 维护约定

- **禁止** 将 `PinnedDnsNoResolveLive` 用于生产装配
- **禁止** 在 `PinnedDnsNoResolveLive` 中添加额外校验逻辑以"对齐" `PinnedDnsLive`（破坏测试稳定性）
- 若需新增校验项，应同时更新两版本，并在文档表格中补齐
- 真实 DNS 行为验证由 `ssrf-real.test.ts`（含网络 skip 守卫）覆盖

---

## 3. validateUrlAgainstSsrf 模块间协作约定（#83 — P3）

### 3.1 接口契约

```typescript
validateUrlAgainstSsrf(
  url: string,
  allowedPorts?: ReadonlySet<number>,
): Effect.Effect<void, SsrfError>
```

- **返回值**: `void`（仅校验，不返回 pinned IP）
- **副作用**: 调用 `doResolveAndPin(hostname)`，将解析结果写入 DNS 钉扎缓存
- **失败路径**: scheme 非法 / hostname 缺失 / 端口不在白名单 / 解析到私有 IP 时 `SsrfError`

### 3.2 TOCTOU 风险与协作约定

`validateUrlAgainstSsrf` **不返回 pinned IP**，这意味着上层 HTTP 客户端若仅调用
`validateUrlAgainstSsrf` 然后用原始 URL 发起请求，会在请求阶段触发**二次 DNS 解析**，
导致 TOCTOU（Time-of-check to time-of-use）风险：

```
T0: validateUrlAgainstSsrf("https://evil.example.com")
    → DNS 解析返回公网 IP 93.184.216.34（通过校验，写入钉扎缓存）
T1: HTTP 客户端用原始 URL 发起请求
    → 若 HTTP 客户端不读取钉扎缓存，会重新 DNS 解析
    → 攻击者此时切换 DNS 到 127.0.0.1（DNS rebinding）
    → 请求实际发往 127.0.0.1（SSRF 成功）
```

### 3.3 上层 HTTP 客户端协作约定

为防止上述 TOCTOU 攻击，**上层 HTTP 客户端必须**：

1. **调用 `validateUrlAgainstSsrf` 完成校验**（scheme / port / 私有 IP 拦截）
2. **再调用 `resolveAndPin(hostname)` 获取已钉扎的 IP 列表**
   - 此时返回的是缓存中的公网 IP（T0 时刻解析的结果），不会触发重新解析
3. **使用 pinned IP 构造请求**，并将 `Host` header 设为原始 hostname
   - 参考 Python 端 `_PinnedDNSResolver`（`web_fetch.py:61-116`）的实现模式
   - 即：请求 URL 替换为 `http://<pinned-ip>/...`，Host header 保留原始域名

```typescript
// 正确协作模式（伪代码）
const { hostname } = new URL(url)
yield* ssrf.validateUrlAgainstSsrf(url)        // T0: 校验 + 钉扎
const pinnedIps = yield* ssrf.resolveAndPin(hostname)  // 读取缓存 pinned IP
// 用 pinnedIps[0] 构造请求，Host header 设为 hostname
```

### 3.4 现状与待办

- **当前状态**: TS 端 HTTP 客户端（`packages/core/src/provider/`）尚未实现 pinned IP 注入
  （Python 端 `_PinnedDNSResolver` 自定义 httpx transport 的 TS 等价物未迁移）
- **风险接受**: audit-v2 #83 判定为 P3 提示，当前 Provider 主要连接已知公网 LLM API
  （sensenova / xunfei / deepseek），DNS rebinding 攻击面有限
- **后续修复**: 迁移 Python 端 `_PinnedDNSResolver` 自定义 transport 到 TS 端，
  在 Provider HTTP 客户端中注入 pinned IP，闭环 TOCTOU 防护
  （归入 `resolve-recorded-tech-debt` 或后续 spec 跟踪）

---

## 4. 相关文件索引

| 文件 | 职责 |
|---|---|
| `packages/core/src/config/schema.ts` | `SafeSecret` / `SecretStr` / `SecretBranded` 定义；`ProviderConfig.api_key` 字段 |
| `packages/core/src/security/ssrf.ts` | `PinnedDnsService` / `PinnedDnsLive` / `PinnedDnsNoResolveLive` 实现 |
| `packages/core/src/security/types.ts` | `SsrfError` TaggedError 定义 |
| `packages/core/src/security/__tests__/ssrf.test.ts` | NoResolve 版本单元测试（无网络依赖） |
| `packages/core/src/security/__tests__/ssrf-real.test.ts` | Live 版本真实 DNS 测试（含网络 skip 守卫） |
| `packages/core/src/config/__tests__/config.test.ts` | SecretStr / SecretBranded 运行时保护测试 |
| `docs/migration/sections/T1.4-security-context.md` | 安全模块迁移调研（含 Python `_PinnedDNSResolver` 参考） |

---

## 5. 变更历史

| 日期 | 变更 | 来源 |
|---|---|---|
| 2026-07-07 | 初始创建：#66 SecretBranded 落地 + #82 NoResolve 差异文档化 + #83 协作约定文档化 | T2.5 |
