"""桌面提供方路由：admin-only CRUD + 连通性测试 + 登录用户 options。"""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..desktops import service as svc
from ..schemas import DesktopProviderCreate, DesktopProviderUpdate

router = APIRouter(tags=["desktop-providers"])


@router.get("/desktop-providers")
def list_providers(user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.list_providers(db, user)


@router.post("/desktop-providers", status_code=201)
def create_provider(body: DesktopProviderCreate, user: dict = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    return svc.create_provider(db, user, body.model_dump())


@router.get("/desktop-providers/options")
def provider_options(user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    """登录用户可选提供方（创建桌面表单下拉）。"""
    return svc.provider_options(db)


@router.put("/desktop-providers/{provider_id}")
def update_provider(provider_id: int, body: DesktopProviderUpdate,
                    user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    return svc.update_provider(db, user, provider_id, body.model_dump())


@router.delete("/desktop-providers/{provider_id}")
def delete_provider(provider_id: int, user: dict = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    return svc.delete_provider(db, user, provider_id)


@router.post("/desktop-providers/{provider_id}/test")
def test_provider(provider_id: int, user: dict = Depends(get_current_user),
                  db: Session = Depends(get_db)):
    """连通性测试：executor.ping()（docker version 单发），返回 {ok, detail}。"""
    return svc.test_provider(db, user, provider_id)
