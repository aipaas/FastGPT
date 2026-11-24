from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..auth import get_current_user
from .. import models as m
from .. import mock_manager as mm
from ..task_runner import audit_action

router = APIRouter()


@router.get("/mock-llm/status/all")
def get_all_status(
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询所有 Mock 配置的真实运行状态（仅返回运行中的，契约与旧版一致）"""
    result = {}
    for cfg in db.query(m.MockModel).all():
        st = mm.status_mock(cfg)
        if st["running"]:
            result[str(cfg.id)] = st
    return result


@router.get("/mock-llm/{config_id}/status")
def get_status(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询单个 Mock Server 真实运行状态"""
    cfg = db.query(m.MockModel).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 配置不存在")
    return mm.status_mock(cfg)


@router.post("/mock-llm/{config_id}/start")
def start_mock(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """启动 Mock Server：就绪(/health)后才算成功，失败如实报错"""
    cfg = db.query(m.MockModel).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 配置不存在")
    with audit_action(
        kind="mock_llm_start",
        title=f"启动 Mock LLM · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            return mm.start_mock(cfg)
        except mm.MockError as e:
            raise HTTPException(status_code=e.status, detail=e.message)


@router.post("/mock-llm/{config_id}/stop")
def stop_mock(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """停止 Mock Server：通过 pidfile/进程扫描拿到真实 pid 再发信号"""
    cfg = db.query(m.MockModel).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 配置不存在")
    with audit_action(
        kind="mock_llm_stop",
        title=f"停止 Mock LLM · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            return mm.stop_mock(cfg)
        except mm.MockError as e:
            raise HTTPException(status_code=e.status, detail=e.message)
