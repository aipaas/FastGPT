#!/usr/bin/env python3
"""
FastGPT Mock 文件库 Server —— FastGPT「API 知识库（自定义 API）」接入验证服务。

单进程、独立 uvicorn。严格遵循 FastGPT apiDataset/custom 契约：
  POST /v1/file/list      列出目录内容   body {searchKey?, parentId}
  GET  /v1/file/detail    文件/夹详情     query id
  GET  /v1/file/content   文件文本内容    query id
  GET  /v1/file/read      文件下载 URL    query id
响应统一包裹 {success, message, data}（二进制下载端点 /api/v1/raw 除外）。

恒有端点（托管与观测）：
  GET /health       就绪探测（mock_manager 据此判定启动成功）
  GET /api/health   兼容健康检查（返回 status + file_count）
  GET /log          最近调用留痕（仅平台后端回环读取，经 /api/mock-files/{id}/log 代理）
  GET /config       当前运行配置（鉴权形态 / base_path / 演示文件数）

源端构造端点（FastGPT 第三方知识库系统级用例的变更/删除夹具通道，Bearer 鉴权与
/v1/* 同一把 token；响应契约与 testclaw-fastgpt tools/mock_api_dataset_source.py
的 __admin/* 对齐，调用方按 {success, data:{removed|rewritten|reset}} 判定）：
  POST /__admin/reset                清除 remove/rewrite/permissions overlay，恢复初始夹具态
  POST /__admin/remove   {id}        模拟源端删除（节点连子树从列表/详情/内容消失）
  POST /__admin/rewrite  {id, content}  模拟源端内容变化（/v1/file/content 回读新内容，
                                     updateTime 随之前移供同步替换判定；title 保持文件名）
  POST /__admin/permissions {id, permissions|omit}  改写节点外部权限快照（第二轮同步输入；
                                     omit=true 表示不返回 permissions 键，模拟外部未表态）

入参：
  --host/--port        绑定地址与端口（默认 0.0.0.0:19002）
  --auth-token         Bearer token，对应 FastGPT API 知识库的 authorization（默认 test123）
  --base-path          对应 FastGPT API 知识库的 basePath（默认空）
  --preview-url-base   previewURL 目录下文件指向的外部地址前缀
  --data-dir           演示文件树根目录（平台按实例 id 传入；每次启动清空重建）

调用方式（人工填给 FastGPT；地址用平台探测出的内网 IP）：
  FastGPT → 知识库 → 新建「API 知识库」：
      baseUrl       = http://<内网IP>:<port>
      authorization = <--auth-token>
      basePath      = <--base-path>（可留空）
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import secrets
import shutil
import threading
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel

_SERVICE = "FastGPT Mock 文件库 Server"
_VERSION = "1.0.0"

# ══════════════════════════════════════════════════════════════════════
# 演示数据（单一事实源）：7 个顶级目录 / 125 个文件
# ══════════════════════════════════════════════════════════════════════

DIRS = ["project_alpha", "project_beta", "shared_lib", "data_science", "devops",
        "test-file-permission", "previewURL", "extkb_mut", "perm_edges"]

# 权限: 数字权限 (4=read, 2=write, 1=manage)
PERM_MATRIX: dict[str, dict[str, int]] = {
    "user1": {"project_alpha": 2, "project_beta": 1, "shared_lib": 1, "data_science": 4, "devops": 0, "test-file-permission": 1, "previewURL": 1},
    "user2": {"project_alpha": 1, "project_beta": 2, "shared_lib": 1, "data_science": 1, "devops": 0, "test-file-permission": 1, "previewURL": 1},
    "user3": {"project_alpha": 1, "project_beta": 1, "shared_lib": 2, "data_science": 0, "devops": 0, "test-file-permission": 1, "previewURL": 1},
    "user4": {"project_alpha": 1, "project_beta": 1, "shared_lib": 1, "data_science": 2, "devops": 0, "test-file-permission": 1, "previewURL": 1},
    "user5": {"project_alpha": 1, "project_beta": 1, "shared_lib": 1, "data_science": 1, "devops": 2, "test-file-permission": 1, "previewURL": 1},
}

# 文件级权限覆盖: { 相对路径 → { username: permission } }
# 用于 test-file-permission 目录，模拟细粒度文件权限场景
FILE_PERMISSIONS: dict[str, dict[str, int]] = {
    "test-file-permission/public.txt":       {"user1": 1, "user2": 1, "user3": 1, "user4": 1, "user5": 1},
    "test-file-permission/user1_only.txt":    {"user1": 1},
    "test-file-permission/user1_rw.txt":      {"user1": 2},
    "test-file-permission/user12_shared.txt": {"user1": 1, "user2": 1},
    "test-file-permission/group_a.txt":       {"user1": 1, "user2": 1, "user3": 1},
    "test-file-permission/group_b.txt":       {"user3": 1, "user4": 1, "user5": 1},
    "test-file-permission/nobody.txt":        {},
    "test-file-permission/admin_only.txt":    {"user5": 2},
}

# ── perm_edges：权限同步用例的「异常/边界」静态夹具 ──────────────────
# 与 FILE_PERMISSIONS 的 {username: 权限数字} 不同，这里直接给「外部接口原样返回
# 的 permissions 列表」，因此可以表达：非法值（3/0/6/7/越界/非数字）、同主体多档、
# groupId/orgId 主体、外部下发 OwnerRoleVal(4294967295)、条目缺字段、
# 以及 None = 该节点**不返回** permissions 键（外部未表态）。
EDGE_PERMISSIONS: dict[str, Optional[list[dict]]] = {
    # 顶级目录与中间目录：给固定非空权限，避免整棵子树被误判为「外部空列表」
    "perm_edges": [{"username": "user5", "permission": 1}],
    "perm_edges/invalid": [{"username": "user5", "permission": 1}],
    "perm_edges/subjects": [{"username": "user5", "permission": 1}],
    "perm_edges/missing": [{"username": "user5", "permission": 1}],
    "perm_edges/empty": [{"username": "user5", "permission": 1}],
    "perm_edges/mutable": [{"username": "user5", "permission": 1}],
    # 继承态子树：子节点/中间目录均为空列表 → 继承父级有效权限（116~123 用）
    "perm_edges/mutable/inherit_tree": [{"username": "user1", "permission": 4}],
    "perm_edges/mutable/inherit_tree/child_a.txt": [],
    "perm_edges/mutable/inherit_tree/nested": [],
    "perm_edges/mutable/inherit_tree/nested/child_b.txt": [],
    "perm_edges/mutable/inherit_tree/independent.txt": [{"username": "user3", "permission": 4}],
    # 非法 permission 值族
    "perm_edges/invalid/perm3.txt": [{"username": "user1", "permission": 3}],
    "perm_edges/invalid/perm0.txt": [{"username": "user1", "permission": 0}],
    "perm_edges/invalid/perm6.txt": [{"username": "user1", "permission": 6}],
    "perm_edges/invalid/perm7.txt": [{"username": "user1", "permission": 7}],
    "perm_edges/invalid/perm99.txt": [{"username": "user1", "permission": 99}],
    "perm_edges/invalid/perm_str.txt": [{"username": "user1", "permission": "read"}],
    # 同节点「一条非法 + 其余合法」
    "perm_edges/invalid/mixed.txt": [
        {"username": "user1", "permission": 1},
        {"username": "user2", "permission": 7},
        {"username": "user3", "permission": 4},
    ],
    # 同节点「全部非法」
    "perm_edges/invalid/all_invalid.txt": [
        {"username": "user1", "permission": 3},
        {"username": "user2", "permission": 0},
    ],
    # 同主体多档（取最高档）
    "perm_edges/subjects/duplicate.txt": [
        {"username": "user1", "permission": 1},
        {"username": "user1", "permission": 2},
    ],
    "perm_edges/subjects/dup_owner.txt": [
        {"username": "user1", "permission": 2},
        {"username": "user1", "permission": 4294967295},
    ],
    "perm_edges/subjects/dup_read_owner.txt": [
        {"username": "user1", "permission": 4},
        {"username": "user1", "permission": 4294967295},
    ],
    # 组 / 组织主体（外部接口原样返回，FastGPT 侧是否接受由产品决定）
    "perm_edges/subjects/group.txt": [
        {"username": "user1", "permission": 4},
        {"groupId": "g-alpha", "permission": 1},
    ],
    "perm_edges/subjects/org.txt": [
        {"username": "user1", "permission": 4},
        {"orgId": "o-alpha", "permission": 1},
    ],
    "perm_edges/subjects/group_dup.txt": [
        {"groupId": "g-alpha", "permission": 1},
        {"groupId": "g-alpha", "permission": 2},
    ],
    # 外部下发 OwnerRoleVal
    "perm_edges/subjects/external_owner.txt": [
        {"username": "user1", "permission": 4},
        {"username": "user2", "permission": 4294967295},
    ],
    "perm_edges/subjects/owner_only.txt": [
        {"username": "user2", "permission": 4294967295},
    ],
    # 条目缺字段：无主体 / 无 permission
    "perm_edges/missing/no_subject.txt": [{"permission": 1}],
    "perm_edges/missing/no_permission.txt": [{"username": "user1"}],
    # 整个节点不返回 permissions 键（外部未表态）
    "perm_edges/missing/no_permissions.txt": None,
    # 整棵子树均不返回 permissions 键（008/011/012「全部采样文件无权限清单」）
    "perm_edges/missing_all": None,
    "perm_edges/missing_all/only_missing.txt": None,
    # 空列表父文件夹 + 有后代（094/095）
    "perm_edges/empty/empty_folder": [],
    "perm_edges/empty/empty_folder/child_read.txt": [{"username": "user1", "permission": 4}],
    "perm_edges/empty/empty_folder/nested": [{"username": "user2", "permission": 4}],
    "perm_edges/empty/empty_folder/nested/grandchild.txt": [{"username": "user2", "permission": 4}],
    # 空列表文件（278）
    "perm_edges/empty/empty_file.txt": [],
    # 可变权限子树（116~125 的第二轮外部快照，经 __admin/permissions 改写）
    "perm_edges/mutable/folder": [{"username": "user1", "permission": 4}],
    "perm_edges/mutable/folder/inherit_child.txt": [{"username": "user1", "permission": 4}],
    "perm_edges/mutable/folder/independent_child.txt": [{"username": "user3", "permission": 4}],
    "perm_edges/mutable/folder/nested": [{"username": "user1", "permission": 4}],
    "perm_edges/mutable/folder/nested/grandchild.txt": [{"username": "user1", "permission": 4}],
    "perm_edges/mutable/node.txt": [{"username": "user1", "permission": 4}],
    # type=file 但 hasChild=true（157 file#dir 根）
    "perm_edges/file_with_child.txt": [{"username": "user1", "permission": 1}],
}

# type=file 节点仍返回 hasChild=true 的路径（模拟文件下挂子目录的源端）
HAS_CHILD_OVERRIDE: set[str] = {"perm_edges/file_with_child.txt"}

# previewURL 目录下的文件不返回 content，而是返回「外部地址前缀 + 文件名」拼成的 previewUrl
PREVIEW_FILES: list[str] = [
    "checklist.xlsx",
    "CAPA计划1.docx",
    "百度字节阿里数据库简单测评.pdf",
]

STRUCTURE: dict = {
    # 根层文本夹具（extkb 用例「源端根目录有可导入文件」假设）与 __admin 变更类用例
    # 专属子树（每用例一个 sXXX 子目录，并发互踩隔离）；"" 键=根层文件（_create_files 口径）
    "": ["extkb-root-note.md", "extkb-root-readme.md", "extkb-root-guide.md"],
    "extkb_mut": {
        "s010": ["a.md", "b.md"],
        "s026": ["a.md", "b.md"],
        "s014": ["a.md", "b.md"],
    },
    "project_alpha": {
        "src": {
            "services": ["user_service.py", "file_service.py", "email_service.py"],
            "tests": ["test_main.py", "test_auth.py", "test_utils.py", "test_models.py"],
            "": ["main.py", "utils.py", "config.py", "database.py",
                 "auth.py", "models.py", "schemas.py", "api_v1.py",
                 "api_v2.py", "middleware.py", "constants.py", "exceptions.py"],
        },
        "docs": {"": ["README.md", "CHANGELOG.md", "ARCHITECTURE.md", "API.md", "DEPLOY.md"]},
        "config": {"": ["dev.yaml", "prod.yaml", "staging.yaml"]},
        "scripts": {"": ["deploy.sh", "backup.sh", "migrate.sh"]},
    },
    "project_beta": {
        "frontend": {
            "components": {
                "widgets": ["DatePicker.jsx", "Dropdown.jsx", "Tooltip.jsx"],
                "": ["Header.jsx", "Sidebar.jsx", "Dashboard.jsx", "Settings.jsx",
                     "Modal.jsx", "Table.jsx", "Form.jsx", "Chart.jsx", "Footer.jsx"],
            },
            "pages": ["Login.jsx", "Home.jsx", "Profile.jsx", "NotFound.jsx"],
            "": ["index.html", "app.js", "styles.css", "package.json"],
        },
        "assets": {
            "images": ["logo.png", "banner.jpg", "favicon.ico", "bg.svg", "icon_set.svg"],
            "fonts": ["roboto.woff2", "inter.woff2", "mono.ttf"],
        },
        "public": {"": ["robots.txt", "sitemap.xml", "manifest.json"]},
    },
    "shared_lib": {
        "common": {"": ["types.ts", "helpers.ts", "validators.ts", "formatters.ts", "constants.ts"]},
        "hooks": {"": ["useAuth.ts", "useFetch.ts", "useDebounce.ts", "useLocalStorage.ts"]},
        "i18n": {
            "legacy": ["en_v1.json", "zh_v1.json"],
            "": ["en.json", "zh.json", "ja.json", "ko.json", "fr.json", "de.json"],
        },
    },
    "data_science": {
        "notebooks": {"": ["eda.ipynb", "model_training.ipynb", "evaluation.ipynb", "preprocessing.ipynb"]},
        "data": {"": ["train.csv", "test.csv", "sample.csv", "features.parquet"]},
        "models": {"": ["v1.pkl", "v2.onnx", "scaler.pkl", "encoder.pkl"]},
        "reports": {"": ["q1_report.pdf", "q2_report.pdf", "final_summary.pdf"]},
        "dashboards": {"": ["metrics.json", "kpi_dashboard.json", "monitoring.json"]},
    },
    "devops": {
        "k8s": {"": ["deployment.yaml", "service.yaml", "ingress.yaml", "configmap.yaml", "hpa.yaml"]},
        "docker": {"": ["Dockerfile.app", "Dockerfile.worker", "docker-compose.yaml"]},
        "terraform": {"": ["main.tf", "variables.tf", "outputs.tf", "providers.tf"]},
        "CI": {"": [".gitlab-ci.yml", "Jenkinsfile", ".github_dependabot.yml"]},
        "monitoring": {"": ["prometheus.yaml", "grafana_dashboard.json", "alert_rules.yaml"]},
    },
    "test-file-permission": {
        "": [
            "public.txt",         # 所有用户可读
            "user1_only.txt",     # 仅 user1 可读
            "user1_rw.txt",       # 仅 user1 读写
            "user12_shared.txt",  # user1+user2 可读
            "group_a.txt",        # user1+user2+user3 可读
            "group_b.txt",        # user3+user4+user5 可读
            "nobody.txt",         # 无人可访问
            "admin_only.txt",     # 仅 user5 读写
        ],
    },
    "previewURL": {
        "": PREVIEW_FILES,
    },
    # 权限同步边界夹具（权限值本身见 EDGE_PERMISSIONS，这里只定义文件树形状）
    "perm_edges": {
        "invalid": {
            "": ["perm3.txt", "perm0.txt", "perm6.txt", "perm7.txt",
                 "perm99.txt", "perm_str.txt", "mixed.txt", "all_invalid.txt"],
        },
        "subjects": {
            "": ["duplicate.txt", "dup_owner.txt", "dup_read_owner.txt",
                 "group.txt", "org.txt", "group_dup.txt",
                 "external_owner.txt", "owner_only.txt"],
        },
        "missing": {
            "": ["no_permissions.txt", "no_subject.txt", "no_permission.txt"],
        },
        "missing_all": {
            "": ["only_missing.txt"],
        },
        "empty": {
            "empty_folder": {
                "": ["child_read.txt"],
                "nested": ["grandchild.txt"],
            },
            "": ["empty_file.txt"],
        },
        "mutable": {
            "folder": {
                "": ["inherit_child.txt", "independent_child.txt"],
                "nested": ["grandchild.txt"],
            },
            "inherit_tree": {
                "": ["child_a.txt", "independent.txt"],
                "nested": ["child_b.txt"],
            },
            "": ["node.txt"],
        },
        "": ["file_with_child.txt"],
    },
}

# ══════════════════════════════════════════════════════════════════════
# 运行时全局状态（由 create_app 在启动时注入）
# ══════════════════════════════════════════════════════════════════════

_DATA_ROOT: Path = Path(".")        # 演示文件树根目录（--data-dir）
_AUTH_TOKEN: str = "test123"        # Bearer token（--auth-token）
_BASE_PATH: str = ""                # FastGPT basePath（--base-path）
DEFAULT_PREVIEW_URL_BASE = "http://10.57.1.91:9998"  # previewURL 外部地址前缀（单一默认值）
_PREVIEW_URL_BASE: str = DEFAULT_PREVIEW_URL_BASE

AUTH_USER = "default"               # 持 token 的调用方身份；给所有目录只读权限

# ══════════════════════════════════════════════════════════════════════
# 调用留痕：进程内环形缓冲（最近 200 条）+ 路径计数
# ══════════════════════════════════════════════════════════════════════

_RING_MAX = 200
_ring: deque[dict] = deque(maxlen=_RING_MAX)
_ring_lock = threading.Lock()
# counts 的键同样必须有界：环缓冲封顶 200 条，计数却按原始请求路径累积。
# 而 /api/v1/raw/{path:path} 是每个文件一个键、404 扫描是每个路径一个键，
# 不封顶 /log 响应就无界增长（平台后端以 timeout=3 拉它，会被拖垮）。
# 超出上限的路径统一计入 _REQ_OTHER_KEY，故 len(_req_counter) <= _REQ_MAX_KEYS。
_REQ_MAX_KEYS = 100
_REQ_OTHER_KEY = "(other)"
_req_counter: dict[str, int] = defaultdict(int)


def _log_call(endpoint: str, params: Any, status: Any, resp_preview: str = "") -> None:
    """记一条调用留痕。任何序列化异常都降级，绝不因留痕失败影响请求。"""
    try:
        p = json.dumps(params, ensure_ascii=False)[:500]
    except Exception:
        p = str(params)[:500]
    with _ring_lock:
        _ring.append({
            "ts": time.strftime("%Y-%m-%d %H:%M:%S"),
            "src": "file",
            "endpoint": endpoint,
            "params": p,
            "status": status,
            "resp_preview": str(resp_preview or "")[:300],
        })


def _log_snapshot() -> dict:
    with _ring_lock:
        entries = list(_ring)
    return {"entries": entries, "counts": dict(_req_counter), "total": sum(_req_counter.values())}


def path_to_id(rel: str) -> str:
    """路径 → 24 位 hex ID（匹配 FastGPT ParentIdSchema /^([0-9a-fA-F]{24})?$/）。"""
    return hashlib.md5(rel.encode()).hexdigest()[:24]


_all_paths_cache: Optional[list[str]] = None


def _all_paths() -> list[str]:
    """数据根下全部相对路径（含顶级目录）。带缓存，供 id 反查。

    一律用 POSIX 分隔符（as_posix）：id 与 FILE_PERMISSIONS 的键都写死为 '/'，
    若跟随平台分隔符，Windows 上文件级权限查表会全部落空并静默降级为目录级。
    """
    global _all_paths_cache
    if _all_paths_cache is None:
        paths: list[str] = []
        for item in _DATA_ROOT.rglob("*"):
            if item.is_file() or item.is_dir():
                paths.append(item.relative_to(_DATA_ROOT).as_posix())
        # rglob 已含顶级目录；这里只兜底「树尚未生成」的空目录场景，故去重
        for d in DIRS:
            if d not in paths:
                paths.append(d)
        _all_paths_cache = paths
    return _all_paths_cache


def invalidate_cache() -> None:
    global _all_paths_cache
    _all_paths_cache = None


def id_to_rel(raw_id: str) -> str:
    """从 24 位 hex ID 反查相对路径；查不到返回空串。"""
    for p in _all_paths():
        if path_to_id(p) == raw_id:
            return p
    return ""


def resolve_path(rel: str) -> Path:
    """安全拼接路径，防止目录穿越。越过数据根一律 403。"""
    if rel in ("", "/", "."):
        return _DATA_ROOT
    root = _DATA_ROOT.resolve()
    full = (_DATA_ROOT / Path(rel)).resolve()
    # 必须用路径包含判断，不能用字符串前缀：后者可被「同级同前缀」目录绕过，
    # 例如 root=/x/files 时 /x/files_evil/secret.txt 的字符串前缀同样成立。
    try:
        inside = full.is_relative_to(root)
    except AttributeError:  # Python 3.8 及更早（部署机 3.7）没有 is_relative_to
        inside = full == root or root in full.parents
    if not inside:
        raise HTTPException(status_code=403, detail="Forbidden")
    return full


def count_files(root: Path) -> int:
    return sum(1 for f in root.rglob("*") if f.is_file())


def _write_file(fpath: Path) -> None:
    """写入演示文件：文件「大小」与 mtime 由路径 md5 播种，跨重启复现；
    正文用随机 hex 拼体积（每次重建不同——无消费方比对内容，仅供 FastGPT 解析）。"""
    fpath.parent.mkdir(parents=True, exist_ok=True)
    seed = int(hashlib.md5(str(fpath).encode()).hexdigest()[:8], 16)
    rng = random.Random(seed)
    size = rng.randint(512, 4096)
    ext = fpath.suffix.lower()

    if ext in (".py", ".ts", ".tsx", ".js", ".jsx", ".sh", ".tf", ".yaml", ".yml"):
        lines = [f"# File: {fpath.name}\n"]
        while len("\n".join(lines)) < size:
            lines.append(f"# L{len(lines):04d}: {secrets.token_hex(rng.randint(4, 12))}")
        content = "\n".join(lines).encode()[:size]
    elif ext == ".json":
        obj = {f"k_{i}": secrets.token_hex(8) for i in range(min(size // 45, 40))}
        content = json.dumps(obj, indent=2).encode()[:size]
    elif ext in (".md", ".txt", ".csv"):
        lines = [f"# {fpath.stem.replace('_', ' ').title()}\n"]
        for i in range(min(size // 50, 80)):
            lines.append(f"L{i+1:04d}: {secrets.token_hex(rng.randint(2, 8))}")
        content = "\n".join(lines).encode()[:size]
    elif ext in (".xml", ".svg", ".html"):
        tag = fpath.stem
        items = "\n".join(f"  <item id='{i}'>{secrets.token_hex(6)}</item>"
                          for i in range(min(size // 60, 25)))
        content = f"<{tag}>\n{items}\n</{tag}>".encode()[:size]
    else:
        content = secrets.token_bytes(size)

    fpath.write_bytes(content)
    # mtime 由 seed 派生，落在约 2023-11 起的一年内，使 updateTime 看起来合理且可复现。
    # 注意 createTime 用 st_ctime，Linux 上受 os.utime 影响、Windows 上是重建时刻，故不可复现。
    mtime = 1_700_000_000 + seed % 100_000_000
    os.utime(fpath, (mtime, mtime))


def _create_files(base: Path, spec: dict) -> None:
    """按 STRUCTURE 递归创建目录与文件。"""
    for name, content in spec.items():
        if name == "":
            for fname in content:
                _write_file(base / fname)
        elif isinstance(content, list):
            subdir = base / name
            subdir.mkdir(parents=True, exist_ok=True)
            for fname in content:
                _write_file(subdir / fname)
        elif isinstance(content, dict):
            subdir = base / name
            subdir.mkdir(parents=True, exist_ok=True)
            _create_files(subdir, content)


def build_demo_tree() -> None:
    """清空并重建演示文件树（每次启动重建：目录结构、文件数与文件大小/mtime 确定，正文随机）。"""
    root = _DATA_ROOT
    if root.exists():
        shutil.rmtree(root)
    root.mkdir(parents=True, exist_ok=True)
    _create_files(root, STRUCTURE)
    invalidate_cache()
    print(f"[mock-file] 演示文件树就绪：{count_files(root)} 个文件 @ {root}", flush=True)


def preview_url_for(name: str) -> str:
    return f"{_PREVIEW_URL_BASE.rstrip('/')}/{name}"


# ══════════════════════════════════════════════════════════════════════
# __admin 源端构造 overlay：remove/rewrite 只改视图不动磁盘，reset 清 overlay
# ══════════════════════════════════════════════════════════════════════

_admin_lock = threading.Lock()
_removed_rels: set[str] = set()                 # 被「源端删除」的相对路径（含子树）
_content_overrides: dict[str, tuple[str, str]] = {}   # rel -> (content, iso updateTime)
# __admin/permissions 改写的外部权限快照：rel -> permissions 列表（None=不返回该键）
_runtime_permissions: dict[str, Optional[list[dict]]] = {}


def _is_removed(rel: str) -> bool:
    """rel 自身或任一祖先目录处于源端删除态。"""
    cur = Path(rel)
    while True:
        if cur.as_posix() in _removed_rels:
            return True
        if cur.parent == cur:
            return False
        cur = cur.parent


# ══════════════════════════════════════════════════════════════════════
# 权限与鉴权
# ══════════════════════════════════════════════════════════════════════

# 持 token 的调用方（default）获得所有目录只读权限
PERM_MATRIX[AUTH_USER] = {d: 1 for d in DIRS}


def get_username(request: Request) -> str:
    """校验 Authorization: Bearer <token>。缺/错一律 401（并留痕便于排查）。"""
    auth = request.headers.get("Authorization", "")
    if auth == f"Bearer {_AUTH_TOKEN}":
        return AUTH_USER
    # endpoint 口径必须与各 handler 一致（"METHOD /path"）：否则前端按 endpoint 分组时，
    # 同一次调用的 401 与后续成功会分进两个桶。params 带上 query —— 401 多半是 id/basePath 配错。
    _log_call(f"{request.method} {request.url.path}", dict(request.query_params),
              401, "无/错 Authorization")
    raise HTTPException(status_code=401, detail="Unauthorized")


def _get_permissions_for(rel: str) -> Optional[list[dict]]:
    """取路径的权限列表 [{username|groupId|orgId, permission}]。

    返回 None 表示该节点**不返回** ``permissions`` 键（外部未表态）。
    优先级：__admin/permissions 运行时改写 > perm_edges 边界夹具 > 文件级 > 目录级。
    """
    if rel in _runtime_permissions:
        value = _runtime_permissions[rel]
        return None if value is None else [dict(item) for item in value]
    if rel in EDGE_PERMISSIONS:
        value = EDGE_PERMISSIONS[rel]
        return None if value is None else [dict(item) for item in value]
    if rel in FILE_PERMISSIONS:
        return [{"username": u, "permission": p}
                for u, p in FILE_PERMISSIONS[rel].items() if p > 0]
    top = Path(rel).parts[0] if Path(rel).parts else ""
    return [{"username": u, "permission": matrix.get(top, 0)}
            for u, matrix in PERM_MATRIX.items()
            if matrix.get(top, 0) > 0]


def _file_to_item(fpath: Path, username: str) -> dict:
    """文件/目录 → FastGPT APIFileItem。"""
    # rel / parent_rel 统一 POSIX 分隔符，与 _all_paths() 的 id 口径一致（同 _all_paths 注释）
    rel = fpath.relative_to(_DATA_ROOT).as_posix()
    stat = fpath.stat()
    is_dir = fpath.is_dir()
    parent_rel = Path(rel).parent.as_posix()
    # __admin/rewrite 的内容变化要显式前移 updateTime，平台同步按时间戳判定「变化文件」
    update_time = _content_overrides[rel][1] if rel in _content_overrides else \
        datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat()
    item = {
        "id": path_to_id(rel),
        "parentId": (path_to_id(parent_rel)
                     if parent_rel and parent_rel != "." else (_BASE_PATH or None)),
        "name": fpath.name,
        "type": "folder" if is_dir else "file",
        "updateTime": update_time,
        "createTime": datetime.fromtimestamp(stat.st_ctime, tz=timezone.utc).isoformat(),
        "hasChild": (rel in HAS_CHILD_OVERRIDE) or (is_dir and any(fpath.iterdir())),
    }
    permissions = _get_permissions_for(rel)
    # None = 外部未表态：连键都不返回，供「字段缺失」用例构造前置
    if permissions is not None:
        item["permissions"] = permissions
    return item


# ══════════════════════════════════════════════════════════════════════
# FastAPI 应用
# ══════════════════════════════════════════════════════════════════════


class ListFilesBody(BaseModel):
    searchKey: Optional[str] = None
    parentId: Optional[str] = None


class AdminNodeBody(BaseModel):
    """__admin/remove|rewrite 请求体（与自建 mock 的 {id[, content]} 对齐）。

    必须定义在模块级：本文件开了 `from __future__ import annotations`，
    create_app 内的局部类注解会被 FastAPI 当成 query 参数解析。
    """
    id: str
    content: Optional[str] = None


class AdminPermissionsBody(BaseModel):
    """__admin/permissions 请求体。

    - permissions 给列表 → 该节点外部权限快照整体替换为该列表；
    - permissions 给 [] → 外部空列表；
    - omit=True → 该节点不再返回 permissions 键（外部未表态）。
    """
    id: str
    # 用 typing.List/Dict 而非内置泛型：部署机 Python 3.7 下 pydantic 会 eval 注解，
    # `list[dict]` 在 3.7 运行时不支持（TypeError: 'type' object is not subscriptable）。
    permissions: Optional[List[Dict[str, Any]]] = None
    omit: bool = False


def create_app(data_dir: str,
               auth_token: str,
               base_path: str = "",
               preview_url_base: str = DEFAULT_PREVIEW_URL_BASE) -> FastAPI:
    """构建应用。全局状态在此注入，故 uvicorn 必须传 app 对象而非字符串引用
    （规避「__main__ 与模块名两份全局态」问题，同 mock_tool_server.py）。"""
    global _DATA_ROOT, _AUTH_TOKEN, _BASE_PATH, _PREVIEW_URL_BASE
    # data_dir 为空会让 resolve() 落到 cwd，而 build_demo_tree 会 rmtree 它——
    # 即「清空并重建」会删掉整个工作目录。宁可直接拒绝。
    if not str(data_dir).strip():
        raise RuntimeError("data_dir 不能为空")
    _DATA_ROOT = Path(data_dir).resolve()
    _AUTH_TOKEN = auth_token
    _BASE_PATH = base_path
    _PREVIEW_URL_BASE = preview_url_base
    # 路径缓存是 _DATA_ROOT 的函数：换根就必须失效，不能依赖「lifespan 稍后会重建」
    # 这个调用顺序。否则未走 lifespan 的调用方（TestClient 不 with、调试脚本、同进程第二
    # 个 app）会拿着旧根的缓存查 id。
    invalidate_cache()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        build_demo_tree()
        yield

    app = FastAPI(title=_SERVICE, version=_VERSION, lifespan=lifespan)

    @app.middleware("http")
    async def _access_log(request: Request, call_next):
        path = request.url.path
        # 已知路径正常累加；未见过的路径只在未达上限时开新键，否则并入 other 桶（见 _REQ_MAX_KEYS）
        if path in _req_counter:
            _req_counter[path] += 1
        elif len(_req_counter) < _REQ_MAX_KEYS - 1:
            _req_counter[path] = 1
        else:
            _req_counter[_REQ_OTHER_KEY] = _req_counter.get(_REQ_OTHER_KEY, 0) + 1
        start = time.monotonic()
        try:
            response = await call_next(request)
        except Exception as exc:
            print(f"[ERROR] {request.method} {path} - {exc}", flush=True)
            raise
        elapsed = int((time.monotonic() - start) * 1000)
        print(f"{request.method} {path} {response.status_code} {elapsed}ms", flush=True)
        return response

    # ── 就绪/兼容健康检查（不走鉴权，mock_manager 与运维用） ──
    @app.get("/health")
    async def health():
        return {"status": "ok", "service": _SERVICE, "base_path": _BASE_PATH}

    @app.get("/api/health")
    async def api_health():
        return {"status": "ok", "file_count": count_files(_DATA_ROOT)}

    @app.get("/log")
    async def log():
        return _log_snapshot()

    @app.get("/config")
    async def config():
        return {
            "service": _SERVICE,
            "version": _VERSION,
            "base_path": _BASE_PATH,
            "auth_token": _AUTH_TOKEN,
            "preview_url_base": _PREVIEW_URL_BASE,
            "file_count": count_files(_DATA_ROOT),
            "endpoints": [
                "POST /v1/file/list",
                "GET  /v1/file/detail?id=",
                "GET  /v1/file/content?id=",
                "GET  /v1/file/read?id=",
                "GET  /api/v1/raw/{path}",
                "POST /__admin/reset",
                "POST /__admin/remove {id}",
                "POST /__admin/rewrite {id, content}",
                "POST /__admin/permissions {id, permissions|omit}",
            ],
        }

    # ══ POST /v1/file/list —— 列出目录内容 ══
    @app.post("/v1/file/list")
    def api_list_files(body: ListFilesBody, request: Request):
        username = get_username(request)
        parent_id = body.parentId

        # 首屏：不传 parentId，或传的正是 basePath → 看数据根
        if not parent_id or parent_id == _BASE_PATH:
            target_dir = _DATA_ROOT
        else:
            rel = id_to_rel(parent_id)
            if not rel:
                _log_call("POST /v1/file/list", {"parentId": parent_id, "searchKey": body.searchKey}, 200, "0 items")
                return {"success": True, "message": "ok", "data": []}
            target_dir = resolve_path(rel)

        # 两个分支共用同一道守卫：数据根被外部删掉时首屏也不该 500，
        # 应和「parentId 指向不存在的目录」表现一致（返回空列表）。
        if not target_dir.exists() or not target_dir.is_dir():
            _log_call("POST /v1/file/list", {"parentId": parent_id, "searchKey": body.searchKey}, 200, "0 items")
            return {"success": True, "message": "ok", "data": []}

        items = []
        for entry in sorted(target_dir.iterdir(),
                            key=lambda e: (not e.is_dir(), e.name.lower())):
            rel = entry.relative_to(_DATA_ROOT).as_posix()
            parts = Path(rel).parts
            top = parts[0] if len(parts) > 1 else ""
            # 调用方无该顶级目录权限 → 不列出；根层文件（无顶级目录）恒可见
            if top and PERM_MATRIX.get(username, {}).get(top, 0) == 0:
                continue
            # __admin/remove 模拟源端删除：节点（连子树）从列表消失
            if _is_removed(rel):
                continue
            if body.searchKey and body.searchKey.lower() not in entry.name.lower():
                continue
            items.append(_file_to_item(entry, username))

        _log_call("POST /v1/file/list", {"parentId": parent_id, "searchKey": body.searchKey}, 200, f"{len(items)} items")
        return {"success": True, "message": "ok", "data": items}

    # ══ GET /v1/file/detail —— 文件/文件夹详情 ══
    @app.get("/v1/file/detail")
    def api_file_detail(request: Request, id: str = Query(...)):
        username = get_username(request)
        rel = id_to_rel(id)
        if not rel:
            _log_call("GET /v1/file/detail", {"id": id}, 404, "File not found")
            return {"success": False, "message": "File not found", "data": None}
        fpath = resolve_path(rel)
        if not fpath.exists() or _is_removed(rel):
            _log_call("GET /v1/file/detail", {"id": id}, 404, "File not found")
            return {"success": False, "message": "File not found", "data": None}
        item = _file_to_item(fpath, username)
        item["rawId"] = item["id"]
        _log_call("GET /v1/file/detail", {"id": id}, 200, fpath.name)
        return {"success": True, "message": "ok", "data": item}

    # ══ GET /v1/file/content —— 文件内容（或 previewUrl） ══
    @app.get("/v1/file/content")
    def api_file_content(request: Request, id: str = Query(...)):
        get_username(request)   # 本端点只校验，不消费调用方身份（permissions 由 detail 透出）
        rel = id_to_rel(id)
        if not rel:
            _log_call("GET /v1/file/content", {"id": id}, 404, "File not found")
            return {"success": False, "message": "File not found", "data": None}
        fpath = resolve_path(rel)
        if not fpath.exists() or not fpath.is_file() or _is_removed(rel):
            _log_call("GET /v1/file/content", {"id": id}, 404, "File not found")
            return {"success": False, "message": "File not found", "data": None}

        # __admin/rewrite 的内容变化：回读新内容；title 保持文件名（平台把 title 用作
        # 内容重建的集合名，不能写成节点 id 导致集合漂移改名）
        if rel in _content_overrides:
            _log_call("GET /v1/file/content", {"id": id}, 200, fpath.name + " (rewritten)")
            return {"success": True, "message": "ok",
                    "data": {"title": fpath.name, "content": _content_overrides[rel][0]}}

        # previewURL 目录：不返回文本，返回外部 previewUrl
        if Path(rel).parts[0] == "previewURL":
            _log_call("GET /v1/file/content", {"id": id}, 200, "previewUrl:" + fpath.name)
            return {"success": True, "message": "ok",
                    "data": {"title": fpath.name, "previewUrl": preview_url_for(fpath.name)}}

        try:
            raw = fpath.read_bytes()
            try:
                content = raw.decode("utf-8")
            except UnicodeDecodeError:
                content = raw.decode("latin-1")
        except Exception as e:
            # 不吞原因：权限不足、以及 exists() 与 read_bytes() 之间文件被删（TOCTOU）
            # 都落到这里；客户端只看到笼统 message，服务端不留痕就无从定位。
            print(f"[mock-file] content 读取失败 {rel}: {e!r}", flush=True)
            _log_call("GET /v1/file/content", {"id": id}, 500, f"读取失败: {e!r}")
            return {"success": False, "message": "Failed to read file", "data": None}

        _log_call("GET /v1/file/content", {"id": id}, 200, fpath.name)
        return {"success": True, "message": "ok",
                "data": {"title": fpath.name, "content": content}}

    # ══ GET /v1/file/read —— 文件下载 URL（相对路径） ══
    @app.get("/v1/file/read")
    def api_file_read(request: Request, id: str = Query(...)):
        get_username(request)
        rel = id_to_rel(id)
        if not rel:
            _log_call("GET /v1/file/read", {"id": id}, 404, "File not found")
            return {"success": False, "message": "File not found", "data": None}
        fpath = resolve_path(rel)
        if not fpath.exists() or not fpath.is_file() or _is_removed(rel):
            _log_call("GET /v1/file/read", {"id": id}, 404, "File not found")
            return {"success": False, "message": "File not found", "data": None}
        # 返回相对路径即可：FastGPT 侧会把非绝对 URL 解析到 apiServer.baseUrl 上
        # （见 FastGPT packages/service/.../apiDataset/custom/api.ts 的 getFilePreviewUrl
        #   消费方 projects/app/src/pages/api/core/dataset/collection/read.ts）
        _log_call("GET /v1/file/read", {"id": id}, 200, rel)
        return {"success": True, "message": "ok", "data": {"url": f"/api/v1/raw/{rel}"}}

    # ══ GET /api/v1/raw/{path} —— 原始文件下载（二进制，不包 JSON） ══
    @app.get("/api/v1/raw/{path:path}")
    def raw_download(path: str, request: Request):
        get_username(request)
        fpath = resolve_path(path)
        if not fpath.exists() or not fpath.is_file() or _is_removed(path):
            _log_call("GET /api/v1/raw", {"path": path}, 404, "File not found")
            raise HTTPException(status_code=404)
        _log_call("GET /api/v1/raw", {"path": path}, 200, fpath.name)
        return FileResponse(fpath, filename=fpath.name)

    # ══ __admin/* —— 源端构造（extkb 系统级用例的变更/删除夹具通道）══
    # 响应契约与 testclaw-fastgpt tools/mock_api_dataset_source.py 对齐：
    # remove → data.removed；rewrite → data.rewritten（缺失节点同自建 mock 报 success=False）；
    # reset → data.reset。remove/rewrite 只写 overlay 不动磁盘，reset 清 overlay 即恢复。

    @app.post("/__admin/reset")
    def admin_reset(request: Request):
        get_username(request)
        with _admin_lock:
            _removed_rels.clear()
            _content_overrides.clear()
            _runtime_permissions.clear()
        _log_call("POST /__admin/reset", {}, 200, "overlays cleared")
        return {"success": True, "message": "ok", "data": {"reset": True}}

    @app.post("/__admin/remove")
    def admin_remove(body: AdminNodeBody, request: Request):
        get_username(request)
        rel = id_to_rel(body.id) or body.id
        fpath = resolve_path(rel) if rel else None
        exists = bool(rel) and fpath is not None and fpath.exists() and not _is_removed(rel)
        if exists:
            with _admin_lock:
                _removed_rels.add(Path(rel).as_posix())
                # 源端删除后其子树的 rewrite overlay 一并作废，避免删除又回读到旧改写
                for key in [k for k in _content_overrides if _is_removed(k)]:
                    _content_overrides.pop(key, None)
        _log_call("POST /__admin/remove", {"id": body.id}, 200, f"removed={exists}")
        return {"success": True, "message": "ok", "data": {"removed": exists}}

    @app.post("/__admin/rewrite")
    def admin_rewrite(body: AdminNodeBody, request: Request):
        get_username(request)
        rel = id_to_rel(body.id) or body.id
        fpath = resolve_path(rel) if rel else None
        ok = (bool(rel) and fpath is not None and fpath.exists()
              and fpath.is_file() and not _is_removed(rel) and body.content is not None)
        if not ok:
            _log_call("POST /__admin/rewrite", {"id": body.id}, 404, "File not found")
            return {"success": False, "message": "File not found", "data": None}
        ts = datetime.now(timezone.utc).isoformat()
        with _admin_lock:
            _content_overrides[Path(rel).as_posix()] = (body.content, ts)
        _log_call("POST /__admin/rewrite", {"id": body.id}, 200, "rewritten=True")
        return {"success": True, "message": "ok", "data": {"rewritten": True}}

    @app.post("/__admin/permissions")
    def admin_permissions(body: AdminPermissionsBody, request: Request):
        get_username(request)
        rel = id_to_rel(body.id) or body.id
        fpath = resolve_path(rel) if rel else None
        ok = bool(rel) and fpath is not None and fpath.exists() and not _is_removed(rel)
        if not ok:
            _log_call("POST /__admin/permissions", {"id": body.id}, 404, "File not found")
            return {"success": False, "message": "File not found", "data": None}
        value = None if body.omit else [dict(item) for item in (body.permissions or [])]
        with _admin_lock:
            _runtime_permissions[Path(rel).as_posix()] = value
        preview = "omitted" if body.omit else f"{len(value or [])} items"
        _log_call("POST /__admin/permissions", {"id": body.id}, 200,
                  f"permissions updated ({preview})")
        return {"success": True, "message": "ok",
                "data": {"updated": True, "rel": Path(rel).as_posix(),
                         "permissions": value}}

    return app


# ══════════════════════════════════════════════════════════════════════
# 入口
# ══════════════════════════════════════════════════════════════════════

DEFAULT_PORT = 19002


def main() -> None:
    parser = argparse.ArgumentParser(description=_SERVICE)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--auth-token", default="test123",
                        help="FastGPT API 知识库的 authorization（Bearer）")
    parser.add_argument("--base-path", default="",
                        help="FastGPT API 知识库的 basePath（目录树顶层挂载点）")
    parser.add_argument("--preview-url-base", default=DEFAULT_PREVIEW_URL_BASE,
                        help="previewURL 目录下文件指向的外部地址前缀")
    parser.add_argument("--data-dir", default="",
                        help="演示文件树根目录（平台按实例 id 传入；每次启动清空重建）")
    args = parser.parse_args()

    # 缺省回退到服务脚本同级的 .data/files（不依赖 cwd：平台以 cwd=backend/tools 拉起进程）
    data_dir = args.data_dir or str(Path(__file__).resolve().parent / ".data" / "files")

    print(f"正在启动 {_SERVICE} v{_VERSION} @ http://{args.host}:{args.port} "
          f"(base_path={args.base_path!r}, data_dir={data_dir})", flush=True)
    app = create_app(data_dir=data_dir, auth_token=args.auth_token,
                     base_path=args.base_path, preview_url_base=args.preview_url_base)

    import uvicorn
    # 直接传 app 对象（不用字符串引用）：全局状态已在 create_app 时确定。
    # workers 必须保持 1：全局态与路径缓存都是进程内的，多 worker 会各建一份文件树互相覆盖。
    uvicorn.run(app=app, host=args.host, port=args.port, workers=1,
                log_level="warning",   # uvicorn 自身日志降噪，访问日志由 middleware 输出
                timeout_keep_alive=30, backlog=256)


if __name__ == "__main__":
    main()
