"""把 review 窗口拆成「一提交一任务」，并核对覆盖度。

之前一个窗口（首次可达上百个提交、数百个文件）只跑一次 agent 检视，结果 agent 会
自己挑重点：后端看了、前端 390 个文件一个没打开，任务却仍是 success。这里把
「审了没有」变成可计算的事实，而不是 agent 的自述：

1. `commit_units` 按非 merge 提交拆单元；merge 带进来的、或冲突解决产生的剩余
   文件单独成一个「窗口剩余变更」单元，保证单元文件并集 = 窗口 diff。
2. 每个单元都要求 agent 输出「覆盖清单」；`map_coverage` 把清单映射回该单元的真实
   文件列表。
3. 父任务只把「所有单元都结束且并集覆盖整个窗口」判为 success；否则 failed 并列出
   未覆盖文件，下次从同一个 last_scanned_head 重来，不把没审过的内容当成扫过。

锁文件/构建产物/二进制没有审阅价值，落在 `auto_skip_reason` 里直接记「跳过：<原因>」，
既不浪费 agent 的注意力，也仍然出现在覆盖账上。
"""

from __future__ import annotations

import json
import re

FRONTEND_PREFIXES = ("projects/ui/",)
BACKEND_PREFIXES = (
    "projects/backend/",
    "projects/channel-gateway/",
    "projects/plugins/",
    "FastGPT/",
)

AUTO_SKIP_RULES = (
    (re.compile(r"(^|/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$", re.I), "锁文件"),
    (re.compile(r"(^|/)(dist|build|node_modules|\.next|coverage)/", re.I), "构建产物"),
    (re.compile(r"\.(png|jpe?g|gif|ico|webp|bmp|woff2?|ttf|eot|map|mp4|mp3|zip|gz|tgz|pdf)$",
                re.I), "二进制/静态资源"),
)

_REVIEWED_RE = re.compile(r"已检视|已审查|已检查|已查看|已核对|已确认|无问题|无异常|正常|"
                          r"reviewed|checked|passed|looks?\s+good", re.I)
_SKIPPED_RE = re.compile(r"跳过|skipped|not\s+applicable|n/?a|无需|不涉及", re.I)
_HEADING_RE = re.compile(r"^\s{0,3}#{1,6}\s*(.+?)\s*$")
_BULLET_RE = re.compile(r"^\s*[-*+]\s*`?([^`\s：:]{3,})`?\s*[：:]\s*(.+?)\s*$")
_PATH_HINT_RE = re.compile(r"/|\.[A-Za-z0-9]{1,8}$")


def normalize_path(raw: object) -> str:
    """把 agent/CLI 写出来的各种路径形态收敛成仓库相对路径。"""
    text = str(raw or "").strip().strip("`'\"")
    text = text.replace("\\", "/")
    while text.startswith("./"):
        text = text[2:]
    if text.startswith("file://"):
        text = text[7:]
    # git diff 的前缀 / 绝对路径 / 仓库目录前缀
    for prefix in ("a/", "b/"):
        if text.startswith(prefix):
            text = text[2:]
            break
    for marker in ("/data/kb/checkouts/", "/data/kb/serve/"):
        if marker in text:
            tail = text.split(marker, 1)[1]
            # 结构是 <repo>/<仓库内相对路径>：去掉仓名那一层
            text = tail.split("/", 1)[1] if "/" in tail else tail
            break
    text = re.sub(r":\d+(?:-\d+)?$", "", text)
    return text.strip()


def surface_of(path: str) -> str:
    path = normalize_path(path)
    if any(path.startswith(prefix) for prefix in FRONTEND_PREFIXES):
        return "frontend"
    if any(path.startswith(prefix) for prefix in BACKEND_PREFIXES):
        return "backend"
    return "other"


def surface_counts(files: list[str]) -> dict[str, int]:
    counts = {"frontend": 0, "backend": 0, "other": 0}
    for item in files:
        counts[surface_of(item)] += 1
    return counts


def auto_skip_reason(path: str) -> str:
    for pattern, reason in AUTO_SKIP_RULES:
        if pattern.search(normalize_path(path)):
            return reason
    return ""


def split_auto_skip(files: list[str]) -> tuple[list[str], dict[str, dict]]:
    """返回 (需要 agent 检视的文件, 直接记跳过并带原因的文件)。"""
    agent_files: list[str] = []
    skipped: dict[str, dict] = {}
    for item in files:
        path = normalize_path(item)
        if not path:
            continue
        reason = auto_skip_reason(path)
        if reason:
            skipped[path] = {"status": "skipped", "reason": reason, "source": "auto"}
        elif path not in agent_files:
            agent_files.append(path)
    return agent_files, skipped


# ---------------------------------------------------------------- 单元拆分

def commit_units(git, snap, *, base: str, head: str, max_units: int = 1000) -> list[dict]:
    """按非 merge 提交拆单元；`git` 是 (repo, *args, timeout=) -> str 的调用器。

    返回 [{sha, subject, base, files, residual}]，只含真正改动过文件的提交。
    """
    if not base or not head or base == head:
        return []
    try:
        shas = git(snap, "rev-list", "--reverse", "--no-merges", f"{base}..{head}",
                   timeout=300).splitlines()
    except Exception:
        return []
    units: list[dict] = []
    for raw in shas[:max_units]:
        sha = raw.strip()
        if not sha:
            continue
        try:
            parents = git(snap, "rev-list", "--parents", "-n", "1", sha, timeout=60).split()
        except Exception:
            continue
        has_parent = len(parents) > 1
        try:
            if has_parent:
                files = git(snap, "diff", "--name-only", f"{sha}^..{sha}", timeout=120).splitlines()
                unit_base = f"{sha}^"
            else:
                files = git(snap, "diff-tree", "--root", "--no-commit-id", "--name-only",
                            "-r", sha, timeout=120).splitlines()
                unit_base = ""
        except Exception:
            continue
        normalized = []
        for item in files:
            path = normalize_path(item)
            if path and path not in normalized:
                normalized.append(path)
        if not normalized:
            continue
        try:
            subject = git(snap, "log", "-1", "--format=%s", sha, timeout=60).strip()
        except Exception:
            subject = ""
        units.append({"sha": sha, "subject": subject, "base": unit_base,
                      "files": normalized, "residual": False})
    return units


def residual_units(units: list[dict], window_files: list[str], *, base: str, head: str,
                   chunk: int = 80) -> list[dict]:
    """窗口 diff 里没有被任何单元覆盖的文件（merge/冲突解决），按批补成单元。

    `base..head` 与逐提交 diff 的并集并不总是相等：merge 提交自身对第一父的差异
    可能包含侧支已审过的内容，也可能包含只在合并时出现的冲突解决。这里只补“谁都没
    碰过”的那部分，避免重复审查。
    """
    seen: set[str] = set()
    for unit in units:
        seen.update(unit["files"])
    left: list[str] = []
    for item in window_files:
        path = normalize_path(item)
        if path and path not in seen and path not in left:
            left.append(path)
    if not left:
        return []
    out: list[dict] = []
    for index in range(0, len(left), max(1, chunk)):
        part = left[index:index + chunk]
        out.append({
            "sha": head,
            "subject": "窗口剩余变更（合并/冲突解决等）" + (f" 第{index // chunk + 1}批" if len(left) > chunk else ""),
            "base": base,
            "files": part,
            "residual": True,
        })
    return out


def units_cover(units: list[dict], window_files: list[str]) -> list[str]:
    """返回窗口里没被任何单元认领的文件。"""
    seen: set[str] = set()
    for unit in units:
        seen.update(unit["files"])
    return [normalize_path(item) for item in window_files if normalize_path(item) not in seen]


# ---------------------------------------------------------------- gitlink 展开

def _pins_from_raw(raw: str) -> dict[str, list[tuple[str, str]]]:
    """git diff --raw 输出里的 gitlink（mode 160000）条目：{子模块路径: [(旧pin, 新pin)]}。"""
    pins: dict[str, list[tuple[str, str]]] = {}
    for line in str(raw or "").splitlines():
        meta, _, path = line.partition("\t")
        cols = meta.split()
        if len(cols) >= 5 and cols[0].lstrip(":") == "160000" and cols[1] == "160000":
            p = normalize_path(path)
            if p:
                pins.setdefault(p, []).append((cols[2], cols[3]))
    return pins


def expand_gitlink_files(git, snap, path: str, pins, *, max_files: int = 400) -> list[str]:
    """子模块 bump → 子模块内部变更文件（带子模块路径前缀）；解析不出返回 []。

    快照是 full clone，上游 pin 对象通常都在；缺对象/超时就放弃展开，
    由调用方记 skipped+原因，绝不把 gitlink 伪文件留给覆盖度去死锁。
    """
    files: list[str] = []
    for old, new in pins:
        if not old or not new or old == new:
            continue
        try:
            out = git(snap / path, "diff", "--name-only", f"{old}..{new}", timeout=120)
        except Exception:
            return []
        for item in out.splitlines():
            p = normalize_path(item)
            if not p:
                continue
            full = f"{path}/{p}"
            if full not in files:
                files.append(full)
            if len(files) >= max_files:
                return files
    return files


def _gitlink_skip_record(expanded_count: int, include_upstream: bool) -> dict:
    if expanded_count:
        return {"status": "skipped",
                "reason": f"子模块指针变更（已展开为 {expanded_count} 个上游内部文件）",
                "source": "auto"}
    reason = ("子模块指针变更（本次配置不追上游内部变更）" if not include_upstream
              else "子模块指针变更（快照缺少上游 pin 对象，无法展开内部 diff）")
    return {"status": "skipped", "reason": reason, "source": "auto"}


def expand_unit_gitlinks(git, snap, unit: dict, *, include_upstream: bool = True):
    """把提交单元文件清单里的 gitlink（submodule bump 伪文件）替换/记跳过。

    `git diff --name-only` 会把 submodule bump 列成一条与子模块同名的伪文件
    （gitlink，mode 160000）：agent 打不开它，覆盖度永远差一个文件，任务死锁
    （155 实测 C002「未覆盖文件：FastGPT」）。返回 (files, skipped)：

    - include_upstream 且 pin 对象可解析 → 替换为上游内部变更文件（这才是
      「包含 submodule 合入」该审的东西），gitlink 本身记 skipped+原因；
    - 否则 gitlink 记 skipped+原因，不进 agent 的必覆盖清单。
    """
    files = list(unit.get("files") or [])
    sha = str(unit.get("sha") or "")
    base_rev = str(unit.get("base") or "")
    if not files or not sha:
        return files, {}
    try:
        if base_rev:
            raw = git(snap, "diff", "--raw", "--no-color", f"{base_rev}..{sha}", timeout=120)
        else:
            raw = git(snap, "diff-tree", "--root", "--no-commit-id", "--raw", sha, timeout=120)
    except Exception:
        return files, {}
    pins = _pins_from_raw(raw)
    if not pins:
        return files, {}
    skipped: dict[str, dict] = {}
    out: list[str] = []
    for item in files:
        p = normalize_path(item)
        pairs = pins.get(p)
        if not pairs:
            if item not in out:
                out.append(item)
            continue
        expanded = expand_gitlink_files(git, snap, p, pairs) if include_upstream else []
        skipped[p] = _gitlink_skip_record(len(expanded), include_upstream)
        for full in expanded:
            if full not in out:
                out.append(full)
    return out, skipped


def window_gitlink_skip(git, snap, base: str, head: str, *, include_upstream: bool = True) -> dict:
    """窗口级 gitlink 兜底：没被任何提交单元认领的 submodule bump（如经 merge 进来）。

    返回 {路径: skip 记录}，与 expand_unit_gitlinks 的 skipped 同构。
    """
    if not base or not head or base == head:
        return {}
    try:
        raw = git(snap, "diff", "--raw", "--no-color", f"{base}..{head}", timeout=120)
    except Exception:
        return {}
    skipped: dict[str, dict] = {}
    for path, pairs in _pins_from_raw(raw).items():
        expanded = expand_gitlink_files(git, snap, path, pairs) if include_upstream else []
        skipped[path] = _gitlink_skip_record(len(expanded), include_upstream)
    return skipped


# ---------------------------------------------------------------- 覆盖清单

def _status_of(cell: str) -> tuple[str, str]:
    """把 agent 写的结论单元格翻成 (reviewed|skipped|unknown, 原因)。"""
    text = str(cell or "").strip().strip("`")
    text = re.sub(r"^[✅✔✓🟢❌⚠️\s]+", "", text)
    if _REVIEWED_RE.search(text):
        return "reviewed", ""
    match = _SKIPPED_RE.search(text)
    if match:
        reason = text[match.end():].lstrip("：:，, ;；-")
        return "skipped", reason.strip()
    return "unknown", ""


def _table_cells(line: str) -> list[str]:
    stripped = line.strip()
    if not stripped.startswith("|"):
        return []
    return [cell.strip() for cell in stripped.strip("|").split("|")]


def _looks_like_path(text: str) -> bool:
    text = normalize_path(text)
    if not text or len(text) > 400:
        return False
    low = text.lower()
    if low in ("文件", "file", "path", "路径", "文件路径"):
        return False
    return bool(_PATH_HINT_RE.search(text))


def parse_coverage_text(text: str) -> dict[str, dict]:
    """从 Markdown 覆盖清单里提取 {文件: {status, reason}}。

    兼容表格与 `- 文件：已检视` 两种写法；只认结论列能判成 reviewed/skipped 的行，
    避免把报告里别的表格误当覆盖清单。
    """
    rows: dict[str, dict] = {}
    for line in (text or "").splitlines():
        cells = _table_cells(line)
        if len(cells) >= 2 and _looks_like_path(cells[0]):
            status, reason = _status_of(cells[1])
            if status != "unknown":
                rows[normalize_path(cells[0])] = {"status": status, "reason": reason,
                                                  "source": "agent"}
            continue
        bullet = _BULLET_RE.match(line)
        if bullet and _looks_like_path(bullet.group(1)):
            status, reason = _status_of(bullet.group(2))
            if status != "unknown":
                rows[normalize_path(bullet.group(1))] = {"status": status, "reason": reason,
                                                        "source": "agent"}
    return rows


def coverage_from_payload(payload: dict | None) -> dict[str, dict]:
    """JSON 报告的 coverage 数组；没有就返回空。"""
    if not isinstance(payload, dict):
        return {}
    items = payload.get("coverage")
    if not isinstance(items, list):
        return {}
    rows: dict[str, dict] = {}
    for item in items:
        if not isinstance(item, dict):
            continue
        path = normalize_path(item.get("file") or item.get("path") or "")
        if not path:
            continue
        raw_status = str(item.get("status") or item.get("result") or "")
        reason = str(item.get("reason") or item.get("note") or "").strip()
        if _REVIEWED_RE.search(raw_status):
            rows[path] = {"status": "reviewed", "reason": "", "source": "agent"}
        elif _SKIPPED_RE.search(raw_status):
            rows[path] = {"status": "skipped", "reason": reason, "source": "agent"}
    return rows


def collect_coverage(text: str, payload: dict | None = None) -> dict[str, dict]:
    rows = parse_coverage_text(text)
    rows.update(coverage_from_payload(payload))
    return rows


def _match_one(path: str, files: list[str], files_set: set[str]) -> str:
    if path in files_set:
        return path
    suffix_hits = [item for item in files
                   if item.endswith("/" + path) or path.endswith("/" + item)]
    return suffix_hits[0] if len(suffix_hits) == 1 else ""


def map_coverage(files: list[str], rows: dict[str, dict]) -> dict[str, dict]:
    """把 agent 写的路径映射回真实文件列表；同一文件多次出现时 reviewed 优先。"""
    files_list = [normalize_path(item) for item in files]
    files_set = set(files_list)
    out: dict[str, dict] = {}
    for raw, info in (rows or {}).items():
        path = normalize_path(raw)
        target = _match_one(path, files_list, files_set)
        if not target:
            continue
        previous = out.get(target)
        if previous and previous.get("status") == "reviewed":
            continue
        out[target] = dict(info)
    return out


def merge_coverage(dst: dict[str, dict], src: dict[str, dict]) -> dict[str, dict]:
    for path, info in (src or {}).items():
        previous = dst.get(path)
        if previous and previous.get("status") == "reviewed":
            continue
        dst[path] = dict(info)
    return dst


def coverage_stats(files: list[str], coverage: dict[str, dict]) -> dict:
    """覆盖口径：reviewed 或「skipped + 原因」算覆盖；跳过但没原因不算。"""
    covered: list[str] = []
    missing: list[str] = []
    for item in files:
        path = normalize_path(item)
        info = coverage.get(path) or {}
        status = str(info.get("status") or "")
        reason = str(info.get("reason") or "").strip()
        if status == "reviewed" or (status == "skipped" and reason):
            covered.append(path)
        else:
            missing.append(path)
    total = len([item for item in files if normalize_path(item)])
    return {"covered": len(covered), "total": total, "missing": missing,
            "percent": round(len(covered) * 100 / total, 1) if total else 100.0}


__all__ = [
    "normalize_path", "surface_of", "surface_counts", "auto_skip_reason", "split_auto_skip",
    "commit_units", "residual_units", "units_cover",
    "parse_coverage_text", "coverage_from_payload", "collect_coverage",
    "map_coverage", "merge_coverage", "coverage_stats",
    "_pins_from_raw", "expand_gitlink_files", "expand_unit_gitlinks", "window_gitlink_skip",
]
