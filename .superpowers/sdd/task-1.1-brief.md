### Task 1.1: 清理 exceptions 层次，实现零外部依赖

**Files:**
- Verify: `src/codepilot/exceptions.py` - 确认零外部依赖（当前已满足）
- Check all imports in exceptions.py to ensure no code references outside Foundation

**Interfaces:**
- Produces: 验证 Foundation 模块确实零外部依赖

- [ ] **Step 1: 审查 exceptions.py 的所有 import**
```bash
cd D:\Project\编码智能体CLI
python -c "
import ast, sys
with open('src/codepilot/exceptions.py') as f:
    tree = ast.parse(f.read())
imports = set()
for node in ast.walk(tree):
    if isinstance(node, ast.Import):
        for alias in node.names:
            imports.add(alias.name.split('.')[0])
    elif isinstance(node, ast.ImportFrom):
        if node.module:
            imports.add(node.module.split('.')[0])
stdlib = {'abc', 'typing', 'enum', 'dataclasses', 'functools', 'collections'}
external = imports - stdlib
print(f'External imports: {external}')
if external:
    print('FAIL: exceptions.py has external deps')
    sys.exit(1)
else:
    print('PASS: exceptions.py is zero-external-dep')
"
```
Expected: `PASS: exceptions.py is zero-external-dep`

- [ ] **Step 2: 提交**（如无变更，跳过；如有改进，提交）
```bash
git add src/codepilot/exceptions.py
git commit -m "refactor: ensure exceptions.py has zero external dependencies"
```

---

### Task 1.2: 抽象 crypto 加密接口
