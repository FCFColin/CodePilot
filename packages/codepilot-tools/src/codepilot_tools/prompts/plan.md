创建或更新执行计划。制定步骤列表，跟踪进度。适用于复杂任务的规划和执行跟踪。

## 使用场景
- 将复杂任务分解为可执行的步骤
- 跟踪多步骤任务的进度
- 在长时间任务中标记已完成和进行中的步骤

## 规则
- `create`: 创建新计划，需要 title 和 steps
- `update`: 更新指定步骤的状态
- `status`: 查看当前计划状态

## 参数
- `action`: 操作类型：create=创建计划，update=更新步骤状态，status=查看当前计划（必填）
- `title`: 计划标题（create 时必需）
- `steps`: 步骤列表，每个步骤有 id、description、status（create 时必需）
- `step_id`: 要更新的步骤 ID（update 时必需）
- `step_status`: 新状态：pending/in_progress/completed/failed（update 时必需）
