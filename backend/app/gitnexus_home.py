"""KB 专属 GITNEXUS_HOME：把平台 gitnexus 状态（全局注册表 + groups）与开发者
本地 ~/.gitnexus 隔离，规避同名仓登记冲突（group sync 的
"Multiple registered repos are named X"），KB 数据全量落在 kb_data_dir 内。

所有 gitnexus 子进程（analyze / index / group / mcp 网关）统一带本模块的 env；
漏一处即两本注册表分叉，视为缺陷。
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from .config import settings


def gitnexus_home_dir() -> Path:
    raw = (settings.kb_gitnexus_home or "").strip()
    if raw:
        return Path(raw).expanduser().resolve()
    return Path(settings.kb_data_dir).expanduser().resolve() / "gitnexus-home"


def gitnexus_home_env() -> dict[str, str]:
    gitnexus_home_dir().mkdir(parents=True, exist_ok=True)
    return {"GITNEXUS_HOME": str(gitnexus_home_dir())}


def _norm(path: str) -> str:
    return os.path.normcase(os.path.normpath(path or ""))


def read_registry_at(home: str | Path) -> list[dict]:
    """指定 HOME 的注册表条目（serve 快照有自己的一本注册表，故按目录参数化）。

    含 dict 之外的脏行则过滤；文件缺失/坏 JSON 返回空。
    """
    f = Path(home) / "registry.json"
    try:
        data = json.loads(f.read_text(encoding="utf-8"))
    except Exception:
        return []
    if not isinstance(data, list):
        return []
    return [e for e in data if isinstance(e, dict)]


def write_registry_at(home: str | Path, entries: list[dict]) -> None:
    """整本覆写指定 HOME 的注册表（临时文件 + replace，不对外抛异常即写入失败可见）。

    HOME 不存在则建：serve 侧首次发布快照时目录还是空的。
    """
    d = Path(home)
    d.mkdir(parents=True, exist_ok=True)
    f = d / "registry.json"
    tmp = f.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(entries, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, f)


def read_registry() -> list[dict]:
    """平台注册表条目（含 dict 之外的脏行则过滤）；文件缺失/坏 JSON 返回空。"""
    return read_registry_at(gitnexus_home_dir())


def registered_name(checkout: str | Path) -> str:
    """按检出目录反查 gitnexus 实际登记名，查不到返回空串。

    登记名是 gitnexus 从 git remote 推的（如 pdf2text），不等于别名/目录名。拿错名字
    去 group add，组里就是一个解析不到的成员（sync 记进 missingRepos，跨库链接静默为 0）。
    """
    target = _norm(str(checkout))
    for entry in read_registry():
        if _norm(str(entry.get("path") or "")) == target:
            return str(entry.get("name") or "")
    return ""


def name_holders(name: str) -> list[str]:
    """同一登记名下已登记的检出路径（>1 即名字歧义）。"""
    want = (name or "").strip()
    if not want:
        return []
    return [str(e.get("path") or "") for e in read_registry()
            if str(e.get("name") or "") == want]


def prune_dangling(managed_root: str | Path) -> int:
    """删掉“检出已不在盘上”的注册表条目，返回清理条数。

    删同步任务会把托管检出一起清掉，而 gitnexus 没有 unregister 命令：不剪则
    平台注册表只增不减，group sync 会一直尝试跟一个已消失的仓建跨库链接。
    只动 managed_root（平台自己的 checkouts 目录）下的条目；外部开发者仓的登记
    一律保留。写入走临时文件 + replace，与其他 gitnexus 子进程并发时不会写出半份
    JSON（真的抢写输了也只会多一条“下次 analyze 重新登记”，注册本身是幂等的）。
    """
    f = gitnexus_home_dir() / "registry.json"
    try:
        data = json.loads(f.read_text(encoding="utf-8"))
    except Exception:
        return 0
    if not isinstance(data, list):
        return 0

    root = Path(managed_root)
    kept: list[object] = []
    dropped = 0
    for entry in data:
        raw = str(entry.get("path") or "") if isinstance(entry, dict) else ""
        dangling = False
        try:
            candidate = Path(raw) if raw else None
            if candidate is not None and candidate.is_relative_to(root):
                # 空壳目录也算“已不在盘上”：取消 analyze 后紧接着删任务时，_rmtree_hard 有
                # 可能把内容清空却删不掉顶级目录（句柄占用），不剪就是一条指向空气的幽灵登记，
                # 且它与外部检出的同名条目并列时，group sync 会判名字歧义而整组不同步。
                dangling = not candidate.exists() or (
                    candidate.is_dir() and not any(candidate.iterdir()))
        except (OSError, ValueError):
            dangling = False
        if dangling:
            dropped += 1
            continue
        kept.append(entry)
    if not dropped:
        return 0
    tmp = f.with_suffix(".json.tmp")
    try:
        tmp.write_text(json.dumps(kept, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, f)
    except OSError:
        try:
            tmp.unlink()
        except OSError:
            pass
        return 0
    return dropped


def registered_names(exclude_path: str = "") -> list[str]:
    """KB 注册表中的登记名（可排除自身检出）；供“登记名是否已被别的检出占用”判定。"""
    exc = _norm(exclude_path)
    out = []
    for e in read_registry():
        if exc and _norm(str(e.get("path") or "")) == exc:
            continue
        name = str(e.get("name") or "")
        if name:
            out.append(name)
    return out
