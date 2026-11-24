"""平台级能力：Agent 配置（工具/CLI/超时）与开放 API。

两块东西放在一起的原因：外部系统调用平台时，第一件要知道的是"这台机器能不能跑 agent"，
第二件才是建任务。配置口径与内部功能同源（`app.agent_settings`），不会出现
"界面显示已安装、外部调用却报未安装"的分叉。

鉴权：
- `/api/platform/*` 走平台登录（JWT），供界面与内部系统使用；
- `/api/open/*` 走 API Key（`X-API-Key: abk_...`，也接受 `Authorization: Bearer abk_...`），
  供外部系统调用。密钥只存 SHA-256，明文仅在创建时返回一次。
"""

from __future__ import annotations

import hashlib
import secrets

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import agent_settings
from .. import models as m
from ..auth import get_current_user
from ..database import get_db
from ..task_runner import audit_event
from tools import code_review_runner as cr
from tools.agent_review import ensure_settings
from tools.scan_runtime import now

from .code_review import ReviewAgentUpdate

router = APIRouter()

API_KEY_PREFIX = "abk_"


def _hash_key(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _key_from_request(request: Request) -> str:
    raw = (request.headers.get("X-API-Key") or "").strip()
    if raw:
        return raw
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        candidate = auth[7:].strip()
        # 只有带 abk_ 前缀的才当 API Key，避免把普通 JWT 误判成密钥
        if candidate.startswith(API_KEY_PREFIX):
            return candidate
    return ""


def require_api_key(request: Request, db: Session = Depends(get_db)) -> m.ApiKey:
    raw = _key_from_request(request)
    if not raw:
        raise HTTPException(status_code=401, detail="缺少 X-API-Key")
    row = (db.query(m.ApiKey)
           .filter(m.ApiKey.key_hash == _hash_key(raw), m.ApiKey.enabled == 1)
           .first())
    if not row:
        raise HTTPException(status_code=401, detail="API Key 无效或已吊销")
    row.last_used_at = now()
    db.commit()
    return row


# ---------------------------------------------------------------- 平台侧（JWT）

@router.get("/platform/agent")
def get_platform_agent(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    return agent_settings.payload(ensure_settings(db))


@router.put("/platform/agent")
def update_platform_agent(
    payload: ReviewAgentUpdate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    cfg = ensure_settings(db)
    data = payload.model_dump(exclude_unset=True)
    out = agent_settings.apply_update(db, cfg, data, user.get("name", ""))
    audit_event(kind="platform_agent_update",
                title="修改平台 Agent 配置",
                target="agent",
                operator=user.get("name") or "",
                detail=("改动字段：" + ", ".join(sorted(data))) if data else "")
    return out


@router.get("/platform/agent/detect")
def detect_platform_agent(
    tool: str = Query("claude", pattern="^(claude|csc)$"),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    return agent_settings.detect(db, tool)


# ---- SF-FastGPT 部署后授权：授权平台配置（HMAC 身份 + 申请默认参数）----

class LicenseSettingUpdate(BaseModel):
    enabled: int | None = None
    base_url: str | None = None
    platform_type: str | None = None
    platform_key: str | None = None
    session_cookie: str | None = None
    product: str | None = None
    version: str | None = None
    customer: str | None = None
    duration_months: int | None = None
    max_users: str | None = None
    max_apps: str | None = None
    max_datasets: str | None = None
    feature_sso: int | None = None
    feature_pay: int | None = None
    feature_custom_templates: int | None = None
    feature_dataset_enhance: int | None = None
    feature_batch_eval: int | None = None
    feature_ha: int | None = None


@router.get("/platform/license")
def get_license_setting(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    from .. import license_settings
    return license_settings.payload(license_settings.ensure_settings(db))


@router.put("/platform/license")
def update_license_setting(
    payload: LicenseSettingUpdate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    from .. import license_settings
    cfg = license_settings.ensure_settings(db)
    data = payload.model_dump(exclude_unset=True)
    out = license_settings.apply_update(db, cfg, data, user.get("name", ""))
    audit_event(kind="license_setting_update",
                title="修改授权平台配置",
                target="license",
                operator=user.get("name") or "",
                detail=("改动字段：" + ", ".join(sorted(data))) if data else "")
    return out


class ApiKeyCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)


def _api_key_payload(row: m.ApiKey) -> dict:
    return {
        "id": row.id,
        "name": str(row.name or ""),
        "prefix": str(row.prefix or ""),
        "enabled": int(row.enabled or 0),
        "created_at": str(row.created_at or ""),
        "creator": str(row.creator or ""),
        "last_used_at": str(row.last_used_at or ""),
    }


@router.get("/platform/api-keys")
def list_api_keys(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    rows = db.query(m.ApiKey).order_by(m.ApiKey.id.desc()).all()
    return [_api_key_payload(row) for row in rows]


@router.post("/platform/api-keys")
def create_api_key(
    payload: ApiKeyCreate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    raw = API_KEY_PREFIX + secrets.token_urlsafe(32)
    row = m.ApiKey(name=payload.name.strip(), prefix=raw[:12], key_hash=_hash_key(raw),
                   enabled=1, created_at=now(), creator=str(user.get("name") or ""))
    db.add(row)
    db.commit()
    db.refresh(row)
    audit_event(kind="api_key_create",
                title=f"新增 API Key · {row.name}",
                target=row.name or "",
                operator=user.get("name") or "",
                detail=f"前缀：{row.prefix}…（明文只在创建时返回一次）")
    # 明文只在此刻返回一次：列表接口永远不会再给出完整密钥
    return {**_api_key_payload(row), "key": raw}


@router.delete("/platform/api-keys/{key_id}")
def delete_api_key(key_id: int, db: Session = Depends(get_db),
                   user: dict = Depends(get_current_user)):
    row = db.get(m.ApiKey, key_id)
    if not row:
        raise HTTPException(status_code=404, detail="API Key 不存在")
    # 任务上的绑定一并解除，避免留下指向已删除密钥的孤儿 id
    db.query(m.ScanConfig).filter(m.ScanConfig.api_key_id == key_id).update(
        {"api_key_id": None}, synchronize_session=False)
    name = row.name or ""
    db.delete(row)
    db.commit()
    audit_event(kind="api_key_delete",
                title=f"删除 API Key · {name}",
                target=name,
                operator=user.get("name") or "",
                detail="引用它的检视任务已解除绑定")
    return {"success": True}


# ---------------------------------------------------------------- 开放侧（API Key）

@router.get("/open/agent")
def open_agent(
    check: bool = Query(False, description="true 时真跑一次登录态冒烟（较慢）"),
    db: Session = Depends(get_db),
    key: m.ApiKey = Depends(require_api_key),
):
    """平台 agent 能力：工具、CLI 路径、是否可用；check=true 时附带登录态探测。"""
    out = agent_settings.payload(ensure_settings(db))
    out["installed"] = bool(out["detected_path"])
    out["login"] = None
    if check:
        probe = agent_settings.check(db)
        out["login"] = {"ok": bool(probe["reachable"]), "detail": str(probe["detail"] or "")}
    return out


def _review_config_payload(cfg: m.ScanConfig) -> dict:
    return {
        "id": cfg.id,
        "name": str(cfg.name or ""),
        "repo_name": str(cfg.repo_name or ""),
        "scan_branch": str(cfg.scan_branch or ""),
        "enabled": int(cfg.enabled or 0),
        "agent_tool": str(cfg.agent_tool or "claude"),
        "api_key_id": cfg.api_key_id,
    }


@router.get("/open/review/configs")
def open_review_configs(db: Session = Depends(get_db), key: m.ApiKey = Depends(require_api_key)):
    """外部可触发的 review 任务清单；config_id 直接用于建执行。"""
    rows = (db.query(m.ScanConfig)
            .filter(m.ScanConfig.pipeline_code == cr.PIPELINE_CODE)
            .order_by(m.ScanConfig.id).all())
    return [_review_config_payload(row) for row in rows]


class OpenReviewTaskCreate(BaseModel):
    config_id: int | None = Field(default=None, description="优先按任务配置触发")
    repo_name: str | None = Field(default=None, description="没有 config_id 时按仓名匹配唯一任务")
    branch: str | None = Field(default=None, description="可选：仓名匹配时再用分支消歧")
    diff_local: int | None = Field(default=None, ge=0, le=1)
    diff_upstream: int | None = Field(default=None, ge=0, le=1)
    run: bool = Field(default=True, description="false=只建任务不启动")
    force: bool = Field(default=False, description="true=同一窗口已扫描成功也强制重跑")


def _resolve_config(db: Session, payload: OpenReviewTaskCreate) -> m.ScanConfig:
    if payload.config_id is not None:
        cfg = db.get(m.ScanConfig, payload.config_id)
        if not cfg or str(cfg.pipeline_code) != cr.PIPELINE_CODE:
            raise HTTPException(status_code=404, detail=f"review 任务配置 {payload.config_id} 不存在")
        return cfg
    if not payload.repo_name:
        raise HTTPException(status_code=422, detail="config_id 与 repo_name 至少提供一个")
    query = (db.query(m.ScanConfig)
             .filter(m.ScanConfig.pipeline_code == cr.PIPELINE_CODE,
                     m.ScanConfig.repo_name == payload.repo_name))
    if payload.branch:
        query = query.filter(m.ScanConfig.scan_branch == payload.branch)
    rows = query.order_by(m.ScanConfig.id).all()
    if not rows:
        raise HTTPException(status_code=404, detail=f"没有匹配的 review 任务配置：{payload.repo_name}")
    if len(rows) > 1:
        raise HTTPException(
            status_code=409,
            detail=f"仓 {payload.repo_name} 有多个分支任务，请指定 branch 或直接用 config_id："
                   f"{[row.id for row in rows]}")
    return rows[0]


def _task_payload(task: m.I18nScanTask) -> dict:
    return {
        "id": task.id,
        "task_no": str(task.task_no or ""),
        "config_id": task.config_id,
        "repo_name": str(task.repo_name or ""),
        "scan_branch": str(task.scan_branch or ""),
        "status": str(task.status or ""),
        "stage": str(task.stage or ""),
        "progress": int(task.progress or 0),
        "issue_count": int(task.issue_count or 0),
        "trigger": str(task.trigger or ""),
        "base_commit": str(task.base_commit or ""),
        "head_commit": str(task.commit_hash or ""),
        "error_message": str(task.error_message or ""),
        "created_at": str(task.created_at or ""),
        "started_at": str(task.started_at or ""),
        "finished_at": str(task.finished_at or ""),
    }


@router.post("/open/review/tasks")
def trigger_review_task(
    payload: OpenReviewTaskCreate,
    db: Session = Depends(get_db),
    key: m.ApiKey = Depends(require_api_key),
):
    """外部触发一次 review：建任务并按需启动，返回 task_id 供轮询。"""
    cfg = _resolve_config(db, payload)
    if cfg.api_key_id and int(cfg.api_key_id) != int(key.id):
        raise HTTPException(status_code=403, detail="该任务绑定了其他 API Key，不能由此密钥触发")
    try:
        task = cr.create_review_task(
            db, config_id=cfg.id, trigger=f"open:{key.name or key.prefix}",
            branch=payload.branch, diff_local=payload.diff_local,
            diff_upstream=payload.diff_upstream, creator=f"api-key:{key.name or key.prefix}",
            force=payload.force,
        )
    except cr.ReviewSkip as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if payload.run:
        cr.start_review_task(task.id)
    return _task_payload(task)


@router.get("/open/review/tasks/{task_id}")
def get_open_review_task(task_id: int, db: Session = Depends(get_db),
                         key: m.ApiKey = Depends(require_api_key)):
    task = db.get(m.I18nScanTask, task_id)
    if not task or str(task.pipeline_code) != cr.PIPELINE_CODE:
        raise HTTPException(status_code=404, detail="review 任务不存在")
    return _task_payload(task)
