# -*- coding: utf-8 -*-
"""代码知识库同步任务改名：别名是多个布局的唯一来源，改名 = 一次原地迁移。

别名（KBRepoConfig.name）同时决定：
- 平台托管检出目录 `<kb_data_dir>/checkouts/<别名>`（checkout_dir 为空时）；
- 快照槽目录名 `serve/<检出目录名>`（kb_serve 按目录名落位）；
- 对外 MCP 服务名 `gitnexus-<别名>`（kb_mcp_manager.connection_info 现算）；
- 跨库组 `group.yaml` 里的成员键 `<别名>: <gitnexus 注册名>`；
- 运行锁 `locks/<别名>.lock` 与产物目录 `artifacts/<别名>`（后者是历史归档，不迁移）。

本模块只负责盘上迁移（检出目录、快照槽、gitnexus 注册表、group.yaml），DB 行由调用方
在成功后改名并提交。任一步失败都尽量把目录挪回去，避免「DB 是新名、盘上还是旧名」的半态。
"""

from __future__ import annotations

import logging
import os
import shutil
import tempfile
from pathlib import Path

from . import kb_serve
from .gitnexus_home import gitnexus_home_dir, read_registry, write_registry_at

logger = logging.getLogger(__name__)

NAME_MAX = 80


class RenameError(Exception):
    """改名迁移失败：status 供路由层直接映射成 HTTP 状态码。"""

    def __init__(self, message: str, status: int = 409):
        super().__init__(message)
        self.status = status


def clean_name(name: str | None) -> str:
    return (name or "").strip()


def name_error(name: str) -> str:
    """别名合法性；合法返回空串。

    别名要同时当目录名（checkouts/<别名>）与 MCP 服务名（gitnexus-<别名>），所以
    路径分隔符、冒号（group.yaml 的键会歧义）、控制字符、`.`/`..` 必须提前挡住。
    """
    value = clean_name(name)
    if not value:
        return "仓库别名不能为空"
    if len(value) > NAME_MAX:
        return f"仓库别名最长 {NAME_MAX} 个字符"
    if value in (".", "..") or value.startswith("."):
        return "仓库别名不能以点开头（会变成隐藏目录），也不能是 . 或 .."
    if any(ch in value for ch in ("/", "\\", ":")):
        return "仓库别名会被用作检出目录名与 MCP 服务名，不能包含 /、\\ 或 :"
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
        return "仓库别名不能包含控制字符或换行"
    return ""


def _checkout_pair(cfg, new_name: str) -> tuple[Path, Path]:
    """返回 (旧检出目录, 新检出目录)；显式 checkout_dir 时两者相同（外部目录不动）。"""
    old_dir = kb_serve.build_checkout_dir(cfg)
    if (cfg.checkout_dir or "").strip():
        return old_dir, old_dir
    return old_dir, kb_serve.build_root() / new_name


def _move_checkout(old_dir: Path, new_dir: Path, notes: list[str]) -> bool:
    if old_dir == new_dir or not old_dir.exists():
        return False
    if new_dir.exists():
        raise RenameError(
            f"新别名对应的检出目录已存在：{new_dir}（可能是已删除任务留下的）。"
            f"请先清理该目录，或换一个别名")
    try:
        os.rename(old_dir, new_dir)
    except OSError as exc:
        raise RenameError(f"迁移检出目录失败（{old_dir.name} → {new_dir.name}）：{exc}") from exc
    notes.append(f"检出目录已迁移：{old_dir.name} → {new_dir.name}")
    return True


def _move_slot(old_dir: Path, new_dir: Path, notes: list[str]) -> bool:
    """快照槽跟着检出目录名走；staging/prev 是中间态，改名后直接清掉。"""
    root = kb_serve.serve_root()
    old_slot = root / old_dir.name
    new_slot = root / new_dir.name
    moved = False
    if old_slot.exists() and old_slot != new_slot:
        if new_slot.exists():
            raise RenameError(
                f"新别名对应的快照槽已存在：{new_slot}。请先清理该目录，或换一个别名")
        try:
            os.rename(old_slot, new_slot)
        except OSError as exc:
            raise RenameError(f"迁移服务快照失败（{old_slot.name} → {new_slot.name}）：{exc}") from exc
        fixed = kb_serve.relocate_snapshot(new_slot, old_slot)
        moved = True
        notes.append(f"服务快照已迁移：{old_slot.name} → {new_slot.name}"
                     + (f"（改写路径 {fixed} 处）" if fixed else ""))
    for suffix in (".staging", ".prev"):
        leftover = root / f"{old_dir.name}{suffix}"
        if leftover.exists():
            shutil.rmtree(leftover, ignore_errors=True)
    return moved


def _rewrite_registry(old_dir: Path, new_dir: Path, notes: list[str]) -> int:
    """把构建注册表里指向旧检出（含其下嵌套仓）的路径改到新目录。"""
    entries = read_registry()
    changed = 0
    for entry in entries:
        for key in ("path", "storagePath"):
            raw = str(entry.get(key) or "")
            if not raw:
                continue
            try:
                target = Path(raw)
                if target == old_dir or target.is_relative_to(old_dir):
                    entry[key] = str(new_dir / target.relative_to(old_dir))
                    changed += 1
            except (OSError, ValueError):
                continue
    if changed:
        write_registry_at(gitnexus_home_dir(), entries)
        notes.append(f"GitNexus 注册表路径已改写 {changed} 处")
    return changed


def _rename_group_member(group: str, old_name: str, new_name: str) -> bool:
    """组里成员键 `<别名>: <注册名>` 直接改成新别名；做不到就留给随后的 group sync。"""
    if not group:
        return False
    path = gitnexus_home_dir() / "groups" / group / "group.yaml"
    if not path.is_file():
        return False
    try:
        lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
    except OSError:
        return False
    prefix = f"  {old_name}:"
    for index, line in enumerate(lines):
        if line.startswith(prefix):
            lines[index] = f"  {new_name}:" + line[len(prefix):]
            break
    else:
        return False
    try:
        fd, tmp_name = tempfile.mkstemp(prefix="group-", suffix=".tmp", dir=str(path.parent))
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write("".join(lines))
        os.replace(tmp_name, path)
    except OSError as exc:
        logger.warning("[kb-rename] 改写组文件 %s 失败：%s", path, exc)
        try:
            os.unlink(tmp_name)
        except Exception:
            pass
        return False
    return True


def rename_repo(cfg, new_name: str, group: str | None = None) -> dict:
    """把 cfg（DB 行，旧名）在盘上迁移到 new_name；返回变更说明。

    调用方需保证：cfg 尚未改名（用旧名算路径）、没有运行中的流水线、调用后自行改
    cfg.name 并 commit。group 显式给出时用它找 group.yaml（同一次请求里组名也可能在改）。
    失败抛 RenameError，并尽量回滚已完成的目录移动。
    """
    old_name = clean_name(cfg.name)
    new_name = clean_name(new_name)
    notes: list[str] = []
    if not new_name or new_name == old_name:
        return {"notes": notes}

    old_dir, new_dir = _checkout_pair(cfg, new_name)
    moved_checkout = False
    moved_slot = False
    try:
        moved_checkout = _move_checkout(old_dir, new_dir, notes)
        if old_dir != new_dir:
            moved_slot = _move_slot(old_dir, new_dir, notes)
            _rewrite_registry(old_dir, new_dir, notes)
            kb_serve.refresh_serve_view()
        group_name = (cfg.group_name if group is None else group or "").strip()
        if group_name and _rename_group_member(group_name, old_name, new_name):
            notes.append(f"跨库组「{group_name}」的成员键已改为「{new_name}」，建议同步一次重建链接")
    except Exception:
        # 回滚：先挪回槽，再挪回检出，避免留下半迁移目录
        if moved_slot:
            try:
                os.rename(kb_serve.serve_root() / new_dir.name,
                          kb_serve.serve_root() / old_dir.name)
            except OSError:
                pass
        if moved_checkout:
            try:
                os.rename(new_dir, old_dir)
            except OSError:
                pass
        raise
    return {"notes": notes}
