# -*- coding: utf-8 -*-
"""Mock OAuth2（FastGPT SSO OAuth2 登录验证）：配置 CRUD 与展示类接口。

实例的启停要真的拉子进程，这里只覆盖不依赖外部动作的部分：建表/校验/列表/授权 URL。
"""
from app import models as m


def _create(client, headers, **kw):
    body = {"name": "oauth2 测试", "host": "127.0.0.1", "port": 19077, **kw}
    return client.post("/api/mock_oauth2s", json=body, headers=headers)


class TestMockOAuth2Crud:
    def test_create_defaults(self, client, user_headers, db):
        r = _create(client, user_headers)
        assert r.status_code == 200, r.text
        row = r.json()
        assert row["client_id"] == "fastgpt-qa"
        assert row["port"] == 19077
        assert row["keep_running"] in (True, 1)
        # 默认用户 JSON 已规范化成紧凑格式
        assert "qa-user" in row["users_json"]

        listed = client.get("/api/mock_oauth2s", headers=user_headers).json()
        assert [x["id"] for x in listed] == [row["id"]]

    def test_users_json_must_be_valid(self, client, user_headers):
        r = _create(client, user_headers, users_json="{not json")
        assert r.status_code == 422

    def test_users_json_must_be_non_empty_list(self, client, user_headers):
        r = _create(client, user_headers, users_json="[]")
        assert r.status_code == 422

    def test_host_port_unique(self, client, user_headers):
        assert _create(client, user_headers).status_code == 200
        dup = _create(client, user_headers, name="另一个")
        assert dup.status_code in (400, 409, 422)

    def test_requires_auth(self, client):
        assert client.get("/api/mock_oauth2s").status_code == 401


class TestMockOAuth2Helpers:
    def test_status_all_empty(self, client, user_headers):
        # 契约与其它 mock 一致：只返回「运行中」的实例，key 是配置 id
        assert client.get("/api/mock-oauth2s/status/all",
                          headers=user_headers).json() == {}

    def test_authorize_url_contains_client_and_user(self, client, user_headers, db):
        row = _create(client, user_headers,
                      client_id="cid-1", default_user="qa-user-2").json()
        r = client.get(f"/api/mock-oauth2s/{row['id']}/authorize-url",
                       headers=user_headers)
        assert r.status_code == 200
        url = r.json().get("url") or r.json().get("authorize_url") or ""
        assert "cid-1" in url
        assert "user=qa-user-2" in url

    def test_unknown_config_404(self, client, user_headers):
        assert client.get("/api/mock-oauth2s/99999/authorize-url",
                          headers=user_headers).status_code == 404

    def test_params_expose_protocol_not_users(self, client, user_headers, db):
        row = _create(client, user_headers, port=19078).json()
        data = client.get(f"/api/mock-oauth2s/{row['id']}/params",
                          headers=user_headers).json()
        # FastGPT SSO 的六项参数（与 fastgpt-sso 的 env 名对齐）
        assert data["OAUTH2_CLIENT_ID"] == "fastgpt-qa"
        assert data["OAUTH2_AUTHORIZE_URL"].endswith("/oauth/authorize")
        assert "users_json" not in data
