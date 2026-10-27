# -*- coding: utf-8 -*-
"""MCP 服务快照（kb_serve）：读写分离的发布、切换与回落。

不拉真实 gitnexus：只造目录形态的构建槽（图谱本体 + 解析缓存 + 写侧 WAL + 嵌套 gitlink），
验证「拷什么、改什么、换什么、失败留什么」这四件事，全部落在 tmp_path。
"""
import json
import shutil
from pathlib import Path

import pytest

from app import kb_mcp_manager as mgr
from app import kb_serve as serve
from app import models as m
from app.config import settings
from app.gitnexus_home import gitnexus_home_dir, read_registry_at, write_registry_at
from tools import kb_pipeline as kp


@pytest.fixture()
def kbroot(tmp_path, monkeypatch):
    """kb_data_dir 指向临时位置；serve 目录与 serve HOME 由其派生，避免污染真实 data/kb。"""
    data = tmp_path / "kbdata"
    (data / "checkouts").mkdir(parents=True)
    monkeypatch.setattr(settings, "kb_data_dir", str(data))
    monkeypatch.setattr(settings, "kb_gitnexus_home", "")
    monkeypatch.setattr(settings, "kb_serve_dir", "")
    monkeypatch.setattr(settings, "kb_serve_gitnexus_home", "")
    monkeypatch.setattr(settings, "kb_serve_enabled", True)
    monkeypatch.setattr(settings, "kb_serve_keep_prev", True)
    return data


@pytest.fixture(autouse=True)
def plenty_disk(monkeypatch):
    """磁盘闸门不依赖真机余量：否则跑机盘一满，这些用例就红得不讲道理。"""
    monkeypatch.setattr(serve, "disk_free", lambda _p: 1024 ** 4)


class _Log:
    def __init__(self):
        self.lines = []

    def log(self, level, msg):
        self.lines.append((level, msg))


def _cfg(name="repo-a", checkout_dir=""):
    return m.KBRepoConfig(name=name, repo_url="git@example.com:x/y.git",
                          checkout_dir=checkout_dir)


def _make_slot(data: Path, name: str, commit: str, *, with_graph: bool = True):
    """造一份构建槽：工作树 + .gitnexus（图谱本体/元信息/解析缓存/写侧 WAL）+ 嵌套 gitlink。"""
    checkout = data / "checkouts" / name
    graph = checkout / ".gitnexus"
    (graph / "parse-cache").mkdir(parents=True)
    (checkout / "src").mkdir(parents=True)
    (checkout / ".git" / "modules").mkdir(parents=True)
    (checkout / "src" / "a.ts").write_text("export const a = 1;", encoding="utf-8")
    (checkout / ".git" / "config").write_text("[core]\n", encoding="utf-8")
    (graph / "meta.json").write_text(
        json.dumps({"repoPath": str(checkout), "lastCommit": commit}), encoding="utf-8")
    (graph / "gitnexus.json").write_text(
        json.dumps({"repoPath": str(checkout)}), encoding="utf-8")
    if with_graph:
        (graph / "lbug").write_bytes(b"G" * 4096)
    # analyze 的增量基线与写者中间态：都不该进快照
    (graph / "parse-cache" / "big.bin").write_bytes(b"C" * 8192)
    (graph / "lbug.wal").write_bytes(b"W" * 100)
    (graph / "lbug.shadow").write_bytes(b"S" * 100)
    # 嵌套仓库的 .git 是文本文件，内容指向构建槽的对象库
    nested = checkout / "FastGPT"
    nested.mkdir()
    (nested / ".git").write_text(f"gitdir: {checkout / '.git' / 'modules' / 'FastGPT'}\n",
                                 encoding="utf-8")
    return checkout


def _seed_registry(entries):
    write_registry_at(gitnexus_home_dir(), entries)


def _ready_slot(path: Path):
    """搭一份“完整可服务”的快照槽（图谱本体 + 元信息都在）。"""
    (path / ".gitnexus").mkdir(parents=True, exist_ok=True)
    (path / ".gitnexus" / "lbug").write_bytes(b"G")
    (path / ".gitnexus" / "meta.json").write_text("{}", encoding="utf-8")
    return path


class TestSlotResolution:
    def test_falls_back_to_build_slot_without_snapshot(self, kbroot):
        cfg = _cfg()
        assert serve.has_snapshot(cfg) is False
        assert serve.serving_dir(cfg) == serve.build_checkout_dir(cfg)
        assert serve.is_serving_snapshot(cfg) is False

    def test_serves_snapshot_when_ready(self, kbroot):
        _make_slot(kbroot, "repo-a", "abc123456")
        slot = _ready_slot(serve.slot_dir(_cfg()))
        assert serve.serving_dir(_cfg()) == slot
        assert serve.is_serving_snapshot(_cfg()) is True
        assert serve.serving_home_env(_cfg()) == {"GITNEXUS_HOME": str(serve.serve_home_dir())}

    def test_half_graph_is_not_ready(self, kbroot):
        """只有 meta.json 没有图谱本体 = 半成品，不能当可服务快照。"""
        _make_slot(kbroot, "repo-a", "abc123456")
        slot = serve.slot_dir(_cfg())
        (slot / ".gitnexus").mkdir(parents=True)
        (slot / ".gitnexus" / "meta.json").write_text("{}", encoding="utf-8")
        assert serve.slot_ready(slot) is False

    def test_disabled_switch_never_serves_snapshot(self, kbroot, monkeypatch):
        """开关关闭时即使快照完整也不走快照槽 —— 完整才证明是开关在起作用，不是槽本身不合格。"""
        monkeypatch.setattr(settings, "kb_serve_enabled", False)
        _ready_slot(serve.slot_dir(_cfg()))
        assert serve.serving_dir(_cfg()) == serve.build_checkout_dir(_cfg())
        assert serve.has_snapshot(_cfg()) is False

    def test_home_env_pairs_with_dir(self, kbroot):
        """快照槽配 serve HOME、构建槽配构建 HOME：错配会让跨库成员解析回另一侧。"""
        cfg = _cfg()
        assert serve.serving_home_env(cfg)["GITNEXUS_HOME"] == str(gitnexus_home_dir())
        slot = serve.slot_dir(cfg)
        (slot / ".gitnexus").mkdir(parents=True)
        (slot / ".gitnexus" / "lbug").write_bytes(b"G")
        (slot / ".gitnexus" / "meta.json").write_text("{}", encoding="utf-8")
        assert serve.serving_home_env(cfg) == {"GITNEXUS_HOME": str(serve.serve_home_dir())}


class TestPublish:
    def test_publish_copies_graph_only_and_rewrites_paths(self, kbroot):
        checkout = _make_slot(kbroot, "repo-a", "abc123456def")
        _seed_registry([{"name": "repo-a", "path": str(checkout),
                         "storagePath": str(checkout / ".gitnexus")}])
        (gitnexus_home_dir() / "groups" / "g1").mkdir(parents=True)
        (gitnexus_home_dir() / "groups" / "g1" / "bridge.lbug").write_bytes(b"B")

        summary = serve.publish_snapshot(_cfg(), log=_Log())

        slot = serve.slot_dir(_cfg())
        assert serve.slot_ready(slot)
        # 工作树与 .git 进快照（MCP 有 fs.readFile 与 git 类工具）
        assert (slot / "src" / "a.ts").is_file() and (slot / ".git" / "config").is_file()
        # 解析缓存与写侧中间态绝不进快照
        assert not (slot / ".gitnexus" / "parse-cache").exists()
        assert not (slot / ".gitnexus" / "lbug.wal").exists()
        assert not (slot / ".gitnexus" / "lbug.shadow").exists()
        # repoPath 必须指回快照槽，否则网关顺着它回读构建槽、隔离白做
        meta = json.loads((slot / ".gitnexus" / "meta.json").read_text(encoding="utf-8"))
        assert Path(meta["repoPath"]) == slot
        assert meta["lastCommit"] == "abc123456def"
        # 嵌套 gitlink 改指快照自己的对象库
        gitlink = (slot / "FastGPT" / ".git").read_text(encoding="utf-8")
        assert str(checkout) not in gitlink and str(slot) in gitlink
        # serve 注册表只收录有快照的条目，path/storagePath 落在快照槽
        reg = read_registry_at(serve.serve_home_dir())
        assert Path(reg[0]["path"]) == slot and Path(reg[0]["storagePath"]) == slot / ".gitnexus"
        # 跨库产物整份复制（成员按登记名解析，路径无关）
        assert (serve.serve_home_dir() / "groups" / "g1" / "bridge.lbug").is_file()
        assert summary["commit"] == "abc123456def" and summary["registryKept"] == 1
        assert summary["gitlinksRebased"] == 1 and summary["repoPathRewritten"] == 2

    def test_second_publish_keeps_prev(self, kbroot):
        _make_slot(kbroot, "repo-a", "abc123456def")
        serve.publish_snapshot(_cfg())
        first_slot = serve.slot_dir(_cfg())
        (first_slot / ".gitnexus" / "meta.json").write_text(
            json.dumps({"repoPath": str(first_slot), "lastCommit": "zzz999999"}),
            encoding="utf-8")
        # 新一轮构建：commit 变了
        (kbroot / "checkouts" / "repo-a" / ".gitnexus" / "meta.json").write_text(
            json.dumps({"repoPath": str(kbroot / "checkouts" / "repo-a"),
                        "lastCommit": "new111111"}), encoding="utf-8")

        serve.publish_snapshot(_cfg())

        prev = serve.prev_dir(_cfg())
        assert serve.slot_ready(prev) is True
        assert json.loads((prev / ".gitnexus" / "meta.json").read_text(
            encoding="utf-8"))["lastCommit"] == "zzz999999"
        assert not serve.staging_dir(_cfg()).exists()

    def test_keep_prev_off_removes_old_slot(self, kbroot, monkeypatch):
        monkeypatch.setattr(settings, "kb_serve_keep_prev", False)
        _make_slot(kbroot, "repo-a", "abc123456def")
        serve.publish_snapshot(_cfg())
        serve.publish_snapshot(_cfg())
        assert serve.prev_dir(_cfg()).exists() is False
        assert serve.slot_ready(serve.slot_dir(_cfg())) is True

    def test_stale_staging_from_interrupted_run_is_discarded(self, kbroot):
        _make_slot(kbroot, "repo-a", "abc123456def")
        staging = serve.staging_dir(_cfg())
        staging.mkdir(parents=True)
        (staging / "junk.txt").write_text("上次中断的残留", encoding="utf-8")

        serve.publish_snapshot(_cfg())

        assert not (serve.slot_dir(_cfg()) / "junk.txt").exists()


class TestPublishFailures:
    def test_missing_graph_raises_analyzer(self, kbroot):
        _make_slot(kbroot, "repo-a", "abc", with_graph=False)
        with pytest.raises(serve.ServeError) as exc:
            serve.publish_snapshot(_cfg())
        assert exc.value.kind == "analyzer"

    def test_disk_shortage_raises_disk_and_keeps_old_snapshot(self, kbroot, monkeypatch):
        checkout = _make_slot(kbroot, "repo-a", "abc123456def")
        serve.publish_snapshot(_cfg())
        slot = serve.slot_dir(_cfg())
        before = (slot / ".gitnexus" / "meta.json").read_text(encoding="utf-8")

        monkeypatch.setattr(serve, "disk_free", lambda _p: 1024 ** 2)
        with pytest.raises(serve.ServeError) as exc:
            serve.publish_snapshot(_cfg())
        assert exc.value.kind == "disk"
        # 失败必须把网关留在上一版可用状态：旧快照内容一字未动
        assert (slot / ".gitnexus" / "meta.json").read_text(encoding="utf-8") == before
        assert serve.slot_ready(slot) is True
        assert not serve.staging_dir(_cfg()).exists()
        assert checkout.is_dir()

    def test_copy_failure_cleans_staging(self, kbroot, monkeypatch):
        _make_slot(kbroot, "repo-a", "abc123456def")
        monkeypatch.setattr(serve.shutil, "copytree",
                            lambda *a, **k: (_ for _ in ()).throw(OSError("disk I/O")))
        with pytest.raises(serve.ServeError) as exc:
            serve.publish_snapshot(_cfg())
        assert exc.value.kind == "disk"
        assert not serve.staging_dir(_cfg()).exists()


class TestFootprint:
    def test_footprint_excludes_analyzer_scratch(self, kbroot):
        checkout = _make_slot(kbroot, "repo-a", "abc")
        kept = serve.snapshot_footprint(checkout)
        all_bytes = sum(f.stat().st_size for f in checkout.rglob("*") if f.is_file())
        assert kept < all_bytes                      # 解析缓存/WAL/shadow 不算进快照
        # 差额必须正好是这三样（8KB 缓存 + 100B WAL + 100B shadow），多一分少一分都是口径错
        assert all_bytes - kept == 8192 + 100 + 100

    def test_reserve_is_two_times_footprint_plus_margin(self, kbroot):
        checkout = _make_slot(kbroot, "repo-a", "abc")
        assert serve.snapshot_reserve(checkout) == (
            serve.snapshot_footprint(checkout) * 2 + serve.SNAPSHOT_MIN_FREE_MARGIN)


class TestRegistry:
    def test_repo_without_snapshot_is_not_registered_in_serve_view(self, kbroot):
        """没快照的仓不进 serve 视图：留一条指向构建槽的条目 = 查询又跟 analyze 抢同一本库。"""
        checkout = _make_slot(kbroot, "repo-a", "abc")
        c2 = _make_slot(kbroot, "repo-b", "def")
        _seed_registry([
            {"name": "repo-a", "path": str(checkout), "storagePath": str(checkout / ".gitnexus")},
            {"name": "repo-b", "path": str(c2), "storagePath": str(c2 / ".gitnexus")},
        ])
        log = _Log()
        serve.publish_snapshot(_cfg("repo-a"), log=log)

        reg = read_registry_at(serve.serve_home_dir())
        assert [e["name"] for e in reg] == ["repo-a"]
        # 少一个成员必须说得出声音，不能只写进后端 logger
        assert any(lvl == "WARN" and "repo-b" in msg for lvl, msg in log.lines)

    def test_duplicate_registered_name_dropped_with_warning(self, kbroot):
        checkout = _make_slot(kbroot, "repo-a", "abc")
        _seed_registry([
            {"name": "same", "path": str(checkout), "storagePath": str(checkout / ".gitnexus")},
            {"name": "same", "path": str(checkout), "storagePath": str(checkout / ".gitnexus")},
        ])
        log = _Log()
        serve.publish_snapshot(_cfg(), log=log)
        reg = read_registry_at(serve.serve_home_dir())
        assert len(reg) == 1
        assert any(lvl == "WARN" and "重名" in msg for lvl, msg in log.lines)

    def test_groups_removed_on_build_side_are_dropped(self, kbroot):
        checkout = _make_slot(kbroot, "repo-a", "abc")
        _seed_registry([{"name": "repo-a", "path": str(checkout),
                         "storagePath": str(checkout / ".gitnexus")}])
        gone = gitnexus_home_dir() / "groups" / "zombie"
        gone.mkdir(parents=True)
        (gone / "meta.json").write_text("{}", encoding="utf-8")
        serve.publish_snapshot(_cfg())
        assert (serve.serve_home_dir() / "groups" / "zombie").is_dir()

        # 构建侧整组消失（最后一个成员被删）→ serve 侧不能再把它报成一个可用组
        shutil.rmtree(gone)
        serve.sync_serve_groups()
        assert not (serve.serve_home_dir() / "groups" / "zombie").exists()


class TestServeViewLock:
    """serve 注册表与跨库组的“读-改-写”必须串行：并发发布时后写者会读到前者换入新槽之前
    的磁盘状态，丢掉那个仓。Windows 开发机无 fcntl → 用替身覆盖 POSIX 分支。"""

    class _FakeFcntl:
        LOCK_EX = 2
        LOCK_UN = 8

        def __init__(self, fail_on_flock: bool = False):
            self.calls = []
            self._fail = fail_on_flock

        def flock(self, fd, op):
            if self._fail:
                raise OSError("locked out")
            self.calls.append((fd, op))

    def _two_repo_view(self, kbroot):
        c1 = _make_slot(kbroot, "repo-a", "abc")
        c2 = _make_slot(kbroot, "repo-b", "def")
        _seed_registry([
            {"name": "repo-a", "path": str(c1), "storagePath": str(c1 / ".gitnexus")},
            {"name": "repo-b", "path": str(c2), "storagePath": str(c2 / ".gitnexus")},
        ])
        _ready_slot(serve.slot_dir(_cfg("repo-b")))   # repo-b 已有快照，与 repo-a 争同一次覆写

    def test_publish_takes_and_releases_the_lock(self, kbroot, monkeypatch):
        self._two_repo_view(kbroot)
        fake = self._FakeFcntl()
        monkeypatch.setattr(serve, "fcntl", fake)
        serve.publish_snapshot(_cfg("repo-a"))

        assert [op for _fd, op in fake.calls] == [fake.LOCK_EX, fake.LOCK_UN]
        assert (serve.serve_root() / ".meta.lock").exists()
        # 锁内重建的视图应含两个仓（本次新发的 + 已在位的）
        assert sorted(e["name"] for e in read_registry_at(serve.serve_home_dir())) == [
            "repo-a", "repo-b"]

    def test_non_posix_without_fcntl_still_publishes(self, kbroot, monkeypatch):
        self._two_repo_view(kbroot)
        monkeypatch.setattr(serve, "fcntl", None)
        serve.publish_snapshot(_cfg("repo-a"))
        assert len(read_registry_at(serve.serve_home_dir())) == 2

    def test_lock_failure_degrades_to_unlocked_instead_of_failing_publish(self, kbroot, monkeypatch):
        """锁拿不到（权限/只读目录）不该把一次正常发布拦下来：宁可不串行也不丢快照。"""
        self._two_repo_view(kbroot)
        monkeypatch.setattr(serve, "fcntl", self._FakeFcntl(fail_on_flock=True))
        serve.publish_snapshot(_cfg("repo-a"))
        assert serve.slot_ready(serve.slot_dir(_cfg("repo-a")))


class TestDropOnDelete:
    def test_drop_clears_slot_prev_staging_and_registry(self, kbroot):
        checkout = _make_slot(kbroot, "repo-a", "abc123456def")
        _seed_registry([{"name": "repo-a", "path": str(checkout),
                         "storagePath": str(checkout / ".gitnexus")}])
        serve.publish_snapshot(_cfg())
        serve.publish_snapshot(_cfg())
        serve.staging_dir(_cfg()).mkdir(exist_ok=True)

        assert serve.drop_snapshots_for_checkout(checkout) is True
        assert not serve.slot_dir(_cfg()).exists()
        assert not serve.prev_dir(_cfg()).exists()
        assert not serve.staging_dir(_cfg()).exists()
        assert read_registry_at(serve.serve_home_dir()) == []

    def test_drop_is_noop_without_snapshot(self, kbroot):
        _make_slot(kbroot, "repo-a", "abc")
        assert serve.drop_snapshots_for_checkout(kbroot / "checkouts" / "repo-a") is False


class TestGatewayPointsAtSnapshot:
    """网关侧的读写分离：有快照就在快照槽 + serve HOME 起，pidfile 记同一配对。"""

    def _fake_popen(self, monkeypatch, seen):
        class _P:
            pid = 4321

            def poll(self):
                return None

        def fake_popen(cmd, cwd=None, env=None, **kw):
            seen["cwd"] = cwd
            seen["env"] = env or {}
            seen["cmd"] = cmd
            return _P()

        monkeypatch.setattr(mgr.subprocess, "Popen", fake_popen)

    def test_start_uses_snapshot_slot_and_serve_home(self, kbroot, db, monkeypatch):
        cfg = _make_slot(kbroot, "gw-a", "abc123")
        seen = {}
        self._fake_popen(monkeypatch, seen)
        monkeypatch.setattr(mgr, "_gitnexus_base", lambda c: ["gitnexus"])
        monkeypatch.setattr(mgr, "_alloc_port", lambda c: 4770)
        monkeypatch.setattr(mgr, "_tcp_open", lambda host, port, timeout=0.6: True)
        monkeypatch.setattr(mgr, "_reclaim_port", lambda port: None)
        row = m.KBRepoConfig(name="gw-a", repo_url="git@example.com:x/y.git",
                             checkout_dir=str(cfg), mcp_enabled=1, mcp_port=4770)
        db.add(row)
        db.commit()
        db.refresh(row)
        serve.publish_snapshot(row)

        mgr.start_mcp(db, row)

        assert Path(seen["cwd"]) == serve.slot_dir(row)
        assert seen["env"]["GITNEXUS_HOME"] == str(serve.serve_home_dir())
        pid = json.loads((mgr._pidfile(row)).read_text(encoding="utf-8"))
        assert Path(pid["checkout"]) == serve.slot_dir(row)
        assert pid["gitnexusHome"] == str(serve.serve_home_dir())

    def test_build_slot_gateway_still_uses_build_home(self, kbroot, db, monkeypatch):
        """无快照时回落：env 必须来自本模块 gitnexus_home_env（既有可编程点，不可换源）。"""
        cfg = _make_slot(kbroot, "gw-b", "abc123")
        seen = {}
        self._fake_popen(monkeypatch, seen)
        monkeypatch.setattr(mgr, "_gitnexus_base", lambda c: ["gitnexus"])
        monkeypatch.setattr(mgr, "_alloc_port", lambda c: 4771)
        monkeypatch.setattr(mgr, "_tcp_open", lambda host, port, timeout=0.6: True)
        monkeypatch.setattr(mgr, "_reclaim_port", lambda port: None)
        monkeypatch.setattr(mgr, "gitnexus_home_env",
                            lambda: {"GITNEXUS_HOME": r"D:\kb\gn-home"})
        row = m.KBRepoConfig(name="gw-b", repo_url="git@example.com:x/y.git",
                             checkout_dir=str(cfg), mcp_enabled=1)
        db.add(row)
        db.commit()
        db.refresh(row)

        mgr.start_mcp(db, row)

        assert Path(seen["cwd"]) == cfg
        assert seen["env"]["GITNEXUS_HOME"] == r"D:\kb\gn-home"

    def test_snapshot_publish_invalidates_old_build_slot_gateway(self, kbroot, db, monkeypatch):
        """旧网关服务的是构建槽：快照发布后配对变了，pidfile 不可收养，否则会一直读旧库。"""
        cfg = _make_slot(kbroot, "gw-c", "abc123")
        row = m.KBRepoConfig(name="gw-c", repo_url="git@example.com:x/y.git",
                             checkout_dir=str(cfg), mcp_enabled=1, mcp_port=4772)
        db.add(row)
        db.commit()
        db.refresh(row)
        mgr._runtime_dir().mkdir(parents=True, exist_ok=True)
        mgr._pidfile(row).write_text(json.dumps(
            {"pid": 9001, "port": 4772, "checkout": str(cfg),
             "gitnexusHome": str(mgr.gitnexus_home_dir())}), encoding="utf-8")
        monkeypatch.setattr(mgr, "_pid_alive", lambda pid: True)
        monkeypatch.setattr(mgr, "_tcp_open", lambda host, port, timeout=0.6: True)
        assert mgr.status_mcp(row) == "running"

        serve.publish_snapshot(row)

        assert mgr.status_mcp(row) == "stopped"

    def test_restart_mcp_keeps_residency_flag(self, kbroot, db, monkeypatch):
        """换槽重拉不是「用户关掉网关」：mcp_enabled 必须保持 1，否则 reconcile 从此不管这仓。"""
        cfg = _make_slot(kbroot, "gw-d", "abc123")
        row = m.KBRepoConfig(name="gw-d", repo_url="git@example.com:x/y.git",
                             checkout_dir=str(cfg), mcp_enabled=1, mcp_port=4773)
        db.add(row)
        db.commit()
        db.refresh(row)
        monkeypatch.setattr(mgr, "_kill_gateway", lambda c: None)
        monkeypatch.setattr(mgr, "start_mcp", lambda d, c: {"ok": True})

        mgr.restart_mcp(db, row)

        db.refresh(row)
        assert int(row.mcp_enabled) == 1


class TestPipelineSnapshotPhase:
    def _record(self, db, cfg):
        rec = m.KBRunRecord(repo_id=cfg.id, trigger="manual", mode="auto", status="running")
        db.add(rec)
        db.commit()
        return rec

    def test_snapshot_phase_publishes_and_restarts_gateway(self, kbroot, db, monkeypatch):
        checkout = _make_slot(kbroot, "pl-a", "abc123456def")
        _seed_registry([{"name": "pl-a", "path": str(checkout),
                         "storagePath": str(checkout / ".gitnexus")}])
        cfg = m.KBRepoConfig(name="pl-a", repo_url="git@example.com:x/y.git", mcp_enabled=1)
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
        restarted = []
        monkeypatch.setattr(mgr, "restart_mcp",
                            lambda d, c: restarted.append(c.name) or {"ok": True})
        log, phases = _Log(), []

        kp._phase_snapshot(db, cfg, log, None, phases.append, noop=False)

        assert cfg.snapshot_status == "ready" and cfg.snapshot_commit == "abc123456def"
        assert cfg.snapshot_bytes > 0 and cfg.snapshot_at
        assert restarted == ["pl-a"]
        assert phases == ["snapshot"]
        assert any("指向新快照" in msg for _, msg in log.lines)

    def test_failure_keeps_run_status_and_marks_snapshot_failed(self, kbroot, db, monkeypatch):
        cfg = m.KBRepoConfig(name="pl-b", repo_url="git@example.com:x/y.git", mcp_enabled=1)
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
        monkeypatch.setattr(serve, "publish_snapshot",
                            lambda *a, **k: (_ for _ in ()).throw(serve.ServeError("disk", "满了")))

        kp._phase_snapshot(db, cfg, _Log(), None, lambda _p: None, noop=False)

        assert cfg.snapshot_status == "failed"
        assert serve.serving_dir(cfg) == serve.build_checkout_dir(cfg)

    def test_gateway_restart_failure_does_not_escape(self, kbroot, db, monkeypatch):
        checkout = _make_slot(kbroot, "pl-c", "abc123456def")
        cfg = m.KBRepoConfig(name="pl-c", repo_url="git@example.com:x/y.git", mcp_enabled=1)
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
        monkeypatch.setattr(mgr, "restart_mcp",
                            lambda d, c: (_ for _ in ()).throw(RuntimeError("端口耗尽")))
        log = _Log()

        kp._phase_snapshot(db, cfg, log, None, lambda _p: None, noop=False)

        assert cfg.snapshot_status == "ready"      # 快照本身成功，网关问题另说
        assert any(lvl == "WARN" and "网关指向新快照失败" in msg for lvl, msg in log.lines)

    def test_noop_with_existing_snapshot_skips_copy(self, kbroot, db, monkeypatch):
        checkout = _make_slot(kbroot, "pl-d", "abc123456def")
        _seed_registry([{"name": "pl-d", "path": str(checkout),
                         "storagePath": str(checkout / ".gitnexus")}])
        cfg = m.KBRepoConfig(name="pl-d", repo_url="git@example.com:x/y.git", mcp_enabled=0)
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
        kp._phase_snapshot(db, cfg, _Log(), None, lambda _p: None, noop=False)
        published = []
        monkeypatch.setattr(serve, "publish_snapshot",
                            lambda *a, **k: published.append(1) or {})

        kp._phase_snapshot(db, cfg, _Log(), None, lambda _p: None, noop=True)

        assert published == []

    def test_disabled_switch_is_noop(self, kbroot, db, monkeypatch):
        monkeypatch.setattr(settings, "kb_serve_enabled", False)
        called = []
        monkeypatch.setattr(serve, "publish_snapshot", lambda *a, **k: called.append(1) or {})
        cfg = m.KBRepoConfig(name="pl-e", repo_url="git@example.com:x/y.git")
        db.add(cfg)
        db.commit()

        kp._phase_snapshot(db, cfg, _Log(), None, lambda _p: None, noop=False)

        assert called == [] and cfg.snapshot_status == ""
