// diff 模块 — 统一收归的 diff 策略集合。
//
// 任务 3.4 后的职责划分（双策略签名统一）：
// - ./hunk-based  : unified diff **字符串生成** 的唯一入口
//   `generateUnifiedDiff(oldText, newText, contextLines=3): string[]`
//   （LCS + hunk 分组 + 文件头 + contextLines 配置）。
// - ./simple-lcs  : 结构化 diff 数据 `computeDiff(oldText, newText): DiffResult`
//   （含 additions/deletions 计数），供需要按行枚举差异或汇总 +/- 行数的场景使用。
//
// 原 simple-lcs 中的 `simpleLcsGenerateUnifiedDiff`（单 hunk、无文件头、返回 string）
// 已被移除：其功能完全被 hunk-based 版本覆盖且后者更准确。

export * from "./simple-lcs"
export * from "./hunk-based"
