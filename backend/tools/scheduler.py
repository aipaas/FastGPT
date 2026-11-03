#!/usr/bin/env python3
"""
FastGPT 定时自动更新调度器
功能：每天凌晨3点自动查询 Bello 获取当天最新包并更新指定环境
"""

import asyncio
import json
import logging
import re
from datetime import datetime, timedelta
from typing import List, Optional, Dict, Any

import requests
import urllib3
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from sqlalchemy.orm import Session

from tools.scheduler_triggers import build_trigger

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

logger = logging.getLogger(__name__)

# Bello 配置
BELLO_USER_ID = "w66334"
BELLO_TOKEN = "65a0652b78fd3e8605556deb1710320e"

# 默认项目配置（platform-pack）
DEFAULT_PROJECT_CONFIG = {
    "project_name": "platform-pack",
    "account": "10037",
    "project_space_id": "7",
    "project_version_id": "0",
    "branch": "aipaas-develop-1.6.0",
}

# 依赖中承载 Helm chart 的工程名：1.6.0 起由 fastgpt-chart 更名为 agent-builder-chart，
# 1.5.0 及以前仍是旧名，故新名优先、旧名兜底
CHART_PROJECT_NAMES = ("agent-builder-chart", "fastgpt-chart")


def get_bello_token() -> str:
    """获取 Bello 访问令牌"""
    url = "http://bello.sangfor.com/bello/users/token-get"
    data = {"account": BELLO_USER_ID, "code": BELLO_TOKEN}
    resp = requests.post(
        url, json=data, headers={"Content-Type": "application/json"},
        verify=False, timeout=30
    )
    resp_json = resp.json()
    try:
        return resp_json["data"]["accessToken"]
    except (KeyError, TypeError):
        raise Exception(f"获取 bello token 失败: {resp_json}")


def query_builds(
    project_name: str = "platform-pack",
    account: str = "10037",
    project_space_id: str = "7",
    project_version_id: str = "0",
    branch: Optional[str] = None,
    start_time: Optional[str] = None,
    end_time: Optional[str] = None,
    limit: int = 20
) -> List[Dict[str, Any]]:
    """
    查询 Bello 构建记录

    参数:
        project_name: 项目名称
        account: 账号
        project_space_id: 项目空间ID
        project_version_id: 项目版本ID
        branch: 分支名称（可选）
        start_time: 开始时间 YYYY-MM-DD（可选，默认当天）
        end_time: 结束时间 YYYY-MM-DD（可选，默认当天）
        limit: 返回数量限制

    返回:
        构建记录列表，按时间倒序排列
    """
    token = get_bello_token()
    headers = {"Content-Type": "application/json", "authorization": token}

    # 默认查询当天
    today = datetime.now().strftime("%Y-%m-%d")
    tomorrow = (datetime.now() + timedelta(days=1)).strftime("%Y-%m-%d")

    params = {
        "project_name": project_name,
        "account": account,
        "project_space_id": project_space_id,
        "project_version_id": project_version_id,
        "branch": branch or "",
        "tag_id": "",
        "start": 0,
        "limit": limit,
    }

    # 添加时间范围参数
    if start_time:
        params["start_time"] = start_time
    if end_time:
        params["end_time"] = end_time

    url = "http://bello.sangfor.com/build/v1/canning/scheduler/build"
    resp = requests.get(url, headers=headers, params=params, verify=False, timeout=30)
    resp_json = resp.json()

    builds = resp_json.get("data", []) or []
    return builds


def get_latest_successful_build(
    project_name: str = "platform-pack",
    account: str = "10037",
    project_space_id: str = "7",
    project_version_id: str = "0",
    branch: Optional[str] = None,
    start_time: Optional[str] = None,
    end_time: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """
    获取最新的成功构建记录

    返回:
        最新的成功构建记录，如果没有则返回 None
    """
    builds = query_builds(
        project_name=project_name,
        account=account,
        project_space_id=project_space_id,
        project_version_id=project_version_id,
        branch=branch,
        start_time=start_time,
        end_time=end_time,
        limit=50
    )

    # 过滤成功的构建（状态可能是 "success" 或 "succeeded"）
    success_statuses = ("success", "succeeded")
    for build in builds:
        status = build.get("status", "").lower()
        if status in success_statuses:
            return build

    return None


def get_build_task_detail(build_task_id: int) -> Dict[str, Any]:
    """获取构建任务详情，返回 build_item_id 和 packages"""
    token = get_bello_token()
    headers = {"Content-Type": "application/json", "authorization": token}

    url = f"http://bello.sangfor.com/build/v1/canning/scheduler/build/{build_task_id}"
    resp = requests.get(url, headers=headers, verify=False, timeout=30)
    resp_json = resp.json()

    if not resp_json.get("result"):
        raise Exception(f"获取构建任务详情失败: {resp_json}")

    return resp_json.get("data", {})


def get_requires_artifacts(build_item_id: int) -> List[Dict[str, Any]]:
    """
    获取依赖构建的所有制品（包含镜像）

    参数:
        build_item_id: 构建项 ID（从构建任务详情中获取）

    返回:
        依赖构建列表，每个包含 project_name, packages 等
    """
    token = get_bello_token()
    headers = {"Content-Type": "application/json", "authorization": token}

    artifacts = []
    start = 0
    limit = 50

    while True:
        url = (f"http://bello.sangfor.com/build/v1/canning/scheduler/build/item"
               f"/{build_item_id}/requires?start={start}&limit={limit}&project_name=&dependee=")
        resp = requests.get(url, headers=headers, verify=False, timeout=30)
        resp_json = resp.json()

        if not resp_json.get("result"):
            raise Exception(f"获取依赖构建失败: {resp_json}")

        data = resp_json.get("data", []) or []
        total = resp_json.get("total", 0)

        for build_item in data:
            packages = build_item.get("packages", [])
            if packages:
                artifacts.append({
                    "id": build_item.get("id"),
                    "project_name": build_item.get("project_name"),
                    "branch": build_item.get("branch"),
                    "status": build_item.get("status"),
                    "packages": packages,
                })

        start += limit
        if start >= total:
            break

    return artifacts


def pick_chart_build_item(requires: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """
    从依赖列表中挑出承载 Helm chart 的构建项

    按 CHART_PROJECT_NAMES 的顺序取第一个命中的工程，
    即新分支取 agent-builder-chart，旧分支回落到 fastgpt-chart。
    """
    for project_name in CHART_PROJECT_NAMES:
        for item in requires:
            if item.get("project_name") == project_name:
                return item

    return None


def get_build_item_id(build_task_id: int) -> int:
    """从构建任务 ID 获取构建项 ID"""
    detail = get_build_task_detail(build_task_id)
    return detail.get("build_item_id")


def build_to_deploy_info(build_task_id: int) -> Dict[str, Any]:
    """
    从构建任务 ID 获取完整的部署信息

    返回:
        {
            "build_task_id": 构建任务 ID,
            "build_item_id": 构建项 ID,
            "main_packages": 主构建制品列表,
            "requires_artifacts": 依赖构建制品列表（包含镜像）
        }
    """
    # 1. 获取构建任务详情
    detail = get_build_task_detail(build_task_id)
    build_item_id = detail.get("build_item_id")

    if not build_item_id:
        raise Exception("构建任务详情缺少 build_item_id")

    # 2. 解析主构建制品
    main_packages = detail.get("packages", [])

    # 3. 获取依赖构建制品
    requires_artifacts = get_requires_artifacts(build_item_id)

    return {
        "build_task_id": build_task_id,
        "build_item_id": build_item_id,
        "project_name": detail.get("project_name"),
        "branch": detail.get("branch"),
        "main_packages": main_packages,
        "requires_artifacts": requires_artifacts,
    }


class FastGPTAutoUpdater:
    """FastGPT 自动更新调度器"""

    def __init__(self):
        self.scheduler = AsyncIOScheduler()
        self._running = False

    def start(self):
        """启动调度器"""
        if not self._running:
            self.scheduler.start()
            self._running = True
            logger.info("FastGPT 自动更新调度器已启动")

    def shutdown(self):
        """关闭调度器"""
        if self._running:
            self.scheduler.shutdown()
            self._running = False
            logger.info("FastGPT 自动更新调度器已关闭")

    def add_job(
        self,
        job_id: str,
        env_ip: str,
        branch: str = "aipaas-develop-1.6.0",
        cron_hour: int = 3,
        cron_minute: int = 0,
        config_id: int | None = None,
    ) -> bool:
        """
        添加定时更新任务

        参数:
            job_id: 任务唯一标识
            env_ip: 目标环境 IP
            branch: 升级包分支
            cron_hour: 定时小时（默认3点）
            cron_minute: 定时分钟（默认0分）

        返回:
            是否添加成功
        """
        try:
            logger.info(f"add_job: job_id={job_id}, cron={cron_hour}:{cron_minute}")
            # 移除已存在的同名任务
            self.remove_job(job_id)

            # 构造项目配置
            project_config = {
                "project_name": "platform-pack",
                "account": "10037",
                "project_space_id": "7",
                "project_version_id": "0",
                "branch": branch,
            }

            trigger, desc = build_trigger("daily", cron_hour, cron_minute)
            self.scheduler.add_job(
                func=self._execute_update,
                trigger=trigger,
                id=job_id,
                args=[config_id, env_ip, project_config, "22345", "root", "adminsangfornetwork"],
                replace_existing=True,
                misfire_grace_time=3600,  # 1小时内允许补执行
            )
            logger.info(f"已添加定时任务 {job_id}: {desc} 更新 {env_ip}")
            return True
        except Exception as e:
            logger.error(f"添加定时任务失败: {e}")
            return False

    def remove_job(self, job_id: str) -> bool:
        """移除定时任务"""
        try:
            self.scheduler.remove_job(job_id)
            logger.info(f"已移除定时任务 {job_id}")
            return True
        except Exception:
            # 任务不存在，忽略错误
            return False

    def get_jobs(self) -> List[Dict[str, Any]]:
        """获取所有定时任务列表"""
        jobs = []
        for job in self.scheduler.get_jobs():
            jobs.append({
                "id": job.id,
                "next_run_time": job.next_run_time.isoformat() if job.next_run_time else None,
                "trigger": str(job.trigger),
            })
        return jobs

    def _execute_update(
        self,
        config_id: int | None,
        env_ip: str,
        project_config: Dict[str, str],
        ssh_port: str,
        ssh_user: str,
        ssh_password: str
    ):
        """执行更新任务（在后台线程中运行）"""
        import asyncio
        from pathlib import Path
        import sys

        # 在后台线程中创建新的事件循环来执行异步操作
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)

        _record_run(config_id, "running")
        try:
            succeeded = loop.run_until_complete(
                self._do_update(env_ip, project_config, ssh_port, ssh_user, ssh_password)
            )
            _record_run(config_id, "success" if succeeded else "failed")
        except Exception:
            _record_run(config_id, "failed")
            raise
        finally:
            loop.close()

    async def _do_update(
        self,
        env_ip: str,
        project_config: Dict[str, str],
        ssh_port: str,
        ssh_user: str,
        ssh_password: str
    ):
        """实际执行更新"""
        from pathlib import Path
        import sys

        backend_dir = str(Path(__file__).parent.parent)
        if backend_dir not in sys.path:
            sys.path.insert(0, backend_dir)

        from tools.fastgpt_deploy import deploy_fastgpt

        logger.info(f"[{env_ip}] 开始自动更新任务")

        try:
            # 1. 查询最新的成功构建（不限制日期，凌晨可能当天无构建）
            logger.info(f"[{env_ip}] 查询 Bello 最新成功构建...")

            build = await asyncio.get_event_loop().run_in_executor(
                None,
                lambda: get_latest_successful_build(
                    project_name=project_config.get("project_name", "platform-pack"),
                    account=project_config.get("account", "10037"),
                    project_space_id=project_config.get("project_space_id", "7"),
                    project_version_id=project_config.get("project_version_id", "0"),
                    branch=project_config.get("branch"),
                )
            )

            if not build:
                logger.warning(f"[{env_ip}] 未找到任何成功构建记录，跳过更新")
                return False

            platform_pack_build_id = build.get("id")
            logger.info(f"[{env_ip}] 找到 platform-pack 构建: ID={platform_pack_build_id}")

            # 2. 获取 platform-pack 的 build_item_id
            platform_pack_item_id = await asyncio.get_event_loop().run_in_executor(
                None, lambda: get_build_item_id(platform_pack_build_id)
            )
            logger.info(f"[{env_ip}] platform-pack build_item_id={platform_pack_item_id}")

            # 3. 从依赖中找到承载 chart 的工程（agent-builder-chart，旧分支为 fastgpt-chart）
            logger.info(f"[{env_ip}] 查找依赖中的 chart 工程...")
            requires = await asyncio.get_event_loop().run_in_executor(
                None, lambda: get_requires_artifacts(platform_pack_item_id)
            )

            chart_item = pick_chart_build_item(requires)

            if not chart_item:
                logger.error(f"[{env_ip}] 未在依赖中找到 {' / '.join(CHART_PROJECT_NAMES)} 工程")
                return False

            chart_item_id = chart_item.get("id")
            logger.info(
                f"[{env_ip}] 找到 {chart_item.get('project_name')} build_item_id={chart_item_id}"
            )

            # 4. 构造 URL 并执行部署
            bello_url = f"http://bello.sangfor.com/build/detail/{chart_item_id}"
            logger.info(f"[{env_ip}] 开始部署...")

            gen = deploy_fastgpt(bello_url, env_ip, ssh_port, ssh_user, ssh_password)

            succeeded = False
            for event in gen:
                level = event.get("level", "INFO")
                message = event.get("message", "")
                if level == "ERROR":
                    logger.error(f"[{env_ip}] {message}")
                elif level == "DONE":
                    logger.info(f"[{env_ip}] ✓ {message}")
                else:
                    logger.info(f"[{env_ip}] {message}")

                if level == "END":
                    code = event.get("code", 1)
                    if code == 0:
                        logger.info(f"[{env_ip}] 自动更新成功完成")
                        succeeded = True
                    else:
                        logger.error(f"[{env_ip}] 自动更新失败")
                    break
            return succeeded

        except Exception as e:
            logger.exception(f"[{env_ip}] 自动更新异常: {e}")
            return False


def _record_run(config_id: int | None, status: str) -> None:
    """将调度执行状态写回数据库，调度线程使用独立会话。"""
    if not config_id:
        return
    from app.database import SessionLocal
    from app import models as m

    db = SessionLocal()
    try:
        row = db.query(m.FastGPTAutoUpdateConfig).get(config_id)
        if row:
            row.last_run_time = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            row.last_run_status = status
            db.commit()
    except Exception:
        db.rollback()
        logger.exception("记录定时任务执行状态失败: config_id=%s status=%s", config_id, status)
    finally:
        db.close()


# 全局调度器实例
_updater: Optional[FastGPTAutoUpdater] = None


def get_updater() -> FastGPTAutoUpdater:
    """获取全局调度器实例"""
    global _updater
    if _updater is None:
        _updater = FastGPTAutoUpdater()
    return _updater


def init_scheduler_from_db(db: Session):
    """从数据库加载定时任务配置并初始化调度器"""
    from app import models as m

    updater = get_updater()

    # 查询所有启用了自动更新的 FastGPT 环境
    configs = db.query(m.FastGPTAutoUpdateConfig).filter(
        m.FastGPTAutoUpdateConfig.enabled == True
    ).all()

    for config in configs:
        updater.add_job(
            job_id=f"fastgpt_auto_update_{config.id}",
            env_ip=config.env_ip,
            branch=config.branch or "aipaas-develop-1.6.0",
            cron_hour=config.cron_hour,
            cron_minute=config.cron_minute,
            config_id=config.id,
        )

    logger.info(f"从数据库加载了 {len(configs)} 个自动更新任务")


# 兼容旧导入
__all__ = [
    "FastGPTAutoUpdater",
    "get_updater",
    "init_scheduler_from_db",
    "get_requires_artifacts",
    "pick_chart_build_item",
    "CHART_PROJECT_NAMES",
    "query_builds",
    "get_latest_successful_build",
    "DEFAULT_PROJECT_CONFIG",
]
