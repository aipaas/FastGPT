"""FastGPT 组件镜像列表：读内网 registry 的 tag，供页面生成拉取命令。

registry 是 artifacts 体系的 distribution registry（`docker.sangfor.com`）：
- 列 tag 先向 token 服务申请 Bearer token，再请求 `/v2/<repo>/tags/list`；
- 该 registry 对仓库级 pull/tags 是匿名可读的（不用登录），但 `_catalog` 需要账号，
  所以这里维护一份组件仓库清单，而不是全量浏览目录；
- registry 只走 HTTPS，`ctr` 拉取时不要加 `--plain-http`。

本接口只做只读查询，不执行 docker pull。
"""

from __future__ import annotations

import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

import requests
from fastapi import APIRouter, Depends, Query

from ..auth import get_current_user

router = APIRouter()

REGISTRY_HOST = "docker.sangfor.com"
TOKEN_URL = "http://artifacts.sangfor.com/api/artifacts/repository/token"
TOKEN_SERVICE = "artifacts_registry"

# key 稳定标识；repo 为 registry 内路径（不含 host）。清单可按需增删。
COMPONENTS = [
    {"key": "fastgpt", "name": "FastGPT 主服务",
     "repo": "aipaas-docker/agent-builder/fastgpt",
     "description": "对话 / 知识库主应用"},
    {"key": "fastgpt-pro", "name": "FastGPT Pro",
     "repo": "aipaas-docker/agent-builder/fastgpt-pro",
     "description": "商业版主应用"},
    {"key": "backend", "name": "Agent Builder 后端",
     "repo": "aipaas-docker/agent-builder/backend",
     "description": "projects/backend 服务"},
    {"key": "ui", "name": "Agent Builder 前端",
     "repo": "aipaas-docker/agent-builder/ui",
     "description": "projects/ui 界面"},
    {"key": "pdf2text", "name": "PDF 解析服务",
     "repo": "aipaas-docker/agent-builder/pdf2text",
     "description": "文档解析 + 智能分块"},
    {"key": "diting", "name": "数听 diting",
     "repo": "aipaas-docker/agent-builder/diting",
     "description": "数听服务"},
    {"key": "fastgpt-plugin", "name": "FastGPT 插件服务",
     "repo": "aipaas-docker/fastgpt-plugin",
     "description": "插件 / 工具的运行时"},
    {"key": "aipaas-sn", "name": "SN 授权 sidecar",
     "repo": "aipaas-docker/aipaas-sn",
     "description": "Pro 授权（SN）sidecar"},
    {"key": "mongo", "name": "MongoDB",
     "repo": "aipaas-docker/mongo",
     "description": "CPU 不支持 AVX 时的 4.4 版本"},
    {"key": "pgvector", "name": "PostgreSQL + pgvector",
     "repo": "aipaas-docker/pgvector",
     "description": "pgvector 0.8.0 / PG15"},
]

_CACHE_TTL = 120
_cache: dict = {"at": 0.0, "data": None}
_lock = threading.Lock()

_DATE_RE = re.compile(r"(\d{8})(?:-(\d{4}))?")


def _token(repo: str) -> str:
    resp = requests.get(
        TOKEN_URL,
        params={"service": TOKEN_SERVICE, "scope": f"repository:{repo}:pull"},
        timeout=8,
    )
    resp.raise_for_status()
    token = (resp.json() or {}).get("token")
    if not token:
        raise RuntimeError("token 服务未返回 token")
    return token


def _tags(repo: str) -> list[str]:
    token = _token(repo)
    resp = requests.get(
        f"https://{REGISTRY_HOST}/v2/{repo}/tags/list",
        headers={"Authorization": f"Bearer {token}"},
        timeout=15,
    )
    if resp.status_code == 404:
        raise RuntimeError("仓库不存在")
    resp.raise_for_status()
    return resp.json().get("tags") or []


def _sort_tags(tags: list[str]) -> list[str]:
    """带日期的时间戳 tag（如 v1.6.0-main.20261107-0430）按日期倒序排在最前，
    其余按字符串倒序；同序时把 arm64 变体排到后面（集群基本都是 amd64）。"""

    def key(tag: str):
        m = _DATE_RE.search(tag)
        dated = 1 if m else 0
        date = m.group(1) if m else ""
        tim = (m.group(2) or "") if m else ""
        not_arm = 0 if "arm64" in tag.lower() else 1
        return (dated, date, tim, not_arm, tag)

    return sorted(tags, key=key, reverse=True)


def _fetch_one(component: dict) -> dict:
    repo = component["repo"]
    item = {
        **component,
        "image": f"{REGISTRY_HOST}/{repo}",
        "tags": [],
        "tagCount": 0,
        "latest": "",
        "error": None,
    }
    try:
        tags = _sort_tags(_tags(repo))
        item["tags"] = tags
        item["tagCount"] = len(tags)
        item["latest"] = tags[0] if tags else ""
    except requests.HTTPError as e:
        status = e.response.status_code if e.response is not None else "?"
        item["error"] = f"registry 返回 HTTP {status}"
    except requests.RequestException as e:
        item["error"] = f"连接 registry 失败：{e.__class__.__name__}"
    except Exception as e:  # token 异常等
        item["error"] = str(e)[:200] or e.__class__.__name__
    return item


@router.get("/fastgpt-images")
def list_fastgpt_images(
    refresh: bool = Query(False, description="跳过缓存强制刷新"),
    user: dict = Depends(get_current_user),
):
    now = time.time()
    with _lock:
        if not refresh and _cache["data"] and now - _cache["at"] < _CACHE_TTL:
            return {**_cache["data"], "cached": True}

    with ThreadPoolExecutor(max_workers=6) as pool:
        components = list(pool.map(_fetch_one, COMPONENTS))

    data = {
        "registry": REGISTRY_HOST,
        "components": components,
        "fetchedAt": datetime.now().isoformat(timespec="seconds"),
    }
    with _lock:
        _cache.update(at=now, data=data)
    return {**data, "cached": False}
