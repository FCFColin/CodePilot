> **Python-era record** — intent preserved, TypeScript equivalents adopted.
> 
# ADR-008: 使用 Rich + Prompt Toolkit 构建 CLI 界面

## 状态

已采纳

## 上下文

CodePilot 是一个交互式 CLI 工具，需要提供高质量的用户界面：Markdown 渲染、语法高亮、进度条、交互式输入（多行编辑、自动补全）、实时流式输出。核心需求：终端渲染能力 + 交互式输入能力。

可选方案：

1. **click + 自定义输出** — Click 处理命令行参数，自行处理输出格式化
2. **textual** — 全功能 TUI 框架，支持复杂布局和交互
3. **rich + prompt_toolkit** — Rich 负责渲染，prompt_toolkit 负责交互输入

## 决策

选择 **Rich + Prompt Toolkit** 组合方案。

## 理由

1. **职责分离**：Rich 专注终端渲染（Markdown、语法高亮、表格、进度条），prompt_toolkit 专注交互输入（多行编辑、历史记录、自动补全），各司其职，不互相干扰。

2. **Rich 渲染能力**：
   - `rich.markdown.Markdown` 原生渲染 LLM 返回的 Markdown 内容
   - `rich.syntax.Syntax` 代码块语法高亮（500+ 语言）
   - `rich.live.Live` 实时流式输出，与 LLM SSE 流无缝集成
   - `rich.console.Console` 统一输出管理，自动处理终端宽度

3. **prompt_toolkit 交互能力**：
   - 多行编辑：`PromptSession(multiline=True)` 支持自然换行
   - 历史记录：内置命令历史，上下箭头浏览
   - 自动补全：`WordCompleter` 为斜杠命令提供补全
   - Vi/Emacs 键绑定：尊重用户编辑习惯

4. **轻量组合**：Rich（~2MB）+ prompt_toolkit（~1MB）总计约 3MB，远小于 textual 的全功能 TUI 开销。

5. **不选 textual 的理由**：textual 是全功能 TUI 框架，适合构建复杂终端应用（如 htop 替代品），但对 CodePilot 的"对话式交互"模式过重，且与 LLM 流式输出的集成不如 Rich Live 自然。

## 后果

### 优势

- Markdown + 代码高亮渲染质量高，用户体验接近 Web 端
- 流式输出与 LLM SSE 天然适配
- 交互输入体验优秀（多行编辑、历史、补全）
- 两个库均为 Python 终端生态事实标准，社区活跃

### 劣势

- 两个库的组合需要自行处理输出/输入的协调（如流式输出时禁用输入）
- prompt_toolkit 的异步集成需注意事件循环冲突
- 不支持复杂布局（分屏、侧边栏），但 CodePilot 不需要

