import asyncio
import json
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session
from ..auth import get_current_user
from ..database import get_db
from .. import models as m
from ..schemas import MonitorDeployRequest

router = APIRouter()


# ---- K8S 监控注入（复用 k8s-monitor-deploy 的 deploy_all.py） ----

@router.post("/k8s-monitor-inject")
async def k8s_monitor_inject(
    request: Request,
    body: MonitorDeployRequest,
    user: dict = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    nodes = body.effective_nodes()
    if not nodes:
        raise HTTPException(status_code=400, detail="请至少填写一个节点 IP")
    if any(not n.password for n in nodes):
        raise HTTPException(status_code=400, detail="每个节点都需要填写 SSH 密码")

    # 查询关联的 LLM 模型配置
    llm_config = None
    if body.llm_model_id:
        model = db.query(m.Model).filter(m.Model.id == body.llm_model_id).first()
        if model:
            llm_config = {
                "endpoint": (model.api or "").rstrip("/"),
                "model": model.model_name or "",
                "api_key": model.key or "",
            }

    async def event_stream():
        import sys
        from pathlib import Path
        backend_dir = str(Path(__file__).parent.parent.parent)
        if backend_dir not in sys.path:
            sys.path.insert(0, backend_dir)
        from tools.k8s_monitor_deploy import deploy_k8s_monitor

        loop = asyncio.get_event_loop()
        gen = deploy_k8s_monitor(
            [n.model_dump() for n in nodes],
            access_ip=(body.access_ip or "").strip(),
            llm_config=llm_config,
        )

        def _next():
            try:
                return next(gen)
            except StopIteration:
                return None
            except Exception as e:
                return {"level": "ERROR", "message": f"生成器异常: {str(e)}"}

        while True:
            if await request.is_disconnected():
                break
            event = await loop.run_in_executor(None, _next)
            if event is None:
                break
            yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )
