// P5-2/fix-launcher-rendering: 注入 Buffer polyfill (renderer 是浏览器上下文, 无 Node Buffer 全局)
// 必须在所有其他 import 之前执行, 因为 shared/image/* 内部模块顶层使用 Buffer.from
import './buffer-polyfill';

// @codepilot/desktop — 渲染进程入口 (ADR-026 Option 1, SolidJS)
//
// 设计原则:
//   1. 即时渲染 — 页面加载后立刻显示 loading 态, 绝不出现白/黑屏。
//   2. 容错优先 — window.api 不存在或渲染错误时, 降级显示错误信息而非崩溃。
//   3. 诊断友好 — 收集 renderer 日志, 供后台调试模式 (--debug-bg) 提取。
//
// 此文件为薄入口: 注入即时 loading HTML + 收集日志, 然后动态加载 SolidJS 应用。
// SolidJS 应用代码在 ./renderer/ 目录下 (App.tsx / context/ / app.css)。
// 使用动态 import 确保 loading HTML 先显示, SolidJS 应用异步加载后替换。

// ─── 即时渲染: 在任何异步操作之前写入 loading UI ───────────────────────
const root = document.getElementById('root');
if (!root) {
  // #root 不存在说明 HTML 加载异常, 直接写 body
  document.body.innerHTML = renderFatalErrorHTML('#root element not found in DOM');
} else {
  renderLoading();
}

// ─── 收集 renderer 端日志 (供 --debug-bg 通过 executeJavaScript 提取) ──────
interface RendererLogEntry {
  readonly level: string;
  readonly message: string;
  readonly timestamp: string;
}
const rendererLogs: RendererLogEntry[] = [];
(globalThis as Record<string, unknown>).__codepilotRendererLogs = rendererLogs;

function pushLog(level: string, ...args: unknown[]): void {
  const message = args
    .map((a) => {
      if (a instanceof Error) return `${a.name}: ${a.message}\n${a.stack ?? ''}`;
      if (typeof a === 'object') {
        try {
          return JSON.stringify(a);
        } catch {
          return String(a);
        }
      }
      return String(a);
    })
    .join(' ');
  rendererLogs.push({ level, message, timestamp: new Date().toISOString() });
  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  fn(`[renderer] ${message}`);
}

// ─── 即时 loading HTML (内联样式, 不依赖外部 CSS) ──────────────────────
function renderLoading(): void {
  if (!root) return;
  root.innerHTML = `
    <div style="height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1rem;background:#0d1117;color:#e6edf3;font-family:system-ui,-apple-system,sans-serif">
      <div style="width:32px;height:32px;border:3px solid #30363d;border-top-color:#58a6ff;border-radius:50%;animation:codepilot-spin 0.8s linear infinite"></div>
      <h1 style="margin:0;font-size:1.25rem;font-weight:600">CodePilot Desktop</h1>
      <p style="margin:0;opacity:0.6;font-size:0.875rem">正在初始化…</p>
    </div>
    <style>@keyframes codepilot-spin{to{transform:rotate(360deg)}}</style>
  `;
}

function renderFatalErrorHTML(message: string): string {
  return `
    <div style="height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0d1117;color:#f85149;font-family:system-ui,sans-serif;padding:2rem;box-sizing:border-box">
      <h1 style="margin:0 0 0.5rem 0;font-size:1.25rem">⚠ Fatal Renderer Error</h1>
      <p style="margin:0;opacity:0.7;font-family:monospace;font-size:0.8125rem">${escapeHtml(message)}</p>
    </div>
  `;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ─── 动态加载 SolidJS 应用 (确保即时 loading 先显示) ──────────────────────
import('./renderer-entry')
  .then(() => {
    pushLog('log', 'SolidJS app mounted (via @codepilot/app)');
  })
  .catch((err: unknown) => {
    const detail = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
    pushLog('error', 'SolidJS app load failed:', detail);
    if (root) {
      root.innerHTML = `
        <div style="height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.5rem;background:#0d1117;color:#f85149;font-family:system-ui,sans-serif;padding:2rem;box-sizing:border-box">
          <h1 style="margin:0;font-size:1.25rem">⚠ SolidJS 应用加载失败</h1>
          <pre style="margin:0;opacity:0.7;font-family:monospace;font-size:0.8125rem;white-space:pre-wrap;max-width:600px;word-break:break-all">${escapeHtml(detail)}</pre>
        </div>
      `;
    }
  });
