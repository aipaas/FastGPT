"""定时触发器构造：FastGPT 更新 / 代码图谱索引 / 代码 review 扫描三条调度器共用一套周期语义。

schedule_mode 只有两种且优先级明确：interval 且间隔 >=1 分钟才走 IntervalTrigger，
否则一律降级为 daily cron——非法间隔不能静默不跑（沿用 KB 调度器既有行为）。
"""

from __future__ import annotations

from typing import Any, Tuple

from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger


def to_int(value: object, default: int = 0) -> int:
    """legacy Column 声明下实例属性静态类型是 Column[int]，运行时是 plain int；统一走 str 转换。"""
    try:
        return int(str(value))
    except (TypeError, ValueError):
        return default


def build_trigger(schedule_mode: str, cron_hour: int, cron_minute: int,
                  interval_minutes: int = 0) -> Tuple[Any, str]:
    """返回 (trigger, 人类可读周期)；描述串与界面「定时」列同源，避免两处各写一份。"""
    minutes = to_int(interval_minutes, 0)
    if str(schedule_mode or "daily") == "interval" and minutes >= 1:
        return IntervalTrigger(minutes=minutes), f"每 {minutes} 分钟"
    hour, minute = to_int(cron_hour, 3), to_int(cron_minute, 0)
    return CronTrigger(hour=hour, minute=minute), f"每天 {hour:02d}:{minute:02d}"


__all__ = ["to_int", "build_trigger"]
