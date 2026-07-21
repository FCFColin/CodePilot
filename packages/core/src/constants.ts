// packages/core/src/constants.ts
// 集中管理本次重构发现的硬编码默认值 (Task 4.8.4)
// 仅包含原本散落在各源文件中的 magic number，通过集中化提升可维护性。

/** Context Provider 显示输出截断行数 (git status / diff file list) */
export const CONTEXT_DISPLAY_TRUNCATE_LINES = 20;

/** Git 短哈希显示长度 (git log --oneline 风格) */
export const GIT_SHORT_HASH_LENGTH = 7;

/** QuestionService 最大重试次数 (安全边界, 避免无限循环) */
export const QUESTION_MAX_ATTEMPTS = 100;
