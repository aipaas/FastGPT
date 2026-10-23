"""独立复用 i18n_scan_runner 的静态扫描规则，对本地 agent-builder checkout 做中英文扫描。

与后端 run_scan_task 同口径的正则与判定函数，但不落库、不依赖 app/db/models：
结果汇总到内存并写出 JSON 报告，便于离线核对。页面定位/引用链路（需 import 反向图 BFS）
在此离线版中省略，只影响展示列，不影响规则结论。

扫描覆盖两棵树：
  - agent-builder projects/（ui 完整规则；backend/plugins 轻量：只核对 t()/i18nT key）
  - FastGPT/（app/src + packages/web + packages/global 完整规则，i18n 用 FastGPT 自带资源）
"""

from __future__ import annotations

import csv
import json
import re
from collections import Counter
from pathlib import Path

REPO_ROOT = Path("D:/project/agent-builder").resolve()

# ============ 以下常量/正则/纯函数逐字对齐 i18n_scan_runner.py ============
LANGUAGES = ("zh-CN", "zh-Hant", "en")
SOURCE_EXTENSIONS = {".ts", ".tsx", ".js", ".jsx"}
EXCLUDED_DIRS = {
    "node_modules", ".next", "dist", "build", "coverage", "public",
    ".git", ".turbo", "out", ".cache", "__tests__", "test", "tests", "mocks",
}
EXCLUDED_FILE_SUFFIXES = (".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx")
EXCLUDED_FILE_NAMES = {"api-types.ts"}

# ============ 排除（降噪）规则——同源数据，既驱动扫描、也在界面展示 ============
# action: "metadata"=只核对字典 key、不查硬编码；"skip"=整个文件不扫。
# 与 tools/i18n_scan_runner.py 的 EXCLUSION_RULES 保持一致（离线版不依赖 app）。
EXCLUSION_RULES = [
    {
        "id": "type-declaration",
        "name": "类型 / 声明文件",
        "patterns": ["**/packages/global/**", "**/types/**", "**/*.d.ts", "**/type.ts", "**/types.ts"],
        "action": "metadata",
        "action_label": "仅核对字典（跳过硬编码）",
        "reason": "类型定义/全局包里中文多为字段注释、schema 描述，英文常是比较运算符被误判为 JSX——不是界面文案。",
    },
    {
        "id": "openapi-doc",
        "name": "OpenAPI 接口描述",
        "patterns": ["**/routes/openapi.ts", "**/openapi/**", "**/openapi.ts"],
        "action": "metadata",
        "action_label": "仅核对字典（跳过硬编码）",
        "reason": "OpenAPI 规范里的接口说明 / HTTP 状态码文案目录，是给开发者的文档，不是渲染给用户的界面。",
    },
    {
        "id": "plugin-schema",
        "name": "插件入参/出参 schema",
        "patterns": ["**/schema.ts", "**/schemas.ts", "**/contract.ts", "**/contract/**"],
        "action": "metadata",
        "action_label": "仅核对字典（跳过硬编码）",
        "reason": "插件字段描述面向开发者/大模型，不是界面文案（真 UI 组件如 SchemaConfigModal.tsx 不在此列，仍照常检测）。",
    },
    {
        "id": "benchmark-script",
        "name": "离线评测 / 脚本 / 文档",
        "patterns": ["**/llm_benchmark/**", "**/scripts/**", "**/fixtures/**", "**/*.md"],
        "action": "skip",
        "action_label": "整文件跳过",
        "reason": "跑分用例、测试夹具、脚本与 Markdown 文档，非运行时界面代码。",
    },
]


def _glob_to_regex(glob: str) -> re.Pattern:
    out, i = [], 0
    while i < len(glob):
        c = glob[i]
        if c == "*":
            if glob[i:i + 2] == "**":
                out.append(".*"); i += 2; continue
            out.append("[^/]*"); i += 1; continue
        if c == "?":
            out.append("[^/]"); i += 1; continue
        out.append(re.escape(c)); i += 1
    return re.compile("^" + "".join(out) + "$")


_EXCLUSION_COMPILED = [{**r, "_res": [_glob_to_regex(p) for p in r["patterns"]]} for r in EXCLUSION_RULES]


def _match_exclusion(path: Path, action: str) -> str | None:
    rel = path.relative_to(REPO_ROOT).as_posix().lower()
    for r in _EXCLUSION_COMPILED:
        if r["action"] == action and any(rx.match(rel) for rx in r["_res"]):
            return r["id"]
    return None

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
SELECTOR_TOKEN = r"(?:i18n\.(?:language|resolvedLanguage)|\blang(?:uage)?\b|\blocale\b|\bgetLang\s*\()"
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
CALL_WITH_DEFAULT_CN_RE = re.compile(
    r"\b(?:t|i18nT)\s*\(\s*['\"`][^'\"`]+['\"`]\s*,\s*['\"]([^'\"]*[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff][^'\"]*)['\"]"
)
I18N_CALL_SPAN_RE = re.compile(
    r"\b(?:t|i18nT)\s*\(\s*(?:['\"`][^'\"`\n]*['\"`]|\$\{[^}\n]*\})[^)\n]*\)"
)
EN_OBJ_PROP_RE = re.compile(
    r"\b(?:title|label|message|description|desc|text|content|placeholder|helperText|"
    r"buttonText|confirmText|cancelText|emptyText|header|tooltip)\s*:\s*"
    r"['\"]([A-Za-z][A-Za-z0-9 ,.'!?()\-%/:&]{4,})['\"]"
)
ALIAS_DECL_RE = re.compile(
    r"(?:const|let|var)\s+(?P<name>[A-Za-z_$][\w$]*)\s*(?::[^=;{]+)?=\s*"
    r"(?P<expr>[^\n;]*(?:i18n\.(?:language|resolvedLanguage)|\blang\b|\blocale\b|\blanguage\b|getLang)[^\n;]*)"
)
ALIAS_PARAM_RE = re.compile(r"(?:\(|,)\s*(?P<name>[A-Za-z_$][\w$]*)\s*:\s*boolean(?![\w$])")
ALIAS_NAME_HINT_RE = re.compile(
    r"(?i)^(?:is|has|use|show|to|get)?[a-z]*(?:english|chinese|traditional|zh|cn|hant|lang|locale|en)$"
)
JSX_PLAIN_TEXT_RE = re.compile(r"^[A-Za-z][A-Za-z0-9 ,.'!?()\-]{3,}$")


def _locale_hits(text: str) -> set[str]:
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
    starts: list[int] = []
    offset = 0
    for line in content.splitlines(keepends=True):
        starts.append(offset)
        offset += len(line)
    return starts


def _find_locale_aliases(content: str) -> set[str]:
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
    patterns = (
        (rf"{sel}\s*[!=]==?\s*['\"`\w]", "语言比较分支"),
        (rf"switch\s*\(\s*{sel}\s*\)", "switch 语言分支"),
        (rf"{sel}\.startsWith\s*\(", "startsWith 语言分支"),
        (rf"\bif\s*\(\s*!?\s*{sel}\b", "if 语言分支"),
        (rf"(?:\|\||&&)\s*!?\s*{sel}", "布尔语言条件"),
        (rf"{sel}[^;\n]{{0,60}}\?", "三元语言分支"),
        (rf"{sel}\s*\?", "三元语言分支"),  # selector 紧邻 `?`（允许换行/缩进，跨行三元）
        (rf"\[\s*{sel}\s*\]|{sel}[^\n]{{0,40}}\[", "语言索引取值"),
        (rf"\bcase\s+['\"](?:en|zh)['\"]?|\bcase\s+(?:LangEnum|LOCALE)\.", "case 语言分支"),
    )
    for pattern, label in patterns:
        if re.search(pattern, context):
            return label
    return None


def _hardcoded_locale_evidence(lines: list[str], starts: list[int], line_no: int,
                               content: str, aliases: set[str], *,
                               span_back: int = 61, span_fwd: int = 15) -> str | None:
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
        lookup = re.search(rf"\b{re.escape(match.group('name'))}\s*\[[^\]]*(?:{sel})", content)
        if lookup and match.start("body") <= offset <= match.end("body"):
            if {"en", "zh-CN", "zh-Hant"} <= hits:
                return "检测到同一语言映射对象包含 zh-CN、zh-Hant、en，并按语言变量读取"
            return "检测到多语言映射对象并按语言变量读取（英文/中文二元映射）"

    window_start = max(0, line_no - span_back)
    window_end = min(len(lines), line_no + span_fwd)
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
    prev = prev_line.strip()
    nxt = next_line.strip()
    return bool(prev) and bool(nxt) and prev.startswith("<") and prev.endswith(">") \
        and not prev.startswith("</") and nxt.startswith("</")


def _is_rendered_ui_literal(line: str, prev_line: str = "", next_line: str = "") -> bool:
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


def _iter_source_files(base: Path) -> list[Path]:
    result: list[Path] = []
    if not base.exists():
        return result
    for path in base.rglob("*"):
        if not path.is_file() or path.suffix not in SOURCE_EXTENSIONS:
            continue
        if any(part in EXCLUDED_DIRS or part.startswith(".") for part in path.parts):
            continue
        if path.name in EXCLUDED_FILE_NAMES or path.name.endswith(EXCLUDED_FILE_SUFFIXES):
            continue
        result.append(path)
    return result


def _flatten(value, prefix: str = "") -> dict[str, str]:
    if isinstance(value, dict):
        out: dict[str, str] = {}
        for key, child in value.items():
            current = f"{prefix}.{key}" if prefix else str(key)
            out.update(_flatten(child, current))
        return out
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


def _check_placeholders(values: dict[str, str]) -> bool:
    pattern = re.compile(r"\{\{?\s*([\w.-]+)\s*\}?\}")
    sets = [set(pattern.findall(value)) for value in values.values() if value]
    return bool(sets) and len({tuple(sorted(items)) for items in sets}) > 1


def _scan_result(issue_type: str) -> str:
    if issue_type in {
        "英文翻译缺失", "中文翻译缺失", "繁体翻译缺失", "翻译资源缺失",
        "翻译值为空", "资源 key 不存在", "namespace 不匹配", "插值变量不一致",
        "翻译格式不一致",
    }:
        return "确认问题"
    return "疑似问题"


SEVERITY = {"确认问题": "error", "非问题": "info"}

# 结果三分类（统一按“字典”视角）：
#  未本地化字典 = 该内容没有可用的字典条目（引用缺/值空/压根没走字典=硬编码/后端原句）
#  字典映射不正确 = 字典里有，但引用关系/映射错了（namespace、插值、动态 key 定位不了）
#  字典质量可疑 = 条目在、映射也对，但值本身可疑（疑似没真翻译）
CATEGORY = {
    "翻译资源缺失": "未本地化字典",
    "翻译值为空": "未本地化字典",
    "中文硬编码": "未本地化字典",
    "英文硬编码": "未本地化字典",
    "翻译默认值硬编码": "未本地化字典",
    "后端未本地化输出": "未本地化字典",
    "namespace 不匹配": "字典映射不正确",
    "插值变量不一致": "字典映射不正确",
    "动态 key 待确认": "字典映射不正确",
    "疑似英文未翻译": "字典质量可疑",
    "疑似繁体未翻译": "字典质量可疑",
}


def _issue(issues: list[dict], target: str, path: Path, line_no: int, issue_type: str,
           detail: str, key: str = "", values: dict[str, str] | None = None,
           evidence: str = "", scan_result: str | None = None) -> None:
    values = values or {}
    result = scan_result or _scan_result(issue_type)
    issues.append({
        "target": target,
        "severity": SEVERITY.get(result, "warning"),
        "issue_type": issue_type,
        "category": CATEGORY.get(issue_type, "其他"),
        "scan_result": result,
        "code_location": f"{path.relative_to(REPO_ROOT).as_posix()}:{line_no}",
        "translation_key": key,
        "zh": values.get("zh-CN", ""),
        "en": values.get("en", ""),
        "zh_hant": values.get("zh-Hant", ""),
        "detail": detail,
        "evidence": evidence,
    })


def _is_metadata_path(path: Path) -> bool:
    """命中 action=metadata 排除规则：只跑 key 核对，跳过硬编码行检测。"""
    return _match_exclusion(path, "metadata") is not None


def _is_skipped_path(path: Path) -> bool:
    """命中 action=skip 排除规则：整个文件不扫（连 key 核对也不做）。"""
    return _match_exclusion(path, "skip") is not None


def _strip_inline_comment(line: str) -> str:
    """剥离行内注释：先去掉单行 /* */，再去掉前面有空格的 // 行尾注释。

    用 `\\s+//` 规避 `http://` 这类无空格的 `://`；行首 // 已由调用方过滤。
    """
    line = re.sub(r"/\*.*?\*/", "", line)
    line = re.sub(r"\s+//.*$", "", line)
    return line


# 捕获到的 ">...<" 文本若含这些代码信号，判为表达式（比较/逻辑运算）而非 JSX 文本
JSX_CODE_RE = re.compile(r"[=<>&|{}\\]|=>|\breturn\b|\bconst\b|\blet\b")


def _scan_file(issues: list[dict], target: str, path: Path, lang_maps: dict[str, dict[str, str]],
               namespaces: set[str], full_rules: bool) -> tuple[int, int]:
    """返回 (该文件 translation refs, 其中已定位 key 数)。"""
    try:
        content = path.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return (0, 0)
    total_refs = 0
    lines = content.splitlines()
    starts = _line_starts(content)
    aliases = _find_locale_aliases(content)
    is_jsx = path.suffix in {".tsx", ".jsx"}

    # 1) t()/i18nT() key 与三语资源核对（full 与 lightweight 都做）
    for match in CALL_RE.finditer(content):
        key = match.group("key").strip()
        line_no = content.count("\n", 0, match.start()) + 1
        type_only_key = match.group("fn") == "i18nT"
        if "${" in key:
            total_refs += 1
            if not full_rules:
                continue
            namespace = f"{key.split(':', 1)[0]}:" if ":" in key else ""
            if namespace and namespace not in namespaces:
                _issue(issues, target, path, line_no, "namespace 不匹配",
                       f"动态翻译 key 前缀 {namespace} 在资源文件中不存在（{key}）。", key,
                       evidence="动态 key namespace 前缀核对", scan_result="确认问题")
            else:
                _issue(issues, target, path, line_no, "动态 key 待确认",
                       f"翻译 key 由变量拼接（{key}），静态扫描无法核对具体条目。", key,
                       evidence="动态 key 静态证据", scan_result="疑似问题")
            continue
        if not key:
            continue
        if ":" not in key:
            lookup = f"common:{key}"
            if all(lookup not in lang_maps[language] for language in LANGUAGES):
                continue
            key = lookup
        total_refs += 1
        if not full_rules:
            # 轻量通道：只核对静态 key 缺失
            missing = [language for language in LANGUAGES if key not in lang_maps[language]]
            if missing:
                values = {language: lang_maps[language].get(key, "") for language in LANGUAGES}
                _issue(issues, target, path, line_no, "翻译资源缺失",
                       f"引用翻译 key 缺失语言资源：{', '.join(missing)}；key：{key}。", key, values,
                       "后端/插件 t/i18nT 调用与 i18n 资源文件核对", scan_result="确认问题")
            continue
        values = {language: lang_maps[language].get(key, "") for language in LANGUAGES}
        missing = [language for language in LANGUAGES if key not in lang_maps[language]]
        if missing:
            _issue(issues, target, path, line_no, "翻译资源缺失",
                   f"翻译调用缺失语言资源：{', '.join(missing)}；key：{key}。", key, values,
                   f"源码 key {key}，资源文件未找到对应叶子 key",
                   scan_result="疑似问题" if type_only_key else None)
        elif any(not values[language].strip() for language in LANGUAGES):
            _issue(issues, target, path, line_no, "翻译值为空",
                   f"{key} 的至少一种语言值为空。", key, values, "三语言 key 存在但 value 为空",
                   scan_result="疑似问题" if type_only_key else None)
        elif CHINESE_RE.search(values["en"]):
            _issue(issues, target, path, line_no, "疑似英文未翻译",
                   f"英文值仍包含中文：{values['en']}", key, values, "英文资源值包含 CJK 字符")
        elif values["zh-CN"].strip() == values["en"].strip():
            _issue(issues, target, path, line_no, "疑似英文未翻译",
                   f"中文和英文值完全相同：{values['zh-CN']}", key, values, "中英资源值相同")
        elif _check_placeholders(values):
            _issue(issues, target, path, line_no, "插值变量不一致",
                   f"{key} 的三种语言插值变量不一致。", key, values, "插值变量集合不同",
                   scan_result="疑似问题" if type_only_key else None)
        elif values["zh-Hant"].strip() == values["zh-CN"].strip() and CHINESE_RE.search(values["zh-CN"]):
            _issue(issues, target, path, line_no, "疑似繁体未翻译",
                   f"繁体和简体值完全相同：{values['zh-CN']}", key, values, "zh-Hant 与 zh-CN 值一致")

    if not full_rules:
        return (total_refs, total_refs)

    # 2) <Trans i18nKey>
    for match in I18N_ATTR_RE.finditer(content):
        key = match.group(1).strip()
        if not key or ":" not in key or "${" in key:
            continue
        line_no = content.count("\n", 0, match.start()) + 1
        total_refs += 1
        values = {language: lang_maps[language].get(key, "") for language in LANGUAGES}
        missing = [language for language in LANGUAGES if key not in lang_maps[language]]
        if not missing:
            continue
        _issue(issues, target, path, line_no, "翻译资源缺失",
               f"<Trans> 引用缺失语言资源：{', '.join(missing)}；key：{key}。", key, values,
               "源码 <Trans i18nKey> 引用，资源文件未找到对应叶子 key", scan_result="确认问题")

    # 元数据/声明文件：key/Trans 核对已在上面完成，硬编码行检测对其全是误报，直接返回
    if _is_metadata_path(path):
        return (total_refs, total_refs)

    # 3) 行级硬编码检测
    for line_no, line in enumerate(lines, 1):
        stripped = line.strip()
        if not stripped or stripped.startswith(("//", "/*", "*", "import ", "export type")):
            continue
        if "/i18n/" in str(path).replace("\\", "/") or "console." in stripped:
            continue
        code_line = _strip_inline_comment(line)
        if not code_line.strip():
            continue
        prev_line = lines[line_no - 2] if line_no >= 2 else ""
        next_line = lines[line_no] if line_no < len(lines) else ""
        rendered_ui = _is_rendered_ui_literal(code_line, prev_line, next_line)
        default_cn = CALL_WITH_DEFAULT_CN_RE.search(code_line)
        if default_cn:
            locale_evidence = _hardcoded_locale_evidence(lines, starts, line_no, content, aliases)
            _issue(issues, target, path, line_no, "翻译默认值硬编码",
                   f"翻译调用带中文兜底默认值“{default_cn.group(1).strip()}”。",
                   values={"zh-CN": default_cn.group(1).strip()},
                   evidence=locale_evidence or "t() 第二参数中文默认值静态证据",
                   scan_result=("非问题" if locale_evidence else "确认问题" if rendered_ui else "疑似问题"))
        residual = I18N_CALL_SPAN_RE.sub("", code_line)
        chinese = " / ".join(CHINESE_RUN_RE.findall(residual))
        if chinese:
            locale_evidence = _hardcoded_locale_evidence(lines, starts, line_no, content, aliases)
            result = "非问题" if locale_evidence else "确认问题" if rendered_ui else "疑似问题"
            _issue(issues, target, path, line_no, "中文硬编码",
                   f"源码直接包含中文“{chinese}”。", values={"zh-CN": chinese},
                   evidence=locale_evidence or ("界面展示文本静态证据" if rendered_ui else "源码行级静态扫描"),
                   scan_result=result)
        for attr in TEXT_ATTR_RE.finditer(code_line):
            value = attr.group(1)
            if re.search(r"[A-Za-z]{2,}", value) and not CHINESE_RE.search(value):
                locale_evidence = _hardcoded_locale_evidence(lines, starts, line_no, content, aliases)
                _issue(issues, target, path, line_no, "英文硬编码",
                       f"组件属性直接包含英文“{value}”。", values={"en": value},
                       evidence=attr.group(0).split('=', 1)[0].strip(),
                       scan_result="非问题" if locale_evidence else "确认问题")
        for jsx_text in JSX_TEXT_RE.finditer(code_line):
            value = jsx_text.group(1).strip()
            if not value or CHINESE_RE.search(value) or value.startswith("/"):
                continue
            if JSX_CODE_RE.search(value):
                continue  # 比较/逻辑运算符被误当 JSX 文本，剔除
            locale_evidence = _hardcoded_locale_evidence(lines, starts, line_no, content, aliases)
            _issue(issues, target, path, line_no, "英文硬编码",
                   f"JSX 界面文本直接包含英文“{value}”。", values={"en": value},
                   evidence="JSX 文本静态证据", scan_result="非问题" if locale_evidence else "确认问题")
        if (is_jsx and " " in stripped and not CHINESE_RE.search(stripped)
                and JSX_PLAIN_TEXT_RE.match(stripped) and _enclosing_jsx_text(prev_line, next_line)):
            locale_evidence = _hardcoded_locale_evidence(lines, starts, line_no, content, aliases)
            _issue(issues, target, path, line_no, "英文硬编码",
                   f"JSX 界面文本跨行包含英文“{stripped}”。", values={"en": stripped},
                   evidence="跨行 JSX 文本静态证据", scan_result="非问题" if locale_evidence else "确认问题")
        for prop in EN_OBJ_PROP_RE.finditer(code_line):
            value = prop.group(1).strip()
            if not re.search(r"[A-Za-z]{2,}\s+[A-Za-z]{2,}", value):
                continue
            if value.startswith(("http://", "https://", "/", "$", "<")):
                continue
            nearby = "\n".join(lines[max(0, line_no - 7):line_no + 6])
            feedback = bool(UI_FEEDBACK_RE.search(nearby))
            locale_evidence = _hardcoded_locale_evidence(lines, starts, line_no, content, aliases)
            result = "非问题" if locale_evidence else "确认问题" if (feedback or rendered_ui) else "疑似问题"
            _issue(issues, target, path, line_no, "英文硬编码",
                   f"对象属性直接包含英文文案“{value}”。", values={"en": value},
                   evidence="toast/通知调用静态证据" if feedback else "对象属性静态证据",
                   scan_result=result)

    return (total_refs, total_refs)


# ============ 后端未本地化输出检测（本地化链路 ③）============
# 需求：前端切语言后，后端返回内容也要同一语言。后端合规通道只有两条：
#   (a) 返回 i18n key（namespace:…）→ 前端 t() 翻译；
#   (b) 返回多语对象 → 服务端按 lang=getLocale(req) 选字段。
# 反之，若服务端把「拼好的中文/英文原句」塞进 message/throw/reject/return，前端
# t() 命不中词条 → 原样显示、不随语言切换。这类点必须被定位。
SERVER_OUTPUT_PREFIXES = ("projects/backend/", "projects/plugins/")
OUTPUT_POSITIONS = (
    ("message", re.compile(
        r"(?<![\w.])(?:message|errMsg|errorMsg|msg|detail)\s*[:=]\s*"
        r"(?P<q>['\"`])(?P<val>.*?)(?P=q)")),
    ("reject", re.compile(r"Promise\s*\.\s*reject\s*\(\s*(?P<q>['\"`])(?P<val>.*?)(?P=q)")),
    ("throw", re.compile(r"new\s+\w*Error\s*\(\s*(?P<q>['\"`])(?P<val>.*?)(?P=q)")),
    ("return", re.compile(
        r"\breturn\s+(?P<q>['\"])(?P<val>[^'\"]*[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff][^'\"]*)(?P=q)")),
)
_LOG_MARK_RE = re.compile(r"\b\w*[Ll]ogger\b|\bconsole\.|\.log\(|\blogger\.")
_I18N_KEY_SHAPE_RE = re.compile(r"^[a-z][a-z0-9_-]*(?::)")


def _is_server_output_path(path: Path) -> bool:
    rel = path.relative_to(REPO_ROOT).as_posix()
    return rel.startswith(SERVER_OUTPUT_PREFIXES) and "/i18n/" not in rel


def _unlocalized_text(val: str) -> str | None:
    """字面量是否为「拼好的自然语言原句」（会原样返回、不本地化）。是→返回语言标记，否→None。"""
    v = val.strip()
    if not v or _I18N_KEY_SHAPE_RE.match(v):
        return None  # i18n key（namespace:…）→ 前端会翻译，合规
    if CHINESE_RE.search(v):
        return "中文"
    # 英文散文：纯字母数字+常见标点、含两个以上英文单词、够长，才视为人读文案
    if (len(v) >= 6
            and re.fullmatch(r"[A-Za-z][A-Za-z0-9 ,.'!?()\-/:;]*", v)
            and re.search(r"[A-Za-z]{2,}\s+[A-Za-z]{2,}", v)):
        return "英文"
    return None


def _scan_unlocalized_output(issues: list[dict], target: str, path: Path) -> None:
    """扫描后端/编排层把原句当响应/错误返回的代码点（本地化链路③的确认问题）。"""
    try:
        content = path.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return
    if not any(t in content for t in ("message", "reject", "Error", "return")):
        return
    lines = content.splitlines()
    starts = _line_starts(content)
    aliases = _find_locale_aliases(content)
    seen: set[tuple[int, str]] = set()
    for kind, rx in OUTPUT_POSITIONS:
        for m in rx.finditer(content):
            val = m.group("val")
            lang = _unlocalized_text(val)
            if not lang:
                continue
            line_no = content.count("\n", 0, m.start()) + 1
            line = lines[line_no - 1]
            before = line[: m.start() - starts[line_no - 1]]
            if before.lstrip().startswith(("//", "*", "/*")) or "//" in before:
                continue  # 行内注释里的示例串
            if _LOG_MARK_RE.search(line):
                continue  # 日志 payload，不外露给前端
            # 语言分支豁免：串在 `locale==='en' ? 英 : 中` 一类按语言取用的上下文里 = 合规，不报
            # 用大窗口：双语输出生成器常是跨百行的 `english ? <EN模板> : <ZH模板>`，选择器在函数首行
            if _hardcoded_locale_evidence(lines, starts, line_no, content, aliases,
                                          span_back=140, span_fwd=140):
                continue
            if (line_no, val) in seen:
                continue
            seen.add((line_no, val))
            _issue(issues, target, path, line_no, "后端未本地化输出",
                   f"返回前端的{lang}文案是拼好的原句、非 i18n key，切语言不生效：{val.strip()!r}",
                   values={"zh-CN": val.strip()} if lang == "中文" else {"en": val.strip()},
                   evidence=f"输出位置={kind}；前端 t() 无法翻译原句", scan_result="确认问题")


# ============ 扫描目标配置（全部完整规则：key 核对 + 中/英文硬编码 + 语言分支豁免）============
# 每组一个独立 i18n 资源根；pro/admin 的 localePath 指向 FastGPT/packages/web/i18n（见 next-i18next.config.js），故 pro 与 FastGPT 共用资源根。
TARGETS = [
    {
        "name": "agent-builder",
        "source_dirs": [
            "projects/ui/src", "projects/ui/packages/web", "projects/ui/packages/global",
            "projects/backend/src", "projects/plugins",
        ],
        "i18n": "projects/ui/packages/web/i18n",
        "full_rules": True,
    },
    {
        # FastGPT 前后端未分离：projects 递归含 app(单体前后端)+各微服务；再加引擎包 service/dal/next 与 web/global
        "name": "FastGPT",
        "source_dirs": [
            "FastGPT/projects", "FastGPT/packages/web", "FastGPT/packages/global",
            "FastGPT/packages/service", "FastGPT/packages/dal", "FastGPT/packages/next",
        ],
        "i18n": "FastGPT/packages/web/i18n",
        "full_rules": True,
    },
    {
        # pro：独立前后端一体项目集（admin 单体 + sso/license-server/browser-sandbox/llm_benchmark/scripts）
        "name": "pro",
        "source_dirs": ["FastGPT/pro"],
        "i18n": "FastGPT/packages/web/i18n",
        "full_rules": True,
    },
]


def scan() -> dict:
    all_issues: list[dict] = []
    per_target: dict[str, dict] = {}

    for cfg in TARGETS:
        i18n_root = REPO_ROOT / cfg["i18n"]
        lang_maps = _load_translations(i18n_root)
        namespaces: set[str] = set()
        for mapping in lang_maps.values():
            namespaces.update(f"{key.split(':', 1)[0]}:" for key in mapping)

        files: list[Path] = []
        for rel in cfg["source_dirs"]:
            files.extend(_iter_source_files(REPO_ROOT / rel))
        files = sorted(set(files))

        issues: list[dict] = []
        total_refs = 0
        skipped_by_rule: dict[str, int] = {}
        for path in files:
            skip_id = _match_exclusion(path, "skip")
            if skip_id:
                skipped_by_rule[skip_id] = skipped_by_rule.get(skip_id, 0) + 1
                continue  # action=skip：整个文件不扫
            refs, _ = _scan_file(issues, cfg["name"], path, lang_maps, namespaces, cfg["full_rules"])
            total_refs += refs
            # 本地化链路③：后端把原句当响应/错误返回（非 i18n key）→ 切语言不生效
            # 元数据文件（如 openapi.ts 文档）不算“面向用户的原句”，一并排除
            if _is_server_output_path(path) and not _is_metadata_path(path):
                _scan_unlocalized_output(issues, cfg["name"], path)

        all_issues.extend(issues)
        per_target[cfg["name"]] = {
            "files": len(files),
            "translation_refs": total_refs,
            "issue_total": len(issues),
            "skipped_by_rule": skipped_by_rule,
            "by_result": dict(Counter(i["scan_result"] for i in issues)),
            "by_type": dict(Counter(i["issue_type"] for i in issues).most_common()),
        }

    excluded_by_rule: dict[str, int] = {}
    for t in per_target.values():
        for rid, cnt in t["skipped_by_rule"].items():
            excluded_by_rule[rid] = excluded_by_rule.get(rid, 0) + cnt

    return {
        "repo_root": str(REPO_ROOT),
        "exclusion_rules": EXCLUSION_RULES,
        "excluded_files_by_rule": excluded_by_rule,
        "targets": per_target,
        "scanned_files": sum(t["files"] for t in per_target.values()),
        "total_translation_refs": sum(t["translation_refs"] for t in per_target.values()),
        "issue_total": len(all_issues),
        "by_result": dict(Counter(i["scan_result"] for i in all_issues)),
        "by_type": dict(Counter(i["issue_type"] for i in all_issues).most_common()),
        "by_category": {
            cat: dict(Counter(i["scan_result"] for i in all_issues if i["category"] == cat))
            for cat in ("未本地化字典", "字典映射不正确", "字典质量可疑", "其他")
        },
        "by_target_result": {
            name: dict(Counter(i["scan_result"] for i in all_issues if i["target"] == name))
            for name in per_target
        },
        "issues": all_issues,
    }


def _area(loc: str) -> str:
    p = loc.split(":")[0]
    if "packages/global" in p or "/openapi/" in p or p.endswith("/type.ts") or "/types/" in p:
        return "schema/type 元数据(噪声高发)"
    if p.startswith("FastGPT/packages/service") or p.startswith("FastGPT/packages/dal") or p.startswith("FastGPT/packages/next"):
        return "FastGPT 引擎包"
    if p.startswith("projects/backend") or p.startswith("projects/plugins"):
        return "agent-builder 后端/插件"
    if p.startswith("FastGPT/pro/"):
        return "pro"
    if "/pages/" in p or "/pageComponents/" in p or "/components/" in p or "/features/" in p or "/root/" in p or "/src/" in p or "packages/web" in p:
        return "真实 UI(页面/组件)"
    return "其他"


if __name__ == "__main__":
    report = scan()
    out = Path("D:/project/AI_Builder_ENV/backend/i18n_scan_report.json")
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("repo_root:", report["repo_root"])
    print("scanned files:", report["scanned_files"], "| translation refs:", report["total_translation_refs"])
    print("issue total:", report["issue_total"])
    print("by result:", json.dumps(report["by_result"], ensure_ascii=False))
    print()
    for name, t in report["targets"].items():
        print(f"[{name}] files={t['files']} refs={t['translation_refs']} issues={t['issue_total']}")
        print("   by_result:", json.dumps(t["by_result"], ensure_ascii=False))
        print("   by_type  :", json.dumps(t["by_type"], ensure_ascii=False))
    print()
    conf = [i for i in report["issues"] if i["scan_result"] == "确认问题"]
    print("== 确认问题 按区域(全部完整规则) ==")
    for k, v in Counter(_area(i["code_location"]) for i in conf).most_common():
        print(f"{v:6d}  {k}")
    print()
    print("== 确认问题 按目标 ==")
    for k, v in Counter(i["target"] for i in conf).most_common():
        print(f"{v:6d}  {k}")
    print()
    print("by_type(all):", json.dumps(report["by_type"], ensure_ascii=False))
    print()
    print("== 排除规则命中（整文件跳过类）==")
    rule_name = {r["id"]: r["name"] for r in report["exclusion_rules"]}
    for rid, cnt in report["excluded_files_by_rule"].items():
        print(f"  {cnt:5d} 个文件  ←  {rule_name.get(rid, rid)}")
    if not report["excluded_files_by_rule"]:
        print("  （无）")
    print("Report ->", out)

    # 三分类汇总（确认+疑似，排除非问题）
    cats = ("未本地化字典", "字典映射不正确", "字典质量可疑", "其他")
    actionable = [i for i in report["issues"] if i["scan_result"] != "非问题"]
    print()
    print("== 结果三分类（确认+疑似）==")
    for cat in cats:
        sub = [i for i in actionable if i["category"] == cat]
        if not sub:
            continue
        conf = sum(1 for i in sub if i["scan_result"] == "确认问题")
        print(f"  {cat}：{len(sub)} 条（确认 {conf} / 疑似 {len(sub) - conf}）")

    # 总可执行清单（新增“分类”列，按分类优先排序）
    csv_out = Path("D:/project/AI_Builder_ENV/backend/i18n_scan_actionable.csv")
    actionable.sort(key=lambda i: (i["category"], i["target"], i["scan_result"] != "确认问题", i["issue_type"], i["code_location"]))
    with csv_out.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["分类", "目标", "结论", "问题类型", "代码位置", "翻译key", "中文值", "英文值", "繁体值", "详情", "证据"])
        for i in actionable:
            w.writerow([i["category"], i["target"], i["scan_result"], i["issue_type"], i["code_location"],
                        i["translation_key"], i["zh"], i["en"], i["zh_hant"], i["detail"], i["evidence"]])
    print(f"Actionable CSV -> {csv_out}  ({len(actionable)} 行)")

    # 每类单独导出一个 CSV，方便分派
    per_cat_dir = Path("D:/project/AI_Builder_ENV/backend/i18n_by_category")
    per_cat_dir.mkdir(exist_ok=True)
    for cat in cats:
        sub = [i for i in actionable if i["category"] == cat]
        if not sub:
            continue
        p = per_cat_dir / f"{cat}.csv"
        with p.open("w", newline="", encoding="utf-8-sig") as f:
            w = csv.writer(f)
            w.writerow(["目标", "结论", "子类(问题类型)", "代码位置", "翻译key", "中文值", "英文值", "繁体值", "详情"])
            for i in sorted(sub, key=lambda x: (x["target"], x["issue_type"], x["code_location"])):
                w.writerow([i["target"], i["scan_result"], i["issue_type"], i["code_location"], i["translation_key"],
                            i["zh"], i["en"], i["zh_hant"], i["detail"]])
        print(f"  分类清单 -> {p.name}  ({len(sub)} 行)")

    # 本地化链路③专项清单：后端返回未本地化原句（确认问题）
    unloc = [i for i in report["issues"] if i["issue_type"] == "后端未本地化输出"]
    print()
    print(f"== 后端未本地化输出（本地化链路③·确认问题）：{len(unloc)} 条 ==")
    by_file = Counter(i["code_location"].split(":")[0] for i in unloc)
    for f, n in by_file.most_common():
        print(f"  {n:3d}  {f}")
    ucsv = Path("D:/project/AI_Builder_ENV/backend/i18n_unlocalized_backend.csv")
    with ucsv.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["代码位置", "输出位置", "文案", "说明"])
        for i in sorted(unloc, key=lambda x: x["code_location"]):
            w.writerow([i["code_location"], i["evidence"], (i["zh"] or i["en"]), i["detail"]])
    print(f"Unlocalized CSV -> {ucsv}  ({len(unloc)} 行)")
