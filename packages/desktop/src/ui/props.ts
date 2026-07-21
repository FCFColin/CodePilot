/**
 * 基础组件 Prop 接口（对齐 OpenCode ui/src/components/）。
 *
 * 这些接口定义了基础 UI 组件的属性契约，
 * Desktop（DOM 实现）和 TUI（终端实现）各自实现这些接口。
 *
 * 注意：这些是抽象接口，不包含具体渲染逻辑。
 * 具体实现由各平台（DOM/OpenTUI）自行完成。
 */

import type { Size, SeverityLevel } from './types';

// ============================================================================
// 基础组件 Props
// ============================================================================

/** 按钮属性。 */
export interface ButtonProps {
  readonly variant?: 'default' | 'destructive' | 'outline' | 'ghost' | 'link';
  readonly size?: Size;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly onClick?: () => void;
  readonly children?: unknown;
}

/** 卡片属性。 */
export interface CardProps {
  readonly variant?: 'default' | 'outlined' | 'elevated';
  readonly padding?: Size;
  readonly children?: unknown;
}

/** 头像属性。 */
export interface AvatarProps {
  readonly name: string;
  readonly size?: Size;
  readonly src?: string;
}

/** 标签属性。 */
export interface BadgeProps {
  readonly variant?: 'default' | 'success' | 'warning' | 'error' | 'outline';
  readonly children?: unknown;
}

/** 输入框属性。 */
export interface InputProps {
  readonly value?: string;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly readonly?: boolean;
  readonly onInput?: (value: string) => void;
  readonly onSubmit?: (value: string) => void;
  readonly onCancel?: () => void;
}

/** 折叠面板属性。 */
export interface CollapsibleProps {
  readonly expanded: boolean;
  readonly onToggle?: () => void;
  readonly title?: string;
  readonly children?: unknown;
}

/** 工具提示属性。 */
export interface TooltipProps {
  readonly content: string;
  readonly children?: unknown;
}

/** 状态标签属性。 */
export interface StatusBadgeProps {
  readonly status: 'running' | 'completed' | 'failed' | 'idle';
  readonly label?: string;
}

/** 通知属性。 */
export interface NotificationProps {
  readonly level: SeverityLevel;
  readonly title?: string;
  readonly message: string;
  readonly duration?: number;
}

/** 加载状态属性。 */
export interface SpinnerProps {
  readonly size?: Size;
  readonly label?: string;
}

/** 分割线属性。 */
export interface DividerProps {
  readonly orientation?: 'horizontal' | 'vertical';
}

/** 滚动容器属性。 */
export interface ScrollContainerProps {
  readonly autoScroll?: boolean;
  readonly onScroll?: (position: { top: number; left: number }) => void;
  readonly children?: unknown;
}
