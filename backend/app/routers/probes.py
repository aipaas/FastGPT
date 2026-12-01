#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""探测与批量操作路由

- GET  /probes/status                  全量探测数据（表格轮询）
- POST /probes/trigger                 手动触发某类探测（models/caps/infra/fastgpt）
- POST /probes/trigger/{table}/{id}    重探单条记录
- POST /fastgpt-config-models-batch    一键配置：把在线模型（按类型可选）推到指定 FastGPT 环境
- POST /fastgpt-env-probe-refresh      单环境即时探测（部署/新建后触发）
"""
import asyncio
import json
import logging
from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import SessionLocal, get_db
from .. import models as m
from ..task_runner import create_task, start_callable_task
from ..probe_service import (
    _now, _tcp_probe, _icmp_ping, _probe_host_once, _probe_database_once,
    _host_of, _port_of, _NA_KEYS_OF, get_probe_service,
)

logger = logging.getLogger(__name__)
# 本 router 全部端点要登录：`/probes/status` 会把模型 `key` 与整套资产清单（环境 IP / HCI
# 地址 / 探测详情）一次吐完，trigger 与 capabilities 又会对目标环境发起真实请求（探测 = 出网
# 动作）。历史上它们全裸是为了“没登录也能先看状态”，代价是木桶最短板就在这里。
# 前端探测调用均走带 Bearer 的 axios client，收在 router 级不影响界面。
router = APIRouter(dependencies=[Depends(get_current_user)])


def _serialize_model(r) -> dict:
    return {
        "id": r.id,
        "model_type": r.model_type or "",
        "model_name": r.model_name or "",
        "api": r.api or "",
        "key": r.key or "",
        "bare_metal_id": r.bare_metal_id,
        "creator": r.creator or "",
        "remark": r.remark or "",
        "probe_status": r.probe_status or "",
        "latency_ms": r.latency_ms,
        "probed_at": r.probed_at or "",
        "max_tokens": r.max_tokens,
        "max_context": r.max_context,
        "vision": r.vision or "",
        "function_call": r.function_call or "",
        "audio": r.audio or "",
        "video": r.video or "",
        "reasoning": r.reasoning or "",
        "reasoning_config": r.reasoning_config or "",
        "capabilities_probed_at": r.capabilities_probed_at or "",
    }


def _pod_images_of(row) -> list:
    """库内存的是 JSON 数组字符串，接口按数组返回；异常数据当作空。"""
    raw = row.pod_images or ""
    if not raw:
        return []
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return []
    return [str(x) for x in data] if isinstance(data, list) else []


@router.get("/probes/status")
def probes_status(db: Session = Depends(get_db)):
    return {
        "models": [_serialize_model(r) for r in db.query(m.Model).all()],
        "hci": [{
            "id": r.id, "link": r.link, "architecture": r.architecture or "",
            "probe_status": r.probe_status or "", "probe_detail": r.probe_detail or "",
            "probed_at": r.probed_at or "",
        } for r in db.query(m.HCI).all()],
        "bare_metals": [{
            "id": r.id, "ip_address": r.ip_address or "",
            "probe_status": r.probe_status or "", "probe_detail": r.probe_detail or "",
            "probed_at": r.probed_at or "",
        } for r in db.query(m.BareMetal).all()],
        "fastgpt_envs": [{
            "id": r.id, "env_ip": r.env_ip or "",
            "probe_status": r.probe_status or "", "probed_at": r.probed_at or "",
            "model_count": r.model_count, "dataset_count": r.dataset_count,
            "app_count": r.app_count, "index_count": r.index_count,
            "pod_version": r.pod_version or "", "memory": r.memory or 24,
            "pod_images": _pod_images_of(r),
            "login_checked_at": r.login_checked_at or "",
            "login_check_detail": r.login_check_detail or "",
        } for r in db.query(m.FastGPTEnv).all()],
    }


@router.post("/probes/trigger")
async def probes_trigger(kind: str):
    """手动触发某类探测。sync 探测在服务里本身是 async 协程，直接 await。"""
    svc = get_probe_service()
    fns = {
        "models": svc.probe_all_models,
        "caps": svc.probe_all_capabilities,
        "infra": svc.probe_all_infra,
        "fastgpt": svc.probe_all_fastgpt,
        "fastgpt_password": svc.probe_fastgpt_passwords,
        "databases": svc.probe_all_databases,
    }
    if kind not in fns:
        raise HTTPException(
            status_code=422,
            detail="kind 仅支持 models/caps/infra/fastgpt/fastgpt_password/databases",
        )
    await fns[kind]()
    return {"success": True, "kind": kind}


def _emit_result(handle, message: str, data: dict) -> None:
    """RESULT 事件：前端 runTaskForResult 据此取回接口原本的返回值。"""
    handle.emit({"level": "RESULT", "message": message, "data": data})


def _capabilities_single_job(item_id: int, handle) -> None:
    db = SessionLocal()
    try:
        row = db.query(m.Model).get(item_id)
        if not row:
            raise HTTPException(status_code=404, detail="记录不存在")
        svc = get_probe_service()
        mtype = (row.model_type or "").strip().lower()
        if svc._caps_probeable(row) or mtype in ("embedding", "rerank"):
            handle.log("INFO", f"正在探测 {row.model_name or row.id} 的能力…")
            caps = svc._probe_capabilities_once(row)
            for k, v in caps.items():
                # 数值字段仅在解析到结果时覆盖，避免清掉人工维护值
                if k in ("max_tokens", "max_context") and v is None:
                    continue
                setattr(row, k, v)
            row.capabilities_probed_at = _now()
            db.commit()
            _emit_result(handle, "能力探测完成", {"success": True, "capabilities": caps})
            return
        na_keys = _NA_KEYS_OF(row.model_type)
        if na_keys:
            # p2t 等：全部能力字段不涉及，直接标注落库（数值列由前端按类型推导展示）
            for k in na_keys:
                setattr(row, k, "na")
            row.capabilities_probed_at = _now()
            db.commit()
            _emit_result(handle, "该类型无能力探测项，已标注 na",
                         {"success": True, "capabilities": {k: "na" for k in na_keys}})
            return
        raise HTTPException(
            status_code=422,
            detail=f"{row.model_type or '该类型'} 模型的接口不提供能力元信息，无法探测",
        )
    finally:
        db.close()


@router.post("/probes/capabilities/{table}/{item_id}")
def probe_capabilities_single(table: str, item_id: int, db: Session = Depends(get_db),
                              user: dict = Depends(get_current_user)):
    """手动探测单条模型的能力与数值上限（后台任务，结果见 RESULT 事件）。

    embedding 仅探最大上下文、rerank 仅探最大 tokens，其余字段标注 na（不涉及）。"""
    if table != "models":
        raise HTTPException(status_code=422, detail="能力探测仅支持 models 表")
    row = db.query(m.Model).get(item_id)
    if not row:
        raise HTTPException(status_code=404, detail="记录不存在")
    svc = get_probe_service()
    mtype = (row.model_type or "").strip().lower()
    if not (svc._caps_probeable(row) or mtype in ("embedding", "rerank")
            or _NA_KEYS_OF(row.model_type)):
        raise HTTPException(
            status_code=422,
            detail=f"{row.model_type or '该类型'} 模型的接口不提供能力元信息，无法探测",
        )
    task_id = create_task(
        kind="probe_caps",
        title=f"能力探测 · {row.model_name or row.id}",
        target=row.model_name or "",
        operator=user.get("name") or "",
    )
    start_callable_task(task_id, lambda h: _capabilities_single_job(item_id, h))
    return {"task_id": task_id}


def _capabilities_all_job(handle) -> None:
    db = SessionLocal()
    try:
        svc = get_probe_service()
        rows = db.query(m.Model).filter(m.Model.api != "").all()
        now = _now()
        total = len(rows)
        handle.emit({"level": "INFO", "message": f"共 {total} 个模型待探测", "percent": 0})
        # 探测是纯网络 IO，线程池并发（与原同步版一致）
        with ThreadPoolExecutor(max_workers=8) as pool:
            caps_list = list(pool.map(lambda r: svc._probe_capabilities_once(r), rows))
        results = []
        probed = skipped = 0
        for index, (row, caps) in enumerate(zip(rows, caps_list), 1):
            if not svc._caps_probeable(row):
                if _NA_KEYS_OF(row.model_type):
                    # embedding/rerank：caps 含适用字段探测结果与 na 标注
                    # p2t：全部不涉及，数值列保持 NULL（前端按类型推导展示）
                    for k, v in caps.items():
                        if k in ("max_tokens", "max_context") and v is None:
                            continue
                        setattr(row, k, v)
                    for k in _NA_KEYS_OF(row.model_type):
                        setattr(row, k, "na")
                    row.capabilities_probed_at = now
                    probed += 1
                    results.append({"id": row.id, "model": row.model_name,
                                    "skipped": False, "capabilities": caps})
                else:
                    skipped += 1
                    results.append({
                        "id": row.id, "model": row.model_name,
                        "skipped": True,
                        "reason": f"{row.model_type or '该类型'} 模型的接口不提供能力元信息",
                    })
            else:
                for k, v in caps.items():
                    # 数值字段仅在解析到结果时覆盖，避免清掉人工维护值
                    if k in ("max_tokens", "max_context") and v is None:
                        continue
                    setattr(row, k, v)
                row.capabilities_probed_at = now
                probed += 1
                results.append({"id": row.id, "model": row.model_name, "skipped": False,
                                "capabilities": caps})
            if index % 5 == 0 or index == total:
                handle.emit({
                    "level": "INFO",
                    "message": f"已处理 {index}/{total}",
                    "percent": int(index * 100 / max(1, total)),
                })
        db.commit()
        _emit_result(handle, "全部模型能力探测完成", {
            "success": True, "total": total, "probed": probed,
            "skipped": skipped, "results": results,
        })
    finally:
        db.close()


@router.post("/probes/capabilities")
def probe_capabilities_all(user: dict = Depends(get_current_user)):
    """一键探测全部模型能力：后台并发执行后统一落库，结果见 RESULT 事件。"""
    task_id = create_task(
        kind="probe_caps_all",
        title="一键探测全部模型能力",
        target="models",
        operator=user.get("name") or "",
    )
    start_callable_task(task_id, _capabilities_all_job)
    return {"task_id": task_id}



# 重探单条：table → (模型类, 展示名)
_PROBE_TABLES = {
    "models": (m.Model, lambda r: r.model_name or r.api or ""),
    "hci": (m.HCI, lambda r: r.link or ""),
    "bare_metals": (m.BareMetal, lambda r: r.ip_address or ""),
    "databases": (m.Database, lambda r: r.link or ""),
    "fastgpt_envs": (m.FastGPTEnv, lambda r: r.env_ip or ""),
}


def _probe_single_job(table: str, item_id: int, handle) -> None:
    db = SessionLocal()
    try:
        svc = get_probe_service()
        now = _now()
        if table == "models":
            row = db.query(m.Model).get(item_id)
            if not row:
                raise HTTPException(status_code=404, detail="记录不存在")
            if not (row.api or "").strip():
                _emit_result(handle, "该模型未填写接口地址，跳过",
                             {"success": True, "probe_status": "unknown"})
                return
            row.probe_status, row.latency_ms = svc._probe_model_once(
                row.api, row.key, row.model_name, row.model_type)
            row.probed_at = now
            db.commit()
            handle.log("INFO", f"{row.model_name or row.id} → {row.probe_status}")
            _emit_result(handle, "重探完成", {"success": True,
                         "probe_status": row.probe_status, "latency_ms": row.latency_ms})
            return
        if table in ("hci", "bare_metals"):
            row = db.query(m.HCI if table == "hci" else m.BareMetal).get(item_id)
            if not row:
                raise HTTPException(status_code=404, detail="记录不存在")
            if table == "hci":
                host, port = _host_of(row.link), _port_of(row.link, 443)
            else:
                host, port = (row.ip_address or "").strip(), 22
            # TCP 不通时退化 ICMP ping：ping 得通但 TCP 端口被拦不再误报 offline
            ok, detail = _probe_host_once(host, port)
            row.probe_status = "online" if ok else "offline"
            row.probe_detail = "" if ok else (detail or "")[:200]
            row.probed_at = now
            db.commit()
            handle.log("INFO", f"{host}:{port} → {row.probe_status}")
            _emit_result(handle, "重探完成", {"success": True,
                         "probe_status": row.probe_status})
            return
        if table == "databases":
            row = db.query(m.Database).get(item_id)
            if not row:
                raise HTTPException(status_code=404, detail="记录不存在")
            status, detail = _probe_database_once(row.link, row.db_type)
            row.probe_status = status
            row.probe_detail = detail
            row.probed_at = now
            db.commit()
            handle.log("INFO", f"{row.link or row.id} → {row.probe_status}")
            _emit_result(handle, "重探完成", {"success": True,
                         "probe_status": row.probe_status})
            return
        if table == "fastgpt_envs":
            row = db.query(m.FastGPTEnv).get(item_id)
            if not row:
                raise HTTPException(status_code=404, detail="记录不存在")
            info = svc._probe_fastgpt_env_once(
                row.env_ip, row.login_info,
                getattr(row, "login_username", "") or "",
                getattr(row, "ssh_port", "") or "",
                getattr(row, "ssh_username", "") or "",
                getattr(row, "ssh_password", "") or "",
            )
            row.probe_status = info["status"]
            row.probed_at = now
            if info["status"] == "online":
                row.model_count = info.get("model_count")
                row.dataset_count = info.get("dataset_count")
                row.app_count = info.get("app_count")
                row.index_count = info.get("index_count")
                row.pod_version = info.get("pod_version") or row.pod_version or ""
                if info.get("pod_images"):
                    row.pod_images = json.dumps(info["pod_images"], ensure_ascii=False)
            db.commit()
            handle.log("INFO", f"{row.env_ip} → {row.probe_status}")
            _emit_result(handle, "重探完成", {"success": True,
                         "probe_status": row.probe_status})
            return
        raise HTTPException(status_code=404, detail="unknown table")
    finally:
        db.close()


@router.post("/probes/trigger/{table}/{item_id}")
def probe_single(table: str, item_id: int, db: Session = Depends(get_db),
                 user: dict = Depends(get_current_user)):
    """重探单条记录（后台任务，结果见 RESULT 事件）。"""
    entry = _PROBE_TABLES.get(table)
    if not entry:
        raise HTTPException(status_code=404, detail="unknown table")
    model, label_of = entry
    row = db.query(model).get(item_id)
    if not row:
        raise HTTPException(status_code=404, detail="记录不存在")
    label = label_of(row) or str(item_id)
    task_id = create_task(
        kind="probe_single",
        title=f"重探 · {label}",
        target=label,
        operator=user.get("name") or "",
    )
    start_callable_task(task_id, lambda h: _probe_single_job(table, item_id, h))
    return {"task_id": task_id}


def _config_models_batch_job(env_id: int, types: list[str], handle) -> None:
    from .model_config import _get_token_with_fallback, _config_model, _config_p2t

    db = SessionLocal()
    try:
        env = db.query(m.FastGPTEnv).get(env_id)
        if not env:
            raise HTTPException(status_code=404, detail="FastGPT 环境不存在")
        ip = env.env_ip
        password = env.login_info or ""
        rows = db.query(m.Model).filter(
            m.Model.model_type.in_(types),
            m.Model.probe_status == "online",
        ).all()
        total = len(rows)
        handle.emit({"level": "INFO",
                     "message": f"共 {total} 个在线模型待配置（{ip}）", "percent": 0})

        async def run() -> dict:
            # 与手工「配置模型」同口径：登记口令优先，被拒再按兼容链试
            # Admin@123 / 123456（新老 VMA 镜像初始口令不同）。批量入口原先只试
            # 登记值，登记过期时会把「口令可回退」误报成登录失败。
            token, used_password, token_err = await _get_token_with_fallback(ip, password)
            if token_err:
                raise HTTPException(status_code=500,
                                    detail=f"获取FastGPT Token失败: {token_err}")
            if used_password != password:
                env.login_info = used_password
                db.commit()
                handle.log("INFO",
                           f"环境 {ip} 登记口令已失效，兼容链试出真实口令并回写 login_info")
            results = []
            configured = failed = 0
            for index, row in enumerate(rows, 1):
                mtype = (row.model_type or "").strip()
                channel_id = None
                if mtype == "p2t":
                    err = await _config_p2t(ip, token, row)
                else:
                    # _config_model 返回 (err, channel_id)：失败 (err, None)、成功 (None, channel_id)
                    err, channel_id = await _config_model(ip, token, row, mtype)
                if err:
                    failed += 1
                    results.append({"model": row.model_name, "model_type": mtype,
                                    "ok": False, "error": err})
                    handle.log("WARN", f"{row.model_name}（{mtype}）配置失败: {err}")
                else:
                    # 对已存在配置走 update，无法从返回值区分，统一记 ok
                    configured += 1
                    results.append({"model": row.model_name, "model_type": mtype,
                                    "ok": True, "channel_id": channel_id})
                    handle.log("INFO", f"{row.model_name}（{mtype}）配置成功")
                handle.emit({
                    "level": "INFO",
                    "message": f"进度 {index}/{total}",
                    "percent": int(index * 100 / max(1, total)),
                })
            return {"total": total, "configured": configured,
                    "failed": failed, "results": results}

        data = asyncio.run(run())
        _emit_result(handle, "一键配置完成", data)
    finally:
        db.close()


@router.post("/fastgpt-config-models-batch")
def fastgpt_config_models_batch(
    body: dict,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """把所有 probe_status=online 的模型推送到指定 FastGPT 环境（后台任务）。

    body: { env_id: int, model_types?: list[str] }
    model_types 缺省时推送全部类型。不同类型走不同配置链路：
    - LLM/embedding/rerank → _config_model（系统模型管理接口，创建或覆盖更新）
    - p2t                  → _config_p2t（系统配置 systemEnv.customPdfParse 合并）
    复用 model_config 的新版推送链路，与手工「配置模型」完全一致。
    """
    payload = body or {}
    env_id = payload.get("env_id")
    if not env_id:
        raise HTTPException(status_code=422, detail="缺少 env_id")
    env = db.query(m.FastGPTEnv).get(int(env_id))
    if not env:
        raise HTTPException(status_code=404, detail="FastGPT 环境不存在")
    if not (env.login_info or ""):
        raise HTTPException(status_code=400, detail="该环境未填写登录信息（管理员密码）")

    all_types = ["LLM", "embedding", "rerank", "p2t"]
    types = payload.get("model_types") or all_types
    if not isinstance(types, list) or not types:
        raise HTTPException(status_code=422, detail="model_types 必须为非空列表")
    unknown = [t for t in types if t not in all_types]
    if unknown:
        raise HTTPException(status_code=422, detail=f"不支持的模型类型: {', '.join(unknown)}")

    task_id = create_task(
        kind="model_config_batch",
        title=f"一键配置模型 · {env.env_ip}",
        target=env.env_ip or "",
        operator=user.get("name") or "",
    )
    start_callable_task(task_id, lambda h: _config_models_batch_job(int(env_id), types, h))
    return {"task_id": task_id}


# ---------------- FastGPT 环境即时探测（部署/新建/更新后触发） ----------------

def _env_probe_refresh_job(env_id: int, handle) -> None:
    db = SessionLocal()
    try:
        env = db.query(m.FastGPTEnv).get(env_id)
        if not env:
            raise HTTPException(status_code=404, detail="FastGPT 环境不存在")
        svc = get_probe_service()
        handle.log("INFO", f"正在探测 {env.env_ip}…")
        info = svc._probe_fastgpt_env_once(
            env.env_ip, env.login_info,
            getattr(env, "login_username", "") or "",
            getattr(env, "ssh_port", "") or "",
            getattr(env, "ssh_username", "") or "",
            getattr(env, "ssh_password", "") or "",
        )
        env.probe_status = info["status"]
        env.probed_at = _now()
        if info["status"] == "online":
            env.model_count = info.get("model_count")
            env.dataset_count = info.get("dataset_count")
            env.app_count = info.get("app_count")
            env.index_count = info.get("index_count")
            env.pod_version = info.get("pod_version") or env.pod_version or ""
            if info.get("pod_images"):
                env.pod_images = json.dumps(info["pod_images"], ensure_ascii=False)
        db.commit()
        handle.log("INFO", f"{env.env_ip} → {env.probe_status}")
        _emit_result(handle, "环境探测完成", {
            "success": True, "status": env.probe_status, "detail": info,
        })
    finally:
        db.close()


@router.post("/fastgpt-env-probe-refresh")
def fastgpt_env_probe_refresh(body: dict, db: Session = Depends(get_db),
                              user: dict = Depends(get_current_user)):
    env_id = (body or {}).get("env_id")
    if not env_id:
        raise HTTPException(status_code=422, detail="缺少 env_id")
    env = db.query(m.FastGPTEnv).get(int(env_id))
    if not env:
        raise HTTPException(status_code=404, detail="FastGPT 环境不存在")
    task_id = create_task(
        kind="env_probe_refresh",
        title=f"环境探测 · {env.env_ip}",
        target=env.env_ip or "",
        operator=user.get("name") or "",
    )
    start_callable_task(task_id, lambda h: _env_probe_refresh_job(env.id, h))
    return {"task_id": task_id}
