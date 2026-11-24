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


def _make_model(db, model_type="embedding", model_name="bge-m3"):
    from app import models as m
    row = m.Model(model_type=model_type, model_name=model_name,
                  api="http://10.0.0.1:8000/v1", key="sk-emb", creator="测试")
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


class TestCatalog:
    def test_returns_default_repos(self, client, admin_headers):
        r = client.get(f"{PREFIX}/catalog", headers=admin_headers)
        assert r.status_code == 200
        items = r.json()
        # 目录本身会随接入仓库增减，断言数量跟着源数据走（写死 10 只会变成维护负担）
        from app.kb_catalog import KB_REPO_CATALOG
        assert len(items) == len(KB_REPO_CATALOG)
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

        def fake_create_and_start(repo_id, trigger, mode="auto", creator=""):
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
        assert row["index_incomplete"] is False

    def test_status_flags_interrupted_analyze(self, client, admin_headers, tmp_path):
        """analyze 被打断时 gitnexus 会在 meta 留 in-progress 标记：图是半份的，
        节点数却照旧显示，界面必须报“索引不完整”，否则影响分析会把查不到当成没人用。"""
        ck = tmp_path / "ck"
        (ck / ".gitnexus").mkdir(parents=True)
        (ck / ".gitnexus" / "meta.json").write_text(json.dumps(
            {"lastCommit": "deadbeef1", "stats": {"nodes": 128876, "embeddings": 0},
             "incrementalInProgress": {"phase": "load-graph", "deleteCount": 56}}),
            encoding="utf-8")
        cfg = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                          json=_create_payload(name="halfidx", checkout_dir=str(ck)),
                          headers=admin_headers).json()
        row = next(x for x in client.get(f"{PREFIX}/status", headers=admin_headers).json()
                   if x["id"] == cfg["id"])
        assert row["index_incomplete"] is True

    def test_status_reports_unresolved_group_members(self, client, admin_headers, monkeypatch, tmp_path):
        """成员登记名解析不到时 sync 仍 rc=0：状态行必须带出 missingRepos，
        否则界面只看得见“跨库链接 0”，会当成跨库已完成。"""
        from app import kb_group
        monkeypatch.setattr(kb_group, "gitnexus_home_dir", lambda: tmp_path / "gn-home")
        meta = tmp_path / "gn-home" / "groups" / "g1" / "meta.json"
        meta.parent.mkdir(parents=True, exist_ok=True)
        meta.write_text(json.dumps({"missingRepos": ["gm1"]}), encoding="utf-8")
        cfg = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                          json=_create_payload(name="gm1", group_name="g1"),
                          headers=admin_headers).json()
        row = next(x for x in client.get(f"{PREFIX}/status", headers=admin_headers).json()
                   if x["id"] == cfg["id"])
        assert row["group_missing"] == ["gm1"]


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

    # 删任务不清检出 = 磁盘只涨不降（实测遗留过一整个 clone）。
    # 只清平台托管目录（data_dir/checkouts 下），外部检出是开发者的仓库，一律保留。
    def test_delete_purges_managed_checkout(self, client, admin_headers, monkeypatch, tmp_path):
        from tools import kb_pipeline
        data_dir = tmp_path / "kb"
        managed = data_dir / "checkouts" / "ck-del"
        (managed / ".gitnexus").mkdir(parents=True)
        (managed / ".gitnexus" / "meta.json").write_text("{}", encoding="utf-8")
        monkeypatch.setattr(kb_pipeline, "_kb_data_dir", lambda: data_dir)

        cfg = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                          json=_create_payload(name="ck-del"), headers=admin_headers).json()
        r = client.delete(f"{PREFIX}/repos/{cfg['id']}", headers=admin_headers)
        assert r.json()["checkout_purge"] == "removed"
        assert not managed.exists()

    def test_delete_purges_readonly_git_objects(self, client, admin_headers, monkeypatch, tmp_path):
        """git 把 pack/idx/commit-graph 写成只读，Windows 删只读文件会 EACCES：
        ignore_errors 会默默漏掉整个 .git（实测 174MB pack 留在盘上）。"""
        import os
        import stat
        from tools import kb_pipeline
        data_dir = tmp_path / "kb"
        pack = data_dir / "checkouts" / "ro-ck" / ".git" / "objects" / "pack"
        pack.mkdir(parents=True)
        f = pack / "pack-abc.pack"
        f.write_bytes(b"x")
        f.chmod(stat.S_IREAD)          # 只读，模拟 git pack 文件属性
        monkeypatch.setattr(kb_pipeline, "_kb_data_dir", lambda: data_dir)

        cfg = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                          json=_create_payload(name="ro-ck"), headers=admin_headers).json()
        res = client.delete(f"{PREFIX}/repos/{cfg['id']}", headers=admin_headers).json()
        assert res["checkout_purge"] == "removed", os.listdir(pack) if pack.exists() else "gone"
        assert not (data_dir / "checkouts" / "ro-ck").exists()

    def test_delete_keeps_external_checkout(self, client, admin_headers, monkeypatch, tmp_path):
        from tools import kb_pipeline
        monkeypatch.setattr(kb_pipeline, "_kb_data_dir", lambda: tmp_path / "kb")
        outside = tmp_path / "my-own-repo"
        outside.mkdir()
        (outside / "keep.txt").write_text("x", encoding="utf-8")

        cfg = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                          json=_create_payload(name="ext", checkout_dir=str(outside)),
                          headers=admin_headers).json()
        r = client.delete(f"{PREFIX}/repos/{cfg['id']}", headers=admin_headers)
        assert r.json()["checkout_purge"] == "external_kept"
        assert outside.is_dir()

    def test_delete_prunes_dangling_registry_entry(self, client, admin_headers, monkeypatch, tmp_path):
        """托管检出被删后，平台 GITNEXUS_HOME 里的条目会悬空（gitnexus 无 unregister），
        group sync 会一直试图跟已消失的仓建跨库链接，所以删除必须顺带剪掉。"""
        from app import gitnexus_home
        from app.config import settings
        data = tmp_path / "kb"
        (data / "checkouts").mkdir(parents=True)
        home = tmp_path / "gn-home"
        home.mkdir()
        (home / "registry.json").write_text(json.dumps([
            {"name": "ghost", "path": str(data / "checkouts" / "ghost")},
            {"name": "dev", "path": r"D:\project\agent-builder"},
        ]), encoding="utf-8")
        monkeypatch.setattr(settings, "kb_data_dir", str(data))
        monkeypatch.setattr(gitnexus_home, "gitnexus_home_dir", lambda: home)

        cfg = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                          json=_create_payload(name="ghost"), headers=admin_headers).json()
        res = client.delete(f"{PREFIX}/repos/{cfg['id']}", headers=admin_headers).json()
        assert res["registry_pruned"] == 1
        left = json.loads((home / "registry.json").read_text(encoding="utf-8"))
        assert [e["name"] for e in left] == ["dev"]

    def test_delete_removes_run_logs(self, client, admin_headers, monkeypatch, tmp_path, db):
        """run 行被删后，它的 .jsonl 再无归属（按 id 命名、没地方反查）→ 孤儿垃圾，要跟着清。"""
        from app import models as m
        from tools import kb_pipeline
        data = tmp_path / "kb"
        (data / "checkouts").mkdir(parents=True)
        monkeypatch.setattr(kb_pipeline, "_kb_data_dir", lambda: data)
        log = data / "logs" / "run-1.jsonl"
        log.parent.mkdir(parents=True)
        log.write_text('{"level":"INFO"}\n', encoding="utf-8")

        cfg = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                          json=_create_payload(name="logs"), headers=admin_headers).json()
        db.add(m.KBRunRecord(repo_id=cfg["id"], status="success", log_path=str(log)))
        db.commit()

        res = client.delete(f"{PREFIX}/repos/{cfg['id']}", headers=admin_headers).json()
        assert res["logs_removed"] == 1
        assert not log.exists()

    def test_delete_removes_group_dir_only_when_last_member_gone(self, client, admin_headers,
                                                                  monkeypatch, tmp_path):
        """组里最后一个成员被删 → 组目录（bridge/meta）是残留派生物，不清则下次同名组直接复用它。"""
        from app import gitnexus_home
        from tools import kb_pipeline
        data = tmp_path / "kb"
        (data / "checkouts").mkdir(parents=True)
        monkeypatch.setattr(kb_pipeline, "_kb_data_dir", lambda: data)
        home = tmp_path / "gn-home"
        for g in ("g1", "g2"):
            (home / "groups" / g).mkdir(parents=True)
            (home / "groups" / g / "group.yaml").write_text(f"name: {g}\n", encoding="utf-8")
        monkeypatch.setattr(gitnexus_home, "gitnexus_home_dir", lambda: home)

        solo = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                           json=_create_payload(name="solo", group_name="g1"),
                           headers=admin_headers).json()
        kept = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                           json=_create_payload(name="mate-a", repo_url="git@e:x/a.git", group_name="g2"),
                           headers=admin_headers).json()
        mate = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                           json=_create_payload(name="mate-b", repo_url="git@e:x/b.git", group_name="g2"),
                           headers=admin_headers).json()

        first = client.delete(f"{PREFIX}/repos/{mate['id']}", headers=admin_headers).json()
        assert first["group_dir"] == ""                       # g2 还剩 mate-a，组目录不得动
        assert (home / "groups" / "g2").is_dir()
        last = client.delete(f"{PREFIX}/repos/{kept['id']}", headers=admin_headers).json()
        assert last["group_dir"] == "removed"
        assert not (home / "groups" / "g2").exists()
        gone = client.delete(f"{PREFIX}/repos/{solo['id']}", headers=admin_headers).json()
        assert gone["group_dir"] == "removed"
        assert not (home / "groups" / "g1").exists()

    def test_purge_never_touches_managed_root_itself(self, monkeypatch, tmp_path, db):
        """误把 checkout_dir 配成 checkouts 根目录时不得把兄弟仓全删了。"""
        from app import models as m
        from tools import kb_pipeline
        data_dir = tmp_path / "kb"
        root = data_dir / "checkouts"
        (root / "victim").mkdir(parents=True)
        monkeypatch.setattr(kb_pipeline, "_kb_data_dir", lambda: data_dir)
        cfg = m.KBRepoConfig(name="evil", repo_url="git@example.com:x/y.git", branch="main",
                             creator="测试", checkout_dir=str(root))
        assert kb_pipeline.purge_managed_checkout(cfg) == "external_kept"
        assert (root / "victim").is_dir()

    def test_purge_reports_absent_without_dir(self, monkeypatch, tmp_path):
        from app import models as m
        from tools import kb_pipeline
        monkeypatch.setattr(kb_pipeline, "_kb_data_dir", lambda: tmp_path / "kb")
        cfg = m.KBRepoConfig(name="never-cloned", repo_url="git@example.com:x/y.git",
                             branch="main", creator="测试", checkout_dir="")
        assert kb_pipeline.purge_managed_checkout(cfg) == "absent"


class TestRepoUrlValidation:
    """#3 仓库地址：自由填写但需为合法 git 克隆地址。"""

    def test_https_url_accepted(self, client, admin_headers):
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                        json=_create_payload(name="httpsrepo", repo_url="https://gitlab.com/a/b.git"),
                        headers=admin_headers)
        assert r.status_code == 200, r.text

    def test_custom_name_and_url_accepted(self, client, admin_headers):
        # 脱离目录：自定义名称 + 任意 git 地址均可创建
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                        json=_create_payload(name="my-own-repo",
                                             repo_url="git@git.internal:team/secret.git",
                                             branch="develop"),
                        headers=admin_headers)
        assert r.status_code == 200, r.text
        cfg = r.json()
        assert cfg["name"] == "my-own-repo" and cfg["branch"] == "develop"

    def test_non_git_url_rejected(self, client, admin_headers):
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                        json=_create_payload(name="badurl", repo_url="/local/path/only"),
                        headers=admin_headers)
        assert r.status_code == 422


class TestEmbeddingModelSelection:
    """#2 按仓选择平台 embedding 模型：仅 embedding 类型可用，None 回落全局。"""

    def test_create_with_valid_embedding_model(self, client, admin_headers, db):
        emb = _make_model(db, model_type="embedding", model_name="bge-m3")
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                        json=_create_payload(name="withemb", embedding_model_id=emb.id),
                        headers=admin_headers)
        assert r.status_code == 200, r.text
        assert r.json()["embedding_model_id"] == emb.id

    def test_create_with_llm_model_rejected(self, client, admin_headers, db):
        llm = _make_model(db, model_type="LLM", model_name="gpt")
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                        json=_create_payload(name="wrongemb", embedding_model_id=llm.id),
                        headers=admin_headers)
        assert r.status_code == 422

    def test_create_without_model_id_ok(self, client, admin_headers):
        # 允许 embedding_model_id 缺省（回落全局 settings / 本地 ONNX）
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                        json=_create_payload(name="noembid"), headers=admin_headers)
        assert r.status_code == 200, r.text
        assert r.json()["embedding_model_id"] is None


class TestCronPassthrough:
    """#4 定时同步：create/update 透传 enabled/cron_hour/cron_minute。"""

    def test_create_carries_cron_fields(self, client, admin_headers):
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                        json=_create_payload(name="cronrepo", enabled=True,
                                             cron_hour=5, cron_minute=30),
                        headers=admin_headers)
        assert r.status_code == 200, r.text
        cfg = r.json()
        assert cfg["enabled"] is True and cfg["cron_hour"] == 5 and cfg["cron_minute"] == 30

    def test_create_disabled_no_cron(self, client, admin_headers):
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                        json=_create_payload(name="offrepo", enabled=False),
                        headers=admin_headers)
        assert r.status_code == 200, r.text
        assert r.json()["enabled"] is False

    def test_update_changes_cron_and_enabled(self, client, admin_headers):
        cfg = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                          json=_create_payload(name="upd", cron_hour=3, cron_minute=0),
                          headers=admin_headers).json()
        r = client.put(f"{PREFIX}/repos/{cfg['id']}",
                       json={"enabled": False, "cron_hour": 7, "cron_minute": 15},
                       headers=admin_headers)
        assert r.status_code == 200, r.text
        out = r.json()
        assert out["enabled"] is False and out["cron_hour"] == 7 and out["cron_minute"] == 15

    def test_status_row_exposes_cron_and_scheduling(self, client, admin_headers, tmp_path):
        cfg = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                          json=_create_payload(name="stcr", cron_hour=4, cron_minute=20,
                                               checkout_dir=str(tmp_path / "ck")),
                          headers=admin_headers).json()
        row = next(x for x in client.get(f"{PREFIX}/status", headers=admin_headers).json()
                   if x["id"] == cfg["id"])
        for key in ("enabled", "cron_hour", "cron_minute", "embeddings_enabled",
                    "embedding_model_id", "cross_repo", "repo_url", "last_group_sync"):
            assert key in row
        assert row["cron_hour"] == 4 and row["cron_minute"] == 20


class TestGroupEndpoints:
    """#1 命名跨库组：GET /kb/group 列出各组成员与状态，POST /kb/group/sync 手动重建。"""

    def test_get_group_shape(self, client, admin_headers, db, monkeypatch):
        from app import kb_group
        from app import models as m
        db.add(m.KBRepoConfig(name="g1", repo_url="git@e:x/y.git", cross_repo=1, group_name="kb-all"))
        db.add(m.KBRepoConfig(name="g2", repo_url="git@e:x/y.git", cross_repo=1, group_name="kb-other"))
        db.add(m.KBRepoConfig(name="g3", repo_url="git@e:x/y.git", cross_repo=0, group_name="kb-all"))
        db.commit()
        monkeypatch.setattr(kb_group, "group_state", lambda g: {"group": g, "exists": False})
        monkeypatch.setattr(kb_group, "is_indexed", lambda cfg: cfg.name == "g1")
        r = client.get(f"{PREFIX}/group", headers=admin_headers)
        assert r.status_code == 200
        groups = {g["group"]: g for g in r.json()["groups"]}
        # 两个命名组均列出；每组建 cross_repo=1 成员（g3 被排除）
        assert set(groups) == {"kb-all", "kb-other"}
        assert [mm["name"] for mm in groups["kb-all"]["members"]] == ["g1"]
        assert groups["kb-all"]["members"][0]["indexed"] is True
        assert groups["kb-all"]["exists"] is False

    def test_sync_invokes_group_sync(self, client, admin_headers, db, monkeypatch):
        from app import kb_group
        from app import models as m
        from app.routers import knowledge_base as kb_router
        db.add(m.KBRepoConfig(name="g1", repo_url="git@e:x/y.git", cross_repo=1, group_name="kb-all", creator="潘李超"))
        db.commit()
        called = {}

        def fake_sync(db_, group_name, log=None):
            called["group"] = group_name
            return {"group": group_name, "members": 1, "synced": 1, "links": 3}
        monkeypatch.setattr(kb_group, "sync_group", fake_sync)

        class _Handle:
            def log(self, *args, **kwargs):
                pass

            def emit(self, *args, **kwargs):
                pass

        # 组同步已改为后台任务：测试里同步执行，避免线程与清场竞态
        monkeypatch.setattr(kb_router, "start_callable_task",
                            lambda task_id, fn: fn(_Handle()))
        r = client.post(f"{PREFIX}/group/sync", headers=admin_headers)
        assert r.status_code == 200
        assert r.json().get("task_id")
        assert called.get("group") == "kb-all"

    def test_sync_permission_denied_for_non_member(self, client, user_headers, db):
        from app import models as m
        # 有命名跨库组成员但创建者不是当前 user（白军强），普通用户无权
        db.add(m.KBRepoConfig(name="owned-by-other", repo_url="git@e:x/y.git",
                              cross_repo=1, group_name="kb-all", creator="潘李超"))
        db.commit()
        r = client.post(f"{PREFIX}/group/sync", headers=user_headers)
        assert r.status_code == 403

    def test_group_settings_written_to_all_members(self, client, admin_headers, db, monkeypatch):
        """跨库组在列表里折叠成一行，组级共享设置（同步周期）必须一次写到组内全部成员。"""
        from app import models as m
        ids = []
        for name in ("gs1", "gs2"):
            row = m.KBRepoConfig(name=name, repo_url=f"git@e:x/{name}.git", cross_repo=1,
                                 group_name="kb-set", enabled=1, cron_hour=3, cron_minute=0)
            db.add(row)
            ids.append(row)
        db.commit()
        ids = [row.id for row in ids]
        from tools import kb_scheduler
        called = []
        monkeypatch.setattr(kb_scheduler.KBGraphScheduler, "add_job",
                            lambda self, job_id, **kw: called.append(job_id))
        r = client.put(f"{PREFIX}/group/settings", params={"group": "kb-set"},
                       json={"schedule_mode": "interval", "interval_minutes": 90,
                             "enabled": True, "include_pro": False},
                       headers=admin_headers)
        assert r.status_code == 200, r.text
        assert {x["name"] for x in r.json()["updated"]} == {"gs1", "gs2"}
        rows = {x["name"]: x for x in client.get(f"{PREFIX}/status", headers=admin_headers).json()}
        for name in ("gs1", "gs2"):
            assert rows[name]["schedule_mode"] == "interval"
            assert rows[name]["interval_minutes"] == 90
            assert rows[name]["include_pro"] is False
        # 两个成员都要重挂定时（只改一个就会出现半组旧周期）
        assert called == [f"kb_index_{ids[0]}", f"kb_index_{ids[1]}"]

    def test_group_settings_unknown_group_404(self, client, admin_headers):
        r = client.put(f"{PREFIX}/group/settings", params={"group": "no-such-group"},
                       json={"cron_hour": 1}, headers=admin_headers)
        assert r.status_code == 404

    def test_group_settings_permission_denied_for_non_member(self, client, user_headers, db):
        from app import models as m
        db.add(m.KBRepoConfig(name="gs-other", repo_url="git@e:x/y.git",
                              cross_repo=1, group_name="kb-set2", creator="潘李超"))
        db.commit()
        r = client.put(f"{PREFIX}/group/settings", params={"group": "kb-set2"},
                       json={"cron_hour": 5}, headers=user_headers)
        assert r.status_code == 403


class TestBatchCreate:
    """批量多选建任务（#1）：同组建命名跨库组、重名跳过不阻断、非法地址逐项失败。"""

    def _item(self, name, **kw):
        body = {"name": name, "repo_url": "git@e:x/y.git", "branch": "main",
                "include_pro": True, "embeddings_enabled": False}
        body.update(kw)
        return body

    def test_batch_named_group_dedup_and_failures(self, client, admin_headers):
        r = client.post(f"{PREFIX}/repos/batch", json={
            "run_now": False,
            "items": [
                self._item("A", group_name="kb-g1", repo_url="git@e:x/one.git"),
                self._item("B", group_name="kb-g1", repo_url="git@e:x/two.git"),
                self._item("A", group_name="kb-g1", repo_url="git@e:x/three.git"),  # 重名 → skipped
                # 同组同仓 → 登记名撞车，逐项失败（不阻断整批）
                self._item("C", group_name="kb-g1", repo_url="git@e:x/ONE.git"),
                self._item("D", group_name="kb-g1", repo_url="/local/only"),  # 非法地址 → failed
            ],
        }, headers=admin_headers)
        assert r.status_code == 200, r.text
        data = r.json()
        assert sorted(c["name"] for c in data["created"]) == ["A", "B"]
        assert data["skipped"] == ["A"]
        assert sorted(f["name"] for f in data["failed"]) == ["C", "D"]
        assert "同一仓库" in next(f["error"] for f in data["failed"] if f["name"] == "C")
        # 创建项 cross_repo 由命名组驱动
        assert all(c["cross_repo"] is True and c["group_name"] == "kb-g1" for c in data["created"])
        # GET group 按命名组枚举成员
        groups = {g["group"]: g for g in client.get(f"{PREFIX}/group", headers=admin_headers).json()["groups"]}
        assert sorted(mm["name"] for mm in groups["kb-g1"]["members"]) == ["A", "B"]

    def test_batch_single_repo_no_group(self, client, admin_headers):
        r = client.post(f"{PREFIX}/repos/batch", json={
            "run_now": False, "items": [self._item("solo", group_name="", cross_repo=False)],
        }, headers=admin_headers)
        cfg = r.json()["created"][0]
        assert cfg["group_name"] == "" and cfg["cross_repo"] is False
        assert client.get(f"{PREFIX}/group", headers=admin_headers).json()["groups"] == []

    def test_same_repo_two_aliases_coexist(self, client, admin_headers):
        """#2：同一仓库两个别名（单库 + 跨库）共存。"""
        r = client.post(f"{PREFIX}/repos/batch", json={"run_now": False, "items": [
            self._item("repoA", repo_url="git@e:x/same.git", group_name=""),
            self._item("repoA-x", repo_url="git@e:x/same.git", group_name="kb-g1"),
        ]}, headers=admin_headers)
        created = {c["name"]: c for c in r.json()["created"]}
        assert created["repoA"]["repo_url"] == created["repoA-x"]["repo_url"] == "git@e:x/same.git"
        assert created["repoA"]["cross_repo"] is False      # 同库单库任务
        assert created["repoA-x"]["cross_repo"] is True      # 同库跨库任务

    def test_same_repo_aliases_use_own_managed_checkouts(self, client, admin_headers, monkeypatch, tmp_path):
        """同仓多任务：不填检出目录时各自一份托管检出（= 各自 git clone），互不干扰。

        服务器部署上不存在“本地现成代码”，新任务必须自己 clone；两个任务共用一份
        检出时并发 analyze 会写坏同一个 .gitnexus，因此目录必须分开。
        """
        from app import config as app_config, kb_group
        monkeypatch.setattr(app_config.settings, "kb_data_dir", str(tmp_path / "kb"))
        for name in ("repoA", "repoA-x"):
            client.post(f"{PREFIX}/repos", params={"run_now": "false"}, json={
                "name": name, "repo_url": "git@e:x/same.git", "branch": "main", "enabled": False,
            }, headers=admin_headers)
        rows = {c["name"]: c for c in client.get(f"{PREFIX}/repos", headers=admin_headers).json()}
        dirs = [kb_group.resolve_checkout(rows[n]["name"], rows[n]["checkout_dir"])
                for n in ("repoA", "repoA-x")]
        assert all(not (rows[n]["checkout_dir"] or "").strip() for n in ("repoA", "repoA-x"))
        assert len(set(dirs)) == 2, "同一仓的两个任务不得共用一份检出"
        managed_root = tmp_path / "kb" / "checkouts"
        assert all(d.is_relative_to(managed_root) for d in dirs), "均落在 data/kb 下"


class TestSharedCheckoutGuard:
    """两个任务解析到同一检出目录 = 并发写坏同一份图谱，建/改时拒绝。"""

    def test_create_same_external_dir_rejected(self, client, admin_headers, monkeypatch, tmp_path):
        from app import config as app_config
        monkeypatch.setattr(app_config.settings, "kb_data_dir", str(tmp_path / "kb"))
        shared = str(tmp_path / "workdir")
        r1 = client.post(f"{PREFIX}/repos", params={"run_now": "false"}, json={
            "name": "a1", "repo_url": "git@e:x/same.git", "branch": "main",
            "checkout_dir": shared, "enabled": False,
        }, headers=admin_headers)
        assert r1.status_code == 200, r1.text
        r2 = client.post(f"{PREFIX}/repos", params={"run_now": "false"}, json={
            "name": "a2", "repo_url": "git@e:x/same.git", "branch": "dev",
            "checkout_dir": shared, "enabled": False,
        }, headers=admin_headers)
        assert r2.status_code == 409
        assert "a1" in r2.json()["detail"]

    def test_same_managed_alias_not_a_conflict(self, client, admin_headers, monkeypatch, tmp_path):
        """未指外部目录时，同仓不同别名自然分到不同子目录 → 应放行。"""
        from app import config as app_config
        monkeypatch.setattr(app_config.settings, "kb_data_dir", str(tmp_path / "kb"))
        for name in ("b1", "b2"):
            r = client.post(f"{PREFIX}/repos", params={"run_now": "false"}, json={
                "name": name, "repo_url": "git@e:x/same.git", "branch": "main", "enabled": False,
            }, headers=admin_headers)
            assert r.status_code == 200, r.text

    def test_update_into_conflict_rejected_and_self_ok(self, client, admin_headers, monkeypatch, tmp_path):
        from app import config as app_config
        monkeypatch.setattr(app_config.settings, "kb_data_dir", str(tmp_path / "kb"))
        shared = str(tmp_path / "workdir")
        ids = {}
        for name in ("c1", "c2"):
            r = client.post(f"{PREFIX}/repos", params={"run_now": "false"}, json={
                "name": name, "repo_url": "git@e:x/same.git", "branch": "main",
                "checkout_dir": shared if name == "c1" else "", "enabled": False,
            }, headers=admin_headers)
            ids[name] = r.json()["id"]
        # 把 c2 指到 c1 的目录 → 拒
        bad = client.put(f"{PREFIX}/repos/{ids['c2']}", json={"checkout_dir": shared},
                         headers=admin_headers)
        assert bad.status_code == 409
        # c1 自身重新保存同一目录 → 不得误判自己
        ok = client.put(f"{PREFIX}/repos/{ids['c1']}", json={"checkout_dir": shared},
                        headers=admin_headers)
        assert ok.status_code == 200, ok.text
        assert ok.json()["checkout_dir"] == shared


class TestSameRepoInOneGroup:
    """同一仓两个别名进同一跨库组：gitnexus 登记名只有一份，成员无法区分→ 建/改时拒。"""

    URL = "git@e:x/org/pdf2text.git"

    def _create(self, client, headers, name, group, url=None):
        return client.post(f"{PREFIX}/repos", params={"run_now": "false"}, json={
            "name": name, "repo_url": url or self.URL, "branch": "main",
            "group_name": group, "enabled": False}, headers=headers)

    def test_second_alias_in_same_group_rejected(self, client, admin_headers):
        assert self._create(client, admin_headers, "p2t-main", "g1").status_code == 200
        r = self._create(client, admin_headers, "p2t-dev", "g1")
        assert r.status_code == 409
        assert "p2t-main" in r.json()["detail"]

    def test_same_repo_in_different_groups_allowed(self, client, admin_headers):
        assert self._create(client, admin_headers, "p2t-main", "g1").status_code == 200
        assert self._create(client, admin_headers, "p2t-dev", "g2").status_code == 200

    def test_same_repo_without_group_allowed(self, client, admin_headers):
        assert self._create(client, admin_headers, "p2t-main", "").status_code == 200
        assert self._create(client, admin_headers, "p2t-dev", "").status_code == 200

    def test_moving_into_a_group_that_already_has_the_repo_rejected(self, client, admin_headers):
        cid = self._create(client, admin_headers, "p2t-main", "g1").json()["id"]
        solo = self._create(client, admin_headers, "p2t-dev", "").json()["id"]
        r = client.put(f"{PREFIX}/repos/{solo}", json={"group_name": "g1"}, headers=admin_headers)
        assert r.status_code == 409
        assert client.put(f"{PREFIX}/repos/{cid}", json={"branch": "dev"},
                          headers=admin_headers).status_code == 200

    def test_repo_identity_covers_url_shapes(self):
        from app.routers.knowledge_base import _repo_identity
        assert _repo_identity("git@e.com:org/pdf2text.git") == "pdf2text"
        assert _repo_identity("https://e.com/org/pdf2text.git/") == "pdf2text"
        assert _repo_identity("https://e.com/org/PDF2TEXT") == "pdf2text"
        assert _repo_identity("") == ""


class TestIntervalSchedule:
    """#3：定时支持每天(daily)或每隔 N 分钟(interval)。"""

    def test_interval_persisted_and_in_status(self, client, admin_headers):
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                        json=_create_payload(name="iv", schedule_mode="interval",
                                             interval_minutes=30, enabled=True), headers=admin_headers)
        assert r.status_code == 200, r.text
        cfg = r.json()
        assert cfg["schedule_mode"] == "interval" and cfg["interval_minutes"] == 30
        row = next(x for x in client.get(f"{PREFIX}/status", headers=admin_headers).json()
                   if x["id"] == cfg["id"])
        assert row["schedule_mode"] == "interval" and row["interval_minutes"] == 30

    def test_daily_default(self, client, admin_headers):
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"},
                        json=_create_payload(name="dy", cron_hour=5, cron_minute=15), headers=admin_headers)
        cfg = r.json()
        assert cfg["schedule_mode"] == "daily" and cfg["interval_minutes"] == 0
        assert cfg["cron_hour"] == 5 and cfg["cron_minute"] == 15

    def test_scheduler_uses_interval_trigger(self, monkeypatch):
        from tools.kb_scheduler import KBGraphScheduler
        from apscheduler.triggers.interval import IntervalTrigger
        from apscheduler.triggers.cron import CronTrigger
        captured = {}

        class FakeSched:
            def add_job(self, *a, **kw):
                captured["trigger"] = kw["trigger"]
                return None
            def remove_job(self, jid):
                return None
        s = KBGraphScheduler()
        monkeypatch.setattr(s, "scheduler", FakeSched())
        s.add_job("j", 1, 3, 0, schedule_mode="interval", interval_minutes=30)
        assert isinstance(captured["trigger"], IntervalTrigger)
        s.add_job("j", 1, 3, 0, schedule_mode="daily", interval_minutes=30)
        assert isinstance(captured["trigger"], CronTrigger)
        # 非法间隔降级 daily
        s.add_job("j", 1, 3, 0, schedule_mode="interval", interval_minutes=0)
        assert isinstance(captured["trigger"], CronTrigger)

    def test_restart_does_not_reset_interval_countdown(self):
        """重启/改配置后按 last_run + interval 续上，而不是从当下重新数一个完整间隔。"""
        from datetime import datetime, timedelta
        from tools.kb_scheduler import _interval_next_run
        now = datetime.now()
        last = (now - timedelta(minutes=30)).isoformat(timespec="seconds")

        nxt = _interval_next_run(last, 1440, 2)

        assert nxt is not None
        # 24h 周期才走了 30 分钟 → 下一次还差 ~23.5h；旧行为会重置成整整 24h
        assert abs((nxt - now) - timedelta(minutes=1410)) < timedelta(seconds=5)

    def test_overdue_interval_catches_up_soon_but_staggered(self):
        """已越过计划点：错峰到 15 分钟内补跑，不立刻多仓并发拉起（155 内存教训）。"""
        from datetime import datetime, timedelta
        from tools.kb_scheduler import _interval_next_run
        now = datetime.now()
        last = (now - timedelta(days=3)).isoformat(timespec="seconds")

        nxt = _interval_next_run(last, 1440, 7)

        assert nxt is not None
        assert now < nxt <= now + timedelta(minutes=16)

    def test_interval_without_last_run_starts_from_now(self):
        """新仓/旧数据没有基准 → 不传 next_run_time，交给 APScheduler 正常起算。"""
        from tools.kb_scheduler import _interval_next_run
        assert _interval_next_run("", 1440, 2) is None
        assert _interval_next_run("not-a-date", 1440, 2) is None

    def test_add_job_passes_anchor_for_interval(self, monkeypatch):
        from datetime import datetime, timedelta
        from tools.kb_scheduler import KBGraphScheduler
        captured = {}

        class FakeSched:
            def add_job(self, *a, **kw):
                captured.update(kw)
            def remove_job(self, jid):
                return None
        s = KBGraphScheduler()
        monkeypatch.setattr(s, "scheduler", FakeSched())
        last = (datetime.now() - timedelta(minutes=10)).isoformat(timespec="seconds")

        s.add_job("j", 2, 3, 0, schedule_mode="interval", interval_minutes=60,
                  last_run_time=last)
        assert "next_run_time" in captured

        captured.clear()
        s.add_job("j", 2, 3, 0, schedule_mode="daily", interval_minutes=60,
                  last_run_time=last)
        assert "next_run_time" not in captured
