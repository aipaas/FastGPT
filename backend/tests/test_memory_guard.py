# -*- coding: utf-8 -*-
"""同机重活内存护栏：堆上限注入 / MemAvailable 解析 / 水位等待 / 跨仓闸门 / 两处接线。

全部是纯逻辑或假子进程，不跑真 node、不使用真实内存：验的是"护栏有没有接上、
接上之后行为是不是对的"，不是这台机器当下还剩多少内存。
"""
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.config import settings
from tools import agent_review as ar
from tools import kb_pipeline as kp
from tools import memory_guard as mg
from tools import scan_runtime as rt


# ---------------------------------------------------------------- 堆上限注入

def test_node_heap_env_pins_heap():
    env = mg.node_heap_env(3072, base={"NODE_OPTIONS": "--inspect=0"})
    assert env == {"NODE_OPTIONS": "--inspect=0 --max-old-space-size=3072"}


def test_node_heap_env_replaces_existing_cap():
    env = mg.node_heap_env(2048, base={"NODE_OPTIONS": "--trace-warnings --max-old-space-size=8192"})
    opts = env["NODE_OPTIONS"]
    assert opts.count("--max-old-space-size") == 1
    assert "--max-old-space-size=2048" in opts
    assert "--trace-warnings" in opts


def test_node_heap_env_zero_means_no_opinion():
    assert mg.node_heap_env(0, base={"NODE_OPTIONS": "--max-old-space-size=8192"}) == {}
    assert mg.node_heap_env(-1) == {}


# ---------------------------------------------------------------- MemAvailable

def test_parse_meminfo_reads_available():
    text = "MemTotal:       16384000 kB\nMemFree:  100 kB\nMemAvailable:    8388608 kB\n"
    assert mg._parse_meminfo(text) == 8192


def test_parse_meminfo_without_available_returns_none():
    # 老内核（<3.14）没有 MemAvailable 字段：宁可放行，也不拿 MemFree 冒充
    assert mg._parse_meminfo("MemTotal: 1024 kB\nMemFree: 512 kB\n") is None


def test_available_mb_tolerates_missing_proc(monkeypatch):
    def _boom(*_a, **_kw):
        raise OSError("no /proc here")
    monkeypatch.setattr("builtins.open", _boom)
    assert mg.available_mb() is None


# ---------------------------------------------------------------- 水位等待

def test_headroom_zero_need_passes_immediately():
    assert mg.wait_for_headroom(need_mb=0, timeout_s=0) is True


def test_headroom_unknown_platform_passes(monkeypatch):
    monkeypatch.setattr(mg, "available_mb", lambda: None)
    assert mg.wait_for_headroom(need_mb=4096, timeout_s=0) is True


def test_headroom_waits_until_memory_frees(monkeypatch):
    samples = iter([500, 800, 4096])
    monkeypatch.setattr(mg, "available_mb", lambda: next(samples))
    monkeypatch.setattr(mg, "_POLL_SECONDS", 0.01)
    assert mg.wait_for_headroom(need_mb=2048, timeout_s=5) is True


def test_headroom_timeout_returns_false(monkeypatch):
    monkeypatch.setattr(mg, "available_mb", lambda: 500)
    monkeypatch.setattr(mg, "_POLL_SECONDS", 0.01)
    start = time.monotonic()
    assert mg.wait_for_headroom(need_mb=2048, timeout_s=0.05) is False
    assert time.monotonic() - start >= 0.05


def test_headroom_honours_cancel(monkeypatch):
    monkeypatch.setattr(mg, "available_mb", lambda: 500)
    cancel = threading.Event()
    cancel.set()
    assert mg.wait_for_headroom(need_mb=2048, timeout_s=30, cancel=cancel) is False


# ---------------------------------------------------------------- 跨仓 analyze 闸门

def test_analyze_slot_serializes(monkeypatch):
    mg._reset_for_tests()
    entered = threading.Event()
    released = threading.Event()

    def _worker():
        with mg.analyze_slot(1):
            entered.set()
            released.wait(5)

    with mg.analyze_slot(1):
        thread = threading.Thread(target=_worker, daemon=True)
        thread.start()
        # 占着唯一的槽位时，第二个进不来
        assert entered.wait(0.2) is False
    assert entered.wait(5) is True
    released.set()
    thread.join(5)


def test_analyze_slot_rebuilds_when_size_changes():
    mg._reset_for_tests()
    one = mg._semaphore(1)
    assert mg._semaphore(1) is one
    assert mg._semaphore(2) is not one
    mg._reset_for_tests()


# ---------------------------------------------------------------- KB 接线

def test_analyze_env_turns_off_gitnexus_autopilot(monkeypatch):
    monkeypatch.setattr(settings, "kb_analyze_heap_mb", 4096)
    env = kp._analyze_env({"GITNEXUS_EMBEDDING_DIMS": "1024"})
    assert env["GITNEXUS_MEMORY"] == "off"
    assert "--max-old-space-size=4096" in env["NODE_OPTIONS"]
    # 嵌入参数不能因为加了护栏就丢
    assert env["GITNEXUS_EMBEDDING_DIMS"] == "1024"


def test_analyze_env_can_opt_out(monkeypatch):
    monkeypatch.setattr(settings, "kb_analyze_heap_mb", 0)
    env = kp._analyze_env({})
    assert "GITNEXUS_MEMORY" not in env
    assert "NODE_OPTIONS" not in env


class _FakeLog:
    def __init__(self):
        self.lines = []

    def log(self, level, message):
        self.lines.append((level, message))


def _phase_kwargs():
    cfg = SimpleNamespace(workers=4, embeddings_enabled=0, embedding_model_id=None, name="repo")
    return dict(cfg=cfg, checkout=Path("/tmp/checkout"), mode="incremental",
                log=_FakeLog(), cancel=threading.Event(), on_heartbeat=lambda: None)


def test_phase_analyze_passes_guarded_env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "kb_analyze_heap_mb", 4096)
    monkeypatch.setattr(settings, "heavy_job_min_available_mb", 0)
    monkeypatch.setattr(kp, "_gitnexus_invoker", lambda _c: (["gitnexus"], False))
    monkeypatch.setattr(kp, "_analyze_capabilities", lambda _b: frozenset())
    monkeypatch.setattr(kp, "_embedding_args", lambda *a, **kw: ([], {}))
    seen = {}

    def _fake_stream(cmd, cwd, timeout, log, cancel, on_heartbeat, extra_env=None, progress=None):
        seen.update(cmd=cmd, env=extra_env)

    monkeypatch.setattr(kp, "_stream_subprocess", _fake_stream)
    kp._phase_analyze(**_phase_kwargs())
    assert seen["env"]["GITNEXUS_MEMORY"] == "off"
    assert "--max-old-space-size=4096" in seen["env"]["NODE_OPTIONS"]


def test_phase_analyze_skips_when_memory_never_frees(monkeypatch):
    monkeypatch.setattr(settings, "heavy_job_min_available_mb", 2048)
    monkeypatch.setattr(settings, "heavy_job_wait_seconds", 0)
    monkeypatch.setattr(mg, "available_mb", lambda: 256)
    monkeypatch.setattr(kp, "_gitnexus_invoker", lambda _c: (["gitnexus"], False))
    monkeypatch.setattr(kp, "_analyze_capabilities", lambda _b: frozenset())
    monkeypatch.setattr(kp, "_embedding_args", lambda *a, **kw: ([], {}))
    ran = {"n": 0}

    def _fake_stream(*_a, **_kw):
        ran["n"] += 1

    monkeypatch.setattr(kp, "_stream_subprocess", _fake_stream)
    with pytest.raises(kp.PipelineError) as exc:
        kp._phase_analyze(**_phase_kwargs())
    assert exc.value.error_kind == "memory"
    assert ran["n"] == 0


def test_phase_analyze_reports_interrupt_not_memory(monkeypatch):
    monkeypatch.setattr(settings, "heavy_job_min_available_mb", 2048)
    monkeypatch.setattr(settings, "heavy_job_wait_seconds", 0)
    monkeypatch.setattr(mg, "available_mb", lambda: 256)
    monkeypatch.setattr(kp, "_gitnexus_invoker", lambda _c: (["gitnexus"], False))
    monkeypatch.setattr(kp, "_analyze_capabilities", lambda _b: frozenset())
    monkeypatch.setattr(kp, "_embedding_args", lambda *a, **kw: ([], {}))
    monkeypatch.setattr(kp, "_stream_subprocess", lambda *a, **kw: None)
    kwargs = _phase_kwargs()
    kwargs["cancel"].set()
    with pytest.raises(kp.PipelineError) as exc:
        kp._phase_analyze(**kwargs)
    assert exc.value.error_kind == "interrupted"


# ---------------------------------------------------------------- review 接线

def _review_task(task_no="MEM-GUARD-1"):
    return SimpleNamespace(id=7, task_no=task_no, agent_tool="csc", repo_name="agent-builder")


def _prep_review(monkeypatch, tmp_path, *, available=8192):
    monkeypatch.setattr(settings, "review_log_dir", str(tmp_path))
    monkeypatch.setattr(settings, "review_agent_heap_mb", 2560)
    monkeypatch.setattr(settings, "heavy_job_min_available_mb", 1536)
    monkeypatch.setattr(settings, "heavy_job_wait_seconds", 0)
    monkeypatch.setattr(mg, "available_mb", lambda: available)
    monkeypatch.setattr(ar, "ensure_settings",
                        lambda _db: SimpleNamespace(tool="csc", timeout_seconds=60, executable="csc"))
    monkeypatch.setattr(ar, "cli_path", lambda _tool, _cfg: "csc")
    monkeypatch.setattr(ar, "build_command", lambda _tool, _prompt, _cfg: ["csc", "-p", "p"])


def test_review_agent_runs_with_heap_cap(monkeypatch, tmp_path):
    _prep_review(monkeypatch, tmp_path)
    seen = {}

    def _fake_stream(cmd, cwd, *, log, timeout, cancel=None, extra_env=None, on_line=None, collect=False):
        seen["env"] = extra_env
        ar.report_path("MEM-GUARD-1").write_text('{"findings": []}', encoding="utf-8")
        return rt.StreamResult(returncode=0, tail="", full_output="")

    monkeypatch.setattr(ar.rt, "stream", _fake_stream)
    out = ar.run_review_full(None, _review_task(), cwd=tmp_path, prompt="p")
    assert out["findings"] == []
    assert "--max-old-space-size=2560" in seen["env"]["NODE_OPTIONS"]


def test_review_agent_skips_unit_when_memory_never_frees(monkeypatch, tmp_path):
    _prep_review(monkeypatch, tmp_path, available=256)
    monkeypatch.setattr(ar.rt, "stream",
                        lambda *a, **kw: pytest.fail("内存不足时不应起子进程"))
    with pytest.raises(ar.AgentTransientError):
        ar.run_review_full(None, _review_task(), cwd=tmp_path, prompt="p")
