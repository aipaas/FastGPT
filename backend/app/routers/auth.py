from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from ..database import get_db, _hash_password
from ..auth import create_token, get_current_user, get_optional_user
from ..config import settings
from ..schemas import LoginRequest, ChangePasswordRequest
from ..models import User
from ..task_runner import audit_event

router = APIRouter()


@router.post("/login")
def login(body: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.username == body.username).first()
    if not user or user.password_hash != _hash_password(body.password):
        return {"success": False, "message": "账号或密码错误"}
    minutes = settings.jwt_remember_expire_minutes if body.remember else settings.jwt_expire_minutes
    token = create_token(user.username, user.role, user.name, minutes)
    return {"success": True, "token": token, "name": user.name, "role": user.role}


@router.get("/status")
def auth_status(user: dict | None = Depends(get_optional_user)):
    if user:
        return {"loggedIn": True, "username": user["username"], "name": user["name"], "role": user["role"]}
    return {"loggedIn": False}


@router.post("/logout")
def logout():
    return {"success": True}


@router.post("/change-password")
def change_password(body: ChangePasswordRequest, user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    db_user = db.query(User).filter(User.username == user["username"]).first()
    if not db_user:
        return {"success": False, "message": "用户不存在"}
    if db_user.password_hash != _hash_password(body.old_password):
        return {"success": False, "message": "旧密码错误"}
    db_user.password_hash = _hash_password(body.new_password)
    db.commit()
    # 审计只记「改了密码」，不落任何明文/哈希
    audit_event(
        kind="user_password_update",
        title="修改密码",
        target=user["username"],
        operator=user.get("name") or "",
    )
    return {"success": True, "message": "密码修改成功"}
