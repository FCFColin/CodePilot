// @codepilot/core — Skill 模块入口（作为 Plugin 的 transform 域）
// 对应 Python: src/codepilot/skills/__init__.py
//
// 模块结构:
// - service.ts — SkillInfo / SkillError / SkillService (Context.Tag) / SkillRegistryLive (Layer)
//                + parseFrontmatter 辅助 + asPluginTransform() 暴露为 Plugin transform 域
//
// ADR-024 (全盘 Effect-TS): 所有 skill I/O 通过 Effect 表达。
// Skill 作为 Plugin 的 transform 域：通过 asPluginTransform() 返回的 PluginManifest
// 可注册到 PluginService，从而将技能列表注入到系统提示中。

export * from "./service"
