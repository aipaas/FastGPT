"""
FastGPT 定时自动更新管理接口
"""

import json
import logging
from typing import Optional
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from pydantic import BaseModel
from ..auth import get_current_user
from ..database import get_db
from .. import models as m

# 整表要登录：写端点（toggle / run-now）本来就逐个挂了 get_current_user，只有两个读
# 端点例外——/jobs 会把环境 IP 与 cron 吐出去，test-query 拿调用方给的 branch 去 Bello
# 查真实构建记录。挂在 router 级，以后新增端点不会再漏。
router = APIRouter(dependencies=[Depends(get_current_user)])

logger = logging.getLogger(__name__)


class AutoUpdateConfigUpdate(BaseModel):
    env_ip: Optional[str] = None
    cron_hour: Optional[int] = None
    cron_minute: Optional[int] = None
    branch: Optional[str] = None
    remark: Optional[str] = None


def _get_scheduler():
    """获取调度器实例"""
    from tools.scheduler import get_updater
    return get_updater()


def _record_run(config_id: int, status: str) -> None:
    """记录手动执行的状态，避免复用请求生命周期中的数据库会话。"""
    from tools.scheduler import _record_run as record_scheduler_run
    record_scheduler_run(config_id, status)


@router.post("/fastgpt_auto_update_configs/{config_id}/toggle")
def toggle_auto_update(
    config_id: int,
    enabled: bool,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    启用/禁用定时自动更新
    """
    config = db.query(m.FastGPTAutoUpdateConfig).get(config_id)
    if not config:
        raise HTTPException(status_code=404, detail="配置不存在")

    # 检查权限
    if user["role"] not in ("root", "admin") and config.creator != user["name"]:
        raise HTTPException(status_code=403, detail="无权操作此配置")

    config.enabled = 1 if enabled else 0

    # 同步到调度器
    scheduler = _get_scheduler()
    if enabled:
        scheduler.add_job(
            job_id=f"fastgpt_auto_update_{config.id}",
            env_ip=config.env_ip,
            branch=config.branch,
            cron_hour=config.cron_hour,
            cron_minute=config.cron_minute,
            config_id=config.id,
        )
    else:
        scheduler.remove_job(f"fastgpt_auto_update_{config.id}")

    db.commit()
    return {"success": True, "enabled": enabled}


@router.post("/fastgpt_auto_update_configs/{config_id}/run-now")
def run_auto_update_now(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """
    手动触发立即更新（返回 SSE 流式日志）

    流程：
    1. 查询 platform-pack 当天最新的成功构建
    2. 从 platform-pack 的依赖中找到承载 chart 的工程（agent-builder-chart，旧分支为 fastgpt-chart）
    3. 用该工程的 build_item_id 执行更新
    """
    from fastapi.responses import StreamingResponse

    config = db.query(m.FastGPTAutoUpdateConfig).get(config_id)
    if not config:
        raise HTTPException(status_code=404, detail="配置不存在")

    async def event_stream():
        import asyncio
        import sys
        from pathlib import Path
        from datetime import datetime, timedelta
        backend_dir = str(Path(__file__).parent.parent.parent)
        if backend_dir not in sys.path:
            sys.path.insert(0, backend_dir)
        from tools.fastgpt_deploy import deploy_fastgpt
        from tools.scheduler import (
            query_builds,
            get_build_task_detail,
            get_requires_artifacts,
            pick_chart_build_item,
            CHART_PROJECT_NAMES,
        )

        # Same SSE keep-alive cadence as deploy.py: while a single remote step runs long,
        # emit `: keepalive` comments so proxies / NAT never see an idle connection.
        keepalive = 20
        loop = asyncio.get_running_loop()

        _record_run(config_id, "running")

        branch = config.branch or "aipaas-develop-1.6.0"
        env_ip = config.env_ip

        # 从 FastGPT 环境行读取 SSH 连接信息（未填时回落默认值 22345/root/adminsangfornetwork）
        env = db.query(m.FastGPTEnv).filter(m.FastGPTEnv.env_ip == env_ip).first()
        ssh_port = (getattr(env, "ssh_port", "") or "22345") if env else "22345"
        ssh_user = (getattr(env, "ssh_username", "") or "root") if env else "root"
        ssh_pwd = (getattr(env, "ssh_password", "") or "adminsangfornetwork") if env else "adminsangfornetwork"

        yield f"data: {json.dumps({'level': 'INFO', 'message': f'开始更新环境 {env_ip}...'})}\n\n"
        yield f"data: {json.dumps({'level': 'INFO', 'message': f'使用分支: {branch}'})}\n\n"

        # 1. 查询 platform-pack 当天最新的成功构建
        today = datetime.now().strftime("%Y-%m-%d")
        tomorrow = (datetime.now() + timedelta(days=1)).strftime("%Y-%m-%d")

        yield f"data: {json.dumps({'level': 'INFO', 'message': f'查询 platform-pack 构建记录 ({today})...'})}\n\n"

        try:
            builds = await loop.run_in_executor(
                None,
                lambda: query_builds(
                    project_name="platform-pack",
                    account="10037",
                    project_space_id="7",
                    project_version_id="0",
                    branch=branch,
                    start_time=today,
                    end_time=tomorrow,
                    limit=20
                )
            )
        except Exception as e:
            _record_run(config_id, "failed")
            yield f"data: {json.dumps({'level': 'ERROR', 'message': f'查询 Bello 失败: {str(e)}'})}\n\n"
            return

        # 找最新的成功构建
        success_build = None
        for build in builds:
            status = build.get("status", "").lower()
            if status in ("success", "succeeded"):
                success_build = build
                break

        if not success_build:
            _record_run(config_id, "failed")
            yield f"data: {json.dumps({'level': 'ERROR', 'message': f'未找到 platform-pack 当天的成功构建'})}\n\n"
            return

        platform_pack_build_id = success_build.get("id")
        yield f"data: {json.dumps({'level': 'INFO', 'message': f'找到 platform-pack 构建: ID={platform_pack_build_id}'})}\n\n"

        # 2. 获取 platform-pack 的 build_item_id
        try:
            detail = await loop.run_in_executor(
                None, lambda: get_build_task_detail(platform_pack_build_id)
            )
            platform_pack_item_id = detail.get("build_item_id")
        except Exception as e:
            _record_run(config_id, "failed")
            yield f"data: {json.dumps({'level': 'ERROR', 'message': f'获取构建详情失败: {str(e)}'})}\n\n"
            return

        if not platform_pack_item_id:
            _record_run(config_id, "failed")
            yield f"data: {json.dumps({'level': 'ERROR', 'message': f'构建详情缺少 build_item_id'})}\n\n"
            return

        yield f"data: {json.dumps({'level': 'INFO', 'message': f'platform-pack build_item_id={platform_pack_item_id}'})}\n\n"

        # 3. 从依赖中找到承载 chart 的工程（agent-builder-chart，旧分支为 fastgpt-chart）
        yield f"data: {json.dumps({'level': 'INFO', 'message': f'查找依赖中的 chart 工程...'})}\n\n"

        try:
            requires = await loop.run_in_executor(
                None, lambda: get_requires_artifacts(platform_pack_item_id)
            )
        except Exception as e:
            _record_run(config_id, "failed")
            yield f"data: {json.dumps({'level': 'ERROR', 'message': f'获取依赖构建失败: {str(e)}'})}\n\n"
            return

        # 取 build_item_id（直接从返回数据的 id 字段获取）
        chart_item = pick_chart_build_item(requires)

        if not chart_item:
            chart_names = " / ".join(CHART_PROJECT_NAMES)
            _record_run(config_id, "failed")
            yield f"data: {json.dumps({'level': 'ERROR', 'message': f'未在依赖中找到 {chart_names} 工程'})}\n\n"
            return

        chart_item_id = chart_item.get("id")
        chart_project = chart_item.get("project_name")
        yield f"data: {json.dumps({'level': 'INFO', 'message': f'找到 {chart_project} build_item_id={chart_item_id}'})}\n\n"

        # 4. 构造 bello URL 并执行部署
        bello_url = f"http://bello.sangfor.com/build/detail/{chart_item_id}"
        yield f"data: {json.dumps({'level': 'INFO', 'message': f'Bello URL: {bello_url}'})}\n\n"

        # 5. 执行部署（SSH 连接信息取自环境行，未填回落默认值）
        gen = deploy_fastgpt(
            bello_url,
            env_ip,
            ssh_port,
            ssh_user,
            ssh_pwd,
        )

        def _next():
            try:
                return next(gen)
            except StopIteration:
                return None

        success = False
        fut = loop.run_in_executor(None, _next)
        try:
            while True:
                # Heartbeat: keep the SSE stream warm during long single steps (image pull / helm).
                try:
                    event = await asyncio.wait_for(asyncio.shield(fut), timeout=keepalive)
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
                    continue
                fut = loop.run_in_executor(None, _next)
                if event is None:
                    break
                level = event.get("level", "INFO")
                message = event.get("message", "")
                yield f"data: {json.dumps({'level': level, 'message': message})}\n\n"
                if level == "END":
                    success = event.get("code", 1) == 0
                    break
        finally:
            close = getattr(gen, "close", None)
            if callable(close):
                await loop.run_in_executor(None, close)

        if success:
            _record_run(config_id, "success")
            yield f"data: {json.dumps({'level': 'DONE', 'message': '更新完成'})}\n\n"
        else:
            _record_run(config_id, "failed")
            yield f"data: {json.dumps({'level': 'ERROR', 'message': '更新失败'})}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )


@router.get("/fastgpt_auto_update_configs/jobs")
def get_scheduler_jobs():
    """获取调度器中的任务列表"""
    scheduler = _get_scheduler()
    return scheduler.get_jobs()


@router.get("/fastgpt_auto_update_configs/test-query")
def test_build_query(
    branch: str = "aipaas-develop-1.6.0",
    start_time: Optional[str] = None,
    end_time: Optional[str] = None,
):
    """
    测试查询 Bello 构建记录（调试用）
    """
    from tools.scheduler import get_latest_successful_build

    build = get_latest_successful_build(
        project_name="platform-pack",
        account="10037",
        project_space_id="7",
        project_version_id="0",
        branch=branch,
        start_time=start_time,
        end_time=end_time,
    )

    if not build:
        return {
            "found": False,
            "message": "未找到符合条件的构建记录",
        }

    build_item_id = build.get("id")
    return {
        "found": True,
        "build": {
            "id": build.get("id"),
            "project_name": build.get("project_name"),
            "branch": build.get("branch"),
            "status": build.get("status"),
            "create_time": build.get("create_time"),
        },
        "bello_url": f"http://bello.sangfor.com/build/detail/{build_item_id}",
    }
