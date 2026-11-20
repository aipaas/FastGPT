# -*- coding: utf-8 -*-
"""探测服务 / probes 路由 / 纯函数逻辑测试。"""
from unittest.mock import patch

from tests.conftest import make_model, make_hci, make_bare_metal, make_fastgpt_env, run_task

from app.probe_service import (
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
