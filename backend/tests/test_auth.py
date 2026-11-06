# -*- coding: utf-8 -*-
"""认证模块测试：登录 / 状态 / 改密 / JWT 机制 / 种子用户。"""
from app import models as m
from app.database import _hash_password


class TestLogin:
    def test_login_ok(self, client, db):
        u = m.User(username="t1", password_hash=_hash_password("p1"), name="测试员", role="user")
        db.add(u)
        db.commit()
        r = client.post("/api/auth/login", json={"username": "t1", "password": "p1"})
        assert r.status_code == 200
        body = r.json()
        assert body["success"] is True
        assert body["name"] == "测试员"
        assert body["role"] == "user"
        assert body["token"]

    def test_login_wrong_password(self, client, db):
        u = m.User(username="t2", password_hash=_hash_password("p1"), name="测试员2", role="user")
        db.add(u)
        db.commit()
        r = client.post("/api/auth/login", json={"username": "t2", "password": "bad"})
        assert r.status_code == 200
        assert r.json()["success"] is False

    def test_login_unknown_user(self, client):
        r = client.post("/api/auth/login", json={"username": "ghost", "password": "x"})
        assert r.json()["success"] is False

    def test_login_remember_flag_accepted(self, client, db):
        u = m.User(username="t3", password_hash=_hash_password("p1"), name="测试员3", role="user")
        db.add(u)
        db.commit()
        r = client.post("/api/auth/login", json={"username": "t3", "password": "p1", "remember": True})
        assert r.json()["success"] is True


class TestAuthStatus:
    def test_status_with_token(self, client, root_headers):
        r = client.get("/api/auth/status", headers=root_headers)
        assert r.status_code == 200
        body = r.json()
        assert body["loggedIn"] is True
        assert body["role"] == "root"

    def test_status_without_token(self, client):
        r = client.get("/api/auth/status")
        assert r.json() == {"loggedIn": False}


class TestChangePassword:
    def test_change_password_ok_and_relogin(self, client, db, user_headers):
        u = m.User(username="t4", password_hash=_hash_password("old"), name="测试员4", role="user")
        db.add(u)
        db.commit()
        from app.auth import create_token
        headers = {"Authorization": f"Bearer {create_token('t4', 'user', '测试员4')}"}
        r = client.post("/api/auth/change-password",
                        json={"old_password": "old", "new_password": "new123"}, headers=headers)
        assert r.json()["success"] is True
        # 旧密码失效、新密码可登录
        assert client.post("/api/auth/login", json={"username": "t4", "password": "old"}).json()["success"] is False
        assert client.post("/api/auth/login", json={"username": "t4", "password": "new123"}).json()["success"] is True

    def test_change_password_wrong_old(self, client, db):
        u = m.User(username="t5", password_hash=_hash_password("old"), name="测试员5", role="user")
        db.add(u)
        db.commit()
        from app.auth import create_token
        headers = {"Authorization": f"Bearer {create_token('t5', 'user', '测试员5')}"}
        r = client.post("/api/auth/change-password",
                        json={"old_password": "wrong", "new_password": "n"}, headers=headers)
        assert r.json()["success"] is False

    def test_change_password_requires_auth(self, client):
        r = client.post("/api/auth/change-password", json={"old_password": "a", "new_password": "b"})
        assert r.status_code == 401


class TestJwtMechanics:
    def test_protected_endpoint_401_without_token(self, client):
        # 资源管理 5 张表 2026-11-06 起免登录（契约见 tests/test_auth_surface.py）；
        # 这里改用仍在保护范围内的 mock / 定时任务配置验证"没有 token 就是 401"。
        assert client.get("/api/mock_models").status_code == 401
        assert client.post("/api/mock_models", json={}).status_code == 401
        assert client.get("/api/fastgpt_auto_update_configs/options").status_code == 401

    def test_list_readable_with_token(self, client, root_headers):
        """登进后即正常读（前端 axios 拦截器统一带 Bearer）。"""
        assert client.get("/api/bare_metals", headers=root_headers).status_code == 200

    def test_tampered_token_rejected(self, client):
        # 受保护端点：坏 token 不能降级成匿名放行（资源表的可选登录是另一码事）
        r = client.post("/api/mock_models", json={},
                        headers={"Authorization": "Bearer fake.token.here"})
        assert r.status_code == 401

    # 两个用例都用 app 自己校验时用的 jose 签发（本地环境没装 PyJWT，旧写法直接 ImportError
    # 静默失效），并且打受保护端点 —— 资源表对坏 token 是"当匿名处理"，不会 401。
    def test_expired_token_rejected(self, client):
        import time

        from jose import jwt as jose_jwt

        from app.config import settings
        token = jose_jwt.encode(
            {"sub": "21554", "role": "root", "name": "杨锦浩",
             "exp": int(time.time()) - 10},
            settings.jwt_secret, algorithm="HS256")
        r = client.post("/api/mock_models", json={}, headers={"Authorization": f"Bearer {token}"})
        assert r.status_code == 401

    def test_token_missing_sub_rejected(self, client):
        from jose import jwt as jose_jwt

        from app.config import settings
        token = jose_jwt.encode({"role": "root", "name": "x"},
                                settings.jwt_secret, algorithm="HS256")
        r = client.post("/api/mock_models", json={}, headers={"Authorization": f"Bearer {token}"})
        assert r.status_code == 401


class TestSeedUsers:
    def test_seed_users_exist(self, db):
        for username, name, role in [
            ("21554", "杨锦浩", "root"), ("44871", "潘李超", "admin"), ("94619", "白军强", "user"),
        ]:
            row = db.query(m.User).filter(m.User.username == username).first()
            assert row and row.name == name and row.role == role

    def test_seed_password_equals_username(self, client):
        r = client.post("/api/auth/login", json={"username": "94619", "password": "94619"})
        assert r.json()["success"] is True
