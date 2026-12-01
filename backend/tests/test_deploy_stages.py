# -*- coding: utf-8 -*-
"""阶段机（tools/deploy_stages）单测：顺序执行、断点、跳过、续跑起点。"""
import pytest

from tools.deploy_stages import (
    Stage, StageContext, StageError,
    first_incomplete, run_stages, stages_view,
)


def _ctx(checkpoint=None, data=None):
    events = []

    def emit(level, message):
        evt = {"level": level, "message": message}
        events.append(evt)
        return evt

    ctx = StageContext(data=data or {}, checkpoint=checkpoint or {}, emit=emit)
    return ctx, events


def _stage(key, calls, outputs=None, fail=False, skip=False):
    def run(ctx):
        calls.append(key)
        yield {"level": "INFO", "message": f"run {key}"}
        if fail:
            raise StageError(f"{key} 挂了")
        return outputs or {}

    return Stage(key, f"阶段{key}", run,
                 skip_if=(lambda _ctx: (True, f"{key} 不适用")) if skip else None)


class TestRunStages:
    def test_runs_in_order_and_marks_done(self):
        calls = []
        ctx, _ = _ctx()
        stages = [_stage("a", calls), _stage("b", calls, outputs={"x": 1})]
        ok = list(run_stages(stages, ctx))
        assert [e["message"] for e in ok if e["message"].startswith("run")] == ["run a", "run b"]
        assert calls == ["a", "b"]
        assert ctx.stage_entry("a")["status"] == "done"
        assert ctx.stage_entry("b")["status"] == "done"
        assert ctx.data["x"] == 1

    def test_failure_marks_failed_and_stops(self):
        calls = []
        ctx, events = _ctx()
        stages = [_stage("a", calls), _stage("b", calls, fail=True), _stage("c", calls)]
        ok = list(run_stages(stages, ctx))
        assert calls == ["a", "b"]                       # c 不再执行
        assert ctx.stage_entry("b")["status"] == "failed"
        assert "b 挂了" in ctx.stage_entry("b")["error"]
        assert ctx.last_error == "b 挂了"
        assert any(e["level"] == "ERROR" for e in ok)

    def test_skip_if_marks_skipped_without_running(self):
        calls = []
        ctx, _ = _ctx()
        stages = [_stage("a", calls, skip=True), _stage("b", calls)]
        list(run_stages(stages, ctx))
        assert calls == ["b"]
        assert ctx.stage_entry("a")["status"] == "skipped"

    def test_from_key_resumes_skipping_earlier_stages(self):
        calls = []
        ctx, events = _ctx()
        stages = [_stage("a", calls), _stage("b", calls), _stage("c", calls)]
        list(run_stages(stages, ctx, from_key="b"))
        assert calls == ["b", "c"]
        assert any("跳过" in e["message"] for e in events)

    def test_unknown_from_key_is_error(self):
        ctx, _ = _ctx()
        ok = list(run_stages([_stage("a", [])], ctx, from_key="nope"))
        assert any(e["level"] == "ERROR" for e in ok)

    def test_outputs_merge_into_checkpoint_data(self):
        ctx, _ = _ctx()
        persisted = []
        ctx.persist = persisted.append
        list(run_stages([_stage("a", [], outputs={"vm_id": "77"})], ctx))
        assert ctx.checkpoint["data"]["vm_id"] == "77"
        assert persisted and persisted[-1]["stages"]["a"]["status"] == "done"


class TestCheckpointView:
    def test_first_incomplete_picks_failed_stage(self):
        cp = {
            "pipeline": [{"key": "a", "title": "A"}, {"key": "b", "title": "B"}],
            "stages": {"a": {"status": "done"}, "b": {"status": "failed"}},
        }
        assert first_incomplete(cp["pipeline"], cp) == "b"

    def test_first_incomplete_none_when_all_done(self):
        cp = {
            "pipeline": [{"key": "a", "title": "A"}],
            "stages": {"a": {"status": "done"}},
        }
        assert first_incomplete(cp["pipeline"], cp) is None

    def test_stages_view_defaults_pending(self):
        cp = {
            "pipeline": [{"key": "a", "title": "A"}, {"key": "b", "title": "B"}],
            "stages": {"a": {"status": "done", "at": "t1"}},
        }
        view = stages_view(cp)
        assert [s["status"] for s in view] == ["done", "pending"]
        assert view[0]["title"] == "A"
