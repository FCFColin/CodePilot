// components/helper.tsx - createSimpleContext 工具
// 对应 OpenCode packages/tui/src/context/helper.tsx
// 用途: 简化 SolidJS Context Provider 创建 (28 层 Provider 嵌套基础)
// 设计: 与 OpenCode 1:1 对齐,保证未来迁移可对接

import { createContext, Show, useContext, type ParentProps } from "solid-js"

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
  name: string
  init: ((input: Props) => T) | (() => T)
}) {
  const ctx = createContext<T>()

  return {
    context: ctx,
    provider: (props: ParentProps<Props>) => {
      const init = input.init(props)
      return (
        // @ts-expect-error: init 可携带 ready 字段, 类型可选
        <Show when={init.ready === undefined || init.ready === true}>
          <ctx.Provider value={init}>{props.children}</ctx.Provider>
        </Show>
      )
    },
    use() {
      const value = useContext(ctx)
      if (!value) throw new Error(`${input.name} context must be used within a context provider`)
      return value
    },
  }
}
