// components/helper.tsx - createSimpleContext 工具
// 用途: 简化 SolidJS Context Provider 创建 (Task 4.5 后 12 层 Provider 嵌套基础)
// 设计: 与 OpenCode 1:1 对齐,保证未来迁移可对接

import { createContext, Show, useContext, type ParentProps } from 'solid-js';

/**
 * 创建一个简单的 SolidJS Context Provider。
 *
 * - 自动包装 <Show when={ready !== false}> 防止未初始化子树渲染
 * - use() 在未提供 Provider 时抛错 (避免隐式 undefined 传播)
 *
 * 用法:
 *   export const { use: useTheme, provider: ThemeProvider } = createSimpleContext({
 *     name: "Theme",
 *     init: () => ({ mode: "dark" }),
 *   })
 */
export function createSimpleContext<T, Props extends Record<string, any> = {}>(input: {
  name: string;
  init: ((input: Props) => T) | (() => T);
}) {
  const ctx = createContext<T>();

  return {
    context: ctx,
    provider: (props: ParentProps<Props>) => {
      const init = input.init(props);
      return (
        // @ts-expect-error: init 可携带 ready 字段, 类型可选
        <Show when={init.ready === undefined || init.ready === true}>
          <ctx.Provider value={init}>{props.children}</ctx.Provider>
        </Show>
      );
    },
    use: function use() {
      const value = useContext(ctx);
      if (!value) {
        // 构造错误时附带调用栈, 便于定位 SolidJS Context 错误的真实触发点
        const err = new Error(
          `${input.name} context must be used within a context provider`,
        );
        // 跳过 use() 自身, 让 stack 指向实际调用 useRoute/useXxx 的组件
        // 注意: 必须用命名函数表达式 (function use) 而非 method shorthand (use()),
        // 否则 `use` 标识符在函数体内未定义, 会抛 ReferenceError 掩盖原始错误
        if (typeof Error.captureStackTrace === 'function') {
          Error.captureStackTrace(err, use);
        }
        throw err;
      }
      return value;
    },
  };
}
