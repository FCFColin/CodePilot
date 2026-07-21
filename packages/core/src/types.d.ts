// 模块声明：允许将 .md 文件作为文本字符串导入
// 用于 bundled skills（packages/core/src/skill/bundled/*.md）
declare module '*.md' {
  const content: string;
  export default content;
}
