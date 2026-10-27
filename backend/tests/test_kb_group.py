# -*- coding: utf-8 -*-
"""跨仓库索引（GitNexus group，#1）：register_repo / ensure_group / sync_group 命令编排 + DB 回写。

不拉起真实 gitnexus：monkeypatch _run（记录命令序列、返回可控 stdout）与 _gitnexus_base；
检出目录指到 tmp_path，索引状态用 .gitnexus/meta.json 是否存在来造。
"""
import json
from pathlib import Path

import pytest

from app import kb_group
from app import models as m


def make_kb(db, name, cross_repo=1, checkout_dir="", group_name="kb-g1"):
    cfg = m.KBRepoConfig(name=name, repo_url="git@example.com:x/y.git", branch="main",
                         cross_repo=cross_repo, checkout_dir=checkout_dir, group_name=group_name)
    db.add(cfg)
    db.commit()
    db.refresh(cfg)
    return cfg


def _indexed_dir(tmp_path, name):
    d = tmp_path / name
    (d / ".gitnexus").mkdir(parents=True, exist_ok=True)
    (d / ".gitnexus" / "meta.json").write_text(json.dumps({"lastCommit": "abc"}), encoding="utf-8")
    return str(d)


@pytest.fixture()
def stub(monkeypatch):
    """_run 记录调用并按脚本返回；_gitnexus_base 固定为全局 CLI。"""
    calls = []

    def _install(stdout_map=None, default=(0, "", "")):
        def fake_run(args, cwd=None, timeout=600):
            key = " ".join(args[1:3]) if len(args) >= 3 else " ".join(args[1:])
            calls.append(list(args))
            if stdout_map and key in stdout_map:
                return stdout_map[key]
            return default
        monkeypatch.setattr(kb_group, "_run", fake_run)
        monkeypatch.setattr(kb_group, "_gitnexus_base", lambda checkout=None: ["gitnexus"])
        return calls

    return _install


class TestRegisterRepo:
    def test_skips_when_not_indexed(self, db, tmp_path, stub):
        calls = stub()
        cfg = make_kb(db, name="noidx", checkout_dir=str(tmp_path / "missing"))
        assert kb_group.register_repo(cfg) == ""
        assert calls == []  # 未索引不应调用 gitnexus

    def test_indexes_and_returns_registry_name(self, db, tmp_path, stub):
        calls = stub()
        cfg = make_kb(db, name="repo-a", checkout_dir=_indexed_dir(tmp_path, "repo-a"))
        name = kb_group.register_repo(cfg)
        assert name == "repo-a"  # 登记名 = 检出目录 basename
        assert any(cmd[:2] == ["gitnexus", "index"] for cmd in calls)


class TestEnsureGroup:
    def test_creates_when_absent(self, stub):
        calls = stub()  # group list 返回空 → 视为不存在 → create
        kb_group.ensure_group("kb-g1")
        assert ["gitnexus", "group", "list"] in calls
        assert ["gitnexus", "group", "create", "kb-g1"] in calls

    def test_skips_create_when_present(self, stub):
        calls = stub(stdout_map={"group list": (0, "kb-g1", "")})
        kb_group.ensure_group("kb-g1")
        assert not any(c[1:3] == ["group", "create"] for c in calls)


class TestSyncGroup:
    def test_only_named_group_cross_repo_indexed_members(self, db, tmp_path, stub):
        calls = stub()
        a = make_kb(db, name="repo-a", cross_repo=1, group_name="kb-g1", checkout_dir=_indexed_dir(tmp_path, "repo-a"))
        b = make_kb(db, name="repo-b", cross_repo=0, group_name="kb-g1", checkout_dir=_indexed_dir(tmp_path, "repo-b"))
        c = make_kb(db, name="repo-c", cross_repo=1, group_name="kb-g1", checkout_dir=str(tmp_path / "c-not-indexed"))
        e = make_kb(db, name="repo-e", cross_repo=1, group_name="kb-other", checkout_dir=_indexed_dir(tmp_path, "repo-e"))

        result = kb_group.sync_group(db, "kb-g1")

        assert result["members"] == 1        # 只有 a 既属 kb-g1、又是成员且已索引
        assert result["synced"] == 1
        add_cmds = [c0 for c0 in calls if c0[1:3] == ["group", "add"]]
        assert any("repo-a" in cmd for cmd in add_cmds)
        assert not any("repo-b" in cmd for cmd in add_cmds)  # cross_repo=0 排除
        assert not any("repo-c" in cmd for cmd in add_cmds)  # 未索引排除
        assert not any("repo-e" in cmd for cmd in add_cmds)  # 其他命名组排除
        assert any(cmd[1:3] == ["group", "sync"] and "--json" in cmd for cmd in calls)

        db.refresh(a); db.refresh(b); db.refresh(c); db.refresh(e)
        assert a.last_group_sync            # 活跃成员回写时间
        assert not b.last_group_sync
        assert not c.last_group_sync
        assert not e.last_group_sync

    def test_sync_error_is_reported_not_raised(self, db, tmp_path, monkeypatch):
        make_kb(db, name="repo-a", cross_repo=1, group_name="kb-g1", checkout_dir=_indexed_dir(tmp_path, "repo-a"))
        rec = []

        def fake_run(args, cwd=None, timeout=600):
            rec.append(list(args))
            if len(args) >= 3 and args[1:3] == ["group", "sync"]:
                return (1, "", "boom")  # sync 非零退出
            return (0, "", "")
        monkeypatch.setattr(kb_group, "_run", fake_run)
        monkeypatch.setattr(kb_group, "_gitnexus_base", lambda checkout=None: ["gitnexus"])

        result = kb_group.sync_group(db, "kb-g1")  # 不应抛出
        assert result.get("error") == "boom"
        assert any(cmd[1:3] == ["group", "sync"] for cmd in rec)


class TestRegistryNameResolution:
    """登记名由 gitnexus 从 remote 推导（不等于别名）：拿别名去 add 会造出一个解析不到的成员。"""

    def _add_cmds(self, calls):
        return [c for c in calls if c[1:3] == ["group", "add"]]

    def test_group_add_uses_real_registry_name(self, db, tmp_path, stub, monkeypatch):
        calls = stub()
        monkeypatch.setattr(kb_group, "registered_name", lambda checkout: "pdf2text")
        make_kb(db, name="repo-a", checkout_dir=_indexed_dir(tmp_path, "repo-a"))
        kb_group.sync_group(db, "kb-g1")
        add = self._add_cmds(calls)[0]
        assert add[-2] == "repo-a"        # 组内路径（别名）
        assert add[-1] == "pdf2text"      # registryName = 注册表真名

    def test_falls_back_to_basename_when_not_registered(self, db, tmp_path, stub, monkeypatch):
        calls = stub()
        monkeypatch.setattr(kb_group, "registered_name", lambda checkout: "")
        make_kb(db, name="repo-a", checkout_dir=_indexed_dir(tmp_path, "repo-a"))
        kb_group.sync_group(db, "kb-g1")
        assert self._add_cmds(calls)[0][-1] == "repo-a"

    def test_second_member_sharing_registry_name_is_skipped(self, db, tmp_path, stub, monkeypatch):
        """同仓两个别名进同一组：一个登记名只能指一份检出 → 不重复加，并说出 ambiguous。"""
        calls = stub()
        monkeypatch.setattr(kb_group, "registered_name", lambda checkout: "pdf2text")
        make_kb(db, name="branch-main", checkout_dir=_indexed_dir(tmp_path, "branch-main"))
        make_kb(db, name="branch-dev", checkout_dir=_indexed_dir(tmp_path, "branch-dev"))

        result = kb_group.sync_group(db, "kb-g1")

        assert result["synced"] == 1 and result["members"] == 2
        assert result["ambiguous"] == ["branch-dev"]
        assert len(self._add_cmds(calls)) == 1

    def test_distinct_registry_names_both_added(self, db, tmp_path, stub, monkeypatch):
        calls = stub()
        monkeypatch.setattr(kb_group, "registered_name",
                            lambda checkout: Path(str(checkout)).name)
        make_kb(db, name="repo-a", checkout_dir=_indexed_dir(tmp_path, "repo-a"))
        make_kb(db, name="repo-bb", checkout_dir=_indexed_dir(tmp_path, "repo-bb"))
        result = kb_group.sync_group(db, "kb-g1")
        assert result["synced"] == 2 and "ambiguous" not in result
        assert len(self._add_cmds(calls)) == 2

    def test_missing_repos_are_surfaced(self):
        """sync rc=0 但成员未解析（missingRepos）→ 不能当成成功。"""
        assert kb_group._missing_repos('{"links": 0, "missingRepos": ["repo-a"]}') == ["repo-a"]
        assert kb_group._missing_repos("banner\nnot json") == []
        assert kb_group._missing_repos('{"links": 2}') == []


class TestSyncOutputParsing:
    """`group sync --json` 是横幅 + pretty JSON + 尾部 pino 日志行的混排输出。

    旧实现用 rfind("{") 兜底，拿到的是尾部噪声对象；且候选键不含真键 crossLinks ——
    两者叠加把 155 上实测的 35 条跨库链接报成 0（看起来像跨仓能力失效）。
    """

    def _real_shape(self) -> str:
        """按 1.6.11 的真实结构造样本：result 有 contracts/crossLinks/missingRepos。"""
        result = {
            "version": 1,
            "generatedAt": "2026-10-27T06:53:00.513Z",
            "missingRepos": [],
            "unreadableRepos": [],
            "contracts": [{"id": f"c{i}"} for i in range(660)],
            "crossLinks": [{"id": f"l{i}"} for i in range(35)],
        }
        return ("\n  GitNexus Group Sync (1.6.11)\n\n"
                + json.dumps(result, indent=2)
                + '\n{"level":30,"time":1793083983854,"name":"gitnexus","msg":"sync done"}\n')

    def test_real_mixed_output_yields_cross_link_count(self):
        assert kb_group._parse_links(self._real_shape()) == 35

    def test_trailing_pino_line_is_not_taken_as_result(self):
        """尾部 pino 行也是合法 JSON：missingRepos 要取到 sync 结果里那份。"""
        assert kb_group._missing_repos(self._real_shape()) == []
        shaped = self._real_shape().replace('"missingRepos": [],', '"missingRepos": ["repo-a"],')
        assert kb_group._missing_repos(shaped) == ["repo-a"]

    def test_contract_count_is_not_reported_as_links(self):
        """认不出 crossLinks 时宁可报 0，也不把契约数当链接数报出去。"""
        only_contracts = json.dumps({"contracts": [{"id": str(i)} for i in range(660)]})
        assert kb_group._parse_links(only_contracts) == 0

    def test_braces_inside_string_values_do_not_break_scan(self):
        """字符串值里的 { } 不得参与括号配平，否则块边界会切错。"""
        payload = json.dumps({"crossLinks": [{"note": "a { weird } msg"}] * 3}, indent=2)
        blob = "banner\n" + payload + '\n{"level":30,"msg":"tail"}\n'
        assert kb_group._parse_links(blob) == 3

    def test_plain_json_still_parses(self):
        assert kb_group._parse_links('{"crossLinks": 7}') == 7
        assert kb_group._parse_links("banner\nnot json") == 0


class TestGroupStateMissing:
    def test_reports_missing_members_from_group_meta(self, tmp_path, monkeypatch):
        monkeypatch.setattr(kb_group, "_run",
                            lambda args, cwd=None, timeout=600: (0, "kb-g1", ""))
        monkeypatch.setattr(kb_group, "gitnexus_home_dir", lambda: tmp_path)
        meta = tmp_path / "groups" / "kb-g1" / "meta.json"
        meta.parent.mkdir(parents=True, exist_ok=True)
        meta.write_text(json.dumps({"missingRepos": ["repo-a"]}), encoding="utf-8")

        state = kb_group.group_state("kb-g1")

        assert state["exists"] is True
        assert state["missing"] == ["repo-a"]

    def test_missing_absent_when_no_group_files(self, tmp_path, monkeypatch):
        monkeypatch.setattr(kb_group, "_run",
                            lambda args, cwd=None, timeout=600: (0, "kb-g1", ""))
        monkeypatch.setattr(kb_group, "gitnexus_home_dir", lambda: tmp_path)
        assert "missing" not in kb_group.group_state("kb-g1")
