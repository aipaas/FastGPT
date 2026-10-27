# -*- coding: utf-8 -*-
"""模型探测 / FastGPT 模型配置适配层测试（全部 mock 外部 HTTP，不打真实环境）。"""
import json

from tests.conftest import make_model, make_fastgpt_env

from app.models import Model
from app.routers.model_config import (
    _build_model_data,
    _merge_p2t_config,
    _FASTGPT_TYPE_MAP,
)


def _async_ret(value):
    async def _w():
        return value
    return _w()


class TestProbeModel:
    """POST /api/model-probe：按类型构造 curl，解析 OpenAI 信封。"""

    def _probe(self, client, stdout, model_type="LLM"):
        from unittest.mock import patch
        from app.auth import create_token
        # /api/model-probe 现在要登录：它是“平台代跑 curl”，匿名可调等于拿平台当内网跳板
        headers = {"Authorization": f"Bearer {create_token('21554', 'root', '杨锦浩')}"}
        with patch("app.routers.model_config._run_curl", return_value=(0, stdout)):
            return client.post("/api/model-probe", json={
                "api": "http://10.0.0.1:30000/v1", "key": "sk-k",
                "model_name": "m", "model_type": model_type,
            }, headers=headers)

    def test_ok_json(self, client):
        assert self._probe(client, json.dumps({"choices": []})).json()["ok"] is True

    def test_non_json_response_counts_ok(self, client):
        assert self._probe(client, "pong").json()["ok"] is True

    def test_empty_response_fails(self, client):
        body = self._probe(client, "").json()
        assert body["ok"] is False
        assert "超时" in body["message"]

    def test_error_envelope(self, client):
        body = self._probe(client, json.dumps({"error": {"message": "bad key"}})).json()
        assert body["ok"] is False and body["message"] == "bad key"

    def test_embedding_probe(self, client):
        r = self._probe(client, json.dumps({"data": []}), model_type="embedding")
        assert r.json()["ok"] is True

    def test_rerank_probe(self, client):
        r = self._probe(client, json.dumps({"results": []}), model_type="rerank")
        assert r.json()["ok"] is True

    def test_p2t_probe(self, client):
        r = self._probe(client, '{"service": "mineru"}', model_type="p2t")
        assert r.json()["ok"] is True


class TestBuildModelData:
    def test_llm_payload(self):
        m = Model(model_type="LLM", model_name="qwen3", api="http://a:30000/v1/", key="sk-1")
        d = _build_model_data(m, "llm")
        assert d["requestUrl"] == "http://a:30000/v1/chat/completions"
        assert d["requestAuth"] == "sk-1"
        assert d["isActive"] is True
        assert d["config"]["maxContext"] == 16384
        # 未探测时不注入能力开关键
        assert "vision" not in d["config"]
        assert "functionCall" not in d["config"] and "toolChoice" not in d["config"]

    def test_llm_payload_applies_probed_caps(self):
        """能力探测结果自动覆盖 LLM 参数；unknown 的键不出现。"""
        m = Model(model_type="LLM", model_name="qwen3", api="http://a/v1", key="sk",
                  max_context=32768, max_tokens=4096, vision="yes",
                  function_call="no", reasoning="yes", reasoning_config="unknown",
                  audio="yes", video="no")
        cfg = _build_model_data(m, "llm")["config"]
        assert cfg["maxContext"] == 32768
        assert cfg["maxResponse"] == 4096
        assert cfg["quoteMaxToken"] == 16384  # min(max_context, 16384)
        assert cfg["vision"] is True
        assert cfg["functionCall"] is False
        assert cfg["toolChoice"] is False
        assert cfg["reasoning"] is True
        assert cfg["audio"] is True
        assert cfg["video"] is False
        assert "reasoningEffort" not in cfg  # unknown 不覆盖

    def test_llm_tool_call_cap_maps_to_tool_choice(self):
        """工具调用能力需同时写 toolChoice(新版运行时/页面开关)与 functionCall(兼容位)。"""
        cfg = _build_model_data(
            Model(model_type="LLM", model_name="qwen3", api="http://a/v1",
                  function_call="yes"), "llm")["config"]
        assert cfg["toolChoice"] is True
        assert cfg["functionCall"] is True

    def test_llm_quote_token_follows_small_context(self):
        cfg = _build_model_data(
            Model(model_type="LLM", model_name="s", api="http://a/v1", max_context=8192),
            "llm")["config"]
        assert cfg["maxContext"] == 8192 and cfg["quoteMaxToken"] == 8192

    def test_embedding_payload(self):
        d = _build_model_data(
            Model(model_type="embedding", model_name="e5", api="http://a:30000/v1"), "embedding")
        assert d["requestUrl"].endswith("/embeddings")
        assert d["config"]["maxToken"] == 8192

    def test_embedding_uses_probed_max_context(self):
        """embedding 的上限探测落在 max_context，需同步进 maxToken 并钳位 defaultToken。"""
        d = _build_model_data(
            Model(model_type="embedding", model_name="e5", api="http://a/v1",
                  max_context=512), "embedding")
        assert d["config"]["maxToken"] == 512
        assert d["config"]["defaultToken"] == 512

    def test_rerank_payload(self):
        d = _build_model_data(
            Model(model_type="rerank", model_name="r", api="http://a/v1"), "rerank")
        assert d["requestUrl"].endswith("/rerank")

    def test_rerank_uses_probed_max_tokens(self):
        d = _build_model_data(
            Model(model_type="rerank", model_name="r", api="http://a/v1",
                  max_tokens=6000), "rerank")
        assert d["config"]["maxToken"] == 6000

    def test_type_map(self):
        assert _FASTGPT_TYPE_MAP["LLM"] == "llm"


class TestMergeP2tConfig:
    def test_merges_only_custom_pdf_parse(self):
        current = {"fastgpt": {"systemEnv": {"customPdfParse": {"url": "old", "key": "k",
                                                               "keep": 1}},
                              "other": 1},
                   "fastgptPro": {"x": 2}}
        merged = _merge_p2t_config(current, "http://new:8080", "nk")
        pdf = merged["fastgpt"]["systemEnv"]["customPdfParse"]
        assert pdf == {"url": "http://new:8080", "key": "nk", "keep": 1}
        assert merged["fastgpt"]["other"] == 1 and merged["fastgptPro"]["x"] == 2

    def test_creates_missing_structure(self):
        merged = _merge_p2t_config({"fastgpt": {}}, "u", "k")
        assert merged["fastgpt"]["systemEnv"]["customPdfParse"] == {"url": "u", "key": "k"}

    def test_contract_change_returns_none(self):
        assert _merge_p2t_config({"unrelated": 1}, "u", "k") is None

    def test_non_dict_fastgpt_repaired(self):
        merged = _merge_p2t_config({"fastgpt": None, "fastgptPro": None}, "u", "k")
        assert merged["fastgpt"]["systemEnv"]["customPdfParse"]["url"] == "u"


class _FakeAdmin:
    """按 (method, path) 情景回放 _admin_request 的桩。"""

    def __init__(self, scenarios):
        self.calls = []
        self.scenarios = scenarios  # list[(match_fn, (payload, err))]

    async def __call__(self, ip, token, method, path, body=None):
        self.calls.append((method, path, body))
        for match, result in self.scenarios:
            if match(method, path, body):
                return result
        raise AssertionError(f"no scenario for {method} {path} {body}")


def _patch_admin(monkeypatch, fake):
    import app.routers.model_config as mc
    monkeypatch.setattr(mc, "_admin_request", fake)


def _login_ok(monkeypatch):
    import app.routers.model_config as mc
    monkeypatch.setattr(mc, "_get_fastgpt_token",
                        lambda ip, pw, **kwargs: _async_ret(("T0", None)))


class TestConfigModelFlavors:
    """当前契约（/api/core/ai/model/*，channelType=system）下的 create/update/错误冒泡。"""

    def _env(self, db):
        return make_fastgpt_env(db, env_ip="10.2.2.2", login_info="pw")

    def test_system_flavor_create_new_model(self, client, db, monkeypatch, root_headers):
        """模型不存在时走 POST create，探测能力随 modelData.config 下发。"""
        _login_ok(monkeypatch)
        fake = _FakeAdmin([
            (lambda m, p, b: p.startswith("/api/core/ai/model/config"),
             ({"models": []}, None)),
            (lambda m, p, b: p.endswith("/api/core/ai/model/create"), ({"modelId": "x1"}, None)),
        ])
        _patch_admin(monkeypatch, fake)
        model = make_model(db, model_type="LLM", model_name="m1", api="http://a/v1", key="sk-1",
                           vision="yes", function_call="yes")
        self._env(db)
        r = client.post("/api/fastgpt-model-config",
                        json={"fastgpt_ip": "10.2.2.2", "llm_id": model.id},
                        headers=root_headers)
        body = r.json()
        assert body["ok"] is True and body["errors"] == []
        creates = [c for c in fake.calls if c[1].endswith("/model/create")]
        assert creates and creates[0][0] == "POST"
        md = creates[0][2]["modelData"]
        assert md["model"] == "m1"
        assert md["config"]["vision"] is True and md["config"]["functionCall"] is True
        assert md["config"]["toolChoice"] is True
        # 结果消息附带本次自动应用的探测参数
        assert "按探测能力自动配置" in body["results"][0]

    def test_system_flavor_update_merges_detail(self, client, db, monkeypatch, root_headers):
        """已存在模型：detail 快照剪除 modelId/avatar/model 后与 requestUrl 合并；
        未探测时 detail 里的既有 config 原样保留。"""
        _login_ok(monkeypatch)
        detail_doc = {"modelId": "m-1", "avatar": "a", "model": "m1", "type": "llm",
                      "config": {"maxContext": 1}, "requestUrl": None, "requestAuth": None}
        fake = _FakeAdmin([
            (lambda m, p, b: p.startswith("/api/core/ai/model/config"),
             ({"models": [{"type": "llm", "model": "m1", "modelId": "m-1"}]}, None)),
            (lambda m, p, b: "/api/core/ai/model/detail" in p, (detail_doc, None)),
            (lambda m, p, b: p.endswith("/api/core/ai/model/update"), ({}, None)),
        ])
        _patch_admin(monkeypatch, fake)
        model = make_model(db, model_type="LLM", model_name="m1", api="http://a/v1", key="sk-1")
        self._env(db)
        r = client.post("/api/fastgpt-model-config",
                        json={"fastgpt_ip": "10.2.2.2", "llm_id": model.id},
                        headers=root_headers)
        assert r.json()["ok"] is True
        upd = [c for c in fake.calls if c[1].endswith("/model/update")]
        assert upd and upd[0][0] == "PUT"
        payload = upd[0][2]
        assert payload["modelId"] == "m-1"
        assert "modelId" not in payload["modelData"] and "model" not in payload["modelData"]
        assert payload["modelData"]["requestUrl"] == "http://a/v1/chat/completions"
        assert payload["modelData"]["requestAuth"] == "sk-1"
        # 未探测：detail 快照里原有 config 被保留合并
        assert payload["modelData"]["config"]["maxContext"] == 1

    def test_system_flavor_update_overlays_probed_caps(self, client, db, monkeypatch, root_headers):
        """已探测能力覆盖 detail 既有 config；未探到的键保持环境侧原值。"""
        _login_ok(monkeypatch)
        detail_doc = {"modelId": "m-1", "type": "llm",
                      "config": {"maxContext": 1, "vision": True, "maxTemperature": 2}}
        fake = _FakeAdmin([
            (lambda m, p, b: p.startswith("/api/core/ai/model/config"),
             ({"models": [{"type": "llm", "model": "m1", "modelId": "m-1"}]}, None)),
            (lambda m, p, b: "/api/core/ai/model/detail" in p, (detail_doc, None)),
            (lambda m, p, b: p.endswith("/api/core/ai/model/update"), ({}, None)),
        ])
        _patch_admin(monkeypatch, fake)
        model = make_model(db, model_type="LLM", model_name="m1", api="http://a/v1", key="sk-1",
                           max_context=32768, function_call="yes", reasoning="no")
        self._env(db)
        r = client.post("/api/fastgpt-model-config",
                        json={"fastgpt_ip": "10.2.2.2", "llm_id": model.id},
                        headers=root_headers)
        assert r.json()["ok"] is True
        cfg = [c for c in fake.calls if c[1].endswith("/model/update")][0][2]["modelData"]["config"]
        assert cfg["maxContext"] == 32768          # 探测值覆盖
        assert cfg["functionCall"] is True          # 新注入
        assert cfg["toolChoice"] is True            # 同上（新版运行时只认这个键）
        assert cfg["reasoning"] is False            # 探到 no 也明确覆盖
        assert cfg["vision"] is True                # 未探（空）→ 保留环境侧值
        assert cfg["maxTemperature"] == 2           # 非能力键不受影响

    def test_list_404_hint_bubbles(self, client, db, monkeypatch, root_headers):
        """list 接口 404 时带版本适配提示直接冒泡。"""
        _login_ok(monkeypatch)
        fake = _FakeAdmin([
            (lambda m, p, b: p.startswith("/api/core/ai/model/config"),
             (None, "接口不存在,目标环境可能不是本版本适配的 FastGPT")),
        ])
        _patch_admin(monkeypatch, fake)
        model = make_model(db, model_type="embedding", model_name="e1",
                           api="http://a/v1", key="sk-2")
        self._env(db)
        r = client.post("/api/fastgpt-model-config",
                        json={"fastgpt_ip": "10.2.2.2", "embedding_id": model.id},
                        headers=root_headers)
        assert r.status_code == 500
        assert "获取模型列表失败" in r.json()["detail"]

    def test_list_error_short_circuits(self, client, db, monkeypatch, root_headers):
        """list 报错（如登录态失效）时直接失败，不再发起后续请求。"""
        _login_ok(monkeypatch)
        fake = _FakeAdmin([
            (lambda m, p, b: p.startswith("/api/core/ai/model/config"),
             (None, "登录态失效,请确认环境「登录信息」(token invalid)")),
        ])
        _patch_admin(monkeypatch, fake)
        model = make_model(db, model_type="LLM", model_name="m1")
        self._env(db)
        r = client.post("/api/fastgpt-model-config",
                        json={"fastgpt_ip": "10.2.2.2", "llm_id": model.id},
                        headers=root_headers)
        assert r.status_code == 500
        assert "登录态失效" in r.json()["detail"]
        assert len(fake.calls) == 1

    def test_missing_env_rejected(self, client, db, root_headers):
        r = client.post("/api/fastgpt-model-config",
                        json={"fastgpt_ip": "9.9.9.9", "llm_id": None},
                        headers=root_headers)
        assert r.status_code == 400
        assert "不存在" in r.json()["detail"]

    def test_env_without_login_info_rejected(self, client, db, root_headers):
        make_fastgpt_env(db, env_ip="10.2.2.3", login_info="")
        r = client.post("/api/fastgpt-model-config",
                        json={"fastgpt_ip": "10.2.2.3", "llm_id": None},
                        headers=root_headers)
        assert r.status_code == 400
        assert "登录信息" in r.json()["detail"]

    def test_requires_auth(self, client, db):
        assert client.post("/api/fastgpt-model-config",
                           json={"fastgpt_ip": "10.2.2.2", "llm_id": None}).status_code == 401

    def test_nonexistent_model_id_returns_500_when_no_success(self, client, db, monkeypatch, root_headers):
        """全部模型都无效时（errors 非空且 results 为空）路由抛 500。"""
        _login_ok(monkeypatch)
        self._env(db)
        r = client.post("/api/fastgpt-model-config",
                        json={"fastgpt_ip": "10.2.2.2", "llm_id": 424242},
                        headers=root_headers)
        assert r.status_code == 500
        assert "LLM: 模型记录不存在" in r.json()["detail"]

    def test_partial_failure_reports_errors(self, client, db, monkeypatch, root_headers):
        """一个模型成功一个失败时 results/errors 并存；全失败则 500。"""
        _login_ok(monkeypatch)

        async def admin(ip, token, method, path, body=None):
            if "/api/core/ai/model/config" in path:
                return {"models": []}, None
            if "/create" in path and body["modelData"]["model"] == "bad1":
                return None, "boom"
            return {}, None

        import app.routers.model_config as mc
        monkeypatch.setattr(mc, "_admin_request", admin)
        e1 = make_model(db, model_type="LLM", model_name="ok1")
        e2 = make_model(db, model_type="embedding", model_name="bad1")
        self._env(db)
        r = client.post("/api/fastgpt-model-config",
                        json={"fastgpt_ip": "10.2.2.2",
                              "llm_id": e1.id, "embedding_id": e2.id},
                        headers=root_headers)
        body = r.json()
        assert body["ok"] is True
        assert any("LLM(ok1)" in s for s in body["results"])
        assert any("embedding" in s for s in body["errors"])

    def test_all_failed_returns_500(self, client, db, monkeypatch, root_headers):
        """所有模型都失败时（errors 非空且 results 为空）返回 500。"""
        _login_ok(monkeypatch)

        async def admin(ip, token, method, path, body=None):
            if "/api/core/ai/model/config" in path:
                return {"models": []}, None
            return None, "boom"

        import app.routers.model_config as mc
        monkeypatch.setattr(mc, "_admin_request", admin)
        e1 = make_model(db, model_type="LLM", model_name="f1")
        self._env(db)
        r = client.post("/api/fastgpt-model-config",
                        json={"fastgpt_ip": "10.2.2.2", "llm_id": e1.id},
                        headers=root_headers)
        assert r.status_code == 500
        assert "LLM: " in r.json()["detail"]


class TestConfigP2t:
    """p2t: 先读全量系统配置再合并写回;读写前缀随环境形态探测。"""

    def _env(self, db):
        return make_fastgpt_env(db, env_ip="10.2.2.2", login_info="pw")

    def _run(self, client, db, monkeypatch, root_headers, admin):
        import app.routers.model_config as mc
        monkeypatch.setattr(mc, "_admin_call", admin)
        p2t = make_model(db, model_type="p2t", model_name="mineru",
                         api="http://p:8080", key="pk")
        self._env(db)
        return client.post("/api/fastgpt-model-config",
                           json={"fastgpt_ip": "10.2.2.2", "p2t_id": p2t.id},
                           headers=root_headers)

    def test_p2t_success_uses_bff_prefix(self, client, db, monkeypatch, root_headers):
        """现网 BFF 只认 /api/admin/system/*（/api/proApi/* 在 BFF 上 404 NOT_FOUND）。"""
        _login_ok(monkeypatch)
        saved, calls = [], []

        async def admin(ip, token, method, path, body=None):
            calls.append((method, path))
            if path == "/api/admin/system/getConfig":
                return {"fastgpt": {"systemEnv": {"customPdfParse": {"url": "old", "key": "o"},
                                                 "openapiPrefix": "openapi"}},
                        "fastgptPro": {}}, 200, None
            if path == "/api/admin/system/updateConfig":
                saved.append(body)
                return {}, 200, None
            raise AssertionError(path)

        r = self._run(client, db, monkeypatch, root_headers, admin)
        assert r.json()["ok"] is True
        # 读写的都是 BFF 前缀，不再碰老 proApi 路径
        assert calls == [("GET", "/api/admin/system/getConfig"),
                         ("POST", "/api/admin/system/updateConfig")]
        assert saved[0]["fastgpt"]["systemEnv"]["customPdfParse"] == {
            "url": "http://p:8080", "key": "pk"}
        # 同段其余子键原样保留（整文档覆盖，不能冲掉其他系统配置）
        assert saved[0]["fastgpt"]["systemEnv"]["openapiPrefix"] == "openapi"

    def test_p2t_falls_back_to_pro_prefix_when_route_missing(
        self, client, db, monkeypatch, root_headers
    ):
        """纯 FastGPT 主应用形态：新前缀 404 → 换 /api/proApi 前缀，写也沿用同一前缀。"""
        _login_ok(monkeypatch)
        saved, calls = [], []

        async def admin(ip, token, method, path, body=None):
            calls.append((method, path))
            if path == "/api/admin/system/getConfig":
                return None, 404, "接口不存在,目标环境可能不是本版本适配的 FastGPT(...)"
            if path == "/api/proApi/admin/system/getConfig":
                return {"fastgpt": {"systemEnv": {}}, "fastgptPro": {}}, 200, None
            if path == "/api/proApi/admin/system/updateConfig":
                saved.append(body)
                return {}, 200, None
            raise AssertionError(path)

        r = self._run(client, db, monkeypatch, root_headers, admin)
        assert r.json()["ok"] is True
        assert calls == [("GET", "/api/admin/system/getConfig"),
                         ("GET", "/api/proApi/admin/system/getConfig"),
                         ("POST", "/api/proApi/admin/system/updateConfig")]
        assert saved[0]["fastgpt"]["systemEnv"]["customPdfParse"]["url"] == "http://p:8080"

    def test_p2t_auth_failure_does_not_try_other_prefix(
        self, client, db, monkeypatch, root_headers
    ):
        """鉴权失败换前缀也白搭 → 只打一次，错误直接冒泡。"""
        _login_ok(monkeypatch)
        calls = []

        async def admin(ip, token, method, path, body=None):
            calls.append((method, path))
            return None, 403, "无系统管理员权限,新版模型管理要求以 root 账号登录"

        r = self._run(client, db, monkeypatch, root_headers, admin)
        assert r.status_code == 500
        assert "root" in r.json()["detail"]
        assert calls == [("GET", "/api/admin/system/getConfig")]

    def test_p2t_contract_change_blocked(self, client, db, monkeypatch, root_headers):
        """getConfig 契约变更（无 fastgpt 键）时拒绝写入，防整文档冲空。"""
        _login_ok(monkeypatch)
        updates = []

        async def admin(ip, token, method, path, body=None):
            if path.endswith("getConfig"):
                return {"weird": 1}, 200, None
            if path.endswith("updateConfig"):
                updates.append(body)
                return {}, 200, None
            raise AssertionError(path)

        r = self._run(client, db, monkeypatch, root_headers, admin)
        assert r.status_code == 500
        assert "fastgpt/fastgptPro" in r.json()["detail"]
        assert updates == []

    def test_get_token_failure_500(self, client, db, monkeypatch, root_headers):
        import app.routers.model_config as mc
        monkeypatch.setattr(mc, "_get_fastgpt_token",
                            lambda ip, pw, **kwargs: _async_ret(("", "login fail")))
        self._env(db)
        r = client.post("/api/fastgpt-model-config",
                        json={"fastgpt_ip": "10.2.2.2", "llm_id": None},
                        headers=root_headers)
        assert r.status_code == 500
        assert "Token" in r.json()["detail"]
