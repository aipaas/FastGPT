from datetime import datetime, timedelta, timezone
from fastapi import HTTPException, Request
from jose import jwt, JWTError
from .config import settings

ALGORITHM = "HS256"


def create_token(username: str, role: str, name: str, expire_minutes: int | None = None) -> str:
    minutes = expire_minutes or settings.jwt_expire_minutes
    expire = datetime.now(timezone.utc) + timedelta(minutes=minutes)
    return jwt.encode(
        {"sub": username, "role": role, "name": name, "exp": expire},
        settings.jwt_secret,
        algorithm=ALGORITHM,
    )


def _decode_token(request: Request) -> dict | None:
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return None
    try:
        payload = jwt.decode(auth[7:], settings.jwt_secret, algorithms=[ALGORITHM])
        username = payload.get("sub", "")
        if not username:
            return None
        return {
            "username": username,
            "role": payload.get("role", "user"),
            "name": payload.get("name", ""),
        }
    except JWTError:
        return None


def get_current_user(request: Request) -> dict:
    user = _decode_token(request)
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    return user


def get_optional_user(request: Request) -> dict | None:
    return _decode_token(request)
