/**
 * TUI 布局自动化回归验证脚本 (Phase 5.1)
 *
 * 基于 @opentui/solid 的 testRender() 无头挂载真实 App, 对 tmp.md 定义的 5 个 BUG
 * 做断言回归, 防止 RC-F (RouteProvider 解耦) 等根因复发。
 *
 * 运行: bun packages/tui/scripts/verify-layout.ts
 * 退出码: 0=全部通过, 1=有失败
 *
 * 验证项 (对应 tmp.md BUG-1..BUG-5):
 *   V1  BUG-1/BUG-4: 进入 session 后 HomePage 特征完全消失 (无残影)
 *   V2  BUG-3: "CodePilot v0.1.0" 在 session 帧只出现 1 次 (StatusBar, 无双显)
 *   V3  BUG-3: "[MANUAL]" 在 session 帧只出现 1 次 (StatusBar, 无双显)
 *   V4  BUG-2: 回复文本未溢出到 StatusBar 行之下 (最后非空行是 StatusBar 内容)
 *   V5  BUG-5: InputBar placeholder 在无输入时显示 (home 帧)
 *   V6  完整性: "[MANUAL]" 未被截断为 "L]" 或 "UAL]"
 */

import { testRender } from '@opentui/solid';
import { App } from '../src/components/App';
import { createTuiState } from '../src/store';
import { createKeymapState } from '../src/keymap/state';
import { createMessageListController } from '../src/components/MessageList';
import { createToolCallController } from '../src/components/ToolCallView';
import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs';

interface Check {
  name: string;
  pass: boolean;
  detail: string;
}

function countOccurrences(frame: string, needle: string): number {
  let n = 0;
  for (const line of frame.split('\n')) {
    let idx = line.indexOf(needle);
    while (idx !== -1) {
      n++;
      idx = line.indexOf(needle, idx + 1);
    }
  }
  return n;
}

function lastNonEmptyLine(frame: string): string {
  const lines = frame.split('\n').filter((l) => l.trim().length > 0);
  return lines.length > 0 ? lines[lines.length - 1]! : '';
}

async function captureFrames(): Promise<{
  homeFrame: string;
  sessionEmptyFrame: string;
  sessionReplyFrame: string;
}> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codepilot-verify-'));
  const state = createTuiState({ themeMode: 'dark', route: { type: 'home' } });
  state.dimensions.setSize(80, 24);
  const keymap = createKeymapState([]);
  const streamController = createMessageListController();
  const toolCallController = createToolCallController();

  const setup = await testRender(
    () => (
      <App
        state={state}
        keymap={keymap}
        paths={{ cwd: tmpDir, home: tmpDir, state: tmpDir, worktree: tmpDir }}
        streamController={streamController}
        toolCallController={toolCallController}
        useHistoryFile={false}
        initialModel={{ providerID: 'test', modelID: 'test-model' }}
      />
    ),
    { width: 80, height: 24 } as any,
  );

  // 1. home 态
  await setup.flush();
  await setup.waitForVisualIdle?.({ maxFrames: 10 }).catch(() => {});
  const homeFrame = setup.captureCharFrame();

  // 2. 切到 session (模拟 ensureSession 完成后 route.navigate)
  state.route.navigate({ type: 'session', sessionID: 'verify-sess-001' } as any);
  await setup.flush();
  await setup.waitForVisualIdle?.({ maxFrames: 10 }).catch(() => {});
  const sessionEmptyFrame = setup.captureCharFrame();

  // 3. 推入用户消息 + 流式回复 (模拟 AgentLoop text_delta)
  streamController.pushUserMessage('你好');
  streamController.appendText('这是测试回复用于验证MessageList渲染且不溢出。');
  streamController.finalize();
  await setup.flush();
  await setup.waitForVisualIdle?.({ maxFrames: 10 }).catch(() => {});
  const sessionReplyFrame = setup.captureCharFrame();

  (setup.renderer as any).destroy?.();
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }

  return { homeFrame, sessionEmptyFrame, sessionReplyFrame };
}

async function main(): Promise<number> {
  const { homeFrame, sessionEmptyFrame, sessionReplyFrame } = await captureFrames();

  const checks: Check[] = [];

  // V1: BUG-1/BUG-4 — HomePage 特征在 session 帧中完全消失
  const homeMarkers = ['Recent Sessions', 'Quick Start', 'Welcome back'];
  for (const marker of homeMarkers) {
    const inEmpty = sessionEmptyFrame.includes(marker);
    const inReply = sessionReplyFrame.includes(marker);
    checks.push({
      name: `V1 HomePage 残影: "${marker}"`,
      pass: !inEmpty && !inReply,
      detail: `sessionEmpty=${inEmpty} sessionReply=${inReply}`,
    });
  }

  // V2: BUG-3 — "CodePilot v0.1.0" 在 session 帧只出现 1 次
  const codepilotCount = countOccurrences(sessionReplyFrame, 'CodePilot v0.1.0');
  checks.push({
    name: 'V2 CodePilot v0.1.0 单显',
    pass: codepilotCount === 1,
    detail: `出现 ${codepilotCount} 次 (预期 1)`,
  });

  // V3: BUG-3 — "[MANUAL]" 在 session 帧只出现 1 次
  const manualCount = countOccurrences(sessionReplyFrame, '[MANUAL]');
  checks.push({
    name: 'V3 [MANUAL] 单显',
    pass: manualCount === 1,
    detail: `出现 ${manualCount} 次 (预期 1)`,
  });

  // V4: BUG-2 — 回复文本未溢出到 StatusBar 行之下
  // StatusBar 内容含 "CodePilot v0.1.0"; 最后非空行应是 StatusBar 区
  const lastLine = lastNonEmptyLine(sessionReplyFrame);
  const lastLineIsStatusBar =
    lastLine.includes('CodePilot') || lastLine.includes('MANUAL') || lastLine.includes('Shortcuts');
  checks.push({
    name: 'V4 回复未溢出 StatusBar',
    pass: lastLineIsStatusBar,
    detail: `最后非空行: "${lastLine.slice(0, 60)}"`,
  });

  // V5: BUG-5 — InputBar placeholder 在 home 帧显示
  const placeholderShown = homeFrame.includes('输入指令或问题');
  checks.push({
    name: 'V5 InputBar placeholder 显示',
    pass: placeholderShown,
    detail: placeholderShown ? 'placeholder 可见' : 'placeholder 缺失',
  });

  // V6: 完整性 — "[MANUAL]" 未被截断为 "L]" (孤儿 L])
  // "L]" 是 "[MANUAL]" 的子串, 需扣除完整出现次数; 余数>0 才是真截断残片
  const lBracketCount = countOccurrences(sessionReplyFrame, 'L]');
  const manualComplete = countOccurrences(sessionReplyFrame, '[MANUAL]');
  const orphanL = lBracketCount - manualComplete;
  checks.push({
    name: 'V6 [MANUAL] 未截断',
    pass: orphanL === 0,
    detail: `L]=${lBracketCount} [MANUAL]=${manualComplete} 孤儿=${orphanL}`,
  });

  // 输出
  const failed = checks.filter((c) => !c.pass);
  for (const c of checks) {
    const sym = c.pass ? 'PASS' : 'FAIL';
    process.stdout.write(`[${sym}] ${c.name} — ${c.detail}\n`);
  }
  process.stdout.write(`\n${checks.length - failed.length}/${checks.length} passed\n`);

  return failed.length === 0 ? 0 : 1;
}

main().then((code) => process.exit(code));
