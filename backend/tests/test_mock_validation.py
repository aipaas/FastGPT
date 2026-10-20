# -*- coding: utf-8 -*-
"""Mock 配置 CRUD 与字段校验测试（六类 Mock 表的契约层，不启动真实进程）。"""
import pytest

from tests.conftest import make_mock_model


class TestMockModelValidation:
    def test_create_mock_model(self, client, user_headers):
        r = client.post("/api/mock_models",
                        json={"name": "m1", "host": "0.0.0.0", "port": 18081},
                        headers=user_headers)
        assert r.status_code == 200
        assert r.json()["reasoning_mode"] == "none"

    def test_invalid_reasoning_mode_rejected(self, client, user_headers):
        r = client.post("/api/mock_models",
                        json={"name": "m2", "port": 18082, "reasoning_mode": "bogus"},
                        headers=user_headers)
        assert r.status_code == 400
        assert "思考形态" in r.json()["detail"]

    def test_valid_reasoning_modes_accepted(self, client, user_headers):
        for i, mode in enumerate(("none", "reasoning_content", "reasoning", "think_tag")):
            r = client.post("/api/mock_models",
                            json={"name": f"m-{mode}", "port": 18100 + i,
                                  "reasoning_mode": mode},
                            headers=user_headers)
            assert r.status_code == 200, r.text

    def test_update_reasoning_mode_hot_apply_path(self, client, user_headers, db, monkeypatch):
        """更新思考形态时走 apply_runtime_reasoning（实例级热更新钩子）。"""
        called = []
        from app import mock_manager as mm
        monkeypatch.setattr(mm, "apply_runtime_reasoning", lambda row: called.append(row.id))
        r = client.post("/api/mock_models", json={"name": "m3", "port": 18083},
                        headers=user_headers)
        rid = r.json()["id"]
        r = client.put(f"/api/mock_models/{rid}",
                       json={"name": "m3", "port": 18083, "reasoning_mode": "reasoning"},
                       headers=user_headers)
        assert r.status_code == 200
        assert called == [rid]


class TestMockHostPortUniqueness:
    def test_duplicate_host_port_rejected(self, client, user_headers):
        body = {"name": "a", "host": "0.0.0.0", "port": 18500}
        assert client.post("/api/mock_models", json=body, headers=user_headers).status_code == 200
        r = client.post("/api/mock_models", json={**body, "name": "b"}, headers=user_headers)
        assert r.status_code == 400
        assert "IP:端口" in r.json()["detail"]

    def test_cross_table_port_allowed(self, client, user_headers):
        """同 (host, port) 在不同 Mock 表各自可用（不跨表防重）。"""
        assert client.post("/api/mock_models", json={"name": "x", "port": 18600},
                           headers=user_headers).status_code == 200
        assert client.post("/api/mock_tools", json={"name": "y", "port": 18600},
                           headers=user_headers).status_code == 200

    def test_update_to_conflicting_port_rejected(self, client, user_headers):
        c = client.post("/api/mock_models", json={"name": "a", "port": 18700},
                        headers=user_headers).json()
        client.post("/api/mock_models", json={"name": "b", "port": 18701},
                    headers=user_headers)
        r = client.put(f"/api/mock_models/{c['id']}", json={"name": "a", "port": 18701},
                       headers=user_headers)
        assert r.status_code == 400

    def test_update_same_row_keeps_port(self, client, user_headers):
        c = client.post("/api/mock_models", json={"name": "a", "port": 18702},
                        headers=user_headers).json()
        r = client.put(f"/api/mock_models/{c['id']}", json={"name": "a2", "port": 18702},
                       headers=user_headers)
        assert r.status_code == 200


class TestMockToolValidation:
    def test_mcp_http_both_off_rejected(self, client, user_headers):
        r = client.post("/api/mock_tools",
                        json={"name": "t", "port": 18800, "enable_mcp": False, "enable_http": False},
                        headers=user_headers)
        assert r.status_code == 400
        assert "至少开启一个" in r.json()["detail"]

    def test_invalid_mcp_auth_rejected(self, client, user_headers):
        r = client.post("/api/mock_tools",
                        json={"name": "t", "port": 18801, "mcp_auth": "digest"},
                        headers=user_headers)
        assert r.status_code == 400

    def test_valid_mcp_auth_accepted(self, client, user_headers):
        for i, auth in enumerate(("none", "bearer", "basic")):
            assert client.post("/api/mock_tools",
                               json={"name": f"t{auth}", "port": 18810 + i, "mcp_auth": auth},
                               headers=user_headers).status_code == 200


class TestMockFileValidation:
    def test_empty_token_rejected(self, client, user_headers):
        r = client.post("/api/mock_files",
                        json={"name": "f", "port": 18900, "auth_token": "  "},
                        headers=user_headers)
        assert r.status_code == 400
        assert "Bearer Token" in r.json()["detail"]

    def test_bad_preview_url_rejected(self, client, user_headers):
        r = client.post("/api/mock_files",
                        json={"name": "f", "port": 18901, "preview_url_base": "ftp://x"},
                        headers=user_headers)
        assert r.status_code == 400
        assert "previewURL" in r.json()["detail"]

    def test_valid_file_config_accepted(self, client, user_headers):
        r = client.post("/api/mock_files",
                        json={"name": "f", "port": 18902, "auth_token": "t",
                              "preview_url_base": "https://10.0.0.1:9998"},
                        headers=user_headers)
        assert r.status_code == 200


class TestMockLdapValidation:
    def test_bad_base_dn_rejected(self, client, user_headers):
        for bad in ("", "example.com", "dc=onlyone"):
            r = client.post("/api/mock_ldaps",
                            json={"name": "l", "port": 19010, "base_dn": bad},
                            headers=user_headers)
            assert r.status_code == 400, bad
            assert "base_dn" in r.json()["detail"]

    def test_bind_dn_must_under_base_dn(self, client, user_headers):
        r = client.post("/api/mock_ldaps",
                        json={"name": "l", "port": 19011,
                              "base_dn": "dc=example,dc=com",
                              "bind_dn": "cn=sync,dc=other,dc=com"},
                        headers=user_headers)
        assert r.status_code == 400
        assert "bind_dn" in r.json()["detail"]

    def test_user_count_range(self, client, user_headers):
        for bad in (-1, 100001):
            r = client.post("/api/mock_ldaps",
                            json={"name": "l", "port": 19012, "user_count": bad},
                            headers=user_headers)
            assert r.status_code == 400

    def test_org_depth_range(self, client, user_headers):
        """org_depth 合法范围 1~8；0 会被 or 默认值兜底为 3（视为未填）。"""
        r = client.post("/api/mock_ldaps",
                        json={"name": "l", "port": 19013, "org_depth": 9},
                        headers=user_headers)
        assert r.status_code == 400
        assert "org_depth" in r.json()["detail"]
        # 边界合法值
        assert client.post("/api/mock_ldaps",
                           json={"name": "l", "port": 19033, "org_depth": 8},
                           headers=user_headers).status_code == 200

    def test_valid_ldap_config_accepted(self, client, user_headers):
        r = client.post("/api/mock_ldaps",
                        json={"name": "l", "port": 19014,
                              "base_dn": "dc=example,dc=com",
                              "bind_dn": "cn=sync,dc=example,dc=com",
                              "user_count": 100, "org_depth": 3},
                        headers=user_headers)
        assert r.status_code == 200


class TestMockDingtalkValidation:
    def _post(self, client, user_headers, **over):
        body = {"name": "d", "port": 19100}
        body.update(over)
        return client.post("/api/mock_dingtalks", json=body, headers=user_headers)

    def test_user_dept_count_range(self, client, user_headers):
        assert self._post(client, user_headers, port=19101, user_count=100001).status_code == 400
        assert self._post(client, user_headers, port=19102, dept_count=501).status_code == 400
        assert self._post(client, user_headers, port=19103, dept_depth=7).status_code == 400

    def test_ratio_range(self, client, user_headers):
        for key in ("multi_dept_ratio", "inactive_ratio", "error_rate"):
            for bad in (-0.1, 1.5):
                assert self._post(client, user_headers, port=19110, **{key: bad}).status_code == 400

    def test_page_size_rules(self, client, user_headers):
        """page_size 1~200（0 会 or 默认 20 视为未填），max_page_size 1~1000。"""
        assert self._post(client, user_headers, port=19121, page_size=201).status_code == 400
        r = self._post(client, user_headers, port=19122, page_size=50, max_page_size=20)
        assert r.status_code == 400 and "不能大于" in r.json()["detail"]
        # 边界合法值
        assert self._post(client, user_headers, port=19123, page_size=200,
                          max_page_size=200).status_code == 200

    def test_require_token_needs_app_key(self, client, user_headers):
        r = self._post(client, user_headers, port=19130, require_token=True, app_key="  ")
        assert r.status_code == 400
        assert "app_key" in r.json()["detail"]

    def test_latency_range(self, client, user_headers):
        assert self._post(client, user_headers, port=19140, latency_ms=60001).status_code == 400

    def test_valid_dingtalk_accepted(self, client, user_headers):
        r = self._post(client, user_headers, port=19150, user_count=50, dept_count=5,
                       require_token=True, app_key="k", app_secret="s")
        assert r.status_code == 200

    def test_delete_running_mock_requires_stop(self, client, user_headers, db, monkeypatch):
        """删除 Mock 配置需先 teardown 托管实例；实例在跑且报错时删除被 409 拦截。"""
        from app import mock_manager as mm

        row = make_mock_model(db, port=19200, name="busy")
        monkeypatch.setattr(
            mm, "teardown_kind",
            lambda cfg, kind: (_ for _ in ()).throw(mm.MockError(status=409, message="实例运行中")))
        r = client.delete(f"/api/mock_models/{row.id}", headers=user_headers)
        assert r.status_code == 409
