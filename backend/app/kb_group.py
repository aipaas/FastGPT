"""跨仓库索引（GitNexus group：全局注册表 + Contract Registry 跨库链接）。

GitNexus 的跨库能力分两步：
1. `gitnexus index <checkout>` —— 把该仓已有的 .gitnexus/ 索引注册进全局注册表
   （GITNEXUS_HOME），登记名由 gitnexus 从 git remote 推导（别名 repo-a 指向 pdf2text
   时登记名是 pdf2text，不是别名），故需回查注册表拿真名。
2. `gitnexus group create <name>` + `group add <group> <groupPath> <registryName>` +
   `group sync <name>` —— 建组、纳入成员、提取契约并构建跨仓库链接。

本模块是纯 subprocess 编排 + DB 状态回写的深模块：所有 gitnexus 调用失败都只降级
记日志、绝不抛给流水线（跨库失败不应拖垮单仓索引）。全局注册表被各仓 HTTP 网关共享，
故跨库工具可从任一网关访问（MCP 是否暴露 group 工具见 connection_info 的组级条目）。
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
from pathlib import Path

from .config import settings
from .gitnexus_cli import resolve_gitnexus
from .gitnexus_home import gitnexus_home_dir, gitnexus_home_env, registered_name

logger = logging.getLogger(__name__)

# GitNexus 的组名同时是 GITNEXUS_HOME/groups/<name> 目录名，CLI 只接受
# <字母|数字>(<字母|数字|_|->)*。此前建组只校验“非空”，中文组名能落 DB、
# 但 gitnexus 从未真正建组：sync 报错被降级成日志，跨库链接静默为 0。
GROUP_NAME_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")
GROUP_NAME_MAX = 80


def group_name_error(name: str) -> str:
    """组名不合规的原因；合法返回空串（规则与 gitnexus validateGroupName 一致）。"""
    value = (name or "").strip()
    if not value:
        return "组名不能为空"
    if len(value) > GROUP_NAME_MAX:
        return f"组名最长 {GROUP_NAME_MAX} 个字符"
    if not GROUP_NAME_PATTERN.match(value):
        return ("组名只能包含字母、数字、下划线和短横线，且必须以字母或数字开头"
                "（GitNexus 用组名做目录名，中文、点号、空格会被拒绝）")
    return ""


class KbGroupError(Exception):
    pass


def _data_dir() -> Path:
    return Path(settings.kb_data_dir).expanduser().resolve()


def resolve_checkout(name: str, checkout_dir: str | None) -> Path:
    """检出目录解析规则的唯一入口：显式目录优先，否则数据目录下 checkouts/<别名>。

    kb_pipeline / kb_mcp_manager 各自有一份等价实现，这里只多一个“不依赖 cfg 对象”的入参形状，
    供建/改任务时判定“两个任务是否共用一份检出”。
    """
    if (checkout_dir or "").strip():
        return Path(checkout_dir).expanduser().resolve()
    return _data_dir() / "checkouts" / name


def _checkout_dir(cfg) -> Path:
    """与 kb_pipeline/kb_mcp_manager 同规则：显式目录优先，否则数据目录下 checkouts/<name>。"""
    return resolve_checkout(cfg.name, cfg.checkout_dir)


def _registry_name(cfg) -> str:
    """登记名推不出来时的兜底：按旧假设取检出目录 basename。"""
    return os.path.basename(os.path.normpath(str(_checkout_dir(cfg)))) or cfg.name


def _gitnexus_base(checkout: Path | None = None) -> list[str]:
    """全局 gitnexus CLI 优先，回落仓内 .gitnexus/run.cjs（解析见 app.gitnexus_cli）。"""
    base, _ = resolve_gitnexus(checkout)
    if base:
        return base
    raise KbGroupError(
        "GitNexus CLI 不可用：安装全局 gitnexus（npm i -g gitnexus）或确保检出内含 .gitnexus/run.cjs"
    )


def _log(log, level: str, message: str) -> None:
    """log 可能是 kb_pipeline._RunLog（.log 方法）或 None；统一安全调用。"""
    if log is None:
        logger.info("[kb-group] %s", message)
        return
    try:
        log.log(level, message)  # type: ignore[attr-defined]
    except Exception:
        pass


def _run(args: list[str], cwd: Path | None = None, timeout: int = 600) -> tuple[int, str, str]:
    import os
    env = {**os.environ, **gitnexus_home_env()}
    proc = subprocess.run(args, cwd=str(cwd) if cwd else None, capture_output=True,
                          text=True, encoding="utf-8", errors="replace", timeout=timeout, env=env)
    return proc.returncode, (proc.stdout or ""), (proc.stderr or "")


def is_indexed(cfg) -> bool:
    return (_checkout_dir(cfg) / ".gitnexus" / "meta.json").exists()


def register_repo(cfg, log=None) -> str:
    """把该仓现有索引注册进全局注册表（幂等）。返回登记名；未索引/失败返回空串。"""
    checkout = _checkout_dir(cfg)
    if not is_indexed(cfg):
        _log(log, "WARN", f"[kb-group] {cfg.name} 尚无索引，跳过注册")
        return ""
    try:
        base = _gitnexus_base(checkout)
    except KbGroupError as exc:
        _log(log, "WARN", f"[kb-group] {exc}")
        return ""
    try:
        rc, out, err = _run(base + ["index", str(checkout)], cwd=checkout)
    except Exception as exc:  # 超时/无法执行
        _log(log, "WARN", f"[kb-group] index 注册 {cfg.name} 失败：{exc}")
        return ""
    if rc != 0:
        _log(log, "WARN", f"[kb-group] index 注册 {cfg.name} 非零退出：{(err or out).strip()[:200]}")
    # 真名以注册表为准：拿它去 group add 才能解析到成员，用别名会导致 sync 把该仓记成
    # missingRepos（跨库链接静默为 0，看不出错）。
    name = registered_name(checkout) or _registry_name(cfg)
    _log(log, "INFO", f"[kb-group] 已注册到全局注册表：{name}")
    return name


def ensure_group(group: str, log=None) -> str:
    """确保指定命名的跨库组存在（缺失才建，不 --force 以免冲掉成员）。返回组名。"""
    group = (group or "").strip()
    if not group:
        return group
    err = group_name_error(group)
    if err:
        # 提前拦成一句人话：直接交给 CLI 只会得到一段 node 栈，日志里看不出因果
        _log(log, "WARN", f"[kb-group] 组名不合法「{group}」：{err}；gitnexus 无法建组，跨库链接会是 0")
        return group
    try:
        base = _gitnexus_base(None)
    except KbGroupError as exc:
        _log(log, "WARN", f"[kb-group] {exc}")
        return group
    # group list 里已有则不重复建
    try:
        rc, out, _ = _run(base + ["group", "list"], cwd=_data_dir())
        if rc == 0 and _group_in_list(out, group):
            return group
    except Exception:
        pass
    try:
        rc, out, err = _run(base + ["group", "create", group], cwd=_data_dir())
        combined = (out + err).lower()
        if rc != 0 and "exist" not in combined:
            _log(log, "WARN", f"[kb-group] create {group} 非零退出：{(err or out).strip()[:200]}")
        else:
            _log(log, "INFO", f"[kb-group] 跨库组就绪：{group}")
    except Exception as exc:
        _log(log, "WARN", f"[kb-group] create {group} 失败：{exc}")
    return group


def _group_in_list(out: str, group: str) -> bool:
    for line in out.splitlines():
        stripped = line.strip()
        # 组名通常单独成行或以已知标题起头；宽松匹配命中即可
        if stripped == group or stripped.lower().startswith(f"group: {group.lower()}"):
            return True
    return group.lower() in out.lower()


def remove_group_artifacts(group: str) -> list[str]:
    """删掉某组在构建侧/服务侧的 groups/<name> 产物，返回被删路径。

    gitnexus 没有 group delete/rename 子命令：一个组就是 GITNEXUS_HOME/groups 下的目录
    （group.yaml + bridge.lbug + contracts.json + meta.json）。改名 = 新名重建 + 旧名目录删除；
    删除失败只记日志，最坏是 group list 里多一个僵尸组，服务侧下次 sync_serve_groups
    也会按构建侧差集清掉。
    """
    name = (group or "").strip()
    if not name:
        return []
    roots = [gitnexus_home_dir()]
    try:
        from .kb_serve import serve_home_dir   # 局部导入：kb_serve 依赖面更宽，避免模块环
        roots.append(serve_home_dir())
    except Exception:
        pass
    removed: list[str] = []
    for root in roots:
        target = root / "groups" / name
        if not target.is_dir():
            continue
        try:
            shutil.rmtree(target)
            removed.append(str(target))
        except OSError as exc:
            logger.warning("[kb-group] 删除组目录 %s 失败：%s", target, exc)
    if removed:
        logger.info("[kb-group] 已清理组「%s」产物：%s", name, "、".join(removed))
    return removed


def _member_count(base: list[str], group: str) -> int:
    rc, out, _ = _run(base + ["group", "list", group], cwd=_data_dir())
    if rc != 0:
        return 0
    # 统计成员行不易；退化为组详情里出现的登记名个数（宽松）
    return out.count("- ") if "- " in out else 0


def sync_group(db, group_name: str, log=None) -> dict:
    """对某个命名组内全部 cross_repo=1 且已索引的仓：注册 → 加入组 → group sync。

    best-effort：单仓 add 失败只跳过该仓，sync 失败记 error 字段但不抛出。
    返回 {group, members, synced, links, error?}。
    """
    from . import models as m
    from datetime import datetime

    group = (group_name or "").strip()
    if not group:
        return {"group": "", "members": 0, "synced": 0, "links": 0, "error": "未指定组名"}
    members = (
        db.query(m.KBRepoConfig)
        .filter(m.KBRepoConfig.cross_repo == 1, m.KBRepoConfig.group_name == group)
        .all()
    )
    active = [cfg for cfg in members if is_indexed(cfg)]
    invalid = group_name_error(group)
    if invalid:
        _log(log, "WARN", f"[kb-group] 组名不合法「{group}」：{invalid}；跳过 gitnexus 跨库同步")
        return {"group": group, "members": len(active), "synced": 0, "links": 0, "error": invalid}
    ensure_group(group, log)
    try:
        base = _gitnexus_base(None)
    except KbGroupError as exc:
        _log(log, "WARN", f"[kb-group] {exc}")
        return {"group": group, "members": len(active), "synced": 0, "links": 0, "error": str(exc)}

    added = 0
    claimed: dict[str, str] = {}   # 登记名 -> 占用它的别名
    ambiguous: list[str] = []
    for cfg in active:
        reg_name = register_repo(cfg, log) or _registry_name(cfg)
        holder = claimed.get(reg_name)
        if holder:
            # 一个登记名只能解析到一份检出：同一仓的两个别名（常见于两个分支）进同一组时，
            # 跨库链接会落到其中一份而不一定是本次索引的那份 → 不重复加入，并报出来。
            _log(log, "WARN", f"[kb-group] {cfg.name} 与 {holder} 共用登记名「{reg_name}」（同一仓库），"
                              f"组内无法区分：请只保留一个任务，或把它们分到不同跨库组")
            ambiguous.append(cfg.name)
            continue
        claimed[reg_name] = cfg.name
        try:
            rc, out, err = _run(
                base + ["group", "add", group, cfg.name, reg_name], cwd=_data_dir())
            if rc == 0:
                added += 1
            else:
                _log(log, "WARN", f"[kb-group] add {cfg.name} 非零退出：{(err or out).strip()[:160]}")
        except Exception as exc:
            _log(log, "WARN", f"[kb-group] add {cfg.name} 失败：{exc}")

    links = 0
    error = ""
    try:
        rc, out, err = _run(base + ["group", "sync", group, "--json"], cwd=_data_dir(), timeout=1800)
        if rc != 0:
            error = _clean_sync_error(err or out)
            _log(log, "WARN", f"[kb-group] sync {group} 非零退出：{error[:300]}")
        else:
            links = _parse_links(out)
            _log(log, "INFO", f"[kb-group] sync {group} 完成：成员 {added} 个，跨库链接 {links}")
            missing = _missing_repos(out)
            if missing:
                # sync  rc=0 但成员解析不到 = 静默空结果，必须把差集说出来
                _log(log, "WARN", f"[kb-group] sync {group}：{len(missing)} 个成员未解析"
                                  f"（missingRepos={missing}），跨库链接可能不准")
    except Exception as exc:
        error = str(exc)
        _log(log, "WARN", f"[kb-group] sync {group} 失败：{exc}")

    now = datetime.now().isoformat(timespec="seconds")
    for cfg in active:
        cfg.last_group_sync = now
    db.commit()

    summary = {"group": group, "members": len(active), "synced": added, "links": links}
    if ambiguous:
        summary["ambiguous"] = ambiguous
    if error:
        summary["error"] = error
    return summary


def _clean_sync_error(raw: str) -> str:
    """从 group sync 的混合格式输出（横幅 + pino JSON 行）里提炼人可读原因。"""
    import re
    msgs = re.findall(r'"msg":"([^"]+)"', raw)
    if msgs:
        return max(msgs, key=len)[:300]
    return (raw or "").strip()[:300]


# 只在这些键出现时才认为某个 JSON 块是 sync 结果：pino 日志行本身也是合法 JSON 对象
# （level/time/msg），混排输出里光看“最后一个 {”会把噪声当成结果。
_RESULT_HINT_KEYS = ("crossLinks", "contracts", "missingRepos", "links")


def _json_blocks(text: str) -> list[str]:
    """切出所有顶层平衡的 {...} 块（跳过字符串内的花括号）。"""
    blocks: list[str] = []
    depth, start, in_str, esc = 0, -1, False, False
    for i, ch in enumerate(text):
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "{":
            if depth == 0:
                start = i
            depth += 1
        elif ch == "}" and depth:
            depth -= 1
            if depth == 0 and start >= 0:
                blocks.append(text[start:i + 1])
    return blocks


def _sync_payload(sync_stdout: str) -> dict:
    """解析 `group sync --json` 输出（横幅 + pretty JSON + 尾部 pino 日志行混排）。

    不能用 `rfind("{")` 兜底：尾部 pino 行也是 JSON 对象，最后一个 `{` 落在噪声上，
    于是把 35 条跨库链接报成 0（实测）。改为取最后一个“带结果键”的平衡 JSON 块。
    """
    text = (sync_stdout or "").strip()
    if not text:
        return {}
    try:
        data = json.loads(text)
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    best: dict[str, object] = {}
    for block in _json_blocks(text):
        try:
            obj = json.loads(block)
        except Exception:
            continue
        if isinstance(obj, dict) and any(k in obj for k in _RESULT_HINT_KEYS):
            best = obj
    return best


def _missing_repos(sync_stdout: str) -> list[str]:
    """sync 报的「组里登记了但注册表解析不到」成员（旧版输出无此字段则空）。"""
    raw = _sync_payload(sync_stdout).get("missingRepos")
    return [str(r) for r in raw] if isinstance(raw, list) else []


def _parse_links(sync_stdout: str) -> int:
    """从 `group sync --json` 输出里取跨库链接数（形态随版本而异，容错解析）。

    键序以 1.6.11 的真实结构为准：sync 结果里跨库链接叫 `crossLinks`。故意**不含**
    `contracts` —— 那是契约数（同一次实测 660 条），当链接数报出去是另一种错报；
    认不出键时宁可报 0 让人去查，也不给一个看着合理的假数。
    """
    data = _sync_payload(sync_stdout)
    for key in ("crossLinks", "links", "crossRepoLinks", "cross_repo_links", "edges"):
        val = data.get(key)
        if isinstance(val, int):
            return val
        if isinstance(val, list):
            return len(val)
    return 0


def group_missing(group_name: str) -> list[str]:
    """组 sync 落在组目录 meta.json 里的 missingRepos（登记名解析不到的成员）。

    “成员在组里但名字找不到”不会让 sync 非零退出，只会安静地产出 0 条跨库链接，
    所以这个名单得能被界面读到，否则看起来像成功。
    """
    group = (group_name or "").strip()
    if not group:
        return []
    try:
        meta = json.loads((gitnexus_home_dir() / "groups" / group / "meta.json")
                          .read_text(encoding="utf-8"))
    except Exception:
        return []
    raw = meta.get("missingRepos")
    return [str(x) for x in raw] if isinstance(raw, list) else []


def group_state(group_name: str) -> dict:
    """供 GET /kb/group：指定命名组是否存在（宽松探测，不打 sync）+ 未解析成员 + 组名合法性。"""
    group = (group_name or "").strip()
    if not group:
        return {"group": "", "exists": False}
    name_err = group_name_error(group)
    try:
        base = _gitnexus_base(None)
        rc, out, _ = _run(base + ["group", "list"], cwd=_data_dir())
        state = {"group": group, "exists": rc == 0 and _group_in_list(out, group)}
    except KbGroupError:
        state = {"group": group, "exists": False, "error": "gitnexus CLI 不可用"}
    # 名字不合法时 gitnexus 永远建不出这个组：界面要能看到，否则“跨库链接 0”无从解释
    if name_err:
        state["name_error"] = name_err
    # 成员名字解析不到时界面要能看见，否则“跨库链接 0”会被当成已完成。
    missing = group_missing(group)
    if missing:
        state["missing"] = missing
    return state
