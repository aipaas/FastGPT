"""analyze 进度上报（percent/detail）的单元测试。

覆盖三层：
1. 阶段 → 起始百分比（_PHASE_SPAN / make_phase_recorder）的唯一口径；
2. gitnexus cli-progress 帧解析（"42% | Parsing 1234/5000 files"）与估算兜底、写库节流；
3. pty 读取循环：进度帧进 record，普通输出进 JSONL；无 pty 时回落管道并标记降级。
"""
import os
import select
import threading
import types

import pytest

from tools import kb_pipeline as kp


class _Db:
    def __init__(self):
        self.commits = 0

    def commit(self):
        self.commits += 1


class _Log:
    def __init__(self):
        self.lines = []

    def log(self, level, message):
        self.lines.append((level, message))


def _record(**kw):
    base = {"phase": "", "percent": 0, "detail": ""}
    base.update(kw)
    return types.SimpleNamespace(**base)


class TestPhasePercent:
    def test_known_phases_are_monotonic(self):
        spans = kp._PHASE_SPAN
        starts = [spans[name][0] for name in (
            "queued", "git_sync", "submodule_check", "staleness",
            "embedding_check", "analyze", "publish", "cleanup", "group_sync", "done")]
        assert starts == sorted(starts)

    def test_unknown_phase_falls_back_to_zero(self):
        assert kp.phase_percent("whatever") == 0
        assert kp.phase_percent("") == 0

    def test_recorder_writes_phase_start_percent(self):
        record, db, log = _record(percent=57, detail="stale detail"), _Db(), _Log()
        set_phase = kp.make_phase_recorder(record, db, log)
        set_phase("analyze")
        assert (record.phase, record.percent, record.detail) == ("analyze", 36, "")
        set_phase("publish")
        assert record.percent == 90
        set_phase("done")
        assert record.percent == 100


class TestAnalyzeProgress:
    def test_parses_gitnexus_bar_frame(self):
        record, db, log = _record(), _Db(), _Log()
        progress = kp._AnalyzeProgress(record, db, log)
        assert progress.feed_line("  ███░░░ 40% | Parsing 4/10 files (1m20s)") is True
        # 40% 折算到 analyze 区间 (36, 90)：36 + int(54 * 0.4) = 57
        assert record.percent == 57
        assert record.detail == "Parsing 4/10 files (1m20s)"
        assert db.commits == 1

    def test_detail_drops_glued_pino_json(self):
        """实测 run-384：进度帧与 pino 结构化日志粘在同一行，界面只该看到人话。"""
        record, db = _record(), _Db()
        progress = kp._AnalyzeProgress(record, db, _Log())
        progress.feed_line(
            "  ███░░ 66% | Resolving types (Typescript [2/6] — linking symbols)"
            '{"level":40,"time":1793176446,"pid":1}')
        assert record.detail == "Resolving types (Typescript [2/6] — linking symbols)"

    def test_detail_is_empty_when_frame_carries_only_json(self):
        record, db = _record(), _Db()
        progress = kp._AnalyzeProgress(record, db, _Log())
        progress.feed_line('66% | {"level":40,"msg":"noise"}')
        assert record.detail == ""

    def test_plain_output_is_not_a_progress_frame(self):
        record, db = _record(), _Db()
        progress = kp._AnalyzeProgress(record, db, _Log())
        assert progress.feed_line("Loading graph...") is False
        assert record.percent == 0 and db.commits == 0

    def test_first_percent_wins_over_estimate(self):
        record, db = _record(), _Db()
        progress = kp._AnalyzeProgress(record, db, _Log())
        progress.feed_line("10% | Parsing 1/10 files")
        seen = record.percent
        progress.tick()  # 已有真实帧 → 估算不参与
        assert record.percent == seen

    def test_estimate_moves_without_progress_frames(self):
        record, db = _record(), _Db()
        progress = kp._AnalyzeProgress(record, db, _Log())
        progress.begin(600)
        assert record.percent == 36
        # 模拟已跑掉一半预算
        progress._started -= 300
        progress._last_write = 0
        progress.tick()
        assert record.percent > 36
        assert "估算" in record.detail

    def test_estimate_is_capped_below_analyze_ceiling(self):
        record, db = _record(), _Db()
        progress = kp._AnalyzeProgress(record, db, _Log())
        progress.begin(60)
        progress._started -= 10_000
        progress._last_write = 0
        progress.tick()
        assert record.percent < progress.ceil

    def test_write_is_throttled(self):
        record, db = _record(), _Db()
        progress = kp._AnalyzeProgress(record, db, _Log())
        progress.feed_line("10% | a")
        first = record.percent
        progress.feed_line("20% | b")  # 2s 内不落库
        assert record.percent == first
        progress._last_write = 0
        progress.feed_line("20% | b")
        assert record.percent > first

    def test_log_keeps_one_line_per_bucket(self):
        record, db, log = _record(), _Db(), _Log()
        progress = kp._AnalyzeProgress(record, db, log)
        for pct in (10, 11, 12, 20):
            progress._last_write = 0
            progress.feed_line(f"{pct}% | Parsing")
        progress_lines = [m for lvl, m in log.lines if "analyze 进度" in m]
        assert len(progress_lines) == 2  # 10-14 一档、20-24 一档


class _Proc:
    """subprocess.Popen 替身：pty 路径只用到 returncode/poll/wait/kill。"""

    returncode = 0

    def poll(self):
        return self.returncode

    def wait(self, timeout=None):
        return self.returncode

    def kill(self):
        pass


class TestStreamSubprocess:
    def test_pty_frames_feed_progress_and_plain_lines_go_to_log(self, monkeypatch, tmp_path):
        chunks = [
            "  ███░░░ 40% | Parsing 4/10 files\r".encode("utf-8"),
            b"index written\n",
            b"",
        ]
        monkeypatch.setattr(kp, "_open_pty", lambda: (901, 902))
        monkeypatch.setattr(kp.subprocess, "Popen", lambda cmd, **kw: _Proc())
        monkeypatch.setattr(os, "read", lambda fd, n: chunks.pop(0))
        monkeypatch.setattr(os, "close", lambda fd: None)
        monkeypatch.setattr(select, "select", lambda r, w, x, t: (r, [], []))

        record, db = _record(), _Db()
        log = kp._RunLog(tmp_path / "run.jsonl")
        try:
            kp._stream_subprocess(["gitnexus", "analyze"], tmp_path, 60, log,
                                  threading.Event(), lambda: None,
                                  progress=kp._AnalyzeProgress(record, db, log))
        finally:
            log.close()

        assert record.percent == 57
        body = (tmp_path / "run.jsonl").read_text(encoding="utf-8")
        assert "index written" in body
        assert "analyze 进度 57%" in body
        assert "█" not in body  # 进度条帧本身不刷 JSONL

    def test_falls_back_to_pipe_without_pty(self, monkeypatch, tmp_path):
        lines = ["phase A\n", "phase B\n"]

        class _Stdout:
            def __iter__(self):
                return iter(lines)

            def close(self):
                pass

        class _PipeProc(_Proc):
            returncode = 0
            stdout = _Stdout()

        monkeypatch.setattr(kp, "_open_pty", lambda: None)
        monkeypatch.setattr(kp.subprocess, "Popen", lambda cmd, **kw: _PipeProc())

        record, db = _record(), _Db()
        log = kp._RunLog(tmp_path / "run.jsonl")
        progress = kp._AnalyzeProgress(record, db, log)
        try:
            kp._stream_subprocess(["gitnexus", "analyze"], tmp_path, 60, log,
                                  threading.Event(), lambda: None, progress=progress)
        finally:
            log.close()

        body = (tmp_path / "run.jsonl").read_text(encoding="utf-8")
        assert "phase A" in body and "phase B" in body
        assert "改用耗时估算" in body
