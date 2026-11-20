# -*- coding: utf-8 -*-
"""FastGPT 环境的镜像清单：探测落库为 JSON，接口按数组返回。"""
import json
from unittest.mock import patch

from tests.conftest import make_fastgpt_env, run_task

from app.probe_service import images_from_pod_json

IMAGES = [
    "10.72.10.203:8082/agent-builder-chart-dependencies-image/daily-20261115-1914/"
    "x86_64-20261116041129248/agent-builder-backend:v1.6.0-20261115-1914",
    "10.72.10.203:8082/agent-builder-chart-dependencies-image/daily-20261115-1914/"
    "x86_64-20261116041129248/agent-builder-ui:v1.6.0-20261115-1914",
]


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


class TestPodImagesPersistence:
    def test_probe_single_saves_and_returns_list(self, client, db, root_headers):
        env = make_fastgpt_env(db)
        info = {
            "status": "online", "model_count": 3, "dataset_count": 2,
            "app_count": 1, "index_count": 7,
            "pod_version": " | ".join(IMAGES)[:400],
            "pod_images": IMAGES,
        }
        with patch("app.probe_service.ProbeService._probe_fastgpt_env_once",
                   return_value=info):
            _, task, _ = run_task(client, f"/api/probes/trigger/fastgpt_envs/{env.id}",
                                  headers=root_headers)
        assert task["status"] == "success"
        db.expire_all()  # 后台线程用独立会话落库，测试会话需失效缓存才能读到

        body = client.get("/api/probes/status", headers=root_headers).json()
        row = next(x for x in body["fastgpt_envs"] if x["id"] == env.id)
        assert row["pod_images"] == IMAGES

    def test_probe_single_keeps_previous_images_when_unknown(self, client, db, root_headers):
        env = make_fastgpt_env(db, pod_images=json.dumps(IMAGES))
        info = {"status": "online", "pod_images": []}
        with patch("app.probe_service.ProbeService._probe_fastgpt_env_once",
                   return_value=info):
            run_task(client, f"/api/probes/trigger/fastgpt_envs/{env.id}",
                     headers=root_headers)
        db.expire_all()

        body = client.get("/api/probes/status", headers=root_headers).json()
        row = next(x for x in body["fastgpt_envs"] if x["id"] == env.id)
        assert row["pod_images"] == IMAGES

    def test_crud_response_exposes_array(self, client, db):
        """CRUD 列表接口把库里 JSON 字符串解析成数组，前端直接渲染。"""
        env = make_fastgpt_env(db, pod_images=json.dumps(IMAGES))
        r = client.get("/api/fastgpt_envs")
        assert r.status_code == 200
        row = next(x for x in r.json() if x["id"] == env.id)
        assert row["pod_images"] == IMAGES

    def test_crud_response_tolerates_bad_json(self, client, db):
        env = make_fastgpt_env(db, pod_images="{bad json")
        r = client.get("/api/fastgpt_envs")
        row = next(x for x in r.json() if x["id"] == env.id)
        assert row["pod_images"] == []


class TestProbeCollectsImagesWithoutAdminLogin:
    def test_images_collected_when_fastgpt_login_fails(self):
        """网页管理员登录失败不应影响 pod 镜像采集（SSH 走独立凭据）。"""
        from app.probe_service import ProbeService

        svc = ProbeService()
        with patch("app.probe_service.requests.get", return_value=object()), \
             patch("app.probe_service._fg_login", return_value=""), \
             patch.object(ProbeService, "_get_pod_images", return_value=IMAGES):
            info = svc._probe_fastgpt_env_once(
                "10.109.100.108", "Admin@123", "root", "22345", "root",
                "adminsangfornetwork",
            )
        assert info["status"] == "online"
        assert info["pod_images"] == IMAGES
