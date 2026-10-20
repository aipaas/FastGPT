"""固定 agent-builder UI 中英文扫描任务执行器。

页面定位和语言切换判断均来自代码静态分析：不会假装执行真实浏览器页面。
扫描覆盖 projects/ui 与 projects/backend，并识别仓库内的多模式语言处理：
三元/switch/if 语言分支、isZh 式布尔别名、二元（en/中文）分支与 parseI18nString
回退链、数据级多语言映射对象、<Trans i18nKey>、动态 key 和 t() 中文兜底默认值。
仓库地址不接受任务请求传入，任务只使用下面的固定配置或服务端环境变量覆盖的
本地 checkout 目录（I18N_SCAN_SOURCE）。本地 checkout 模式会在扫描前自动
 fetch 所选分支并以临时 worktree 物化 origin/<branch> 最新代码；更新失败
时降级扫描 checkout 当前状态。
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import requests
from collections import defaultdict
from datetime import datetime
from pathlib import Path

from app.database import SessionLocal
from app.config import settings
from app import models as m

PIPELINE_CODE = "agent-builder-i18n"
PIPELINE_NAME = "agent-builder 中英文扫描"
REPOSITORY = "https://git.sangfor.com/aipaas/apps/agent-builder"
LANGUAGES = ("zh-CN", "zh-Hant", "en")
SOURCE_EXTENSIONS = {".ts", ".tsx", ".js", ".jsx"}
EXCLUDED_DIRS = {
    "node_modules", ".next", "dist", "build", "coverage", "public",
    ".git", ".turbo", "out", ".cache", "__tests__", "test", "tests",
    # mocks/ 与 *.test.tsx、api-types.ts 属于演示数据、测试夹具和生成代码：
    # 其中的三语映射对象与中文 fixture 不是真实 UI 硬编码，扫描只会产生噪音
    "mocks",
}
EXCLUDED_FILE_SUFFIXES = (".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx")
EXCLUDED_FILE_NAMES = {"api-types.ts"}

_cancel_events: dict[int, threading.Event] = {}
_cancel_lock = threading.Lock()

CHINESE_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
CHINESE_RUN_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]{2,}")
CALL_RE = re.compile(
    r"\b(?P<fn>t|i18nT)\s*\(\s*(?P<quote>['\"`])"
    r"(?P<key>[^'\"`\n]+?)(?P=quote)"
)
I18N_ATTR_RE = re.compile(r"\bi18nKey\s*=\s*['\"]([^'\"]+)['\"]")
TRANS_CLOSE_RE = re.compile(r"</Trans\s*>")
TEXT_ATTR_RE = re.compile(
    r"(?:placeholder|aria-label|label|title|tooltip|description|helperText|header|"
    r"buttonText|confirmText|cancelText|emptyText|noDataText)\s*=\s*"
    r"['\"]([^'\"]{2,})['\"]"
)
JSX_TEXT_RE = re.compile(r">([^<>{}\n]*[A-Za-z]{2,}[^<>{}\n]*)<")
IMPORT_RE = re.compile(
    r"(?:import\s+(?:[\s\S]*?\s+from\s+)?|export\s+[\s\S]*?\s+from\s+|import\s*\()"
    r"['\"]([^'\"]+)['\"]"
)
# 语言选择器标识：lang/locale/language/i18n.language/getLang（root 双值体系也使用同名变量）
SELECTOR_TOKEN = r"(?:i18n\.(?:language|resolvedLanguage)|\blang(?:uage)?\b|\blocale\b|\bgetLang\s*\()"
# 语种子句判定：选择器（含 isZh/isEnglish 别名）必须真正参与比较/索引/分支，
# 避免旧版“窗口内任意 === + 三语字面量”就把无关中文行判成非问题的宽松匹配
EN_TOKEN_RE = re.compile(r"(?<![\w-])en(?![\w-])")
ZH_TOKEN_RE = re.compile(r"(?<![\w-])zh(?![\w-])")
UI_LITERAL_RE = re.compile(
    r"<[A-Za-z][^>]*>[^<]*[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]"
    r"|[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff][^<]*</[A-Za-z][^>]*>"
    r"|<>[^<]*[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]"
    r"|[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff][^<]*</>"
)
UI_PROP_RE = re.compile(
    r"\b(?:placeholder|aria-label|label|title|tooltip|description|helperText|header|"
    r"buttonText|confirmText|cancelText|emptyText|noDataText)\s*[:=]",
    re.IGNORECASE,
)
UI_FEEDBACK_RE = re.compile(r"\b(?:toast|notify|notification|alert|setError|setMessage)\s*(?:\.\w+)?\s*\(", re.IGNORECASE)
# t('key', '中文兜底') 第二参数：key 缺失时任何语言都会展示中文
CALL_WITH_DEFAULT_CN_RE = re.compile(
    r"\b(?:t|i18nT)\s*\(\s*['\"`][^'\"`]+['\"`]\s*,\s*['\"]([^'\"]*[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff][^'\"]*)['\"]"
)
# 同行整体翻译调用（含第二参数），从“中文硬编码”检测中剔除，交由独立规则报告
I18N_CALL_SPAN_RE = re.compile(
    r"\b(?:t|i18nT)\s*\(\s*(?:['\"`][^'\"`\n]*['\"`]|\$\{[^}\n]*\})[^)\n]*\)"
)
# 对象属性英文文案（toast({ title: '...' })、message: '...' 等 JSX 之外的写法）
EN_OBJ_PROP_RE = re.compile(
    r"\b(?:title|label|message|description|desc|text|content|placeholder|helperText|"
    r"buttonText|confirmText|cancelText|emptyText|header|tooltip)\s*:\s*"
    r"['\"]([A-Za-z][A-Za-z0-9 ,.'!?()\-%/:&]{4,})['\"]"
)
# 布尔别名：const isZh = i18n.language === 'zh-CN' / const currentLang = getLang() 等
ALIAS_DECL_RE = re.compile(
    r"(?:const|let|var)\s+(?P<name>[A-Za-z_$][\w$]*)\s*(?::[^=;{]+)?=\s*"
    r"(?P<expr>[^\n;]*(?:i18n\.(?:language|resolvedLanguage)|\blang\b|\blocale\b|\blanguage\b|getLang)[^\n;]*)"
)
# boolean 参数别名：generateEnvironmentSetup(english: boolean) 之类跨函数传递语言标记
ALIAS_PARAM_RE = re.compile(r"(?:\(|,)\s*(?P<name>[A-Za-z_$][\w$]*)\s*:\s*boolean(?![\w$])")
ALIAS_NAME_HINT_RE = re.compile(
    r"(?i)^(?:is|has|use|show|to|get)?[a-z]*(?:english|chinese|traditional|zh|cn|hant|lang|locale|en)$"
)
# 跨行 JSX 纯文本行（`<Text>` 换行 `English copy` 换行 `</Text>`），单行正则覆盖不到
JSX_PLAIN_TEXT_RE = re.compile(r"^[A-Za-z][A-Za-z0-9 ,.'!?()\-]{3,}$")


def _locale_hits(text: str) -> set[str]:
    """识别文本中的 locale 记号，兼容 zh-CN/zh_CN/LangEnum.zh_CN 与 root 双值体系的 'zh'。"""
    hits: set[str] = set()
    if re.search(r"zh[-_]CN", text, re.IGNORECASE):
        hits.add("zh-CN")
    if re.search(r"zh[-_]Hant", text, re.IGNORECASE):
        hits.add("zh-Hant")
    if EN_TOKEN_RE.search(text):
        hits.add("en")
    if ZH_TOKEN_RE.search(text):
        hits.add("zh")
    return hits


def _line_starts(content: str) -> list[int]:
    """真实行首偏移（兼容 LF/CRLF）；旧版按“行长+1”累加，CRLF 仓每行少算 1 字节导致证据判定错位。"""
    starts: list[int] = []
    offset = 0
    for line in content.splitlines(keepends=True):
        starts.append(offset)
        offset += len(line)
    return starts


def _find_locale_aliases(content: str) -> set[str]:
    """收集 isZh/isEnglish 式布尔别名，用于语言选择器被间接化后的分支证据跟踪。"""
    aliases: set[str] = set()
    for match in ALIAS_DECL_RE.finditer(content):
        name = match.group("name")
        if name not in {"lang", "locale", "language", "i18n"}:
            aliases.add(name)
    for match in ALIAS_PARAM_RE.finditer(content):
        name = match.group("name")
        if ALIAS_NAME_HINT_RE.match(name):
            aliases.add(name)
    return aliases


def _selector_pattern(aliases: set[str]) -> str:
    parts = [SELECTOR_TOKEN] + [re.escape(alias) for alias in sorted(aliases)]
    return "(?:" + "|".join(parts) + ")"


def _locale_decision_label(context: str, sel: str) -> str | None:
    """判断窗口内是否存在真正的语言分支语句，返回分支形态描述。"""
    patterns = (
        (rf"{sel}\s*[!=]==?\s*['\"`\w]", "语言比较分支"),
        (rf"switch\s*\(\s*{sel}\s*\)", "switch 语言分支"),
        (rf"{sel}\.startsWith\s*\(", "startsWith 语言分支"),
        (rf"\bif\s*\(\s*!?\s*{sel}\b", "if 语言分支"),
        (rf"(?:\|\||&&)\s*!?\s*{sel}", "布尔语言条件"),
        (rf"{sel}[^;\n]{{0,60}}\?", "三元语言分支"),
        (rf"\[\s*{sel}\s*\]|{sel}[^\n]{{0,40}}\[", "语言索引取值"),
        (rf"\bcase\s+['\"](?:en|zh)['\"]?|\bcase\s+(?:LangEnum|LOCALE)\.", "case 语言分支"),
    )
    for pattern, label in patterns:
        if re.search(pattern, context):
            return label
    return None


def _hardcoded_locale_evidence(lines: list[str], starts: list[int], line_no: int,
                               content: str, aliases: set[str]) -> str | None:
    """返回“该字面量由语言分支代码切换”的证据。规则：

    1. 同一行对象内同时出现 en 与任一中文 locale 记号 → 数据级多语言文本；
    2. 多语言映射对象按语言变量/别名索引读取（行首偏移已修正 CRLF 错位）；
    3. 后扫 60 行/前扫 15 行窗口内存在真实语种子句（含 isZh 式别名）。
       二元分支（en/中文）是仓库主流合法实现，未单独提供繁体时按
       parseI18nString 的 zh-Hant→zh-CN→en 回退设计，判非问题。
    """
    sel = _selector_pattern(aliases)
    current = lines[line_no - 1] if 0 < line_no <= len(lines) else ""
    line_hits = _locale_hits(current)
    if "en" in line_hits and line_hits & {"zh", "zh-CN", "zh-Hant"}:
        return "同一行对象内含英文与中文的多语言映射，文本按语言取用"

    offset = starts[line_no - 1] if 0 < line_no <= len(starts) else 0
    object_re = re.compile(
        r"(?P<name>[A-Za-z_$][\w$]*)\s*"
        r"(?:\:\s*(?:I18nStringType|Record\s*<[^>]+>)\s*)?=\s*"
        r"\{(?P<body>[\s\S]{0,16000}?)\}",
        re.MULTILINE,
    )
    for match in object_re.finditer(content):
        hits = _locale_hits(match.group("body"))
        if not ("en" in hits and hits & {"zh", "zh-CN", "zh-Hant"}):
            continue
        lookup = re.search(
            rf"\b{re.escape(match.group('name'))}\s*\[[^\]]*(?:{sel})",
            content,
        )
        if lookup and match.start("body") <= offset <= match.end("body"):
            if {"en", "zh-CN", "zh-Hant"} <= hits:
                return "检测到同一语言映射对象包含 zh-CN、zh-Hant、en，并按语言变量读取"
            return "检测到多语言映射对象并按语言变量读取（英文/中文二元映射）"

    window_start = max(0, line_no - 61)
    window_end = min(len(lines), line_no + 15)
    context = "\n".join(lines[window_start:window_end])
    if re.search(r"\bparseI18nString\s*\(", context):
        return "检测到 parseI18nString 按当前语言解析文本（繁体缺值时按 zh-CN→en 回退）"
    label = _locale_decision_label(context, sel)
    if not label:
        return None
    hits = _locale_hits(context)
    if {"en", "zh-CN", "zh-Hant"} <= hits:
        return f"检测到包含 zh-CN、zh-Hant、en 的三语言{label}"
    if hits:
        return f"检测到{label}（二元语言分支；未单独提供繁体时按仓库回退约定跟随中文）"
    return f"检测到基于语言变量的{label}"


def _enclosing_jsx_text(prev_line: str, next_line: str) -> bool:
    """识别跨行 JSX 文本：<Tag ...>\n纯文本行\n</Tag>，单行正则在多行布局下会失效。"""
    prev = prev_line.strip()
    nxt = next_line.strip()
    return bool(prev) and bool(nxt) and prev.startswith("<") and prev.endswith(">") \
        and not prev.startswith("</") and nxt.startswith("</")


def _is_rendered_ui_literal(line: str, prev_line: str = "", next_line: str = "") -> bool:
    """Identify literals that are directly sent to a visible UI surface."""
    if UI_LITERAL_RE.search(line) or UI_FEEDBACK_RE.search(line):
        return True
    if _enclosing_jsx_text(prev_line, next_line):
        return True
    for match in UI_PROP_RE.finditer(line):
        prefix = line[:match.start()]
        if re.search(r"\b(?:const|let|var)\s*$", prefix):
            continue
        if re.search(r"\b(?:const|let|var)\s+[A-Za-z_$][\w$]*(?:\s*:\s*[^=]+)?\s*$", prefix):
            continue
        return True
    return False


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _cancelled(task_id: int) -> bool:
    with _cancel_lock:
        event = _cancel_events.get(task_id)
        return bool(event and event.is_set())


def cancel_task(task_id: int) -> None:
    with _cancel_lock:
        event = _cancel_events.get(task_id)
        if event:
            event.set()


def _set_progress(db, task, *, status: str | None = None, stage: str | None = None,
                  progress: int | None = None, scanned: int | None = None,
                  total: int | None = None, issues: int | None = None,
                  coverage: str | None = None, error: str | None = None) -> None:
    if status is not None:
        task.status = status
    if stage is not None:
        task.stage = stage
    if progress is not None:
        task.progress = max(0, min(100, int(progress)))
    if scanned is not None:
        task.scanned_files = scanned
    if total is not None:
        task.total_files = total
    if issues is not None:
        task.issue_count = issues
    if coverage is not None:
        task.page_coverage = coverage
    if error is not None:
        task.error_message = error
    db.commit()


def _run(cmd: list[str], cwd: Path | None = None) -> str:
    result = subprocess.run(
        cmd, cwd=str(cwd) if cwd else None, capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=180,
    )
    if result.returncode != 0:
        raise RuntimeError((result.stderr or result.stdout or "命令执行失败").strip())
    return result.stdout.strip()


class _WorktreeHandle:
    """临时 git worktree 的清理句柄：与 TemporaryDirectory.cleanup() 同接口，
    供 run_scan_task 的 finally 统一释放（先移除 worktree 注册，再删临时目录）。"""

    def __init__(self, repo: Path, temp: tempfile.TemporaryDirectory[str], path: Path):
        self._repo = repo
        self._temp = temp
        self._path = path

    def cleanup(self) -> None:
        try:
            _run(["git", "-C", str(self._repo), "worktree", "remove", "--force", str(self._path)])
        except Exception:
            pass
        self._temp.cleanup()


def _source_root(branch: str = "main") -> tuple[Path, "tempfile.TemporaryDirectory[str] | _WorktreeHandle | None"]:
    configured = os.getenv("I18N_SCAN_SOURCE", settings.i18n_scan_source).strip()
    if configured:
        source = Path(configured).expanduser().resolve()
        if source.exists():
            # 扫描前自动更新：fetch 所选分支后从 origin/<branch> 物化临时 worktree 扫描，
            # 分支选择真实生效；不动共享 checkout 的 HEAD/工作区（该目录可能被外部 pipeline 使用）。
            target = (branch or "main").strip() or "main"
            try:
                _run(["git", "-C", str(source), "fetch", "origin", target])
                temp = tempfile.TemporaryDirectory(prefix="agent-builder-i18n-wt-")
                checkout = Path(temp.name) / "checkout"
                _run(["git", "-C", str(source), "worktree", "add", "--detach", str(checkout), f"origin/{target}"])
                return checkout, _WorktreeHandle(source, temp, checkout)
            except Exception:
                # 网络/权限/非 git 目录：降级为直接扫描 checkout 当前状态
                return source, None

    temp = tempfile.TemporaryDirectory(prefix="agent-builder-i18n-")
    target = Path(temp.name) / "agent-builder"
    _run(["git", "clone", "--depth", "1", "--branch", branch or "main", REPOSITORY, str(target)])
    return target, temp


def _ui_root(source: Path) -> Path:
    candidate = source / "projects" / "ui"
    if candidate.exists():
        return candidate
    if (source / "src" / "pages").exists() and (source / "packages" / "web" / "i18n").exists():
        return source
    raise RuntimeError("未找到 projects/ui 页面代码目录")


def _iter_source_files(base: Path) -> list[Path]:
    result: list[Path] = []
    for path in base.rglob("*"):
        if not path.is_file() or path.suffix not in SOURCE_EXTENSIONS:
            continue
        if any(part in EXCLUDED_DIRS or part.startswith(".") for part in path.parts):
            continue
        if path.name in EXCLUDED_FILE_NAMES or path.name.endswith(EXCLUDED_FILE_SUFFIXES):
            continue
        result.append(path)
    return result


def _files(ui_root: Path) -> list[Path]:
    roots = [ui_root / "src", ui_root / "packages" / "web", ui_root / "packages" / "global"]
    result: list[Path] = []
    for base in roots:
        if base.exists():
            result.extend(_iter_source_files(base))
    return sorted(set(result))


def _flatten(value, prefix: str = "") -> dict[str, str]:
    if isinstance(value, dict):
        result: dict[str, str] = {}
        for key, child in value.items():
            current = f"{prefix}.{key}" if prefix else str(key)
            result.update(_flatten(child, current))
        return result
    if value is None:
        return {prefix: ""}
    if isinstance(value, (str, int, float, bool)):
        return {prefix: str(value)}
    return {prefix: json.dumps(value, ensure_ascii=False)}


def _load_translations(i18n_root: Path) -> dict[str, dict[str, str]]:
    maps: dict[str, dict[str, str]] = {language: {} for language in LANGUAGES}
    for language in LANGUAGES:
        language_root = i18n_root / language
        if not language_root.exists():
            continue
        for path in language_root.rglob("*.json"):
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                continue
            namespace = path.stem
            for key, value in _flatten(data).items():
                maps[language][f"{namespace}:{key}"] = value
    return maps


def _resolve_import(current: Path, specifier: str, ui_root: Path, known: set[Path]) -> Path | None:
    if specifier.startswith("@/"):
        base = ui_root / "src" / specifier[2:]
    elif specifier.startswith("packages/"):
        base = ui_root / specifier
    elif specifier.startswith("."):
        base = current.parent / specifier
    else:
        return None
    candidates = [base]
    if not base.suffix:
        candidates.extend(base.with_suffix(ext) for ext in SOURCE_EXTENSIONS)
        candidates.extend(base / f"index{ext}" for ext in SOURCE_EXTENSIONS)
    for candidate in candidates:
        resolved = candidate.resolve()
        if resolved in known:
            return resolved
    return None


def _route_for_page(path: Path, ui_root: Path) -> str:
    pages_root = (ui_root / "src" / "pages").resolve()
    relative = path.relative_to(pages_root).with_suffix("")
    parts = list(relative.parts)
    if parts and parts[-1] == "index":
        parts.pop()
    if not parts:
        return "/"
    converted = []
    for part in parts:
        if part.startswith("[[..."):
            converted.append("*" )
        elif part.startswith("[") and part.endswith("]"):
            converted.append(f":{part[1:-1]}")
        else:
            converted.append(part)
    return "/" + "/".join(converted)


def _is_viewable_page(current: Path, pages_root: Path) -> bool:
    # pages/api 是 BFF 接口（[[...path]].ts 反代），不是可浏览页面；下划线开头的
    # _app/_document/_error 也不是路由，否则会把 /api/xxx 这类接口路径当成“页面位置”
    return current.is_relative_to(pages_root) \
        and "/api/" not in f"/{current.relative_to(pages_root).as_posix()}" \
        and not current.name.startswith("_")


def _page_context(path: Path, ui_root: Path, reverse: dict[Path, set[Path]]) -> tuple[str, str]:
    """返回（页面位置描述, 最短引用链路）。链路沿反向图 BFS 到最近的页面文件，
    重建“页面 → … import … → 问题文件”的可浏览路径，供人工实地验证时免搜索下钻。"""
    pages_root = (ui_root / "src" / "pages").resolve()
    relative_path = path.relative_to(ui_root).as_posix()
    candidates: set[Path] = set()
    queue: list[Path] = [path]
    parent: dict[Path, Path | None] = {path: None}
    chain_end: Path | None = None
    # Shared modules can be imported through several layers. Walk the complete
    # reverse graph instead of stopping after the first few dependencies.
    while queue:
        current = queue.pop(0)
        if _is_viewable_page(current, pages_root):
            candidates.add(current)
            # BFS 首次命中的即层级最浅的引用页面，用它重建最短链路
            if chain_end is None:
                chain_end = current
        for neighbor in reverse.get(current, set()):
            # 必须在入队的同时登记 parent：生成器内不能赋值，旧写法只入队不登记，
            # 去重失效导致队列指数爆炸（hub 文件上不收敛）
            if neighbor not in parent:
                parent[neighbor] = current
                queue.append(neighbor)
    chain = ""
    if chain_end is not None:
        hops: list[Path] = []
        node: Path | None = chain_end
        while node is not None:
            hops.append(node)
            node = parent[node]
        # parent 表记录“谁发现了这个邻居”：从页面沿 parent 回走恰好就是
        # 页面 → … → 问题文件的正向，不需要再反转
        if len(hops) > 2:
            # 页面直引问题文件（2 hop）不单独给链路：页面位置列已经足够定位
            parts = [_route_for_page(hops[0], ui_root)]
            parts += [h.relative_to(ui_root).with_suffix("").as_posix() for h in hops[1:]]
            chain = " → ".join(parts)
    routes = sorted({_route_for_page(page, ui_root) for page in candidates})
    if routes:
        route = " / ".join(routes[:8])
        if len(routes) > 8:
            route += f" 等 {len(routes)} 个页面"
        lower = str(path).lower()
        labels = []
        if "/dataset" in route or "\\dataset\\" in lower:
            labels.append("知识库")
            if any(token in lower for token in ("addfile", "editcontent", "faq")):
                labels.extend(["通用知识库", "FAQ"])
        elif "/account" in route:
            labels.append("账号中心")
        elif "/dashboard" in route:
            labels.append("工作台")
        elif "/evaluation" in route:
            labels.append("评测")
        elif "/root" in route:
            labels.append("管理后台")
        if relative_path.startswith("packages/global/"):
            return ("共享模块 → " + (" → ".join(labels + [route]) if labels else route), chain)
        return (" → ".join(labels + [route]) if labels else route), chain
    if relative_path.startswith("packages/global/"):
        module_path = relative_path.removeprefix("packages/global/")
        return f"共享模块 → {module_path}（未找到引用页面）", chain
    if "/features/" in relative_path:
        return f"模块：{relative_path.split('/features/', 1)[1].split('/', 1)[0]}（未找到唯一页面）", chain
    # 返回“共享组件”而非空判定：未在 pages 下命中说明它只被接口层或非页面链路引用，
    # 给验证者一个可操作提示而不是死胡同
    return "未定位到页面（仅被接口/共享链路引用，需全局搜索文案定位）", chain


def _build_reverse_graph(files: list[Path], ui_root: Path) -> dict[Path, set[Path]]:
    known = set(files)
    reverse: dict[Path, set[Path]] = defaultdict(set)
    for path in files:
        try:
            content = path.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        for specifier in IMPORT_RE.findall(content):
            target = _resolve_import(path, specifier, ui_root, known)
            if target:
                reverse[target].add(path.resolve())
    return reverse


def _scan_result(issue_type: str) -> str:
    if issue_type in {
        "英文翻译缺失", "中文翻译缺失", "繁体翻译缺失", "翻译资源缺失",
        "翻译值为空", "资源 key 不存在", "namespace 不匹配", "插值变量不一致",
        "翻译格式不一致",
    }:
        return "确认问题"
    # Findings without a stronger business-code conclusion remain review candidates.
    return "疑似问题"


def _make_issue(task_id: int, path: Path, ui_root: Path, reverse: dict[Path, set[Path]],
                line_no: int, issue_type: str, detail: str, key: str = "",
                values: dict[str, str] | None = None, evidence: str = "",
                scan_result: str | None = None,
                page_cache: dict[Path, str] | None = None) -> m.I18nScanIssue:
    values = values or {}
    result = scan_result or _scan_result(issue_type)
    # _page_context 需要遍历反向引用图，同一文件反复求值开销大；按任务缓存
    # 缓存同时携带页面描述与引用链路（以 “ ‖ ” 分隔，避免与链路内箭头混淆）
    sep = " ‖ "
    if page_cache is None:
        context, chain = _page_context(path, ui_root, reverse)
    else:
        if path not in page_cache:
            page_cache[path] = sep.join(_page_context(path, ui_root, reverse))
        cached = page_cache[path]
        context, _, chain = cached.partition(sep)
    page_path = context
    return m.I18nScanIssue(
        task_id=task_id,
        severity=("error" if result == "确认问题" else "info" if result == "非问题" else "warning"),
        issue_type=issue_type,
        detail=detail,
        scan_result=result,
        language_status=result,
        page_path=page_path,
        import_chain=chain,
        code_location=f"{path.relative_to(ui_root).as_posix()}:{line_no}",
        translation_key=key,
        zh_value=values.get("zh-CN", ""),
        en_value=values.get("en", ""),
        zh_hant_value=values.get("zh-Hant", ""),
        ai_result="待分析",
        evidence=evidence,
        created_at=_now(),
    )


def _check_placeholders(values: dict[str, str]) -> bool:
    pattern = re.compile(r"\{\{?\s*([\w.-]+)\s*\}?\}")
    sets = [set(pattern.findall(value)) for value in values.values() if value]
    return bool(sets) and len({tuple(sorted(items)) for items in sets}) > 1


def _run_ai_analysis(db, task) -> None:
    """Use the selected environment LLM in JSON batches and persist readable findings."""
    if not task.ai_enabled:
        return
    model = db.query(m.Model).filter(m.Model.id == task.ai_model_id, m.Model.model_type == "LLM").first()
    issues = db.query(m.I18nScanIssue).filter(m.I18nScanIssue.task_id == task.id).order_by(m.I18nScanIssue.id.asc()).all()
    if not issues:
        return
    if not model or not model.api:
        for issue in issues:
            issue.ai_result = "未找到可用的环境 LLM 模型"
        db.commit()
        return
    endpoint = model.api.rstrip("/")
    if not endpoint.endswith("/chat/completions"):
        endpoint = f"{endpoint}/chat/completions"
    batch_size = 10
    analyzed = 0
    total_issues = len(issues)
    for start in range(0, total_issues, batch_size):
        if _cancelled(task.id):
            return
        batch = issues[start:start + batch_size]
        payload_items = [{"id": issue.id, "type": issue.issue_type, "detail": issue.detail,
                          "page": issue.page_path, "code": issue.code_location,
                          "zh": issue.zh_value, "en": issue.en_value,
                          "zh_hant": issue.zh_hant_value, "scan_result": issue.scan_result} for issue in batch]
        prompt = (
            "你是前端国际化代码审查助手。请分析下面的问题，只返回 JSON 数组，元素格式为 "
            "{\\\"id\\\":数字,\\\"analysis\\\":\\\"问题原因和语言切换影响\\\",\\\"suggestion\\\":\\\"修复建议\\\"}。"
            "每个字段控制在 80 个字以内，不要输出 Markdown，不要遗漏任何 id。scan_result 是静态代码结论，"
            "请结合它分析，不要把非问题重新判定为问题。问题数据：" + json.dumps(payload_items, ensure_ascii=False)
        )
        try:
            response = requests.post(
                endpoint,
                headers={"Authorization": f"Bearer {model.key or ''}", "Content-Type": "application/json"},
                json={
                    "model": model.model_name,
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0.1,
                    "max_tokens": 3000,
                    # Qwen reasoning models otherwise put the whole response in
                    # reasoning_content and leave the JSON content empty.
                    "chat_template_kwargs": {"enable_thinking": False},
                },
                timeout=45,
                verify=False,
            )
            response.raise_for_status()
            message = response.json().get("choices", [{}])[0].get("message", {})
            content = message.get("content", "") or message.get("reasoning_content", "")
            content = re.sub(r"^```(?:json)?|```$", "", content.strip(), flags=re.MULTILINE).strip()
            start = content.find("[")
            end = content.rfind("]")
            if start >= 0 and end > start:
                content = content[start:end + 1]
            results = json.loads(content)
            if isinstance(results, dict):
                results = results.get("results") or results.get("items") or []
            result_map = {int(item["id"]): item for item in results if str(item.get("id", "")).isdigit()}
            for issue in batch:
                result = result_map.get(issue.id)
                issue.ai_result = (
                    f"{result.get('analysis', '').strip()}；建议：{result.get('suggestion', '').strip()}"
                    if result else "模型未返回该问题的分析结果"
                )
        except Exception as exc:
            for issue in batch:
                issue.ai_result = f"AI分析失败：{str(exc)[:160]}"
        analyzed += len(batch)
        task.ai_issue_count = analyzed
        task.progress = min(98, 80 + int(analyzed / max(total_issues, 1) * 18))
        db.commit()


def run_scan_task(task_id: int) -> None:
    db = SessionLocal()
    temp = None
    try:
        task = db.query(m.I18nScanTask).filter(m.I18nScanTask.id == task_id).first()
        if not task:
            return
        task.status = "cloning"
        task.stage = "获取代码"
        task.progress = 5
        task.started_at = _now()
        db.commit()
        source, temp = _source_root(task.scan_branch or "main")
        ui_root = _ui_root(source)
        try:
            task.commit_hash = _run(["git", "rev-parse", "--short", "HEAD"], source)
        except Exception:
            task.commit_hash = "本地源码"
        db.commit()

        files = _files(ui_root)
        total = len(files)
        _set_progress(db, task, status="scanning", stage="解析页面和组件", progress=20, total=total)
        reverse = _build_reverse_graph(files, ui_root)
        lang_maps = _load_translations(ui_root / "packages" / "web" / "i18n")
        namespaces: set[str] = set()
        for mapping in lang_maps.values():
            namespaces.update(f"{key.split(':', 1)[0]}:" for key in mapping)
        issues: list[m.I18nScanIssue] = []
        resolved_refs = 0
        total_refs = 0
        # 缓存页面描述与引用链路（“ ‖ ”分隔，与 _make_issue 中口径一致）
        cache_sep = " ‖ "
        page_cache: dict[Path, str] = {}

        def context_for(target: Path) -> str:
            if target not in page_cache:
                page_cache[target] = cache_sep.join(_page_context(target, ui_root, reverse))
            return page_cache[target].split(cache_sep, 1)[0]

        for index, path in enumerate(files, 1):
            if _cancelled(task_id):
                task.status = "cancelled"
                task.stage = "已取消"
                task.finished_at = _now()
                db.commit()
                return
            try:
                content = path.read_text(encoding="utf-8", errors="ignore")
            except Exception:
                continue
            lines = content.splitlines()
            starts = _line_starts(content)
            aliases = _find_locale_aliases(content)
            is_jsx = path.suffix in {".tsx", ".jsx"}
            for match in CALL_RE.finditer(content):
                key = match.group("key").strip()
                line_no = content.count("\n", 0, match.start()) + 1
                type_only_key = match.group("fn") == "i18nT"
                if "${" in key:
                    # 动态 key：只核对 namespace 前缀；静态无法解析具体条目，绝不能直接判“资源缺失”
                    total_refs += 1
                    if not context_for(path).startswith("未定位到页面"):
                        resolved_refs += 1
                    namespace = f"{key.split(':', 1)[0]}:" if ":" in key else ""
                    if namespace and namespace not in namespaces:
                        issues.append(_make_issue(
                            task_id, path, ui_root, reverse, line_no, "namespace 不匹配",
                            f"动态翻译 key 前缀 {namespace} 在资源文件中不存在（{key}）。",
                            key, evidence="动态 key namespace 前缀核对", scan_result="确认问题",
                            page_cache=page_cache,
                        ))
                    else:
                        issues.append(_make_issue(
                            task_id, path, ui_root, reverse, line_no, "动态 key 待确认",
                            f"翻译 key 由变量拼接（{key}），静态扫描无法核对具体条目；请确认候选 key 三语齐全。",
                            key, evidence="动态 key 静态证据", scan_result="疑似问题",
                            page_cache=page_cache,
                        ))
                    continue
                if not key:
                    continue
                if ":" not in key:
                    # 裸 key：next-i18next defaultNS=common；仅当确实命中 common 才登记，避免把名为 t 的非翻译函数误判
                    lookup = f"common:{key}"
                    if all(lookup not in lang_maps[language] for language in LANGUAGES):
                        continue
                    key = lookup
                # 含空格的 key（如 'common:core.app.Question Guide'）必须参与校验：FastGPT 遗留 key 大量带空格
                total_refs += 1
                if not context_for(path).startswith("未定位到页面"):
                    resolved_refs += 1
                values = {language: lang_maps[language].get(key, "") for language in LANGUAGES}
                missing = [language for language in LANGUAGES if key not in lang_maps[language]]
                if missing:
                    result = "疑似问题" if type_only_key else None
                    issues.append(_make_issue(
                        task_id, path, ui_root, reverse, line_no, "翻译资源缺失",
                        f"{'类型化 key 声明' if type_only_key else '翻译调用'}缺失语言资源：{', '.join(missing)}；"
                        f"中文：{values['zh-CN'] or '不存在'}，"
                        f"英文：{values['en'] or '不存在'}，繁体：{values['zh-Hant'] or '不存在'}。",
                        key, values,
                        f"源码{'类型化 key 声明' if type_only_key else '翻译调用'} {key}，资源文件未找到对应叶子 key",
                        scan_result=result, page_cache=page_cache,
                    ))
                elif any(not values[language].strip() for language in LANGUAGES):
                    result = "疑似问题" if type_only_key else None
                    issues.append(_make_issue(
                        task_id, path, ui_root, reverse, line_no, "翻译值为空",
                        f"{key} 的至少一种语言值为空。中文：{values['zh-CN']!r}，英文：{values['en']!r}，繁体：{values['zh-Hant']!r}。",
                        key, values, "三语言 key 存在但 value 为空", scan_result=result, page_cache=page_cache,
                    ))
                elif CHINESE_RE.search(values["en"]):
                    issues.append(_make_issue(
                        task_id, path, ui_root, reverse, line_no, "疑似英文未翻译",
                        f"英文值仍包含中文：{values['en']}", key, values,
                        "英文资源值包含 CJK 字符，需要人工确认品牌名或未翻译内容",
                        page_cache=page_cache,
                    ))
                elif values["zh-CN"].strip() == values["en"].strip():
                    issues.append(_make_issue(
                        task_id, path, ui_root, reverse, line_no, "疑似英文未翻译",
                        f"中文和英文值完全相同：{values['zh-CN']}", key, values,
                        "中文与英文资源值相同，可能是专有名词，也可能是漏翻",
                        page_cache=page_cache,
                    ))
                elif _check_placeholders(values):
                    issues.append(_make_issue(
                        task_id, path, ui_root, reverse, line_no, "插值变量不一致",
                        f"{key} 的三种语言插值变量不一致。", key, values,
                        "插值变量集合不同，切换语言可能造成变量丢失",
                        scan_result="疑似问题" if type_only_key else None, page_cache=page_cache,
                    ))
                elif values["zh-Hant"].strip() == values["zh-CN"].strip() and CHINESE_RE.search(values["zh-CN"]):
                    issues.append(_make_issue(
                        task_id, path, ui_root, reverse, line_no, "疑似繁体未翻译",
                        f"繁体和简体值完全相同：{values['zh-CN']}；可能是繁体漏翻，若用字相同可忽略。",
                        key, values, "zh-Hant 与 zh-CN 值一致，需要人工确认",
                        page_cache=page_cache,
                    ))

            # <Trans i18nKey="ns:key">：旧版定义了 I18N_ATTR_RE 却从未使用，这类 key 完全不参与资源核对
            for match in I18N_ATTR_RE.finditer(content):
                key = match.group(1).strip()
                if not key or ":" not in key or "${" in key:
                    continue
                line_no = content.count("\n", 0, match.start()) + 1
                total_refs += 1
                if not context_for(path).startswith("未定位到页面"):
                    resolved_refs += 1
                values = {language: lang_maps[language].get(key, "") for language in LANGUAGES}
                missing = [language for language in LANGUAGES if key not in lang_maps[language]]
                if not missing:
                    continue
                closing = TRANS_CLOSE_RE.search(content, match.end())
                inner = content[match.end():closing.start()] if closing else ""
                has_fallback = bool(CHINESE_RE.search(inner)) or bool(re.search(r"[A-Za-z]{2,}", inner))
                issues.append(_make_issue(
                    task_id, path, ui_root, reverse, line_no, "翻译资源缺失",
                    f"<Trans> 引用缺失语言资源：{', '.join(missing)}；key：{key}。",
                    key, values,
                    ("源码 <Trans i18nKey> 且 children 携带兜底文案（兜底展示语言固定，不受语言切换影响）"
                     if has_fallback else "源码 <Trans i18nKey> 引用，资源文件未找到对应叶子 key"),
                    scan_result="确认问题", page_cache=page_cache,
                ))

            for line_no, line in enumerate(lines, 1):
                stripped = line.strip()
                if not stripped or stripped.startswith(("//", "/*", "*", "import ", "export type")):
                    continue
                if "/i18n/" in str(path).replace("\\", "/") or "console." in stripped:
                    continue
                prev_line = lines[line_no - 2] if line_no >= 2 else ""
                next_line = lines[line_no] if line_no < len(lines) else ""
                rendered_ui = _is_rendered_ui_literal(line, prev_line, next_line)
                # t('key', '中文兜底')：旧版因同行有 t( 而整行放行，中文兜底其实是隐藏漏翻
                default_cn = CALL_WITH_DEFAULT_CN_RE.search(line)
                if default_cn:
                    locale_evidence = _hardcoded_locale_evidence(lines, starts, line_no, content, aliases)
                    issues.append(_make_issue(
                        task_id, path, ui_root, reverse, line_no, "翻译默认值硬编码",
                        f"翻译调用带中文兜底默认值“{default_cn.group(1).strip()}”：key 缺失时任何语言都会展示中文。"
                        if not locale_evidence else
                        f"翻译调用带中文兜底默认值“{default_cn.group(1).strip()}”，但检测到语言分支。",
                        values={"zh-CN": default_cn.group(1).strip()},
                        evidence=locale_evidence or "t() 第二参数中文默认值静态证据",
                        scan_result=("非问题" if locale_evidence else
                                     "确认问题" if rendered_ui else "疑似问题"),
                        page_cache=page_cache,
                    ))
                # 先剔除同行完整翻译调用（含兜底参数），再判断剩余中文，避免整行压制漏洞
                residual = I18N_CALL_SPAN_RE.sub("", line)
                chinese = " / ".join(CHINESE_RUN_RE.findall(residual))
                if chinese:
                    issue_type = "中文硬编码"
                    locale_evidence = _hardcoded_locale_evidence(lines, starts, line_no, content, aliases)
                    result = (
                        "非问题" if locale_evidence else
                        "确认问题" if rendered_ui else
                        "疑似问题"
                    )
                    detail = (
                        f"源码直接包含中文“{chinese}”，但检测到按语言切换的代码分支。"
                        if locale_evidence else
                        f"界面展示文本直接包含中文“{chinese}”，未检测到语言分支，切换语言后仍会展示原文。"
                        if rendered_ui else
                        f"源码直接包含中文“{chinese}”，未发现明确的三语言切换分支。"
                    )
                    issues.append(_make_issue(
                        task_id, path, ui_root, reverse, line_no, issue_type,
                        detail,
                        values={"zh-CN": chinese},
                        evidence=locale_evidence or ("界面展示文本静态证据" if rendered_ui else "源码行级静态扫描"),
                        scan_result=result,
                        page_cache=page_cache,
                    ))
                for attr in TEXT_ATTR_RE.finditer(line):
                    value = attr.group(1)
                    if re.search(r"[A-Za-z]{2,}", value) and not CHINESE_RE.search(value):
                        locale_evidence = _hardcoded_locale_evidence(lines, starts, line_no, content, aliases)
                        result = "非问题" if locale_evidence else "确认问题"
                        detail = (
                            f"组件属性直接包含英文“{value}”，但检测到按语言切换的代码分支。"
                            if locale_evidence else
                            f"界面展示属性直接包含英文“{value}”，未检测到语言分支，切换语言后仍会展示原文。"
                        )
                        issues.append(_make_issue(
                            task_id, path, ui_root, reverse, line_no, "英文硬编码",
                            detail,
                            values={"en": value},
                            evidence=(
                                f"{attr.group(0).split('=', 1)[0].strip()}；{locale_evidence}"
                                if locale_evidence else attr.group(0).split('=', 1)[0].strip()
                            ),
                            scan_result=result,
                            page_cache=page_cache,
                        ))
                for jsx_text in JSX_TEXT_RE.finditer(line):
                    value = jsx_text.group(1).strip()
                    if not value or CHINESE_RE.search(value) or value.startswith("/"):
                        continue
                    locale_evidence = _hardcoded_locale_evidence(lines, starts, line_no, content, aliases)
                    result = "非问题" if locale_evidence else "确认问题"
                    detail = (
                        f"JSX 界面文本直接包含英文“{value}”，但检测到按语言切换的代码分支。"
                        if locale_evidence else
                        f"JSX 界面文本直接包含英文“{value}”，未检测到语言分支，切换语言后仍会展示原文。"
                    )
                    issues.append(_make_issue(
                        task_id, path, ui_root, reverse, line_no, "英文硬编码",
                        detail,
                        values={"en": value},
                        evidence=locale_evidence or "JSX 文本静态证据",
                        scan_result=result,
                        page_cache=page_cache,
                    ))
                # 跨行 JSX 文本：<Tag>\nEnglish copy\n</Tag>，旧版单行正则完全漏检
                if (is_jsx and " " in stripped and not CHINESE_RE.search(stripped)
                        and JSX_PLAIN_TEXT_RE.match(stripped) and _enclosing_jsx_text(prev_line, next_line)):
                    locale_evidence = _hardcoded_locale_evidence(lines, starts, line_no, content, aliases)
                    result = "非问题" if locale_evidence else "确认问题"
                    detail = (
                        f"JSX 界面文本跨行包含英文“{stripped}”，但检测到按语言切换的代码分支。"
                        if locale_evidence else
                        f"JSX 界面文本跨行包含英文“{stripped}”，未检测到语言分支，切换语言后仍会展示原文。"
                    )
                    issues.append(_make_issue(
                        task_id, path, ui_root, reverse, line_no, "英文硬编码",
                        detail,
                        values={"en": stripped},
                        evidence=locale_evidence or "跨行 JSX 文本静态证据",
                        scan_result=result,
                        page_cache=page_cache,
                    ))
                # 对象属性英文文案：toast({ title: '...' })、message: '...' 等 JSX 之外的写法
                for prop in EN_OBJ_PROP_RE.finditer(line):
                    value = prop.group(1).strip()
                    if not re.search(r"[A-Za-z]{2,}\s+[A-Za-z]{2,}", value):
                        continue  # 单词配置值（status: 'active' 等）不算 UI 文案
                    if value.startswith(("http://", "https://", "/", "$", "<")):
                        continue
                    nearby = "\n".join(lines[max(0, line_no - 7):line_no + 6])
                    feedback = bool(UI_FEEDBACK_RE.search(nearby))
                    locale_evidence = _hardcoded_locale_evidence(lines, starts, line_no, content, aliases)
                    result = (
                        "非问题" if locale_evidence else
                        "确认问题" if (feedback or rendered_ui) else
                        "疑似问题"
                    )
                    detail = (
                        f"对象属性直接包含英文文案“{value}”，但检测到按语言切换的代码分支。"
                        if locale_evidence else
                        f"对象属性直接包含英文文案“{value}”，未检测到语言分支，切换语言后仍会展示原文。"
                    )
                    issues.append(_make_issue(
                        task_id, path, ui_root, reverse, line_no, "英文硬编码",
                        detail,
                        values={"en": value},
                        evidence=locale_evidence or ("toast/通知调用静态证据" if feedback else "对象属性静态证据"),
                        scan_result=result,
                        page_cache=page_cache,
                    ))
            if index % 25 == 0 or index == total:
                progress = 20 + int(index / max(total, 1) * 55)
                _set_progress(db, task, stage="静态规则扫描", progress=progress, scanned=index, total=total, issues=len(issues))

        # projects/backend 轻量通道：服务端模板/错误消息里的 t/i18nT key 同样由前端资源解析，
        # 旧版只扫 projects/ui，这部分 key 从不核对（接口透传英文原文的问题业务代码注释里已自认）
        backend_root = source / "projects" / "backend" / "src"
        if backend_root.exists():
            for path in _iter_source_files(backend_root):
                if _cancelled(task_id):
                    task.status = "cancelled"
                    task.stage = "已取消"
                    task.finished_at = _now()
                    db.commit()
                    return
                try:
                    content = path.read_text(encoding="utf-8", errors="ignore")
                except Exception:
                    continue
                for match in CALL_RE.finditer(content):
                    key = match.group("key").strip()
                    if not key or ":" not in key or "${" in key:
                        continue
                    total_refs += 1
                    resolved_refs += 1
                    missing = [language for language in LANGUAGES if key not in lang_maps[language]]
                    if not missing:
                        continue
                    values = {language: lang_maps[language].get(key, "") for language in LANGUAGES}
                    line_no = content.count("\n", 0, match.start()) + 1
                    issues.append(m.I18nScanIssue(
                        task_id=task_id,
                        severity="error",
                        issue_type="翻译资源缺失",
                        detail=f"后端引用翻译 key 缺失语言资源：{', '.join(missing)}；key：{key}。",
                        scan_result="确认问题",
                        language_status="确认问题",
                        page_path="后端 projects/backend（服务端模板与错误消息）",
                        code_location=f"{path.relative_to(source).as_posix()}:{line_no}",
                        translation_key=key,
                        zh_value=values.get("zh-CN", ""),
                        en_value=values.get("en", ""),
                        zh_hant_value=values.get("zh-Hant", ""),
                        ai_result="待分析",
                        evidence="后端 t/i18nT 调用与前端 i18n 资源文件核对",
                        created_at=_now(),
                    ))

        if total_refs:
            coverage = f"{resolved_refs / total_refs * 100:.1f}%"
        else:
            coverage = "0.0%"
        task.issue_count = len(issues)
        task.deterministic_issue_count = len(issues)
        task.ai_issue_count = 0
        task.page_coverage = coverage
        task.stage = "保存扫描结果"
        task.progress = 95
        db.commit()
        if issues:
            db.bulk_save_objects(issues)
            db.commit()
        if task.ai_enabled:
            task.status = "ai_analyzing"
            task.stage = "AI 分析"
            task.progress = 80
            db.commit()
            _run_ai_analysis(db, task)
        task.status = "success"
        task.stage = "已完成"
        task.progress = 100
        task.finished_at = _now()
        db.commit()
    except Exception as exc:
        try:
            task = db.query(m.I18nScanTask).filter(m.I18nScanTask.id == task_id).first()
            if task:
                task.status = "failed"
                task.stage = "失败"
                task.error_message = str(exc)
                task.finished_at = _now()
                db.commit()
        except Exception:
            pass
    finally:
        if temp is not None:
            temp.cleanup()
        with _cancel_lock:
            _cancel_events.pop(task_id, None)
        db.close()


def start_scan_task(task_id: int) -> None:
    with _cancel_lock:
        _cancel_events[task_id] = threading.Event()
    thread = threading.Thread(target=run_scan_task, args=(task_id,), daemon=True)
    thread.start()
