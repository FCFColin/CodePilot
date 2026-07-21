// sidecar.ts — WSL 内 sidecar 管理 (P8-2)
//
// 职责:
//   - startWslSidecar(distro, command, args): 在指定 WSL 发行版内启动 sidecar 进程
//   - stopWslSidecar(): 停止 WSL sidecar 进程
//   - getWslSidecarStatus(): 查询 sidecar 运行状态
//   - execInWsl(distro, command, args): 在 WSL 内执行命令并返回输出
//
// 设计:
//   - 通过 wsl.exe --distribution <name> --exec <command> 启动 sidecar
//   - sidecar 命令需通过 policy.ts isSidecarCommandAllowed 校验
//   - sidecar 进程作为 detached child 运行, 主进程退出时由 WSL 管理
//   - 状态通过 pid 跟踪 (主进程持有 ChildProcess 引用)
//
// 参考: terminal.ts PTY session 管理 (类似模式: Map<id, Session>)
//       sidecar-client.ts (主进程 sidecar 客户端, 此处为 WSL 内 sidecar)

import { spawn, type ChildProcess } from 'node:child_process';
import { runWslCommand } from './runtime';
import { isSidecarCommandAllowed, isValidDistroName } from './policy';

// ─── 类型 ──────────────────────────────────────────────────────────────

/** WSL sidecar 启动参数。 */
export interface WslSidecarStartParams {
  /** 目标 WSL 发行版名称。 */
  readonly distro: string;
  /** sidecar 可执行命令 (如 "node" / "bun")。 */
  readonly command: string;
  /** 命令参数。 */
  readonly args?: readonly string[];
  /** 工作目录 (WSL 内路径, 如 /home/user/codepilot)。 */
  readonly cwd?: string;
  /** 环境变量 (KEY=VALUE 数组)。 */
  readonly env?: Readonly<Record<string, string>>;
}

/** WSL sidecar 运行状态。 */
export interface WslSidecarStatus {
  /** sidecar 是否正在运行。 */
  readonly running: boolean;
  /** 进程 PID (运行中时非空)。 */
  readonly pid: number | null;
  /** 目标发行版名称。 */
  readonly distro: string | null;
}

// ─── 状态注册表 ────────────────────────────────────────────────────────

interface WslSidecarSession {
  readonly child: ChildProcess;
  readonly distro: string;
  readonly command: string;
  readonly startedAt: number;
}

/** sidecar session 单例 (WSL 内仅运行一个 sidecar)。 */
let activeSidecar: WslSidecarSession | null = null;

// ─── 公共 API ──────────────────────────────────────────────────────────

/**
 * 在指定 WSL 发行版内启动 sidecar 进程。
 *
 * 使用 `wsl.exe --distribution <distro> --exec <command> <args...>` 启动。
 * sidecar 作为 detached child 运行, 主进程退出时由 WSL 管理。
 *
 * @param params 启动参数
 * @returns sidecar PID
 * @throws 发行版名称非法 / 命令不在白名单 / 启动失败
 */
export function startWslSidecar(params: WslSidecarStartParams): number {
  const { distro, command, args = [], cwd, env } = params;

  // 策略校验
  if (!isValidDistroName(distro)) {
    throw new Error(`Invalid distro name: "${distro}"`);
  }
  if (!isSidecarCommandAllowed(command)) {
    throw new Error(`Sidecar command not allowed: "${command}"`);
  }

  // 若已有 sidecar 运行, 先停止
  if (activeSidecar) {
    stopWslSidecar();
  }

  // 构建 wsl.exe 参数: --distribution <distro> --exec <command> [args...]
  // 注: --exec 后的参数直接传递给目标命令, 不经过 shell
  const wslArgs = ['--distribution', distro, '--exec', command, ...args];

  // 环境变量: wsl.exe 通过 WSLENV 传递环境变量, 或通过 --exec 的子进程 env
  const childEnv: Record<string, string> = { ...process.env } as Record<string, string>;
  if (env) {
    // WSLENV 格式: KEY1/PATH:KEY2:KEY3
    // 为简化, 直接设置到 child env (wsl.exe 会传递给子进程)
    for (const [k, v] of Object.entries(env)) {
      childEnv[k] = v;
    }
  }

  const child = spawn('wsl.exe', wslArgs, {
    cwd: cwd ?? undefined,
    env: childEnv,
    windowsHide: true,
    detached: false, // 非 detached, 主进程退出时 sidecar 也退出
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  // 监听退出事件, 清理 session
  child.on('exit', (code, signal) => {
    if (activeSidecar?.child === child) {
      console.log(`[wsl-sidecar] exited: code=${code} signal=${signal} distro=${distro}`);
      activeSidecar = null;
    }
  });

  child.on('error', (err) => {
    console.error(`[wsl-sidecar] process error:`, err);
    if (activeSidecar?.child === child) {
      activeSidecar = null;
    }
  });

  activeSidecar = {
    child,
    distro,
    command,
    startedAt: Date.now(),
  };

  console.log(`[wsl-sidecar] started: pid=${child.pid} distro=${distro} command=${command}`);
  return child.pid ?? -1;
}

/**
 * 停止 WSL sidecar 进程。
 * 幂等: 未运行时静默返回。
 */
export function stopWslSidecar(): void {
  if (!activeSidecar) return;
  const session = activeSidecar;
  try {
    if (!session.child.killed) {
      session.child.kill();
    }
  } catch (err) {
    console.warn(`[wsl-sidecar] kill failed:`, err);
  }
  activeSidecar = null;
  console.log(`[wsl-sidecar] stopped: distro=${session.distro}`);
}

/**
 * 查询 WSL sidecar 运行状态。
 */
export function getWslSidecarStatus(): WslSidecarStatus {
  if (!activeSidecar) {
    return { running: false, pid: null, distro: null };
  }
  // 检查子进程是否仍存活
  const killed = activeSidecar.child.killed;
  return {
    running: !killed,
    pid: activeSidecar.child.pid ?? null,
    distro: activeSidecar.distro,
  };
}

/**
 * 在 WSL 内执行命令并返回 stdout (一次性执行, 非 sidecar 长驻)。
 *
 * 用于 sidecar 健康检查 / 环境探测 (如检查 node 版本)。
 *
 * @param distro  目标发行版
 * @param command 命令 (必须在白名单内)
 * @param args    参数
 * @returns stdout 文本
 * @throws 发行版名称非法 / 命令不在白名单 / 执行失败
 */
export async function execInWsl(
  distro: string,
  command: string,
  args: readonly string[] = [],
): Promise<string> {
  if (!isValidDistroName(distro)) {
    throw new Error(`Invalid distro name: "${distro}"`);
  }
  if (!isSidecarCommandAllowed(command)) {
    throw new Error(`Command not allowed: "${command}"`);
  }

  const wslArgs = ['--distribution', distro, '--exec', command, ...args];
  const { stdout } = await runWslCommand(wslArgs);
  return stdout;
}
