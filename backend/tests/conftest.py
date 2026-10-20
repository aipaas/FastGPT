# -*- coding: utf-8 -*-
"""测试基建：独立 SQLite 测试库 + FastAPI TestClient。

要点：
- 通过环境变量在 app 导入前重定向 DATABASE_PATH，避免污染 ./data/env.db；
- 每个用例拿到独立会话，函数级回滚清场，互不污染；
- 提供三种登录身份（root/admin/user）与直接造数 helper。
"""
import os
import sys
from pathlib import Path

import pytest

# app.config 在 import 时读取 env，因此必须先设
BACKEND_DIR = Path(__file__).resolve().parents[1]
TEST_DB = BACKEND_DIR / "tests" / "_test_env.db"
if TEST_DB.exists():
    TEST_DB.unlink()
os.environ["DATABASE_PATH"] = str(TEST_DB)

sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402
from app.database import SessionLocal, engine, init_db, Base  # noqa: E402
from app import models as m  # noqa: E402
from app.auth import create_token  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def _init_database():
    init_db()  # 建表 + 迁移 + 种子用户
    yield
    engine.dispose()
    try:
        TEST_DB.unlink()
    except OSError:
        pass


@pytest.fixture()
def db():
    """函数级独立会话，用例结束清空业务表并重播种用户。"""
    s = SessionLocal()
    try:
        yield s
    finally:
        s.rollback()
        for table in reversed(Base.metadata.sorted_tables):
            s.execute(table.delete())
        s.commit()
        s.close()
        # 清场会删掉 users，重新同步种子用户（幂等）
        from app.database import seed_users
        seed_users()


@pytest.fixture()
def client(db):
    """TestClient，依赖注入的 get_db 换成测试会话（生成器函数，与原依赖同形）。"""
    from app.main import app
    from app.database import get_db

    def _override():
        yield db

    app.dependency_overrides[get_db] = _override
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.pop(get_db, None)


# ---------------------------------------------------------------- 登录身份

def _auth_headers(username: str, role: str, name: str) -> dict:
    """与真实登录一致：sub=工号，name=姓名（owner 字段以姓名填充）。"""
    return {"Authorization": f"Bearer {create_token(username, role, name)}"}


@pytest.fixture()
def root_headers():
    return _auth_headers("21554", "root", "杨锦浩")


@pytest.fixture()
def admin_headers():
    return _auth_headers("44871", "admin", "潘李超")


@pytest.fixture()
def user_headers():
    return _auth_headers("94619", "user", "白军强")


# ---------------------------------------------------------------- 造数 helper

def make_bare_metal(db, ip="10.0.0.1", creator="94619", creator_name="白军强", **kw):
    row = m.BareMetal(ip_address=ip, creator=creator_name, key="key", gpu_type="A100", **kw)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def make_model(db, model_type="LLM", model_name="test-llm", api="http://10.0.0.1:30000/v1",
               key="sk-test", creator="白军强", **kw):
    row = m.Model(model_type=model_type, model_name=model_name, api=api, key=key,
                  creator=creator, **kw)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def make_hci(db, link="https://10.1.1.1", maintainer="白军强", **kw):
    row = m.HCI(link=link, maintainer=maintainer, architecture="x86_64", **kw)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def make_fastgpt_env(db, env_ip="10.2.2.2", maintainer="白军强", login_info="Admin@123", **kw):
    row = m.FastGPTEnv(env_ip=env_ip, login_info=login_info, maintainer=maintainer, **kw)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def make_database(db, link="mysql://10.3.3.3:3306", maintainer="白军强", **kw):
    row = m.Database(db_type="MySQL", db_version="8.0", link=link,
                     maintainer=maintainer, **kw)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def make_mock_model(db, port=18081, name="mock-llm", **kw):
    row = m.MockModel(name=name, host="0.0.0.0", port=port, creator="白军强", **kw)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row
