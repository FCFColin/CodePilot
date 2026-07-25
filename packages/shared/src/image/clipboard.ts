/**
 * 跨平台剪贴板图像读取（不依赖 Effect / Electron，纯 Promise async）。
 *
 * 提取自 langcli `utils/imagePaste.ts` 的系统命令逻辑，去掉 GrowthBook / native
 * 模块等代码，保留最核心的「检测 + 保存到临时文件 + 读取」三步流程。
 *
 * 平台支持：
 * - macOS:    osascript 读取 PNGf
 * - Linux:    xclip / wl-paste（Wayland）
 * - Windows:  PowerShell Get-Clipboard -Format Image
 *
 * 此模块的输出是 RawImageBuffer（buffer + mediaType），尚未校验或缩放。
 * 调用方应接着调用 validateImageFormat / validateBufferSize / maybeResizeImage
 * 完成完整处理（见 shared/image/validation.ts 与 resizer.ts）。
 *
 * @example
 * ```ts
 * import { getRawImageFromClipboard, validateImageFormat, maybeResizeImage } from "@codepilot/shared/image"
 *
 * const raw = await getRawImageFromClipboard()
 * if (!raw) return // 剪贴板无图像
 * const mediaType = validateImageFormat(raw.buffer)
 * const resized = maybeResizeImage(raw.buffer)
 * const base64 = resized.buffer.toString("base64")
 * ```
 */

// node:* 内置模块改为懒加载动态 import, 避免顶层携带 node:* 引用。
// 原因: Electron renderer (sandbox: true + nodeIntegration: false) 是纯浏览器上下文,
// 无法 import node:* 模块; 顶层 import 会导致 Vite 外部化为空模块或 CORS 拦截。
// 仅在 Node 环境 (TUI / Core) 调用时按需加载。
// P1-2-3: 直接从具体文件导入，不经过 ./index barrel，消除循环依赖
// （clipboard.ts → index.ts → clipboard.ts 循环）
import { detectImageFormatFromBuffer } from './validation';
import type { RawImageBuffer } from './types';

// ============================================================================
// 平台特定的剪贴板命令配置
// ============================================================================

type SupportedPlatform = 'darwin' | 'linux' | 'win32';

interface ClipboardCommands {
  /** 检测剪贴板是否含图像（exitCode=0 表示有）。 */
  readonly checkImage: string;
  /** 把剪贴板图像保存到指定临时文件（PNG 格式）。 */
  readonly saveImage: (tempPath: string) => string;
  /** 删除临时文件。 */
  readonly deleteFile: (tempPath: string) => string;
  /** 使用的 shell（undefined 表示使用系统默认）。 */
  readonly shell: string | undefined;
}

async function getPlatform(): Promise<SupportedPlatform> {
  const nodeOs = await import('node:os');
  const p = nodeOs.platform() as SupportedPlatform;
  if (p === 'darwin' || p === 'linux' || p === 'win32') return p;
  // 其他平台（freebsd / sunos）按 linux 兼容处理
  return 'linux';
}

const COMMANDS: Record<SupportedPlatform, ClipboardCommands> = {
  darwin: {
    checkImage: `osascript -e 'the clipboard as «class PNGf»'`,
    saveImage: (p) =>
      `osascript -e 'set png_data to (the clipboard as «class PNGf»)' ` +
      `-e 'set fp to open for access POSIX file "${p}" with write permission' ` +
      `-e 'write png_data to fp' -e 'close access fp'`,
    deleteFile: (p) => `rm -f "${p}"`,
    shell: '/bin/sh',
  },
  linux: {
    checkImage:
      `xclip -selection clipboard -t TARGETS -o 2>/dev/null | grep -E "image/(png|jpeg|jpg|gif|webp|bmp)" ` +
      `|| wl-paste -l 2>/dev/null | grep -E "image/(png|jpeg|jpg|gif|webp|bmp)"`,
    saveImage: (p) =>
      `xclip -selection clipboard -t image/png -o > "${p}" 2>/dev/null ` +
      `|| wl-paste --type image/png > "${p}" 2>/dev/null ` +
      `|| xclip -selection clipboard -t image/bmp -o > "${p}" 2>/dev/null ` +
      `|| wl-paste --type image/bmp > "${p}" 2>/dev/null`,
    deleteFile: (p) => `rm -f "${p}"`,
    shell: '/bin/sh',
  },
  win32: {
    checkImage: `powershell -NoProfile -Command "(Get-Clipboard -Format Image) -ne $null"`,
    saveImage: (p) => {
      const escaped = p.replace(/\\/g, '\\\\').replace(/'/g, "''");
      return `powershell -NoProfile -Command "$img = Get-Clipboard -Format Image; if ($img) { $img.Save('${escaped}', [System.Drawing.Imaging.ImageFormat]::Png) }"`;
    },
    deleteFile: (p) => `del /f "${p}"`,
    shell: undefined, // 使用默认 cmd
  },
};

// ============================================================================
// 临时文件路径
// ============================================================================

/**
 * 计算剪贴板图像的临时文件路径。
 *
 * 优先级：CODEPILOT_TMPDIR > 平台 TEMP（win32）> /tmp（其他）。
 */
export async function getClipboardTempPath(): Promise<string> {
  const nodePath = await import('node:path');
  const platform = await getPlatform();
  const base =
    process.env.CODEPILOT_TMPDIR ||
    (platform === 'win32' ? process.env.TEMP || 'C:\\Temp' : '/tmp');
  return nodePath.join(base, 'codepilot_latest_clipboard.png');
}

// ============================================================================
// exec 辅助
// ============================================================================

interface ExecResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function execAsync(cmd: string, timeoutMs: number = 5000): Promise<ExecResult> {
  const { exec } = await import('node:child_process');
  const platform = await getPlatform();
  return new Promise((resolve) => {
    exec(
      cmd,
      { shell: platform === 'win32' ? undefined : '/bin/sh', timeout: timeoutMs },
      (err, stdout, stderr) => {
        const exitCode = err ? ((err as NodeJS.ErrnoException & { code?: number }).code ?? 1) : 0;
        resolve({ exitCode, stdout: stdout ?? '', stderr: stderr ?? '' });
      },
    );
  });
}

// ============================================================================
// 公共 API
// ============================================================================

/**
 * 检测剪贴板是否含图像（不读取数据，快速失败）。
 *
 * 保守策略：命令执行失败（如命令不存在）返回 false，宁可错过也不要误报。
 */
export async function hasImageInClipboard(): Promise<boolean> {
  const cmds = COMMANDS[await getPlatform()];
  try {
    const result = await execAsync(cmds.checkImage);
    return result.exitCode === 0;
  } catch {
    return false;
  }
}

/**
 * 从剪贴板读取原始图像（已检测格式，未校验大小/格式，未缩放）。
 *
 * 流程：检测 → 保存到临时文件 → 读取为 Buffer → 检测格式 → 删除临时文件。
 *
 * @returns RawImageBuffer 或 null（剪贴板无图像）
 * @throws Error 当系统命令失败、临时文件读取失败、或格式无法识别时
 */
export async function getRawImageFromClipboard(): Promise<RawImageBuffer | null> {
  const cmds = COMMANDS[await getPlatform()];
  const tempPath = await getClipboardTempPath();

  const checkResult = await execAsync(cmds.checkImage).catch(() => null);
  if (!checkResult || checkResult.exitCode !== 0) return null;

  const saveResult = await execAsync(cmds.saveImage(tempPath)).catch(() => null);
  if (!saveResult || saveResult.exitCode !== 0) return null;

  let buffer: Buffer;
  try {
    const nodeFs = await import('node:fs/promises');
    buffer = await nodeFs.readFile(tempPath);
  } finally {
    // 清理临时文件（fire-and-forget）
    void execAsync(cmds.deleteFile(tempPath)).catch(() => {});
  }

  if (buffer.length === 0) {
    throw new Error('Clipboard image is empty (0 bytes)');
  }

  const detected = detectImageFormatFromBuffer(buffer);
  if (!detected) {
    throw new Error('Unable to detect image format from clipboard buffer');
  }

  return { buffer, mediaType: detected };
}

/**
 * 从剪贴板读取图像并完成完整处理（校验 + 缩放 + base64 编码）。
 *
 * 这是 usePasteHandler 的便捷包装：调用方只需 await 即可拿到 ReadyImage。
 *
 * @throws ImageSizeError / ImageFormatError / ImageResizeError（来自 validation/resizer）
 * @returns ReadyImage 或 null（剪贴板无图像）
 */
export async function getReadyImageFromClipboard(): Promise<import('./types').ReadyImage | null> {
  // lazy import 避免循环依赖（validation/resizer 已在本模块附近）
  const { validateBufferSize, validateImageFormat } = await import('./validation');
  const { maybeResizeImage } = await import('./resizer');
  const { IMAGE_MAX_FILE_SIZE } = await import('./types');

  const raw = await getRawImageFromClipboard();
  if (!raw) return null;

  validateBufferSize(raw.buffer, IMAGE_MAX_FILE_SIZE);
  validateImageFormat(raw.buffer); // 已检测，但走完整校验路径
  const resized = await maybeResizeImage(raw.buffer);
  return {
    data: resized.buffer.toString('base64'),
    mediaType: resized.mediaType,
    dimensions: resized.dimensions,
  };
}
