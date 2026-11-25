# -*- coding: utf-8 -*-
"""部署 / 监控注入 / 自动更新路由测试（外部动作全部 mock）。"""
import json
import sys
import types
from unittest.mock import patch

from app.routers import deploy as deploy_mod
from tests.conftest import make_fastgpt_env, make_hci, run_task


class TestPing:
    def test_ping_valid_ip(self, client, user_headers):
        """mock 掉子进程：returncode 0 → reachable。"""
        async def fake_exec(*args, **kwargs):
            return _FakeProc(0)

        with patch.object(deploy_mod.asyncio, "create_subprocess_exec", fake_exec):
            r = client.get("/api/ping/10.0.0.1", headers=user_headers)
        assert r.json() == {"reachable": True}

    def test_ping_unreachable(self, client, user_headers):
        async def fake_exec(*args, **kwargs):
            return _FakeProc(1)

        with patch.object(deploy_mod.asyncio, "create_subprocess_exec", fake_exec):
            r = client.get("/api/ping/10.0.0.1", headers=user_headers)
        assert r.json() == {"reachable": False}

    def test_ping_invalid_ip_rejected(self, client, user_headers):
        """非 IP 字符串直接 400（防注入）。"""
        r = client.get("/api/ping/not-an-ip", headers=user_headers)
        assert r.status_code == 400

    def test_ping_requires_auth(self, client):
        assert client.get("/api/ping/10.0.0.1").status_code == 401


class _FakeProc:
    def __init__(self, code):
        self.returncode = code

    async def wait(self):
        return self.returncode


class TestFastgptDeploy:
    def test_deploy_missing_fields_400(self, client, user_headers):
        r = client.post("/api/fastgpt-deploy", json={"belloUrl": "", "host": ""},
                        headers=user_headers)
        assert r.status_code == 400

    def test_deploy_sse_stream(self, client, user_headers):
        """后台任务：mock 掉 tools.fastgpt_deploy.deploy_fastgpt 生成器。"""
        def fake_deploy(*a, **kw):
            yield {"level": "INFO", "message": "step1"}
            yield {"level": "END", "code": 0}

        mod = types.ModuleType("tools.fastgpt_deploy")
        mod.deploy_fastgpt = fake_deploy
        with patch.dict(sys.modules, {"tools.fastgpt_deploy": mod}):
            _, task, r = run_task(client, "/api/fastgpt-deploy",
                                  json={"belloUrl": "http://bello/x", "host": "10.0.0.1"},
                                  headers=user_headers)
        assert r.status_code == 200 and task["status"] == "success"
        page = client.get(f"/api/tasks/t:{task['ref_id']}/log",
                          headers=user_headers).json()
        assert any("step1" in ev.get("message", "") for ev in page["events"])

    def test_deploy_requires_auth(self, client):
        assert client.post("/api/fastgpt-deploy",
                           json={"belloUrl": "u", "host": "h"}).status_code == 401


class TestBelloDeploy:
    def test_bello_deploy_sse(self, client, user_headers, db):
        """HCI 部署：mock tools.fastgpt_bello_deploy.bello_deploy_fastgpt 生成器。"""
        hci = make_hci(db, link="https://10.1.1.1")
        hci.hci_username = "admin"
        hci.hci_key = "key"
        db.commit()

        def fake_deploy(*a, **kw):
            assert kw["hci_ip"] == "https://10.1.1.1"
            assert kw["group_name"] == "白军强"
            yield {"level": "INFO", "message": "creating vm"}
            yield {"level": "END", "code": 0}

        mod = types.ModuleType("tools.fastgpt_bello_deploy")
        mod.bello_deploy_fastgpt = fake_deploy
        with patch.dict(sys.modules, {"tools.fastgpt_bello_deploy": mod}), \
                self._patch_detect_login_password():
            _, task, r = run_task(client, "/api/fastgpt-bello-deploy",
                                  json={"hci_id": hci.id, "target_ip": "10.0.0.2",
                                        "vma_url": "http://v/x.vma",
                                        "auto_license": False},
                                  headers=user_headers)
        assert r.status_code == 200 and task["status"] == "success"
        page = client.get(f"/api/tasks/t:{task['ref_id']}/log",
                          headers=user_headers).json()
        assert any("creating vm" in ev.get("message", "") for ev in page["events"])

    def test_bello_deploy_updates_existing_env(self, client, user_headers, db):
        hci = make_hci(db, link="https://10.1.1.1", hci_username="admin", hci_key="key")
        env = make_fastgpt_env(db, env_ip="10.0.0.2", login_info="old", ssh_port="2222")

        def fake_deploy(*a, **kw):
            yield {"level": "END", "code": 0}

        mod = types.ModuleType("tools.fastgpt_bello_deploy")
        mod.bello_deploy_fastgpt = fake_deploy
        with patch.dict(sys.modules, {"tools.fastgpt_bello_deploy": mod}), \
                self._patch_detect_login_password():
            _, task, r = run_task(client, "/api/fastgpt-bello-deploy",
                                  json={"hci_id": hci.id, "target_ip": env.env_ip,
                                        "vma_url": "http://v/x.vma",
                                        "auto_license": False},
                                  headers=user_headers)

        assert r.status_code == 200 and task["status"] == "success"
        # 登记动作在 SSE 生成器的 executor 线程里用独立会话落库（不复用请求会话），
        # 所以要用新会话核对，不能读测试会话的旧快照。
        from app import models as m
        from app.database import SessionLocal
        s2 = SessionLocal()
        try:
            row = s2.query(m.FastGPTEnv).filter(m.FastGPTEnv.env_ip == env.env_ip).first()
            assert row.ssh_port == "22345"
            # 登记的是口令探测的结果（新 VMA 初始口令 123456），不是写死的 Admin@123
            assert row.login_info == "123456"
        finally:
            s2.close()

    def test_bello_deploy_missing_hci_404(self, client, user_headers):
        r = client.post("/api/fastgpt-bello-deploy",
                        json={"hci_id": 99999, "target_ip": "10.0.0.2",
                              "vma_url": "http://v/x.vma"},
                        headers=user_headers)
        assert r.status_code == 404

    def test_bello_deploy_without_credentials_400(self, client, user_headers, db):
        hci = make_hci(db)  # 无 hci_username/hci_key
        r = client.post("/api/fastgpt-bello-deploy",
                        json={"hci_id": hci.id, "target_ip": "10.0.0.2",
                              "vma_url": "http://v/x.vma"},
                        headers=user_headers)
        assert r.status_code == 400

    def test_bello_deploy_requires_auth(self, client):
        assert client.post("/api/fastgpt-bello-deploy",
                           json={"hci_id": 1, "target_ip": "10.0.0.2",
                                 "vma_url": "http://v/x.vma"}).status_code == 401

    # ---- 部署完成后自动授权（auto_license 勾选）----

    @staticmethod
    def _patch_detect_login_password(password: str = "123456", err: str = ""):
        """mock FastGPT 管理员口令探测（真探测会 curl 目标 IP，测试里必须拦截）。"""
        import tools.vma_trial as vt

        async def fake_detect(ip):
            return password, err

        return patch.object(vt, "detect_login_password", fake_detect)

    @staticmethod
    def _deploy_with_license(client, user_headers, db, *, payload_extra, license_events):
        """跑一条 bello 部署：mock 部署生成器 + 口令探测 + 授权步，返回任务日志事件列表。"""
        import tools.vma_trial as vt

        hci = make_hci(db, link="https://10.1.1.1", hci_username="admin", hci_key="key")

        def fake_deploy(*a, **kw):
            yield {"level": "END", "code": 0}

        def fake_license_step(cfg, password):
            assert cfg["target_ip"] == "10.0.0.2"
            assert password == "123456"  # 授权步用探测到的口令，不是写死的
            yield from license_events

        mod = types.ModuleType("tools.fastgpt_bello_deploy")
        mod.bello_deploy_fastgpt = fake_deploy
        with patch.dict(sys.modules, {"tools.fastgpt_bello_deploy": mod}), \
                TestBelloDeploy._patch_detect_login_password(), \
                patch.object(vt, "_license_step", fake_license_step):
            _, task, r = run_task(client, "/api/fastgpt-bello-deploy",
                                  json={"hci_id": hci.id, "target_ip": "10.0.0.2",
                                        "vma_url": "http://v/x.vma", **payload_extra},
                                  headers=user_headers)
        assert r.status_code == 200 and task["status"] == "success"
        page = client.get(f"/api/tasks/t:{task['ref_id']}/log",
                          headers=user_headers).json()
        return page["events"]

    def test_bello_deploy_auto_license_default_on(self, client, user_headers, db):
        """缺省（不传 auto_license）＝开：部署成功后执行授权步。"""
        events = self._deploy_with_license(
            client, user_headers, db, payload_extra={},
            license_events=[{"level": "INFO", "message": "  授权成功（licno=L9）"}])
        messages = [e.get("message", "") for e in events]
        assert any("自动授权" in m for m in messages)
        assert any("licno=L9" in m for m in messages)

    def test_bello_deploy_auto_license_off_skips(self, client, user_headers, db):
        """勾选关：不执行授权步，日志明确说明跳过。"""
        def should_not_run(cfg, password):  # pragma: no cover
            raise AssertionError("auto_license=False 不应执行授权步")

        import tools.vma_trial as vt
        hci = make_hci(db, link="https://10.1.1.1", hci_username="admin", hci_key="key")

        def fake_deploy(*a, **kw):
            yield {"level": "END", "code": 0}

        mod = types.ModuleType("tools.fastgpt_bello_deploy")
        mod.bello_deploy_fastgpt = fake_deploy
        with patch.dict(sys.modules, {"tools.fastgpt_bello_deploy": mod}), \
                self._patch_detect_login_password(), \
                patch.object(vt, "_license_step", should_not_run):
            _, task, r = run_task(client, "/api/fastgpt-bello-deploy",
                                  json={"hci_id": hci.id, "target_ip": "10.0.0.2",
                                        "vma_url": "http://v/x.vma",
                                        "auto_license": False},
                                  headers=user_headers)
        assert r.status_code == 200 and task["status"] == "success"
        page = client.get(f"/api/tasks/t:{task['ref_id']}/log",
                          headers=user_headers).json()
        assert any("跳过自动授权" in e.get("message", "") for e in page["events"])

    def test_bello_deploy_license_without_register(self, client, user_headers, db):
        """不登记资源管理但勾了自动授权：授权步仍执行。"""
        events = self._deploy_with_license(
            client, user_headers, db,
            payload_extra={"register_resource": False, "auto_license": True},
            license_events=[{"level": "INFO", "message": "  授权成功（licno=L7）"}])
        messages = [e.get("message", "") for e in events]
        assert any("未加入 FastGPT 资源管理" in m for m in messages)
        assert any("licno=L7" in m for m in messages)


class TestBelloVma:
    """/api/bello-vma：按渠道自动取最近一次打包里的 VMA 制品。"""

    def test_returns_vma_of_requested_channel(self, client, user_headers, monkeypatch):
        from tools import fastgpt_upgrade as up

        seen = {}

        def fake(branch):
            seen["branch"] = branch
            return {"channel": "main", "vma_url": "http://art/x.vma",
                    "package_build_id": 509425}

        monkeypatch.setattr(up, "resolve_vma_build", fake)
        body, task, _ = run_task(client, "/api/bello-vma",
                                 json={"channel": "main"}, headers=user_headers)
        assert task["status"] == "success"
        assert body["vma_url"] == "http://art/x.vma"
        assert seen["branch"] == "main"

    def test_default_channel_is_release(self, client, user_headers, monkeypatch):
        from tools import fastgpt_upgrade as up

        seen = {}
        monkeypatch.setattr(up, "resolve_vma_build",
                            lambda branch: seen.update(branch=branch) or {"channel": branch})
        body, task, _ = run_task(client, "/api/bello-vma", json={},
                                 headers=user_headers)
        assert task["status"] == "success" and seen["branch"] == "release"

    def test_build_lookup_failure_is_400_with_audit_trail(self, client, user_headers,
                                                          monkeypatch):
        from tools import fastgpt_upgrade as up

        def boom(branch):
            raise up.UpgradeError("build", "没有发布分支的包；已检查：509425：main-…")

        monkeypatch.setattr(up, "resolve_vma_build", boom)
        body, task, _ = run_task(client, "/api/bello-vma",
                                 json={"channel": "release"}, headers=user_headers)
        assert task["status"] == "failed"
        assert "没有发布分支的包" in task["error"]

    def test_requires_auth(self, client):
        assert client.post("/api/bello-vma", json={"channel": "release"}).status_code == 401


class TestMonitorInject:
    def test_monitor_no_nodes_400(self, client, user_headers):
        r = client.post("/api/k8s-monitor-inject", json={}, headers=user_headers)
        assert r.status_code == 400

    def test_monitor_node_without_password_400(self, client, user_headers):
        r = client.post("/api/k8s-monitor-inject",
                        json={"nodes": [{"host": "10.0.0.1", "password": ""}]},
                        headers=user_headers)
        assert r.status_code == 400

    def test_monitor_effective_nodes_multi(self, client, user_headers):
        """多节点模式 + LLM 关联：mock tools.k8s_monitor_deploy。"""
        import sys, types

        def fake_deploy(nodes, access_ip=None, llm_config=None):
            assert len(nodes) == 2
            yield {"level": "INFO", "message": f"nodes={len(nodes)} llm={llm_config is not None}"}
            yield {"level": "END", "code": 0}

        mod = types.ModuleType("tools.k8s_monitor_deploy")
        mod.deploy_k8s_monitor = fake_deploy
        with patch.dict(sys.modules, {"tools.k8s_monitor_deploy": mod}):
            _, task, r = run_task(client, "/api/k8s-monitor-inject", json={
                "nodes": [{"host": "10.0.0.1", "password": "p"},
                          {"host": "10.0.0.2", "password": "p"}],
                "llm_model_id": None,
            }, headers=user_headers)
        assert r.status_code == 200 and task["status"] == "success"
        page = client.get(f"/api/tasks/t:{task['ref_id']}/log",
                          headers=user_headers).json()
        assert any("nodes=2" in ev.get("message", "") for ev in page["events"])


class TestAutoUpdate:
    def test_toggle_enable(self, client, db, admin_headers, monkeypatch):
        from app import models as m

        class FakeSched:
            def add_job(self, **kw):
                self.added = kw

            def remove_job(self, job_id):
                self.removed = job_id

        import tools.scheduler as sch
        monkeypatch.setattr(sch, "_UPDATER", None, raising=False)
        fake = FakeSched()
        monkeypatch.setattr(sch, "get_updater", lambda: fake)

        cfg = m.FastGPTAutoUpdateConfig(env_ip="10.2.2.2", enabled=0,
                                        cron_hour=3, cron_minute=0, creator="潘李超")
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
        r = client.post(f"/api/fastgpt_auto_update_configs/{cfg.id}/toggle",
                        params={"enabled": True}, headers=admin_headers)
        assert r.json() == {"success": True, "enabled": True}
        assert cfg.enabled == 1

    def test_toggle_permission(self, client, db, user_headers, monkeypatch):
        """user 不能操作别人创建的配置。"""
        import tools.scheduler as sch
        monkeypatch.setattr(sch, "get_updater",
                            lambda: type("S", (), {"add_job": lambda *a, **k: None,
                                                   "remove_job": lambda *a, **k: None})())
        from app import models as m
        cfg = m.FastGPTAutoUpdateConfig(env_ip="10.2.2.2", enabled=0, cron_hour=3,
                                        cron_minute=0, creator="别人")
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
        r = client.post(f"/api/fastgpt_auto_update_configs/{cfg.id}/toggle",
                        params={"enabled": True}, headers=user_headers)
        assert r.status_code == 403

    def test_toggle_nonexistent_404(self, client, admin_headers):
        r = client.post("/api/fastgpt_auto_update_configs/999/toggle",
                        params={"enabled": True}, headers=admin_headers)
        assert r.status_code == 404

    def test_run_now_sse(self, client, db, admin_headers, monkeypatch):
        """run-now 的 Bello 查询链路全部 mock，验证 SSE 输出与 DONE/ERROR 收尾。"""
        import sys, types
        import tools.scheduler as sch

        cfg_row = None
        from app import models as m
        cfg = m.FastGPTAutoUpdateConfig(env_ip="10.2.2.2", enabled=0, cron_hour=3,
                                        cron_minute=0, branch="b1", creator="潘李超")
        db.add(cfg)
        db.commit()
        db.refresh(cfg)

        mod = types.ModuleType("tools.fastgpt_deploy")
        mod.deploy_fastgpt = lambda *a, **k: iter([{"level": "END", "code": 0}])
        recorded = []
        smod = types.ModuleType("tools.scheduler")
        # auto_update._record_run 会懒加载该符号（调度线程独立会话回写），桩模块必须补齐
        smod._record_run = lambda config_id, status: recorded.append(status)
        # resolve_chart_build 查「打包列表」：platform-pack 的 aipaas-develop-* 打包产物，
        # 渠道由 module_branch_list 判断（含 main=主干，不含 main=发布分支）
        smod.SUCCESS_STATUSES = ("success", "succeeded")
        smod.query_builds = lambda **kw: [
            {"id": "b1", "branch": "aipaas-develop-1.6.0", "status": "succeeded",
             "end_time": "2026-11-16 04:57:28"}]
        smod.get_build_task_detail = lambda bid: {
            "build_item_id": "pack1",
            "module_branch_list": [
                {"project_name": "agent-builder-chart", "branch": "daily-20261115-1914"},
                {"project_name": "agent-builder-chart-dependencies-image",
                 "branch": "daily-20261115-1914"},
            ]}
        smod.get_requires_artifacts = lambda pid: [
            {"id": "ci1", "project_name": "agent-builder-chart",
             "branch": "daily-20261115-1914",
             "packages": [{"name": "fastgpt-chart-1.6.0.tgz 327.02KB",
                           "url": "http://art/agent-builder-chart/daily-20261115-1914/"
                                  "fastgpt-chart-1.6.0.tgz"}]},
            {"id": "img1", "project_name": "agent-builder-chart-dependencies-image",
             "branch": "daily-20261115-1914",
             "packages": [{"name": "agent-builder-backend:daily-20261115-1914 938.50MB",
                           "url": "10.72.10.203:8082/agent-builder-chart-dependencies-image/"
                                  "daily-20261115-1914/x/agent-builder-backend:"
                                  "daily-20261115-1914"}]},
        ]
        with patch.dict(sys.modules, {"tools.scheduler": smod, "tools.fastgpt_deploy": mod}):
            _, task, r = run_task(client,
                                  f"/api/fastgpt_auto_update_configs/{cfg.id}/run-now",
                                  headers=admin_headers)
        assert r.status_code == 200 and task["status"] == "success"
        page = client.get(f"/api/tasks/t:{task['ref_id']}/log",
                          headers=admin_headers).json()
        text = "\n".join(ev.get("message", "") for ev in page["events"])
        assert "DONE" in text or "更新完成" in text
        # 手动触发也要回写状态，否则列表里看不到这次执行
        assert recorded[0] == "running"
        assert recorded[-1] in ("success", "failed")

    def test_jobs_endpoint(self, client, admin_headers, monkeypatch):
        import tools.scheduler as sch
        monkeypatch.setattr(sch, "get_updater",
                            lambda: type("S", (), {"get_jobs": lambda self: []})())
        assert client.get("/api/fastgpt_auto_update_configs/jobs",
                          headers=admin_headers).json() == []
