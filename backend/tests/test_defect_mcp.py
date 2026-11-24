# -*- coding: utf-8 -*-
"""缺陷单 MCP 托管（defect_mcp_manager）核心机制测试。

不拉起真实 node 进程：_spawn / _http_ok / _tcp_open / Popen / 进程探活按需打桩；
runtime 目录指到 tmp_path，避免碰真实 data/defect-mcp。
"""
import json

import pytest

from app import defect_mcp_manager as mgr
from app.config import settings


@pytest.fixture()
def runtime(tmp_path, monkeypatch):
    """runtime（pidfile/日志/令牌）指到临时目录。"""
    rt = tmp_path / "runtime"
    rt.mkdir()
    monkeypatch.setattr(mgr, "_runtime_dir", lambda: rt)
    return rt


@pytest.fixture()
def entry(tmp_path, monkeypatch):
    """假 MCP 入口文件 + 假 node，让 _server_entry 不依赖真实检出。"""
    f = tmp_path / "mcp" / "src" / "server.js"
    f.parent.mkdir(parents=True)
    f.write_text("// stub", encoding="utf-8")
    monkeypatch.setattr(mgr, "_server_entry", lambda: f)
    monkeypatch.setattr(mgr.shutil, "which", lambda name: "/usr/bin/node")
    return f


class _FakeProc:
    """poll() 返回 None = 一直存活。"""

    def __init__(self, pid=7007):
        self.pid = pid

    def poll(self):
        return None


def _write_pidfile(runtime, pid=5001, port=4920):
    (runtime / "server.json").write_text(json.dumps({"pid": pid, "port": port}), encoding="utf-8")


# ---------------------------------------------------------------- 状态

class TestStatus:
    def test_stopped_without_pidfile(self, db, runtime):
        assert mgr.status() == "stopped"

    def test_stale_pidfile_cleared(self, db, runtime, monkeypatch):
        """pid 已死 → 判停并清脏 pidfile（真相源自愈）。"""
        _write_pidfile(runtime, pid=6001)
        monkeypatch.setattr(mgr, "_pid_alive", lambda pid: False)
        assert mgr.status() == "stopped"
        assert not (runtime / "server.json").exists()

    def test_live_pid_but_health_down_is_stopped(self, db, runtime, monkeypatch):
        """进程起着但 /health 不通 ≠ 就绪：比 TCP 可达更严的判据。"""
        _write_pidfile(runtime, pid=5002, port=4921)
        monkeypatch.setattr(mgr, "_pid_alive", lambda pid: True)
        monkeypatch.setattr(mgr, "_http_ok", lambda port: False)
        assert mgr.status() == "stopped"

    def test_running_needs_health(self, db, runtime, monkeypatch):
        _write_pidfile(runtime, pid=5003, port=4922)
        monkeypatch.setattr(mgr, "_pid_alive", lambda pid: True)
        monkeypatch.setattr(mgr, "_http_ok", lambda port: True)
        assert mgr.status() == "running"


# ---------------------------------------------------------------- 令牌

class TestToken:
    def test_generated_once_and_persisted(self, db, runtime):
        tok = mgr._ensure_token(db)
        assert len(tok) >= 20
        assert (runtime / "token.txt").read_text(encoding="utf-8").strip() == tok
        # 二次调用复用库里的值，不再生成
        assert mgr._ensure_token(db) == tok
        assert (runtime / "token.txt").read_text(encoding="utf-8").strip() == tok

    def test_reset_rotates_db_and_file(self, db, runtime):
        old = mgr._ensure_token(db)
        new = mgr.reset_token(db)
        assert new != old
        assert mgr._state(db).token == new
        # 文件热更新是"重置不重启进程"的前提
        assert (runtime / "token.txt").read_text(encoding="utf-8").strip() == new


# ---------------------------------------------------------------- 连接信息

class TestConnectionInfo:
    def test_public_base_wins(self, db, runtime, monkeypatch):
        monkeypatch.setattr(mgr, "detect_local_ip", lambda: "10.1.2.3")
        tok = mgr._ensure_token(db)
        info = mgr.connection_info(db, public_base="defect.example.com", req_host="reqhost")
        assert info["host"] == "defect.example.com"
        assert info["host_source"] == "config"
        assert info["endpoint"] == f"http://defect.example.com:{settings.defect_mcp_port}/mcp"
        assert info["transport"] == "streamable-http"
        assert info["headers"]["X-MCP-Auth"] == tok
        assert info["token"] == tok

    def test_auto_detect_beats_request_host(self, db, runtime, monkeypatch):
        monkeypatch.setattr(mgr, "detect_local_ip", lambda: "172.16.8.42")
        info = mgr.connection_info(db, public_base="", req_host="reqhost")
        assert info["host"] == "172.16.8.42"
        assert info["host_source"] == "auto"

    def test_loopback_fallback(self, db, runtime, monkeypatch):
        monkeypatch.setattr(mgr, "detect_local_ip", lambda: "")
        info = mgr.connection_info(db, public_base="", req_host="")
        assert info["host"] == "127.0.0.1"
        assert info["host_source"] == "fallback"

    def test_json_config_leaves_td_token_to_caller(self, db, runtime, monkeypatch):
        """平台零凭据：配置里只给服务级令牌，身份那行留占位符由使用者自己填。"""
        monkeypatch.setattr(mgr, "detect_local_ip", lambda: "10.1.2.3")
        mgr._ensure_token(db)
        info = mgr.connection_info(db)
        entry_cfg = json.loads(info["json_config"])["mcpServers"]["create-td"]
        assert entry_cfg["type"] == "streamable-http"
        assert entry_cfg["headers"]["X-MCP-Auth"] == info["token"]
        assert "Bearer <" in entry_cfg["headers"]["Authorization"]

    def test_tools_mirror_server_js(self, db, runtime):
        mgr._ensure_token(db)
        info = mgr.connection_info(db)
        names = [t["name"] for t in info["tools"]]
        assert names == ["td_env_probe", "td_env_inspect", "td_env_logs",
                         "td_draft_defect", "td_submit_defect", "td_env_close"]
        # 唯一不可逆动作只有建单
        assert [t["name"] for t in info["tools"] if not t["readonly"]] == ["td_submit_defect"]


# ---------------------------------------------------------------- 启停

class TestStart:
    def test_spawns_with_auth_file(self, db, runtime, entry, monkeypatch):
        state = {"health": False}
        launched = {}

        def fake_spawn(cmd, entry_path, log_fh):
            launched["cmd"] = cmd
            state["health"] = True
            return _FakeProc()

        monkeypatch.setattr(mgr, "status", lambda: "running" if state["health"] else "stopped")
        monkeypatch.setattr(mgr, "_spawn", fake_spawn)
        monkeypatch.setattr(mgr, "_http_ok", lambda port: state["health"])
        monkeypatch.setattr(mgr, "_tcp_open", lambda host, port, timeout=0.6: False)

        info = mgr.start(db)
        st = mgr._state(db)

        assert "--mcp-auth-file" in launched["cmd"]
        assert "--port" in launched["cmd"]
        assert str(runtime / "token.txt") in launched["cmd"]
        assert st.enabled == 1 and st.status == "running"
        assert (runtime / "server.json").exists()
        assert info["status"] == "running"

    def test_idempotent_when_running(self, db, runtime, entry, monkeypatch):
        monkeypatch.setattr(mgr, "status", lambda: "running")
        monkeypatch.setattr(mgr, "_spawn",
                            lambda *a, **k: (_ for _ in ()).throw(AssertionError("不应重复启动")))
        info = mgr.start(db)
        assert info["status"] == "running"
        assert mgr._state(db).enabled == 1

    def test_not_ready_raises_and_marks_error(self, db, runtime, entry, monkeypatch):
        monkeypatch.setattr(mgr, "status", lambda: "stopped")
        monkeypatch.setattr(mgr, "_spawn", lambda cmd, e, fh: _FakeProc())
        monkeypatch.setattr(mgr, "_http_ok", lambda port: False)
        monkeypatch.setattr(mgr, "_tcp_open", lambda host, port, timeout=0.6: False)
        monkeypatch.setattr(mgr, "_terminate_tree", lambda pid: None)
        monkeypatch.setattr(mgr, "_READY_DEADLINE_S", 0.2)

        with pytest.raises(mgr.DefectMcpError):
            mgr.start(db)
        assert mgr._state(db).status == "error"


class TestStop:
    def test_kills_orphan_by_port_when_pidfile_lost(self, db, runtime, monkeypatch):
        """pidfile 丢了但端口还被占：按端口兜底回收，否则下次 start 撞端口。"""
        mgr._state(db)
        killed = []
        monkeypatch.setattr(mgr, "_read_pidfile", lambda: (None, None))
        monkeypatch.setattr(mgr, "_tcp_open", lambda host, port, timeout=0.6: True)
        monkeypatch.setattr(mgr, "_listening_pid_on_port", lambda port: 4242)
        monkeypatch.setattr(mgr, "_terminate_tree", lambda pid: killed.append(pid))

        mgr.stop(db)
        assert killed == [4242]
        assert mgr._state(db).enabled == 0 and mgr._state(db).status == "stopped"

    def test_no_orphan_no_kill(self, db, runtime, monkeypatch):
        mgr._state(db)
        monkeypatch.setattr(mgr, "_read_pidfile", lambda: (5001, 4920))
        monkeypatch.setattr(mgr, "_tcp_open", lambda host, port, timeout=0.6: False)
        monkeypatch.setattr(mgr, "_terminate_tree",
                            lambda pid: (_ for _ in ()).throw(AssertionError("不该再杀")))
        mgr.stop(db)
        assert mgr._state(db).status == "stopped"


class TestReconcile:
    def test_fresh_state_is_not_enabled(self, db, runtime):
        """打开过接入页 ≠ 同意常驻：新建状态默认 enabled=0，开机不自愈。"""
        assert mgr._state(db).enabled == 0

    def test_noop_when_globally_disabled(self, db, runtime, monkeypatch):
        monkeypatch.setattr(settings, "defect_mcp_enabled", False)
        assert mgr.reconcile(db) == {"adopted": 0, "started": 0, "stopped": 0, "skipped": 0}

    def test_skips_when_not_enabled(self, db, runtime, monkeypatch):
        monkeypatch.setattr(settings, "defect_mcp_enabled", True)
        st = mgr._state(db)
        st.enabled = 0
        db.commit()
        summary = mgr.reconcile(db)
        assert summary["skipped"] == 1 and summary["started"] == 0

    def test_adopts_running_instance(self, db, runtime, monkeypatch):
        mgr._state(db).enabled = 1
        db.commit()
        monkeypatch.setattr(mgr, "status", lambda: "running")
        summary = mgr.reconcile(db)
        assert summary["adopted"] == 1
        assert mgr._state(db).status == "running"


# ---------------------------------------------------------------- 进程派生

class TestSpawn:
    def test_detaches_from_backend_process_group(self, tmp_path, monkeypatch):
        """后端 --reload 杀 worker 不能连带掉 MCP。

        Windows 上 start_new_session 被忽略，必须用 creationflags；否则重载一次服务就没了。
        """
        import io
        import os
        import subprocess as sp

        captured = {}

        def fake_popen(cmd, **kw):
            captured.update(kw)
            return _FakeProc()

        monkeypatch.setattr(mgr.subprocess, "Popen", fake_popen)
        entry = tmp_path / "mcp" / "src" / "server.js"
        mgr._spawn(["node", str(entry)], entry, io.BytesIO())

        if os.name == "nt":
            flags = captured["creationflags"]
            assert flags & sp.CREATE_NEW_PROCESS_GROUP and flags & sp.DETACHED_PROCESS
            assert "start_new_session" not in captured
        else:
            assert captured["start_new_session"] is True

    def test_start_reclaims_orphan_via_loopback(self, db, runtime, entry, monkeypatch):
        """启动前的孤儿回收探回环：绑 0.0.0.0 时 connect(host) 在 Windows 上不可靠。"""
        seen = []

        def fake_tcp_open(host, port, timeout=0.6):
            seen.append(host)
            return False

        monkeypatch.setattr(mgr, "_tcp_open", fake_tcp_open)
        monkeypatch.setattr(mgr, "status", lambda: "stopped")
        monkeypatch.setattr(mgr, "_http_ok", lambda port: True)
        monkeypatch.setattr(mgr, "_spawn", lambda cmd, e, fh: _FakeProc())
        mgr.start(db)
        assert seen and seen[0] == "127.0.0.1"


# ---------------------------------------------------------------- 代码索引共挂

def _seed_gateway(db, status="running", port=4900, token="GWTK"):
    from app import models as m
    st = db.get(m.KbGatewayState, 1)  # 启动 reconcile 可能已建了单行
    if st is None:
        st = m.KbGatewayState(id=1)
        db.add(st)
    st.enabled, st.port, st.token, st.status = 1, port, token, status
    db.commit()
    return st


def _stub_gateway(monkeypatch, live="running", graphs=None):
    """统一网关的进程探活与图谱清单都打桩：这里只验回吐结构，不碰真实 node/lsof。"""
    from app import kb_gateway
    monkeypatch.setattr(kb_gateway, "status", lambda: live)
    monkeypatch.setattr(kb_gateway, "detect_local_ip", lambda: "127.0.0.1")
    rows = graphs if graphs is not None else [
        {"id": 2, "name": "agent-builder", "branch": "main",
         "indexed_commit": "4a1f32a1", "status": "running", "scene": "查 main"},
        {"id": 14, "name": "fastgpt-chart-2", "branch": "develop-1.5.0",
         "indexed_commit": "f98c192d", "status": "running", "scene": ""},
    ]
    monkeypatch.setattr(kb_gateway, "graph_rows", lambda db: rows)
    return rows


class TestCodeIndexOptions:
    """接入配置只下发统一网关一条：图谱名由 list_graphs 给，和「代码图谱」页同名。"""

    def test_returns_single_unified_gateway(self, db, monkeypatch):
        _seed_gateway(db)
        _stub_gateway(monkeypatch)

        items = mgr.code_index_options(db, "10.0.0.9", "")

        assert len(items) == 1
        it = items[0]
        assert it["server_name"] == "gitnexus-all"
        assert it["entry"]["type"] == "streamable-http"
        # 本地客户端拿到的是远程可达地址，不是 127.0.0.1
        assert it["entry"]["url"] == "http://10.0.0.9:4900/mcp"
        assert it["entry"]["headers"]["Authorization"] == "Bearer GWTK"
        assert it["status"] == "running"
        # 图谱别名原样带出，界面据此展示与代码图谱页的对应关系
        assert [g["name"] for g in it["graphs"]] == ["agent-builder", "fastgpt-chart-2"]
        assert it["graphs"][0]["indexed_commit"] == "4a1f32a1"

    def test_stopped_gateway_still_listed(self, db, monkeypatch):
        """未运行的网关照实返回 stopped：界面据此提示拉起，而不是静默丢掉一个可选项。"""
        _seed_gateway(db, status="stopped")
        _stub_gateway(monkeypatch, live="stopped")

        items = mgr.code_index_options(db, "10.0.0.9", "")

        assert len(items) == 1 and items[0]["status"] == "stopped"

    def test_endpoint_returns_items(self, client, db, monkeypatch, root_headers):
        _seed_gateway(db)
        _stub_gateway(monkeypatch)

        data = client.get("/api/defect/mcp/code-index", headers=root_headers).json()["items"]

        assert len(data) == 1 and data[0]["server_name"] == "gitnexus-all"
