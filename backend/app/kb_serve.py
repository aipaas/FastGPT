# -*- coding: utf-8 -*-
"""MCP 服务快照槽：analyze 写构建槽，网关只读这一份自洽拷贝（读写分离）。

为什么不能让网关在构建期间继续读同一本库（代码级理由）：
gitnexus 的只读打开链路 `core/lbug/pool-adapter.openReadOnlyDatabase`（MCP 检索正走它）
带三类会动写者文件的恢复动作 —— preflight 把 ≤4KiB 的孤儿 WAL `rename` 走、open 失败再
quarantine 一次、shadow replay 不成立时干脆**以可写模式打开库**；而 `analyze.lock` 的注释
写明它只给写路径加互斥（"gives the write path an exclusive lock"），读者不在锁范围内。
于是"构建时网关也开着"= 每次查询都在赌能不能改掉写者的中间态，155 上实测一小时内
read-only preflight 命中孤儿 WAL 10 次。唯一安全的形态是让读者读另一份不被写的副本。

不变式：
- 构建槽 `checkouts/<dir>` 的唯一写者是 analyze；快照槽 `serve/<dir>` 只被本模块整体替换。
- 快照只在 analyze 干净收尾后产出：`lbug.wal` / `lbug.shadow` / `lbug.checkpoint.*` 一律
  不进快照（带着它们等于把写者的中间态交给读侧 replay），`.gitnexus` 只取服务所需产物。
- 快照内的 `repoPath`、`storagePath` 与 serve 侧注册表的 `path`/`storagePath` 必须指向
  **快照槽**：meta 里固化的是构建槽的绝对路径，不改写会让网关顺着 repoPath 回读构建槽
  （隔离即失效）；`storagePath` 不改则网关启动时的存储归属校验判为 foreign，该仓被静默
  踢出 `list_repos`（详见 `_rewrite_repo_paths`）。
- 切换用 staging + rename：读侧任意时刻看到的可能是一整份旧图谱或一整份新图谱，绝不会是
  半份。目录替换有毫秒级"路径暂不存在"窗口，只影响这一瞬间新起的连接，不产生半态。

已知边界（本模块不隔离的部分）：
- serve HOME 的注册表与 groups 只在发布快照时刷新，因此快照视图最多落后一次构建；
- 若检出内含嵌套仓库，其 `gitdir:` 已一并改写；但 git 引用（refs/HEAD）是拷贝瞬间的快照，
  MCP 里依赖 git 实况的工具（如 detect_changes）读的是那份历史，不随构建槽 fetch 变化。
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import time
from contextlib import contextmanager
from pathlib import Path

try:
    import fcntl            # POSIX 跨进程文件锁；Windows 开发机无此模块
except ImportError:  # pragma: no cover - 仅非 POSIX
    fcntl = None

from .config import settings
from .gitnexus_home import gitnexus_home_dir, read_registry_at, write_registry_at

logger = logging.getLogger(__name__)

# .gitnexus 下进快照的服务所需产物：图谱本体 + 索引元信息 + 子进程兜底 runner。
# 其余（parse-cache / parsedfile-cache / parse-rebuild.* / graph-csv / WAL 与 shadow 等
# 写侧中间态）是 analyze 的增量基线，只读服务用不到，且带过去会把写者语义泄进快照。
_GRAPH_KEEP_FILES = ("lbug", "meta.json", "gitnexus.json", "run.cjs")
# 按分支分槽的索引把图谱放在 branches/<slug>/ 下，形态与根目录一致，须一并保留
_GRAPH_KEEP_DIRS = ("branches",)
# 快照里要把绝对路径改写到快照槽的字段（相对每个 .gitnexus 目录）
_PATH_FIELDS_FILES = ("meta.json", "gitnexus.json")
# 元信息里承载绝对路径的键：repoPath 是网关回读构建槽的入口，storagePath 是 gitnexus
# 校验“这份存储归谁”的凭据（storage-resolver.inspectStoragePath → state=owned）。
_PATH_FIELD_KEYS = ("repoPath", "storagePath")
# 快照预算兜底余量：staging + 新槽 + 尚未挪走的旧快照同时在盘，除此之外再给盘上别的东西留 2GB
SNAPSHOT_MIN_FREE_MARGIN = 2 * 1024 ** 3


class ServeError(RuntimeError):
    """快照发布失败：kind 沿用流水线既有归类（disk|analyzer|registry|publish）。"""

    def __init__(self, kind: str, message: str):
        super().__init__(message)
        self.kind = kind


# ---------------------------------------------------------------- 路径


def serve_root() -> Path:
    raw = (settings.kb_serve_dir or "").strip()
    if raw:
        return Path(raw).expanduser().resolve()
    return Path(settings.kb_data_dir).expanduser().resolve() / "serve"


def serve_home_dir() -> Path:
    raw = (settings.kb_serve_gitnexus_home or "").strip()
    if raw:
        return Path(raw).expanduser().resolve()
    return Path(settings.kb_data_dir).expanduser().resolve() / "gitnexus-home-serve"


def serve_home_env() -> dict[str, str]:
    serve_home_dir().mkdir(parents=True, exist_ok=True)
    return {"GITNEXUS_HOME": str(serve_home_dir())}


def build_root() -> Path:
    return Path(settings.kb_data_dir).expanduser().resolve() / "checkouts"


def build_checkout_dir(cfg) -> Path:
    """与 kb_pipeline / kb_mcp_manager 同规则：显式目录优先，否则数据目录下 checkouts/<name>。"""
    if (cfg.checkout_dir or "").strip():
        return Path(cfg.checkout_dir).expanduser().resolve()
    return build_root() / cfg.name


def slot_dir(cfg) -> Path:
    """快照槽目录：按构建槽**目录名**落位（不是别名）。

    注册表条目只有 path、没有别名，按目录名映射才能让 serve 注册表从 path 反推回槽位；
    平台本就禁止两个任务共用一个检出目录（_checkout_conflict），故目录名足够唯一。
    """
    return serve_root() / Path(build_checkout_dir(cfg)).name


def staging_dir(cfg) -> Path:
    return serve_root() / f"{Path(build_checkout_dir(cfg)).name}.staging"


def prev_dir(cfg) -> Path:
    return serve_root() / f"{Path(build_checkout_dir(cfg)).name}.prev"


def slot_ready(path: Path) -> bool:
    """槽位是否是一份可服务的图谱（图谱本体 + 元信息都在）。"""
    return (path / ".gitnexus" / "lbug").exists() and (
        path / ".gitnexus" / "meta.json").exists()


def has_snapshot(cfg) -> bool:
    if not settings.kb_serve_enabled:
        return False
    return slot_ready(slot_dir(cfg))


def serving_dir(cfg) -> Path:
    """网关该在哪个目录起：有快照=快照槽；无快照=构建槽（首轮索引前/快照从未成功时）。"""
    if settings.kb_serve_enabled:
        slot = slot_dir(cfg)
        if slot_ready(slot):
            return slot
    return build_checkout_dir(cfg)


def serving_home_env(cfg) -> dict[str, str]:
    """与 serving_dir 配套的 GITNEXUS_HOME：快照槽配 serve 注册表，构建槽配构建注册表。

    两者必须成对切换 —— 注册表里的 path 指向哪一侧，网关就得在哪一侧的 HOME 下起，
    否则跨库组成员会解析到另一侧的检出。
    """
    if settings.kb_serve_enabled and slot_ready(slot_dir(cfg)):
        return serve_home_env()
    from .gitnexus_home import gitnexus_home_env
    return gitnexus_home_env()


def is_serving_snapshot(cfg) -> bool:
    return settings.kb_serve_enabled and slot_ready(slot_dir(cfg))


# ---------------------------------------------------------------- 拷贝与体积


def _keep_in_graph_dir(names: list[str]) -> set[str]:
    return {n for n in names if n in _GRAPH_KEEP_FILES or n in _GRAPH_KEEP_DIRS}


def _is_graph_dir_name(name: str) -> bool:
    return name == ".gitnexus"


def snapshot_footprint(checkout: Path) -> int:
    """一次快照将实际占用的字节数：与工作树同规则遍历，.gitnexus 只算保留项。

    必须与 _ignore_graph_scratch 同口径，否则磁盘预算会按整检出（含 783MB 解析缓存）
    虚高、或漏掉 1.9GB 图谱本体而虚低 —— 两者都会让"×2 峰值"的判断失真。
    """
    total = 0
    for root, dirs, files in os.walk(checkout, followlinks=False):
        here = Path(root)
        if _is_graph_dir_name(here.name):
            dirs[:] = [d for d in dirs if d in _GRAPH_KEEP_DIRS]
            keep = _keep_in_graph_dir(files)
            for f in files:
                if f not in keep:
                    continue
                try:
                    total += (here / f).stat().st_size
                except OSError:
                    pass
            continue
        for f in files:
            try:
                total += (here / f).stat().st_size
            except OSError:
                pass
    return total


def disk_free(path: Path) -> int:
    """目标盘剩余字节：包一层便于测试替换，不必去 monkeypatch stdlib。"""
    return shutil.disk_usage(path).free


def snapshot_reserve(checkout: Path) -> int:
    """一次快照将占用的磁盘峰值（staging + 新槽同时在盘 ≈ 2×，再加兜底余量）。

    流水线在 git_sync 后就拿它做闸门：analyze 动辄一小时，不在这里早失败，就会在
    跑完之后才卡在发布快照那一步，整轮索引白做。
    """
    return snapshot_footprint(checkout) * 2 + SNAPSHOT_MIN_FREE_MARGIN


def _ignore_graph_scratch(src: str, names: list[str]) -> set[str]:
    """.gitnexus 只留服务所需产物；其它目录（工作树/.git）全部保留。"""
    if not _is_graph_dir_name(Path(src).name):
        return set()
    keep = _keep_in_graph_dir(names)
    return {n for n in names if n not in keep}


def _rebase_field(value: str, old_root: str, new_root: str) -> str:
    """把一处绝对路径从构建槽前缀改到快照槽前缀（带分隔符判断，不做裸前缀替换）。"""
    if not old_root or not isinstance(value, str):
        return value
    old = old_root.rstrip("/\\")
    v = value.rstrip("/\\")
    if not old or not v.startswith(old):
        return value
    rest = value[len(old):]
    if rest and rest[0] not in "/\\":
        return value            # /x/repo-a 不是 /x/repo-a-2 的前缀
    return new_root + rest


def _rewrite_repo_paths(root: Path, old_repo_path: str, new_repo_path: str) -> int:
    """把快照内 meta.json / gitnexus.json 的绝对路径改到快照槽（含 branches/<slug>/）。

    两个键都得改，缺一个都会被 gitnexus 静默踢出 MCP 视图：

    - `repoPath`：网关顺着它回读构建槽，读写又撞回同一本库（隔离白做）。
    - `storagePath`：gitnexus ≥1.6.11 的 analyze 会把它写成 `<构建槽>/.gitnexus` 的绝对
      路径。网关启动时按「元信息归属」校验注册表条目（`inspectStoragePath`，要求
      state=owned）：元信息里的 storagePath 与注册表条目的 storagePath（快照槽）不一致
      → state=foreign → 该仓既不出现在 `list_repos`，`repo=<name>` 的调用也直接报
      “not available”，且**没有任何报错日志落到平台运行日志里**。1.6.12 实测复现：
      只改 repoPath → foreign；两个都改（或两者都不存在，老版本形态）→ owned。
    """
    rewritten = 0
    targets = [root / ".gitnexus"]
    branches = root / ".gitnexus" / "branches"
    if branches.is_dir():
        targets += [p for p in branches.iterdir() if p.is_dir()]
    for d in targets:
        for name in _PATH_FIELDS_FILES:
            f = d / name
            if not f.is_file():
                continue
            try:
                data = json.loads(f.read_text(encoding="utf-8"))
            except Exception:
                continue
            if not isinstance(data, dict) or "repoPath" not in data:
                continue
            changed = False
            for key in _PATH_FIELD_KEYS:
                cur = data.get(key)
                if not isinstance(cur, str) or not cur:
                    continue
                if key == "repoPath":
                    new_val = new_repo_path
                    if cur == new_val:
                        continue
                else:
                    new_val = _rebase_field(cur, old_repo_path, new_repo_path)
                    if new_val == cur:
                        continue
                data[key] = new_val
                changed = True
            if not changed:
                continue
            tmp = d / f"{name}.tmp"
            try:
                tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2),
                               encoding="utf-8")
                os.replace(tmp, f)
                rewritten += 1
            except OSError as exc:
                logger.warning("[kb-serve] 改写 %s 失败: %s", f, exc)
                try:
                    tmp.unlink()
                except OSError:
                    pass
    return rewritten


def _rebase_gitlinks(root: Path, old_prefix: str, new_prefix: str) -> int:
    """把快照内 gitlink（`.git` 文本文件里的 gitdir:）指回快照自己的 .git。

    嵌套仓库的 `.git` 是文本文件，内容是**构建槽**的绝对路径；不改写则快照里的 git 类
    操作会跑回构建槽的对象库，与"读一份不被写的副本"相违。
    """
    if not old_prefix or old_prefix == new_prefix:
        return 0
    fixed = 0
    for dirpath, _dirs, files in os.walk(root):
        if ".git" not in files:
            continue
        marker = Path(dirpath) / ".git"
        try:
            text = marker.read_text(encoding="utf-8")
        except OSError:
            continue
        if not text.startswith("gitdir:"):
            continue          # 目录形态的 .git 不会出现在 files 里，这里只处理文本 gitlink
        new_text = text.replace(old_prefix, new_prefix)
        if new_text == text:
            continue
        try:
            marker.write_text(new_text, encoding="utf-8")
            fixed += 1
        except OSError:
            pass
    return fixed


def relocate_snapshot(slot: Path, old_slot: Path) -> int:
    """快照槽改名后原地修路径：repoPath 指回新槽，storagePath 与嵌套仓库 gitlink 从旧槽前缀改到新槽。

    发布时这几处被写成"槽的绝对路径"（见 publish_snapshot），槽目录改名后不改写，
    网关会顺着 meta.json 回读一个已不存在的路径、把该仓判为 foreign，或在 git 类工具里跑飞。
    """
    new_slot = Path(slot)
    old = Path(old_slot)
    if new_slot == old:
        return 0
    count = _rewrite_repo_paths(new_slot, str(old), str(new_slot))
    count += _rebase_gitlinks(new_slot, str(old), str(new_slot))
    return count


def _move_aside(src: Path, dst: Path) -> None:
    """把 src 整体挪成 dst（dst 已存在则先删）：同父目录内 rename，POSIX 下原子。"""
    if dst.exists():
        shutil.rmtree(dst, ignore_errors=True)
    os.rename(src, dst)


def _swap_into_slot(slot: Path, staging: Path, prev: Path) -> None:
    """staging 上位、旧快照挪到 prev（或按需直接删）。

    Windows 上 os.rename 换不动已存在的目录，退化为"旧快照先删/挪走再改名"，与 POSIX
    同构（只是少一次原子性，开发机上没有并发读者）。
    """
    if slot.exists():
        if settings.kb_serve_keep_prev:
            _move_aside(slot, prev)
        else:
            shutil.rmtree(slot, ignore_errors=True)
    os.rename(staging, slot)


# ---------------------------------------------------------------- 注册表 / 跨库组


@contextmanager
def _serve_meta_lock():
    """串行化 serve 注册表与跨库组的刷新。

    多仓并发发布时，两份“从磁盘扫当前就绪槽”再整本覆写的注册表会丢条目（后写者可能在
    前者换入新槽之前就读了）→ 某个仓仍不在服务视图里，直到它下次发布。锁只盖住“读-改-写”
    这一段，不盖拷贝（分钟级），因此不拖慢发布。非 POSIX 无 fcntl → 不加锁（并发流水线只在
    Linux 部署上发生）。
    """
    if fcntl is None:
        yield
        return
    lock = serve_root() / ".meta.lock"
    fd = -1
    try:
        lock.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(str(lock), os.O_CREAT | os.O_RDWR, 0o644)
        fcntl.flock(fd, fcntl.LOCK_EX)
    except OSError as exc:
        logger.warning("[kb-serve] 服务视图锁不可用，本次不加锁: %s", exc)
        if fd >= 0:
            os.close(fd)
        fd = -1
    try:
        yield
    finally:
        if fd >= 0:
            try:
                fcntl.flock(fd, fcntl.LOCK_UN)
            finally:
                os.close(fd)


def _refresh_serve_view() -> tuple[dict, int]:
    """重建 serve 注册表 + 同步跨库组（串行化下执行），返回 (registry 统计, 组数)。"""
    with _serve_meta_lock():
        reg = rebuild_serve_registry()
        groups = sync_serve_groups()
    return reg, groups


def refresh_serve_view() -> tuple[dict, int]:
    """公开入口：改名等非发布场景也可以按构建侧现状重建 serve 视图。"""
    return _refresh_serve_view()


def rebuild_serve_registry() -> dict:
    """从构建注册表 derive 出 serve 注册表：只收录已有可用快照的条目，path 改到快照槽。

    没快照的仓不进 serve 视图（它还没被构建过，网关也就无从服务），而不是留一条指向
    构建槽的条目 —— 留了就等于把该仓的查询重新变成与 analyze 共写同一本库。
    """
    entries = read_registry_at(gitnexus_home_dir())
    root = serve_root()
    out: list[dict] = []
    dropped: list[str] = []
    dups: list[str] = []
    repaired: list[str] = []
    seen: dict[str, str] = {}
    for e in entries:
        name = str(e.get("name") or "")
        raw_path = str(e.get("path") or "")
        if not name or not raw_path:
            continue
        slot = root / Path(raw_path).name
        if not slot_ready(slot):
            dropped.append(name)
            continue
        if name in seen:
            # 同一登记名两条（例如两个分支的检出目录同名）：serve 侧无法区分，丢后者并说清楚
            logger.warning("[kb-serve] 注册表重名 %s（%s 与 %s），后者被丢弃",
                           name, seen[name], raw_path)
            dups.append(name)
            continue
        seen[name] = raw_path
        # 旧快照自愈：修复本缺陷前发布的槽里，元信息仍带着构建槽的绝对路径
        # （storagePath 尤其致命，见 _rewrite_repo_paths）。发布路径已改，但盘上
        # 已落地的槽不会因为一次代码更新就变好；这里在重建注册表时顺手改掉，
        # 免得“必须等这个仓下次真重建索引”才恢复可见。
        if _rewrite_repo_paths(slot, raw_path, str(slot)):
            repaired.append(name)
        item = dict(e)
        item["path"] = str(slot)
        item["storagePath"] = str(slot / ".gitnexus")
        out.append(item)
    write_registry_at(serve_home_dir(), out)
    if repaired:
        logger.info("[kb-serve] 旧快照元信息已改写到快照槽：%s", "、".join(repaired))
    return {"kept": len(out), "dropped": dropped, "dups": dups, "repaired": repaired}


def sync_serve_groups() -> int:
    """把构建侧 groups/（group.yaml + bridge.lbug + contracts.json + meta.json）喂给 serve HOME。

    跨库产物按登记名索引成员（实测 bridge.lbug / contracts.json 内不含检出绝对路径），
    所以整份复制即可，成员路径由 serve 注册表解析。逐文件"临时名 + replace"落位，
    避免读者打开到半份 bridge。
    """
    src_root = gitnexus_home_dir() / "groups"
    dst_root = serve_home_dir() / "groups"
    dst_root.mkdir(parents=True, exist_ok=True)
    groups = 0
    # 构建侧一个组也没有时也要往下走：直接 return 会把 serve 侧的僵尸组留着，
    # 而 group_list 还会把它报成一个能用、实则成员早已消失的组。
    members = sorted(p for p in src_root.iterdir() if p.is_dir()) if src_root.is_dir() else []
    for g in members:
        dst = dst_root / g.name
        dst.mkdir(parents=True, exist_ok=True)
        for f in g.iterdir():
            if not f.is_file():
                continue
            tmp = dst / f"{f.name}.tmp"
            try:
                shutil.copy2(f, tmp)
                os.replace(tmp, dst / f.name)
            except OSError as exc:
                logger.warning("[kb-serve] 复制 group 文件 %s 失败: %s", f, exc)
                try:
                    tmp.unlink()
                except OSError:
                    pass
        groups += 1
    # 构建侧已不存在的组，serve 侧同步删掉：留着就是一具还会被 group_list 报出的僵尸组
    for stale in sorted(p for p in dst_root.iterdir() if p.is_dir()):
        if not (src_root / stale.name).is_dir():
            shutil.rmtree(stale, ignore_errors=True)
    return groups


# ---------------------------------------------------------------- 对外主入口


def publish_snapshot(cfg, log=None, on_heartbeat=None) -> dict:
    """构建槽 → 快照槽的一次完整发布：拷贝、改写路径、原子换、刷新注册表与组。

    返回 {bytes, seconds, commit, slot, ...}。失败抛 ServeError，由流水线记 WARN 并保留
    旧快照（旧快照仍在位 = 网关继续服务上一版，这正是本模块存在的意义）。
    """
    def _log(level: str, msg: str) -> None:
        if log is not None:
            try:
                log.log(level, msg)
            except Exception:
                pass

    checkout = build_checkout_dir(cfg)
    graph = checkout / ".gitnexus" / "lbug"
    if not graph.is_file():
        raise ServeError("analyzer", f"构建槽无图谱，跳过快照：{graph}")

    root = serve_root()
    staging = staging_dir(cfg)
    slot = slot_dir(cfg)
    prev = prev_dir(cfg)

    need = snapshot_footprint(checkout)
    disk_base = root.parent if root.parent.exists() else Path(".")
    free = disk_free(disk_base)
    # staging 与新槽同时在盘（加上尚未挪走的旧快照），峰值约 2× 快照
    reserve = snapshot_reserve(checkout)
    if free < reserve:
        raise ServeError("disk",
                         f"快照需预留 {reserve / 1024 ** 3:.1f}GB（峰值≈{need / 1024 ** 3:.1f}GB×2），"
                         f"磁盘只剩 {free / 1024 ** 3:.1f}GB")

    started = time.monotonic()
    root.mkdir(parents=True, exist_ok=True)
    if staging.exists():
        shutil.rmtree(staging, ignore_errors=True)   # 上次中断的残留，不可信

    _log("INFO", f"[kb-serve] 快照拷贝开始 {checkout.name} → {staging.name}"
                 f"（约 {need / 1024 ** 3:.1f}GB，不含 .gitnexus 解析缓存）")
    try:
        shutil.copytree(checkout, staging, symlinks=True, ignore=_ignore_graph_scratch)
    except Exception as exc:
        shutil.rmtree(staging, ignore_errors=True)
        raise ServeError("disk", f"快照拷贝失败：{exc}") from exc
    if on_heartbeat:
        on_heartbeat()

    if not slot_ready(staging):
        shutil.rmtree(staging, ignore_errors=True)
        raise ServeError("analyzer", "快照缺 lbug/meta.json，拷贝结果不可信")

    rewritten = _rewrite_repo_paths(staging, str(checkout), str(slot))
    rebased = _rebase_gitlinks(staging, str(checkout), str(slot))
    _swap_into_slot(slot, staging, prev)
    if on_heartbeat:
        on_heartbeat()

    reg, groups = _refresh_serve_view()
    # 被丢弃的两类都进运行日志：“没进服务视图”与“重名只留一个”都会让跨库组成员数与
    # 预期不一致，只写 logger 用户看不见，就成了又一种静默失效。
    if reg["dropped"]:
        _log("WARN", f"[kb-serve] {len(reg['dropped'])} 个仓尚无快照，未进入服务视图："
                    f"{'、'.join(reg['dropped'])}")
    if reg["dups"]:
        _log("WARN", f"[kb-serve] 服务注册表重名已去重：{'、'.join(reg['dups'])}")

    commit = ""
    try:
        commit = str(json.loads((slot / ".gitnexus" / "meta.json").read_text(
            encoding="utf-8")).get("lastCommit") or "")
    except Exception:
        pass

    out_bytes = _snapshot_bytes(slot)
    summary = {"bytes": out_bytes, "seconds": round(time.monotonic() - started, 1),
               "commit": commit, "slot": str(slot), "repoPathRewritten": rewritten,
               "gitlinksRebased": rebased, "registryKept": reg["kept"],
               "registryDropped": len(reg["dropped"]), "registryDups": len(reg["dups"]),
               "registryRepaired": len(reg.get("repaired") or []),
               "groups": groups, "prevKept": prev.exists()}
    if reg.get("repaired"):
        _log("INFO", f"[kb-serve] 旧快照元信息已改写到快照槽（否则网关会把它们判为"
                     f"foreign 而静默从 MCP 视图移除）：{'、'.join(reg['repaired'])}")
    _log("INFO", f"[kb-serve] 快照就绪 slot={slot.name} commit={commit[:9]} "
                 f"{out_bytes / 1024 ** 3:.1f}GB 耗时 {summary['seconds']}s "
                 f"repoPath 改写 {rewritten} 处 gitlink 改写 {rebased} 处 "
                 f"serve 注册表 {reg['kept']} 条（{len(reg['dropped'])} 条无快照未入视图）"
                 f"组 {groups} 个{'，上一版保留可回滚' if prev.exists() else ''}")
    return summary


def _snapshot_bytes(slot: Path) -> int:
    """已落地快照的实际体积（按同一保留规则算，避免把历史 .prev 计入）。"""
    return snapshot_footprint(slot)


def drop_snapshots_for_checkout(checkout_dir: str | Path) -> bool:
    """删任务时连带清掉它的快照槽 + serve 注册表条目（否则会留下指向空气的可收养条目）。

    构建侧删检出后 gitnexus_home.prune_dangling 只剪构建注册表；serve 视图靠目录存在性
    重建，所以这里要主动删槽 + 重建注册表，否则组里会挂着一个已消失成员。
    """
    name = Path(checkout_dir).name
    if not name:
        return False
    removed = False
    for p in (serve_root() / name, serve_root() / f"{name}.prev",
              serve_root() / f"{name}.staging"):
        if p.exists():
            shutil.rmtree(p, ignore_errors=True)
            removed = True
    if removed:
        _refresh_serve_view()
    return removed
