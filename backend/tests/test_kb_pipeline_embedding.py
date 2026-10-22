# -*- coding: utf-8 -*-
"""按仓选择平台 embedding 模型（#2）：_embedding_args 参数拼装 + _resolve_embedding_model 解析。

不发网络、不跑 gitnexus：_embedding_args 是纯函数（吃 cfg + 已解析的 Model），
_resolve_embedding_model 只查 DB。用 SimpleNamespace 造轻量 cfg，避免依赖完整流水线。
"""
from types import SimpleNamespace

from tools import kb_pipeline as kp
from app.config import settings
from app import models as m


def _make_model(db, model_type="embedding", model_name="bge-m3", api="http://10.0.0.1:8000/v1", key="sk-emb"):
    row = m.Model(model_type=model_type, model_name=model_name, api=api, key=key, creator="测试")
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _cfg(embeddings_enabled=1, embedding_model_id=None):
    return SimpleNamespace(embeddings_enabled=embeddings_enabled,
                           embedding_model_id=embedding_model_id)


def _model(api="http://10.0.0.1:8000/v1", name="bge-m3", key="sk-emb"):
    return SimpleNamespace(api=api, model_name=name, key=key)


class TestEmbeddingArgs:
    def test_per_repo_model_produces_openai_compat_args(self):
        args, env = kp._embedding_args(_cfg(), _model())
        assert "--embeddings" in args
        i = args.index("--embedding-base-url")
        assert args[i + 1] == "http://10.0.0.1:8000/v1"
        assert "--embedding-model" in args and args[args.index("--embedding-model") + 1] == "bge-m3"
        assert "--embedding-auth-token" in args
        assert args[args.index("--embedding-auth-token") + 1] == "sk-emb"
        assert env == {}

    def test_per_repo_model_without_key_omits_token(self):
        args, _ = kp._embedding_args(_cfg(), _model(key=""))
        assert "--embedding-auth-token" not in args
        assert "--embedding-base-url" in args

    def test_falls_back_to_global_settings(self, monkeypatch):
        monkeypatch.setattr(settings, "kb_embedding_base_url", "http://global:9000/v1")
        monkeypatch.setattr(settings, "kb_embedding_model", "global-embed")
        monkeypatch.setattr(settings, "kb_embedding_api_key", "sk-global")
        monkeypatch.setattr(settings, "kb_embedding_dims", 1024)
        args, _ = kp._embedding_args(_cfg(), None)
        assert args[args.index("--embedding-base-url") + 1] == "http://global:9000/v1"
        assert args[args.index("--embedding-model") + 1] == "global-embed"
        assert args[args.index("--embedding-auth-token") + 1] == "sk-global"
        assert args[args.index("--embedding-dims") + 1] == "1024"

    def test_local_onnx_when_no_endpoint(self, monkeypatch):
        monkeypatch.setattr(settings, "kb_embedding_base_url", "")
        monkeypatch.setattr(settings, "kb_embedding_device", "cpu")
        args, _ = kp._embedding_args(_cfg(), None)
        assert "--embeddings" in args
        assert "--embedding-base-url" not in args
        assert args[args.index("--embedding-device") + 1] == "cpu"

    def test_disabled_returns_empty(self):
        args, env = kp._embedding_args(_cfg(embeddings_enabled=0), _model())
        assert args == []
        assert env == {}


class TestResolveEmbeddingModel:
    def test_returns_embedding_row(self, db):
        emb = _make_model(db, model_type="embedding", model_name="bge-m3")
        got = kp._resolve_embedding_model(db, _cfg(embedding_model_id=emb.id))
        assert got is not None and got.id == emb.id

    def test_wrong_type_returns_none(self, db):
        llm = _make_model(db, model_type="LLM", model_name="gpt")
        assert kp._resolve_embedding_model(db, _cfg(embedding_model_id=llm.id)) is None

    def test_missing_row_returns_none(self, db):
        assert kp._resolve_embedding_model(db, _cfg(embedding_model_id=999999)) is None

    def test_no_id_returns_none(self, db):
        assert kp._resolve_embedding_model(db, _cfg(embedding_model_id=None)) is None

    def test_disabled_returns_none(self, db):
        emb = _make_model(db, model_type="embedding")
        assert kp._resolve_embedding_model(db, _cfg(embeddings_enabled=0, embedding_model_id=emb.id)) is None
