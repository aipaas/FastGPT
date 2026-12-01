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


# ---- FastGPT Bello deploy (VM provisioning, 阶段机 + 断点重试) ----
#
# 2026-12 起与周期部署共用 tools.deploy_stages 的阶段机：每阶段完成写断点
# （task_runs.checkpoint），失败/中断的任务可「重试」——从失败阶段续跑，
# 不重导 VMA。原始请求存 task_runs.payload，重试按它重建流水线参数。

def _load_hci_deploy_config(hci_id) -> dict:
    """取 HCI 部署所需凭证/网络配置（记录不存在/缺凭证时 400/404）。"""
    db = SessionLocal()
    try:
        hci = db.query(m.HCI).get(int(hci_id))
        if not hci:
            raise HTTPException(status_code=404, detail="HCI 记录不存在")
        config = {
            "hci_ip": hci.link,
            "backend_port": getattr(hci, "backend_port", "") or "",
            "hci_username": hci.hci_username or "",
            "hci_password": hci.hci_key or "",
            "backend_username": getattr(hci, "backend_username", "") or "root",
            "backend_password": getattr(hci, "backend_password", "") or "adminsangfornetwork",
            "gateway": hci.gateway or None,
            "netmask": hci.netmask or "255.255.255.0",
            "hci_architecture": hci.architecture or "",
        }
    finally:
        db.close()
    if not config["hci_username"] or not config["hci_password"]:
        raise HTTPException(status_code=400, detail="HCI 的用户名或登录Key未配置")
    return config


def _bello_stages(payload: dict, maintainer_name: str, hci_architecture: str):
    """手动部署的阶段表：部署 VM（BELO_STAGES）→ 口令探测 → 登记 → 自动授权。"""
    from tools import vma_trial
    from tools.deploy_stages import Stage
    from tools.fastgpt_bello_deploy import BELO_STAGES

    target_ip = payload["target_ip"]

    def _detect(ctx):
        # 与周期部署同一段口令探测（新 VMA 123456 / 老 Admin@123）；
        # 注意 return yield from：口令是子生成器的返回产物，不能丢
        return (yield from vma_trial._stage_detect_password(ctx))

    def _register(ctx):
        login_password = ctx.data.get("login_password") or "Admin@123"
        if not payload.get("register_resource", True):
            return {}
        try:
            action = _create_or_update_env(
                target_ip, payload, {"name": maintainer_name}, hci_architecture,
                ctx.data.get("vm_id") or "", login_password,
            )
            yield {"level": "INFO",
                   "message": f"部署成功，已按 IP {action} FastGPT 资源管理"}
        except Exception as e:  # noqa: BLE001 - 部署已成功，登记失败保留结果并提示补录
            yield {"level": "WARN",
                   "message": f"部署成功，但写入 FastGPT 资源管理失败，请手动补录：{e}"}
        return {}

    def _license(ctx):
        if not payload.get("auto_license", True):
            return {}
        yield {"level": "INFO", "message": "部署完成，自动授权：申请并导入产品授权..."}
        for lic_event in vma_trial._license_step(
                {"target_ip": target_ip}, ctx.data.get("login_password") or "Admin@123"):
            yield lic_event
        return {}

    return [
        *BELO_STAGES,
        Stage("detect_password", "探测 FastGPT 管理员口令", _detect),
        Stage("register", "登记 FastGPT 资源管理", _register,
              skip_if=lambda ctx: ((not payload.get("register_resource", True)),
                                   "按选项未加入 FastGPT 资源管理")),
        Stage("license", "自动授权", _license,
              skip_if=lambda ctx: ((not payload.get("auto_license", True)),
                                   "按选项跳过自动授权（可稍后在环境列表「申请授权」手动执行）")),
    ]


def _bello_flow(task_id: int, payload: dict, hci_cfg: dict, maintainer_name: str,
                checkpoint: dict | None = None, from_stage: str | None = None):
    """阶段机执行体（后台任务线程里消费）：断点经 persist_task_checkpoint 落库。"""
    import copy as _copy

    from tools.deploy_stages import StageContext, run_stages
    from ..task_runner import persist_task_checkpoint

    target_ip = payload["target_ip"]
    data = dict((checkpoint or {}).get("data") or {})
    data.update({
        "target_ip": target_ip,
        "cpu": int(payload.get("cpu") or 12),
        "memory": int(payload.get("memory") or 24),
        "vma_url": payload.get("vma_url") or "",
        "hci_ip": hci_cfg["hci_ip"],
        "hci_username": hci_cfg["hci_username"],
        "hci_password": hci_cfg["hci_password"],
        "backend_port": hci_cfg["backend_port"],
        "backend_username": hci_cfg["backend_username"],
        "backend_password": hci_cfg["backend_password"],
        "gateway": hci_cfg["gateway"],
        "netmask": hci_cfg["netmask"],
    })
    # 分组（HCI 文件夹）锁定原执行的创建人：重试换了人也不能把 VM 挪出原文件夹
    data["group_name"] = str(data.get("group_name") or maintainer_name)

    def emit(level: str, message: str) -> dict:
        return {"level": level, "message": message}

    ctx = StageContext(
        data=data, checkpoint=_copy.deepcopy(checkpoint or {}), emit=emit,
        persist=lambda cp: persist_task_checkpoint(task_id, cp),
    )
    stages = _bello_stages(payload, str(data["group_name"]), hci_cfg["hci_architecture"])
    ok = yield from run_stages(stages, ctx, from_key=from_stage)
    if ok:
        yield {"level": "END", "message": "任务完成", "code": 0}
    else:
        yield {"level": "END", "message": ctx.last_error or "部署失败", "code": 1}


def start_bello_deploy_flow(payload: dict, *, operator: str = "",
                            checkpoint: dict | None = None,
                            from_stage: str | None = None,
                            parent_task_id: int | None = None,
                            title: str = "") -> int:
    """建 bello 部署后台任务并启动流水线（立即部署 / 断点重试共用），返回 task_id。"""
    import json as _json

    from ..task_runner import create_task, start_generator_task

    target_ip = str(payload.get("target_ip") or "").strip()
    vma_url = str(payload.get("vma_url") or "").strip()
    if not target_ip or not payload.get("hci_id") or not vma_url:
        raise HTTPException(status_code=400, detail="hci_id、target_ip、vma_url 为必填项")

    hci_cfg = _load_hci_deploy_config(payload["hci_id"])
    maintainer_name = operator or ""
    resume_data = (checkpoint or {}).get("data") or {}
    if resume_data.get("group_name"):
        maintainer_name = str(resume_data["group_name"])

    task_id = create_task(
        kind="bello_deploy",
        title=title or f"Bello 部署 · {target_ip}",
        target=target_ip,
        operator=operator,
        payload=_json.dumps(payload, ensure_ascii=False),
        parent_task_id=parent_task_id,
        checkpoint=checkpoint,
    )
    start_generator_task(
        task_id,
        lambda: _bello_flow(task_id, payload, hci_cfg, maintainer_name,
                            checkpoint=checkpoint, from_stage=from_stage),
    )
    return task_id


def retry_bello_deploy_task(task_id: int, from_stage: str | None = None,
                            operator: str = "") -> int:
    """手动 Bello 部署失败/中断后按断点重试：新任务继承断点，从失败阶段续跑。

    ``from_stage`` 缺省 = 第一个未完成（失败/中断）的阶段；对成功任务重试需
    显式指定阶段（如只重跑 bello_boot 重启 VM）。重试锁定原请求参数与原 VMA，
    想换包/换 IP 请重新部署。
    """
    import json as _json

    from tools.deploy_stages import first_incomplete

    db = SessionLocal()
    try:
        row = db.get(m.TaskRun, int(task_id))
        if not row:
            raise HTTPException(status_code=404, detail="任务不存在")
        if row.kind != "bello_deploy":
            raise HTTPException(status_code=400, detail=f"任务类型「{row.kind}」不支持断点重试")
        if row.status not in ("failed", "interrupted", "success"):
            raise HTTPException(status_code=409, detail="任务尚未结束，不能重试")
        try:
            payload = _json.loads(row.payload or "{}")
        except ValueError:
            payload = {}
        try:
            checkpoint = _json.loads(row.checkpoint or "{}")
        except ValueError:
            checkpoint = {}
        parent_task_id = int(row.id)
        title = f"重试 · {row.title or 'Bello 部署'}"
    finally:
        db.close()

    pipeline = checkpoint.get("pipeline") or []
    if not pipeline:
        raise HTTPException(
            status_code=400,
            detail="该任务没有断点信息（旧版本执行的记录无法续跑），请重新部署",
        )
    keys = [str(p.get("key") or "") for p in pipeline]
    from_stage = str(from_stage or "").strip() or first_incomplete(pipeline, checkpoint)
    if not from_stage or from_stage not in keys:
        raise HTTPException(
            status_code=422,
            detail=f"from_stage 无效（可选: {', '.join(keys)}）；"
                   "任务已全部完成时请显式指定从哪个阶段重跑",
        )

    # 护栏：同一目标 IP 已有更新的部署且换了虚拟机时拒绝续跑旧记录——
    # 旧断点的 vmid 已被后续部署清场，续跑会打到错误的机器上（同一台机器不拦）。
    my_vm = str((checkpoint.get("data") or {}).get("vm_id") or "").strip()
    db = SessionLocal()
    try:
        latest = (
            db.query(m.TaskRun)
            .filter(m.TaskRun.kind == "bello_deploy",
                    m.TaskRun.target == str(payload.get("target_ip") or ""))
            .order_by(m.TaskRun.id.desc())
            .first()
        )
        latest_vm = ""
        if latest and int(latest.id) != parent_task_id:
            try:
                latest_cp = _json.loads(latest.checkpoint or "{}")
            except ValueError:
                latest_cp = {}
            latest_vm = str((latest_cp.get("data") or {}).get("vm_id") or "").strip()
    finally:
        db.close()
    if latest_vm and latest_vm != my_vm:
        raise HTTPException(
            status_code=409,
            detail=f"该任务已被更新的部署取代（目标 IP 上现在是 vmid={latest_vm}，"
                   f"这条记录是 {my_vm or '（未建机）'}），续跑旧记录会打到错误的机器上。"
                   "请重试最新一条部署任务",
        )

    if not payload.get("hci_id") or not payload.get("target_ip") or not payload.get("vma_url"):
        raise HTTPException(status_code=400, detail="任务缺少原始请求参数，无法重试，请重新部署")

    return start_bello_deploy_flow(
        payload, operator=operator, checkpoint=checkpoint,
        from_stage=from_stage, parent_task_id=parent_task_id, title=title,
    )


@router.post("/fastgpt-bello-deploy")
async def fastgpt_bello_deploy(
    body: BelloDeployRequest,
    user: dict = Depends(get_current_user),
):
    task_id = start_bello_deploy_flow(
        body.model_dump(),
        operator=user.get("name") or "",
    )
    return {"task_id": task_id, "message": "部署任务已启动"}


def _create_or_update_env(target_ip: str, payload: dict, user: dict,
                          hci_architecture: str, hci_vm_id: str = "",
                          login_password: str = "Admin@123") -> str:
    """把部署出的虚拟机登记进 FastGPT 资源管理，返回「新增」/「更新已有」。

    ``login_password`` 是部署后探测到的真实 FastGPT 管理员口令
    （新 VMA 初始 123456，老镜像 Admin@123）——登记错会让模型配置整段失败。
    """
    ssh_password = payload.get("password") or "adminsangfornetwork"
    memory = payload.get("memory")
    db = SessionLocal()
    try:
        # 用规范化后的 IP 匹配，避免输入空格导致重复资源。
        row = db.query(m.FastGPTEnv).filter(func.trim(m.FastGPTEnv.env_ip) == target_ip).first()
        if row:
            row.hci_id = payload.get("hci_id")
            row.hci_vm_id = hci_vm_id or row.hci_vm_id or ""
            row.login_info = login_password
            row.ssh_password = ssh_password
            row.env_version = ""
            row.ssh_port = "22345"
            row.sys_architecture = hci_architecture
            row.memory = memory
            row.maintainer = user["name"]
            row.remark = ""
            action = "更新已有"
        else:
            db.add(m.FastGPTEnv(
                env_ip=target_ip,
                hci_id=payload.get("hci_id"),
                hci_vm_id=hci_vm_id,
                login_info=login_password,
                ssh_password=ssh_password,
                ssh_port="22345",
                env_version="",
                sys_architecture=hci_architecture,
                memory=memory,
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
