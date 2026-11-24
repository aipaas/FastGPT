# -*- coding: utf-8 -*-
"""跨库组改名（POST /kb/group/rename）。

背景：组名就是 GITNEXUS_HOME/groups/<name> 目录名，CLI 只接受
`[A-Za-z0-9][A-Za-z0-9_-]*`。此前建组只校验非空，中文组名能落 DB、
gitnexus 却从未建组 → sync 报错被降级成日志、跨库链接静默为 0。
"""
import pytest

PREFIX = "/api/kb"


def _mk(db, name, group, creator="潘李超"):
    from app import models as m
    cfg = m.KBRepoConfig(name=name, repo_url=f"git@e:x/{name}.git", cross_repo=1,
                         group_name=group, creator=creator)
    db.add(cfg)
    db.commit()
    db.refresh(cfg)
    return cfg


class TestRename:
    def test_renames_all_members_and_cleans_both_dirs(self, client, admin_headers, db, monkeypatch):
        from app import kb_group
        _mk(db, "r1", "1.6.0版本release分支")
        _mk(db, "r2", "1.6.0版本release分支")
        cleaned: list[str] = []
        monkeypatch.setattr(kb_group, "remove_group_artifacts",
                            lambda g: cleaned.append(g) or [f"/home/x/groups/{g}"])

        r = client.post(f"{PREFIX}/group/rename", params={"group": "1.6.0版本release分支"},
                        json={"group_name": "release-1-6-0"}, headers=admin_headers)
        assert r.status_code == 200, r.text
        out = r.json()
        assert out["group"] == "release-1-6-0"
        assert out["previous"] == "1.6.0版本release分支"
        assert out["renamed"] == 2
        # 旧名产物必须清（否则 group list 多一个僵尸组）；目标名残留也清（重建而不是继承）
        assert cleaned == ["1.6.0版本release分支", "release-1-6-0"]
        assert out["removed"] == ["/home/x/groups/1.6.0版本release分支",
                                 "/home/x/groups/release-1-6-0"]

        rows = client.get(f"{PREFIX}/repos", headers=admin_headers).json()
        groups = {x["group_name"] for x in rows}
        assert groups == {"release-1-6-0"}
        assert all(x["cross_repo"] is True for x in rows)

    def test_invalid_new_name_rejected(self, client, admin_headers, db):
        _mk(db, "r1", "kb-ok")
        r = client.post(f"{PREFIX}/group/rename", params={"group": "kb-ok"},
                        json={"group_name": "1.6.0版本"}, headers=admin_headers)
        assert r.status_code == 422
        assert "只能包含字母" in r.json()["detail"]

    def test_target_group_exists_rejected(self, client, admin_headers, db):
        _mk(db, "r1", "kb-a")
        _mk(db, "r2", "kb-b")
        r = client.post(f"{PREFIX}/group/rename", params={"group": "kb-a"},
                        json={"group_name": "kb-b"}, headers=admin_headers)
        assert r.status_code == 409

    def test_unknown_group_404(self, client, admin_headers):
        r = client.post(f"{PREFIX}/group/rename", params={"group": "nope"},
                        json={"group_name": "kb-new"}, headers=admin_headers)
        assert r.status_code == 404

    def test_same_name_is_noop(self, client, admin_headers, db, monkeypatch):
        from app import kb_group
        _mk(db, "r1", "kb-same")
        cleaned: list[str] = []
        monkeypatch.setattr(kb_group, "remove_group_artifacts", lambda g: cleaned.append(g) or [])
        r = client.post(f"{PREFIX}/group/rename", params={"group": "kb-same"},
                        json={"group_name": "kb-same"}, headers=admin_headers)
        assert r.status_code == 200 and r.json()["renamed"] == 0
        assert cleaned == []   # 同名不能把组产物删了

    def test_requires_member_creator(self, client, user_headers, db):
        _mk(db, "r1", "kb-owned", creator="潘李超")
        r = client.post(f"{PREFIX}/group/rename", params={"group": "kb-owned"},
                        json={"group_name": "kb-new"}, headers=user_headers)
        assert r.status_code == 403


    def test_group_list_exposes_name_error(self, client, admin_headers, db, monkeypatch):
        from app import kb_group
        _mk(db, "r1", "1.6.0版本release分支")
        monkeypatch.setattr(kb_group, "group_state", lambda g: {
            "group": g, "exists": False, "name_error": kb_group.group_name_error(g)})
        r = client.get(f"{PREFIX}/group", headers=admin_headers)
        assert r.status_code == 200
        assert "只能包含字母" in r.json()["groups"][0]["name_error"]

    def test_group_state_reports_name_error(self, monkeypatch):
        # 不依赖本机 gitnexus：组名合法性在探测 CLI 之前就能判定
        from app import kb_group
        state = kb_group.group_state("1.6.0版本release分支")
        assert "只能包含字母" in state["name_error"]
        assert state["exists"] is False


class TestGroupNameValidation:
    def test_create_rejects_invalid_group_name(self, client, admin_headers):
        body = {"name": "bad-group", "repo_url": "git@e:x/y.git", "group_name": "中文组"}
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"}, json=body,
                        headers=admin_headers)
        assert r.status_code == 422
        assert "只能包含字母" in r.json()["detail"]

    def test_create_accepts_valid_group_name(self, client, admin_headers):
        body = {"name": "ok-group", "repo_url": "git@e:x/y.git", "group_name": "release-1-6-0"}
        r = client.post(f"{PREFIX}/repos", params={"run_now": "false"}, json=body,
                        headers=admin_headers)
        assert r.status_code == 200, r.text
        assert r.json()["group_name"] == "release-1-6-0"

    def test_update_rejects_rename_to_invalid(self, client, admin_headers, db):
        cfg = _mk(db, "r1", "kb-ok")
        r = client.put(f"{PREFIX}/repos/{cfg.id}", json={"group_name": "中文组"},
                       headers=admin_headers)
        assert r.status_code == 422

    def test_update_keeps_legacy_invalid_group_name(self, client, admin_headers, db):
        # 历史中文组名不应挡住无关编辑（否则用户连分支都改不了），改名走 rename 接口
        cfg = _mk(db, "r1", "1.6.0版本release分支")
        r = client.put(f"{PREFIX}/repos/{cfg.id}", json={"branch": "dev"}, headers=admin_headers)
        assert r.status_code == 200, r.text
        assert r.json()["group_name"] == "1.6.0版本release分支"
