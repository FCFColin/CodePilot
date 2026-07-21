/**
 * Button 组件（基于 @kobalte/core Polymorphic 模式）。
 *
 * 设计要点：
 * - 使用 @kobalte/core 的 Button 作为底层，继承其无障碍能力（焦点/键盘/disabled 语义）
 * - variant: primary/secondary/ghost/danger（对齐 spec P1-1）
 * - size: sm/md/lg
 * - 通过 class 组合应用样式，CSS 变量驱动主题
 * - 支持 as 属性进行多态渲染（@kobalte/core Polymorphic）
 */

import { splitProps, type Component, type JSX } from 'solid-js';
import { Button as KobalteButton, type ButtonRootProps } from '@kobalte/core/button';
import './button.css';

/** Button 视觉变体。 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

/** Button 尺寸。 */
export type ButtonSize = 'sm' | 'md' | 'lg';

/** Button 组件属性。 */
export interface ButtonProps extends ButtonRootProps {
  /** 视觉变体，默认 primary。 */
  readonly variant?: ButtonVariant;
  /** 尺寸，默认 md。 */
  readonly size?: ButtonSize;
  /** 禁用状态。 */
  readonly disabled?: boolean;
  /** 点击回调。 */
  readonly onClick?: () => void;
  /** 子内容。 */
  readonly children?: JSX.Element;
  /** 追加 class（与内部 class 合并）。 */
  readonly class?: string;
}

/** 组合 Button 的 class 字符串。 */
function buildButtonClass(variant: ButtonVariant, size: ButtonSize, extra?: string): string {
  return ['cp-button', `cp-button--${variant}`, `cp-button--${size}`, extra]
    .filter(Boolean)
    .join(' ');
}

/**
 * 基础 Button 组件。
 *
 * @example
 * <Button variant="primary" size="md" onClick={() => doSomething()}>保存</Button>
 * <Button as="a" variant="ghost" href="/docs">文档</Button>
 */
export const Button: Component<ButtonProps> = (props) => {
  const [local, others] = splitProps(props, [
    'variant',
    'size',
    'disabled',
    'onClick',
    'children',
    'class',
  ]);

  const variant = (): ButtonVariant => local.variant ?? 'primary';
  const size = (): ButtonSize => local.size ?? 'md';

  return (
    <KobalteButton
      class={buildButtonClass(variant(), size(), local.class)}
      disabled={local.disabled}
      onClick={local.onClick}
      {...others}
    >
      {local.children}
    </KobalteButton>
  );
};
