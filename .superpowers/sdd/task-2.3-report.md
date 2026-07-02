# Task 2.3 Report: 拆分 security 实现与协议

**Status: ✅ Complete**

## Changes
- Created `src/codepilot/security/_protocols.py` — re-exports `ApprovalInterface` and `SandboxInterface` from `codepilot.protocols._security`
- Created `src/codepilot/security/__init__.py` — exposes `ApprovalInterface`, `SandboxInterface`, `Sandbox`, `ApprovalManager`, `ValidationResult`

## Verification
```
python -c "from codepilot.security import ApprovalInterface, SandboxInterface, Sandbox, ApprovalManager; print('OK')"
> OK
```

## Commit
`915b3c7` — `refactor(security): expose interfaces via _protocols.py`