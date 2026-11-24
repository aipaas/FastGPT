# -*- coding: utf-8 -*-
"""KB GITNEXUS_HOME 隔离 + git_sync 自愈 + 日志掩码 的回归测试。

背景缺陷（2026-10-21 实测）：
1. clone 被热重载打断后留下空索引（整树暂存删除），`git submodule update` 遍历索引
   而非 HEAD → 对 gitlink 静默零退出，FastGPT 子库永久缺失 → 现以 reset --hard 自愈，
   且自愈后 staleness 不得 noop。
2. 平台与开发者共用 ~/.gitnexus 全局注册表 → 同名仓登记冲突使 group sync 拒绝
   （"Multiple registered repos are named X"）→ 现以 KB 专属 GITNEXUS_HOME 隔离，
   所有 gitnexus 子进程统一带 env。
3. analyze 命令行日志会泄露 --embedding-auth-token 明文 → 现掩码。
"""
import json
import os
import threading
import types
from pathlib import Path

import pytest

from app import kb_group
from app import kb_mcp_manager as mgr
from app import models as m
from app.config import settings
from app.gitnexus_home import (
    gitnexus_home_dir, gitnexus_home_env, name_holders, prune_dangling,
    registered_name, registered_names,
)
from tools import kb_pipeline as kp


@pytest.fixture()
def runtime(tmp_path, monkeypatch):
    """runtime / data / gitnexus home 指向临时位置，不碰真实 kb 目录。"""
    data = tmp_path / "kbdata"
    data.mkdir()
    monkeypatch.setattr(mgr, "_data_dir", lambda: data)
    monkeypatch.setattr(mgr, "_runtime_dir", lambda: data / "mcp-runtime")
    monkeypatch.setattr(mgr, "gitnexus_home_dir", lambda: data / "gitnexus-home")
    return data


class TestGitnexusHome:
    def test_default_home_under_kb_data_dir(self, monkeypatch, tmp_path):
        data = tmp_path / "kbdata"
        monkeypatch.setattr(settings, "kb_data_dir", str(data))
        monkeypatch.setattr(settings, "kb_gitnexus_home", "")
        assert gitnexus_home_dir() == data.resolve() / "gitnexus-home"

    def test_explicit_override(self, monkeypatch, tmp_path):
        custom = tmp_path / "gn-home"
        monkeypatch.setattr(settings, "kb_gitnexus_home", str(custom))
        assert gitnexus_home_dir() == custom.resolve()

    def test_env_creates_dir_and_sets_var(self, monkeypatch, tmp_path):
        data = tmp_path / "kbdata"
        monkeypatch.setattr(settings, "kb_data_dir", str(data))
        monkeypatch.setattr(settings, "kb_gitnexus_home", "")
        env = gitnexus_home_env()
        assert env == {"GITNEXUS_HOME": str(data.resolve() / "gitnexus-home")}
        assert (data.resolve() / "gitnexus-home").is_dir()

    def test_registered_names_reads_and_excludes_self(self, monkeypatch, tmp_path):
        home = tmp_path / "gn-home"
        home.mkdir()
        (home / "registry.json").write_text(json.dumps([
            {"name": "agent-builder", "path": r"D:\project\agent-builder"},
            {"name": "agent-builder", "path": str(tmp_path / "checkout")},
            {"name": "pdf2text", "path": r"D:\other\pdf2text"},
        ]), encoding="utf-8")
        monkeypatch.setattr("app.gitnexus_home.gitnexus_home_dir", lambda: home)
        names = registered_names(exclude_path=str(tmp_path / "checkout"))
        assert names == ["agent-builder", "pdf2text"]

    def test_registered_names_tolerates_missing_or_broken(self, monkeypatch, tmp_path):
        monkeypatch.setattr("app.gitnexus_home.gitnexus_home_dir", lambda: tmp_path / "nope")
        assert registered_names() == []

    def test_registered_name_maps_checkout_back_to_real_name(self, monkeypatch, tmp_path):
        """登记名由 gitnexus 从 remote 推导（不等于目录名）：拿别名去 group add 会造出
        一个解析不到的成员，因此必须能按检出目录反查真名。"""
        home = tmp_path / "gn-home"
        home.mkdir()
        checkout = tmp_path / "checkouts" / "zz-dup-a"
        (home / "registry.json").write_text(json.dumps([
            {"name": "pdf2text", "path": str(checkout)},
        ]), encoding="utf-8")
        monkeypatch.setattr("app.gitnexus_home.gitnexus_home_dir", lambda: home)

        assert registered_name(checkout) == "pdf2text"
        # Windows 习见差异：盘符大小写 / 反斜杠与正斜杠混用 不得影响命中
        assert registered_name(str(checkout).replace("\\", "/").lower()) == "pdf2text"
        assert registered_name(tmp_path / "other") == ""
        assert name_holders("pdf2text") == [str(checkout)]
        assert name_holders("never-registered") == []

    def test_prune_dangling_drops_only_gone_managed_entries(self, monkeypatch, tmp_path):
        """删任务 -> 托管检出消失，但 gitnexus 没有 unregister：不剪则注册表只增不减，
        group sync 永远试图跟一个已经不存在的仓建跳链。外部开发者仓一律不动。"""
        home = tmp_path / "gn-home"
        home.mkdir()
        managed = tmp_path / "kb" / "checkouts"
        (managed / "alive").mkdir(parents=True)
        # 活着的托管检出必有内容：空壳本身就是要剪的幽灵形态（见 TestCheckoutResidue）
        (managed / "alive" / ".git").mkdir()
        (home / "registry.json").write_text(json.dumps([
            {"name": "alive", "path": str(managed / "alive")},
            {"name": "gone", "path": str(managed / "gone")},            # 托管且已删 -> 剪
            {"name": "dev", "path": str(tmp_path / "workspace")},        # 外部不存在 -> 留
            {"name": "nopath"},
        ]), encoding="utf-8")
        monkeypatch.setattr("app.gitnexus_home.gitnexus_home_dir", lambda: home)

        assert prune_dangling(managed) == 1
        left = json.loads((home / "registry.json").read_text(encoding="utf-8"))
        assert [e["name"] for e in left] == ["alive", "dev", "nopath"]

    def test_prune_dangling_noop_keeps_file_untouched(self, monkeypatch, tmp_path):
        home = tmp_path / "gn-home"
        home.mkdir()
        registry = home / "registry.json"
        registry.write_text(json.dumps([{"name": "dev", "path": r"D:\project\agent-builder"}]),
                            encoding="utf-8")
        before = registry.read_bytes()
        monkeypatch.setattr("app.gitnexus_home.gitnexus_home_dir", lambda: home)
        assert prune_dangling(tmp_path / "kb" / "checkouts") == 0
        assert registry.read_bytes() == before

    def test_prune_dangling_tolerates_broken_registry(self, monkeypatch, tmp_path):
        home = tmp_path / "gn-home"
        home.mkdir()
        (home / "registry.json").write_text("{ not json", encoding="utf-8")
        monkeypatch.setattr("app.gitnexus_home.gitnexus_home_dir", lambda: home)
        assert prune_dangling(tmp_path / "kb" / "checkouts") == 0


class TestEnvPassthrough:
    def test_kb_group_run_injects_home(self, monkeypatch):
        seen = {}

        class _P:
            returncode = 0
            stdout = "ok"
            stderr = ""

        def fake_run(args, **kw):
            seen["args"] = args
            seen["env"] = kw.get("env")
            return _P()

        monkeypatch.setattr(kb_group.subprocess, "run", fake_run)
        monkeypatch.setattr(kb_group, "gitnexus_home_env", lambda: {"GITNEXUS_HOME": r"D:\kb\gn-home"})
        rc, out, err = kb_group._run(["gitnexus", "group", "list"])
        assert rc == 0 and seen["env"]["GITNEXUS_HOME"] == r"D:\kb\gn-home"

    def test_pipeline_analyze_injects_home(self, monkeypatch, tmp_path):
        captured = {}

        def fake_stream(cmd, cwd, timeout, log, cancel, on_heartbeat, extra_env=None, progress=None):
            captured["extra_env"] = extra_env or {}

        cfg = types.SimpleNamespace(name="repo-a", workers=4,
                                    embeddings_enabled=False, embedding_model_id=0,
                                    checkout_dir=str(tmp_path))
        monkeypatch.setattr(kp, "_gitnexus_invoker", lambda checkout: (["gitnexus"], True))
        monkeypatch.setattr(kp, "_stream_subprocess", fake_stream)
        monkeypatch.setattr(kp, "gitnexus_home_env", lambda: {"GITNEXUS_HOME": r"D:\kb\gn-home"})
        log = kp._RunLog(tmp_path / "log.jsonl")
        try:
            kp._phase_analyze(cfg, tmp_path, "incremental", log, threading.Event(), lambda: None)
        finally:
            log.close()
        assert captured["extra_env"]["GITNEXUS_HOME"] == r"D:\kb\gn-home"

    def test_mcp_popen_injects_home(self, db, runtime, monkeypatch):
        seen = {}

        class _Proc:
            pid = 9911

            def poll(self):
                return None

        def fake_popen(cmd, **kw):
            seen["env"] = kw.get("env") or {}
            return _Proc()

        cfg = m.KBRepoConfig(name="envrepo", repo_url="git@e:x/y.git", branch="main",
                             checkout_dir="", mcp_port=4777)
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
        checkout = mgr._checkout_dir(cfg)
        (checkout / ".gitnexus").mkdir(parents=True, exist_ok=True)
        (checkout / ".gitnexus" / "meta.json").write_text("{}", encoding="utf-8")
        monkeypatch.setattr(mgr.subprocess, "Popen", fake_popen)
        monkeypatch.setattr(mgr, "_gitnexus_base", lambda c: ["gitnexus"])
        monkeypatch.setattr(mgr, "_alloc_port", lambda c: 4777)
        monkeypatch.setattr(mgr, "_tcp_open", lambda host, port, timeout=0.6: True)
        monkeypatch.setattr(mgr, "gitnexus_home_env", lambda: {"GITNEXUS_HOME": r"D:\kb\gn-home"})
        mgr.start_mcp(db, cfg)
        assert seen["env"].get("GITNEXUS_HOME") == r"D:\kb\gn-home"


class TestMaskSecrets:
    def test_masks_space_form(self):
        out = kp._mask_secrets("analyze x --embedding-auth-token sk-abc --workers 8")
        assert "sk-abc" not in out
        assert "--embedding-auth-token *** --workers 8" in out

    def test_masks_inline_form(self):
        out = kp._mask_secrets("analyze --embedding-auth-token=sk-abc --workers 8")
        assert "sk-abc" not in out

    def test_noop_without_token(self):
        s = "analyze repo --embeddings 0"
        assert kp._mask_secrets(s) == s


class _FakeLog:
    def __init__(self):
        self.lines = []

    def log(self, level, message):
        self.lines.append((level, message))


class _FakeStdout:
    """Popen.stdout 替身：能逐行迭代，且可 close（_stream_subprocess 的 finally 会关）。"""

    def __init__(self, lines):
        self._lines = list(lines)

    def __iter__(self):
        return iter(self._lines)

    def close(self):
        pass


class _FakeProc:
    """subprocess.Popen 替身：把给定行当输出喂上去，结束返回指定退出码。"""

    def __init__(self, lines, returncode):
        self.stdout = _FakeStdout(lines)
        self.returncode = returncode

    def wait(self, timeout=None):
        return self.returncode

    def poll(self):
        return self.returncode

    def kill(self):
        pass


class TestWorktreeSelfHeal:
    def test_repairs_diverged_index(self, monkeypatch):
        calls = []

        def fake_safe(args, cwd=None):
            if args == ["ls-files"]:
                return ""            # 空索引（实测被打断后的形态）
            if args[:3] == ["ls-tree", "-r", "HEAD"]:
                return "\n".join(f"100644 blob sha\tf{i}.ts" for i in range(3459))
            return ""

        def fake_git(args, cwd=None, timeout=300):
            calls.append(args)
            return ""

        monkeypatch.setattr(kp, "_git_safe", fake_safe)
        monkeypatch.setattr(kp, "_git", fake_git)
        log = _FakeLog()
        assert kp._ensure_worktree_intact(Path("x"), log) is True
        assert calls == [["reset", "--hard", "HEAD"]]
        assert any("自愈" in msg for _, msg in log.lines)

    def test_noop_when_consistent(self, monkeypatch):
        def fake_safe(args, cwd=None):
            if args == ["ls-files"]:
                return "a.ts\nb.ts"
            if args[:3] == ["ls-tree", "-r", "HEAD"]:
                return "100644 blob sha\ta.ts\n100644 blob sha\tb.ts"
            return ""

        called = []
        monkeypatch.setattr(kp, "_git_safe", fake_safe)
        monkeypatch.setattr(kp, "_git", lambda *a, **k: called.append(a) or "")
        assert kp._ensure_worktree_intact(Path("x"), _FakeLog()) is False
        assert called == []

    def test_staleness_refuses_noop_after_repair(self, monkeypatch, tmp_path):
        cfg = types.SimpleNamespace(embeddings_enabled=None)
        monkeypatch.setattr(kp, "_read_meta", lambda c: {"lastCommit": "headsha",
                                                          "stats": {"nodes": 10, "embeddings": 10}})
        log = _FakeLog()
        mode, noop = kp._phase_staleness(cfg, tmp_path, "headsha", "auto", log, repaired=True)
        assert (mode, noop) == ("incremental", False)
        # 未自愈时同输入仍是 noop（回归护栏）
        mode2, noop2 = kp._phase_staleness(cfg, tmp_path, "headsha", "auto", log, repaired=False)
        assert (mode2, noop2) == ("noop", True)

    def test_reembed_never_noops_even_when_fresh(self, monkeypatch, tmp_path):
        """仅重建嵌入是维护动作：索引再新鲜也要真跑一次 --drop-embeddings。"""
        cfg = types.SimpleNamespace(embeddings_enabled=1)
        monkeypatch.setattr(kp, "_read_meta", lambda c: {"lastCommit": "headsha",
                                                          "stats": {"nodes": 10, "embeddings": 10}})
        mode, noop = kp._phase_staleness(cfg, tmp_path, "headsha", "reembed", _FakeLog())
        assert (mode, noop) == ("reembed", False)


class TestReembedAnalyzeCommand:
    """reembed = analyze --drop-embeddings：只清 CodeEmbedding，图/FTS/parse-cache 全部保留。

    gitnexus 全量重建（--force）默认保留已嵌入行，所以“全量重建”清不掉历史重复嵌入；
    真正清理的数据入口只有 --drop-embeddings，这里把它固定成受控模式。
    """

    def _kwargs(self):
        cfg = types.SimpleNamespace(workers=4, name="repo-a", embeddings_enabled=1,
                                    embedding_model_id=None)
        return dict(cfg=cfg, checkout=Path("/tmp/checkout"), mode="reembed",
                    log=_FakeLog(), cancel=threading.Event(), on_heartbeat=lambda: None)

    def _prepare(self, monkeypatch, caps, embed_args):
        monkeypatch.setattr(settings, "heavy_job_min_available_mb", 0)
        monkeypatch.setattr(kp, "_gitnexus_invoker", lambda _c: (["gitnexus"], False))
        monkeypatch.setattr(kp, "_analyze_capabilities", lambda _b: caps)
        monkeypatch.setattr(kp, "_embedding_args", lambda *a, **kw: (embed_args, {}))
        seen = {}

        def _fake_stream(cmd, *_a, **_kw):
            seen.update(cmd=cmd)

        monkeypatch.setattr(kp, "_stream_subprocess", _fake_stream)
        return seen

    def test_passes_drop_embeddings_without_force(self, monkeypatch):
        caps = frozenset({"--drop-embeddings", "--workers", "--index-only"})
        seen = self._prepare(monkeypatch, caps, ["--embeddings", "0"])
        kp._phase_analyze(**self._kwargs())
        assert "--drop-embeddings" in seen["cmd"]
        assert "--force" not in seen["cmd"]

    def test_requires_embeddings_enabled(self, monkeypatch):
        caps = frozenset({"--drop-embeddings", "--workers"})
        self._prepare(monkeypatch, caps, [])
        with pytest.raises(kp.PipelineError) as exc:
            kp._phase_analyze(**self._kwargs())
        assert exc.value.error_kind == "analyzer"
        assert "启用语义嵌入" in str(exc.value)

    def test_rejects_cli_without_support(self, monkeypatch):
        caps = frozenset({"--workers"})  # 探测到 CLI 不支持 --drop-embeddings
        self._prepare(monkeypatch, caps, ["--embeddings", "0"])
        with pytest.raises(kp.PipelineError) as exc:
            kp._phase_analyze(**self._kwargs())
        assert exc.value.error_kind == "analyzer"
        assert "不支持 --drop-embeddings" in str(exc.value)


class TestSubmoduleVerify:
    def test_detects_silent_zero_output(self, monkeypatch):
        def fake_safe(args, cwd=None):
            if args[:3] == ["ls-tree", "-r", "HEAD"]:
                return "160000 commit abc123\tFastGPT\n100644 blob sha\tREADME.md"
            if args[:2] == ["submodule", "status"]:
                return ""       # 零退出但零输出 = 静默空转
            return ""

        monkeypatch.setattr(kp, "_git_safe", fake_safe)
        log = _FakeLog()
        assert kp._verify_submodules(Path("x"), log) is True
        assert any("FastGPT" in msg for _, msg in log.lines)

    def test_passes_when_registered(self, monkeypatch):
        def fake_safe(args, cwd=None):
            if args[:3] == ["ls-tree", "-r", "HEAD"]:
                return "160000 commit abc123\tFastGPT"
            if args[:2] == ["submodule", "status"]:
                return " abc123 FastGPT (remotes/origin/main)"
            return ""

        monkeypatch.setattr(kp, "_git_safe", fake_safe)
        assert kp._verify_submodules(Path("x"), _FakeLog()) is False

    def test_fresh_clone_dash_flag_is_not_in_place(self, monkeypatch):
        """刚 clone 完：子模块在 status 里有行但前缀是 '-'（工作区空目录）。

        旧判定只看路径在不在输出里 → 误判“已在位”→ 跳过同步 → 子库永不入图。
        """
        def fake_safe(args, cwd=None):
            if args[:3] == ["ls-tree", "-r", "HEAD"]:
                return "160000 commit abc123\tFastGPT\n160000 commit def456\tFastGPT/pro"
            if args[:2] == ["submodule", "status"]:
                return "-abc123 FastGPT ()\n-def456 FastGPT/pro ()"
            return ""

        monkeypatch.setattr(kp, "_git_safe", fake_safe)
        log = _FakeLog()
        assert kp._verify_submodules(Path("x"), log) is True
        assert any("未检出（-）" in msg and "FastGPT" in msg for _lv, msg in log.lines)

    def test_plus_flag_counts_as_checked_out(self, monkeypatch):
        """'+' = 内容在盘上只是不在记录的 commit：不算未检出，避免每次全量重检出。"""
        def fake_safe(args, cwd=None):
            if args[:3] == ["ls-tree", "-r", "HEAD"]:
                return "160000 commit abc123\tFastGPT"
            if args[:2] == ["submodule", "status"]:
                return "+9999999 FastGPT (heads/other)"
            return ""

        monkeypatch.setattr(kp, "_git_safe", fake_safe)
        assert kp._verify_submodules(Path("x"), _FakeLog()) is False

    def test_states_parses_flags_and_nested_paths(self, monkeypatch):
        monkeypatch.setattr(kp, "_git_safe", lambda args, cwd=None: (
            " abc123 FastGPT (heads/main)\n-999999 FastGPT/pro ()\nU000000 broken (x)"))
        assert kp._submodule_states(Path("x")) == {"FastGPT": " ", "FastGPT/pro": "-", "broken": "U"}


class TestLegacyPidfileNotAdopted:
    def test_home_mismatch_pidfile_rejected_and_cleaned(self, db, runtime, monkeypatch):
        cfg = m.KBRepoConfig(name="legacy", repo_url="git@e:x/y.git", branch="main", mcp_port=4788)
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
        mgr._runtime_dir().mkdir(parents=True, exist_ok=True)
        pf = mgr._runtime_dir() / f"kb-mcp-{cfg.id}.json"
        # 升级前写的 pidfile：无 gitnexusHome 字段
        pf.write_text(json.dumps({"pid": 7007, "port": 4788,
                                   "checkout": str(mgr._checkout_dir(cfg))}), encoding="utf-8")
        monkeypatch.setattr(mgr, "_pid_alive", lambda pid: True)
        monkeypatch.setattr(mgr, "_tcp_open", lambda host, port, timeout=0.6: True)
        assert mgr.status_mcp(cfg) == "stopped"
        assert not pf.exists()


class TestAnalyzeErrorClassification:
    """失败分类得把“内存池耗尽”从磁盘里分出去（2026-10-22 实测）。

    旧实现把 buffer pool 耗尽归成 disk：界面报“磁盘问题”，运维去查磁盘余量，而当时机器
    还有 15GB 空闲；真正该说的是 gitnexus 那个 256 MiB 缓冲池。这类失败是同机瞬时资源
    竞争，负载回落就能跑成（实测重跑就过），所以归 memory 并进重试集合。
    """

    def test_buffer_pool_exhaustion_is_memory_not_disk(self):
        msg = ("Error: COPY failed for Route: Buffer manager exception: Unable to allocate "
               "memory! The buffer pool is full and no memory could be freed! The LadybugDB "
               "buffer pool (256 MiB) was exhausted during the bulk COPY.")
        assert kp._classify_analyze_error(msg, 1) == "memory"

    def test_db_size_cap_stays_disk(self):
        # 触顶 max_db_size 是容量上限，重试无意义：仍归 disk
        assert kp._classify_analyze_error(
            "Buffer manager exception: Maximum database size of 17179869184 bytes reached",
            -1073741819) == "disk"

    def test_unrelated_failure_stays_analyzer(self):
        assert kp._classify_analyze_error("TypeError: x is not a function", 1) == "analyzer"

    def test_memory_retryable_disk_not(self):
        assert "memory" in kp.RETRYABLE_ERROR_KINDS
        assert "disk" not in kp.RETRYABLE_ERROR_KINDS

    def test_silent_exit_classified_as_crash(self):
        # 非 0 退出、末尾只有进度/告警而无确定性错误特征 → 判为瞬时崩溃（可自动重试）
        tail = ("  Skipped 10 large files (>512KB)\n"
                "  Set GITNEXUS_MAX_FILE_SIZE=<KB> to include files above the default cap.\n"
                '{"level":40,"msg":"parsedfile-store: dropped malformed/over-bound sites at load; files retained"}')
        assert kp._classify_analyze_error(tail, 1) == "analyzer_crash"

    def test_deterministic_option_error_stays_analyzer(self):
        # 选项不兼容等确定性错误：重跑必同样失败 → 仍归 analyzer（不重试）
        assert kp._classify_analyze_error("error: unknown option '--workers'", 1) == "analyzer"

    def test_analyzer_crash_retryable_but_capped_once(self):
        assert "analyzer_crash" in kp.RETRYABLE_ERROR_KINDS
        assert "analyzer" not in kp.RETRYABLE_ERROR_KINDS
        assert kp.RETRY_CAP_BY_KIND.get("analyzer_crash") == 1

    def test_duplicated_primary_key_is_embedding_pk(self):
        # 155 实测（2026-11-16）：gitnexus 同 id 批量 CREATE 撞主键，之前被误判为 analyzer_crash，
        # remedy 还指去“降 workers / 查资源争抢”，方向完全错了。
        tail = ('Error: Binder exception: Found duplicated primary key value :0\n'
                '    at LbugAdapter.execute (lbug-adapter.js:1682)\n'
                '    CREATE (e:CodeEmbedding {id: $id, nodeId: $nodeId, ...})')
        assert kp._classify_analyze_error(tail, 1) == "embedding_pk"

    def test_embedding_pk_precedes_analyzer_signatures(self):
        # 同一段输出里也可能带 “Error:” 之类；PK 判定必须优先，否则会落回 analyzer（永不重试）
        msg = "Error: Found duplicated primary key value :0 while CREATE (e:CodeEmbedding ...)"
        assert kp._classify_analyze_error(msg, 1) == "embedding_pk"

    def test_embedding_pk_retryable_and_immediately_retried(self):
        assert "embedding_pk" in kp.RETRYABLE_ERROR_KINDS
        # 从“等 watcher 15 分钟 + 1 次”改为“失败后立即重试 + 最多 2 次”
        assert kp.RETRY_CAP_BY_KIND.get("embedding_pk") == 2
        assert "embedding_pk" in kp.IMMEDIATE_RETRY_KINDS

    def test_embedding_pk_message_carries_remedy(self, monkeypatch, tmp_path):
        lines = ["Error: Found duplicated primary key value :0",
                 "    CREATE (e:CodeEmbedding {id: $id})"]
        monkeypatch.setattr(kp.subprocess, "Popen",
                            lambda cmd, **kw: _FakeProc(lines, 1))
        with pytest.raises(kp.PipelineError) as exc:
            kp._stream_subprocess(["gitnexus", "analyze"], tmp_path, 60, _FakeLog(),
                                  threading.Event(), lambda: None)
        assert exc.value.error_kind == "embedding_pk"
        assert "不是内存/资源问题" in str(exc.value)

    def test_analyzer_crash_message_carries_remedy(self, monkeypatch, tmp_path):
        # 无确定性错误特征的 exit1 → 崩溃 remedy 需前置到 error_message（入库截 1000）
        lines = ["  Skipped 10 large files (>512KB)",
                 '{"level":40,"msg":"worker熔断"}']
        monkeypatch.setattr(kp.subprocess, "Popen",
                            lambda cmd, **kw: _FakeProc(lines, 1))
        with pytest.raises(kp.PipelineError) as exc:
            kp._stream_subprocess(["gitnexus", "analyze"], tmp_path, 60, _FakeLog(),
                                  threading.Event(), lambda: None)
        assert exc.value.error_kind == "analyzer_crash"
        assert "自动重试" in str(exc.value)

    def test_memory_error_message_keeps_remedy(self, monkeypatch, tmp_path):
        """remedy 必须完整落进 error_message。

        gitnexus 原句的 “Set GITNEXUS_LBUG_BUFFER_POOL_SIZE=<bytes> …” 在旧实现里被
        日志尾巴 [-300:] 砍成 “Set GITNEXU”，等于没给处置手段。
        """
        oom = ["Analysis failed: COPY failed for Route: Buffer manager exception: Unable to "
               "allocate memory! The buffer pool is full and no memory could be freed! "
               "The LadybugDB buffer pool (256 MiB) was exhausted during the bulk COPY. "
               "Set GITNEXUS_LBUG_BUFFER_POOL_SIZE=<bytes> to raise it (e.g. 4294967296 for "
               "4 GiB); 0 restores LadybugDB's native 80%-of-RAM default."]
        monkeypatch.setattr(kp.subprocess, "Popen",
                            lambda cmd, **kw: _FakeProc(oom, 1))
        with pytest.raises(kp.PipelineError) as exc:
            kp._stream_subprocess(["gitnexus", "analyze"], tmp_path, 60, _FakeLog(),
                                  threading.Event(), lambda: None)
        assert exc.value.error_kind == "memory"
        assert "GITNEXUS_LBUG_BUFFER_POOL_SIZE" in str(exc.value)


class TestCheckoutResidue:
    """“取消 analyze 后紧接着删任务”不得留下空壳残骸（2026-10-22 活体复现两轮）。

    当时现场：data/kb/checkouts/e2e-ocr 还在但 entries=0，注册表仍有一条
    ocr-service 指向它且 exists=True——旧 prune_dangling 只判 not exists()，对空壳无效。
    幽灵登记与外部检出的同名条目并列时，group sync 会整组判名字歧义而不同步。
    """

    @pytest.mark.skipif(os.name != "nt", reason="空壳 rmdir 兜底是 Windows 专属分支")
    def test_rmtree_hard_reclaims_empty_shell(self, monkeypatch, tmp_path):
        """前两轮 rmtree 清掉了内容却删不掉顶级目录（句柄占用）：补的 rmdir 要收掉空壳。"""
        shell = tmp_path / "checkouts" / "repo"
        (shell / "pkg").mkdir(parents=True)
        (shell / "pkg" / "a.py").write_text("x", encoding="utf-8")

        def fake_rmtree(target, **kw):
            # 注意：kp.shutil 就是全局 shutil，这里不能再调 shutil.rmtree（会咬回替身自身）
            if "\\\\?\\" in target:
                raise OSError("模拟长路径轮也失败")
            root = Path(target)
            deepest = sorted((root.rglob("*")), key=lambda p: len(str(p)), reverse=True)
            for p in deepest:
                p.unlink() if p.is_file() else p.rmdir()
            raise OSError("模拟顶级目录被占用")

        monkeypatch.setattr(kp.shutil, "rmtree", fake_rmtree)
        monkeypatch.setattr(kp.time, "sleep", lambda _s: None)
        assert kp._rmtree_hard(shell) is True
        assert not shell.exists()

    def test_prune_dangling_drops_empty_managed_shell(self, monkeypatch, tmp_path):
        """只剪“托管且空壳”：有内容的、外部目录（哪怕为空）一律不动。"""
        home = tmp_path / "gn-home"
        home.mkdir()
        managed = tmp_path / "kb" / "checkouts"
        (managed / "shell").mkdir(parents=True)                      # 托管空壳 -> 剪
        (managed / "alive").mkdir(parents=True)
        (managed / "alive" / "f.txt").write_text("x", encoding="utf-8")   # 有内容 -> 留
        outside = tmp_path / "dev" / "empty-repo"
        outside.mkdir(parents=True)                                   # 外部空目录 -> 留
        (home / "registry.json").write_text(json.dumps([
            {"name": "shell", "path": str(managed / "shell")},
            {"name": "alive", "path": str(managed / "alive")},
            {"name": "dev", "path": str(outside)},
        ]), encoding="utf-8")
        monkeypatch.setattr("app.gitnexus_home.gitnexus_home_dir", lambda: home)

        assert prune_dangling(managed) == 1
        left = json.loads((home / "registry.json").read_text(encoding="utf-8"))
        assert [e["name"] for e in left] == ["alive", "dev"]
