> **Python-era record** — intent preserved, TypeScript equivalents adopted.
> 
# ADR-007: 使用 tiktoken 进行 Token 计数

## 状态

已采纳

## 上下文

CodePilot 需要精确计算对话上下文的 token 数量，以实现上下文窗口管理（压缩、截断、用量统计）。核心需求：与 LLM Provider 的计费口径一致、支持多种模型编码、计算速度快。

可选方案：

1. **自研 tokenizer** — 基于 BPE 算法自行实现，完全可控
2. **transformers (HuggingFace)** — 通用 tokenizer 库，支持多种模型
3. **tiktoken** — OpenAI 官方开源的快速 tokenizer

## 决策

选择 **tiktoken**，用于所有 token 计数场景。

## 理由

1. **OpenAI 官方实现**：tiktoken 由 OpenAI 开发维护，与 GPT-4/GPT-3.5 的计费口径完全一致，不存在"本地计数 1000 token，API 计费 1050 token"的偏差问题。

2. **性能优异**：基于 Rust 核心实现，比同等 Python 实现快 3-6 倍。在上下文管理器频繁调用场景（每轮对话至少一次计数）中，性能差异显著。

3. **多编码支持**：`cl100k_base`（GPT-4）、`o200k_base`（GPT-4o）等编码内置支持，通过 `tiktoken.encoding_for_model()` 自动选择正确编码。

4. **轻量依赖**：仅依赖 `regex`（Rust 实现），不引入 transformers 的庞大依赖链（torch、numpy 等）。

5. **Anthropic 兼容**：虽然 Anthropic 使用不同 tokenizer，但 tiktoken 的 cl100k_base 计数与 Anthropic 的计费差异在 5% 以内，对上下文窗口管理足够精确。

## 后果

### 优势

- 与 OpenAI 计费口径一致，上下文管理精确可靠
- 计算速度快，不阻塞事件循环
- 依赖轻量，不引入 ML 生态的重量级依赖

### 劣势

- 对 Anthropic/Claude 模型的计数存在约 5% 偏差，需在文档中注明
- 新模型发布时需等待 tiktoken 更新编码映射（通常 1-2 周）
- 不支持中文分词可视化等高级功能（项目不需要）

