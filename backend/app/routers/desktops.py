"""桌面路由：CRUD + 生命周期 + exec（一次性/流式）+ ssh-keys 导入。"""
from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..desktops import service as svc
from ..schemas import DesktopCreate, ExecBody, SshKeysImportBody, TemplateBody

router = APIRouter(tags=["desktops"])


@router.get("/desktops")
def list_desktops(user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.list_desktops(db, user)


@router.post("/desktops", status_code=201)
def create_desktop(body: DesktopCreate, user: dict = Depends(get_current_user),
                   db: Session = Depends(get_db)):
    return svc.create_desktop(db, user, body.model_dump())


@router.get("/desktops/{desktop_id}")
def get_desktop(desktop_id: int, user: dict = Depends(get_current_user),
                db: Session = Depends(get_db)):
    return svc.get_desktop(db, user, desktop_id)


@router.post("/desktops/{desktop_id}/start")
def start_desktop(desktop_id: int, user: dict = Depends(get_current_user),
                  db: Session = Depends(get_db)):
    return svc.start_desktop(db, user, desktop_id)


@router.post("/desktops/{desktop_id}/stop")
def stop_desktop(desktop_id: int, user: dict = Depends(get_current_user),
                 db: Session = Depends(get_db)):
    return svc.stop_desktop(db, user, desktop_id)


@router.post("/desktops/{desktop_id}/restart")
def restart_desktop(desktop_id: int, user: dict = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    return svc.restart_desktop(db, user, desktop_id)


@router.delete("/desktops/{desktop_id}")
def delete_desktop(desktop_id: int, purge: bool = Query(False),
                   user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.delete_desktop(db, user, desktop_id, purge)


# ---------- exec ----------

@router.post("/desktops/{desktop_id}/exec")
def exec_command(desktop_id: int, body: ExecBody,
                 user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.exec_command(db, user, desktop_id, body.cmd, body.user,
                            stream=body.stream, timeout_sec=body.timeout_sec)


@router.get("/desktops/exec/{run_id}/stream")
def exec_stream(run_id: str, user: dict = Depends(get_current_user)):
    """text/plain 分块流：输出原样透传，末帧 `__EXIT__:{"exit_code":N,"duration_ms":M}`。"""
    return StreamingResponse(svc.exec_stream_async(run_id), media_type="text/plain")


@router.post("/desktops/exec/{run_id}/stop")
def exec_stop(run_id: str, user: dict = Depends(get_current_user)):
    return svc.exec_stop(run_id)


# ---------- ssh-keys ----------

@router.get("/desktops/{desktop_id}/ssh-keys")
def list_ssh_keys(desktop_id: int, user: dict = Depends(get_current_user),
                  db: Session = Depends(get_db)):
    return svc.list_ssh_keys(db, user, desktop_id)


@router.post("/desktops/{desktop_id}/ssh-keys")
def import_ssh_keys(desktop_id: int, body: SshKeysImportBody,
                    user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.import_ssh_keys(db, user, desktop_id, body.private_key,
                               body.public_key, body.filename)


# ---------- 命令模板 ----------

@router.get("/exec-templates")
def list_templates(user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.list_templates(db, user)


@router.post("/exec-templates", status_code=201)
def create_template(body: TemplateBody, user: dict = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    return svc.create_template(db, user, body.name, body.description, body.command)


@router.put("/exec-templates/{template_id}")
def update_template(template_id: int, body: TemplateBody,
                    user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.update_template(db, user, template_id, body.name, body.description, body.command)


@router.delete("/exec-templates/{template_id}")
def delete_template(template_id: int, user: dict = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    return svc.delete_template(db, user, template_id)
