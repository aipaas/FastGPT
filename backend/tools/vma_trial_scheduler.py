"""FastGPT 周期部署的定时调度。

形态与 tools/kb_scheduler.py 一致：AsyncIOScheduler 单例 + 任务落库 + 启动时按库重建
job；每条有效任务挂一个 ``vma_trial-<config_id>`` job，互不影响。
同步 job 函数运行在 APScheduler 执行器线程里，可安全阻塞跑完整条流水线。
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.interval import IntervalTrigger

from tools import vma_trial
from tools.scheduler_triggers import build_trigger, to_int

logger = logging.getLogger(__name__)

JOB_PREFIX = "vma_trial"


def _parse_dt(value: object) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(str(value or "").strip())
    except (TypeError, ValueError):
        return None


def _interval_next_run(last_run_time: str, interval_minutes: int) -> Optional[datetime]:
    """interval 模式按「上次运行 + 间隔」算下次触发，重启不重置倒计时（同 kb_scheduler）。"""
    minutes = max(1, to_int(interval_minutes, 0))
    last = _parse_dt(last_run_time)
    if last is None:
        return None
    nxt = last + timedelta(minutes=minutes)
    return nxt if nxt > datetime.now() else datetime.now() + timedelta(minutes=1)


class VmaTrialScheduler:
    def __init__(self):
        self.scheduler = AsyncIOScheduler()
        self._running = False

    def start(self):
        if not self._running:
            self.scheduler.start()
            self._running = True
            logger.info("FastGPT 周期部署调度器已启动")

    def shutdown(self):
        if self._running:
            self.scheduler.shutdown()
            self._running = False
            logger.info("FastGPT 周期部署调度器已关闭")

    def add_job(self, config_id: int, schedule_mode: str, cron_hour: int, cron_minute: int,
                interval_minutes: int = 0, last_run_time: str = "") -> bool:
        job_id = f"{JOB_PREFIX}-{config_id}"
        try:
            self.remove_job(job_id)
            trigger, desc = build_trigger(schedule_mode, cron_hour, cron_minute, interval_minutes)
            extra: Dict[str, Any] = {}
            if isinstance(trigger, IntervalTrigger):
                nxt = _interval_next_run(last_run_time, interval_minutes)
                if nxt is not None:
                    extra["next_run_time"] = nxt
            self.scheduler.add_job(
                self._execute,
                trigger=trigger,
                id=job_id,
                args=[config_id],
                replace_existing=True,
                max_instances=1,
                misfire_grace_time=3600,
                coalesce=True,
                **extra,
            )
            logger.info(f"已添加周期部署定时任务 {job_id}: {desc}")
            return True
        except Exception as exc:  # noqa: BLE001
            logger.error(f"添加周期部署定时任务失败: {exc}")
            return False

    def remove_job(self, job_id: str) -> bool:
        try:
            self.scheduler.remove_job(job_id)
            return True
        except Exception:
            return False

    def remove_other_jobs(self, keep_job_ids: Any = None) -> None:
        """删掉不在 keep 里的 vma_trial-* job（任务被删除/关闭后清理残留 job）。"""
        keep = {str(j) for j in (keep_job_ids or [])}
        try:
            jobs = self.scheduler.get_jobs()
        except Exception:
            return
        for job in jobs:
            if job.id.startswith(JOB_PREFIX) and job.id not in keep:
                self.remove_job(job.id)

    def get_jobs(self) -> List[Dict[str, Any]]:
        return [
            {
                "id": job.id,
                "next_run_time": job.next_run_time.isoformat() if job.next_run_time else None,
                "trigger": str(job.trigger),
            }
            for job in self.scheduler.get_jobs()
        ]

    def next_run_time(self) -> Optional[str]:
        """所有任务里最近的一次触发（页面顶部/旧接口兼容用）。"""
        try:
            jobs = self.scheduler.get_jobs()
        except Exception:  # 调度器尚未 start（测试/启动早期）
            return None
        times = [
            job.next_run_time for job in jobs
            if job.id.startswith(JOB_PREFIX) and job.next_run_time
        ]
        return min(times).isoformat() if times else None

    def next_run_time_for(self, config_id: Any) -> Optional[str]:
        try:
            job = self.scheduler.get_job(f"{JOB_PREFIX}-{config_id}")
        except Exception:
            return None
        if not job or not job.next_run_time:
            return None
        return job.next_run_time.isoformat()

    def _execute(self, config_id: int) -> None:
        """cron 入口：直接同步执行整条流水线（本函数已运行在执行器线程）。"""
        if vma_trial.is_running():
            logger.warning("[vma-trial] 上一次任务仍在执行，跳过任务 %s 的本次定时触发", config_id)
            return
        cfg = vma_trial.get_config(int(config_id))
        if not cfg:
            logger.warning("[vma-trial] 周期任务 %s 已不存在，跳过本次定时触发", config_id)
            return
        if not cfg.get("enabled"):
            logger.warning("[vma-trial] 周期任务 %s 已停用，跳过本次定时触发", config_id)
            return
        run_id = vma_trial.create_run("cron", cfg)
        state: Dict[str, Any] = {"run_id": run_id}
        log_lines: List[str] = []
        try:
            for _event in vma_trial.run_trial(cfg, state, log_lines):
                pass
        except Exception as exc:  # noqa: BLE001
            state["error"] = f"{type(exc).__name__}: {exc}"
        finally:
            vma_trial.finish_run(run_id, state, log_lines)
        logger.info("[vma-trial] cron 完成 task=%s run=%s status=%s",
                    config_id, run_id, state.get("success"))


_scheduler: Optional[VmaTrialScheduler] = None


def get_vma_trial_scheduler() -> VmaTrialScheduler:
    global _scheduler
    if _scheduler is None:
        _scheduler = VmaTrialScheduler()
    return _scheduler


def init_vma_trial_scheduler_from_db(db) -> None:
    """启动时按库重建 job：每条 enabled 任务挂一个 job，其余 job 清理掉。"""
    scheduler = get_vma_trial_scheduler()
    keep: List[str] = []
    for cfg in vma_trial.list_configs():
        if not cfg.get("enabled"):
            continue
        job_id = f"{JOB_PREFIX}-{cfg.get('id')}"
        keep.append(job_id)
        scheduler.add_job(
            int(cfg["id"]),
            cfg.get("schedule_mode") or "daily",
            int(cfg.get("cron_hour") or 0),
            int(cfg.get("cron_minute") or 0),
            int(cfg.get("interval_minutes") or 0),
            cfg.get("last_run_time") or "",
        )
    scheduler.remove_other_jobs(keep)


def sync_job_from_config(cfg: Dict[str, Any]) -> None:
    """保存/删除任务后立即生效：启用则重挂 job，关闭或删除则移除。"""
    scheduler = get_vma_trial_scheduler()
    job_id = f"{JOB_PREFIX}-{cfg.get('id')}"
    if cfg.get("enabled") and vma_trial.get_config(int(cfg["id"])):
        scheduler.add_job(
            int(cfg["id"]),
            cfg.get("schedule_mode") or "daily",
            int(cfg.get("cron_hour") or 0),
            int(cfg.get("cron_minute") or 0),
            int(cfg.get("interval_minutes") or 0),
            cfg.get("last_run_time") or "",
        )
    else:
        scheduler.remove_job(job_id)


__all__ = [
    "get_vma_trial_scheduler",
    "init_vma_trial_scheduler_from_db",
    "sync_job_from_config",
]
