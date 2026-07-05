在工作区根目录执行 shell 命令。默认超时 30 秒。
输出截断到 200 行，每行最多 2000 字符。
禁止交互式命令（vim/nano/less/more/top/htop/man）。操作前需审批确认。

## 使用场景
- 运行构建命令（make、npm build、cargo build 等）
- 运行测试（pytest、npm test 等）
- 执行 git 操作
- 安装依赖
- 运行脚本

## 规则
- 命令在工作区根目录执行
- 禁止交互式命令（vim、nano、less、more、top、htop、man 等）
- 默认超时 30 秒，可配置（1-600 秒）
- stdout 和 stderr 都会捕获并返回
- 输出截断：最多 200 行，每行最多 2000 字符
- ANSI 转义序列自动清除
- 执行前需用户审批确认

## 参数
- `command`: 要执行的 shell 命令（必填）
- `timeout`: 超时时间（秒），默认 30，范围 1-600（可选）
