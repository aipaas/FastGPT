"""代码知识库（GitNexus 图谱索引）更新流水线执行器。

phase 状态机（record.phase，细到可直接展示给用户）：
cloning → cloned → fetching → fetched → submodule_check → staleness
→ embedding_check → analyze → publish → cleanup → group_sync → snapshot → done
（外部只读检出不走 clone/fetch，直接停留 fetching 后进 staleness；group_sync 仅在
本轮真的重建跨库链接时出现（分钟级，cleanup 与 snapshot 之间）；snapshot 仅在
开启服务快照时出现，它失败只记 WARN，不改本轮索引终态）
每次执行落一条 KBRunRecord + 一个 JSONL 全量日志；由后台线程（run-now/重试）或
APScheduler 执行器线程（cron）驱动，同一仓库通过文件锁互斥。
record.percent/detail 是给人看的整体进度：阶段起点查 _PHASE_SPAN，analyze 段再叠加
gitnexus 自报的真实百分比（pty 下才有，拿不到则按超时预算估算）。

安全边界：只有位于 kb_data_dir 下的专用检出才允许 fetch/reset --hard；
checkout_dir 指向外部目录（开发者本地仓）时 git_sync 降级为只读，仅索引写入
其 .gitnexus/，绝不改动工作区。
"""

from __future__ import annotations

import json
import functools
import logging
import os
import re
import shutil
import stat
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

from app.config import settings
from app.database import SessionLocal
from app import models as m
from app import kb_mcp_manager
from app import kb_serve
from app.gitnexus_home import gitnexus_home_env
from app.gitnexus_cli import npm_bin_dirs, resolve_gitnexus
from tools import kb_locks
from tools import kb_gitlab_publisher as publisher
from tools import memory_guard
from tools import sysd

logger = logging.getLogger(__name__)

# 失败分类中允许自动重试的类别；analyzer(确定性分析错误)/analyzer_timeout/disk/lock/interrupted 不自动重试。
# memory 是个例外：缓冲池耗尽是宿主机瞬时资源竞争（同机重负载抢不到页），负载回落就能跑成。
# analyzer_crash 也是例外：analyze 子进程非 0 退出、但输出里没有可复现的确定性错误特征（原生崩溃/worker 熔断等），
# 经验上重跑即可恢复（实测 agent-builder 增量索引 27min 后 exit1、重试即成功），故纳入自动重试，但按 RETRY_CAP_BY_KIND 收紧到 1 次，
# 避免把真正的确定性错误误判成崩溃后长时间空跑。
# embedding_pk 同理：gitnexus 按 `${nodeId}:${chunkIndex}` 生成 CodeEmbedding 主键，图里出现空 id /
# 重复 id 节点时同批 CREATE 撞主键（155 实测报错值 ":0" = nodeId 为空）；同一次更新重跑即可恢复
# （r11 01:55 失败 → 03:55 成功、r2 05:55 失败 → 09:16 成功、1181 17:25 失败 → 1192 17:25 成功）。
# 所以纳入重试，并且失败后立即重试（IMMEDIATE_RETRY_KINDS），上限 2 次。
RETRYABLE_ERROR_KINDS = {"network", "git", "publish", "registry", "auth", "memory",
                         "analyzer_crash", "embedding_pk"}

# 各可重试类别的最大自动重试次数上限（仍再与单仓 cfg.max_retry 取更小值）；未列出的类别用 cfg.max_retry。
RETRY_CAP_BY_KIND = {"analyzer_crash": 1, "embedding_pk": 2}

# 失败后立即排重试的类别：这些失败重跑即可自愈，没必要等 watcher 的 15 分钟扫描，
# 否则仓库会白停在上一次索引上。立即重试仍走 create_run 的互斥，并与 watcher 共用 retry_cap。
IMMEDIATE_RETRY_KINDS = {"embedding_pk"}
IMMEDIATE_RETRY_DELAY_SEC = 10

# gitnexus 嵌入主键冲突的特征串（lbug-adapter CREATE CodeEmbedding / embedding-pipeline 两处都会抛）
_EMBEDDING_PK_SIGNATURE = "duplicated primary key"


def retry_cap(cfg, kind: str) -> int:
    """有效重试上限 = min(单仓 max_retry, 该失败类别的专项上限)。

    watcher 与失败后立即重试共用这一个口径，避免两处算出的上限漂移。
    """
    try:
        configured = int(getattr(cfg, "max_retry", None) or 3)
    except (TypeError, ValueError):
        configured = 3
    return min(configured, RETRY_CAP_BY_KIND.get(kind, configured))


# 判定 analyze 失败“可复现/确定性”的错误特征：命中任一即视为 analyzer（不自动重试），
# 因为重跑同样会失败（CLI 选项不兼容、JS 运行时异常、路径/权限/git 仓库问题等）。
_DETERMINISTIC_ANALYZER_SIGNATURES = (
    "typeerror", "syntaxerror", "referenceerror", "rangeerror",
    "is not a function", "cannot find module", "unknown option",
    "unexpected argument", "no such file or directory", "permission denied",
    "repository not found",
)

_cancel_events: dict[int, threading.Event] = {}
_cancel_lock = threading.Lock()


class PipelineError(Exception):
    def __init__(self, error_kind: str, message: str):
        super().__init__(message)
        self.error_kind = error_kind


# 阶段 → (起点, 终点) 百分比：整体流水线的粗粒度进度。每个阶段都是确定性推进，
# 只有 analyze 区间能叠加 gitnexus 自报的真实百分比（见 _AnalyzeProgress）。
_PHASE_SPAN: dict[str, tuple[int, int]] = {
    "queued": (0, 0),
    "git_sync": (2, 6),
    "cloning": (2, 12),
    "cloned": (12, 12),
    "fetching": (12, 16),
    "fetched": (16, 18),
    "submodule_check": (18, 30),
    "staleness": (30, 34),
    "embedding_check": (34, 36),
    "analyze": (36, 90),
    "publish": (90, 96),
    "cleanup": (96, 97),
    "group_sync": (97, 99),
    "snapshot": (99, 99),
    "done": (100, 100),
}


# gitnexus cli-progress 的渲染帧："  ███░░ 42% | Parsing 1234/5000 files (1m20s)"
_PROGRESS_RE = re.compile(r"(\d{1,3})%\s*[|｜]\s*(.*)")
_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")


def phase_percent(phase: str) -> int:
    """阶段起点百分比：落库与界面共用的唯一口径。"""
    return _PHASE_SPAN.get(phase or "", (0, 0))[0]


def _clean_progress_detail(raw: str) -> str:
    """进度帧的明细文案清洗。

    gitnexus 的进度条走 \\r 覆盖同一行，而它同时往 stderr 吐 pino 结构化日志，两者
    会粘成一条：“Resolving types (Typescript [2/6] — linking symbols){"level":40,...”。
    界面要展示的是人话，从第一个 JSON 对象起全部丢掉。
    """
    detail = raw.strip()
    cut = detail.find('{"')
    if cut >= 0:
        detail = detail[:cut].strip()
    return detail[:200]


class _AnalyzeProgress:
    """analyze 阶段进度：优先用 gitnexus 的 "NN% | message"，拿不到则按超时预算估算。

    gitnexus 的进度条只在 stderr 是 TTY 时渲染（cli-progress 检测 isTTY），所以 
    _stream_subprocess 走 pty 才有真实百分比；pty 不可用或 gitnexus 没渲染时，本类以耗时
    估算兜底，界面进度条仍单调前进，而不是长时间定在区间起点让人以为卡死。
    落库节流 2s（前端 /kb/status 轮询间隔）、日志按 5% 台阶留痕：逐帧写库会把 sqlite 与
    JSONL 同时刷满，而进度只是给人看的附属信息。
    """

    BUCKET = 5
    MIN_INTERVAL = 2.0

    def __init__(self, record, db, log=None):
        self._record = record
        self._db = db
        self._log = log
        self.floor, self.ceil = _PHASE_SPAN["analyze"]
        self.real = 0
        self._seen = False
        self._expected = 1800.0
        self._started = time.monotonic()
        self._last_write = 0.0
        self._last_bucket = -1

    def begin(self, expected_sec: int) -> None:
        """进入 analyze：估算预算取真实超时值，兜底路径据此线性推进。"""
        self._expected = float(max(60, expected_sec))
        self._started = time.monotonic()
        self._last_write = 0.0
        self._write(self.floor, "")

    def fallback(self, reason: str) -> None:
        if self._log is not None:
            self._log.log("WARN", f"无法获取 gitnexus 真实进度（{reason}），改用耗时估算")

    def feed_line(self, line: str) -> bool:
        """解析一帧进度条输出。True = 是进度帧（调用方不必再写日志）。"""
        match = _PROGRESS_RE.search(line)
        if not match:
            return False
        self.real = min(100, max(0, int(match.group(1))))
        self._seen = True
        self._write(self._map(self.real), _clean_progress_detail(match.group(2)))
        return True

    def tick(self) -> None:
        """没有进度帧时的估算兜底（读取循环每 ~0.5s 调一次，内部节流）。"""
        if self._seen:
            return
        ratio = min(0.95, (time.monotonic() - self._started) / self._expected)
        self._write(self.floor + int((self.ceil - self.floor) * ratio),
                    "analyze 进行中（未收到 gitnexus 进度帧，按耗时估算）")

    def finish(self) -> None:
        self._write(self.ceil, "索引完成", force=True)

    def _map(self, percent: int) -> int:
        return self.floor + int((self.ceil - self.floor) * percent / 100)

    def _write(self, percent: int, detail: str, force: bool = False) -> None:
        now = time.monotonic()
        if not force and now - self._last_write < self.MIN_INTERVAL:
            return
        if percent == int(getattr(self._record, "percent", 0) or 0) \
                and detail == (getattr(self._record, "detail", "") or ""):
            return
        self._last_write = now
        self._record.percent = percent
        self._record.detail = detail
        try:
            self._db.commit()
        except Exception:
            # 进度是展示用的附属信息：写失败不能把一小时索引成果判成 failed
            pass
        bucket = percent // self.BUCKET
        if bucket != self._last_bucket:
            self._last_bucket = bucket
            if self._log is not None:
                suffix = f"｜{detail}" if detail else ""
                self._log.log("INFO", f"analyze 进度 {percent}%{suffix}")


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _kb_data_dir() -> Path:
    return Path(settings.kb_data_dir).expanduser().resolve()


def _checkout_dir(cfg: m.KBRepoConfig) -> Path:
    if (cfg.checkout_dir or "").strip():
        return Path(cfg.checkout_dir).expanduser().resolve()
    return _kb_data_dir() / "checkouts" / cfg.name


def _is_external(checkout: Path, data_dir: Path) -> bool:
    """检出目录不在 kb_data_dir 下 → 外部目录，只读同步。"""
    try:
        return not checkout.is_relative_to(data_dir)
    except ValueError:
        return True


def _rmtree_hard(checkout: Path) -> bool:
    """删整棵子树；True = 已不存在。

    三个坑均会默默留下残骸：1) git 把 pack/idx/commit-graph 写成只读文件，Windows
    上删只读文件直接 EACCES（实测一个 174MB 的 pack 就这样漏掉）；2) 深层 .git 目录超出
    MAX_PATH。先带只读位清理删一轮，不行再叠 \\\\?\\ 前缀绕过长度限制删一轮；3) 内容已清空，
    但顶级目录本身还被刚 kill 的子进程攥着句柄（实测“取消 analyze 后紧接着删任务”）——
    此时只剩一个空壳，得短延时重试 rmdir，否则注册表会留下一条“在册但空无一物”的幽灵登记。
    """

    def _force(func, path, _exc):
        try:
            os.chmod(path, stat.S_IWRITE)
            func(path)
        except OSError:
            pass

    # onexc 是 Python 3.12+ 的参数（老版本叫 onerror，回调签名一致）；
    # 传错参数名 rmtree 直接 TypeError，会被上层兜底成 purge=error。
    _rmtree_kw = {"onexc": _force} if sys.version_info >= (3, 12) else {"onerror": _force}

    def _rm(target: str) -> None:
        try:
            shutil.rmtree(target, **_rmtree_kw)
        except OSError:
            pass

    def _rmdir_when_empty() -> bool:
        """只剩空壳时重试 rmdir，直到句柄释放或窗口耗尽。

        实测：取消 analyze 后，被 kill 的 gitnexus 子进程不会马上放开它把 cwd 攥着的
        顶级检出目录——释放发生在 kill 之后的若干秒（0.6s 窗口内抢不到，稍后又可删）。
        整棵子树此刻已清空，这里只剩一个空目录 rmdir，代价极小，故放宽到有界窗口逐次重试，
        句柄一放开就立刻返回；真超过窗口仍未放开（罕见长命进程）则交由 prune_dangling 兜底，
        不留下指向空壳的幽灵登记。
        """
        for _ in range(12):
            try:
                if checkout.is_dir() and not any(checkout.iterdir()):
                    os.rmdir(str(checkout))
            except OSError:
                pass
            if not checkout.exists():
                return True
            time.sleep(0.5)
        return not checkout.exists()

    _rm(str(checkout))
    if not checkout.exists() or os.name != "nt":
        return not checkout.exists()
    _rm("\\\\?\\" + str(checkout))
    if not checkout.exists():
        return True
    return _rmdir_when_empty()


def purge_managed_checkout(cfg: m.KBRepoConfig) -> str:
    """删任务后清理平台托管的检出（含 .gitnexus 产物）；不扫则磁盘只涨不降。

    只删 data_dir/checkouts 下且非其本身的目录：外部检出（开发者自己的仓库）与
    越界配置一律保留。尽力而为：Windows 长路径/文件占用会残留，返回结果供调用方留痕。
    """
    checkout = _checkout_dir(cfg)
    if not checkout.is_dir():
        return "absent"
    managed_root = _kb_data_dir() / "checkouts"
    try:
        inside = checkout != managed_root and checkout.is_relative_to(managed_root)
    except ValueError:
        inside = False
    if not inside:
        return "external_kept"
    return "removed" if _rmtree_hard(checkout) else "partial_kept"


# ---------------------------------------------------------------- 子进程/日志

class _RunLog:
    """JSONL 逐行日志：SSE/日志接口与文件同源。"""

    def __init__(self, path: Path):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        # "w" not "a": 文件按 run id 命名，而 run id 在记录清空后会从 1 复用；
        # 追加会把上一代任务的日志混进本次运行（重试走新 run 记录，不靠追加保留历史）
        self._fh = path.open("w", encoding="utf-8")

    def log(self, level: str, message: str) -> None:
        line = {"ts": _now(), "level": level, "message": message}
        self._fh.write(json.dumps(line, ensure_ascii=False) + "\n")
        self._fh.flush()

    def close(self) -> None:
        try:
            self._fh.close()
        except Exception:
            pass


def read_log_tail(log_path: str, offset: int = 0, limit: int = 200) -> dict:
    """从 JSONL 日志按行偏移读取增量内容，供前端轮询/日志抽屉使用。"""
    path = Path(log_path)
    if not path.exists():
        return {"lines": [], "offset": offset}
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    chunk = lines[offset:offset + limit]
    parsed = []
    for raw in chunk:
        try:
            parsed.append(json.loads(raw))
        except Exception:
            parsed.append({"ts": "", "level": "INFO", "message": raw})
    return {"lines": parsed, "offset": min(offset + len(chunk), len(lines))}


def _classify_git_error(message: str) -> str:
    lowered = message.lower()
    for token in ("could not read", "timed out", "unable to access", "connection",
                  "network", "resolve host", "TLS", "remote end hung up", "401", "403"):
        if token.lower() in lowered:
            return "network"
    return "git"


def _git(args: list[str], cwd: Path | None = None, timeout: int = 300) -> str:
    cmd = ["git"] + (["-C", str(cwd)] if cwd else []) + args
    try:
        result = subprocess.run(cmd, capture_output=True, text=True,
                                encoding="utf-8", errors="replace", timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        raise PipelineError("network", f"git {' '.join(args)} 超时({timeout}s)") from exc
    except FileNotFoundError as exc:
        raise PipelineError("git", "git 命令不可用") from exc
    if result.returncode != 0:
        msg = (result.stderr or result.stdout or "").strip()[:400]
        raise PipelineError(_classify_git_error(msg), f"git {' '.join(args)} 失败: {msg}")
    return result.stdout.strip()


def _git_safe(args: list[str], cwd: Path | None = None) -> str:
    """探测类 git 命令：失败返回空串而不抛错。"""
    try:
        return _git(args, cwd)
    except PipelineError:
        return ""


def _mask_secrets(text: str) -> str:
    """日志前掩码命令行里的嵌入密钥（--embedding-auth-token 后随值 / = 内联值）。"""
    import re
    text = re.sub(r"--embedding-auth-token \S+", "--embedding-auth-token ***", text)
    return re.sub(r"--embedding-auth-token=\S+", "--embedding-auth-token=***", text)


def _worktree_state(checkout: Path) -> tuple[int, int]:
    """(索引条目数, HEAD tree 条目数)；非 git 仓/异常返回 (-1, -1)。"""
    n_index = _git_safe(["ls-files"], checkout)
    try:
        idx = len([l for l in n_index.splitlines() if l.strip()])
    except Exception:
        idx = -1
    head_tree = _git_safe(["ls-tree", "-r", "HEAD", "--name-only"], checkout)
    if head_tree == "" and idx >= 0:
        return idx, -1
    try:
        tree = len([l for l in head_tree.splitlines() if l.strip()])
    except Exception:
        tree = -1
    return idx, tree


def _ensure_worktree_intact(checkout: Path, log: _RunLog) -> bool:
    """受管检出自愈：上次 clone/reset 被杀会留下空索引（整树暂存为删除）。

    不修复则 `git submodule update` 遍历索引而非 HEAD，对 gitlink 静默零退出，
    子模块永不检出（实测打断过一次 clone 就永久丢掉 FastGPT 子库索引）。
    只用于 kb_data_dir 下的受管检出，外部目录绝不调用。返回是否执行了修复
    （修复过则既有索引可信度存疑，staleness 不得直接 noop）。
    """
    idx, tree = _worktree_state(checkout)
    if idx < 0 or tree < 0 or idx == tree:
        return False
    log.log("WARN", f"检出工作区与 HEAD 不一致（索引 {idx} / tree {tree}，上次同步疑被中断）→ reset --hard 自愈")
    _git(["reset", "--hard", "HEAD"], checkout, timeout=1800)
    return True


def _submodule_states(checkout: Path) -> dict[str, str]:
    """`git submodule status --recursive` → {路径: 状态位}。

    行形如「<flag><sha> <path> (<describe>)」：' '=已检出且与 gitlink 一致，
    '-'=已登记但未 init（工作区是空目录），'+'=已检出但不在记录的 commit，'U'=合并冲突。
    """
    listed = _git_safe(["submodule", "status", "--recursive"], checkout)
    states: dict[str, str] = {}
    for line in listed.splitlines():
        if not line.strip():
            continue
        flag = line[0] if line[0] in "-+U" else " "
        parts = line[1:].split()
        if len(parts) >= 2:
            states[parts[1]] = flag
    return states


def _verify_submodules(checkout: Path, log: _RunLog) -> bool:
    """校验 HEAD 里的 gitlink 是否真的被检出。返回 partial（True=有子模块需同步）。

    两类静默失败都会留在这里：命令零退出但零输出（空索引遍历不到 gitlink），以及
    首次 clone 后所有子模块都是 '-'（登记了但工作区空目录）——只看路径在不在输出里
    会把后者误判成“已在位”，于是刚 clone 完的仓会跳过 submodule 同步、永久只索引主仓。
    '+' 不计：内容已在盘上，反复全量重检出代价大且不改变索引可信度。
    """
    # ls-tree -r 输出 "mode type sha\tpath"，按 mode=160000 精确筛 gitlink
    listed_tree = _git_safe(["ls-tree", "-r", "HEAD"], checkout)
    expected = [l.split("\t")[-1].strip() for l in listed_tree.splitlines() if l.startswith("160000 ")]
    if not expected:
        return False
    states = _submodule_states(checkout)
    missing = [p for p in expected if states.get(p) in (None, "-", "U")]
    for p in missing:
        log.log("WARN", f"submodule 未登记/未检出（{states.get(p) or '缺行'}）：{p}")
    return bool(missing)


def _gitnexus_invoker(checkout: Path) -> tuple[list[str], bool]:
    """返回 (命令前缀, 是否显式传仓库路径)。全局 CLI 优先，回落仓内 run.cjs。

    解析走 gitnexus_cli.resolve_gitnexus：PATH 之外还会探 npm 全局前缀——后端从
    systemd/手工 nohup 拉起时 PATH 常只有系统目录，CLI 装了也 which 不到。
    """
    base, with_path = resolve_gitnexus(checkout)
    if base:
        return base, with_path
    raise PipelineError(
        "analyzer",
        f"GitNexus CLI 不可用：安装全局 gitnexus（npm i -g gitnexus）或确保检出内含 .gitnexus/run.cjs"
        f"（已查找：{settings.kb_gitnexus_cmd!r} 与 {', '.join(npm_bin_dirs())}）",
    )


# gitnexus analyze 的选项集随版本漂移：旧构建（实测 1.6.5）没有 --no-parse-cache /
# --workers / 外部 embedding 端点参数，而 Commander 在解析到第一个未知选项即中止（退出码 1）。
# 全局 CLI 无法升级（内网 registry 只到 1.6.5）时，只能按目标 CLI 实际广告的选项拼接命令行，
# 让同一份流水线代码在新旧构建上都能跑通。探测一次 `analyze --help` 并按调用前缀缓存。
@functools.lru_cache(maxsize=8)
def _analyze_capabilities(base: tuple[str, ...]) -> frozenset[str]:
    """Return the set of long options (--foo) this gitnexus build accepts for `analyze`."""
    try:
        out = subprocess.run(list(base) + ["analyze", "--help"], capture_output=True,
                             text=True, encoding="utf-8", errors="replace", timeout=30)
        text = (out.stdout or "") + (out.stderr or "")
    except (OSError, subprocess.TimeoutExpired):
        return frozenset()
    caps: set[str] = set()
    for line in text.splitlines():
        # 选项定义行是 2 空格缩进且紧跟选项；描述续行缩进更深（>=3 空格），据此排除。
        if not re.match(r"^  (?:-\w, )?--", line):
            continue
        for tok in re.findall(r"--[a-zA-Z][a-zA-Z0-9-]*", line):
            caps.add(tok)
    return frozenset(caps)


# LadybugDB 默认 max_db_size=16 GiB，agent-builder 级 monorepo（含 FastGPT submodule
# 全量索引）增量重建会触顶原生崩溃（退出码 0xC0000005）。虚拟地址上限仅 mmap 预留，
# 不占实际物理内存，调高零代价，故 analyze 子进程统一放宽到 256 GiB（足够任意规模单仓）。
_LBUG_MAX_DB_SIZE = str(256 * 1024 ** 3)

# 大文件跳过（GITNEXUS_MAX_FILE_SIZE，默认 512 KB）是 tree-sitter 的解析护栏、非内存/存储限制：
# 实测把阈值放到 32 MB 后，minified 产物（如 monaco editor.main.js）会把 worker 拖到连续解析超时、
# 重生、熔断（“Worker parse job exhausted cumulative timeout budget”），反而拖慢 analyze。故不覆盖，沿用默认。
_MAX_FILE_SIZE_KB = ""  # empty = use gitnexus default (512 KB) parser guard

# gitnexus 本句 remedy 常被日志尾巴截掉（实测只剩 “Set GITNEXU”），在本侧补全：
# 运维无需翻上游源码就知道该调哪个变量。
_MEMORY_REMEDY = (
    "gitnexus 图库缓冲池耗尽（analyze 自适应下限 256 MiB）："
    "可给 analyze 子进程设 GITNEXUS_LBUG_BUFFER_POOL_SIZE=<bytes>（如 4294967296=4 GiB）"
    "，或待同机负载回落后由自动重试恢复"
)

_ANALYZER_CRASH_REMEDY = (
    "疑似 gitnexus analyze 原生崩溃/worker 熔断（非 0 退出但无确定性错误特征），"
    "多为同机资源争抢下的瞬时问题；已纳入自动重试（最多 1 次）。"
    "若反复崩溃，降 --workers 或以 GITNEXUS_VERBOSE=1 定位"
)

# 不是崩溃、也不是资源问题：CodeEmbedding 的主键是 `${nodeId}:${chunkIndex}`，图里一旦出现空 id /
# 重复 id 节点，同一批 CREATE 就会撞主键（155 实测报错值 ":0"，即 nodeId 为空）。
# 用户可见影响仅是这一轮没发布新索引（服务照旧用上一份快照），重跑一次即恢复。
_EMBEDDING_PK_REMEDY = (
    "gitnexus 嵌入主键冲突（CodeEmbedding 主键为 nodeId:chunkIndex，图里出现空/重复 id 节点时同批撞键），"
    "不是内存/资源问题，无需人工处理：失败后会自动立即重试（最多 2 次）。"
    "若连续两次都命中，再对该仓做一次“仅重建嵌入”（analyze --drop-embeddings）"
)


def _classify_analyze_error(message: str, returncode: int) -> str:
    lowered = message.lower()
    if "maximum database size" in lowered or "max_db_size" in lowered:
        return "disk"
    # 缓冲池耗尽 / 内存分配失败是内存问题，不是磁盘：归成 disk 会把排查方向带去查磁盘余量
    # （实测 15GB 空闲时照样触发 256 MiB 池耗尽）。
    if ("buffer pool" in lowered or "out of memory" in lowered
            or "unable to allocate memory" in lowered):
        return "memory"
    # 先于确定性特征判定：这类消息常伴随 “Error: … CREATE …” 一起出现，落到 analyzer 会被
    # 判成“重跑必失败”，而实测下一轮就能恢复（见 RETRYABLE_ERROR_KINDS 注释）。
    if _EMBEDDING_PK_SIGNATURE in lowered:
        return "embedding_pk"
    # 命中可复现错误特征 → 确定性 analyzer 错误（不重试）；否则视为瞬时崩溃 → analyzer_crash（重试 1 次）
    if any(sig in lowered for sig in _DETERMINISTIC_ANALYZER_SIGNATURES):
        return "analyzer"
    return "analyzer_crash"


def _kill_proc_tree(proc: "subprocess.Popen", unit: str | None = None) -> None:
    """干掉子进程及其全部后代，并收割，确保它攥着的 cwd 目录句柄立即释放。

    根因：KB analyze 走的是 npm 的 `gitnexus.CMD` 批处理壳（见 _gitnexus_invoker），
    Popen 的直接子是 cmd.exe，壳里再拉起 node.exe 作为孙进程，且 node 继承了 cwd=检出目录。
    Windows 上 proc.kill() 只杀直接子 cmd.exe，node.exe 被孤儿化后仍在跑，把检出目录当 cwd 攥
    住——这就是“取消 analyze 后紧接着删任务会留下空壳”的真因（直到 node 自己跑完才放开）。
    故必须整树 kill（taskkill /T /F）+ wait 收割，而不是拉长同步重试窗口去赌它自然退出。

    unit 非空表示本次走的是 `systemd-run --scope` 隔离：直接子是 systemd-run，真正的
    analyze 在 scope 的 cgroup 里，必须 `systemctl stop <unit>.scope` 才能整组停掉，
    否则 kill 掉 launcher 只会把 analyze 孤儿化（它还会继续写检出目录 / 占内存）。
    """
    if unit:
        sysd.stop_unit(unit, "scope")
    if proc.poll() is not None:
        return
    if os.name == "nt":
        try:
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                           capture_output=True, timeout=10)
        except OSError:
            try:
                proc.kill()
            except OSError:
                pass
    else:
        try:
            proc.kill()
        except OSError:
            pass
    try:
        proc.wait(timeout=10)
    except Exception:
        pass


def _open_pty() -> tuple[int, int] | None:
    """开一对 pty（master, slave）；平台不支持/资源不足时返回 None。"""
    try:
        import pty
        master, slave = pty.openpty()
    except (ImportError, OSError):
        return None
    try:
        import fcntl
        import struct
        import termios
        # 固定窗口尺寸：cli-progress 按终端列数裁剪进度条，winsize=0 时可能整条丢掉
        fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 200, 0, 0))
    except Exception:
        pass
    return master, slave


def _raise_on_failure(proc: "subprocess.Popen", tail_text: str) -> None:
    """按退出码 + 输出尾段分类报错（管道/pty 两条路径共用同一留痕口径）。"""
    if proc.returncode == 0:
        return
    kind = _classify_analyze_error(tail_text, proc.returncode)
    # 留痕含退出码 + 末尾若干行输出（tail_text 已滚动保留末段），比原先只截“末行”更易定位；
    # error_message 入库仍截 1000，故取末尾 800。
    msg = (f"analyze 退出码 {proc.returncode}"
           + (f"；末尾输出:\n{tail_text[-800:]}" if tail_text else ""))
    if kind == "memory":
        # remedy 前置：error_message 入库截到 1000 字，放尾巴上就被砍了
        msg = f"{_MEMORY_REMEDY}｜{msg}"
    elif kind == "embedding_pk":
        msg = f"{_EMBEDDING_PK_REMEDY}｜{msg}"
    elif kind == "analyzer_crash":
        msg = f"{_ANALYZER_CRASH_REMEDY}｜{msg}"
    raise PipelineError(kind, msg)


def _run_with_pipe(cmd: list[str], cwd: Path, timeout: int, log: _RunLog,
                   cancel: threading.Event, on_heartbeat, env,
                   unit: str | None = None) -> None:
    """管道执行：无 pty 时的基础路径，输出整体进日志。"""
    proc = subprocess.Popen(cmd, cwd=str(cwd), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            text=True, encoding="utf-8", errors="replace", bufsize=1, env=env)
    assert proc.stdout is not None
    deadline = time.monotonic() + timeout
    last_beat = time.monotonic()
    tail_text = ""
    try:
        for raw in proc.stdout:
            line = raw.rstrip()
            if line:
                log.log("INFO", line[:500])
                tail_text = (tail_text + "\n" + line)[-2000:]
            if cancel.is_set():
                _kill_proc_tree(proc, unit)
                raise PipelineError("interrupted", "任务被取消")
            if time.monotonic() > deadline:
                _kill_proc_tree(proc, unit)
                raise PipelineError("analyzer_timeout", f"analyze 超过 {timeout}s 未结束，已终止")
            if time.monotonic() - last_beat > 30:
                on_heartbeat()
                last_beat = time.monotonic()
        proc.wait(timeout=120)
    finally:
        proc.stdout.close()
        if proc.poll() is None:
            _kill_proc_tree(proc, unit)
    _raise_on_failure(proc, tail_text)


def _run_with_pty(cmd: list[str], cwd: Path, timeout: int, log: _RunLog,
                  cancel: threading.Event, on_heartbeat,
                  progress: "_AnalyzeProgress", env,
                  unit: str | None = None) -> bool:
    """pty 执行：进度条帧喂给 progress，普通输出照常进日志。

    返回 False = 本机没有 pty（尚未启动子进程，调用方回落管道）。
    """
    handles = _open_pty()
    if handles is None:
        return False
    master, slave = handles
    try:
        proc = subprocess.Popen(cmd, cwd=str(cwd), stdin=slave, stdout=slave, stderr=slave,
                                close_fds=True, env=env)
    except OSError:
        os.close(master)
        os.close(slave)
        raise
    os.close(slave)
    import codecs
    import select
    decoder = codecs.getincrementaldecoder("utf-8")("replace")
    deadline = time.monotonic() + timeout
    last_beat = time.monotonic()
    tail_text = ""
    buf = ""
    try:
        while True:
            ready, _, _ = select.select([master], [], [], 0.5)
            if ready:
                try:
                    chunk = os.read(master, 65536)
                except OSError:  # EIO：从端已全部关闭（子进程退出）
                    chunk = b""
                if not chunk:
                    break
                buf += decoder.decode(chunk)
                # 进度条用 \r 覆盖同一行，普通输出用 \n：两种都当作行分隔
                *lines, buf = re.split(r"\r\n|\r|\n", buf)
                for raw in lines:
                    line = _ANSI_RE.sub("", raw).strip()
                    if not line:
                        continue
                    if progress.feed_line(line):  # 进度帧进 record，不刷 JSONL
                        continue
                    log.log("INFO", line[:500])
                    tail_text = (tail_text + "\n" + line)[-2000:]
            progress.tick()
            if cancel.is_set():
                _kill_proc_tree(proc, unit)
                raise PipelineError("interrupted", "任务被取消")
            if time.monotonic() > deadline:
                _kill_proc_tree(proc, unit)
                raise PipelineError("analyzer_timeout", f"analyze 超过 {timeout}s 未结束，已终止")
            if time.monotonic() - last_beat > 30:
                on_heartbeat()
                last_beat = time.monotonic()
        proc.wait(timeout=120)
    finally:
        os.close(master)
        if proc.poll() is None:
            _kill_proc_tree(proc, unit)
    _raise_on_failure(proc, tail_text)
    return True


def _stream_subprocess(cmd: list[str], cwd: Path, timeout: int, log: _RunLog,
                       cancel: threading.Event, on_heartbeat,
                       extra_env: dict[str, str] | None = None,
                       progress: "_AnalyzeProgress | None" = None) -> None:
    """流式执行长命令：逐行入日志，支持取消/超时/心跳。

    progress 非空时改走 pty：gitnexus 的 cli-progress 只在 stderr 是 TTY 时渲染百分比，
    走管道会退化成一次性输出，进度条与 "Parsing N/M" 全丢。pty 不可用时回落管道，
    由 progress 的耗时估算继续推进度。

    隔离：能用 systemd --user 时把命令包进独立 scope（自己的 MemoryMax + PartOf=本服务）。
    超限时内核只在 scope 内 OOM，不会再像 2026-11-24 那样由 systemd-oomd 把整个
    ai-builder-env.service（含全部 mock）按 slice 压力杀掉。
    """
    env = {**os.environ, **extra_env} if extra_env else None
    unit: str | None = None
    if getattr(settings, "kb_analyze_isolate", True):
        candidate = sysd.new_unit_name("kb-analyze")
        part_of = sysd.own_unit_name()
        wrapped = sysd.scope_command(
            candidate, cmd,
            memory_max_mb=int(getattr(settings, "kb_analyze_scope_memory_max_mb", 0) or 0),
            swap_max_mb=getattr(settings, "kb_analyze_scope_swap_max_mb", None),
            part_of=part_of,
        )
        if wrapped:
            cmd, unit = wrapped, candidate
            log.log("INFO",
                    f"analyze 隔离运行：{candidate}.scope（MemoryMax="
                    f"{settings.kb_analyze_scope_memory_max_mb}MB，MemorySwapMax="
                    f"{settings.kb_analyze_scope_swap_max_mb}MB，PartOf={part_of or '-'}）")
        else:
            _warn_isolation_once(log)
    if progress is not None:
        if _run_with_pty(cmd, cwd, timeout, log, cancel, on_heartbeat, progress, env, unit):
            return
        progress.fallback("本机无 pty")
    _run_with_pipe(cmd, cwd, timeout, log, cancel, on_heartbeat, env, unit)


_isolation_warned = False


def _warn_isolation_once(log: "_RunLog") -> None:
    """隔离不可用只在进程内提示一次，避免每轮索引都刷同一条 WARN。"""
    global _isolation_warned
    if _isolation_warned:
        return
    _isolation_warned = True
    log.log("WARN",
            "systemd --user 隔离不可用（非 systemd 会话 / 无 XDG_RUNTIME_DIR / "
            f"AI_BUILDER_NO_SYSD=1），analyze 仍在 API 的 cgroup 内运行")


# ---------------------------------------------------------------- 各 phase

def _phase_git_sync(cfg: m.KBRepoConfig, log: _RunLog,
                   on_phase: Callable[[str], None] | None = None) -> tuple[str, bool, Path, bool]:
    """对齐远端分支并同步 submodule。返回 (HEAD, submodule_partial, 检出路径, 自愈修复过)。

    on_phase 把内部子步骤回传给调用方落 record.phase（只报阶段，不写库，保持本函数可单测）。"""
    emit = on_phase or (lambda _p: None)
    checkout = _checkout_dir(cfg)
    data_dir = _kb_data_dir()

    if not (checkout / ".git").exists():
        if checkout.exists() and any(checkout.iterdir()):
            raise PipelineError("git", f"检出目录已存在但不是 git 仓库: {checkout}")
        if _is_external(checkout, data_dir):
            raise PipelineError("git", f"外部检出目录不存在: {checkout}（外部目录不会被自动 clone）")
        emit("cloning")
        log.log("INFO", f"首次检出：clone {cfg.repo_url} ({cfg.branch}) → {checkout}")
        checkout.parent.mkdir(parents=True, exist_ok=True)
        _git(["-c", "core.longpaths=true", "clone", "--branch", cfg.branch, cfg.repo_url, str(checkout)], timeout=3600)
        emit("cloned")

    if _is_external(checkout, data_dir):
        emit("fetching")
        head = _git(["rev-parse", "HEAD"], checkout)
        log.log("WARN", f"外部检出（只读模式）：跳过 fetch/reset，按当前 HEAD={head[:9]} 索引")
        return head, False, checkout, False

    # 受管检出：先修复上次被打断留下的空索引，否则后续 reset/submodule 都会基于坏状态静默失效
    emit("fetching")
    repaired = _ensure_worktree_intact(checkout, log)

    log.log("INFO", f"fetch origin {cfg.branch} ...")
    _git(["fetch", "origin", cfg.branch], checkout, timeout=900)
    remote_head = _git(["rev-parse", f"origin/{cfg.branch}"], checkout)
    local_head = _git_safe(["rev-parse", "HEAD"], checkout)
    head_changed = remote_head != local_head
    if head_changed:
        log.log("INFO", f"HEAD {local_head[:9] or '(无)'} → {remote_head[:9]}，reset --hard 对齐")
        _git(["checkout", "-B", cfg.branch, f"origin/{cfg.branch}"], checkout)
        _git(["reset", "--hard", f"origin/{cfg.branch}"], checkout)
    else:
        log.log("INFO", f"HEAD 已与远端一致 ({remote_head[:9]})")
    emit("fetched")

    partial = False
    if (checkout / ".gitmodules").exists():
        emit("submodule_check")
        # 快路径：主仓 HEAD 未变且子模块均已检出才可能跳过 update --force（agent-builder 含
        # FastGPT/嵌套 pro 九千文件，每次重写工作区十秒级）。首次 clone 后子模块还是空目录
        # （status 前缀 '-'），验不过仍走完整同步兼底。
        skip_sync = not head_changed and not _verify_submodules(checkout, log)
        if skip_sync:
            log.log("INFO", "HEAD 未变且子模块均已在位 → 跳过重复 submodule 同步")
        else:
            if cfg.include_pro:
                sync_args: list[list[str]] = [["submodule", "sync", "--recursive"],
                                              ["submodule", "update", "--init", "--recursive", "--force"]]
            else:
                # 不递归：只初始化一层 submodule（FastGPT），嵌套 pro 保持未初始化
                sync_args = [["submodule", "sync"], ["submodule", "update", "--init", "--force"]]
            for args in sync_args:
                try:
                    log.log("INFO", "git " + " ".join(args))
                    _git(args, checkout, timeout=1800)
                except PipelineError as exc:
                    # pin 滞后（not our ref）等场景：主仓照常索引，标记 partial 留痕
                    partial = True
                    log.log("WARN", f"submodule 同步降级（继续索引主仓）: {exc}")
            # 零退出≠成功：校验 HEAD gitlink 都在 submodule status 里（空索引/脏状态会静默空转）
            partial = _verify_submodules(checkout, log)
    return _git(["rev-parse", "HEAD"], checkout), partial, checkout, repaired


def _read_meta(checkout: Path) -> dict:
    meta_path = checkout / ".gitnexus" / "meta.json"
    if not meta_path.exists():
        return {}
    try:
        return json.loads(meta_path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _phase_staleness(cfg: m.KBRepoConfig, checkout: Path, head: str, want_mode: str,
                     log: _RunLog, repaired: bool = False) -> tuple[str, bool]:
    """判定实际执行模式。返回 (mode, noop)。"""
    meta = _read_meta(checkout)
    indexed = str(meta.get("lastCommit") or "")
    if not meta:
        log.log("INFO", "无既有索引（meta.json 缺失）→ 全量 analyze")
        return "full", False
    log.log("INFO", f"已索引提交 {indexed[:9]}，当前 HEAD {head[:9]}")
    if want_mode == "reembed":
        # 只清 CodeEmbedding 重算向量：图/FTS/parse-cache 全部复用，所以不判新鲜度、必须真跑。
        log.log("INFO", "人工指定仅重建语义嵌入 → analyze --drop-embeddings（图与 FTS 保留）")
        return "reembed", False
    if want_mode == "full":
        log.log("INFO", "人工指定全量重建 → analyze --force")
        return "full", False
    if repaired and indexed == head:
        # 检出刚被自愈：既有索引是在残缺工作区上建的（子模块等整目录缺失），
        # 不能因“提交新鲜”而 noop，降级一次增量 analyze 补齐缺失文件
        log.log("INFO", "工作区刚自愈修复，既有索引可信度存疑 → 强制增量 analyze（不 noop）")
        return "incremental", False
    if indexed == head:
        # CLI 版本漂移不改变新鲜度判定，仅提示（全量重建走人工按钮）
        identity = meta.get("runnerIdentity") or {}
        current_cli = _current_gitnexus_version(checkout)
        if identity.get("cliVersion") and current_cli and identity["cliVersion"] != current_cli:
            log.log("WARN", f"分析器版本漂移：索引 {identity['cliVersion']} vs 当前 {current_cli}；"
                            f"如遇异常建议人工全量重建")
        # 图谱新鲜但语义嵌入缺失（如历史 WAL 损坏丢嵌入）：仍需一次仅补嵌入的 analyze（不 --force，复用 parse-cache）
        if _embeddings_wanted(cfg) and _embeddings_missing(meta):
            emb = int((meta.get("stats") or {}).get("embeddings") or 0)
            nodes = int((meta.get("stats") or {}).get("nodes") or 0)
            log.log("INFO", f"图谱已新鲜但嵌入不足（{emb}/{nodes}）→ 仅补建语义嵌入（复用 parse-cache）")
            return "incremental", False
        log.log("INFO", "索引已新鲜且嵌入完整，本次无需 analyze")
        return "noop", True
    try:
        distance = int(_git(["rev-list", "--count", f"{indexed}..HEAD"], checkout))
    except PipelineError:
        distance = -1  # 历史重写/提交不可达：增量 analyze 自行处理
    log.log("INFO", f"落后 {distance if distance >= 0 else '?'} 个提交 → 增量 analyze（parse-cache 命中未变文件）")
    return "incremental", False


def _current_gitnexus_version(checkout: Path) -> str:
    try:
        base, _ = _gitnexus_invoker(checkout)
        import os
        out = subprocess.run(base + ["-V"], capture_output=True, text=True, timeout=30,
                             env={**os.environ, **gitnexus_home_env()}).stdout
        return out.strip()
    except Exception:
        return ""


def _embeddings_wanted(cfg: m.KBRepoConfig) -> bool:
    return bool(cfg.embeddings_enabled if cfg.embeddings_enabled is not None
                else settings.kb_embeddings_enabled)


def _embeddings_missing(meta: dict) -> bool:
    """图谱已新鲜但向量缺失（如历史 WAL 损坏丢嵌入）：以 meta.stats.embeddings 为唯一权威判据。

    不依赖 capabilities.vectorSearch.status（健康态为 'vector-index' 而非 'available'，易误判）；
    部分节点天然不可嵌入（embeddings<nodes 正常），仅当完全为 0 才视为需补建。
    """
    if not meta:
        return False
    stats = meta.get("stats") or {}
    return int(stats.get("embeddings") or 0) <= 0


# 探测失败（caps 为空）时的兜底能力集：按“全部支持”处理，保持旧行为。
_FULL_ANALYZE_CAPS = frozenset({
    "--embeddings", "--embedding-base-url", "--embedding-model",
    "--embedding-auth-token", "--embedding-dims", "--embedding-device",
})


def _embedding_target(cfg: m.KBRepoConfig, embed_model: "m.Model | None") -> tuple[str, str, str, bool]:
    """嵌入端点四元组 (base_url, api_key, model_name, 是否平台模型)。

    优先级：按仓选定的平台模型（api 为 OpenAI 兼容基址）> 全局 settings。
    base_url 为空 = 回落本地 ONNX。命令行拼装与连通性探活共用，避免两处优先级漂移。"""
    from_platform = embed_model is not None and bool((embed_model.api or "").strip())
    if from_platform:
        return (embed_model.api.strip(), (embed_model.key or "").strip(),
                (embed_model.model_name or "").strip(), True)
    return (settings.kb_embedding_base_url.strip(), settings.kb_embedding_api_key.strip(),
            settings.kb_embedding_model.strip(), False)


def _embedding_args(cfg: m.KBRepoConfig, embed_model: "m.Model | None" = None,
                    caps: frozenset[str] = frozenset(),
                    dims: int | None = None) -> tuple[list[str], dict[str, str]]:
    """构造 analyze 的语义嵌入参数与环境变量。

    返回 (命令行片段, 额外 env)。启用时 --embeddings <limit>（limit=0 解除 5w 上限、
    全量重建嵌入）；优先按仓选定的平台 embedding 模型（OpenAI 兼容端点），
    否则配了全局外部端点走全局服务，再否则回落本地 ONNX。

    外部端点类选项（--embedding-base-url/-model/-auth-token）是新版 gitnexus 才有的，
    旧构建（caps 不含）必须不传，否则 Commander 会因未知选项中止；只保留 --embeddings 本体。

    维度不走 --embedding-dims，改用 env（见下），故 env 非空需由调用方并入 analyze 进程环境。
    """
    if not _embeddings_wanted(cfg):
        return [], {}
    limit = settings.kb_embedding_node_limit
    args = ["--embeddings", str(limit)]
    env: dict[str, str] = {}
    base_url, api_key, model_name, from_platform = _embedding_target(cfg, embed_model)
    external_ok = "--embedding-base-url" in caps
    if base_url and external_ok:
        args += ["--embedding-base-url", base_url]
        if model_name and "--embedding-model" in caps:
            args += ["--embedding-model", model_name]
        if api_key and "--embedding-auth-token" in caps:
            args += ["--embedding-auth-token", api_key]
        # 维度以实测端点返回为准：gitnexus 默认按 384d 建库，平台模型（如 1024d）不匹配会整体
        # 失败。用 GITNEXUS_EMBEDDING_DIMS 钉住建库期望宽度，而不是 --embedding-dims ——
        # 后者会连带把 dimensions 写进请求体，非 matryoshka 端点（如 Qwen3-Embedding 的 vLLM）
        # 以 HTTP 400 拒绝。配套 GITNEXUS_EMBEDDING_REQUEST_DIMS=omit 让请求体不带该字段，
        # 端点按自身原生维度返回，正好与探活实测值一致。
        eff_dims = dims or (0 if from_platform else settings.kb_embedding_dims)
        if eff_dims and eff_dims > 0:
            env["GITNEXUS_EMBEDDING_DIMS"] = str(eff_dims)
            env["GITNEXUS_EMBEDDING_REQUEST_DIMS"] = "omit"
    elif not base_url and settings.kb_embedding_device and "--embedding-device" in caps:
        args += ["--embedding-device", settings.kb_embedding_device]
    return args, env


def _resolve_embedding_model(db, cfg: m.KBRepoConfig) -> "m.Model | None":
    """启用嵌入且配了 embedding_model_id → 取该行（仅限 model_type=embedding）；
    否则 None（回落全局 settings）。非法类型只记 WARN 不阻断。"""
    if not _embeddings_wanted(cfg):
        return None
    model_id = int(cfg.embedding_model_id or 0)
    if not model_id:
        return None
    model = db.get(m.Model, model_id)
    if not model:
        return None
    if (model.model_type or "").strip().lower() != "embedding":
        return None
    return model


def _phase_embedding_check(cfg: m.KBRepoConfig, embed_model: "m.Model | None", log: _RunLog) -> int | None:
    """analyze 前探活 embedding 端点，并探测其输出向量维度（返回维度，探不到为 None）。

    连不上直接 network 失败：否则 analyze 仍会“成功”结束，但向量数为 0，
    界面看着索引已就绪而语义检索实际空转，这种静默降级比早失败难查得多。

    额外用一条最小 /embeddings 读取返回向量长度：gitnexus 不会自行嗅探维度（默认 384d），
    平台模型（如 1024d）不匹配会整体失败，故维度必须由探活回传给 analyze 的 --embedding-dims。
    """
    base, key, name = _embedding_target(cfg, embed_model)[:3]
    if not base:
        log.log("INFO", "embedding：未配置外部端点，回落本地 ONNX，跳过连通性探活")
        return None
    root = base.rstrip("/")
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    errors: list[str] = []
    reachable = False
    try:
        req = urllib.request.Request(f"{root}/models", headers=headers, method="GET")
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = json.loads(resp.read().decode("utf-8", errors="replace") or "{}")
        count = len(body.get("data") or []) if isinstance(body, dict) else 0
        log.log("INFO", f"embedding 端点可达：GET {root}/models 返回 {count} 个模型")
        reachable = True
    except Exception as exc:
        errors.append(f"/models [{type(exc).__name__}] {exc}")
    # 最小 /embeddings：既作 /models 不可用时的可达兜底，也用来探测真实输出维度。
    dims: int | None = None
    try:
        payload = json.dumps({"model": name or "default", "input": ["ping"]}).encode("utf-8")
        req = urllib.request.Request(f"{root}/embeddings", data=payload, method="POST",
                                     headers={**headers, "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = json.loads(resp.read().decode("utf-8", errors="replace") or "{}")
        vec = ((body.get("data") or [{}])[0]).get("embedding") if isinstance(body, dict) else None
        if isinstance(vec, list) and vec:
            dims = len(vec)
            log.log("INFO", f"embedding 输出维度探测为 {dims}d（将以此建库）")
        if not reachable:
            log.log("INFO", f"embedding 端点可达：POST {root}/embeddings 探活成功")
            reachable = True
    except Exception as exc:
        errors.append(f"/embeddings [{type(exc).__name__}] {exc}")
    if not reachable:
        detail = "；".join(errors)[:400]
        raise PipelineError("network", f"embedding 端点不可达 {root}：{detail}")
    return dims


def _analyze_env(embed_env: dict[str, str] | None = None,
                 heap_mb: int | None = None) -> dict[str, str]:
    """analyze 子进程环境：库大小 / 大文件阈值 / 嵌入参数 + 内存护栏。

    GITNEXUS_MEMORY=off 与 NODE_OPTIONS 必须成对出现：gitnexus 的 ensureHeap() 发现
    NODE_OPTIONS 钉的堆小于本机自适应值（16GB 机器上是 8192MB）时会忽略它、重新 spawn
    一个 8GB 的子进程；只有显式关掉自适应，注入的 --max-old-space-size 才真正生效。

    代价要说清楚：off 同时会关掉 gitnexus 自己在 92% 堆占用时的中断保护
    （parse-impl 的 shouldAbortForHeapPressure），超限时改由 V8 自己 OOM 退出。
    换来的是"进程被钉死在 6GB 内"，而不是"按本机 RAM 自适应到 8GB 再和同机其他重活抢"。
    仓库大到 6GB 装不下时会在 analyze 阶段失败（可重试），届时再按需调大本项。
    """
    env = {"GITNEXUS_LBUG_MAX_DB_SIZE": _LBUG_MAX_DB_SIZE,
           **gitnexus_home_env(), **(embed_env or {})}
    # run.cjs 内部是 `npm exec gitnexus@latest`：目标版本不在 npx 缓存里时，npm 会问
    # "Need to install the following packages: ... Ok to proceed? (y)"。analyze 子进程的
    # stdin 是 pty，这条提示没人作答，npm 就一直等——实测 4h 未动、进程 0% CPU、日志停在
    # "http fetch 200 ... (cache revalidated)"，最后以 analyzer_timeout 收场。--yes 等价于
    # npm_config_yes=true，让它直接装（远端解析到的仍是内网 registry 上的同一个包）。
    env.setdefault("npm_config_yes", "true")
    if _MAX_FILE_SIZE_KB:  # 空=沿用 gitnexus 512 KB 解析护栏；非空才覆盖大文件跳过阈值
        env["GITNEXUS_MAX_FILE_SIZE"] = _MAX_FILE_SIZE_KB
    cap = settings.kb_analyze_heap_mb if heap_mb is None else heap_mb
    if cap and int(cap) > 0:
        env.update(memory_guard.node_heap_env(int(cap)))
        env["GITNEXUS_MEMORY"] = "off"
    return env


def _phase_analyze(cfg: m.KBRepoConfig, checkout: Path, mode: str, log: _RunLog,
                   cancel: threading.Event, on_heartbeat,
                   embed_model: "m.Model | None" = None, dims: int | None = None,
                   progress: "_AnalyzeProgress | None" = None) -> None:
    base, with_path = _gitnexus_invoker(checkout)
    caps = _analyze_capabilities(tuple(base))
    # 探测失败（caps 为空）时回退为“全部按支持处理”，保持旧行为，不因探测本身而剥光选项。
    ok = (lambda flag: True) if not caps else (lambda flag: flag in caps)
    cmd = base + (["analyze", str(checkout)] if with_path else ["analyze"])
    if ok("--index-only"):  # 不回写 AGENTS.md/skills，检出保持干净
        cmd += ["--index-only"]
    if mode == "full":
        cmd += ["--force"]
        if ok("--no-parse-cache"):
            cmd += ["--no-parse-cache"]
    embed_args, embed_env = _embedding_args(cfg, embed_model, caps or _FULL_ANALYZE_CAPS, dims)
    cmd += embed_args
    if mode == "reembed":
        # 仅重建嵌入的维护入口：清空 CodeEmbedding 重算，图/FTS/parse-cache 都不动。
        # 用于清理历史遗留的重复嵌入行（见 _EMBEDDING_PK_REMEDY），耗时约等于一次全量嵌入。
        if not embed_args:
            raise PipelineError("analyzer", "reembed 需要该仓已启用语义嵌入，请先打开嵌入开关")
        if not ok("--drop-embeddings"):
            raise PipelineError("analyzer",
                                "当前 gitnexus 版本不支持 --drop-embeddings，无法仅重建嵌入；请升级 CLI")
        cmd += ["--drop-embeddings"]
    if ok("--workers"):
        cmd += ["--workers", str(cfg.workers or 8)]
    timeout = settings.kb_analyze_timeout_full if mode in ("full", "reembed") else settings.kb_analyze_timeout_incremental
    # 首次重建全量嵌入（十万级节点）远比纯图谱慢，启用嵌入时超时按全量档走
    if embed_args and timeout < settings.kb_analyze_timeout_full:
        timeout = settings.kb_analyze_timeout_full
    log.log("INFO", f"执行: {_mask_secrets(' '.join(cmd))}（超时 {timeout}s）")
    analyze_env = _analyze_env(embed_env)
    # 闸门：同仓有文件锁互斥，但不同仓的定时任务/重试彼此不知道对方存在，
    # 6 个仓同一时刻各起一个 analyze 是真实发生过的最坏情况。
    with memory_guard.analyze_slot(settings.kb_analyze_concurrency):
        if not memory_guard.wait_for_headroom(
                need_mb=settings.heavy_job_min_available_mb,
                timeout_s=settings.heavy_job_wait_seconds,
                log=log, cancel=cancel):
            if cancel.is_set():
                raise PipelineError("interrupted", "任务被取消")
            raise PipelineError(
                "memory",
                f"可用内存低于 {settings.heavy_job_min_available_mb}MB，等待 "
                f"{settings.heavy_job_wait_seconds}s 仍未回落，本轮索引放弃")
        log.log("INFO", f"内存护栏：analyze 堆上限 {settings.kb_analyze_heap_mb or '不干预'}MB，"
                        f"当前可用 {memory_guard.available_mb() or '未知'}MB")
        if progress is not None:
            progress.begin(timeout)
        _stream_subprocess(cmd, checkout, timeout, log, cancel, on_heartbeat,
                           extra_env=analyze_env, progress=progress)
        if progress is not None:
            progress.finish()
    log.log("INFO", "analyze 完成")


def _phase_publish(cfg: m.KBRepoConfig, checkout: Path, head: str, mode: str,
                   log: _RunLog) -> tuple[str, str]:
    """打包槽位并推送 GitLab。未配置目标时 skipped（不算失败）。"""
    project_id = (cfg.gitlab_project_id or settings.kb_gitlab_project_id).strip()
    token = settings.kb_gitlab_token.strip()
    gitnexus_dir = checkout / ".gitnexus"
    if not gitnexus_dir.exists():
        raise PipelineError("publish", f"索引目录不存在: {gitnexus_dir}")
    if not (project_id and token) and not (cfg.artifact_repo_url or "").strip():
        log.log("WARN", "未配置 GitLab 产物目标（kb_gitlab_project_id/token 或 artifact_repo_url），跳过推送")
        return "skipped", ""

    meta = _read_meta(checkout)
    manifest = publisher.make_manifest(
        cfg.name, cfg.branch, str(meta.get("lastCommit") or head), head, mode, meta)
    out_dir = _kb_data_dir() / "artifacts" / cfg.name
    tar = publisher.build_artifact(gitnexus_dir, out_dir, cfg.name, manifest)
    size_mb = tar.stat().st_size / 1024 / 1024
    log.log("INFO", f"产物已打包 {tar.name}（{size_mb:.1f} MB）")

    url = ""
    try:
        if project_id and token:
            url = publisher.publish_package(tar, manifest, settings.kb_gitlab_url, project_id, token)
            deleted = publisher.prune_packages(settings.kb_gitlab_url, project_id, token, cfg.name)
            log.log("INFO", f"GitLab 包上传成功，清理旧包 {deleted} 个")
        else:
            raise publisher.PublishFailed("registry", "未配置 package registry，转 orphan 兜底")
    except publisher.PublishFailed as exc:
        if exc.error_kind == "registry" and cfg.artifact_repo_url.strip():
            log.log("WARN", f"Generic Packages 不可用，orphan 分支兜底推送: {exc}")
            url = publisher.publish_orphan(tar, manifest, cfg.artifact_repo_url.strip())
        else:
            kind = "network" if exc.error_kind in ("registry", "auth") else exc.error_kind
            raise PipelineError(kind, f"产物推送失败: {exc}") from exc

    # 本地 tar 只保留最近 3 份（GitLab 侧由 prune_packages 保留 5 份）
    tars = sorted(out_dir.glob(f"{cfg.name}--*.tar.gz"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in tars[3:]:
        old.unlink(missing_ok=True)
    log.log("INFO", f"产物推送完成: {url}")
    return "pushed", url


# ---------------------------------------------------------------- 记录与线程入口

def _update(db, record: m.KBRunRecord, **fields) -> None:
    for key, value in fields.items():
        setattr(record, key, value)
    db.commit()


def make_phase_recorder(record, db, log):
    """Return a callback that records the current phase for /kb/status and mirrors it to the log.

    Transient sub-phases (cloned / fetched / submodule_check) often finish inside a single
    poll interval, so record.phase alone cannot rebuild the sequence after the run. The log
    is the same source SSE/the log drawer read, so one line per phase makes the trail durable.
    """
    def set_phase(name: str) -> None:
        record.phase = name
        # 阶段起点百分比：界面进度条在每个阶段都有确定位置，analyze 段由 _AnalyzeProgress 接管
        record.percent = phase_percent(name)
        record.detail = ""
        if log is not None:
            log.log("INFO", f"phase={name}")
        db.commit()
    return set_phase


def _phase_snapshot(db, cfg, log, lock_path, set_phase, *, noop: bool) -> None:
    """把构建槽发布成 MCP 服务快照，并把网关指过去（best-effort，不动本轮索引终态）。

    发布失败只记 WARN：旧快照仍在位 → 网关继续服务上一版。真正的取舍是“一次拷贝失败
    不该把一小时索引成果判成 failed”，而不是默默吞错——snapshot_status=failed 会被
    /kb/repos 可见，没快照时索引窗口仍会回到“先暂停网关”的老保护。

    noop 且已有快照 → 索引未变，快照已是那份索引的副本，无需重拷；但首轮刚补完
    历史索引而尚无快照时（noop=True 但无快照）仍要发布一次。
    """
    if not settings.kb_serve_enabled:
        return
    if noop and kb_serve.has_snapshot(cfg):
        return
    set_phase("snapshot")
    beat = (lambda: kb_locks.heartbeat(lock_path)) if lock_path else None
    try:
        summary = kb_serve.publish_snapshot(cfg, log=log, on_heartbeat=beat)
    except Exception as exc:
        cfg.snapshot_status = "failed"
        db.commit()
        log.log("WARN", f"服务快照发布失败（索引结果不受影响，网关继续服务上一版）：{exc}")
        return
    cfg.snapshot_status = "ready"
    cfg.snapshot_at = _now()
    cfg.snapshot_commit = str(summary.get("commit") or "")
    cfg.snapshot_bytes = int(summary.get("bytes") or 0)
    db.commit()
    if not int(cfg.mcp_enabled or 0):
        log.log("INFO", "该仓未开启 MCP 常驻，网关待下次接入时按快照槽拉起")
        _refresh_gateway_catalog(db, log)
        return
    # 连接池会复用已打开的库句柄：不重拉，新版快照可能长期没人读（POSIX 下旧 fd 仍指旧 inode）
    try:
        kb_mcp_manager.restart_mcp(db, cfg)
        log.log("INFO", "MCP 网关已指向新快照（重拉一次，秒级不可用）")
    except Exception as exc:
        log.log("WARN", f"网关指向新快照失败：{exc}")
    # 统一网关的清单里「图谱版本 / 索引时间」必须跟着换：否则模型会按旧 commit 选图
    _refresh_gateway_catalog(db, log)


def _refresh_gateway_catalog(db, log) -> None:
    """快照发布后刷新统一网关清单（失败只告警：清单迟早会在下次读时重建）。"""
    try:
        from app import kb_gateway
        kb_gateway.refresh_catalog(db)
    except Exception as exc:
        log.log("WARN", f"刷新统一网关清单失败：{exc}")


def create_run(db, repo_id: int, trigger: str, mode: str, creator: str = "") -> int:
    """登记一次待执行 run（同仓 running 互斥由 DB 层先行拦下）。"""
    running = db.query(m.KBRunRecord).filter(
        m.KBRunRecord.repo_id == repo_id,
        m.KBRunRecord.status.in_(["pending", "running"]),
    ).first()
    if running:
        raise PipelineError("lock", f"仓库已有运行中的任务 (run #{running.id})")
    record = m.KBRunRecord(repo_id=repo_id, trigger=trigger, mode=mode,
                           status="pending", phase="queued",
                           creator=creator or "", started_at=_now(), created_at=_now())
    db.add(record)
    # 仓状态即时进 pending：last_status 是界面判“是否在跑”的唯一依据，若只在
    # 终态写，运行期间它仍是上一次的 success → 细分进度不显示、删除也不会先取消
    cfg = db.get(m.KBRepoConfig, repo_id)
    if cfg:
        cfg.last_status = "pending"
    db.commit()
    return int(record.id)


def cancel_run(run_id: int) -> bool:
    """置取消标记。False = 本进程没有该 run 的取消事件（僵尸/已终态）。"""
    with _cancel_lock:
        event = _cancel_events.get(run_id)
        if event:
            event.set()
            return True
        return False


def execute_run(run_id: int, retry_count: int = 0) -> str:
    """驱动一次完整流水线（同步执行；调用方负责线程）。返回终态。"""
    db = SessionLocal()
    log: _RunLog | None = None
    lock_path: Path | None = None
    record: m.KBRunRecord | None = None
    final = "failed"
    try:
        record = db.query(m.KBRunRecord).filter(m.KBRunRecord.id == run_id).first()
        cfg = db.get(m.KBRepoConfig, record.repo_id) if record else None
        if not record or not cfg:
            return final
        record.retry_count = retry_count
        data_dir = _kb_data_dir()
        log_path = data_dir / "logs" / f"run-{run_id}.jsonl"
        record.log_path = str(log_path)
        record.status = "running"
        cfg.last_status = "running"
        db.commit()

        log = _RunLog(log_path)
        cancel = threading.Event()
        with _cancel_lock:
            _cancel_events[run_id] = cancel
        log.log("INFO", f"=== 知识库流水线启动 repo={cfg.name} trigger={record.trigger} mode={record.mode} ===")

        try:
            lock_path = kb_locks.acquire(data_dir / "locks", cfg.name, f"run-{run_id}")
        except kb_locks.LockBusy as exc:
            raise PipelineError("lock", str(exc)) from exc

        try:
            # 统一入口：阶段名落库供 /kb/status 实时展示，并同步进日志留痕（前端据此渲染细分进度）
            set_phase = make_phase_recorder(record, db, log)

            # 1. git_sync（内部子步骤 cloning/cloned/fetching/fetched/submodule_check 回传落 phase）
            set_phase("git_sync")
            head, partial, checkout, repaired = _phase_git_sync(cfg, log, on_phase=set_phase)
            record.after_commit = head
            record.submodule_partial = 1 if partial else 0
            disk_free = shutil.disk_usage(checkout).free
            if disk_free < 2 * 1024 ** 3:
                raise PipelineError("disk", f"磁盘余量不足 2GB: {disk_free / 1024 ** 3:.1f}GB")
            # 快照峰值预留：staging + 新快照同时在盘≈2× 快照体积。不在这早失败，
            # 就会在 analyze 跑完一小时后才卡在发布快照那步，整轮索引白做。
            if settings.kb_serve_enabled:
                reserve = kb_serve.snapshot_reserve(checkout)
                if disk_free < reserve:
                    raise PipelineError(
                        "disk",
                        f"磁盘余量不足以容纳服务快照（需预留 {reserve / 1024 ** 3:.1f}GB，"
                        f"仅剩 {disk_free / 1024 ** 3:.1f}GB）")

            # 2. staleness
            set_phase("staleness")
            meta_before = _read_meta(checkout)
            record.before_commit = str(meta_before.get("lastCommit") or "")
            mode, noop = _phase_staleness(cfg, checkout, head, record.mode, log, repaired=repaired)
            record.mode = mode

            if noop:
                record.status = "partial" if partial else "success"
                record.phase = "done"
                # last_status 必须与 record.status 同步落库：索引完成后还有 group_sync /
                # snapshot 两个阶段，进程若在那之后被杀，终态块不会再执行，仓状态会永远
                # 停在 running（界面显示“同步中”）。下一个 set_phase() 会提交本条。
                cfg.last_status = record.status
                record.indexed_commit = head
                cfg.last_synced_commit = head
                cfg.last_indexed_commit = str(meta_before.get("lastCommit") or head)
            else:
                # analyze 重写构建槽的 .gitnexus（LadybugDB）。gitnexus 的只读打开链路会
                # rename/quarantine 写者的 WAL、甚至在 shadow replay 失败时以可写模式开库，
                # 而 analyze.lock 只互斥写-写 —— 所以只有“网关正在读另一份（服务快照）”才能
                # 在索引期间保持在线；没快照时仍撞同一本库，沿用 analyze 前暂停的老保护。
                mcp_wanted = bool(cfg.mcp_enabled) and kb_mcp_manager.status_mcp(cfg) == "running"
                if mcp_wanted and kb_serve.is_serving_snapshot(cfg):
                    log.log("INFO", f"网关正服务快照 commit={cfg.snapshot_commit[:9] or '未知'}，"
                                    "analyze 写构建槽不冲突，索引期间保持在线")
                    mcp_wanted = False
                elif mcp_wanted:
                    try:
                        kb_mcp_manager.stop_mcp(db, cfg)
                        log.log("INFO", "已暂停该仓 MCP 网关（尚无服务快照，analyze 需独占重建索引）")
                    except Exception as exc:
                        log.log("WARN", f"暂停 MCP 网关失败：{exc}")

                # 3. analyze（先探活 embedding：连不上就早失败，不要建成 0 向量的"成功"索引）
                embed_model = _resolve_embedding_model(db, cfg)
                emb_dims: int | None = None
                if _embeddings_wanted(cfg):
                    set_phase("embedding_check")
                    emb_dims = _phase_embedding_check(cfg, embed_model, log)
                set_phase("analyze")
                if embed_model is not None:
                    log.log("INFO", f"语义嵌入使用平台模型 {embed_model.model_name} @ {embed_model.api}")
                _phase_analyze(cfg, checkout, mode, log, cancel,
                               lambda: kb_locks.heartbeat(lock_path), embed_model, emb_dims,
                               progress=_AnalyzeProgress(record, db, log))

                meta_after = _read_meta(checkout)
                indexed = str(meta_after.get("lastCommit") or "")
                record.indexed_commit = indexed
                if indexed != head:
                    raise PipelineError("analyzer",
                                        f"analyze 完成后 indexed={indexed[:9]} 仍不等于 HEAD={head[:9]}")

                # 4. publish
                set_phase("publish")
                publish_status, artifact_url = _phase_publish(cfg, checkout, head, mode, log)
                record.publish_status = publish_status
                record.artifact_url = artifact_url

                # 5. cleanup（GitLab 端裁剪已在 publish 内完成）
                set_phase("cleanup")
                _prune_local_logs(data_dir / "logs")

                cfg.last_synced_commit = head
                cfg.last_indexed_commit = indexed
                record.status = "partial" if partial else "success"
                record.phase = "done"
                # 同 noop 分支：先落终态，避免 group_sync/snapshot 期间被重启时仓状态卡在 running
                cfg.last_status = record.status

                # 索引重建完成 → 恢复先前暂停的 MCP 网关（无快照走老路径；有快照时上面没停过，
                # 这里不会重复拉起，指向新快照的重拉统一放到下面的 snapshot 阶段）
                if mcp_wanted:
                    try:
                        kb_mcp_manager.start_mcp(db, cfg)
                        log.log("INFO", "已恢复该仓 MCP 网关")
                    except Exception as exc:
                        log.log("WARN", f"恢复 MCP 网关失败：{exc}")

            # 跨仓库索引：登记该仓索引到隔离的全局注册表；analyze 过时另重建命名组跨库链接。
            # noop 也注册：隔离 GITNEXUS_HOME 迁移后/组成员首次运行时靠这里重新落册，
            # 否则“新鲜跳过”的仓会永远不在组里；但不做全量 sync（分钟级开销，链接
            # 重建留给任意一次 analyze 或手动 POST /kb/group/sync）。
            # best-effort：异常仅 WARN，不改流水线终态，避免跨库失败拖垮单仓索引
            if settings.kb_group_auto_sync and int(cfg.cross_repo or 0) == 1 and (cfg.group_name or "").strip():
                try:
                    from app import kb_group
                    kb_group.register_repo(cfg, log)
                    if not noop:
                        # 跨库 bridge 重建是分钟级（实测大仓 7-8 分钟），且不落在任何已有阶段里：
                        # 不给它自己的 phase，界面就会把它显示成上一步“清理本地缓存”，
                        # 看起来像流水线卡死。
                        set_phase("group_sync")
                        summary = kb_group.sync_group(db, cfg.group_name.strip(), log)
                        log.log("INFO", f"跨库组「{cfg.group_name}」同步完成：{summary}")
                    else:
                        log.log("INFO", f"跨库组「{cfg.group_name}」：索引未变，仅补注册成员")
                except Exception as exc:
                    log.log("WARN", f"跨库组同步失败（不影响本仓索引）：{exc}")

            # 6. snapshot：构建槽 → 服务快照。放在跨库组同步之后 —— serve 侧注册表与 groups
            #    要从构建侧 derive，早于 group sync 就会漏掉本轮刚重建的 bridge。
            #    内部 best-effort，快照失败不改索引终态；回写 phase 为 done 以免停在 snapshot。
            try:
                _phase_snapshot(db, cfg, log, lock_path, set_phase, noop=noop)
            except Exception as exc:  # 连状态回写都失败时，也不该把一小时索引判成 failed
                log.log("WARN", f"服务快照阶段异常（索引结果不受影响）：{exc}")
            record.phase = "done"
        finally:
            if lock_path:
                kb_locks.release(lock_path)

        cfg.last_status = record.status
        cfg.last_run_time = _now()
        # 走到这里 = 流水线正常跑完（noop 也算）：进度条收尾到 100，不留 99%
        record.finished_at = _now()
        record.percent = 100
        record.detail = ""
        db.commit()
        final = record.status
        log.log(record.status.upper(), f"=== 流水线结束 status={record.status} "
                                       f"indexed={record.indexed_commit[:9] or '-'} "
                                       f"publish={record.publish_status or '-'} ===")
    except PipelineError as exc:
        final = "failed"
        if record is not None:
            record.status = "failed"
            record.error_kind = exc.error_kind
            record.error_message = str(exc)[:1000]
            # finished_at 必须与失败同批落库：重试 watcher 靠它判断“近期失败”，
            # 旧实现只在 zombie 终结时写，导致 63 次失败里 57 次永远进不了重试。
            record.finished_at = _now()
            cfg_row = db.get(m.KBRepoConfig, record.repo_id)
            if cfg_row:
                cfg_row.last_status = "failed"
                cfg_row.last_run_time = _now()
            db.commit()
        if log:
            log.log("ERROR", f"流水线失败 [{exc.error_kind}] {exc}")
        # 偶发且重跑自愈的失败（embedding_pk）不等 watcher 的 15 分钟扫描，立即补一次重试；
        # 文件锁已在上面的 finally 释放，Timer 回调里再走 create_run 的 running 互斥。
        if record is not None:
            schedule_immediate_retry(record.repo_id, record.id, retry_count, exc.error_kind)
    except Exception as exc:  # 未分类异常统一按 analyzer 留痕
        final = "failed"
        import traceback
        if record is not None:
            record.status = "failed"
            record.error_kind = "analyzer"
            record.error_message = f"{type(exc).__name__}: {exc}"[:1000]
            record.finished_at = _now()
            db.commit()
        if log:
            log.log("ERROR", f"未预期异常: {exc}\n{traceback.format_exc()[:2000]}")
        else:
            print(f"[kb_pipeline] run {run_id} 未预期异常: {exc}")
            traceback.print_exc()
    finally:
        with _cancel_lock:
            _cancel_events.pop(run_id, None)
        if log:
            if record is not None:
                record.duration_sec = _duration(record.started_at)
                db.commit()
            log.close()
        db.close()
    return final


def _duration(started_iso: str) -> int:
    try:
        return max(0, int((datetime.now() - datetime.fromisoformat(started_iso)).total_seconds()))
    except Exception:
        return 0


def _prune_local_logs(log_dir: Path, keep: int = 50) -> None:
    logs = sorted(log_dir.glob("run-*.jsonl"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in logs[keep:]:
        old.unlink(missing_ok=True)


def start_pipeline_thread(run_id: int, retry_count: int = 0) -> threading.Thread:
    """后台线程执行（run-now/重试入口）；cron 路径直接同步调用 execute_run。"""
    thread = threading.Thread(target=execute_run, args=(run_id, retry_count), daemon=True)
    thread.start()
    return thread


def create_and_start(repo_id: int, trigger: str, mode: str = "auto",
                     creator: str = "") -> int:
    """登记 + 起线程的一站式入口，返回 run_id。"""
    db = SessionLocal()
    try:
        run_id = create_run(db, repo_id, trigger, mode, creator=creator)
    finally:
        db.close()
    start_pipeline_thread(run_id)
    return run_id


def schedule_immediate_retry(repo_id: int, failed_run_id: int, retry_count: int,
                             kind: str) -> None:
    """失败后立即排一次重试（仅 IMMEDIATE_RETRY_KINDS）。

    只投递一个 daemon Timer；是否真的重试在 _start_immediate_retry 里按最新库状态复核，
    这样与用户手动重跑 / 定时任务 / watcher 撞车时都不会多跑一遍。
    """
    if kind not in IMMEDIATE_RETRY_KINDS:
        return
    timer = threading.Timer(
        IMMEDIATE_RETRY_DELAY_SEC,
        _start_immediate_retry,
        args=(int(repo_id), int(failed_run_id), int(retry_count or 0), kind),
    )
    timer.daemon = True
    timer.start()


def _start_immediate_retry(repo_id: int, failed_run_id: int, retry_count: int,
                           kind: str) -> None:
    """Timer 回调：复核后登记 retry run 并起线程。

    复核三件事：仓仍启用、未超过该类上限、这条失败之后没有更新的运行记录
    （用户手动重跑或定时任务已经覆盖过就不补）。
    """
    db = SessionLocal()
    run_id = 0
    try:
        cfg = db.get(m.KBRepoConfig, repo_id)
        if cfg is None or int(cfg.enabled or 0) != 1:
            return
        if retry_count >= retry_cap(cfg, kind):
            return
        newer = (
            db.query(m.KBRunRecord.id)
            .filter(m.KBRunRecord.repo_id == repo_id,
                    m.KBRunRecord.id > failed_run_id)
            .first()
        )
        if newer:
            return
        try:
            run_id = create_run(db, repo_id, "retry", "auto")
        except PipelineError:
            return  # 已有 running/pending（watcher 或人工抢先）
    except Exception as exc:  # 立即重试只是兜底，不能影响已收尾的失败记录
        logger.warning("[kb] 立即重试登记失败 repo_id=%s: %s", repo_id, exc)
        return
    finally:
        db.close()
    if run_id:
        logger.info("[kb] %s 失败后立即重试（第 %s 次）repo_id=%s run=%s",
                    kind, retry_count + 1, repo_id, run_id)
        start_pipeline_thread(run_id, retry_count=retry_count + 1)


def _finalize_zombie(db, record) -> None:
    """把 running/pending 记录标成 interrupted，并复位仓状态 + 释放锁。"""
    record.status = "failed"
    record.error_kind = "interrupted"
    record.error_message = record.error_message or "服务重启导致的中断（启动自检标记）"
    record.finished_at = _now()
    record.duration_sec = _duration(record.started_at)
    cfg = db.get(m.KBRepoConfig, record.repo_id)
    if cfg:
        cfg.last_status = "failed"
        cfg.last_run_time = _now()
        lock_file = _kb_data_dir() / "locks" / f"{cfg.name}.lock"
        if lock_file.exists():
            try:
                kb_locks.release(lock_file)
            except Exception:
                pass
    db.commit()


def finalize_zombie_run(db, run_id: int) -> bool:
    """取消接口对不上取消事件时的兜底：僵尸 run（服务重启/线程消失）就地终结，否则永远卡死删除。"""
    record = db.query(m.KBRunRecord).filter(m.KBRunRecord.id == run_id).first()
    if not record or record.status not in ("pending", "running"):
        return False
    _finalize_zombie(db, record)
    return True


def reconcile_interrupted_runs(db) -> int:
    """启动自愈：上次进程退出留下的 running/pending 记录标记为 interrupted 失败。"""
    stale = db.query(m.KBRunRecord).filter(m.KBRunRecord.status.in_(["pending", "running"])).all()
    for record in stale:
        _finalize_zombie(db, record)
    db.commit()

    # 仓状态兜底：进程若在“索引已成功、group_sync/snapshot 还没跑完”时被杀，run 记录已是
    # success（不是 running/pending），上面的循环碰不到它，但 cfg.last_status 还停在 running，
    # 界面就会永远显示“同步中”（2026-11-24 repo 2 实测：快照拷贝中被重启）。
    # 这里对所有没有在跑任务、却仍显示 pending/running 的仓，按最近一条终态记录回填。
    active_repo_ids = {rid for (rid,) in db.query(m.KBRunRecord.repo_id).filter(
        m.KBRunRecord.status.in_(["pending", "running"])).distinct()}
    for cfg in db.query(m.KBRepoConfig).filter(
            m.KBRepoConfig.last_status.in_(["pending", "running"])).all():
        if cfg.id in active_repo_ids:
            continue
        last = (db.query(m.KBRunRecord)
                .filter(m.KBRunRecord.repo_id == cfg.id,
                        m.KBRunRecord.status.in_(["success", "partial", "failed"]))
                .order_by(m.KBRunRecord.id.desc()).first())
        cfg.last_status = last.status if last else "failed"
        if last is not None and last.finished_at:
            cfg.last_run_time = last.finished_at
    db.commit()
    return len(stale)
