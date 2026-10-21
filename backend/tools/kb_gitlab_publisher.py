"""图谱产物发布到 GitLab：Generic Packages 主路径，orphan 分支兜底。

产物 = 一次成功索引的 .gitnexus 整包（lbug + meta.json + graph-csv + parse-cache）
加内嵌 manifest.json。消费端下载解压后 `gitnexus index <path>` 注册即用，
不必重跑全量 analyze。

主路径:  PUT /projects/:id/packages/generic/<pkg>/<version>/<file>
兜底:    向 artifact_repo_url 的 graph/<name> orphan 分支强推单文件
两路都未配置时由调用方按 skipped 处理（不算失败）。
"""

from __future__ import annotations

import json
import subprocess
import tarfile
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping, TypedDict

import requests
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)


class ArtifactManifest(TypedDict):
    """随 tar 分发的契约文件：消费方据此校验 schema/分析器兼容性。"""
    repo: str
    branch: str
    indexed_commit: str
    head_at_publish: str
    mode: str
    schema_version: Any
    gitnexus_cli_version: str
    analyzer_identity_digest: str
    indexed_at: str
    published_at: str


class PublishSkipped(Exception):
    """未配置任何推送目标。"""


class PublishFailed(Exception):
    def __init__(self, kind: str, message: str):
        super().__init__(message)
        self.error_kind = kind  # network|publish


def _utc_version() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")


def build_artifact(gitnexus_dir: Path, out_dir: Path, name: str, manifest: ArtifactManifest) -> Path:
    """把槽位目录打成 tar.gz（内嵌 manifest.json），返回包路径。"""
    out_dir.mkdir(parents=True, exist_ok=True)
    commit9 = (manifest.get("indexed_commit") or "unknown")[:9]
    tar_path = out_dir / f"{name}--{commit9}--{manifest['published_at']}.tar.gz"
    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    with tarfile.open(tar_path, "w:gz") as tar:
        tar.add(str(gitnexus_dir), arcname=".gitnexus")
        tar.add(str(manifest_path), arcname="manifest.json")
    manifest_path.unlink(missing_ok=True)
    return tar_path


def publish_package(tar_path: Path, manifest: ArtifactManifest, base_url: str, project_id: str, token: str) -> str:
    """GitLab Generic Packages PUT；成功返回下载地址，package registry 不可用抛 PublishFailed('registry')。"""
    pkg = f"kb-{manifest['repo']}"
    version = manifest["published_at"]
    headers = {"PRIVATE-TOKEN": token}
    base = f"{base_url.rstrip('/')}/api/v4/projects/{project_id}/packages/generic/{pkg}/{version}"
    urls: list[str] = []
    for label, path in (("archive", tar_path), ("manifest", None)):
        if path is None:
            # manifest 单独再传一份，便于消费端不下载 tar 就能做兼容性校验
            tmp = Path(tempfile.mkstemp(suffix=".json")[1])
            try:
                tmp.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
                url = f"{base}/manifest.json"
                _put_file(url, tmp, headers, pkg, version, base_url, project_id, token)
                urls.append(url)
            finally:
                tmp.unlink(missing_ok=True)
        else:
            url = f"{base}/{path.name}"
            _put_file(url, path, headers, pkg, version, base_url, project_id, token)
            urls.append(url)
    return urls[0]


def _put_file(url: str, file_path: Path, headers: dict[str, str], pkg: str, version: str,
              base_url: str, project_id: str, token: str) -> None:
    with open(file_path, "rb") as fh:
        resp = requests.put(url, headers=headers, data=fh, verify=False, timeout=900)
    if resp.status_code in (404, 405):
        # package registry 被禁用/不存在：交由调用方走 orphan 兜底
        raise PublishFailed("registry", f"Generic Packages 端点不可用({resp.status_code})，尝试 orphan 分支兜底")
    if resp.status_code in (401, 403):
        raise PublishFailed("auth", f"GitLab token 无写权限: {resp.status_code} {resp.text[:200]}")
    if resp.status_code >= 400:
        raise PublishFailed("publish", f"上传失败 {resp.status_code}: {resp.text[:300]}")


def prune_packages(base_url: str, project_id: str, token: str, name: str, keep: int = 5) -> int:
    """按创建时间删除过期的 kb-<name> 包，返回删除数。列表接口异常时静默跳过。"""
    headers = {"PRIVATE-TOKEN": token}
    deleted = 0
    try:
        page = 1
        pkgs: list[dict[str, Any]] = []
        while True:
            resp = requests.get(
                f"{base_url.rstrip('/')}/api/v4/projects/{project_id}/packages",
                headers=headers, params={"page": page, "per_page": 100, "order_by": "created_at", "sort": "desc"},
                verify=False, timeout=30,
            )
            if resp.status_code >= 400:
                return deleted
            batch = resp.json()
            if not batch:
                break
            pkgs.extend(batch)
            page += 1
        kb = [p for p in pkgs if p.get("name") == f"kb-{name}"]
        for p in kb[keep:]:
            resp = requests.delete(
                f"{base_url.rstrip('/')}/api/v4/projects/{project_id}/packages/{p['id']}",
                headers=headers, verify=False, timeout=30,
            )
            if resp.status_code < 400:
                deleted += 1
    except Exception:
        return deleted
    return deleted


def publish_orphan(tar_path: Path, manifest: ArtifactManifest, artifact_repo_url: str) -> str:
    """兜底通道：orphan 分支 graph/<name> 上只放本 tar + manifest，每次强推覆盖。"""
    name = manifest["repo"]
    branch = f"graph/{name}"
    with tempfile.TemporaryDirectory(prefix="kb-artifact-push-") as tmp:
        repo = Path(tmp) / "repo"
        _run(["git", "init", str(repo)])
        _run(["git", "-C", str(repo), "checkout", "--orphan", "-b", branch])
        _run(["git", "-C", str(repo), "remote", "add", "origin", artifact_repo_url])
        target = repo / tar_path.name
        target.write_bytes(tar_path.read_bytes())
        (repo / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        _run(["git", "-C", str(repo), "add", "-A"])
        _run([
            "git", "-c", "user.name=ai-builder-env", "-c", "user.email=ai-builder-env@local",
            "-C", str(repo), "commit", "-m",
            f"graph artifact {name} {manifest['indexed_commit'][:9]} @ {manifest['published_at']}",
        ])
        _run(["git", "-C", str(repo), "push", "--force", "origin", branch])
    return f"{branch}:{tar_path.name}"


def _run(cmd: list[str]) -> str:
    result = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=600)
    if result.returncode != 0:
        raise PublishFailed("git", (result.stderr or result.stdout or "git 命令失败").strip()[:400])
    return result.stdout


def make_manifest(repo_name: str, branch: str, indexed_commit: str, head_commit: str,
                  mode: str, meta: Mapping[str, Any]) -> ArtifactManifest:
    """从 .gitnexus/meta.json 构造发布 manifest。"""
    identity: Mapping[str, Any] = meta.get("runnerIdentity") or {}
    build: Mapping[str, Any] = identity.get("build") or {}
    return {
        "repo": repo_name,
        "branch": branch,
        "indexed_commit": indexed_commit,
        "head_at_publish": head_commit,
        "mode": mode,
        "schema_version": meta.get("schemaVersion"),
        "gitnexus_cli_version": str(identity.get("cliVersion", "")),
        "analyzer_identity_digest": str(build.get("digest", "")),
        "indexed_at": str(meta.get("indexedAt", "")),
        "published_at": _utc_version(),
    }
