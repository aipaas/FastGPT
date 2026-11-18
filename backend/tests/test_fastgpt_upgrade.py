# -*- coding: utf-8 -*-
"""FastGPT 环境升级：统一入口（tools/fastgpt_upgrade）+ 执行器（tools/fastgpt_deploy）。

覆盖 2026-11 排查出的几类问题：
1. helm 升级失败曾被吞掉，最终仍报「部署完成」；
2. 1.6.0 的 chart 工程改名为 agent-builder-chart，旧实现只找 fastgpt-chart-*.tgz；
3. fastgpt-sso 的 release 名历史笔误（"fastgpt-sso-v4.11.1.tgz"）；
4. 内网 registry 的 http/https scheme 因环境而异，写死 --plain-http 会在一部分环境必失败；
5. 四个入口各有一套「查包 + 部署」，手动只查当天构建、定时任务硬编码 SSH 凭据；
6. 同一环境可被定时任务与人工更新同时升级；
7. 打包方式改成按渠道出日包（release=daily-*，main=main-*），要按页面选的渠道取最近的包并打印地址。
"""
import pytest

from app import models as m
from tools import fastgpt_deploy as fd
from tools import fastgpt_upgrade as up


# ---------------------------------------------------------------- 造数 / 桩

def _pack(bid, branch="aipaas-develop-1.6.0", status="succeeded",
          end_time="2026-11-16 04:57:28"):
    """打包列表里的一条 aipaas-develop-* 打包产物。"""
    return {"id": bid, "branch": branch, "status": status, "end_time": end_time}


def _detail(chart_label="daily-20261115-1914", image_label=None, modules=None,
            item_id="pack-item-1", packages=None):
    """构建详情：模块分支（一级审核依据）。modules 显式给定时忽略 chart/image 参数。

    packages 给定时补上打包产物自己的制品清单（VMA 取自这里）。
    """
    if modules is None:
        image_label = image_label or chart_label
        modules = [
            {"project_name": "agent-builder-chart", "branch": chart_label},
            {"project_name": "agent-builder-chart-dependencies-image", "branch": image_label},
        ]
    detail = {"module_branch_list": modules}
    if item_id is not None:
        detail["build_item_id"] = item_id
    if packages is not None:
        detail["packages"] = packages
    return detail


def _vma_packages(label, build_id):
    """打包产物自己的制品清单：像 Bello 一样给 .dev/.pkg/.vma，name 带大小后缀。"""
    base = f"http://10.72.10.202/products/platform-pack/aipaas-develop-1.6.0/x86_64-{build_id}-6ab3f906-654ea791"
    return [
        {"name": "artifacts.md5sum 321.00B", "url": f"{base}/artifacts.md5sum"},
        {"name": f"platform-pack2.1.0_X86({label}).dev 7.10GB", "url": f"{base}/x.dev"},
        {"name": f"platform-pack2.1.0_X86({label}).pkg 7.10GB", "url": f"{base}/x.pkg"},
        {"name": f"platform-pack2.1.0_X86({label}).vma 7.12GB", "url": f"{base}/x.vma"},
    ]


def _requires(chart_label="daily-20261115-1914", image_label=None, chart_item_id="item-1"):
    """打包产物的依赖：chart 构建项（chart 包）+ 镜像工程（镜像清单）。"""
    image_label = image_label or chart_label
    return [
        {"id": chart_item_id,
         "project_name": "agent-builder-chart",
         "branch": chart_label,
         "status": "succeeded",
         "packages": [
             {"name": "fastgpt-chart-1.6.0.tgz 327.02KB",
              "url": f"http://art/agent-builder-chart/{chart_label}/fastgpt-chart-1.6.0.tgz"},
             {"name": "fastgpt-sso-v1.0.0.tgz 2.74KB",
              "url": f"http://art/agent-builder-chart/{chart_label}/fastgpt-sso-v1.0.0.tgz"},
         ]},
        {"id": "img-1",
         "project_name": "agent-builder-chart-dependencies-image",
         "branch": image_label,
         "status": "succeeded",
         "packages": [
             {"name": f"agent-builder-backend:{image_label} 938.50MB",
              "url": "10.72.10.203:8082/agent-builder-chart-dependencies-image/"
                     f"{image_label}/x86_64-1/agent-builder-backend:{image_label}"},
         ]},
    ]


def _stub_bello(monkeypatch, *, builds=None, details=None, requires_by_item=None,
                default_requires=None):
    """把 Bello 查询替换成假数据（打包列表 + 构建详情 module_branch_list + 依赖制品）。"""
    import tools.scheduler as sch

    details = details or {}
    requires_by_item = requires_by_item or {}
    if default_requires is None:
        default_requires = _requires()

    monkeypatch.setattr(sch, "query_builds",
                        lambda **kw: [] if builds is None else builds)
    monkeypatch.setattr(sch, "get_build_task_detail",
                        lambda bid: details.get(bid, _detail()))
    monkeypatch.setattr(sch, "get_requires_artifacts",
                        lambda iid: requires_by_item.get(iid, default_requires))


def _stub_deploy(monkeypatch, events, seen=None):
    def fake_deploy(bello_url, host, port, user, password):
        if seen is not None:
            seen.update(bello_url=bello_url, host=host, port=port, user=user, password=password)
        yield from events

    import tools.fastgpt_deploy as mod
    monkeypatch.setattr(mod, "deploy_fastgpt", fake_deploy)


def _fake_ssh(monkeypatch, rules):
    """按命令里的特征串返回预设结果；未命中返回成功。rules: [(needle, (code, out, err))]"""
    calls = []

    def fake_run(client, command, timeout=300):
        calls.append(command)
        for needle, result in rules:
            if needle in command:
                return result
        return (0, "", "")

    monkeypatch.setattr(fd, "run_ssh_command", fake_run)
    return calls


def _messages(events):
    return [e.get("message", "") for e in events]


# ---------------------------------------------------------------- 连接解析

class TestResolveEnvConn:
    def test_explicit_wins(self, db):
        db.add(m.FastGPTEnv(env_ip="10.9.9.9", ssh_port="2222", ssh_username="ops",
                            ssh_password="rowpw"))
        db.commit()
        conn = up.resolve_env_conn("10.9.9.9", port="2200", user="root", password="explicit")
        assert conn == ("2200", "root", "explicit")

    def test_env_row_beats_defaults(self, db):
        db.add(m.FastGPTEnv(env_ip="10.9.9.8", ssh_port="2222", ssh_username="ops",
                            ssh_password="rowpw"))
        db.commit()
        assert up.resolve_env_conn("10.9.9.8") == ("2222", "ops", "rowpw")

    def test_unknown_env_falls_back(self, db):
        assert up.resolve_env_conn("10.9.9.7") == (
            up.DEFAULT_SSH_PORT, up.DEFAULT_SSH_USER, up.DEFAULT_SSH_PASSWORD)


# ---------------------------------------------------------------- 渠道

class TestBelloDetailUrl:
    def test_page_url_uses_hash_route(self):
        # Bello 页面是 hash 路由，日志里给的链接必须带 #/
        assert up._bello_detail_url(507964) == \
            "http://bello.sangfor.com/#/build/detail/507964"

    @pytest.mark.parametrize("url", [
        "http://bello.sangfor.com/#/build/detail/507964",   # 页面地址（人工复制）
        "http://bello.sangfor.com/build/detail/507964",     # 旧写法/API 地址
    ])
    def test_executor_accepts_both_url_forms(self, monkeypatch, url):
        """自定义更新里用户粘贴两种链接都要能反查到制品。"""
        calls = []

        class FakeResp:
            headers = {"Content-Type": "application/json"}

            def __init__(self, url):
                self.url = url

            def json(self):
                if "/requires" in self.url:
                    return {"data": [], "total": 0, "result": True}
                return {"data": {"packages": []}, "result": True}

        monkeypatch.setattr(fd, "get_bello_token", lambda: "t")
        monkeypatch.setattr(fd.requests, "get",
                            lambda u, **kw: (calls.append(u), FakeResp(u))[1])

        fd.fetch_artifacts_from_bello(url)
        assert calls[0] == (
            "http://bello.sangfor.com/build/v1/canning/scheduler/build/item/507964")


class TestNormalizeChannel:
    @pytest.mark.parametrize("value,expected", [
        ("release", "release"),
        ("main", "main"),
        ("MAIN", "main"),
        ("main-20261116-0431", "main"),
        ("daily-20261115-1914", "release"),
        ("aipaas-develop-1.6.0", "release"),   # 旧配置值
        ("aipaas-develop-1.3.0", "release"),
        ("", "release"),
        ("whatever", "release"),               # 未识别值按发布分支兜底
    ])
    def test_normalize(self, value, expected):
        assert up.normalize_channel(value) == expected


# ---------------------------------------------------------------- 取包

class TestResolveChartBuild:
    """取包：打包列表 + 两级审核（模块分支 → 制品地址）。"""

    PACKS = [
        # 今天的打包产物：模块分支是 main → 主干渠道
        _pack(507986, end_time="2026-11-16 06:25:15"),
        # 今天更早的打包产物：模块分支是 daily-* → 发布分支渠道
        _pack(507964, end_time="2026-11-16 04:57:28"),
        # 没有 module_branch_list，无法审核 → 跳过
        _pack(507662, end_time="2026-11-15 06:22:04"),
        # 更早的发布分支打包
        _pack(507658, end_time="2026-11-15 01:19:53"),
        # 非打包产物分支 / 失败的构建，都不应进入候选
        _pack(500003, branch="m-feature-aipaas-1.2.0", end_time="2026-11-16 08:00:00"),
        _pack(500002, status="failed", end_time="2026-11-16 09:00:00"),
    ]
    DETAILS = {
        507986: _detail("main-20261116-0431", item_id="pack-main"),
        507964: _detail("daily-20261115-1914", item_id="pack-daily"),
        507662: _detail(modules=[], item_id="pack-nomodule"),
        507658: _detail("daily-20261114-2300", item_id="pack-older"),
    }
    REQUIRES = {
        "pack-main": _requires("main-20261116-0431", chart_item_id="chart-main"),
        "pack-daily": _requires("daily-20261115-1914", chart_item_id="chart-daily"),
    }

    def _stub(self, monkeypatch, **kw):
        _stub_bello(monkeypatch, builds=self.PACKS, details=self.DETAILS,
                    requires_by_item=self.REQUIRES, **kw)

    def test_release_picks_latest_package_without_main(self, monkeypatch):
        self._stub(monkeypatch)
        target = up.resolve_chart_build("release")
        # 跳过更新的 main 打包（507986）和没有模块分支的 507662，取最近的 daily-* 打包
        assert target["channel"] == "release"
        assert target["package_build_id"] == 507964
        assert target["chart_branch"] == "daily-20261115-1914"

    def test_main_picks_package_with_main_module_branch(self, monkeypatch):
        self._stub(monkeypatch)
        target = up.resolve_chart_build("main")
        assert target["channel"] == "main"
        assert target["package_build_id"] == 507986
        assert target["chart_branch"] == "main-20261116-0431"

    def test_legacy_branch_value_is_release(self, monkeypatch):
        self._stub(monkeypatch)
        assert up.resolve_chart_build("aipaas-develop-1.6.0")["package_build_id"] == 507964

    def test_no_matching_package_raises_with_audit_trail(self, monkeypatch):
        _stub_bello(monkeypatch, builds=[_pack(507986), _pack(507662)],
                    details=self.DETAILS)
        with pytest.raises(up.UpgradeError) as exc:
            up.resolve_chart_build("release")
        assert exc.value.kind == "build"
        assert "发布分支" in str(exc.value)
        # 报错里带上每条打包的审核结论，方便判断是“还没出包”还是“渠道选错”
        assert "507986" in str(exc.value) and "main-20261116-0431" in str(exc.value)
        assert "507662" in str(exc.value) and "module_branch_list" in str(exc.value)

    def test_returns_links_for_manual_check(self, monkeypatch):
        self._stub(monkeypatch)
        target = up.resolve_chart_build("release")
        # 打包记录（平台产物）与制品清单（chart 构建项）分开给，便于人工核对；
        # Bello 页面是 hash 路由，必须是 /#/build/detail/{id} 才能打开
        assert target["package_build_url"] == \
            "http://bello.sangfor.com/#/build/detail/507964"
        assert target["bello_url"] == \
            "http://bello.sangfor.com/#/build/detail/chart-daily"
        assert target["chart_packages"][0] == (
            "fastgpt-chart-1.6.0.tgz",
            "http://art/agent-builder-chart/daily-20261115-1914/fastgpt-chart-1.6.0.tgz")
        assert target["image_packages"][0][0] == (
            "agent-builder-backend:daily-20261115-1914")
        assert target["image_packages"][0][1].startswith(
            "10.72.10.203:8082/agent-builder-chart-dependencies-image/"
            "daily-20261115-1914/")

    def test_module_branch_note_lists_every_entry(self, monkeypatch):
        self._stub(monkeypatch)
        target = up.resolve_chart_build("release")
        # 一级审核要覆盖 module_branch_list 的每一项
        assert "agent-builder-chart=daily-20261115-1914" in target["module_note"]
        assert ("agent-builder-chart-dependencies-image=daily-20261115-1914"
                in target["module_note"])
        assert len(target["module_branches"]) == 2

    def test_mixed_module_channels_are_not_trusted(self, monkeypatch):
        mixed = _detail(modules=[
            {"project_name": "agent-builder-chart", "branch": "main-20261116-0431"},
            {"project_name": "agent-builder-chart-dependencies-image",
             "branch": "daily-20261115-1914"},
        ], item_id="pack-mixed")
        _stub_bello(monkeypatch, builds=[_pack(507900, end_time="2026-11-16 07:00:00"),
                                         _pack(507964)],
                    details={507900: mixed, 507964: self.DETAILS[507964]},
                    requires_by_item=self.REQUIRES)
        # 渠道混用的打包不可判定，回退到更早的合法发布分支打包
        assert up.resolve_chart_build("release")["package_build_id"] == 507964
        # main 渠道没有其它合法打包 → 明确报错，而不是拿混用的那条
        with pytest.raises(up.UpgradeError) as exc:
            up.resolve_chart_build("main")
        assert "模块分支混用渠道" in str(exc.value)

    def test_package_without_item_id_raises(self, monkeypatch):
        _stub_bello(monkeypatch, builds=[_pack(507964)],
                    details={507964: _detail(item_id=None)})
        with pytest.raises(up.UpgradeError) as exc:
            up.resolve_chart_build("release")
        assert "build_item_id" in str(exc.value)

    def test_missing_chart_dependency_raises(self, monkeypatch):
        requires = [it for it in _requires() if it["project_name"] != "agent-builder-chart"]
        _stub_bello(monkeypatch, builds=[_pack(507964)], details=self.DETAILS,
                    requires_by_item={"pack-daily": requires})
        with pytest.raises(up.UpgradeError) as exc:
            up.resolve_chart_build("release")
        assert "agent-builder-chart" in str(exc.value)

    def test_second_level_audit_rejects_wrong_channel_artifacts(self, monkeypatch):
        # 模块分支与依赖分支都是 daily-20261115-1914，但镜像地址实际指向 main-*
        requires = _requires("daily-20261115-1914")
        requires[1]["packages"][0]["url"] = (
            "10.72.10.203:8082/agent-builder-chart-dependencies-image/"
            "main-20261116-0431/x/agent-builder-backend:main-20261116-0431")
        _stub_bello(monkeypatch, builds=[_pack(507964)], details=self.DETAILS,
                    requires_by_item={"pack-daily": requires})
        with pytest.raises(up.UpgradeError) as exc:
            up.resolve_chart_build("release")
        assert "二级审核失败" in str(exc.value)
        assert "main-20261116-0431" in str(exc.value)

    def test_dependency_branch_must_match_module_branch(self, monkeypatch):
        # 依赖构建项的分支与模块分支矛盾（模块 daily，依赖 main）
        requires = _requires("main-20261116-0431")
        _stub_bello(monkeypatch, builds=[_pack(507964)], details=self.DETAILS,
                    requires_by_item={"pack-daily": requires})
        with pytest.raises(up.UpgradeError) as exc:
            up.resolve_chart_build("release")
        assert "依赖分支与模块分支不一致" in str(exc.value)

    def test_empty_package_list_raises(self, monkeypatch):
        _stub_bello(monkeypatch, builds=[
            _pack(1, branch="m-feature-aipaas-1.2.0"),
            _pack(2, status="failed"),
        ])
        with pytest.raises(up.UpgradeError) as exc:
            up.resolve_chart_build("release")
        assert "打包列表" in str(exc.value)


# ---------------------------------------------------------------- VMA 制品

class TestResolveVmaBuild:
    """虚拟机部署用的 VMA：同一套打包挑选，制品取打包自己的 packages 里的 .vma。"""

    PACKS = [
        _pack(509425, end_time="2026-11-18 02:17:57"),   # 模块分支 main-* → 主干
        _pack(509300, end_time="2026-11-17 23:56:12"),   # 模块分支 daily-* → 发布分支
    ]
    DETAILS = {
        509425: _detail("main-20261118-0200", item_id="pack-main",
                        packages=_vma_packages("main", 509425)),
        509300: _detail("daily-20261117-2356", item_id="pack-daily",
                        packages=_vma_packages("daily", 509300)),
    }

    def _stub(self, monkeypatch, **kw):
        _stub_bello(monkeypatch, builds=self.PACKS, details=self.DETAILS, **kw)

    def test_main_channel_returns_vma_of_latest_main_package(self, monkeypatch):
        self._stub(monkeypatch)
        target = up.resolve_vma_build("main")
        assert target["channel"] == "main"
        assert target["package_build_id"] == 509425
        # 只认 .vma，不能把同目录的 .dev/.pkg 当成虚拟机镜像
        assert target["vma_url"].endswith("/x.vma")
        assert "(main).vma" in target["vma_name"]
        assert [p["name"] for p in target["packages"]][0] == "artifacts.md5sum"

    def test_release_channel_skips_newer_main_package(self, monkeypatch):
        self._stub(monkeypatch)
        target = up.resolve_vma_build("release")
        assert target["package_build_id"] == 509300
        assert "(daily).vma" in target["vma_name"]

    def test_returns_build_info_for_manual_check(self, monkeypatch):
        self._stub(monkeypatch)
        target = up.resolve_vma_build("release")
        # 界面上要能把「这次自动取的是哪个包」点开核对
        assert target["package_build_url"] == \
            "http://bello.sangfor.com/#/build/detail/509300"
        assert target["package_build_time"] == "2026-11-17 23:56:12"
        assert "agent-builder-chart=daily-20261117-2356" in target["module_note"]

    def test_package_without_vma_lists_its_artifacts(self, monkeypatch):
        _stub_bello(monkeypatch, builds=[_pack(509300)], details={
            509300: _detail("daily-20261117-2356", packages=[
                {"name": "platform-pack2.1.0_X86(1).pkg 7.10GB", "url": "http://a/x.pkg"},
            ]),
        })
        with pytest.raises(up.UpgradeError) as exc:
            up.resolve_vma_build("release")
        assert ".vma" in str(exc.value)
        # 报错里列出这条打包现有的制品，方便判断是构建没出 vma 还是挑错了包
        assert "platform-pack2.1.0_X86(1).pkg" in str(exc.value)

    def test_no_matching_channel_package_raises(self, monkeypatch):
        # 只有 main 打包时，release 渠道必须明确报错，不能退回去拿 main 的 VMA
        _stub_bello(monkeypatch, builds=[_pack(509425)],
                    details={509425: self.DETAILS[509425]})
        with pytest.raises(up.UpgradeError) as exc:
            up.resolve_vma_build("release")
        assert exc.value.kind == "build"
        assert "发布分支" in str(exc.value)
        assert "509425" in str(exc.value)


# ---------------------------------------------------------------- 统一升级入口

class TestUpgradeFastgpt:
    def test_success_marks_env_remark(self, db, monkeypatch):
        env = m.FastGPTEnv(env_ip="10.8.8.8", ssh_port="2222", ssh_username="ops",
                           ssh_password="pw", remark="")
        db.add(env)
        db.commit()
        seen = {}
        _stub_deploy(monkeypatch, [{"level": "INFO", "message": "doing"},
                                   {"level": "END", "code": 0}], seen=seen)

        events = list(up.upgrade_fastgpt("10.8.8.8", bello_url="http://bello/detail/1"))
        assert events[-1]["level"] == "END" and events[-1]["code"] == 0
        # 连接信息来自环境行（不再硬编码）
        assert seen["port"] == "2222" and seen["user"] == "ops" and seen["password"] == "pw"
        assert any("更新完成" in msg for msg in _messages(events))

        from app.database import SessionLocal
        s2 = SessionLocal()
        try:
            row = s2.query(m.FastGPTEnv).filter(m.FastGPTEnv.env_ip == "10.8.8.8").first()
            assert row.remark.endswith("已更新最新环境")
        finally:
            s2.close()

    def test_branch_resolution_path_logs_found_links(self, db, monkeypatch):
        _stub_bello(monkeypatch, builds=[
            _pack(507964, end_time="2026-11-16 04:57:28")])
        seen = {}
        _stub_deploy(monkeypatch, [{"level": "END", "code": 0}], seen=seen)
        events = list(up.upgrade_fastgpt("10.8.8.9", branch="release"))
        # 部署地址用 chart 构建项（打包产物自身是 7GB 平台包，不能直接当部署地址）
        assert seen["bello_url"] == "http://bello.sangfor.com/#/build/detail/item-1"
        assert events[-1]["code"] == 0

        messages = _messages(events)
        assert any("找到打包：aipaas-develop-1.6.0" in msg and "507964" in msg
                   for msg in messages)
        # 两级审核结论都要有
        assert any("一级审核（模块分支）" in msg and "daily-20261115-1914" in msg
                   for msg in messages)
        assert any("二级审核（制品地址）" in msg for msg in messages)
        # 找到的地址逐条打印，便于人工核对（打包记录 / chart 包 / 镜像）
        assert any("http://bello.sangfor.com/#/build/detail/507964" in msg
                   for msg in messages)
        assert any("fastgpt-chart-1.6.0.tgz" in msg
                   and "http://art/agent-builder-chart/daily-20261115-1914/"
                       "fastgpt-chart-1.6.0.tgz" in msg for msg in messages)
        assert any("agent-builder-backend:daily-20261115-1914" in msg
                   and "10.72.10.203:8082/" in msg for msg in messages)

    def test_build_resolution_failure_ends_with_error(self, monkeypatch):
        _stub_bello(monkeypatch, builds=[])
        events = list(up.upgrade_fastgpt("10.8.8.10", branch="release"))
        assert events[-1] == {"level": "END", "message": "升级失败", "code": 1}
        assert any(e["level"] == "ERROR" for e in events)

    def test_deploy_failure_is_not_success(self, db, monkeypatch):
        env = m.FastGPTEnv(env_ip="10.8.8.11", remark="")
        db.add(env)
        db.commit()
        _stub_deploy(monkeypatch, [{"level": "ERROR", "message": "helm 失败"},
                                   {"level": "END", "code": 1}])
        events = list(up.upgrade_fastgpt("10.8.8.11", bello_url="http://bello/detail/1"))
        assert events[-1]["code"] == 1
        assert not any("更新完成" in msg for msg in _messages(events))

        from app.database import SessionLocal
        s2 = SessionLocal()
        try:
            assert s2.query(m.FastGPTEnv).filter(
                m.FastGPTEnv.env_ip == "10.8.8.11").first().remark == ""
        finally:
            s2.close()

    def test_concurrent_upgrade_same_env_rejected(self, monkeypatch):
        _stub_deploy(monkeypatch, [{"level": "END", "code": 0}])
        lock = up._env_lock("10.8.8.12")
        assert lock.acquire(blocking=False)
        try:
            events = list(up.upgrade_fastgpt("10.8.8.12", bello_url="http://bello/detail/1"))
        finally:
            lock.release()
        assert events[-1]["code"] == 1
        assert any("正在升级中" in msg for msg in _messages(events))

    def test_lock_released_after_run(self, monkeypatch):
        _stub_deploy(monkeypatch, [{"level": "END", "code": 0}])
        list(up.upgrade_fastgpt("10.8.8.13", bello_url="http://bello/detail/1"))
        # 上一轮结束后必须能再次升级同一环境
        events = list(up.upgrade_fastgpt("10.8.8.13", bello_url="http://bello/detail/1"))
        assert events[-1]["code"] == 0

    def test_missing_env_ip_ends_with_error(self):
        events = list(up.upgrade_fastgpt("  ", branch="b1"))
        assert events[-1]["code"] == 1


# ---------------------------------------------------------------- 执行器：chart

class TestUpgradeCharts:
    def test_helm_failure_fails_the_run(self, monkeypatch):
        _fake_ssh(monkeypatch, [
            ("agent-builder-chart-*.tgz", (0, "/tmp/fastgpt-artifacts/agent-builder-chart-1.6.0.tgz\n", "")),
            ("helm status fastgpt-chart", (0, "YES", "")),
            ("helm upgrade fastgpt-chart", (1, "", "Error: UPGRADE FAILED")),
        ])
        events = []
        with pytest.raises(RuntimeError) as exc:
            for event in fd.upgrade_charts_gen(client=None):
                events.append(event)
        assert "Helm 升级未全部成功" in str(exc.value)
        assert any(e["level"] == "ERROR" and "UPGRADE FAILED" in e["message"] for e in events)

    def test_missing_required_chart_fails(self, monkeypatch):
        _fake_ssh(monkeypatch, [])  # 所有 ls 都空
        with pytest.raises(RuntimeError) as exc:
            list(fd.upgrade_charts_gen(client=None))
        assert "未提供 fastgpt-chart" in str(exc.value)

    def test_missing_optional_charts_skipped(self, monkeypatch):
        calls = _fake_ssh(monkeypatch, [
            ("agent-builder-chart-*.tgz", (0, "/tmp/fastgpt-artifacts/agent-builder-chart-1.6.0.tgz\n", "")),
            ("helm status fastgpt-chart", (0, "NO", "")),
        ])
        events = list(fd.upgrade_charts_gen(client=None))
        assert events  # 不抛异常 = 通过
        assert any("不包含 fastgpt-sso" in e.get("message", "") for e in events)
        assert any("install fastgpt-chart" in c for c in calls)

    def test_renamed_chart_package_is_upgraded(self, monkeypatch):
        calls = _fake_ssh(monkeypatch, [
            ("agent-builder-chart-*.tgz", (0, "/tmp/fastgpt-artifacts/agent-builder-chart-1.6.0.tgz\n", "")),
            ("helm status fastgpt-chart", (0, "YES", "")),
        ])
        list(fd.upgrade_charts_gen(client=None))
        upg = [c for c in calls if c.startswith("helm upgrade")]
        assert upg and "agent-builder-chart-1.6.0.tgz" in upg[0]

    def test_legacy_sso_release_reused(self, monkeypatch):
        calls = _fake_ssh(monkeypatch, [
            ("agent-builder-chart-*.tgz", (0, "/tmp/fastgpt-artifacts/agent-builder-chart-1.6.0.tgz\n", "")),
            ("fastgpt-sso-*.tgz", (0, "/tmp/fastgpt-artifacts/fastgpt-sso-4.12.0.tgz\n", "")),
            ("helm status fastgpt-sso ", (0, "NO", "")),
            ("helm status fastgpt-sso-v4.11.1.tgz", (0, "YES", "")),
        ])
        list(fd.upgrade_charts_gen(client=None))
        assert any("helm upgrade fastgpt-sso-v4.11.1.tgz" in c for c in calls)

    def test_failure_hint_includes_rollback(self, monkeypatch):
        _fake_ssh(monkeypatch, [
            ("agent-builder-chart-*.tgz", (0, "/tmp/fastgpt-artifacts/agent-builder-chart-1.6.0.tgz\n", "")),
            ("helm status fastgpt-chart", (0, "YES", "")),
            ("helm upgrade fastgpt-chart", (1, "", "timeout")),
        ])
        with pytest.raises(RuntimeError) as exc:
            list(fd.upgrade_charts_gen(client=None))
        assert "helm rollback fastgpt-chart" in str(exc.value)


# ---------------------------------------------------------------- 执行器：制品

class TestDownloadArtifacts:
    def _collect(self, gen):
        return list(gen)

    def test_image_pull_falls_back_to_https(self, monkeypatch):
        calls = _fake_ssh(monkeypatch, [
            ("image pull --plain-http", (1, "", "http: server gave HTTP response to HTTPS client")),
            ("image pull docker.sangfor.com", (0, "", "")),
        ])
        events = self._collect(fd.download_artifacts_gen(
            None, [("img", "docker.sangfor.com/aipaas-docker/fastgpt:1.6.0")]))
        assert any("需要默认 HTTPS" in e.get("message", "") for e in events)
        assert any(not c.startswith("wget") and "image pull" in c for c in calls)

    def test_image_pull_both_schemes_fail_aborts(self, monkeypatch):
        _fake_ssh(monkeypatch, [
            ("image pull --plain-http", (1, "", "boom-http")),
            ("image pull docker.sangfor.com", (1, "", "boom-https")),
        ])
        with pytest.raises(RuntimeError) as exc:
            self._collect(fd.download_artifacts_gen(
                None, [("img", "docker.sangfor.com/aipaas-docker/fastgpt:1.6.0")]))
        assert "中止升级" in str(exc.value)

    def test_http_artifact_downloaded_via_wget(self, monkeypatch):
        calls = _fake_ssh(monkeypatch, [])
        self._collect(fd.download_artifacts_gen(
            None, [("pkg.tgz", "https://artifacts/x/pkg.tgz")]))
        assert any(c.startswith("wget") for c in calls)


# ---------------------------------------------------------------- 执行器：收尾

class TestPostCheck:
    def test_pending_pods_warn_only(self, monkeypatch):
        _fake_ssh(monkeypatch, [("kubectl", (0, "fastgpt-0  0/1  CrashLoopBackOff  5  1m\n", ""))])
        events = list(fd.post_check_gen(client=None))
        assert any(e["level"] == "WARN" and "尚未就绪" in e["message"] for e in events)

    def test_clean_pods_info(self, monkeypatch):
        _fake_ssh(monkeypatch, [("kubectl", (0, "", ""))])
        events = list(fd.post_check_gen(client=None))
        assert any("检查通过" in e.get("message", "") for e in events)

    def test_missing_kubectl_does_not_fail(self, monkeypatch):
        def boom(client, command, timeout=300):
            raise OSError("kubectl not found")

        monkeypatch.setattr(fd, "run_ssh_command", boom)
        events = list(fd.post_check_gen(client=None))
        assert any("跳过 pod 检查" in e.get("message", "") for e in events)
