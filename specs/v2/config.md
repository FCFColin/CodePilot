# Config Spec

## Why
CodePilot 配置系统需统一 Pydantic → Effect Schema 迁移后的契约：加载优先级、SecretStr 运行时保护、ConfigOverrideStore 运行时覆盖、fail-fast 校验。消除"配置来自文件/ENV/CLI/runtime"四源歧义。

## What Changes
- **已实现**：`ConfigManager`（`Context.Tag("ConfigManager")`）— `load / validate / getCurrent / set / update / getOverrides / listKeys`。
- **已实现**：加载优先级从高到低 — `CLI 参数 > 环境变量 > 配置文件(JSON/YAML) > 内置默认值`。
- **已实现**：`ConfigOverrideStore`（`Context.Tag("ConfigOverrideStore")`）— `set / setMany / list / clear / clearByPrefix`，管理 `set/update` 写入的运行时覆盖（`source: cli / env / runtime / test`）。
- **已实现**：`Config` 顶层 Schema — `providers / provider / security / context / ui / git / hooks / repomap / agent / agents / mcp_servers / compaction / permissions`。
- **已实现**：`SecretStr`（`SafeSecret` 类）— Symbol 包装敏感值，`toString / toJSON / inspect` 均返回 `[REDACTED]`；`SecretBranded` 附加 `Schema.brand("Secret")` 编译期标记。
- **已实现**：`ProviderConfig` — `type / api_key(SecretBranded) / base_url / model / max_tokens / temperature / top_p / stream / thinking / connect_timeout / request_timeout`。
- **已实现**：内置 `DEFAULT_PROVIDERS`（sensenova / xunfei / deepseek 三家国产 OpenAI 兼容）。
- **已实现**：`PermissionsConfig` — `rules: PermissionRuleSchema[] / auto_approve_read / auto_mode`，`PermissionRuleSchema` 含 `permission / pattern / action(allow|ask|deny)`。
- **已实现**：`CompactionConfigSchema` — `enabled / threshold / target_ratio / preserve_recent_turns / strategy(summary|truncate|hybrid)`。
- **已实现**：`ConfigValidationError`（`Schema.TaggedError`）覆盖加载/校验失败。
- **部分实现**：配置文件发现仅支持 `.codepilot.yml` / `.codepilot.env` / `~/.config/codepilot/config.yml`，未实现 ancestor 目录向上搜索与 `.codepilot/` 配置目录。
- **未实现 / Future**：JSON Schema `$schema` 编辑器校验、配置文档 hot-reload、organization-managed policy、`.codepilot/` 嵌套配置目录。

## Impact
- `api_key` 字段类型为 `SafeSecret & Brand<"Secret">`，误传 `string` 给 `api_key` 参数编译失败。
- `set("providers.openai.model", "gpt-4")` 通过点路径写入 `ConfigOverrideStore`，`getCurrent` 应用覆盖后返回。
- `ENV_PREFIX = "CODEPILOT_"`，`ENV_NESTED_DELIMITER = "__"`（如 `CODEPILOT_PROVIDER=sensenova`）。

## ADDED Requirements

### Requirement: SecretStr 运行时保护
`SafeSecret` 类通过 Symbol key 存放明文，`toString() / toJSON() / [inspect.custom]()` 必须返回 `"[REDACTED]"`，覆盖字符串拼接、模板字符串、`JSON.stringify`、`console.log` 四条泄露路径。

#### Scenario: 字符串拼接不泄露
- Given `const key = makeSecretStr("sk-abc123")`
- When 执行 `"key=" + key`
- Then 结果为 `"key=[REDACTED]"`

#### Scenario: 编译期 brand 拦截
- Given 函数签名 `f(apiKey: SecretBranded)`
- When 调用 `f("plain-string")`
- Then TypeScript 编译失败（`string` 与 `SafeSecret & Brand<"Secret">` 不兼容）

### Requirement: ConfigOverrideStore 点路径覆盖
`set(key, value)` 记录到 `ConfigOverrideStore`；`getCurrent` 应用所有覆盖后返回新 `Config` 对象；`clearByPrefix("providers.")` 清除所有 provider 覆盖。

#### Scenario: 运行时切换 provider
- Given 已加载 Config，`provider="sensenova"`
- When 调用 `set("provider", "deepseek")`
- Then `getCurrent()` 返回 `provider="deepseek"`，`getOverrides()` 含 `{ key: "provider", source: "runtime" }`

### Requirement: fail-fast 校验
`validate(config)` 必须检查 `config.provider` 存在于 `config.providers` 且对应 `api_key` 非空，否则返回 `ConfigValidationError`。

#### Scenario: provider 不存在
- Given `config.provider = "unknown"`，`config.providers = { sensenova: {...} }`
- When 调用 `validate(config)`
- Then 返回 `ConfigValidationError`
