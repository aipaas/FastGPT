"""VMA 每日试用环境：清理旧机 → 部署（含 IP/安装）→ 配置模型。

1. 每次执行先按目标 IP 在 HCI 上反查虚拟机：命中就关机删除、没命中直接继续，
   保证当天导入 VMA 时不会撞 IP/撞名；部署、IP 配置、安装都复用
   ``bello_deploy_fastgpt``，不在这里重写。
2. 整条流水线是同步生成器（与 ``bello_deploy_fastgpt`` 同款），SSE 手动触发与
   定时任务共用同一段逻辑；事件同时写进 ``VmaTrialRun.log``，定时跑失败也能复盘。

本模块只做业务流程编排；部署、登录、模型推送都复用既有工具，避免第二份实现。
"""
from __future__ import annotations

import asyncio
import copy
import ipaddress
import json
import socket
import threading
import time
from datetime import datetime
from typing import Any, Dict, Generator, List, Optional

from tools.deploy_stages import Stage, StageContext, StageError, run_stages

# ---------------------------------------------------------------- 常量

VM_SSH_PORT = 22345
VM_SSH_USER = "root"

# 按 IP 释放旧机器时的等待策略（HCI 的开关机/删除都是异步的）
_POWERED_ON_STATES = {
    "POWERED_ON", "POWERING_ON", "STARTING", "REBOOTING", "MIGRATING", "RECOVERING",
}
_STOP_WAIT_SECONDS = 90        # ACPI 优雅关机（系统需要正常 shutdown）
_HARD_STOP_WAIT_SECONDS = 60   # 强制关机兜底
_DELETE_WAIT_SECONDS = 60      # 删除后等它从集群列表消失
_POWER_POLL_SECONDS = 5

# 同一时刻只允许一条流水线：定时与手动撞车时，后来者直接报「正在执行」，
# 避免两个部署抢同一个目标 IP / 宿主机资源。
_run_lock = threading.Lock()


def is_running() -> bool:
    return _run_lock.locked()


# ---------------------------------------------------------------- 模型配置（异步）

async def _configure_models_async(ip: str, password: str, model_types: List[str]) -> Dict[str, Any]:
    """把所有 probe_status=online 的指定类型模型推到新环境（与批量配置端点同口径）。"""
    from app import models as m
    from app.database import SessionLocal
    from app.routers.model_config import _config_model, _config_p2t, _get_fastgpt_token

    token, err = await _get_fastgpt_token(ip, password)
    if err:
        return {"ok": False, "error": err, "total": 0, "configured": 0, "errors": []}

    db = SessionLocal()
    try:
        rows = db.query(m.Model).filter(
            m.Model.model_type.in_(model_types),
            m.Model.probe_status == "online",
        ).all()
        configured = 0
        errors: List[str] = []
        for row in rows:
            mtype = (row.model_type or "").strip()
            if mtype == "p2t":
                err_text = await _config_p2t(ip, token, row)
            else:
                err_text, _channel_id = await _config_model(ip, token, row, mtype)
            if err_text:
                errors.append(f"{row.model_name}({mtype}): {err_text}")
            else:
                configured += 1
        return {
            "ok": not errors,
            "total": len(rows),
            "configured": configured,
            "errors": errors,
        }
    finally:
        db.close()


# ---------------------------------------------------------------- 配置/记录读写

def get_or_create_config() -> Dict[str, Any]:
    """读取第一条任务（不存在则建默认行），保持旧调用方兼容。"""
    from app import models as m
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        row = db.query(m.VmaTrialConfig).order_by(m.VmaTrialConfig.id.asc()).first()
        if not row:
            row = m.VmaTrialConfig(name="默认周期任务", created_at=_now(), updated_at=_now())
            db.add(row)
            db.commit()
            db.refresh(row)
        return _config_to_dict(row)
    finally:
        db.close()


def list_configs() -> List[Dict[str, Any]]:
    """所有周期任务（按创建顺序），供列表页与启动时重建 job 使用。"""
    from app import models as m
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        rows = db.query(m.VmaTrialConfig).order_by(m.VmaTrialConfig.id.asc()).all()
        return [_config_to_dict(row) for row in rows]
    finally:
        db.close()


def get_config(config_id: int) -> Optional[Dict[str, Any]]:
    from app import models as m
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        row = db.get(m.VmaTrialConfig, int(config_id))
        return _config_to_dict(row) if row else None
    finally:
        db.close()


def _config_to_dict(row) -> Dict[str, Any]:
    return {
        "id": row.id,
        # 老库迁移过来的单行配置没有名称，用 id 兜底避免列表出现空行
        "name": (row.name or "").strip() or f"周期任务 {row.id}",
        "creator": (row.creator or "").strip(),
        "enabled": int(row.enabled or 0),
        "schedule_mode": row.schedule_mode or "daily",
        "cron_hour": int(row.cron_hour or 0),
        "cron_minute": int(row.cron_minute or 0),
        "interval_minutes": int(row.interval_minutes or 0),
        "channel": row.channel or "release",
        "hci_id": row.hci_id,
        "target_ip": (row.target_ip or "").strip(),
        "delete_old_vm": int(row.delete_old_vm if row.delete_old_vm is not None else 1),
        "cpu": int(row.cpu or 12),
        "memory": int(row.memory or 24),
        "ssh_password": row.ssh_password or "adminsangfornetwork",
        "maintainer": row.maintainer or "",
        "model_types": row.model_types or "LLM,embedding,rerank,p2t",
        # 部署完成确认成功后自动申请导入产品授权（缺省=开；老行迁移补列也带默认 1）
        "auto_license": 1 if row.auto_license is None else int(row.auto_license),
        "last_run_id": row.last_run_id,
        "last_run_time": row.last_run_time or "",
        "last_run_status": row.last_run_status or "never",
        "last_error": row.last_error or "",
        "last_vm_id": row.last_vm_id or "",
        "last_env_ip": row.last_env_ip or "",
        "last_progress": row.last_progress or "",
    }


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


_progress_lock = threading.Lock()
_progress_memo: Dict[int, tuple[str, float]] = {}
_log_flushers: Dict[int, "_RunLogFlusher"] = {}


class _RunLogFlusher:
    """把运行日志增量写进 ``vma_trial_runs.log``。

    以前日志只在 ``finish_run`` 时整段落库：进程被重启杀掉时日志就是空的，
    点「查看」什么也看不到，也不知道跑到哪一步断的。现在按时间（默认 5s）
    把缓冲区刷一次（只留尾部 200KB），中断的执行记录也能看到已完成的部分。
    """

    def __init__(self, run_id: int, log_lines: List[str], interval: float = 5.0):
        self.run_id = run_id
        self.log_lines = log_lines
        self.interval = interval
        self._last_at = 0.0
        self._last_len = -1

    def maybe_flush(self, force: bool = False) -> None:
        if not force and len(self.log_lines) == self._last_len:
            return
        if not force and time.time() - self._last_at < self.interval:
            return
        self.flush()

    def flush(self) -> None:
        from app import models as m
        from app.database import SessionLocal

        self._last_at = time.time()
        self._last_len = len(self.log_lines)
        text = "\n".join(self.log_lines)[-200_000:]
        db = SessionLocal()
        try:
            run = db.get(m.VmaTrialRun, self.run_id)
            if run and run.status == "running":
                run.log = text
                db.commit()
        except Exception:  # noqa: BLE001 - 写日志失败不能影响部署本身
            db.rollback()
        finally:
            db.close()


def _set_progress(run_id: Any, message: str) -> None:
    """把流水线的最新一步写进运行记录与任务行，列表页据此展示「实时进度」。"""
    try:
        rid = int(run_id)
    except (TypeError, ValueError):
        return
    flusher = _log_flushers.get(rid)
    if flusher:
        flusher.maybe_flush()
    text = str(message or "").strip()[:200]
    if not text:
        return
    now = time.time()
    with _progress_lock:
        last_text, last_at = _progress_memo.get(rid, ("", 0.0))
        if text == last_text or now - last_at < 1.0:
            return
        _progress_memo[rid] = (text, now)

    from app import models as m
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        run = db.get(m.VmaTrialRun, rid)
        if not run or run.status != "running":
            return
        run.progress = text
        if run.config_id:
            cfg_row = db.get(m.VmaTrialConfig, int(run.config_id))
            if cfg_row:
                cfg_row.last_progress = text
        db.commit()
    except Exception:  # noqa: BLE001 - 进度写失败不能影响部署本身
        db.rollback()
    finally:
        db.close()


def persist_run_checkpoint(run_id: Any, checkpoint: Dict[str, Any]) -> None:
    """把断点写进执行记录（每个阶段完成即落库，进程被杀也能从断点续跑）。"""
    try:
        rid = int(run_id)
    except (TypeError, ValueError):
        return
    from app import models as m
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        run = db.get(m.VmaTrialRun, rid)
        if run and run.status == "running":
            run.checkpoint = json.dumps(checkpoint, ensure_ascii=False)
            db.commit()
    except Exception:  # noqa: BLE001 - 断点写失败不能影响部署本身
        db.rollback()
    finally:
        db.close()


def create_run(trigger: str, cfg: Dict[str, Any],
               parent_run_id: Optional[int] = None,
               checkpoint: Optional[Dict[str, Any]] = None) -> int:
    """建执行记录。``parent_run_id`` + ``checkpoint`` 供「重试续跑」：
    新 run 继承上次断点（阶段状态 + 产物），从失败阶段继续。"""
    from app import models as m
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        run = m.VmaTrialRun(
            trigger=trigger,
            status="running",
            started_at=_now(),
            config_id=cfg.get("id"),
            config_name=cfg.get("name") or "",
            channel=cfg.get("channel") or "",
            target_ip=cfg.get("target_ip") or "",
            progress="准备开始...",
            parent_run_id=parent_run_id,
            checkpoint=json.dumps(checkpoint or {}, ensure_ascii=False),
        )
        db.add(run)
        db.commit()
        db.refresh(run)
        run_id = run.id
        # 任务行同步标记 running，页面不刷 runs 也能看到「正在部署」
        cfg_row = db.get(m.VmaTrialConfig, int(cfg["id"])) if cfg.get("id") else None
        if cfg_row:
            cfg_row.last_run_id = run_id
            cfg_row.last_run_status = "running"
            cfg_row.last_run_time = run.started_at
            cfg_row.last_error = ""
            cfg_row.last_progress = "准备开始..."
            db.commit()
        return run_id
    finally:
        db.close()


# ---------------------------------------------------------------- 启动自愈

def finalize_interrupted_runs() -> int:
    """启动时把上次进程退出时仍在跑的周期部署标为 interrupted。

    流水线是进程内同步生成器，进程一退线程就没了：不在这里收敛的话，列表上会一直
    挂着「运行中」，进度永远停在最后一条（如「等待VM启动... (1/20)」），日志因为
    只在结束时才落库而是一片空白 —— 2026-11-25 03:00 的定时任务就是这样被发版重启
    掐断的，用户只能看到一个永远不动的「运行中」。
    """
    from app import models as m
    from app.database import SessionLocal

    db = SessionLocal()
    ids: List[int] = []
    try:
        runs = db.query(m.VmaTrialRun).filter(m.VmaTrialRun.status == "running").all()
        for run in runs:
            ids.append(int(run.id))
            run.status = "interrupted"
            run.finished_at = _now()
            run.error = run.error or "backend restarted while run was in progress"
            run.progress = ""
            note = (f"[{_now()}] ERROR 服务重启，部署已中断"
                    f"（进程退出时流水线尚未完成；如需继续请重新执行）")
            run.log = ((run.log or "") + note + "\n")[-200_000:]
        if ids:
            configs = (
                db.query(m.VmaTrialConfig)
                .filter(m.VmaTrialConfig.last_run_status == "running")
                .all()
            )
            for cfg in configs:
                cfg.last_run_status = "interrupted"
                cfg.last_error = cfg.last_error or "backend restarted while run was in progress"
                cfg.last_progress = ""
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
    with _progress_lock:
        _progress_memo.clear()
        _log_flushers.clear()
    return len(ids)


def finish_run(run_id: int, state: Dict[str, Any], log_lines: List[str]) -> None:
    from app import models as m
    from app.database import SessionLocal

    success = bool(state.get("success"))
    error = "" if success else (state.get("error") or "未知错误")
    with _progress_lock:
        _progress_memo.pop(int(run_id), None)
    db = SessionLocal()
    try:
        run = db.get(m.VmaTrialRun, run_id)
        config_id = None
        if run:
            run.status = "success" if success else "failed"
            run.finished_at = _now()
            run.package_build_id = str(state.get("package_build_id") or "")
            run.package_build_time = str(state.get("package_build_time") or "")
            run.vma_name = str(state.get("vma_name") or "")
            run.vma_url = str(state.get("vma_url") or "")
            run.target_ip = str(state.get("target_ip") or run.target_ip or "")
            run.vm_id = str(state.get("vm_id") or "")
            run.env_id = state.get("env_id")
            run.models_total = int(state.get("models_total") or 0)
            run.models_configured = int(state.get("models_configured") or 0)
            run.error = error
            run.progress = ""
            run.log = "\n".join(log_lines)[-200_000:]
            config_id = run.config_id
        cfg_row = db.get(m.VmaTrialConfig, int(config_id)) if config_id else None
        if cfg_row:
            cfg_row.last_run_id = run_id
            cfg_row.last_run_status = "success" if success else "failed"
            cfg_row.last_error = error
            cfg_row.last_run_time = _now()
            cfg_row.last_progress = ""
            if state.get("vm_id"):
                cfg_row.last_vm_id = str(state["vm_id"])
            if state.get("target_ip"):
                cfg_row.last_env_ip = str(state["target_ip"])
            # 上一次部署留下的 VM 只在「下次部署前」删除，这里保留记录供删除使用
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


# ---------------------------------------------------------------- 流水线

def _load_hci(hci_id: Any) -> Dict[str, Any]:
    from app import models as m
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        hci = db.query(m.HCI).get(int(hci_id))
        if not hci:
            raise RuntimeError(f"HCI 记录不存在（id={hci_id}）")
        return {
            "hci_ip": hci.link,
            "backend_port": getattr(hci, "backend_port", "") or "",
            "hci_username": hci.hci_username or "",
            "hci_password": hci.hci_key or "",
            "backend_username": getattr(hci, "backend_username", "") or "root",
            "backend_password": getattr(hci, "backend_password", "") or "adminsangfornetwork",
            "gateway": hci.gateway or None,
            "netmask": hci.netmask or "255.255.255.0",
            "architecture": hci.architecture or "",
        }
    finally:
        db.close()


def _hci_client(hci: Dict[str, Any]):
    """按资源管理里的 HCI 记录建客户端（与部署流程同一套凭证）。"""
    from tools.create_vm import HCIClient

    return HCIClient(
        hci["hci_ip"],
        hci["hci_username"],
        hci["hci_password"],
        ssh_port=int(hci["backend_port"] or 22),
        ssh_username=hci["backend_username"],
        ssh_password=hci["backend_password"],
    )


def _vm_powered_off(client, vm_id: str, timeout: int) -> bool:
    """轮询等虚拟机电源关闭；状态查不到时以「从集群列表消失」也算关闭。"""
    deadline = time.time() + max(0, timeout)
    while True:
        state = client.get_vm_power_state(vm_id)
        if state and state not in _POWERED_ON_STATES:
            return True
        if not state and not client.vm_exists(vm_id):
            return True
        if time.time() >= deadline:
            return False
        time.sleep(_POWER_POLL_SECONDS)


def _wait_vm_gone(client, vm_id: str, timeout: int) -> bool:
    """删除是异步的，等它从集群列表里消失，否则紧接着导入 VMA 仍会撞名/撞 IP。"""
    deadline = time.time() + max(0, timeout)
    while time.time() < deadline:
        if not client.vm_exists(vm_id):
            return True
        time.sleep(_POWER_POLL_SECONDS)
    return not client.vm_exists(vm_id)


def _stop_vm(client, vm_id: str) -> tuple[bool, str]:
    """优雅关机（ACPI）→ 强制关机兜底；返回 (是否已关机, 错误)。"""
    client.stop_vm_vapi(vm_id)
    if not _vm_powered_off(client, vm_id, _STOP_WAIT_SECONDS):
        client.stop_vm(vm_id)  # 老接口的 stop 语义即强制关机
        if not _vm_powered_off(client, vm_id, _HARD_STOP_WAIT_SECONDS):
            return False, f"虚拟机 vmid={vm_id} 关机超时"
    return True, ""


def _release_vm_by_id(hci: Dict[str, Any], vm_id: str, info: Dict[str, Any],
                      delete_old: bool = True) -> Generator[dict, None, tuple[bool, str]]:
    """按上次运行记录的 vmid 处理残留虚拟机。

    部署中途失败（例如 IP 校验不过）时，VM 可能已经导入、却没配上 IP，
    这时按 IP 反查不到，只能靠 ``vma_trial_configs.last_vm_id`` 找到它。
    ``delete_old`` 由任务参数决定：True 关机后删除，False 只关机保留。
    """
    client = _hci_client(hci)
    vm_id = str(vm_id)
    try:
        if not client.vm_exists(vm_id):
            yield {"level": "INFO", "message": f"  上次运行留下的虚拟机 vmid={vm_id} 已不存在，跳过"}
            return True, ""
        current = client.get_vm_power_state(vm_id)
        running = current in _POWERED_ON_STATES
        yield {"level": "INFO",
               "message": f"  发现上次运行残留的虚拟机 vmid={vm_id}"
                          f"（{current or '电源状态未知'}），{'关机后删除' if delete_old else '关机保留'}..."}
        if running:
            ok, err = _stop_vm(client, vm_id)
            if not ok:
                yield {"level": "WARN", "message": "  优雅关机超时，尝试强制关机..."}
                return False, err
            yield {"level": "INFO", "message": "  已关机"}
        if not delete_old:
            info["stopped"] = True
            yield {"level": "INFO",
                   "message": f"  任务配置为仅关机不删除，保留虚拟机 vmid={vm_id}"}
            return True, ""
        client.delete_vm_vapi(vm_id)
    except Exception as exc:  # noqa: BLE001
        return False, f"释放虚拟机 vmid={vm_id} 失败: {type(exc).__name__}: {exc}"

    if not _wait_vm_gone(client, vm_id, _DELETE_WAIT_SECONDS):
        return False, f"虚拟机 vmid={vm_id} 已提交删除，但 {_DELETE_WAIT_SECONDS}s 内仍未从集群列表消失"

    info["removed"] = True
    yield {"level": "INFO", "message": f"  已删除虚拟机 vmid={vm_id}"}
    return True, ""


def _describe_candidates(candidates: List[Dict[str, Any]]) -> str:
    return "、".join(
        "{}(vmid={}, {})".format(
            c.get("name") or "(未命名)", c.get("vmid"),
            "运行中" if c.get("running") else "已关机",
        )
        for c in candidates[:8]
    )


class _LockedClient:
    """把 HCIClient 的方法调用串行化。

    ``requests.Session`` 不保证线程安全，但关机/删除的绝大部分时间花在
    「等状态变化」的 sleep 上；把 HTTP 调用串起来、让等待并行，既安全又快。
    """

    def __init__(self, client, lock: threading.Lock):
        self._client = client
        self._lock = lock

    def __getattr__(self, name):
        attr = getattr(self._client, name)
        if not callable(attr):
            return attr

        def _call(*args, **kwargs):
            with self._lock:
                return attr(*args, **kwargs)

        return _call


def _run_parallel(func, items: List[Any], max_workers: int = 8):
    """按完成顺序逐个返回 ``func(item)`` 的结果（失败的项由 func 自己兜成数据）。"""
    from concurrent.futures import ThreadPoolExecutor, as_completed

    if not items:
        return
    with ThreadPoolExecutor(max_workers=min(max_workers, len(items))) as pool:
        futures = [pool.submit(func, item) for item in items]
        for future in as_completed(futures):
            yield future.result()


def _release_ambiguous(client, ip: str, candidates: List[Dict[str, Any]],
                       info: Dict[str, Any],
                       delete_old: bool = True) -> Generator[dict, None, tuple[bool, str]]:
    """同一 IP 匹配到多台虚拟机：并行关机，是否删除由任务参数决定。

    历史克隆机都保留着同一个 IP，HCI 上常见一串同名前缀的虚拟机，其中可能还有
    正在运行的那台。这里不再让人去控制台确认：所有机器**并行**关机（每台各自轮询
    电源状态），``delete_old`` 为真时再并行删除，为假时只关机保留，之后继续部署。
    多台串行时最坏要 5×150s，并行后总耗时约等于最慢的那台。
    """
    if not candidates:
        return True, ""

    yield {"level": "INFO",
           "message": f"  IP {ip} 匹配到 {len(candidates)} 台虚拟机（{_describe_candidates(candidates)}），"
                      f"并行处理：先关机，{'再删除' if delete_old else '但保留不删除'}"}

    targets = [
        (str(c.get("vmid") or "").strip(), bool(c.get("running")))
        for c in candidates
        if str(c.get("vmid") or "").strip()
    ]
    locked = _LockedClient(client, threading.Lock())

    def _shutdown(item):
        vm_id, flagged_running = item
        try:
            if not locked.vm_exists(vm_id):
                return vm_id, "gone", ""
            current = locked.get_vm_power_state(vm_id)
            if current in _POWERED_ON_STATES or (not current and flagged_running):
                ok, err = _stop_vm(locked, vm_id)
                if not ok:
                    return vm_id, "failed", err
                return vm_id, "stopped", ""
            return vm_id, "already_off", ""
        except Exception as exc:  # noqa: BLE001
            return vm_id, "failed", f"释放虚拟机 vmid={vm_id} 失败: {type(exc).__name__}: {exc}"

    existing: List[str] = []
    errors: List[str] = []
    for vm_id, outcome, err in _run_parallel(_shutdown, targets):
        if outcome == "gone":
            yield {"level": "INFO", "message": f"  虚拟机 vmid={vm_id} 已不存在，跳过"}
            continue
        if outcome == "failed":
            errors.append(err)
            yield {"level": "ERROR", "message": f"  {err}"}
            continue
        existing.append(vm_id)
        if outcome == "stopped":
            yield {"level": "INFO", "message": f"  已关机 vmid={vm_id}"}
        else:
            yield {"level": "INFO", "message": f"  虚拟机 vmid={vm_id} 已是关机状态"}

    if errors:
        return False, errors[0]

    if not delete_old:
        info["stopped"] = bool(existing)
        yield {"level": "INFO",
               "message": f"  任务配置为仅关机不删除，保留 {len(existing)} 台虚拟机，继续部署"}
        return True, ""

    def _delete(vm_id):
        try:
            if not locked.vm_exists(vm_id):
                return vm_id, "gone", ""
            locked.delete_vm_vapi(vm_id)
            if not _wait_vm_gone(locked, vm_id, _DELETE_WAIT_SECONDS):
                return vm_id, "failed", (
                    f"虚拟机 vmid={vm_id} 已提交删除，但 {_DELETE_WAIT_SECONDS}s 内仍未从集群列表消失"
                )
            return vm_id, "deleted", ""
        except Exception as exc:  # noqa: BLE001
            return vm_id, "failed", f"释放虚拟机 vmid={vm_id} 失败: {type(exc).__name__}: {exc}"

    deleted: List[str] = []
    for vm_id, outcome, err in _run_parallel(_delete, existing):
        if outcome == "failed":
            errors.append(err)
            yield {"level": "ERROR", "message": f"  {err}"}
        elif outcome == "deleted":
            deleted.append(vm_id)
            yield {"level": "INFO", "message": f"  已删除虚拟机 vmid={vm_id}"}

    if errors:
        return False, errors[0]

    if deleted:
        info["removed"] = True
        info["vm_id"] = deleted[0]
        yield {"level": "INFO",
               "message": f"  已清理 {len(deleted)} 台残留虚拟机，等待 IP {ip} 释放..."}
    else:
        yield {"level": "INFO", "message": f"  IP {ip} 上没有可清理的虚拟机，继续部署"}
    return True, ""


def _release_vm_by_ip(hci: Dict[str, Any], ip: str, group_name: str,
                      info: Dict[str, Any],
                      delete_old: bool = True) -> Generator[dict, None, tuple[bool, str]]:
    """按 IP 在 HCI 上找虚拟机：统一关机，是否删除由任务参数决定。

    周期任务固定复用同一个 IP，不先处理旧机器，Bello 导入会因 IP 冲突失败。
    ``find_vm_by_ip`` 匹配到多台时抛 ``HCIAmbiguousVMError``，交给
    ``_release_ambiguous`` 批量关机/删除。

    ``info`` 回填 ``{"removed": bool, "stopped": bool, "vm_id": str}``，调用方据此
    决定是否等待 IP 释放（删过/关过机器才等，没命中立即判定占用）。
    返回 (是否可继续, 错误)。错误非空即中止这次部署。
    """
    from tools.create_vm import HCIAmbiguousVMError

    info["removed"] = False
    info["stopped"] = False
    info["vm_id"] = ""
    client = _hci_client(hci)

    try:
        vm_id = client.find_vm_by_ip(ip, group_name=group_name)
    except HCIAmbiguousVMError as exc:
        return (yield from _release_ambiguous(
            client, ip, list(exc.candidates or []), info, delete_old,
        ))
    except Exception as exc:  # noqa: BLE001 - 查询失败不能当成「没有机器」继续部署
        return False, f"按 IP 查询 HCI 虚拟机失败: {type(exc).__name__}: {exc}"

    if not vm_id:
        yield {"level": "INFO", "message": f"  HCI 上未发现 IP {ip} 的虚拟机，继续部署"}
        return True, ""

    vm_id = str(vm_id)
    info["vm_id"] = vm_id
    try:
        current = client.get_vm_power_state(vm_id)
        # 状态查不到时用端口可达性兜底判断是否还开着
        running = current in _POWERED_ON_STATES or (not current and _ip_reachable(ip))
        yield {"level": "INFO",
               "message": f"  发现虚拟机 vmid={vm_id}（{current or '电源状态未知'}），"
                          f"{'关机后删除' if delete_old else '关机保留'}..."}

        if running:
            yield {"level": "INFO", "message": "  优雅关机（ACPI），等待关机完成..."}
            ok, err = _stop_vm(client, vm_id)
            if not ok:
                yield {"level": "WARN", "message": "  优雅关机超时，尝试强制关机..."}
                return False, err
            yield {"level": "INFO", "message": "  已关机"}

        if not delete_old:
            info["stopped"] = info["stopped"] or running
            yield {"level": "INFO",
                   "message": f"  任务配置为仅关机不删除，保留虚拟机 vmid={vm_id}，继续部署"}
            return True, ""

        client.delete_vm_vapi(vm_id)
    except Exception as exc:  # noqa: BLE001 - 释放失败要中止：接着部署必然 IP 冲突
        return False, f"释放虚拟机 vmid={vm_id} 失败: {type(exc).__name__}: {exc}"

    if not _wait_vm_gone(client, vm_id, _DELETE_WAIT_SECONDS):
        return False, f"虚拟机 vmid={vm_id} 已提交删除，但 {_DELETE_WAIT_SECONDS}s 内仍未从集群列表消失"

    info["removed"] = True
    yield {"level": "INFO", "message": f"  已删除虚拟机 vmid={vm_id}，等待 IP {ip} 释放..."}
    return True, ""


def _ip_reachable(ip: str, ports: tuple[int, ...] = (19443, 22345, 22), timeout: float = 2.0) -> bool:
    for port in ports:
        try:
            with socket.create_connection((ip, port), timeout=timeout):
                return True
        except OSError:
            continue
    return False


def _wait_ip_free(ip: str, timeout: int = 0, interval: int = 10) -> bool:
    """等待目标 IP 从「可达」变为「不可达」。

    Bello 删除 VM 是异步的，刚删完的几十秒内端口仍可能握手成功；每日任务用同一个 IP，
    不等待就会把「还在关机」误判成「IP 被占用」。
    """
    waited = 0
    while True:
        if not _ip_reachable(ip):
            return True
        if waited >= timeout:
            return False
        time.sleep(interval)
        waited += interval


def _is_fastgpt_password_error(err: str) -> bool:
    """只有「账号或密码被拒」才值得换下一个候选口令；网络/协议错误不换，免得掩盖真实故障。"""
    return "账号或密码" in (err or "")


async def detect_login_password(ip: str) -> tuple[str, str]:
    """探测这个新环境的 FastGPT root 口令，返回 (可用口令, 错误)。

    VMA 镜像出来的环境 root 口令并不固定：老版本是 Admin@123，新版本出来是 123456
    （与 ``tools/kb_migrate/env_api.py`` 里 2026-11-02 定的兼容链同口径）。
    口令错了不会只影响登记——模型配置、环境探测都要用它登录，所以这里先试出来。
    """
    from app.routers.model_config import _get_fastgpt_token
    from tools.kb_migrate.env_api import DEFAULT_LOGIN_PASSWORDS

    last = ""
    for pwd in DEFAULT_LOGIN_PASSWORDS:
        token, err = await _get_fastgpt_token(ip, pwd)
        if token:
            return pwd, ""
        last = err or f"口令 {pwd} 登录失败"
        if not _is_fastgpt_password_error(last):
            break
    return "", last


def _register_env(cfg: Dict[str, Any], hci: Dict[str, Any], maintainer: str,
                  login_password: str = "Admin@123") -> tuple[int, str]:
    """把部署出的虚拟机登记进 FastGPT 资源管理（与 deploy.py 同口径）。"""
    from sqlalchemy import func

    from app import models as m
    from app.database import SessionLocal

    ip = cfg["target_ip"]
    db = SessionLocal()
    try:
        row = db.query(m.FastGPTEnv).filter(func.trim(m.FastGPTEnv.env_ip) == ip).first()
        if row:
            row.hci_id = cfg.get("hci_id")
            row.login_info = login_password
            row.ssh_password = cfg.get("ssh_password") or "adminsangfornetwork"
            row.env_version = ""
            row.ssh_port = str(VM_SSH_PORT)
            row.sys_architecture = hci.get("architecture") or ""
            row.memory = cfg.get("memory")
            row.maintainer = maintainer
            action = "更新已有"
        else:
            row = m.FastGPTEnv(
                env_ip=ip,
                hci_id=cfg.get("hci_id"),
                login_info=login_password,
                ssh_password=cfg.get("ssh_password") or "adminsangfornetwork",
                ssh_port=str(VM_SSH_PORT),
                env_version="",
                sys_architecture=hci.get("architecture") or "",
                memory=cfg.get("memory"),
                maintainer=maintainer,
                remark="",
            )
            db.add(row)
            action = "新增"
        db.commit()
        db.refresh(row)
        return row.id, action
    finally:
        db.close()


def _probe_env(env_id: int, cfg: Dict[str, Any], login_password: str = "Admin@123") -> str:
    """部署完刷新一次资源状态（模型/知识库/应用计数）；失败不影响主流程。"""
    try:
        from app import models as m
        from app.database import SessionLocal
        from app.probe_service import get_probe_service

        info = get_probe_service()._probe_fastgpt_env_once(
            cfg["target_ip"], login_password, "", str(VM_SSH_PORT),
            VM_SSH_USER, cfg.get("ssh_password") or "",
        )
        db = SessionLocal()
        try:
            env = db.get(m.FastGPTEnv, env_id)
            if env:
                env.probe_status = info.get("status") or env.probe_status
                env.probed_at = _now()
                if info.get("status") == "online":
                    env.model_count = info.get("model_count")
                    env.dataset_count = info.get("dataset_count")
                    env.app_count = info.get("app_count")
                    env.index_count = info.get("index_count")
                    env.pod_version = info.get("pod_version") or env.pod_version or ""
                    if info.get("pod_images"):
                        env.pod_images = json.dumps(info["pod_images"], ensure_ascii=False)
                db.commit()
        finally:
            db.close()
        return info.get("status") or ""
    except Exception as exc:  # noqa: BLE001
        return f"探测失败: {exc}"


def _stream_with_result(gen, emit):
    """把子生成器的事件转成 emit(...) 输出，并取出子生成器的 ``return`` 值。"""
    while True:
        try:
            event = next(gen)
        except StopIteration as stop:
            return stop.value
        yield emit(event.get("level", "INFO"), event.get("message", ""))


def run_trial(cfg: Dict[str, Any], state: Dict[str, Any],
              log_lines: Optional[List[str]] = None,
              checkpoint: Optional[Dict[str, Any]] = None,
              from_stage: Optional[str] = None,
              persist: Optional[Any] = None) -> Generator[dict, None, None]:
    """执行一次试用环境部署。事件本身即 SSE 帧；state 用于回写运行记录。

    ``state`` 会被就地更新：success / error / vm_id / env_id /
    models_total / models_configured / package_* / vma_* 等。

    断点续跑（2026-12）：``checkpoint`` 是上次执行留下的断点（阶段状态 + 产物），
    ``from_stage`` 指定从哪个阶段继续（缺省 = 第一个未完成阶段）。流水线拆在
    ``tools.deploy_stages`` 的阶段机上，任一阶段失败都能「从该阶段重试」，
    不必整套重导 VMA；``persist`` 缺省按 run_id 把断点写进执行记录。
    """
    if log_lines is None:
        log_lines = []

    def emit(level: str, message: str) -> dict:
        event = {"level": level, "message": message}
        log_lines.append(f"[{_now()}] {level} {message}")
        # 列表页的「实时进度」：定时任务没有 SSE，只能靠这里落库
        _set_progress(state.get("run_id"), message)
        return event

    state["success"] = False
    state["error"] = ""

    if not _run_lock.acquire(blocking=False):
        yield emit("ERROR", "已有 VMA 试用部署任务在执行，请等待结束")
        yield {"level": "END", "message": "未执行", "code": 1}
        return

    # 运行期间每 5 秒把日志刷进库：进程被杀（发版重启）时也能看到断在哪一步
    flusher: Optional[_RunLogFlusher] = None
    if state.get("run_id"):
        try:
            flusher = _RunLogFlusher(int(state["run_id"]), log_lines)
            _log_flushers[flusher.run_id] = flusher
        except (TypeError, ValueError):
            flusher = None

    if persist is None and state.get("run_id"):
        run_id_for_cp = state["run_id"]
        persist = lambda cp: persist_run_checkpoint(run_id_for_cp, cp)  # noqa: E731

    try:
        gen = _run_locked(cfg, state, emit, log_lines,
                          checkpoint=checkpoint, from_stage=from_stage, persist=persist)
        ok = False
        while True:
            try:
                event = next(gen)
            except StopIteration as stop:
                ok = bool(stop.value)
                break
            # 内部事件（_CLEANUP_INFO 等）只用于更新 state，不进日志 / SSE
            if str(event.get("level") or "").startswith("_"):
                continue
            yield event
        state["success"] = ok
    except Exception as exc:  # noqa: BLE001 - 流水线任何异常都要落成可读日志
        state["error"] = f"{type(exc).__name__}: {exc}"
        yield emit("ERROR", f"流水线异常: {state['error']}")
    finally:
        if flusher:
            flusher.flush()
            _log_flushers.pop(flusher.run_id, None)
        _run_lock.release()

    if state.get("success"):
        yield emit("INFO", "")
        yield emit("INFO", "=" * 40)
        yield emit("DONE", "试用环境已就绪")
        yield {"level": "END", "message": "全部完成", "code": 0}
    else:
        message = state.get("error") or "部署失败"
        yield {"level": "END", "message": message, "code": 1}


def _license_step(cfg: Dict[str, Any], login_password: str) -> Generator[dict, None, None]:
    """部署后授权步骤：转发 run_apply_license 的事件，失败转 WARN 不打断流水线。

    独立成函数是为了可测（run_trial 全链要 HCI/VMA 太重）；调用方负责 emit。
    """
    try:
        from tools.fastgpt_license import run_apply_license

        for lic_event in run_apply_license(cfg["target_ip"], login_password):
            level = str(lic_event.get("level") or "INFO")
            if level == "RESULT":
                data = lic_event.get("data") or {}
                suffix = f"（licno={data['licno']}）" if data.get("licno") else ""
                yield {"level": "INFO",
                       "message": f"  {data.get('message') or lic_event.get('message', '')}{suffix}"}
            else:
                yield {"level": level if level in ("INFO", "WARN", "ERROR") else "INFO",
                       "message": f"  {lic_event.get('message', '')}"}
    except Exception as e:  # noqa: BLE001 - 授权失败不翻部署结果
        yield {"level": "WARN",
               "message": f"  部署后授权失败（不影响部署结果，可稍后手动补）：{e}"}


# ---------------------------------------------------------------- 流水线阶段
#
# 整条流水线拆成 tools.deploy_stages 的阶段机：每个阶段完成后产物写进断点，
# 失败后「从该阶段重试」即从断点续跑（不重导 VMA）。下面的阶段函数保持
# 既有日志文案与调用口径（_register_env / _license_step / _configure_models_async /
# _probe_env），monkeypatch 测试沿用同一组模块级名字。

def _model_types(cfg: Dict[str, Any]) -> List[str]:
    types = [t.strip() for t in (cfg.get("model_types") or "").split(",") if t.strip()]
    return [t for t in types if t in ("LLM", "embedding", "rerank", "p2t")]


def _skip_cleanup(ctx: StageContext):
    if ctx.runtime.get("resume_vm"):
        return True, f"续跑模式：保留断点中的虚拟机 vmid={ctx.data.get('vm_id')}，不清理"
    last_vm = str(ctx.data.get("last_vm_id") or "").strip()
    return (not last_vm), "无上次运行残留的虚拟机"


def _skip_release(ctx: StageContext):
    if ctx.runtime.get("resume_vm"):
        return True, "续跑模式：目标 IP 由断点中的虚拟机持有，不释放"
    return False, ""


def _stage_cleanup_last(ctx: StageContext) -> Generator[dict, None, Dict[str, Any]]:
    """按上次运行记录的 vmid 清理残留虚拟机（关机后删除/保留由任务参数决定）。"""
    last_vm = str(ctx.data.get("last_vm_id") or "").strip()
    delete_old = bool(ctx.data.get("delete_old"))
    yield ctx.emit("INFO", f"  清理 vmid={last_vm}"
                           f"（{'关机后删除' if delete_old else '关机保留'}）...")
    info: Dict[str, Any] = {}
    ok, err = yield from _stream_with_result(
        _release_vm_by_id(ctx.runtime["hci"], last_vm, info, delete_old), ctx.emit,
    )
    if not ok:
        raise StageError(err)
    # 给「按 IP 释放」的等待窗口用：删过/关过机器才等 IP 释放
    return {"cleanup_released": bool(info.get("removed") or info.get("stopped"))}


def _stage_release_ip(ctx: StageContext) -> Generator[dict, None, Dict[str, Any]]:
    """按 IP 在 HCI 上找旧虚拟机并释放（周期任务固定复用同一 IP，不先处理必撞 IP）。"""
    ip = ctx.data["target_ip"]
    delete_old = bool(ctx.data.get("delete_old"))
    yield ctx.emit("INFO", f"  在 HCI 上按 IP {ip} 检测已有虚拟机"
                           f"（处理方式：{'关机后删除' if delete_old else '仅关机保留'}）...")
    info: Dict[str, Any] = {}
    ok, err = yield from _stream_with_result(
        _release_vm_by_ip(ctx.runtime["hci"], ip, ctx.runtime["maintainer"], info, delete_old),
        ctx.emit,
    )
    if not ok:
        raise StageError(err)

    # 关机/删除都是异步的：确实处理过才等 IP 释放（删最多 2 分钟、只关机 1 分钟）；
    # 没命中机器就立即判定占用。清理阶段删过机器同样要等（它就是拿着目标 IP 的那台）。
    removed = bool(info.get("removed") or ctx.data.get("cleanup_released"))
    stopped = bool(info.get("stopped"))
    wait_timeout = 120 if removed else (60 if stopped else 0)
    if not _wait_ip_free(ip, timeout=wait_timeout):
        raise StageError(f"目标 IP {ip} 仍被占用（19443/22345/22 可达），请先释放")
    return {}


def _stage_resolve_vma(ctx: StageContext) -> Generator[dict, None, Dict[str, Any]]:
    """解析渠道最新 VMA 制品。断点续跑锁定原包：已下载/导入过就不换新包。"""
    if (ctx.data.get("file_id") or ctx.data.get("vm_id")) and ctx.data.get("vma_url"):
        yield ctx.emit("INFO", f"  断点续跑：沿用原 VMA 制品"
                               f"（{ctx.data.get('vma_name') or ctx.data['vma_url']}），不换新包")
        return {}
    from tools.fastgpt_upgrade import resolve_vma_build

    channel = ctx.data.get("channel") or "release"
    try:
        build = resolve_vma_build(channel)
    except Exception as exc:  # noqa: BLE001
        raise StageError(f"解析 {channel} 渠道 VMA 失败: {exc}") from exc
    yield ctx.emit("INFO", f"  打包: {build.get('package_build_id')}"
                           f"（{build.get('package_build_time') or '时间未知'}）")
    yield ctx.emit("INFO", f"  制品: {build.get('vma_name')}")
    return {
        "package_build_id": build.get("package_build_id") or "",
        "package_build_time": build.get("package_build_time") or "",
        "vma_name": build.get("vma_name") or "",
        "vma_url": build.get("vma_url") or "",
    }


def _stage_detect_password(ctx: StageContext) -> Generator[dict, None, Dict[str, Any]]:
    """探测新环境的 FastGPT root 口令（新 VMA 123456 / 老 Admin@123）。

    登记、模型配置、环境探测都要用它；探测失败不翻部署结果，按默认口令登记。
    """
    login_password, login_err = asyncio.run(detect_login_password(ctx.data["target_ip"]))
    if login_password:
        yield ctx.emit("INFO", f"  FastGPT 管理员口令校验通过：{login_password}")
    else:
        login_password = "Admin@123"
        yield ctx.emit("WARN", f"  FastGPT 管理员登录失败：{login_err}；"
                               f"先按默认 {login_password} 登记，模型配置可能失败")
    return {"login_password": login_password}


def _stage_register(ctx: StageContext) -> Generator[dict, None, Dict[str, Any]]:
    env_id, action = _register_env(
        ctx.runtime["cfg"], ctx.runtime["hci"], ctx.runtime["maintainer"],
        ctx.data.get("login_password") or "Admin@123",
    )
    yield ctx.emit("INFO", f"  已{action}环境记录（id={env_id}）")
    return {"env_id": env_id}


def _skip_license(ctx: StageContext):
    on = int(ctx.runtime["cfg"].get("auto_license", 1) or 0)
    return (not on), "未勾选自动授权，跳过（可稍后在环境列表「申请授权」手动执行）"


def _stage_license(ctx: StageContext) -> Generator[dict, None, Dict[str, Any]]:
    """自动授权（勾选默认开）。失败只 WARN：环境已部署成功，可稍后手动补。"""
    yield ctx.emit("INFO", "自动授权：申请并导入产品授权...")
    for lic_event in _license_step(ctx.runtime["cfg"],
                                   ctx.data.get("login_password") or "Admin@123"):
        yield ctx.emit(lic_event["level"], lic_event["message"])
    return {}


def _skip_models(ctx: StageContext):
    types = _model_types(ctx.runtime["cfg"])
    return (not types), "未勾选模型类型，跳过模型配置"


def _stage_configure_models(ctx: StageContext) -> Generator[dict, None, Dict[str, Any]]:
    types = _model_types(ctx.runtime["cfg"])
    yield ctx.emit("INFO", f"配置在线模型（{', '.join(types)}）...")
    result = asyncio.run(_configure_models_async(
        ctx.runtime["cfg"]["target_ip"], ctx.data.get("login_password") or "Admin@123", types))
    out = {
        "models_total": result.get("total") or 0,
        "models_configured": result.get("configured") or 0,
    }
    if result.get("error"):
        yield ctx.emit("WARN", f"  配置模型失败: {result['error']}")
    else:
        yield ctx.emit("INFO", f"  模型 {out['models_configured']}/{out['models_total']} 配置成功")
        for err_text in result.get("errors") or []:
            yield ctx.emit("WARN", f"  {err_text}")
    return out


def _stage_probe_env(ctx: StageContext) -> Generator[dict, None, Dict[str, Any]]:
    """部署完刷新一次资源状态（模型/知识库/应用计数）；失败不影响主流程。"""
    env_id = ctx.data.get("env_id")
    if not env_id:
        yield ctx.emit("WARN", "  未登记环境，跳过资源状态刷新")
        return {}
    yield ctx.emit("INFO", "刷新环境资源状态...")
    env_status = _probe_env(int(env_id), ctx.runtime["cfg"],
                            ctx.data.get("login_password") or "Admin@123")
    yield ctx.emit("INFO", f"  环境状态: {env_status or '未知'}")
    return {}


def _post_stages() -> List[Stage]:
    """收尾链阶段：登记 → 自动授权 → 配置模型 → 刷新资源状态。

    顺序敏感：授权必须先于配置模型（p2t 依赖系统配置接口，未激活会被拦）——
    p2t 写的是「系统配置」(systemEnv.customPdfParse)，而系统配置接口在产品授权
    激活前一律回「系统未激活」；模型/渠道接口不受授权门限，所以授权放最后时
    LLM/embedding/rerank 都正常、唯独 p2t 的 PDF 解析链接每天空着
    （155 周期部署连续多次「p2t: 读取系统配置失败: 系统未激活」即此）。
    """
    return [
        Stage("register", "登记 FastGPT 资源管理", _stage_register),
        Stage("license", "自动授权", _stage_license, skip_if=_skip_license),
        Stage("configure_models", "配置在线模型", _stage_configure_models,
              skip_if=_skip_models),
        Stage("probe_env", "刷新环境资源状态", _stage_probe_env),
    ]


def _post_deploy(cfg: Dict[str, Any], state: Dict[str, Any], emit, login_password: str,
                 hci: Dict[str, Any], maintainer: str) -> Generator[dict, None, None]:
    """收尾链的独立入口（可测：run_trial 全链要 HCI/VMA 太重）。

    2026-12 起收尾链是阶段机的四个阶段（_post_stages），这里按历史签名
    包一层，供单测与外部调用；事件文案与旧版一致。
    """
    state["login_password"] = login_password
    ctx = StageContext(data=state, checkpoint={}, emit=emit)
    ctx.runtime.update({"cfg": cfg, "hci": hci, "maintainer": maintainer})
    yield from run_stages(_post_stages(), ctx)


def _run_locked(cfg: Dict[str, Any], state: Dict[str, Any], emit, log_lines: List[str],
                checkpoint: Optional[Dict[str, Any]] = None,
                from_stage: Optional[str] = None,
                persist: Optional[Any] = None) -> Generator[dict, None, bool]:
    """一条流水线：校验 →（清理/释放 → 解析 VMA → 部署 VM → 口令探测 → 收尾链）。

    返回 True=全部完成；False=失败（state["error"] 已填，断点经 persist 落库，
    重试时 ``from_stage`` 从失败阶段续跑）。
    """
    # ---- 0. 前置校验 -------------------------------------------------
    yield emit("INFO", f"=== FastGPT 周期部署"
                       f"{'：' + cfg['name'] if cfg.get('name') else ''} ===")
    if not cfg.get("hci_id"):
        state["error"] = "未选择 HCI 环境"
        yield emit("ERROR", state["error"])
        return False
    if not cfg.get("target_ip"):
        state["error"] = "未配置目标 IP"
        yield emit("ERROR", state["error"])
        return False
    try:
        ipaddress.ip_address(str(cfg["target_ip"]).strip())
    except ValueError:
        state["error"] = (
            f"目标 IP {cfg['target_ip']!r} 不是合法的 IP 地址（IPv4 每段必须在 0~255 之间），"
            "请到配置里改正后再执行"
        )
        yield emit("ERROR", state["error"])
        return False

    hci = _load_hci(cfg["hci_id"])
    # HCI 虚拟机分组（文件夹）用创建人姓名：谁创建的任务就放到谁的文件夹。
    # 兼容 old 配置里显式设置的 maintainer；都没有时留空，不再写死 vma-trial。
    maintainer = (cfg.get("creator") or "").strip() or (cfg.get("maintainer") or "").strip()

    # ---- 断点合并：产物沿用上次执行，任务参数取当前配置 -----------------
    # （产物：file_id / vm_id / vma_url / login_password / env_id ...；
    #   重试 API 会把 target_ip 锁回原 run 记录的值，防止改配置后续跑串 IP。）
    merged: Dict[str, Any] = dict((checkpoint or {}).get("data") or {})
    merged.update(state)
    merged.update({
        "target_ip": cfg["target_ip"],
        "channel": cfg.get("channel") or "release",
        "last_vm_id": str(cfg.get("last_vm_id") or "").strip(),
        "delete_old": bool(int(cfg.get("delete_old_vm", 1))),
        "cpu": int(cfg.get("cpu") or 12),
        "memory": int(cfg.get("memory") or 24),
        "maintainer": maintainer,
        "group_name": maintainer,
        "hci_ip": hci["hci_ip"],
        "hci_username": hci["hci_username"],
        "hci_password": hci["hci_password"],
        "backend_port": hci["backend_port"],
        "backend_username": hci["backend_username"],
        "backend_password": hci["backend_password"],
        "gateway": hci["gateway"],
        "netmask": hci["netmask"],
    })
    # 续跑模式：断点里有 vm_id（重试目标不是清场重来）时，
    # 清理/释放两个阶段必须跳过——否则会把正在续跑的那台 VM 删掉。
    resume_vm = bool(str(merged.get("vm_id") or "").strip()) and \
        from_stage not in ("cleanup_last", "release_ip")
    if resume_vm:
        merged["last_vm_id"] = ""

    state.clear()
    state.update(merged)

    ctx = StageContext(data=state, checkpoint=copy.deepcopy(checkpoint or {}),
                       emit=emit, persist=persist)
    ctx.runtime.update({
        "cfg": cfg, "hci": hci, "maintainer": maintainer, "resume_vm": resume_vm,
    })

    from tools.fastgpt_bello_deploy import BELO_STAGES

    stages = [
        Stage("cleanup_last", "清理上次运行残留虚拟机", _stage_cleanup_last,
              skip_if=_skip_cleanup),
        Stage("release_ip", "按 IP 释放旧机器", _stage_release_ip,
              skip_if=_skip_release),
        Stage("resolve_vma", "解析 VMA 制品", _stage_resolve_vma),
        *BELO_STAGES,
        Stage("detect_password", "探测 FastGPT 管理员口令", _stage_detect_password),
        *_post_stages(),
    ]

    ok = yield from run_stages(stages, ctx, from_key=from_stage)
    if persist:
        persist(ctx.snapshot())
    if not ok:
        state["error"] = ctx.last_error or "部署失败"
    return bool(ok)


__all__ = [
    "is_running",
    "get_or_create_config",
    "list_configs",
    "get_config",
    "create_run",
    "finish_run",
    "finalize_interrupted_runs",
    "persist_run_checkpoint",
    "run_trial",
]
