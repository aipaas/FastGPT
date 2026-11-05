"""平台级 agent 配置：代码 review 与开放 API 共用同一份读取/更新/探测口径。

配置只有一行（`review_agent_settings`），属于平台而不是某个业务功能：
- 代码 review 用它决定用哪个 CLI 起子进程；
- `/api/open/agent` 用它回答外部系统"这台平台能用什么 agent、装没装好"。
两边的字段口径必须同源，否则外部看到的状态和内部执行时的实际状态会分叉。
"""

from __future__ import annotations

import sys
from datetime import datetime

from fastapi import HTTPException

from .config import settings
from tools import agent_review as ar


def payload(cfg) -> dict:
    """对外/对内同一份配置视图；detected_path 现取，路径填错不用等任务失败才发现。"""
    tool = str(cfg.tool or "claude")
    return {
        "tool": tool,
        "executable": str(cfg.executable or ""),
        "platform": sys.platform,
        "detected_path": ar.cli_path(tool, cfg),
        "permission_flag": str(cfg.permission_flag or ""),
        "timeout_seconds": int(cfg.timeout_seconds or 1800),
        "concurrency": int(settings.review_agent_concurrency or 1),
        "updated_at": str(cfg.updated_at or ""),
        "updater": str(cfg.updater or ""),
    }


def apply_update(db, cfg, data: dict, updater: str) -> dict:
    """按"缺省即不覆盖"更新；executable 归一化掉复制路径时带上的首尾引号。

    显式路径是绑在「某个工具」上的：tool 变了而本次没显式给 executable 时清空旧路径，
    否则切到 csc 后仍拿着 claude.CMD，界面会探测出 claude、review 也跑错 CLI。
    """
    new_tool = data.get("tool")
    tool_changed = new_tool is not None and str(new_tool) != str(cfg.tool or "claude")
    if tool_changed and data.get("executable") is None:
        cfg.executable = ""
    for field, value in data.items():
        if value is None:
            continue
        if field == "executable":
            value = str(value or "").strip().strip('"').strip("'")
            if any(ch in value for ch in ("\n", "\r", "\x00")):
                raise HTTPException(status_code=422, detail="CLI 可执行文件路径不能包含换行或空字符")
        setattr(cfg, field, value)
    cfg.updated_at = datetime.now().isoformat(timespec="seconds")
    cfg.updater = updater
    db.commit()
    db.refresh(cfg)
    return payload(cfg)


def detect(db, tool: str) -> dict:
    """一键探测（含登录态）：切到另一种工具时不认上一个工具的显式路径。"""
    cfg = ar.ensure_settings(db)
    if tool != str(cfg.tool or "claude"):
        cfg = None
    return ar.detect_cli(tool, cfg)


def check(db) -> dict:
    return ar.preflight(db)


__all__ = ["payload", "apply_update", "detect", "check"]
