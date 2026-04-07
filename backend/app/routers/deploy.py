import asyncio
import ipaddress
import json
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session
from ..auth import get_current_user
from ..database import get_db
from .. import models as m
from ..schemas import DeployRequest, BelloDeployRequest

router = APIRouter()


# ---- Ping endpoint ----

@router.get("/ping/{ip}")
async def ping_ip(ip: str, user: dict = Depends(get_current_user)):
    # Validate IP to prevent injection
    try:
        ipaddress.ip_address(ip)
    except ValueError:
        raise HTTPException(status_code=400, detail="无效的 IP 地址")

    proc = await asyncio.create_subprocess_exec(
        "ping", "-c", "1", "-W", "2", ip,
        stdout=asyncio.subprocess.DEVNULL,
        stderr=asyncio.subprocess.DEVNULL,
    )
    returncode = await proc.wait()
    return {"reachable": returncode == 0}


# ---- FastGPT update (SSH-based) ----

@router.post("/fastgpt-deploy")
async def fastgpt_deploy(
    request: Request,
    body: DeployRequest,
    user: dict = Depends(get_current_user),
):
    if not body.belloUrl or not body.host:
        raise HTTPException(status_code=400, detail="belloUrl 和 host 为必填项")

    async def event_stream():
        import sys
        from pathlib import Path
        backend_dir = str(Path(__file__).parent.parent.parent)
        if backend_dir not in sys.path:
            sys.path.insert(0, backend_dir)
        from tools.fastgpt_deploy import deploy_fastgpt

        loop = asyncio.get_event_loop()
        gen = deploy_fastgpt(
            body.belloUrl,
            body.host,
            body.port or "22345",
            body.user or "root",
            body.password or "adminsangfornetwork",
        )

        def _next():
            try:
                return next(gen)
            except StopIteration:
                return None

        deploy_success = False
        while True:
            if await request.is_disconnected():
                break
            event = await loop.run_in_executor(None, _next)
            if event is None:
                break
            if event.get("level") == "END" and event.get("code") == 0:
                deploy_success = True
            yield f"data: {json.dumps(event)}\n\n"

        if deploy_success:
            def _update_remark():
                db: Session = next(get_db())
                try:
                    row = db.query(m.FastGPTEnv).filter(m.FastGPTEnv.env_ip == body.host).first()
                    if row:
                        row.remark = f"{datetime.now().strftime('%Y%m%d')}已更新最新环境"
                        db.commit()
                finally:
                    db.close()
            await loop.run_in_executor(None, _update_remark)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )


# ---- FastGPT Bello deploy (VM provisioning) ----

@router.post("/fastgpt-bello-deploy")
async def fastgpt_bello_deploy(
    request: Request,
    body: BelloDeployRequest,
    user: dict = Depends(get_current_user),
):
    # Look up HCI record
    db: Session = next(get_db())
    try:
        hci = db.query(m.HCI).get(body.hci_id)
        if not hci:
            raise HTTPException(status_code=404, detail="HCI 记录不存在")
        hci_ip = hci.link
        hci_username = hci.hci_username or ""
        hci_password = hci.hci_key or ""
        hci_gateway = hci.gateway or None
        hci_netmask = hci.netmask or "255.255.255.0"
        hci_architecture = hci.architecture or ""
    finally:
        db.close()

    if not hci_username or not hci_password:
        raise HTTPException(status_code=400, detail="HCI 的用户名或登录Key未配置")

    async def event_stream():
        import sys
        from pathlib import Path
        backend_dir = str(Path(__file__).parent.parent.parent)
        if backend_dir not in sys.path:
            sys.path.insert(0, backend_dir)
        from tools.fastgpt_bello_deploy import bello_deploy_fastgpt

        loop = asyncio.get_event_loop()
        gen = bello_deploy_fastgpt(
            hci_ip=hci_ip,
            hci_username=hci_username,
            hci_password=hci_password,
            target_ip=body.target_ip,
            cpu=body.cpu,
            memory=body.memory,
            vma_url=body.vma_url,
            gateway=hci_gateway,
            netmask=hci_netmask,
            group_name=user["name"],
        )

        def _next():
            try:
                return next(gen)
            except StopIteration:
                return None
            except Exception as e:
                return {"level": "ERROR", "message": f"生成器异常: {str(e)}"}

        deploy_success = False
        cleanup_vm_id = None
        while True:
            if await request.is_disconnected():
                break
            event = await loop.run_in_executor(None, _next)
            if event is None:
                break
            if event.get("level") == "_CLEANUP_INFO":
                cleanup_vm_id = event.get("vm_id")
                continue
            if event.get("level") == "END" and event.get("code") == 0:
                deploy_success = True
            yield f"data: {json.dumps(event)}\n\n"
            if event.get("level") == "ERROR":
                break

        if deploy_success:
            def _create_or_update_env():
                db: Session = next(get_db())
                try:
                    row = db.query(m.FastGPTEnv).filter(m.FastGPTEnv.env_ip == body.target_ip).first()
                    if row:
                        row.hci_id = body.hci_id
                        row.maintainer = user["name"]
                        row.sys_architecture = hci_architecture
                        row.remark = f"{datetime.now().strftime('%Y%m%d')}部署完成"
                    else:
                        db.add(m.FastGPTEnv(
                            env_ip=body.target_ip,
                            hci_id=body.hci_id,
                            maintainer=user["name"],
                            sys_architecture=hci_architecture,
                            remark=f"{datetime.now().strftime('%Y%m%d')}部署完成",
                        ))
                    db.commit()
                finally:
                    db.close()
            await loop.run_in_executor(None, _create_or_update_env)
        elif cleanup_vm_id:
            def _cleanup_vm():
                import time as _time
                import sys as _sys
                from pathlib import Path as _Path
                backend_dir = str(_Path(__file__).parent.parent.parent)
                if backend_dir not in _sys.path:
                    _sys.path.insert(0, backend_dir)
                try:
                    from tools.fastgpt_bello_deploy import _HCIClient as _Cli
                    if _Cli is None:
                        return
                    cli = _Cli(hci_ip, hci_username, hci_password)
                    try:
                        cli.stop_vm(cleanup_vm_id)
                        _time.sleep(5)
                    except Exception:
                        pass
                    cli.delete_vm(cleanup_vm_id)
                except Exception:
                    pass
            await loop.run_in_executor(None, _cleanup_vm)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )
