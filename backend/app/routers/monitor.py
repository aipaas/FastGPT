import asyncio
import json
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from ..auth import get_current_user
from ..schemas import MonitorDeployRequest

router = APIRouter()


# ---- K8S 监控注入（复用 k8s-monitor-deploy 的 deploy_all.py） ----

@router.post("/k8s-monitor-inject")
async def k8s_monitor_inject(
    request: Request,
    body: MonitorDeployRequest,
    user: dict = Depends(get_current_user),
):
    if not body.host.strip():
        raise HTTPException(status_code=400, detail="环境 IP 为必填项")

    async def event_stream():
        import sys
        from pathlib import Path
        backend_dir = str(Path(__file__).parent.parent.parent)
        if backend_dir not in sys.path:
            sys.path.insert(0, backend_dir)
        from tools.k8s_monitor_deploy import deploy_k8s_monitor

        loop = asyncio.get_event_loop()
        gen = deploy_k8s_monitor(
            body.host.strip(),
            body.port or "22345",
            body.user or "root",
            body.password or "adminsangfornetwork",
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
