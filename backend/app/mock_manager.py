"""Mock Server 进程托管（Mock 模型模块重构核心，泛化支持 Mock 工具模块）。

第一性原则：Mock Server 是"跨重启、独立存活"的系统资源，其运行真相必须
可落盘、可反查、可与实况对账，而不能只存在后端进程的内存里。

因此本模块：
  - 不维护任何进程内运行状态表（内存状态只允许作为缓存）；
  - 以「pidfile + 实况探测(/health / TCP / 进程 cmdline)」为唯一真相源；
  - 提供孤儿收养 reconcile：无论上次后端怎么退出，启动后都能认领现存 mock；
  - start 就绪校验（/health），失败如实报错并保留日志；撞端口直接拒绝；
  - stop 通过 pidfile/扫描拿到真实 pid 发信号，不再依赖"内存里有没有它"。

kind 泛化：llm（mock_llm_server.py）、tools（mock_tool_server.py）、
files（mock_file_server.py，FastGPT API 知识库验证）、site（mock_site_server.py，
FastGPT 通用知识库「网页链接」导入验证）、ldap（mock_ldap_server.py，FastGPT SSO
「成员/组织同步」验证）、dingtalk（mock_dingtalk_server.py，钉钉通讯录同步验证）、
sync（mock_sync_server.py，企业微信 / 飞书通讯录同步验证，--provider 区分）。
七表独立，pidfile/日志用不同前缀（mock- / mktool- / mkfile- / mksite- / mkldap- /
mkding- / mksync-），argv 识别串不同，互不误收养；同 (host, port) 在不同
kind 下各自可用，真撞端口由 start 的 TCP 探测按 409 拒绝。

ldap 与其余四类的唯一结构差异：它说的不是 HTTP 而是 LDAP 协议。为了让本模块
「就绪只看 HTTP /health」与「一个实例一个端口」这两条既有规则继续成立，该服务在
**同一端口**上按首字节分派（0x30=LDAP BER，ASCII 方法名=HTTP 控制面），于是它
照样有 /health 可探、端口台账一行都不用改。TLS 打开时先握手再分派，scheme 用 https。

对外暴露薄函数（llm 语义与旧版一致）：
  start_mock / stop_mock / status_mock / start_tool / stop_tool / status_tool /
  start_file / stop_file / status_file / start_site / stop_site / status_site /
  start_ldap / stop_ldap / status_ldap /
  start_dingtalk / stop_dingtalk / status_dingtalk /
  start_sync / stop_sync / status_sync / reconcile_mock_servers
本模块不 import FastAPI 与 models，避免循环依赖；cfg 为鸭子类型（有 id/host/port/keep_running；
tools 额外有 enable_mcp/enable_http；files 额外有 auth_token/base_path/preview_url_base；
site 额外有 name——作为站点首页标题透传；ldap 额外有 base_dn/bind_dn/bind_password/
user_count/org_count/org_depth/seed/enable_tls/edge_cases；dingtalk 额外有 root_name/
user_count/dept_count/dept_depth/multi_dept_ratio/inactive_ratio/seed/edge_cases/
app_key/app_secret/require_token/page_size/max_page_size/latency_ms/error_rate；
sync 额外有 provider/corp_id/agent_id/app_id/app_secret/sync_secret/visible_ratio/
page_size/max_page_size/latency_ms/error_rate/require_token）。
"""

from __future__ import annotations

import json
import logging
import os
import shlex
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from collections import defaultdict
from pathlib import Path

logger = logging.getLogger(__name__)

# ---- 路径（以本文件位置推导，不依赖 CWD） ----
_APP_DIR = Path(__file__).resolve().parent          # backend/app
_BACKEND_DIR = _APP_DIR.parent                       # backend
_REPO_ROOT = _BACKEND_DIR.parent                     # 项目根

MOCK_SCRIPT = _BACKEND_DIR / "tools" / "mock_llm_server.py"
TOOL_SCRIPT = _BACKEND_DIR / "tools" / "mock_tool_server.py"
FILE_SCRIPT = _BACKEND_DIR / "tools" / "mock_file_server.py"
SITE_SCRIPT = _BACKEND_DIR / "tools" / "mock_site_server.py"
LDAP_SCRIPT = _BACKEND_DIR / "tools" / "mock_ldap_server.py"
DINGTALK_SCRIPT = _BACKEND_DIR / "tools" / "mock_dingtalk_server.py"
SYNC_SCRIPT = _BACKEND_DIR / "tools" / "mock_sync_server.py"
OAUTH2_SCRIPT = _BACKEND_DIR / "tools" / "mock_oauth2_server.py"

# 托管进程按 kind 区分：脚本路径 / argv 识别串 / pidfile·日志前缀
_KIND_INFO: dict[str, dict] = {
    "llm":      {"script": str(MOCK_SCRIPT), "tag": "mock_llm_server.py",  "pfx": "mock"},
    "tools":    {"script": str(TOOL_SCRIPT), "tag": "mock_tool_server.py", "pfx": "mktool"},
    "files":    {"script": str(FILE_SCRIPT), "tag": "mock_file_server.py", "pfx": "mkfile"},
    "site":     {"script": str(SITE_SCRIPT), "tag": "mock_site_server.py", "pfx": "mksite"},
    "ldap":     {"script": str(LDAP_SCRIPT), "tag": "mock_ldap_server.py", "pfx": "mkldap"},
    "dingtalk": {"script": str(DINGTALK_SCRIPT), "tag": "mock_dingtalk_server.py", "pfx": "mkding"},
    "sync":     {"script": str(SYNC_SCRIPT), "tag": "mock_sync_server.py", "pfx": "mksync"},
    "oauth2":   {"script": str(OAUTH2_SCRIPT), "tag": "mock_oauth2_server.py", "pfx": "mkoauth2"},
}

# 运行目录可用环境变量覆盖（默认 data/runtime/mock，与数据库文件同层级但独立）
_RUNTIME_DIR = Path(
    os.environ.get("MOCK_RUNTIME_DIR", str(_REPO_ROOT / "data" / "runtime" / "mock"))
)

# Mock 文件库演示文件树根目录（每个实例独占一份，启动时清空重建）
_FILES_DIR = Path(
    os.environ.get("MOCK_FILES_DIR", str(_REPO_ROOT / "data" / "runtime" / "mockfiles"))
)

# Mock 站点页面根目录（每个实例独占一份，启动时清空重建）
_SITES_DIR = Path(
    os.environ.get("MOCK_SITES_DIR", str(_REPO_ROOT / "data" / "runtime" / "mocksites"))
)

# Mock LDAP 目录数据根目录（每个实例独占一份，启动时清空重建；directory.json 落在这里）
_LDAP_DIR = Path(
    os.environ.get("MOCK_LDAP_DIR", str(_REPO_ROOT / "data" / "runtime" / "mockldap"))
)

# Mock 钉钉 组织数据根目录（每个实例独占一份，启动时清空重建；dingtalk.json 落在这里）
_DINGTALK_DIR = Path(
    os.environ.get("MOCK_DINGTALK_DIR", str(_REPO_ROOT / "data" / "runtime" / "mockdingtalk"))
)

# Mock 企微/飞书同步 组织数据根目录（每个实例独占一份，启动时清空重建；sync.json 落在这里）
_SYNC_DIR = Path(
    os.environ.get("MOCK_SYNC_DIR", str(_REPO_ROOT / "data" / "runtime" / "mocksync"))
)

# Mock OAuth2 用户数据根目录（每个实例独占一份，启动时清空重建；users.json 落在这里）
_OAUTH2_DIR = Path(
    os.environ.get("MOCK_OAUTH2_DIR", str(_REPO_ROOT / "data" / "runtime" / "mockoauth2"))
)


def files_dir(cfg) -> Path:
    """该实例的数据目录。由平台拼好（含实例 id）后经 --data-dir 传给服务端，
    服务端不感知实例 id，故各实例的 rmtree 只清自己的目录。"""
    return _FILES_DIR / str(cfg.id) / "files"


def site_dir(cfg) -> Path:
    """该实例的站点根目录（www 子目录即 Web 根）。

    末级特意叫 www 而不是直接用 <id>：服务端启动时会对 --data-dir 做 rmtree 清空重建，
    多一层固定名就把"会被清空的那棵树"限定在一个语义明确的位置上（与 files_dir 的
    末级 `files` 同构）。pidfile 与运行日志都在 runtime_dir() 下，不在这一层，
    所以清空站点不会碰到它们。
    """
    return _SITES_DIR / str(cfg.id) / "www"


def ldap_dir(cfg) -> Path:
    """该实例的目录数据目录（服务端在此写 directory.json 并整体清空重建）。

    末级叫 directory 而不是直接用 <id>，理由同 site_dir：把「会被 rmtree 的那棵树」
    限定在一个语义明确的固定名上。
    """
    return _LDAP_DIR / str(cfg.id) / "directory"


def dingtalk_dir(cfg) -> Path:
    """该实例的组织数据目录（服务端在此写 dingtalk.json 并整体清空重建）。

    末级叫 org 而不是直接用 <id>，理由同 site_dir：把「会被 rmtree 的那棵树」
    限定在一个语义明确的固定名上。
    """
    return _DINGTALK_DIR / str(cfg.id) / "org"


def sync_dir(cfg) -> Path:
    """该实例的组织数据目录（服务端在此写 sync.json 并整体清空重建）。

    末级叫 org，理由同 dingtalk_dir；企微与飞书两种 provider 共用同一套目录约定，
    各自按配置行 id 隔离。
    """
    return _SYNC_DIR / str(cfg.id) / "org"


def oauth2_dir(cfg) -> Path:
    """该实例的 OAuth2 用户数据目录（平台先写 users.json，服务端启动时读取并回写快照）。

    末级叫 data，把会被服务端重建的那棵树限定在固定位置；平台按配置行 id 隔离。
    """
    return _OAUTH2_DIR / str(cfg.id) / "data"

# uvicorn 启动后 mock server /health 就绪的最大等待
_START_DEADLINE_S = 12.0
_START_POLL_S = 0.4
_STOP_GRACE_S = 5.0

# 每配置一把锁，串行化同一配置的 start/stop，避免双进程/状态错乱
_locks: dict[int, threading.Lock] = defaultdict(threading.Lock)


class MockError(Exception):
    """业务异常：message 可直接展示给用户；status 建议 HTTP 状态码。"""

    def __init__(self, message: str, status: int = 500):
        super().__init__(message)
        self.message = message
        self.status = status


# mock_tools.extra_args 的白名单：flag -> 允许取值（None 表示任意值）。
# 这些开关都只能启动时固定（argparse 启动即生效，运行期改不了），因此平台要起
# 「sse / 无协议 / 空目录 / 五工具」这些变体实例，只能靠启动参数透传。
# 白名单是安全边界：这段文本最终拼进 subprocess.argv，不放行就会变成任意参数注入
# （比如改 --port 与配置台账串台，或塞解释器参数）。
TOOL_EXTRA_ARG_SPECS: dict[str, tuple[str, ...] | None] = {
    "--mcp-transport": ("streamable", "sse", "none"),
    "--mcp-catalog": ("default", "empty", "five"),
    "--bearer-token": None,
    "--basic-user": None,
    "--basic-pass": None,
}


def parse_tool_extra_args(raw: str) -> list[str]:
    """把 mock_tools.extra_args 文本解析为 argv 片段；非法内容抛 MockError(400)。

    书写格式是空格分隔的 `--flag value` 对（值含空格时用引号），空串返回空列表。
    """
    text = (raw or "").strip()
    if not text:
        return []
    try:
        tokens = shlex.split(text)
    except ValueError as e:
        raise MockError(f"extra_args 解析失败（引号未闭合？）：{e}", 400)
    if len(tokens) % 2:
        raise MockError("extra_args 需按 `--flag value` 成对填写、空格分隔", 400)
    argv: list[str] = []
    for flag, value in zip(tokens[0::2], tokens[1::2]):
        if flag not in TOOL_EXTRA_ARG_SPECS:
            raise MockError(
                f"extra_args 不支持参数 {flag}（可用：{' / '.join(TOOL_EXTRA_ARG_SPECS)}）", 400
            )
        allowed = TOOL_EXTRA_ARG_SPECS[flag]
        if allowed is not None and value not in allowed:
            raise MockError(f"{flag} 仅支持 {' / '.join(allowed)}", 400)
        argv += [flag, value]
    return argv


def _kind_info(kind: str) -> dict:
    try:
        return _KIND_INFO[kind]
    except KeyError:
        raise MockError(f"未知 mock kind: {kind}", 500)


# ---------- 运行时目录与 pidfile ----------

def runtime_dir() -> Path:
    return _RUNTIME_DIR


def _pfx(kind: str) -> str:
    return _kind_info(kind)["pfx"]


def _pidfile(cfg, kind: str) -> Path:
    return runtime_dir() / f"{_pfx(kind)}-{cfg.id}.json"


def _logfile(cfg, kind: str) -> Path:
    return runtime_dir() / f"{_pfx(kind)}-{cfg.id}.log"


def _ensure_runtime_dir() -> None:
    runtime_dir().mkdir(parents=True, exist_ok=True)


def _write_pidfile(cfg, pid: int, kind: str) -> None:
    _ensure_runtime_dir()
    payload = {
        "pid": pid,
        "host": cfg.host,
        "port": int(cfg.port),
        "kind": kind,
        "script": _kind_info(kind)["script"],
        "started_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    tmp = _pidfile(cfg, kind).with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, _pidfile(cfg, kind))  # 原子替换，避免读到半截


def _remove_pidfile(cfg, kind: str) -> None:
    try:
        _pidfile(cfg, kind).unlink()
    except FileNotFoundError:
        pass


def _read_pidfile(cfg, kind: str) -> int | None:
    """读 pidfile；进程已死则顺手清理并返回 None。

    除 pid 外还要比对 pidfile 里记的 (kind, host, port) 与当前配置是否一致：
    SQLite 的 Integer 主键会**复用 id**，删掉配置后残留的 `mkfile-<id>.json`
    会被新建的同 id 配置读到，于是新配置误报 running、`start` 又幂等短路，
    形成「界面显示在跑、实际没起进程、FastGPT 连不上」的静默失败。
    不一致即视为脏文件清理掉。老 pidfile 缺某字段时不判该字段。
    """
    pf = _pidfile(cfg, kind)
    if not pf.exists():
        return None
    try:
        data = json.loads(pf.read_text(encoding="utf-8"))
        pid = int(data["pid"])
    except Exception:
        _remove_pidfile(cfg, kind)
        return None
    stale = (
        data.get("kind") not in (None, kind)
        or ("host" in data and str(data["host"] or "") != str(cfg.host or ""))
        or ("port" in data and int(data["port"] or 0) != int(cfg.port))
    )
    if stale:
        _remove_pidfile(cfg, kind)
        return None
    if _pid_alive(pid):
        return pid
    _remove_pidfile(cfg, kind)
    return None


def _win_pid_alive(pid: int) -> bool:
    """Windows 上判定进程是否仍活着：OpenProcess + GetExitCodeProcess。

    只看"能不能打开"不够（进程对象在就能打开，已退出也算"能打开"），必须看退出码是否仍为
    STILL_ACTIVE(259)。不依赖 tasklist 的本地化输出，也不受父进程是否仍持句柄影响。
    """
    import ctypes
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    STILL_ACTIVE = 259
    kernel32 = ctypes.windll.kernel32
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
    if not handle:
        return False          # 打不开 = pid 不存在（含 WinError 87 那种情况）
    try:
        code = ctypes.c_ulong()
        if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
            return False
        return code.value == STILL_ACTIVE
    finally:
        kernel32.CloseHandle(handle)


def _pid_alive(pid: int) -> bool:
    if os.name == "nt":
        # Windows 上 os.kill(pid, 0) **不是**存活探针，两种情况都会骗人：
        #   · 只要进程对象还在（父进程 Popen 仍持着句柄），OpenProcess 就成功 →
        #     已经退出的子进程照样判为"活着"；
        #   · pid 压根不存在时抛的是 WinError 87（参数错误 → 映射成普通 OSError，
        #     既不是 ProcessLookupError 也不是 PermissionError），会在调用处直接炸出去。
        # 两者都真实发生过：stop 接口 500、pidfile 残留（下次启动会说端口被自己占用）、
        # /status 永远显示 running。故 Windows 走 GetExitCodeProcess（见 _win_pid_alive）。
        return _win_pid_alive(pid)
    # 僵尸进程（已退出、只剩进程表项等父进程收尸）os.kill(pid, 0) 仍返回成功，
    # 会把「已经跑挂的 mock」误判成「活着」：/status 一直显示 running，
    # keep_running 自愈也不会触发。故先看 /proc/<pid>/stat 的状态位（第 3 字段，'Z'=僵尸）。
    # comm 里可能带空格和括号，从最后一个 ')' 之后取字段。
    try:
        with open(f"/proc/{pid}/stat", "rb") as fh:
            rest = fh.read().rsplit(b")", 1)[-1].split()
        if rest and rest[0] == b"Z":
            return False
    except (OSError, IndexError):
        pass  # 读不到该进程（已退出），退回 os.kill 判定
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True   # 进程存在但无权限给它发信号（别人的进程）
    return True


# ---------- 实况探测 ----------

def _probe_addr(host: str) -> str:
    """0.0.0.0 之类绑定到回环可探，其余按 host 探。"""
    return "127.0.0.1" if host in ("0.0.0.0", "::") else host


def _tcp_open(host: str, port: int, timeout: float = 0.6) -> bool:
    addr = _probe_addr(host)
    try:
        with socket.create_connection((addr, port), timeout=timeout):
            return True
    except OSError:
        return False


def _health_ok(host: str, port: int, scheme: str = "http", timeout: float = 0.8) -> bool:
    addr = _probe_addr(host)
    url = f"{scheme}://{addr}:{port}/health"
    ctx = None
    if scheme == "https":
        # 实例启用 https 时用自签证书：探测端关闭校验，只判 /health 可达
        import ssl
        ctx = ssl._create_unverified_context()
    try:
        if ctx is not None:
            with urllib.request.urlopen(url, timeout=timeout, context=ctx) as resp:
                return resp.status == 200
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False


# ---------- 运行期配置转发 ----------

# 支持的思考段形态。与 backend/tools/mock_llm_server._REASONING_MODES 同值：那边按它
# 取值，这里按它校验表单（两处一起改）。平台先拒非法值，省得靠 argv 传到实例才回落。
REASONING_MODES = ("none", "reasoning_content", "reasoning", "think_tag")

_CONFIG_TIMEOUT_S = 3.0


def _runtime_url(cfg) -> str:
    """Mock 实例 `/mock/config` 的地址（地址推断与 `_health_ok` 同一套规则）。"""
    return f"http://{_probe_addr(cfg.host)}:{cfg.port}/mock/config"


def set_reasoning_config(cfg, reasoning_mode: str, reasoning_text: str | None) -> dict:
    """写入思考段配置。

    非法 `reasoning_mode` 由 Mock 自己拒（400 且整请求拒绝），这里原样透传状态码与原因——
    平台不复制一份取值范围判断，免得两处校验漂移出「平台放行、Mock 拒绝」的缝。
    """
    url = _runtime_url(cfg)
    payload = json.dumps(
        {"reasoning_mode": reasoning_mode, "reasoning_text": reasoning_text or None}
    )
    req = urllib.request.Request(
        url,
        data=payload.encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=_CONFIG_TIMEOUT_S) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")
        raise MockError(f"Mock 拒绝该配置：{body[:300]}", 400 if e.code == 400 else 502)
    except Exception as e:
        raise MockError(f"Mock 实例不可达（{url}）：{e}", 404)


def apply_runtime_reasoning(cfg) -> None:
    """保存配置后，把思考形态推给**正在运行**的本实例。

    实例没跑就什么都不做：下次 start 会用 argv 带上同样的值（见 `_start_locked` 的 llm
    分支），落库的那份才是唯一依据，这里只是为了省掉「改完还得停一下再起」。
    推失败只记 warning 不外抛：库里已经存好了，调用方（crud 保存）没有可回滚的动作，
    抛出去只会让一次正常的保存报错，反而更难理解。
    """
    if not _status(cfg, "llm")["running"]:
        return
    try:
        set_reasoning_config(
            cfg, str(getattr(cfg, "reasoning_mode", "none") or "none"),
            str(getattr(cfg, "reasoning_text", "") or "") or None,
        )
    except Exception as e:
        # 兜底捕 Exception 而不是 MockError：调用方（crud 保存）此时已经 commit，
        # 冒泡出去会把一次「其实存好了」的保存报成失败。
        logger.warning("思考形态热更新失败（配置已落库，重启实例后生效）：%s", e)


def _parse_mock_argv(pid: int, kind: str) -> tuple[str, int] | None:
    """读取进程 argv；若是本 kind 的 mock 脚本则返回 (host, port)，否则 None。"""
    info = _kind_info(kind)
    try:
        with open(f"/proc/{pid}/cmdline", "rb") as f:
            raw = f.read()
    except Exception:
        return None
    args = raw.split(b"\x00")
    if len(args) < 2:
        return None
    argv = [a.decode("utf-8", "replace") for a in args if a]
    # 确认是本 kind 的 mock 脚本（tools/llm 识别串不同 → 跨表同端口不会互认）
    if not any(a == info["script"] or a.endswith(info["tag"]) for a in argv):
        return None
    host = port = None
    for i, a in enumerate(argv):
        if a == "--host" and i + 1 < len(argv):
            host = argv[i + 1]
        elif a == "--port" and i + 1 < len(argv):
            try:
                port = int(argv[i + 1])
            except ValueError:
                port = None
    if host is None or port is None:
        return None
    return host, port


def _scan_mock(host: str, port: int, kind: str) -> int | None:
    """扫描 /proc 找与配置 (host, port) 精确匹配的本 kind mock 进程（收养孤儿/停止/状态）。"""
    try:
        entries = os.listdir("/proc")
    except Exception:
        return None
    for ent in entries:
        if not ent.isdigit():
            continue
        pid = int(ent)
        try:
            parsed = _parse_mock_argv(pid, kind)
        except Exception:
            continue
        if parsed is None:
            continue
        phost, pport = parsed
        # 通配符判定必须看「进程绑的地址」(phost)，不能看「查询方的 host」：
        # 写反了的话，查 host=0.0.0.0 的配置会命中同端口上任何别的实例（比如另一份
        # 配置绑的 10.109.96.128）——(host, port) 唯一索引只管元组，这两种 host 能共存，
        # 于是 A 的 status 会误报 running 并把 B 的 pid 写进 A 的 pidfile，
        # 接着点 A 的「停止」就把 B 的进程杀了。看 phost 则语义正确：进程绑通配地址
        # 才算「覆盖」查询地址。
        if int(pport) == int(port) and (phost == host or phost in ("0.0.0.0", "::")):
            return pid
    return None


# ---------- 进程控制 ----------

def _terminate_pid(pid: int) -> None:
    if not _pid_alive(pid):
        return
    try:
        os.kill(pid, 2)  # SIGINT 更接近 uvicorn 优雅退出
    except ProcessLookupError:
        return
    except PermissionError:
        raise MockError(f"无权限停止进程 {pid}", 403)
    deadline = time.time() + _STOP_GRACE_S
    while time.time() < deadline:
        if not _pid_alive(pid):
            return
        time.sleep(0.2)
    # 优雅退出超时，升级 SIGKILL
    try:
        os.kill(pid, 9)
    except ProcessLookupError:
        return
    except PermissionError:
        # 与上面同样的处理：进程可能恰在此刻退出，此时发信号会拿到无权限。
        # 先确认一下再下结论——真没了就当停成功，还活着才如实报 403。
        time.sleep(0.5)
        if not _pid_alive(pid):
            return
        raise MockError(f"无权限停止进程 {pid}", 403)
    time.sleep(0.3)


def _tail(path: Path, n: int = 12) -> str:
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        return "\n".join(lines[-n:])
    except Exception:
        return "(无日志)"


def _log_tail(cfg, kind: str) -> str:
    return _tail(_logfile(cfg, kind))


# ---------- 对外：状态 ----------

def status_mock(cfg) -> dict:
    """Mock LLM 真实状态（kind=llm）。"""
    return _status(cfg, "llm")


def status_tool(cfg) -> dict:
    """Mock 工具真实状态（kind=tools）。"""
    return _status(cfg, "tools")


def status_file(cfg) -> dict:
    """Mock 文件库 Server 真实状态（kind=files）。"""
    return _status(cfg, "files")


def status_site(cfg) -> dict:
    """Mock 站点 Server 真实状态（kind=site）。"""
    return _status(cfg, "site")


def status_ldap(cfg) -> dict:
    """Mock LDAP Server 真实状态（kind=ldap）。"""
    return _status(cfg, "ldap")


def status_dingtalk(cfg) -> dict:
    """Mock 钉钉 Server 真实状态（kind=dingtalk）。"""
    return _status(cfg, "dingtalk")


def status_sync(cfg) -> dict:
    """Mock 企微/飞书同步 Server 真实状态（kind=sync）。"""
    return _status(cfg, "sync")


def status_oauth2(cfg) -> dict:
    """Mock OAuth2 IdP 真实状态（kind=oauth2）。"""
    return _status(cfg, "oauth2")


def _status(cfg, kind: str) -> dict:
    """真实状态：pidfile 优先，其次扫描收养；两者皆无则 stopped。"""
    pid = _read_pidfile(cfg, kind)
    if pid is not None:
        return {"running": True, "pid": pid}
    # host 兜底要和 _start_locked(:351)/_stop_locked(:455)/reconcile(:501) 一致：
    # 这三处都写 `cfg.host or "0.0.0.0"`，只有这里漏了，导致 host 为空串的配置
    # （API 直调可写出）「起得来、停得掉，但状态永远扫不出来」。
    orphan = _scan_mock(cfg.host or "0.0.0.0", int(cfg.port), kind)
    if orphan is not None:
        _write_pidfile(cfg, orphan, kind)  # 补一份身份，便于后续 stop
        return {"running": True, "pid": orphan}
    return {"running": False}


# ---------- 对外：启动 ----------

def start_mock(cfg) -> dict:
    """启动 Mock LLM Server（kind=llm，语义与旧版完全一致）。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _start_locked(cfg, "llm")


def start_tool(cfg) -> dict:
    """启动 Mock 工具 Server（kind=tools）；enable_mcp/enable_http 透传为 argv。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _start_locked(cfg, "tools")


def start_file(cfg) -> dict:
    """启动 Mock 文件库 Server（kind=files）；auth_token/base_path/preview_url_base/data-dir 透传为 argv。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _start_locked(cfg, "files")


def start_site(cfg) -> dict:
    """启动 Mock 站点 Server（kind=site）；site-name/data-dir 透传为 argv。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _start_locked(cfg, "site")


def start_ldap(cfg) -> dict:
    """启动 Mock LDAP Server（kind=ldap）；base-dn/生成参数/绑定账号/data-dir/TLS 透传为 argv。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _start_locked(cfg, "ldap")


def start_dingtalk(cfg) -> dict:
    """启动 Mock 钉钉 Server（kind=dingtalk）；组织生成参数/凭证/分页/故障注入透传为 argv。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _start_locked(cfg, "dingtalk")


def start_sync(cfg) -> dict:
    """启动 Mock 企微/飞书同步 Server（kind=sync）；provider 与生成参数/凭证透传为 argv。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _start_locked(cfg, "sync")


def start_oauth2(cfg) -> dict:
    """启动 Mock OAuth2 IdP（kind=oauth2）；协议参数与 users.json 透传给服务端。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _start_locked(cfg, "oauth2")


def _start_locked(cfg, kind: str) -> dict:
    host = cfg.host or "0.0.0.0"
    port = int(cfg.port)
    info = _kind_info(kind)
    script = Path(info["script"])
    if not script.exists():
        raise MockError(f"Mock 脚本缺失: {script}", 500)

    # 已在运行（含可收养孤儿）→ 幂等返回
    pid = _read_pidfile(cfg, kind)
    if pid is not None:
        return {"status": "running", "pid": pid, "host": host, "port": port}
    orphan = _scan_mock(host, port, kind)
    if orphan is not None:
        _write_pidfile(cfg, orphan, kind)
        return {"status": "started", "pid": orphan, "host": host, "port": port}

    # 端口被"非本项目"进程占用 → 直接拒绝，不做无谓 spawn
    if _tcp_open(host, port):
        raise MockError(f"端口 {host}:{port} 已被其他进程占用，无法启动", 409)

    # tools 形态开关透传；两开关全关在 crud 层已拦截，这里再兜底。
    # tools 额外透传 mcp_auth(MCP 端点鉴权 none/bearer/basic) 与 enable_https(自签 TLS)。
    # llm 透传思考形态：实例起来就带着库里的形态，`ps` 里也看得见当前跑的是哪种。
    extra_argv: list[str] = []
    scheme = "http"
    if kind == "tools":
        mcp_en = bool(getattr(cfg, "enable_mcp", True))
        http_en = bool(getattr(cfg, "enable_http", True))
        if not mcp_en and not http_en:
            raise MockError("enable_mcp 与 enable_http 至少开启一个才能启动", 400)
        https_en = bool(getattr(cfg, "enable_https", False))
        mcp_auth = str(getattr(cfg, "mcp_auth", "none") or "none")
        scheme = "https" if https_en else "http"
        extra_argv = ["--enable-mcp", str(int(mcp_en)), "--enable-http", str(int(http_en)),
                      "--mcp-auth", mcp_auth, "--enable-https", str(int(https_en))]
        # 白名单内的额外启动参数（传输协议 / 工具目录 / MCP 凭据覆盖）：库里有值就拼进 argv，
        # `ps` 里能直接看出这个实例跑的是哪种变体，重启也还原同一变体。
        extra_argv += parse_tool_extra_args(str(getattr(cfg, "extra_args", "") or ""))
    elif kind == "files":
        extra_argv = [
            "--auth-token", str(getattr(cfg, "auth_token", "test123") or ""),
            "--base-path", str(getattr(cfg, "base_path", "") or ""),
            "--preview-url-base", str(getattr(cfg, "preview_url_base", "") or ""),
            "--data-dir", str(files_dir(cfg)),
        ]
    elif kind == "site":
        # site-name 直接取配置名：它同时是站点首页标题，用户在浏览器里打开时
        # 一眼就能确认"我打的这个端口属于哪条配置"。空名回落默认值，避免出现空标题。
        extra_argv = [
            "--site-name", str(getattr(cfg, "name", "") or "") or "Mock 站点",
            "--data-dir", str(site_dir(cfg)),
        ]
    elif kind == "ldap":
        # 生成参数一并进 argv：`ps` 里就能看出这个实例生成的是哪一套数据
        # （同 seed 同数据，出问题时照 argv 原样重跑即可复现）。
        tls_en = bool(getattr(cfg, "enable_tls", False))
        scheme = "https" if tls_en else "http"
        extra_argv = [
            "--base-dn", str(getattr(cfg, "base_dn", "") or "dc=example,dc=com"),
            "--bind-dn", str(getattr(cfg, "bind_dn", "") or ""),
            "--bind-password", str(getattr(cfg, "bind_password", "") or ""),
            "--user-count", str(int(getattr(cfg, "user_count", 0) or 0)),
            "--org-count", str(int(getattr(cfg, "org_count", 0) or 0)),
            "--org-depth", str(int(getattr(cfg, "org_depth", 3) or 3)),
            "--seed", str(int(getattr(cfg, "seed", 20260930) or 0)),
            "--multi-dept-ratio", str(float(getattr(cfg, "multi_dept_ratio", 0.1) or 0)),
            "--inactive-ratio", str(float(getattr(cfg, "inactive_ratio", 0.05) or 0)),
            "--latency-ms", str(int(getattr(cfg, "latency_ms", 0) or 0)),
            "--error-rate", str(float(getattr(cfg, "error_rate", 0) or 0)),
            "--instance-name", str(getattr(cfg, "name", "") or "") or "Mock LDAP",
            "--enable-tls", str(int(tls_en)),
            "--data-dir", str(ldap_dir(cfg)),
        ]
        if not bool(getattr(cfg, "edge_cases", True)):
            extra_argv.append("--no-edge-cases")
    elif kind == "dingtalk":
        # 与 ldap 同理：生成参数进 argv，`ps` 里就能看出这个实例生成的是哪一套组织
        # （同 seed 同数据，出问题时照 argv 原样重跑即可复现）。
        extra_argv = [
            "--root-name", str(getattr(cfg, "root_name", "") or "") or "Mock 科技有限公司",
            "--user-count", str(int(getattr(cfg, "user_count", 0) or 0)),
            "--dept-count", str(int(getattr(cfg, "dept_count", 0) or 0)),
            "--dept-depth", str(int(getattr(cfg, "dept_depth", 3) or 3)),
            "--multi-dept-ratio", str(float(getattr(cfg, "multi_dept_ratio", 0) or 0)),
            "--inactive-ratio", str(float(getattr(cfg, "inactive_ratio", 0) or 0)),
            "--seed", str(int(getattr(cfg, "seed", 20261010) or 0)),
            "--app-key", str(getattr(cfg, "app_key", "") or "dingmockappkey"),
            "--app-secret", str(getattr(cfg, "app_secret", "") or "dingmockappsecret"),
            "--page-size", str(int(getattr(cfg, "page_size", 20) or 20)),
            "--max-page-size", str(int(getattr(cfg, "max_page_size", 100) or 100)),
            "--latency-ms", str(int(getattr(cfg, "latency_ms", 0) or 0)),
            "--error-rate", str(float(getattr(cfg, "error_rate", 0) or 0)),
            "--require-token", str(int(bool(getattr(cfg, "require_token", False)))),
            "--instance-name", str(getattr(cfg, "name", "") or "") or "Mock 钉钉",
            "--data-dir", str(dingtalk_dir(cfg)),
        ]
        if not bool(getattr(cfg, "edge_cases", True)):
            extra_argv.append("--no-edge-cases")
    elif kind == "sync":
        # 企微/飞书共用同一个脚本，provider 决定协议与凭证组；生成参数同样进 argv，
        # `ps` 里就能看出这个实例扮演的是哪家厂商、生成的是哪一套组织。
        provider = str(getattr(cfg, "provider", "wecom") or "wecom")
        extra_argv = [
            "--provider", provider,
            "--root-name", str(getattr(cfg, "root_name", "") or "") or "Mock 科技有限公司",
            "--user-count", str(int(getattr(cfg, "user_count", 0) or 0)),
            "--dept-count", str(int(getattr(cfg, "dept_count", 0) or 0)),
            "--dept-depth", str(int(getattr(cfg, "dept_depth", 3) or 3)),
            "--multi-dept-ratio", str(float(getattr(cfg, "multi_dept_ratio", 0) or 0)),
            "--inactive-ratio", str(float(getattr(cfg, "inactive_ratio", 0) or 0)),
            "--seed", str(int(getattr(cfg, "seed", 20261010) or 0)),
            "--app-secret", str(getattr(cfg, "app_secret", "") or "mock-app-secret"),
            "--require-token", str(int(bool(getattr(cfg, "require_token", True)))),
            "--page-size", str(int(getattr(cfg, "page_size", 20) or 20)),
            "--max-page-size", str(int(getattr(cfg, "max_page_size", 100) or 100)),
            "--latency-ms", str(int(getattr(cfg, "latency_ms", 0) or 0)),
            "--error-rate", str(float(getattr(cfg, "error_rate", 0) or 0)),
            "--instance-name", str(getattr(cfg, "name", "") or "")
            or ("Mock 企业微信同步" if provider == "wecom" else "Mock 飞书同步"),
            "--data-dir", str(sync_dir(cfg)),
        ]
        if provider == "wecom":
            extra_argv += [
                "--corp-id", str(getattr(cfg, "corp_id", "") or "mockcorp"),
                "--agent-id", str(getattr(cfg, "agent_id", "") or "1000002"),
                "--sync-secret", str(getattr(cfg, "sync_secret", "") or "mock-sync-secret"),
                "--visible-ratio", str(float(getattr(cfg, "visible_ratio", 1) or 0)),
            ]
        else:
            extra_argv += [
                "--app-id", str(getattr(cfg, "app_id", "") or "mockfeishuappid"),
            ]
        if not bool(getattr(cfg, "edge_cases", True)):
            extra_argv.append("--no-edge-cases")
    elif kind == "oauth2":
        # 用户列表走 data-dir/users.json：不在 argv 里塞整段 JSON（ps 可读性差、长度受限），
        # 与 files/site/ldap 的 data-dir 约定一致。平台先落一份，服务端启动时读取并回写快照。
        data_dir = oauth2_dir(cfg)
        data_dir.mkdir(parents=True, exist_ok=True)
        raw_users = str(getattr(cfg, "users_json", "") or "").strip()
        try:
            users = json.loads(raw_users) if raw_users else []
        except Exception as e:
            raise MockError(f"users_json 解析失败: {e}", 400)
        if not isinstance(users, list) or not users:
            raise MockError("users_json 必须是非空数组", 400)
        (data_dir / "users.json").write_text(
            json.dumps(users, ensure_ascii=False, indent=2), encoding="utf-8")
        extra_argv = [
            "--client-id", str(getattr(cfg, "client_id", "") or "fastgpt-qa"),
            "--client-secret", str(getattr(cfg, "client_secret", "") or "qa-secret"),
            "--scope", str(getattr(cfg, "scope", "") or ""),
            "--default-user", str(getattr(cfg, "default_user", "") or ""),
            "--token-ttl", str(int(getattr(cfg, "token_ttl", 3600) or 3600)),
            "--code-ttl", str(int(getattr(cfg, "code_ttl", 300) or 300)),
            "--require-secret", str(int(bool(getattr(cfg, "require_secret", True)))),
            "--instance-name", str(getattr(cfg, "name", "") or "") or "Mock OAuth2",
            "--data-dir", str(data_dir),
        ]
    elif kind == "llm":
        extra_argv = [
            "--reasoning-mode", str(getattr(cfg, "reasoning_mode", "none") or "none"),
            "--reasoning-text", str(getattr(cfg, "reasoning_text", "") or ""),
        ]

    _ensure_runtime_dir()
    argv = [sys.executable, info["script"], "--host", host, "--port", str(port), *extra_argv]
    unit: str | None = None
    pid: int | None = None
    proc: subprocess.Popen | None = None
    log_fh = None

    # 优先放进独立 transient service（见 tools/sysd.py）：mock 离开 API 的 cgroup 后，
    # 平台重启/OOM 不会再连带把整批 mock 一起杀掉。不可用时静默回落 Popen。
    isolation_unit = f"{info['pfx']}-{int(cfg.id)}"
    pid = _spawn_systemd_unit(isolation_unit, argv, Path(info["script"]).parent,
                              _logfile(cfg, kind))
    if pid is not None:
        unit = isolation_unit

    if pid is None:
        try:
            log_fh = open(_logfile(cfg, kind), "ab")
            proc = subprocess.Popen(
                argv,
                cwd=str(Path(info["script"]).parent),
                stdout=log_fh,
                stderr=log_fh,
                start_new_session=True,
            )
        except Exception as e:
            if log_fh is not None:
                log_fh.close()
            raise MockError(f"启动进程失败: {e}", 500)
        pid = proc.pid

    def _alive() -> bool:
        if proc is not None:
            return proc.poll() is None
        return bool(_sysd_mod() and _sysd_mod().unit_active(unit or "", "service"))

    # 就绪校验：进程存活 + /health 可达，二者都满足才认为启动成功
    deadline = time.time() + _START_DEADLINE_S
    while time.time() < deadline:
        if not _alive():
            break
        if _health_ok(host, port, scheme=scheme):
            if _alive():
                _write_pidfile(cfg, pid, kind)
                return {"status": "started", "pid": pid, "host": host, "port": port}
        time.sleep(_START_POLL_S)

    # 未就绪/已退出：如实报错（把日志尾部带出来），并清理
    if _alive():
        if unit:
            _sysd_mod().stop_unit(unit, "service")
        elif proc is not None:
            try:
                os.kill(proc.pid, 9)
            except Exception:
                pass
    tail = _log_tail(cfg, kind)
    if log_fh is not None:
        log_fh.close()
    raise MockError(f"启动失败：Mock Server 未在 {_START_DEADLINE_S:.0f}s 内就绪。日志尾部:\n{tail}", 500)


def _sysd_mod():
    """tools.sysd 的可选导入；没有 systemd / 导入失败时返回 None（回落 Popen）。"""
    try:
        from tools import sysd  # 局部导入：本地 Windows 开发不因缺 systemd 起不来
    except Exception:  # noqa: BLE001
        return None
    return sysd


def _spawn_systemd_unit(unit: str, argv: list[str], cwd: Path, log_path: Path) -> int | None:
    """用 transient service 拉起 mock，返回 MainPID；不可用/失败返回 None（调用方回落 Popen）。

    - `--collect`：进程退出后 unit 自动卸载，不在 systemctl 里越堆越多；
    - StandardOutput/Error=append:<原日志>：日志落点与 Popen 路径完全一致；
    - 同名 unit 已 active（上次没收养的孤儿）→ 直接返回它的 MainPID，交给上层收养。
    """
    sysd = _sysd_mod()
    if sysd is None:
        return None
    try:
        from .config import settings
    except Exception:  # noqa: BLE001
        return None
    if not getattr(settings, "mock_isolate_units", True):
        return None
    if not sysd.available():
        return None

    if sysd.unit_active(unit, "service"):
        return sysd.unit_main_pid(unit, "service")
    sysd.reset_failed(unit, "service")

    cmd = sysd.service_command(
        unit, argv,
        cwd=str(cwd),
        log_path=str(log_path),
        memory_max_mb=int(getattr(settings, "mock_unit_memory_max_mb", 0) or 0),
    )
    if cmd is None:
        return None
    try:
        result = subprocess.run(cmd, capture_output=True, timeout=20)
    except Exception:  # noqa: BLE001
        return None
    if result.returncode != 0:
        logger.warning("systemd-run 启动 %s 失败（%s），回落 Popen：%s",
                       unit, result.returncode,
                       (result.stderr or b"").decode("utf-8", "replace")[:300])
        return None
    for _ in range(20):
        pid = sysd.unit_main_pid(unit, "service")
        if pid:
            return pid
        time.sleep(0.1)
    return None


# ---------- 对外：停止 ----------

def stop_mock(cfg) -> dict:
    """停止 Mock LLM Server（kind=llm）。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _stop_locked(cfg, "llm")


def stop_tool(cfg) -> dict:
    """停止 Mock 工具 Server（kind=tools）。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _stop_locked(cfg, "tools")


def stop_file(cfg) -> dict:
    """停止 Mock 文件库 Server（kind=files）。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _stop_locked(cfg, "files")


def stop_site(cfg) -> dict:
    """停止 Mock 站点 Server（kind=site）。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _stop_locked(cfg, "site")


def stop_ldap(cfg) -> dict:
    """停止 Mock LDAP Server（kind=ldap）。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _stop_locked(cfg, "ldap")


def stop_dingtalk(cfg) -> dict:
    """停止 Mock 钉钉 Server（kind=dingtalk）。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _stop_locked(cfg, "dingtalk")


def stop_sync(cfg) -> dict:
    """停止 Mock 企微/飞书同步 Server（kind=sync）。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _stop_locked(cfg, "sync")


def stop_oauth2(cfg) -> dict:
    """停止 Mock OAuth2 IdP（kind=oauth2）。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _stop_locked(cfg, "oauth2")


def _stop_locked(cfg, kind: str) -> dict:
    port = int(cfg.port)
    pid = _read_pidfile(cfg, kind)
    if pid is None:
        pid = _scan_mock(cfg.host or "0.0.0.0", port, kind)  # 收养后再停
    if pid is None:
        return {"status": "not_running"}
    _terminate_pid(pid)
    _remove_pidfile(cfg, kind)
    return {"status": "stopped", "pid": pid}


# ---------- 对外：启动收养 / 对账 ----------

# kind → 启动函数（新增 kind 时必须同步登记，否则 reconcile 会把该 kind 误分发给别的启动函数）
_START_FN = {"llm": start_mock, "tools": start_tool, "files": start_file, "site": start_site,
             "ldap": start_ldap, "dingtalk": start_dingtalk, "sync": start_sync,
             "oauth2": start_oauth2}

# kind → 停止函数（与 _START_FN 对称；通用 CRUD 删除配置前要用它按 kind 停实例）
_STOP_FN = {"llm": stop_mock, "tools": stop_tool, "files": stop_file, "site": stop_site,
            "ldap": stop_ldap, "dingtalk": stop_dingtalk, "sync": stop_sync,
            "oauth2": stop_oauth2}

# kind → 实例独占数据目录的根（删配置时整棵清掉）。
# 用表而不是在 teardown_kind 里写 `if kind == "files"` 这类判断：后者每加一个带数据目录的
# kind 就要改一次那个 if，漏改的表现是"配置删了、目录永远留着"，而且没人会立刻发现。
_DATA_DIRS = {"files": _FILES_DIR, "site": _SITES_DIR, "ldap": _LDAP_DIR,
              "dingtalk": _DINGTALK_DIR, "sync": _SYNC_DIR, "oauth2": _OAUTH2_DIR}


def _unlink_best_effort(path: Path, attempts: int = 20, delay: float = 0.1) -> None:
    """删除实例日志；删不掉也不让删配置失败。

    Windows 上「停止」只等到启动器进程退出：本机 venv 的 python.exe 是跳板
    （trampoline），真实解释器是它的**子进程**，可能还要几百毫秒才释放 stdout
    句柄，此时 unlink 报 WinError 32。日志是纯排障产物，重试约 2s 后放弃即可
    （同 id 再启动会接着追加写）。
    """
    for i in range(attempts):
        try:
            path.unlink()
            return
        except FileNotFoundError:
            return
        except PermissionError:
            if i == attempts - 1:
                logger.warning(f"实例日志仍被占用，跳过删除: {path}")
                return
            time.sleep(delay)


def teardown_kind(cfg, kind: str) -> dict:
    """删除配置前调用：停掉实例 + 清 pidfile/日志/实例数据目录。

    不能只 `db.delete(row)` 了事——实例进程会变成**无人认领的孤儿**
    （配置行没了，reconcile 也匹配不到它），永久占着端口；而 SQLite 会复用 id，
    残留的 pidfile 又会被新建的同 id 配置继承（见 `_read_pidfile`）。
    停止失败（如无权限）如实抛出 MockError，不静默吞掉。
    """
    _kind_info(kind)  # 未知 kind 直接报错，避免静默漏清理
    result = _STOP_FN[kind](cfg)
    _remove_pidfile(cfg, kind)
    _unlink_best_effort(_logfile(cfg, kind))
    root = _DATA_DIRS.get(kind)
    if root is not None:
        # 实例独占的数据目录 data/runtime/<...>/<id>，删除时一并清掉
        shutil.rmtree(root / str(cfg.id), ignore_errors=True)
    return result


def reconcile_mock_servers(db=None) -> dict:
    """启动时调用：对账 mock_models（llm）/ mock_tools（tools）/ mock_files（files）/
    mock_sites（site）/ mock_ldaps（ldap）/ mock_dingtalks（dingtalk）/
    mock_syncs（sync）与真实进程。

    - pidfile 指向的进程已死 → 清理 pidfile；
    - 端口上有本模块孤儿 → 补写 pidfile 收养；
    - keep_running=1 且未运行 → 尝试拉起（默认所有配置 keep_running=0，仅收养）。
    """
    if db is None:
        from .database import SessionLocal  # 延迟导入避免循环
        own_session = True
        db = SessionLocal()
    else:
        own_session = False

    from . import models as m  # 延迟导入避免循环
    # 每个 kind 对应一张表；新表尚未建模时不遍历（中间态安全）
    targets = [("llm", m.MockModel)]
    if hasattr(m, "MockTool"):
        targets.append(("tools", m.MockTool))
    if hasattr(m, "MockFile"):
        targets.append(("files", m.MockFile))
    if hasattr(m, "MockSite"):
        targets.append(("site", m.MockSite))
    if hasattr(m, "MockLdap"):
        targets.append(("ldap", m.MockLdap))
    if hasattr(m, "MockDingtalk"):
        targets.append(("dingtalk", m.MockDingtalk))
    if hasattr(m, "MockSync"):
        targets.append(("sync", m.MockSync))
    if hasattr(m, "MockOAuth2"):
        targets.append(("oauth2", m.MockOAuth2))

    summary = {"total": 0, "running": 0, "adopted": 0, "started": 0, "errors": []}
    try:
        for kind, Model in targets:
            start_fn = _START_FN[kind]
            for cfg in db.query(Model).all():
                summary["total"] += 1
                pid = _read_pidfile(cfg, kind)
                if pid is not None:
                    summary["running"] += 1
                    continue
                orphan = _scan_mock(cfg.host or "0.0.0.0", int(cfg.port), kind)
                if orphan is not None:
                    _write_pidfile(cfg, orphan, kind)
                    summary["running"] += 1
                    summary["adopted"] += 1
                    continue
                # keep_running=1 的自愈：未运行则拉起
                if bool(getattr(cfg, "keep_running", 0)):
                    try:
                        start_fn(cfg)
                        summary["running"] += 1
                        summary["started"] += 1
                    except MockError as e:
                        summary["errors"].append(f"{kind}-{cfg.id}: {e.message}")
    finally:
        if own_session:
            db.close()
    return summary
