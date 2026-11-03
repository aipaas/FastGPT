"""代码 review 定时调度：配置落在 scan_configs，job 由库重建，形态对齐 KBGraphScheduler。

三条刻意与"前端定时器"不同的设计：
1. 调度器只在后端有一份，页面刷新/多用户读同一份配置，下次执行时间由 get_jobs() 现取。
2. 定时触发走 create_review_task（与手动同一入口）：撞车/无合入内容/快照未就绪统一抛
   ReviewSkip，记成 last_run_status=skipped 而不是 failed——"没有东西可扫"不是故障。
3. 执行放在 APScheduler 执行器线程里同步跑完，与 KB 流水线一致，max_instances=1 防叠跑。
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from sqlalchemy.orm import Session  # noqa: F401  (type hints in init signature)

from app.config import settings
from app import models as m
from pathlib import Path
from tools.code_review_runner import (
    DEFAULT_REPO_NAME, PIPELINE_CODE, ReviewSkip, _snapshot_root,
    create_review_task, run_review_task,
)
from tools.scheduler_triggers import build_trigger, to_int
from tools import scan_runtime as rt

logger = logging.getLogger(__name__)

JOB_PREFIX = "review_scan_"


class CodeReviewScheduler:
    """代码 review 扫描调度器"""

    def __init__(self):
        self.scheduler = AsyncIOScheduler()
        self._running = False

    def start(self):
        if not self._running:
            self.scheduler.start()
            self._running = True
            logger.info("代码 review 扫描调度器已启动")

    def shutdown(self):
        if self._running:
            self.scheduler.shutdown()
            self._running = False
            logger.info("代码 review 扫描调度器已关闭")

    def add_job(self, job_id: str, config_id: int, cron_hour: int, cron_minute: int,
                schedule_mode: str = "daily", interval_minutes: int = 0) -> bool:
        try:
            self.remove_job(job_id)
            trigger, desc = build_trigger(schedule_mode, cron_hour, cron_minute, interval_minutes)
            self.scheduler.add_job(
                self._execute,
                trigger=trigger,
                id=job_id,
                args=[config_id],
                replace_existing=True,
                max_instances=1,
                misfire_grace_time=3600,
                coalesce=True,
            )
            logger.info(f"已添加代码 review 定时任务 {job_id}: {desc}")
            return True
        except Exception as exc:
            logger.error(f"添加代码 review 定时任务失败: {exc}")
            return False

    def remove_job(self, job_id: str) -> bool:
        try:
            self.scheduler.remove_job(job_id)
            return True
        except Exception:
            return False

    def get_jobs(self) -> List[Dict[str, Any]]:
        return [{
            "id": job.id,
            "next_run_time": job.next_run_time.isoformat() if job.next_run_time else None,
            "trigger": str(job.trigger),
        } for job in self.scheduler.get_jobs()]

    def _execute(self, config_id: int) -> None:
        """cron 入口：先过三道跳过判据，再同步跑完整条扫描。"""
        from app.database import SessionLocal
        db = SessionLocal()
        task_id: Optional[int] = None
        try:
            cfg = db.get(m.ScanConfig, config_id)
            if not cfg or str(cfg.pipeline_code) != PIPELINE_CODE or to_int(cfg.enabled, 0) != 1:
                logger.info(f"[review] 配置 {config_id} 已停用或不存在，本次定时不执行")
                return
            cfg.last_run_time = rt.now()
            try:
                task = create_review_task(db, trigger="cron", config_id=cfg.id)
            except ReviewSkip as skip:
                cfg.last_run_status = "skipped"
                cfg.last_error = str(skip)
                db.commit()
                logger.info(f"[review] {cfg.name} 定时跳过：{skip}")
                return
            task_id = to_int(task.id)
            cfg.last_task_id = task_id
            cfg.last_run_status = "running"
            cfg.last_error = ""
            db.commit()
        finally:
            db.close()

        logger.info(f"[review] cron 启动扫描 config={config_id} task={task_id}")
        # 与手动入口同口径：先登记取消位，再在执行器线程里 bind，这样界面“取消”
        # 能打断 cron 跑着的 git 子进程，而不是只能打断手动任务。
        # 终态回填在 run_review_task 的收尾里做（_write_back_config），与 run-now 同源。
        rt.register(task_id)
        rt.bind(task_id)
        run_review_task(task_id)


_review_scheduler: Optional[CodeReviewScheduler] = None


def get_review_scheduler() -> CodeReviewScheduler:
    global _review_scheduler
    if _review_scheduler is None:
        _review_scheduler = CodeReviewScheduler()
    return _review_scheduler


def job_id_of(config_id: int) -> str:
    return f"{JOB_PREFIX}{to_int(config_id, 0)}"


def sync_job(cfg: m.ScanConfig) -> bool:
    """配置增删改后与调度器对齐：启用则重挂 job，停用则摘掉。"""
    scheduler = get_review_scheduler()
    if to_int(cfg.enabled, 0) == 1:
        return scheduler.add_job(
            job_id=job_id_of(cfg.id), config_id=to_int(cfg.id),
            cron_hour=to_int(cfg.cron_hour, 2), cron_minute=to_int(cfg.cron_minute, 0),
            schedule_mode=str(cfg.schedule_mode or "daily"),
            interval_minutes=to_int(cfg.interval_minutes, 0),
        )
    scheduler.remove_job(job_id_of(cfg.id))
    return True


def ensure_default_config(db: Session) -> Optional[m.ScanConfig]:
    """库空时补一条 agent-builder 默认任务（首次部署能立刻看到一行可编辑配置）。

    任务化之后这里不再是"取那条唯一配置"：一行 = 一个任务，多行并存由界面创建，
    所以只在库里一条 review 配置都没有时兜底建一条，且默认 enabled=0（不抢定时）。
    扫描分支沿用图谱仓库当前分支——与"手动扫描的范围"同源，而不是另写一个 main。
    """
    cfg = db.query(m.ScanConfig).filter(m.ScanConfig.pipeline_code == PIPELINE_CODE).order_by(
        m.ScanConfig.id.asc()).first()
    if cfg:
        return cfg
    repo = db.query(m.KBRepoConfig).filter(m.KBRepoConfig.name == DEFAULT_REPO_NAME).first()
    cfg = m.ScanConfig(
        pipeline_code=PIPELINE_CODE,
        name=f"{DEFAULT_REPO_NAME} 代码 review",
        repo_name=DEFAULT_REPO_NAME,
        enabled=0,
        schedule_mode="daily",
        cron_hour=2,
        cron_minute=0,
        scan_branch=str(repo.branch if repo else "main") or "main",
        diff_local_commits=1,
        diff_upstream_submodule=1,
        agent_tool="claude",
        agent_model="",
        creator="system",
        created_at=rt.now(),
        remark="默认配置：凌晨 02:00（图谱索引 03:00 之后一天错峰），只扫合入内容",
    )
    db.add(cfg)
    db.commit()
    db.refresh(cfg)
    return cfg


def init_review_scheduler_from_db(db: Session) -> int:
    """启动自检（中断任务 + worktree 回收）+ 确保配置存在 + 按库重建 job。

    任务表由 i18n 扫描与 review 扫描共用，所以这里的启动自检同时兜住两条流水线：
    daemon 线程被杀不走 finally，不主动收尾的话库里会永久留着"扫描中"的行。
    worktree 回收要覆盖所有被任务引用的快照目录——一任务一仓之后只清 agent-builder
    会让别的仓永远留着上一代进程注册的 worktree。
    """
    ensure_default_config(db)
    interrupted = rt.reconcile_interrupted(db, m.I18nScanTask)
    if interrupted:
        logger.info(f"[review] 启动自检：标记 {interrupted} 条中断扫描任务为 failed")
        # 上一进程的 daemon 线程不走 finally，worktree 注册只会留在 git 仓里：两条流水线各自的仓都扫一遍
        repos = {_snapshot_root(cfg.repo_name or DEFAULT_REPO_NAME)
                 for cfg in db.query(m.ScanConfig).filter(
                     m.ScanConfig.pipeline_code == PIPELINE_CODE).all()}
        configured = (settings.i18n_scan_source or "").strip()
        for repo in list(repos) + ([Path(configured).expanduser()] if configured else []):
            if repo.is_dir():
                rt.prune_worktrees(repo)

    scheduler = get_review_scheduler()
    configs = db.query(m.ScanConfig).filter(
        m.ScanConfig.pipeline_code == PIPELINE_CODE,
        m.ScanConfig.enabled == 1,
    ).all()
    for cfg in configs:
        sync_job(cfg)
    logger.info(f"[review] 从数据库加载了 {len(configs)} 个代码 review 定时任务")
    return len(configs)


__all__ = [
    "CodeReviewScheduler", "get_review_scheduler", "init_review_scheduler_from_db",
    "sync_job", "job_id_of", "ensure_default_config", "JOB_PREFIX",
]
