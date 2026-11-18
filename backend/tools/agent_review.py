"""agent CLI 检视：用 Claude Code / CoStrict csc（同构 headless CLI）在图谱快照上审合入内容。

三个刻意的设计：
1. **不自己拼 Popen**：子进程执行统一走 `scan_runtime.stream()`，于是取消/超时/日志
   与两条扫描流水线同源，agent 挂住不动时界面点"取消"能真的打断它。
2. **报告优先取文件，stdout 兜底**：让 agent 把 JSON findings 写到我们指定的绝对路径，
   stdout 只作为过程留痕（stream-json 事件）。headless 文本输出会被人格化叙述污染，
   拿它当唯一出口等于把报告压在"模型今天怎么说话"上。但 csc 实测会只输出 Markdown
   叙述、不调用写文件工具，所以这里再加一层：报告文件缺失/损坏时，从 stream 里取最终
   结论，必要时再跑一次「只做 JSON 格式转换」的短任务，避免整条检视白跑。
3. **鉴权缺失就明确失败**：CLI 未安装 / 本机未登录时，任务落 failed 且
   error_message 带 CLI 原文，绝不静默交一张空报告——空报告和"没配置"在界面上
   必须能区分开。

运行方式只有一种：**跟随本机**。子进程不注入任何 `ANTHROPIC_*`，直接继承后端进程
环境与本机登录态——Windows 本机 Claude Code、Linux 上已 `claude login` / `csc auth login`
的机器走同一段代码。CLI 位置支持一键探测（PATH / npm 全局 / 常见安装目录），
探测时顺带跑一次 `-p` 冒烟，把登录态一起验掉。
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any, Callable

from app import models as m
from app.config import settings
from tools import memory_guard
from tools import scan_runtime as rt

logger = logging.getLogger(__name__)

# 支持的检视工具：claude（Claude Code）与 csc（CoStrict，命令形态同构）均已实测
SUPPORTED_TOOLS = ("claude", "csc")

# 一键探测的兜底位置：PATH 与 npm 全局都找不到时再逐个看（后端由 systemd/计划任务
# 拉起时 PATH 往往很窄，不覆盖这些位置就只能靠手填）。`{tool}` 由 cli_candidates 替换。
CLI_COMMON_PATHS: dict[str, list[str]] = {
    "win": [
        r"%APPDATA%\npm\{tool}.cmd",
        r"%APPDATA%\npm\{tool}.exe",
        r"%LOCALAPPDATA%\pnpm\{tool}.cmd",
        r"%USERPROFILE%\.local\bin\{tool}.exe",
        r"%ProgramFiles%\nodejs\{tool}.cmd",
    ],
    "linux": [
        "/usr/local/bin/{tool}",
        "/usr/local/nodejs/bin/{tool}",
        "/usr/bin/{tool}",
        "/opt/{tool}/bin/{tool}",
        "~/.local/bin/{tool}",
        "~/.npm-global/bin/{tool}",
    ],
    "darwin": [
        "/opt/homebrew/bin/{tool}",
        "/usr/local/bin/{tool}",
        "~/.local/bin/{tool}",
    ],
}

# findings 的必填/可缺字段：缺了补"证据不足"并降 confidence，字段名与 i18n_scan_issues 对齐
FINDING_TEXT_FIELDS = ("detail", "expected_symptom", "repro_path", "backend_entry",
                       "impact", "code_location", "code_snippet", "evidence", "issue_type",
                       "plain_summary", "business_impact", "affected_entries")
SEVERITIES = ("high", "medium", "low", "warning")
SURFACE_KINDS = ("ui", "backend", "both")


class AgentUnavailable(Exception):
    """CLI 没装 / 没登录 / 缺鉴权：后续提交也不会成功，任务据此判掉整批。"""


class AgentTransientError(Exception):
    """模型网关的瞬时故障（EOF、5xx、限流、连接被重置）。

    与 AgentUnavailable 的区别：CLI 本身在、登录态也在，同一个单元重跑一次通常就能过。
    调度层据此只重试当前单元，而不是把后面几十个提交一起判失败。
    """


# 瞬时故障特征串：只在完整输出里命中这些明确的网络/网关/限流信号才重试，
# 避免把业务失败或报告格式问题误判成可重试。
TRANSIENT_ERROR_PATTERNS = (
    "api error", "econnreset", "econnrefused", "etimedout",
    "socket hang up", "connection reset", "connection refused", "connection aborted",
    "502 bad gateway", "503 service unavailable", "504 gateway",
    "rate limit", "too many requests", "overloaded",
    "请求发送失败", "连接被重置", "连接超时", "服务不可用", "网关错误",
)

# 前置条件失败特征串：CLI 未登录 / 鉴权失效。命中才判整批不可用，
# 其余非 0 退出码一律按"单个单元失败"处理，让后面的提交继续跑。
PRECONDITION_ERROR_PATTERNS = (
    "not logged in", "please run /login", "未登录", "登录已过期", "登录失效",
    "unauthorized", "invalid api key", "authentication failed",
    "安全插件未安装", "csc auth login", "claude login",
)


def _matches(text: str, patterns: tuple[str, ...]) -> bool:
    lowered = str(text or "").lower()
    return any(token in lowered for token in patterns)


def is_transient_failure(text: str) -> bool:
    """模型网关/API 的瞬时故障：值得原地重试同一个提交单元。"""
    return _matches(text, TRANSIENT_ERROR_PATTERNS)


def is_precondition_failure(text: str) -> bool:
    """CLI/鉴权层面的前置失败：重跑也不会成功，应中止剩余单元。"""
    return _matches(text, PRECONDITION_ERROR_PATTERNS)


def review_log_dir() -> Path:
    base = Path(settings.review_log_dir or (Path(settings.kb_data_dir) / "review-logs"))
    return base


def ensure_settings(db) -> m.ReviewAgentSetting:
    """单行配置：首次落库用 .env 默认值，之后以库为准（界面可改）。"""
    row = db.query(m.ReviewAgentSetting).order_by(m.ReviewAgentSetting.id.asc()).first()
    if row:
        return row
    row = m.ReviewAgentSetting(
        tool="claude",
        executable="",
        permission_flag=settings.review_permission_flag,
        timeout_seconds=int(settings.review_agent_timeout_seconds or 1800),
        updated_at=rt.now(),
        updater="system",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _explicit_path_mismatches_tool(tool: str, candidate: str) -> bool:
    """显式路径的文件名是另一种受支持工具时，视为「切换工具后遗留的旧路径」。

    典型场景：`tool` 从 claude 改成 csc，`executable` 还停在 `claude.CMD`；
    若照单执行，界面说是 csc、跑的却是 claude。这种路径不当真，回落自动探测。
    自定义命名的包装脚本（文件名不含工具名）仍然照用户填的走。
    """
    stem = Path(candidate).stem.lower()
    return any(t != tool and stem == t for t in SUPPORTED_TOOLS)


def cli_path(tool: str, cfg=None) -> str:
    """解析 CLI 可执行文件。

    优先级：配置里的 executable（绝对路径）> PATH 探测（claude/csc 命令名）。
    显式路径找不到就返回空串而**不回落到探测**：用户填错路径时应当直说路径不存在，
    悄悄换成另一个 claude 会让人误以为配置生效了。
    例外是「路径指向另一种工具」——那是切换工具后的遗留配置，忽略它并回落探测，
    否则会出现「选了 csc、实际跑 claude」这种静默错配。

    Windows 的 npm 全局 bin 是 `claude.cmd`，`shutil.which` 会按 PATHEXT 命中它；
    Popen 可直接执行该 shim（后端 venv 实测），因此不做 cmd /c 二次包装，避免引号被二次解析。
    """
    explicit = str(getattr(cfg, "executable", "") or "").strip()
    if explicit:
        candidate = os.path.expanduser(os.path.expandvars(explicit))
        if not _explicit_path_mismatches_tool(tool, candidate):
            has_sep = os.sep in candidate or bool(os.altsep and os.altsep in candidate)
            if os.path.isabs(candidate) or has_sep:
                return candidate if Path(candidate).is_file() else ""
            return shutil.which(candidate) or ""
    binary = {"claude": settings.review_claude_cmd,
              "csc": settings.review_csc_cmd}.get(tool, tool)
    return shutil.which(str(binary or "")) or ""


def _platform_key() -> str:
    if sys.platform.startswith("win"):
        return "win"
    if sys.platform == "darwin":
        return "darwin"
    return "linux"


def _npm_global_candidates(tool: str) -> list[str]:
    """npm 全局安装位：后端进程 PATH 太窄时，这是最常见的"装了但 which 不到"。"""
    npm = shutil.which("npm")
    if not npm:
        return []
    try:
        prefix = rt.run([npm, "prefix", "-g"], timeout=15).strip()
    except Exception:
        return []
    if not prefix:
        return []
    if os.name == "nt":
        # 不要 .ps1 与无扩展名的 bash shim：Popen 都起不来，只会给探测结果添噪声
        return [str(Path(prefix) / f"{tool}.cmd")]
    return [str(Path(prefix) / "bin" / tool)]


def cli_candidates(tool: str, cfg=None) -> list[tuple[str, str]]:
    """探测候选 [(绝对路径, 来源)]，去重保序。

    已显式配置时只探测这一条：用户填了路径，就该以它为准并告诉他这条能不能跑，
    而不是再列一堆别的版本让人猜到底哪个在生效。
    """
    candidates: list[tuple[str, str]] = []
    seen: set[str] = set()

    def add(raw: str, source: str) -> None:
        if not raw:
            return
        path = os.path.expanduser(os.path.expandvars(str(raw)))
        key = os.path.normcase(os.path.abspath(path))
        if key in seen:
            return
        seen.add(key)
        candidates.append((path, source))

    explicit = str(getattr(cfg, "executable", "") or "").strip()
    if explicit:
        add(explicit, "已配置")
        return candidates

    names = [tool, f"{tool}.cmd", f"{tool}.exe"] if os.name == "nt" else [tool]
    for name in names:
        found = shutil.which(name)
        if found:
            add(found, "PATH")
    for raw in CLI_COMMON_PATHS.get(_platform_key(), []):
        add(raw.replace("{tool}", tool), "常见安装位置")
    for raw in _npm_global_candidates(tool):
        add(raw, "npm 全局")
    return candidates


def _probe_version(path: str) -> tuple[str, str]:
    """跑一次 --version：能执行、能报版本才算可用，"文件存在"不足以证明。"""
    try:
        proc = subprocess.run([path, "--version"], capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=20)
    except Exception as exc:
        return "", str(exc)[:200]
    output = (proc.stdout or proc.stderr or "").strip()
    if proc.returncode != 0:
        return "", (output or f"退出码 {proc.returncode}")[:200]
    return (output.splitlines()[0].strip() if output else "")[:120], ""


def detect_cli(tool: str = "claude", cfg=None, *, check_login: bool = True) -> dict:
    """一键探测：列出候选并逐个验证版本，再对推荐项跑一次登录态冒烟。

    只读操作，不改变任何配置——界面把 recommended 填进输入框，用户点保存才落库。
    `check_login=False` 只做版本探测（脚本/测试用）。
    """
    found: list[dict] = []
    for path, source in cli_candidates(tool, cfg):
        if not Path(path).is_file():
            # PATH 命中的必然存在；显式配置失效要留在结果里，不能让界面以为"没探测到"就完事
            if source == "已配置":
                found.append({"path": path, "source": source, "ok": False,
                              "version": "", "error": "路径不存在"})
            continue
        version, error = _probe_version(path)
        found.append({"path": path, "source": source, "ok": bool(version),
                      "version": version, "error": error})
    recommended = next((item["path"] for item in found if item["ok"]), "")
    if not recommended:
        login = {"ok": False, "detail": f"未找到可执行的 {tool}"}
    elif check_login:
        login = login_probe(tool, recommended, cfg)
    else:
        login = {"ok": False, "detail": "未检测登录态"}
    return {
        "tool": tool,
        "platform": sys.platform,
        "candidates": found,
        "recommended": recommended,
        "login": login,
        "searched": [path for path, _ in cli_candidates(tool, cfg)],
    }


def _permission_flag(cfg) -> str:
    """权限开关：有配置行用配置值，没有（探测另一种工具时）回落全局默认。"""
    if cfg is not None:
        return str(getattr(cfg, "permission_flag", "") or "").strip()
    return str(settings.review_permission_flag or "").strip()


def _launcher(exe: str) -> list[str]:
    """npm 的 .cmd 是 cmd.exe 包一层：多行 prompt 会在第一个换行处被截断，模型只看到首行。

    实测 csc.CMD 传入 44 行 prompt 时，会话里第一条 user 消息只剩第一行，后面的
    窗口/业务上下文/输出格式要求全部没送到——模型只能自己翻仓库，自然也就不会按
    约定格式写业务影响。改成 node + 真实 js 入口后 argv 原样传递，多行 prompt 正常。
    """
    if os.name != "nt" or not exe.lower().endswith((".cmd", ".bat")):
        return [exe]
    shim = Path(exe)
    try:
        text = shim.read_text(encoding="utf-8", errors="replace")
    except Exception:
        return [exe]
    match = re.search(r'"([^"]*\.js)"', text)
    if not match:
        return [exe]
    js = (match.group(1).replace("%~dp0", str(shim.parent))
          .replace("%dp0%", str(shim.parent)).replace("%dp0", str(shim.parent)))
    if not Path(js).is_file():
        return [exe]
    node = shim.parent / ("node.exe" if os.name == "nt" else "node")
    return [str(node) if node.is_file() else (shutil.which("node") or "node"), js]


def build_command(tool: str, prompt: str, cfg, *, binary: str = "") -> list[str]:
    """claude 与 csc 的 headless 命令同构：-p + stream-json + 跳过权限确认。

    CoStrict csc 的权限系统比 Claude Code 多一道开关：只给
    `--dangerously-skip-permissions` 时，读文件可以，Write 仍会被拒（headless 下
    没有人工批准，只能失败）。必须同时给 `--allow-dangerously-skip-permissions`
    才真正跳过审批。两个参数只在 csc 且确实启用了跳过权限时补，避免误跳过。

    csc 还有一个实测坑：prompt 很长时，放在 prompt 之后的选项会被忽略，输出退回
    纯文本（没有 stream-json，也没有权限选项）。因此 csc 把选项全部前置、prompt
    放最后；claude 保持原顺序（其参数解析没有这个问题）。
    """
    exe = binary or cli_path(tool, cfg) or tool
    launcher = _launcher(exe)
    flag = _permission_flag(cfg)
    flags: list[str] = []
    if flag:
        if (tool == "csc"
                and "--dangerously-skip-permissions" in flag
                and "--allow-dangerously-skip-permissions" not in flag):
            flags.append("--allow-dangerously-skip-permissions")
        flags.append(flag)
    if tool == "csc":
        return [*launcher, "--output-format", "stream-json", "--verbose", *flags, "-p", prompt]
    return [*launcher, "-p", prompt, "--output-format", "stream-json", "--verbose", *flags]


LOGIN_PROBE_TIMEOUT_SECONDS = 90


def login_probe(tool: str, binary: str, cfg=None) -> dict:
    """真跑一次最小 prompt：CLI 能起、登录态有效、模型路由可达，三者任一失败都算不可用。

    detail 一律透传 CLI 原文（Not logged in / 未登录 / 连接拒绝等），界面不需要翻后端日志。
    """
    log = rt.JsonlLog(review_log_dir() / "preflight.log")
    try:
        proc = rt.stream(build_command(tool, "只回复两个字母：OK", cfg, binary=binary),
                         Path.cwd(), log=log, timeout=LOGIN_PROBE_TIMEOUT_SECONDS)
        if proc.ok and "OK" in (proc.tail or "").upper():
            return {"ok": True, "detail": ""}
        if not proc.ok:
            tail = (proc.tail or "").strip().splitlines()
            detail = (tail[-1] if tail else f"退出码 {proc.returncode}")[:400]
        else:
            detail = "CLI 有响应但未回出预期内容，模型路由可能不可用"
        return {"ok": False, "detail": detail}
    except Exception as exc:
        return {"ok": False, "detail": str(exc)[:400]}
    finally:
        log.close()


PROMPT_TEMPLATE = """你是资深代码审查者，在一个 git 工作树里审查**本次合入的内容**（不是整仓历史）。\

cwd 就是被审查仓库的检出，HEAD 已 checkout 到待审版本。

仓库：{repo}　分支：{branch}
合入窗口：{base}..{head}
{window_note}
变更文件数：{file_count}
{submodule_note}

{graph_note}

【审查目标】按优先级找"合入引入的真实缺陷"，宁缺毋滥：
1. 跨仓/跨包契约漂移：上游（如 FastGPT packages/*）改了签名、停了导出、换了字段，而本仓仍在按旧约定调用。
2. 依赖方向与分层边界违规：分层只能单向依赖（ui → backend → service → pro），任何反向 import、跨层直连、把商业特性当本地模块引用都算；`projects/ui` 只是薄 BFF（只渲染 UI + 调 backend，业务逻辑下沉 backend，不把 `projects/app` 的路由复制进 BFF）；Hono↔FastGPT 的 shim 只能收在 `src/adapter/` 里对外露窄接口，别处直连上游实现就算违规。
3. 破坏性变更未收口：路由/接口/环境变量/schema 变了，但调用方、配置样例、迁移脚本没跟上。
4. 明显的逻辑错误：条件反了、边界漏了、错误被吞掉、并发/取消路径不闭合。

【方法要求】
- 先看窗口内的 diff 定位疑点，再打开文件与引用点取证；能用 git grep / 读文件确认的就不要靠猜。
- 每条问题必须给出可定位的 `文件:行号`，并写清"怎么观察到"（界面复现路径或后端触发入口）。
- **每条问题先回答「业务上会怎样」**：谁会遇到（哪类用户/哪个业务场景）、他们会看到什么、
  后果是什么。技术原因写在 `detail`/`impact`，业务后果写在 `business_impact`。
- 仓库有 `doc/kb/业务知识库/` 时先读它校准业务口径；业务上下文里给出的接口/执行流
  写进 `affected_entries`，不要只写内部函数名。
- OCR、契约、幂等等术语第一次出现时用一句白话解释，让不熟悉这个业务的人也能看懂。
- 拿不到硬证据的方向性怀疑，也允许报，但 confidence 填 `待证`、并在对应字段写 `证据不足：<原因>`。不要为了凑数编造行号或结论。

【输出要求】
{output_note}"""


def _json_output_note(report_path: Path, repo: str) -> str:
    """约定给 claude 这类会写文件的 CLI：JSON 结构最完整，字段不用再猜。"""
    path = str(report_path).replace("\\", "/")
    return f"""把结论写入文件（绝对路径，UTF-8，JSON）：
{path}
必须实际调用写文件工具写出该路径，不要只在回复里贴内容。格式：
{{"findings":[
  {{"severity":"high|medium|low|warning",
    "issue_type":"简短中文问题类型名（同类问题保持同名，供筛选聚合）",
    "surface_kind":"ui|backend|both",
    "plain_summary":"一句话（写给不懂技术的同事）：哪个功能/哪类用户，在什么场景下，会遇到什么",
    "business_impact":"业务影响：受影响的功能/流程/用户会怎样（功能不可用、结果错误、流程中断、需人工介入等），不要复述代码细节；判断不了写“无法确定业务影响：<原因>”并置 confidence=待证",
    "affected_entries":"受影响的接口/页面/业务流程，如 `POST /pdfparse（文档解析）`；无则留空",
    "detail":"问题是什么 + 为什么会坏（含涉及的符号/接口名）",
    "expected_symptom":"用户或运行时会观察到什么",
    "repro_path":"界面链路：进入哪个页面→做什么→看什么；后端链路写触发入口或 `不适用（后端链路）`",
    "backend_entry":"接口/任务/调用链入口，无则留空",
    "impact":"不修会影响什么（架构/功能/构建/运行）",
    "code_location":"相对仓库根的路径:行号",
    "code_snippet":"关键几行（带行号）",
    "evidence":"你凭什么这么判（diff 出处/grep 命中/引用点）",
    "confidence":"已证|待证",
    "target":"问题归属：{repo}|上游仓名|子模块名"}}
],
"coverage":[
  {{"file":"仓库相对路径","status":"reviewed|skipped","reason":"skipped 必填原因，reviewed 留空"}}
]}}
coverage 必须逐条覆盖 prompt 里给出的**每一个变更文件**：看过写 reviewed，锁文件/生成物等不看的写 skipped 并给原因；漏文件会被程序判为本次检视未完成。
没有问题也要写 {{"findings":[]}}。stdout 只写一句总结（扫了多少文件、几条问题），不要打印整份 JSON。
若写文件被拒或没有写文件工具，不要长篇解释：改为在最终回复里输出一个 ```json 代码块（内容同上），程序会自动提取。"""


def _markdown_output_note() -> str:
    """csc 实测不写文件、也不吃 JSON 格式：直接要 Markdown，按固定字段行拆。

    字段行是硬要求——业务口径全从这几行里取，少了界面上就只能显示“未提供”。
    """
    return """不要调用写文件工具（本机报告路径不可写）：直接在最终回复里输出 Markdown 报告。
每条问题用 `###` 标题，标题里必须带严重度；正文严格按下面字段行写，缺一行都会被判为“未提供”：
### 问题1：【高|中|低】一句话标题
- 一句话：<哪个功能/哪类用户，在什么场景下会遇到什么>
- 业务影响：<受影响的功能/流程/用户会怎样；拿不准写“无法确定业务影响：<原因>”>
- 受影响入口：<接口/页面/业务流程，如 `POST /pdfparse（文档解析）`；无则留空>
- 复现路径：<界面链路：进入哪个页面→做什么→看什么；后端链路写触发入口或 `不适用（后端链路）`>
- 详情：<问题是什么 + 为什么会坏，含涉及的符号/接口名>
- 位置：`<相对仓库根的路径:行号>`
- 证据：<diff 出处/grep 命中/引用点>
- 置信度：已证|待证

报告最后必须附一张覆盖清单，逐行列出本次 prompt 给出的**每一个变更文件**（路径照抄，不许省略、不许合并目录）：
## 覆盖清单
| 文件 | 结论 |
|---|---|
| projects/ui/src/foo.tsx | 已检视 |
| pnpm-lock.yaml | 跳过：锁文件，不影响运行逻辑 |

结论只能是 `已检视` 或 `跳过：<原因>`；跳过的文件必须给原因，否则会被程序判为未覆盖。
没有问题时只输出一行：未发现问题。"""


def build_prompt(*, repo: str, branch: str, base: str, head: str,
                 changed_files: list[str], include_submodule: bool,
                 report_path: Path, graph_note: str = "", tool: str = "",
                 scope_note: str = "") -> str:
    # 单提交/补检单元会把完整文件清单交进来：覆盖度按这份清单计算，不能只给前 80 条
    shown = changed_files if scope_note else changed_files[:80]
    listing = "\n".join(f"- {item}" for item in shown) or "（未取到文件清单，请用 git diff 自行获取）"
    output_note = (_markdown_output_note() if str(tool).lower() == "csc"
                   else _json_output_note(report_path, repo))
    window_note = (
        scope_note.strip() if scope_note
        else f"其中本仓变更文件如下（前 80 条）：\n{listing}"
    )
    return PROMPT_TEMPLATE.format(
        repo=repo, branch=branch, base=base or "(首次)", head=head or "(未知)",
        window_note=window_note,
        file_count=len(changed_files),
        submodule_note=(
            "本次**包含** submodule 合入：上游 FastGPT/pro 的 pin 变更也算审查范围，重点看契约漂移。"
            if include_submodule else
            "本次**不含** submodule 合入：只看本仓自有代码的变更，不去追上游 pin。"
        ),
        graph_note=(graph_note.strip() if graph_note else
                    "【业务上下文】本次没有拿到代码图谱上下文：业务影响按仓库业务文档与代码判断，"
                    "拿不准就写“无法确定业务影响：<原因>”，不要编造用户场景。"),
        output_note=output_note,
    )


def parse_findings(report_path: Path) -> list[dict]:
    """读 agent 写出的 findings；坏 JSON / 缺文件视为失败，字段缺省走"证据不足 + 待证"。"""
    if not report_path.exists():
        raise RuntimeError(f"agent 未写出报告文件：{report_path}")
    raw = report_path.read_text(encoding="utf-8", errors="replace").strip()
    if not raw:
        raise RuntimeError(f"agent 写出的报告为空：{report_path}")
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"报告不是合法 JSON（{exc.msg} 行 {exc.lineno}）：{raw[:200]}") from exc
    items = payload.get("findings") if isinstance(payload, dict) else payload
    if not isinstance(items, list):
        raise RuntimeError("报告缺少 findings 数组")
    return [normalize_finding(item) for item in items if isinstance(item, dict)]


def normalize_finding(item: dict) -> dict:
    """把 agent 给的一条 finding 收敛成落库字段：非法枚举回落、缺证据降级。"""
    out: dict[str, Any] = {key: str(item.get(key) or "").strip() for key in FINDING_TEXT_FIELDS}
    out["severity"] = str(item.get("severity") or "warning").strip().lower()
    if out["severity"] not in SEVERITIES:
        out["severity"] = "warning"
    out["surface_kind"] = str(item.get("surface_kind") or "").strip().lower()
    if out["surface_kind"] not in SURFACE_KINDS:
        out["surface_kind"] = ""
    out["target"] = str(item.get("target") or "agent-builder").strip()
    out["scan_result"] = "疑似问题"
    confidence = str(item.get("confidence") or "").strip()
    missing = [key for key in ("detail", "code_location") if not out[key]]
    if missing:
        # 连"问题是什么/在哪"都给不出，就不该出现在报告里：显式标注而不是留白
        out["detail"] = out["detail"] or "证据不足：agent 未给出问题描述"
        out["code_location"] = out["code_location"] or "证据不足：agent 未给出可定位位置"
        out["confidence"] = "待证"
    else:
        out["confidence"] = "待证" if confidence == "待证" else "已证"
        if out["confidence"] == "已证" and not out["evidence"]:
            out["confidence"] = "待证"
            out["evidence"] = "证据不足：agent 未给出判定依据"
    if out["surface_kind"] in ("backend", "both") and not out["repro_path"]:
        out["repro_path"] = f"不适用（后端链路）：入口 {out['backend_entry'] or '未给出'}"
    return out


def assistant_text(stdout: str) -> str:
    """从 stream-json（或纯文本）stdout 里取 agent 的最终结论。

    csc 只输出叙述、不写文件时，这是唯一的报告来源。优先取 `result` 事件的
    result 字段（完整最终答复），没有再拼接 assistant 文本块；整段都不是
    stream-json 时按纯文本返回。
    """
    if not stdout:
        return ""
    chunks: list[str] = []
    result_text = ""
    parsed_any = False
    for raw in stdout.splitlines():
        line = raw.strip()
        if not line.startswith("{"):
            continue
        try:
            event = json.loads(line)
        except Exception:
            continue
        parsed_any = True
        kind = event.get("type")
        if kind == "assistant":
            for block in (event.get("message") or {}).get("content") or []:
                if isinstance(block, dict) and block.get("type") == "text":
                    text = str(block.get("text") or "").strip()
                    if text:
                        chunks.append(text)
        elif kind == "result" and isinstance(event.get("result"), str):
            result_text = event["result"].strip()
    if result_text:
        return result_text
    if chunks:
        return "\n\n".join(chunks).strip()
    return "" if parsed_any else stdout.strip()


def extract_findings(text: str) -> list[dict] | None:
    """从自然语言输出里提取 findings JSON；找不到返回 None。

    依次尝试：整段 JSON、```json 代码块、任意位置的 {"findings": [...]} 对象。
    提取到即走 normalize_finding，与报告文件路径共用同一套字段收敛规则。
    """
    payload = extract_payload(text)
    if payload is None:
        return None
    items = payload.get("findings") if isinstance(payload, dict) else payload
    if isinstance(items, list):
        return [normalize_finding(item) for item in items if isinstance(item, dict)]
    return None


def extract_payload(text: str) -> dict | list | None:
    """提取带 findings/coverage 的 JSON 对象；单提交覆盖清单也从这里读。"""
    text = (text or "").strip()
    if not text:
        return None
    candidates: list[str] = [text]
    for match in re.finditer(r"```(?:json)?\s*(.*?)```", text, re.S | re.I):
        candidates.append(match.group(1))
    decoder = json.JSONDecoder()
    for match in re.finditer(r"\{", text):
        try:
            obj, _ = decoder.raw_decode(text[match.start():])
        except Exception:
            continue
        if isinstance(obj, dict) and ("findings" in obj or "coverage" in obj):
            candidates.append(json.dumps(obj, ensure_ascii=False))
            break
    for raw in candidates:
        raw = raw.strip()
        if not raw:
            continue
        try:
            payload = json.loads(raw)
        except Exception:
            continue
        if isinstance(payload, dict) and ("findings" in payload or "coverage" in payload):
            return payload
        if isinstance(payload, list) and all(isinstance(item, dict) for item in payload):
            return payload
    return None


_CODE_EXTS = (r"(?:py|pyi|ts|tsx|js|jsx|vue|mjs|cjs|go|java|kt|rs|c|h|cpp|hpp|cs|rb|php|"
              r"swift|scala|sh|bash|ps1|sql|yaml|yml|json|toml|ini|cfg|conf|md|html|css|"
              r"scss|less|xml|gradle)")
_PATH_LINE_RE = re.compile(
    r"`?((?:[A-Za-z]:)?[A-Za-z0-9_./\\-]+\." + _CODE_EXTS + r"):(\d+)(?:-\d+)?`?")
# `excel_parser.py:_parse_xls_with_pandas` 这类“文件:符号”锚点也要认，行号可缺
_PATH_BACKTICK_ANCHOR_RE = re.compile(
    r"`((?:[A-Za-z]:)?[A-Za-z0-9_./\\-]+\." + _CODE_EXTS + r")(?::[^`\s]+)?`")
_PATH_BACKTICK_RE = re.compile(r"`([A-Za-z0-9_./\\-]+\." + _CODE_EXTS + r")`")
_PATH_PLAIN_RE = re.compile(
    r"(?<![\w`])((?:[A-Za-z]:)?[A-Za-z0-9_./\\-]+\." + _CODE_EXTS + r")(?![\w])")
_NO_ISSUE_RE = re.compile(
    r"(未发现(?:明显)?(?:问题|缺陷|风险|异常)|没有发现(?:问题|缺陷|风险)|"
    r"无(?:明显)?问题|no\s+(?:issues?|findings?|problems?)\s+(?:were\s+)?(?:found|detected))",
    re.I)
# 报告也常把问题写成行内加粗：`**问题一：...**`，没有 ### / 列表层级
_INLINE_PROBLEM_RE = re.compile(
    r"\*\*\s*((?:问题|缺陷|风险|Bug|Issue)\s*[一二三四五六七八九十\d]+\s*"
    r"(?:[（(][^）)]{0,100}[）)])?\s*(?:[：:][^*]{0,300})?)\*\*", re.I)
_ISSUE_SECTION_KEYS = ("优先级", "问题", "缺陷", "风险", "阻塞", "阻断", "修复", "次要", "需确认",
                       "issue", "bug", "risk", "finding", "high", "medium", "low", "critical",
                       "priority")
_NON_ISSUE_SECTION_KEYS = ("测试", "test", "关键文件", "anchor", "scope", "范围", "结论",
                           "conclusion", "summary", "总览", "方法", "method", "验证")
# 报告常把严重度写进条目标题：`### 1. 【高】...` / `- **...（中）**`
_SEVERITY_MARK_RE = re.compile(
    r"[【\[（(]\s*(阻塞级?|严重|重要|高(?:等级)?|中(?:等级)?|低(?:等级)?|critical|high|medium|low)"
    r"\s*(?:优先级)?\s*(?:[，,、;；][^）)】\]]*)?[】\]）)]", re.I)
# `## 缺陷一（重要）：...` 这种二级标题本身就是一条问题，不是章节名
_ISSUE_ITEM_HEAD_RE = re.compile(
    r"^(?:问题|缺陷|风险|隐患|Bug|Issue)\s*[一二三四五六七八九十\d]+"
    r"(?:\s*[（(][^）)]*[）)])?\s*[：:]?", re.I)
# 条目正文明确说「没问题/无异议」时，不值得占一条问题清单
_NO_ISSUE_ITEM_RE = re.compile(
    r"(无异议|无问题|没有问题|未发现问题|符合预期|无需修改|不需要修改|"
    r"不算\s*(?:bug|问题|缺陷)|是合理的)", re.I)


def _issue_section(title: str) -> bool:
    low = (title or "").lower()
    if any(key in low for key in _NON_ISSUE_SECTION_KEYS):
        return False
    return any(key in low for key in _ISSUE_SECTION_KEYS)


def _is_section_heading(title: str) -> bool:
    """`### 阻塞级` / `### 中等级` 这类三级标题是分节，不是问题条目。"""
    low = (title or "").lower()
    if any(key in low for key in ("优先级", "阻塞级", "高等级", "中等级", "低等级", "观察")):
        return True
    return bool(re.match(r"^(critical|high|medium|low)\b", low))


def _severity_of(section: str) -> str:
    low = (section or "").lower()
    if any(key in low for key in ("非阻塞", "不阻塞", "可改进", "观察", "low", "低优先级", "低等级",
                                  "次要")):
        return "low"
    if any(key in low for key in ("高优先级", "高等级", "重要", "阻塞", "阻断", "critical", "high")):
        return "high"
    if any(key in low for key in ("中优先级", "中等级", "medium")):
        return "medium"
    return "warning"


_INLINE_HIGH_KEYS = ("阻塞", "阻断", "严重", "致命", "泄漏", "凭据", "凭证",
                     "token", "secret", "credential")


def _inline_severity(text: str) -> str:
    """行内问题没有优先级分节：凭关键词判高，其余按中等，保守但不淹没。"""
    low = (text or "").lower()
    return "high" if any(key in low for key in _INLINE_HIGH_KEYS) else "medium"


def _item_severity(title: str, section: str, marker: str) -> str:
    """条目自身带的严重度优先；标题里明确写了 high/medium/low 也认。

    真实报告会把严重度写在标题括号里（`(medium)`、`(low/medium — ...)`），
    此时所在章节往往只是 `Code Review`，不能一律回落成 warning。
    """
    if marker:
        return marker
    if re.search(r"(高|中|低|阻塞|严重|重要|critical|high|medium|low)", title or "", re.I):
        return _severity_of(title)
    return _severity_of(section)


def _severity_marker(text: str) -> str:
    """条目自带 `【高】/【中】/【低】` 时以它为准（优先于所在章节名）。"""
    match = _SEVERITY_MARK_RE.search(text or "")
    if not match:
        return ""
    key = match.group(1).lower()
    if key in ("阻塞", "阻塞级", "严重", "重要", "高", "高等级", "critical", "high"):
        return "high"
    if key in ("中", "中等级", "medium"):
        return "medium"
    if key in ("低", "低等级", "low"):
        return "low"
    return ""


def _strip_severity_marker(text: str) -> str:
    return _SEVERITY_MARK_RE.sub("", text or "").strip()


def _surface_of(location: str) -> str:
    low = (location or "").lower()
    if any(token in low for token in (".vue", ".tsx", ".jsx", "frontend/", "/ui/",
                                      "components/", "pages/")):
        return "ui"
    if any(token in low for token in (".py", ".go", ".java", ".kt", ".rs", ".rb", ".php",
                                      "backend/", "/api/", "services/", "service/")):
        return "backend"
    return ""


def _first_code_location(text: str) -> str:
    match = _PATH_LINE_RE.search(text)
    if match:
        return f"{match.group(1)}:{match.group(2)}"
    match = _PATH_BACKTICK_ANCHOR_RE.search(text)
    if match:
        return match.group(1)
    match = _PATH_BACKTICK_RE.search(text)
    if match:
        return match.group(1)
    match = _PATH_PLAIN_RE.search(text)
    return match.group(1) if match else ""


def _first_code_fence(text: str) -> str:
    match = re.search(r"```[^\n]*\n(.*?)```", text, re.S)
    return match.group(1).strip()[:1200] if match else ""


def _paragraphs(text: str) -> list[str]:
    """按空行切段，跳过代码块：detail/impact 要的是人话，不是代码。"""
    out: list[str] = []
    for chunk in re.split(r"\n\s*\n", text or ""):
        chunk = chunk.strip()
        if chunk and not chunk.startswith("```"):
            out.append(re.sub(r"\s+", " ", chunk)[:800])
    return out


def _inline_problem_findings(text: str, *, target: str) -> list[dict]:
    """拆 `**问题一：...**` 这种行内加粗问题；有的报告通篇是散文，没有分节。"""
    matches = list(_INLINE_PROBLEM_RE.finditer(text))
    if not matches:
        return []
    out: list[dict] = []
    for idx, match in enumerate(matches):
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
        title = re.sub(r"\s+", " ", match.group(1)).strip()
        body = text[match.end():end].strip()
        full = f"{title}\n{body}"
        location = _first_code_location(full)
        paras = _paragraphs(body)
        # 行内问题没有优先级分节：凭关键词判高，其余按中等，保守但不淹没
        severity = _inline_severity(full)
        out.append({
            "severity": severity,
            "issue_type": "agent 报告（行内问题）",
            "surface_kind": _surface_of(location),
            "detail": (title + ("\n\n" + paras[0] if paras else "")).strip()[:1500],
            "expected_symptom": "按 agent 报告描述的现象观察",
            "repro_path": "见 agent 报告详情",
            "backend_entry": "",
            "impact": (paras[0] if paras else "")[:600],
            "code_location": location,
            "code_snippet": _first_code_fence(body),
            "evidence": body[:3000] or title,
            "confidence": "待证",
            "target": target or "agent-builder",
        })
    return [normalize_finding(item) for item in out]


# 报告里的业务口径字段：`**业务影响**：...` / `受影响入口: ...` 这类行
_BIZ_LABEL_RE = re.compile(
    r"^\s*(?:[-*]\s+)?(?:\*\*)?\s*(一句话|摘要|简述|通俗说明|业务影响|用户影响|业务后果|影响面|"
    r"受影响入口|受影响接口|受影响流程|影响入口|涉及入口|复现路径|复现步骤|操作步骤)\s*(?:\*\*)?\s*[：:]\s*(.*)$")


def _business_fields(body: str) -> dict[str, str]:
    """从条目正文里抽业务口径字段（Markdown 兜底时 agent 不会给 JSON）。

    只认显式标签行，抽不到就留空；不根据正文猜业务影响——猜出来的"业务后果"
    比不写更危险，界面上会显示为“未提供业务影响解读”。
    """
    key_of = {
        "一句话": "plain_summary", "摘要": "plain_summary", "简述": "plain_summary",
        "通俗说明": "plain_summary",
        "业务影响": "business_impact", "用户影响": "business_impact",
        "业务后果": "business_impact", "影响面": "business_impact",
        "受影响入口": "affected_entries", "受影响接口": "affected_entries",
        "受影响流程": "affected_entries", "影响入口": "affected_entries",
        "涉及入口": "affected_entries",
        "复现路径": "repro_path", "复现步骤": "repro_path", "操作步骤": "repro_path",
    }
    out = {"plain_summary": "", "business_impact": "", "affected_entries": "", "repro_path": ""}
    current = ""
    buf: list[str] = []

    def flush() -> None:
        nonlocal buf
        if current and buf and not out[current]:
            out[current] = " ".join(item.strip() for item in buf).strip()
        buf = []

    for raw in (body or "").splitlines():
        match = _BIZ_LABEL_RE.match(raw)
        if match:
            flush()
            current = key_of.get(match.group(1), "")
            if current and match.group(2).strip():
                buf.append(match.group(2).strip())
            continue
        if current and re.match(r"^\s*[-*]\s+\S{1,12}\s*[：:]", raw):
            # `- 详情：` / `- 位置：` 这类兄弟字段（不归业务口径）要截断，不能并进上一条
            flush()
            current = ""
            continue
        if current and raw.strip():
            # 标签下的续行算同一段；遇到新的空行/标题就停
            if raw.lstrip().startswith(("#", "|", "```")):
                flush()
                current = ""
            else:
                buf.append(raw.strip())
        elif current:
            flush()
            current = ""
    flush()
    return out


def findings_from_markdown(text: str, *, target: str = "") -> list[dict] | None:
    """把 agent 的 Markdown 审查结论拆成 findings（报告文件缺失时的确定性兜底）。

    csc 实测经常只输出 Markdown、坚决不调用写文件工具；再让它做一次 JSON 转换也会
    被它当成新任务去满仓找文件。这里不再赌模型，按标题层级与优先级分节直接拆：
    `## 高/中/低优先级` 下的 `###` 或 `- **...**` 条目就是一条 finding，
    文件:行号从正文里提取。拆不出条目时，把整份结论收敛成一条「待证」问题，
    至少不让一次成功跑完的检视白费。
    """
    text = (text or "").strip()
    if not text:
        return None
    if len(text) < 20:
        return None

    findings: list[dict] = []
    section, section_ok = "", False
    current: dict[str, Any] | None = None

    def flush() -> None:
        nonlocal current
        if not current:
            return
        title = current["title"].strip()
        body = "\n".join(current["lines"]).strip()
        full = f"{title}\n{body}"
        location = _first_code_location(full)
        # ### 标题 + 无正文 + 无位置，多半是目录性小标题；带【高】/【中】标记的
        # 已经明确是问题条目，不能因为正文短就丢掉。
        if (not location and len(body) < 60 and not current.get("marker")
                and current.get("style") == "heading"):
            current = None
            return
        paras = _paragraphs(body)
        # 「审查结论」这类非问题章节也可能用 ### 列问题：没有文件锚点又没有
        # 显式严重度的，多半是总结小标题，丢掉；有锚点/【高】的才收。
        if current.get("strict") and not location and not current.get("marker"):
            current = None
            return
        # 没有文件锚点、正文又明确说「无异议/符合预期」：这是肯定性观察，不是问题
        if not location and _NO_ISSUE_ITEM_RE.search(full):
            current = None
            return
        # `## 无问题的部分` / `## 未发现问题` 这类肯定性小节下的清单也不是问题
        if _NO_ISSUE_RE.search(section or "") and not current.get("marker"):
            current = None
            return
        biz = _business_fields(body)
        severity = current["severity"]
        if current.get("inline"):
            # 行内 `**问题一：...**` 没有章节可借：用与 _inline_problem_findings
            # 同一套关键词判据，否则整份报告会全部塌成 warning
            severity = _inline_severity(full)
        findings.append({
            "severity": severity,
            "issue_type": (section if section_ok else "") or "agent 报告",
            "surface_kind": _surface_of(location),
            "plain_summary": biz["plain_summary"],
            "business_impact": biz["business_impact"],
            "affected_entries": biz["affected_entries"],
            "detail": (title + ("\n\n" + paras[0] if paras else "")).strip()[:1500],
            "expected_symptom": "按 agent 报告描述的现象观察",
            "repro_path": biz.get("repro_path") or "见 agent 报告详情",
            "backend_entry": "",
            "impact": (paras[1] if len(paras) > 1 else (paras[0] if paras else ""))[:600],
            "code_location": location,
            "code_snippet": _first_code_fence(body),
            "evidence": body[:3000] or title,
            "confidence": "待证",
            "target": target or "agent-builder",
        })
        current = None

    for raw in text.splitlines():
        line = raw.rstrip()
        heading2 = re.match(r"^##\s+(.+?)\s*$", line)
        if heading2:
            flush()
            heading = heading2.group(1).strip()
            marker = _severity_marker(heading)
            if _ISSUE_ITEM_HEAD_RE.match(heading):
                # `## 缺陷一（重要）：...` 是条目不是章节：它的正文直接归到这条问题
                current = {"title": _strip_severity_marker(heading) or heading,
                           "lines": [], "severity": marker or _severity_of(heading),
                           "style": "heading", "strict": False, "marker": bool(marker)}
                section, section_ok = "", True
            else:
                section = heading
                section_ok = _issue_section(section)
            continue
        heading3 = re.match(r"^###\s+(\d+[.、)]\s*)?(.+?)\s*$", line)
        if heading3:
            numbered = bool(heading3.group(1))
            raw_title = heading3.group(2).strip()
            title = _strip_severity_marker(raw_title) or raw_title
            marker = _severity_marker(raw_title)
            flush()
            if _is_section_heading(raw_title) and not marker:
                section = raw_title
                section_ok = _issue_section(section)
            elif section_ok or marker or numbered or _first_code_location(raw_title):
                current = {"title": title, "lines": [],
                           "severity": _item_severity(raw_title, section, marker), "style": "heading",
                           "strict": not section_ok, "marker": bool(marker)}
            continue
        # 报告常用 `**1. 问题标题**` 作为条目（不带 ### / 列表符号）；
        # 标题与正文同行的写法（`**1. 标题。** 正文…`）也要认。
        bold_item = re.match(r"^\*\*\s*(\d+[.、)])?\s*(.+?)\s*\*\*\s*(.*)$", line)
        if bold_item:
            numbered = bool(bold_item.group(1))
            raw_title = bold_item.group(2).strip()
            marker = _severity_marker(raw_title)
            if not (section_ok or marker or numbered or _first_code_location(raw_title)):
                bold_item = None
        if bold_item:
            title = _strip_severity_marker(raw_title) or raw_title
            rest = bold_item.group(3).strip()
            if numbered or marker or _first_code_location(raw_title):
                # 编号/带【严重度】的加粗条目是下一条问题，即使上一条是 ### 标题
                if (current is not None and current.get("style") in ("heading", "bold")
                        and not numbered and not marker
                        and not _first_code_location(raw_title)):
                    current["lines"].append(line)
                    continue
                flush()
                current = {"title": title, "lines": [rest] if rest else [],
                           "severity": _item_severity(raw_title, section, marker), "style": "bold",
                           "strict": not section_ok, "marker": bool(marker),
                           "inline": bool(_INLINE_PROBLEM_RE.search(line))}
                continue
        bullet = (re.match(r"^[-*]\s+\*\*(.+?)\*\*\s*(.*)$", line)
                  or re.match(r"^\d+[.、)]\s+\*\*(.+?)\*\*\s*(.*)$", line))
        if bullet:
            raw_title = bullet.group(1).strip()
            marker = _severity_marker(raw_title)
            if not (section_ok or marker or _first_code_location(raw_title)):
                bullet = None
        if bullet:
            numbered_bullet = bool(re.match(r"^\d+[.、)]\s+\*\*", line))
            if (current is not None and current.get("style") in ("heading", "bold")
                    and not numbered_bullet and not marker
                    and not _first_code_location(raw_title)):
                # ###/加粗标题下的条目正文常带顶层列表，不能拆成新问题
                current["lines"].append(line)
                continue
            flush()
            rest = bullet.group(2).strip()
            current = {"title": _strip_severity_marker(raw_title) or raw_title,
                       "lines": [rest] if rest else [],
                       "severity": _item_severity(raw_title, section, marker), "style": "bullet",
                       "strict": not section_ok, "marker": bool(marker),
                       "inline": bool(_INLINE_PROBLEM_RE.search(line))}
            continue
        # 低优先级里常见不带加粗的行内条目：问题分节下的顶层列表项就是一条问题；
        # ### 标题下的列表仍算正文（见上面的 style 判断）。
        plain = re.match(r"^[-*]\s+(.+?)\s*$", line)
        if plain and section_ok:
            if (current is not None and current.get("style") in ("heading", "bold")
                    and not _severity_marker(plain.group(1))):
                current["lines"].append(line)
                continue
            flush()
            current = {"title": plain.group(1).strip(), "lines": [],
                       "severity": _severity_marker(plain.group(1)) or _severity_of(section),
                       "style": "bullet"}
            continue
        if current is not None:
            current["lines"].append(line)
    flush()

    if findings:
        return [normalize_finding(item) for item in findings]

    inline = _inline_problem_findings(text, target=target)
    if inline:
        return inline

    # 「未发现问题」只在拆不出任何条目时才算结论：有的报告前面列了 5 条问题，
    # 末尾单开一节「无问题的部分」，按全文关键词判空会把整份报告吞掉。
    if _NO_ISSUE_RE.search(text[:3000]):
        return []

    # 没有可识别的分节：整份结论作为一条待证问题，保留原文供详情抽屉查看
    location = _first_code_location(text)
    return [normalize_finding({
        "severity": "warning",
        "issue_type": "agent 报告（未结构化）",
        "surface_kind": _surface_of(location),
        "plain_summary": "",
        "business_impact": "",
        "affected_entries": "",
        "detail": text[:1500],
        "expected_symptom": "按 agent 报告描述的现象观察",
        "repro_path": "见 agent 报告详情",
        "backend_entry": "",
        "impact": "未修复会影响什么：请查看报告原文",
        "code_location": location,
        "code_snippet": _first_code_fence(text),
        "evidence": text[:4000],
        "confidence": "待证",
        "target": target or "agent-builder",
    })]


def preflight(db) -> dict:
    """登录态与可达性预检：建任务前的护栏与"一键探测"共用同一份判据。

    detail 一律透传 CLI 原文（Not logged in / 安全插件未安装 / 连接拒绝等），
    用户不需要翻后端日志就知道下一步做什么。运行方式固定为跟随本机：
    只要 CLI 装好就能跑，登录态由本机持有。
    """
    cfg = ensure_settings(db)
    tool = str(cfg.tool or "claude")
    executable = str(getattr(cfg, "executable", "") or "").strip()
    binary = cli_path(tool, cfg)
    result = {"tool": tool, "platform": sys.platform, "executable": executable,
              "installed": bool(binary), "path": binary,
              "configured": bool(binary), "reachable": False, "detail": ""}
    if not binary:
        if executable:
            result["detail"] = (f"未找到配置的可执行文件：{executable}"
                                "（Windows 常见 ...\\npm\\claude.cmd；Linux 常见 /usr/local/bin/claude）")
        else:
            install_hint = ("npm i -g @costrict/csc 后执行 csc auth login"
                            if tool == "csc" else "npm i -g @anthropic-ai/claude-code 后执行 claude login")
            result["detail"] = (f"未找到 {tool} 可执行文件：可在本机安装"
                                f"（{install_hint}），或点“一键探测”/手填绝对路径")
        return result

    probe = login_probe(tool, binary, cfg)
    result["reachable"] = probe["ok"]
    result["detail"] = probe["detail"]
    return result


def task_log_path(task_no: str) -> Path:
    return review_log_dir() / f"{task_no}.log"


def report_path(task_no: str) -> Path:
    return review_log_dir() / f"{task_no}.findings.json"


# 并发上限：agent 子进程会派生多个 node 进程并大量读文件，同机还跑着图谱索引，
# 不限流就会互相拖垮（参考实现同样把 claude -p 并发压到 2）。
_semaphore: threading.Semaphore | None = None
_semaphore_size = -1


def _gate() -> threading.Semaphore:
    global _semaphore, _semaphore_size
    size = max(1, int(settings.review_agent_concurrency or 1))
    if _semaphore is None or _semaphore_size != size:
        _semaphore = threading.Semaphore(size)
        _semaphore_size = size
    return _semaphore


def run_review(db, task, *, cwd: Path, prompt: str,
               on_progress: Callable[[str], None] | None = None,
               cancel_id: int | None = None) -> list[dict]:
    """兼容旧调用：只要 findings。需要覆盖清单时用 run_review_full。"""
    return run_review_full(db, task, cwd=cwd, prompt=prompt,
                           on_progress=on_progress, cancel_id=cancel_id)["findings"]


def run_review_full(db, task, *, cwd: Path, prompt: str,
                    on_progress: Callable[[str], None] | None = None,
                    cancel_id: int | None = None, append_log: bool = False) -> dict:
    """起一次 agent 检视并取回 findings + 覆盖清单。

    返回 {"findings", "payload", "text"}：payload 是报告/最终回复里的原始 JSON，
    覆盖清单从 payload.coverage 或 Markdown 表格里取（见 tools.review_units）。
    cancel_id 让子任务跟随父任务的取消位：父任务点取消时，正在跑的提交单元也要停。
    append_log=True 时追加写单元日志（同一单元分批检视的第 2..n 批用），
    第 1 批仍覆盖写，保证一次运行（含续跑）的日志从干净文件开始。
    """
    cfg = ensure_settings(db)
    tool = str(getattr(task, "agent_tool", "") or cfg.tool or "claude")
    log = rt.JsonlLog(task_log_path(str(task.task_no)), append=append_log)
    out_path = report_path(str(task.task_no))
    out_path.unlink(missing_ok=True)
    events = {"n": 0}

    def _line(raw_line: str) -> None:
        # stream-json 每行一个事件：数出工具调用次数当进度，比猜百分比诚实
        if on_progress and raw_line.startswith("{"):
            try:
                event = json.loads(raw_line)
            except Exception:
                return
            if event.get("type") == "assistant" and any(
                    block.get("type") == "tool_use" for block in (event.get("message", {}).get("content") or [])):
                events["n"] += 1
                on_progress(f"已检视 {events['n']} 处")

    def _fail(message: str, *, unavailable: bool = True,
              transient: bool = False) -> Exception:
        """返回异常前先把原因写进日志：详情抽屉只有 error_message 一行时，用户分不清死在哪一步。"""
        log.log("ERROR", message)
        if transient:
            return AgentTransientError(message)
        return AgentUnavailable(message) if unavailable else RuntimeError(message)

    # 护栏必须在 log 打开之后：未配置/没装 CLI 的任务此前日志是空的，
    # 界面点开"运行日志"只能看到一片白，等于把失败原因藏进了 DB 字段。
    if not cli_path(tool, cfg):
        raise _fail(f"检视工具 {tool} 未安装在后端主机上，无法执行 agent 检视")

    log.log("INFO", f"agent 检视启动 tool={tool} cmd={cli_path(tool, cfg)} cwd={cwd}（跟随本机登录态）")
    timeout = int(cfg.timeout_seconds or settings.review_agent_timeout_seconds)
    # 堆上限：csc/claude 都是 node 进程，默认会按物理内存自适应（16GB 机器约 4GB）。
    # 不钉的话一次异常长的会话就能把同机的索引/后端一起挤进 swap，最后整机卡死。
    agent_env = memory_guard.node_heap_env(settings.review_agent_heap_mb)
    cancel = rt.cancel_event(cancel_id or task.id)
    try:
        with _gate():
            # 起跑前看一眼可用内存：同机索引正在吃内存时先等；等不到就把本单元判失败，
            # 而不是硬上。判成瞬时故障，runner 的重试会在稍后再试一次。
            if not memory_guard.wait_for_headroom(
                    need_mb=settings.heavy_job_min_available_mb,
                    timeout_s=settings.heavy_job_wait_seconds,
                    log=log, cancel=cancel):
                raise _fail(
                    f"可用内存低于 {settings.heavy_job_min_available_mb}MB，等待 "
                    f"{settings.heavy_job_wait_seconds}s 仍未回落，跳过本次检视",
                    transient=True)
            log.log("INFO", f"内存护栏：agent 堆上限 {settings.review_agent_heap_mb or '不干预'}MB，"
                            f"当前可用 {memory_guard.available_mb() or '未知'}MB")
            result = rt.stream(build_command(tool, prompt, cfg), cwd, log=log,
                               timeout=timeout, cancel=cancel, extra_env=agent_env,
                               on_line=_line, collect=True)
            if result.aborted == "cancelled":
                raise InterruptedError("任务被取消")
            if result.aborted == "timeout":
                raise _fail(f"agent 检视超过 {cfg.timeout_seconds}s 未结束，已终止子进程", unavailable=False)
            if result.returncode != 0:
                tail = "\n".join((result.tail or "").splitlines()[-6:])
                message = (f"检视工具 {tool} 退出码 {result.returncode}"
                           + (f"；末尾输出：{tail[-400:]}" if tail else ""))
                # 判据看完整输出而不是 4KB 尾巴：结果事件是每行一大段 JSON，
                # tail 截断后可能正好丢掉 subtype/is_error 之外的报错原文。
                output = result.full_output or result.tail or ""
                if is_transient_failure(output):
                    raise _fail(message, transient=True)
                if is_precondition_failure(output):
                    raise _fail(message)
                # 既不是网关抖动也不是登录/鉴权问题：只判这个单元失败，别中止整批
                raise _fail(message, unavailable=False)
            try:
                findings = parse_findings(out_path)
                try:
                    payload = json.loads(out_path.read_text(encoding="utf-8", errors="replace"))
                except Exception:
                    payload = None
                return {"findings": findings, "payload": payload, "text": ""}
            except RuntimeError as exc:
                # 报告文件是首选；csc 经常只输出 Markdown、不调用写文件工具。
                # 先看最终结论里有没有现成 JSON，没有就按 Markdown 分节确定性拆分。
                text = assistant_text(result.full_output)
                payload = extract_payload(text)
                findings = extract_findings(text)
                if findings is None:
                    findings = findings_from_markdown(
                        text, target=str(getattr(task, "repo_name", "") or ""))
                if findings is None:
                    raise
                try:
                    out_path.write_text(
                        json.dumps({"findings": findings}, ensure_ascii=False, indent=2),
                        encoding="utf-8")
                except Exception:
                    pass
                log.log("WARN", f"{exc}；已从 agent 输出提取 {len(findings)} 条问题")
                return {"findings": findings, "payload": payload, "text": text}
    finally:
        log.close()


__all__ = [
    "SUPPORTED_TOOLS", "CLI_COMMON_PATHS", "AgentUnavailable", "AgentTransientError",
    "is_transient_failure", "is_precondition_failure", "ensure_settings", "cli_path",
    "cli_candidates", "detect_cli", "login_probe", "build_command", "build_prompt", "parse_findings",
    "normalize_finding", "assistant_text", "extract_findings", "extract_payload",
    "findings_from_markdown", "preflight", "run_review", "run_review_full",
    "review_log_dir", "task_log_path", "report_path",
]
