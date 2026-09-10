# Mock 文件库 Server 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给 AI Builder ENV 增加「Mock 文件库 Server」——平台托管一个实现 FastGPT API 知识库（自定义 API）契约的本地 Mock 服务，供 FastGPT 脱离真实文件服务器验证自定义接口知识库的目录拉取、内容获取与权限同步。

**Architecture:** 复用 `backend/app/mock_manager.py` 既有的 **kind 泛化**机制，新增第三个 kind `files`（前两个是 `llm` / `tools`）。服务端 `backend/tools/mock_file_server.py` 是参考脚本 `fastgpt-pro/scripts/mock-api-fileserver/server.py` 的平台化改造版：参数化（去掉硬编码路径/端口/凭证）+ 补齐 `GET /health`（托管就绪探测依赖）与 `GET /log`（调用留痕）。平台侧新增 `mock_files` 表、`routers/mock_files.py` 与 `frontend/src/components/MockFilesModal.vue`，全部镜像 Mock 工具模块。

**Tech Stack:** Python 3.12 + FastAPI + SQLAlchemy + SQLite（后端）；Vue 3 + TypeScript + Vite（前端）。**无新增 pip 依赖。**

**源设计文档：** `changelogs/202609/20260910-Mock文件库Server设计.md`

---

**Conventions (learned from codebase):**
- Language: Python 3.12，`from __future__ import annotations` 用于工具脚本；后端 app 内不用（见 `mock_manager.py` 对比 `mock_tool_server.py`）
- Naming: snake_case 函数/变量，PascalCase 类；私有辅助函数前缀 `_`
- Imports: 后端 app 内用**相对导入**（`from ..database import get_db`）；`backend/tools/` 下的独立脚本无包上下文，用**绝对导入或同目录导入**（`from mock_tool_defs import ...`）
- Error handling: 业务异常用 `MockError(message, status)`（`mock_manager.py`），路由层捕获后 `raise HTTPException(status_code=e.status, detail=e.message)`
- Logging: **无 logging 模块**，独立服务脚本用 `print(..., flush=True)`；访问日志由 FastAPI `@app.middleware("http")` 打印
- API: FastAPI `APIRouter()`，在 `main.py` 以 `prefix="/api"` 挂载；路由函数用 `db: Session = Depends(get_db)` + `_: dict = Depends(get_current_user)` 两个依赖
- DB: SQLAlchemy 2.x `DeclarativeBase` + `Column(...)` 经典写法；表由 `Base.metadata.create_all` 自动建，增量迁移写在 `init_db()` 里用 `CREATE UNIQUE INDEX IF NOT EXISTS` / `ALTER TABLE ... ADD COLUMN` + `try/except: pass` 幂等兜底
- Comments/Docstrings: **中文**，模块级 docstring 说明用途与入参；关键设计决策用行内注释解释"为什么"
- Testing: **仓库无测试框架**（无 pytest/conftest/tests 目录）。验证方式 = curl 冒烟 + 前端手测，与设计文档 §5 一致。本计划据此把每个任务的可执行验证写成**带预期输出的 curl/命令**，而非单测。
- 前端: `<script setup lang="ts">` + `ref`；CRUD 直接 `fetch('/api/<table>')`（带 `Authorization: Bearer <localStorage token>`），状态/启停走 `api/*.ts` 里的 axios 封装；`<style scoped>`

**全局注意：**
- 本计划中所有"启动服务"的命令都假定在**项目根目录**执行，且后端以 `python -m backend.app.main` 或既有 `scripts/restart_with_log.py` 方式运行。若在远程环境调试，按既有流程 `python scripts/sync_to_remote.py` 上传后 `python scripts/restart_with_log.py` 重启（后端 `.py` 改动必须显式重启才生效）。
- 每个任务的"验证"步骤必须在**实现完成后**重新执行一遍并对照预期输出，不能只看实现步骤通过。

---

## 文件结构

| 文件 | 动作 | 职责 |
|---|---|---|
| `backend/tools/mock_file_server.py` | 新建 | 独立 uvicorn 服务：FastGPT 契约端点 + 演示文件树 + 留痕 + 内省端点。**单文件**（约 460 行），与参考脚本一致；不拆 defs 文件，因为演示数据 + 逻辑规模远小于 `mock_tool_defs.py`（740 行） |
| `scripts/smoke_mock_file_server.sh` | 新建 | 服务端契约冒烟脚本（起服务 → 打全部端点 → 断言关键输出 → 停服务），把设计文档 §5 的 curl 检查固化为可重复执行的一份 |
| `backend/app/models.py` | 改 | 新增 `MockFile` 表模型 |
| `backend/app/schemas.py` | 改 | 新增 `MockFileCreate` / `MockFileResponse` |
| `backend/app/database.py` | 改 | `init_db()` 追加 `mock_files` 唯一索引迁移 |
| `backend/app/routers/crud.py` | 改 | `TABLE_CONFIG` + `_MOCK_HOSTPORT_TABLES` 注册 `mock_files` |
| `backend/app/mock_manager.py` | 改 | `_KIND_INFO` 加 `files`；`_start_locked` 加 files 分支 argv；新增 `start_file/stop_file/status_file`；`reconcile` 分发改映射表 + 遍历新表 |
| `backend/app/routers/mock_files.py` | 新建 | 运行控制（status/all·status·start·stop）+ 日志代理 |
| `backend/app/main.py` | 改 | 挂载 `mock_files` router |
| `frontend/src/api/mock_files.ts` | 新建 | 启停/状态/日志的 axios 封装 |
| `frontend/src/components/MockFilesModal.vue` | 新建 | 实例管理弹窗 + 可复制 FastGPT 配置 + 最近调用日志 |
| `frontend/src/components/ToolsPanel.vue` | 改 | 新增「Mock 文件库」卡片 |
| `frontend/src/App.vue` | 改 | 接线 Modal |
| `CHANGELOG.md` + `changelogs/202609/20260910-*.md` | 改/新建 | 版本记录 |

**执行顺序理由：** 先做服务端（Task 1-4，可完全脱离平台用 curl 验证）→ 再做后端接入（Task 5-10）→ 最后前端（Task 11-14）→ 收尾（Task 15）。服务端是其余一切的地基，必须先跑通。

---

## 任务总览

| Task | 内容 | 依赖 |
|---|---|---|
| 1 | 服务端：骨架 + 演示文件树生成 + Auth + 路径解析 | — |
| 2 | 服务端：4 个契约端点 + 二进制下载 + `/health` `/api/health` | 1 |
| 3 | 服务端：`/log` `/config` + 访问日志中间件 + argparse 入口 | 1, 2 |
| 4 | 服务端冒烟脚本 + 全量 curl 验证 | 3 |
| 5 | 后端：`MockFile` 模型 + schema | — |
| 6 | 后端：DB 迁移 | 5 |
| 7 | 后端：CRUD 注册 | 5 |
| 8 | 后端：`mock_manager` 加 kind=files | 5 |
| 9 | 后端：`routers/mock_files.py` + `main.py` 挂载 | 6,7,8 |
| 10 | 后端冒烟 + mock_llm/mock_tools 回归 | 9 |
| 11 | 前端：`api/mock_files.ts` | 9 |
| 12 | 前端：`MockFilesModal.vue` | 11 |
| 13 | 前端：`ToolsPanel.vue` + `App.vue` 接线 | 12 |
| 14 | 前端构建 + 端到端烟测 | 13 |
| 15 | 版本记录与收尾 | 14 |

---

### Task 1: 服务端骨架 —— 演示文件树生成 + Auth + 路径解析

**Files:**
- Create: `backend/tools/mock_file_server.py`

本任务建立模块骨架：常量与演示数据、确定性建树、鉴权、路径解析。**此任务结束时服务还不能起（无 FastAPI app），用 `python -c "import ast; ast.parse(...)"` 做语法校验。**

- [ ] **Step 1: 创建文件，写入模块 docstring 与导入**

创建 `backend/tools/mock_file_server.py`，写入：

```python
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
import secrets
import shutil
import threading
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel

_SERVICE = "FastGPT Mock 文件库 Server"
_VERSION = "1.0.0"
```

- [ ] **Step 2: 写入演示数据常量**

在文件末尾追加（**原样保留参考脚本的演示数据**，仅把 `PREVIEW_URL_MAP` 的固定前缀改为运行时拼接）：

```python
# ══════════════════════════════════════════════════════════════════════
# 演示数据（单一事实源）：7 个顶级目录 / 125 个文件
# ══════════════════════════════════════════════════════════════════════

DIRS = ["project_alpha", "project_beta", "shared_lib", "data_science", "devops",
        "test-file-permission", "previewURL"]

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

# previewURL 目录下的文件不返回 content，而是返回「外部地址前缀 + 文件名」拼成的 previewUrl
PREVIEW_FILES: list[str] = [
    "checklist.xlsx",
    "CAPA计划1.docx",
    "百度字节阿里数据库简单测评.pdf",
]

STRUCTURE: dict = {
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
}
```

- [ ] **Step 3: 写入运行时全局状态 + 演示树生成函数**

追加：

```python
# ══════════════════════════════════════════════════════════════════════
# 运行时全局状态（由 create_app 在启动时注入）
# ══════════════════════════════════════════════════════════════════════

_DATA_ROOT: Path = Path(".")        # 演示文件树根目录（--data-dir）
_AUTH_TOKEN: str = "test123"        # Bearer token（--auth-token）
_BASE_PATH: str = ""                # FastGPT basePath（--base-path）
_PREVIEW_URL_BASE: str = "http://10.57.1.91:9998"   # previewURL 外部地址前缀

AUTH_USER = "default"               # 持 token 的调用方身份；给所有目录只读权限


def path_to_id(rel: str) -> str:
    """路径 → 24 位 hex ID（匹配 FastGPT ParentIdSchema /^([0-9a-fA-F]{24})?$/）。"""
    return hashlib.md5(rel.encode()).hexdigest()[:24]


_all_paths_cache: Optional[list[str]] = None


def _all_paths() -> list[str]:
    """数据根下全部相对路径（含顶级目录）。带缓存，供 id 反查。"""
    global _all_paths_cache
    if _all_paths_cache is None:
        paths: list[str] = []
        for item in _DATA_ROOT.rglob("*"):
            if item.is_file() or item.is_dir():
                paths.append(item.relative_to(_DATA_ROOT).as_posix())
        for d in DIRS:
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
    if not full.is_relative_to(root):
        raise HTTPException(status_code=403, detail="Forbidden")
    return full


def count_files(root: Path) -> int:
    return sum(1 for f in root.rglob("*") if f.is_file())


def _write_file(fpath: Path) -> None:
    """用确定性内容写入文件（同路径 → 同内容、同 mtime，便于反复重启核对）。"""
    fpath.parent.mkdir(parents=True, exist_ok=True)
    seed = int(hashlib.md5(str(fpath).encode()).hexdigest()[:8], 16)
    rng = __import__("random").Random(seed)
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
    # 确定性时间戳（约 2023-11 之后），使 createTime/updateTime 可复现
    mtime = seed % 1_700_000_000 + 1_700_000_000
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
    """清空并重建演示文件树（每次启动重建，保证内容确定可复现）。"""
    root = _DATA_ROOT
    if root.exists():
        shutil.rmtree(root)
    root.mkdir(parents=True, exist_ok=True)
    _create_files(root, STRUCTURE)
    invalidate_cache()
    print(f"[mock-file] 演示文件树就绪：{count_files(root)} 个文件 @ {root}", flush=True)


def preview_url_for(name: str) -> str:
    return f"{_PREVIEW_URL_BASE.rstrip('/')}/{name}"
```

- [ ] **Step 4: 写入权限与鉴权辅助**

追加：

```python
# ══════════════════════════════════════════════════════════════════════
# 权限与鉴权
# ══════════════════════════════════════════════════════════════════════

# 持 token 的调用方（default）获得所有目录只读权限
PERM_MATRIX[AUTH_USER] = {d: 1 for d in DIRS}


def get_username(request: Request) -> str:
    """校验 Authorization: Bearer <token>。缺/错一律 401。"""
    auth = request.headers.get("Authorization", "")
    if auth == f"Bearer {_AUTH_TOKEN}":
        return AUTH_USER
    raise HTTPException(status_code=401, detail="Unauthorized")


def _get_permissions_for(rel: str) -> list[dict]:
    """取路径的权限列表 [{username, permission}]；文件级优先，回退目录级。"""
    if rel in FILE_PERMISSIONS:
        return [{"username": u, "permission": p}
                for u, p in FILE_PERMISSIONS[rel].items() if p > 0]
    top = Path(rel).parts[0] if Path(rel).parts else ""
    return [{"username": u, "permission": matrix.get(top, 0)}
            for u, matrix in PERM_MATRIX.items()
            if matrix.get(top, 0) > 0]


def _file_to_item(fpath: Path, username: str) -> dict:
    """文件/目录 → FastGPT APIFileItem。"""
    rel = fpath.relative_to(_DATA_ROOT).as_posix()
    stat = fpath.stat()
    is_dir = fpath.is_dir()
    parent_rel = str(Path(rel).parent)
    return {
        "id": path_to_id(rel),
        "parentId": (path_to_id(parent_rel)
                     if parent_rel and parent_rel != "." else (_BASE_PATH or None)),
        "name": fpath.name,
        "type": "folder" if is_dir else "file",
        "updateTime": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
        "createTime": datetime.fromtimestamp(stat.st_ctime, tz=timezone.utc).isoformat(),
        "hasChild": is_dir and any(fpath.iterdir()),
        "permissions": _get_permissions_for(rel),
    }
```

- [ ] **Step 5: 语法校验**

Run:
```bash
python -c "import ast,sys; ast.parse(open('backend/tools/mock_file_server.py',encoding='utf-8').read()); print('OK')"
```

Expected: `OK`

- [ ] **Step 6: 校验演示树生成逻辑与文件数**

Run:
```bash
python -c "
import sys, tempfile, json
sys.path.insert(0, 'backend/tools')
import mock_file_server as m
d = tempfile.mkdtemp()
from pathlib import Path
m._DATA_ROOT = Path(d)
m.build_demo_tree()
print('count =', m.count_files(Path(d)))
items = m._create_files
print('top dirs =', sorted(p.name for p in Path(d).iterdir()))
"
```

Expected:
```
count = 125
top dirs = ['data_science', 'devops', 'previewURL', 'project_alpha', 'project_beta', 'shared_lib', 'test-file-permission']
```

> 若 `count` 不是 125，说明 `STRUCTURE` 抄漏了——逐目录核对：project_alpha 30 / project_beta 31 / shared_lib 17 / data_science 18 / devops 18 / test-file-permission 8 / previewURL 3。

- [ ] **Step 7: Commit**

```bash
git add backend/tools/mock_file_server.py
git commit -m "feat(mock-file): 服务端骨架——演示文件树生成、鉴权与路径解析"
```

- [ ] **Step 8: Gate 2 复查后的修正（已落地，后续任务以本节为准）**

Gate 2 代码质量复查发现两个**实际缺陷**，均已复现并修复（提交 `291d9ca`）。**本计划上文 Task 1 的代码块是修正前的版本；后续任务一律以实际代码为准。**

| # | 缺陷 | 修正 |
|---|---|---|
| 1 | `_all_paths()`/`_file_to_item()` 用平台分隔符拼相对路径，而 `FILE_PERMISSIONS` 的键写死 `/` → Windows 上文件级权限查表全部落空并**静默降级为目录级**：`nobody.txt`（本应无人可读）返回全部 5 个用户 + default 可读，`user1_rw.txt` 的写权限被降级为读 | 两处改用 `.as_posix()`；`_file_to_item` 的 `parent_rel` 同样改用 `Path(rel).parent.as_posix()`（`Path.parent` 在 Windows 上会还原成反斜杠） |
| 2 | `resolve_path()` 用字符串前缀判断越权，可被「同级同前缀」目录绕过：`root=/x/files` 时 `/x/files_evil/secret.txt` 字符串前缀同样成立，实测可读出数据根之外的文件 | 改用 `full.is_relative_to(root)` |

同时修正的注释与卫生问题（非缺陷）：`_write_file`/`build_demo_tree` 的 docstring 原称"同路径 → 同内容"，实际正文是随机 hex，只有**大小与 mtime** 可复现（且 `createTime` 用 `st_ctime`，本就不复现）；`_all_paths()` 原会把 7 个顶级目录重复追加一次（167 项含 7 个重复）；`__import__("random")` 改为顶部 `import random`。

修正后的关键代码：

```python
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


def resolve_path(rel: str) -> Path:
    """安全拼接路径，防止目录穿越。越过数据根一律 403。"""
    if rel in ("", "/", "."):
        return _DATA_ROOT
    root = _DATA_ROOT.resolve()
    full = (_DATA_ROOT / Path(rel)).resolve()
    # 必须用路径包含判断，不能用字符串前缀：后者可被「同级同前缀」目录绕过，
    # 例如 root=/x/files 时 /x/files_evil/secret.txt 的字符串前缀同样成立。
    if not full.is_relative_to(root):
        raise HTTPException(status_code=403, detail="Forbidden")
    return full
```

`_file_to_item` 的前两行改为：

```python
    # rel / parent_rel 统一 POSIX 分隔符，与 _all_paths() 的 id 口径一致（同 _all_paths 注释）
    rel = fpath.relative_to(_DATA_ROOT).as_posix()
    stat = fpath.stat()
    is_dir = fpath.is_dir()
    parent_rel = Path(rel).parent.as_posix()
```

`_write_file` 的 docstring 与 mtime 行改为：

```python
def _write_file(fpath: Path) -> None:
    """写入演示文件：文件「大小」与 mtime 由路径 md5 播种，跨重启复现；
    正文用随机 hex 拼体积（每次重建不同——无消费方比对内容，仅供 FastGPT 解析）。"""
    fpath.parent.mkdir(parents=True, exist_ok=True)
    seed = int(hashlib.md5(str(fpath).encode()).hexdigest()[:8], 16)
    rng = random.Random(seed)
```

```python
    # mtime 由 seed 派生，落在约 2023-11 起的一年内，使 updateTime 看起来合理且可复现。
    # 注意 createTime 用 st_ctime，Linux 上受 os.utime 影响、Windows 上是重建时刻，故不可复现。
    mtime = 1_700_000_000 + seed % 100_000_000
    os.utime(fpath, (mtime, mtime))
```

修正后的验证输出（本机 Windows 实测）：

```
count = 125
top dirs = ['data_science', 'devops', 'previewURL', 'project_alpha', 'project_beta', 'shared_lib', 'test-file-permission']
all_paths total = 160 unique = 160
nobody.txt permissions = []
user1_rw.txt permissions = [{'username': 'user1', 'permission': 2}]
nested parentId correct = True
id round-trip = shared_lib/common/types.ts
resolve_path('../<root>_evil/secret.txt') -> blocked 403
resolve_path('../../etc/passwd') -> blocked 403
```

> **Task 4 的冒烟脚本已相应增加 2 项权限断言**（见 Task 4 Step 2），以免这类缺陷回归。

---

### Task 2: 服务端 —— FastGPT 契约端点 + 二进制下载 + 健康检查

**Files:**
- Modify: `backend/tools/mock_file_server.py`

- [ ] **Step 1: 先写"验证脚本"，确认当前还没有 app（应失败）**

Run:
```bash
python -c "
import sys; sys.path.insert(0, 'backend/tools')
import mock_file_server as m
print(hasattr(m, 'create_app'), hasattr(m, 'app'))
"
```

Expected: `False False` —— 此时模块里还没有 `create_app`。

- [ ] **Step 2: 写入 app 工厂与 4 个契约端点**

追加到 `mock_file_server.py`：

```python
# ══════════════════════════════════════════════════════════════════════
# FastAPI 应用
# ══════════════════════════════════════════════════════════════════════


class ListFilesBody(BaseModel):
    searchKey: Optional[str] = None
    parentId: Optional[str] = None


def create_app(data_dir: str,
               auth_token: str,
               base_path: str = "",
               preview_url_base: str = "http://10.57.1.91:9998") -> FastAPI:
    """构建应用。全局状态在此注入，故 uvicorn 必须传 app 对象而非字符串引用
    （规避「__main__ 与模块名两份全局态」问题，同 mock_tool_server.py）。"""
    global _DATA_ROOT, _AUTH_TOKEN, _BASE_PATH, _PREVIEW_URL_BASE
    _DATA_ROOT = Path(data_dir).resolve()
    _AUTH_TOKEN = auth_token
    _BASE_PATH = base_path
    _PREVIEW_URL_BASE = preview_url_base

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        build_demo_tree()
        yield

    app = FastAPI(title=_SERVICE, version=_VERSION, lifespan=lifespan)

    # ── 就绪/兼容健康检查（不走鉴权，mock_manager 与运维用） ──
    @app.get("/health")
    async def health():
        return {"status": "ok", "service": _SERVICE, "base_path": _BASE_PATH}

    @app.get("/api/health")
    async def api_health():
        return {"status": "ok", "file_count": count_files(_DATA_ROOT)}

    # ══ POST /v1/file/list —— 列出目录内容 ══
    @app.post("/v1/file/list")
    def api_list_files(body: ListFilesBody, request: Request):
        get_username(request)
        parent_id = body.parentId

        # 首屏：不传 parentId，或传的正是 basePath → 看数据根
        if not parent_id or parent_id == _BASE_PATH:
            target_dir = _DATA_ROOT
        else:
            rel = id_to_rel(parent_id)
            if not rel:
                return {"success": True, "message": "ok", "data": []}
            target_dir = resolve_path(rel)
            if not target_dir.exists() or not target_dir.is_dir():
                return {"success": True, "message": "ok", "data": []}

        items = []
        for entry in sorted(target_dir.iterdir(),
                            key=lambda e: (not e.is_dir(), e.name.lower())):
            rel = entry.relative_to(_DATA_ROOT).as_posix()
            top = Path(rel).parts[0]
            # 调用方无该顶级目录权限 → 不列出
            if PERM_MATRIX.get(AUTH_USER, {}).get(top, 0) == 0:
                continue
            if body.searchKey and body.searchKey.lower() not in entry.name.lower():
                continue
            items.append(_file_to_item(entry, AUTH_USER))

        return {"success": True, "message": "ok", "data": items}

    # ══ GET /v1/file/detail —— 文件/文件夹详情 ══
    @app.get("/v1/file/detail")
    def api_file_detail(request: Request, id: str = Query(...)):
        get_username(request)
        rel = id_to_rel(id)
        if not rel:
            return {"success": False, "message": "File not found", "data": None}
        fpath = resolve_path(rel)
        if not fpath.exists():
            return {"success": False, "message": "File not found", "data": None}
        item = _file_to_item(fpath, AUTH_USER)
        item["rawId"] = item["id"]
        return {"success": True, "message": "ok", "data": item}

    # ══ GET /v1/file/content —— 文件内容（或 previewUrl） ══
    @app.get("/v1/file/content")
    def api_file_content(request: Request, id: str = Query(...)):
        get_username(request)
        rel = id_to_rel(id)
        if not rel:
            return {"success": False, "message": "File not found", "data": None}
        fpath = resolve_path(rel)
        if not fpath.exists() or not fpath.is_file():
            return {"success": False, "message": "File not found", "data": None}

        # previewURL 目录：不返回文本，返回外部 previewUrl
        if Path(rel).parts[0] == "previewURL":
            return {"success": True, "message": "ok",
                    "data": {"title": fpath.name, "previewUrl": preview_url_for(fpath.name)}}

        try:
            raw = fpath.read_bytes()
            try:
                content = raw.decode("utf-8")
            except UnicodeDecodeError:
                content = raw.decode("latin-1")
        except Exception:
            return {"success": False, "message": "Failed to read file", "data": None}

        return {"success": True, "message": "ok",
                "data": {"title": fpath.name, "content": content}}

    # ══ GET /v1/file/read —— 文件下载 URL（相对路径） ══
    @app.get("/v1/file/read")
    def api_file_read(request: Request, id: str = Query(...)):
        get_username(request)
        rel = id_to_rel(id)
        if not rel:
            return {"success": False, "message": "File not found", "data": None}
        fpath = resolve_path(rel)
        if not fpath.exists() or not fpath.is_file():
            return {"success": False, "message": "File not found", "data": None}
        # 返回相对路径即可：FastGPT 侧会把非绝对 URL 解析到 apiServer.baseUrl 上
        # （见 FastGPT packages/service/.../apiDataset/custom/api.ts 的 getFilePreviewUrl
        #   消费方 projects/app/src/pages/api/core/dataset/collection/read.ts）
        return {"success": True, "message": "ok", "data": {"url": f"/api/v1/raw/{rel}"}}

    # ══ GET /api/v1/raw/{path} —— 原始文件下载（二进制，不包 JSON） ══
    @app.get("/api/v1/raw/{path:path}")
    def raw_download(path: str, request: Request):
        get_username(request)
        fpath = resolve_path(path)
        if not fpath.exists() or not fpath.is_file():
            raise HTTPException(status_code=404)
        return FileResponse(fpath, filename=fpath.name)

    return app
```

> **注意：** 未加权限的顶级目录在 `list` 中被过滤；`previewURL` 与 `test-file-permission` 已给 `default` 只读权限，故首屏应看到 **全部 7 个目录**。

- [ ] **Step 3: 语法与导入校验**

Run:
```bash
python -c "import sys; sys.path.insert(0, 'backend/tools'); import mock_file_server as m; print(hasattr(m,'create_app'))"
```

Expected: `True`

- [ ] **Step 4: 起服务手动冒烟（起服务 → 打端点 → 停服务）**

> **本任务还没有命令行入口**（`main()` 在 Task 3 才加），所以这里用一段内联 uvicorn 启动器起服务；Task 3 完成后再改用 `python backend/tools/mock_file_server.py ...` 的形式。

在**项目根目录**开一个终端：

```bash
mkdir -p /tmp/mockfile-smoke && python -c "
import sys, uvicorn
sys.path.insert(0, 'backend/tools')
from mock_file_server import create_app
app = create_app(data_dir='/tmp/mockfile-smoke/files', auth_token='test123',
                 base_path='', preview_url_base='http://10.57.1.91:9998')
uvicorn.run(app=app, host='127.0.0.1', port=19099, log_level='warning')
"
```

另开一个终端执行：

```bash
B="http://127.0.0.1:19099"; A="Authorization: Bearer test123"

echo "--- /health ---"
curl -s "$B/health"; echo
# 预期: {"status":"ok","service":"FastGPT Mock 文件库 Server","base_path":""}

echo "--- /api/health ---"
curl -s "$B/api/health"; echo
# 预期: {"status":"ok","file_count":125}

echo "--- list 根目录 ---"
curl -s -X POST "$B/v1/file/list" -H "$A" -H 'Content-Type: application/json' -d '{}' \
  | python -c "import sys,json; d=json.load(sys.stdin)['data']; print(len(d), sorted(x['name'] for x in d))"
# 预期: 7 ['data_science', 'devops', 'previewURL', 'project_alpha', 'project_beta', 'shared_lib', 'test-file-permission']

echo "--- 用上一层的 folder id 再查一层 ---"
PID=$(curl -s -X POST "$B/v1/file/list" -H "$A" -H 'Content-Type: application/json' -d '{}' \
  | python -c "import sys,json; print([x['id'] for x in json.load(sys.stdin)['data'] if x['name']=='shared_lib'][0])")
curl -s -X POST "$B/v1/file/list" -H "$A" -H 'Content-Type: application/json' \
  -d "{\"parentId\":\"$PID\"}" \
  | python -c "import sys,json; print(sorted(x['name'] for x in json.load(sys.stdin)['data']))"
# 预期: ['common', 'hooks', 'i18n']

echo "--- 无 token ---"
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$B/v1/file/list" \
  -H 'Content-Type: application/json' -d '{}'
# 预期: 401

echo "--- 错误 token ---"
curl -s -o /dev/null -w '%{http_code}\n' "$B/v1/file/detail?id=$(printf 'x' | md5sum | cut -c1-24)" \
  -H "Authorization: Bearer wrong"
# 预期: 401

echo "--- 未知 id ---"
curl -s "$B/v1/file/detail?id=deadbeefdeadbeefdeadbeef" -H "$A"; echo
# 预期: {"success":false,"message":"File not found","data":null}

echo "--- 未知 parentId ---"
curl -s -X POST "$B/v1/file/list" -H "$A" -H 'Content-Type: application/json' \
  -d '{"parentId":"deadbeefdeadbeefdeadbeef"}'; echo
# 预期: {"success":true,"message":"ok","data":[]}

echo "--- previewURL 目录走 content ---"
PVID=$(curl -s -X POST "$B/v1/file/list" -H "$A" -H 'Content-Type: application/json' \
  -d '{}' | python -c "import sys,json; print([x['id'] for x in json.load(sys.stdin)['data'] if x['name']=='previewURL'][0])")
FID=$(curl -s -X POST "$B/v1/file/list" -H "$A" -H 'Content-Type: application/json' \
  -d "{\"parentId\":\"$PVID\"}" | python -c "import sys,json; print(json.load(sys.stdin)['data'][0]['id'])")
curl -s "$B/v1/file/content?id=$FID" -H "$A"; echo
# 预期: data 里同时有 title 与 previewUrl，且 previewUrl 以 http://10.57.1.91:9998/ 开头，无 content 字段

echo "--- /v1/file/read ---"
curl -s "$B/v1/file/read?id=$FID" -H "$A"; echo
# 预期: {"success":true,"message":"ok","data":{"url":"/api/v1/raw/previewURL/<文件名>"}}

echo "--- 二进制下载 ---"
RAW=$(curl -s "$B/v1/file/read?id=$FID" -H "$A" | python -c "import sys,json; print(json.load(sys.stdin)['data']['url'])")
# 注意：previewURL 下是中文文件名，必须先 percent-encode 再交给 curl。
# /v1/file/read 按契约返回「未编码」的相对 URL（与参考实现 server.py:483 一致），
# 而 HTTP 请求行只能是 ASCII —— h11 会在路由之前直接回 400「Invalid HTTP request received」。
# 真实客户端（Node 的 WHATWG URL，FastGPT/axios 走的路径）会自动编码，故服务端无需改动，
# 需要编码的是「用 curl 手工验证」这一步。quote 默认 safe='/'，正好保留路径分隔符。
#
# MSYS_NO_PATHCONV=1 不可省：Git Bash 会把「以 / 开头的参数」当 Unix 绝对路径改写，
# RAW 传给 python 后会被换成 C:/Program Files/Git/api/v1/raw/...，curl 随即 000。
RAWENC=$(MSYS_NO_PATHCONV=1 python -c "import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1]))" "$RAW")
curl -s -o /dev/null -w '%{http_code} %{size_download}\n' "$B$RAWENC" -H "$A"
# 预期: 200 且 size_download > 0

echo "--- 路径穿越（必须加 --path-as-is） ---"
curl -s --path-as-is -o /dev/null -w '%{http_code}\n' "$B/api/v1/raw/../../etc/passwd" -H "$A"
# 预期: 403 或 404（绝不返回 /etc/passwd 内容）
```

停服务：在第一个终端 `Ctrl-C`。

- [ ] **Step 5: Commit**

```bash
git add backend/tools/mock_file_server.py
git commit -m "feat(mock-file): FastGPT 契约端点、二进制下载与健康检查"
```

---

### Task 3: 服务端 —— 调用留痕 + 内省端点 + 命令行入口

**Files:**
- Modify: `backend/tools/mock_file_server.py`

- [ ] **Step 1: 写入留痕环形缓冲**

追加：

```python
# ══════════════════════════════════════════════════════════════════════
# 调用留痕：进程内环形缓冲（最近 200 条）+ 路径计数
# ══════════════════════════════════════════════════════════════════════

_RING_MAX = 200
_ring: deque[dict] = deque(maxlen=_RING_MAX)
_ring_lock = threading.Lock()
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
            "resp_preview": (resp_preview or "")[:300],
        })


def _log_snapshot() -> dict:
    with _ring_lock:
        entries = list(_ring)
    return {"entries": entries, "counts": dict(_req_counter), "total": sum(_req_counter.values())}
```

- [ ] **Step 2: 在 `create_app` 内挂访问日志中间件、`/log`、`/config`**

把 `create_app` 里 `app = FastAPI(...)` 之后紧接的 health 端点**之前**插入中间件，并在 health 端点之后插入 `/log` 与 `/config`：

```python
    @app.middleware("http")
    async def _access_log(request: Request, call_next):
        path = request.url.path
        _req_counter[path] = _req_counter.get(path, 0) + 1
        start = time.monotonic()
        try:
            response = await call_next(request)
        except Exception as exc:
            print(f"[ERROR] {request.method} {path} - {exc}", flush=True)
            raise
        elapsed = int((time.monotonic() - start) * 1000)
        print(f"{request.method} {path} {response.status_code} {elapsed}ms", flush=True)
        return response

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
            ],
        }
```

- [ ] **Step 3: 在 4 个契约端点与 raw 下载中打留痕**

按下表在各端点返回前插入 `_log_call(...)` 调用（**只加这一行，不改动其余逻辑**）：

| 端点 | 插入位置 | 插入内容 |
|---|---|---|
| `api_list_files` | `return {"success": True, "message": "ok", "data": items}` **之前** | `_log_call("POST /v1/file/list", {"parentId": parent_id, "searchKey": body.searchKey}, 200, f"{len(items)} items")` |
| `api_list_files` | 两处提前 `return {"success": True, ..., "data": []}` **之前**（各加一次） | `_log_call("POST /v1/file/list", {"parentId": parent_id, "searchKey": body.searchKey}, 200, "0 items")` |
| `api_file_detail` | 成功分支 `return {"success": True, ...}` **之前** | `_log_call("GET /v1/file/detail", {"id": id}, 200, fpath.name)` |
| `api_file_content` | previewURL 分支 `return` **之前** | `_log_call("GET /v1/file/content", {"id": id}, 200, "previewUrl:" + fpath.name)` |
| `api_file_content` | 文本分支 `return` **之前** | `_log_call("GET /v1/file/content", {"id": id}, 200, fpath.name)` |
| `api_file_read` | 成功分支 `return` **之前** | `_log_call("GET /v1/file/read", {"id": id}, 200, rel)` |
| `raw_download` | `return FileResponse(...)` **之前** | `_log_call("GET /api/v1/raw", {"path": path}, 200, fpath.name)` |

**失败分支同样要留痕**（不止成功分支）——FastGPT 接入最常见的故障就是 id 对不上，
失败留痕是排查的第一现场；兄弟服务 `mock_tool_server.py:116` 也是成功/失败都记。

| 端点 | 插入位置 | 插入内容 |
|---|---|---|
| `api_file_detail` | 两处 `return {"success": False, "message": "File not found", ...}` **之前**（各加一次） | `_log_call("GET /v1/file/detail", {"id": id}, 404, "File not found")` |
| `api_file_content` | 两处 `"File not found"` `return` **之前**（各加一次） | `_log_call("GET /v1/file/content", {"id": id}, 404, "File not found")` |
| `api_file_content` | 读取失败 `except` 分支的 `return` **之前** | `_log_call("GET /v1/file/content", {"id": id}, 500, f"读取失败: {e!r}")` |
| `api_file_read` | 两处 `"File not found"` `return` **之前**（各加一次） | `_log_call("GET /v1/file/read", {"id": id}, 404, "File not found")` |
| `raw_download` | `raise HTTPException(status_code=404)` **之前** | `_log_call("GET /api/v1/raw", {"path": path}, 404, "File not found")` |

同时，`get_username` 抛出 401 的场景也补一条留痕——把 `get_username` 改为：

```python
def get_username(request: Request) -> str:
    """校验 Authorization: Bearer <token>。缺/错一律 401（并留痕便于排查）。"""
    auth = request.headers.get("Authorization", "")
    if auth == f"Bearer {_AUTH_TOKEN}":
        return AUTH_USER
    _log_call(request.url.path, {}, 401, "无/错 Authorization")
    raise HTTPException(status_code=401, detail="Unauthorized")
```

- [ ] **Step 4: 写入 argparse 入口 + uvicorn 启动**

追加到文件末尾：

```python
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
    parser.add_argument("--preview-url-base", default="http://10.57.1.91:9998",
                        help="previewURL 目录下文件指向的外部地址前缀")
    parser.add_argument("--data-dir", default="",
                        help="演示文件树根目录（平台按实例 id 传入；每次启动清空重建）")
    args = parser.parse_args()

    data_dir = args.data_dir or str(Path(__file__).resolve().parent / ".data" / "files")

    print(f"正在启动 {_SERVICE} v{_VERSION} @ http://{args.host}:{args.port} "
          f"(base_path={args.base_path!r}, data_dir={data_dir})", flush=True)
    app = create_app(data_dir=data_dir, auth_token=args.auth_token,
                     base_path=args.base_path, preview_url_base=args.preview_url_base)

    import uvicorn
    # 直接传 app 对象（不用字符串引用）：全局状态已在 create_app 时确定
    uvicorn.run(app=app, host=args.host, port=args.port, workers=1,
                log_level="warning",   # uvicorn 自身日志降噪，访问日志由 middleware 输出
                timeout_keep_alive=30, backlog=256)


if __name__ == "__main__":
    main()
```

- [ ] **Step 5: 验证留痕与内省端点**

起服务（同 Task 2 Step 4 的命令），然后：

```bash
B="http://127.0.0.1:19099"; A="Authorization: Bearer test123"

curl -s -X POST "$B/v1/file/list" -H "$A" -H 'Content-Type: application/json' -d '{}' > /dev/null
curl -s "$B/v1/file/detail?id=deadbeefdeadbeefdeadbeef" -H "$A" > /dev/null
curl -s -X POST "$B/v1/file/list" -H 'Content-Type: application/json' -d '{}' -o /dev/null   # 触发 401

echo "--- /log ---"
curl -s "$B/log" | python -c "
import sys, json
d = json.load(sys.stdin)
print('entries =', len(d['entries']))
for e in d['entries']: print(' ', e['ts'], e['endpoint'], e['status'], e['resp_preview'])
print('counts =', d['counts'])
"
# 预期: entries >= 3，含一条 status=401 的 '/v1/file/list'；counts 含 '/v1/file/list','/v1/file/detail','/log','/health' 等键

echo "--- /config ---"
curl -s "$B/config" | python -c "import sys,json; d=json.load(sys.stdin); print(d['file_count'], d['base_path'], d['auth_token'], len(d['endpoints']))"
# 预期: 125  test123 5
```

- [ ] **Step 6: 验证默认端口与默认 data-dir 回退**

```bash
python backend/tools/mock_file_server.py --host 127.0.0.1 --port 19098 > /tmp/mfs-default.log 2>&1 &
sleep 4
curl -s http://127.0.0.1:19098/api/health; echo
ls -d backend/tools/.data/files
# 预期: {"status":"ok","file_count":125}  且 目录存在
kill %1 2>/dev/null
```

- [ ] **Step 7: Commit**

```bash
git add backend/tools/mock_file_server.py
git commit -m "feat(mock-file): 调用留痕、/log·/config 内省端点与命令行入口"
```

---

### Task 4: 服务端冒烟脚本 + 全量契约验证

**Files:**
- Create: `scripts/smoke_mock_file_server.sh`

把 Task 2/3 的手工 curl 固化成一条命令，后续所有回归都靠它。

- [ ] **Step 1: 写冒烟脚本**

创建 `scripts/smoke_mock_file_server.sh`：

```bash
#!/usr/bin/env bash
# Mock 文件库 Server 契约冒烟：起服务 → 打全部端点 → 断言 → 停服务。
# 用法: bash scripts/smoke_mock_file_server.sh [PORT]   （省略 PORT 时自动取一个空闲端口）
set -uo pipefail

# 默认取空闲端口而不写死：写死端口是「孤儿实例冒充本次服务」的主因——任何一次异常退出
# 留下的孤儿都会长期占着那个端口。显式传 PORT 仍以其为准（便于复现某个端口上的行为）。
PORT="${1:-$(python -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1]);s.close()")}"
# 每次运行一个唯一 token：就绪判定靠它证明「应答者确实是本次拉起的进程」。
# 详见下方 /config 身份校验处的说明——单靠 kill -0 证明不了这一点。
TOKEN="test123-$$-${RANDOM}"
BASE="http://127.0.0.1:${PORT}"
AUTH="Authorization: Bearer ${TOKEN}"
# 公司代理环境下 curl 会把 127.0.0.1 也送去代理，导致各项断言全部无端失败
export no_proxy="127.0.0.1,localhost" NO_PROXY="127.0.0.1,localhost"
# 探活类 curl 必须带超时：被探测方可能是「accept 了但永不回应」的进程
# （裸 TCP listener 就是这样），没有超时会让整个脚本永远挂住。
PROBE_CURL="curl -sf --connect-timeout 2 --max-time 3"
# 断言行用的 curl 也必须带超时，理由同上：服务端若中途挂住（accept 了却永不回应），
# 裸 `curl -s` 没有时间上限，整个脚本会永久挂起而不是判红——CI 上表现为超时，比失败更难查。
CURL="curl -s --connect-timeout 2 --max-time 10"
# 临时目录必须取 Windows 形式再交给 python：Git Bash 的 `mktemp -d` 给出 /tmp/tmp.XXXX，
# 而 bash 的 /tmp 是 C:/Users/<u>/AppData/Local/Temp、Windows python 的 /tmp 是 D:\tmp ——
# 两边指向不同物理目录，脚本会「断言全绿」却在 D:\tmp 下每次运行泄漏一棵 125 文件的目录树
# （cleanup 删的是 bash 那份）。改成先建目录、再用 pwd -W 取同一份的 Windows 路径。
DATA_DIR="/tmp/mockfile-smoke-$$"
# trap 必须在建目录**之前**注册：否则下面 pwd -W 缺失时的 exit 1 会绕过 trap，留下一个
# 没人删的空目录（实测）。
cleanup() {
  # wait 不可省：kill 后不问收，bash 会在最后一行之后再吐一行 "Terminated"（stderr），
  # 且端口未必已释放；wait 既消掉噪声也保证脚本返回前端口确实空出来。
  if [ -n "${SRV_PID:-}" ]; then
    kill "$SRV_PID" 2>/dev/null
    wait "$SRV_PID" 2>/dev/null
  fi
  rm -rf "$DATA_DIR"
}
trap cleanup EXIT
mkdir -p "$DATA_DIR"
DATA_DIR_WIN="$(cd "$DATA_DIR" && pwd -W)"
# pwd -W 是 MSYS/Git Bash 的扩展；GNU/Linux 的 pwd 不支持它会失败、DATA_DIR_WIN 变空，
# 服务端就会拿到被错误改写的绝对路径并被 build_demo_tree 清空重建——宁可在此直接拒绝。
[ -n "$DATA_DIR_WIN" ] || { echo "❌ 本脚本需在 Git Bash / MSYS 下运行（依赖 pwd -W）"; exit 1; }
# curl 丢弃响应体的输出目标不能用 /dev/null：MSYS 只在未导出 MSYS_NO_PATHCONV 时才把它改写成
# Windows 空设备；一旦调用方导出了该变量（Windows 上为 Docker 等很常见），curl 拿到的是字面量
# /dev/null，打不开输出文件而以退出码 23 结束——但 -w 的 http_code 照常打印。本脚本设了
# pipefail，于是「curl | grep 命中」的管道整体仍判为失败，`&& echo True` 不执行、断言无端变红
# （实测：同一请求单独跑返回 True，走这一行返回 False）。
# 承重的是**路径必须是 Windows 形式**（这里取自 $DATA_DIR_WIN），不是「可写」：同一变量下
# 换成 MSYS 形式的 /tmp/... 同样打不开（实测退出码 23）。谁把它"化简"成 $DATA_DIR/curl-sink，
# 这个修复就会静默回退。
CURL_SINK="$DATA_DIR_WIN/curl-sink"
# ROOT 同样取 Windows 形式：若停留在 MSYS 的 /d/... 形式，只要调用方导出过
# MSYS_NO_PATHCONV=1（Windows 上为了 Docker 等很常见），MSYS 就不再把它改写成 D:\...，
# Windows python 会相对当前盘符解析成 D:\d\... 并报 can't open file。用 pwd -W 后两种环境一致。
ROOT="$(cd "$(dirname "$0")/.." && pwd -W)"
PASS=0; FAIL=0

check() { # check <名称> <期望> <实际>
  if [ "$2" = "$3" ]; then echo "  ✅ $1"; PASS=$((PASS+1));
  else echo "  ❌ $1 — 期望 [$2] 实际 [$3]"; FAIL=$((FAIL+1)); fi
}

echo "启动 Mock 文件库 Server @ ${BASE} ..."
# 端口预检：显式指定端口时，该端口上可能还留着上次异常退出（SIGKILL、关终端、中断的会话）
# 留下的孤儿。不预检的话，下面各项断言会全部打在孤儿身上并报「全绿」，而本次拉起的进程其实
# 早已因端口占用退出——即用别人的进程换来一次假的 PASS。
$PROBE_CURL "$BASE/health" >/dev/null 2>&1 && {
  echo "❌ ${BASE} 已有服务在应答（端口被占），本次冒烟结果不可信；请先释放该端口或省略 PORT"; exit 1; }

# 前缀故意取一个**非默认值**（模块默认是 http://10.57.1.91:9998）：沿用默认值时，脚本分不清
# 「服务端采纳了 --preview-url-base」与「服务端把默认值写死在代码里」——而按实例参数化正是
# Task 1 要保证的性质。实测「忽略 CLI 参数、回退默认值」这种改法在沿用默认值时能拿到全绿。
PREVIEW_BASE="http://127.0.0.1:19998/pfx"
python "$ROOT/backend/tools/mock_file_server.py" \
  --host 127.0.0.1 --port "$PORT" --auth-token "$TOKEN" \
  --base-path "" --preview-url-base "$PREVIEW_BASE" \
  --data-dir "$DATA_DIR_WIN/files" > "$DATA_DIR/server.log" 2>&1 &
SRV_PID=$!

# 就绪 = 身份校验，而不是计时侥幸。
# 只看「端口上有人应答 /health」无法区分本次拉起的进程与抢占同端口者：实测首次应答到达时
# 我们的进程可能尚未走到 bind，稍后才死于 10048，而那一刻 kill -0 仍返回成功——于是各项
# 断言全部打在别人身上却报全绿。/config 无鉴权且回显 auth_token（见设计文档），
# 故用本次运行唯一的 token 证明应答者身份：身份不对就永远不算就绪。
probe_auth_token() {
  $PROBE_CURL "$BASE/config" 2>/dev/null \
    | python -c "import sys,json;print(json.load(sys.stdin).get('auth_token',''))" 2>/dev/null
}

# 用墙钟而不是迭代次数限定等待：探活被 --max-time 3 封顶，若被探测方「accept 了却不回应」
# （裸 TCP listener 便是如此），30 次迭代会拖到约 100s，长于下面报错文案声称的 12s。
READY=0
DEADLINE=$((SECONDS + 12))
while [ "$SECONDS" -lt "$DEADLINE" ]; do
  [ "$(probe_auth_token)" = "$TOKEN" ] && { READY=1; break; }
  sleep 0.4
done
# 就绪失败必须在此处显式报错：否则下面各项断言会各报一次「期望 X 实际 []」，
# 把真正的根因（启动失败/端口被占）埋进噪声里；而 server.log 会被 cleanup 删掉。
# kill -0 作为补充：本次进程已退出则无论 READY 如何都不可信。
if [ "$READY" -ne 1 ] || ! kill -0 "$SRV_PID" 2>/dev/null; then
  # 这条分支最常覆盖的其实是**身份不符**：服务端起来了、端口也没被占，只是没采纳 --auth-token
  # （或应答者不是本次进程）。实测那种情况下日志里只有正常启动行、没有任何报错，若文案不提
  # 身份，根因还得人工再推一步。
  echo "❌ 服务未在 12s 内就绪（启动失败／端口被他人抢占／应答者身份不符——即 --auth-token 未被采纳），服务端日志："
  cat "$DATA_DIR/server.log"
  exit 1
fi

jq_get() { python -c "import sys,json;d=json.load(sys.stdin);print($1)"; }

echo "健康检查"
check "/health status" "ok" "$($CURL "$BASE/health" | jq_get "d['status']")"
check "/api/health 文件数" "125" "$($CURL "$BASE/api/health" | jq_get "d['file_count']")"

echo "契约端点"
# list 的信封 success 必须一起断：只断 data 的话，把 success 翻成 False（数据完全正确）仍能
# 全绿（实测如此），而 TC-001 要求每步都返回 {success:true,data:...}。
check "根目录顶级项数" "7" \
  "$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' | jq_get "d['success'] and len(d['data'])")"

PID_SHARED="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' \
  | jq_get "[x['id'] for x in d['data'] if x['name']=='shared_lib'][0]")"
check "shared_lib 子项" "['common', 'hooks', 'i18n']" \
  "$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$PID_SHARED\"}" \
    | jq_get "d['success'] and sorted(x['name'] for x in d['data'])")"

# 必须连字符集一起断：只断长度的话，24 位但非 hex 的 id（如 "zz" + 22 位）照样全绿（实测如此），
# 而 FastGPT 的 ParentIdSchema 是 /^([0-9a-fA-F]{24})?$/，非 hex 直接对接不上。
# 同时显式要求 data 非空：all() 对空序列恒真，正是第 3 轮修掉的那类空洞。
check "id 为 24 位 hex" "True" \
  "$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' \
    | jq_get "len(d['data'])>0 and all(len(x['id'])==24 and all(c in '0123456789abcdefABCDEF' for c in x['id']) for x in d['data'])")"

FID="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$PID_SHARED\"}" \
  | jq_get "[x['id'] for x in d['data'] if x['name']=='common'][0]")"
F2LIST="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$FID\"}")"
F2="$(echo "$F2LIST" | jq_get "d['data'][0]['id']")"
F2NAME="$(echo "$F2LIST" | jq_get "d['data'][0]['name']")"
check "detail 成功" "True" "$($CURL "$BASE/v1/file/detail?id=$F2" -H "$AUTH" | jq_get "d['success']")"
# 断言 rawId 与 id *相等*，而非仅「存在」：只查存在的话，rawId 取任意错值都能通过
check "detail 的 rawId 与 id 一致" "True" "$($CURL "$BASE/v1/file/detail?id=$F2" -H "$AUTH" | jq_get "d['data']['rawId']==d['data']['id']")"
# 断言正文与磁盘上的文件**逐字节相同**，而不是只断 'content' 键存在：只断键存在的话，
# 把 title/content 两个变量对调、或让 content 恒为空串，都能拿到全绿（实测均如此）。
# 而那段文本正是 FastGPT 要摄取进知识库的载荷（TC-006），也是对下游唯一有意义的部分。
check "content 正文与磁盘文件一致" "True" \
  "$($CURL "$BASE/v1/file/content?id=$F2" -H "$AUTH" | jq_get "d['data']['content'] == open(r'$DATA_DIR_WIN/files/shared_lib/common/$F2NAME', encoding='utf-8').read()")"
# 断 url 指向的是**这个文件**，而不是「以 /api/v1/raw/ 开头」：只断前缀的话，read 指向根内
# 任意另一个文件都能全绿（实测如此），而 FastGPT 正是拿这个 url 去取正文的。
check "read 的 url 指向该文件" "/api/v1/raw/shared_lib/common/$F2NAME" \
  "$($CURL "$BASE/v1/file/read?id=$F2" -H "$AUTH" | jq_get "d['data']['url']")"

echo "文件级权限（回归断言：守住 as_posix 统一口径，见 Task 1 Step 8）"
PFDIR="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' \
  | jq_get "[x['id'] for x in d['data'] if x['name']=='test-file-permission'][0]")"
PFLIST="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$PFDIR\"}")"
NOBODY="$(echo "$PFLIST" | jq_get "[x['id'] for x in d['data'] if x['name']=='nobody.txt'][0]")"
RWID="$(echo "$PFLIST" | jq_get "[x['id'] for x in d['data'] if x['name']=='user1_rw.txt'][0]")"
check "nobody.txt 无任何权限" "[]" \
  "$($CURL "$BASE/v1/file/detail?id=$NOBODY" -H "$AUTH" | jq_get "d['data']['permissions']")"
check "user1_rw.txt 写权限未被降级为读" "2" \
  "$($CURL "$BASE/v1/file/detail?id=$RWID" -H "$AUTH" | jq_get "[x['permission'] for x in d['data']['permissions']][0]")"

echo "previewURL 分支"
PVID="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' \
  | jq_get "[x['id'] for x in d['data'] if x['name']=='previewURL'][0]")"
PVID2LIST="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$PVID\"}")"
PVID2="$(echo "$PVID2LIST" | jq_get "d['data'][0]['id']")"
PVID2NAME="$(echo "$PVID2LIST" | jq_get "d['data'][0]['name']")"
check "previewURL 无 content" "False" "$($CURL "$BASE/v1/file/content?id=$PVID2" -H "$AUTH" | jq_get "'content' in d['data']")"
# 断言**完整 URL 相等**（配置前缀 + 文件名），而不是「以某前缀开头」：只断前缀的话，丢掉
# 文件名或丢掉扩展名都能通过（实测均全绿），等于没验证这个 URL 指向真实文件。断言整个串
# 还顺带钉住「前缀来自 --preview-url-base」——它取的是非默认的 $PREVIEW_BASE。
check "previewUrl = 配置前缀 + 文件名" "$PREVIEW_BASE/$PVID2NAME" \
  "$($CURL "$BASE/v1/file/content?id=$PVID2" -H "$AUTH" | jq_get "d['data']['previewUrl']")"
RAW="$($CURL "$BASE/v1/file/read?id=$PVID2" -H "$AUTH" | jq_get "d['data']['url']")"
# previewURL 下是中文文件名：curl 的请求行只能是 ASCII，必须先 percent-encode，
# 否则 h11 在路由前直接回 400；MSYS_NO_PATHCONV=1 防止 Git Bash 把 / 开头参数改写成
# C:/Program Files/Git/...（两者都会让这项断言无端失败）。
RAWENC="$(MSYS_NO_PATHCONV=1 python -c "import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1]))" "$RAW")"
DLCODE="$($CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE$RAWENC" -H "$AUTH")"
check "二进制下载 200" "200" "$DLCODE"
# 正文身份必须单独断：只断 200 的话，把 raw 改成返回根内任意另一个文件的字节仍能全绿（实测
# 如此），而这个端点是 previewURL 目录下文件的**唯一**正文通道（/v1/file/content 对该目录
# 不返回正文），正是 FastGPT 真去取内容的地方。这里与磁盘上那份二进制逐字节比对。
check "下载正文与磁盘文件逐字节一致" "True" \
  "$(cmp -s "$CURL_SINK" "$DATA_DIR_WIN/files/previewURL/$PVID2NAME" && echo True || echo False)"

echo "鉴权与异常"
check "无 token → 401" "401" "$($CURL -o "$CURL_SINK" -w '%{http_code}' -X POST "$BASE/v1/file/list" -H 'Content-Type: application/json' -d '{}')"
check "错 token → 401" "401" "$($CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE/v1/file/detail?id=deadbeefdeadbeefdeadbeef" -H 'Authorization: Bearer wrong')"
# 下载端点也要验鉴权：它带 Authorization 且是 FastGPT 真正去取正文的端点，把它自己的
# get_username 删掉会让该端点完全公开，而其余断言照样全绿（实测如此）。
check "下载端点无 token → 401" "401" "$($CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE$RAWENC")"
check "未知 id → success=false" "False" "$($CURL "$BASE/v1/file/detail?id=deadbeefdeadbeefdeadbeef" -H "$AUTH" | jq_get "d['success']")"
check "未知 parentId → 空数组" "[]" "$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{"parentId":"deadbeefdeadbeefdeadbeef"}' | jq_get "d['success'] and d['data']")"
# 路径穿越：只断言 403/404 是弱断言——目标不存在时，即便守卫被删也只会 404（实测如此：
# 删掉 resolve_path 的 is_relative_to 守卫后，穿越 /etc/passwd 仍返回 404，本行照样通过）。
# 故先在**数据根之外**放一个哨兵文件，再穿越到它：守卫在则 403 拒绝，守卫失效则会把根外
# 文件读出（200）——「根外文件不得泄漏」才是这里真正要守的性质。
# 注意 --path-as-is 是承重的：去掉它 curl 会先规范化掉 `..`，请求变成
# /api/v1/raw/sentinel-outside.txt（根内真实文件），本项立刻退化成恒真的空断言。
echo "decoy-outside-root" > "$DATA_DIR_WIN/sentinel-outside.txt"
check "路径穿越不泄漏根外文件" "True" \
  "$($CURL --path-as-is -o "$CURL_SINK" -w '%{http_code}' "$BASE/api/v1/raw/../sentinel-outside.txt" -H "$AUTH" | grep -qE '^(403|404)$' && echo True || echo False)"
# 断言精确集合，而不是 all('test' in name)：all 对空序列恒为真，于是「搜索返回空集」和
# 「把子串匹配误写成相等匹配」两种改法都能拿到全绿（实测均如此）。
check "搜索过滤 test" "['test-file-permission']" \
  "$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{"searchKey":"test"}' | jq_get "sorted(x['name'] for x in d['data'])")"
# 大小写不敏感必须**单独**一项：上面那项的查询串与命中文件名都是小写，case-sensitive 的
# 实现照样通过（实测如此），而 ET-009 明确要求不区分大小写——两条语义各要一项才钉得住。
check "搜索过滤 大小写不敏感" "['test-file-permission']" \
  "$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{"searchKey":"TEST"}' | jq_get "sorted(x['name'] for x in d['data'])")"

echo "留痕与内省"
check "留痕有记录" "True" "$($CURL "$BASE/log" | jq_get "len(d['entries'])>0")"
check "留痕含 401 条目" "True" "$($CURL "$BASE/log" | jq_get "any(str(e['status'])=='401' for e in d['entries'])")"
check "/config 文件数" "125" "$($CURL "$BASE/config" | jq_get "d['file_count']")"
# 证明服务端确实采纳了 --data-dir：在**请求的数据根内**新增一个文件，再用 /config 的
# file_count 读回。这里只能用 /config：count_files 是实时遍历、不走缓存，而列表端点走的
# _all_paths 带缓存，看不到中途新增的文件。若服务端忽略该参数、另建了一棵树，这里仍是 125，
# 本项即变红——而「忽略 --data-dir」正是让路径穿越那项退化成恒真 404 的前提条件。
MARKER="$DATA_DIR_WIN/files/zz-marker-$$.txt"
echo "marker" > "$MARKER"
check "data-dir 被采纳（根内新增文件可见）" "126" "$($CURL "$BASE/config" | jq_get "d['file_count']")"
rm -f "$MARKER"

echo
# 收尾再确认一次身份与存活：断言期间本次进程若已退出，PASS 同样不可信——那只能说明
# 中途有别的进程在应答（就绪判断只覆盖了启动那一刻）。
if ! kill -0 "$SRV_PID" 2>/dev/null; then
  echo "❌ 冒烟期间本次服务进程已退出，结果不可信，服务端日志："
  cat "$DATA_DIR/server.log"
  exit 1
fi
echo "════ 通过 $PASS 项，失败 $FAIL 项 ════"
[ "$FAIL" -eq 0 ] || { echo "服务端日志尾部："; tail -20 "$DATA_DIR/server.log"; exit 1; }
```

- [ ] **Step 2: 赋予执行权限并运行**

Run:
```bash
chmod +x scripts/smoke_mock_file_server.sh && bash scripts/smoke_mock_file_server.sh
```

Expected（最后一行）：`════ 通过 27 项，失败 0 项 ════`

> 若某项失败，脚本会打印 `期望 [...] 实际 [...]` 并输出服务端日志尾部。逐项对照 Task 2/3 的实现修正。

- [ ] **Step 3: 验证退出码**

Run:
```bash
bash scripts/smoke_mock_file_server.sh > /dev/null 2>&1; echo "exit=$?"
```

Expected: `exit=0`

- [ ] **Step 4: Commit**

```bash
git add scripts/smoke_mock_file_server.sh
git commit -m "test(mock-file): 服务端契约冒烟脚本（27 项断言）"
```

---

### Task 5: 后端 —— `MockFile` 模型与 schema

**Files:**
- Modify: `backend/app/models.py`（文件末尾追加）
- Modify: `backend/app/schemas.py:157-160`（在 `MockToolResponse` 之后插入）

- [ ] **Step 1: 加 `MockFile` 模型**

在 `backend/app/models.py` 的 `MockTool` 类**之后**追加：

```python
class MockFile(Base):
    """Mock 文件库 Server 配置（FastGPT API 知识库「自定义 API」调用验证）

    与 MockTool 同构，去掉 MCP/HTTP 形态开关，改为文件库专属字段：
      auth_token        —— 对应 FastGPT API 知识库的 authorization（作为 Bearer token 校验）
      base_path         —— 对应 FastGPT API 知识库的 basePath（目录树顶层挂载点）
      preview_url_base  —— previewURL 目录下文件指向的外部地址前缀
    """
    __tablename__ = "mock_files"
    __table_args__ = (
        UniqueConstraint("host", "port", name="uq_mock_files_host_port"),
    )
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, default="")                 # 配置名称
    host = Column(Text, default="0.0.0.0")          # 绑定 IP
    port = Column(Integer, default=19002)           # 端口（沿用 Mock 工具 190xx 段）
    description = Column(Text, default="")          # 备注
    keep_running = Column(Boolean, default=False)   # 崩溃自愈：=1 时由 reconcile 拉起
    auth_token = Column(Text, default="test123")    # FastGPT authorization（Bearer）
    base_path = Column(Text, default="")            # FastGPT basePath
    preview_url_base = Column(Text, default="http://10.57.1.91:9998")  # previewURL 前缀
    creator = Column(Text, default="")
```

- [ ] **Step 2: 加 schema**

在 `backend/app/schemas.py` 的 `MockToolResponse` 类**之后**（`# ---------- Auth ----------` 之前）插入：

```python
# ---------- MockFile ----------
class MockFileCreate(BaseModel):
    name: str = ""
    host: str = "0.0.0.0"
    port: int = 19002
    description: str = ""
    keep_running: bool = False
    auth_token: str = "test123"
    base_path: str = ""
    preview_url_base: str = "http://10.57.1.91:9998"
    creator: str = ""


class MockFileResponse(MockFileCreate):
    id: int
    model_config = ConfigDict(from_attributes=True)
```

- [ ] **Step 3: 验证模型与 schema 可导入且字段齐全**

Run:
```bash
cd backend && python -c "
from app.models import MockFile
from app.schemas import MockFileCreate, MockFileResponse
cols = [c.name for c in MockFile.__table__.columns]
print('cols =', cols)
print('port default =', MockFile.__table__.c.port.default.arg)
print('unique =', [c.name for c in MockFile.__table__.constraints if c.name])
print('schema fields =', sorted(MockFileCreate.model_fields))
"
```

Expected:
```
cols = ['id', 'name', 'host', 'port', 'description', 'keep_running', 'auth_token', 'base_path', 'preview_url_base', 'creator']
port default = 19002
unique = ['uq_mock_files_host_port']
schema fields = ['auth_token', 'base_path', 'creator', 'description', 'host', 'keep_running', 'name', 'port', 'preview_url_base']
```

- [ ] **Step 4: Commit**

```bash
git add backend/app/models.py backend/app/schemas.py
git commit -m "feat(mock-file): MockFile 模型与 Pydantic schema"
```

---

### Task 6: 后端 —— DB 迁移（唯一索引兜底）

**Files:**
- Modify: `backend/app/database.py:142`（在 `mock_tools` 迁移块之后、`seed_users()` 之前）

- [ ] **Step 1: 加幂等迁移块**

在 `backend/app/database.py` 的 `mock_tools` 迁移 `try/except` 块**之后**、`seed_users()` 调用**之前**插入：

```python
    # 迁移 mock_files：(host, port) 唯一（表由 create_all 自动建，模型自带唯一约束；此处幂等兜底）
    try:
        mf_cols = [c["name"] for c in insp.get_columns("mock_files")]
        with engine.connect() as conn:
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_mock_files_host_port "
                "ON mock_files(host, port)"
            ))
            # 旧表补列兜底（新增字段时同步在此追加）
            if "auth_token" not in mf_cols:
                conn.execute(text("ALTER TABLE mock_files ADD COLUMN auth_token TEXT DEFAULT 'test123'"))
            if "base_path" not in mf_cols:
                conn.execute(text("ALTER TABLE mock_files ADD COLUMN base_path TEXT DEFAULT ''"))
            if "preview_url_base" not in mf_cols:
                conn.execute(text(
                    "ALTER TABLE mock_files ADD COLUMN preview_url_base TEXT DEFAULT 'http://10.57.1.91:9998'"
                ))
            conn.commit()
    except Exception:
        pass
```

- [ ] **Step 2: 跑迁移，验证表与索引存在**

Run:
```bash
cd backend && python -c "
from app.database import init_db, engine
from sqlalchemy import inspect
init_db()
insp = inspect(engine)
print('表存在 =', insp.has_table('mock_files'))
print('列 =', [c['name'] for c in insp.get_columns('mock_files')])
print('索引 =', [i['name'] for i in insp.get_indexes('mock_files')])
"
```

Expected:
```
表存在 = True
列 = ['id', 'name', 'host', 'port', 'description', 'keep_running', 'auth_token', 'base_path', 'preview_url_base', 'creator']
索引 = ['uq_mock_files_host_port']
```

- [ ] **Step 3: 验证幂等（再跑一次不报错）**

Run:
```bash
cd backend && python -c "from app.database import init_db; init_db(); init_db(); print('idempotent OK')"
```

Expected: `idempotent OK`

- [ ] **Step 4: Commit**

```bash
git add backend/app/database.py
git commit -m "feat(mock-file): mock_files 表唯一索引与补列迁移"
```

---

### Task 7: 后端 —— 通用 CRUD 注册

**Files:**
- Modify: `backend/app/routers/crud.py:67`（`TABLE_CONFIG` 末尾）
- Modify: `backend/app/routers/crud.py:71`（`_MOCK_HOSTPORT_TABLES`）

- [ ] **Step 1: 注册表配置**

在 `backend/app/routers/crud.py` 的 `TABLE_CONFIG` 中，`"mock_tools"` 条目**之后**追加：

```python
    "mock_files": {
        "model": m.MockFile,
        "create_schema": s.MockFileCreate,
        "response_schema": s.MockFileResponse,
        "fields": ["name", "host", "port", "description", "keep_running",
                   "auth_token", "base_path", "preview_url_base", "creator"],
        "owner_field": "creator",
    },
```

- [ ] **Step 2: 加入端口防重表集合**

把 `_MOCK_HOSTPORT_TABLES` 一行改为：

```python
# 参与 (host, port) 唯一防重的 Mock 表（三种 mock 分表各自唯一，不跨表）
_MOCK_HOSTPORT_TABLES = {"mock_models", "mock_tools", "mock_files"}
```

- [ ] **Step 3: 验证 CRUD 路由已注册**

Run:
```bash
cd backend && python -c "
from app.routers import crud
paths = sorted(r.path for r in crud.router.routes if 'mock_files' in r.path)
print(paths)
print('in hostport set =', 'mock_files' in crud._MOCK_HOSTPORT_TABLES)
"
```

Expected:
```
['/mock_files', '/mock_files/{item_id}']
in hostport set = True
```

- [ ] **Step 4: Commit**

```bash
git add backend/app/routers/crud.py
git commit -m "feat(mock-file): 通用 CRUD 注册 mock_files 表"
```

---

### Task 8: 后端 —— `mock_manager` 新增 kind=files

**Files:**
- Modify: `backend/app/mock_manager.py`

这是**唯一触碰 mock_llm / mock_tools 共用代码**的任务，务必按 Step 5 做回归。

- [ ] **Step 1: 更新模块 docstring 并注册 kind**

在 `backend/app/mock_manager.py` 中：

1. 把顶部 docstring 第 13-15 行（`kind 泛化：llm ... 与 tools ...` 那段）改为：

```
kind 泛化：llm（mock_llm_server.py）、tools（mock_tool_server.py）、
files（mock_file_server.py，FastGPT API 知识库验证）。三表独立，pidfile/日志用不同
前缀（mock- / mktool- / mkfile-），argv 识别串不同，互不误收养；
同 (host, port) 在不同 kind 下各自可用，真撞端口由 start 的 TCP 探测按 409 拒绝。
```

2. 在 `TOOL_SCRIPT = ...` 之后追加：

```python
FILE_SCRIPT = _BACKEND_DIR / "tools" / "mock_file_server.py"
```

3. 把 `_KIND_INFO` 改为：

```python
_KIND_INFO: dict[str, dict] = {
    "llm":   {"script": str(MOCK_SCRIPT), "tag": "mock_llm_server.py",  "pfx": "mock"},
    "tools": {"script": str(TOOL_SCRIPT), "tag": "mock_tool_server.py", "pfx": "mktool"},
    "files": {"script": str(FILE_SCRIPT), "tag": "mock_file_server.py", "pfx": "mkfile"},
}
```

- [ ] **Step 2: 加实例数据目录推导**

在 `_RUNTIME_DIR = ...` 定义**之后**追加：

```python
# Mock 文件库演示文件树根目录（每个实例独占一份，启动时清空重建）
_FILES_DIR = Path(
    os.environ.get("MOCK_FILES_DIR", str(_REPO_ROOT / "data" / "runtime" / "mockfiles"))
)


def files_dir(cfg) -> Path:
    """该实例的数据目录。由平台拼好（含实例 id）后经 --data-dir 传给服务端，
    服务端不感知实例 id，故各实例的 rmtree 只清自己的目录。"""
    return _FILES_DIR / str(cfg.id) / "files"
```

- [ ] **Step 3: `_start_locked` 加 files 分支 argv**

把 `_start_locked` 中现有的 `if kind == "tools": ...` 块改为 `if / elif` 两分支：

```python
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
    elif kind == "files":
        extra_argv = [
            "--auth-token", str(getattr(cfg, "auth_token", "test123") or ""),
            "--base-path", str(getattr(cfg, "base_path", "") or ""),
            "--preview-url-base", str(getattr(cfg, "preview_url_base", "") or ""),
            "--data-dir", str(files_dir(cfg)),
        ]
```

- [ ] **Step 4: 加对外薄封装 + 分发映射表，并改 reconcile**

1. 在 `stop_tool` 之后追加：

```python
def stop_file(cfg) -> dict:
    """停止 Mock 文件库 Server（kind=files）。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _stop_locked(cfg, "files")
```

2. 在 `status_tool` 之后追加：

```python
def status_file(cfg) -> dict:
    """Mock 文件库 Server 真实状态（kind=files）。"""
    return _status(cfg, "files")
```

3. 在 `start_tool` 之后追加：

```python
def start_file(cfg) -> dict:
    """启动 Mock 文件库 Server（kind=files）；auth_token/base_path/preview_url_base/data-dir 透传为 argv。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _start_locked(cfg, "files")
```

4. 在 `reconcile_mock_servers` **之前**插入分发映射表：

```python
# kind → 启动函数（新增 kind 时必须同步登记，否则 reconcile 会把该 kind 误分发给别的启动函数）
_START_FN = {"llm": start_mock, "tools": start_tool, "files": start_file}
```

5. 在 `reconcile_mock_servers` 里，把

```python
    targets = [("llm", m.MockModel)]
    if hasattr(m, "MockTool"):
        targets.append(("tools", m.MockTool))
```

改为：

```python
    targets = [("llm", m.MockModel)]
    if hasattr(m, "MockTool"):
        targets.append(("tools", m.MockTool))
    if hasattr(m, "MockFile"):
        targets.append(("files", m.MockFile))
```

并把循环内的

```python
        for kind, Model in targets:
            start_fn = start_tool if kind == "tools" else start_mock
```

改为：

```python
        for kind, Model in targets:
            start_fn = _START_FN[kind]
```

同时把 `reconcile_mock_servers` 的 docstring 第一行改为：

```
    """启动时调用：对账 mock_models（llm）/ mock_tools（tools）/ mock_files（files）与真实进程。
```

- [ ] **Step 5: 验证 kind 注册与回归 mock_llm / mock_tools**

Run:
```bash
cd backend && python -c "
from app import mock_manager as mm
print('kinds =', sorted(mm._KIND_INFO))
print('start_fn 键 =', sorted(mm._START_FN))
print('llm 前缀 =', mm._KIND_INFO['llm']['pfx'], '| tools 前缀 =', mm._KIND_INFO['tools']['pfx'], '| files 前缀 =', mm._KIND_INFO['files']['pfx'])
assert len({mm._KIND_INFO[k]['pfx'] for k in mm._KIND_INFO}) == 3, 'pidfile 前缀必须互不相同'
assert len({mm._KIND_INFO[k]['tag'] for k in mm._KIND_INFO}) == 3, 'argv 识别串必须互不相同'
print('files_dir 形状 =', mm._FILES_DIR)
print('OK')
"
```

Expected:
```
kinds = ['files', 'llm', 'tools']
start_fn 键 = ['files', 'llm', 'tools']
llm 前缀 = mock | tools 前缀 = mktool | files 前缀 = mkfile
files_dir 形状 = .../data/runtime/mockfiles
OK
```

- [ ] **Step 6: 回归验证 —— mock_llm / mock_tools 对外函数与行为未变**

Run:
```bash
cd backend && python -c "
from app import mock_manager as mm
import inspect
# 对外函数必须全部仍在，且签名不变（cfg 单参）
for fn in ('start_mock','stop_mock','status_mock','start_tool','stop_tool','status_tool','start_file','stop_file','status_file','reconcile_mock_servers'):
    assert hasattr(mm, fn), fn
    if fn != 'reconcile_mock_servers':
        assert len(inspect.signature(getattr(mm, fn)).parameters) == 1, fn
print('对外 API 完整 OK')
"
```

Expected: `对外 API 完整 OK`

- [ ] **Step 7: Commit**

```bash
git add backend/app/mock_manager.py
git commit -m "feat(mock-file): mock_manager 新增 kind=files 并补 reconcile 分发映射表"
```

---

### Task 9: 后端 —— `routers/mock_files.py` 与 `main.py` 挂载

**Files:**
- Create: `backend/app/routers/mock_files.py`
- Modify: `backend/app/main.py:14`（import）与 `:37`（include_router）

> **复用决定：** `get_host_ip()` 已存在于 `routers/mock_tools.py`，此处**直接 import 复用**，避免第二份拷贝；`mock_tools.py` 保持零改动（它是刚合入的模块，不动最安全）。若将来出现第三个消费者，再抽到 `app/net_utils.py`。

- [ ] **Step 1: 写路由文件**

创建 `backend/app/routers/mock_files.py`：

```python
"""Mock 文件库 Server 运行控制（镜像 mock_tools.py）+ 日志代理 + 内网 IP 探测。

地址说明：提供给 FastGPT API 知识库的 URL 需要"具体内网 IP"而非浏览器 host / 0.0.0.0 / 127.0.0.1，
这里在 start / status 响应里用 get_host_ip() 探测平台所在内网 IP，供前端直接拼 URL。
「最近调用日志」经 GET /mock-files/{id}/log 由后端回环读取该实例 /log（避免跨域）。
"""

import json
import urllib.request
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..auth import get_current_user
from .. import models as m
from .. import mock_manager as mm
from .mock_tools import get_host_ip  # 复用内网 IP 探测（纯函数，无副作用）

router = APIRouter()


def _loopback_host(cfg) -> str:
    host = cfg.host or "0.0.0.0"
    return "127.0.0.1" if host in ("0.0.0.0", "::") else host


def _decorate(st: dict, cfg) -> dict:
    """运行中补充分发配置所需字段：绑定 host/port + 探测内网 IP + 文件库专属字段。"""
    if st.get("running"):
        st["host"] = cfg.host
        st["port"] = int(cfg.port)
        st["ip"] = get_host_ip()
        st["scheme"] = "http"
        st["auth_token"] = str(getattr(cfg, "auth_token", "") or "")
        st["base_path"] = str(getattr(cfg, "base_path", "") or "")
    return st


@router.get("/mock-files/status/all")
def get_all_status(
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询所有 Mock 文件库配置的真实运行状态（仅返回运行中的，契约与 mock-tools 一致）"""
    result = {}
    for cfg in db.query(m.MockFile).all():
        st = mm.status_file(cfg)
        if st["running"]:
            result[str(cfg.id)] = _decorate(st, cfg)
    return result


@router.get("/mock-files/{config_id}/status")
def get_status(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询单个 Mock 文件库 Server 真实运行状态（运行中附带可复制配置所需字段）"""
    cfg = db.query(m.MockFile).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 文件库配置不存在")
    return _decorate(mm.status_file(cfg), cfg)


@router.post("/mock-files/{config_id}/start")
def start_file(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """启动 Mock 文件库 Server：就绪(/health)后才算成功，失败如实报错"""
    cfg = db.query(m.MockFile).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 文件库配置不存在")
    try:
        result = mm.start_file(cfg)
    except mm.MockError as e:
        raise HTTPException(status_code=e.status, detail=e.message)
    # start 已确认 running；补上探测内网 IP 与文件库字段供前端拼配置
    result["ip"] = get_host_ip()
    result["scheme"] = "http"
    result["auth_token"] = str(cfg.auth_token or "")
    result["base_path"] = str(cfg.base_path or "")
    return result


@router.post("/mock-files/{config_id}/stop")
def stop_file(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """停止 Mock 文件库 Server：通过 pidfile/进程扫描拿到真实 pid 再发信号"""
    cfg = db.query(m.MockFile).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 文件库配置不存在")
    try:
        return mm.stop_file(cfg)
    except mm.MockError as e:
        raise HTTPException(status_code=e.status, detail=e.message)


@router.get("/mock-files/{config_id}/log")
def get_log(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取实例「最近调用日志」：进程存活时后端回环 fetch 该实例 /log（无跨域）。"""
    cfg = db.query(m.MockFile).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 文件库配置不存在")
    st = mm.status_file(cfg)
    if not st["running"]:
        return {"running": False, "message": "实例未运行，无日志", "entries": [], "counts": {}}
    url = f"http://{_loopback_host(cfg)}:{int(cfg.port)}/log"
    try:
        with urllib.request.urlopen(url, timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        return {"running": True, "message": f"读取日志失败: {e}", "entries": [], "counts": {}}
    return {"running": True, **data}
```

- [ ] **Step 2: 在 `main.py` 挂载**

把 `backend/app/main.py` 第 14 行的 import 改为：

```python
from .routers import auth, crud, deploy, model_config, auto_update, mock_llm, mock_tools, mock_files
```

并在 `app.include_router(mock_tools.router, ...)` 之后追加：

```python
app.include_router(mock_files.router, prefix="/api", tags=["mock_files"])
```

- [ ] **Step 3: 验证路由已注册且与 mock-tools 路径不冲突**

Run:
```bash
cd backend && python -c "
from app.main import app
paths = sorted({r.path for r in app.routes if 'mock-file' in r.path or 'mock_files' in r.path})
for p in paths: print(p)
"
```

Expected:
```
/api/mock-files/{config_id}/log
/api/mock-files/{config_id}/start
/api/mock-files/{config_id}/status
/api/mock-files/status/all
/api/mock_files
/api/mock_files/{item_id}
```

- [ ] **Step 4: Commit**

```bash
git add backend/app/routers/mock_files.py backend/app/main.py
git commit -m "feat(mock-file): mock_files 路由与 main 挂载"
```

---

### Task 10: 后端冒烟 —— 启停 / 端口冲突 / 收养 / 回归

**Files:** 无（纯验证任务）

> 需要后端在运行。若在本地：`python scripts/restart_with_log.py`（或在远程环境按既有流程上传后重启）。下文用 `$TK` 表示管理员 token。

- [ ] **Step 1: 取 token 并创建实例**

Run:
```bash
B=http://127.0.0.1:8000
TK=$(curl -s -X POST "$B/api/auth/login" -H 'Content-Type: application/json' \
  -d '{"username":"21554","password":"21554"}' | python -c "import sys,json;print(json.load(sys.stdin)['access_token'])")
echo "token ok"

curl -s -X POST "$B/api/mock_files" -H "Authorization: Bearer $TK" -H 'Content-Type: application/json' \
  -d '{"name":"文件库联调","host":"0.0.0.0","port":19003,"description":"smoke","auth_token":"test123","base_path":"","preview_url_base":"http://10.57.1.91:9998"}'
echo
```

Expected: 返回含 `"id": <N>` 与 `"port": 19003` 的 JSON。（登录接口名/返回字段如与实现不同，按 `backend/app/routers/auth.py` 实际为准。）

- [ ] **Step 2: 启动 → 状态 → 停止**

```bash
ID=<上一步的 id>

echo "--- start ---"
curl -s -X POST "$B/api/mock-files/$ID/start" -H "Authorization: Bearer $TK"; echo
# 预期: {"status":"started","pid":<pid>,...,"ip":"<内网IP>","auth_token":"test123","base_path":"","scheme":"http"}

echo "--- status ---"
curl -s "$B/api/mock-files/$ID/status" -H "Authorization: Bearer $TK"; echo
# 预期: running=true，带去重后的 pid/host/port/ip/auth_token/base_path

echo "--- 幂等再启动 ---"
curl -s -X POST "$B/api/mock-files/$ID/start" -H "Authorization: Bearer $TK"; echo
# 预期: status=running（不产生第二个进程）
ps -ef | grep mock_file_server.py | grep -v grep | wc -l
# 预期: 1

echo "--- 打一次契约端点产生留痕 ---"
IP=$(curl -s "$B/api/mock-files/$ID/status" -H "Authorization: Bearer $TK" | python -c "import sys,json;print(json.load(sys.stdin)['ip'])")
curl -s -X POST "http://$IP:19003/v1/file/list" -H "Authorization: Bearer test123" \
  -H 'Content-Type: application/json' -d '{}' | head -c 120; echo

echo "--- log 代理 ---"
curl -s "$B/api/mock-files/$ID/log" -H "Authorization: Bearer $TK" \
  | python -c "import sys,json;d=json.load(sys.stdin);print('running=',d['running'],'entries=',len(d['entries']))"
# 预期: running= True entries= 1

echo "--- stop ---"
curl -s -X POST "$B/api/mock-files/$ID/stop" -H "Authorization: Bearer $TK"; echo
# 预期: {"status":"stopped","pid":<pid>}

echo "--- 停止后 log 代理不报 500 ---"
curl -s -o /dev/null -w '%{http_code}\n' "$B/api/mock-files/$ID/log" -H "Authorization: Bearer $TK"
# 预期: 200（body 里 running=false）
```

- [ ] **Step 3: 端口冲突与端口防重**

```bash
# 用一个非本项目进程占住端口
python -c "
import socket,time
s=socket.socket(); s.bind(('0.0.0.0',19004)); s.listen(1); time.sleep(60)
" &
sleep 1

curl -s -X POST "$B/api/mock_files" -H "Authorization: Bearer $TK" -H 'Content-Type: application/json' \
  -d '{"name":"占端口","host":"0.0.0.0","port":19004}' | python -c "import sys,json;print('created id', json.load(sys.stdin)['id'])"
CID=<上一步 id>
curl -s -o /dev/null -w 'start -> %{http_code}\n' -X POST "$B/api/mock-files/$CID/start" -H "Authorization: Bearer $TK"
# 预期: start -> 409

# (host,port) 防重
curl -s -o /dev/null -w 'dup -> %{http_code}\n' -X POST "$B/api/mock_files" \
  -H "Authorization: Bearer $TK" -H 'Content-Type: application/json' \
  -d '{"name":"重复端口","host":"0.0.0.0","port":19003}'
# 预期: dup -> 400
kill %1 2>/dev/null
```

- [ ] **Step 4: reconcile 收养 + keep_running 自愈**

```bash
# 启动实例后重启后端，观察收养
curl -s -X POST "$B/api/mock-files/$ID/start" -H "Authorization: Bearer $TK" > /dev/null
python scripts/restart_with_log.py
sleep 8
grep -o "\[mock\] reconcile 完成: {[^}]*}" <重启日志路径> | tail -1
# 预期: summary 的 total 含三种 mock，adopted 至少 +1（files 实例被收养）
curl -s "$B/api/mock-files/$ID/status" -H "Authorization: Bearer $TK" | python -c "import sys,json;print('running=',json.load(sys.stdin)['running'])"
# 预期: running= True
```

- [ ] **Step 5: 回归 —— mock_llm 与 mock_tools 仍然正常（对应设计文档 RT-001/RT-002）**

```bash
# 对已存在的 mock_tools 实例（id=902 见 data/runtime/mock/mktool-902.log）
curl -s "$B/api/mock-tools/902/status" -H "Authorization: Bearer $TK"; echo
curl -s -X POST "$B/api/mock-tools/902/stop" -H "Authorization: Bearer $TK"; echo
curl -s -X POST "$B/api/mock-tools/902/start" -H "Authorization: Bearer $TK"; echo
curl -s "$B/api/mock-tools/902/log" -H "Authorization: Bearer $TK" | head -c 120; echo
# 预期: 停止/启动/日志代理行为与本次改动前完全一致（pidfile 仍为 mktool-902.json）

# mock_llm 同理
curl -s "$B/api/mock-llm/901/status" -H "Authorization: Bearer $TK"; echo
# 预期: 与改动前一致（pidfile 仍为 mock-901.json）
```

- [ ] **Step 6: 清理冒烟数据**

```bash
curl -s -X POST "$B/api/mock-files/$ID/stop" -H "Authorization: Bearer $TK" > /dev/null
curl -s -X DELETE "$B/api/mock-files/$ID" -H "Authorization: Bearer $TK" -o /dev/null -w 'del -> %{http_code}\n'
curl -s -X DELETE "$B/api/mock_files/$CID" -H "Authorization: Bearer $TK" -o /dev/null -w 'del -> %{http_code}\n'
# 预期: 两个 200（若无 body 则为 204）
```

- [ ] **Step 7: Commit（若 Step 1-6 过程中有修正代码）**

```bash
git add -A backend/
git commit -m "fix(mock-file): 冒烟修正"
```

> 若无改动则跳过本步。

---

### Task 11: 前端 —— `api/mock_files.ts`

**Files:**
- Create: `frontend/src/api/mock_files.ts`

- [ ] **Step 1: 写 API 封装**

创建 `frontend/src/api/mock_files.ts`：

```ts
import client from './client'

export interface FileStatus {
  running: boolean
  pid?: number
  host?: string
  port?: number
  /** 探测到的具体内网 IP（运行中返回），供前端拼接可复制给 FastGPT 的配置 */
  ip?: string
  scheme?: 'http' | 'https'
  auth_token?: string
  base_path?: string
}

export async function startFileServer(configId: number) {
  const { data } = await client.post(`/mock-files/${configId}/start`)
  return data as FileStatus & { status: string }
}

export async function stopFileServer(configId: number) {
  const { data } = await client.post(`/mock-files/${configId}/stop`)
  return data as { status: string }
}

export async function getFileStatus(configId: number) {
  const { data } = await client.get(`/mock-files/${configId}/status`)
  return data as FileStatus
}

export async function getAllFileStatus() {
  const { data } = await client.get('/mock-files/status/all')
  return data as Record<string, FileStatus>
}

/** 读取实例「最近调用日志」（后端代理，无跨域） */
export async function getFileLog(configId: number) {
  const { data } = await client.get(`/mock-files/${configId}/log`)
  return data as {
    running: boolean
    message?: string
    entries?: { ts: string; src: string; endpoint: string; params: string; status: number | string; resp_preview: string }[]
    counts?: Record<string, number>
  }
}
```

- [ ] **Step 2: 类型检查**

`package.json` 的 `build` 脚本是 `vue-tsc -b && vite build`，故直接用它做类型检查：

Run:
```bash
cd frontend && npx vue-tsc -b 2>&1 | head -20
```

Expected: 无输出（无类型错误）。本文件不依赖任何尚未创建的组件，此步单独通过即说明封装层类型正确。

- [ ] **Step 3: Commit**

```bash
git add frontend/src/api/mock_files.ts
git commit -m "feat(mock-file): 前端启停/状态/日志 API 封装"
```

---

### Task 12: 前端 —— `MockFilesModal.vue`

**Files:**
- Create: `frontend/src/components/MockFilesModal.vue`

结构镜像 `MockToolsModal.vue`：实例表格 + 增改表单 + 「连接」面板（可复制的 FastGPT 配置 + 契约 curl + 最近调用日志）。去掉 MCP/HTTP/HTTPS 形态与 MCP 鉴权，改为文件库的 `auth_token` / `base_path` / `preview_url_base`。

- [ ] **Step 1: 写组件**

创建 `frontend/src/components/MockFilesModal.vue`：

```vue
<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue'
import { useAuthStore } from '../stores/auth'
import {
  startFileServer, stopFileServer, getAllFileStatus, getFileLog,
  type FileStatus,
} from '../api/mock_files'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const auth = useAuthStore()

interface FileConfig {
  id: number
  name: string
  host: string
  port: number
  description: string
  creator: string
  auth_token: string
  base_path: string
  preview_url_base: string
}

interface LogEntry {
  ts: string
  src: string
  endpoint: string
  params: string
  status: number | string
  resp_preview: string
}

const configs = ref<FileConfig[]>([])
const loading = ref(false)
const statusMap = ref<Record<string, FileStatus>>({})
const actionLoading = ref<Record<number, boolean>>({})

// 编辑表单
const showForm = ref(false)
const editingId = ref<number | null>(null)
const form = ref({
  name: '',
  host: '0.0.0.0',
  port: 19002,
  auth_token: 'test123',
  base_path: '',
  preview_url_base: 'http://10.57.1.91:9998',
  description: '',
})

let pollTimer: ReturnType<typeof setInterval> | null = null

// 保存时若改了这些且实例在运行，须自动重启才能生效（配置经 argv 透传，不热更新）
const RUNTIME_FIELDS: (keyof FileConfig)[] = ['host', 'port', 'auth_token', 'base_path', 'preview_url_base']

function runtimeChanged(prev: FileConfig, cur: Record<string, any>): boolean {
  return RUNTIME_FIELDS.some(k => String(prev[k]) !== String(cur[k]))
}

async function loadConfigs() {
  loading.value = true
  try {
    const token = localStorage.getItem('token')
    const res = await fetch('/api/mock_files', {
      headers: { Authorization: `Bearer ${token || ''}` },
    })
    if (res.ok) configs.value = await res.json()
  } finally {
    loading.value = false
  }
}

async function refreshStatus() {
  try {
    statusMap.value = await getAllFileStatus()
  } catch { /* ignore */ }
}

function startPolling() {
  if (pollTimer) return
  refreshStatus()
  pollTimer = setInterval(refreshStatus, 3000)
}

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
}

watch(() => props.show, (val) => {
  if (val) { loadConfigs(); startPolling() }
  else { stopPolling(); closeExample() }
})

onUnmounted(() => { stopPolling(); stopLogPolling() })

function openAdd() {
  editingId.value = null
  form.value = { name: '', host: '0.0.0.0', port: 19002, auth_token: 'test123',
                 base_path: '', preview_url_base: 'http://10.57.1.91:9998', description: '' }
  showForm.value = true
}

function openEdit(row: FileConfig) {
  editingId.value = row.id
  form.value = {
    name: row.name,
    host: row.host,
    port: row.port,
    auth_token: row.auth_token || 'test123',
    base_path: row.base_path || '',
    preview_url_base: row.preview_url_base || 'http://10.57.1.91:9998',
    description: row.description,
  }
  showForm.value = true
}

async function handleSave() {
  if (!form.value.name.trim()) { alert('请填写名称'); return }
  if (!form.value.host.trim()) { alert('请填写 IP 地址'); return }
  if (!form.value.auth_token.trim()) { alert('请填写 Bearer Token（对应 FastGPT 的 authorization）'); return }

  const editing = editingId.value
  const prev = editing != null ? configs.value.find(c => c.id === editing) : null
  const wasRunning = prev != null && isRunning(editing!)
  const restartNeeded = wasRunning && prev != null && runtimeChanged(prev, { ...form.value } as any)
  const token = localStorage.getItem('token')
  const url = editing != null ? `/api/mock_files/${editing}` : '/api/mock_files'
  const method = editing != null ? 'PUT' : 'POST'
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
      body: JSON.stringify(form.value),
    })
    if (!res.ok) {
      const d = await res.json().catch(() => ({}))
      alert(d.detail || '保存失败')
      return
    }
    showForm.value = false
    if (restartNeeded && editing != null) {
      try {
        await stopFileServer(editing)
        const st = await startFileServer(editing)
        if (st?.ip) {
          statusMap.value = { ...statusMap.value, [String(editing)]: {
            running: true, pid: st.pid, ip: st.ip, port: st.port || form.value.port,
            scheme: 'http', auth_token: form.value.auth_token, base_path: form.value.base_path,
          } }
        }
      } catch (e: any) {
        alert('配置已保存，但实例重启失败（改动需「启动」后才生效）：' + (e?.response?.data?.detail || e?.message || e))
      }
    }
    await loadConfigs()
    await refreshStatus()
  } catch (e: any) { alert(e.message || '保存失败') }
}

async function handleDelete(id: number) {
  if (!confirm('确认删除此 Mock 文件库配置？')) return
  const token = localStorage.getItem('token')
  try {
    await fetch(`/api/mock_files/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token || ''}` },
    })
    loadConfigs()
  } catch (e: any) { alert(e.message || '删除失败') }
}

async function handleStart(row: FileConfig) {
  actionLoading.value[row.id] = true
  try {
    const st = await startFileServer(row.id)
    if (st?.ip) {
      statusMap.value = { ...statusMap.value, [String(row.id)]: {
        running: true, pid: st.pid, ip: st.ip, port: row.port, scheme: 'http',
        auth_token: row.auth_token, base_path: row.base_path,
      } }
    }
    await refreshStatus()
  } catch (e: any) {
    alert(e?.response?.data?.detail || e?.message || '启动失败')
  } finally {
    actionLoading.value[row.id] = false
  }
}

async function handleStop(row: FileConfig) {
  actionLoading.value[row.id] = true
  try {
    await stopFileServer(row.id)
    await refreshStatus()
  } catch (e: any) {
    alert(e?.message || '停止失败')
  } finally {
    actionLoading.value[row.id] = false
  }
}

function isRunning(id: number): boolean {
  return !!statusMap.value[String(id)]?.running
}

function getStatus(id: number): FileStatus | undefined {
  return statusMap.value[String(id)]
}

function canEdit(row: FileConfig): boolean {
  if (auth.role === 'root' || auth.role === 'admin') return true
  return row.creator === auth.name
}

function baseUrl(row: FileConfig): string {
  const st = getStatus(row.id)
  const ip = st?.running && st?.ip ? st.ip : ''
  if (!ip) return ''
  return `http://${ip}:${st?.port || row.port}`
}

function copyText(text: string) {
  const done = () => alert(`已复制：${text}`)
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done))
  } else {
    fallbackCopy(text, done)
  }
}

function fallbackCopy(text: string, done: () => void) {
  const ta = document.createElement('textarea')
  ta.value = text
  document.body.appendChild(ta)
  ta.select()
  try { document.execCommand('copy'); done() } catch { alert('复制失败，请手动复制') }
  document.body.removeChild(ta)
}

// ── 连接配置 + 最近调用日志 ──
const showExample = ref(false)
const exampleRow = ref<FileConfig | null>(null)
const logRunning = ref(false)
const logs = ref<LogEntry[]>([])
const logMessage = ref('')
const logLoading = ref(false)
let logPollTimer: ReturnType<typeof setInterval> | null = null

function openExample(row: FileConfig) {
  exampleRow.value = row
  showExample.value = true
  refreshLogs()
  startLogPolling()
}

function closeExample() {
  showExample.value = false
  exampleRow.value = null
  stopLogPolling()
}

function startLogPolling() {
  if (logPollTimer) return
  logPollTimer = setInterval(refreshLogs, 3000)
}

function stopLogPolling() {
  if (logPollTimer) { clearInterval(logPollTimer); logPollTimer = null }
}

async function refreshLogs() {
  if (!exampleRow.value) return
  logLoading.value = true
  try {
    const r = await getFileLog(exampleRow.value.id)
    logs.value = r.entries || []
    logRunning.value = !!r.running
    logMessage.value = r.message || ''
  } catch (e: any) {
    logMessage.value = e?.message || '读取日志失败'
  } finally {
    logLoading.value = false
  }
}

function exampleBase(): string {
  return exampleRow.value ? baseUrl(exampleRow.value) : ''
}

/** FastGPT 侧「API 知识库」的 4 个契约端点，可直接 curl 核对（无需等 FastGPT 接入） */
function endpointCurls(): { name: string; kind: string; curl: string }[] {
  const base = exampleBase()
  const row = exampleRow.value
  if (!base || !row) return []
  const tok = row.auth_token || 'test123'
  return [
    { name: 'list（列目录）', kind: 'POST · body {parentId?}', curl: `curl -s -X POST "${base}/v1/file/list" -H "Authorization: Bearer ${tok}" -H "Content-Type: application/json" -d '{}'` },
    { name: 'detail（详情）', kind: 'GET · query id', curl: `curl -s "${base}/v1/file/detail?id=<id>" -H "Authorization: Bearer ${tok}"` },
    { name: 'content（内容）', kind: 'GET · query id', curl: `curl -s "${base}/v1/file/content?id=<id>" -H "Authorization: Bearer ${tok}"` },
    { name: 'read（下载URL）', kind: 'GET · query id', curl: `curl -s "${base}/v1/file/read?id=<id>" -H "Authorization: Bearer ${tok}"` },
  ]
}

function truncate(s: string | undefined, n = 60): string {
  if (!s) return '-'
  return s.length > n ? s.slice(0, n) + '…' : s
}
</script>

<template>
  <div class="modal-overlay" v-if="show">
    <div class="modal" style="width: 1000px">
      <h3>Mock 文件库管理</h3>
      <p class="subtitle">
        管理 Mock 文件库 Server 实例，供 FastGPT 的 <strong>API 知识库（自定义 API）</strong>
        接入做目录拉取、内容获取与权限同步的验证。服务启动时会生成一套确定性的演示文件树（7 个目录 / 125 个文件）。
      </p>

      <div class="toolbar">
        <button class="btn btn-primary btn-sm" @click="openAdd">新增配置</button>
        <button class="btn btn-outline btn-sm" @click="loadConfigs(); refreshStatus()">刷新</button>
      </div>

      <div class="table-wrap" v-if="!loading">
        <table>
          <thead>
            <tr>
              <th>名称</th>
              <th>绑定 / 端口</th>
              <th>Bearer Token</th>
              <th>basePath</th>
              <th>状态</th>
              <th>创建人</th>
              <th style="width: 230px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="configs.length === 0">
              <td colspan="7" class="empty-cell">暂无配置，点击「新增配置」创建</td>
            </tr>
            <tr v-for="row in configs" :key="row.id">
              <td>
                <strong>{{ row.name || '-' }}</strong>
                <div class="ip-hint">{{ row.description || '' }}</div>
              </td>
              <td class="mono">
                {{ row.host }}:{{ row.port }}
                <div v-if="getStatus(row.id)?.ip" class="ip-hint">实际 IP {{ getStatus(row.id)?.ip }}</div>
              </td>
              <td class="mono">{{ row.auth_token || '-' }}</td>
              <td class="mono">{{ row.base_path || '(空)' }}</td>
              <td>
                <span v-if="isRunning(row.id)" class="badge badge-running">
                  运行中 <span class="pid">PID {{ getStatus(row.id)?.pid }}</span>
                </span>
                <span v-else class="badge badge-stopped">已停止</span>
              </td>
              <td>{{ row.creator || '-' }}</td>
              <td>
                <div class="actions">
                  <button class="btn btn-sm btn-success" v-if="!isRunning(row.id)"
                    :disabled="actionLoading[row.id]" @click="handleStart(row)">
                    {{ actionLoading[row.id] ? '启动中…' : '启动' }}
                  </button>
                  <button class="btn btn-sm btn-danger" v-else
                    :disabled="actionLoading[row.id]" @click="handleStop(row)">
                    {{ actionLoading[row.id] ? '停止中…' : '停止' }}
                  </button>
                  <button class="btn btn-sm btn-outline" :disabled="!canEdit(row)" @click="openEdit(row)">编辑</button>
                  <button class="btn btn-sm btn-primary" title="查看可复制给 FastGPT 的配置与最近调用"
                    @click="openExample(row)">连接</button>
                  <button class="btn btn-sm btn-danger" :disabled="!canEdit(row) || isRunning(row.id)"
                    :title="isRunning(row.id) ? '请先停止服务再删除' : ''" @click="handleDelete(row.id)">删除</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="loading">加载中...</div>

      <div class="modal-actions">
        <button class="btn btn-outline" @click="emit('update:show', false)">关闭</button>
      </div>

      <!-- 新增/编辑表单 -->
      <div class="modal-overlay" v-if="showForm" @click.self="showForm = false">
        <div class="modal" style="width: 500px">
          <h3>{{ editingId ? '编辑 Mock 文件库配置' : '新增 Mock 文件库配置' }}</h3>
          <div class="form-group">
            <label>名称 <span style="color:var(--danger)">*</span></label>
            <input v-model="form.name" placeholder="如：文件库联调" />
          </div>
          <div class="form-group">
            <label>绑定 IP</label>
            <input v-model="form.host" placeholder="0.0.0.0（监听所有网卡）" />
            <small>默认 0.0.0.0 即可；提供给 FastGPT 的地址会自动使用探测到的具体内网 IP。</small>
          </div>
          <div class="form-group">
            <label>端口</label>
            <input type="number" v-model.number="form.port" min="1024" max="65535" />
            <small>默认 19002。启动前请确认未被占用。</small>
          </div>
          <div class="form-group">
            <label>Bearer Token <span style="color:var(--danger)">*</span></label>
            <input v-model="form.auth_token" placeholder="test123" />
            <small>对应 FastGPT「API 知识库」里的 <code>authorization</code> 字段；FastGPT 会以
              <code>Authorization: Bearer &lt;此值&gt;</code> 发送，缺/错返回 401。</small>
          </div>
          <div class="form-group">
            <label>basePath</label>
            <input v-model="form.base_path" placeholder="留空即可" />
            <small>对应 FastGPT「API 知识库」里的 <code>basePath</code>（目录树顶层挂载点）。留空则用数据根。</small>
          </div>
          <div class="form-group">
            <label>previewUrl 外部地址前缀</label>
            <input v-model="form.preview_url_base" placeholder="http://10.57.1.91:9998" />
            <small>演示树中 <code>previewURL/</code> 目录下的 3 个文件（xlsx/docx/pdf）不返回文本，
              而是返回「此前缀 + 文件名」拼成的 previewUrl，供 FastGPT 自行下载解析。</small>
          </div>
          <div class="form-group">
            <label>备注</label>
            <input v-model="form.description" placeholder="可选说明" />
          </div>
          <small class="restart-hint">运行中的实例：保存将自动重启以应用「端口 / Token / basePath / previewUrl 前缀」改动；仅改名称或备注不重启。</small>
          <div class="modal-actions">
            <button class="btn btn-outline" @click="showForm = false">取消</button>
            <button class="btn btn-primary" @click="handleSave">保存</button>
          </div>
        </div>
      </div>

      <!-- 连接配置 + 最近调用日志 -->
      <div class="modal-overlay" v-if="showExample && exampleRow" @click.self="closeExample">
        <div class="modal" style="width: 1060px">
          <h3>{{ exampleRow.name }} — FastGPT 配置与调用留痕</h3>
          <p class="subtitle">在 FastGPT 里新建「API 知识库 → 自定义 API」，按下表填入三项即可拉取演示目录树。</p>

          <div v-if="exampleBase()" class="addr-grid">
            <div class="addr-card">
              <div class="addr-title">FastGPT「API 知识库」配置</div>
              <div class="kv" v-for="item in [
                { label: 'baseUrl', value: exampleBase() },
                { label: 'authorization', value: exampleRow.auth_token || '' },
                { label: 'basePath', value: exampleRow.base_path || '' },
              ]" :key="item.label">
                <div class="kv-label mono">{{ item.label }}</div>
                <div class="kv-value mono">{{ item.value || '(留空)' }}</div>
                <button class="btn btn-outline btn-sm" @click="copyText(item.value)">复制</button>
              </div>
              <div class="addr-note">
                若填了 <code class="mono">basePath</code>，FastGPT 首屏会把该值作为 <code class="mono">parentId</code> 发出，
                服务端识别为「顶层挂载点」后仍返回数据根内容。
              </div>
            </div>

            <div class="addr-card">
              <div class="addr-title">契约端点速查（可不等 FastGPT 先用 curl 自测）</div>
              <div class="curl-item" v-for="t in endpointCurls()" :key="t.name">
                <div class="curl-name">{{ t.name }}<span class="curl-kind">{{ t.kind }}</span></div>
                <div class="curl-main">
                  <div class="addr-value mono">{{ t.curl }}</div>
                </div>
                <button class="btn btn-outline btn-sm" @click="copyText(t.curl)">复制</button>
              </div>
              <div class="addr-note">
                <code class="mono">&lt;id&gt;</code> 取自 list 返回的 <code class="mono">data[].id</code>（24 位 hex）。
                演示树含 7 个顶级目录 / 125 个文件，其中 <code class="mono">test-file-permission/</code>
                用于验证细粒度文件权限（<code class="mono">nobody.txt</code> 的 permissions 为空数组）。
              </div>
            </div>
          </div>
          <div v-else class="addr-empty">
            实例未运行，无法获取具体地址。请先在列表中「启动」，页面会自动展示平台所在内网 IP 拼出的配置。
          </div>

          <h4 class="log-title">最近调用日志
            <button class="btn btn-outline btn-sm" @click="refreshLogs">刷新</button>
            <span v-if="!logRunning" class="log-hint">（实例未运行）</span>
          </h4>
          <div class="log-message" v-if="logMessage">{{ logMessage }}</div>
          <div class="log-wrap" v-if="logs.length">
            <table>
              <thead>
                <tr>
                  <th style="width:120px">时间</th>
                  <th style="width:170px">端点</th>
                  <th>参数</th>
                  <th style="width:70px">状态</th>
                  <th style="width:180px">结果预览</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(l, i) in logs.slice().reverse()" :key="i">
                  <td class="mono">{{ l.ts }}</td>
                  <td class="mono">{{ l.endpoint }}</td>
                  <td class="mono">{{ truncate(l.params) }}</td>
                  <td class="mono">
                    <span :class="String(l.status).startsWith('2') ? 'ok-text' : 'err-text'">{{ l.status }}</span>
                  </td>
                  <td class="mono">{{ truncate(l.resp_preview) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="loading" style="text-align:center;padding:16px">
            暂无调用记录 —— 用 FastGPT 同步一次知识库、或用上方 curl 打一次后这里会实时出现。
          </div>

          <div class="modal-actions">
            <button class="btn btn-outline" @click="closeExample">关闭</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.subtitle { color: #888; font-size: 13px; margin: -8px 0 16px; }
.toolbar { display: flex; gap: 8px; margin-bottom: 16px; }
.table-wrap { max-height: 400px; overflow-y: auto; }
.table-wrap table { width: 100%; border-collapse: collapse; font-size: 13px; }
.table-wrap th,
.table-wrap td { padding: 6px 10px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: middle; }
.table-wrap th { background: var(--bg-secondary); font-weight: 500; }
.empty-cell { text-align: center; color: #888; padding: 24px; }
.mono { font-family: monospace; }
.actions { display: flex; gap: 6px; flex-wrap: wrap; }
.ip-hint { font-size: 11px; color: #16a34a; }
.badge { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 500; }
.badge-running { background: #dcfce7; color: #16a34a; }
.badge-stopped { background: var(--bg-secondary); color: #888; }
.pid { font-size: 11px; opacity: 0.75; }
.loading { text-align: center; padding: 24px; color: #888; }
.restart-hint { display: block; color: #b45309; font-size: 11px; line-height: 1.5; margin: 2px 0 10px; }
.form-group small { display: block; color: #888; font-size: 11px; margin-top: 3px; line-height: 1.5; }
.form-group small code { background: #f1f5f9; padding: 0 3px; border-radius: 3px; }
.addr-grid { display: flex; flex-direction: column; gap: 12px; margin-bottom: 16px; }
.addr-card { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }
.addr-title { font-weight: 600; font-size: 13px; margin-bottom: 6px; }
.addr-value { font-size: 13px; background: var(--bg-secondary); padding: 6px 8px; border-radius: 4px; margin-bottom: 6px; word-break: break-all; }
.kv { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.kv-label { flex: none; width: 110px; font-size: 12px; font-weight: 600; color: #334155; }
.kv-value { flex: 1; min-width: 0; font-size: 13px; background: var(--bg-secondary); padding: 6px 8px; border-radius: 4px; word-break: break-all; }
.curl-item { display: flex; align-items: flex-start; gap: 8px; margin-bottom: 8px; }
.curl-name { flex: none; width: 190px; font-family: monospace; font-size: 12px; font-weight: 600; color: #7c3aed; line-height: 1.3; }
.curl-kind { display: block; font-weight: normal; font-size: 11px; color: #94a3b8; white-space: normal; margin-top: 2px; }
.curl-main { flex: 1; min-width: 0; }
.curl-item .addr-value { flex: none; margin-bottom: 0; }
.curl-item .btn { flex: none; }
.addr-note { font-size: 12px; color: #777; line-height: 1.6; margin-top: 4px; }
.addr-note code { background: #f1f5f9; padding: 0 3px; border-radius: 3px; }
.addr-empty { background: #fff7ed; border: 1px dashed #fdba74; color: #9a3412; padding: 12px 14px; border-radius: 8px; font-size: 13px; margin-bottom: 16px; }
.log-title { display: flex; align-items: center; gap: 10px; margin: 12px 0 8px; font-size: 14px; }
.log-hint { font-size: 12px; color: #999; font-weight: normal; }
.log-message { color: #b45309; font-size: 12px; margin-bottom: 8px; }
.log-wrap { max-height: 240px; overflow-y: auto; border: 1px solid var(--border); border-radius: 6px; }
.log-wrap table { width: 100%; border-collapse: collapse; font-size: 12px; }
.log-wrap th,
.log-wrap td { padding: 5px 8px; border-bottom: 1px solid var(--border); text-align: left; }
.log-wrap th { background: var(--bg-secondary); font-weight: 500; }
.log-wrap td.mono { word-break: break-all; }
.ok-text { color: #16a34a; font-weight: 600; }
.err-text { color: #dc2626; font-weight: 600; }
</style>
```

- [ ] **Step 2: Commit**

```bash
git add frontend/src/components/MockFilesModal.vue
git commit -m "feat(mock-file): MockFilesModal 实例管理与 FastGPT 配置面板"
```

---

### Task 13: 前端 —— ToolsPanel 卡片与 App 接线

**Files:**
- Modify: `frontend/src/components/ToolsPanel.vue:2`（emit 类型）与 `:63-64` 附近（新增按钮）
- Modify: `frontend/src/App.vue:24`（import）、`:41`（ref）、`:251`（事件）、`:334`（Modal）

- [ ] **Step 1: ToolsPanel 增加 emit 与卡片**

把 `ToolsPanel.vue` 首行 `defineEmits` 改为（新增 `'open-mock-files'`）：

```ts
const emit = defineEmits<{ 'open-deploy': [], 'open-bello-deploy': [], 'open-monitor-deploy': [], 'open-model-config': [], 'open-scheduled-tasks': [], 'open-mock-llm': [], 'open-mock-tools': [], 'open-mock-files': [] }>()
```

在「Mock 工具」按钮（`@click="emit('open-mock-tools')"` 的那个 `<button class="tool-card">`）**之后**插入：

```html
      <button class="tool-card" @click="emit('open-mock-files')" title="Mock 文件库（FastGPT API 知识库验证）">
        <span class="tool-icon">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
            <path d="M8 13h8M8 16h5"/>
          </svg>
        </span>
        <span class="tool-label">Mock 文件库</span>
      </button>
```

- [ ] **Step 2: App.vue 接线**

按下列 4 处修改 `frontend/src/App.vue`：

1. 第 24 行 `import MockToolsModal ...` 之后追加：
```ts
import MockFilesModal from './components/MockFilesModal.vue'
```

2. 第 40 行 `const showMockTools = ref(false)` 之后追加：
```ts
const showMockFiles = ref(false)
```

3. `<ToolsPanel ... @open-mock-tools="showMockTools = true" ... />` 之后追加一行：
```html
    @open-mock-files="showMockFiles = true"
```

4. `<MockToolsModal v-model:show="showMockTools" />` 之后追加：
```html
  <MockFilesModal v-model:show="showMockFiles" />
```

- [ ] **Step 3: 验证接线完整**

Run:
```bash
cd frontend && grep -c "MockFilesModal\|showMockFiles\|open-mock-files" src/App.vue && grep -c "open-mock-files" src/components/ToolsPanel.vue
```

Expected: 第一条输出 `5`（import 1 + ref 1 + 事件 1 + 模板 1 + 类名 1），第二条输出 `2`（emit 类型 1 + 卡片 1）。

- [ ] **Step 4: Commit**

```bash
git add frontend/src/components/ToolsPanel.vue frontend/src/App.vue
git commit -m "feat(mock-file): 工具面板卡片与 App 接线"
```

---

### Task 14: 前端构建与端到端烟测

**Files:** 无（验证 + 可能的小修）

- [ ] **Step 1: 构建前端**

Run:
```bash
cd frontend && npm run build
```

Expected: 构建成功，无 TypeScript 报错（`✓ built in ...`）。

- [ ] **Step 2: 重启后端并打开页面**

按既有流程重启后端（`python scripts/restart_with_log.py`），浏览器打开平台 → 「环境工具」→ 点「Mock 文件库」。

Expected: 弹窗打开，无控制台报错，表格显示「暂无配置」（首次）。

- [ ] **Step 3: 端到端手工验证（对应设计文档 TC-003 ~ TC-008）**

逐项执行并确认：

| # | 操作 | 预期 |
|---|---|---|
| 1 | 「新增配置」填名称 + 端口 19002 + Token `test123`，保存 | 列表出现该行，状态「已停止」 |
| 2 | 点「启动」 | 状态变「运行中 PID xxx」；「绑定/端口」下出现绿色「实际 IP <内网IP>」 |
| 3 | 重复点「启动」（先刷新让它变回已停止再点，或直接看 `ps`） | 不会产生第二个进程 |
| 4 | 点「连接」 | 展示 baseUrl / authorization / basePath 三项，**IP 不是 127.0.0.1 / 0.0.0.0**；三项右侧「复制」可用 |
| 5 | 复制 baseUrl，在终端执行 `curl -s -X POST "<baseUrl>/v1/file/list" -H "Authorization: Bearer test123" -H 'Content-Type: application/json' -d '{}'` | 返回 7 个顶级目录的 `data` 数组 |
| 6 | 回弹窗点「刷新」（日志区） | 出现刚才那次调用的留痕，端点为 `POST /v1/file/list`，状态 200 |
| 7 | 编辑该实例，把 Token 改为 `test456` 并保存 | 保存成功；因改了运行期字段（`auth_token` 在 `RUNTIME_FIELDS` 内），实例被**自动停止再启动**——刷新后状态仍为「运行中」且 **PID 与步骤 2 记录的不同**。若重启失败会弹「配置已保存，但实例重启失败…」，此时属真失败，需按 Task 10 Step 3 排查端口/日志 |
| 8 | 用旧 token `test123` 调 list | 401；用新 token `test456` 调 | 200 |
| 9 | 点「停止」；再点「连接」 | 日志区提示「实例未运行，无日志」，页面不报 500 |

- [ ] **Step 4: 真实 FastGPT 对拍（对应设计文档 TC-006，需一台测试 FastGPT 环境）**

| 步骤 | 预期 |
|---|---|
| 在测试 FastGPT 新建「API 知识库 → 自定义 API」 | — |
| baseUrl 填平台展示值；authorization 填 `test123`；basePath 留空 | — |
| 拉取目录树 | FastGPT 能列出 7 个顶级目录并逐层展开（如 shared_lib → common/hooks/i18n） |
| 选中 1~2 个文本文件同步 | 文件文本内容被正确同步进知识库 |
| 回平台「连接」→ 刷新日志 | 出现 FastGPT 发来的 `POST /v1/file/list` 与 `GET /v1/file/content` 记录 |

> 若 FastGPT 侧报错，对照平台留痕中的 401/404 条目定位；若目录树结构不符预期，以 FastGPT 实际请求为准微调服务端（属于本计划范围外的新发现，需回到设计文档补 §6.1）。

- [ ] **Step 5: Commit（若 Step 3/4 过程中有修正）**

```bash
git add -A frontend/
git commit -m "fix(mock-file): 前端联调修正"
```

> 若无改动则跳过本步。

---

### Task 15: 版本记录与收尾

**Files:**
- Modify: `CHANGELOG.md`
- Create: `changelogs/202609/20260910-Mock文件库Server.md`
- Modify: `README.md`（功能特性一行）

- [ ] **Step 1: 写 changelog**

创建 `changelogs/202609/20260910-Mock文件库Server.md`：

```markdown
# Mock 文件库 Server（FastGPT API 知识库验证）

- 版本：0.3.1.0
- 日期：2026-09-10
- 设计文档：[20260910-Mock文件库Server设计](20260910-Mock文件库Server设计.md)
- 实施计划：[20260910-Mock文件库Server实施计划](20260910-Mock文件库Server实施计划.md)

## 背景

FastGPT 的「API 知识库（自定义 API）」需要连一个外部服务拉目录树、取文件内容、同步权限。
此前只有「Mock 模型」与「Mock 工具」两类平台托管的 Mock 能力，缺少这一类。

## 本版新增

- **服务端** `backend/tools/mock_file_server.py`：实现 FastGPT apiDataset/custom 契约的
  `POST /v1/file/list`、`GET /v1/file/detail|content|read`，以及二进制下载 `/api/v1/raw/{path}`；
  启动时生成确定性演示文件树（7 个顶级目录 / 125 个文件，含 `test-file-permission` 细粒度权限场景
  与 `previewURL` 外部地址场景）；内置调用留痕（最近 200 条）。
- **平台托管**：`mock_files` 表 + `mock_manager` 新增 kind `files`（pidfile 前缀 `mkfile-`），
  一键启停、状态反查、后端重启后孤儿收养、`keep_running` 自愈，与 Mock 模型/工具同构。
- **每实例可配**：`auth_token`（对应 FastGPT `authorization`）、`base_path`（对应 `basePath`）、
  `preview_url_base`（previewURL 目录的外部地址前缀）。
- **前端**：`MockFilesModal.vue` + 工具面板「Mock 文件库」卡片；运行中展示可直接复制的
  FastGPT 三项配置与契约端点 curl，并带「最近调用日志」区（经后端代理，无跨域）。

## 兼容性

- 无新增 pip 依赖。




## 验证

- `scripts/smoke_mock_file_server.sh`：服务端契约冒烟 27 项断言全通过。
- 平台级：增删改查、启停、端口冲突 409、(host,port) 防重 400、后端重启收养、
  mock_llm / mock_tools 回归。
- 真实 FastGPT 对拍：API 知识库填入 baseUrl/authorization 后成功拉取目录树并同步文件。
```

- [ ] **Step 2: 更新 CHANGELOG.md**

在 `CHANGELOG.md` 顶部把版本改为 `**0.3.1.0**`，并在表格首行插入：

```markdown
| [0.3.1.0](changelogs/202609/20260910-Mock文件库Server.md) | 2026-09-10 | Mock 文件库 Server：FastGPT「API 知识库（自定义 API）」接入验证（平台托管 + 一键启停 + 留痕） |
```

- [ ] **Step 3: 更新 README 功能特性**

在 `README.md` 的「Mock 模型管理」条目之后追加一条：

```markdown
- **Mock 文件库管理**：一键启动/停止实现 FastGPT「API 知识库（自定义 API）」契约的本地 Mock 服务，供 FastGPT 脱离真实文件服务器验证目录拉取、内容获取与权限同步（`backend/tools/mock_file_server.py`，设计见 [Mock 文件库 Server 设计](changelogs/202609/20260910-Mock文件库Server设计.md)）
```

并把「当前版本」一行改为 **0.3.1.0**。

- [ ] **Step 4: 最终全量回归**

```bash
bash scripts/smoke_mock_file_server.sh
cd frontend && npm run build
```

Expected: 冒烟 `通过 27 项，失败 0 项`；前端构建成功。

- [ ] **Step 5: Commit**

```bash
git add CHANGELOG.md README.md changelogs/202609/20260910-Mock文件库Server.md
git commit -m "docs(mock-file): changelog、README 与版本号 0.3.1.0"
```

---

## 附录 A：设计文档 §5 测试点覆盖对照

| 设计文档测试点 | 本计划覆盖位置 |
|---|---|
| TC-001 服务端契约自测 | Task 4 Step 2（冒烟脚本「契约端点」段） |
| TC-002 健康与内省端点 | Task 4 Step 2（「健康检查」+「留痕与内省」段） |
| TC-003 平台一键启停 | Task 10 Step 2、Task 14 Step 3 第 2-3 行 |
| TC-004 可复制配置展示 | Task 14 Step 3 第 4 行 |
| TC-005 调用留痕 | Task 10 Step 2（log 代理）、Task 14 Step 3 第 6 行 |
| TC-006 真实 FastGPT 对拍 | Task 14 Step 4 |
| TC-007 previewUrl 路径 | Task 4 Step 2（「previewURL 分支」段） |
| TC-008 自定义 base_path | Task 14 Step 3 第 5 行（basePath 留空路径）+ 冒烟脚本；填非空值需手测一次并核对 `/config` 回显 |
| RT-001 mock_llm 回归 | Task 8 Step 6、Task 10 Step 5 |
| RT-002 mock_tools 回归 | Task 8 Step 6、Task 10 Step 5 |
| RT-003 三类实例共存隔离 | Task 8 Step 5（前缀/识别串断言）、Task 10 Step 3 |
| RT-004 后端重启对账 | Task 10 Step 4 |
| RT-005 keep_running 自愈 | Task 10 Step 4（置 `keep_running=1` 后 kill 再重启） |
| RT-006 通用 CRUD 回归 | Task 7 Step 3、Task 10 Step 3（防重 400） |
| ET-001/002 缺失/错误 token | Task 4 Step 2（「鉴权与异常」段 401 ×2） |
| ET-003 端口占用 | Task 10 Step 3（409） |
| ET-004 未知 id | Task 4 Step 2 |
| ET-005 未知 parentId | Task 4 Step 2 |
| ET-006 路径穿越 | Task 4 Step 2（`--path-as-is`） |
| ET-007 无权限文件 permissions 空 | Task 12 演示树说明；需手测一次 `nobody.txt` 的 detail |
| ET-008 停止后日志代理 | Task 10 Step 2 末行 |
| ET-009 搜索过滤 | Task 4 Step 2（searchKey 断言） |
| ET-010 演示文件重建 | Task 1 Step 6（count=125）；手测：删文件后重启再看 `/api/health` 仍为 125 |

## 附录 B：与设计文档的偏差说明

1. **新增 `scripts/smoke_mock_file_server.sh`**（设计文档文件清单未列）。理由：设计文档 §5 要求的 curl 检查项有 20+ 条，固化成脚本后可重复执行、可作退出码判据，是"验证方式"的落地物而非新功能。
2. **`backend/app/routers/mock_files.py` 复用 `mock_tools.get_host_ip()`**，而非复制一份。理由：避免第二份拷贝；`mock_tools.py` 保持零改动，回归面最小。若后续出现第三个消费者，再抽到 `app/net_utils.py`。
3. **`/v1/file/read` 保持返回相对路径**（未改为绝对 URL）。理由：已核实 FastGPT 会把非绝对 URL 解析到 `apiServer.baseUrl`（`projects/app/src/pages/api/core/dataset/collection/read.ts`），相对路径可正常工作。
4. **reconcile 的启动函数分发由三元表达式改为 `_START_FN` 映射表**。理由：原写法 `start_tool if kind == "tools" else start_mock` 会把 `files` 误分发给 `start_mock`；这是设计文档 §4.1 已点明的必改项。
