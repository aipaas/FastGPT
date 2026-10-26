# -*- coding: utf-8 -*-
"""流水线细分阶段（phase）与 embedding 探活。

phase 是界面把"同步中"拆成 克隆/子模块/探活/全量或增量索引 的唯一数据来源，
因此阶段序列与探活的成功/降级/失败三条路径都须固定住。
不发网络、不跑 git：git 与 urlopen 全部打桩。
"""
import json
import types
import urllib.error

import pytest

from app.config import settings
from tools import kb_pipeline as kp


class FakeLog:
    def __init__(self):
        self.lines = []

    def log(self, level, message):
        self.lines.append((level, message))

    def has(self, needle):
        return any(needle in m for _lv, m in self.lines)


def _cfg(**kw):
    base = dict(name="repo-a", branch="main", repo_url="git@example.com:a/b.git",
                checkout_dir="", include_pro=True, embeddings_enabled=1, embedding_model_id=0)
    base.update(kw)
    return types.SimpleNamespace(**base)


def _model(api="http://emb:9/v1", key="sk-1", name="bge-m3"):
    return types.SimpleNamespace(api=api, key=key, model_name=name, model_type="embedding")


@pytest.fixture()
def managed(monkeypatch, tmp_path):
    """已存在的受管检出：只观察 phase 与 git 调用序列（本地 HEAD 落后→走完整同步）。"""
    data_dir = tmp_path / "kb"
    checkout = data_dir / "checkouts" / "repo-a"
    (checkout / ".git").mkdir(parents=True)
    (checkout / ".gitmodules").write_text('[submodule "FastGPT"]\npath = FastGPT\n', encoding="utf-8")
    monkeypatch.setattr(kp, "_kb_data_dir", lambda: data_dir)
    monkeypatch.setattr(kp, "_checkout_dir", lambda _cfg: checkout)
    calls = []

    def fake_git(args, cwd=None, timeout=300):
        calls.append(list(args))
        return "abcdef1234567890" if "rev-parse" in " ".join(args) else ""

    monkeypatch.setattr(kp, "_git", fake_git)
    # 本地 HEAD 与远端不同 → head_changed，走 reset + submodule 全量同步
    monkeypatch.setattr(kp, "_git_safe", lambda args, cwd=None: (
        "1111111111111" if "rev-parse" in " ".join(args) else
        "160000 commit abc123\tFastGPT" if "ls-tree" in " ".join(args) else ""))
    monkeypatch.setattr(kp, "_ensure_worktree_intact", lambda _c, _l: False)
    monkeypatch.setattr(kp, "_verify_submodules", lambda _c, _l: False)
    return checkout, calls


@pytest.fixture()
def idle_managed(managed, monkeypatch):
    """同一检出但本地 HEAD 已对齐远端：子模块在位时应走快路径。"""
    checkout, calls = managed
    monkeypatch.setattr(kp, "_git_safe", lambda args, cwd=None: (
        "abcdef1234567890" if "rev-parse" in " ".join(args) else
        "160000 commit abc123\tFastGPT" if "ls-tree" in " ".join(args) else ""))
    calls.clear()
    return checkout, calls


class TestGitSyncPhases:
    def test_fetch_path_sequence(self, managed):
        checkout, calls = managed
        phases = []
        head, partial, path, repaired = kp._phase_git_sync(_cfg(), FakeLog(), on_phase=phases.append)
        assert phases == ["fetching", "fetched", "submodule_check"]
        assert head == "abcdef1234567890"
        assert (partial, repaired) == (False, False)
        assert path == checkout
        assert ["submodule", "sync", "--recursive"] in calls

    def test_clone_path_sequence(self, monkeypatch, tmp_path):
        data_dir = tmp_path / "kb"
        checkout = data_dir / "checkouts" / "repo-a"
        monkeypatch.setattr(kp, "_kb_data_dir", lambda: data_dir)
        monkeypatch.setattr(kp, "_checkout_dir", lambda _cfg: checkout)
        calls, phases = [], []

        def fake_git(args, cwd=None, timeout=300):
            calls.append(list(args))
            if "clone" in args:
                (checkout / ".git").mkdir(parents=True, exist_ok=True)
            return "deadbeef1" if "rev-parse" in " ".join(args) else ""

        monkeypatch.setattr(kp, "_git", fake_git)
        monkeypatch.setattr(kp, "_git_safe", lambda args, cwd=None: "deadbeef1")
        monkeypatch.setattr(kp, "_ensure_worktree_intact", lambda _c, _l: False)
        kp._phase_git_sync(_cfg(), FakeLog(), on_phase=phases.append)
        assert phases == ["cloning", "cloned", "fetching", "fetched"]  # 无 .gitmodules → 不进子模块阶段
        # clone 不是首位参数：前面有 -c core.longpaths=true（Windows 长路径）
        assert calls[0][:3] == ["-c", "core.longpaths=true", "clone"]
        assert calls[0][-1] == str(checkout)

    def test_external_checkout_skips_fetch(self, monkeypatch, tmp_path):
        data_dir = tmp_path / "kb"
        checkout = tmp_path / "developer-local-repo"
        (checkout / ".git").mkdir(parents=True)
        monkeypatch.setattr(kp, "_kb_data_dir", lambda: data_dir)
        monkeypatch.setattr(kp, "_checkout_dir", lambda _cfg: checkout)
        monkeypatch.setattr(kp, "_git", lambda args, cwd=None, timeout=300: "cafe1234" if "rev-parse" in args else "")
        phases = []
        head, partial, _path, repaired = kp._phase_git_sync(_cfg(), FakeLog(), on_phase=phases.append)
        assert phases == ["fetching"]
        assert (head, partial, repaired) == ("cafe1234", False, False)

    def test_on_phase_optional(self, managed):
        # 旧调用方（单测/手工脚本）不传回调也应照常工作
        head, _partial, _path, _repaired = kp._phase_git_sync(_cfg(), FakeLog())
        assert head == "abcdef1234567890"

    def test_head_unchanged_skips_submodule_resync(self, idle_managed):
        """每日 cron 的固定开销：主仓没动 + 子模块已在位 → 不得重复 update --force。"""
        _checkout, calls = idle_managed
        log = FakeLog()
        phases = []
        _head, partial, _path, _repaired = kp._phase_git_sync(_cfg(), log, on_phase=phases.append)
        assert ["submodule", "update", "--init", "--recursive", "--force"] not in calls
        assert ["submodule", "sync", "--recursive"] not in calls
        assert ["reset", "--hard", "origin/main"] not in calls
        assert partial is False
        assert "submodule_check" in phases  # 阶段仍上报，界面不会缺这一段
        assert log.has("跳过重复 submodule 同步")

    def test_inplace_check_failure_still_full_sync(self, idle_managed, monkeypatch):
        """快路径的前提是验得过；上次被打断的半成品必须回到完整同步兼底。"""
        _checkout, calls = idle_managed
        monkeypatch.setattr(kp, "_verify_submodules", lambda _c, _l: True)
        _head, partial, _path, _repaired = kp._phase_git_sync(_cfg(), FakeLog())
        assert ["submodule", "update", "--init", "--recursive", "--force"] in calls
        assert partial is True


class _Resp:
    def __init__(self, payload):
        self._raw = payload if isinstance(payload, (bytes, str)) else json.dumps(payload)
        if isinstance(self._raw, str):
            self._raw = self._raw.encode("utf-8")

    def read(self):
        return self._raw

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class TestEmbeddingPreflight:
    """探活两步：GET /models 判可达，POST /embeddings 兼兜底与测维度。"""

    def test_local_onnx_skips_probe(self, monkeypatch):
        monkeypatch.setattr(settings, "kb_embedding_base_url", "")
        log = FakeLog()
        kp._phase_embedding_check(_cfg(), None, log)
        assert log.has("跳过连通性探活")

    def test_models_probe_success(self, monkeypatch):
        urls = []

        def fake_urlopen(req, timeout=None):
            urls.append(req.full_url)
            if req.full_url.endswith("/models"):
                return _Resp({"data": [{"id": "bge-m3"}, {"id": "other"}]})
            return _Resp({"data": [{"embedding": [0.1, 0.2, 0.3]}]})

        monkeypatch.setattr(kp.urllib.request, "urlopen", fake_urlopen)
        log = FakeLog()
        dims = kp._phase_embedding_check(_cfg(), _model(), log)
        assert urls[0] == "http://emb:9/v1/models"
        assert log.has("返回 2 个模型")
        assert dims == 3 and log.has("3d")

    def test_models_unsupported_falls_back_to_embeddings(self, monkeypatch):
        urls = []

        def fake_urlopen(req, timeout=None):
            urls.append(req.full_url)
            if req.full_url.endswith("/models"):
                raise urllib.error.HTTPError(req.full_url, 404, "not found", {}, None)
            return _Resp({"data": [{"embedding": [0.1, 0.2]}]})

        monkeypatch.setattr(kp.urllib.request, "urlopen", fake_urlopen)
        log = FakeLog()
        assert kp._phase_embedding_check(_cfg(), _model(), log) == 2
        assert urls == ["http://emb:9/v1/models", "http://emb:9/v1/embeddings"]
        assert log.has("探活成功")

    def test_unreachable_raises_network(self, monkeypatch):
        def fake_urlopen(req, timeout=None):
            raise urllib.error.URLError("connection refused")

        monkeypatch.setattr(kp.urllib.request, "urlopen", fake_urlopen)
        with pytest.raises(kp.PipelineError) as exc:
            kp._phase_embedding_check(_cfg(), _model(), FakeLog())
        assert exc.value.error_kind == "network"
        assert "不可达" in str(exc.value)
        # 失败原因不能泄露 token：日志里只允许出现异常描述
        assert "sk-1" not in str(exc.value)

    def test_embeddings_disabled_repo_still_probes_when_called(self, monkeypatch):
        """探活本身只看端点配置；是否执行由调用方按 _embeddings_wanted 决定。"""
        called = []
        monkeypatch.setattr(kp.urllib.request, "urlopen",
                            lambda req, timeout=None: called.append(req.full_url) or _Resp({"data": []}))
        kp._phase_embedding_check(_cfg(embeddings_enabled=0), _model(), FakeLog())
        assert called[0] == "http://emb:9/v1/models"
        assert all(u.startswith("http://emb:9/v1/") for u in called)
        assert kp._embeddings_wanted(_cfg(embeddings_enabled=0)) is False


class TestEmbeddingTargetSingleSource:
    def test_platform_model_wins(self):
        assert kp._embedding_target(_cfg(), _model()) == ("http://emb:9/v1", "sk-1", "bge-m3", True)

    def test_global_fallback(self, monkeypatch):
        monkeypatch.setattr(settings, "kb_embedding_base_url", "http://global:9000/v1")
        monkeypatch.setattr(settings, "kb_embedding_api_key", "sk-global")
        monkeypatch.setattr(settings, "kb_embedding_model", "global-embed")
        assert kp._embedding_target(_cfg(), None) == ("http://global:9000/v1", "sk-global", "global-embed", False)

    def test_args_and_preflight_agree(self, monkeypatch):
        """命令行与探活必须解析到同一端点，否则探活的是 A 而索引用的是 B。"""
        seen = {}

        def fake_urlopen(req, timeout=None):
            seen.setdefault("url", req.full_url)
            return _Resp({"data": []})

        monkeypatch.setattr(settings, "kb_embedding_base_url", "http://global:9000/v1")
        monkeypatch.setattr(kp.urllib.request, "urlopen", fake_urlopen)
        args, _env = kp._embedding_args(_cfg(), None, caps=kp._FULL_ANALYZE_CAPS)
        kp._phase_embedding_check(_cfg(), None, FakeLog())
        assert args[args.index("--embedding-base-url") + 1] == "http://global:9000/v1"
        assert seen["url"] == "http://global:9000/v1/models"

    def test_platform_model_omits_dims(self, monkeypatch):
        monkeypatch.setattr(settings, "kb_embedding_dims", 1024)
        args, env = kp._embedding_args(_cfg(), _model(), caps=kp._FULL_ANALYZE_CAPS)
        assert "--embedding-dims" not in args
        assert "GITNEXUS_EMBEDDING_DIMS" not in env

    def test_global_fallback_keeps_dims(self, monkeypatch):
        """全局端点的维度不可信 → 钉 GITNEXUS_EMBEDDING_DIMS（走 env，不进请求体）。"""
        monkeypatch.setattr(settings, "kb_embedding_base_url", "http://global:9000/v1")
        monkeypatch.setattr(settings, "kb_embedding_dims", 1024)
        args, env = kp._embedding_args(_cfg(), None, caps=kp._FULL_ANALYZE_CAPS)
        assert "--embedding-dims" not in args
        assert env["GITNEXUS_EMBEDDING_DIMS"] == "1024"
        assert env["GITNEXUS_EMBEDDING_REQUEST_DIMS"] == "omit"


class TestPhaseTrail:
    """瞬态子阶段（cloned/fetched/submodule_check）常在一个轮询间隔内过完，
    只写 record.phase 事后就重建不出阶段序列——所以必须同时进日志。"""

    class _Db:
        def __init__(self):
            self.commits = 0

        def commit(self):
            self.commits += 1

    def test_recorder_persists_phase_and_writes_log(self):
        record, db, log = types.SimpleNamespace(phase=""), self._Db(), FakeLog()
        set_phase = kp.make_phase_recorder(record, db, log)
        for name in ("cloning", "cloned", "submodule_check"):
            set_phase(name)
        assert record.phase == "submodule_check"
        assert db.commits == 3
        assert [m for _lv, m in log.lines] == ["phase=cloning", "phase=cloned", "phase=submodule_check"]

    def test_recorder_survives_missing_log(self):
        """无日志通道（只样本地调用）时不得报错，phase 们要落库。"""
        record, db = types.SimpleNamespace(phase=""), self._Db()
        kp.make_phase_recorder(record, db, None)("analyze")
        assert record.phase == "analyze" and db.commits == 1

    def test_clone_path_leaves_phase_trail_in_log(self, monkeypatch, tmp_path):
        """端到端：用真日志对象跑一次 clone 路径，阶段序列可从日志重建。"""
        data_dir = tmp_path / "kb"
        checkout = data_dir / "checkouts" / "repo-a"
        checkout.parent.mkdir(parents=True)
        monkeypatch.setattr(kp, "_kb_data_dir", lambda: data_dir)
        monkeypatch.setattr(kp, "_checkout_dir", lambda _cfg: checkout)
        log = kp._RunLog(data_dir / "run-1.jsonl")
        record, db = types.SimpleNamespace(phase=""), self._Db()
        set_phase = kp.make_phase_recorder(record, db, log)
        monkeypatch.setattr(kp, "_git", lambda args, cwd=None, timeout=300: "sha1234567890")
        monkeypatch.setattr(kp, "_git_safe", lambda args, cwd=None: "sha1234567890")
        monkeypatch.setattr(kp, "_ensure_worktree_intact", lambda _c, _l: False)
        try:
            kp._phase_git_sync(_cfg(), log, on_phase=set_phase)
        finally:
            log.close()
        lines = (data_dir / "run-1.jsonl").read_text(encoding="utf-8").splitlines()
        trail = [json.loads(x)["message"] for x in lines if "phase=" in x]
        assert trail[:2] == ["phase=cloning", "phase=cloned"]
        assert "phase=fetched" in trail
