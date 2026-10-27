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
        # 读路径也纳入鉴权（原断言“list 不要求登录”已作废）：crud 表含 ssh_password / 模型 key
        assert client.get("/api/bare_metals").status_code == 401
        assert client.get("/api/fastgpt_envs/options").status_code == 401
        assert client.post("/api/bare_metals", json={}).status_code == 401

    def test_list_readable_with_token(self, client, root_headers):
        """登进后即正常读（前端 axios 拦截器统一带 Bearer）。"""
        assert client.get("/api/bare_metals", headers=root_headers).status_code == 200

    def test_tampered_token_rejected(self, client):
        r = client.post("/api/bare_metals", json={},
                        headers={"Authorization": "Bearer fake.token.here"})
        assert r.status_code == 401

    def test_expired_token_rejected(self, client):
        import jwt as pyjwt
        from app.config import settings
        import time
        token = pyjwt.encode(
            {"sub": "21554", "role": "root", "name": "杨锦浩",
             "exp": int(time.time()) - 10},
            settings.jwt_secret, algorithm="HS256")
        r = client.post("/api/bare_metals", json={}, headers={"Authorization": f"Bearer {token}"})
        assert r.status_code == 401

    def test_token_missing_sub_rejected(self, client):
        import jwt as pyjwt
        from app.config import settings
        token = pyjwt.encode({"role": "root", "name": "x"},
                             settings.jwt_secret, algorithm="HS256")
        r = client.post("/api/bare_metals", json={}, headers={"Authorization": f"Bearer {token}"})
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
