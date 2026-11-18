"""代码 review 扫描：定窗口 + 交给 agent CLI 检视合入内容。

三个刻意的设计约束：
1. 输入是 MCP 服务快照（kb_serve 的 full clone，只读），基准 commit 取快照**实际服务**的版本，
   所以扫描天然发生在图谱更新之后——用数据依赖替代"排在几点"的时间假设。
2. 一行 scan_config = 一个扫描任务（一任务一仓），与代码图谱的同步任务同形态；窗口/分支/
   submodule 轴在建任务时快照进行，报告可复现，不受之后改配置影响。
3. 判据不再是本仓写死的规则，而是 agent（Claude Code 等）按 prompt 里的审查目标取证；
   报表要素由 agent 填，缺证据的由 `agent_review.normalize_finding` 统一降级为"待证"，
   绝不用推测补成断言。
"""

from __future__ import annotations

import itertools
import json
import logging
import re
import threading
import time
from datetime import datetime
from pathlib import Path

from app.database import SessionLocal
from app import models as m
from app.config import settings
from tools import agent_review as ar
from tools import review_graph
from tools import review_units
from tools import scan_runtime as rt
from tools.scheduler_triggers import to_int

logger = logging.getLogger(__name__)

PIPELINE_CODE = "agent-builder-review"
PIPELINE_NAME = "agent-builder 代码 review 扫描"
# 子任务（一提交一任务）单独一个 pipeline_code：现有列表/跳过判据都按 PIPELINE_CODE
# 过滤，子任务因此不会冒充“一次成功扫描”推进 last_scanned_head，也不会挤进任务列表。
UNIT_PIPELINE_CODE = PIPELINE_CODE + "-commit"
UNIT_PIPELINE_NAME = "代码 review · 单提交单元"
# 一次补检最多再跑一轮：漏文件通常是 agent 没列全，而不是需要无限重试
MAX_SUPPLEMENT_PASSES = 1
# 一个单元一次交给 agent 的文件数上限。155 实测：286 文件的 submodule bump 单元
# 单次调用跑满 1800s 只覆盖 11 个，整单元作废；按批切开后每批都能在同一个超时
# 预算内收尾，某一批超时也只丢这一批的文件（续跑再补）。
UNIT_FILE_BATCH = 15
# 模型网关瞬时故障（EOF/5xx/限流）时同一单元最多跑几次；只有连续多个单元都这样，
# 才当作 agent 整体不可用中止整批——不能因为一次网关抖动把后面几十个提交判死。
MAX_UNIT_ATTEMPTS = 2
MAX_CONSECUTIVE_TRANSIENT = 3
TRANSIENT_RETRY_BACKOFF_SECONDS = 30
# 建默认任务时落位的仓（历史版本只扫这一个仓）
DEFAULT_REPO_NAME = "agent-builder"

# 窗口宽度：两条合入轴都靠 base..HEAD 表达，所以"不只扫合入内容"不等于扫整仓历史，
# 而是把窗口放宽到最近 FULL_WINDOW_COMMITS 个提交（agent 的审查面以 diff 为单位定义，
# 全历史 diff 在图谱快照上既跑不动也没有额外信号）。首次扫描用 BOOTSTRAP 窗口建基准。
BOOTSTRAP_WINDOW_COMMITS = 50
FULL_WINDOW_COMMITS = 200

# task_no 既是唯一键，也是日志与报告文件的命名，撞名会让整批建任务直接 500。
# 秒+微秒的时间戳在时钟粒度粗的机器上（Windows 约 0.1~1ms）挡不住同一批里的
# 连续建单，因此再叠一个进程内单调序列做后缀。
_task_no_seq = itertools.count(1)

GITLINK_RE = re.compile(r"commit ([0-9a-f]{40})")


class ReviewSkip(Exception):
    """不建任务的情形（撞车/快照未就绪/无合入变更）。

    调度器据此记 last_run_status=skipped，路由据此回 409；同一句原因两处用，
    避免"界面报错写一套、定时日志写一套"。
    """


def _git(repo: Path, *args: str, timeout: int = 180) -> str:
    return rt.run(["git", "-C", str(repo), *args], timeout=timeout)


def _snapshot_root(repo_name: str = DEFAULT_REPO_NAME) -> Path:
    base = Path(settings.kb_serve_dir or (Path(settings.kb_data_dir) / "serve"))
    return base / str(repo_name or DEFAULT_REPO_NAME)


def _checkout_dir(cfg, repo_name: str) -> Path | None:
    """图谱所在的构建检出目录；没有该行配置或目录不存在时返回 None。"""
    if cfg is None:
        return None
    try:
        from app.kb_serve import build_checkout_dir
        candidate = build_checkout_dir(cfg)
    except Exception:
        candidate = Path(settings.kb_data_dir) / "checkouts" / str(repo_name)
    return candidate if candidate.exists() else None


# ---------------- 窗口与基准 ----------------

def _window_base(snap: Path, head: str, commits: int) -> str:
    """取 HEAD 往前第 N 个提交；历史不足 N 个时回落到根提交。

    回落到根提交而不是返回空串：空串会让 `local_new` 判成“无合入”，第一次建任务
    在提交数不足 50 的仓库上会被永远跳过。根提交与 HEAD 相同（只有 1 个提交）时
    仍然没有可比较的合入窗口，由调用方按“无合入内容”跳过。
    """
    try:
        return _git(snap, "rev-parse", "--verify", "-q", f"{head}~{commits}", timeout=60)
    except Exception:
        pass
    try:
        roots = _git(snap, "rev-list", "--max-parents=0", head, timeout=60).splitlines()
        return roots[0].strip() if roots else ""
    except Exception:
        return ""


def _resolve_commit(snap: Path, ref: str) -> str:
    """把完整 sha / 短 sha 前缀 / 分支名解析成快照内的唯一提交；解析不到返回空串。

    前缀交给 git 自己解析：歧义前缀会直接失败——这就是「前缀匹配而不是随便匹配」
    的语义，界面不用先知道完整 sha。
    """
    value = str(ref or "").strip()
    if not value or value.startswith("-") or any(ch.isspace() for ch in value):
        return ""
    try:
        return _git(snap, "rev-parse", "--verify", "-q", f"{value}^{{commit}}", timeout=60)
    except Exception:
        return ""


def _is_ancestor(snap: Path, older: str, newer: str) -> bool:
    if not older or not newer or older == newer:
        return bool(older) and older == newer
    try:
        _git(snap, "merge-base", "--is-ancestor", older, newer, timeout=60)
        return True
    except Exception:
        return False


def _gitlink(snap: Path, sha: str) -> str:
    """快照内 submodule 的 pin commit（当前只看 FastGPT；无该路径即空串）。"""
    try:
        out = _git(snap, "ls-tree", sha, "FastGPT", timeout=60)
    except Exception:
        return ""
    match = GITLINK_RE.search(out)
    return match.group(1) if match else ""


def _changed_files(snap: Path, base: str, head: str) -> list[str]:
    if not base or base == head:
        return []
    try:
        return _git(snap, "diff", "--name-only", f"{base}..{head}", timeout=300).splitlines()
    except Exception:
        return []


def resolve_baseline(db, repo_name: str) -> dict:
    """基准=该仓图谱快照实际服务的 commit；未就绪/未推进由调用方判为跳过。"""
    name = str(repo_name or DEFAULT_REPO_NAME)
    snap = _snapshot_root(name)
    cfg = db.query(m.KBRepoConfig).filter(m.KBRepoConfig.name == name).first()
    head = ""
    if snap.exists():
        try:
            head = _git(snap, "rev-parse", "HEAD", timeout=60)
        except Exception:
            head = ""
    return {
        "repo_name": name,
        "snap": snap,
        "fastgpt": snap / "FastGPT",
        "exists": snap.exists(),
        "head": head,
        # 图谱查询走构建检出（serve 快照可能因同名仓被注册表丢弃，按绝对路径查不到）；
        # 内容与快照同 commit，查询只读。缺失时由 review_graph 自行降级。
        "checkout": _checkout_dir(cfg, name),
        "snapshot_status": str(cfg.snapshot_status if cfg else ""),
        "snapshot_commit": str(cfg.snapshot_commit if cfg else ""),
        # 图谱更新时间：详情里的"图谱更新时间"与跳过判据同源，不在库里另存一份
        "graph_updated_at": str(cfg.last_run_time if cfg else ""),
        "graph_indexed_at": str(getattr(cfg, "last_indexed_commit", "") or ""),
        "branch": str(cfg.branch if cfg else "main"),
    }


def last_scanned_head(db, repo_name: str, branch: str) -> str:
    """本任务（同仓同分支）上一次成功扫描的 HEAD，就是本次合入窗口的起点。

    只认 since_last（含旧数据 window_mode 为空）的成功任务：recent_n / range 是
    用户显式指定的补扫窗口，结束点可能比基准还旧，不能拿它把续扫标记带回去。
    """
    row = (
        db.query(m.I18nScanTask)
        .filter(
            m.I18nScanTask.pipeline_code == PIPELINE_CODE,
            m.I18nScanTask.repo_name == str(repo_name or ""),
            m.I18nScanTask.scan_branch == (branch or "main"),
            m.I18nScanTask.status == "success",
            m.I18nScanTask.window_mode.in_(("", "since_last")),
        )
        .order_by(m.I18nScanTask.id.desc())
        .first()
    )
    return str(row.commit_hash or "") if row else ""


def last_scanned_window(db, *, config_id: int, repo_name: str, branch: str):
    """同一扫描任务上一次成功的运行，用来判断「这个 base..head 是不是刚扫过」。

    显式窗口（recent_n / range）不会推进 last_scanned_head，但同一个窗口重复跑
    只会得到同一批问题；这里按配置找上次成功运行，窗口完全一致就跳过。
    """
    return (
        db.query(m.I18nScanTask)
        .filter(
            m.I18nScanTask.pipeline_code == PIPELINE_CODE,
            m.I18nScanTask.config_id == int(config_id),
            m.I18nScanTask.repo_name == str(repo_name or ""),
            m.I18nScanTask.scan_branch == str(branch or ""),
            m.I18nScanTask.status == "success",
        )
        .order_by(m.I18nScanTask.id.desc())
        .first()
    )


def active_review_task(db, repo_name: str, branch: str):
    """互斥按"仓 + 分支"隔离：不同仓可以并排跑（受 agent 并发上限约束），
    同一仓同一分支叠跑会让两次扫描的基准互相污染，所以挡住。"""
    return (
        db.query(m.I18nScanTask)
        .filter(
            m.I18nScanTask.pipeline_code == PIPELINE_CODE,
            m.I18nScanTask.repo_name == str(repo_name or ""),
            m.I18nScanTask.scan_branch == str(branch or ""),
            m.I18nScanTask.status.in_(sorted(rt.ACTIVE_STATUSES)),
        )
        .order_by(m.I18nScanTask.id.desc())
        .first()
    )


def plan_window(db, *, repo_name: str, branch: str, diff_local: int, diff_upstream: int,
                window_mode: str = "since_last", window_recent: int = 0,
                window_from: str = "", window_to: str = "",
                config_id: int | None = None, force: bool = False) -> dict:
    """算出本次要分析的合入窗口；无内容可扫时抛 ReviewSkip（跳过 ≠ 失败）。

    window_mode 决定 base..head：
    - since_last：上次成功扫描的 HEAD .. 快照 HEAD（首次回落到最近 50 条）；
    - recent_n  ：HEAD~X .. HEAD；
    - range     ：用户给的起止 commit（支持短 sha 前缀，终点空=HEAD）。
      range 的终点锁定在任务上（window_head），排队期间快照推进也不改窗口。

    config_id 给了就多一道判据：该配置上一次成功运行的 base/head 与本次完全相同
    时跳过（force=True 可强制重扫），避免没新提交仍按同一窗口反复调 agent。
    """
    info = resolve_baseline(db, repo_name)
    if not info["exists"] or not info["head"]:
        raise ReviewSkip(f"图谱快照不可用：{info['snap']}（snapshot_status={info['snapshot_status'] or '未发布'}）")
    if info["snapshot_status"] != "ready":
        raise ReviewSkip(f"图谱快照未就绪（snapshot_status={info['snapshot_status'] or '从未发布'}），扫描不跑在未更新的图谱上")
    head, snap = info["head"], info["snap"]
    snap_head = head
    mode = str(window_mode or "since_last")
    if mode == "range":
        base = _resolve_commit(snap, window_from)
        if not base:
            raise ReviewSkip(f"起始 commit「{window_from}」在快照中找不到（支持短 sha 前缀，需能唯一解析）")
        head = _resolve_commit(snap, window_to) if str(window_to or "").strip() else snap_head
        if not head:
            raise ReviewSkip(f"结束 commit「{window_to}」在快照中找不到（支持短 sha 前缀，需能唯一解析）")
        if base == head:
            raise ReviewSkip("commit 区间为空：起始与结束是同一个提交")
        if not _is_ancestor(snap, base, head):
            raise ReviewSkip(f"起始 commit {base[:8]} 不是结束 commit {head[:8]} 的祖先，区间不成立")
        if head != snap_head and not _is_ancestor(snap, head, snap_head):
            raise ReviewSkip(f"结束 commit {head[:8]} 不在快照 HEAD 的历史上，快照内无法检视")
    elif mode == "recent_n":
        base = _window_base(snap, head, max(1, to_int(window_recent, 20) or 20))
    else:
        if diff_local:
            base = last_scanned_head(db, repo_name, branch) or _window_base(snap, head, BOOTSTRAP_WINDOW_COMMITS)
        else:
            base = _window_base(snap, head, FULL_WINDOW_COMMITS)
    ubase = _gitlink(snap, base) if base and base != head else ""
    uhead = _gitlink(snap, head)
    local_new = bool(base) and base != head
    upstream_new = bool(ubase) and bool(uhead) and ubase != uhead
    pending = []
    # 显式窗口（recent_n/range）本身就是用户要看的本仓范围，不因 diff_local=0 被跳过
    if diff_local or mode in ("recent_n", "range"):
        pending.append(local_new)
    if diff_upstream:
        pending.append(upstream_new)
    if pending and not any(pending):
        raise ReviewSkip(
            f"自上次扫描（{(base or head)[:8]}）以来无合入内容："
            f"本仓新提交{'有' if local_new else '无'}、上游 submodule pin 变更{'有' if upstream_new else '无'}"
        )
    if not force and config_id:
        last = last_scanned_window(db, config_id=config_id, repo_name=repo_name, branch=branch)
        if (last and str(last.base_commit or "") == str(base or "")
                and str(last.commit_hash or "") == str(head or "")):
            raise ReviewSkip(
                f"窗口（{(base or head)[:8]}..{head[:8]}）已由任务 {last.task_no} 扫描成功、"
                "没有新提交；如需按当前 agent 重新检视请强制重扫"
            )
    return {"repo_name": info["repo_name"], "snap": snap, "fastgpt": info["fastgpt"],
            "head": head, "base": base, "upstream_base": ubase, "upstream_head": uhead,
            "local_new": local_new, "upstream_new": upstream_new, "branch": branch,
            "graph_updated_at": info["graph_updated_at"]}


# ---------------- 建任务 ----------------

def create_review_task(db, *, config_id: int, trigger: str = "manual",
                       branch: str | None = None, diff_local: int | None = None,
                       diff_upstream: int | None = None, creator: str = "",
                       force: bool = False) -> m.I18nScanTask:
    """建一条 review 任务（手动与定时同源）；只落库不启动，由调用方决定何时并如何起线程。"""
    cfg = db.get(m.ScanConfig, config_id)
    if not cfg or str(cfg.pipeline_code) != PIPELINE_CODE:
        raise ReviewSkip(f"扫描任务配置 {config_id} 不存在")
    repo_name = str(cfg.repo_name or DEFAULT_REPO_NAME)
    eff_branch = (branch or str(cfg.scan_branch or "main")).strip()
    eff_local = to_int(diff_local, to_int(cfg.diff_local_commits, 1))
    eff_upstream = to_int(diff_upstream, to_int(cfg.diff_upstream_submodule, 1))
    eff_mode = str(cfg.window_mode or "since_last")
    if eff_mode not in ("since_last", "recent_n", "range"):
        eff_mode = "since_last"

    conflict = active_review_task(db, repo_name, eff_branch)
    if conflict:
        raise ReviewSkip(f"「{repo_name} · {eff_branch}」已有 review 任务正在执行（{conflict.task_no}），请等待完成或先取消")

    plan = plan_window(db, repo_name=repo_name, branch=eff_branch,
                       diff_local=eff_local, diff_upstream=eff_upstream,
                       window_mode=eff_mode,
                       window_recent=to_int(cfg.window_recent, 20),
                       window_from=str(cfg.window_from_commit or ""),
                       window_to=str(cfg.window_to_commit or ""),
                       config_id=int(cfg.id), force=force)
    task = m.I18nScanTask(
        task_no=f"REVIEW-{datetime.now().strftime('%Y%m%d-%H%M%S-%f')}-{next(_task_no_seq)}",
        pipeline_code=PIPELINE_CODE,
        pipeline_name=str(cfg.name or PIPELINE_NAME),
        repository=str(plan["snap"]),
        repo_name=repo_name,
        scan_branch=eff_branch,
        agent_tool=str(cfg.agent_tool or "claude"),
        agent_model=str(cfg.agent_model or ""),
        trigger=trigger,
        config_id=cfg.id,
        scan_mode="diff" if (eff_local or eff_upstream or eff_mode != "since_last") else "full",
        base_commit=plan["base"],
        window_mode=eff_mode,
        # range 的终点在建任务时锁定：排队期间快照 HEAD 推进也不把区间悄悄截短
        window_head=str(plan["head"] or "") if eff_mode == "range" else "",
        diff_local=eff_local,
        diff_upstream=eff_upstream,
        status="queued",
        stage="等待执行",
        progress=0,
        created_at=rt.now(),
        creator=creator or (str(cfg.creator) if cfg.creator else "auto"),
    )
    db.add(task)
    db.commit()
    db.refresh(task)
    return task


# ---------------- 执行 ----------------

def _to_issue(task_id: int, seq: int, finding: dict) -> m.I18nScanIssue:
    return m.I18nScanIssue(
        task_id=task_id,
        seq_no=seq,
        target=finding["target"],
        severity=finding["severity"],
        issue_type=finding["issue_type"] or "agent 检视",
        detail=finding["detail"],
        scan_result=finding["scan_result"],
        language_status="unknown",
        code_location=finding["code_location"],
        evidence=finding["evidence"],
        issue_status="open",
        created_at=rt.now(),
        **{key: finding[key] for key in
           ("surface_kind", "expected_symptom", "repro_path", "backend_entry",
            "impact", "code_snippet", "confidence", "plain_summary",
            "business_impact", "affected_entries")},
    )


def _plan_units(snap: Path, base: str, head: str, changed: list[str],
                *, diff_upstream: bool = True) -> tuple[list[dict], dict[str, dict]]:
    """窗口 → 提交单元；merge/冲突解决剩下的文件补成「剩余变更」单元。

    返回 (units, gitlink_skip)：gitlink（submodule bump 伪文件）已在单元内替换为
    上游内部变更文件，本身记 skipped+原因——不展开的话覆盖度会死锁在一个
    agent 永远打不开的路径上（155 实测 C002「未覆盖文件：FastGPT」）。
    """
    units = review_units.commit_units(_git, snap, base=base, head=head)
    gitlink_skip: dict[str, dict] = {}
    for unit in units:
        files, skipped = review_units.expand_unit_gitlinks(
            _git, snap, unit, include_upstream=diff_upstream)
        unit["files"] = files
        gitlink_skip.update(skipped)
    # 经 merge 进窗口、没有归属提交的 submodule bump：同样记跳过，别留死角
    for path, rec in review_units.window_gitlink_skip(
            _git, snap, base, head, include_upstream=diff_upstream).items():
        gitlink_skip.setdefault(path, rec)
    units.extend(review_units.residual_units(units, changed, base=base, head=head))
    return units, gitlink_skip


def _new_unit(db, parent: m.I18nScanTask, index: int, total: int, unit: dict,
              gitlink_skip: dict[str, dict] | None = None) -> m.I18nScanTask:
    files = list(unit["files"])
    agent_files, auto_skipped = review_units.split_auto_skip(files)
    # gitlink 伪文件（submodule bump）永远不该出现在 agent 的必覆盖清单里
    for path in [p for p in agent_files if p in (gitlink_skip or {})]:
        auto_skipped[path] = dict(gitlink_skip[path])
        agent_files.remove(path)
    payload = {
        "files": {path: {"status": "pending"} for path in files},
        "agent_files": agent_files,
        "auto_skipped": auto_skipped,
    }
    child = m.I18nScanTask(
        task_no=f"{parent.task_no}-C{index:03d}",
        pipeline_code=UNIT_PIPELINE_CODE,
        pipeline_name=UNIT_PIPELINE_NAME,
        repository=str(parent.repository or ""),
        repo_name=str(parent.repo_name or ""),
        scan_branch=str(parent.scan_branch or "main"),
        agent_tool=str(parent.agent_tool or ""),
        agent_model=str(parent.agent_model or ""),
        trigger=str(parent.trigger or "manual"),
        config_id=parent.config_id,
        scan_mode="diff",
        base_commit=str(unit.get("base") or ""),
        commit_hash=str(unit.get("sha") or ""),
        # 0 是有效值（不看本地合入 / 不追上游），不能用 `or 1` 覆盖成 1
        diff_local=to_int(parent.diff_local, 1),
        diff_upstream=to_int(parent.diff_upstream, 1),
        parent_task_id=int(parent.id),
        commit_subject=str(unit.get("subject") or ""),
        commit_index=index,
        commit_total=total,
        status="queued",
        stage="等待执行",
        progress=0,
        coverage_total=len(files),
        coverage_json=json.dumps(payload, ensure_ascii=False),
        created_at=rt.now(),
        creator=str(parent.creator or ""),
    )
    db.add(child)
    return child


def _scope_note(child: m.I18nScanTask, files: list[str], agent_files: list[str],
                *, supplement: bool = False,
                batch: tuple[int, int, int] | None = None) -> str:
    """单提交的审查边界：前端/后端都要给结论，文件清单必须逐条覆盖。"""
    counts = review_units.surface_counts(files)
    listing = "\n".join(f"- {item}" for item in agent_files)
    residual = str(child.commit_subject or "").startswith("窗口剩余变更")
    label = ("本次审的是窗口剩余变更（合并/冲突解决等未归属到单个提交的文件）"
             if residual else
             f"本次只审一个提交：{str(child.commit_hash or '')[:8]} {child.commit_subject or ''}")
    head = (f"{label}。\n"
            f"{'本次' if residual else '该提交'}共改动 {len(files)} 个文件：前端 {counts['frontend']} 个、"
            f"后端 {counts['backend']} 个、其他 {counts['other']} 个。\n"
            "前端改动看：页面/组件行为、状态与数据流、权限与渲染分支；"
            "后端改动看：接口契约、鉴权、事务、并发与错误处理。"
            "两侧都要给结论：某一侧没有文件就明确写“本次未涉及前端/后端”，不许略过。\n")
    if supplement:
        head = ("上一次检视没有覆盖下面这些文件，本次只补检这些文件；"
                "覆盖清单里仍要逐条列出它们。\n")
    if batch and batch[1] > 1:
        index, total, targets = batch
        head += (f"该提交的文件分 {total} 批检视，本次只处理第 {index} 批"
                 f"（{len(agent_files)}/{targets} 个）；其他批次由别轮负责，别在本轮重复列。\n")
    # 超时是按单次调用卡的：先闭合覆盖清单，再深入可疑点，避免全仓探索把预算烧光
    base = str(child.base_commit or "")[:8]
    head_commit = str(child.commit_hash or "")[:8]
    head += (f"时间预算有限：先用 `git diff {base}..{head_commit} -- <文件>` 把清单里每个文件"
             "过一遍并给结论，再回头深入可疑点；不要做全仓探索，也不要读与本次改动无关的文件。\n")
    return head + "本次必须覆盖的文件（路径照抄进覆盖清单）：\n" + (listing or "（无）")


def _merge_findings(target: list[dict], extra: list[dict]) -> list[dict]:
    """补检可能重复报同一条：按位置+详情前缀去重，不按条数硬砍。"""
    seen = {(str(item.get("code_location") or ""), str(item.get("detail") or "")[:120])
            for item in target}
    for item in extra:
        key = (str(item.get("code_location") or ""), str(item.get("detail") or "")[:120])
        if key not in seen:
            target.append(item)
            seen.add(key)
    return target


def _unit_coverage(child) -> dict:
    try:
        payload = json.loads(child.coverage_json or "{}")
    except Exception:
        payload = {}
    return payload if isinstance(payload, dict) else {}


def _unit_progress(db, child_id: int):
    def _on_progress(note: str) -> None:
        """agent 的内部进度只推进度不抢状态：单元收尾才置 100%。"""
        fresh = db.query(m.I18nScanTask).filter(m.I18nScanTask.id == child_id).first()
        if not fresh:
            return
        fresh.progress = min(90, max(int(fresh.progress or 0), 10) + 3)
        fresh.stage = f"agent 检视中 · {note}"
        db.commit()
    return _on_progress


def _file_batches(files: list[str], size: int = UNIT_FILE_BATCH) -> list[list[str]]:
    """把单元文件切成 agent 一次能审完的小批。"""
    size = max(1, int(size or 1))
    return [files[index:index + size] for index in range(0, len(files), size)]


def _run_unit(db, parent: m.I18nScanTask, child: m.I18nScanTask, *, snap: Path,
              graph_ctx: dict, seq_start: int) -> int:
    """执行一个提交单元；返回下一条问题的起始序号（序号在窗口内全局递增）。

    覆盖清单来自 agent 的 Markdown 表格或 JSON coverage 数组，映射回本单元的真实
    文件列表；漏掉的文件先补检一轮，仍漏则单元 failed —— 覆盖度不足不是“没问题”。

    单元文件超过 UNIT_FILE_BATCH 时按批多次调用 agent：一个提交几百个文件时单次
    调用跑满超时也审不完（155 实测 286 文件只覆盖 11 个），分批才能收尾。某一批
    超时/报错只让这批文件算未覆盖，其余批次照跑，收尾时统一列缺口。
    """
    payload = _unit_coverage(child)
    files = list(payload.get("files") or {})
    agent_files = [item for item in (payload.get("agent_files") or []) if item]
    coverage: dict[str, dict] = {}
    # 续跑时上次已经审过的文件直接算覆盖，只补没审完的那部分
    for path, info in (payload.get("prior") or {}).items():
        if isinstance(info, dict) and path in files:
            coverage[path] = dict(info)
    for path, info in (payload.get("auto_skipped") or {}).items():
        coverage[path] = {"status": "skipped", "reason": str(info.get("reason") or ""),
                          "source": "auto"}

    child.status = "agent_reviewing"
    child.stage = "agent 检视中"
    child.progress = 10
    db.commit()

    findings: list[dict] = []
    error = ""
    # 本单元已经调过的 agent 次数（主检 + 补检都算）：>1 时日志改追加，保留每批的原始输出
    calls = [0]

    def _review(targets: list[str], *, supplement: bool) -> None:
        """分批跑 agent，把发现与覆盖度并进本单元；单批超时不放弃其余批次。"""
        nonlocal error
        batches = _file_batches(targets)
        for index, batch in enumerate(batches):
            if len(batches) > 1:
                child.stage = (
                    f"补检未覆盖文件（{len(targets)} 个 · 第 {index + 1}/{len(batches)} 批）"
                    if supplement else
                    f"agent 检视中（第 {index + 1}/{len(batches)} 批，"
                    f"共 {len(targets)} 个文件）")
                db.commit()
            prompt = ar.build_prompt(
                repo=str(child.repo_name or ""), branch=str(child.scan_branch or "main"),
                base=str(child.base_commit or ""), head=str(child.commit_hash or ""),
                changed_files=batch,
                include_submodule=bool(to_int(child.diff_upstream, 1)),
                report_path=ar.report_path(str(child.task_no)),
                graph_note=str(graph_ctx.get("text") or ""),
                tool=str(child.agent_tool or ""),
                scope_note=_scope_note(child, files, batch, supplement=supplement,
                                       batch=(index + 1, len(batches), len(targets))),
            )
            # 同一单元的日志是同一个文件：第 2 批起追加写，别把前几批的证据覆盖掉
            calls[0] += 1
            try:
                result = ar.run_review_full(db, child, cwd=snap, prompt=prompt,
                                            on_progress=_unit_progress(db, child.id),
                                            cancel_id=int(parent.id),
                                            append_log=calls[0] > 1)
            except (ar.AgentUnavailable, ar.AgentTransientError, InterruptedError):
                raise
            except Exception as exc:
                # 单批失败（典型是单次调用超时）不丢整单元：这批留成未覆盖，
                # 后面的批次继续审，收尾时按缺口判失败，续跑只补这批。
                error = error or str(exc)
                logger.warning("[review] 提交单元 %s 第 %s/%s 批失败：%s",
                               child.task_no, index + 1, len(batches), exc)
                continue
            findings[:] = _merge_findings(findings, result.get("findings") or [])
            review_units.merge_coverage(
                coverage,
                review_units.map_coverage(
                    batch,
                    review_units.collect_coverage(str(result.get("text") or ""),
                                                  result.get("payload"))))

    try:
        if agent_files:
            _review(agent_files, supplement=False)
            stats = review_units.coverage_stats(files, coverage)
            for _ in range(MAX_SUPPLEMENT_PASSES):
                missing = stats["missing"]
                if not missing:
                    break
                child.stage = f"补检未覆盖文件（{len(missing)} 个）"
                db.commit()
                _review(missing, supplement=True)
                stats = review_units.coverage_stats(files, coverage)
    except (ar.AgentUnavailable, ar.AgentTransientError, InterruptedError):
        raise
    except Exception as exc:  # 单个单元失败不拖垮整批：其余提交继续，父任务最终仍会判失败
        error = str(exc)
        logger.warning("[review] 提交单元 %s 失败：%s", child.task_no, exc)

    stats = review_units.coverage_stats(files, coverage)
    child.coverage_files = int(stats["covered"])
    child.coverage_total = int(stats["total"])
    # 结果覆盖度之外，把本单元「该审哪些文件」的原计划一并留下：续跑要按它重跑，
    # 只存文件→结论会把未覆盖文件（在 missing 里）和 agent 清单一起丢掉
    child.coverage_json = json.dumps(
        {"files": coverage, "covered": stats["covered"], "total": stats["total"],
         "missing": stats["missing"], "agent_files": agent_files,
         "auto_skipped": payload.get("auto_skipped") or {}}, ensure_ascii=False)

    rows = [_to_issue(int(child.id), seq_start + offset, item)
            for offset, item in enumerate(findings)]
    if rows:
        db.bulk_save_objects(rows)
    child.issue_count = len(rows)
    child.ai_issue_count = len(rows)
    child.scanned_files = int(stats["covered"])
    child.total_files = int(stats["total"])
    if stats["missing"]:
        child.status = "failed"
        child.stage = "覆盖度不足"
        sample = "、".join(stats["missing"][:10])
        suffix = f" 等 {len(stats['missing'])} 个" if len(stats["missing"]) > 10 else ""
        child.error_message = (error + "；" if error else "") + f"未覆盖文件：{sample}{suffix}"
    elif error:
        # 分批时某一批超时/报错，但缺口在后面的批次或补检里补齐了：覆盖度已闭合，
        # 不判失败（否则父任务白败一次、还要人工续跑），只把「有过失败批次」记在阶段上。
        child.status = "success"
        child.stage = "已完成（部分批次失败后补检）"
        child.progress = 100
        logger.info("[review] 提交单元 %s 有批次失败但覆盖度已闭合：%s", child.task_no, error)
    else:
        child.status = "success"
        child.stage = "已完成"
        child.progress = 100
    child.finished_at = rt.now()
    db.commit()
    return seq_start + len(rows)


def _fail_unit(db, child, message: str) -> None:
    """把单元置为失败并落原因（重试耗尽这类由调度层拍板的失败走这里）。"""
    child.status = "failed"
    child.stage = "失败"
    child.error_message = message
    child.finished_at = rt.now()
    db.commit()


def _sleep_unless_cancelled(parent_id: int, seconds: int) -> None:
    """重试前的退避等待；父任务被取消时立刻抛出，别让重试把取消吞掉。"""
    deadline = time.monotonic() + max(0, int(seconds))
    while True:
        if rt.cancelled(parent_id):
            raise InterruptedError("任务被取消")
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return
        time.sleep(min(1.0, remaining))


def _run_unit_with_retry(db, parent: m.I18nScanTask, child: m.I18nScanTask, *,
                         snap: Path, graph_ctx: dict, seq_start: int,
                         plog) -> tuple[int, bool]:
    """跑一个提交单元，模型网关瞬时故障时重试同一单元。

    返回 (下一条问题的起始序号, 是否重试耗尽)。前置失败（没登录/CLI 不在）照旧上抛，
    由调用方中止整批；重试仍失败则只把当前单元判失败，后面的提交继续跑。
    """
    for attempt in range(1, MAX_UNIT_ATTEMPTS + 1):
        try:
            return _run_unit(db, parent, child, snap=snap, graph_ctx=graph_ctx,
                             seq_start=seq_start), False
        except ar.AgentTransientError as exc:
            if attempt < MAX_UNIT_ATTEMPTS:
                plog.log("WARN", f"[提交 {int(child.commit_index or 0)}/{int(child.commit_total or 0)}] "
                                 f"agent 瞬时故障，{TRANSIENT_RETRY_BACKOFF_SECONDS}s 后重试"
                                 f"（{attempt}/{MAX_UNIT_ATTEMPTS}）：{exc}")
                _sleep_unless_cancelled(int(parent.id), TRANSIENT_RETRY_BACKOFF_SECONDS)
                continue
            _fail_unit(db, child, f"agent 瞬时故障（已尝试 {attempt} 次）：{exc}")
            return seq_start, True


def _mark_children(db, children, status: str, stage: str, message: str = "") -> None:
    for child in children:
        if str(child.status) in rt.TERMINAL_STATUSES:
            continue
        child.status = status
        child.stage = stage
        child.error_message = message
        child.finished_at = rt.now()
    db.commit()


def _finalize_parent(db, parent: m.I18nScanTask, children, changed: list[str]) -> None:
    """父任务只在「所有单元完成且并集覆盖窗口」时成功；否则列出缺口，保持基准不前进。"""
    coverage: dict[str, dict] = {}
    issue_total = 0
    failed_units = 0
    first_error = ""
    for child in children:
        review_units.merge_coverage(coverage, _unit_coverage(child).get("files") or {})
        issue_total += int(child.issue_count or 0)
        if str(child.status) != "success":
            failed_units += 1
            if not first_error:
                first_error = f"{child.task_no}：{str(child.error_message or child.stage or '')[:300]}"
    stats = review_units.coverage_stats(changed, coverage)
    parent.coverage_files = int(stats["covered"])
    parent.coverage_total = int(stats["total"])
    parent.scanned_files = int(stats["covered"])
    parent.total_files = int(stats["total"])
    parent.issue_count = issue_total
    parent.ai_issue_count = issue_total
    parent.deterministic_issue_count = 0
    parent.coverage_json = json.dumps(
        {"covered": stats["covered"], "total": stats["total"], "percent": stats["percent"],
         "missing": stats["missing"][:200]}, ensure_ascii=False)
    parent.progress = 100
    parent.finished_at = rt.now()
    if stats["missing"] or failed_units:
        parent.status = "failed"
        parent.stage = "覆盖度未达标"
        parts = []
        if failed_units:
            parts.append(f"{failed_units} 个提交单元未完成")
        if stats["missing"]:
            sample = "、".join(stats["missing"][:8])
            parts.append(f"窗口内 {len(stats['missing'])} 个文件未被覆盖（{sample}）")
        if first_error:
            parts.append(f"首个失败单元 {first_error}")
        parent.error_message = "；".join(parts)
    else:
        parent.status = "success"
        parent.stage = "已完成"
        parent.error_message = ""
    db.commit()


def _parent_children(db, parent_id: int) -> list[m.I18nScanTask]:
    """窗口父任务下的提交单元，按提交顺序排列。"""
    return (
        db.query(m.I18nScanTask)
        .filter(m.I18nScanTask.parent_task_id == int(parent_id))
        .order_by(m.I18nScanTask.commit_index.asc(), m.I18nScanTask.id.asc())
        .all()
    )


def unit_status_summary(db, parent_id: int) -> dict:
    """父任务下提交单元的完成情况：续跑前判断“还有没有单元可重跑”。"""
    children = _parent_children(db, parent_id)
    success = sum(1 for item in children if str(item.status) == "success")
    return {"total": len(children), "success": success}


def _next_issue_seq(db, parent_id: int) -> int:
    """续跑时问题序号接着已有问题往后排，不覆盖成功单元已用过的序号。"""
    ids = [int(parent_id)] + [int(item.id) for item in _parent_children(db, parent_id)]
    row = (
        db.query(m.I18nScanIssue.seq_no)
        .filter(m.I18nScanIssue.task_id.in_(ids))
        .order_by(m.I18nScanIssue.seq_no.desc())
        .first()
    )
    return int(row[0] or 0) + 1 if row else 1


def _restore_unit_plan(child) -> None:
    """把单元上次的「运行结果」还原成下一次要跑的「输入计划」。

    `_run_unit` 收尾会把 coverage_json 改写成结果（files→结论 + missing）。续跑不能
    拿结果当计划：未覆盖文件只留在 missing 里，直接重跑会以为无事可做、把单元判成
    0 文件成功。这里按结果+missing 还原完整文件清单与 agent 清单（旧行也兼容）。

    已经审过的文件不重跑：分批后一次超时只丢当批，续跑按 prior 保留已覆盖结论，
    agent 清单只留 missing——否则几百个文件的单元每次续跑都要从头再烧一遍。
    """
    payload = _unit_coverage(child)
    files: list[str] = []
    for path in list((payload.get("files") or {}).keys()) + list(payload.get("missing") or []):
        if path and path not in files:
            files.append(path)
    auto = dict(payload.get("auto_skipped") or {})
    prior: dict[str, dict] = {}
    for path, info in (payload.get("files") or {}).items():
        if not path or not isinstance(info, dict):
            continue
        status = str(info.get("status") or "")
        reason = str(info.get("reason") or "").strip()
        if status == "reviewed" or (status == "skipped" and reason):
            prior[path] = dict(info)
        elif status == "skipped" and info.get("source") == "auto":
            auto.setdefault(path, {"reason": reason, "source": "auto"})
    missing = [item for item in (payload.get("missing") or []) if item and item not in auto]
    agent_files = missing or [item for item in (payload.get("agent_files") or []) if item]
    child.coverage_json = json.dumps({
        "files": {path: {"status": "pending"} for path in files},
        "prior": prior,
        "agent_files": agent_files,
        "auto_skipped": auto,
    }, ensure_ascii=False)
    child.coverage_total = len(files)


def reset_units_for_resume(db, parent_id: int) -> int:
    """续跑前把未成功的单元清回 queued，并删掉上次可能已落的问题。

    成功单元原样保留（问题、覆盖度都不动）；返回全部单元数。调用幂等：
    接口重启续跑和 runner 自身都会调一遍，重复执行只会把 queued 再清一次。
    """
    children = _parent_children(db, parent_id)
    pending = [item for item in children if str(item.status) != "success"]
    if pending:
        db.query(m.I18nScanIssue).filter(
            m.I18nScanIssue.task_id.in_([int(item.id) for item in pending])
        ).delete(synchronize_session=False)
        for child in pending:
            child.status = "queued"
            child.stage = "等待续跑"
            child.progress = 0
            child.error_message = ""
            child.started_at = ""
            child.finished_at = ""
            child.issue_count = 0
            child.ai_issue_count = 0
            child.scanned_files = 0
            child.coverage_files = 0
            # 结果态 coverage_json 还原成重跑用的输入清单（文件 / agent 清单 / 自动跳过）
            _restore_unit_plan(child)
    parent = db.get(m.I18nScanTask, int(parent_id))
    if parent is not None:
        # 父任务的问题数是各单元之和：先把已成功部分恢复回去，续跑期间界面不被旧总数误导
        parent.issue_count = sum(int(item.issue_count or 0) for item in children
                                 if str(item.status) == "success")
        parent.ai_issue_count = parent.issue_count
    db.commit()
    return len(children)


def run_review_task(task_id: int, resume: bool = False) -> None:
    db = SessionLocal()
    plog = None
    try:
        task = db.query(m.I18nScanTask).filter(m.I18nScanTask.id == task_id).first()
        if not task:
            return
        # 已被取消/终结的行不再重跑：否则调度器里的窗口会把用户看到的"已取消"又洗成成功
        if str(task.status) not in rt.ACTIVE_STATUSES:
            return
        if resume:
            reset_units_for_resume(db, int(task.id))
        task.status = "preparing"
        task.stage = "读取图谱快照基准"
        task.progress = 5
        task.started_at = rt.now()
        db.commit()

        repo_name = str(task.repo_name or DEFAULT_REPO_NAME)
        base_info = resolve_baseline(db, repo_name)
        if not base_info["exists"] or not base_info["head"]:
            raise RuntimeError(f"图谱快照不可用：{_snapshot_root(repo_name)}（snapshot_status={base_info['snapshot_status'] or '未发布'}）")
        if base_info["snapshot_status"] != "ready":
            raise RuntimeError(f"图谱快照未就绪（snapshot_status={base_info['snapshot_status'] or '从未发布'}），扫描不在未更新的图谱上进行")
        head = str(task.window_head or "").strip() or base_info["head"]
        if resume:
            # 续跑必须沿用第一次运行时锁定的窗口终点：快照推进不能悄悄换窗口
            head = str(task.commit_hash or "").strip() or head
        if head != base_info["head"]:
            # range 窗口的终点在排队时已锁定：快照若已推进到不含该提交的状态，
            # 宁可直接失败也不把用户指定的区间换成新 HEAD 悄悄扫错。
            resolved = _resolve_commit(base_info["snap"], head)
            if not resolved:
                raise RuntimeError(f"任务窗口锁定的结束提交 {head[:8]} 已不在当前快照中，请重新执行该任务")
            head = resolved
        task.commit_hash = head
        task.base_commit = task.base_commit or ""
        db.commit()

        snap = base_info["snap"]
        rt.set_progress(db, task, status="diffing", stage="计算合入变更", progress=15)
        changed = _changed_files(snap, task.base_commit or "", head)
        task.scanned_files = 0
        task.total_files = len(changed)
        db.commit()

        if rt.cancelled(task_id):
            _finish_cancelled(db, task)
            return

        # 把图谱里的接口/执行流与仓库业务文档塞进 prompt：同一次检视顺带回答
        # “业务上会怎样”，不再多跑一轮模型。失败只降级，不阻断扫描。
        graph_ctx: dict = {}
        try:
            graph_ctx = review_graph.build_context(
                checkout=base_info.get("checkout"), head=head,
                base=task.base_commit or "", changed_files=changed)
        except Exception as exc:
            graph_ctx = {"text": "", "available": False, "reason": str(exc)}
        if graph_ctx.get("available"):
            logger.info("[review] 业务上下文：%s 个接口 / %s 条执行流 / risk=%s",
                        len(graph_ctx.get("routes") or []),
                        len(graph_ctx.get("flows") or []),
                        graph_ctx.get("risk") or "-")
        else:
            logger.info("[review] 业务上下文不可用：%s", graph_ctx.get("reason") or "未知原因")

        task.coverage_total = len(changed)
        db.commit()
        children = _parent_children(db, int(task.id)) if resume else []
        if children and int(task.commit_total or 0) != len(children):
            # 上次在建单元阶段就断了：子任务可能只落了一半，整组重排，避免窗口缺单元
            ids = [int(item.id) for item in children]
            db.query(m.I18nScanIssue).filter(
                m.I18nScanIssue.task_id.in_(ids)).delete(synchronize_session=False)
            db.query(m.I18nScanTask).filter(
                m.I18nScanTask.id.in_(ids)).delete(synchronize_session=False)
            db.commit()
            children = []
        # 父任务日志只记窗口级进度；每个单元的 agent 过程日志在子任务自己的日志里
        plog = rt.JsonlLog(ar.task_log_path(str(task.task_no)))
        if children:
            # 续跑：成功的提交单元原样保留，只把未完成的重新排队
            task.commit_total = len(children)
            db.commit()
            done = sum(1 for item in children if str(item.status) == "success")
            logger.info("[review] 续跑窗口：复用 %s 个成功单元，重跑 %s 个",
                        done, len(children) - done)
            plog.log("INFO", f"续跑窗口 {str(task.base_commit or '')[:8]}..{head[:8]}："
                             f"复用 {done} 个已成功单元，重跑 {len(children) - done} 个")
        else:
            units, gitlink_skip = _plan_units(snap, task.base_commit or "", head, changed,
                                              diff_upstream=bool(to_int(task.diff_upstream, 1)))
            task.commit_total = len(units)
            db.commit()
            logger.info("[review] 窗口拆分：%s 个提交单元 / %s 个文件（gitlink 展开 %s 条）",
                        len(units), len(changed), len(gitlink_skip))
            children = [_new_unit(db, task, index, len(units), unit, gitlink_skip)
                        for index, unit in enumerate(units, 1)]
            db.commit()
            plog.log("INFO", f"窗口 {str(task.base_commit or '')[:8]}..{head[:8]}："
                             f"{len(changed)} 个文件，拆成 {len(units)} 个提交单元")

        seq = _next_issue_seq(db, int(task.id)) if resume else 1
        transient_streak = 0
        for index, child in enumerate(children):
            if rt.cancelled(task_id):
                _mark_children(db, children[index:], "cancelled", "已取消")
                _finish_cancelled(db, task)
                return
            task.progress = min(85, 15 + int(70 * index / max(1, len(children))))
            task.stage = (f"提交 {index + 1}/{len(children)} · "
                          f"{str(child.commit_hash or '')[:8]} {str(child.commit_subject or '')[:40]}")
            db.commit()
            if resume and str(child.status) == "success":
                # 续跑只补未完成：成功单元的覆盖度与问题都保留，不再调 agent
                plog.log("INFO", f"[提交 {index + 1}/{len(children)}] 已成功，续跑跳过 "
                                 f"{str(child.commit_hash or '')[:8]} {child.commit_subject or ''}")
                continue
            plog.log("INFO", f"[提交 {index + 1}/{len(children)}] 开始 "
                             f"{str(child.commit_hash or '')[:8]} {child.commit_subject or ''}")
            try:
                seq, transient_exhausted = _run_unit_with_retry(
                    db, task, child, snap=snap, graph_ctx=graph_ctx,
                    seq_start=seq, plog=plog)
            except InterruptedError:
                _mark_children(db, children[index:], "cancelled", "已取消")
                _finish_cancelled(db, task)
                return
            except ar.AgentUnavailable as exc:
                # CLI 没装/掉登录：后面的提交不会再成功，直接判掉，别把 60 个单元各等一遍
                _mark_children(db, children[index:], "failed", "失败", f"前置失败：{exc}")
                plog.log("ERROR", f"agent 不可用，剩余单元直接判失败：{exc}")
                break
            # 单个单元被网关抖动打掉不算 agent 不可用；只有连续几个单元都这样才中止整批
            transient_streak = transient_streak + 1 if transient_exhausted else 0
            plog.log("INFO" if str(child.status) == "success" else "ERROR",
                     f"[提交 {index + 1}/{len(children)}] {child.status} "
                     f"覆盖 {child.coverage_files}/{child.coverage_total}，"
                     f"问题 {child.issue_count}"
                     + (f"；{child.error_message}" if child.error_message else ""))
            if transient_streak >= MAX_CONSECUTIVE_TRANSIENT:
                _mark_children(db, children[index + 1:], "failed", "失败",
                               f"前置失败：连续 {transient_streak} 个提交单元遇到模型网关瞬时故障")
                plog.log("ERROR", f"连续 {transient_streak} 个提交单元遇到模型网关瞬时故障，"
                                  f"判定 agent 整体不可用，剩余单元直接判失败")
                break

        _finalize_parent(db, task, children, changed)
    except InterruptedError:
        task = db.query(m.I18nScanTask).filter(m.I18nScanTask.id == task_id).first()
        if task:
            _finish_cancelled(db, task)
    except Exception as exc:
        try:
            task = db.query(m.I18nScanTask).filter(m.I18nScanTask.id == task_id).first()
            if task:
                by_cancel = rt.cancelled(task_id)
                task.status = "cancelled" if by_cancel else "failed"
                task.stage = "已取消" if by_cancel else "失败"
                task.error_message = "" if by_cancel else str(exc)
                task.finished_at = rt.now()
                db.commit()
        except Exception:
            pass
    finally:
        if plog:
            plog.close()
        rt.release(task_id)
        db.close()
        _write_back_config(task_id)   # 自开会话：此时主会话已关，回填不能依赖它的对象


def _write_back_config(task_id: int) -> None:
    """把终态回填到所属扫描任务，界面"最近一次自动执行结果"据此显示。

    写在 runner 而不是调度器回调里：cron 与 run-now 走同一条执行链，只写在 cron 侧
    会让"立即执行"跑完后状态永远停在 running。
    纯手动触发（可能带临时改过的窗口参数）不改配置的历史口径。
    """
    db = SessionLocal()
    try:
        task = db.query(m.I18nScanTask).filter(m.I18nScanTask.id == task_id).first()
        if not task or not task.config_id or str(task.trigger) not in ("cron", "run_now"):
            return
        cfg = db.get(m.ScanConfig, to_int(task.config_id))
        if not cfg or str(cfg.pipeline_code) != PIPELINE_CODE:
            return
        cfg.last_task_id = task_id
        cfg.last_run_status = str(task.status)
        cfg.last_error = "" if str(task.status) == "success" else str(task.error_message or task.stage or "")
        db.commit()
    except Exception as exc:  # 回填失败不能把扫描本身判为失败
        logger.warning(f"[review] 回填配置结果失败 task={task_id}: {exc}")
    finally:
        db.close()


def _finish_cancelled(db, task) -> None:
    task.status = "cancelled"
    task.stage = "已取消"
    task.finished_at = rt.now()
    db.commit()


def start_review_task(task_id: int, resume: bool = False) -> None:
    rt.register(task_id)
    thread = threading.Thread(target=_boot, args=(task_id, resume), daemon=True)
    thread.start()


def _boot(task_id: int, resume: bool = False) -> None:
    rt.bind(task_id)
    run_review_task(task_id, resume=resume)


__all__ = [
    "PIPELINE_CODE", "PIPELINE_NAME", "UNIT_PIPELINE_CODE", "DEFAULT_REPO_NAME",
    "BOOTSTRAP_WINDOW_COMMITS", "FULL_WINDOW_COMMITS",
    "ReviewSkip", "run_review_task", "start_review_task", "resolve_baseline", "_snapshot_root",
    "create_review_task", "active_review_task", "last_scanned_head", "plan_window",
    "_plan_units", "_finalize_parent",
]
