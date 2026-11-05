"""代码 review 的业务上下文：把「改了哪些符号」翻成「哪些接口/业务流程会受影响」。

review 报告原先只有技术口径（文件:行号 + 为什么坏），对不熟悉业务的人等于天书。
图谱里本来就有 Route / Process（执行流），仓库自带 `doc/kb/业务知识库`，
把这两份上下文在**检视前**喂给 agent，它才有机会写出「谁在什么场景下会遇到什么」。

三个约束：
1. 只读：detect-changes / cypher 都是查询，不写图谱、不碰构建槽；
2. 失败不阻断：图谱缺失、索引落后、CLI 未安装都只让上下文变空，review 照跑；
3. 不做二次模型调用：数据在这里拼好，业务影响由同一次检视回答，避免多花一轮
   （csc 的第二轮格式转换实测不可靠）。
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from pathlib import Path

from app.config import settings
from app.gitnexus_home import gitnexus_home_dir

# 业务文档摘要的预算：prompt 是给模型读的，不是把整份知识库搬进去
CORE_DOC_CHARS = 2400
FLOW_DOC_CHARS = 1600
MAX_ROUTES = 12
MAX_SYMBOLS = 20
MAX_FLOWS = 10

BUSINESS_DOC_DIR = Path("doc/kb/业务知识库")
BUSINESS_DOCS = ("核心业务领域.md", "业务流程索引.md", "业务流程详解.md")


def _gitnexus_cmd(checkout: Path) -> list[str]:
    """全局 CLI 优先，回落仓内 .gitnexus/run.cjs（与 kb_group 同款兜底）。"""
    exe = shutil.which(str(settings.kb_gitnexus_cmd or "gitnexus"))
    if exe:
        return [exe]
    node = shutil.which("node")
    runner = checkout / ".gitnexus" / "run.cjs"
    if node and runner.exists():
        return [node, str(runner)]
    return []


def _run(cmd: list[str], *, cwd: Path | None = None, timeout: int = 120) -> str:
    proc = subprocess.run(
        cmd, cwd=str(cwd) if cwd else None, capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=timeout,
        env={**os.environ, "GITNEXUS_HOME": str(gitnexus_home_dir())},
    )
    if proc.returncode != 0:
        raise RuntimeError((proc.stderr or proc.stdout or "gitnexus 执行失败").strip()[:500])
    return (proc.stdout or "").strip()


def _meta_last_commit(checkout: Path) -> str:
    try:
        meta = json.loads((checkout / ".gitnexus" / "meta.json").read_text(encoding="utf-8"))
    except Exception:
        return ""
    return str(meta.get("lastCommit") or "")


def _json_from_cli(stdout: str) -> dict:
    """CLI 会先打印一行 banner，再从第一个 `{` 起是 JSON。"""
    idx = stdout.find("{")
    if idx < 0:
        return {}
    try:
        payload = json.loads(stdout[idx:])
    except json.JSONDecodeError:
        return {}
    return payload if isinstance(payload, dict) else {}


def _parse_detect_changes(text: str) -> dict:
    """解析 `detect-changes` 的人读输出（该命令没有 --json）。

    只取摘要、变更符号与受影响执行流；格式对不上时返回空列表，不影响其余上下文。
    """
    out: dict[str, object] = {"summary": "", "risk": "", "symbols": [], "flows": []}
    mode = ""
    for raw in (text or "").splitlines():
        line = raw.strip()
        if not line:
            mode = "" if mode == "flows" else mode
            continue
        if line.startswith("Changes:"):
            out["summary"] = line
            continue
        if line.startswith("Risk level:"):
            out["risk"] = line.split(":", 1)[1].strip()
            continue
        if line.startswith("Changed symbols:"):
            mode = "symbols"
            continue
        if line.startswith("Affected execution flows:"):
            mode = "flows"
            continue
        if line.startswith("•"):
            if mode == "flows":
                out["flows"].append(line.lstrip("• ").strip())
            continue
        if mode == "symbols" and "→" in line:
            out["symbols"].append(line)
    out["symbols"] = list(out["symbols"])[:MAX_SYMBOLS]
    out["flows"] = list(out["flows"])[:MAX_FLOWS]
    return out


def _routes_for_files(checkout: Path, changed_files: list[str]) -> dict[str, list[str]]:
    """图谱里的 Route 节点：本次改到的文件暴露了哪些对外接口，按文件分组。"""
    files = [item for item in changed_files if item][:80]
    if not files:
        return {}
    quoted = ",".join("'" + item.replace("\\", "/").replace("'", "''") + "'" for item in files)
    query = f"MATCH (r:Route) WHERE r.filePath IN [{quoted}] RETURN r"
    payload = _json_from_cli(_run([*_gitnexus_cmd(checkout), "cypher", query,
                                   "--repo", str(checkout.resolve())], timeout=120))
    markdown = str(payload.get("markdown") or "")
    routes: dict[str, list[str]] = {}
    for line in markdown.splitlines():
        line = line.strip()
        if not line.startswith("| {"):
            continue
        cell = line[2:].rstrip()
        if cell.endswith("|"):
            cell = cell[:-1].rstrip()
        try:
            row = json.loads(cell)
        except json.JSONDecodeError:
            continue
        method = str(row.get("method") or "").strip()
        name = str(row.get("name") or "").strip()
        handler = str(row.get("handlerSymbolId") or "").rsplit(":", 1)[-1]
        if not name:
            continue
        label = f"{method} {name}".strip()
        if handler:
            label += f"（{handler}）"
        path = str(row.get("filePath") or "").replace("\\", "/")
        bucket = routes.setdefault(path, [])
        if label not in bucket:
            bucket.append(label)
    return routes


def _read_limited(path: Path, limit: int) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")[:limit].strip()
    except Exception:
        return ""


def _business_digest(checkout: Path) -> tuple[str, list[str]]:
    """业务知识库摘要 + 可用文档路径：给 agent 一个业务词汇表。"""
    base = checkout / BUSINESS_DOC_DIR
    found = [item for item in BUSINESS_DOCS if (base / item).is_file()]
    if not found:
        return "", []
    parts: list[str] = []
    core = _read_limited(base / "核心业务领域.md", CORE_DOC_CHARS)
    if core:
        parts.append("【服务与业务场景】\n" + core)
    flow_lines: list[str] = []
    for item in ("业务流程索引.md", "业务流程详解.md"):
        text = _read_limited(base / item, FLOW_DOC_CHARS)
        if not text:
            continue
        for raw in text.splitlines():
            line = raw.strip()
            if line.startswith("### ") or line.startswith("**入口**") or line.startswith("**核心步骤**"):
                flow_lines.append(line)
    if flow_lines:
        parts.append("【业务流程与入口】\n" + "\n".join(flow_lines[:40]))
    return "\n\n".join(parts), [str(BUSINESS_DOC_DIR / item).replace("\\", "/")
                                for item in found]


def build_context(*, checkout: Path | None, head: str, base: str,
                  changed_files: list[str]) -> dict:
    """组装检视用的业务上下文；任何一步失败都降级为空，不抛异常给任务。

    返回 `{"available", "reason", "text", "routes", "flows", "risk", "docs"}`。
    """
    empty = {"available": False, "reason": "", "text": "", "routes": [],
             "flows": [], "risk": "", "docs": [], "file_routes": {}, "symbol_files": {}}
    if checkout is None:
        return {**empty, "reason": "未找到该仓的构建检出目录"}
    checkout = Path(checkout)
    if not (checkout / ".gitnexus" / "meta.json").is_file():
        return {**empty, "reason": "该仓没有可用的代码图谱"}
    indexed = _meta_last_commit(checkout)
    if head and indexed and indexed != head:
        return {**empty,
                "reason": f"图谱索引停留在 {indexed[:8]}，与本次扫描 HEAD {head[:8]} 不一致"}
    cmd = _gitnexus_cmd(checkout)
    if not cmd:
        return {**empty, "reason": "GitNexus CLI 不可用"}

    changes: dict = {}
    if base and base != head:
        try:
            changes = _parse_detect_changes(_run(
                [*cmd, "detect-changes", "--scope", "compare", "--base-ref", base,
                 "--repo", str(checkout.resolve())], timeout=180))
        except Exception:
            changes = {}

    routes_by_file: dict[str, list[str]] = {}
    try:
        routes_by_file = _routes_for_files(checkout, changed_files)
    except Exception:
        routes_by_file = {}
    routes = [label for labels in routes_by_file.values() for label in labels][:MAX_ROUTES]

    digest, docs = _business_digest(checkout)
    symbols = list(changes.get("symbols") or [])
    flows = list(changes.get("flows") or [])
    if not (routes or symbols or flows or digest):
        return {**empty, "reason": "图谱与业务文档都没有给出可用上下文"}

    lines = ["【业务上下文（来自代码图谱与本仓业务文档）】",
             "用途：判断这条改动会影响哪些业务能力；与代码事实冲突时以代码为准。"]
    summary = str(changes.get("summary") or "")
    if summary:
        lines.append(f"- 变更规模：{summary}")
    risk = str(changes.get("risk") or "")
    if risk:
        lines.append(f"- 图谱风险级别：{risk}")
    if routes:
        lines.append("- 本次改动触及的对外接口：")
        lines.extend(f"  - {item}" for item in routes)
    if flows:
        lines.append("- 图谱判定会受影响的执行流：")
        lines.extend(f"  - {item}" for item in flows)
    if symbols:
        lines.append("- 变更符号（前几条）：")
        lines.extend(f"  - {item}" for item in symbols[:12])
    if docs:
        lines.append("- 业务文档：" + "、".join(docs) + "（需要更多细节时直接 Read）")
    if digest:
        lines.append("- 业务背景摘要：\n" + digest)
    return {
        "available": True,
        "reason": "",
        "text": "\n".join(lines),
        "routes": routes,
        "flows": flows,
        "risk": risk,
        "docs": docs,
        "file_routes": routes_by_file,
        "symbol_files": _symbol_files(changes),
    }


def _symbol_files(changes: dict) -> dict[str, list[str]]:
    """`Function foo → src/x.py` 这类行拆成 文件 → 符号名，供问题反查执行流。"""
    out: dict[str, list[str]] = {}
    for line in changes.get("symbols") or []:
        if "→" not in line:
            continue
        left, right = line.split("→", 1)
        name = left.strip().split()[-1] if left.strip() else ""
        path = right.strip().replace("\\", "/")
        if not (name and path):
            continue
        bucket = out.setdefault(path, [])
        if name not in bucket:
            bucket.append(name)
    return out


def _match_paths(target: str, paths) -> list[str]:
    """问题里的 `文件:行号` 可能只写了文件尾巴（`parse.py`），按后缀认。"""
    target = (target or "").replace("\\", "/")
    while target.startswith("./"):
        target = target[2:]
    if not target:
        return []
    return [path for path in paths
            if path == target or path.endswith("/" + target)
            or target.endswith("/" + path)]


def annotate_findings(findings: list[dict], ctx: dict) -> list[dict]:
    """用图谱给每条问题补「受影响的接口/执行流」，只填 agent 没写的部分。

    agent 并不总是写 affected_entries（实测 csc 常整段忽略），但问题落在哪个文件、
    这个文件暴露了哪个 Route、改到的符号又被哪条执行流引用，图谱里都是确定的。
    这里只做确定性映射，不生成业务结论——业务影响仍以 agent 为准，没写就如实留空。
    """
    routes_by_file = ctx.get("file_routes") or {}
    symbols_by_file = ctx.get("symbol_files") or {}
    flows = list(ctx.get("flows") or [])
    if not (routes_by_file or symbols_by_file):
        return findings
    for item in findings:
        if str(item.get("affected_entries") or "").strip():
            continue
        location = str(item.get("code_location") or "")
        if not location or location.startswith("证据不足"):
            continue
        path = re.sub(r":\d+(?:-\d+)?$", "", location).replace("\\", "/")
        entries: list[str] = []
        for hit in _match_paths(path, list(routes_by_file)):
            entries.extend(routes_by_file[hit])
        names: list[str] = []
        for hit in _match_paths(path, list(symbols_by_file)):
            names.extend(symbols_by_file[hit])
        for flow in flows:
            if any(name and name in flow for name in names):
                entries.append("流程：" + flow)
        if not entries:
            continue
        deduped: list[str] = []
        for entry in entries:
            if entry not in deduped:
                deduped.append(entry)
        item["affected_entries"] = "；".join(deduped[:3])
    return findings


__all__ = ["build_context", "annotate_findings"]
