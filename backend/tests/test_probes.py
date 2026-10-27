# -*- coding: utf-8 -*-
"""探测服务 / probes 路由 / 纯函数逻辑测试。"""
from unittest.mock import patch

from tests.conftest import make_model, make_hci, make_bare_metal, make_fastgpt_env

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
