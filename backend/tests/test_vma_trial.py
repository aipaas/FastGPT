# -*- coding: utf-8 -*-
"""FastGPT 周期部署（vma-trial）：任务 CRUD 与执行前置条件。

这条链路的外部动作（HCI 关机删机 / Bello 部署 / 模型推送）全部在工具层，路由测试只覆盖
参数校验与落库，不连真机。
"""
from app import models as m


class TestVmaTrialTasks:
    def test_create_task_fills_defaults_and_creator(self, client, user_headers, db):
        r = client.post("/api/vma-trial/tasks",
                        json={"name": "每日试用", "target_ip": "10.0.0.9"},
                        headers=user_headers)
        assert r.status_code == 200, r.text
        task = r.json()
        assert task["name"] == "每日试用"
        assert task["channel"] == "release"
        assert task["schedule_mode"] == "daily"
        # 部署完成后自动授权：默认勾选（1）
        assert task["auto_license"] == 1
        # 创建人不接受前端传值，按登录用户写死
        assert task["creator"] == "白军强"
        assert task["status"] in ("never", "running")

        listed = client.get("/api/vma-trial/tasks", headers=user_headers).json()
        assert [t["id"] for t in listed] == [task["id"]]

    def test_create_task_requires_name(self, client, user_headers):
        assert client.post("/api/vma-trial/tasks", json={"target_ip": "10.0.0.9"},
                           headers=user_headers).status_code == 422

    def test_create_task_rejects_bad_ip(self, client, user_headers):
        r = client.post("/api/vma-trial/tasks",
                        json={"name": "x", "target_ip": "10.109.969.111"},
                        headers=user_headers)
        assert r.status_code == 422
        assert "不合法" in r.json()["detail"]

    def test_create_task_rejects_unknown_model_type(self, client, user_headers):
        r = client.post("/api/vma-trial/tasks",
                        json={"name": "x", "model_types": "LLM,vlm"},
                        headers=user_headers)
        assert r.status_code == 422
        assert "vlm" in r.json()["detail"]

    def test_create_task_rejects_unknown_hci(self, client, user_headers):
        r = client.post("/api/vma-trial/tasks",
                        json={"name": "x", "hci_id": 99999}, headers=user_headers)
        assert r.status_code == 422

    def test_duplicate_target_ip_rejected(self, client, user_headers):
        first = client.post("/api/vma-trial/tasks",
                            json={"name": "a", "target_ip": "10.0.0.9"},
                            headers=user_headers)
        assert first.status_code == 200
        dup = client.post("/api/vma-trial/tasks",
                          json={"name": "b", "target_ip": "10.0.0.9"},
                          headers=user_headers)
        assert dup.status_code == 422
        assert "不能同时挂两个任务" in dup.json()["detail"]

    def test_update_task(self, client, user_headers):
        task = client.post("/api/vma-trial/tasks",
                           json={"name": "a", "target_ip": "10.0.0.9"},
                           headers=user_headers).json()
        r = client.put(f"/api/vma-trial/tasks/{task['id']}",
                       json={"enabled": 0, "schedule_mode": "interval",
                             "interval_minutes": 30, "channel": "main",
                             "auto_license": 0},
                       headers=user_headers)
        assert r.status_code == 200
        updated = r.json()
        assert updated["enabled"] == 0
        assert updated["schedule_mode"] == "interval"
        assert updated["interval_minutes"] == 30
        assert updated["channel"] == "main"
        assert updated["auto_license"] == 0
        # 没传的字段保持原值
        assert updated["name"] == "a"

    def test_update_unknown_task_404(self, client, user_headers):
        assert client.put("/api/vma-trial/tasks/9999", json={"name": "x"},
                          headers=user_headers).status_code == 404

    def test_delete_task(self, client, user_headers, db):
        task = client.post("/api/vma-trial/tasks",
                           json={"name": "a", "target_ip": "10.0.0.9"},
                           headers=user_headers).json()
        assert client.delete(f"/api/vma-trial/tasks/{task['id']}",
                             headers=user_headers).json() == {"ok": True}
        assert db.query(m.VmaTrialConfig).filter_by(id=task["id"]).first() is None
        assert client.delete(f"/api/vma-trial/tasks/{task['id']}",
                             headers=user_headers).status_code == 404

    def test_run_without_hci_or_ip_400(self, client, user_headers):
        task = client.post("/api/vma-trial/tasks", json={"name": "a"},
                           headers=user_headers).json()
        r = client.post(f"/api/vma-trial/tasks/{task['id']}/run", headers=user_headers)
        assert r.status_code == 400
        assert "HCI" in r.json()["detail"]

    def test_requires_auth(self, client):
        assert client.get("/api/vma-trial/tasks").status_code == 401
        assert client.post("/api/vma-trial/tasks", json={"name": "x"}).status_code == 401


class TestLoginPasswordChain:
    """新版本 VMA 出来的环境 root 口令是 123456，老的是 Admin@123 —— 按兼容链探测。"""

    def test_falls_back_to_123456(self, monkeypatch):
        import asyncio

        from app.routers import model_config as mc
        from tools import vma_trial

        calls = []

        async def fake(ip, pwd):
            calls.append(pwd)
            if pwd == "123456":
                return "tok", None
            return "", "FastGPT 管理员登录失败(账号或密码错误)。请在环境信息中更新「登录信息」"

        monkeypatch.setattr(mc, "_get_fastgpt_token", fake)
        pwd, err = asyncio.run(vma_trial.detect_login_password("10.0.0.9"))
        assert pwd == "123456"
        assert err == ""
        assert calls == ["Admin@123", "123456"]

    def test_keeps_default_when_it_works(self, monkeypatch):
        import asyncio

        from app.routers import model_config as mc
        from tools import vma_trial

        calls = []

        async def fake(ip, pwd):
            calls.append(pwd)
            return "tok", None

        monkeypatch.setattr(mc, "_get_fastgpt_token", fake)
        pwd, _ = asyncio.run(vma_trial.detect_login_password("10.0.0.9"))
        assert pwd == "Admin@123"
        assert calls == ["Admin@123"]  # 第一个就通，不再试 123456

    def test_stops_on_non_password_error(self, monkeypatch):
        """网络/协议错误不换口令，避免用另一个口令掩盖真实故障。"""
        import asyncio

        from app.routers import model_config as mc
        from tools import vma_trial

        calls = []

        async def fake(ip, pwd):
            calls.append(pwd)
            return "", "preLogin 接口无响应"

        monkeypatch.setattr(mc, "_get_fastgpt_token", fake)
        pwd, err = asyncio.run(vma_trial.detect_login_password("10.0.0.9"))
        assert pwd == ""
        assert "preLogin" in err
        assert calls == ["Admin@123"]

    def test_register_env_stores_detected_password(self, db):
        from tools import vma_trial

        env_id, action = vma_trial._register_env(
            {"target_ip": "10.0.0.8", "hci_id": None, "ssh_password": "p"},
            {"architecture": "x86_64"}, "白军强", "123456",
        )
        assert action == "新增"
        row = db.get(m.FastGPTEnv, env_id)
        assert row.login_info == "123456"


class TestVmaTrialPreview:
    def test_preview_passes_channel(self, client, user_headers, monkeypatch):
        from tools import fastgpt_upgrade as up

        seen = {}

        def fake(branch):
            seen["branch"] = branch
            return {"channel": branch, "vma_url": "http://art/x.vma"}

        monkeypatch.setattr(up, "resolve_vma_build", fake)
        r = client.get("/api/vma-trial/preview", params={"channel": "main"},
                       headers=user_headers)
        assert r.json()["vma_url"] == "http://art/x.vma"
        assert seen["branch"] == "main"

    def test_preview_failure_is_400(self, client, user_headers, monkeypatch):
        from tools import fastgpt_upgrade as up

        def boom(branch):
            raise up.UpgradeError("build", "没有发布分支的包")

        monkeypatch.setattr(up, "resolve_vma_build", boom)
        r = client.get("/api/vma-trial/preview", params={"channel": "release"},
                       headers=user_headers)
        assert r.status_code == 400
        assert "没有发布分支的包" in r.json()["detail"]


class TestLicenseStep:
    """部署后授权步骤：转发编排器事件，失败只 WARN 不打断流水线。"""

    def test_forwards_events_and_result(self, monkeypatch):
        import tools.fastgpt_license as fl
        from tools import vma_trial

        def fake(ip, password, **kw):
            assert ip == "10.0.0.8" and password == "Admin@123"
            yield {"level": "INFO", "message": "获取网关序号"}
            yield {"level": "RESULT", "message": "授权成功",
                   "data": {"message": "授权成功", "licno": "L1"}}

        monkeypatch.setattr(fl, "run_apply_license", fake)
        events = list(vma_trial._license_step({"target_ip": "10.0.0.8"}, "Admin@123"))
        assert [e["level"] for e in events] == ["INFO", "INFO"]
        assert "获取网关序号" in events[0]["message"]
        assert "授权成功" in events[1]["message"] and "licno=L1" in events[1]["message"]

    def test_skipped_result_has_no_licno_suffix(self, monkeypatch):
        import tools.fastgpt_license as fl
        from tools import vma_trial

        def fake(ip, password, **kw):
            yield {"level": "RESULT", "message": "已授权，跳过",
                   "data": {"message": "已授权，跳过", "skipped": True}}

        monkeypatch.setattr(fl, "run_apply_license", fake)
        events = list(vma_trial._license_step({"target_ip": "10.0.0.8"}, "Admin@123"))
        assert events == [{"level": "INFO", "message": "  已授权，跳过"}]

    def test_failure_becomes_warn(self, monkeypatch):
        import tools.fastgpt_license as fl
        from tools import vma_trial

        def fake(ip, password, **kw):
            raise RuntimeError("授权平台无权限")
            yield  # pragma: no cover

        monkeypatch.setattr(fl, "run_apply_license", fake)
        events = list(vma_trial._license_step({"target_ip": "10.0.0.8"}, "Admin@123"))
        assert len(events) == 1 and events[0]["level"] == "WARN"
        assert "授权平台无权限" in events[0]["message"]


class TestFinalizeInterruptedRuns:
    """进程重启后，卡在 running 的执行记录要在启动时收敛成 interrupted。"""

    def test_marks_running_run_and_config_interrupted(self, db):
        from app.database import SessionLocal
        from tools import vma_trial

        cfg = m.VmaTrialConfig(name="定时任务", target_ip="10.0.0.9",
                               last_run_status="running",
                               last_progress="等待VM启动... (1/20)",
                               created_at="2026-11-25T03:00:00")
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
        run = m.VmaTrialRun(config_id=cfg.id, config_name="定时任务", trigger="cron",
                            status="running", started_at="2026-11-25T03:00:00",
                            progress="等待VM启动... (1/20)")
        db.add(run)
        db.commit()
        db.refresh(run)

        assert vma_trial.finalize_interrupted_runs() >= 1

        # 函数内部用独立会话，这里也要用新会话核对
        s = SessionLocal()
        try:
            row = s.get(m.VmaTrialRun, run.id)
            assert row.status == "interrupted"
            assert row.finished_at
            assert "服务重启" in (row.log or "")
            assert row.progress == ""
            c = s.get(m.VmaTrialConfig, cfg.id)
            assert c.last_run_status == "interrupted"
            assert c.last_progress == ""
        finally:
            s.close()

    def test_leaves_finished_runs_alone(self, db):
        from app.database import SessionLocal
        from tools import vma_trial

        done = m.VmaTrialRun(config_id=None, config_name="x", trigger="manual",
                             status="success", started_at="2026-11-24T09:00:00",
                             finished_at="2026-11-24T09:30:00", log="ok\n")
        db.add(done)
        db.commit()
        db.refresh(done)

        vma_trial.finalize_interrupted_runs()

        s = SessionLocal()
        try:
            row = s.get(m.VmaTrialRun, done.id)
            assert row.status == "success"
            assert row.log == "ok\n"
        finally:
            s.close()


class TestRunHistoryState:
    """执行历史：进程死了但库里还 running 的记录，读的时候要按「中断」展示。"""

    def test_stale_running_run_is_reported_interrupted(self, client, user_headers, db):
        run = m.VmaTrialRun(config_id=None, config_name="定时任务", trigger="cron",
                            status="running", started_at="2026-11-25T03:00:00",
                            progress="等待VM启动... (1/20)", log="[x] INFO 开始\n")
        db.add(run)
        db.commit()
        db.refresh(run)

        rows = client.get("/api/vma-trial/runs", headers=user_headers).json()
        row = next(r for r in rows if r["id"] == run.id)
        assert row["status"] == "interrupted"
        assert row["progress"] == ""
        assert "服务重启" in row["error"]

        detail = client.get(f"/api/vma-trial/runs/{run.id}", headers=user_headers).json()
        assert detail["status"] == "interrupted"
        # 已经刷进库的部分日志仍然要看得到
        assert "开始" in detail["log"]


class TestRunLogFlusher:
    """运行中每 5 秒把日志刷进库，进程被杀也能看到断在哪。"""

    def test_flush_persists_partial_log(self, db):
        from app.database import SessionLocal
        from tools import vma_trial

        run = m.VmaTrialRun(config_id=None, config_name="x", trigger="manual",
                            status="running", started_at="2026-11-25T03:00:00")
        db.add(run)
        db.commit()
        db.refresh(run)

        lines = ["[t] INFO [1/5] 清理旧机", "[t] INFO [2/5] 下载 VMA"]
        flusher = vma_trial._RunLogFlusher(run.id, lines)
        flusher.flush()

        s = SessionLocal()
        try:
            row = s.get(m.VmaTrialRun, run.id)
            assert "下载 VMA" in (row.log or "")
            assert row.status == "running"
        finally:
            s.close()

    def test_flush_does_not_touch_finished_run(self, db):
        from app.database import SessionLocal
        from tools import vma_trial

        run = m.VmaTrialRun(config_id=None, config_name="x", trigger="manual",
                            status="success", started_at="2026-11-24T03:00:00",
                            finished_at="2026-11-24T03:10:00", log="final\n")
        db.add(run)
        db.commit()
        db.refresh(run)

        vma_trial._RunLogFlusher(run.id, ["late line"]).flush()

        s = SessionLocal()
        try:
            assert s.get(m.VmaTrialRun, run.id).log == "final\n"
        finally:
            s.close()


class TestPostDeployOrder:
    """收尾链顺序敏感：自动授权必须排在配置模型之前。

    p2t 写的是「系统配置」(systemEnv.customPdfParse)，而系统配置接口在产品授权激活前
    一律回「系统未激活」；模型/渠道接口不受授权门限。授权放流水线最后时，周期部署
    LLM/embedding/rerank 都正常、唯独 p2t 的 PDF 解析链接每天空着（155 实况）。
    """

    def _patch(self, monkeypatch, order):
        import tools.vma_trial as vma_trial

        def fake_register(cfg, hci, maintainer, pwd):
            order.append("register")
            return 7, "新增"

        def fake_license(cfg, pwd):
            order.append("license")
            yield {"level": "INFO", "message": "  授权成功"}

        async def fake_models(ip, pwd, types):
            order.append("models")
            return {"ok": True, "total": 2, "configured": 2, "errors": []}

        def fake_probe(env_id, cfg, pwd):
            order.append("probe")
            return "online"

        monkeypatch.setattr(vma_trial, "_register_env", fake_register)
        monkeypatch.setattr(vma_trial, "_license_step", fake_license)
        monkeypatch.setattr(vma_trial, "_configure_models_async", fake_models)
        monkeypatch.setattr(vma_trial, "_probe_env", fake_probe)
        return vma_trial

    @staticmethod
    def _run(vma_trial, cfg):
        state = {}
        events = list(vma_trial._post_deploy(
            cfg, state, lambda level, message: {"level": level, "message": message},
            "123456", {"architecture": "x86"}, "张三"))
        return state, events

    def test_license_runs_before_model_config(self, monkeypatch):
        order = []
        vma_trial = self._patch(monkeypatch, order)
        state, events = self._run(
            vma_trial,
            {"target_ip": "10.0.0.8", "auto_license": 1, "model_types": "LLM,p2t"})
        assert order == ["register", "license", "models", "probe"]
        assert state["env_id"] == 7
        assert state["models_total"] == 2 and state["models_configured"] == 2
        text = [e["message"] for e in events]
        lic = next(i for i, t in enumerate(text) if "自动授权" in t)
        cfg_at = next(i for i, t in enumerate(text) if "配置在线模型" in t)
        assert lic < cfg_at

    def test_auto_license_off_skips_license_keeps_order(self, monkeypatch):
        order = []
        vma_trial = self._patch(monkeypatch, order)
        _, events = self._run(
            vma_trial,
            {"target_ip": "10.0.0.8", "auto_license": 0, "model_types": "LLM,p2t"})
        assert order == ["register", "models", "probe"]
        assert any("未勾选自动授权" in e["message"] for e in events)
