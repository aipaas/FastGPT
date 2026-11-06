# -*- coding: utf-8 -*-
"""gitnexus 解析：PATH 之外的 npm 全局 bin 兜底 + 仓内 run.cjs 回落。

155 的实测背景：uvicorn 被 systemd --user 回收后 PATH 只剩系统目录，gitnexus 装在
~/.npm-global/bin 却 which 不到——新仓库（无 run.cjs）当场报「GitNexus CLI 不可用」，
老仓库悄悄退回 run.cjs 再被 npm exec 的安装确认提示挂死。这里锁住解析行为。
"""
from __future__ import annotations

import os
import stat
import sys
from pathlib import Path

import pytest

from app import gitnexus_cli


def _norm(p) -> str:
    # Windows 上 shutil.which 按 PATHEXT 拼出的扩展名大小写（.EXE）与传入的不一致
    return os.path.normcase(str(p))


def _make_exe(path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return path


@pytest.fixture()
def isolated(monkeypatch, tmp_path):
    """PATH 里什么都没有、npm 全局目录指向临时目录。"""
    monkeypatch.setenv("PATH", str(tmp_path / "empty"))
    monkeypatch.delenv("NPM_CONFIG_PREFIX", raising=False)
    monkeypatch.setattr(gitnexus_cli, "npm_bin_dirs", lambda: (str(tmp_path / "npmbin"),))
    monkeypatch.setattr(gitnexus_cli.settings, "kb_gitnexus_cmd", "gitnexus")
    return tmp_path


def test_which_tool_falls_back_to_npm_prefix(isolated):
    exe = _make_exe(isolated / "npmbin" / ("gitnexus.cmd" if sys.platform == "win32" else "gitnexus"))
    assert _norm(gitnexus_cli.which_tool("gitnexus")) == _norm(exe)


def test_which_tool_does_not_guess_explicit_path(isolated):
    # 配置写死绝对路径时不做兜底：找不到就是没装，不能拿同名程序顶替
    assert gitnexus_cli.which_tool(str(isolated / "missing" / "gitnexus")) == ""


def test_resolve_prefers_global_cli(isolated):
    exe = _make_exe(isolated / "npmbin" / ("gitnexus.cmd" if sys.platform == "win32" else "gitnexus"))
    checkout = isolated / "repo"
    (checkout / ".gitnexus").mkdir(parents=True)
    _make_exe(checkout / ".gitnexus" / "run.cjs")
    base, with_path = gitnexus_cli.resolve_gitnexus(checkout)
    assert [_norm(x) for x in base] == [_norm(exe)] and with_path is True


def test_resolve_falls_back_to_run_cjs(isolated):
    node = _make_exe(isolated / "npmbin" / ("node.exe" if sys.platform == "win32" else "node"))
    checkout = isolated / "repo"
    (checkout / ".gitnexus").mkdir(parents=True)
    runner = checkout / ".gitnexus" / "run.cjs"
    runner.write_text("// stub\n", encoding="utf-8")
    base, with_path = gitnexus_cli.resolve_gitnexus(checkout)
    assert [_norm(x) for x in base] == [_norm(node), _norm(runner)] and with_path is False


def test_resolve_returns_empty_when_unavailable(isolated):
    # 新仓库（检出内没有 run.cjs）且 CLI 未安装 → 空前缀，由调用方报「CLI 不可用」
    _make_exe(isolated / "npmbin" / ("node.exe" if sys.platform == "win32" else "node"))
    checkout = isolated / "fresh-repo"
    checkout.mkdir()
    assert gitnexus_cli.resolve_gitnexus(checkout) == ([], False)


def test_npm_bin_dirs_includes_user_prefix(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    dirs = gitnexus_cli.npm_bin_dirs.__wrapped__()  # 绕过 lru_cache，按当前环境重算
    assert dirs, "至少应给出一个候选目录"
    if sys.platform == "win32":
        assert all(d.lower().endswith(("\\npm", "\\bin")) for d in dirs)
    else:
        assert any(d.endswith("/bin") for d in dirs)
