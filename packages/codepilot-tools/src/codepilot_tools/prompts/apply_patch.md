# apply_patch 工具使用指南

## 何时使用

当你需要对文件进行精确的行级修改时，使用 `apply_patch` 工具。它特别适合：

1. **多文件批量修改**：一次修改多个文件。
2. **精确行级编辑**：需要确保修改位置的上下文匹配。
3. **新增文件**：通过 `/dev/null` 作为旧文件路径创建新文件。
4. **删除文件**：通过 `/dev/null` 作为新文件路径删除文件。

## 参数说明

- `patch`（必填）：unified-diff 格式的补丁文本。

## 补丁格式

补丁必须遵循标准 unified-diff 格式：

```
--- old_file_path
+++ new_file_path
@@ -old_start,old_count +new_start,new_count @@
 context line
-removed line
+added line
 context line
```

### 文件路径

- 修改文件：`--- path/to/file` / `+++ path/to/file`
- 新增文件：`--- /dev/null` / `+++ path/to/new_file`
- 删除文件：`--- path/to/file` / `+++ /dev/null`
- 路径相对于工作区根目录，可使用 `a/` `b/` 前缀（会被自动去除）

### Hunk 头

`@@ -old_start,old_count +new_start,new_count @@`

- `old_start`：旧文件中的起始行号（1-based）
- `old_count`：旧文件中的行数
- `new_start`：新文件中的起始行号（1-based）
- `new_count`：新文件中的行数

### 行前缀

- ` `（空格）：上下文行（未修改，用于匹配定位）
- `-`：删除行（从旧文件中移除）
- `+`：新增行（添加到新文件中）

## 使用规范

1. **提供足够的上下文行**：每个 hunk 至少包含 1-2 行上下文行，确保修改位置准确。
2. **行号准确**：hunk 头中的行号必须与文件实际行号对应。
3. **一次一个补丁**：每次调用包含完整的多文件补丁，不要分多次。
4. **不要修改未提及的行**：只包含需要修改的行及其上下文。

## 示例

### 修改文件

```
--- src/utils.py
+++ src/utils.py
@@ -10,7 +10,7 @@
 def calculate(a, b):
     """计算两个数的和。"""
-    return a + b
+    return a + b + 1
     # 以下不变
     result = a + b
```

### 新增文件

```
--- /dev/null
+++ src/new_module.py
@@ -0,0 +1,3 @@
+"""新模块。"""
+
+def hello() -> str:
+    return "world"
```

### 删除文件

```
--- src/old_module.py
+++ /dev/null
@@ -1,5 +0,0 @@
-"""旧模块。"""
-
-def old_function():
-    pass
```
