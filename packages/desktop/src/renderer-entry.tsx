// renderer-entry.tsx — 新 SolidJS 渲染入口 (使用 @codepilot/app)
//
// 替代旧 renderer/index.tsx (加载 renderer/App.tsx)。
// 使用 @codepilot/app 的 App 组件 + platform-adapter 提供的 electronPlatformAPI。

import { render } from 'solid-js/web';
import { App } from './renderer/App';
import { electronPlatformAPI } from './renderer/platform-adapter';
import './renderer/app.css';

window.onerror = (message, source, lineno, colno, error) => {
  console.error('[renderer] Uncaught error:', { message, source, lineno, colno, error });
};

window.onunhandledrejection = (event) => {
  console.error('[renderer] Unhandled promise rejection:', event.reason);
};

const root = document.getElementById('root');
if (root) {
  root.innerHTML = '';
  render(() => <App platformAPI={electronPlatformAPI} platformKind="desktop" />, root);
}
