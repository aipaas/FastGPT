# -*- coding: utf-8 -*-
"""代码图谱统一网关（kb_gateway）测试。

不拉起 node 进程：只验平台侧的清单构建、单入口配置回吐、权限与用途说明落库。
node 侧（list_graphs / 按 repo 路由 / 镜像工具）由 mcp/kb-gateway/test/gateway.test.js 覆盖。
"""
import json
import uuid

import pytest

from app import kb_gateway as gw
from app import models as m


def _indexed_repo(db, name=None, **kw):
    """造一个有"已建索引"痕迹的仓（服务目录内含 .gitnexus/meta.json）。"""
    name = name or f"gwtest-{uuid.uuid4().hex[:8]}"
    checkout = kw.pop("checkout_dir", None)
    cfg = m.KBRepoConfig(
        name=name, repo_url="git@example.com:x/y.git", branch=kw.pop("branch", "main"),
        checkout_dir=checkout or "", mcp_enabled=1, **kw)
    db.add(cfg)
    db.commit()
    db.refresh(cfg)
    return cfg


@pytest.fixture()
def runtime(tmp_path, monkeypatch):
    """运行目录/令牌/清单都落到 tmp；status 与 HEAD 探测打桩（不碰真实 data/ 与 git）。"""
    rt = tmp_path / "mcp-runtime"
    monkeypatch.setattr(gw, "_runtime_dir", lambda: rt)
    monkeypatch.setattr(gw, "kb_status_mcp", lambda cfg: "stopped")
    monkeypatch.setattr(gw, "_head_commit", lambda checkout: "head123456")
    return rt


@pytest.fixture()
def indexed_checkout(tmp_path):
    d = tmp_path / "checkout"
    (d / ".gitnexus").mkdir(parents=True)
    (d / ".gitnexus" / "meta.json").write_text(json.dumps({"lastCommit": "abc123"}), encoding="utf-8")
    return d


class TestCatalog:
    def test_only_mcp_enabled_and_indexed(self, db, runtime, indexed_checkout):
        on = _indexed_repo(db, checkout_dir=str(indexed_checkout), branch="release/1.5",
                           scene="1.5 分支客户问题排查", snapshot_status="ready",
                           snapshot_commit="deadbeef99", snapshot_at="2026-11-17 09:00:00")
        off = _indexed_repo(db)                       # mcp_enabled=0
        unindexed = _indexed_repo(db)                  # 开了 MCP 但没有索引
        # off/unindexed 的目录都没有 meta.json（unindexed 显式指到空目录）
        empty = indexed_checkout.parent / "empty"
        empty.mkdir()
        unindexed.checkout_dir = str(empty)
        db.commit()

        catalog = gw.build_catalog(db)
        names = [g["name"] for g in catalog["graphs"]]
        assert on.name in names
        assert off.name not in names and unindexed.name not in names
        row = next(g for g in catalog["graphs"] if g["name"] == on.name)
        assert row["scene"] == "1.5 分支客户问题排查"
        assert row["branch"] == "release/1.5"
        # 网关实际服务的版本取快照 commit（不是构建槽的 last_indexed）
        assert row["indexed_commit"] == "deadbeef99"
        assert row["head_commit"] == "head123456"
        assert row["snapshot"] is True
        assert row["status"] == "stopped"
        assert row["id"] == on.id

        # 落盘的是同一份数据（node 侧热读它）
        written = json.loads((runtime / "catalog.json").read_text(encoding="utf-8"))
        assert [g["name"] for g in written["graphs"]] == names
        # 各仓 bearer 只在盘上给网关进程用，不进接口层由路由剥掉（这里确保盘上有）
        assert "token" in written["graphs"][0]

    def test_no_snapshot_falls_back_to_last_indexed(self, db, runtime, indexed_checkout):
        cfg = _indexed_repo(db, checkout_dir=str(indexed_checkout),
                            last_indexed_commit="cafebabe77", snapshot_status="failed")
        rows = gw.build_catalog(db)["graphs"]
        row = next(g for g in rows if g["name"] == cfg.name)
        assert row["indexed_commit"] == "cafebabe77"
        assert row["snapshot"] is False


class TestConnectionInfo:
    def test_single_entry(self, db, runtime, monkeypatch):
        monkeypatch.setattr(gw, "detect_local_ip", lambda: "")
        st = gw._state(db)
        st.enabled, st.port, st.token, st.status = 1, 4900, "tok-abc", "running"
        db.commit()
        info = gw.connection_info(db, public_base="10.0.0.9", req_host="reqhost")
        servers = json.loads(info["json_config"])["mcpServers"]
        assert list(servers) == ["gitnexus-all"]           # 只有一个入口，不再每仓一条
        assert servers["gitnexus-all"]["url"] == "http://10.0.0.9:4900/mcp"
        assert servers["gitnexus-all"]["headers"]["Authorization"] == "Bearer tok-abc"
        assert info["endpoint"] == "http://10.0.0.9:4900/mcp"
        assert info["server_name"] == "gitnexus-all"


class TestToken:
    def test_reset_writes_file_and_db(self, db, runtime):
        gw._ensure_token(db)
        assert (runtime / "gateway.token").read_text(encoding="utf-8").strip()
        new = gw.reset_token(db)
        assert gw._state(db).token == new
        assert (runtime / "gateway.token").read_text(encoding="utf-8").strip() == new


class TestEndpoints:
    def test_gateway_view_strips_repo_tokens(self, client, db, root_headers, runtime, indexed_checkout):
        cfg = _indexed_repo(db, checkout_dir=str(indexed_checkout), scene="主分支排障",
                            mcp_port=4811, mcp_token="repo-secret")
        res = client.get("/api/kb/mcp/gateway", headers=root_headers)
        assert res.status_code == 200
        body = res.json()
        assert body["server_name"] == "gitnexus-all"
        assert body["global_enabled"] is True
        row = next(g for g in body["graphs"] if g["name"] == cfg.name)
        assert row["scene"] == "主分支排障"
        # 各仓令牌只给网关进程（catalog.json），不回吐浏览器
        assert "token" not in row and "url" not in row

    def test_scene_editable_via_update(self, client, db, root_headers, runtime, indexed_checkout):
        cfg = _indexed_repo(db, checkout_dir=str(indexed_checkout))
        res = client.put(f"/api/kb/repos/{cfg.id}", json={"scene": "线上 1.5 客户问题"},
                         headers=root_headers)
        assert res.status_code == 200
        assert res.json()["scene"] == "线上 1.5 客户问题"
        db.refresh(cfg)
        assert cfg.scene == "线上 1.5 客户问题"
        # PUT 后清单已刷新（网关热读，无需重启）
        written = json.loads((runtime / "catalog.json").read_text(encoding="utf-8"))
        assert next(g for g in written["graphs"] if g["name"] == cfg.name)["scene"] == "线上 1.5 客户问题"

    def test_start_stop_requires_admin(self, client, db, user_headers, runtime):
        assert client.post("/api/kb/mcp/gateway/start", headers=user_headers).status_code == 403
        assert client.post("/api/kb/mcp/gateway/stop", headers=user_headers).status_code == 403


class TestReconcile:
    def test_skips_when_not_enabled(self, db, runtime):
        st = gw._state(db)
        st.enabled = 0
        db.commit()
        summary = gw.reconcile(db)
        assert summary["skipped"] == 1
        assert summary["started"] == 0
