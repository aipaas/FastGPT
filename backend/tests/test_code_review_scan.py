# -*- coding: utf-8 -*-
"""代码 review（agent 检视）+ 扫描共用件的行为测试。

刻意不打真实网络、也不依赖部署机上的 claude 登录态：agent 子进程一律换成 fake
`scan_runtime.stream`，git 只走到 `_git` 这一层（假 git）。验的是窗口/落库/状态机/
接口口径，不是"这台机器今天登录态还在不在"——后者由 /review-scan/agent/check 在部署机上人工确认。
"""
import itertools
import json
import re
import sys
import threading
import time
import zlib
from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy import text as sa_text

from app import models as m
from app.config import settings
from app.database import SessionLocal, migrate_scan_tables
from tools import agent_review as ar
from tools import code_review_runner as cr
from tools import review_units as ru
from tools import scan_runtime as rt
from tools.review_scheduler import (
    CodeReviewScheduler, ensure_default_config, init_review_scheduler_from_db,
    job_id_of, sync_job,
)
from tools.scheduler_triggers import build_trigger

REVIEW = "agent-builder-review"
REPORT_MARKER = "把结论写入文件（绝对路径，UTF-8，JSON）：\n"
# task_no 上有唯一索引，而 Windows 的 time_ns 粒度约 100ns：连着建两条任务可能取到
# 同一个时间戳。单靠时间戳防撞名在这台机器上是随机失败，必须再叠一个进程内单调序列。
_task_seq = itertools.count(1)


# ---------------------------------------------------------------- 造数与环境替身

def use_tmp_paths(monkeypatch, tmp_path):
    """快照根与日志根挪进 tmp：既不碰真 data/kb，也不会把上一轮的报告读进本轮。"""
    serve, logs = tmp_path / "serve", tmp_path / "review-logs"
    monkeypatch.setattr(settings, "kb_serve_dir", str(serve))
    monkeypatch.setattr(settings, "review_log_dir", str(logs))
    return serve, logs


def make_snapshot(serve: Path, *names: str) -> None:
    for name in names:
        (serve / name).mkdir(parents=True, exist_ok=True)


def make_kb_repo(db, name, *, branch="main", snapshot_status="ready",
                 last_run_time="2026-10-28T03:00:00", **kw):
    row = m.KBRepoConfig(name=name, repo_url=f"git@git.sangfor.com:aipaas/{name}.git",
                         branch=branch, snapshot_status=snapshot_status,
                         last_run_time=last_run_time, **kw)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def make_config(db, *, name="ab 检视", repo="agent-builder", branch="main", enabled=1,
                include_submodule=1, agent_tool="claude", agent_model="glm-test", **kw):
    row = m.ScanConfig(
        pipeline_code=REVIEW, name=name, repo_name=repo, enabled=enabled,
        schedule_mode="daily", cron_hour=2, cron_minute=0, interval_minutes=0,
        scan_branch=branch, diff_local_commits=1,
        diff_upstream_submodule=include_submodule,
        agent_tool=agent_tool, agent_model=agent_model,
        created_at="2026-10-28T00:00:00", creator="白军强", **kw)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def make_task(db, *, status="success", pipeline=REVIEW, branch="main", repo="agent-builder",
              commit="head-agent-builder", **kw):
    task = m.I18nScanTask(
        task_no=kw.pop("task_no", f"REVIEW-{status}-{time.time_ns()}-{next(_task_seq)}"),
        pipeline_code=pipeline,
        pipeline_name="agent-builder 代码 review 扫描",
        repository="snap",
        repo_name=repo if pipeline == REVIEW else "",
        scan_branch=branch,
        status=status,
        stage=status,
        created_at="2026-10-28T02:00:00",
        commit_hash=kw.pop("commit_hash", commit),
        **kw,
    )
    db.add(task)
    db.commit()
    db.refresh(task)
    return task


def seed_agent(db, *, tool="claude", timeout=600, executable=""):
    cfg = ar.ensure_settings(db)
    cfg.tool, cfg.executable = tool, executable
    cfg.timeout_seconds = timeout
    db.commit()
    db.refresh(cfg)
    return cfg


def _hex40(value: str) -> str:
    """把任意 sha 文本映射成 40 位十六进制：gitlink 输出必须是 CLI 正则认得的形态。"""
    return f"{zlib.crc32(value.encode()):08x}".ljust(40, "0")


def fake_git(monkeypatch):
    """假 git：只回答 runner 真会问的那几条，并记下每次问的是哪个仓目录（用来验"按仓取快照"）。"""
    calls = []

    def _git(repo, *args, timeout=180):
        target = Path(repo)
        calls.append(target.name)
        if args[0] == "rev-list" and "--reverse" in args:
            # 默认不拆提交：这些用例验的是窗口/落库/状态机，拆成多单元另有专门用例；
            # 空列表会让窗口文件整体落进「剩余变更」单元，与改造前的一次性 prompt 同构。
            return ""
        if args[0] == "rev-parse" and "--verify" in args:
            return f"base-{target.name}-{args[-1].rsplit('~', 1)[1]}"
        if args[0] == "rev-parse":
            return f"head-{target.name}"
        if args[0] == "ls-tree":
            return f"160000 commit {_hex40(args[1])}\tFastGPT"
        if args[0] == "diff":
            # 与真 git 同口径：仓内相对路径，不带仓库目录名
            return "\n".join(["projects/ui/src/a.tsx", "FastGPT/pro/src/b.ts"])
        raise AssertionError(f"unexpected git call: {args}")

    monkeypatch.setattr(cr, "_git", _git)
    return calls


def report_path_from(prompt: str) -> Path:
    """从 prompt 里取报告绝对路径：写入路径与读取路径分叉是"报告永远为空"的最难查成因。"""
    assert REPORT_MARKER in prompt, "prompt 没有把报告路径交给 agent"
    return Path(prompt.split(REPORT_MARKER, 1)[1].split("\n", 1)[0].strip())


_LISTED_FILE_RE = re.compile(r"^- ([^\s].*?)\s*$", re.M)
_LISTING_MARKER = "本次必须覆盖的文件（路径照抄进覆盖清单）："


def coverage_from_prompt(prompt: str) -> list[dict]:
    """模拟 agent 如实照抄 prompt 里的文件清单：单元覆盖度靠这份清单闭合。"""
    block = prompt.split(_LISTING_MARKER, 1)[1] if _LISTING_MARKER in prompt else prompt
    files: list[str] = []
    for line in block.splitlines():
        if not line.strip():
            continue
        match = _LISTED_FILE_RE.match(line)
        if match:
            files.append(match.group(1).strip("`"))
        else:
            break
    return [{"file": item, "status": "reviewed"} for item in files]


def full_result(prompt: str, findings: list[dict] | None = None) -> dict:
    """替换 ar.run_review_full 的返回值：findings 可控，覆盖清单按 prompt 文件清单闭合。"""
    items = list(findings or [])
    return {"findings": items,
            "payload": {"findings": items, "coverage": coverage_from_prompt(prompt)},
            "text": ""}


def fake_stream(monkeypatch, *, payload=None, raw_text=None, returncode=0,
                tail="agent 完成", raw_lines=(), sleep=0.0, aborted="",
                full_output=""):
    """替掉 agent 子进程：把固定 findings 写进 prompt 指定的报告路径，返回可控退出码。"""
    seen = {"cmds": [], "cwds": [], "envs": [], "timeouts": [], "lines": [],
            "peak": 0, "live": 0, "writes": 0}

    def _stream(cmd, cwd, *, log, timeout, cancel=None, extra_env=None, on_line=None,
                collect=False):
        seen["cmds"].append(list(cmd))
        seen["cwds"].append(Path(cwd))
        seen["envs"].append(dict(extra_env or {}))
        seen["timeouts"].append(int(timeout))
        seen["live"] += 1
        seen["peak"] = max(seen["peak"], seen["live"])
        try:
            for line in raw_lines:
                log.log("INFO", line)
                if on_line:
                    on_line(line)
            if sleep:
                time.sleep(sleep)
            # prompt 位置随工具不同（csc 的选项全在 prompt 之前），不能写死 cmd[2]
            prompt = next((arg for arg in cmd if REPORT_MARKER in str(arg)), "")
            if prompt and raw_text is not None:
                report_path_from(prompt).write_text(raw_text, encoding="utf-8")
                seen["writes"] += 1
            elif prompt and payload is not None:
                data = dict(payload)
                if "coverage" not in data:
                    data["coverage"] = coverage_from_prompt(prompt)
                report_path_from(prompt).write_text(
                    json.dumps(data, ensure_ascii=False), encoding="utf-8")
                seen["writes"] += 1
        finally:
            seen["live"] -= 1
        return rt.StreamResult(returncode=returncode, tail=tail, aborted=aborted,
                               full_output=(full_output or "\n".join(raw_lines))
                               if collect else "")

    monkeypatch.setattr(rt, "stream", _stream)
    monkeypatch.setattr(ar, "cli_path", lambda tool, *a, **k: f"/usr/local/bin/{tool}")
    return seen


def ready_env(monkeypatch, db, tmp_path, *repos, snapshot_status="ready"):
    """一次装配到位：tmp 路径 + 快照目录 + 图谱配置行 + 假 git + 已配置的 agent。"""
    serve, _logs = use_tmp_paths(monkeypatch, tmp_path)
    make_snapshot(serve, *repos)
    for name in repos:
        make_kb_repo(db, name, snapshot_status=snapshot_status)
    calls = fake_git(monkeypatch)
    agent = seed_agent(db)
    return calls, agent


def findings_payload(n=2):
    items = []
    for i in range(1, n + 1):
        items.append({
            "severity": "high", "issue_type": "上游停发符号仍被引用", "surface_kind": "ui",
            "plain_summary": f"编辑工作流的用户会无法连线（问题 {i}）",
            "business_impact": "工作流编辑功能不可用，已保存的画布无法继续修改",
            "affected_entries": "POST /api/workflow/connect（画布连线）",
            "detail": f"上游不再导出 isNodeConnectionAllowed{i}，本仓仍在调用",
            "expected_symptom": "画布无法连线", "repro_path": f"进入 /dashboard/app/detail 看第{i}条",
            "backend_entry": "", "impact": "工作流编辑受阻",
            "code_location": f"projects/ui/src/a.tsx:{i}", "code_snippet": f"{i}: if (x)",
            "evidence": "diff 显示上游已删除导出", "confidence": "已证", "target": "FastGPT-engine",
        })
    return {"findings": items}


def clear_configs(db):
    """清掉启动自检可能补上的默认任务：接口用例要的是“库里只有我造的这几行”。"""
    db.query(m.ScanConfig).delete(synchronize_session=False)
    db.commit()
    db.expire_all()


def reload_task(task_id):
    db = SessionLocal()
    try:
        db.expire_all()
        return db.get(m.I18nScanTask, task_id)
    finally:
        db.close()


# ---------------------------------------------------------------- 共用运行时（真子进程）

def test_cancel_kills_registered_child_process():
    """取消必须真的终止子进程：只置事件位的"取消"等于等它自己跑完。"""
    task_id = 900001
    rt.register(task_id)
    outcome = {}

    def worker():
        rt.bind(task_id)
        try:
            rt.run([sys_executable(), "-c", "import time; time.sleep(30)"], timeout=20)
            outcome["raised"] = False
        except Exception:
            outcome["raised"] = True

    thread = threading.Thread(target=worker, daemon=True)
    thread.start()
    deadline = time.time() + 5
    while time.time() < deadline and not rt._procs.get(task_id):
        time.sleep(0.05)
    assert rt._procs.get(task_id), "子进程未登记，取消无从下手"

    rt.cancel(task_id)
    thread.join(timeout=10)
    assert not thread.is_alive()
    assert outcome.get("raised") is True
    rt.release(task_id)


def test_stream_records_lines_and_tail(tmp_path):
    """真跑一个短命令：逐行进 JSONL 日志、tail 留住末尾输出、结果对象判定成功。"""
    log = rt.JsonlLog(tmp_path / "s.log")
    result = rt.stream([sys_executable(), "-c", "print('one')\nprint('two')"],
                       tmp_path, log=log, timeout=60)
    log.close()
    assert result.ok and result.returncode == 0
    assert "one" in result.tail and "two" in result.tail
    data = rt.read_log(str(tmp_path / "s.log"))
    assert len(data["lines"]) == 2 and data["lines"][0]["level"] == "INFO"


def test_stream_cancel_kills_silent_child_process(tmp_path):
    """子进程一行输出都不给时，取消也能立即打断它（挂住的 claude 正是这种形态）。"""
    task_id = 900002
    rt.register(task_id)
    event = rt.cancel_event(task_id)
    log = rt.JsonlLog(tmp_path / "cancel.log")
    holder = {}

    def worker():
        rt.bind(task_id)      # 绑定是线程局部的：在执行线程里 bind，子进程才会被登记
        holder["result"] = rt.stream(
            [sys_executable(), "-c", "import time; time.sleep(30)"], tmp_path,
            log=log, timeout=60, cancel=event)

    thread = threading.Thread(target=worker, daemon=True)
    thread.start()
    deadline = time.time() + 5
    while time.time() < deadline and not rt._procs.get(task_id):
        time.sleep(0.05)
    assert rt._procs.get(task_id), "子进程未登记，取消无从下手"
    rt.cancel(task_id)
    thread.join(timeout=15)
    log.close()
    rt.release(task_id)
    assert not thread.is_alive()
    assert holder["result"].aborted == "cancelled"


def test_stream_timeout_watchdog_fires_on_silent_child(tmp_path):
    """静默挂住时超时靠看门狗：只逐行检查 deadline 的循环会卡在 readline 上。"""
    log = rt.JsonlLog(tmp_path / "t.log")
    started = time.time()
    result = rt.stream([sys_executable(), "-c", "import time; time.sleep(30)"], tmp_path,
                       log=log, timeout=1)
    log.close()
    assert result.aborted == "timeout"
    assert time.time() - started < 20


def sys_executable():
    return sys.executable


def test_reconcile_interrupted_only_touches_untracked_rows(db):
    running = make_task(db, status="scanning", pipeline="agent-builder-i18n")
    ghost = make_task(db, status="diffing")
    rt.register(ghost.id)
    try:
        count = rt.reconcile_interrupted(db, m.I18nScanTask)
        assert count == 1
        db.refresh(running)
        db.refresh(ghost)
        assert running.status == "failed"
        assert "重启" in running.error_message
        assert ghost.status == "diffing", "本进程真在跑的任务不能被误判为中断"
    finally:
        rt.release(ghost.id)


def test_build_trigger_interval_priority_and_fallback():
    trigger, desc = build_trigger("interval", 2, 0, 120)
    assert type(trigger).__name__ == "IntervalTrigger"
    assert desc == "每 120 分钟"
    trigger, desc = build_trigger("interval", 2, 0, 0)          # 非法间隔降级为每天
    assert type(trigger).__name__ == "CronTrigger" and desc == "每天 02:00"
    trigger, desc = build_trigger("daily", 3, 30)
    assert desc == "每天 03:30"


# ---------------------------------------------------------------- 合入窗口（按仓）

def test_plan_window_skips_when_snapshot_missing(monkeypatch, db, tmp_path):
    serve, _ = use_tmp_paths(monkeypatch, tmp_path)
    fake_git(monkeypatch)
    with pytest.raises(cr.ReviewSkip, match="快照不可用"):
        cr.plan_window(db, repo_name="agent-builder", branch="main", diff_local=1, diff_upstream=1)
    assert not (serve / "agent-builder").exists()     # 未建图谱的仓：原因里给的就是这个目录


def test_plan_window_skips_when_snapshot_not_ready(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder", snapshot_status="failed")
    with pytest.raises(cr.ReviewSkip, match="未就绪"):
        cr.plan_window(db, repo_name="agent-builder", branch="main", diff_local=1, diff_upstream=1)


def test_plan_window_skips_when_no_merged_content(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    make_task(db, commit="head-agent-builder")        # 上次成功扫描就是当前 HEAD
    with pytest.raises(cr.ReviewSkip, match="无合入内容"):
        cr.plan_window(db, repo_name="agent-builder", branch="main", diff_local=1, diff_upstream=1)


def test_plan_window_resolves_snapshot_per_repo(monkeypatch, db, tmp_path):
    calls, _agent = ready_env(monkeypatch, db, tmp_path, "agent-builder", "fastgpt-chart")
    ab = cr.plan_window(db, repo_name="agent-builder", branch="main", diff_local=1, diff_upstream=1)
    fc = cr.plan_window(db, repo_name="fastgpt-chart", branch="develop", diff_local=1, diff_upstream=1)
    assert ab["snap"].name == "agent-builder" and fc["snap"].name == "fastgpt-chart"
    assert ab["head"] == "head-agent-builder" and fc["head"] == "head-fastgpt-chart"
    assert ab["base"] != fc["base"] and fc["base"] == "base-fastgpt-chart-50"
    assert fc["branch"] == "develop"
    assert {name for name in calls} == {"agent-builder", "fastgpt-chart"}


def test_plan_window_falls_back_to_root_when_history_is_short(monkeypatch, db, tmp_path):
    """首次建任务且仓库不足 50 个提交：回落到根提交，而不是算出空窗口被永远跳过。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")

    def _git(repo, *args, timeout=180):
        target = Path(repo)
        if args[0] == "rev-parse" and "--verify" in args:
            raise RuntimeError("unknown revision")       # head~50 不存在
        if args[0] == "rev-list":
            return "root-agent-builder"
        if args[0] == "rev-parse":
            return "head-agent-builder"
        if args[0] == "ls-tree":
            return f"160000 commit {_hex40(args[1])}\tFastGPT"
        if args[0] == "diff":
            return f"{target.name}/projects/ui/src/a.tsx"
        raise AssertionError(f"unexpected git call: {args}")

    monkeypatch.setattr(cr, "_git", _git)
    plan = cr.plan_window(db, repo_name="agent-builder", branch="main",
                          diff_local=1, diff_upstream=1)
    assert plan["base"] == "root-agent-builder"
    assert plan["head"] == "head-agent-builder"
    assert plan["local_new"] is True


def test_active_task_mutex_is_per_repo_and_branch(db):
    make_task(db, status="agent_reviewing", repo="agent-builder", branch="main",
              task_no="REVIEW-M1")
    assert cr.active_review_task(db, "agent-builder", "main")
    assert cr.active_review_task(db, "agent-builder", "develop") is None
    assert cr.active_review_task(db, "fastgpt-chart", "main") is None


def test_last_scanned_head_is_per_repo_and_branch(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder", "fastgpt-chart")
    make_task(db, repo="agent-builder", branch="main", commit="sha-ab", status="success")
    make_task(db, repo="fastgpt-chart", branch="main", commit="sha-fc", status="success")
    make_task(db, repo="agent-builder", branch="develop", commit="sha-dev", status="success")
    assert cr.last_scanned_head(db, "agent-builder", "main") == "sha-ab"
    assert cr.last_scanned_head(db, "fastgpt-chart", "main") == "sha-fc"
    assert cr.last_scanned_head(db, "agent-builder", "release") == ""


def test_last_scanned_head_ignores_explicit_window_runs(monkeypatch, db, tmp_path):
    """recent_n / range 是显式补扫窗口，结束点可能比基准还旧，不能推进续扫标记。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    make_task(db, commit="sha-base", status="success", window_mode="since_last")
    make_task(db, commit="sha-backfill", status="success", window_mode="range")
    make_task(db, commit="sha-recent", status="success", window_mode="recent_n")
    assert cr.last_scanned_head(db, "agent-builder", "main") == "sha-base"


def test_plan_window_recent_n_uses_head_minus_x(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    plan = cr.plan_window(db, repo_name="agent-builder", branch="main",
                          diff_local=1, diff_upstream=1,
                          window_mode="recent_n", window_recent=7)
    assert plan["base"] == "base-agent-builder-7"
    assert plan["head"] == "head-agent-builder"
    assert plan["local_new"] is True


def test_plan_window_skips_window_already_scanned(monkeypatch, db, tmp_path):
    """近 N 条窗口没变：同一配置上次成功扫过 base..head，就不再重复调 agent。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    cfg = make_config(db, name="不重复扫")
    make_task(db, status="success", config_id=cfg.id, window_mode="recent_n",
              base_commit="base-agent-builder-7", commit_hash="head-agent-builder")
    with pytest.raises(cr.ReviewSkip, match="已由任务"):
        cr.plan_window(db, repo_name="agent-builder", branch="main",
                       diff_local=1, diff_upstream=1,
                       window_mode="recent_n", window_recent=7, config_id=cfg.id)


def test_plan_window_force_rescans_same_window(monkeypatch, db, tmp_path):
    """force=true 是显式重判入口：同一窗口也照常返回，不被跳过判据挡住。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    cfg = make_config(db, name="强制重扫")
    make_task(db, status="success", config_id=cfg.id, window_mode="recent_n",
              base_commit="base-agent-builder-7", commit_hash="head-agent-builder")
    plan = cr.plan_window(db, repo_name="agent-builder", branch="main",
                          diff_local=1, diff_upstream=1,
                          window_mode="recent_n", window_recent=7,
                          config_id=cfg.id, force=True)
    assert plan["base"] == "base-agent-builder-7"
    assert plan["head"] == "head-agent-builder"


def test_plan_window_same_window_guard_is_per_config(monkeypatch, db, tmp_path):
    """另一个配置扫过同一窗口不影响本配置：各自的任务要能独立补扫。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    other = make_config(db, name="别的任务")
    make_task(db, status="success", config_id=other.id, window_mode="recent_n",
              base_commit="base-agent-builder-7", commit_hash="head-agent-builder")
    cfg = make_config(db, name="本任务")
    plan = cr.plan_window(db, repo_name="agent-builder", branch="main",
                          diff_local=1, diff_upstream=1,
                          window_mode="recent_n", window_recent=7, config_id=cfg.id)
    assert plan["base"] == "base-agent-builder-7"


def test_plan_window_range_resolves_short_sha_prefix(monkeypatch, db, tmp_path):
    """range 起止支持短 sha 前缀：交给 git rev-parse 解析成完整 sha 后再算窗口。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    sha_from = "abc1234" + "0" * 33
    sha_to = "def5678" + "0" * 33

    def _git(repo, *args, timeout=180):
        target = Path(repo)
        if args[0] == "rev-parse" and "--verify" in args:
            ref = args[-1].split("^", 1)[0]
            if sha_from.startswith(ref):
                return sha_from
            if sha_to.startswith(ref):
                return sha_to
            raise RuntimeError("unknown revision")
        if args[0] == "rev-parse":
            return "head-agent-builder"
        if args[0] == "merge-base":
            return ""
        if args[0] == "ls-tree":
            return f"160000 commit {_hex40(args[1])}\tFastGPT"
        if args[0] == "diff":
            return f"{target.name}/projects/ui/src/a.tsx"
        raise AssertionError(f"unexpected git call: {args}")

    monkeypatch.setattr(cr, "_git", _git)
    plan = cr.plan_window(db, repo_name="agent-builder", branch="main",
                          diff_local=1, diff_upstream=1,
                          window_mode="range", window_from="abc12", window_to="def56")
    assert plan["base"] == sha_from
    assert plan["head"] == sha_to           # 终点不是快照 HEAD，按用户给的提交锁定
    assert plan["local_new"] is True


def test_plan_window_range_rejects_unknown_prefix(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder")

    def _git(repo, *args, timeout=180):
        if args[0] == "rev-parse" and "--verify" in args:
            raise RuntimeError("unknown revision")
        if args[0] == "rev-parse":
            return "head-agent-builder"
        raise AssertionError(f"unexpected git call: {args}")

    monkeypatch.setattr(cr, "_git", _git)
    with pytest.raises(cr.ReviewSkip, match="起始 commit"):
        cr.plan_window(db, repo_name="agent-builder", branch="main",
                       diff_local=1, diff_upstream=1,
                       window_mode="range", window_from="deadbeef")


def test_create_review_task_persists_window_mode_and_pins_range_head(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    sha_from = "abc1234" + "0" * 33
    sha_to = "def5678" + "0" * 33

    def _git(repo, *args, timeout=180):
        if args[0] == "rev-parse" and "--verify" in args:
            ref = args[-1].split("^", 1)[0]
            if sha_from.startswith(ref):
                return sha_from
            if sha_to.startswith(ref):
                return sha_to
            raise RuntimeError("unknown revision")
        if args[0] == "rev-parse":
            return "head-agent-builder"
        if args[0] == "merge-base":
            return ""
        if args[0] == "ls-tree":
            return f"160000 commit {_hex40(args[1])}\tFastGPT"
        if args[0] == "diff":
            return "projects/ui/src/a.tsx"
        raise AssertionError(f"unexpected git call: {args}")

    monkeypatch.setattr(cr, "_git", _git)
    cfg = make_config(db, name="ab 范围检视", window_mode="range",
                      window_from_commit="abc12", window_to_commit="def56")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="manual")
    assert task.window_mode == "range"
    assert task.base_commit == sha_from
    assert task.window_head == sha_to        # 锁定终点，执行时不用新的快照 HEAD
    assert task.commit_hash == ""


def test_create_review_task_requires_config_and_snapshots_agent(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    with pytest.raises(cr.ReviewSkip, match="不存在"):
        cr.create_review_task(db, config_id=999999)
    cfg = make_config(db, name="ab 检视", agent_tool="claude", agent_model="glm-router")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="cron")
    assert task.repo_name == "agent-builder" and task.scan_branch == "main"
    assert task.agent_tool == "claude" and task.agent_model == "glm-router"
    assert task.diff_upstream == 1 and task.scan_mode == "diff"
    assert task.base_commit == "base-agent-builder-50"
    assert task.commit_hash == ""            # 执行前不填 HEAD

    make_task(db, status="parsing", task_no="REVIEW-BUSY")
    with pytest.raises(cr.ReviewSkip, match="正在执行"):
        cr.create_review_task(db, config_id=cfg.id)


def test_task_no_stays_unique_for_back_to_back_creates(monkeypatch, db, tmp_path):
    """批量建任务（多选仓 = N 个任务）连着落库时 task_no 不能撞唯一索引。

    task_no 同时是日志与报告文件名，撞了不只是报错：两个任务的报告会互相覆盖。
    """
    ready_env(monkeypatch, db, tmp_path, "agent-builder", "fastgpt-chart")
    c1 = make_config(db, name="ab 检视", repo="agent-builder")
    c2 = make_config(db, name="fc 检视", repo="fastgpt-chart")
    nums = []
    for _ in range(2):
        for cfg in (c1, c2):
            task = cr.create_review_task(db, config_id=cfg.id)
            nums.append(task.task_no)
            # 落终态释放按仓互斥位，才能接着给同一仓再建一单
            task.status = task.stage = "success"
            db.commit()
    assert len(set(nums)) == 4, f"连号建单出现重名：{nums}"
    assert all(n.startswith("REVIEW-") for n in nums)


# ---------------------------------------------------------------- agent 层（prompt / 解析 / 预检）

def test_build_prompt_carries_window_submodule_and_report_path(tmp_path):
    on = ar.build_prompt(repo="agent-builder", branch="main", base="a" * 40, head="b" * 40,
                         changed_files=["x.tsx"], include_submodule=True,
                         report_path=tmp_path / "R.findings.json")
    off = ar.build_prompt(repo="agent-builder", branch="main", base="a" * 40, head="b" * 40,
                          changed_files=["x.tsx"], include_submodule=False,
                          report_path=tmp_path / "R.findings.json")
    assert "a" * 8 in on and "b" * 8 in on
    assert "**包含**" in on and "**不含**" in off
    assert str(tmp_path / "R.findings.json").replace("\\", "/") in on
    assert "ui → backend → service → pro" in on
    assert report_path_from(on) == tmp_path / "R.findings.json"


def test_launcher_unwraps_npm_cmd_shim(tmp_path):
    """npm 的 .cmd 会截断多行 prompt（只送首行），Windows 上必须改走 node + js 入口。"""
    import os

    if os.name != "nt":
        pytest.skip("仅 Windows 的 npm shim 需要解包")
    js = tmp_path / "cli.js"
    js.write_text("// fake entry", encoding="utf-8")
    shim = tmp_path / "csc.CMD"
    shim.write_text('@ECHO off\n"%_prog%"  "%dp0%\\cli.js" %*\n', encoding="utf-8")

    launcher = ar._launcher(str(shim))
    assert launcher[-1] == str(js)
    assert "node" in Path(launcher[0]).name.lower()

    # 原生 exe 原样返回，不多加一层
    assert ar._launcher(str(js)) == [str(js)]


def test_build_prompt_injects_graph_context_and_business_fields(tmp_path):
    """业务上下文要真的进 prompt；输出契约里必须有业务口径字段，否则模型不会填。"""
    prompt = ar.build_prompt(
        repo="pdf2text", branch="develop", base="a" * 40, head="b" * 40,
        changed_files=["src/parse.py"], include_submodule=False,
        report_path=tmp_path / "R.findings.json",
        graph_note="【业务上下文】对外接口：POST /pdfparse（文档解析）")
    assert "POST /pdfparse" in prompt
    for field in ("plain_summary", "business_impact", "affected_entries"):
        assert field in prompt
    assert "业务上会怎样" in prompt

    # 没有图谱上下文时也要明确说清楚，避免模型假装知道用户场景
    fallback = ar.build_prompt(
        repo="pdf2text", branch="develop", base="a" * 40, head="b" * 40,
        changed_files=[], include_submodule=False,
        report_path=tmp_path / "R.findings.json")
    assert "没有拿到代码图谱上下文" in fallback


def test_csc_prompt_asks_for_markdown_and_round_trips_business_fields(tmp_path):
    """csc 不写报告文件，就改要 Markdown；固定字段行要能被解析回业务口径。"""
    prompt = ar.build_prompt(
        repo="pdf2text", branch="develop", base="a" * 40, head="b" * 40,
        changed_files=["src/parse.py"], include_submodule=False,
        report_path=tmp_path / "R.findings.json", tool="csc")
    assert "不要调用写文件工具" in prompt
    assert "- 一句话：" in prompt and "- 业务影响：" in prompt

    report = """### 问题1：【高】解析失败都返回同一个错误码
- 一句话：客户上传损坏的 Excel 时，页面只提示“解析失败”，看不出是格式不支持还是文件坏了。
- 业务影响：客服无法快速定位问题，用户重复上传，工单量上升。
- 受影响入口：`POST /pdfparse（文档解析）`
- 详情：`_client_parse_error` 把子类异常包成基类，`statusText` 丢失。
- 位置：`parse_service.py:56`
- 证据：diff 977359b
- 置信度：已证
"""
    findings = ar.findings_from_markdown(report, target="pdf2text")
    assert len(findings) == 1
    item = findings[0]
    assert item["severity"] == "high"
    assert item["code_location"] == "parse_service.py:56"
    assert "损坏的 Excel" in item["plain_summary"]
    assert "工单量上升" in item["business_impact"]
    assert "/pdfparse" in item["affected_entries"]
    assert "详情" not in item["affected_entries"]


def test_review_graph_parses_detect_changes_and_business_docs(tmp_path):
    """图谱输出是给人看的文本，解析要稳；业务文档只取摘要，不把整份知识库塞进 prompt。"""
    from tools import review_graph as rg

    parsed = rg._parse_detect_changes("""Changes: 6 files, 16 symbols
Affected processes: 6
Risk level: high

Changed symbols:
  Function bulk_get_pdf_pages → src/pdf2text/apis/v1/parse/parse.py
  Class FileParseError → src/pdf2text/exceptions/parse.py

Affected execution flows:
  • Bulk_get_pdf_pages → _client_parse_error (5 steps) — changed: bulk_get_pdf_pages
""")
    assert parsed["summary"] == "Changes: 6 files, 16 symbols"
    assert parsed["risk"] == "high"
    assert parsed["symbols"][0].endswith("parse.py")
    assert parsed["flows"] and "_client_parse_error" in parsed["flows"][0]

    doc_dir = tmp_path / "doc/kb/业务知识库"
    doc_dir.mkdir(parents=True)
    (doc_dir / "核心业务领域.md").write_text(
        "# 核心业务领域\n\npdf2text 是文档内容提取服务。\n", encoding="utf-8")
    (doc_dir / "业务流程索引.md").write_text(
        "# 业务流程索引\n\n### 1. 单文件文档解析\n\n**入口**: POST /pdfparse\n", encoding="utf-8")
    digest, docs = rg._business_digest(tmp_path)
    assert "文档内容提取服务" in digest
    assert "POST /pdfparse" in digest
    assert len(docs) == 2


def test_review_graph_annotates_findings_with_routes_and_flows():
    """agent 没写受影响入口时，用图谱按文件/符号补上；agent 写了的保持原样。"""
    from tools import review_graph as rg

    ctx = {
        "file_routes": {"src/pdf2text/apis/v1/parse/parse.py": [
            "POST /pdfparse（bulk_get_pdf_pages）"]},
        "symbol_files": {"src/pdf2text/apis/v1/parse/parse.py": ["bulk_get_pdf_pages"]},
        "flows": ["Bulk_get_pdf_pages → _client_parse_error (5 steps) — changed: bulk_get_pdf_pages"],
    }
    empty = {"code_location": "parse.py:152", "affected_entries": ""}
    kept = {"code_location": "src/pdf2text/apis/v1/parse/parse.py:28",
            "affected_entries": "`POST /pdfparse（文档解析）`"}
    unrelated = {"code_location": "install_paddlex.sh:37", "affected_entries": ""}
    rg.annotate_findings([empty, kept, unrelated], ctx)

    assert empty["affected_entries"].startswith("POST /pdfparse（bulk_get_pdf_pages）")
    assert "_client_parse_error" in empty["affected_entries"]
    assert kept["affected_entries"] == "`POST /pdfparse（文档解析）`"
    assert unrelated["affected_entries"] == ""


def test_review_graph_degrades_when_index_missing_or_stale(tmp_path):
    """图谱不可用时只让上下文变空，不能阻断 review。"""
    from tools import review_graph as rg

    missing = rg.build_context(checkout=tmp_path, head="h" * 40, base="b" * 40,
                               changed_files=["a.py"])
    assert missing["available"] is False and "代码图谱" in missing["reason"]

    (tmp_path / ".gitnexus").mkdir()
    (tmp_path / ".gitnexus/meta.json").write_text(
        json.dumps({"lastCommit": "old" * 10 + "0"}), encoding="utf-8")
    stale = rg.build_context(checkout=tmp_path, head="new" * 10 + "0", base="b" * 40,
                             changed_files=["a.py"])
    assert stale["available"] is False and "不一致" in stale["reason"]


def test_normalize_finding_degrades_unproven_items():
    empty = ar.normalize_finding({"severity": "catastrophic", "issue_type": "缺证据的怀疑"})
    assert empty["severity"] == "warning"
    assert empty["confidence"] == "待证"
    assert "证据不足" in empty["detail"] and "证据不足" in empty["code_location"]

    no_evidence = ar.normalize_finding({"detail": "接口变了", "code_location": "a.ts:1",
                                       "confidence": "已证", "surface_kind": "backend"})
    assert no_evidence["confidence"] == "待证"
    assert "证据不足" in no_evidence["evidence"]
    assert no_evidence["repro_path"].startswith("不适用（后端链路）")

    proven = ar.normalize_finding({"detail": "接口变了", "code_location": "a.ts:1",
                                   "evidence": "grep 命中", "surface_kind": "ui",
                                   "repro_path": "进入 /chat"})
    assert proven["confidence"] == "已证"


def agent_prompt(task_no: str, tmp_path: Path) -> str:
    """拿真 template 生 prompt：run_review 的读取路径与 prompt 里的写入路径必须算自同一个 helper。"""
    return ar.build_prompt(repo="agent-builder", branch="main", base="a" * 40, head="b" * 40,
                           changed_files=["x.tsx"], include_submodule=True,
                           report_path=ar.report_path(task_no))


def test_run_review_builds_claude_command_and_inherits_env(monkeypatch, tmp_path):
    class FakeTask:
        id, task_no, agent_tool = 1, "REVIEW-C1", "claude"

    seen = fake_stream(monkeypatch, payload={"findings": []})
    use_tmp_paths(monkeypatch, tmp_path)
    db = SessionLocal()
    try:
        seed_agent(db)
        ar.run_review(db, FakeTask(), cwd=tmp_path, prompt=agent_prompt("REVIEW-C1", tmp_path))
    finally:
        db.close()
    cmd = seen["cmds"][0]
    assert cmd[0].endswith("claude") and cmd[1] == "-p"
    # prompt 是第 3 个参数，且报告写入路径就取自它：读写分叉会让报告永远为空
    assert report_path_from(cmd[2]) == ar.report_path("REVIEW-C1")
    assert "--output-format" in cmd and "stream-json" in cmd
    assert "--dangerously-skip-permissions" in cmd
    # 跟随本机：不注入任何 ANTHROPIC_* 网关变量，子进程直接继承后端进程环境
    # 只允许内存护栏注入的 NODE_OPTIONS；模型凭证类环境变量一律不注入，直接继承本机登录态
    assert set(seen["envs"][0]) == {"NODE_OPTIONS"}
    assert seen["envs"][0]["NODE_OPTIONS"].endswith(
        f"--max-old-space-size={settings.review_agent_heap_mb}")
    assert seen["timeouts"] == [600]


def test_run_review_counts_tool_use_as_progress(monkeypatch, tmp_path):
    class FakeTask:
        id, task_no, agent_tool = 2, "REVIEW-P1", "claude"

    events = ['{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read"}]}}',
              '{"type":"assistant","message":{"content":[{"type":"text","text":"看 diff"}]}}',
              '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Grep"}]}}',
              "不是 JSON 的一行"]
    fake_stream(monkeypatch, payload={"findings": []}, raw_lines=events)
    use_tmp_paths(monkeypatch, tmp_path)
    notes = []
    db = SessionLocal()
    try:
        seed_agent(db)
        ar.run_review(db, FakeTask(), cwd=tmp_path, prompt=agent_prompt("REVIEW-P1", tmp_path),
                      on_progress=notes.append)
    finally:
        db.close()
    assert notes == ["已检视 1 处", "已检视 2 处"]


def test_preflight_reports_missing_cli_and_unreachable_login(monkeypatch, db, tmp_path):
    use_tmp_paths(monkeypatch, tmp_path)
    monkeypatch.setattr(ar, "cli_path", lambda tool, *a, **k: "")
    out = ar.preflight(db)
    assert out["installed"] is False and out["configured"] is False
    assert "未找到" in out["detail"]

    monkeypatch.setattr(ar, "cli_path", lambda tool, *a, **k: "/usr/local/bin/claude")
    seen = fake_stream(monkeypatch, tail="OK")
    out = ar.preflight(db)
    assert out["reachable"] is True and out["configured"] is True
    assert out["path"] == "/usr/local/bin/claude"
    assert seen["timeouts"] == [90]

    monkeypatch.setattr(rt, "stream", lambda *a, **k: rt.StreamResult(
        returncode=1, tail="Not logged in · Please run /login"))
    out = ar.preflight(db)
    assert out["reachable"] is False and "Not logged in" in out["detail"]


def test_cli_path_prefers_explicit_executable_and_never_falls_back(monkeypatch, db, tmp_path):
    """显式路径优先，填错也不回落探测：悄悄换成另一个 claude 会让人误以为绑定生效了。"""
    cfg = ar.ensure_settings(db)
    shim = tmp_path / "claude-custom"
    shim.write_text("", encoding="utf-8")
    cfg.executable = str(shim)
    assert ar.cli_path("claude", cfg) == str(shim)

    cfg.executable = str(tmp_path / "missing-claude")
    monkeypatch.setattr(ar.shutil, "which", lambda name: "/should/not/be/used")
    assert ar.cli_path("claude", cfg) == ""

    cfg.executable = ""
    assert ar.cli_path("claude", cfg) == "/should/not/be/used"


def test_cli_path_ignores_stale_path_from_another_tool(monkeypatch, db, tmp_path):
    """切到 csc 后 executable 还停在 claude.CMD：不能照单执行，回落探测正确的工具。"""
    cfg = ar.ensure_settings(db)
    cfg.tool = "csc"
    cfg.executable = "/usr/local/bin/claude"
    monkeypatch.setattr(ar.shutil, "which", lambda name: f"/resolved/{name}")
    assert ar.cli_path("csc", cfg) == "/resolved/csc"

    # 自定义命名的包装脚本（文件名不含工具名）仍然按用户填的走
    wrapper = tmp_path / "my-agent"
    wrapper.write_text("", encoding="utf-8")
    cfg.executable = str(wrapper)
    assert ar.cli_path("csc", cfg) == str(wrapper)


def test_detect_cli_verifies_explicit_path_and_reports_missing(monkeypatch, db, tmp_path):
    """一键探测：显式配置时只验证这一条；路径不存在也要回显，不能让界面以为"没探测到"。"""
    cfg = ar.ensure_settings(db)
    shim = tmp_path / "claude-custom"
    shim.write_text("", encoding="utf-8")
    cfg.executable = str(shim)
    db.commit()

    monkeypatch.setattr(ar, "_probe_version", lambda path: ("2.1.316 (Claude Code)", ""))
    monkeypatch.setattr(ar, "login_probe", lambda tool, binary, cfg=None: {"ok": True, "detail": ""})
    out = ar.detect_cli("claude", cfg)
    assert out["tool"] == "claude" and out["platform"] == sys.platform
    assert [(c["path"], c["source"]) for c in out["candidates"]] == [(str(shim), "已配置")]
    assert out["candidates"][0]["ok"] is True
    assert out["recommended"] == str(shim)
    assert out["login"] == {"ok": True, "detail": ""}, "一键探测必须自带登录态检测"

    cfg.executable = str(tmp_path / "missing-claude")
    db.commit()
    out = ar.detect_cli("claude", cfg)
    assert out["recommended"] == "" and out["candidates"][0]["ok"] is False
    assert "不存在" in out["candidates"][0]["error"]
    assert out["login"]["ok"] is False


def test_detect_cli_walks_path_and_common_locations(monkeypatch, db, tmp_path):
    """未显式配置时按 PATH → 常见安装位 → npm 全局依次探测，去重保序。"""
    first, second = tmp_path / "claude", tmp_path / "claude-opt"
    first.write_text("", encoding="utf-8")
    second.write_text("", encoding="utf-8")
    cfg = ar.ensure_settings(db)
    cfg.executable = ""
    db.commit()
    monkeypatch.setattr(ar.shutil, "which", lambda name: str(first) if name == "claude" else None)
    monkeypatch.setattr(ar, "_npm_global_candidates", lambda tool: [])
    monkeypatch.setattr(ar, "CLI_COMMON_PATHS", {"linux": [str(first), str(second)]})
    monkeypatch.setattr(ar, "_platform_key", lambda: "linux")
    monkeypatch.setattr(ar, "_probe_version", lambda path: ("1.0.0", ""))
    monkeypatch.setattr(ar, "login_probe", lambda tool, binary, cfg=None: {"ok": False, "detail": "Not logged in"})

    out = ar.detect_cli("claude", cfg)
    assert [c["path"] for c in out["candidates"]] == [str(first), str(second)], "重复候选应去重"
    assert out["searched"] == [str(first), str(second)]
    assert out["recommended"] == str(first)
    assert out["login"]["detail"] == "Not logged in", "登录态冒烟失败原因要原样传给界面"


def test_build_command_supports_csc_and_custom_settings(monkeypatch, db):
    """csc 与 claude 命令同构；命令名走 settings.review_csc_cmd，便于部署机改 wrapper。"""
    cfg = ar.ensure_settings(db)
    monkeypatch.setattr(ar.shutil, "which", lambda name: "/usr/local/bin/csc")
    cmd = ar.build_command("csc", "hello", cfg)
    assert cmd[0] == "/usr/local/bin/csc"
    # csc 的选项必须全在 prompt 之前：长 prompt 时放在后面会被忽略，退回纯文本模式
    assert cmd[-2:] == ["-p", "hello"]
    assert cmd.index("--output-format") < cmd.index("-p")
    assert "stream-json" in cmd
    assert cfg.permission_flag in cmd
    assert cmd.index(cfg.permission_flag) < cmd.index("-p")
    # CoStrict csc：只给 --dangerously-skip-permissions 时 Write 仍被拒，必须先 opt-in
    assert "--allow-dangerously-skip-permissions" in cmd
    assert cmd.index("--allow-dangerously-skip-permissions") < cmd.index(cfg.permission_flag)
    assert "csc" in ar.SUPPORTED_TOOLS and "codex" not in ar.SUPPORTED_TOOLS

    # Claude Code 不接受/不需要 csc 的 opt-in 参数，不能顺手带过去
    claude_cmd = ar.build_command("claude", "hello", cfg)
    assert "--allow-dangerously-skip-permissions" not in claude_cmd
    assert claude_cmd.index("-p") < claude_cmd.index("--output-format")


def test_extract_findings_accepts_fenced_json_and_plain_text():
    """csc 只输出叙述时，能从 ```json 代码块里把 findings 捞回来。"""
    fenced = ('审查完成。\n```json\n'
              '{"findings":[{"detail":"空指针","code_location":"src/a.py:12"}]}\n```')
    findings = ar.extract_findings(fenced)
    assert findings and findings[0]["detail"] == "空指针"
    assert findings[0]["code_location"] == "src/a.py:12"
    assert ar.extract_findings("只有叙述，没有 JSON") is None


def test_assistant_text_prefers_result_event():
    """stream-json 里优先取 result 字段，避免把中间过程文本当最终结论。"""
    stream = "\n".join([
        json.dumps({"type": "assistant",
                    "message": {"content": [{"type": "text", "text": "中间过程"}]}}),
        json.dumps({"type": "result", "result": "最终结论"}),
    ])
    assert ar.assistant_text(stream) == "最终结论"
    assert ar.assistant_text("纯文本结论") == "纯文本结论"


def test_run_review_falls_back_to_agent_stdout_when_report_missing(monkeypatch, tmp_path):
    """csc 不写报告文件时，直接取最终回复里的 JSON 代码块，不让整条检视白跑。"""
    class FakeTask:
        id, task_no, agent_tool = 41, "REVIEW-FB-41", "csc"

    use_tmp_paths(monkeypatch, tmp_path)
    db = SessionLocal()
    try:
        seed_agent(db, tool="csc")
        calls = []

        def _stream(cmd, cwd, *, log, timeout, cancel=None, extra_env=None,
                    on_line=None, collect=False):
            calls.append(list(cmd))
            payload = {"findings": [{"detail": "契约漂移", "code_location": "src/a.ts:9",
                                     "evidence": "diff 里仍是旧签名"}]}
            line = json.dumps({"type": "result", "result": (
                "```json\n" + json.dumps(payload, ensure_ascii=False) + "\n```")})
            return rt.StreamResult(returncode=0, tail="ok",
                                   full_output=line if collect else "")

        monkeypatch.setattr(rt, "stream", _stream)
        monkeypatch.setattr(ar, "cli_path", lambda tool, *a, **k: f"/usr/local/bin/{tool}")
        findings = ar.run_review(db, FakeTask(), cwd=tmp_path, prompt="审查 prompt")
        assert [item["detail"] for item in findings] == ["契约漂移"]
        assert len(calls) == 1, "stdout 已有 JSON 时不应再跑第二遍"
        assert ar.report_path("REVIEW-FB-41").exists(), "兜底提取的结果也要落盘留痕"
    finally:
        db.close()


def test_findings_from_markdown_splits_priority_sections():
    """报告缺失时按 Markdown 分节拆：高/中优先级各成一条，测试章节不混进问题清单。"""
    md = """# 代码审查报告

## 高优先级（建议阻塞合入）

### 1. 主路径没走 gzip 解包
`src/a.py:299` 仍然直接调用 response.json()，网关返回 gzip 时会解码失败。
```python
response.json()
```

## 中优先级

- **soffice 缺全局锁**：`src/b.py` 并发解析时会同时拉起多个进程。

## 测试情况

- `tests/test_x.py` 需要补用例。
"""
    findings = ar.findings_from_markdown(md, target="pdf2text")
    assert len(findings) == 2
    assert findings[0]["severity"] == "high"
    assert findings[0]["code_location"] == "src/a.py:299"
    assert findings[0]["target"] == "pdf2text"
    assert findings[0]["confidence"] == "待证"
    assert findings[1]["severity"] == "medium"
    assert findings[1]["code_location"] == "src/b.py"
    # 明确说没问题的报告不能硬造一条 finding
    assert ar.findings_from_markdown("# 报告\n\n## 结论\n\n未发现问题，代码质量良好。") == []


def test_findings_from_markdown_handles_level3_priority_and_bold_items():
    """也认 `### 阻塞级` + `**1. ...**` 这种两级都靠加粗/三级的报告写法。"""
    md = """## 审查报告

### 阻塞级（建议合入前处理）

**1. `install_paddlex.sh` 明文凭证入库**

`cf8b29f` 把 token 提交进仓库，凭证会永久留在历史里。

### 中等级（建议修复）

**2. 失败路径兜底成 pdfParseFailed**

`src/services/parse_service.py:49-58` 只有 FileParseError 才保留 status_text。
"""
    findings = ar.findings_from_markdown(md, target="pdf2text")
    assert len(findings) == 2
    assert findings[0]["severity"] == "high"
    assert findings[0]["code_location"] == "install_paddlex.sh"
    assert findings[1]["severity"] == "medium"
    assert findings[1]["code_location"] == "src/services/parse_service.py:49"


def test_findings_from_markdown_handles_inline_problem_markers():
    """散文式报告用 `**问题一：...**` 行内加粗，也要拆成多条。"""
    md = """## 结论：整体可用，有 3 处问题

**问题一：`a.py:1` 的基类没有默认值。** 几条路径会落到同一个兜底值。

**问题二（需要确认）：`b.py:2` 吞掉了子类型。** 诊断精度被降低。

**问题三：`install.sh:3` 明文 token 入库。** 凭据会留在历史里。
"""
    findings = ar.findings_from_markdown(md, target="pdf2text")
    assert len(findings) == 3
    assert [item["severity"] for item in findings] == ["medium", "medium", "high"]
    assert findings[0]["code_location"] == "a.py:1"
    assert findings[1]["code_location"] == "b.py:2"
    assert findings[2]["code_location"] == "install.sh:3"


def test_findings_from_markdown_splits_numbered_bold_after_heading():
    """`###` 条目后面的 `**2. ...**` 是下一条问题，不能并进上一条正文；肯定性观察丢弃。"""
    md = """## 应修问题

### 1. `status_text` 契约字符串散落硬编码且无测试（中）

同一个契约值在子类和兜底处各写一份，`parse.py:152` 还有一份字面量。

**2. `install_paddlex.sh:37` 明文凭据（中，历史遗留但本次又被改动）**

base64 是可逆编码，等于把账号口令提交进仓库。

## 可改进（非阻塞）

- **`fda6a7c` 给 ruff 排除 `vendor/` 是合理的，无异议。**

- **`parse.py:152` 的兜底再细分一下会更贴切。**
"""
    findings = ar.findings_from_markdown(md, target="pdf2text")
    assert len(findings) == 3
    assert [item["severity"] for item in findings] == ["medium", "medium", "low"]
    assert findings[0]["code_location"] == "parse.py:152"
    assert "install_paddlex.sh" not in findings[0]["evidence"]
    assert findings[1]["code_location"] == "install_paddlex.sh:37"
    assert findings[1]["detail"].startswith("`install_paddlex.sh:37`")
    assert "ruff" not in "".join(item["detail"] for item in findings)


def test_findings_from_markdown_treats_level2_issue_heading_as_item():
    """`## 缺陷一（重要）：...` 本身是一条问题，不能只当成章节名而漏掉正文。"""
    md = """## 审查范围

本次合入 6 个文件。

## 改动本身：设计合理

`DiagnosisError` 增加可空字段，`exclude_none=True` 向后兼容。

## 缺陷一（重要）：`ParseError` 兜底路径不带 `statusText`

`services/parse_service.py:49-58` 把非 `FileParseError` 包成裸 `ParseError`，
OCR、PDF、模型调用失败最终都退化为 `pdfParseFailed`。

## 缺陷二（中）：契约字符串是裸字面量

`parse.py`、`docx_parse.py` 共 6 处字符串，`tests/` 下零覆盖。

## 缺陷三（低）：auth 响应体格式不一致

`middlewares/auth.py:40-44` 使用 `model_dump()`，认证失败会多出 `statusText: null`。

## 小结

| 级别 | 位置 |
|---|---|

**缺陷一**会让这个契约在最常见的失败路径上失效。
"""
    findings = ar.findings_from_markdown(md, target="pdf2text")
    assert len(findings) == 3
    assert [item["severity"] for item in findings] == ["high", "medium", "low"]
    assert findings[0]["detail"].startswith("缺陷一：")
    assert findings[0]["code_location"] == "services/parse_service.py:49"
    assert findings[1]["code_location"] == "parse.py"
    assert findings[2]["code_location"] == "middlewares/auth.py:40"
    # 结尾的 `**缺陷一**会让...` 不能变成一条只有标题的垃圾 finding
    assert all(item["detail"].strip() != "缺陷一" for item in findings)


def test_findings_from_markdown_extracts_business_fields():
    """Markdown 兜底时，agent 写的「一句话/业务影响/受影响入口」要落到对应字段。"""
    md = """## 缺陷一（重要）：`ParseError` 兜底路径不带 `statusText`

`services/parse_service.py:49-58` 把非 `FileParseError` 包成裸 `ParseError`。

**一句话**：用户上传扫描件或 Office 文档失败时，只会看到笼统的“PDF 解析失败”。

**业务影响**：用户不知道该换文件还是重试，客服也无法按失败类型分流；
FastGPT 侧无法自动重试。

**受影响入口**：POST /pdfparse（文档解析）、文档知识库导入流程

**技术影响**：`parse.py:152` 的 `getattr` 取不到 `status_text`。
"""
    findings = ar.findings_from_markdown(md, target="pdf2text")
    assert len(findings) == 1
    item = findings[0]
    assert item["plain_summary"].startswith("用户上传扫描件")
    assert "不知道该换文件还是重试" in item["business_impact"]
    assert "POST /pdfparse" in item["affected_entries"]
    # 业务字段不能挤占技术详情
    assert "parse_service.py:49" in item["detail"]


def test_findings_from_markdown_splits_bold_item_with_inline_body():
    """真实报告会把标题和正文写在同一行：`**1. 标题。** 正文…`，不能整份落成一条。"""
    md = """### Issues worth raising

**1. No test coverage for a string contract (medium).** There is nothing under `tests/` guarding it.

**2. Credential in the pipeline (low/medium).** `install_paddlex.sh:37` hardcodes a token.
"""
    findings = ar.findings_from_markdown(md, target="pdf2text")
    assert len(findings) == 2
    assert findings[0]["severity"] == "medium"
    assert "There is nothing under" in findings[0]["detail"]
    assert findings[1]["severity"] == "low"
    assert findings[1]["code_location"] == "install_paddlex.sh:37"


def test_findings_from_markdown_handles_bracketed_severity_in_conclusion():
    """`## 审查结论` 下用 `### 1. 【高】...` 列问题：按条目自带的严重度拆分，总结小标题丢弃。"""
    md = """## 审查结论：本次合入（`7be6e64`，相对 `ae5c555`）

### 1. 【高】认证失败响应会多出 statusText: null

`middlewares/auth.py:38-45` 用的是 `model_dump()`，与其他错误不一致。

### 2. 【中】注释声称的 6 个值实际只有 5 条路径可达

`parse_service.py:49-58` 对非 `FileParseError` 一律返回裸 `ParseError`。

### 3. 【低】缺少针对 statusText 的测试

`tests/unit/` 下没有覆盖该字段。

### 4. 总结

整体方向正确，建议合入前处理前两条。
"""
    findings = ar.findings_from_markdown(md, target="pdf2text")
    assert len(findings) == 3
    assert [item["severity"] for item in findings] == ["high", "medium", "low"]
    assert findings[0]["code_location"] == "middlewares/auth.py:38"
    assert findings[0]["detail"].startswith("认证失败响应")
    assert findings[1]["code_location"] == "parse_service.py:49"
    # 没有文件锚点、没有【低】标记的「总结」不是问题
    assert all("总结" not in item["detail"] for item in findings)


def test_run_review_extracts_markdown_when_report_missing(monkeypatch, tmp_path):
    """csc 只输出 Markdown 时按分节拆分，不再多跑一遍格式转换。"""
    class FakeTask:
        id, task_no, agent_tool, repo_name = 42, "REVIEW-FB-42", "csc", "pdf2text"

    use_tmp_paths(monkeypatch, tmp_path)
    db = SessionLocal()
    try:
        seed_agent(db, tool="csc")
        calls = []

        def _stream(cmd, cwd, *, log, timeout, cancel=None, extra_env=None,
                    on_line=None, collect=False):
            calls.append(list(cmd))
            md = ("# 代码审查报告\n\n## 高优先级\n\n### 1. 契约漂移\n"
                  "`src/a.ts:9` 仍按旧签名调用，上游改成数组后会类型不匹配。\n")
            line = json.dumps({"type": "result", "result": md})
            return rt.StreamResult(returncode=0, tail="ok",
                                   full_output=line if collect else "")

        monkeypatch.setattr(rt, "stream", _stream)
        monkeypatch.setattr(ar, "cli_path", lambda tool, *a, **k: f"/usr/local/bin/{tool}")
        findings = ar.run_review(db, FakeTask(), cwd=tmp_path, prompt="审查 prompt")
        assert len(calls) == 1, "Markdown 能直接拆时不应再起第二个 agent"
        assert findings[0]["severity"] == "high"
        assert findings[0]["code_location"] == "src/a.ts:9"
        assert findings[0]["target"] == "pdf2text"
        assert ar.report_path("REVIEW-FB-42").exists()
    finally:
        db.close()


def test_run_review_ignores_task_model_field(monkeypatch, tmp_path):
    """任务表里遗留的 agent_model 不再影响 agent：模型由本机 Claude 配置决定。"""
    class FakeTask:
        id, task_no, agent_tool, agent_model = 4, "REVIEW-M1", "claude", "task-router"

    seen = fake_stream(monkeypatch, payload={"findings": []})
    use_tmp_paths(monkeypatch, tmp_path)
    db = SessionLocal()
    try:
        seed_agent(db)
        ar.run_review(db, FakeTask(), cwd=tmp_path, prompt=agent_prompt("REVIEW-M1", tmp_path))
    finally:
        db.close()
    # 只允许内存护栏注入的 NODE_OPTIONS；模型凭证类环境变量一律不注入，直接继承本机登录态
    assert set(seen["envs"][0]) == {"NODE_OPTIONS"}
    assert seen["envs"][0]["NODE_OPTIONS"].endswith(
        f"--max-old-space-size={settings.review_agent_heap_mb}")


def test_agent_concurrency_gate_caps_parallel_processes(monkeypatch):
    """并发上限真的会排队：图谱索引同机在跑，放任并发等于让两边一起被拖死。"""
    monkeypatch.setattr(settings, "review_agent_concurrency", 1)
    live, peak = [], []

    def worker():
        with ar._gate():
            live.append(1)
            peak.append(len(live))
            time.sleep(0.2)
            live.pop()

    threads = [threading.Thread(target=worker) for _ in range(3)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert max(peak) == 1


# ---------------------------------------------------------------- runner 端到端

def test_run_review_task_end_to_end_with_fake_agent(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    seen = fake_stream(monkeypatch, payload=findings_payload(2))
    cfg = make_config(db, name="ab 检视")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now")
    cr.run_review_task(task.id)

    row = reload_task(task.id)
    assert row.status == "success" and row.progress == 100
    assert row.commit_hash == "head-agent-builder"
    assert row.ai_issue_count == 2 and row.deterministic_issue_count == 0
    assert row.issue_count == 2 and row.scanned_files == 2
    # 父任务只有全部单元成功且窗口覆盖 100% 才 success
    assert row.coverage_files == row.coverage_total == 2
    assert row.stage == "已完成"

    s = SessionLocal()
    try:
        children = (s.query(m.I18nScanTask)
                    .filter(m.I18nScanTask.parent_task_id == task.id)
                    .order_by(m.I18nScanTask.commit_index.asc()).all())
        assert len(children) == 1 and children[0].status == "success"
        assert children[0].coverage_files == children[0].coverage_total == 2
        issues = (s.query(m.I18nScanIssue)
                  .filter(m.I18nScanIssue.task_id == children[0].id)
                  .order_by(m.I18nScanIssue.seq_no.asc()).all())
        assert [i.seq_no for i in issues] == [1, 2]
        assert issues[0].confidence == "已证" and issues[0].surface_kind == "ui"
        assert issues[0].issue_type == "上游停发符号仍被引用"   # agent 自由填写，后端不折算
        assert issues[0].plain_summary.startswith("编辑工作流的用户")
        assert "工作流编辑功能不可用" in issues[0].business_impact
        assert "POST /api/workflow/connect" in issues[0].affected_entries
    finally:
        s.close()
    assert seen["writes"] == 1
    assert seen["cwds"][0].name == "agent-builder"
    assert seen["live"] == 0
    cfg_row = SessionLocal().get(m.ScanConfig, cfg.id)
    assert cfg_row.last_run_status == "success" and cfg_row.last_error == ""


def test_run_review_task_prompt_and_flags_come_from_task_snapshot(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder", "fastgpt-chart")
    captured = []
    monkeypatch.setattr(ar, "run_review_full",
                        lambda dbrun, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw:
                        captured.append((Path(cwd), prompt, task.agent_model, task.agent_tool))
                        or full_result(prompt))
    wide = make_config(db, name="宽窗口", repo="agent-builder", include_submodule=1)
    narrow = make_config(db, name="不含sub", repo="fastgpt-chart", branch="develop",
                         include_submodule=0, agent_model="other-router", agent_tool="csc")
    for cfg in (wide, narrow):
        cr.run_review_task(cr.create_review_task(db, config_id=cfg.id, trigger="cron").id)
    assert captured[0][0].name == "agent-builder" and "**包含**" in captured[0][1]
    assert captured[1][0].name == "fastgpt-chart" and "**不含**" in captured[1][1]
    assert "fastgpt-chart · develop" in captured[1][1].replace("\n", " ") or "develop" in captured[1][1]
    assert captured[1][2] == "other-router"
    assert captured[1][3] == "csc", "工具跟随任务快照，而不是执行时的平台默认值"
    # 单提交单元必须把前端/后端两侧都写进审查范围
    assert "前端 1 个、后端 1 个" in captured[0][1]
    assert "两侧都要给结论" in captured[0][1]


def test_run_review_task_injects_graph_context(monkeypatch, db, tmp_path):
    """图谱上下文要进入真正交给 agent 的 prompt；不可用时也不能阻断扫描。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    captured = []
    monkeypatch.setattr(cr.review_graph, "build_context", lambda **kw: {
        "available": True, "reason": "", "text": "【业务上下文】对外接口：POST /pdfparse（文档解析）",
        "routes": ["POST /pdfparse"], "flows": [], "risk": "high", "docs": [],
    })
    monkeypatch.setattr(ar, "run_review_full",
                        lambda dbrun, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw:
                        captured.append(prompt) or full_result(prompt))
    cfg = make_config(db, name="带业务上下文", repo="agent-builder")
    cr.run_review_task(cr.create_review_task(db, config_id=cfg.id, trigger="run_now").id)
    assert "POST /pdfparse" in captured[0]
    assert "business_impact" in captured[0]

    captured.clear()
    monkeypatch.setattr(cr.review_graph, "build_context",
                        lambda **kw: {"available": False, "reason": "图谱索引落后",
                                      "text": "", "routes": [], "flows": [], "risk": "", "docs": []})
    cfg2 = make_config(db, name="无图谱", repo="agent-builder", branch="release")
    task = cr.create_review_task(db, config_id=cfg2.id, trigger="run_now")
    cr.run_review_task(task.id)
    assert "没有拿到代码图谱上下文" in captured[0]
    assert reload_task(task.id).status == "success"


def test_run_review_task_bad_json_marks_failed(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    fake_stream(monkeypatch, raw_text='{"findings": [ {"detail": "坏掉的')
    cfg = make_config(db, name="坏报告")
    task = cr.create_review_task(db, config_id=cfg.id)
    cr.run_review_task(task.id)
    row = reload_task(task.id)
    assert row.status == "failed" and "合法 JSON" in row.error_message
    assert row.finished_at
    # 覆盖度也不会因为单元失败而虚报
    assert row.coverage_files == 0 and row.coverage_total == 2


def test_run_review_task_nonzero_exit_keeps_cli_output(monkeypatch, db, tmp_path):
    """未登录/网关拒绝这类 CLI 原文必须进 error_message：静默空报告分不清"没配置"与"没问题"。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    fake_stream(monkeypatch, returncode=1, tail="Loading…\nNot logged in · Please run /login")
    cfg = make_config(db, name="未登录")
    task = cr.create_review_task(db, config_id=cfg.id)
    cr.run_review_task(task.id)
    row = reload_task(task.id)
    assert row.status == "failed"
    assert "Not logged in" in row.error_message and "退出码 1" in row.error_message


def test_run_review_task_unconfigured_agent_fails_clearly(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    fake_stream(monkeypatch, payload={"findings": []})
    # fake_stream 顺手把 cli_path 换成了假的；这里还原成"真的找不到 CLI"
    monkeypatch.setattr(ar, "cli_path", lambda tool, *a, **k: "")
    cfg = make_config(db, name="缺 CLI")
    task = cr.create_review_task(db, config_id=cfg.id)
    cr.run_review_task(task.id)
    row = reload_task(task.id)
    assert row.status == "failed" and "未安装" in row.error_message
    # 护栏异常也得落在任务日志里：详情抽屉的"运行日志"不能因为还没起子进程就一片空白
    logged = rt.read_log(str(ar.task_log_path(str(row.task_no))))["lines"]
    assert any(i["level"] == "ERROR" and "未安装" in i["message"] for i in logged), logged


def test_run_review_task_timeout_reports_failed(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    fake_stream(monkeypatch, returncode=-9, tail="", aborted="timeout")
    cfg = make_config(db, name="超时")
    task = cr.create_review_task(db, config_id=cfg.id)
    cr.run_review_task(task.id)
    row = reload_task(task.id)
    assert row.status == "failed" and "未结束" in row.error_message
    logged = rt.read_log(str(ar.task_log_path(str(row.task_no))))["lines"]
    assert any(i["level"] == "ERROR" and "未结束" in i["message"] for i in logged), logged


def test_run_review_task_cancel_writes_cancelled_not_failed(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder")

    def _cancelled(db_run, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw):
        raise InterruptedError("任务被取消")

    monkeypatch.setattr(ar, "run_review_full", _cancelled)
    cfg = make_config(db, name="取消")
    task = cr.create_review_task(db, config_id=cfg.id)
    rt.register(task.id)
    rt.cancel(task.id)
    cr.run_review_task(task.id)
    row = reload_task(task.id)
    assert row.status == "cancelled" and row.error_message == ""
    rt.release(task.id)


def test_run_review_task_skips_already_terminal_rows(monkeypatch, db, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    done = make_task(db, status="success", task_no="REVIEW-DONE")
    cr.run_review_task(done.id)
    assert reload_task(done.id).status == "success"


def test_write_back_config_covers_cron_and_run_now_only(db):
    """终态回填是"最近一次自动执行结果"的唯一来源：cron 与按配置立即执行都回填，纯手动不回填。"""
    cfg = make_config(db, name="回填", enabled=0)
    auto = make_task(db, status="failed", trigger="cron", config_id=cfg.id,
                     error_message="agent 超时", task_no="REVIEW-W1")
    cr._write_back_config(auto.id)
    db.expire_all()
    db.refresh(cfg)
    assert (cfg.last_run_status, cfg.last_error, cfg.last_task_id) == ("failed", "agent 超时", auto.id)

    now = make_task(db, status="success", trigger="run_now", config_id=cfg.id, task_no="REVIEW-W3")
    cr._write_back_config(now.id)
    db.expire_all()
    db.refresh(cfg)
    assert (cfg.last_run_status, cfg.last_error, cfg.last_task_id) == ("success", "", now.id)

    manual = make_task(db, status="success", trigger="manual", config_id=cfg.id, task_no="REVIEW-W2")
    cr._write_back_config(manual.id)
    db.expire_all()
    db.refresh(cfg)
    assert cfg.last_task_id == now.id, "纯手动触发改写了配置的执行历史"

    orphan = make_task(db, status="success", trigger="cron", task_no="REVIEW-W4")
    cr._write_back_config(orphan.id)          # 无 config_id：只当没回填，不抛


# ---------------------------------------------------------------- 调度器（多任务）

class _RecordingScheduler:
    def __init__(self):
        self.jobs = {}

    def add_job(self, *, job_id, config_id, cron_hour, cron_minute, schedule_mode, interval_minutes):
        self.jobs[job_id] = config_id
        return True

    def remove_job(self, job_id):
        self.jobs.pop(job_id, None)
        return True


def test_multi_job_rebuild_on_restart(monkeypatch, db):
    """重启后按库重建多个 job：一条配置一个 job，停用的不挂。"""
    rec = _RecordingScheduler()
    monkeypatch.setattr("tools.review_scheduler.get_review_scheduler", lambda: rec)
    a = make_config(db, name="任务A", repo="agent-builder", enabled=1)
    b = make_config(db, name="任务B", repo="fastgpt-chart", branch="develop", enabled=1)
    c = make_config(db, name="任务C", repo="pdf2text", enabled=0)
    make_snapshot(Path(settings.kb_serve_dir), "agent-builder", "fastgpt-chart", "pdf2text")
    assert init_review_scheduler_from_db(db) == 2
    assert set(rec.jobs) == {job_id_of(a.id), job_id_of(b.id)}
    # 再"重启"一次：job 不累积、配置不被重复插入
    assert init_review_scheduler_from_db(db) == 2
    assert len(rec.jobs) == 2
    assert db.query(m.ScanConfig).filter(m.ScanConfig.pipeline_code == REVIEW).count() == 3
    assert c.enabled == 0


def test_sync_job_tolerates_scheduler_without_start(monkeypatch, db):
    cfg = make_config(db, name="挂不上", enabled=1)
    monkeypatch.setattr("tools.review_scheduler.get_review_scheduler", lambda: _BrokenScheduler())
    assert sync_job(cfg) is False       # 挂不上 job 只记日志，不能让配置写入 500


class _BrokenScheduler:
    def add_job(self, **kwargs):
        return False

    def remove_job(self, job_id):
        return True


def test_ensure_default_config_only_bootstraps_when_empty(db):
    first = ensure_default_config(db)
    assert first.repo_name == "agent-builder" and first.enabled == 0
    make_config(db, name="用户建的任务", repo="pdf2text")
    assert ensure_default_config(db).id == first.id   # 已有任务就不再插第二条默认


def test_cron_execute_skips_and_leaves_status_without_task(monkeypatch, db, tmp_path):
    """cron 跳过记 skipped，不落 failed——"没东西可扫"不是故障。"""
    use_tmp_paths(monkeypatch, tmp_path)
    cfg = make_config(db, name="cron 跳过", enabled=1)
    scheduler = CodeReviewScheduler()
    monkeypatch.setattr("tools.review_scheduler.get_review_scheduler", lambda: scheduler)
    scheduler._execute(cfg.id)
    db.expire_all()
    db.refresh(cfg)
    assert cfg.last_run_status == "skipped" and "快照不可用" in cfg.last_error
    assert db.query(m.I18nScanTask).filter(m.I18nScanTask.pipeline_code == REVIEW).count() == 0


# ---------------------------------------------------------------- 接口：任务族

def test_configs_list_bootstraps_and_joins_schedule_graph(monkeypatch, db, client, root_headers, tmp_path):
    serve, _ = use_tmp_paths(monkeypatch, tmp_path)
    make_snapshot(serve, "agent-builder")
    make_kb_repo(db, "agent-builder", last_run_time="2026-10-27T03:00:00")
    clear_configs(db)
    # 库空时 GET 会补一条默认任务（首次部署不至于面对空表格），且默认不抢定时
    rows0 = client.get("/api/review-scan/configs", headers=root_headers).json()
    assert [row["name"] for row in rows0] == ["agent-builder 代码 review"]
    assert rows0[0]["enabled"] == 0 and rows0[0]["next_run_time"] is None

    cfg = make_config(db, name="join 检查", enabled=0, include_submodule=0)
    task = make_task(db, status="success", config_id=cfg.id, commit="h1",
                     base_commit="b1", issue_count=3, task_no="REVIEW-J1")
    resp = client.get("/api/review-scan/configs", headers=root_headers)
    assert resp.status_code == 200, resp.text
    rows = {row["name"]: row for row in resp.json()}
    assert set(rows) == {"agent-builder 代码 review", "join 检查"}
    row = rows["join 检查"]
    assert row["repo_name"] == "agent-builder" and row["include_submodule"] is False
    assert row["schedule_desc"] == "每天 02:00"
    assert row["next_run_time"] is None          # 未启用定时 → 没有下次执行
    assert row["graph_updated_at"] == "2026-10-27T03:00:00"
    assert row["snapshot_status"] == "ready"
    assert row["last_task"]["issue_count"] == 3
    assert row["last_task"]["base_commit"] == "b1" and row["last_task"]["head_commit"] == "h1"
    assert row["last_scan_time"] == task.created_at

    toggled = client.post(f"/api/review-scan/configs/{cfg.id}/toggle", params={"enabled": 1},
                          headers=root_headers).json()
    assert toggled["next_run_time"], "启用后必须给得出下次执行时间"
    assert rows["agent-builder 代码 review"]["graph_updated_at"] == "2026-10-27T03:00:00"


def test_batch_create_multi_repo_tasks_with_skips_and_failures(monkeypatch, db, client, root_headers, tmp_path):
    serve, _ = use_tmp_paths(monkeypatch, tmp_path)
    make_snapshot(serve, "agent-builder", "fastgpt-chart")
    clear_configs(db)
    make_kb_repo(db, "agent-builder")
    make_kb_repo(db, "fastgpt-chart", branch="develop")
    fake_git(monkeypatch)
    seed_agent(db)
    started = []
    monkeypatch.setattr(cr, "start_review_task", lambda task_id: started.append(task_id))

    def item(name, repo, branch="main", **kw):
        return {"name": name, "repo_name": repo, "scan_branch": branch,
                 "enabled": True, "schedule_mode": "daily", "cron_hour": 3, "cron_minute": 30,
                 "interval_minutes": 0, "include_submodule": True,
                 "agent_tool": "claude", "agent_model": "glm-5.2-router", **kw}

    body = {"run_now": True, "items": [
        item("多选一", "agent-builder"),
        item("多选二", "fastgpt-chart", "develop"),
        item("多选一", "pdf2text"),                                  # 重名 → skipped
        item("同仓同分支", "agent-builder"),                          # 与"多选一"同仓同分支 → skipped
        item("非法分支", "pdf2text", "bad branch"),                   # 422 → failed
        item("未知仓", "not-a-repo"),                                 # 不在目录 → failed
    ]}
    resp = client.post("/api/review-scan/configs/batch", headers=root_headers, json=body)
    assert resp.status_code == 200, resp.text
    out = resp.json()
    assert [row["name"] for row in out["created"]] == ["多选一", "多选二"]
    assert len(out["skipped"]) == 2 and {"任务名已存在", "「agent-builder · main」已有任务「多选一」"} == {
        s["reason"] for s in out["skipped"]}
    assert len(out["failed"]) == 2
    created = out["created"]
    assert created[1]["scan_branch"] == "develop" and created[1]["repo_name"] == "fastgpt-chart"
    assert created[0]["last_task"]["status"] == "queued"
    assert created[0]["next_run_time"] and created[0]["schedule_desc"] == "每天 03:30"
    assert len(started) == 2

    rows = db.query(m.ScanConfig).filter(m.ScanConfig.pipeline_code == REVIEW).all()
    assert {r.name for r in rows} >= {"多选一", "多选二"}


def test_batch_run_now_skip_does_not_lose_the_task(monkeypatch, db, client, root_headers, tmp_path):
    serve, _ = use_tmp_paths(monkeypatch, tmp_path)
    make_snapshot(serve, "agent-builder")
    clear_configs(db)
    make_kb_repo(db, "agent-builder", snapshot_status="")     # 图谱从未发布 → 起跑必跳
    fake_git(monkeypatch)
    seed_agent(db)
    body = {"run_now": True, "items": [{"name": "快照未发布", "repo_name": "agent-builder",
                                       "scan_branch": "main", "include_submodule": True}]}
    out = client.post("/api/review-scan/configs/batch", headers=root_headers, json=body).json()
    assert len(out["created"]) == 1 and out["failed"] == [] and out["skipped"] == []
    assert len(out["run_skipped"]) == 1 and "未就绪" in out["run_skipped"][0]["reason"]
    assert db.query(m.I18nScanTask).filter(m.I18nScanTask.pipeline_code == REVIEW).count() == 0


def test_update_toggle_and_delete_config(client, db, root_headers, monkeypatch, tmp_path):
    serve, _ = use_tmp_paths(monkeypatch, tmp_path)
    cfg = make_config(db, name="改一改", enabled=0)
    resp = client.put(f"/api/review-scan/configs/{cfg.id}", headers=root_headers, json={
        "schedule_mode": "interval", "interval_minutes": 720, "enabled": 1,
        "include_submodule": False, "scan_branch": "develop", "agent_model": "other",
    })
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["schedule_desc"] == "每 720 分钟" and body["interval_minutes"] == 720
    assert body["include_submodule"] is False and body["scan_branch"] == "develop"
    assert body["agent_model"] == "other"
    db.expire_all()
    db.refresh(cfg)
    assert cfg.enabled == 1 and cfg.diff_upstream_submodule == 0
    jobs = client.get("/api/review-scan/jobs", headers=root_headers).json()
    assert job_id_of(cfg.id) in [job["id"] for job in jobs]

    assert client.post(f"/api/review-scan/configs/{cfg.id}/toggle", params={"enabled": 0},
                       headers=root_headers).status_code == 200
    db.expire_all()
    db.refresh(cfg)
    assert cfg.enabled == 0
    jobs = client.get("/api/review-scan/jobs", headers=root_headers).json()
    assert job_id_of(cfg.id) not in [job["id"] for job in jobs]

    # 同仓同分支冲突：改名/换仓都要挡
    other = make_config(db, name="占位", repo="pdf2text", branch="main")
    resp = client.put(f"/api/review-scan/configs/{cfg.id}", headers=root_headers,
                      json={"repo_name": "pdf2text", "scan_branch": "main"})
    assert resp.status_code == 409 and "已有任务" in resp.json()["detail"]
    resp = client.put(f"/api/review-scan/configs/{cfg.id}", headers=root_headers,
                      json={"name": "占位"})
    assert resp.status_code == 409
    assert client.put(f"/api/review-scan/configs/{cfg.id}", headers=root_headers,
                      json={"repo_name": "not-a-repo"}).status_code == 422

    running = make_task(db, status="agent_reviewing", config_id=other.id, task_no="REVIEW-RUN")
    resp = client.delete(f"/api/review-scan/configs/{other.id}", headers=root_headers)
    assert resp.status_code == 409 and "正在执行" in resp.json()["detail"]

    done = make_task(db, status="success", config_id=other.id, task_no="REVIEW-HIST")
    rt.release(running.id)
    running.status = "failed"
    db.commit()
    done_id = int(done.id)
    assert client.delete(f"/api/review-scan/configs/{other.id}", headers=root_headers).status_code == 200
    # 批量删除不会清 identity map，先整体脱离会话再查库（脱离后不可再访问实例属性）
    db.expunge_all()
    db.expire_all()
    assert db.get(m.ScanConfig, other.id) is None
    # 历史记录连同提交单元/问题一起删除：last_scanned_head 取最近一次成功任务，
    # 记录不删的话重建同名配置会从旧 head 续扫，而不是等价于第一个新任务。
    assert db.get(m.I18nScanTask, done_id) is None, "删配置必须清掉历史任务（即续扫标记）"
    from tools.code_review_runner import last_scanned_head
    assert last_scanned_head(db, "pdf2text", "main") == ""


def test_run_now_and_cron_share_the_same_task_entry(monkeypatch, db, client, root_headers, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    clear_configs(db)
    db.query(m.I18nScanTask).delete(synchronize_session=False)
    db.commit()
    fake_stream(monkeypatch, payload={"findings": []})
    started = []
    def _finish(task_id):
        """起线程这一步只记账并把任务落到终态：等价于后台线程已跑完，互斥位释放。"""
        started.append(task_id)
        row = db.get(m.I18nScanTask, task_id)
        row.status = row.stage = "success"
        db.commit()

    monkeypatch.setattr(cr, "start_review_task", _finish)
    monkeypatch.setattr(cr, "run_review_task", lambda task_id: None)
    cfg = make_config(db, name="同源检查", include_submodule=1)

    resp = client.post(f"/api/review-scan/configs/{cfg.id}/run-now", headers=root_headers)
    assert resp.status_code == 200, resp.text
    manual = resp.json()
    assert manual["trigger"] == "run_now" and manual["config_id"] == cfg.id
    assert manual["repo_name"] == "agent-builder"
    assert started == [manual["id"]]

    CodeReviewScheduler()._execute(cfg.id)
    db.expire_all()
    rows = db.query(m.I18nScanTask).filter(m.I18nScanTask.pipeline_code == REVIEW).all()
    assert {t.trigger for t in rows} == {"run_now", "cron"}
    by_trigger = {t.trigger: t for t in rows}
    for key in ("repo_name", "scan_branch", "base_commit", "diff_upstream", "agent_tool", "agent_model"):
        assert getattr(by_trigger["run_now"], key) == getattr(by_trigger["cron"], key), key
    for t in rows:
        rt.release(t.id)


def test_run_now_skip_returns_409_and_marks_config(monkeypatch, db, client, root_headers, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder", snapshot_status="stale")
    clear_configs(db)
    cfg = make_config(db, name="会跳过")
    cfg.last_run_status = "running"
    db.commit()
    resp = client.post(f"/api/review-scan/configs/{cfg.id}/run-now", headers=root_headers)
    assert resp.status_code == 409 and "未就绪" in resp.json()["detail"]
    db.expire_all()
    db.refresh(cfg)
    assert cfg.last_run_status == "skipped" and "未就绪" in cfg.last_error
    assert client.get("/api/review-scan/tasks", headers=root_headers).json() == []


def test_run_now_same_window_skips_then_force_reruns(monkeypatch, db, client, root_headers, tmp_path):
    """没新提交时立即执行给 409（说明哪次任务扫过）；force=true 才真建任务重扫。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    clear_configs(db)
    started = []
    monkeypatch.setattr(cr, "start_review_task", lambda task_id: started.append(task_id))
    cfg = make_config(db, name="窗口幂等", window_mode="recent_n", window_recent=7)
    make_task(db, status="success", config_id=cfg.id, window_mode="recent_n",
              base_commit="base-agent-builder-7", commit_hash="head-agent-builder",
              task_no="REVIEW-DONE")

    resp = client.post(f"/api/review-scan/configs/{cfg.id}/run-now", headers=root_headers)
    assert resp.status_code == 409 and "已由任务" in resp.json()["detail"]
    assert started == []

    forced = client.post(f"/api/review-scan/configs/{cfg.id}/run-now",
                         params={"force": True}, headers=root_headers)
    assert forced.status_code == 200, forced.text
    assert started == [forced.json()["id"]]


def test_repos_lists_kb_first_then_catalog(client, db, root_headers, monkeypatch, tmp_path):
    serve, _ = use_tmp_paths(monkeypatch, tmp_path)
    make_snapshot(serve, "fastgpt-chart")
    make_kb_repo(db, "agent-builder", branch="release", last_run_time="2026-10-27T03:00:00",
                 snapshot_status="ready")
    out = client.get("/api/review-scan/repos", headers=root_headers).json()
    by_name = {item["name"]: item for item in out}
    assert by_name["agent-builder"]["in_kb"] is True
    assert by_name["agent-builder"]["branch"] == "release"
    assert by_name["agent-builder"]["has_graph"] is True
    assert by_name["agent-builder"]["graph_updated_at"] == "2026-10-27T03:00:00"
    # 目录里的仓排在后面，且带着默认分支供建任务直接填
    tail = [item["name"] for item in out]
    assert tail.index("agent-builder") < tail.index("pdf2text")
    assert by_name["pdf2text"]["in_kb"] is False and by_name["pdf2text"]["has_graph"] is False
    assert by_name["pdf2text"]["default_branch"] == "develop-1.5.0"


# ---------------------------------------------------------------- 接口：agent 配置与预检

def test_agent_config_persists_and_normalizes_executable(client, db, root_headers, monkeypatch):
    monkeypatch.setattr(ar, "cli_path", lambda tool, *a, **k: "")
    body = client.get("/api/review-scan/agent", headers=root_headers).json()
    assert body["tool"] == "claude" and body["executable"] == ""
    assert body["platform"] == sys.platform and body["detected_path"] == ""
    assert body["concurrency"] == settings.review_agent_concurrency

    resp = client.put("/api/review-scan/agent", headers=root_headers, json={
        "executable": '  "C:\\npm\\claude.cmd"  ', "timeout_seconds": 900,
    })
    assert resp.status_code == 200, resp.text
    out = resp.json()
    assert out["executable"] == "C:\\npm\\claude.cmd" and out["timeout_seconds"] == 900

    # 不传 = 保持原值；显式空串 = 清除（回到按命令名探测）
    client.put("/api/review-scan/agent", headers=root_headers, json={"timeout_seconds": 1200})
    client.put("/api/review-scan/agent", headers=root_headers, json={"executable": ""})
    db.expire_all()
    row = db.query(m.ReviewAgentSetting).one()
    assert row.executable == "" and row.timeout_seconds == 1200

    assert client.put("/api/review-scan/agent", headers=root_headers,
                      json={"executable": "a\nb"}).status_code == 422
    assert client.put("/api/review-scan/agent", headers=root_headers,
                      json={"tool": "gemini"}).status_code == 422


def test_agent_check_endpoint_passes_cli_verbatim(monkeypatch, db, client, root_headers, tmp_path):
    use_tmp_paths(monkeypatch, tmp_path)
    monkeypatch.setattr(ar, "cli_path", lambda tool, *a, **k: "/usr/local/bin/claude")
    monkeypatch.setattr(rt, "stream", lambda *a, **k: rt.StreamResult(
        returncode=1, tail="Error: 网关要求安装 read-audit 安全插件"))
    out = client.post("/api/review-scan/agent/check", headers=root_headers).json()
    assert out["reachable"] is False and "read-audit" in out["detail"]
    assert out["installed"] is True and out["configured"] is True


def test_agent_api_exposes_platform_detected_path_and_detect_endpoint(
        client, db, root_headers, monkeypatch, tmp_path):
    """跨平台绑定：界面要能拿到后端平台与现取路径；一键探测只读，返回可执行候选。"""
    shim = tmp_path / "claude.cmd"
    shim.write_text("", encoding="utf-8")
    monkeypatch.setattr(ar, "cli_path", lambda tool, *a, **k: str(shim))
    out = client.get("/api/review-scan/agent", headers=root_headers).json()
    assert out["platform"] and out["detected_path"] == str(shim)
    assert out["executable"] == ""

    resp = client.put("/api/review-scan/agent", headers=root_headers,
                      json={"executable": f'  "{shim}"  '})
    assert resp.status_code == 200, resp.text
    assert resp.json()["executable"] == str(shim)

    monkeypatch.setattr(ar, "_probe_version", lambda path: ("2.1.316 (Claude Code)", ""))
    monkeypatch.setattr(ar, "login_probe", lambda tool, binary, cfg=None: {"ok": True, "detail": ""})
    found = client.get("/api/review-scan/agent/detect", headers=root_headers,
                       params={"tool": "claude"}).json()
    assert found["tool"] == "claude" and found["platform"] == sys.platform
    assert [(c["path"], c["source"], c["ok"]) for c in found["candidates"]] == [
        (str(shim), "已配置", True)]
    assert found["recommended"] == str(shim)
    assert found["login"]["ok"] is True

    assert client.get("/api/review-scan/agent/detect", headers=root_headers,
                      params={"tool": "gemini"}).status_code == 422


# ---------------------------------------------------------------- 接口：任务/日志/问题/导出

def test_task_detail_and_log_incremental_read(monkeypatch, db, client, root_headers, tmp_path):
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    events = ['{"type":"system","subtype":"init"}', '{"type":"assistant","message":{}}']
    fake_stream(monkeypatch, payload=findings_payload(1), raw_lines=events)
    cfg = make_config(db, name="日志")
    task = cr.create_review_task(db, config_id=cfg.id)
    cr.run_review_task(task.id)

    detail = client.get(f"/api/review-scan/tasks/{task.id}", headers=root_headers).json()
    assert detail["repo_name"] == "agent-builder"
    assert detail["graph_updated_at"] == "2026-10-28T03:00:00"

    # 父任务日志只记窗口级进度（窗口拆分 + 每个单元的起止），agent 过程日志在子任务里
    first = client.get(f"/api/review-scan/tasks/{task.id}/log", headers=root_headers).json()
    assert len(first["lines"]) == 3 and first["offset"] == len(first["lines"])
    assert first["lines"][0]["message"].startswith("窗口")
    assert "[提交 1/1]" in first["lines"][1]["message"]
    assert "[提交 1/1] success" in first["lines"][2]["message"]
    s = SessionLocal()
    try:
        child_id = s.query(m.I18nScanTask).filter(
            m.I18nScanTask.parent_task_id == task.id).one().id
    finally:
        s.close()
    child_log = client.get(f"/api/review-scan/tasks/{child_id}/log", headers=root_headers).json()
    assert any(line["message"].startswith("{") for line in child_log["lines"])
    second = client.get(f"/api/review-scan/tasks/{task.id}/log", params={"offset": first["offset"]},
                        headers=root_headers).json()
    assert second["lines"] == [] and second["offset"] == first["offset"]
    assert client.get("/api/review-scan/tasks/999999/log", headers=root_headers).status_code == 404


def test_task_list_isolates_pipeline(client, db, root_headers):
    make_task(db, status="success", task_no="REVIEW-A")
    make_task(db, status="success", pipeline="agent-builder-i18n", task_no="I18N-A")
    body = client.get("/api/review-scan/tasks", headers=root_headers).json()
    assert [item["task_no"] for item in body] == ["REVIEW-A"]
    body = client.get("/api/i18n-scan/tasks", headers=root_headers).json()
    assert [item["task_no"] for item in body] == ["I18N-A"]


def test_active_task_cannot_be_deleted_but_terminal_can(client, db, root_headers):
    running = make_task(db, status="agent_reviewing", task_no="REVIEW-RUN")
    done = make_task(db, status="success", task_no="REVIEW-DONE")
    resp = client.delete(f"/api/review-scan/tasks/{running.id}", headers=root_headers)
    assert resp.status_code == 409 and "先取消" in resp.json()["detail"]
    assert client.delete(f"/api/review-scan/tasks/{done.id}", headers=root_headers).status_code == 200
    assert db.query(m.I18nScanTask).filter(m.I18nScanTask.id == done.id).first() is None


def test_delete_task_clears_config_reference(client, db, root_headers):
    """删掉"最近一次执行"指向的任务时，配置上的引用归零，不给界面留悬空 task_id。"""
    cfg = make_config(db, name="引用")
    keep = make_task(db, status="success", task_no="REVIEW-KEEP")
    gone = make_task(db, status="success", config_id=cfg.id, task_no="REVIEW-GONE")
    cfg.last_task_id = gone.id
    db.commit()
    assert client.delete(f"/api/review-scan/tasks/{gone.id}", headers=root_headers).status_code == 200
    db.expire_all()
    db.refresh(cfg)
    assert cfg.last_task_id is None
    # 历史任务即使没了配置也仍然可查（报告不随配置消失）
    assert client.get(f"/api/review-scan/tasks/{keep.id}", headers=root_headers).status_code == 200


def test_cancel_of_untracked_row_writes_terminal_state(client, db, root_headers):
    ghost = make_task(db, status="parsing", task_no="REVIEW-GHOST")
    assert client.post(f"/api/review-scan/tasks/{ghost.id}/cancel", headers=root_headers).status_code == 200
    db.refresh(ghost)
    assert ghost.status == "cancelled"
    resp = client.post(f"/api/review-scan/tasks/{ghost.id}/cancel", headers=root_headers)
    assert resp.status_code == 409


def test_resume_endpoint_only_accepts_failed_parent(monkeypatch, db, client, root_headers):
    """续跑入口只放行「失败且不是提交单元」的父任务；同仓正在跑时先让用户等或取消。"""
    clear_configs(db)
    cfg = make_config(db, name="续跑接口")
    started = []
    monkeypatch.setattr(cr, "start_review_task",
                        lambda task_id, resume=False: started.append((task_id, resume)))

    done = make_task(db, status="success", task_no="REVIEW-R-DONE", config_id=cfg.id)
    resp = client.post(f"/api/review-scan/tasks/{done.id}/resume", headers=root_headers)
    assert resp.status_code == 409 and "只有失败的任务" in resp.json()["detail"]

    parent = make_task(db, status="failed", task_no="REVIEW-R-PARENT", config_id=cfg.id,
                       error_message="agent 超时")
    child = make_task(db, status="failed", pipeline=cr.UNIT_PIPELINE_CODE,
                      task_no="REVIEW-R-PARENT-C001", parent_task_id=parent.id,
                      commit_index=1, commit_total=1)
    resp = client.post(f"/api/review-scan/tasks/{child.id}/resume", headers=root_headers)
    assert resp.status_code == 409 and "父任务" in resp.json()["detail"]

    # 单元全成功还失败 = 窗口级覆盖缺口，续跑没有可重跑的单元，应直接拒绝
    gap = make_task(db, status="failed", task_no="REVIEW-R-GAP", config_id=cfg.id,
                    error_message="窗口内 1 个文件未被覆盖")
    make_task(db, status="success", pipeline=cr.UNIT_PIPELINE_CODE,
              task_no="REVIEW-R-GAP-C001", parent_task_id=gap.id,
              commit_index=1, commit_total=1)
    resp = client.post(f"/api/review-scan/tasks/{gap.id}/resume", headers=root_headers)
    assert resp.status_code == 409 and "覆盖缺口" in resp.json()["detail"]
    db.refresh(gap)
    assert gap.status == "failed"

    busy = make_task(db, status="preparing", task_no="REVIEW-R-BUSY")
    resp = client.post(f"/api/review-scan/tasks/{parent.id}/resume", headers=root_headers)
    assert resp.status_code == 409 and "正在执行" in resp.json()["detail"]
    assert started == []
    db.refresh(busy)
    busy.status = "success"
    db.commit()

    resp = client.post(f"/api/review-scan/tasks/{parent.id}/resume", headers=root_headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "queued" and body["stage"] == "等待续跑"
    assert body["error_message"] == "" and body["progress"] == 0
    assert started == [(parent.id, True)], "续跑必须带 resume=True，否则会重排已成功的单元"
    db.expire_all()
    db.refresh(cfg)
    assert cfg.last_run_status == "running" and cfg.last_task_id == parent.id and cfg.last_error == ""


def seed_issues(db, task, issues):
    for item in issues:
        db.add(m.I18nScanIssue(task_id=task.id, created_at="2026-10-28T02:05:00", **item))
    db.commit()


def test_issue_filters_and_facets_use_agent_values(client, db, root_headers):
    """issue_type 由 agent 自由填写：筛什么就是什么，后端不再做 code↔label 折算。"""
    task = make_task(db, status="success", task_no="REVIEW-F")
    seed_issues(db, task, [
        dict(seq_no=1, target="agent-builder", severity="high", issue_type="契约漂移",
             surface_kind="ui", confidence="已证", code_location="projects/ui/src/a.tsx:3",
             page_path="/dashboard/app/detail"),
        dict(seq_no=2, target="FastGPT-engine", severity="medium", issue_type="依赖方向违规",
             surface_kind="backend", confidence="待证", code_location="projects/backend/src/b.ts:10",
             page_path="", detail="backend 层不得 import ui 层"),
    ])
    body = client.get(f"/api/review-scan/tasks/{task.id}/issues", params={"surface_kind": "backend"},
                      headers=root_headers).json()
    assert body["total"] == 1 and body["items"][0]["seq_no"] == 2

    by_type = client.get(f"/api/review-scan/tasks/{task.id}/issues",
                         params={"issue_type": "契约漂移,依赖方向违规"}, headers=root_headers).json()
    assert by_type["total"] == 2
    stale = client.get(f"/api/review-scan/tasks/{task.id}/issues",
                       params={"issue_type": "upstream-symbol-gone"}, headers=root_headers).json()
    assert stale["total"] == 0, "旧的机械判据 code 不该再被当成别名接受"
    by_conf = client.get(f"/api/review-scan/tasks/{task.id}/issues", params={"confidence": "待证"},
                         headers=root_headers).json()
    assert by_conf["total"] == 1

    facets = client.get(f"/api/review-scan/tasks/{task.id}/facets", headers=root_headers).json()
    assert {item["value"] for item in facets["issue_types"]} == {"契约漂移", "依赖方向违规"}
    assert all("code" not in item for item in facets["issue_types"])
    assert {item["value"] for item in facets["confidences"]} == {"已证", "待证"}
    assert facets["severities"][0]["count"] + facets["severities"][-1]["count"] == 2


def test_parent_task_scope_includes_commit_children(client, db, root_headers):
    """问题挂在子任务上：父任务详情/筛选/导出/提交进度都必须把子任务算进来。"""
    parent = make_task(db, status="success", task_no="REVIEW-PARENT", commit_total=2)
    first = make_task(db, status="success", pipeline=cr.UNIT_PIPELINE_CODE,
                      task_no="REVIEW-PARENT-C001", parent_task_id=parent.id,
                      commit_index=1, commit_total=2, commit_subject="fix: 接口契约",
                      commit_hash="c" * 40, coverage_files=1, coverage_total=1)
    second = make_task(db, status="failed", pipeline=cr.UNIT_PIPELINE_CODE,
                       task_no="REVIEW-PARENT-C002", parent_task_id=parent.id,
                       commit_index=2, commit_total=2, commit_subject="窗口剩余变更",
                       commit_hash="d" * 40, coverage_files=0, coverage_total=1,
                       error_message="未覆盖文件：projects/ui/src/b.tsx")
    seed_issues(db, first, [
        dict(seq_no=1, target="agent-builder", severity="high", issue_type="契约漂移",
             surface_kind="ui", confidence="已证", code_location="projects/ui/src/a.tsx:3",
             detail="上游删除导出"),
    ])
    seed_issues(db, second, [
        dict(seq_no=2, target="agent-builder", severity="low", issue_type="依赖方向违规",
             surface_kind="backend", confidence="待证", code_location="projects/backend/x.py:9",
             detail="跨层直连"),
    ])
    parent.issue_count = 2
    db.commit()

    commits = client.get(f"/api/review-scan/tasks/{parent.id}/commits",
                         headers=root_headers).json()
    assert [item["task_no"] for item in commits] == ["REVIEW-PARENT-C001", "REVIEW-PARENT-C002"]
    assert commits[1]["error_message"].startswith("未覆盖文件")

    issues = client.get(f"/api/review-scan/tasks/{parent.id}/issues",
                        headers=root_headers).json()
    assert issues["total"] == 2 and [item["seq_no"] for item in issues["items"]] == [1, 2]
    facets = client.get(f"/api/review-scan/tasks/{parent.id}/facets",
                        headers=root_headers).json()
    assert {item["value"] for item in facets["issue_types"]} == {"契约漂移", "依赖方向违规"}
    exported = client.get(f"/api/review-scan/tasks/{parent.id}/export.json",
                          headers=root_headers).json()
    assert exported["task"]["issue_total"] == 2 and len(exported["issues"]) == 2

    # 删除父任务时子任务与问题一并删除，不留孤儿
    assert client.delete(f"/api/review-scan/tasks/{parent.id}", headers=root_headers).status_code == 200
    assert db.query(m.I18nScanTask).filter(
        m.I18nScanTask.parent_task_id == parent.id).count() == 0
    assert db.query(m.I18nScanIssue).filter(
        m.I18nScanIssue.task_id.in_([first.id, second.id])).count() == 0


def test_issue_history_aggregates_runs_without_overwriting(client, db, root_headers):
    """每次（每日）运行各建一条任务，历史问题不能被后一次覆盖：汇总页按问题去重，
    同时第一次运行自己的问题清单必须原样可查。"""
    cfg = make_config(db, name="ab 历史")
    first = make_task(db, status="success", task_no="REVIEW-H1", config_id=cfg.id,
                      trigger="cron", finished_at="2026-10-30T02:05:00")
    first_child = make_task(db, status="success", pipeline=cr.UNIT_PIPELINE_CODE,
                            task_no="REVIEW-H1-C001", parent_task_id=first.id,
                            config_id=cfg.id, commit_index=1, commit_total=1)
    second = make_task(db, status="success", task_no="REVIEW-H2", config_id=cfg.id,
                       trigger="cron", finished_at="2026-10-31T02:05:00")
    shared = dict(target="agent-builder", severity="high", issue_type="契约漂移",
                  surface_kind="ui", confidence="已证",
                  code_location="projects/ui/src/a.tsx:3", detail="上游删除导出",
                  plain_summary="应用详情页打开报错")
    seed_issues(db, first_child, [
        dict(seq_no=1, **shared),
        dict(seq_no=2, target="agent-builder", severity="low", issue_type="依赖方向违规",
             code_location="projects/backend/x.py:9", detail="跨层直连"),
    ])
    seed_issues(db, second, [
        dict(seq_no=1, **shared),
        dict(seq_no=2, target="agent-builder", severity="medium", issue_type="契约漂移",
             code_location="projects/ui/src/c.tsx:7", detail="新增字段未透传"),
    ])

    body = client.get(f"/api/review-scan/configs/{cfg.id}/issue-history",
                      headers=root_headers).json()
    assert body["runs"] == 2
    assert body["total"] == 3, "同一问题跨运行只算一条，其余按内容各自成条"
    by_location = {item["issue"]["code_location"]: item for item in body["items"]}
    repeated = by_location["projects/ui/src/a.tsx:3"]
    assert repeated["occurrences"] == 2
    assert repeated["first_seen"]["task_id"] == first.id
    assert repeated["last_seen"]["task_id"] == second.id
    assert repeated["first_seen"]["time"] == "2026-10-30T02:05:00"
    only_first = by_location["projects/backend/x.py:9"]
    assert only_first["occurrences"] == 1
    assert only_first["first_seen"]["task_id"] == first.id

    # 历史不被覆盖：第一次运行自己的清单仍是自己的两条
    original = client.get(f"/api/review-scan/tasks/{first.id}/issues",
                          headers=root_headers).json()
    assert original["total"] == 2
    # 本次清单直接标出「历史第 N 次」与首次运行，和汇总页口径一致
    original_runs = {item["code_location"]: item["history_occurrences"]
                     for item in original["items"]}
    assert original_runs == {"projects/ui/src/a.tsx:3": 2, "projects/backend/x.py:9": 1}
    second_issues = client.get(f"/api/review-scan/tasks/{second.id}/issues",
                               headers=root_headers).json()
    shared_row = next(item for item in second_issues["items"]
                      if item["code_location"] == "projects/ui/src/a.tsx:3")
    assert shared_row["history_occurrences"] == 2
    assert shared_row["history_first_run_id"] == first.id
    assert shared_row["history_first_task_no"] == "REVIEW-H1"
    fresh_row = next(item for item in second_issues["items"]
                     if item["code_location"] == "projects/ui/src/c.tsx:7")
    assert fresh_row["history_occurrences"] == 1
    # 分页口径：第 2 页只返回剩下的 1 条
    page2 = client.get(f"/api/review-scan/configs/{cfg.id}/issue-history",
                       params={"offset": 2, "limit": 2}, headers=root_headers).json()
    assert page2["total"] == 3 and len(page2["items"]) == 1


def test_export_json_scope_and_columns(client, db, root_headers):
    task = make_task(db, status="success", task_no="REVIEW-E", repo="fastgpt-chart",
                     commit="h" * 40, base_commit="b" * 40, branch="develop",
                     started_at="2026-10-28T02:00:00", finished_at="2026-10-28T02:06:00",
                     diff_upstream=1, agent_tool="claude", agent_model="glm-5.2-router")
    seed_issues(db, task, [
        dict(seq_no=1, target="fastgpt-chart", severity="high", issue_type="契约漂移",
             surface_kind="ui", code_location="src/a.tsx:3", detail="上游改了签名",
             expected_symptom="插件面板空白", repro_path="进入 /plugin → 看列表",
             impact="插件不可用", code_snippet="3: foo()", confidence="已证"),
    ])
    task.issue_count = 1
    db.commit()

    resp = client.get(f"/api/review-scan/tasks/{task.id}/export.json", headers=root_headers)
    assert resp.status_code == 200
    assert "REVIEW-E" in resp.headers["content-disposition"]
    assert "fastgpt-chart" in resp.headers["content-disposition"]
    raw = resp.text
    assert "\\u" not in raw
    payload = json.loads(raw)
    scope = payload["task"]["scope"]
    assert scope["repository_name"] == "fastgpt-chart" and scope["include_submodule"] is True
    assert scope["branch"] == "develop"
    assert payload["task"]["agent"] == {"tool": "claude", "model": "glm-5.2-router"}
    assert payload["task"]["issue_total"] == 1
    issue = payload["issues"][0]
    from app.routers.code_review import EXPORT_ISSUE_FIELDS

    for field, _label in EXPORT_ISSUE_FIELDS:
        assert field in issue, f"导出丢了详情列字段：{field}"
    filtered = client.get(f"/api/review-scan/tasks/{task.id}/export.json",
                          params={"surface_kind": "backend"}, headers=root_headers).json()
    assert filtered["task"]["issue_total"] == 0 and filtered["issues"] == []


# ---------------------------------------------------------------- 迁移

def test_migrate_scan_tables_backfills_repo_name_and_keeps_history(tmp_path):
    """老库（单行 review 配置、没有 repo_name/agent 列）升级：仓名回填、历史报告仍可读。"""
    db_file = tmp_path / "old.db"
    eng = create_engine(f"sqlite:///{db_file}")
    with eng.connect() as conn:
        conn.execute(sa_text(
            "CREATE TABLE scan_configs (id INTEGER PRIMARY KEY, pipeline_code TEXT NOT NULL, "
            "name TEXT NOT NULL, enabled INTEGER DEFAULT 0, schedule_mode TEXT DEFAULT 'daily', "
            "cron_hour INTEGER DEFAULT 2, cron_minute INTEGER DEFAULT 0, interval_minutes INTEGER DEFAULT 0, "
            "scan_branch TEXT DEFAULT 'main', targets TEXT, languages TEXT, exclusion_rules TEXT, "
            "ai_enabled INTEGER DEFAULT 0, ai_model_id INTEGER, diff_local_commits INTEGER DEFAULT 1, "
            "diff_upstream_submodule INTEGER DEFAULT 1, last_task_id INTEGER, last_run_time TEXT, "
            "last_run_status TEXT, last_error TEXT, creator TEXT, created_at TEXT, remark TEXT)"))
        conn.execute(sa_text(
            "INSERT INTO scan_configs (pipeline_code, name, scan_branch, created_at) "
            "VALUES ('agent-builder-review', '旧版 review 配置', 'main', '2026-10-01T00:00:00')"))
        conn.execute(sa_text(
            "INSERT INTO scan_configs (pipeline_code, name, scan_branch, created_at) "
            "VALUES ('agent-builder-i18n', '中英文扫描', 'main', '2026-10-01T00:00:00')"))
        conn.execute(sa_text(
            "CREATE TABLE i18n_scan_tasks (id INTEGER PRIMARY KEY, task_no TEXT UNIQUE NOT NULL, "
            "pipeline_code TEXT NOT NULL, pipeline_name TEXT NOT NULL, repository TEXT NOT NULL, "
            "scan_branch TEXT NOT NULL, scan_languages TEXT NOT NULL, ai_enabled INTEGER DEFAULT 0, "
            "ai_model_id INTEGER, commit_hash TEXT, status TEXT NOT NULL, stage TEXT NOT NULL, "
            "progress INTEGER DEFAULT 0, scanned_files INTEGER DEFAULT 0, total_files INTEGER DEFAULT 0, "
            "issue_count INTEGER DEFAULT 0, deterministic_issue_count INTEGER DEFAULT 0, "
            "ai_issue_count INTEGER DEFAULT 0, page_coverage TEXT, error_message TEXT, "
            "created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, creator TEXT)"))
        conn.execute(sa_text(
            "INSERT INTO i18n_scan_tasks (task_no, pipeline_code, pipeline_name, repository, "
            "scan_branch, scan_languages, status, stage, issue_count, deterministic_issue_count, created_at) "
            "VALUES ('REVIEW-OLD', 'agent-builder-review', '旧报告', 'snap', 'main', 'zh', "
            "'success', '已完成', 6, 6, '2026-10-01T02:00:00')"))
        conn.execute(sa_text(
            "CREATE TABLE i18n_scan_issues (id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL, "
            "target TEXT NOT NULL, severity TEXT NOT NULL, issue_type TEXT NOT NULL, detail TEXT NOT NULL, "
            "scan_result TEXT NOT NULL, language_status TEXT NOT NULL, page_path TEXT, import_chain TEXT, "
            "code_location TEXT, translation_key TEXT, zh_value TEXT, en_value TEXT, zh_hant_value TEXT, "
            "ai_result TEXT, issue_status TEXT NOT NULL, evidence TEXT, created_at TEXT)"))
        for i in range(6):
            conn.execute(sa_text(
                "INSERT INTO i18n_scan_issues (task_id, target, severity, issue_type, detail, "
                "scan_result, language_status, issue_status, created_at) VALUES "
                "(1, 'agent-builder', 'high', '上游停发符号仍被引用', '旧机械报告', "
                "'确认问题', 'unknown', 'open', '2026-10-01T02:00:00')"))
        conn.commit()

    migrate_scan_tables(eng)

    with eng.connect() as conn:
        rows = conn.execute(sa_text(
            "SELECT pipeline_code, repo_name, agent_tool, agent_model FROM scan_configs")).all()
        assert [tuple(r) for r in rows] == [
            ("agent-builder-review", "agent-builder", "claude", ""),
            ("agent-builder-i18n", "agent-builder", "claude", ""),   # 默认值不影响 i18n 语义
        ]
        task = conn.execute(sa_text(
            "SELECT repo_name, trigger, config_id, scan_mode FROM i18n_scan_tasks")).first()
        assert tuple(task) == ("", "manual", None, "full"), "历史任务不该被猜一个仓名"
        assert conn.execute(sa_text("SELECT count(*) FROM i18n_scan_issues")).scalar() == 6
        issue = conn.execute(sa_text(
            "SELECT seq_no, confidence, surface_kind, repro_path FROM i18n_scan_issues LIMIT 1")).first()
        assert tuple(issue) == (0, "已证", "", "")
    eng.dispose()


def test_migrate_agent_settings_adds_executable(tmp_path):
    """旧库的 review_agent_settings 没有 CLI 路径列：升级后补上，默认空 = 按命令名探测。"""
    db_file = tmp_path / "agent.db"
    eng = create_engine(f"sqlite:///{db_file}")
    with eng.connect() as conn:
        conn.execute(sa_text(
            "CREATE TABLE review_agent_settings (id INTEGER PRIMARY KEY, tool TEXT, "
            "base_url TEXT, model TEXT, token TEXT, permission_flag TEXT, "
            "timeout_seconds INTEGER, updated_at TEXT, updater TEXT)"))
        conn.execute(sa_text(
            "INSERT INTO review_agent_settings (tool, base_url, token) "
            "VALUES ('claude', 'https://gw/', 'sk-old')"))
        conn.commit()

    migrate_scan_tables(eng)

    with eng.connect() as conn:
        row = conn.execute(sa_text(
            "SELECT tool, executable, token FROM review_agent_settings")).first()
        assert tuple(row) == ("claude", "", "sk-old")
    eng.dispose()


# ---------------------------------------------------------------- 一提交一任务 / 覆盖度

def _unit_git(diff_by_commit: dict[str, str], *, merged: str = ""):
    """覆盖单元拆分所需的全部 git 子命令：每提交 diff 可指定，窗口 diff 是并集 + merged。"""
    def _git(repo, *args, timeout=180):
        target = Path(repo)
        if args[0] == "rev-parse" and "--verify" in args:
            return f"base-{target.name}-{args[-1].rsplit('~', 1)[1]}"
        if args[0] == "rev-parse":
            return f"head-{target.name}"
        if args[0] == "ls-tree":
            return f"160000 commit {_hex40(args[1])}\tFastGPT"
        if args[0] == "rev-list" and "--reverse" in args:
            return "\n".join(diff_by_commit)
        if args[0] == "rev-list" and "--parents" in args:
            sha = args[-1]
            return f"{sha} p0" if sha == "c1" else f"{sha} c1"
        if args[0] == "log":
            return f"{args[-1]} 提交说明"
        if args[0] == "diff":
            ref = args[-1]
            for sha, files in diff_by_commit.items():
                if ref.startswith(f"{sha}^.."):
                    return files
            window = [line for files in diff_by_commit.values() for line in files.splitlines()]
            if merged:
                window.append(merged)
            return "\n".join(window)
        raise AssertionError(f"unexpected git call: {args}")
    return _git


def test_review_units_split_commits_and_fill_window_gaps():
    """一提交一单元；merge 带进来的文件补成「剩余变更」，并集必须恰好等于窗口 diff。"""
    diff = {"c1": "projects/ui/src/a.tsx\npnpm-lock.yaml",
            "c2": "projects/backend/x.py"}
    units = ru.commit_units(_unit_git(diff), Path("/snap"), base="B", head="H")
    assert [u["sha"] for u in units] == ["c1", "c2"]
    assert units[0]["subject"] == "c1 提交说明" and units[0]["base"] == "c1^"
    assert units[1]["files"] == ["projects/backend/x.py"]

    window = ["projects/ui/src/a.tsx", "pnpm-lock.yaml",
              "projects/backend/x.py", "docs/merged.md"]
    assert ru.units_cover(units, window) == ["docs/merged.md"]
    residual = ru.residual_units(units, window, base="B", head="H")
    assert len(residual) == 1 and residual[0]["residual"] is True
    assert residual[0]["files"] == ["docs/merged.md"] and residual[0]["sha"] == "H"
    assert ru.units_cover(units + residual, window) == []


def test_review_units_normalize_paths_and_auto_skip():
    assert ru.normalize_path("/data/kb/serve/agent-builder/projects/ui/src/a.tsx:12") == \
        "projects/ui/src/a.tsx"
    assert ru.normalize_path("`./FastGPT/pro/src/b.ts`") == "FastGPT/pro/src/b.ts"
    agent_files, skipped = ru.split_auto_skip(
        ["projects/ui/src/a.tsx", "pnpm-lock.yaml", "dist/assets/app.js", "logo.png"])
    assert agent_files == ["projects/ui/src/a.tsx"]
    assert {path: info["reason"] for path, info in skipped.items()} == {
        "pnpm-lock.yaml": "锁文件", "dist/assets/app.js": "构建产物", "logo.png": "二进制/静态资源"}


def test_review_units_parse_coverage_from_markdown_and_payload():
    md = """# 报告
| 严重度 | 结论 |
|---|---|
| 高 | 已检视 |

## 覆盖清单
| 文件 | 结论 |
|---|---|
| `projects/ui/src/a.tsx` | 已检视 |
| pnpm-lock.yaml | 跳过：锁文件 |
| projects/backend/x.py | 待确认 |

- FastGPT/pro/src/b.ts：跳过：上游子模块
- src/c.ts: 已检视
"""
    rows = ru.collect_coverage(md)
    assert rows["projects/ui/src/a.tsx"]["status"] == "reviewed"
    assert rows["pnpm-lock.yaml"] == {"status": "skipped", "reason": "锁文件", "source": "agent"}
    assert "projects/backend/x.py" not in rows, "结论判不出来的行不能算覆盖"
    assert rows["FastGPT/pro/src/b.ts"]["reason"] == "上游子模块"
    assert rows["src/c.ts"]["status"] == "reviewed"

    payload = {"coverage": [{"file": "projects/ui/src/a.tsx", "status": "reviewed"},
                            {"path": "src/d.ts", "result": "skipped", "note": "生成物"}]}
    rows = ru.collect_coverage("", payload)
    assert rows["src/d.ts"]["reason"] == "生成物"

    # agent 少写前缀时靠唯一后缀映射回真实文件
    assert set(ru.map_coverage(["projects/ui/src/a.tsx"], rows)) == {"projects/ui/src/a.tsx"}


def test_review_units_coverage_stats_treats_unexplained_skip_as_missing():
    files = ["a.tsx", "b.py", "c.lock"]
    stats = ru.coverage_stats(files, {
        "a.tsx": {"status": "reviewed"},
        "b.py": {"status": "skipped", "reason": "生成物"},
        "c.lock": {"status": "skipped", "reason": ""},
    })
    assert (stats["covered"], stats["total"]) == (2, 3)
    assert stats["missing"] == ["c.lock"]
    empty = ru.coverage_stats([], {})
    assert empty["percent"] == 100.0, "窗口为空时不该因为 0/0 判成覆盖不足"


def test_run_review_task_one_task_per_commit_and_global_issue_seq(monkeypatch, db, tmp_path):
    """每提交一个子任务（前端/后端各自给结论），问题序号在窗口内全局递增。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    monkeypatch.setattr(cr, "_git", _unit_git({
        "c1": "projects/ui/src/a.tsx\npnpm-lock.yaml",
        "c2": "projects/backend/x.py",
    }, merged="docs/merged.md"))

    calls = []

    def _run(db_run, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw):
        calls.append((task.commit_index, task.commit_subject))
        first_file = coverage_from_prompt(prompt)[0]["file"]
        items = [ar.normalize_finding({
            "detail": f"{task.commit_subject} 的问题", "code_location": f"{first_file}:1",
            "evidence": "diff 命中", "surface_kind": "ui"})]
        return {"findings": items,
                "payload": {"findings": items, "coverage": coverage_from_prompt(prompt)},
                "text": ""}

    monkeypatch.setattr(ar, "run_review_full", _run)
    cfg = make_config(db, name="多提交")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now")
    cr.run_review_task(task.id)

    row = reload_task(task.id)
    assert row.status == "success" and row.commit_total == 3
    assert row.coverage_files == row.coverage_total == 4
    assert row.issue_count == 3
    assert [call[0] for call in calls] == [1, 2, 3]
    assert calls[2][1].startswith("窗口剩余变更")

    s = SessionLocal()
    try:
        children = (s.query(m.I18nScanTask)
                    .filter(m.I18nScanTask.parent_task_id == task.id)
                    .order_by(m.I18nScanTask.commit_index.asc()).all())
        assert [c.task_no for c in children] == [f"{row.task_no}-C{i:03d}" for i in (1, 2, 3)]
        assert {c.pipeline_code for c in children} == {cr.UNIT_PIPELINE_CODE}
        assert [c.status for c in children] == ["success"] * 3
        # 锁文件自动跳过也记在覆盖账上，不占 agent 注意力
        assert children[0].coverage_files == children[0].coverage_total == 2
        issues = (s.query(m.I18nScanIssue)
                  .filter(m.I18nScanIssue.task_id.in_([c.id for c in children]))
                  .order_by(m.I18nScanIssue.seq_no.asc()).all())
        assert [i.seq_no for i in issues] == [1, 2, 3]
        assert {i.task_id for i in issues} == {c.id for c in children}
    finally:
        s.close()
    # 子任务不参与列表/基准：窗口列表里只有父任务
    fresh = SessionLocal()
    try:
        assert cr.last_scanned_head(fresh, "agent-builder", "main") == "head-agent-builder"
    finally:
        fresh.close()


def test_run_review_task_missing_coverage_fails_parent_and_keeps_baseline(monkeypatch, db, tmp_path):
    """单元漏文件 = 覆盖度不足：父任务 failed，基准不前进，下次仍从同一窗口重来。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    monkeypatch.setattr(cr, "_git", _unit_git({
        "c1": "projects/ui/src/a.tsx",
        "c2": "projects/backend/x.py",
    }))

    def _run(db_run, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw):
        listed = coverage_from_prompt(prompt)
        if task.commit_index == 2:
            listed = []                  # 首轮和补检都没有覆盖：单元必须判失败
        return {"findings": [], "payload": {"findings": [], "coverage": listed}, "text": ""}

    monkeypatch.setattr(ar, "run_review_full", _run)
    cfg = make_config(db, name="覆盖不足")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now")
    cr.run_review_task(task.id)

    row = reload_task(task.id)
    assert row.status == "failed" and row.stage == "覆盖度未达标"
    assert row.coverage_files == 1 and row.coverage_total == 2
    assert "未被覆盖" in row.error_message and "projects/backend/x.py" in row.error_message
    # 没有 success 行 → last_scanned_head 不推进；下一个窗口仍从同一基准重来
    fresh = SessionLocal()
    try:
        assert cr.last_scanned_head(fresh, "agent-builder", "main") == ""
        child2 = fresh.query(m.I18nScanTask).filter(
            m.I18nScanTask.parent_task_id == task.id,
            m.I18nScanTask.commit_index == 2).one()
        assert child2.status == "failed" and child2.stage == "覆盖度不足"
        assert "projects/backend/x.py" in child2.error_message
    finally:
        fresh.close()


def test_run_review_task_supplement_pass_fills_missing_files(monkeypatch, db, tmp_path):
    """第一次漏文件先补检一轮；补检覆盖后单元仍可 success。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    prompts = []

    def _run(db_run, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw):
        prompts.append(prompt)
        listed = coverage_from_prompt(prompt)
        if len(prompts) == 1:
            listed = listed[:1]
        return {"findings": [], "payload": {"findings": [], "coverage": listed}, "text": ""}

    monkeypatch.setattr(ar, "run_review_full", _run)
    cfg = make_config(db, name="补检")
    task = cr.create_review_task(db, config_id=cfg.id)
    cr.run_review_task(task.id)

    assert len(prompts) == 2 and "上一次检视没有覆盖" in prompts[1]
    assert reload_task(task.id).status == "success"


def test_run_review_task_resume_reuses_successful_units(monkeypatch, db, tmp_path):
    """续跑只补未完成单元：成功单元的覆盖/问题原样保留，问题序号接着往后排。

    失败单元首轮已落库的问题必须清掉——否则同一问题会在续跑结果里出现两份，
    「历史第 N 次」也会被自己的旧报告虚增。
    """
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    monkeypatch.setattr(cr, "_git", _unit_git({
        "c1": "projects/ui/src/a.tsx",
        "c2": "projects/backend/x.py",
    }))
    fail_second = {"enabled": True}
    calls = []

    def _run(db_run, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw):
        calls.append(int(task.commit_index))
        listed = coverage_from_prompt(prompt)
        detail = f"单元 {task.commit_index} 的问题"
        if fail_second["enabled"] and task.commit_index == 2:
            listed = []                 # 首轮 + 补检都没覆盖：单元 2 判失败
            detail = "单元 2 旧问题"
        items = [ar.normalize_finding({
            "detail": detail, "code_location": f"{coverage_from_prompt(prompt)[0]['file']}:1",
            "evidence": "diff 命中", "surface_kind": "ui"})]
        return {"findings": items,
                "payload": {"findings": items, "coverage": listed}, "text": ""}

    monkeypatch.setattr(ar, "run_review_full", _run)
    cfg = make_config(db, name="续跑")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now")
    cr.run_review_task(task.id)

    failed = reload_task(task.id)
    assert failed.status == "failed" and "未被覆盖" in failed.error_message
    assert calls == [1, 2, 2], "单元 2 首轮 + 补检各一次"
    s = SessionLocal()
    try:
        before = (s.query(m.I18nScanTask)
                  .filter(m.I18nScanTask.parent_task_id == task.id)
                  .order_by(m.I18nScanTask.commit_index.asc()).all())
        first_child_id = before[0].id
        old_issue_ids = [i.id for i in s.query(m.I18nScanIssue)
                         .filter(m.I18nScanIssue.task_id == before[1].id).all()]
        assert old_issue_ids, "失败单元的问题已落库，续跑前应先删掉"
    finally:
        s.close()

    fail_second["enabled"] = False
    calls.clear()
    s = SessionLocal()
    try:
        s.get(m.I18nScanTask, task.id).status = "queued"   # 续跑接口把失败任务放回队列
        s.commit()
    finally:
        s.close()
    cr.run_review_task(task.id, resume=True)

    row = reload_task(task.id)
    assert row.status == "success" and row.stage == "已完成", (
        row.status, row.stage, row.error_message)
    assert row.commit_total == 2 and row.coverage_files == row.coverage_total == 2
    assert row.issue_count == 2
    assert calls == [2], "已成功的提交单元不能再调一次 agent"
    s = SessionLocal()
    try:
        after = (s.query(m.I18nScanTask)
                 .filter(m.I18nScanTask.parent_task_id == task.id)
                 .order_by(m.I18nScanTask.commit_index.asc()).all())
        assert len(after) == 2 and after[0].id == first_child_id, "成功单元必须原行复用"
        assert [c.status for c in after] == ["success", "success"]
        issues = (s.query(m.I18nScanIssue)
                  .filter(m.I18nScanIssue.task_id.in_([c.id for c in after]))
                  .order_by(m.I18nScanIssue.seq_no.asc()).all())
        assert [i.seq_no for i in issues] == [1, 2]
        assert issues[0].task_id == first_child_id and "单元 1 的问题" in issues[0].detail
        assert "单元 2 旧问题" not in {i.detail for i in issues}
        assert "单元 2 的问题" in issues[1].detail
    finally:
        s.close()
    logged = [i["message"] for i in rt.read_log(str(ar.task_log_path(str(row.task_no))))["lines"]]
    assert any("续跑跳过" in item for item in logged), logged


def test_run_review_task_splits_large_unit_into_batches(monkeypatch, db, tmp_path):
    """提交文件太多时按 UNIT_FILE_BATCH 分批：一次调用审完几百个文件必超时。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    files = "\n".join(f"projects/backend/mod{i:02d}.py" for i in range(31))
    monkeypatch.setattr(cr, "_git", _unit_git({"c1": files}))
    prompts: list[str] = []

    def _run(db_run, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw):
        prompts.append(prompt)
        return full_result(prompt)

    monkeypatch.setattr(ar, "run_review_full", _run)
    cfg = make_config(db, name="分批")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now")
    cr.run_review_task(task.id)

    row = reload_task(task.id)
    assert row.status == "success" and row.coverage_files == row.coverage_total == 31
    assert len(prompts) == 3, "31 个文件按 15 一批拆成 3 次 agent 调用"
    sizes = [len(coverage_from_prompt(prompt)) for prompt in prompts]
    assert sizes == [15, 15, 1]
    assert "本次只处理第 1 批" in prompts[0] and "本次只处理第 3 批" in prompts[2]


def test_run_review_task_batches_append_to_the_same_unit_log(monkeypatch, db, tmp_path):
    """分批检视共用同一个单元日志：第 2 批起追加写，别把前几批的原始输出覆盖掉。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    files = "\n".join(f"projects/backend/mod{i:02d}.py" for i in range(31))
    monkeypatch.setattr(cr, "_git", _unit_git({"c1": files}))
    flags: list[bool] = []

    def _run(db_run, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw):
        flags.append(bool(kw.get("append_log")))
        return full_result(prompt)

    monkeypatch.setattr(ar, "run_review_full", _run)
    cfg = make_config(db, name="分批日志")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now")
    cr.run_review_task(task.id)

    assert flags == [False, True, True]


def test_run_review_task_batch_timeout_keeps_other_batches(monkeypatch, db, tmp_path):
    """单批超时只丢这批文件：其余批次照跑，补检把缺口补上后单元仍是 success。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    files = "\n".join(f"projects/backend/mod{i:02d}.py" for i in range(20))
    monkeypatch.setattr(cr, "_git", _unit_git({"c1": files}))
    calls: list[str] = []

    def _run(db_run, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw):
        calls.append(prompt)
        if len(calls) == 1:
            raise RuntimeError("agent 检视超过 1800s 未结束，已终止子进程")
        return full_result(prompt)

    monkeypatch.setattr(ar, "run_review_full", _run)
    cfg = make_config(db, name="分批超时")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now")
    cr.run_review_task(task.id)

    row = reload_task(task.id)
    assert row.status == "success" and row.coverage_files == row.coverage_total == 20
    assert len(calls) == 3, "第一批超时后，第二批与补检继续跑"
    s = SessionLocal()
    try:
        child = (s.query(m.I18nScanTask)
                 .filter(m.I18nScanTask.parent_task_id == task.id).one())
        assert child.status == "success" and "补检" in child.stage, "批次失败但覆盖闭合：阶段上留痕"
    finally:
        s.close()
    assert len(coverage_from_prompt(calls[0])) == 15
    assert len(coverage_from_prompt(calls[1])) == 5
    assert "上一次检视没有覆盖" in calls[2] and len(coverage_from_prompt(calls[2])) == 15


def test_run_review_task_resume_retries_only_missing_files(monkeypatch, db, tmp_path):
    """超时被砍的单元续跑只补未覆盖文件：已审结论保留，不整单元从头再烧一遍。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    files = "\n".join(f"projects/backend/mod{i:02d}.py" for i in range(20))
    monkeypatch.setattr(cr, "_git", _unit_git({"c1": files}))
    fail_first = {"remaining": 3}
    calls: list[str] = []

    def _run(db_run, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw):
        calls.append(prompt)
        if fail_first["remaining"] > 0:
            fail_first["remaining"] -= 1
            raise RuntimeError("agent 检视超过 1800s 未结束，已终止子进程")
        return full_result(prompt)

    monkeypatch.setattr(ar, "run_review_full", _run)
    cfg = make_config(db, name="分批续跑")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now")
    cr.run_review_task(task.id)

    # 首轮：两批超时 + 补检第一批超时，只有补检第二批（5 个文件）跑完 → 单元 failed
    failed = reload_task(task.id)
    assert failed.status == "failed"
    assert "未被覆盖" in failed.error_message
    assert len(calls) == 4

    calls.clear()
    s = SessionLocal()
    try:
        s.get(m.I18nScanTask, task.id).status = "queued"
        s.commit()
    finally:
        s.close()
    cr.run_review_task(task.id, resume=True)

    row = reload_task(task.id)
    assert row.status == "success" and row.coverage_files == row.coverage_total == 20
    assert len(calls) == 1, "已审过的文件不再交给 agent"
    assert len(coverage_from_prompt(calls[0])) == 15


def test_restore_unit_plan_keeps_prior_coverage_and_only_retries_missing(db):
    """续跑计划：已审结论进 prior，agent 清单只留 missing。"""
    child = m.I18nScanTask(
        task_no="REVIEW-plan-C001", pipeline_code=cr.UNIT_PIPELINE_CODE,
        coverage_json=json.dumps({
            "files": {
                "a.py": {"status": "reviewed"},
                "b.py": {"status": "skipped", "reason": "二进制文件"},
                "c.py": {"status": "pending"},
            },
            "covered": 2, "total": 3, "missing": ["c.py"],
            "agent_files": ["a.py", "b.py", "c.py"],
            "auto_skipped": {},
        }, ensure_ascii=False),
    )
    cr._restore_unit_plan(child)

    plan = json.loads(child.coverage_json)
    assert plan["agent_files"] == ["c.py"]
    assert set(plan["prior"]) == {"a.py", "b.py"}
    assert child.coverage_total == 3



    """覆盖清单是收尾表，不能被当成问题条目塞进报告。"""
    md = """### 问题1：【高】契约漂移
- 一句话：编辑工作流的用户无法连线
- 位置：`projects/ui/src/a.tsx:12`
- 证据：diff 显示上游删除导出
- 置信度：已证

## 覆盖清单
| 文件 | 结论 |
|---|---|
| projects/ui/src/a.tsx | 已检视 |
"""
    findings = ar.findings_from_markdown(md, target="agent-builder")
    assert len(findings) == 1 and "契约漂移" in findings[0]["detail"]
    assert all("覆盖清单" not in item["detail"] for item in findings)


# ---------------------------------------------------------------- gitlink 展开

def test_review_units_pins_from_raw_ignores_regular_files():
    raw = "\n".join([
        ":160000 160000 42204a9c 51ea5f00 M\tFastGPT",
        ":100644 100644 11111111 22222222 M\tprojects/ui/a.tsx",
        ":000000 100644 00000000 33333333 A\tdocs/new.md",
    ])
    assert ru._pins_from_raw(raw) == {"FastGPT": [("42204a9c", "51ea5f00")]}


def _gitlink_git(submodule_files: str | Exception, upstream_pin_diff="42204a9c..51ea5f00"):
    """gitlink 展开用假 git：commit 级 raw diff 带 gitlink，子模块内部 diff 可控。"""
    def _git(repo, *args, timeout=180):
        target = Path(repo)
        if args[0] == "rev-list" and "--reverse" in args:
            return "c1\nc2"
        if args[0] == "rev-list" and "--parents" in args:
            sha = args[-1]
            return f"{sha} p0" if sha == "c1" else f"{sha} c1"
        if args[0] == "log":
            return f"{args[-1]} 提交说明"
        if args[0] == "diff" and "--raw" in args:
            if args[-1] == "c2^..c2":
                return ":160000 160000 42204a9c 51ea5f00 M\tFastGPT"
            if args[-1] == "B..H":
                return ":160000 160000 42204a9c 51ea5f00 M\tFastGPT"
            return ":100644 100644 11111111 22222222 M\tprojects/ui/a.tsx"
        if args[0] == "diff-tree":
            return ""
        if args[0] == "diff" and str(target).endswith("FastGPT"):
            if isinstance(submodule_files, Exception):
                raise submodule_files
            assert args[1] == "--name-only" and args[2] == upstream_pin_diff
            return submodule_files
        if args[0] == "diff":
            ref = args[-1]
            if ref == "c1^..c1":
                return "projects/ui/a.tsx"
            if ref == "c2^..c2":
                return "FastGPT"
            return "projects/ui/a.tsx\nFastGPT"
        raise AssertionError(f"unexpected git call: {args}")
    return _git


def test_review_units_expand_gitlink_replaces_pseudo_file_with_upstream_files():
    """submodule bump 伪文件替换为上游内部变更文件；gitlink 本身记 skipped+原因。"""
    git = _gitlink_git("packages/service/x.ts\npackage-lock.json\npackages/service/y.ts")
    unit = {"sha": "c2", "base": "c2^",
            "files": ["FastGPT", "projects/ui/a.tsx"]}
    files, skipped = ru.expand_unit_gitlinks(git, Path("/snap"), unit, include_upstream=True)
    # FastGPT 伪文件没了；上游文件带子模块路径前缀进来
    assert "FastGPT" not in files
    assert files == ["FastGPT/packages/service/x.ts", "FastGPT/package-lock.json",
                     "FastGPT/packages/service/y.ts", "projects/ui/a.tsx"]
    assert skipped["FastGPT"]["status"] == "skipped"
    assert "已展开为 3 个上游内部文件" in skipped["FastGPT"]["reason"]
    # lockfile 会在 _new_unit 里被既有规则再过滤；展开本身不做二次筛选


def test_review_units_expand_gitlink_falls_back_to_skip_when_objects_missing():
    """快照缺上游 pin 对象：gitlink 记 skipped+原因，不进 agent 清单，覆盖度不死锁。"""
    git = _gitlink_git(RuntimeError("missing object 51ea5f00"))
    unit = {"sha": "c2", "base": "c2^", "files": ["FastGPT"]}
    files, skipped = ru.expand_unit_gitlinks(git, Path("/snap"), unit, include_upstream=True)
    assert files == []
    assert skipped["FastGPT"]["status"] == "skipped"
    assert "无法展开内部 diff" in skipped["FastGPT"]["reason"]


def test_review_units_expand_gitlink_respects_include_upstream_false():
    """配置不追上游：不展开内部 diff，gitlink 记 skipped+原因。"""
    git = _gitlink_git("packages/service/x.ts")
    unit = {"sha": "c2", "base": "c2^", "files": ["FastGPT"]}
    files, skipped = ru.expand_unit_gitlinks(git, Path("/snap"), unit, include_upstream=False)
    assert files == []
    assert "不追上游" in skipped["FastGPT"]["reason"]


def test_plan_units_expands_gitlink_and_keeps_residual_claim(monkeypatch):
    """_plan_units 端到端：c2 的 gitlink 展开成上游文件，窗口里的 FastGPT 归剩余变更单元。"""
    git = _gitlink_git("packages/service/x.ts")
    monkeypatch.setattr(cr, "_git", git)
    changed = ["projects/ui/a.tsx", "FastGPT"]
    units, gitlink_skip = cr._plan_units(Path("/snap"), "B", "H", changed, diff_upstream=True)
    c2 = next(u for u in units if u["sha"] == "c2")
    assert c2["files"] == ["FastGPT/packages/service/x.ts"]
    assert "FastGPT" in gitlink_skip and gitlink_skip["FastGPT"]["status"] == "skipped"
    # 窗口里的 FastGPT 伪文件没有单元认领 → 落进剩余变更单元；_new_unit 会按
    # gitlink_skip 把它移进 auto_skipped，不会出现在 agent 的必覆盖清单里
    residual = [u for u in units if u.get("residual")]
    assert [u["files"] for u in residual] == [["FastGPT"]]


def test_new_unit_moves_gitlink_into_auto_skipped(db):
    """_new_unit：gitlink 不占 agent 注意力，直接以 skipped+原因计入覆盖账。"""
    parent = m.I18nScanTask(task_no="P1", pipeline_code=cr.PIPELINE_CODE,
                            repo_name="agent-builder", created_at="2026-11-03 00:00:00")
    db.add(parent)
    db.commit()
    unit = {"sha": "c2", "subject": "bump FastGPT", "base": "c2^",
            "files": ["FastGPT", "FastGPT/package-lock.json", "FastGPT/packages/service/x.ts"],
            "residual": True}
    skip = {"FastGPT": {"status": "skipped", "reason": "子模块指针变更（已展开）", "source": "auto"}}
    child = cr._new_unit(db, parent, 1, 1, unit, skip)
    payload = json.loads(child.coverage_json)
    # gitlink 与锁文件都不进 agent 清单；真正的上游代码文件留给 agent
    assert payload["agent_files"] == ["FastGPT/packages/service/x.ts"]
    assert payload["auto_skipped"]["FastGPT"]["reason"] == "子模块指针变更（已展开）"
    assert payload["auto_skipped"]["FastGPT/package-lock.json"]["reason"] == "锁文件"


# ---------------------------------------------------------------- 瞬时故障：重试 vs 中止

# 生产原文（REVIEW-20261104-091428-690176-1-C016）：网关在长任务中途断连，csc 退出码 1
GATEWAY_EOF = ('{"type":"result","subtype":"success","is_error":true,"result":'
               '"CoStrict API Error: 请求发送失败: Post \\"https://newapi-ai.sangfor.com/v1/chat/completions\\": EOF",'
               '"permission_denials":[]}')


def test_transient_gateway_eof_is_not_treated_as_unavailable():
    """网关 EOF 是可重试的瞬时故障；不能和"没登录/CLI 不在"一样判整批。"""
    assert ar.is_transient_failure(GATEWAY_EOF)
    assert not ar.is_precondition_failure(GATEWAY_EOF)

    login = "Loading…\nNot logged in · Please run /login"
    assert ar.is_precondition_failure(login)
    assert not ar.is_transient_failure(login)
    # 业务失败文本既不是瞬时故障也不是前置失败 → 只判当前单元
    assert not ar.is_transient_failure("报告 JSON 不合法")
    assert not ar.is_precondition_failure("报告 JSON 不合法")


def _transient_then_ok(attempts: dict, *, fail_indexes: set[int], error: str):
    def _run(db_run, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw):
        key = int(task.commit_index)
        attempts[key] = attempts.get(key, 0) + 1
        if key in fail_indexes:
            raise ar.AgentTransientError(error)
        return {"findings": [], "payload": {"findings": [], "coverage": coverage_from_prompt(prompt)},
                "text": ""}
    return _run


def _children_of(task_id: int):
    s = SessionLocal()
    try:
        return (s.query(m.I18nScanTask)
                .filter(m.I18nScanTask.parent_task_id == task_id)
                .order_by(m.I18nScanTask.commit_index.asc()).all())
    finally:
        s.close()


def test_transient_gateway_error_retries_unit_and_keeps_scan_alive(monkeypatch, db, tmp_path):
    """一次网关 EOF 只重跑当前单元；后一个提交照常执行，整批不判失败。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    monkeypatch.setattr(cr, "_git", _unit_git({
        "c1": "projects/ui/src/a.tsx",
        "c2": "projects/backend/x.py",
    }))
    monkeypatch.setattr(cr, "TRANSIENT_RETRY_BACKOFF_SECONDS", 0)

    attempts: dict[int, int] = {}

    def _run(db_run, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw):
        key = int(task.commit_index)
        attempts[key] = attempts.get(key, 0) + 1
        if key == 1 and attempts[key] == 1:
            raise ar.AgentTransientError(f"检视工具 csc 退出码 1；末尾输出：{GATEWAY_EOF[-120:]}")
        return {"findings": [], "payload": {"findings": [], "coverage": coverage_from_prompt(prompt)},
                "text": ""}

    monkeypatch.setattr(ar, "run_review_full", _run)
    cfg = make_config(db, name="网关抖动")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now")
    cr.run_review_task(task.id)

    row = reload_task(task.id)
    assert attempts == {1: 2, 2: 1}
    assert row.status == "success" and row.coverage_files == row.coverage_total == 2
    assert [c.status for c in _children_of(task.id)] == ["success", "success"]


def test_transient_retry_exhausted_fails_only_that_unit(monkeypatch, db, tmp_path):
    """重试仍是瞬时故障：只判当前单元失败，后面的提交不能被一起判死。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    monkeypatch.setattr(cr, "_git", _unit_git({
        "c1": "projects/ui/src/a.tsx",
        "c2": "projects/backend/x.py",
    }))
    monkeypatch.setattr(cr, "TRANSIENT_RETRY_BACKOFF_SECONDS", 0)

    attempts: dict[int, int] = {}
    monkeypatch.setattr(ar, "run_review_full",
                        _transient_then_ok(attempts, fail_indexes={1}, error="CoStrict API Error: EOF"))
    cfg = make_config(db, name="单单元失败")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now")
    cr.run_review_task(task.id)

    row = reload_task(task.id)
    assert attempts == {1: 2, 2: 1}
    children = _children_of(task.id)
    assert [c.status for c in children] == ["failed", "success"]
    assert "已尝试 2 次" in children[0].error_message
    assert row.status == "failed" and "1 个提交单元未完成" in row.error_message


def test_consecutive_transient_failures_still_abort_remaining(monkeypatch, db, tmp_path):
    """连续 3 个单元都被网关打掉：才判定 agent 整体不可用，剩余单元直接判失败。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    monkeypatch.setattr(cr, "_git", _unit_git({
        "c1": "projects/ui/src/a.tsx",
        "c2": "projects/backend/x.py",
        "c3": "projects/backend/y.py",
        "c4": "docs/merged.md",
    }))
    monkeypatch.setattr(cr, "TRANSIENT_RETRY_BACKOFF_SECONDS", 0)

    attempts: dict[int, int] = {}
    monkeypatch.setattr(ar, "run_review_full",
                        _transient_then_ok(attempts, fail_indexes={1, 2, 3}, error="CoStrict API Error: EOF"))
    cfg = make_config(db, name="连续瞬时故障")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now")
    cr.run_review_task(task.id)

    children = _children_of(task.id)
    assert [c.status for c in children] == ["failed", "failed", "failed", "failed"]
    assert attempts == {1: 2, 2: 2, 3: 2}
    assert children[3].error_message.startswith("前置失败：连续 3 个提交单元")


def test_login_failure_still_aborts_remaining_units(monkeypatch, db, tmp_path):
    """真·前置失败（没登录）保持原语义：剩余单元不再各等一遍。"""
    ready_env(monkeypatch, db, tmp_path, "agent-builder")
    monkeypatch.setattr(cr, "_git", _unit_git({
        "c1": "projects/ui/src/a.tsx",
        "c2": "projects/backend/x.py",
        "c3": "projects/backend/y.py",
    }))
    monkeypatch.setattr(cr, "TRANSIENT_RETRY_BACKOFF_SECONDS", 0)

    calls = []

    def _run(db_run, task, *, cwd, prompt, on_progress=None, cancel_id=None, **kw):
        calls.append(int(task.commit_index))
        raise ar.AgentUnavailable("Not logged in · Please run /login")

    monkeypatch.setattr(ar, "run_review_full", _run)
    cfg = make_config(db, name="未登录")
    task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now")
    cr.run_review_task(task.id)

    children = _children_of(task.id)
    assert calls == [1]
    assert [c.status for c in children] == ["failed", "failed", "failed"]
    assert children[1].error_message.startswith("前置失败：")
    assert children[2].error_message.startswith("前置失败：")
