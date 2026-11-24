"""
FastGPT 定时自动更新管理接口

升级动作本身只有一份实现：`tools/fastgpt_upgrade.upgrade_fastgpt`。本文件只负责
配置的增删改查、启停、以及把「立即执行」做成 SSE。
"""

import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from pydantic import BaseModel
from ..auth import get_current_user
from ..database import get_db
from ..task_runner import audit_event, create_task, start_generator_task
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
    audit_event(kind="auto_update_toggle",
                title=f"{'启用' if enabled else '停用'}定时自动更新 · {config.env_ip}",
                target=config.env_ip or "",
                operator=user.get("name") or "")
    return {"success": True, "enabled": enabled}


@router.post("/fastgpt_auto_update_configs/{config_id}/run-now")
async def run_auto_update_now(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """手动触发立即更新（后台任务，日志走 /api/tasks/{id}/log）。

    与每日定时任务、侧边栏「FastGPT 更新」走的是同一条路径
    （tools/fastgpt_upgrade.upgrade_fastgpt）：同样的取包策略、同样的 SSH 连接解析、
    同样的同环境互斥。这里只额外把执行状态回写到配置行。
    """
    config = db.query(m.FastGPTAutoUpdateConfig).get(config_id)
    if not config:
        raise HTTPException(status_code=404, detail="配置不存在")

    branch = config.branch or "release"
    env_ip = config.env_ip

    from tools.fastgpt_upgrade import upgrade_fastgpt

    def _on_end(code: Optional[int]) -> None:
        _record_run(config_id, "success" if code == 0 else "failed")

    _record_run(config_id, "running")
    # SSH 连接信息不在这里传：统一由 upgrade_fastgpt 按「环境行 > 默认值」解析，
    # 避免定时/手动两条路径对同一环境用不同凭据。
    task_id = create_task(
        kind="auto_update_run",
        title=f"定时任务立即执行 · {env_ip}",
        target=env_ip,
        operator=user.get("name") or "",
    )
    start_generator_task(
        task_id,
        lambda: upgrade_fastgpt(env_ip, branch=branch),
        on_end=_on_end,
    )
    return {"task_id": task_id, "message": "更新任务已启动"}


@router.get("/fastgpt_auto_update_configs/jobs")
def get_scheduler_jobs():
    """获取调度器中的任务列表"""
    scheduler = _get_scheduler()
    return scheduler.get_jobs()


@router.get("/fastgpt_auto_update_configs/test-query")
def test_build_query(branch: str = "release"):
    """测试查询升级目标（调试用）。

    直接复用统一取包逻辑，所以这里看到的就是点「立即执行」会拿到的包：
    打包记录、一级审核（模块分支）、二级审核（制品地址）、chart 包与镜像地址都会返回，便于人工核对。
    """
    from tools.fastgpt_upgrade import UpgradeError, normalize_channel, resolve_chart_build

    channel = normalize_channel(branch)
    try:
        target = resolve_chart_build(branch)
    except UpgradeError as exc:
        return {"found": False, "channel": channel, "message": str(exc)}
    return {
        "found": True,
        "channel": channel,
        # 打包列表里选中的 aipaas-develop-* 打包产物（一级审核：module_branch_list）
        "package": {
            "id": target["package_build_id"],
            "branch": target["package_build_branch"],
            "end_time": target["package_build_time"],
            "url": target["package_build_url"],
            "module_branches": [
                {"project_name": project, "branch": label}
                for project, label in target["module_branches"]
            ],
            "module_check": target["module_note"],
        },
        # 部署用的 chart 构建项（二级审核：地址里的模块分支标签）
        "build": {
            "id": target["build_item_id"],
            "branch": target["chart_branch"],
            "chart_project": target["chart_project"],
            "url": target["bello_url"],
        },
        "chart_packages": [{"name": n, "url": u} for n, u in target["chart_packages"]],
        "image_packages": [{"name": n, "url": u} for n, u in target["image_packages"]],
        "bello_url": target["bello_url"],
    }
