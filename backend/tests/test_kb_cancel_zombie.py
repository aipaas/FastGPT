# -*- coding: utf-8 -*-
"""KB 运行取消 / 僵尸终结：running 不该永久卡死删除入口。"""
import threading

import pytest

from app import models as m
from tools import kb_pipeline as kp


@pytest.fixture()
def tmp_home(monkeypatch, tmp_path):
    home = tmp_path / "kb-home"
    (home / "locks").mkdir(parents=True)
    monkeypatch.setattr(kp, "_kb_data_dir", lambda: home)
    return home


def _make_cfg(db, name="zombie-repo", last_status="running"):
    cfg = m.KBRepoConfig(name=name, repo_url="git@example.com:a/b.git", branch="main",
                         creator="潘李超", checkout_dir="", last_status=last_status)
    db.add(cfg)
    db.commit()
    return cfg


def _make_run(db, cfg, status="running"):
    rec = m.KBRunRecord(repo_id=cfg.id, status=status, phase="analyze", started_at="2026-10-21T10:00:00")
    db.add(rec)
    db.commit()
    return rec


class TestCancelRunReturn:
    def test_returns_true_when_event_exists(self):
        ev = threading.Event()
        kp._cancel_events[999001] = ev
        try:
            assert kp.cancel_run(999001) is True
            assert ev.is_set()
        finally:
            kp._cancel_events.pop(999001, None)

    def test_returns_false_when_unknown(self):
        assert kp.cancel_run(999002) is False


class TestFinalizeZombieRun:
    def test_marks_record_and_config_interrupted(self, db, tmp_home):
        cfg = _make_cfg(db)
        rec = _make_run(db, cfg)
        assert kp.finalize_zombie_run(db, rec.id) is True
        db.refresh(rec)
        assert rec.status == "failed"
        assert rec.error_kind == "interrupted"
        assert rec.error_message  # 必须留原因，否则界面只有失败的果
        assert rec.finished_at
        db.refresh(cfg)
        assert cfg.last_status == "failed"

    def test_keeps_existing_reason(self, db, tmp_home):
        cfg = _make_cfg(db)
        rec = _make_run(db, cfg)
        rec.error_message = "已有的中断原因"
        db.commit()
        kp.finalize_zombie_run(db, rec.id)
        db.refresh(rec)
        assert rec.error_message == "已有的中断原因"

    def test_releases_stale_lock(self, db, tmp_home):
        from tools import kb_locks
        cfg = _make_cfg(db, name="locked-repo")
        rec = _make_run(db, cfg)
        lock_file = kb_locks.acquire(tmp_home / "locks", "locked-repo", "run-manual")
        assert lock_file.exists()
        assert kp.finalize_zombie_run(db, rec.id) is True
        assert not lock_file.exists()

    def test_terminal_run_returns_false(self, db, tmp_home):
        cfg = _make_cfg(db)
        rec = _make_run(db, cfg, status="success")
        assert kp.finalize_zombie_run(db, rec.id) is False

    def test_unknown_run_returns_false(self, db, tmp_home):
        assert kp.finalize_zombie_run(db, 987654) is False


class TestRunLogFreshGeneration:
    def test_truncates_reused_run_id_file(self, tmp_path):
        """run id 在记录清空后会从 1 复用，旧代日志不得混进新一次运行。"""
        path = tmp_path / "logs" / "run-1.jsonl"
        path.parent.mkdir(parents=True)
        path.write_text('{"ts":"2020-01-01T00:00:00","level":"INFO","message":"上一代日志"}\n', encoding="utf-8")
        log = kp._RunLog(path)
        log.log("INFO", "本次运行开始")
        log.close()
        lines = path.read_text(encoding="utf-8").strip().splitlines()
        assert len(lines) == 1
        assert "本次运行开始" in lines[0]


class TestCancelEndpoint:
    def test_zombie_branch_finalizes_without_event(self, client, db, tmp_home, admin_headers):
        cfg = _make_cfg(db)
        rec = _make_run(db, cfg)
        resp = client.post(f"/api/kb/runs/{rec.id}/cancel", headers=admin_headers)
        assert resp.status_code == 200
        assert resp.json()["zombie"] is True
        db.refresh(rec)
        assert rec.status == "failed"
        # 僵尸终结后可直接删除任务（不再 409）
        resp2 = client.delete(f"/api/kb/repos/{cfg.id}", headers=admin_headers)
        assert resp2.status_code == 200

    def test_live_run_reports_non_zombie(self, client, db, tmp_home, admin_headers):
        cfg = _make_cfg(db)
        rec = _make_run(db, cfg)
        ev = threading.Event()
        kp._cancel_events[rec.id] = ev
        try:
            resp = client.post(f"/api/kb/runs/{rec.id}/cancel", headers=admin_headers)
            assert resp.status_code == 200
            assert resp.json()["zombie"] is False
            assert ev.is_set()
            db.refresh(rec)
            assert rec.status == "running"  # 真取消是异步的，落终态由流水线自己完成
        finally:
            kp._cancel_events.pop(rec.id, None)

    def test_terminal_run_rejected(self, client, db, tmp_home, admin_headers):
        cfg = _make_cfg(db)
        rec = _make_run(db, cfg, status="success")
        resp = client.post(f"/api/kb/runs/{rec.id}/cancel", headers=admin_headers)
        assert resp.status_code == 409


class TestRunStartMarksBusy:
    """last_status 是界面判“是否在跑”的依据；若只在终态写，运行期间它还是
    上一次的 success → 细分进度不显示、删除也不会先取消（实测踩到）。"""

    def test_create_run_sets_pending_on_config(self, db, tmp_home):
        cfg = _make_cfg(db, last_status="success")
        run_id = kp.create_run(db, cfg.id, "manual", "auto")
        db.refresh(cfg)
        assert cfg.last_status == "pending"
        rec = db.get(m.KBRunRecord, run_id)
        assert (rec.status, rec.phase) == ("pending", "queued")

    def test_create_run_rejects_when_already_active(self, db, tmp_home):
        """同仓互斥：已有 pending/running 时不得排队第二个（锁只防进程，不防重入）。"""
        cfg = _make_cfg(db, last_status="success")
        kp.create_run(db, cfg.id, "manual", "auto")
        with pytest.raises(kp.PipelineError):
            kp.create_run(db, cfg.id, "manual", "auto")

    def test_terminal_run_does_not_block_next(self, db, tmp_home):
        cfg = _make_cfg(db, last_status="success")
        _make_run(db, cfg, status="failed")
        assert kp.create_run(db, cfg.id, "manual", "auto") > 0


class TestStatusExposesActiveRun:
    def test_last_run_id_present(self, client, db, tmp_home, admin_headers):
        cfg = _make_cfg(db, last_status="success")
        rows = client.get("/api/kb/status", headers=admin_headers).json()
        mine = [r for r in rows if r["id"] == cfg.id][0]
        assert mine["last_run_id"] == 0
        rec = _make_run(db, cfg)
        rows = client.get("/api/kb/status", headers=admin_headers).json()
        mine = [r for r in rows if r["id"] == cfg.id][0]
        assert mine["last_run_id"] == rec.id
