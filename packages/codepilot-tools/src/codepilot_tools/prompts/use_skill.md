# use_skill 工具使用指南

## 何时使用

当你（Agent）需要特定领域知识、最佳实践或操作指南时，使用 `use_skill` 工具加载技能。

技能是按需加载的指导文档，包含：
- 特定场景的操作步骤
- 领域最佳实践
- 代码规范和约定
- 工具使用技巧

## 参数说明

- `skill_name`（必填）：要激活的技能名称。

## 使用规范

1. **先了解可用技能**：如果不确定有哪些技能，可以先用 `list_skills` 查看列表。
2. **按需激活**：只在需要时激活技能，避免不必要的上下文消耗。
3. **遵循指导**：激活技能后，应遵循技能中的指导和最佳实践。
4. **一次一个**：通常一次只激活一个技能，除非场景需要多个技能的组合。

## 示例

```
// 加载测试技能
use_skill(skill_name="testing")

// 加载 Git 工作流技能
use_skill(skill_name="git-workflow")

// 加载代码审查技能
use_skill(skill_name="code-review")
```

## 技能文件格式

技能文件为 Markdown 格式，包含 YAML frontmatter：

```markdown
---
name: my-skill
description: 我的技能描述
triggers:
  - 关键词1
  - 关键词2
---

# 技能标题

这里是指导内容...
```

技能文件放置在以下目录：
- 项目级：`.codepilot/skills/*.md`（source: project）
- 用户级：`~/.codepilot/skills/*.md`（source: global）

项目级技能覆盖同名的用户级技能。
