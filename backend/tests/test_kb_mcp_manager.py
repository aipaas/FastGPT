# -*- coding: utf-8 -*-
"""代码知识库 MCP 接入网关托管（kb_mcp_manager）核心机制测试。

不拉起真实 gitnexus 进程：gitnexus 命令、Popen、TCP 探测、pid 存活按需 monkeypatch；
runtime 与检出目录指到 tmp_path，避免碰真实 data/kb。
"""
import json

import pytest

from app import kb_mcp_manager as mgr
from app import models as m


def make_kb(db, name="agent-builder", branch="main", checkout_dir="", **kw):
    cfg = m.KBRepoConfig(name=name, repo_url="git@example.com:x/y.git", branch=branch,
                         checkout_dir=checkout_dir, **kw)
    db.add(cfg)
    db.commit()
    db.refresh(cfg)
    return cfg


class _FakeProc:
    def __init__(self, pid=4321):
        self.pid = pid

    def poll(self):
        return None  # 一直存活


@pytest.fixture()
def runtime(tmp_path, monkeypatch):
    """runtime 与 data 目录指向临时位置，避免污染真实 kb_data_dir。"""
    data = tmp_path / "kbdata"
    data.mkdir()
    monkeypatch.setattr(mgr, "_data_dir", lambda: data)
    monkeypatch.setattr(mgr, "_runtime_dir", lambda: data / "mcp-runtime")
    monkeypatch.setattr(mgr, "gitnexus_home_dir", lambda: data / "gitnexus-home")
    return data


def _make_indexed_checkout(tmp_path):
    """造一个含 .gitnexus/meta.json 的伪检出目录。"""
    checkout = tmp_path / "checkout"
    (checkout / ".gitnexus").mkdir(parents=True, exist_ok=True)
    (checkout / ".gitnexus" / "meta.json").write_text(
        json.dumps({"lastCommit": "abc123def", "stats": {"nodes": 10, "embeddings": 5}}),
        encoding="utf-8")
    return checkout


class TestConnectionInfo:
    def test_uses_public_base_first(self):
        class C:
            id = 1; name = "demo"; mcp_port = 4810; mcp_token = "tok123"; mcp_status = "running"
        info = mgr.connection_info(C(), public_base="10.0.0.9", req_host="reqhost")
        assert info["url"] == "http://10.0.0.9:4810"
        assert info["messages_endpoint"] == "http://10.0.0.9:4810/mcp"
        assert info["sse_endpoint"] == "http://10.0.0.9:4810/sse"
        assert info["headers"]["Authorization"] == "Bearer tok123"
        assert info["transport"] == "streamable-http"
        assert info["host_source"] == "config"

    def test_falls_back_to_request_host(self, monkeypatch):
        # 显式配置为空且探测不到本机对外 IP 时，才回落请求 Host
        monkeypatch.setattr(mgr, "detect_local_ip", lambda: "")
        class C:
            id = 1; name = "demo"; mcp_port = 4811; mcp_token = ""; mcp_status = "stopped"
        info = mgr.connection_info(C(), public_base="", req_host="platform.local")
        assert info["host"] == "platform.local"
        assert info["host_source"] == "request"
        assert info["port"] == 4811


class TestHostResolution:
    """#6 端点主机：探测本机网卡 IP 优先于请求 Host，去掉 localhost 默认。"""

    def test_auto_detect_beats_request_host(self, monkeypatch):
        monkeypatch.setattr(mgr, "detect_local_ip", lambda: "172.16.8.42")
        class C:
            id = 1; name = "demo"; mcp_port = 4820; mcp_token = "t"; mcp_status = "running"
        info = mgr.connection_info(C(), public_base="", req_host="platform.local")
        assert info["host"] == "172.16.8.42"
        assert info["host_source"] == "auto"
        assert info["url"] == "http://172.16.8.42:4820"

    def test_config_wins_over_detect(self, monkeypatch):
        monkeypatch.setattr(mgr, "detect_local_ip", lambda: "172.16.8.42")
        class C:
            id = 1; name = "demo"; mcp_port = 4821; mcp_token = "t"; mcp_status = "running"
        info = mgr.connection_info(C(), public_base="kb.example.com")
        assert info["host"] == "kb.example.com"
        assert info["host_source"] == "config"

    def test_final_fallback_is_loopback(self, monkeypatch):
        monkeypatch.setattr(mgr, "detect_local_ip", lambda: "")
        class C:
            id = 1; name = "demo"; mcp_port = 4822; mcp_token = "t"; mcp_status = "running"
        info = mgr.connection_info(C(), public_base="", req_host="")
        assert info["host"] == "127.0.0.1"
        assert info["host_source"] == "fallback"

    def test_detect_local_ip_returns_non_loopback(self):
        # 不打桩：真实探测（CI/本机通常有对外网卡），断言形态合法即可
        ip = mgr.detect_local_ip()
        assert ip == "" or (not ip.startswith("127.") and ip.count(".") == 3)


class TestJsonConfig:
    """#5 MCP JSON：可直接粘贴给 Agent 的 mcpServers 结构 + 跨库组级条目。"""

    def _cfg(self, token="secret-tok"):
        class C:
            id = 1
            name = "agent-builder"
            mcp_port = 4830
            mcp_token = token
            mcp_status = "running"
        return C()

    def test_json_config_single_repo(self, monkeypatch):
        monkeypatch.setattr(mgr, "detect_local_ip", lambda: "10.1.2.3")
        info = mgr.connection_info(self._cfg(), public_base="")
        parsed = json.loads(info["json_config"])
        servers = parsed["mcpServers"]
        assert "gitnexus-agent-builder" in servers
        entry = servers["gitnexus-agent-builder"]
        assert entry["type"] == "streamable-http"
        assert entry["url"] == "http://10.1.2.3:4830/mcp"
        assert entry["headers"]["Authorization"] == "Bearer secret-tok"
        # 单成员不追加组级条目
        assert all(not k.startswith("gitnexus-kb-") for k in servers)

    def test_json_config_dedupes_group_when_same_endpoint(self, monkeypatch):
        # 单一共享网关：组级条目与仓级 url+token 相同 -> 不重复暴露（避免出现
        # 只差一个分隔符、内容完全相同的两段 JSON，让“复制 JSON”显得没用）。
        monkeypatch.setattr(mgr, "detect_local_ip", lambda: "10.1.2.3")
        info = mgr.connection_info(self._cfg(), public_base="",
                                    group_name="kb-all", group_members=2)
        servers = json.loads(info["json_config"])["mcpServers"]
        assert "gitnexus-agent-builder" in servers
        assert "gitnexus-kb-all" not in servers
        assert len(servers) == 1


class TestStatus:
    def test_stopped_without_pidfile(self, db, runtime):
        cfg = make_kb(db, name="idle")
        assert mgr.status_mcp(cfg) == "stopped"

    def test_running_with_live_pid_and_open_port(self, db, runtime, monkeypatch):
        cfg = make_kb(db, name="alive", mcp_port=4899)
        runtime.mkdir(parents=True, exist_ok=True)
        (runtime / "mcp-runtime").mkdir(parents=True, exist_ok=True)
        pf = mgr._runtime_dir() / f"kb-mcp-{cfg.id}.json"
        pf.write_text(json.dumps({"pid": 5001, "repo": cfg.name, "port": 4899,
                                   "checkout": str(mgr._checkout_dir(cfg)),
                                   "gitnexusHome": str(mgr.gitnexus_home_dir())}), encoding="utf-8")
        monkeypatch.setattr(mgr, "_pid_alive", lambda pid: True)
        monkeypatch.setattr(mgr, "_tcp_open", lambda host, port, timeout=0.6: True)
        assert mgr.status_mcp(cfg) == "running"

    def test_stale_pidfile_cleared(self, db, runtime, monkeypatch):
        """pid 已死 → 判停并清脏 pidfile（真相源自愈）。"""
        cfg = make_kb(db, name="dead", mcp_port=4898)
        mgr._runtime_dir().mkdir(parents=True, exist_ok=True)
        pf = mgr._runtime_dir() / f"kb-mcp-{cfg.id}.json"
        pf.write_text(json.dumps({"pid": 6001, "port": 4898, "checkout": str(mgr._checkout_dir(cfg)),
                                   "gitnexusHome": str(mgr.gitnexus_home_dir())}),
                      encoding="utf-8")
        monkeypatch.setattr(mgr, "_pid_alive", lambda pid: False)
        assert mgr.status_mcp(cfg) == "stopped"
        assert not pf.exists()


class TestStartMcp:
    def test_start_rejects_when_not_indexed(self, db, runtime, tmp_path, monkeypatch):
        cfg = make_kb(db, name="empty", checkout_dir=str(tmp_path / "noindex"))
        with pytest.raises(mgr.KbMcpError) as exc:
            mgr.start_mcp(db, cfg)
        assert exc.value.status == 409

    def test_start_spawns_and_persists(self, db, runtime, tmp_path, monkeypatch):
        checkout = _make_indexed_checkout(tmp_path)
        cfg = make_kb(db, name="indexed", checkout_dir=str(checkout), mcp_port=0)
        monkeypatch.setattr(mgr, "_gitnexus_base", lambda ck: ["gitnexus"])
        # 分配阶段端口空闲（False），Popen "拉起"后就绪（True）
        state = {"ready": False}
        monkeypatch.setattr(mgr, "_tcp_open", lambda host, port, timeout=0.6: state["ready"])
        launched = {}

        def fake_popen(cmd, **kw):
            launched["cmd"] = cmd
            launched["cwd"] = kw.get("cwd")
            state["ready"] = True
            return _FakeProc(pid=7007)

        monkeypatch.setattr(mgr.subprocess, "Popen", fake_popen)
        info = mgr.start_mcp(db, cfg)
        db.refresh(cfg)
        assert cfg.mcp_enabled == 1
        assert cfg.mcp_status == "running"
        assert cfg.mcp_token  # 已生成 Bearer
        assert launched["cmd"][1] == "mcp" and "--http" in launched["cmd"]
        assert launched["cwd"] == str(checkout)
        assert info["messages_endpoint"].endswith("/mcp")
        # pidfile 落地
        assert (mgr._runtime_dir() / f"kb-mcp-{cfg.id}.json").exists()

    def test_start_idempotent_when_running(self, db, runtime, tmp_path, monkeypatch):
        checkout = _make_indexed_checkout(tmp_path)
        cfg = make_kb(db, name="idemp", checkout_dir=str(checkout), mcp_port=4860,
                      mcp_enabled=1, mcp_token="keep")
        mgr._runtime_dir().mkdir(parents=True, exist_ok=True)
        (mgr._runtime_dir() / f"kb-mcp-{cfg.id}.json").write_text(
            json.dumps({"pid": 8008, "port": 4860, "checkout": str(checkout),
                        "gitnexusHome": str(mgr.gitnexus_home_dir())}), encoding="utf-8")
        monkeypatch.setattr(mgr, "_pid_alive", lambda pid: True)
        monkeypatch.setattr(mgr, "_tcp_open", lambda host, port, timeout=0.6: True)
        # 不应再 Popen：若调用则抛错以暴露
        monkeypatch.setattr(mgr.subprocess, "Popen",
                            lambda *a, **k: (_ for _ in ()).throw(AssertionError("不应重复启动")))
        info = mgr.start_mcp(db, cfg)
        assert info["status"] == "running"


class TestPortAlloc:
    def test_preferred_base_plus_id(self, db, runtime, monkeypatch):
        cfg = make_kb(db, name="p0")  # id 自增，未知；断言分配值 >= port_start
        monkeypatch.setattr(mgr, "_tcp_open", lambda host, port, timeout=0.6: False)  # 全空闲
        from app.config import settings
        port = mgr._alloc_port(cfg)
        assert port >= settings.kb_mcp_port_start

    def test_scan_up_when_occupied(self, db, runtime, monkeypatch):
        cfg = make_kb(db, name="p1", mcp_port=0)
        base = __import__("app.config", fromlist=["settings"]).settings.kb_mcp_port_start + cfg.id
        used = {base}

        def probe(host, port, timeout=0.6):
            return port in used  # True=占用
        monkeypatch.setattr(mgr, "_tcp_open", probe)
        port = mgr._alloc_port(cfg)
        assert port == base + 1  # 顺延避开占用端口


class TestReconcile:
    def test_skips_repo_without_index(self, db, runtime, tmp_path):
        make_kb(db, name="noidx", checkout_dir=str(tmp_path / "missing"), mcp_enabled=1)
        summary = mgr.reconcile_kb_mcp_servers(db)
        assert summary["skipped"] == 1
        assert summary["started"] == 0

    def test_noop_when_globally_disabled(self, db, runtime, tmp_path, monkeypatch):
        from app.config import settings
        monkeypatch.setattr(settings, "kb_mcp_enabled", False)
        make_kb(db, name="off", checkout_dir=str(_make_indexed_checkout(tmp_path)), mcp_enabled=1)
        summary = mgr.reconcile_kb_mcp_servers(db)
        assert summary == {"adopted": 0, "started": 0, "stopped": 0, "skipped": 0}
