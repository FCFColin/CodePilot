# 📋 Todo CLI

一个基于 **click** + **SQLite** 的轻量级命令行待办事项管理工具。

## 项目结构

```
todo/
├── __init__.py    # 包初始化
├── cli.py         # Click CLI 入口与子命令
├── database.py    # SQLite 数据库操作
├── models.py      # Todo 数据模型
└── utils.py       # 格式化等辅助函数
```

## 安装

```bash
pip install click

# 将项目根目录加入 Python 路径，或安装为本包：
pip install -e .
```

## 用法

```bash
# 查看所有子命令
python -m todo.cli --help

# 添加待办
python -m todo.cli add "买牛奶" -d "全脂，2L装"
python -m todo.cli add "写周报"

# 列出所有待办（默认只显示未完成的）
python -m todo.cli list

# 列出包含已完成的
python -m todo.cli list --all

# 标记完成
python -m todo.cli done 1

# 删除待办
python -m todo.cli delete 2

# 指定自定义数据库路径
python -m todo.cli --db ./my_todos.db list
```

## 命令详解

| 命令          | 说明                        | 示例                              |
| ------------- | --------------------------- | --------------------------------- |
| `add`         | 添加新待办                  | `add "开会" -d "下午3点"`         |
| `list`        | 列出待办（默认仅未完成）    | `list` / `list --all`             |
| `done`        | 标记为已完成                | `done 1`                          |
| `delete`      | 删除待办                    | `delete 3`                        |

## 数据库

- 默认存储路径：`~/.todo.db`
- 可通过 `--db` 选项自定义路径
- 数据库会在首次运行时自动创建表
