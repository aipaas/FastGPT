import asyncio
import ipaddress
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from ..auth import get_current_user
from ..database import get_db, SessionLocal
from ..task_runner import create_task, start_callable_task, start_generator_task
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


# ---- FastGPT 环境升级（两个入口，共用 tools.fastgpt_upgrade 一条路径）----
#
# 统一实现见 tools/fastgpt_upgrade.py：解析构建 / 解析 SSH 连接 / 同环境互斥 /
# 成功回写备注都在那里，这里只负责把请求参数转成生成器并转成 SSE。
# 过去这两个端点各写一份「查包 → 挑 chart → 部署」，与定时任务漂移出
# 「手动只查当天构建」「定时任务硬编码 SSH」等不一致，已全部收敛。

@router.post("/fastgpt-deploy")
async def fastgpt_deploy(
    body: DeployRequest,
    user: dict = Depends(get_current_user),
):
    """自定义更新：直接用给定的 Bello 构建链接升级指定环境（后台任务）。"""
    if not body.belloUrl or not body.host:
        raise HTTPException(status_code=400, detail="belloUrl 和 host 为必填项")

    from tools.fastgpt_upgrade import upgrade_fastgpt

    task_id = create_task(
        kind="fastgpt_deploy",
        title=f"自定义更新 · {body.host}",
        target=body.host,
        operator=user.get("name") or "",
    )
    start_generator_task(
        task_id,
        lambda: upgrade_fastgpt(
            body.host,
            bello_url=body.belloUrl,
            ssh_port=body.port,
            ssh_user=body.user,
            ssh_password=body.password,
        ),
    )
    return {"task_id": task_id, "message": "更新任务已启动"}


@router.post("/fastgpt-auto-update")
async def fastgpt_auto_update(
    body: AutoUpdateRequest,
    user: dict = Depends(get_current_user),
):
    """自动更新：按代码分支渠道（release / main）取最近一次打包（后台任务）。"""
    if not body.host:
        raise HTTPException(status_code=400, detail="目标服务器 IP 为必填项")

    from tools.fastgpt_upgrade import upgrade_fastgpt

    task_id = create_task(
        kind="auto_update",
        title=f"自动更新 · {body.host}",
        target=body.host,
        operator=user.get("name") or "",
    )
    start_generator_task(
        task_id,
        lambda: upgrade_fastgpt(
            body.host,
            branch=body.branch,
            ssh_port=body.port,
            ssh_user=body.user,
            ssh_password=body.password,
        ),
    )
    return {"task_id": task_id, "message": "更新任务已启动"}


# ---- VMA 制品：自动获取 main / release 渠道最近一次打包 ----
#
# 虚拟机部署（/fastgpt-bello-deploy）过去要求人工每天早上到 Bello 页面上翻「今天的打包」，
# 再把 7GB VMA 的地址粘进来。这里把「翻打包」交给后端：与 FastGPT 升级共用同一条
# 打包挑选 + 渠道审核（tools/fastgpt_upgrade.py），拿到的仍是 Bello 返回的原始 url，
# 不自己拼制品域名。

@router.post("/bello-vma")
def bello_vma(body: dict | None = None, user: dict = Depends(get_current_user)):
    """按渠道（release / main）取最近一次打包里的 VMA 制品地址与打包信息（后台任务）。

    逐个拉构建详情是阻塞 IO（最多 PACKAGE_SCAN_LIMIT 次），放到后台线程执行，
    结果走 RESULT 事件；查不到包时任务失败，error 里带完整审核轨迹。"""
    channel = ((body or {}).get("channel") or "release").strip() or "release"
    if channel not in ("main", "release"):
        raise HTTPException(status_code=422, detail="channel 仅支持 main / release")
    task_id = create_task(
        kind="bello_vma",
        title=f"获取 VMA 制品 · {channel}",
        target=channel,
        operator=user.get("name") or "",
    )

    def _worker(handle):
        from tools.fastgpt_upgrade import UpgradeError, resolve_vma_build

        handle.log("INFO", f"正在 Bello 查找 {channel} 渠道最近一次打包…")
        try:
            data = resolve_vma_build(channel)
        except UpgradeError as exc:
            # 查不到包/制品不是服务端故障：把审核轨迹原样带回界面，供人判断
            raise HTTPException(status_code=400, detail=str(exc))
        handle.log("INFO", f"已找到 VMA 制品：{data.get('vma_url') or ''}")
        handle.emit({"level": "RESULT", "message": "VMA 获取成功", "data": data})

    start_callable_task(task_id, _worker)
    return {"task_id": task_id}


# ---- FastGPT Bello deploy (VM provisioning) ----

@router.post("/fastgpt-bello-deploy")
async def fastgpt_bello_deploy(
    body: BelloDeployRequest,
    user: dict = Depends(get_current_user),
):
    target_ip = body.target_ip.strip()

    # Look up HCI record
    db = SessionLocal()
    try:
        hci = db.query(m.HCI).get(body.hci_id)
        if not hci:
            raise HTTPException(status_code=404, detail="HCI 记录不存在")
        hci_ip = hci.link
        backend_port = getattr(hci, "backend_port", "") or ""
        # HCI Web API 使用前端登录账号；虚拟机 SSH 使用独立的后端账号。
        hci_username = hci.hci_username or ""
        hci_password = hci.hci_key or ""
        backend_username = getattr(hci, "backend_username", "") or "root"
        backend_password = getattr(hci, "backend_password", "") or "adminsangfornetwork"
        hci_gateway = hci.gateway or None
        hci_netmask = hci.netmask or "255.255.255.0"
        hci_architecture = hci.architecture or ""
    finally:
        db.close()

    if not hci_username or not hci_password:
        raise HTTPException(status_code=400, detail="HCI 的用户名或登录Key未配置")

    def _flow():
        """整条流程（含注册资源）都在生成器里：注册结果也要作为日志给前端看。"""
        from tools.fastgpt_bello_deploy import bello_deploy_fastgpt

        gen = bello_deploy_fastgpt(
            hci_ip=hci_ip,
            backend_port=int(backend_port or 22),
            backend_username=backend_username,
            backend_password=backend_password,
            hci_username=hci_username,
            hci_password=hci_password,
            target_ip=target_ip,
            cpu=body.cpu,
            memory=body.memory,
            vma_url=body.vma_url,
            gateway=hci_gateway,
            netmask=hci_netmask,
            group_name=user["name"],
        )
        deploy_success = False
        deployed_vm_id = ""
        try:
            for event in gen:
                level = event.get("level")
                if level == "_CLEANUP_INFO":
                    # 部署过程中带出的 vmid：登记资源时一并落库，
                    # 列表的「关机/开机 / 释放环境」就不必按 IP 全量反查。
                    if event.get("vm_id"):
                        deployed_vm_id = str(event["vm_id"])
                    continue
                if level == "END" and event.get("code") == 0:
                    deploy_success = True
                yield event
                if level == "ERROR":
                    break
        except Exception as e:
            yield {"level": "ERROR", "message": f"生成器异常: {str(e)}"}
        finally:
            close = getattr(gen, "close", None)
            if callable(close):
                try:
                    close()
                except Exception:
                    pass

        if not deploy_success:
            return

        # ---- 探测 FastGPT 管理员口令 --------------------------------
        # 新 VMA 镜像初始口令是 123456（老镜像才是 Admin@123），登记与授权
        # 都要用真实口令；与周期部署同口径（vma_trial.detect_login_password）。
        from tools.vma_trial import detect_login_password
        login_password, login_err = asyncio.run(detect_login_password(target_ip))
        if login_password:
            yield {"level": "INFO", "message": f"FastGPT 管理员口令校验通过：{login_password}"}
        else:
            login_password = "Admin@123"
            yield {"level": "WARN",
                   "message": f"FastGPT 管理员登录失败：{login_err}；"
                              f"先按默认 {login_password} 登记，模型配置/授权可能失败"}

        if not body.register_resource:
            yield {"level": "INFO", "message": "部署成功，按选项未加入 FastGPT 资源管理"}
        else:
            try:
                action = _create_or_update_env(target_ip, body, user, hci_architecture,
                                               deployed_vm_id, login_password)
                yield {"level": "INFO",
                       "message": f"部署成功，已按 IP {action} FastGPT 资源管理"}
            except Exception as e:
                # 虚拟机已部署成功，但资源登记失败时保留部署结果并明确提示人工补录。
                yield {"level": "WARN",
                       "message": f"部署成功，但写入 FastGPT 资源管理失败，请手动补录：{str(e)}"}

        # ---- 部署完成后自动授权（勾选，默认开）-----------------------
        # 与周期部署共用 tools.vma_trial._license_step（同一授权链）；
        # 失败只 WARN：虚拟机已部署成功，可稍后在环境列表「申请授权」手动补。
        if not body.auto_license:
            yield {"level": "INFO",
                   "message": "按选项跳过自动授权（可稍后在环境列表「申请授权」手动执行）"}
            return
        yield {"level": "INFO", "message": "部署完成，自动授权：申请并导入产品授权..."}
        from tools.vma_trial import _license_step
        for lic_event in _license_step({"target_ip": target_ip}, login_password):
            yield lic_event

    task_id = create_task(
        kind="bello_deploy",
        title=f"Bello 部署 · {target_ip}",
        target=target_ip,
        operator=user.get("name") or "",
    )
    start_generator_task(task_id, _flow)
    return {"task_id": task_id, "message": "部署任务已启动"}


def _create_or_update_env(target_ip: str, body: BelloDeployRequest, user: dict,
                          hci_architecture: str, hci_vm_id: str = "",
                          login_password: str = "Admin@123") -> str:
    """把部署出的虚拟机登记进 FastGPT 资源管理，返回「新增」/「更新已有」。

    ``login_password`` 是部署后探测到的真实 FastGPT 管理员口令
    （新 VMA 初始 123456，老镜像 Admin@123）——登记错会让模型配置整段失败。
    """
    db = SessionLocal()
    try:
        # 用规范化后的 IP 匹配，避免输入空格导致重复资源。
        row = db.query(m.FastGPTEnv).filter(func.trim(m.FastGPTEnv.env_ip) == target_ip).first()
        if row:
            row.hci_id = body.hci_id
            row.hci_vm_id = hci_vm_id or row.hci_vm_id or ""
            row.login_info = login_password
            row.ssh_password = body.password or "adminsangfornetwork"
            row.env_version = ""
            row.ssh_port = "22345"
            row.sys_architecture = hci_architecture
            row.memory = body.memory
            row.maintainer = user["name"]
            row.remark = ""
            action = "更新已有"
        else:
            db.add(m.FastGPTEnv(
                env_ip=target_ip,
                hci_id=body.hci_id,
                hci_vm_id=hci_vm_id,
                login_info=login_password,
                ssh_password=body.password or "adminsangfornetwork",
                ssh_port="22345",
                env_version="",
                sys_architecture=hci_architecture,
                memory=body.memory,
                maintainer=user["name"],
                remark="",
            ))
            action = "新增"
        db.commit()
        return action
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
