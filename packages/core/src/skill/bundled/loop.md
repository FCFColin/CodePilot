---
name: loop
description: "按固定间隔循环执行 prompt 或命令（如 /loop 5m /foo，默认 10 分钟间隔）"
whenToUse: "当用户想要设置周期性任务、轮询状态、或按间隔重复执行某操作时使用（如'每 5 分钟检查部署'）。不要用于一次性任务"
triggers: ["loop", "循环", "定时", "轮询", "周期", "cron", "recurring"]
---

# Loop: 循环执行

将输入解析为 `[interval] <prompt>` 并通过 cron 调度。

## 用法

```
/loop [interval] <prompt>
```

间隔格式：`Ns` / `Nm` / `Nh` / `Nd`（如 `5m`、`30m`、`2h`、`1d`）。最小粒度为 1 分钟。
如果未指定间隔，默认为 `10m`。

## 解析规则（按优先级）

1. **前导 token**：如果第一个空白分隔的 token 匹配 `^\d+[smhd]$`（如 `5m`、`2h`），则为间隔，其余为 prompt。
2. **尾部 "every" 子句**：如果输入以 `every <N><unit>` 或 `every <N> <unit-word>` 结尾（如 `every 20m`、`every 5 minutes`、`every 2 hours`），提取为间隔并从 prompt 中去除。仅当 "every" 后跟时间表达式时匹配——`check every PR` 无间隔。
3. **默认**：间隔为 `10m`，整个输入为 prompt。

如果解析后 prompt 为空，显示用法 `/loop [interval] <prompt>` 并停止——不要调用 cron 创建工具。

## 解析示例

- `5m /babysit-prs` → 间隔 `5m`，prompt `/babysit-prs`（规则 1）
- `check the deploy every 20m` → 间隔 `20m`，prompt `check the deploy`（规则 2）
- `run tests every 5 minutes` → 间隔 `5m`，prompt `run tests`（规则 2）
- `check the deploy` → 间隔 `10m`，prompt `check the deploy`（规则 3）
- `check every PR` → 间隔 `10m`，prompt `check every PR`（规则 3——"every" 后非时间）
- `5m` → 空 prompt → 显示用法

## 间隔 → cron 转换

支持的 suffix：`s`（秒，向上取整到分钟，最小 1）、`m`（分钟）、`h`（小时）、`d`（天）。

| 间隔模式             | cron 表达式         | 说明                                     |
|----------------------|---------------------|------------------------------------------|
| `Nm` where N ≤ 59    | `*/N * * * *`       | 每 N 分钟                                |
| `Nm` where N ≥ 60    | `0 */H * * *`       | 取整到小时（H = N/60，须整除 24）         |
| `Nh` where N ≤ 23    | `0 */N * * *`       | 每 N 小时                                |
| `Nd`                 | `0 0 */N * *`       | 每 N 天午夜                              |
| `Ns`                 | 视为 `ceil(N/60)m`  | cron 最小粒度为 1 分钟                    |

**如果间隔不能整除其单位**（如 `7m` → `*/7 * * * *` 在 :56→:00 间隔不均；`90m` → 1.5h cron 无法表达），选择最近的干净间隔并告知用户你取整到了什么。

## 执行步骤

1. 调用 cron 创建工具，参数：
   - `cron`：上表的 cron 表达式
   - `prompt`：解析出的 prompt，逐字传递（slash 命令原样传递）
   - `recurring`：`true`
2. 简要确认：已调度什么、cron 表达式、人类可读的频率、周期任务自动过期天数、可用 cron 删除工具取消（附带 job ID）。
3. **然后立即执行解析出的 prompt**——不要等待第一次 cron 触发。如果是 slash 命令，通过 skill 工具调用；否则直接执行。

## 注意事项

- 周期任务在指定天数后自动过期
- 用户可随时用 cron 删除工具取消（需 job ID）
- 间隔不能小于 1 分钟（cron 限制）
- `Ns`（秒）会向上取整到分钟
