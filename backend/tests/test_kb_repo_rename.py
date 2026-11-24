# -*- coding: utf-8 -*-
"""同步任务别名（PUT /kb/repos/{id} 的 name）——退出 MCP 服务名与盘上布局的唯一来源。

别名不是展示字段：它同时决定平台托管检出 `checkouts/<别名>`、快照槽
`serve/<目录名>`、对外 MCP 服务名 `gitnexus-<别名>` 与跨库组成员键。改名必须是一次
原地迁移，不能只 UPDATE 一行。
"""
import json

import pytest

PREFIX = "/api/kb"


@pytest.fixture()
def kb_dir(tmp_path, monkeypatch):
    from app.config import settings
    data = tmp_path / "kb"
    data.mkdir()
    monkeypatch.setattr(settings, "kb_data_dir", str(data))
    monkeypatch.setattr(settings, "kb_gitnexus_home", "")
    monkeypatch.setattr(settings, "kb_serve_dir", "")
    monkeypatch.setattr(settings, "kb_serve_gitnexus_home", "")
    return data


def _mk(db, name, **kw):
    from app import models as m
    cfg = m.KBRepoConfig(name=name, repo_url="git@e:x/y.git", branch="main",
                         creator="潘李超", **kw)
    db.add(cfg)
    db.commit()
    db.refresh(cfg)
    return cfg


def test_rename_migrates_checkout_snapshot_and_registry(client, admin_headers, db, kb_dir):
    from app import kb_serve
    from app.gitnexus_home import gitnexus_home_dir, read_registry, write_registry_at

    cfg = _mk(db, "old-a")
    old_dir = kb_dir / "checkouts" / "old-a"
    (old_dir / ".gitnexus").mkdir(parents=True)
    (old_dir / ".gitnexus" / "meta.json").write_text(
        json.dumps({"lastCommit": "abc123"}), encoding="utf-8")
    write_registry_at(gitnexus_home_dir(), [{
        "name": "agent-builder", "path": str(old_dir),
        "storagePath": str(old_dir / ".gitnexus"),
    }])
    old_slot = kb_serve.serve_root() / "old-a"
    (old_slot / ".gitnexus").mkdir(parents=True)
    (old_slot / ".gitnexus" / "lbug").write_bytes(b"graph")
    (old_slot / ".gitnexus" / "meta.json").write_text(
        json.dumps({"repoPath": str(old_slot), "lastCommit": "abc123"}), encoding="utf-8")

    r = client.put(f"{PREFIX}/repos/{cfg.id}", json={"name": "new-a"}, headers=admin_headers)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["name"] == "new-a"
    # MCP 服务名 = gitnexus-<别名>：改名后客户端配置的 key 也要换
    assert out["mcp_name"] == "gitnexus-new-a"

    new_dir = kb_dir / "checkouts" / "new-a"
    assert not old_dir.exists()
    assert (new_dir / ".gitnexus" / "meta.json").is_file()
    # 快照槽跟着目录名走，且内部 repoPath 指回新槽（旧路径会让网关读空气）
    new_slot = kb_serve.serve_root() / "new-a"
    assert not old_slot.exists()
    meta = json.loads((new_slot / ".gitnexus" / "meta.json").read_text(encoding="utf-8"))
    assert meta["repoPath"] == str(new_slot)
    # 构建注册表路径同步改写，否则 group sync / 服务视图解析不到该仓
    entries = read_registry()
    assert entries[0]["path"] == str(new_dir)
    assert entries[0]["storagePath"] == str(new_dir / ".gitnexus")


def test_rename_external_checkout_keeps_directory(client, admin_headers, db, kb_dir, tmp_path):
    external = tmp_path / "dev-repo"
    (external / ".gitnexus").mkdir(parents=True)
    cfg = _mk(db, "ext-old", checkout_dir=str(external))

    r = client.put(f"{PREFIX}/repos/{cfg.id}", json={"name": "ext-new"}, headers=admin_headers)
    assert r.status_code == 200, r.text
    assert r.json()["name"] == "ext-new"
    assert external.is_dir(), "外部开发者仓不能被平台改名/搬走"
    assert not (kb_dir / "checkouts" / "ext-new").exists()


def test_rename_rewrites_group_member_key(client, admin_headers, db, kb_dir):
    from app.gitnexus_home import gitnexus_home_dir
    group_file = gitnexus_home_dir() / "groups" / "kb-g" / "group.yaml"
    group_file.parent.mkdir(parents=True)
    group_file.write_text(
        "version: 1\nname: kb-g\nrepos:\n  old-g: repo-g\nlinks: []\n", encoding="utf-8")
    cfg = _mk(db, "old-g", group_name="kb-g", cross_repo=1)

    r = client.put(f"{PREFIX}/repos/{cfg.id}", json={"name": "new-g"}, headers=admin_headers)
    assert r.status_code == 200, r.text
    text = group_file.read_text(encoding="utf-8")
    assert "  new-g: repo-g" in text
    assert "  old-g:" not in text


def test_rename_rejects_duplicate_alias(client, admin_headers, db, kb_dir):
    _mk(db, "taken")
    cfg = _mk(db, "mine")
    r = client.put(f"{PREFIX}/repos/{cfg.id}", json={"name": "taken"}, headers=admin_headers)
    assert r.status_code == 409
    assert "占用" in r.json()["detail"]


def test_rename_rejects_path_separator(client, admin_headers, db, kb_dir):
    cfg = _mk(db, "safe-name")
    r = client.put(f"{PREFIX}/repos/{cfg.id}", json={"name": "a/b"}, headers=admin_headers)
    assert r.status_code == 422


def test_rename_rejects_while_run_active(client, admin_headers, db, kb_dir):
    from app import models as m
    cfg = _mk(db, "busy")
    db.add(m.KBRunRecord(repo_id=cfg.id, trigger="manual", status="running",
                         phase="analyze", mode="auto"))
    db.commit()
    r = client.put(f"{PREFIX}/repos/{cfg.id}", json={"name": "busy-2"}, headers=admin_headers)
    assert r.status_code == 409
    assert "运行中" in r.json()["detail"]


def test_same_name_is_noop(client, admin_headers, db, kb_dir):
    cfg = _mk(db, "same")
    checkout = kb_dir / "checkouts" / "same"
    checkout.mkdir(parents=True)
    r = client.put(f"{PREFIX}/repos/{cfg.id}", json={"name": "same"}, headers=admin_headers)
    assert r.status_code == 200
    assert checkout.is_dir()


def test_create_rejects_alias_with_colon(client, admin_headers, kb_dir):
    body = {"name": "bad:name", "repo_url": "git@e:x/y.git"}
    r = client.post(f"{PREFIX}/repos", params={"run_now": "false"}, json=body,
                    headers=admin_headers)
    assert r.status_code == 422
