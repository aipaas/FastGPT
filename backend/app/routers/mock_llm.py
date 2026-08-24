import subprocess
import sys
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..auth import get_current_user
from .. import models as m

router = APIRouter()

# 内存进程字典：{config_id: subprocess.Popen}
_processes: dict[int, subprocess.Popen] = {}

MOCK_SCRIPT = str(Path(__file__).parent.parent.parent / "tools" / "mock_llm_server.py")


def _is_running(config_id: int) -> bool:
    proc = _processes.get(config_id)
    if proc is None:
        return False
    if proc.poll() is None:
        return True
    del _processes[config_id]
    return False


@router.get("/mock-llm/status/all")
def get_all_status(_: dict = Depends(get_current_user)):
    """查询所有运行中的 Mock Server 状态"""
    result = {}
    for cid in list(_processes.keys()):
        proc = _processes[cid]
        if proc.poll() is None:
            result[str(cid)] = {"running": True, "pid": proc.pid}
        else:
            del _processes[cid]
    return result


@router.get("/mock-llm/{config_id}/status")
def get_status(config_id: int, _: dict = Depends(get_current_user)):
    """查询单个 Mock Server 运行状态"""
    proc = _processes.get(config_id)
    if proc is None:
        return {"running": False}
    if proc.poll() is None:
        return {"running": True, "pid": proc.pid}
    del _processes[config_id]
    return {"running": False}


@router.post("/mock-llm/{config_id}/start")
def start_mock(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """启动 Mock Server 子进程"""
    config = db.query(m.MockModel).get(config_id)
    if not config:
        raise HTTPException(status_code=404, detail="Mock 配置不存在")

    # 已在运行则先停止
    if _is_running(config_id):
        _processes[config_id].terminate()
        try:
            _processes[config_id].wait(timeout=5)
        except subprocess.TimeoutExpired:
            _processes[config_id].kill()
        del _processes[config_id]

    try:
        proc = subprocess.Popen(
            [sys.executable, MOCK_SCRIPT, "--host", config.host, "--port", str(config.port)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        _processes[config_id] = proc
        return {"status": "started", "pid": proc.pid, "host": config.host, "port": config.port}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"启动失败: {e}")


@router.post("/mock-llm/{config_id}/stop")
def stop_mock(config_id: int, _: dict = Depends(get_current_user)):
    """停止 Mock Server 子进程"""
    if not _is_running(config_id):
        return {"status": "not_running"}
    proc = _processes[config_id]
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()
    del _processes[config_id]
    return {"status": "stopped"}
