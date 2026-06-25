"""企业合规审计日志通道 AuditLogger。

为满足 SOC2 Type II 与 PCI-DSS 要求，所有安全敏感操作必须留下不可篡改的
操作轨迹。本模块提供独立的审计日志通道，将事件以 JSON Lines 格式追加写入
~/.codepilot/audit.jsonl，与主日志系统完全隔离。

设计要点：
- 独立 structlog logger（名称 "audit"），使用 JSON 渲染器，不与主日志混淆
- 原子写入：append 模式 + 即时 flush，确保进程崩溃不丢失审计记录
- 目录权限 0o700，仅属主可访问，防止未授权读取
- 每条审计事件包含 ISO 时间戳、事件类型、请求 ID、详情字典
- 详情字典中的 user_input 字段自动截断脱敏，避免敏感信息泄露
- HMAC-SHA256 签名防篡改：每条记录包含 signature 字段，密钥从环境变量
  CODEPILOT_AUDIT_HMAC_KEY 读取，缺失时使用随机密钥并 warn
- SHA256 哈希链：每条记录包含 prev_hash 字段，形成链式结构

审计事件类型覆盖：
- YOLO_MODE_TOGGLE：YOLO 模式开关切换（影响所有操作审批）
- COMMAND_BLOCKED：命令被安全策略拦截
- PATH_BLOCKED：路径被安全策略拦截
- OPERATION_APPROVED：操作经用户审批通过
- OPERATION_REJECTED：操作被用户审批拒绝
- CIRCUIT_BREAKER_STATE_CHANGE：熔断器状态变更
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import threading
from datetime import UTC, datetime
from enum import StrEnum
from pathlib import Path
from typing import Any

import structlog

# ============================================================================
# 审计事件类型枚举
# ============================================================================


class AuditEventType(StrEnum):
    """审计事件类型。

    每个值对应一类安全敏感操作，用于审计日志的 event_type 字段。
    继承 str 使其可直接序列化为 JSON 字符串。
    """

    YOLO_MODE_TOGGLE = "YOLO_MODE_TOGGLE"
    COMMAND_BLOCKED = "COMMAND_BLOCKED"
    PATH_BLOCKED = "PATH_BLOCKED"
    OPERATION_APPROVED = "OPERATION_APPROVED"
    OPERATION_REJECTED = "OPERATION_REJECTED"
    CIRCUIT_BREAKER_STATE_CHANGE = "CIRCUIT_BREAKER_STATE_CHANGE"


# ============================================================================
# 常量
# ============================================================================

# 审计日志目录与文件路径
_AUDIT_DIR = Path(os.path.expanduser("~")) / ".codepilot"
_AUDIT_FILE = _AUDIT_DIR / "audit.jsonl"

# user_input 字段最大保留长度（超出截断并添加标记）
_MAX_USER_INPUT_LENGTH = 256
_TRUNCATION_SUFFIX = "...[truncated]"

# 目录权限：仅属主读写执行
_DIR_PERMISSIONS = 0o700

# 日志轮转：文件大小阈值（默认 50MB）与保留轮转文件数
_MAX_FILE_SIZE = 50 * 1024 * 1024  # 50 MB
_MAX_BACKUP_COUNT = 5

# fsync 策略：默认开启确保审计记录不丢失；
# 高吞吐场景可设为 false 以牺牲持久性换取性能（T16）
_FSYNC_ENABLED = os.environ.get("CODEPILOT_AUDIT_FSYNC", "true").lower() not in (
    "false",
    "0",
    "no",
)


# ============================================================================
# 辅助函数
# ============================================================================


def _sanitize_user_input(value: str | None) -> str | None:
    """脱敏并截断用户输入，防止审计日志中泄露过长或敏感内容。

    Args:
        value: 原始用户输入字符串，可为 None。

    Returns:
        截断后的字符串（超出长度时添加 ...[truncated] 后缀），None 原样返回。
    """
    if value is None:
        return None
    if len(value) <= _MAX_USER_INPUT_LENGTH:
        return value
    return value[:_MAX_USER_INPUT_LENGTH] + _TRUNCATION_SUFFIX


def _ensure_audit_dir() -> None:
    """确保审计日志目录存在且权限正确。

    目录不存在时创建并设置权限为 0o700；
    目录已存在时不修改权限（避免影响用户自定义配置）。
    """
    if not _AUDIT_DIR.exists():
        _AUDIT_DIR.mkdir(parents=True, mode=_DIR_PERMISSIONS, exist_ok=True)
        # mkdir 的 mode 受 umask 影响，显式 chmod 确保权限正确
        _AUDIT_DIR.chmod(_DIR_PERMISSIONS)


# ============================================================================
# AuditLogger
# ============================================================================


class AuditLogger:
    """企业合规审计日志记录器。

    使用独立的 structlog logger（名称 "audit"）与 JSON 渲染器，将审计事件
    以 JSON Lines 格式追加写入 ~/.codepilot/audit.jsonl。

    写入策略：append 模式 + 即时 flush，确保每条审计记录在写入后立即可见于
    文件系统，进程崩溃不会丢失已记录的审计事件。

    防篡改：每条记录包含 prev_hash 字段，形成 SHA256 哈希链，任何记录的
    篡改都会导致后续链断裂。

    用法::

        from codepilot.audit import audit_logger, AuditEventType

        audit_logger.log(AuditEventType.COMMAND_BLOCKED,
                         user_input="rm -rf /", reason="blacklisted")
    """

    _GENESIS_HASH = "0" * 64

    def __init__(self, audit_file: Path | None = None) -> None:
        """初始化审计日志记录器。

        Args:
            audit_file: 审计日志文件路径，默认为 ~/.codepilot/audit.jsonl。
        """
        self._audit_file: Path = audit_file or _AUDIT_FILE
        # 线程锁：保护并发写入与哈希链更新
        self._lock: threading.Lock = threading.Lock()
        # 配置独立的 structlog 审计 logger
        # 使用 JSON 渲染器，确保输出为结构化 JSON
        self._logger = structlog.get_logger("audit")
        # 加载 HMAC 签名密钥
        self._hmac_key: bytes = self._load_hmac_key()
        # 恢复哈希链：从已有审计文件读取最后一条记录的哈希
        self._last_hash: str = self._recover_last_hash()

    def _recover_last_hash(self) -> str:
        """从已有审计文件恢复哈希链的最后一个哈希值。

        读取审计文件的最后一行，计算其哈希作为链的延续点。
        如果文件不存在或为空，返回创世哈希。
        """
        if not self._audit_file.exists():
            return self._GENESIS_HASH
        try:
            last_line: str | None = None
            with self._audit_file.open("r", encoding="utf-8") as f:
                for line in f:
                    stripped = line.strip()
                    if stripped:
                        last_line = stripped
            if last_line is None:
                return self._GENESIS_HASH
            record = json.loads(last_line)
            return self._compute_hash(record)
        except (OSError, json.JSONDecodeError):
            return self._GENESIS_HASH

    @staticmethod
    def _compute_hash(record: dict[str, Any]) -> str:
        """计算记录的 SHA256 哈希值（排除 prev_hash 字段）。"""
        record_copy = {k: v for k, v in record.items() if k != "prev_hash"}
        content = json.dumps(record_copy, sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(content.encode()).hexdigest()

    def _load_hmac_key(self) -> bytes:
        """加载或生成 HMAC 密钥。

        优先从环境变量 CODEPILOT_AUDIT_HMAC_KEY 读取；
        环境变量缺失时生成随机密钥并发出警告（重启后无法验证之前的日志）。
        """
        key = os.environ.get("CODEPILOT_AUDIT_HMAC_KEY")
        if key:
            return key.encode()
        # 环境变量缺失：使用随机密钥，重启后无法验证之前的日志
        key = secrets.token_hex(32)
        self._logger.warning(
            "CODEPILOT_AUDIT_HMAC_KEY 环境变量未设置，已生成随机 HMAC 密钥，"
            "重启后无法验证之前的审计日志签名",
        )
        return key.encode()

    def _rotate_if_needed(self) -> None:
        """检查审计日志文件大小，超过阈值时执行轮转。

        轮转策略：
        1. 删除序号最大的轮转文件（若已达 _MAX_BACKUP_COUNT）
        2. 将已有轮转文件序号递增（.N → .N+1）
        3. 将当前日志文件重命名为 .1
        4. 轮转后哈希链重置为创世哈希（新文件开启新链）

        轮转文件命名：audit.jsonl.1, audit.jsonl.2, ..., audit.jsonl.5
        """
        try:
            if not self._audit_file.exists():
                return
            file_size = self._audit_file.stat().st_size
            if file_size < _MAX_FILE_SIZE:
                return
        except OSError:
            return

        # 执行轮转
        audit_dir = self._audit_file.parent
        stem = self._audit_file.stem  # "audit"
        suffix = self._audit_file.suffix  # ".jsonl"

        # 1. 删除序号最大的轮转文件
        oldest = audit_dir / f"{stem}{suffix}.{_MAX_BACKUP_COUNT}"
        if oldest.exists():
            try:
                oldest.unlink()
            except OSError:
                self._logger.warning("轮转文件删除失败", path=str(oldest))

        # 2. 将已有轮转文件序号递增（从大到小，避免覆盖）
        for i in range(_MAX_BACKUP_COUNT - 1, 0, -1):
            src = audit_dir / f"{stem}{suffix}.{i}"
            dst = audit_dir / f"{stem}{suffix}.{i + 1}"
            if src.exists():
                try:
                    src.rename(dst)
                except OSError:
                    self._logger.warning(
                        "轮转文件重命名失败",
                        src=str(src),
                        dst=str(dst),
                    )

        # 3. 将当前文件重命名为 .1
        backup_1 = audit_dir / f"{stem}{suffix}.1"
        try:
            self._audit_file.rename(backup_1)
        except OSError:
            self._logger.warning(
                "审计日志轮转重命名失败",
                src=str(self._audit_file),
                dst=str(backup_1),
            )
            return

        # 4. 哈希链重置：新文件开启新链
        self._last_hash = self._GENESIS_HASH
        self._logger.info(
            "审计日志已轮转",
            max_size=_MAX_FILE_SIZE,
            backup_count=_MAX_BACKUP_COUNT,
        )

    def _sign_record(self, record: dict[str, Any]) -> str:
        """为审计记录生成 HMAC-SHA256 签名。

        对记录中除 signature 外的所有字段按 key 排序后拼接计算签名，
        确保任何字段篡改都能被检测到。
        """
        # 排除 signature 字段，按 key 排序后序列化
        payload = {k: v for k, v in record.items() if k != "signature"}
        msg = json.dumps(payload, sort_keys=True, ensure_ascii=False)
        return hmac.new(self._hmac_key, msg.encode(), hashlib.sha256).hexdigest()

    @classmethod
    def verify_integrity(cls, log_path: str, hmac_key: bytes) -> list[dict[str, Any]]:
        """验证审计日志文件中每条记录的签名完整性与哈希链连续性。

        Args:
            log_path: 审计日志文件路径。
            hmac_key: 用于验证签名的 HMAC 密钥。

        Returns:
            验证失败的记录列表（空列表表示全部通过）。
        """
        failed: list[dict[str, Any]] = []
        expected_prev_hash: str = cls._GENESIS_HASH
        with open(log_path, encoding="utf-8") as f:
            for line_no, line in enumerate(f, 1):
                line = line.strip()
                if not line:
                    continue
                try:
                    record = json.loads(line)
                except json.JSONDecodeError:
                    failed.append({"line": line_no, "error": "invalid_json"})
                    continue

                # 验证哈希链连续性
                prev_hash = record.get("prev_hash", "")
                if prev_hash != expected_prev_hash:
                    failed.append({"line": line_no, "error": "hash_chain_broken"})
                expected_prev_hash = cls._compute_hash(record)

                # 验证 HMAC 签名
                signature = record.pop("signature", None)
                if not signature:
                    failed.append({"line": line_no, "error": "missing_signature"})
                    continue
                # 与 _sign_record 相同的计算逻辑：排除 signature 后 JSON 序列化
                payload = {k: v for k, v in record.items() if k != "signature"}
                msg = json.dumps(payload, sort_keys=True, ensure_ascii=False)
                expected = hmac.new(
                    hmac_key,
                    msg.encode(),
                    hashlib.sha256,
                ).hexdigest()
                if not hmac.compare_digest(signature, expected):
                    failed.append({"line": line_no, "error": "signature_mismatch"})
        return failed

    def log(self, event_type: AuditEventType, **details: Any) -> None:
        """记录一条审计事件。

        构造包含 timestamp、event_type、request_id、details 的审计记录，
        以 JSON Lines 格式原子追加写入审计日志文件。

        Args:
            event_type: 审计事件类型（AuditEventType 枚举值）。
            **details: 审计事件详情键值对，如 user_input、reason 等。
                       user_input 字段会自动截断脱敏。
        """
        # 脱敏 user_input
        if "user_input" in details:
            details["user_input"] = _sanitize_user_input(details["user_input"])

        with self._lock:
            # 构造审计记录
            record: dict[str, Any] = {
                "prev_hash": self._last_hash,
                "schema_version": 1,
                "timestamp": datetime.now(UTC).isoformat(),
                "event_type": event_type.value,
                "details": details,
            }

            # 从 structlog 上下文变量获取 request_id
            # structlog.contextvars 中若绑定了 request_id，则自动附加
            try:
                import structlog.contextvars as cv

                bound_vars = cv.get_contextvars()
                if "request_id" in bound_vars:
                    record["request_id"] = bound_vars["request_id"]
            except Exception:
                # contextvars 不可用时，不附加 request_id
                pass

            # 为记录添加 HMAC 签名
            record["signature"] = self._sign_record(record)

            # 计算本条记录的哈希，作为下一条记录的 prev_hash
            self._last_hash = self._compute_hash(record)

            # 原子写入：append 模式 + 即时 flush
            # fsync 确保数据落盘，可通过 CODEPILOT_AUDIT_FSYNC=false 禁用
            try:
                _ensure_audit_dir()
                self._rotate_if_needed()
                with self._audit_file.open("a", encoding="utf-8") as f:
                    f.write(json.dumps(record, ensure_ascii=False, default=str) + "\n")
                    f.flush()
                    if _FSYNC_ENABLED:
                        os.fsync(f.fileno())
            except OSError:
                # 审计日志写入失败不应中断业务流程，仅通过 logger 报警
                self._logger.error("审计日志写入失败", event_type=event_type.value)

    # 便捷方法：按事件类型提供语义化接口

    def log_yolo_toggle(self, enabled: bool, **details: Any) -> None:
        """记录 YOLO 模式切换事件。"""
        self.log(
            AuditEventType.YOLO_MODE_TOGGLE,
            enabled=enabled,
            **details,
        )

    def log_command_blocked(self, command: str, reason: str, **details: Any) -> None:
        """记录命令被拦截事件。"""
        self.log(
            AuditEventType.COMMAND_BLOCKED,
            user_input=command,
            reason=reason,
            **details,
        )

    def log_path_blocked(self, path: str, reason: str, **details: Any) -> None:
        """记录路径被拦截事件。"""
        self.log(
            AuditEventType.PATH_BLOCKED,
            user_input=path,
            reason=reason,
            **details,
        )

    def log_operation_approved(self, operation: str, **details: Any) -> None:
        """记录操作审批通过事件。"""
        self.log(
            AuditEventType.OPERATION_APPROVED,
            operation=operation,
            **details,
        )

    def log_operation_rejected(self, operation: str, **details: Any) -> None:
        """记录操作审批拒绝事件。"""
        self.log(
            AuditEventType.OPERATION_REJECTED,
            operation=operation,
            **details,
        )

    def log_circuit_breaker_change(
        self, old_state: str, new_state: str, **details: Any
    ) -> None:
        """记录熔断器状态变更事件。"""
        self.log(
            AuditEventType.CIRCUIT_BREAKER_STATE_CHANGE,
            old_state=old_state,
            new_state=new_state,
            **details,
        )


# ============================================================================
# 模块级单例与便捷函数
# ============================================================================

# 模块级审计日志单例
audit_logger = AuditLogger()


def log_audit(event_type: AuditEventType, **details: Any) -> None:
    """便捷函数：通过模块级单例记录审计事件。

    等价于 ``audit_logger.log(event_type, **details)``，减少导入开销。

    Args:
        event_type: 审计事件类型。
        **details: 审计事件详情键值对。
    """
    audit_logger.log(event_type, **details)


def verify_audit_integrity(
    log_path: str | None = None,
    hmac_key: bytes | None = None,
) -> list[dict[str, Any]]:
    """验证审计日志完整性（便捷函数）。

    验证每条记录的 HMAC-SHA256 签名与哈希链连续性。

    Args:
        log_path: 审计日志文件路径，默认为 ~/.codepilot/audit.jsonl。
        hmac_key: HMAC 密钥，默认从环境变量 CODEPILOT_AUDIT_HMAC_KEY 读取。

    Returns:
        验证失败的记录列表（空列表表示全部通过）。
    """
    path = log_path or str(_AUDIT_FILE)
    key = hmac_key or os.environ.get("CODEPILOT_AUDIT_HMAC_KEY", "").encode()
    if not key:
        raise ValueError(
            "HMAC 密钥未提供：请通过 hmac_key 参数"
            "或 CODEPILOT_AUDIT_HMAC_KEY 环境变量指定"
        )
    return AuditLogger.verify_integrity(path, key)


__all__ = [
    "AuditEventType",
    "AuditLogger",
    "audit_logger",
    "log_audit",
    "verify_audit_integrity",
]
