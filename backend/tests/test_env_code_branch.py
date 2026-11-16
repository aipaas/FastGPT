# -*- coding: utf-8 -*-
"""FastGPT 环境代码分支：从 pod 镜像地址推断（main / release / mixed）。

推断优先看应用镜像（agent-builder-backend / agent-builder-ui），依赖镜像只在没有
应用镜像时兜底——实测 10.109.96.139 的 pgvector 仍停在 main-*，而应用已是 daily-*。
"""
import json
from unittest.mock import patch

from tests.conftest import make_fastgpt_env

from app.probe_service import (
    _channel_of_image,
    images_from_pod_json,
    infer_code_branch,
)

REGISTRY = "10.72.10.202:8082"
DEP = f"{REGISTRY}/agent-builder-chart-dependencies-image"


def _ref(label: str, repo: str, tag: str) -> str:
    return f"{DEP}/{label}/x86_64-20261116053944881-99b35bd3/agent-builder-{repo}:{tag}"


# 参考真实环境：release 渠道（日包 daily-*，依赖里混有旧 develop-1.6.0 的 pgvector）
RELEASE_APP = [
    _ref("daily-20261115-1914", "backend", "v1.6.0-20261115-1914"),
    _ref("daily-20261115-1914", "ui", "v1.6.0-20261115-1914"),
]
RELEASE_DEP_NOISE = [
    f"{DEP}/develop-1.6.0/x86_64-20261010112233445/pgvector/pgvector:pg16",
    f"{DEP}/develop-1.6.0/x86_64-20261010112233445/apisix/apisix:3.9",
]
MAIN_APP = [
    _ref("main-20261116-0431", "backend", "main-20261116-0431"),
    _ref("main-20261116-0431", "ui", "main-20261116-0431"),
]


class TestChannelOfImage:
    def test_main_path(self):
        assert _channel_of_image(_ref("main-20261116-0431", "backend", "main-20261116-0431")) == "main"

    def test_main_tag_only(self):
        ref = f"{REGISTRY}/agent-builder-backend:main-20261116-0431"
        assert _channel_of_image(ref) == "main"

    def test_release_daily_path(self):
        assert _channel_of_image(_ref("daily-20261115-1914", "backend", "v1.6.0-20261115-1914")) == "release"

    def test_release_tag_only(self):
        assert _channel_of_image(f"{REGISTRY}/agent-builder-backend:v1.6.0-20261115-1914") == "release"

    def test_legacy_daily_main_is_main(self):
        # 渠道化之前的早期主干包：daily-main-*
        ref = _ref("daily-main-20261109-1111", "backend", "v1.6.0-daily-main-20261109-1111")
        assert _channel_of_image(ref) == "main"

    def test_legacy_develop_is_release(self):
        assert _channel_of_image(f"{DEP}/develop-1.6.0/x/x/pgvector/pgvector:pg16") == "release"
        assert _channel_of_image(f"{DEP}/aipaas-develop-1.6.0/x/x/pgvector/pgvector:pg16") == "release"

    def test_unknown(self):
        assert _channel_of_image(f"{REGISTRY}/baseimage:latest") == ""
        assert _channel_of_image("") == ""


class TestInferCodeBranch:
    def test_release_with_dependency_noise(self):
        images = RELEASE_APP + RELEASE_DEP_NOISE
        assert infer_code_branch(images) == "release"

    def test_main(self):
        assert infer_code_branch(MAIN_APP + RELEASE_DEP_NOISE) == "main"

    def test_rolling_upgrade_is_mixed(self):
        images = RELEASE_APP + MAIN_APP
        assert infer_code_branch(images) == "mixed"

    def test_dependency_noise_ignored(self):
        """依赖镜像（pgvector）停在 main-* 不应把 release 环境判成 mixed。"""
        images = RELEASE_APP + [_ref("main-20261112-0430", "deps", "pgvector:pg16")]
        assert infer_code_branch(images) == "release"

    def test_legacy_develop_only(self):
        assert infer_code_branch(RELEASE_DEP_NOISE) == "release"

    def test_legacy_fastgpt_app_image(self):
        """1.4/1.5 老环境没有 agent-builder-*，分支看 FastGPT 本体镜像工程路径。"""
        images = [
            f"{REGISTRY}/fastgpt/develop-1.4.0/x86_64-20260709213127250/fastgpt:latest",
            f"{REGISTRY}/fastgpt-pro/develop-1.5.0-fix/x86_64-20261112105156806/fastgpt-pro:latest",
            f"{REGISTRY}/fastgpt-dependencies-image/develop-1.4.0/x86_64-20260623/pgvector:0.8.0-pg15",
        ]
        assert infer_code_branch(images) == "release"

    def test_legacy_fastgpt_wins_over_dependency(self):
        """有本体镜像时不再看依赖镜像（依赖可能混了别的分支）。"""
        images = [
            f"{REGISTRY}/fastgpt/develop-1.4.0/x86_64-20260709/fastgpt:latest",
            _ref("main-20261116-0431", "deps", "pgvector:pg16"),
        ]
        assert infer_code_branch(images) == "release"

    def test_fallback_to_dependency_labels(self):
        """没有应用镜像时退回依赖镜像工程路径里的包标签。"""
        assert infer_code_branch([_ref("daily-20261115-1914", "deps", "pgvector:pg16")]) == "release"

    def test_unrecognized(self):
        assert infer_code_branch([f"{REGISTRY}/baseimage:latest"]) == ""

    def test_empty(self):
        assert infer_code_branch([]) == ""
        assert infer_code_branch(None) == ""
        assert infer_code_branch(["", "   "]) == ""


class TestImagesFromPodJson:
    def test_containers_and_init_containers(self):
        raw = json.dumps({"items": [
            {"spec": {
                "containers": [{"image": "ui:1"}, {"image": "backend:1"}],
                "initContainers": [{"image": "init:1"}, {"image": "backend:1"}],
            }},
            {"spec": {"containers": [{"image": "pg:16"}]}},
        ]})
        assert images_from_pod_json(raw) == ["backend:1", "init:1", "pg:16", "ui:1"]

    def test_invalid_json(self):
        assert images_from_pod_json("") == []
        assert images_from_pod_json("not json") == []

    def test_empty_items(self):
        assert images_from_pod_json(json.dumps({})) == []
        assert images_from_pod_json(json.dumps({"items": []})) == []


class TestCodeBranchPersistence:
    def test_probe_single_writes_code_branch(self, client, db, root_headers):
        """单环境重探后 code_branch 落库，并从 /probes/status 吐出。"""
        env = make_fastgpt_env(db)
        info = {
            "status": "online", "model_count": 3, "dataset_count": 2,
            "app_count": 1, "index_count": 7,
            "pod_version": "agent-builder-backend:main-20261116-0431",
            "code_branch": "main",
        }
        with patch("app.probe_service.ProbeService._probe_fastgpt_env_once",
                   return_value=info):
            r = client.post(f"/api/probes/trigger/fastgpt_envs/{env.id}",
                            headers=root_headers)
        assert r.status_code == 200

        body = client.get("/api/probes/status", headers=root_headers).json()
        row = next(x for x in body["fastgpt_envs"] if x["id"] == env.id)
        assert row["code_branch"] == "main"

    def test_probe_single_keeps_previous_branch_when_unknown(self, client, db, root_headers):
        """探测识别不出分支（返回空）时保留上次结果，不清空。"""
        env = make_fastgpt_env(db, code_branch="release")
        info = {"status": "online", "code_branch": ""}
        with patch("app.probe_service.ProbeService._probe_fastgpt_env_once",
                   return_value=info):
            client.post(f"/api/probes/trigger/fastgpt_envs/{env.id}", headers=root_headers)

        body = client.get("/api/probes/status", headers=root_headers).json()
        row = next(x for x in body["fastgpt_envs"] if x["id"] == env.id)
        assert row["code_branch"] == "release"
