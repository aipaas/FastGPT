"""FastGPT 环境列表「更多操作 → 关机/开机 / 释放环境」。

页面上的「删除」只清资源记录；这里的两个操作直接落到 HCI 虚拟机：
- 关机/开机：按虚拟机当前电源状态自动开机或关机（HCI Web 控制台同款 vapi 接口）。
- 释放环境：先关机 → 等待虚拟机关闭 → 删除虚拟机 → 移除 FastGPT 资源记录。

环境记录里只有 env_ip，没有 vmid，所以按 IP 在 HCI 的虚拟机 config（ip_net0）
里反查；查到后回填 fastgpt_envs.hci_vm_id，后续操作直接用缓存，不再全量扫描。
"""
import logging
import platform
import subprocess
import time

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func

from ..auth import get_current_user
from ..database import SessionLocal
from .. import models as m
from ..task_runner import create_task, start_callable_task, start_generator_task

router = APIRouter()
logger = logging.getLogger(__name__)

# HCI 的电源状态（/hci/vt/api/v1/vms/{id} 的 powerState 字段）
_POWERED_ON_STATES = {"POWERED_ON", "POWERING_ON", "REBOOTING", "MIGRATING", "STARTING"}

# 释放环境的等待窗口：先优雅关机，超时后兜底强停；删除后再等它从列表消失
_STOP_WAIT_SECONDS = 90
_HARD_STOP_WAIT_SECONDS = 60
_POLL_INTERVAL_SECONDS = 5
_PING_INTERVAL_SECONDS = 3
_DELETE_WAIT_SECONDS = 60


class PowerRequest(BaseModel):
    # toggle=按当前状态取反（默认）；start/stop 用于脚本显式指定
    action: str = "toggle"


def _load_env(env_id: int) -> dict:
    """取出操作所需的纯数据（不把 ORM 对象带出 session）。"""
    db = SessionLocal()
    try:
        env = db.query(m.FastGPTEnv).get(env_id)
        if not env:
            raise HTTPException(status_code=404, detail="FastGPT 环境不存在")
        if not env.hci_id:
            raise HTTPException(status_code=400, detail="该环境未关联 HCI，无法操作虚拟机")
        hci = db.query(m.HCI).get(env.hci_id)
        if not hci:
            raise HTTPException(status_code=400, detail="关联的 HCI 记录不存在")
        if not (hci.link and hci.hci_username and hci.hci_key):
            raise HTTPException(status_code=400, detail="HCI 的地址/用户名/登录 Key 未配置完整")
        return {
            "id": env.id,
            "env_ip": (env.env_ip or "").strip(),
            "hci_vm_id": str(env.hci_vm_id or "").strip(),
            "maintainer": env.maintainer or "",
            "hci_ip": hci.link,
            "hci_username": hci.hci_username,
            "hci_key": hci.hci_key,
        }
    finally:
        db.close()


def _make_client(info: dict):
    from tools.create_vm import HCIClient

    try:
        return HCIClient(info["hci_ip"], info["hci_username"], info["hci_key"])
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"登录 HCI {info['hci_ip']} 失败：{exc}")


def _persist_vm_id(env_id: int, vm_id) -> None:
    """把反查到的 vmid 回填到环境记录；缓存写失败不影响本次操作。"""
    db = SessionLocal()
    try:
        env = db.query(m.FastGPTEnv).get(env_id)
        if env and str(env.hci_vm_id or "") != str(vm_id):
            env.hci_vm_id = str(vm_id)
            db.commit()
    except Exception:
        db.rollback()
        logger.exception("回填 fastgpt_envs.hci_vm_id 失败（env_id=%s, vm_id=%s）", env_id, vm_id)
    finally:
        db.close()


def _resolve_vm(client, info: dict) -> str:
    cached = info["hci_vm_id"]
    if cached and client.vm_exists(cached):
        return cached
    if not info["env_ip"]:
        raise HTTPException(status_code=400, detail="该环境未填写 env_ip，无法在 HCI 上定位虚拟机")

    from tools.create_vm import HCIAmbiguousVMError

    try:
        vm_id = client.find_vm_by_ip(info["env_ip"], group_name=info["maintainer"])
    except HCIAmbiguousVMError as exc:
        items = "、".join(
            f"{c.get('name') or '(未命名)'}（vmid={c.get('vmid')}，{c.get('status') or '未知'}）"
            for c in exc.candidates[:8]
        )
        raise HTTPException(
            status_code=409,
            detail=(
                f"HCI 上 IP {info['env_ip']} 匹配到多台虚拟机，无法安全判断要操作哪一台："
                f"{items}。请先到 HCI 控制台确认（关机无用的历史克隆机），再重试。"
            ),
        )
    if not vm_id:
        raise HTTPException(
            status_code=404,
            detail=(
                f"HCI {info['hci_ip']} 上未找到 IP 为 {info['env_ip']} 的虚拟机，"
                "可能已被删除或虚拟机尚未配置该 IP"
            ),
        )
    _persist_vm_id(info["id"], vm_id)
    return str(vm_id)


def _is_running(state: str) -> bool:
    return state in _POWERED_ON_STATES


def _ping_once(ip_address: str) -> bool | None:
    """ping 一次目标 IP。

    返回 True=可达 / False=不可达 / None=本机没有 ping 命令（无法用 ping 判断）。
    None 时调用方必须退回 HCI 电源状态判断，绝不能把「ping 不了」当成「机器已关」。
    """
    ip = (ip_address or "").strip()
    if not ip:
        return None
    if platform.system().lower().startswith("win"):
        cmd = ["ping", "-n", "1", "-w", "1000", ip]
    else:
        cmd = ["ping", "-c", "1", "-W", "1", ip]
    try:
        proc = subprocess.run(
            cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5
        )
    except FileNotFoundError:
        return None
    except (subprocess.TimeoutExpired, OSError):
        return False
    return proc.returncode == 0


def _wait_ip_down(ip_address: str, timeout: int) -> bool:
    """等到 IP ping 不通为止（关机是否完成的最终判据）。"""
    deadline = time.time() + timeout
    while True:
        if _ping_once(ip_address) is False:
            return True
        if time.time() >= deadline:
            return False
        time.sleep(_PING_INTERVAL_SECONDS)


def _wait_powered_off(client, vm_id: str, timeout: int) -> bool:
    deadline = time.time() + timeout
    state = ""
    while time.time() < deadline:
        state = client.get_vm_power_state(vm_id)
        if state and not _is_running(state):
            return True
        # 两种查询都查不到（VM 已不存在）也视为已关机
        if not state and not client.vm_exists(vm_id):
            return True
        time.sleep(_POLL_INTERVAL_SECONDS)
    return bool(state) and not _is_running(state)


def _wait_vm_gone(client, vm_id: str, timeout: int) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if not client.vm_exists(vm_id):
            return True
        time.sleep(_POLL_INTERVAL_SECONDS)
    return not client.vm_exists(vm_id)


def _delete_env_row(env_id: int) -> int:
    """删除环境记录，并清理按 env_ip 关联的升级定时任务（否则会一直更新已释放的环境）。

    返回清理掉的定时任务数量。
    """
    db = SessionLocal()
    try:
        row = db.query(m.FastGPTEnv).get(env_id)
        env_ip = (row.env_ip or "").strip() if row else ""
        if row:
            db.delete(row)
        removed_jobs: list[int] = []
        if env_ip:
            configs = (
                db.query(m.FastGPTAutoUpdateConfig)
                .filter(func.trim(m.FastGPTAutoUpdateConfig.env_ip) == env_ip)
                .all()
            )
            for config in configs:
                removed_jobs.append(config.id)
                db.delete(config)
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.exception("删除 FastGPT 环境记录失败（env_id=%s）", env_id)
        raise HTTPException(
            status_code=500,
            detail=f"虚拟机已删除，但清理 FastGPT 环境记录失败：{exc}",
        )
    finally:
        db.close()

    if removed_jobs:
        try:
            from tools.scheduler import get_updater

            updater = get_updater()
            for job_id in removed_jobs:
                updater.remove_job(f"fastgpt_auto_update_{job_id}")
        except Exception:
            logger.exception("清理升级定时任务失败（env_id=%s）", env_id)

    return len(removed_jobs)


def _power_sync(env_id: int, action: str) -> dict:
    action = (action or "toggle").strip().lower()
    if action not in ("toggle", "start", "stop"):
        raise HTTPException(status_code=400, detail="action 仅支持 toggle / start / stop")

    info = _load_env(env_id)
    client = _make_client(info)
    vm_id = _resolve_vm(client, info)
    state = client.get_vm_power_state(vm_id)
    running = _is_running(state)

    if action == "toggle":
        action = "stop" if running else "start"

    if action == "start" and running:
        return {
            "vm_id": vm_id,
            "action": "none",
            "power_state_before": state,
            "message": f"虚拟机 {vm_id} 已处于开机状态，无需操作",
        }
    if action == "stop" and not running:
        return {
            "vm_id": vm_id,
            "action": "none",
            "power_state_before": state,
            "message": f"虚拟机 {vm_id} 已处于关机状态，无需操作",
        }

    try:
        if action == "start":
            client.start_vm_vapi(vm_id)
            message = f"已发送开机指令（虚拟机 {vm_id}），请稍后等待系统启动完成"
        else:
            client.stop_vm_vapi(vm_id)
            message = f"已发送关机指令（虚拟机 {vm_id}）"
    except Exception as exc:
        verb = "开机" if action == "start" else "关机"
        logger.exception("HCI %s 失败（vm_id=%s）", verb, vm_id)
        raise HTTPException(status_code=502, detail=f"HCI {verb}失败：{exc}")

    return {
        "vm_id": vm_id,
        "action": action,
        "power_state_before": state,
        "message": message,
    }


def _wait_shutdown(client, vm_id: str, ip_address: str, use_ping: bool,
                   timeout: int) -> bool:
    """关机等待：能 ping 就以「IP 不通」为准（真实可用性），否则退回 HCI 电源状态。"""
    if use_ping:
        return _wait_ip_down(ip_address, timeout)
    return _wait_powered_off(client, vm_id, timeout)


def _release_sync(env_id: int, on_log=None) -> dict:
    steps: list[str] = []

    def _step(message: str) -> None:
        steps.append(message)
        if on_log is not None:
            try:
                on_log("INFO", message)
            except Exception:
                logger.exception("写释放环境任务日志失败")

    info = _load_env(env_id)
    client = _make_client(info)
    vm_id = _resolve_vm(client, info)
    _step(f"已定位 HCI 虚拟机 {vm_id}（IP {info['env_ip'] or '未配置'}）")

    ip_address = info["env_ip"]
    state = client.get_vm_power_state(vm_id)
    # 基线：只有关机前确实 ping 得通，之后「ping 不通」才能作为关机完成的证据；
    # 一开始就 ping 不通（ping 命令缺失/ICMP 被拦/机器本来就关着）时用 HCI 状态兜底。
    ip_reachable = _ping_once(ip_address) if ip_address else None
    use_ping = ip_reachable is True
    if not state and not use_ping:
        raise HTTPException(
            status_code=409,
            detail=(
                f"无法确认虚拟机 {vm_id} 的电源状态（HCI 查询失败，且本机 ping 不通"
                f" {ip_address or '该 IP'}），为避免误删已中止，请到 HCI 控制台确认后再试"
            ),
        )
    running = _is_running(state) or (not state and use_ping)

    if not running:
        # 已关机：但 IP 还能 ping 通说明可能有别的机器占着这个 IP，不能顺着删
        if ip_reachable is True:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"HCI 上虚拟机 {vm_id} 已是关机状态，但 IP {ip_address} 仍然 ping 得通，"
                    "可能有其他机器占用了同一 IP，已中止删除，请先到 HCI 控制台确认"
                ),
            )
        _step("虚拟机已处于关机状态")
    else:
        try:
            client.stop_vm_vapi(vm_id)
            _step("已发送关机指令")
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"关机指令发送失败：{exc}")

        _step(f"等待虚拟机关机（最长 {_STOP_WAIT_SECONDS}s）…")
        if not _wait_shutdown(client, vm_id, ip_address, use_ping, _STOP_WAIT_SECONDS):
            # 优雅关机超时：兜底强停（与部署流程同一接口），避免卡在删除前
            try:
                client.stop_vm(vm_id)
                _step(f"优雅关机 {_STOP_WAIT_SECONDS}s 未完成，已触发强制关机，继续等待 {_HARD_STOP_WAIT_SECONDS}s")
            except Exception as exc:
                raise HTTPException(
                    status_code=502,
                    detail=(
                        f"虚拟机 {vm_id} 在 {_STOP_WAIT_SECONDS}s 内未关机，"
                        f"强制关机也失败：{exc}"
                    ),
                )
            if not _wait_shutdown(
                client, vm_id, ip_address, use_ping, _HARD_STOP_WAIT_SECONDS
            ):
                reason = (
                    f"IP {ip_address} 仍可 ping 通"
                    if use_ping
                    else "HCI 电源状态仍未变为关机"
                )
                raise HTTPException(
                    status_code=504,
                    detail=(
                        f"虚拟机 {vm_id} 在 "
                        f"{_STOP_WAIT_SECONDS + _HARD_STOP_WAIT_SECONDS}s 内未关机"
                        f"（{reason}），已中止删除，请到 HCI 控制台确认"
                    ),
                )
        _step(
            "虚拟机关机完成"
            + (f"（IP {ip_address} 已 ping 不通）" if use_ping else "")
        )

    _step(f"从 HCI 删除虚拟机 {vm_id}…")
    try:
        client.delete_vm_vapi(vm_id)
        _step("已发送删除指令")
    except Exception as exc:
        logger.exception("HCI 删除虚拟机失败（vm_id=%s）", vm_id)
        raise HTTPException(status_code=502, detail=f"删除虚拟机失败：{exc}")

    if _wait_vm_gone(client, vm_id, _DELETE_WAIT_SECONDS):
        _step("虚拟机已删除")
    else:
        _step(f"{_DELETE_WAIT_SECONDS}s 内未从 HCI 列表消失，请稍后到控制台确认")

    removed_jobs = _delete_env_row(env_id)
    _step(
        "已从 FastGPT 列表移除该环境"
        + (f"（并清理 {removed_jobs} 个升级定时任务）" if removed_jobs else "")
    )

    return {
        "vm_id": vm_id,
        "ip_reachable": _ping_once(ip_address) is True if ip_address else None,
        "message": "；".join(steps) + "。",
    }


@router.post("/fastgpt_envs/{env_id}/hci-power")
def fastgpt_env_hci_power(
    env_id: int,
    body: PowerRequest | None = None,
    user: dict = Depends(get_current_user),
):
    """关机/开机（后台任务）：按当前电源状态切换（默认），也可显式指定 start / stop。"""
    action = (body.action if body else "toggle")
    if (action or "").strip().lower() not in ("toggle", "start", "stop"):
        raise HTTPException(status_code=400, detail="action 仅支持 toggle / start / stop")
    info = _load_env(env_id)  # 环境不存在 / 未关联 HCI 时立刻 4xx，不建注定失败的任务
    verb = {"start": "开机", "stop": "关机"}.get((action or "").strip().lower(), "关机/开机")
    task_id = create_task(
        kind="env_power",
        title=f"{verb} · {info['env_ip'] or '未知 IP'}",
        target=info["env_ip"] or "",
        operator=user.get("name") or "",
    )

    def _worker(handle):
        result = _power_sync(env_id, action)
        handle.log("INFO", result.get("message") or "电源操作完成")
        handle.emit({"level": "RESULT",
                     "message": result.get("message") or "电源操作完成",
                     "data": result})

    start_callable_task(task_id, _worker)
    return {"task_id": task_id}


@router.post("/fastgpt_envs/{env_id}/hci-release")
def fastgpt_env_hci_release(
    env_id: int,
    user: dict = Depends(get_current_user),
):
    """释放环境（后台任务）：关机 → 等 IP 不可达 → 删除 HCI 虚拟机 → 删除环境记录。

    关机等待 + 强停兜底最长约 3 分钟，不再绑在请求上；立刻返回 task_id，
    进度看 /api/tasks/{id}/log（右下角任务面板也会显示）。
    """
    info = _load_env(env_id)  # 环境不存在 / 未关联 HCI 时立刻 4xx

    task_id = create_task(
        kind="env_release",
        title=f"释放环境 · {info['env_ip'] or '未知 IP'}",
        target=info["env_ip"] or "",
        operator=user.get("name") or "",
    )

    def _worker(handle):
        result = _release_sync(env_id, on_log=lambda level, msg: handle.log(level, msg))
        handle.log("INFO", result.get("message") or "环境已释放")

    start_callable_task(task_id, _worker)
    return {"task_id": task_id, "message": "释放任务已启动"}


# ---------------------------------------------------------------- 部署后授权（手动补签）


class ApplyLicenseRequest(BaseModel):
    # force=已授权也强制重签；expired_time/customer 留空=取平台设置默认（当天起 N 个月）
    force: bool = False
    remark: str = ""
    expired_time: str = ""
    customer: str = ""


def _load_env_basic(env_id: int) -> dict:
    """环境基础信息（授权只需要 IP + FastGPT 登录口令，不依赖 HCI）。"""
    db = SessionLocal()
    try:
        env = db.query(m.FastGPTEnv).get(env_id)
        if not env:
            raise HTTPException(status_code=404, detail="FastGPT 环境不存在")
        return {
            "id": env.id,
            "env_ip": (env.env_ip or "").strip(),
            "login_info": (env.login_info or "").strip() or "Admin@123",
        }
    finally:
        db.close()


@router.post("/fastgpt_envs/{env_id}/apply-license")
def fastgpt_env_apply_license(
    env_id: int,
    body: ApplyLicenseRequest | None = None,
    user: dict = Depends(get_current_user),
):
    """部署后授权（后台任务）：网关序号/设备信息 → 授权平台申请激活下载 → 导回 FastGPT。

    已授权的环境默认跳过（force 强制重签）；参数默认取平台设置的授权平台配置。
    """
    req = body or ApplyLicenseRequest()
    info = _load_env_basic(env_id)  # 环境不存在立刻 404，不建注定失败的任务
    ip = info["env_ip"] or "未知 IP"
    task_id = create_task(
        kind="env_license",
        title=f"申请授权 · {ip}",
        target=ip,
        operator=user.get("name") or "",
    )
    overrides = {"remark": req.remark, "expired_time": req.expired_time, "customer": req.customer}

    def _factory():
        from tools.fastgpt_license import run_apply_license

        return run_apply_license(ip, info["login_info"], overrides=overrides, force=req.force)

    start_generator_task(task_id, _factory)
    return {"task_id": task_id, "message": "授权任务已启动"}
