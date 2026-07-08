# ADR-019: 使用 filelock 库进行跨进程文件锁同步

## 状态

Accepted — 2026-06-26

（此决策已在代码中实施但从未被正式记录，本 ADR 为追溯性文档化。）

## 上下文

CodePilot CLI 是单用户、单进程的本地工具，但在以下场景中可能出现多个 CLI 实例同时操作同一文件：

1. **记忆系统：** 用户在同一项目目录下开了两个终端，各自运行 `codepilot`。两个实例同时写入 `.codepilot/memories.md` 或 `~/.codepilot/memories.json`，可能导致丢失更新（lost update）。
2. **会话存储：** 两个实例同时保存会话到同一 JSONL 文件，可能导致文件损坏。
3. **配置文件：** 多个实例同时读写配置文件。

`asyncio.Lock` 只能保护单进程内的并发，无法跨进程同步。

## 决策

使用 `filelock` 库（`FileLock`）进行跨进程文件锁同步。

使用场景：
- `memory/manager.py:57,73,97,116,129,145,196,211` — 所有记忆 CRUD 操作
- `session/storage.py` — 会话文件写入

使用模式：
```python
from filelock import FileLock

lock_path = str(file_path) + ".lock"
with FileLock(lock_path, is_singleton=True):
    # 读-改-写操作
    existing = read_file()
    updated = modify(existing)
    write_file(updated)
```

关键设计：
- 锁文件路径为目标文件路径加 `.lock` 后缀
- `is_singleton=True` 确保同一进程内多次获取锁不会死锁
- 锁在 `with` 块退出时自动释放
- 读-改-写操作在锁内完成，确保原子性

## 理由

1. **跨进程安全：** `filelock` 底层使用 OS 级文件锁（Windows: `LockFileEx`，Unix: `flock`），确保跨进程互斥。
2. **活跃维护：** `filelock` 是 Python 生态中最流行的文件锁库，跨平台支持完善。
3. **`is_singleton=True` 避免死锁：** 同一进程内多次获取同一锁不会阻塞，适合嵌套调用场景。
4. **与原子写入配合：** `FileLock` 保护读-改-写的原子性，`atomic_write()`（`utils.py`）保证写入本身的原子性，两者组合提供完整的并发安全。
5. **无需数据库：** 不引入 SQLite 或 Redis 等重型同步机制，与"精简本地 CLI"定位一致。

## 放弃的替代方案

- **`asyncio.Lock`：** 已排除。原因：只能保护单进程内并发，两个 CLI 实例是不同进程。
- **`flock` 系统调用（`fcntl` 模块）：** 已排除。原因：Windows 不支持 `fcntl.flock`，跨平台需要条件分支。`filelock` 已处理跨平台兼容。
- **SQLite WAL 模式：** 已排除。原因：将所有数据迁移到 SQLite 才能利用其并发控制，过度设计。
- **文件存在性标志（`.lock` 文件存在即锁定）：** 已排除。原因：进程崩溃时锁文件不会被清理，导致死锁。`filelock` 使用 OS 级锁，进程退出时自动释放。

## 后果

### 优势

- 跨进程并发安全，防止丢失更新
- 跨平台兼容（Windows/Linux/macOS）
- `is_singleton=True` 避免同进程嵌套死锁
- 与 `atomic_write` 组合提供完整的崩溃安全保证

### 劣势

- 每次文件操作都需要获取/释放锁，有微小的性能开销（通常 < 1ms）
- `.lock` 文件会留在磁盘上（虽然内容为空），可能在某些目录列表中造成干扰
- `FileLock` 是同步阻塞调用，在 async 上下文中使用时会阻塞事件循环（当前通过 `asyncio.to_thread` 或直接在同步上下文中使用缓解）

## 验证口径

- `rg "FileLock" src/` 命中所有需要跨进程同步的文件操作
- 所有使用 `FileLock` 的地方都在 `with` 块内完成读-改-写
- `is_singleton=True` 参数在所有 `FileLock` 构造中使用
