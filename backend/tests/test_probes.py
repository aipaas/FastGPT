# -*- coding: utf-8 -*-
"""探测服务 / probes 路由 / 纯函数逻辑测试。"""
import asyncio
import hashlib
from unittest.mock import Mock, patch

import requests

from tests.conftest import make_model, make_hci, make_bare_metal, make_fastgpt_env, run_task

from app.probe_service import (
    _fg_login,
    _login_fastgpt,
    _parse_token_limits,
    _NA_KEYS_OF,
    _int_of,
    CAP_KEYS,
)


class TestParseTokenLimits:
    def test_vllm_style(self):
        ctx, mx = _parse_token_limits(
            "This model's maximum context length is 32768 tokens")
        assert (ctx, mx) == (32768, None)

    def test_openai_completion_style(self):
        ctx, mx = _parse_token_limits(
            "max_completion_tokens is too large: 100000000.This model supports at most 64000 completion tokens.")
        assert mx == 64000

    def test_tei_style(self):
        ctx, _ = _parse_token_limits(
            '{"error":"Inputs must have less than 8192 tokens. Given: 4000001"}')
        assert ctx == 8192

    def test_no_match(self):
        assert _parse_token_limits("unrelated error") == (None, None)

    def test_both_values(self):
        ctx, mx = _parse_token_limits(
            "context length (32000 tokens) exceeded; supports at most 8000 tokens")
        assert ctx == 32000 and mx == 8000


class TestHelpers:
    def test_na_keys_by_type(self):
        assert _NA_KEYS_OF("embedding") == CAP_KEYS
        assert _NA_KEYS_OF("rerank") == CAP_KEYS
        assert _NA_KEYS_OF("p2t") == CAP_KEYS
        assert _NA_KEYS_OF("LLM") == ()
        assert _NA_KEYS_OF("llm") == ()
        assert _NA_KEYS_OF("") == ()

    def test_int_of(self):
        assert _int_of("12") == 12
        assert _int_of("") is None
        assert _int_of(None) is None
        assert _int_of("abc") is None


class TestFgLoginCompatChain:
    """FastGPT 管理员登录：新老镜像口令都试，只在口令被拒时换候选。"""

    @staticmethod
    def _resp(payload):
        r = Mock()
        r.json.return_value = payload
        return r

    @staticmethod
    def _sha(pwd: str) -> str:
        return hashlib.sha256(pwd.encode()).hexdigest()

    def test_falls_back_to_new_default(self):
        pre = self._resp({"data": {"code": "c1"}})
        rejected = self._resp({"data": {}})
        ok = self._resp({"data": {"token": "tok"}})
        with patch("app.probe_service.requests.get", return_value=pre), \
             patch("app.probe_service.requests.post",
                   side_effect=[rejected, ok]) as post:
            assert _fg_login("https://10.0.0.1:19443", "Admin@123") == "fastgpt_token=tok"
        tried = [c.kwargs["json"]["password"] for c in post.call_args_list]
        assert tried == [self._sha("Admin@123"), self._sha("123456")]

    def test_stops_when_first_password_works(self):
        pre = self._resp({"data": {"code": "c1"}})
        ok = self._resp({"data": {"token": "tok"}})
        with patch("app.probe_service.requests.get", return_value=pre), \
             patch("app.probe_service.requests.post", return_value=ok) as post:
            assert _fg_login("https://10.0.0.1:19443", "123456") == "fastgpt_token=tok"
        assert post.call_count == 1

    def test_network_error_does_not_switch_password(self):
        with patch("app.probe_service.requests.get",
                   side_effect=requests.RequestException("boom")), \
             patch("app.probe_service.requests.post") as post:
            assert _fg_login("https://10.0.0.1:19443", "Admin@123") == ""
        post.assert_not_called()

    def test_empty_password_uses_default_chain(self):
        pre = self._resp({"data": {"code": "c1"}})
        ok = self._resp({"data": {"token": "tok"}})
        with patch("app.probe_service.requests.get", return_value=pre), \
             patch("app.probe_service.requests.post", return_value=ok) as post:
            assert _fg_login("https://10.0.0.1:19443", "") == "fastgpt_token=tok"
        tried = [c.kwargs["json"]["password"] for c in post.call_args_list]
        assert tried == [self._sha("Admin@123")]

    def test_login_fastgpt_reports_the_exact_hit(self):
        """口令校验要知道到底是哪个口令登得上，_login_fastgpt 不能借兼容链。"""
        pre = self._resp({"data": {"code": "c1"}})
        rejected = self._resp({"data": {}})
        ok = self._resp({"data": {"token": "tok"}})
        with patch("app.probe_service.requests.get", return_value=pre), \
             patch("app.probe_service.requests.post",
                   side_effect=[rejected, ok]) as post:
            cookie, hit = _login_fastgpt(
                "https://10.0.0.1:19443", "root", ["stale", "Admin@123", "123456"])
        assert (cookie, hit) == ("fastgpt_token=tok", "Admin@123")
        tried = [c.kwargs["json"]["password"] for c in post.call_args_list]
        assert tried == [self._sha("stale"), self._sha("Admin@123")]

    def test_login_fastgpt_network_error_stops(self):
        """环境连不上时不再逐个换口令（否则会把不可达误报成口令错）。"""
        with patch("app.probe_service.requests.get",
                   side_effect=requests.RequestException("boom")), \
             patch("app.probe_service.requests.post") as post:
            assert _login_fastgpt("https://10.0.0.1:19443", "root", ["a", "b"]) == ("", "")
        post.assert_not_called()


class TestProbesRoutes:
    def test_status_requires_login(self, client):
        """模型 key 与资产清单全部从这一条口子里出来，匿名可读即回归。"""
        assert client.get("/api/probes/status").status_code == 401

    def test_status_shape(self, client, db, root_headers):
        make_model(db, model_type="LLM", model_name="m1")
        make_hci(db)
        make_bare_metal(db)
        make_fastgpt_env(db)
        body = client.get("/api/probes/status", headers=root_headers).json()
        assert set(body.keys()) == {"models", "hci", "bare_metals", "fastgpt_envs"}
        assert body["models"][0]["model_name"] == "m1"
        assert body["models"][0]["probe_status"] == ""
        assert body["hci"][0]["probe_status"] == ""

    def test_trigger_unknown_kind_400(self, client, root_headers):
        r = client.post("/api/probes/trigger", params={"kind": "nope"}, headers=root_headers)
        assert r.status_code in (400, 422, 500)

    def test_capabilities_endpoint(self, client, db):
        row = make_model(db, model_type="LLM", model_name="cap")
        r = client.get(f"/api/probes/capabilities/models/{row.id}")
        assert r.status_code in (200, 404)  # 无数据时允许 404


class TestFastGPTPasswordProbe:
    """每 1 分钟的 FastGPT 管理员口令校验：只认 Admin@123 / 123456 两种默认口令。

    背景：环境重新部署后口令会在两种默认值之间切换，而 login_info 靠人改、
    环境探测 30 分钟才一轮，期间模型配置/知识库迁移会一直登录失败。
    """

    @staticmethod
    def _stub_net(monkeypatch, working_password):
        """屏蔽掉网络层：端口永远可达、只有 working_password 能登录。"""
        import app.probe_service as ps

        monkeypatch.setattr(ps, "_tcp_probe", lambda host, port, timeout=5.0: (True, ""))
        monkeypatch.setattr(ps, "_pick_fastgpt_base",
                            lambda ip, timeout=8.0: f"https://{ip}:19443")

        def fake_login(root, username, passwords):
            for pwd in passwords:
                if pwd == working_password:
                    return "cookie", pwd
            return "", ""

        monkeypatch.setattr(ps, "_login_fastgpt", fake_login)
        return ps

    def test_stale_password_is_corrected(self, db, monkeypatch):
        ps = self._stub_net(monkeypatch, "123456")
        env = make_fastgpt_env(db, env_ip="10.2.2.9", login_info="Admin@123")
        asyncio.run(ps.ProbeService().probe_fastgpt_passwords())
        db.refresh(env)
        assert env.login_info == "123456"
        assert env.login_check_detail == "已自动更正为 123456"
        assert env.login_checked_at

    def test_working_custom_password_is_kept(self, db, monkeypatch):
        """登记的自定义口令能用就不动，避免把非默认口令抹成默认值。"""
        ps = self._stub_net(monkeypatch, "mypwd")
        env = make_fastgpt_env(db, env_ip="10.2.2.9", login_info="mypwd")
        asyncio.run(ps.ProbeService().probe_fastgpt_passwords())
        db.refresh(env)
        assert env.login_info == "mypwd"
        assert env.login_check_detail == "正常"

    def test_user_prefixed_login_keeps_username(self, db, monkeypatch):
        """login_info 写成 "user:pwd" 时，回写只换口令，不把用户名抹掉。"""
        ps = self._stub_net(monkeypatch, "123456")
        env = make_fastgpt_env(db, env_ip="10.2.2.9", login_info="root:Admin@123")
        asyncio.run(ps.ProbeService().probe_fastgpt_passwords())
        db.refresh(env)
        assert env.login_info == "root:123456"
        assert env.login_check_detail == "已自动更正为 123456"

    def test_unreachable_env_keeps_password(self, db, monkeypatch):
        import app.probe_service as ps

        monkeypatch.setattr(ps, "_tcp_probe", lambda host, port, timeout=5.0: (False, "refused"))
        env = make_fastgpt_env(db, env_ip="10.2.2.9", login_info="Admin@123")
        asyncio.run(ps.ProbeService().probe_fastgpt_passwords())
        db.refresh(env)
        assert env.login_info == "Admin@123"
        assert env.login_check_detail == "管理端不可达"

    def test_repeated_failure_backs_off(self, db, monkeypatch):
        """两种默认口令都试不上 → 退避期内不再每分钟敲登录接口。"""
        ps = self._stub_net(monkeypatch, "never-matches")
        env = make_fastgpt_env(db, env_ip="10.2.2.9", login_info="Admin@123")
        svc = ps.ProbeService()
        for _ in range(ps.PASSWORD_BACKOFF_AFTER_FAILS):
            asyncio.run(svc.probe_fastgpt_passwords())
        assert svc._password_on_backoff(env.id) is True

        asyncio.run(svc.probe_fastgpt_passwords())
        db.refresh(env)
        assert env.login_check_detail == "两种默认口令均登录失败"


class TestConfigModelsBatch:
    """一键配置批量接口：_config_model 返回 (err, channel_id) 二元组的解包契约。

    回归背景：渠道化改造把 _config_model 的返回值从标量 err 改成 (err, channel_id)，
    批量接口没跟着解包，成功时 (None, channel_id) 真值元组被当成 err——
    页面把 [null, 3205] 渲染成 ",3205"，7 个实际成功的模型全被误报失败。
    """

    def test_success_unpacks_tuple_and_reports_channel_id(self, client, db, root_headers, monkeypatch):
        """成功时返回 (None, channel_id) 真值元组——批量接口必须解包，不能当 err。"""
        import app.routers.model_config as mc

        async def fake_token(ip, password):
            return "tok", None

        async def fake_config(ip, token, row, mtype):
            return None, 3205

        async def fake_p2t(ip, token, row):
            return None

        monkeypatch.setattr(mc, "_get_fastgpt_token", fake_token)
        monkeypatch.setattr(mc, "_config_model", fake_config)
        monkeypatch.setattr(mc, "_config_p2t", fake_p2t)
        env = make_fastgpt_env(db, env_ip="10.2.2.9", login_info="pw")
        make_model(db, model_type="LLM", model_name="m1", probe_status="online")
        make_model(db, model_type="p2t", model_name="p1", probe_status="online")

        body, task, _ = run_task(client, "/api/fastgpt-config-models-batch",
                                 json={"env_id": env.id}, headers=root_headers)
        assert task["status"] == "success"
        assert body["configured"] == 2 and body["failed"] == 0
        by_name = {x["model"]: x for x in body["results"]}
        assert by_name["m1"]["ok"] is True and by_name["m1"]["channel_id"] == 3205
        assert by_name["p1"]["ok"] is True and by_name["p1"]["channel_id"] is None

    def test_failure_reports_error_string(self, client, db, root_headers, monkeypatch):
        """失败时 (err, None) 要取标量 err 上报，不能把二元组塞进 results。"""
        import app.routers.model_config as mc

        async def fake_token(ip, password):
            return "tok", None

        async def fake_config(ip, token, row, mtype):
            return "boom", None

        monkeypatch.setattr(mc, "_get_fastgpt_token", fake_token)
        monkeypatch.setattr(mc, "_config_model", fake_config)
        env = make_fastgpt_env(db, env_ip="10.2.2.9", login_info="pw")
        make_model(db, model_type="embedding", model_name="e1", probe_status="online")

        body, task, _ = run_task(client, "/api/fastgpt-config-models-batch",
                                 json={"env_id": env.id}, headers=root_headers)
        assert task["status"] == "success"
        assert body["failed"] == 1 and body["configured"] == 0
        assert body["results"][0]["error"] == "boom"

    def test_stale_registered_password_falls_back_and_writes_back(
            self, client, db, root_headers, monkeypatch):
        """登记口令过期时批量入口也走兼容链，并把试出的真实口令回写 login_info。

        回归背景：手工「配置模型」已走 _get_token_with_fallback，批量入口却直接调
        _get_fastgpt_token，导致同一环境手工能配、一键批量报「账号或密码错误」。
        """
        import app.routers.model_config as mc

        async def fake_token(ip, password):
            if password == "Admin@123":
                return "tok", None
            return "", "FastGPT 管理员登录失败(账号或密码错误)。"

        async def fake_config(ip, token, row, mtype):
            return None, 1

        monkeypatch.setattr(mc, "_get_fastgpt_token", fake_token)
        monkeypatch.setattr(mc, "_config_model", fake_config)
        env = make_fastgpt_env(db, env_ip="10.2.2.9", login_info="123456")
        make_model(db, model_type="LLM", model_name="m1", probe_status="online")

        body, task, _ = run_task(client, "/api/fastgpt-config-models-batch",
                                 json={"env_id": env.id}, headers=root_headers)
        assert task["status"] == "success"
        assert body["configured"] == 1 and body["failed"] == 0
        db.expire_all()
        assert env.login_info == "Admin@123"
