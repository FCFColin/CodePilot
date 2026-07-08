> **Python-era record** — intent preserved, TypeScript equivalents adopted.
> 
# ADR-001: 使用 Pydantic v2 替代 dataclasses

## 状态

已采纳

## 上下文

CodePilot 需要一个配置系统来管理多级覆盖（CLI 参数 > 环境变量 > YAML 文件 > 默认值），同时需要处理 API Key 等敏感信息。项目中有大量结构化数据需要定义和校验：`Config`、`ProviderConfig`、`SecurityConfig`、`ContextConfig` 等。

可选方案：

1. **Python 标准库 dataclasses** — 内置、零依赖、简单
2. **Pydantic v2** — 第三方库，提供运行时校验、序列化、环境变量绑定
3. **attrs** — 第三方库，介于 dataclasses 和 Pydantic 之间

## 决策

选择 **Pydantic v2**，具体使用 `BaseModel` 定义配置模型，`BaseSettings` 实现环境变量自动绑定，`SecretStr` 保护 API Key。

## 理由

1. **BaseSettings 环境变量绑定**：`Config(BaseSettings)` 自动将 `CODEPILOT_PROVIDER` 等环境变量映射到配置字段，`env_nested_delimiter="__"` 支持嵌套字段（如 `CODEPILOT_PROVIDERS__DEEPSEEK__API_KEY`），无需手写解析逻辑。

2. **SecretStr 密钥保护**：`api_key: SecretStr` 确保 API Key 不出现在 `repr()`、`str()`、日志输出中，避免敏感信息泄露。dataclasses 无此能力。

3. **运行时校验**：`@field_validator` 支持声明式校验（如 provider 名称合法性），`model_validate` 支持从 dict 重建实例。dataclasses 需手写 `__post_init__` 校验。

4. **不可变更新**：`model_copy(update={...})` 实现不可变配置更新（函数式风格），避免意外修改共享状态。

5. **JSON Schema 生成**：工具参数定义（`BaseTool.get_parameters`）可直接复用 Pydantic model 的 `model_json_schema()` 输出。

6. **v2 性能**：Pydantic v2 基于 Rust 核心重写，校验速度比 v1 快 5-50 倍，消除了性能顾虑。

## 后果

### 优势

- 配置系统代码量减少约 40%（环境变量绑定、校验、序列化开箱即用）
- API Key 安全性有保障（SecretStr）
- 类型安全：mypy strict 模式完全兼容
- 生态兼容：FastAPI、OpenAI SDK 等均使用 Pydantic

### 劣势

- 引入外部依赖（`pydantic>=2.0` + `pydantic-settings>=2.0`）
- Pydantic v1 → v2 迁移成本（项目从 v2 起步，无此问题）
- `SecretStr.get_secret_value()` 需显式调用，增加少量代码冗余
- `BaseSettings` 的环境变量加载顺序与 YAML 合并逻辑需仔细处理（已通过 `_merge_yaml_dict` 跳过环境变量已覆盖的字段解决）

