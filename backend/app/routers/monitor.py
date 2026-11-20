import logging

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from ..auth import get_current_user
from ..database import get_db
from ..task_runner import create_task, start_generator_task
from .. import models as m
from ..schemas import MonitorDeployRequest

router = APIRouter()
logger = logging.getLogger(__name__)


# ---- K8S 监控注入（复用 k8s-monitor-deploy 的 deploy_all.py） ----

@router.post("/k8s-monitor-inject")
async def k8s_monitor_inject(
    body: MonitorDeployRequest,
    user: dict = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """监控注入改为后台任务：SSH 执行可能几分钟，不能再绑在请求流上。"""
    nodes = body.effective_nodes()
    if not nodes:
        raise HTTPException(status_code=400, detail="请至少填写一个节点 IP")
    if any(not n.password for n in nodes):
        raise HTTPException(status_code=400, detail="每个节点都需要填写 SSH 密码")

    # 查询关联的 LLM 模型配置（入参快照，线程里直接用）
    llm_config = None
    if body.llm_model_id:
        model = db.query(m.Model).filter(m.Model.id == body.llm_model_id).first()
        if model:
            llm_config = {
                "endpoint": (model.api or "").rstrip("/"),
                "model": model.model_name or "",
                "api_key": model.key or "",
            }

    node_payload = [n.model_dump() for n in nodes]
    access_ip = (body.access_ip or "").strip()

    def _flow():
        from tools.k8s_monitor_deploy import deploy_k8s_monitor

        yield from deploy_k8s_monitor(
            node_payload,
            access_ip=access_ip,
            llm_config=llm_config,
        )

    task_id = create_task(
        kind="monitor_inject",
        title=f"配置监控 · {body.host.strip()}",
        target=body.host.strip(),
        operator=user.get("name") or "",
    )
    start_generator_task(task_id, _flow)
    return {"task_id": task_id, "message": "监控注入任务已启动"}
