#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""资源池探测服务：模型(1min)/能力(30min)/HCI与裸金属(2min)/FastGPT环境(30min)。"""
import asyncio
import hashlib
import json
import logging
import re
import socket
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any, Dict, Iterable, List, Optional, Tuple

import requests
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

logger = logging.getLogger(__name__)

CAP_KEYS = ("vision", "function_call", "audio", "video", "reasoning", "reasoning_config")
NUMERIC_KEYS = ("max_tokens", "max_context")

# 各模型类型「不涉及」的能力字段（仅 Text 能力列；数值列存 NULL，由前端按类型推导展示）：
# embedding 仅最大上下文有意义，rerank 仅最大 tokens 有意义，p2t 全部不涉及
_TYPE_NA_KEYS = {
    "embedding": CAP_KEYS,
    "rerank": CAP_KEYS,
    "p2t": CAP_KEYS,
}


def _NA_KEYS_OF(model_type: str):
    return _TYPE_NA_KEYS.get((model_type or "").strip().lower(), ())

# 思考模型命名特征（qwen3/qwq/deepseek-r1 等主流思考系模型）
_REASONING_NAME_RE = re.compile(
    r"(qwq|qwen3|deepseek[-_]?r1|reasoner|thinking|think)", re.IGNORECASE
)

# 1x1 白色 PNG（67 字节）与最短合法 wav（0.03s 静音），用于模态探测
_TINY_PNG = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNg"
    "YGBgAAAABQABh6FO1AAAAABJRU5ErkJggg=="
)
_TINY_WAV = (
    "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA="
)

# OpenAI / vLLM / oneapi 等网关的超限报错模式：
#   "This model's maximum context length is 32768 tokens"
#   "The input (500010 tokens) is longer than the model's context length (64000 tokens)."
#   "max_completion_tokens is too large: 100000000.This model supports at most 64000 completion tokens."
_TOKEN_LIMIT_PATTERNS = [
    (re.compile(r"maximum context length(?: is)? (\d+) tokens", re.I), "ctx"),
    (re.compile(r"context length \((\d+) tokens\)", re.I), "ctx"),
    (re.compile(r"context length(?: is)? (\d+) tokens", re.I), "ctx"),
    (re.compile(r"input \((\d+) tokens\)", re.I), None),  # 输入长度，仅排除用
    (re.compile(r"supports at most (\d+) (?:completion )?tokens", re.I), "max"),
    (re.compile(r"max_tokens (?:is )?too large[^.]*?(\d+)", re.I), "max"),
    (re.compile(r"max_completion_tokens (?:is )?too large[^.]*?(\d+)", re.I), "max"),
    (re.compile(r"only (\d+) tokens? (?:are )?allowed", re.I), "max"),
    (re.compile(r"(?:less than or equal to|at most) (\d+)", re.I), "max"),
    # TEI 等自部署推理服务：{"error":"Inputs must have less than 8192 tokens. Given: 4000001"}
    (re.compile(r"(?:must have|must be) less than (\d+) tokens", re.I), "ctx"),
    (re.compile(r"exceeds (?:the )?maximum (?:allowed|length)[ :()]*(\d+)", re.I), "ctx"),
]


def _parse_token_limits(text: str) -> Tuple[Optional[int], Optional[int]]:
    """从超限报错文本解析 (max_context, max_tokens)。"""
    ctx = mx = None
    for pat, kind in _TOKEN_LIMIT_PATTERNS:
        m2 = pat.search(text or "")
        if m2:
            try:
                v = int(m2.group(1))
            except (ValueError, IndexError):
                continue
            if kind == "ctx" and ctx is None:
                ctx = v
            elif kind == "max" and mx is None:
                mx = v
    return ctx, mx


def _int_of(v) -> Optional[int]:
    try:
        if v is None or v == "":
            return None
        return int(v)
    except (TypeError, ValueError):
        return None


def _now() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _yesno(v) -> str:
    if v is True or v in (1, "1"):
        return "yes"
    if v is False or v in (0, "0"):
        return "no"
    return "unknown"


def _host_of(link: str) -> str:
    m = re.match(r"https?://([^/:]+)", link or "")
    if m:
        return m.group(1)
    return (link or "").split(":")[0].strip()


def _port_of(link: str, default: int) -> int:
    m = re.search(r":(\d+)(?:/|$)", link or "")
    return int(m.group(1)) if m else default


def _tcp_probe(host: str, port: int, timeout: float = 5.0) -> Tuple[bool, str]:
    if not host:
        return False, "empty host"
    try:
        sock = socket.create_connection((host, port), timeout=timeout)
        sock.close()
        return True, ""
    except OSError as e:
        return False, str(e)


def _icmp_ping(host: str, timeout: float = 3.0) -> Tuple[bool, str]:
    """ICMP 探活（跨平台）：Windows 用 ping -n 1 -w，Linux/macOS 用 ping -c 1 -W。
    裸金属等不开放 TCP 端口的主机靠它判断是否可达。"""
    if not host:
        return False, "empty host"
    import platform
    import subprocess
    try:
        if platform.system() == "Windows":
            cmd = ["ping", "-n", "1", "-w", str(int(timeout * 1000)), host]
        else:
            cmd = ["ping", "-c", "1", "-W", str(max(1, int(timeout))), host]
        r = subprocess.run(cmd, capture_output=True, timeout=timeout + 5)
        return r.returncode == 0, "" if r.returncode == 0 else "ping failed"
    except Exception as e:
        return False, str(e)


def _probe_host_once(host: str, port: Optional[int], timeout: float = 5.0) -> Tuple[bool, str]:
    """主机连通性：优先 TCP 指定端口，端口不通/未知时退化为 ICMP ping。
    解决「机器 ping 得通但 TCP 22 被防火墙拦掉 → 误报 offline」。"""
    if not host:
        return False, "empty host"
    if port:
        ok, detail = _tcp_probe(host, port, timeout=timeout)
        if ok:
            return True, ""
    ok, detail = _icmp_ping(host, timeout=3.0)
    if ok:
        return True, ""
    return False, (detail or "unreachable")[:200]


def _probe_database_once(link: str, db_type: str) -> Tuple[str, str]:
    """数据库连通性探测：解析 link 的 host:port 后按已知类型探测端口，
    未知端口类型时只做 ICMP 探活（TCP 任意端口拒绝连接也算主机可达）。"""
    link = (link or "").strip()
    if not link:
        return "unknown", "未填写链接"
    host, port = _host_port_of_db_link(link)
    known_port = _KNOWN_DB_PORTS.get((db_type or "").strip().lower())
    if port:
        ok, detail = _tcp_probe(host, port)
        if ok:
            return "online", ""
    if known_port:
        ok, detail = _tcp_probe(host, known_port)
        if ok:
            return "online", ""
        return "offline", (detail or "port closed")[:200]
    # 未知类型：ICMP 探活兜底
    ok, detail = _icmp_ping(host)
    return ("online" if ok else "offline"), ("" if ok else (detail or "unreachable")[:200])


# 常见数据库默认端口
_KNOWN_DB_PORTS = {
    "mysql": 3306, "mariadb": 3306,
    "postgresql": 5432, "postgres": 5432,
    "oracle": 1521,
    "sqlserver": 1433, "mssql": 1433,
    "mongodb": 27017, "mongo": 27017,
    "redis": 6379,
    "dm": 5236, "kingbase": 54321, "gbase": 5258, "oceanbase": 2881,
}


def _host_port_of_db_link(link: str) -> Tuple[str, Optional[int]]:
    """从数据库链接里解析 host 与端口。支持 host:port、host、jdbc:mysql://host:port/db 等形式。"""
    s = (link or "").strip()
    m = re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*://([^/:?#]+)(?::(\d+))?", s)
    if m:
        host = m.group(1)
        port = int(m.group(2)) if m.group(2) else None
        return host, port
    m = re.match(r"^([^/:?#]+)(?::(\d+))?", s)
    if m:
        host = m.group(1).strip()
        port = int(m.group(2)) if m.group(2) else None
        return host, port
    return s, None


def _parse_login(login_info: str) -> Tuple[str, str]:
    info = (login_info or "").strip()
    for sep in (" / ", "/", ":", " "):
        if sep in info:
            a, b = info.split(sep, 1)
            if a.strip() and b.strip():
                return a.strip(), b.strip()
    # 单独填写时字段表示密码；用户名由 FastGPTEnv.login_username 提供。
    return "", info


def _fg_login(base: str, password: str, username: str = "root") -> str:
    """旧版 FastGPT 管理员登录，返回 cookie 串；失败返回空串。"""
    try:
        r1 = requests.get(
            f"{base}/api/support/user/account/preLogin?username={username or 'root'}",
            verify=False, timeout=10,
        )
        code = (r1.json().get("data") or {}).get("code", "")
        hashed = hashlib.sha256((password or "Admin@123").encode()).hexdigest()
        r2 = requests.post(
            f"{base}/api/support/user/account/loginByPassword",
            json={"username": username or "root", "password": hashed, "code": code},
            verify=False, timeout=10,
        )
        token = (r2.json().get("data") or {}).get("token") or ""
        return f"fastgpt_token={token}" if token else ""
    except Exception:
        return ""


# ---------------- 代码分支推断（从 pod 镜像地址） ----------------
#
# 2026-11 起镜像按渠道打包，地址里带包标签：
#   release → .../agent-builder-chart-dependencies-image/daily-YYYYMMDD-HHMM/.../agent-builder-backend:v1.6.0-YYYYMMDD-HHMM
#   main    → .../agent-builder-chart-dependencies-image/main-YYYYMMDD-HHMM/.../agent-builder-backend:main-YYYYMMDD-HHMM
# 旧环境（渠道化之前的日包）是 .../agent-builder-chart-dependencies-image/develop-1.6.0/...，按旧发布分支归入 release。

_BRANCH_APP_REPOS = ("agent-builder-backend", "agent-builder-ui")
# 1.4/1.5 等老环境还没有 agent-builder-*，FastGPT 本体镜像的工程里带着发布分支
# （.../fastgpt/develop-1.4.0/... 或 .../fastgpt-pro/develop-1.5.0-fix/...）
_LEGACY_APP_REPOS = ("fastgpt", "fastgpt-pro")
_DEP_IMAGE_PROJECT = "agent-builder-chart-dependencies-image"
# 包标签可能出现在路径里（/main-2026.../）或 tag 上（:main-2026...），分隔符两种都认
_MAIN_LABEL_RE = re.compile(r"(?:^|[/:])main-\d{8}-\d{4}")
_LEGACY_MAIN_LABEL_RE = re.compile(r"(?:^|[/:])daily-main-\d{8}-\d{4}")
_DAILY_LABEL_RE = re.compile(r"(?:^|[/:])daily-\d{8}-\d{4}")
_RELEASE_TAG_RE = re.compile(r":v\d+\.\d+\.\d+-\d{8}-\d{4}")


def _channel_of_image(ref: str) -> str:
    """单条镜像地址属于哪个渠道；识别不出返回空串。"""
    ref = (ref or "").strip()
    if not ref:
        return ""
    # 早期主干包叫 daily-main-*，先于 daily-* 判断
    if _LEGACY_MAIN_LABEL_RE.search(ref) or _MAIN_LABEL_RE.search(ref):
        return "main"
    if _DAILY_LABEL_RE.search(ref) or _RELEASE_TAG_RE.search(ref):
        return "release"
    if "/develop-" in ref or "/aipaas-develop-" in ref:
        # 渠道化打包之前的发布分支（develop-1.x / aipaas-develop-1.x）
        return "release"
    return ""


def infer_code_branch(images: Iterable[str]) -> str:
    """从 pod 镜像地址推断环境代码分支：main / release / mixed / 空（无法判断）。

    只认环境自身的应用镜像（agent-builder-backend / agent-builder-ui）：依赖镜像
    （pgvector、apisix 等）在滚动升级时可能新旧渠道并存，按它判断会误判
    （实测 10.109.96.139 的 pgvector 还停在 main-*，而应用已是 daily-*）。
    没有应用镜像时依次退回：老环境的 FastGPT 本体镜像（fastgpt / fastgpt-pro，
    工程路径就是 develop-x.y.z）→ 依赖镜像工程路径里的包标签。
    滚动升级期间新旧渠道的应用 pod 并存 → mixed。
    """
    refs = [str(x).strip() for x in (images or []) if str(x or "").strip()]
    app_refs = [
        r for r in refs
        if r.rsplit("/", 1)[-1].split(":", 1)[0] in _BRANCH_APP_REPOS
    ]
    sample = (
        app_refs
        or [r for r in refs if r.rsplit("/", 1)[-1].split(":", 1)[0] in _LEGACY_APP_REPOS]
        or [r for r in refs if _DEP_IMAGE_PROJECT in r]
    )
    channels = {ch for ch in (_channel_of_image(r) for r in sample) if ch}
    if len(channels) > 1:
        return "mixed"
    return next(iter(channels), "")


def images_from_pod_json(raw: str) -> List[str]:
    """解析 `kubectl get pods -o json`，取所有容器/initContainer 的镜像。

    不用 jsonpath `{"\\n"}`：参数经多层 shell 转义后容易被吃成真换行，kubectl 会报
    unterminated quoted string 而静默返回空（pod_version 长期是旧值就是这么来的）。
    """
    raw = (raw or "").strip()
    if not raw:
        return []
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return []
    images = set()
    for item in (data.get("items") or []):
        spec = (item or {}).get("spec") or {}
        for container in (spec.get("containers") or []) + (spec.get("initContainers") or []):
            image = (container or {}).get("image")
            if image:
                images.add(image)
    return sorted(images)


class ProbeService:
    """后台探测调度器（AsyncIOScheduler；job 内跑线程池避免阻塞事件循环）"""

    def __init__(self):
        self.scheduler = None
        self._running = False

    def start(self):
        if self._running:
            return
        from apscheduler.schedulers.asyncio import AsyncIOScheduler
        from apscheduler.triggers.interval import IntervalTrigger

        self.scheduler = AsyncIOScheduler()
        jobs = [
            (self.probe_all_models, 1, "probe_models", 30),
            (self.probe_all_capabilities, 30, "probe_caps", 60),
            (self.probe_all_infra, 2, "probe_infra", 30),
            (self.probe_all_fastgpt, 30, "probe_fastgpt", 120),
            (self.probe_all_databases, 5, "probe_databases", 60),
        ]
        for func, minutes, jid, grace in jobs:
            self.scheduler.add_job(
                func, IntervalTrigger(minutes=minutes),
                id=jid, replace_existing=True, max_instances=1,
                misfire_grace_time=grace,
            )
        self.scheduler.start()
        self._running = True
        logger.info(
            "ProbeService started: models=1min caps=30min infra=2min "
            "fastgpt=30min databases=5min"
        )

    def shutdown(self):
        if self._running and self.scheduler:
            self.scheduler.shutdown(wait=False)
            self._running = False
            logger.info("ProbeService stopped")

    # ---------------- models（每分钟） ----------------

    async def probe_all_models(self):
        loop = asyncio.get_event_loop()
        from app.database import SessionLocal
        from app import models as m

        db = SessionLocal()
        try:
            # 探测所有有 api 的模型（不限 LLM）：embedding/rerank/p2t 状态为空的问题即在此
            rows = db.query(m.Model).filter(m.Model.api != "").all()
            for row in rows:
                status, latency = await loop.run_in_executor(
                    None, self._probe_model_once, row.api, row.key, row.model_name,
                    row.model_type,
                )
                row.probe_status = status
                row.latency_ms = latency
                row.probed_at = _now()
            db.commit()
        except Exception as model_err:
            db.rollback()
            logger.error(f"probe_all_models error: {model_err}")
        finally:
            db.close()
            try:
                from app.database import engine
                with engine.connect() as conn:
                    conn.execute(__import__("sqlalchemy").text("PRAGMA wal_checkpoint(PASSIVE)"))
            except Exception:
                logger.exception("SQLite WAL checkpoint failed after model probe")

    @staticmethod
    def _probe_model_once(
        api: str, key: str, model_name: str, model_type: str = "",
    ) -> Tuple[str, Optional[int]]:
        base = (api or "").strip().rstrip("/")
        if not base:
            return "unknown", None
        # FastGPT 管理地址不是推理端点：只做 TCP 存活，避免无意义的 4xx
        if "/api/" in base:
            host = _host_of(base if "://" in base else f"https://{base}")
            ok, _ = _tcp_probe(host, _port_of(base, 443), timeout=5)
            return ("online" if ok else "offline"), None
        headers = {"Content-Type": "application/json"}
        if key:
            headers["Authorization"] = f"Bearer {key}"
        mtype = (model_type or "").strip().lower()
        t0 = time.monotonic()

        def _latency() -> int:
            return int((time.monotonic() - t0) * 1000)

        try:
            if mtype == "embedding":
                # OpenAI 兼容 embeddings 接口
                resp = requests.post(
                    f"{base}/embeddings",
                    json={"model": model_name, "input": "ping"},
                    headers=headers, verify=False, timeout=12,
                )
            elif mtype == "rerank":
                # 常见 rerank 接口（Jina/Cohere 兼容；TEI 亦同名）
                resp = requests.post(
                    f"{base}/rerank",
                    json={"model": model_name, "query": "ping",
                          "documents": ["ping"]},
                    headers=headers, verify=False, timeout=12,
                )
            else:
                # LLM / p2t / 未声明类型：chat/completions；p2t 的 /pdfparse 等专有
                # 端点 404 时退化为 TCP 存活判断
                url = f"{base}/chat/completions"
                if mtype == "p2t":
                    # p2t 服务没有 chat 接口，直接做 HTTP/TCP 存活
                    try:
                        resp = requests.get(base, headers=headers,
                                            verify=False, timeout=12)
                    except requests.RequestException:
                        host = _host_of(base if "://" in base else f"http://{base}")
                        ok, _ = _tcp_probe(host, _port_of(base, 80), timeout=5)
                        return ("online" if ok else "offline"), None
                else:
                    body = {
                        "model": model_name,
                        "messages": [{"role": "user", "content": "ping"}],
                        "max_tokens": 1,
                        "stream": False,
                    }
                    resp = requests.post(url, json=body, headers=headers,
                                         verify=False, timeout=12)
            latency = _latency()
            # 能返回 HTTP 应答（含 401/405/429 等）即服务在线：
            # 4xx 只说明鉴权/方法/参数不符，不说明服务不可用
            if resp.status_code < 500:
                return "online", latency
            return "offline", latency
        except requests.RequestException:
            # HTTP 请求失败：退化为 TCP 存活（服务端口在但接口异常 ≠ 主机不可达）
            host = _host_of(base if "://" in base else f"http://{base}")
            ok, _ = _tcp_probe(host, _port_of(base, 80), timeout=5)
            if ok:
                return "online", _latency()
            return "offline", None

    # ---------------- capabilities（每 30 分钟） ----------------

    async def probe_all_capabilities(self):
        loop = asyncio.get_event_loop()
        from app.database import SessionLocal
        from app import models as m

        db = SessionLocal()
        try:
            rows = db.query(m.Model).filter(m.Model.api != "").all()
            now = _now()
            # 并发探测：每个模型的探测内部是多个同步 HTTP 请求，丢线程池跑
            with ThreadPoolExecutor(max_workers=8) as pool:
                caps_list = await asyncio.gather(*[
                    loop.run_in_executor(pool, self._probe_capabilities_once, row)
                    for row in rows
                ])
            for row, caps in zip(rows, caps_list):
                # FastGPT 声明源可读出全部字段；openai 兼容端点对
                # embedding/rerank/p2t 无元信息可探，跳过写库以免把人工维护值抹成 unknown
                if self._caps_probeable(row):
                    for k, v in caps.items():
                        # 数值字段仅在解析到结果时覆盖，避免用 None 清掉人工维护值
                        if k in NUMERIC_KEYS and v is None:
                            continue
                        setattr(row, k, v)
                    row.capabilities_probed_at = now
                else:
                    # embedding/rerank：适用字段照常探测落库，不涉及字段统一标注 na
                    for k, v in caps.items():
                        if k in NUMERIC_KEYS and v is None:
                            continue
                        setattr(row, k, v)
                    for k in _NA_KEYS_OF(row.model_type):
                        setattr(row, k, "na")
                    row.capabilities_probed_at = now
            db.commit()
        except Exception as e:
            db.rollback()
            logger.error(f"probe_all_capabilities error: {e}")
        finally:
            db.close()

    @staticmethod
    def _caps_probeable(row) -> bool:
        """该模型的能力/数值字段是否可通过 openai 兼容端点试探：
        - api 指向 FastGPT 管理（含 /api/）：可读能力声明 → 可探
        - LLM：可发模态试探请求 → 可探
        - embedding/rerank：openai 兼容端点不暴露能力元信息 → 走 NA 标注分支（不在此列）
        """
        base = (row.api or "").strip()
        if not base:
            return False
        if "/api/" in base:
            return True
        return (row.model_type or "").strip().lower() == "llm"

    def _probe_capabilities_once(self, row) -> Dict[str, Any]:
        """按模型类型探测能力：
        - api 指向 FastGPT 管理（含 /api/）：直接读模型配置声明
        - LLM：tools/图片/音频/视频逐模态探测 + 超大 max_tokens 报错解析上下文上限
        - embedding：仅探测最大上下文（超长输入触发报错解析）
        - rerank：仅探测最大 tokens（超长文档触发报错解析）
        返回 dict：能力键恒有（yes/no/na/unknown），数值键仅解析到才携带。"""
        caps: Dict[str, Any] = {k: "unknown" for k in CAP_KEYS}
        caps.update({k: None for k in NUMERIC_KEYS})
        base = (row.api or "").strip().rstrip("/")
        if not base:
            return caps
        # api 指向 FastGPT 管理端（含 /api/）：从模型配置接口直接读能力声明
        if "/api/" in base:
            try:
                root = base.split("/api/")[0]
                cookie = _fg_login(root, row.key or "Admin@123")
                if cookie:
                    r = requests.get(
                        f"{root}/api/core/ai/model/list",
                        headers={"Cookie": cookie}, verify=False, timeout=15,
                    )
                    for it in ((r.json().get("data") or {}).get("models") or []):
                        if (it.get("model") or it.get("name") or "") == row.model_name:
                            caps["vision"] = _yesno(it.get("vision"))
                            caps["function_call"] = _yesno(it.get("functionCall"))
                            caps["audio"] = _yesno(it.get("audio"))
                            caps["video"] = _yesno(it.get("video"))
                            caps["reasoning"] = _yesno(it.get("reasoning"))
                            caps["reasoning_config"] = _yesno(it.get("reasoning"))
                            caps["max_context"] = _int_of(it.get("maxContext"))
                            caps["max_tokens"] = _int_of(it.get("maxTokens"))
                            break
            except Exception:
                pass
            return caps
        mtype = (row.model_type or "").strip().lower()
        headers = {"Content-Type": "application/json"}
        if row.key:
            headers["Authorization"] = f"Bearer {row.key}"

        # ---- embedding：仅探测最大上下文（超长输入触发超限报错解析） ----
        if mtype == "embedding":
            caps.update({k: "na" for k in CAP_KEYS})
            try:
                resp = requests.post(
                    f"{base}/embeddings",
                    json={"model": row.model_name, "input": "x" * 4_000_000},
                    headers=headers, verify=False, timeout=60,
                )
                if resp.status_code != 200:
                    mx, _ = _parse_token_limits(resp.text)
                    if mx:
                        caps["max_context"] = mx
            except Exception:
                pass
            return caps

        # ---- rerank：仅探测最大 tokens（超长文档触发超限报错解析） ----
        if mtype == "rerank":
            caps.update({k: "na" for k in CAP_KEYS})
            try:
                resp = requests.post(
                    f"{base}/rerank",
                    json={"model": row.model_name, "query": "ping",
                          "documents": ["x" * 4_000_000]},
                    headers=headers, verify=False, timeout=60,
                )
                if resp.status_code != 200:
                    mx, _ = _parse_token_limits(resp.text)
                    if mx:
                        caps["max_tokens"] = mx
            except Exception:
                pass
            return caps

        # 非 LLM 类型（p2t 等）：openai 兼容端点不暴露这些元信息，无从探测
        if mtype != "llm":
            return caps

        url = f"{base}/chat/completions"

        def _cap_status(resp: requests.Response) -> str:
            """模态探测判定：200=支持；4xx=网关拒绝该请求形态=不支持；5xx/异常=未知"""
            if resp.status_code == 200:
                return "yes"
            if 400 <= resp.status_code < 500:
                return "no"
            return "unknown"

        # ---- 1) 超大 max_tokens：从报错解析补全上限 ----
        reasoning_seen = False
        try:
            body = {
                "model": row.model_name,
                "messages": [{"role": "user", "content": "1+1=?"}],
                "max_tokens": 100_000_000,
                "stream": False,
            }
            r = requests.post(url, json=body, headers=headers,
                              verify=False, timeout=20)
            if r.status_code == 200:
                msg = ((r.json().get("choices") or [{}])[0].get("message") or {})
                reasoning_seen = "reasoning_content" in msg
            else:
                _, mt = _parse_token_limits(r.text)
                caps["max_tokens"] = mt
        except Exception:
            pass

        # ---- 1b) 超长 prompt：触发 context length 报错，解析上下文上限 ----
        try:
            body = {
                "model": row.model_name,
                "messages": [{"role": "user", "content": "x" * 4_000_000}],
                "max_tokens": 16,
                "stream": False,
            }
            r = requests.post(url, json=body, headers=headers,
                              verify=False, timeout=30)
            if r.status_code != 200:
                mx, _ = _parse_token_limits(r.text)
                if mx:
                    caps["max_context"] = mx
        except Exception:
            pass

        # ---- 2) tools → 工具调用 ----
        try:
            body = {
                "model": row.model_name,
                "messages": [{"role": "user", "content": "hi"}],
                "max_tokens": 1, "stream": False,
                "tools": [{
                    "type": "function",
                    "function": {
                        "name": "noop", "description": "no-op",
                        "parameters": {"type": "object", "properties": {}},
                    },
                }],
                "tool_choice": "auto",
            }
            r = requests.post(url, json=body, headers=headers,
                              verify=False, timeout=15)
            caps["function_call"] = _cap_status(r)
        except Exception:
            pass

        # ---- 3) 1x1 图片 → 图片识别 ----
        try:
            body = {
                "model": row.model_name,
                "messages": [{
                    "role": "user",
                    "content": [
                        {"type": "image_url",
                         "image_url": {"url": f"data:image/png;base64,{_TINY_PNG}"}},
                        {"type": "text", "text": "ping"},
                    ],
                }],
                "max_tokens": 1, "stream": False,
            }
            r = requests.post(url, json=body, headers=headers,
                              verify=False, timeout=15)
            caps["vision"] = _cap_status(r)
        except Exception:
            pass

        # ---- 4) 微型 wav → 音频识别 ----
        try:
            body = {
                "model": row.model_name,
                "messages": [{
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "ping"},
                        {"type": "input_audio",
                         "input_audio": {"data": _TINY_WAV, "format": "wav"}},
                    ],
                }],
                "max_tokens": 1, "stream": False,
            }
            r = requests.post(url, json=body, headers=headers,
                              verify=False, timeout=15)
            caps["audio"] = _cap_status(r)
        except Exception:
            pass

        # ---- 5) 视频地址 → 视频识别（探测不到一律视为否） ----
        try:
            body = {
                "model": row.model_name,
                "messages": [{
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "ping"},
                        {"type": "video_url",
                         "video_url": {"url": "https://example.com/a.mp4"}},
                    ],
                }],
                "max_tokens": 1, "stream": False,
            }
            r = requests.post(url, json=body, headers=headers,
                              verify=False, timeout=15)
            caps["video"] = _cap_status(r)
            if caps["video"] == "unknown":
                caps["video"] = "no"
        except Exception:
            caps["video"] = "no"

        # ---- 6) 思考支持：响应含 reasoning_content 或模型名特征 ----
        if reasoning_seen or _REASONING_NAME_RE.search(row.model_name or ""):
            caps["reasoning"] = "yes"
            caps["reasoning_config"] = "yes"
        return caps

    # ---------------- infra（HCI / 裸金属，每 2 分钟） ----------------

    async def probe_all_infra(self):
        loop = asyncio.get_event_loop()
        from app.database import SessionLocal
        from app import models as m

        db = SessionLocal()
        try:
            now = _now()
            for row in db.query(m.HCI).all():
                host = _host_of(row.link)
                port = _port_of(row.link, default=443)
                ok, detail = await loop.run_in_executor(
                    None, _probe_host_once, host, port
                )
                row.probe_status = "online" if ok else "offline"
                row.probe_detail = "" if ok else (detail or "")[:200]
                row.probed_at = now
            for row in db.query(m.BareMetal).all():
                # TCP 22 不通时退化 ICMP：机器 ping 得通但 sshd 未起/端口被拦不再误报 offline
                ok, detail = await loop.run_in_executor(
                    None, _probe_host_once, (row.ip_address or "").strip(), 22
                )
                row.probe_status = "online" if ok else "offline"
                row.probe_detail = "" if ok else (detail or "")[:200]
                row.probed_at = now
            db.commit()
        except Exception as e:
            db.rollback()
            logger.error(f"probe_all_infra error: {e}")
        finally:
            db.close()
            try:
                from app.database import engine
                with engine.connect() as conn:
                    conn.execute(__import__("sqlalchemy").text("PRAGMA wal_checkpoint(PASSIVE)"))
            except Exception:
                logger.exception("SQLite WAL checkpoint failed after infrastructure probe")

    # ---------------- databases（每 5 分钟） ----------------

    async def probe_all_databases(self):
        loop = asyncio.get_event_loop()
        from app.database import SessionLocal
        from app import models as m

        db = SessionLocal()
        try:
            now = _now()
            for row in db.query(m.Database).all():
                status, detail = await loop.run_in_executor(
                    None, _probe_database_once, row.link, row.db_type
                )
                row.probe_status = status
                row.probe_detail = detail
                row.probed_at = now
            db.commit()
        except Exception as e:
            db.rollback()
            logger.error(f"probe_all_databases error: {e}")
        finally:
            db.close()

    # ---------------- fastgpt envs（每 30 分钟） ----------------

    async def probe_all_fastgpt(self):
        loop = asyncio.get_event_loop()
        from app.database import SessionLocal
        from app import models as m

        db = SessionLocal()
        try:
            for env in db.query(m.FastGPTEnv).all():
                info = await loop.run_in_executor(
                    None, self._probe_fastgpt_env_once, env.env_ip, env.login_info,
                    getattr(env, "login_username", "") or "",
                    getattr(env, "ssh_port", "") or "",
                    getattr(env, "ssh_username", "") or "",
                    getattr(env, "ssh_password", "") or "",
                )
                env.probe_status = info["status"]
                env.probed_at = _now()
                if info["status"] == "online":
                    env.model_count = info.get("model_count")
                    env.dataset_count = info.get("dataset_count")
                    env.app_count = info.get("app_count")
                    env.index_count = info.get("index_count")
                    env.pod_version = info.get("pod_version") or env.pod_version or ""
                    env.code_branch = info.get("code_branch") or env.code_branch or ""
            db.commit()
        except Exception as e:
            db.rollback()
            logger.error(f"probe_all_fastgpt error: {e}")
        finally:
            db.close()

    def _probe_fastgpt_env_once(self, env_ip: str, login_info: str, login_username: str = "",
                                ssh_port: str = "", ssh_username: str = "",
                                ssh_password: str = "") -> dict:
        info = {
            "status": "offline", "model_count": None, "dataset_count": None,
            "app_count": None, "index_count": None, "pod_version": "",
            "code_branch": "",
        }
        ip = (env_ip or "").strip()
        if not ip:
            info["status"] = "unknown"
            return info
        # FastGPT 管理端默认监听 HTTPS 19443；保留旧版 3000/443 作为兼容候选。
        # 纯 IP、IP:端口、带 scheme 的完整地址都可填写。
        if "://" in ip:
            candidates = [ip.rstrip("/")]
        else:
            host, port = _host_port_of_db_link(ip)
            if port:
                candidates = [f"https://{host}:{port}", f"http://{host}:{port}"]
            else:
                candidates = [f"https://{host}:19443", f"http://{host}:3000", f"https://{host}"]

        base = ""
        for candidate in candidates:
            try:
                requests.get(candidate, verify=False, timeout=8)
                base = candidate
                break
            except requests.RequestException:
                continue
        if not base:
            info["detail"] = f"无法连接 FastGPT 管理端: {', '.join(candidates)}"
            return info
        info["status"] = "online"

        user, pwd = _parse_login(login_info)
        root = base.split("/api/")[0]
        cookie = _fg_login(root, pwd or "Admin@123", user or login_username or "root")
        if not cookie:
            return info
        hdr = {"Cookie": cookie, "fastgpt-web-request": "1"}

        try:
            r = requests.get(f"{root}/api/core/ai/model/config?channelType=system",
                             headers=hdr, verify=False, timeout=15)
            data = r.json().get("data") or {}
            models = data.get("models") if isinstance(data, dict) else None
            if isinstance(models, list):
                info["model_count"] = len(models)
        except Exception:
            pass
        try:
            r = requests.post(
                f"{root}/api/core/dataset/listV2",
                json={"pageNum": 1, "pageSize": 32, "parentId": None,
                      "searchKey": "", "withAppCount": True},
                headers=hdr, verify=False, timeout=15,
            )
            data = r.json().get("data") or {}
            if isinstance(data, dict):
                info["dataset_count"] = int(data.get("total") or len(data.get("list") or []))
        except Exception:
            pass
        try:
            r = requests.post(
                f"{root}/api/core/app/listV2",
                json={"pageNum": 1, "pageSize": 32, "parentId": None,
                      "type": ["folder", "simple", "advanced", "chatAgent", "assistant"],
                      "pinnedFirst": True, "searchKey": "", "withRelatedAppCount": False},
                headers=hdr, verify=False, timeout=15,
            )
            data = r.json().get("data") or {}
            if isinstance(data, dict):
                info["app_count"] = int(data.get("total") or len(data.get("list") or []))
        except Exception:
            pass
        try:
            r = requests.get(
                f"{root}/api/admin/dashboard/getDatasetStats",
                headers=hdr, verify=False, timeout=15,
            )
            data = r.json().get("data") or {}
            if isinstance(data, dict) and data.get("totalIndexCount") is not None:
                info["index_count"] = int(data.get("totalIndexCount") or 0)
        except Exception:
            pass

        # Pod 镜像走 SSH：端口/账号取环境行的 SSH 字段（FastGPT 环境约定 22345/root），
        # 不能用 login_info（那是 FastGPT 网页管理员凭据）
        try:
            fg_host = ip.split("://")[-1].split("/")[0].split(":")[0]
            images = self._get_pod_images(
                fg_host,
                str(ssh_port).strip() or "22345",
                ssh_username or "root",
                ssh_password or pwd or "adminsangfornetwork",
            )
            if images:
                info["pod_version"] = " | ".join(images[:5])[:400]
                info["code_branch"] = infer_code_branch(images)
        except Exception:
            pass
        return info

    @staticmethod
    def _get_pod_images(host: str, port: str = "22345", user: str = "root",
                        password: str = "") -> List[str]:
        """SSH 到环境，取 default/fastgpt/agent-builder 三个 namespace 里所有 pod 的镜像。"""
        if not (host and password):
            return []
        try:
            import paramiko
        except ImportError:
            return []
        images = set()
        cli = None
        try:
            cli = paramiko.SSHClient()
            cli.set_missing_host_key_policy(paramiko.AutoAddPolicy())
            cli.connect(host, port=int(port), username=user or "root",
                        password=password, timeout=8)
            for ns in ("default", "fastgpt", "agent-builder"):
                _, out, _ = cli.exec_command(
                    f"kubectl get pods -n {ns} -o json 2>/dev/null", timeout=30)
                for image in images_from_pod_json(
                        out.read().decode("utf-8", "replace")):
                    images.add(image)
        except Exception:
            return sorted(images)
        finally:
            if cli is not None:
                try:
                    cli.close()
                except Exception:
                    pass
        return sorted(images)


_probe_service: Optional[ProbeService] = None


def get_probe_service() -> ProbeService:
    global _probe_service
    if _probe_service is None:
        _probe_service = ProbeService()
    return _probe_service
