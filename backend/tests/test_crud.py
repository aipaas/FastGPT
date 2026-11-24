# -*- coding: utf-8 -*-
"""资源 CRUD 测试：五类资源增删改查、options、三级权限边界、FK 清洗。"""
import pytest

from app.routers.crud import TABLE_CONFIG
from tests.conftest import (
    make_bare_metal, make_model, make_hci, make_fastgpt_env, make_database,
)


class TestBareMetalCrud:
    def test_list_empty(self, client, root_headers):
        assert client.get("/api/bare_metals", headers=root_headers).json() == []

    def test_create_and_list(self, client, admin_headers):
        r = client.post("/api/bare_metals", json={"ip_address": "10.0.0.9", "gpu_type": "H100"},
                        headers=admin_headers)
        assert r.status_code == 200
        body = r.json()
        assert body["ip_address"] == "10.0.0.9"
        assert body["creator"] == "潘李超"  # 自动填充当前用户
        assert client.get("/api/bare_metals", headers=admin_headers).json()[0]["gpu_type"] == "H100"

    def test_update(self, client, admin_headers, root_headers):
        r = client.post("/api/bare_metals", json={"ip_address": "10.0.0.10"}, headers=root_headers)
        rid = r.json()["id"]
        r = client.put(f"/api/bare_metals/{rid}", json={"ip_address": "10.0.0.11", "key": "k1"},
                       headers=admin_headers)
        assert r.status_code == 200
        assert r.json()["ip_address"] == "10.0.0.11"

    def test_delete(self, client, admin_headers):
        r = client.post("/api/bare_metals", json={"ip_address": "10.0.0.12"}, headers=admin_headers)
        rid = r.json()["id"]
        assert client.delete(f"/api/bare_metals/{rid}", headers=admin_headers).json()["success"] is True
        assert client.get("/api/bare_metals", headers=admin_headers).json() == []

    def test_delete_nonexistent_returns_success(self, client, admin_headers):
        assert client.delete("/api/bare_metals/99999", headers=admin_headers).json()["success"] is True

    def test_update_nonexistent_404(self, client, admin_headers):
        assert client.put("/api/bare_metals/99999", json={}, headers=admin_headers).status_code == 404

    def test_options(self, client, db, root_headers):
        make_bare_metal(db, ip="10.9.9.9")
        opts = client.get("/api/bare_metals/options", headers=root_headers).json()
        assert {"id": opts[0]["id"], "ip_address": "10.9.9.9"} in opts


class TestModelCrud:
    def test_create_model(self, client, user_headers):
        r = client.post("/api/models",
                        json={"model_type": "LLM", "model_name": "qwen2", "api": "http://x/v1"},
                        headers=user_headers)
        assert r.status_code == 200
        assert r.json()["creator"] == "白军强"

    def test_models_options_grouped_by_type(self, client, db, root_headers):
        make_model(db, model_type="LLM", model_name="a")
        make_model(db, model_type="embedding", model_name="b")
        opts = client.get("/api/models/options", headers=root_headers).json()
        assert set(opts.keys()) == {"LLM", "embedding"}
        assert opts["LLM"][0]["model_name"] == "a"

    def test_anonymous_crud_allowed(self, client):
        """资源管理免登录（2026-11-06）：匿名可增删改查，owner 用调用方给的值。"""
        r = client.post("/api/bare_metals",
                        json={"ip_address": "10.0.0.88", "creator": "匿名提交"})
        assert r.status_code == 200
        assert r.json()["creator"] == "匿名提交"
        rid = r.json()["id"]
        assert client.get("/api/bare_metals").json()[0]["ip_address"] == "10.0.0.88"
        assert client.put(f"/api/bare_metals/{rid}",
                          json={"ip_address": "10.0.0.89", "key": "k1"}).json()["ip_address"] == "10.0.0.89"
        assert client.delete(f"/api/bare_metals/{rid}").json()["success"] is True

    def test_anonymous_does_not_autofill_owner(self, client):
        """没有身份就没人可填：不能把 owner 写成空字符串以外的假名字。"""
        r = client.post("/api/bare_metals", json={"ip_address": "10.0.0.77"})
        assert r.status_code == 200
        assert not r.json().get("creator")

    def test_non_resource_tables_still_require_auth(self, client):
        """放开面只限 5 张资源表：mock_* 与定时任务配置仍然要登录。"""
        assert client.get("/api/mock_models").status_code == 401
        assert client.post("/api/mock_models", json={}).status_code == 401
        assert client.get("/api/fastgpt_auto_update_configs").status_code == 401
        assert client.get("/api/fastgpt_auto_update_configs/options").status_code == 401


class TestHciAndFastgptEnvAndDatabase:
    def test_hci_crud(self, client, admin_headers):
        r = client.post("/api/hci", json={"link": "https://10.1.1.5"}, headers=admin_headers)
        rid = r.json()["id"]
        assert r.json()["maintainer"] == "潘李超"
        assert client.put(f"/api/hci/{rid}", json={"link": "https://10.1.1.6"},
                          headers=admin_headers).json()["link"] == "https://10.1.1.6"
        assert client.delete(f"/api/hci/{rid}", headers=admin_headers).json()["success"] is True

    def test_fastgpt_env_crud(self, client, admin_headers, db):
        hci = make_hci(db, maintainer="潘李超")
        r = client.post("/api/fastgpt_envs",
                        json={"env_ip": "10.2.2.9", "login_info": "Admin@123", "hci_id": hci.id},
                        headers=admin_headers)
        assert r.status_code == 200
        assert r.json()["hci_id"] == hci.id
        assert client.get("/api/fastgpt_envs/options", headers=admin_headers).json()[0]["env_ip"] == "10.2.2.9"

    def test_database_crud(self, client, root_headers):
        r = client.post("/api/databases",
                        json={"db_type": "MySQL", "link": "mysql://10.3.3.9"}, headers=root_headers)
        assert r.status_code == 200
        assert r.json()["db_type"] == "MySQL"


class TestPermissionBoundary:
    """user 角色只能改自己创建/维护的记录；admin/root 全权。"""

    def test_user_can_modify_own_record(self, client, user_headers):
        r = client.post("/api/models", json={"model_type": "LLM", "model_name": "own"},
                        headers=user_headers)
        rid = r.json()["id"]
        assert client.put(f"/api/models/{rid}",
                          json={"model_type": "LLM", "model_name": "own2"},
                          headers=user_headers).status_code == 200

    def test_user_cannot_modify_others_record(self, client, admin_headers, user_headers):
        r = client.post("/api/models", json={"model_type": "LLM", "model_name": "admin-s"},
                        headers=admin_headers)
        rid = r.json()["id"]
        assert client.put(f"/api/models/{rid}", json={"model_type": "LLM"},
                          headers=user_headers).status_code == 403
        assert client.delete(f"/api/models/{rid}", headers=user_headers).status_code == 403

    def test_admin_can_modify_any_record(self, client, user_headers, admin_headers):
        r = client.post("/api/models", json={"model_type": "LLM"}, headers=user_headers)
        rid = r.json()["id"]
        assert client.put(f"/api/models/{rid}", json={"model_type": "LLM", "model_name": "x"},
                          headers=admin_headers).status_code == 200

    def test_user_cannot_set_owner_field(self, client, user_headers):
        """owner 字段非 root 不可指定，强制为当前用户名。"""
        r = client.post("/api/models", json={"model_type": "LLM", "creator": "别人"},
                        headers=user_headers)
        assert r.json()["creator"] == "白军强"

    def test_root_can_specify_creator(self, client, root_headers):
        r = client.post("/api/bare_metals", json={"ip_address": "10.5.5.5", "creator": "指派"},
                        headers=root_headers)
        assert r.json()["creator"] == "指派"


class TestFkCleaning:
    def test_fk_null_accepted(self, client, user_headers):
        r = client.post("/api/models",
                        json={"model_type": "LLM", "bare_metal_id": None}, headers=user_headers)
        assert r.status_code == 200
        assert r.json()["bare_metal_id"] is None

    def test_fk_empty_string_rejected_422(self, client, user_headers):
        """空字符串不是合法 int：pydantic 直接 422（前端需传 null 而非 ''）。"""
        r = client.post("/api/models",
                        json={"model_type": "LLM", "bare_metal_id": ""}, headers=user_headers)
        assert r.status_code == 422


class TestReadAuthSplit:
    """读路径鉴权契约：资源管理 5 张表免登录（2026-11-06 产品决定），其余表仍要登录。

    不逐个 endpoint 写断言 —— 正是那种写法当年漏掉了 list。这里按 TABLE_CONFIG 遍历：
    只有 RESOURCE_TABLES 里的表允许匿名读，其它任意一条变成匿名可读即视为回归。
    """

    RESOURCE_TABLES = {"bare_metals", "models", "hci", "fastgpt_envs", "databases"}
    OPTIONS_PATHS = [
        "/api/bare_metals/options",
        "/api/hci/options",
        "/api/fastgpt_envs/options",
        "/api/models/options",
    ]
    PROTECTED_OPTIONS_PATHS = ["/api/fastgpt_auto_update_configs/options"]

    @pytest.mark.parametrize("table", sorted(RESOURCE_TABLES))
    def test_resource_list_anonymous_ok(self, client, table):
        assert client.get(f"/api/{table}").status_code == 200

    @pytest.mark.parametrize("table", sorted(set(TABLE_CONFIG) - RESOURCE_TABLES))
    def test_list_anonymous_401(self, client, table):
        assert client.get(f"/api/{table}").status_code == 401

    @pytest.mark.parametrize("path", OPTIONS_PATHS)
    def test_resource_options_anonymous_ok(self, client, path):
        assert client.get(path).status_code == 200

    @pytest.mark.parametrize("path", PROTECTED_OPTIONS_PATHS)
    def test_options_anonymous_401(self, client, path):
        assert client.get(path).status_code == 401

    @pytest.mark.parametrize("table", sorted(TABLE_CONFIG))
    def test_list_ok_with_token(self, client, root_headers, table):
        """登录后可读：确认“加鉴权”没顺手把正常读取封掉。"""
        assert client.get(f"/api/{table}", headers=root_headers).status_code == 200


class TestCrudAudit:
    """资源增删改要出现在「操作审计」里：谁、什么时候、动了哪条记录。"""

    def _tasks(self, client, headers):
        return client.get("/api/tasks?limit=50", headers=headers).json()

    def test_create_is_audited(self, client, admin_headers):
        client.post("/api/bare_metals", json={"ip_address": "10.0.0.90"},
                    headers=admin_headers)
        rows = [r for r in self._tasks(client, admin_headers) if r["kind"] == "crud_create"]
        assert rows and rows[0]["title"] == "新增裸金属 · 10.0.0.90"
        assert rows[0]["operator"] == "潘李超" and rows[0]["status"] == "success"

    def test_update_records_changed_fields_only(self, client, admin_headers):
        rid = client.post("/api/bare_metals", json={"ip_address": "10.0.0.91"},
                          headers=admin_headers).json()["id"]
        client.put(f"/api/bare_metals/{rid}",
                   json={"ip_address": "10.0.0.91", "ssh_password": "secret-pw"},
                   headers=admin_headers)
        row = [r for r in self._tasks(client, admin_headers) if r["kind"] == "crud_update"][0]
        assert row["title"] == "修改裸金属 · 10.0.0.91"
        page = client.get(f"/api/tasks/{row['uid']}/log", headers=admin_headers).json()
        text = "\n".join(ev.get("message", "") for ev in page["events"])
        assert "改动字段" in text and "ssh_password" in text
        # 只记字段名：审计日志里不能出现凭证明文
        assert "secret-pw" not in text

    def test_delete_is_audited(self, client, admin_headers):
        rid = client.post("/api/mock_ldaps",
                          json={"name": "audit-ldap", "host": "127.0.0.1", "port": 18389,
                                "base_dn": "dc=example,dc=com",
                                "bind_dn": "cn=sync,dc=example,dc=com",
                                "bind_password": "pw"},
                          headers=admin_headers).json()["id"]
        client.delete(f"/api/mock_ldaps/{rid}", headers=admin_headers)
        row = [r for r in self._tasks(client, admin_headers) if r["kind"] == "crud_delete"][0]
        assert row["title"] == "删除 Mock LDAP · audit-ldap"

    def test_anonymous_mutation_is_recorded(self, client):
        """资源表免登录：匿名改动也要留痕，否则审计会有空档。"""
        client.post("/api/bare_metals", json={"ip_address": "10.0.0.92"})
        # 任务列表本身要登录（别把审计面板也放开成匿名可读）
        assert client.get("/api/tasks?limit=50").status_code == 401
        # 直接查库确认匿名操作已落任务表
        from app.database import SessionLocal
        from app import models as m
        s = SessionLocal()
        try:
            row = s.query(m.TaskRun).filter(m.TaskRun.kind == "crud_create").first()
            assert row is not None and row.operator == "匿名"
        finally:
            s.close()
