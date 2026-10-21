# -*- coding: utf-8 -*-
"""代码知识库管理接口（/kb/*）端到端测试：catalog / 创建首跑 / 状态富化 / MCP 网关。

用 TestClient 走真实路由 + 依赖注入换测试会话；流水线首跑、gitnexus 进程均按需 monkeypatch，
不发网络、不拉真进程。
"""
import json

import pytest


PREFIX = "/api/kb"


def _create_payload(name="agent-builder", branch="main", **kw):
    body = {"name": name, "repo_url": "git@example.com:x/y.git", "branch": branch}
    body.update(kw)
    return body


class TestCatalog:
    def test_returns_default_repos(self, client, admin_headers):
        r = client.get(f"{PREFIX}/catalog", headers=admin_headers)
        assert r.status_code == 200
        items = r.json()
        assert len(items) == 10
        ab = next(i for i in items if i["name"] == "agent-builder")
        assert ab["remote"].endswith("agent-builder.git")
        assert ab["default_branch"] == "main"


class TestCreateRepo:
    def test_create_without_run_persists(self, client, admin_headers):
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                        json=_create_payload(), headers=admin_headers)
        assert r.status_code == 200, r.text
        cfg = r.json()
        assert cfg["name"] == "agent-builder"
        assert cfg["mcp_status"] == "stopped"
        # 列表 + 状态快照都能看到
        rows = client.get(f"{PREFIX}/repos", headers=admin_headers).json()
        assert any(x["id"] == cfg["id"] for x in rows)

    def test_duplicate_name_rejected(self, client, admin_headers):
        client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                    json=_create_payload(name="dup"), headers=admin_headers)
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                        json=_create_payload(name="dup"), headers=admin_headers)
        assert r.status_code == 409

    def test_create_with_run_triggers_pipeline(self, client, admin_headers, monkeypatch):
        from tools import kb_pipeline
        called = {}

        def fake_create_and_start(repo_id, trigger, mode="auto"):
            called["args"] = (repo_id, trigger, mode)
            return 999

        monkeypatch.setattr(kb_pipeline, "create_and_start", fake_create_and_start)
        r = client.post(f"{PREFIX}/repos", json=_create_payload(name="kick"),
                        headers=admin_headers)
        assert r.status_code == 200
        assert called["args"][1] == "manual"
        # run_now 置 last_status=running
        assert r.json()["last_status"] == "running"


class TestStatusEnrichment:
    def test_status_row_has_index_and_mcp_fields(self, client, admin_headers, tmp_path):
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                        json=_create_payload(name="st", checkout_dir=str(tmp_path / "ck")),
                        headers=admin_headers)
        cfg = r.json()
        rows = client.get(f"{PREFIX}/status", headers=admin_headers).json()
        row = next(x for x in rows if x["id"] == cfg["id"])
        for key in ("index_nodes", "index_embeddings", "mcp_status", "mcp_port",
                    "last_run_time", "indexed_at"):
            assert key in row

    def test_status_reads_meta_stats(self, client, admin_headers, tmp_path):
        ck = tmp_path / "ck"
        (ck / ".gitnexus").mkdir(parents=True)
        (ck / ".gitnexus" / "meta.json").write_text(json.dumps(
            {"lastCommit": "deadbeef1", "indexedAt": "2026-10-20T00:00:00",
             "stats": {"nodes": 128876, "embeddings": 123848}}), encoding="utf-8")
        cfg = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                          json=_create_payload(name="meta", checkout_dir=str(ck)),
                          headers=admin_headers).json()
        row = next(x for x in client.get(f"{PREFIX}/status", headers=admin_headers).json()
                   if x["id"] == cfg["id"])
        assert row["index_nodes"] == 128876
        assert row["index_embeddings"] == 123848


class TestMcpEndpoints:
    def test_access_rejected_when_not_indexed(self, client, admin_headers, tmp_path):
        cfg = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                          json=_create_payload(name="nomcp", checkout_dir=str(tmp_path / "empty")),
                          headers=admin_headers).json()
        r = client.post(f"{PREFIX}/repos/{cfg['id']}/mcp/access", headers=admin_headers)
        assert r.status_code == 409

    def test_get_returns_connection_shape(self, client, admin_headers, tmp_path):
        cfg = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                          json=_create_payload(name="conn", checkout_dir=str(tmp_path / "e2")),
                          headers=admin_headers).json()
        r = client.get(f"{PREFIX}/repos/{cfg['id']}/mcp", headers=admin_headers)
        assert r.status_code == 200
        info = r.json()
        assert info["status"] == "stopped"
        assert set(["messages_endpoint", "sse_endpoint", "headers", "transport"]) <= set(info)


class TestDelete:
    def test_delete_removes_repo_and_runs(self, client, admin_headers, db):
        from app import models as m
        cfg = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                          json=_create_payload(name="todel"), headers=admin_headers).json()
        # 造一条运行记录
        db.add(m.KBRunRecord(repo_id=cfg["id"], status="success"))
        db.commit()
        r = client.delete(f"{PREFIX}/repos/{cfg['id']}", headers=admin_headers)
        assert r.status_code == 200
        assert client.get(f"{PREFIX}/repos", headers=admin_headers).json() == [] or \
            all(x["id"] != cfg["id"] for x in client.get(f"{PREFIX}/repos", headers=admin_headers).json())
