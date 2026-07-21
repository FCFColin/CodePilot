// feature-plugins/system/system-plugin.tsx — 系统状态插件
// 向 "system" slot 注入启动状态指示 (Ready/Loading + 时间戳)
// 同时演示: 用 init 注册 keymap 命令 + lifecycle.onDispose 回调

import type { JSX } from 'solid-js';
import type {
  CodepilotTuiPlugin,
  CodepilotTuiPluginApi,
  CodepilotTuiSlotPlugin,
} from '../../src/plugin/api';

const systemSlot: CodepilotTuiSlotPlugin<'system'> = {
  id: 'codepilot.feature.system.status',
  slot: 'system',
  render: (props) => {
    const ready = props.ready === true;
    const label = ready ? '● Ready' : '○ Loading';
    const color = ready ? 'green' : 'yellow';
    return (
      <box flexDirection="row">
        <text fg={color}>{label}</text>
        <text fg="gray"> | CodePilot System</text>
      </box>
    ) as unknown as JSX.Element;
  },
};

export const systemPlugin: CodepilotTuiPlugin = {
  id: 'codepilot.feature.system',
  version: '1.0.0',
  name: 'System Status',
  slots: [systemSlot],
  init: (api: CodepilotTuiPluginApi) => {
    // 注册一个调试命令 (走 v1 兼容 shim)
    const disposeCmd = api.command.register(() => [
      {
        value: 'codepilot.system.dump',
        title: 'Dump system state',
        description: 'Print plugin status to console',
        category: 'System',
      },
    ]);

    // 注册 dispose 钩子 (host 卸载时调用)
    api.lifecycle.onDispose(() => {
      // eslint-disable-next-line no-console
      console.log(`[system-plugin] disposed at ${new Date().toISOString()}`);
    });

    return () => {
      disposeCmd();
    };
  },
};
