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
from ..schemas import DeployRequest, BelloDeployRequest, AutoUpdateRequest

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


# ---- FastGPT auto update (query latest build from Bello) ----

@router.post("/fastgpt-auto-update")
async def fastgpt_auto_update(
    request: Request,
    body: AutoUpdateRequest,
    user: dict = Depends(get_current_user),
):
    """
    自动更新：查询 platform-pack 指定分支当天最新成功构建，
    从依赖中获取承载 chart 的工程（agent-builder-chart，旧分支为 fastgpt-chart）的 build_item_id 执行更新
    """
    if not body.host:
        raise HTTPException(status_code=400, detail="目标服务器 IP 为必填项")

    async def event_stream():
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

        loop = asyncio.get_event_loop()

        yield f"data: {json.dumps({'level': 'INFO', 'message': f'开始自动更新环境 {body.host}...'})}\n\n"
        yield f"data: {json.dumps({'level': 'INFO', 'message': f'使用分支: {body.branch}'})}\n\n"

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
                    branch=body.branch,
                    start_time=today,
                    end_time=tomorrow,
                    limit=20
                )
            )
        except Exception as e:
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
            yield f"data: {json.dumps({'level': 'ERROR', 'message': f'获取构建详情失败: {str(e)}'})}\n\n"
            return

        if not platform_pack_item_id:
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
            yield f"data: {json.dumps({'level': 'ERROR', 'message': f'获取依赖构建失败: {str(e)}'})}\n\n"
            return

        # 取承载 chart 的构建项的 build_item_id
        chart_item = pick_chart_build_item(requires)

        if not chart_item:
            chart_names = " / ".join(CHART_PROJECT_NAMES)
            yield f"data: {json.dumps({'level': 'ERROR', 'message': f'未在依赖中找到 {chart_names} 工程'})}\n\n"
            return

        chart_item_id = chart_item.get("id")
        chart_project = chart_item.get("project_name")
        yield f"data: {json.dumps({'level': 'INFO', 'message': f'找到 {chart_project} build_item_id={chart_item_id}'})}\n\n"

        # 4. 构造 bello URL 并执行部署
        bello_url = f"http://bello.sangfor.com/build/detail/{chart_item_id}"
        yield f"data: {json.dumps({'level': 'INFO', 'message': f'Bello URL: {bello_url}'})}\n\n"

        # 5. 执行部署
        gen = deploy_fastgpt(
            bello_url,
            body.host,
            body.port,
            body.user,
            body.password,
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
                cleanup_vm_id = event.get("vm_id")  # noqa: F841  保留以备后用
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
                        row.login_info = "Admin@123"
                        row.env_version = ""
                        row.sys_architecture = hci_architecture
                        row.maintainer = user["name"]
                        row.remark = ""
                    else:
                        db.add(m.FastGPTEnv(
                            env_ip=body.target_ip,
                            hci_id=body.hci_id,
                            login_info="Admin@123",
                            env_version="",
                            sys_architecture=hci_architecture,
                            maintainer=user["name"],
                            remark="",
                        ))
                    db.commit()
                finally:
                    db.close()
            await loop.run_in_executor(None, _create_or_update_env)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )
