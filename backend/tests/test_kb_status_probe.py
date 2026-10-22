# -*- coding: utf-8 -*-
"""/kb/status 的 HEAD 探活：轮询接口不得被 git 子进程拖住。

细分进度（record.phase）唯一的展示入口就是 /kb/status，而它同时会起 git 探活。
大仓（含 submodule）在 Windows 上单次 git 可达十秒级，任务运行中还会抢不到锁，
曾把整个接口拖到超时——进度等于看不见。这里把两条约束固定住：
运行中的仓不探活，空闲仓走 TTL 缓存 + 硬超时降级。
"""
import pytest

from app import models as m
from app.routers import knowledge_base as kb_router


@pytest.fixture(autouse=True)
def clean_cache(monkeypatch):
    monkeypatch.setattr(kb_router, "_head_cache", {})
    return kb_router._head_cache


class FakeGit:
    """计数调用次数，并可按次序抛错模拟超时。"""

    def __init__(self, head="a" * 40, fail_times=0):
        self.calls = []
        self.head = head
        self.fail_times = fail_times

    def __call__(self, args, **kwargs):
        self.calls.append(args)
        if self.fail_times > 0:
            self.fail_times -= 1
            raise subprocess_timeout()
        return type("R", (), {"stdout": self.head + "\n"})()


def subprocess_timeout():
    import subprocess

    return subprocess.TimeoutExpired(cmd="git", timeout=1)


class TestProbeHeadCache:
    def test_ttl_cache_avoids_repeated_git(self, monkeypatch, tmp_path):
        fake = FakeGit()
        monkeypatch.setattr(kb_router.subprocess, "run", fake)
        checkout = tmp_path / "repo"
        assert kb_router._probe_head(checkout) == fake.head
        assert kb_router._probe_head(checkout) == fake.head
        assert len(fake.calls) == 1, "TTL 内不该重复起 git 子进程"

    def test_timeout_falls_back_to_last_value(self, monkeypatch, tmp_path):
        checkout = tmp_path / "repo"
        good = FakeGit(head="b" * 40)
        monkeypatch.setattr(kb_router.subprocess, "run", good)
        assert kb_router._probe_head(checkout) == "b" * 40

        # 过期后 git 卡住：宁可回吐上一次的值，也不给界面闪空（前端会误判"未同步"）
        kb_router._head_cache[str(checkout)] = (0.0, "b" * 40)
        monkeypatch.setattr(kb_router.subprocess, "run", FakeGit(fail_times=1))
        assert kb_router._probe_head(checkout) == "b" * 40

    def test_first_failure_returns_empty(self, monkeypatch, tmp_path):
        monkeypatch.setattr(kb_router.subprocess, "run", FakeGit(fail_times=1))
        assert kb_router._probe_head(tmp_path / "repo") == ""


def _make_cfg(db, name="probe-repo", checkout_dir=""):
    cfg = m.KBRepoConfig(name=name, repo_url="git@example.com:a/b.git", branch="main",
                         creator="潘李超", checkout_dir=checkout_dir, last_status="success")
    db.add(cfg)
    db.commit()
    return cfg


def _make_run(db, cfg, status="running", after_commit="c" * 40, phase="cloning"):
    rec = m.KBRunRecord(repo_id=cfg.id, status=status, phase=phase,
                        after_commit=after_commit, started_at="2026-10-22T10:00:00")
    db.add(rec)
    db.commit()
    return rec


class TestStatusSkipsGitWhileRunning:
    def test_active_run_does_not_probe_git(self, client, db, admin_headers, monkeypatch):
        calls = []
        monkeypatch.setattr(kb_router, "_probe_head",
                            lambda checkout: calls.append(checkout) or "")
        cfg = _make_cfg(db)
        rec = _make_run(db, cfg)

        row = [r for r in client.get("/api/kb/status", headers=admin_headers).json()
               if r["id"] == cfg.id][0]
        assert calls == [], "运行中的仓不得探活（HEAD 正在被改写，且 git 会抢锁超时）"
        assert row["head_commit"] == rec.after_commit
        assert row["stale"] is None
        assert row["last_phase"] == "cloning"

    def test_idle_repo_probes_once(self, client, db, admin_headers, monkeypatch, tmp_path):
        calls = []

        def fake_probe(checkout):
            calls.append(checkout)
            return "d" * 40

        monkeypatch.setattr(kb_router, "_probe_head", fake_probe)
        checkout = tmp_path / "idle-repo"
        checkout.mkdir()
        cfg = _make_cfg(db, checkout_dir=str(checkout))
        _make_run(db, cfg, status="success", after_commit="")

        row = [r for r in client.get("/api/kb/status", headers=admin_headers).json()
               if r["id"] == cfg.id][0]
        assert len(calls) == 1
        assert row["head_commit"] == "d" * 40

    def test_missing_checkout_is_not_probed(self, client, db, admin_headers, monkeypatch):
        """检出目录不存在（从未 clone）：不起 git，界面不报错。"""
        calls = []
        monkeypatch.setattr(kb_router, "_probe_head",
                            lambda checkout: calls.append(checkout) or "")
        cfg = _make_cfg(db, name="never-cloned", checkout_dir="")
        row = [r for r in client.get("/api/kb/status", headers=admin_headers).json()
               if r["id"] == cfg.id][0]
        assert calls == []
        assert row["checkout_exists"] is False
        assert row["head_commit"] == ""

    def test_active_runs_queried_once_not_per_repo(self, client, db, admin_headers, monkeypatch):
        """活动 run 一次取全：不得每仓一条 run 查询（N+1）。"""
        from sqlalchemy import event

        for name in ("probe-a", "probe-b"):
            cfg = _make_cfg(db, name=name)
            _make_run(db, cfg, status="success")  # 无活动 run，但仍须被查到
        monkeypatch.setattr(kb_router, "_probe_head", lambda checkout: "")

        run_queries = []
        engine = db.get_bind()

        def spy(conn, cursor, statement, params, context, executemany):
            if "kb_run_records" in statement:
                run_queries.append(statement)

        event.listen(engine, "before_cursor_execute", spy)
        try:
            resp = client.get("/api/kb/status", headers=admin_headers)
        finally:
            event.remove(engine, "before_cursor_execute", spy)
        assert resp.status_code == 200
        assert len(run_queries) <= 1, f"两仓应最多 1 条 run 查询，实际 {len(run_queries)} 条"
