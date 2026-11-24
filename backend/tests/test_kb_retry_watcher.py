# -*- coding: utf-8 -*-
"""KB 失败自动重试 watcher 的回归点（2026-11-16 排查 155 构建失败时发现）。

1. 失败路径旧实现漏写 finished_at，而 watcher 按 finished_at 过滤 → 63 次失败 0 次重试；
   现在失败会落 finished_at，历史行靠 COALESCE(started_at) 兜底。
2. 该仓之后又跑过（手动/定时，无论成败）→ 旧失败已被覆盖，不应再补一次重试。
3. 最新一次失败不可重试时，不能退回去重试更早的失败：否则同一仓每 15 分钟被反复拉起。
"""
from datetime import datetime, timedelta

import pytest

from app import models as m
from app.database import SessionLocal as _SessionLocal
from tools import kb_pipeline as kp
from tools import kb_scheduler


def _iso(minutes_ago: int = 0) -> str:
    return (datetime.now() - timedelta(minutes=minutes_ago)).isoformat(timespec="seconds")


@pytest.fixture()
def retries(monkeypatch, db):
    """替掉建 run/起线程两个副作用，只观察 watcher 的决策。"""
    calls = []

    def fake_create_run(_db, repo_id, trigger, mode="auto"):
        calls.append((repo_id, trigger, mode))
        return 9000 + len(calls)

    monkeypatch.setattr("app.database.SessionLocal", lambda: _SessionLocal())
    monkeypatch.setattr(kp, "SessionLocal", lambda: _SessionLocal())
    monkeypatch.setattr(kp, "create_run", fake_create_run)
    monkeypatch.setattr(kp, "start_pipeline_thread", lambda run_id, retry_count=0: None)
    return calls


def _cfg(db, name="repo", enabled=1, max_retry=3):
    cfg = m.KBRepoConfig(name=name, repo_url="git@example.com:a/b.git", branch="main",
                         creator="t", checkout_dir="", enabled=enabled,
                         max_retry=max_retry, last_status="failed")
    db.add(cfg)
    db.commit()
    return cfg


def _run(db, cfg, status="failed", kind="network", started=None, finished="", retry=0):
    rec = m.KBRunRecord(repo_id=cfg.id, status=status, phase="done",
                        error_kind=kind, started_at=started or _iso(30),
                        finished_at=finished, retry_count=retry)
    db.add(rec)
    db.commit()
    return rec


def _watch():
    kb_scheduler.KBGraphScheduler()._retry_watcher()


class TestRetryWatcher:
    def test_retries_failure_without_finished_at(self, db, retries):
        # 旧版本失败记录 finished_at 为空，只有 started_at：COALESCE 后仍应被看到
        cfg = _cfg(db, "legacy-fail")
        _run(db, cfg, kind="network", finished="")
        _watch()
        assert retries == [(cfg.id, "retry", "auto")]

    def test_no_retry_after_repo_ran_again(self, db, retries):
        cfg = _cfg(db, "ran-again")
        _run(db, cfg, kind="network", finished=_iso(20))
        _run(db, cfg, status="success", kind="", finished=_iso(5))
        _watch()
        assert retries == []

    def test_newest_unretryable_failure_blocks_older_one(self, db, retries):
        cfg = _cfg(db, "mixed")
        _run(db, cfg, kind="network", finished=_iso(60))   # 可重试，但已被更新失败覆盖
        _run(db, cfg, kind="analyzer", finished=_iso(10))  # 最新失败：确定性，不重试
        _watch()
        assert retries == []

    def test_embedding_pk_retried_once(self, db, retries):
        cfg = _cfg(db, "pk-fresh")
        _run(db, cfg, kind="embedding_pk", finished=_iso(10), retry=0)
        _watch()
        assert retries == [(cfg.id, "retry", "auto")]

    def test_embedding_pk_capped_after_two_retries(self, db, retries):
        # 2026-11-16 起 cap 从 1 提到 2（同类失败重跑即可自愈）
        cfg = _cfg(db, "pk-capped")
        _run(db, cfg, kind="embedding_pk", finished=_iso(10), retry=2)
        _watch()
        assert retries == []

    def test_ignores_failures_outside_lookback(self, db, retries):
        cfg = _cfg(db, "old-fail")
        _run(db, cfg, kind="network", started=_iso(60 * 24),
             finished=_iso(60 * 24))
        _watch()
        assert retries == []

    def test_ignores_disabled_repo(self, db, retries):
        cfg = _cfg(db, "disabled", enabled=0)
        _run(db, cfg, kind="network", finished=_iso(10))
        _watch()
        assert retries == []

    def test_one_retry_per_repo_per_scan(self, db, retries):
        cfg = _cfg(db, "many-fails")
        _run(db, cfg, kind="network", finished="", started=_iso(90))
        _run(db, cfg, kind="network", finished=_iso(20))
        _run(db, cfg, kind="network", finished=_iso(10))
        _watch()
        assert len(retries) == 1


class TestImmediateRetry:
    """embedding_pk 失败后不等 watcher 的 15 分钟扫描，立即补一次重试。"""

    def test_schedules_retry(self, db, retries):
        cfg = _cfg(db, "pk-immediate")
        rec = _run(db, cfg, kind="embedding_pk", finished=_iso(0), retry=0)
        kp._start_immediate_retry(cfg.id, rec.id, 0, "embedding_pk")
        assert retries == [(cfg.id, "retry", "auto")]

    def test_no_retry_when_repo_ran_again(self, db, retries):
        # 用户手动重跑/定时任务已经覆盖这次失败，不能再补一遍
        cfg = _cfg(db, "pk-newer")
        rec = _run(db, cfg, kind="embedding_pk", finished=_iso(10))
        _run(db, cfg, status="success", kind="", finished=_iso(1))
        kp._start_immediate_retry(cfg.id, rec.id, 0, "embedding_pk")
        assert retries == []

    def test_no_retry_when_capped(self, db, retries):
        cfg = _cfg(db, "pk-cap2")
        rec = _run(db, cfg, kind="embedding_pk", finished=_iso(0), retry=2)
        kp._start_immediate_retry(cfg.id, rec.id, 2, "embedding_pk")
        assert retries == []

    def test_ignores_disabled_repo(self, db, retries):
        cfg = _cfg(db, "pk-disabled", enabled=0)
        rec = _run(db, cfg, kind="embedding_pk", finished=_iso(0))
        kp._start_immediate_retry(cfg.id, rec.id, 0, "embedding_pk")
        assert retries == []

    def test_cap_is_capped_by_repo_max_retry(self, db, retries):
        cfg = _cfg(db, "pk-low-max", max_retry=1)
        rec = _run(db, cfg, kind="embedding_pk", finished=_iso(0), retry=1)
        kp._start_immediate_retry(cfg.id, rec.id, 1, "embedding_pk")
        assert retries == []

    def test_only_immediate_kinds_are_scheduled(self, monkeypatch):
        fired = []

        class _FakeTimer:
            def __init__(self, delay, fn, args=()):
                fired.append((delay, fn.__name__, args))
                self.daemon = False

            def start(self):
                pass

        monkeypatch.setattr(kp.threading, "Timer", _FakeTimer)
        kp.schedule_immediate_retry(1, 2, 0, "analyzer")
        assert fired == []  # 确定性错误重跑也不会成功，不排立即重试

        kp.schedule_immediate_retry(1, 2, 0, "embedding_pk")
        assert fired == [(kp.IMMEDIATE_RETRY_DELAY_SEC, "_start_immediate_retry",
                          (1, 2, 0, "embedding_pk"))]


class TestExecuteRunHook:
    """execute_run 的失败收尾要真的把立即重试投递出去。"""

    def test_embedding_pk_failure_schedules_immediate_retry(self, db, monkeypatch, tmp_path):
        cfg = _cfg(db, "pk-hook")
        rec = _run(db, cfg, status="pending", kind="", finished="", retry=0)

        def _boom(*_a, **_kw):
            raise kp.PipelineError("embedding_pk", "boom")

        monkeypatch.setattr(kp, "_kb_data_dir", lambda: tmp_path)
        monkeypatch.setattr(kp, "_phase_git_sync", _boom)
        monkeypatch.setattr(kp.kb_locks, "acquire", lambda *_a, **_kw: tmp_path / "x.lock")
        monkeypatch.setattr(kp.kb_locks, "release", lambda *_a, **_kw: None)
        calls = []
        monkeypatch.setattr(kp, "schedule_immediate_retry", lambda *a: calls.append(a))

        assert kp.execute_run(rec.id, retry_count=0) == "failed"
        assert calls == [(cfg.id, rec.id, 0, "embedding_pk")]

