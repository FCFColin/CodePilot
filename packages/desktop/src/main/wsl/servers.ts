// servers.ts — WSL 发行版管理 (P8-2)
//
// 职责:
//   - listWslDistros(): 列出所有 WSL 发行版 (名称/状态/版本/是否默认)
//   - startWslDistro(name): 启动指定发行版
//   - stopWslDistro(name): 停止指定发行版 (wsl --terminate)
//   - parseWslListOutput(): 解析 `wsl --list --verbose` 输出为 WslDistro[]
//
// 设计:
//   - 通过 runWslCommand (runtime.ts) 执行 wsl.exe, 参数白名单校验 (policy.ts)
//   - wsl --list --verbose 输出格式:
//       NAME                   STATE           VERSION
//     * Ubuntu                 Running         2
//       Debian                 Stopped         2
//   - 默认发行版前有 * 标记
//   - 启动发行版: wsl --distribution <name> (会启动并进入, 此处用 --exec 无操作启动)
//     实际: wsl -d <name> --exec /bin/true (启动发行版但不执行交互命令)
//   - 停止发行版: wsl --terminate <name>
//
// 参考: runtime.ts runWslCommand / policy.ts checkWslCommand

import { runWslCommand } from './runtime';
import { checkWslCommand, type PolicyCheckResult } from './policy';

// ─── 类型 ──────────────────────────────────────────────────────────────

/** WSL 发行版状态。 */
export type WslDistroState = 'Running' | 'Stopped' | 'Installing' | 'Converting' | 'Unknown';

/** WSL 发行版信息 (与 app 包 WslDistro 类型对齐)。 */
export interface WslDistro {
  /** 发行版名称 (如 "Ubuntu")。 */
  readonly name: string;
  /** 运行状态 (Running/Stopped/...)。 */
  readonly state: WslDistroState;
  /** WSL 版本 (1 或 2)。 */
  readonly version: number;
  /** 是否为默认发行版。 */
  readonly defaultDistro: boolean;
}

// ─── 公共 API ──────────────────────────────────────────────────────────

/**
 * 列出所有已安装的 WSL 发行版。
 *
 * 执行 `wsl.exe --list --verbose`, 解析输出为 WslDistro[]。
 * 非 Windows 或 WSL 未安装时返回空数组 (不抛错)。
 *
 * @returns 发行版列表 (可能为空)
 */
export async function listWslDistros(): Promise<WslDistro[]> {
  const args = ['--list', '--verbose'];
  const policyCheck = checkWslCommand(args);
  if (!policyCheck.allowed) {
    throw new Error(`WSL list denied by policy: ${policyCheck.reason}`);
  }

  try {
    const { stdout } = await runWslCommand(args);
    return parseWslListOutput(stdout);
  } catch (err) {
    // wsl --list 无发行版时退出码非 0, stderr 含 "没有已注册的分发"
    // 返回空数组而非抛错, 让 UI 显示 "无发行版"
    return [];
  }
}

/**
 * 启动指定 WSL 发行版。
 *
 * 使用 `wsl -d <name> --exec /bin/true` 启动发行版 (不执行交互命令)。
 * 启动后发行版状态变为 Running。
 *
 * @param name 发行版名称
 * @throws 名称非法 / WSL 不可用 / 启动失败
 */
export async function startWslDistro(name: string): Promise<void> {
  const args = ['--distribution', name, '--exec', '/bin/true'];
  const policyCheck = checkWslCommand(['--distribution', '--exec'], name);
  if (!policyCheck.allowed) {
    throw new Error(`WSL start denied by policy: ${policyCheck.reason}`);
  }

  await runWslCommand(args);
}

/**
 * 停止指定 WSL 发行版。
 *
 * 执行 `wsl --terminate <name>`, 终止该发行版的所有进程。
 *
 * @param name 发行版名称
 * @throws 名称非法 / WSL 不可用 / 停止失败
 */
export async function stopWslDistro(name: string): Promise<void> {
  const args = ['--terminate', name];
  const policyCheck = checkWslCommand(['--terminate'], name);
  if (!policyCheck.allowed) {
    throw new Error(`WSL stop denied by policy: ${policyCheck.reason}`);
  }

  await runWslCommand(args);
}

// ─── 输出解析 ──────────────────────────────────────────────────────────

/**
 * 解析 `wsl --list --verbose` 输出为 WslDistro[]。
 *
 * 输入格式 (UTF-16LE 已解码为字符串):
 *   NAME                   STATE           VERSION
 * * Ubuntu                 Running         2
 *   Debian                 Stopped         2
 *
 * 解析规则:
 *   - 跳过表头行 (NAME / STATE / VERSION)
 *   - 行首 * 表示默认发行版
 *   - 按空白分割为 [name, state, version] 三列
 *   - 空行跳过
 *
 * @param output wsl.exe stdout 文本
 * @returns 解析后的发行版列表
 */
export function parseWslListOutput(output: string): WslDistro[] {
  const lines = output.split(/\r?\n/);
  const distros: WslDistro[] = [];

  let headerSkipped = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // 跳过表头 (包含 NAME / STATE / VERSION)
    if (!headerSkipped) {
      if (/NAME\s+STATE\s+VERSION/i.test(line)) {
        headerSkipped = true;
        continue;
      }
      // 某些 wsl 版本表头无 VERSION 列, 但 --verbose 总是有的
      continue;
    }

    // 解析行: 可选 * 前缀 + 名称 + 状态 + 版本
    const parsed = parseDistroLine(line);
    if (parsed) {
      distros.push(parsed);
    }
  }

  return distros;
}

/**
 * 解析单行发行版信息。
 *
 * 行格式:
 *   * Ubuntu                 Running         2
 *     Debian                 Stopped         2
 *
 * @param line 已 trim 的行
 * @returns WslDistro 或 null (解析失败)
 */
function parseDistroLine(line: string): WslDistro | null {
  // 检测默认标记 (*)
  let defaultDistro = false;
  let rest = line;
  if (rest.startsWith('*')) {
    defaultDistro = true;
    rest = rest.slice(1).trim();
  }

  // 按空白分割: [name, state, version]
  const parts = rest.split(/\s+/);
  if (parts.length < 3) return null;

  const name = parts[0]!;
  const stateRaw = parts[1]!;
  const versionRaw = parts[2]!;

  const version = Number(versionRaw);
  if (!Number.isFinite(version) || version < 1) return null;

  return {
    name,
    state: normalizeState(stateRaw),
    version,
    defaultDistro,
  };
}

/** 将状态字符串规范化为 WslDistroState 联合类型。 */
function normalizeState(raw: string): WslDistroState {
  const lower = raw.toLowerCase();
  switch (lower) {
    case 'running':
      return 'Running';
    case 'stopped':
      return 'Stopped';
    case 'installing':
      return 'Installing';
    case 'converting':
      return 'Converting';
    default:
      return 'Unknown';
  }
}
