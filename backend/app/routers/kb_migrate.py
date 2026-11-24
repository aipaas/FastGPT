from __future__ import annotations

"""版本内数据迁移 REST 路由。

接口契约（实施计划 §3，前端按此并行开发）：
  POST /kb-migrate/probe     {src_ip, dst_ip} → 两侧探测结果（含 llm/embedding 计数门槛）
  POST /kb-migrate/datasets  {ip}             → 迁出侧知识库清单（名称/类型/计数/模型名）
  POST /kb-migrate/execute   {src_ip, dst_ip, dataset_ids} → {task_id}（后台任务，日志走 /api/tasks/{uid}/log）
  POST /kb-migrate/decision  {task_id, action} → dim 裁决（reembed_continue | cancel）

凭证解析（决议 1+7 合并）：IP 命中 fastgpt_envs 用登记凭证，未命中用
平台默认值（与 fastgpt_envs 列默认值一致），不提供手工输入。
"""

import queue
import threading

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models import FastGPTEnv
# 仓库惯例：tools 是 backend 顶层包（main.py 注入 backend 到 sys.path），非 app.tools
from tools.kb_migrate.endpoints import EndpointError, SshGateway, resolve_endpoints
from tools.kb_migrate.env_api import EnvApi, EnvApiError
from tools.kb_migrate.migrator import TaskState, run_migration
from tools.kb_migrate.mongo_store import COL_DATASETS, MongoStore

router = APIRouter(dependencies=[Depends(get_current_user)])

# 平台默认凭证：与 models.py FastGPTEnv 各列 default 一致（部署写入值）。
_DEFAULTS = {
    "ssh_port": "22345",
    "ssh_user": "root",
    "ssh_password": "adminsangfornetwork",
    "login_user": "root",
    "login_password": "Admin@123",
}

_TASKS: dict[str, TaskState] = {}
_TASKS_LOCK = threading.Lock()


def _normalize_ip(ip: str) -> str:
    """env_ip 可能带 scheme / 端口（见 probe_service 基址发现），剥掉再比对。"""
    value = ip.strip()
    for prefix in ("https://", "http://"):
        if value.startswith(prefix):
            value = value[len(prefix) :]
    return value.split(":", 1)[0].split("/", 1)[0]


def _resolve_creds(db: Session, ip: str) -> dict:
    norm = _normalize_ip(ip)
    row = (
        db.query(FastGPTEnv)
        .filter(FastGPTEnv.env_ip.contains(norm))
        .order_by(FastGPTEnv.id.desc())
        .first()
    )
    if not row:
        return dict(_DEFAULTS)
    return {
        "ssh_port": str(row.ssh_port or _DEFAULTS["ssh_port"]),
        "ssh_user": row.ssh_username or _DEFAULTS["ssh_user"],
        "ssh_password": row.ssh_password or _DEFAULTS["ssh_password"],
        "login_user": row.login_username or _DEFAULTS["login_user"],
        "login_password": row.login_info or _DEFAULTS["login_password"],
    }


def _probe_side(ip: str, creds: dict) -> dict:
    """单侧探测：SSH 可达 + FastGPT 登录 + listV2/模型清单（三关都过 = FastGPT 环境）。"""
    gw = None
    try:
        gw = SshGateway(ip, int(creds["ssh_port"]), creds["ssh_user"], creds["ssh_password"])
    except Exception as exc:
        return {"ok": False, "error": f"SSH 不可达：{exc}"}
    finally:
        if gw:
            gw.close()
    try:
        api = EnvApi(ip, creds["login_user"], creds["login_password"])
        api.login()
        datasets = api.list_datasets()
        models = api.list_models()
        return {
            "ok": True,
            "dataset_count": len(datasets),
            "model_names": models,
            "llm_count": sum(1 for m in models if m.get("type") == "llm"),
            "embedding_count": sum(1 for m in models if m.get("type") == "embedding"),
        }
    except EnvApiError as exc:
        return {"ok": False, "error": str(exc)}


@router.post("/kb-migrate/probe")
def probe(payload: dict, db: Session = Depends(get_db)):
    src_ip = (payload.get("src_ip") or "").strip()
    dst_ip = (payload.get("dst_ip") or "").strip()
    if not src_ip or not dst_ip:
        raise HTTPException(400, "迁出/迁入 IP 均必填")
    return {
        "src": _probe_side(src_ip, _resolve_creds(db, src_ip)),
        "dst": _probe_side(dst_ip, _resolve_creds(db, dst_ip)),
    }


@router.post("/kb-migrate/datasets")
def datasets(payload: dict, db: Session = Depends(get_db)):
    """迁出侧知识库清单：名称/类型 + collection/data 计数 + 模型名（挂靠预览用）。"""
    ip = (payload.get("ip") or "").strip()
    if not ip:
        raise HTTPException(400, "IP 必填")
    creds = _resolve_creds(db, ip)
    gw = None
    try:
        gw = SshGateway(ip, int(creds["ssh_port"]), creds["ssh_user"], creds["ssh_password"])
        ep = resolve_endpoints(gw)
        store = MongoStore(
            gw.forward(ep.mongo_ip, ep.mongo_port),
            ep.mongo_user, ep.mongo_password, ep.mongo_db,
        )
        store.ping()
        models = {str(m["_id"]): m.get("model", "") for m in store.fetch_ai_models()}
        out = []
        for doc in store.db[COL_DATASETS].find({}, {"name": 1, "type": 1, "vectorModelId": 1, "agentModelId": 1}):
            ds_id = str(doc["_id"])
            counts = store.count_by_dataset(ds_id)
            out.append({
                "id": ds_id,
                "name": doc.get("name", ""),
                "type": doc.get("type", "dataset"),
                "collection_count": counts.get("dataset_collections", 0),
                "data_count": counts.get("dataset_datas", 0),
                "vector_model": models.get(str(doc.get("vectorModelId", "")), ""),
                "agent_model": models.get(str(doc.get("agentModelId", "")), ""),
            })
        return out
    except EndpointError as exc:
        raise HTTPException(502, f"环境结构解析失败：{exc}")
    finally:
        if gw:
            gw.close()


@router.post("/kb-migrate/execute")
def execute(payload: dict, db: Session = Depends(get_db),
            user: dict = Depends(get_current_user)):
    src_ip = (payload.get("src_ip") or "").strip()
    dst_ip = (payload.get("dst_ip") or "").strip()
    dataset_ids = [str(d) for d in (payload.get("dataset_ids") or [])]
    if not src_ip or not dst_ip or not dataset_ids:
        raise HTTPException(400, "迁出/迁入 IP 与 dataset_ids 均必填")

    state = TaskState()
    with _TASKS_LOCK:
        # 单任务闸（2026-11-04 内存优化）：迁移峰值内存与任务数成正比，并发任务直接
        # 叠加倍数；同一时间只允许一个任务，未完成的占着槽位，完成后自动让位。
        active = next((t for t in _TASKS.values() if not t.finished), None)
        if active:
            raise HTTPException(409, f"已有迁移任务在执行（task_id={active.task_id}），同一时间只允许一个")
        _TASKS.clear()  # finished 残留惰性清理
        _TASKS[state.task_id] = state

    from ..task_runner import create_task, start_callable_task

    task_id = create_task(
        kind="kb_migrate",
        title=f"知识库迁移 · {src_ip} → {dst_ip}",
        target=f"{src_ip} → {dst_ip}",
        operator=user.get("name") or "",
    )

    src_creds = _resolve_creds(db, src_ip)
    dst_creds = _resolve_creds(db, dst_ip)

    def _worker(handle) -> None:
        # 裁决用的 task_id 是迁移状态机的短 id（不是 task_runs 主键），随每个事件下发
        handle.emit({"level": "INFO", "phase": "precheck",
                     "task_id": state.task_id, "message": "任务已启动"})
        fatal = ""
        threading.Thread(
            target=run_migration,
            args=(state, src_ip, dst_ip, dataset_ids, src_creds, dst_creds),
            daemon=True,
        ).start()
        while True:
            try:
                event = state.events.get(timeout=30)
            except queue.Empty:
                if state.finished:
                    break
                continue  # 长任务（大库 S3 复制）期间保活
            event = dict(event)
            event.setdefault("task_id", state.task_id)
            handle.emit(event)
            if event.get("level") == "ERROR" and not event.get("dataset_id"):
                fatal = str(event.get("message") or "迁移失败")
            if event.get("level") == "END":
                break
        with _TASKS_LOCK:
            _TASKS.pop(state.task_id, None)
        if fatal:
            raise RuntimeError(fatal)

    start_callable_task(task_id, _worker, append_end=False)
    return {"task_id": task_id, "migration_id": state.task_id, "message": "迁移任务已启动"}


@router.post("/kb-migrate/decision")
def decision(payload: dict):
    task_id = (payload.get("task_id") or "").strip()
    action = (payload.get("action") or "").strip()
    if action not in ("reembed_continue", "cancel"):
        raise HTTPException(400, "action 仅支持 reembed_continue / cancel")
    with _TASKS_LOCK:
        state = _TASKS.get(task_id)
    if not state:
        raise HTTPException(404, "任务不存在或已结束")
    if state.finished:
        raise HTTPException(404, "任务已结束，无需裁决")
    state.decide(action)
    return {"ok": True}
