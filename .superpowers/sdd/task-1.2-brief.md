### Task 1.2: 抽象 crypto 加密接口

**Files:**
- Modify: `src/codepilot/crypto.py`
- Create: `src/codepilot/protocols/_crypto.py`

**Interfaces:**
- Produces: `CryptographerProtocol` 可被 mock 用于测试

- [ ] **Step 1: 创建 `src/codepilot/protocols/_crypto.py`**
```python
from __future__ import annotations

from typing import Protocol, runtime_checkable


@runtime_checkable
class CryptographerProtocol(Protocol):
    def encrypt(self, plaintext: str) -> str: ...
    def decrypt(self, ciphertext: str) -> str: ...
    def rotate_key(self) -> None: ...
```

- [ ] **Step 2: 修改 `src/codepilot/crypto.py`，分离协议与实现**

顶部导入协议：
```python
from codepilot.protocols._crypto import CryptographerProtocol
```

关键类/函数改为显式实现 CryptographerProtocol，不改变行为。

- [ ] **Step 3: 验证测试通过**
```bash
cd D:\Project\编码智能体CLI
python -m pytest tests/ -x -q --timeout=30 -k "crypto" 2>&1
```

- [ ] **Step 4: 提交**
```bash
git add src/codepilot/protocols/_crypto.py src/codepilot/crypto.py
git commit -m "refactor(crypto): extract CryptographerProtocol to shared protocols"
```

---

### Task 1.3: 抽象 resilience 接口
