/**
 * @codepilot/shared/image — 跨端共享的图像处理纯函数与类型。
 *
 * 不引入 effect / electron / sharp 依赖，仅依赖 Node.js 内置 zlib（用于 PNG 解码）
 * 与 node:path。供 TUI / Desktop / Core 三端复用：
 *
 * - TUI：粘贴图像 → validation → resizer（PNG 路径手写缩放）→ store（core IO）
 * - Desktop：粘贴图像 → validation → Electron nativeImage 缩放（更高质量）
 *   → store（core IO）
 * - Core：提供 ImagePasteService Effect 服务，封装 OS 剪贴板读取
 *
 * @example
 * ```ts
 * import { validateImageFormat, validateBufferSize, maybeResizeImage } from "@codepilot/shared/image"
 *
 * const buffer = readFileSync("screenshot.png")
 * validateBufferSize(buffer)
 * const mediaType = validateImageFormat(buffer)
 * const resized = maybeResizeImage(buffer)
 * console.log(resized.mediaType, resized.dimensions)
 * ```
 */

export * from './types';
export * from './errors';
export * from './validation';
export * from './resizer';
export * from './store';
// Task P1-9: 跨平台剪贴板图像读取（macOS/Linux/Windows，纯 Promise async）
export * from './clipboard';
// Task P1-9: PasteHandler 共享接口与常量（TUI + Desktop 都实现此接口）
export * from './paste-handler';
