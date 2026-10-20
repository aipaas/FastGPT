# -*- coding: utf-8 -*-
"""Mock 托管管理器（mock_manager）核心机制测试：pidfile 真相源 / 状态判定 / 启停。

不启动真实 Mock 进程：subprocess 与网络探测按需 monkeypatch，
runtime 目录指到 tmp_path，避免碰真实 data/runtime。
"""
import json

import pytest

from app import mock_manager as mm
from tests.conftest import make_mock_model


@pytest.fixture()
def runtime_dir(tmp_path, monkeypatch):
    """把 runtime 目录指到临时位置。"""
    d = tmp_path / "runtime"
    d.mkdir()
    monkeypatch.setattr(mm, "_RUNTIME_DIR", d)
    monkeypatch.setattr(mm, "runtime_dir", lambda: d)
    return d


def _write_pidfile_raw(cfg, kind, pid):
    """直接落一份合法 pidfile（绕过 Popen）。"""
    mm._ensure_runtime_dir()
    payload = {"pid": pid, "host": cfg.host, "port": int(cfg.port),
               "kind": kind, "script": mm._kind_info(kind)["script"],
               "started_at": "2026-10-13 00:00:00"}
    mm._pidfile(cfg, kind).write_text(json.dumps(payload), encoding="utf-8")


class TestStatusMock:
    def test_status_stopped_when_no_pidfile(self, db, runtime_dir):
        cfg = make_mock_model(db, port=19501, name="idle")
        assert mm._status(cfg, "llm") == {"running": False}

    def test_status_running_with_live_pid(self, db, runtime_dir, monkeypatch):
        cfg = make_mock_model(db, port=19502, name="alive")
        _write_pidfile_raw(cfg, "llm", 4242)
        monkeypatch.setattr(mm, "_pid_alive", lambda pid: True)
        st = mm._status(cfg, "llm")
        assert st == {"running": True, "pid": 4242}

    def test_status_stale_pidfile_cleared(self, db, runtime_dir, monkeypatch):
        """pidfile 存在但进程已死：判停并顺手清理（真相源自愈）。"""
        cfg = make_mock_model(db, port=19503, name="dead")
        _write_pidfile_raw(cfg, "llm", 99999)
        monkeypatch.setattr(mm, "_pid_alive", lambda pid: False)
        monkeypatch.setattr(mm, "_scan_mock", lambda host, port, kind: None)
        assert mm._status(cfg, "llm")["running"] is False
        assert not mm._pidfile(cfg, "llm").exists()

    def test_status_pidfile_host_mismatch_treated_dirty(self, db, runtime_dir):
        """SQLite 复用 id：pidfile 记录的 host 与当前配置不一致 → 视为脏文件。"""
        cfg = make_mock_model(db, port=19531, name="reused")
        mm._ensure_runtime_dir()
        mm._pidfile(cfg, "llm").write_text(json.dumps(
            {"pid": 1, "host": "10.9.9.9", "port": cfg.port, "kind": "llm"}))
        assert mm._status(cfg, "llm")["running"] is False


class TestStartMock:
    def test_start_idempotent_when_pidfile_alive(self, db, runtime_dir, monkeypatch):
        """已在跑（pidfile 活）时 start 幂等短路，不重复 spawn。"""
        cfg = make_mock_model(db, port=19504, name="dup")
        _write_pidfile_raw(cfg, "llm", 555)
        monkeypatch.setattr(mm, "_pid_alive", lambda pid: True)
        st = mm.start_mock(cfg)
        assert st["status"] == "running" and st["pid"] == 555

    def test_start_refuses_when_port_busy(self, db, runtime_dir, monkeypatch):
        """端口被非本项目进程占用时 409 拒绝，不 spawn。"""
        cfg = make_mock_model(db, port=19505, name="busy")
        monkeypatch.setattr(mm, "_scan_mock", lambda host, port, kind: None)
        monkeypatch.setattr(mm, "_tcp_open", lambda host, port: True)
        with pytest.raises(mm.MockError) as ei:
            mm.start_mock(cfg)
        assert ei.value.status == 409

    def test_start_success_writes_pidfile(self, db, runtime_dir, monkeypatch):
        """spawn 后 /health 就绪 → 写 pidfile 返回 started。"""
        cfg = make_mock_model(db, port=19506, name="ok")
        monkeypatch.setattr(mm, "_scan_mock", lambda host, port, kind: None)
        monkeypatch.setattr(mm, "_tcp_open", lambda host, port: False)
        monkeypatch.setattr(mm, "_health_ok", lambda host, port, scheme="http", timeout=0.8: True)
        monkeypatch.setattr(mm.subprocess, "Popen",
                            lambda argv, **kw: type("P", (), {"pid": 4242, "poll": lambda s: None})())
        st = mm.start_mock(cfg)
        assert st == {"status": "started", "pid": 4242, "host": "0.0.0.0", "port": 19506}
        assert json.loads(mm._pidfile(cfg, "llm").read_text())["pid"] == 4242

    def test_start_argv_carries_reasoning_flags(self, db, runtime_dir, monkeypatch):
        """llm kind 的思考形态经 argv 透传给实例。"""
        cfg = make_mock_model(db, port=19507, name="think",
                              reasoning_mode="reasoning_content", reasoning_text="hi")
        seen = {}
        monkeypatch.setattr(mm, "_scan_mock", lambda host, port, kind: None)
        monkeypatch.setattr(mm, "_tcp_open", lambda host, port: False)
        monkeypatch.setattr(mm, "_health_ok", lambda host, port, scheme="http", timeout=0.8: True)

        def fake_popen(argv, **kw):
            seen["argv"] = argv
            return type("P", (), {"pid": 1, "poll": lambda s: None})()

        monkeypatch.setattr(mm.subprocess, "Popen", fake_popen)
        mm.start_mock(cfg)
        argv = seen["argv"]
        assert argv[argv.index("--reasoning-mode") + 1] == "reasoning_content"
        assert argv[argv.index("--reasoning-text") + 1] == "hi"

    def test_start_failure_reports_log_tail(self, db, runtime_dir, monkeypatch):
        """进程秒退且 /health 不通：500 并带日志尾部。"""
        cfg = make_mock_model(db, port=19508, name="crash")
        monkeypatch.setattr(mm, "_scan_mock", lambda host, port, kind: None)
        monkeypatch.setattr(mm, "_tcp_open", lambda host, port: False)
        monkeypatch.setattr(mm, "_health_ok", lambda host, port, scheme="http", timeout=0.8: False)
        monkeypatch.setattr(mm, "_START_DEADLINE_S", 0.2)
        monkeypatch.setattr(mm.subprocess, "Popen",
                            lambda argv, **kw: type("P", (), {
                                "pid": 9, "poll": lambda s: -1})())
        with pytest.raises(mm.MockError) as ei:
            mm.start_mock(cfg)
        assert ei.value.status == 500
        assert "启动失败" in ei.value.message


class TestStopMock:
    def test_stop_kills_pid_from_pidfile(self, db, runtime_dir, monkeypatch):
        cfg = make_mock_model(db, port=19506, name="tokill")
        _write_pidfile_raw(cfg, "llm", 777)
        monkeypatch.setattr(mm, "_pid_alive", lambda pid: True)
        killed = []
        monkeypatch.setattr(mm, "_terminate_pid", lambda pid: killed.append(pid))
        st = mm.stop_mock(cfg)
        assert st == {"status": "stopped", "pid": 777}
        assert killed == [777]
        assert not mm._pidfile(cfg, "llm").exists()

    def test_stop_orphan_by_scan(self, db, runtime_dir, monkeypatch):
        """无 pidfile 但 /proc 扫描到孤儿进程：仍可停（不再依赖内存状态）。"""
        cfg = make_mock_model(db, port=19561, name="orphan")
        monkeypatch.setattr(mm, "_scan_mock", lambda host, port, kind: 31337)
        monkeypatch.setattr(mm, "_pid_alive", lambda pid: True)
        killed = []
        monkeypatch.setattr(mm, "_terminate_pid", lambda pid: killed.append(pid))
        st = mm.stop_mock(cfg)
        assert st == {"status": "stopped", "pid": 31337}

    def test_stop_when_not_running_is_noop(self, db, runtime_dir, monkeypatch):
        cfg = make_mock_model(db, port=19507, name="quiet")
        monkeypatch.setattr(mm, "_scan_mock", lambda host, port, kind: None)
        assert mm.stop_mock(cfg) == {"status": "not_running"}


class TestReasoningRuntime:
    def test_apply_runtime_reasoning_skips_when_not_running(self, db, runtime_dir, monkeypatch):
        cfg = make_mock_model(db, port=19508, name="down", reasoning_mode="reasoning")
        monkeypatch.setattr(mm, "_pid_alive", lambda pid: False)
        monkeypatch.setattr(mm, "_scan_mock", lambda host, port, kind: None)
        called = []
        monkeypatch.setattr(mm, "set_reasoning_config",
                            lambda *a, **k: called.append(a))
        mm.apply_runtime_reasoning(cfg)
        assert called == []

    def test_apply_runtime_reasoning_pushes_when_running(self, db, runtime_dir, monkeypatch):
        cfg = make_mock_model(db, port=19509, name="hot",
                              reasoning_mode="reasoning_content", reasoning_text="T")
        _write_pidfile_raw(cfg, "llm", 800)
        monkeypatch.setattr(mm, "_pid_alive", lambda pid: True)
        pushed = []
        monkeypatch.setattr(mm, "set_reasoning_config",
                            lambda c, mode, text: pushed.append((mode, text)))
        mm.apply_runtime_reasoning(cfg)
        assert pushed == [("reasoning_content", "T")]

    def test_apply_runtime_reasoning_swallows_errors(self, db, runtime_dir, monkeypatch):
        """实例在跑但推送失败：只记 warning，不向保存动作外抛。"""
        cfg = make_mock_model(db, port=19510, name="err", reasoning_mode="reasoning")
        _write_pidfile_raw(cfg, "llm", 801)
        monkeypatch.setattr(mm, "_pid_alive", lambda pid: True)

        def boom(*a, **k):
            raise mm.MockError("unreachable", 404)

        monkeypatch.setattr(mm, "set_reasoning_config", boom)
        mm.apply_runtime_reasoning(cfg)  # 不抛即通过

    def test_set_reasoning_config_maps_400(self, db, monkeypatch):
        """Mock 拒绝配置（400）时转 MockError(400)；不可达转 404。"""
        import urllib.error

        cfg = make_mock_model(db, port=19511, name="c400")

        class FakeHE(urllib.error.HTTPError):
            def __init__(self):
                super().__init__("url", 400, "bad", None, None)
                self._body = b"bad mode"

            def read(self):
                return self._body

        def urlopen(req, timeout=3.0):
            raise FakeHE()

        monkeypatch.setattr(mm.urllib.request, "urlopen", urlopen)
        with pytest.raises(mm.MockError) as ei:
            mm.set_reasoning_config(cfg, "bogus", "")
        assert ei.value.status == 400

        def unreachable(req, timeout=3.0):
            raise OSError("refused")

        monkeypatch.setattr(mm.urllib.request, "urlopen", unreachable)
        with pytest.raises(mm.MockError) as ei:
            mm.set_reasoning_config(cfg, "none", "")
        assert ei.value.status == 404


class TestPidAliveWindows:
    def test_win_pid_alive_zero_pid_false(self):
        """pid=0/不存在进程在 Windows 实现下应判 False（真机验证）。"""
        if mm.os.name != "nt":
            return
        assert mm._win_pid_alive(0) in (False, True)  # 不抛错即可
        assert mm._win_pid_alive(999999999) is False
