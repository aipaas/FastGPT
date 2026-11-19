"""代码知识库定时调度：每日索引刷新 + 失败自动重试 watcher。

模式与 tools/scheduler.py 的 FastGPTAutoUpdater 一致（AsyncIOScheduler 单例）；
同步 job 函数运行在 APScheduler 执行器线程中，可安全阻塞执行整条流水线。
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.interval import IntervalTrigger
from sqlalchemy import func
from sqlalchemy.orm import Session  # noqa: F401  (type hints in init signature)

from app import models as m
from tools import kb_pipeline
from tools.scheduler_triggers import build_trigger, to_int as _to_int

logger = logging.getLogger(__name__)

RETRY_WATCHER_INTERVAL_MIN = 15   # 每 15 分钟扫描一次可重试失败（embedding_pk 已在失败时立即重试，不靠本扫描）
RETRY_LOOKBACK_HOURS = 6          # 只重试 6 小时内的失败，历史失败不复活


def _parse_dt(value: object) -> Optional[datetime]:
    """库里存的是 ISO 文本（datetime.isoformat(timespec="seconds")）；解析不了就当没值。"""
    try:
        return datetime.fromisoformat(str(value or "").strip())
    except (TypeError, ValueError):
        return None


def _interval_next_run(last_run_time: str, interval_minutes: int, repo_id: int) -> Optional[datetime]:
    """interval 模式下按「上次运行 + 间隔」算下次触发时间，重启不重置倒计时。

    返回 None 表示库里没有可用基准，交给 APScheduler 从当下起算（新仓首次配置）。
    已经越过计划点时，错峰到 1~15 分钟内补跑一次而不是立刻并发拉起——
    155 上多仓同时 analyze 曾把整机内存打满，宁可晚几分钟。
    """
    minutes = max(1, _to_int(interval_minutes, 0))
    last = _parse_dt(last_run_time)
    if last is None:
        return None
    now = datetime.now()
    nxt = last + timedelta(minutes=minutes)
    if nxt > now:
        return nxt
    return now + timedelta(minutes=(_to_int(repo_id, 0) % 15) + 1)


class KBGraphScheduler:
    """知识库流水线调度器"""

    def __init__(self):
        self.scheduler = AsyncIOScheduler()
        self._running = False

    def start(self):
        if not self._running:
            self.scheduler.start()
            self._running = True
            self.scheduler.add_job(
                self._retry_watcher,
                trigger="interval",
                minutes=RETRY_WATCHER_INTERVAL_MIN,
                id="kb_retry_watcher",
                replace_existing=True,
            )
            logger.info("知识库索引调度器已启动（含重试 watcher）")

    def shutdown(self):
        if self._running:
            self.scheduler.shutdown()
            self._running = False
            logger.info("知识库索引调度器已关闭")

    def add_job(self, job_id: str, repo_id: int, cron_hour: int, cron_minute: int,
                schedule_mode: str = "daily", interval_minutes: int = 0,
                last_run_time: str = "") -> bool:
        """按仓库配置的调度方式挂 job：daily=每天 cron；interval=每隔 N 分钟。

        interval_minutes<1 时降级为 daily，避免非法间隔导致不跑。

        interval 模式必须带上 `last_run_time` 算下次时间：APScheduler 的 IntervalTrigger
        默认以**创建触发器的那一刻**为锚点，而后端每次重启、每次保存配置都会重新 add_job
        ——不传锚点的话，24 小时的周期在每天都会重启的机器上永远等不到下一次。
        """
        try:
            self.remove_job(job_id)
            trigger, desc = build_trigger(schedule_mode, cron_hour, cron_minute, interval_minutes)
            extra: Dict[str, Any] = {}
            if isinstance(trigger, IntervalTrigger):
                nxt = _interval_next_run(last_run_time, interval_minutes, repo_id)
                if nxt is not None:
                    extra["next_run_time"] = nxt
            self.scheduler.add_job(
                self._execute_pipeline,
                trigger=trigger,
                id=job_id,
                args=[repo_id],
                replace_existing=True,
                max_instances=1,             # 同仓定时不叠跑
                misfire_grace_time=3600,
                coalesce=True,
                **extra,
            )
            logger.info(f"已添加知识库定时任务 {job_id}: {desc}")
            return True
        except Exception as e:
            logger.error(f"添加知识库定时任务失败: {e}")
            return False

    def remove_job(self, job_id: str) -> bool:
        try:
            self.scheduler.remove_job(job_id)
            return True
        except Exception:
            return False

    def get_jobs(self) -> List[Dict[str, Any]]:
        jobs = []
        for job in self.scheduler.get_jobs():
            jobs.append({
                "id": job.id,
                "next_run_time": job.next_run_time.isoformat() if job.next_run_time else None,
                "trigger": str(job.trigger),
            })
        return jobs

    def _execute_pipeline(self, repo_id: int) -> None:
        """cron 入口：直接同步执行整条流水线（本函数已运行在执行器线程）。"""
        from app.database import SessionLocal
        db = SessionLocal()
        try:
            cfg = db.get(m.KBRepoConfig, repo_id)
            if not cfg:
                logger.warning(f"[kb] cron 触发但配置不存在 repo_id={repo_id}")
                return
            try:
                run_id = kb_pipeline.create_run(db, repo_id, "cron", "auto")
            except kb_pipeline.PipelineError as exc:
                logger.warning(f"[kb] {cfg.name} cron 跳过：{exc}")
                return
        finally:
            db.close()
        logger.info(f"[kb] cron 启动流水线 repo_id={repo_id} run={run_id}")
        status = kb_pipeline.execute_run(run_id)
        logger.info(f"[kb] cron 完成 repo_id={repo_id} run={run_id} status={status}")

    def _retry_watcher(self) -> None:
        """扫描近期可重试失败：分类在白名单内且未超上限的，追加一次 retry run。"""
        from app.database import SessionLocal
        db = SessionLocal()
        try:
            lookback = (datetime.now() - timedelta(hours=RETRY_LOOKBACK_HOURS)).isoformat(timespec="seconds")
            # finished_at 用 NULLIF+COALESCE 兜底：旧版本失败记录漏写 finished_at，列是 Text 且
            # default=""（存的是空串不是 NULL），直接 COALESCE 会拿到 "" 而永久过滤掉这些行。
            finished_at = func.coalesce(func.nullif(m.KBRunRecord.finished_at, ""),
                                        m.KBRunRecord.started_at)
            candidates = (
                db.query(m.KBRunRecord)
                .join(m.KBRepoConfig, m.KBRepoConfig.id == m.KBRunRecord.repo_id)
                .filter(
                    m.KBRunRecord.status == "failed",
                    finished_at >= lookback,
                    m.KBRepoConfig.enabled == 1,
                )
                .order_by(m.KBRunRecord.repo_id.asc(), m.KBRunRecord.id.desc())
                .all()
            )
            seen_repos: set[int] = set()
            for record in candidates:
                repo_id = _to_int(record.repo_id)
                if repo_id in seen_repos:
                    continue
                # 先登记再看资格：每个仓每轮只按「最新一次失败」决策。若把登记挪到资格判定之后，
                # 最新失败不可重试时就会退回去重试更早的失败，同一仓每 15 分钟被反复拉起。
                seen_repos.add(repo_id)
                # 该仓之后又跑过（无论成败）→ 这条失败已被后续运行覆盖，不再重试
                newer = (
                    db.query(m.KBRunRecord.id)
                    .filter(m.KBRunRecord.repo_id == repo_id,
                            m.KBRunRecord.id > record.id)
                    .first()
                )
                if newer:
                    continue
                cfg = db.get(m.KBRepoConfig, repo_id)
                if not cfg:
                    continue
                kind = str(record.error_kind or "")
                if kind not in kb_pipeline.RETRYABLE_ERROR_KINDS:
                    continue
                prev_retry = _to_int(record.retry_count)
                # 有效上限 = min(单仓 max_retry, 该失败类别的专项上限)：
                # analyzer_crash 收紧到 1 次，避免误判为瞬时崩溃后长时间反复空跑；
                # 与失败后立即重试（kb_pipeline.schedule_immediate_retry）共用同一口径。
                cap = kb_pipeline.retry_cap(cfg, kind)
                if prev_retry >= cap:
                    continue
                try:
                    new_run_id = kb_pipeline.create_run(db, _to_int(cfg.id), "retry", "auto")
                except kb_pipeline.PipelineError:
                    continue  # 已有 running 任务，跳过
                logger.info(
                    f"[kb] 自动重试 {cfg.name}（第 {prev_retry + 1} 次，"
                    f"上次失败 {record.error_kind}）run={new_run_id}"
                )
                kb_pipeline.start_pipeline_thread(new_run_id, retry_count=prev_retry + 1)
        finally:
            db.close()


_kb_scheduler: Optional[KBGraphScheduler] = None


def get_kb_scheduler() -> KBGraphScheduler:
    global _kb_scheduler
    if _kb_scheduler is None:
        _kb_scheduler = KBGraphScheduler()
    return _kb_scheduler


def init_kb_scheduler_from_db(db: Session) -> int:
    """加载启用的仓库配置为定时任务；启动自检把遗留 running/pending 标记为中断失败。"""
    interrupted = kb_pipeline.reconcile_interrupted_runs(db)
    if interrupted:
        logger.info(f"[kb] 启动自检：标记 {interrupted} 条中断记录为 failed")

    scheduler = get_kb_scheduler()
    configs = db.query(m.KBRepoConfig).filter(m.KBRepoConfig.enabled == 1).all()
    for cfg in configs:
        scheduler.add_job(
            job_id=f"kb_index_{cfg.id}",
            repo_id=_to_int(cfg.id),
            cron_hour=_to_int(cfg.cron_hour, 3),
            cron_minute=_to_int(cfg.cron_minute, 0),
            schedule_mode=str(cfg.schedule_mode or "daily"),
            interval_minutes=_to_int(cfg.interval_minutes, 0),
            last_run_time=str(cfg.last_run_time or ""),
        )
    logger.info(f"[kb] 从数据库加载了 {len(configs)} 个知识库定时任务")
    return len(configs)


__all__ = [
    "KBGraphScheduler",
    "get_kb_scheduler",
    "init_kb_scheduler_from_db",
]
