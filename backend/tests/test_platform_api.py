# -*- coding: utf-8 -*-
"""平台级 agent 配置与开放 API（API Key）的行为测试。

关注三件事：
1. 密钥只在创建时给一次明文，列表只有前缀，吊销后立即失效；
2. `/api/open/*` 与平台配置同源：内部改完，外部读到的就是同一份；
3. 外部触发 review 复用手动/定时的建任务口径（窗口、互斥、跳过原因）不另起一套。
"""
import sys
from pathlib import Path

from app import models as m
from app.config import settings
from tools import agent_review as ar
from tools import code_review_runner as cr
from tools import scan_runtime as rt


def issue_key(client, headers, name="CI 流水线"):
    resp = client.post("/api/platform/api-keys", headers=headers, json={"name": name})
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_api_key_lifecycle_and_open_agent(client, db, root_headers, monkeypatch, tmp_path):
    created = issue_key(client, root_headers)
    raw = created["key"]
    assert raw.startswith("abk_") and created["prefix"] == raw[:12]

    listed = client.get("/api/platform/api-keys", headers=root_headers).json()
    assert len(listed) == 1
    assert listed[0]["prefix"] == created["prefix"] and "key" not in listed[0]

    # 未带密钥 / 错密钥都拒绝
    assert client.get("/api/open/agent").status_code == 401
    assert client.get("/api/open/agent", headers={"X-API-Key": "abk_wrong"}).status_code == 401

    shim = tmp_path / "csc.cmd"
    shim.write_text("", encoding="utf-8")
    monkeypatch.setattr(ar, "cli_path", lambda tool, *a, **k: str(shim))
    out = client.get("/api/open/agent", headers={"X-API-Key": raw}).json()
    assert out["tool"] == "claude" and out["installed"] is True
    assert out["detected_path"] == str(shim)
    assert out["login"] is None, "默认不做冒烟；外部要更严格时可显式 check=true"

    # Authorization: Bearer <abk_...> 与 X-API-Key 等价
    assert client.get("/api/open/agent",
                      headers={"Authorization": f"Bearer {raw}"}).status_code == 200

    # 吊销后立即失效
    assert client.delete(f"/api/platform/api-keys/{created['id']}",
                         headers=root_headers).status_code == 200
    assert client.get("/api/open/agent", headers={"X-API-Key": raw}).status_code == 401


def test_open_agent_check_includes_login(client, db, root_headers, monkeypatch, tmp_path):
    raw = issue_key(client, root_headers)["key"]
    monkeypatch.setattr(ar, "cli_path", lambda tool, *a, **k: "/usr/local/bin/claude")
    monkeypatch.setattr(rt, "stream", lambda *a, **k: rt.StreamResult(
        returncode=1, tail="Not logged in · Please run /login"))
    out = client.get("/api/open/agent", headers={"X-API-Key": raw},
                     params={"check": "true"}).json()
    assert out["login"]["ok"] is False
    assert "Not logged in" in out["login"]["detail"]


def ready_review_env(monkeypatch, db, tmp_path):
    serve = tmp_path / "serve"
    (serve / "agent-builder").mkdir(parents=True)
    monkeypatch.setattr(settings, "kb_serve_dir", str(serve))
    # 启动时会补一条默认 review 任务，这里先清掉，避免同名仓匹配到多条
    db.query(m.ScanConfig).filter(m.ScanConfig.pipeline_code == cr.PIPELINE_CODE).delete()
    db.add(m.KBRepoConfig(name="agent-builder", repo_url="git@x:aipaas/agent-builder.git",
                          branch="main", snapshot_status="ready",
                          last_run_time="2026-10-28T03:00:00"))
    cfg = m.ScanConfig(
        pipeline_code=cr.PIPELINE_CODE, name="外部触发", repo_name="agent-builder",
        enabled=1, schedule_mode="daily", cron_hour=2, cron_minute=0, interval_minutes=0,
        scan_branch="main", diff_local_commits=1, diff_upstream_submodule=0,
        agent_tool="csc", created_at="2026-10-28T00:00:00", creator="白军强")
    db.add(cfg)
    # 上一次成功扫到 base-old，本次 HEAD 已推进 → 有合入内容，不落 skipped
    db.add(m.I18nScanTask(task_no="REVIEW-seed", pipeline_code=cr.PIPELINE_CODE,
                          pipeline_name="seed", repo_name="agent-builder", scan_branch="main",
                          status="success", stage="success", commit_hash="base-old",
                          created_at="2026-10-28T02:00:00"))
    db.commit()
    db.refresh(cfg)

    def _git(repo, *args, timeout=180):
        if args[0] == "rev-parse":
            return "head-agent"
        if args[0] == "ls-tree":
            return ""
        if args[0] == "diff":
            return ""
        raise AssertionError(f"unexpected git call: {args}")

    monkeypatch.setattr(cr, "_git", _git)
    return cfg


def test_open_review_configs_and_trigger(client, db, root_headers, monkeypatch, tmp_path):
    raw = issue_key(client, root_headers)["key"]
    cfg = ready_review_env(monkeypatch, db, tmp_path)

    configs = client.get("/api/open/review/configs", headers={"X-API-Key": raw}).json()
    assert [row["id"] for row in configs] == [cfg.id]
    assert configs[0]["repo_name"] == "agent-builder" and configs[0]["agent_tool"] == "csc"

    resp = client.post("/api/open/review/tasks", headers={"X-API-Key": raw},
                       json={"config_id": cfg.id, "run": False})
    assert resp.status_code == 200, resp.text
    task = resp.json()
    assert task["status"] == "queued" and task["repo_name"] == "agent-builder"
    assert task["trigger"].startswith("open:")

    detail = client.get(f"/api/open/review/tasks/{task['id']}", headers={"X-API-Key": raw}).json()
    assert detail["task_no"] == task["task_no"] and detail["scan_branch"] == "main"

    # 同仓同分支互斥：上一条还 queued 时会 409，这是刻意的护栏
    blocked = client.post("/api/open/review/tasks", headers={"X-API-Key": raw},
                          json={"repo_name": "agent-builder", "branch": "main", "run": False})
    assert blocked.status_code == 409

    # 释放互斥（同时把基准退回旧提交，否则窗口会变成空 → 409 "无合入内容"）
    db.query(m.I18nScanTask).filter(m.I18nScanTask.id == task["id"]).update(
        {"status": "success", "commit_hash": "base-old"})
    db.commit()
    by_repo = client.post("/api/open/review/tasks", headers={"X-API-Key": raw},
                          json={"repo_name": "agent-builder", "branch": "main", "run": False})
    assert by_repo.status_code == 200, by_repo.text

    assert client.post("/api/open/review/tasks", headers={"X-API-Key": raw},
                       json={"config_id": 999999}).status_code == 404
    assert client.post("/api/open/review/tasks", headers={"X-API-Key": raw},
                       json={"repo_name": "no-such-repo"}).status_code == 404


def test_task_api_key_binding_limits_open_trigger(client, db, root_headers, monkeypatch, tmp_path):
    """任务可以绑定一把开放密钥：只做归属与外部触发鉴权，别的密钥触发要 403。"""
    owner = issue_key(client, root_headers, name="任务专用")
    other = issue_key(client, root_headers, name="其他调用方")
    cfg = ready_review_env(monkeypatch, db, tmp_path)

    # 建任务时直接绑定；不存在的 key 一律 422，避免落库孤儿 id
    created = client.post("/api/review-scan/configs/batch", headers=root_headers, json={
        "items": [{"name": "绑定任务", "repo_name": "agent-builder", "scan_branch": "dev",
                   "api_key_id": owner["id"]}],
        "run_now": False,
    }).json()
    assert created["created"][0]["api_key_id"] == owner["id"]
    bad = client.post("/api/review-scan/configs/batch", headers=root_headers, json={
        "items": [{"name": "坏绑定", "repo_name": "agent-builder", "scan_branch": "dev2",
                   "api_key_id": 999999}],
        "run_now": False,
    })
    assert bad.status_code == 422 and "API Key" in bad.text

    # 编辑也能改绑；同样校验存在性
    updated = client.put(f"/api/review-scan/configs/{cfg.id}", headers=root_headers,
                         json={"api_key_id": owner["id"]})
    assert updated.status_code == 200 and updated.json()["api_key_id"] == owner["id"]
    assert client.put(f"/api/review-scan/configs/{cfg.id}", headers=root_headers,
                      json={"api_key_id": 999999}).status_code == 422

    # 开放侧清单回显绑定；绑定方之外触发被拒，且不产生任务
    configs = client.get("/api/open/review/configs", headers={"X-API-Key": owner["key"]}).json()
    row = next(x for x in configs if x["id"] == cfg.id)
    assert row["api_key_id"] == owner["id"]
    before = db.query(m.I18nScanTask).count()
    denied = client.post("/api/open/review/tasks", headers={"X-API-Key": other["key"]},
                         json={"config_id": cfg.id, "run": False})
    assert denied.status_code == 403
    assert db.query(m.I18nScanTask).count() == before

    ok = client.post("/api/open/review/tasks", headers={"X-API-Key": owner["key"]},
                     json={"config_id": cfg.id, "run": False})
    assert ok.status_code == 200, ok.text
    task_id = ok.json()["id"]

    # 吊销密钥时任务自动解绑，不留指向已删 key 的孤儿
    assert client.delete(f"/api/platform/api-keys/{owner['id']}",
                         headers=root_headers).status_code == 200
    configs = client.get("/api/open/review/configs", headers={"X-API-Key": other["key"]}).json()
    assert next(x for x in configs if x["id"] == cfg.id)["api_key_id"] is None

    # 解绑后其他密钥可触发（先释放上一条任务的互斥）
    db.query(m.I18nScanTask).filter(m.I18nScanTask.id == task_id).update(
        {"status": "success", "commit_hash": "base-old"})
    db.commit()
    assert client.post("/api/open/review/tasks", headers={"X-API-Key": other["key"]},
                       json={"config_id": cfg.id, "run": False}).status_code == 200


def test_platform_agent_switch_tool_clears_stale_executable(client, db, root_headers):
    """换工具时旧工具的显式路径必须失效，否则界面选 csc、实际仍跑 claude。"""
    resp = client.put("/api/platform/agent", headers=root_headers,
                      json={"tool": "claude", "executable": r"C:\fake\claude.CMD"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["executable"].endswith("claude.CMD")

    resp = client.put("/api/platform/agent", headers=root_headers, json={"tool": "csc"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["tool"] == "csc" and resp.json()["executable"] == ""


def test_platform_agent_endpoints_share_same_config(client, db, root_headers, monkeypatch, tmp_path):
    """平台页与代码 review 旧端点读的是同一行：改一处两边都变。"""
    monkeypatch.setattr(ar, "cli_path", lambda tool, cfg=None: str(getattr(cfg, "executable", "") or ""))
    monkeypatch.setattr(ar, "detect_cli", lambda tool, cfg=None: {
        "tool": tool, "platform": sys.platform, "candidates": [], "recommended": "",
        "login": {"ok": False, "detail": "未找到可执行的 " + tool}, "searched": [],
    })
    resp = client.put("/api/platform/agent", headers=root_headers,
                      json={"tool": "csc", "timeout_seconds": 1200})
    assert resp.status_code == 200, resp.text
    assert resp.json()["tool"] == "csc" and resp.json()["timeout_seconds"] == 1200

    legacy = client.get("/api/review-scan/agent", headers=root_headers).json()
    assert legacy["tool"] == "csc" and legacy["timeout_seconds"] == 1200

    found = client.get("/api/platform/agent/detect", headers=root_headers,
                       params={"tool": "csc"}).json()
    assert found["tool"] == "csc" and found["login"]["ok"] is False
