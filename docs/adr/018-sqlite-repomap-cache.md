# ADR-018: RepoMap 使用 SQLite 缓存符号提取结果

## 状态

Accepted — 2026-06-26

（此决策已在代码中实施但从未被正式记录，本 ADR 为追溯性文档化。）

## 上下文

CodePilot CLI 的 RepoMap 功能（`repomap/mapper.py`）使用 tree-sitter 解析工作区内的 Python 源文件，提取类与函数符号，构建文件间引用图并运行 PageRank 排序，生成紧凑的仓库结构摘要文本。

对于中大型仓库（100+ Python 文件），每次构建 RepoMap 都重新解析所有文件会导致明显延迟（tree-sitter 解析 + 文件读取 + 图算法）。需要缓存机制避免重复解析。

缓存失效的挑战：文件内容可能随时变化，缓存需要检测文件是否被修改。

## 决策

使用 SQLite 持久化缓存符号提取结果，以「文件路径 + mtime」为缓存键。

实现在 `src/codepilot/repomap/mapper.py:547-597`：

```python
# 缓存表结构
CREATE TABLE IF NOT EXISTS symbols (
    key TEXT PRIMARY KEY,    -- "{file_path}|{mtime}"
    value TEXT NOT NULL      -- JSON 序列化的 Symbol 列表
)
```

缓存逻辑：
1. `_get_symbols(file_path)` 先检查缓存（`_cache_get`）
2. 缓存命中则直接反序列化返回
3. 缓存未命中则调用 `_parse_python()` 实际解析，结果写入缓存（`_cache_put`）
4. 缓存键包含 `file_path.stat().st_mtime`，文件修改后 mtime 变化，缓存自动失效

SQLite 数据库文件位置：`<workspace>/.codepilot/repomap_cache.db`

## 理由

1. **Python 标准库：** `sqlite3` 是 Python 标准库模块，无需额外依赖。
2. **持久化：** 缓存跨会话持久化，首次构建后的后续会话可复用缓存。
3. **mtime 失效策略：** `st_mtime` 是检测文件变更的最快方式（无需读取文件内容计算 hash），对于 tree-sitter 解析场景精度足够。
4. **查询性能：** SQLite 的主键查询是 O(log n)，对于 1000+ 文件的仓库也能快速响应。
5. **存储效率：** JSON 序列化的 Symbol 列表通常 < 1KB/文件，SQLite 的 B-tree 存储效率优于文件系统缓存。

## 放弃的替代方案

- **内存 LRU 缓存（`functools.lru_cache`）：** 已排除。原因：缓存不跨会话持久化，每次启动 CLI 都需要重新解析所有文件。
- **文件系统缓存（每个文件一个 `.cache` 文件）：** 已排除。原因：1000+ 文件意味着 1000+ 缓存文件，inode 压力和查找效率差。
- **mtime + content hash 组合键：** 已排除。原因：计算文件 hash 需要读取文件全部内容，抵消了缓存的意义。mtime 在实践中足够可靠。
- **`.codepilot_cache/` 目录下的 JSON 文件：** 已排除。原因：文件系统不适合频繁的随机读写，SQLite 的事务保证更可靠。

## 后果

### 优势

- 跨会话缓存复用，显著减少 RepoMap 构建时间
- 零额外依赖（sqlite3 是标准库）
- mtime 变化检测比 content hash 快几个数量级
- 缓存数据独立于源代码，可随时删除重建

### 劣势

- SQLite 连接需要显式关闭（`close()` 方法），异常路径可能泄漏（参见 TASK-010）
- mtime 在某些文件系统（如 NFS）上精度可能不足（通常为秒级，极端情况下同一秒内修改可能漏检）
- 缓存数据库文件 `.codepilot/repomap_cache.db` 需要在 `.gitignore` 中排除（已排除 `.codepilot/` 目录）
- SQLite 的同步 I/O 与项目的 async-first 架构不完全一致（当前在 `asyncio.to_thread` 中调用或直接同步调用）

## 验证口径

- `repomap/mapper.py` 的 `_get_symbols()` 方法先查缓存再解析
- `_parse_call_count` 属性可用于测试验证缓存命中
- 缓存键格式为 `"{file_path}|{mtime}"`
- `close()` 方法关闭 SQLite 连接
