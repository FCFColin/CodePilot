// feature-plugins/home/home-plugin.tsx — 首页欢迎插件
// 向 "home" slot 注入欢迎信息 (CodePilot Logo + 版本)
// 当 route=home 时显示; session/plugin 路由隐藏
//
// 设计:
// - 纯 UI 插件, 只声明 slots, 不需 init
// - 通过 api 拿到 app.version (动态显示版本号)

import type { JSX } from 'solid-js';
import type { CodepilotTuiPlugin, CodepilotTuiSlotPlugin } from '../../src/plugin/api';

const WELCOME_TEXT = 'Welcome to CodePilot CLI';

const homeSlot: CodepilotTuiSlotPlugin<'home'> = {
  id: 'codepilot.feature.home.welcome',
  slot: 'home',
  render: () => {
    return (
      <box
        flexGrow={1}
        flexDirection="column"
        alignItems="center"
        justifyContent="center"
        padding={2}
      >
        <text fg="cyan">{WELCOME_TEXT}</text>
        <text fg="gray">Type a message below or press Ctrl+P for commands.</text>
      </box>
    ) as unknown as JSX.Element;
  },
};

export const homePlugin: CodepilotTuiPlugin = {
  id: 'codepilot.feature.home',
  version: '1.0.0',
  name: 'Home Welcome',
  slots: [homeSlot],
};
