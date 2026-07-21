// @codepilot/core — 内置技能（bundled skills）
//
// 6 个内置技能以 .md 文件形式存于本目录，通过 text loader 在构建时内联为字符串。
// 由 SkillService.registerBundledSkills() 解析 frontmatter 并注册到 registry。
//
// 设计要点:
// - .md 文件是技能内容的唯一真实来源（source of truth），便于非工程人员维护
// - 构建时内联（而非运行时 fs.readFile）避免 dist 路径依赖
// - frontmatter 含 name/description/whenToUse/triggers 四字段
// - 正文为技能 instructions，由 loadInstructions 返回给 Agent

import batchMd from './batch.md';
import debugMd from './debug.md';
import dreamMd from './dream.md';
import loopMd from './loop.md';
import simplifyMd from './simplify.md';
import verifyMd from './verify.md';

/** 内置技能条目：技能名 + .md 文件原始内容。 */
export interface BundledSkillEntry {
  readonly name: string;
  readonly content: string;
}

/** 全部内置技能列表（顺序稳定，便于测试断言）。 */
export const BUNDLED_SKILLS: ReadonlyArray<BundledSkillEntry> = [
  { name: 'batch', content: batchMd },
  { name: 'debug', content: debugMd },
  { name: 'dream', content: dreamMd },
  { name: 'loop', content: loopMd },
  { name: 'simplify', content: simplifyMd },
  { name: 'verify', content: verifyMd },
];

/** 内置技能数量。 */
export const BUNDLED_SKILL_COUNT = BUNDLED_SKILLS.length;

/** 内置技能名列表。 */
export const BUNDLED_SKILL_NAMES: ReadonlyArray<string> = BUNDLED_SKILLS.map((s) => s.name);
