"""FastGPT 环境升级的唯一编排实现。

**所有入口都必须走这里**，禁止在路由/调度器里再写一遍「查包 + 部署」：

- `POST /api/fastgpt-deploy`                          自定义 Bello 构建链接
- `POST /api/fastgpt-auto-update`                     环境 + 分支（侧边栏「FastGPT 更新」/ 行「更新环境」）
- `POST /api/fastgpt_auto_update_configs/{id}/run-now` 定时任务的「立即执行」
- APScheduler 每日任务（`tools/scheduler.py::FastGPTAutoUpdater`）

分层：
- 本模块：解析目标构建（Bello）、解析 SSH 连接、同环境互斥、成功回写环境备注；
- `tools/fastgpt_deploy.py`：纯执行器，只负责 SSH 下载制品 + helm 升级，任何失败都抛异常
  （早期版本 helm 失败只打日志，最终仍报「部署完成」，属于假成功）。

统一策略（踩过的坑都收敛在这里，不要再按入口分叉）：
1. 取包：见「渠道与打包」一节 —— 页面选 release / main，到打包列表（platform-pack 的
   aipaas-develop-* 产物）里按「模块分支是否含 main」找**最近一次**匹配的成功打包，再做两级
   审核（模块分支 → 制品地址），最后把打包记录、chart 包地址、镜像地址逐条打进日志供人工核对。
   不限制「当天」：凌晨可能当天还没出包，人工更新又常在下班后触发。
2. 连接：显式参数 > 目标环境的 `fastgpt_envs` 行（ssh_port/ssh_username/ssh_password）> 约定默认值。
   定时任务过去硬编码 root/22345，环境行改过密码就必然连不上。
3. 互斥：同一 env_ip 同时只允许一次升级，避免定时任务与人工更新互相踩。
"""
from __future__ import annotations

import logging
import threading
from collections import namedtuple
from typing import Generator, Optional

logger = logging.getLogger(__name__)

# FastGPT 环境的约定默认值（环境行未填 SSH 信息时使用）
DEFAULT_SSH_PORT = "22345"
DEFAULT_SSH_USER = "root"
DEFAULT_SSH_PASSWORD = "adminsangfornetwork"
# 页面上的「代码分支」只剩两个渠道；旧配置里的 aipaas-develop-x.y.z 统一按 release 处理
DEFAULT_BRANCH = "release"

# ---------------------------------------------------------------- 渠道与打包
#
# 2026-11 起开发改了打包方式：每天出 aipaas-develop-* 的打包产物（platform-pack），渠道不再写在
# 打包产物自己的分支上，而是看它的 module_branch_list：
#   全部模块分支含 main → main（主干），如 main-20261116-0431，镜像 .../agent-builder-backend:main-20261116-0431
#   全部模块分支不含 main → release（发布分支），如 daily-20261115-1914，镜像 .../agent-builder-backend:v1.6.0-20261115-1914
# 打包产物的依赖（requires）里同时带 agent-builder-chart（chart tgz）和
# agent-builder-chart-dependencies-image（镜像清单），所以两级审核都从这一条打包记录出发。
# 两种渠道的制品牌头（10.72.10.202 / 10.72.10.203）也可能不同，所以一律以 Bello 返回的 url 为准，
# 不要自己拼域名。
CHANNELS = ("release", "main")
# 打包列表：platform-pack 工程每天出的 aipaas-develop-* 打包产物
PACKAGE_PROJECT_NAME = "platform-pack"
PACKAGE_BRANCH_PREFIX = "aipaas-develop"
PACKAGE_SCAN_LIMIT = 15
CHART_PROJECT_NAME = "agent-builder-chart"
CHANNEL_PREFIXES = {"release": ("daily-",), "main": ("main-",)}
CHANNEL_LABELS = {"release": "发布分支", "main": "主干"}

# 渠道下的依赖镜像工程（日志里打印镜像地址用）
IMAGE_PROJECT_NAME = "agent-builder-chart-dependencies-image"

EnvConn = namedtuple("EnvConn", "port user password")


class UpgradeError(Exception):
    """升级前置步骤失败（解析构建 / 连接信息 / 并发互斥）。kind 用于界面区分原因。"""

    def __init__(self, kind: str, message: str):
        super().__init__(message)
        self.kind = kind


def normalize_channel(value: str) -> str:
    """把页面/旧配置里的分支值归一成 release / main。

    兼容历史值：`aipaas-develop-1.6.0`、`aipaas-develop-1.3.0` 等（以及 daily-*/main-* 包标签）
    都是旧的「发布分支」语义；无法识别的值也按 release 处理，避免老配置升级直接失败。
    """
    v = (value or "").strip().lower()
    if v in ("main", "master") or v.startswith("main-"):
        return "main"
    return "release"


def _channel_of_label(label: str) -> str:
    """模块分支标签属于哪个渠道：含 main → 主干，其余（daily-* / 旧 daily-main-* 也含 main）→ 发布分支。"""
    return "main" if "main" in (label or "").lower() else "release"


def _module_channel(module_branch_list: list):
    """一级审核：逐个校验打包产物的 module_branch_list。

    返回 (channel, 说明)。channel 为 None 表示不可判定，原因写进说明：
    - 列表为空 / 某项缺 branch → 看不到模块分支，无法审核；
    - 某项含 main、某项不含 → 渠道混用，同样不可判定。
    """
    if not module_branch_list:
        return None, "没有模块分支信息（module_branch_list 为空）"

    pairs = []
    for item in module_branch_list:
        project = (item.get("project_name") or "").strip() or "未知工程"
        label = (item.get("branch") or "").strip()
        if not label:
            return None, f"模块分支信息不完整（{project} 没有 branch）"
        pairs.append((project, label))

    labels = {_channel_of_label(label) for _, label in pairs}
    desc = "、".join(f"{project}={label}" for project, label in pairs)
    if len(labels) > 1:
        return None, f"模块分支混用渠道：{desc}"
    return labels.pop(), desc


def _as_int(value) -> int:
    """构建 ID 兜底转 int（Bello 正常给数字，测试桩可能给字符串）。"""
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


# ---------------------------------------------------------------- SSH 连接解析

def resolve_env_conn(env_ip: str, *, port: str = "", user: str = "",
                     password: str = "") -> EnvConn:
    """显式参数 > fastgpt_envs 行 > 约定默认值。

    读库失败（测试环境/库不可用）不阻断升级，回落默认值 —— 连接信息缺失时升级本身
    会给出明确的 SSH 失败，比在这里抛异常更容易排查。
    """
    row_port = row_user = row_pass = ""
    try:
        from app.database import SessionLocal
        from app import models as m

        db = SessionLocal()
        try:
            row = db.query(m.FastGPTEnv).filter(m.FastGPTEnv.env_ip == (env_ip or "").strip()).first()
            if row is not None:
                row_port = (row.ssh_port or "").strip()
                row_user = (row.ssh_username or "").strip()
                row_pass = row.ssh_password or ""
        finally:
            db.close()
    except Exception as exc:  # 库里没有这张表 / 连接异常都不该挡升级
        logger.warning("[upgrade] 读取环境 SSH 配置失败（回落默认值）：%s", exc)

    return EnvConn(
        (port or "").strip() or row_port or DEFAULT_SSH_PORT,
        (user or "").strip() or row_user or DEFAULT_SSH_USER,
        password or row_pass or DEFAULT_SSH_PASSWORD,
    )


# ---------------------------------------------------------------- 目标构建解析

def _parse_packages(packages: list) -> list:
    """[(干净文件名, url)]，去掉 name 里带的大小（如 ' 646.54MB'）。"""
    out = []
    for pkg in packages or []:
        raw = (pkg.get("name") or "").strip()
        name = raw.rsplit(" ", 1)[0] if " " in raw else raw
        url = pkg.get("url") or ""
        if name and url:
            out.append((name, url))
    return out


def _sort_key(build: dict):
    """按完成时间取最新；列表本身倒序，这里再排一次，避免上游顺序变动。"""
    return (str(build.get("end_time") or build.get("start_time") or ""),
            _as_int(build.get("id")))


def _bello_detail_url(build_id) -> str:
    """Bello 构建详情页地址。

    页面是 hash 路由（`/#/build/detail/{id}`），漏掉 `#/` 打开的是 404。
    执行器只按 `detail/(\\d+)` 取 ID，两种写法都能识别，但日志里给人工点的必须是页面地址。
    """
    return f"http://bello.sangfor.com/#/build/detail/{build_id}"


def _select_package_build(channel: str, *, require_project: str = ""):
    """在打包列表里按渠道挑最近一次成功打包（一级审核：模块分支），两级制品审核之后再做。

    require_project 给定时该工程必须出现在模块分支里（chart 取包要求有 chart 构建项）。
    返回 (build, detail, module_list, note)；找不到时抛 UpgradeError，并带上每个候选的审核结论。
    """
    from tools.scheduler import SUCCESS_STATUSES, get_build_task_detail, query_builds

    label = CHANNEL_LABELS[channel]

    # account 传空：打包由不同构建账号（64078 / 10037 / 30010 …）出，按账号过滤会漏包
    builds = query_builds(project_name=PACKAGE_PROJECT_NAME, account="", branch="", limit=100)
    packs = [
        b for b in builds
        if str(b.get("status", "")).lower() in SUCCESS_STATUSES
        and str(b.get("branch") or "").strip().startswith(PACKAGE_BRANCH_PREFIX)
    ]
    if not packs:
        recent = ", ".join(
            f"{b.get('branch')}({b.get('status')})" for b in builds[:8]
        ) or "无"
        raise UpgradeError(
            "build",
            f"打包列表里没有成功的打包产物（{PACKAGE_PROJECT_NAME} / "
            f"{PACKAGE_BRANCH_PREFIX}*）；最近构建：{recent}",
        )

    packs.sort(key=_sort_key, reverse=True)

    skipped = []
    for build in packs[:PACKAGE_SCAN_LIMIT]:
        build_id = build.get("id")
        detail = get_build_task_detail(build_id)
        module_list = detail.get("module_branch_list") or []
        pack_channel, note = _module_channel(module_list)
        if pack_channel is None:
            skipped.append(f"{build_id}：{note}")
            continue
        if require_project and not any(
                (it.get("project_name") or "") == require_project for it in module_list):
            skipped.append(f"{build_id}：模块分支里没有 {require_project}（{note}）")
            continue
        if pack_channel != channel:
            skipped.append(f"{build_id}：{note} → {CHANNEL_LABELS[pack_channel]}")
            continue
        return build, detail, module_list, note

    detail_msg = "；".join(skipped) or "无可用打包记录"
    raise UpgradeError(
        "build",
        f"打包列表最近 {min(len(packs), PACKAGE_SCAN_LIMIT)} 个 {PACKAGE_BRANCH_PREFIX}* 产物里"
        f"没有 {label} 渠道的包（按模块分支判断：含 main=主干，不含 main=发布分支）。"
        f"已检查：{detail_msg}",
    )


def resolve_chart_build(branch: str = "") -> dict:
    """按渠道（release / main）在打包列表里找最近一次匹配的产物，并做两级审核。

    1. 一级审核（模块分支）：platform-pack 的 aipaas-develop-* 成功打包按时间倒序，
       逐个取构建详情，校验 module_branch_list 的**每一项** —— 全部含 main → 主干；
       全部不含 main → 发布分支；混用/缺失 → 不可判定，跳过。
    2. 二级审核（制品地址）：选中的打包产物，从它的依赖（requires）里取
       agent-builder-chart（chart 包）与 agent-builder-chart-dependencies-image（镜像），
       校验每个地址都包含对应的模块分支标签，防止拿到与所选渠道不一致的制品。

    返回里同时带上打包记录、chart 包与镜像的完整地址，供日志逐条打印给用户核对。
    """
    from tools.scheduler import get_requires_artifacts

    channel = normalize_channel(branch)
    label = CHANNEL_LABELS[channel]
    build, detail, module_list, note = _select_package_build(
        channel, require_project=CHART_PROJECT_NAME)
    chart_entry = next(
        (it for it in module_list if it.get("project_name") == CHART_PROJECT_NAME), None)
    build_id = build.get("id")
    pack_item_id = detail.get("build_item_id")
    if not pack_item_id:
        raise UpgradeError("build", f"打包 {build_id} 缺少 build_item_id")

    # 打包产物自己的 packages 是 7GB 平台包，绝不能作为部署地址；chart 与镜像都从它的依赖里取，
    # 部署地址用 chart 构建项（执行器按 detail/{item_id} → /build/item/{id} 拉 chart 包 + 镜像）。
    requires = get_requires_artifacts(pack_item_id)
    chart_item = next(
        (it for it in requires if it.get("project_name") == CHART_PROJECT_NAME), None)
    if chart_item is None:
        raise UpgradeError(
            "build", f"打包 {build_id} 的依赖里没有 {CHART_PROJECT_NAME} 构建项")
    image_item = next(
        (it for it in requires if it.get("project_name") == IMAGE_PROJECT_NAME), None)

    chart_label = (chart_entry.get("branch") or "").strip()
    image_entry = next(
        (it for it in module_list if it.get("project_name") == IMAGE_PROJECT_NAME), None)
    image_label = ((image_entry or {}).get("branch") or chart_label).strip()

    # 依赖里的构建项分支必须与模块分支一致，否则说明这条打包记录自相矛盾
    for item, expected in ((chart_item, chart_label), (image_item, image_label)):
        if item is None or not expected:
            continue
        actual = (item.get("branch") or "").strip()
        if actual and actual != expected:
            raise UpgradeError(
                "build",
                f"打包 {build_id} 的依赖分支与模块分支不一致：{item.get('project_name')} "
                f"依赖={actual}，模块分支={expected}",
            )

    chart_packages = _parse_packages(chart_item.get("packages"))
    if not chart_packages:
        raise UpgradeError(
            "build", f"打包 {build_id} 的 {CHART_PROJECT_NAME} 依赖里没有 chart 包地址")
    image_packages = _parse_packages((image_item or {}).get("packages"))

    # 二级审核：地址里必须带对应模块分支标签，避免“模块分支是 A、制品却是 B”的情况
    bad = [f"chart 包 {name} -> {url}" for name, url in chart_packages
           if chart_label not in url]
    bad += [f"镜像 {name} -> {url}" for name, url in image_packages
            if image_label not in url]
    if bad:
        raise UpgradeError(
            "build",
            f"二级审核失败：以下制品地址与模块分支标签不一致（期望 {chart_label} / "
            f"{image_label}），已中止以防部署错误渠道的包：{'；'.join(bad[:8])}",
        )

    return {
        "channel": channel,
        "channel_label": label,
        # 打包产物（页面上「最近一次打包」的那条记录）
        "package_build_id": build_id,
        "package_build_branch": build.get("branch") or "",
        "package_build_time": str(build.get("end_time") or build.get("start_time") or ""),
        "package_build_url": _bello_detail_url(build_id),
        "package_build_item_id": pack_item_id,
        "module_branches": [
            ((it.get("project_name") or ""), (it.get("branch") or ""))
            for it in module_list
        ],
        "module_note": note,
        "chart_branch": chart_label,
        "image_branch": image_label,
        # 兼容旧字段名：build_* 指这次选中的打包记录
        "build_id": build_id,
        "build_branch": build.get("branch") or "",
        "build_time": str(build.get("end_time") or build.get("start_time") or ""),
        "build_url": _bello_detail_url(build_id),
        # 部署用的构建项：chart 构建项（detail/{id} 下挂 chart 包 + 镜像依赖）
        "build_item_id": chart_item.get("id"),
        "chart_project": CHART_PROJECT_NAME,
        "chart_packages": chart_packages,
        "image_packages": image_packages,
        # 执行器按这个地址反查制品：detail/{chart_item_id} → /build/item/{id}
        "bello_url": _bello_detail_url(chart_item.get("id")),
    }


# ---------------------------------------------------------------- VMA 制品解析

def resolve_vma_build(branch: str = "") -> dict:
    """按渠道（release / main）取最近一次平台打包里的 VMA 制品地址（Bello 部署虚拟机用）。

    与 resolve_chart_build 共用「打包列表 + 一级审核（模块分支定渠道）」，区别只在制品：
    这里要的是打包产物**自己的 packages** 里的 7GB `.vma` 平台镜像，
    而不是它依赖里的 chart 包 / 镜像清单。

    为什么不把 VMA 地址也拿去二级审核：VMA 的目录是平台打包分支（aipaas-develop-*），
    release 与 main 两个渠道共用同一目录前缀，地址本身区分不出渠道；
    渠道只认 module_branch_list（含 main=主干，不含 main=发布分支）。
    """
    channel = normalize_channel(branch)
    build, detail, module_list, note = _select_package_build(channel)

    build_id = build.get("id")
    build_branch = build.get("branch") or ""
    packages = _parse_packages(detail.get("packages"))
    vmas = [(name, url) for name, url in packages if name.lower().endswith(".vma")]
    if not vmas:
        have = "、".join(name for name, _ in packages) or "无制品"
        raise UpgradeError(
            "build",
            f"打包 {build_id}（{build_branch or '分支未知'}）里没有 .vma 制品；该打包的制品：{have}",
        )
    vma_name, vma_url = vmas[-1]

    return {
        "channel": channel,
        "channel_label": CHANNEL_LABELS[channel],
        # 打包产物（页面上「最近一次打包」的那条记录）
        "package_build_id": build_id,
        "package_build_branch": build_branch,
        "package_build_time": str(build.get("end_time") or build.get("start_time") or ""),
        "package_build_url": _bello_detail_url(build_id),
        "module_branches": [
            ((it.get("project_name") or ""), (it.get("branch") or ""))
            for it in module_list
        ],
        "module_note": note,
        "vma_name": vma_name,
        "vma_url": vma_url,
        # 同一打包里的全部制品，界面上可展开核对（VMA 只是其中一个）
        "packages": [{"name": name, "url": url} for name, url in packages],
    }


# ---------------------------------------------------------------- 同环境互斥

_env_locks: dict[str, threading.Lock] = {}
_env_locks_guard = threading.Lock()


def _env_lock(env_ip: str) -> threading.Lock:
    with _env_locks_guard:
        return _env_locks.setdefault(env_ip, threading.Lock())


# ---------------------------------------------------------------- 成功后回写

def _mark_env_updated(env_ip: str) -> str:
    """成功后把环境备注改成「YYYYMMDD已更新最新环境」，返回写入的备注（失败返回空串）。

    独立会话：本函数在 SSE 的 executor 线程/调度线程里跑，不能复用请求会话。
    """
    from datetime import datetime

    remark = f"{datetime.now().strftime('%Y%m%d')}已更新最新环境"
    try:
        from app.database import SessionLocal
        from app import models as m

        db = SessionLocal()
        try:
            row = db.query(m.FastGPTEnv).filter(m.FastGPTEnv.env_ip == (env_ip or "").strip()).first()
            if row is None:
                return ""
            row.remark = remark
            db.commit()
            return remark
        finally:
            db.close()
    except Exception as exc:
        logger.warning("[upgrade] 回写环境备注失败（不影响升级结果）：%s", exc)
        return ""


# ---------------------------------------------------------------- 统一升级入口

def upgrade_fastgpt(env_ip: str, *, branch: Optional[str] = None,
                    bello_url: Optional[str] = None, ssh_port: str = "",
                    ssh_user: str = "", ssh_password: str = ""
                    ) -> Generator[dict, None, None]:
    """升级一个 FastGPT 环境，逐个 yield 日志事件；最后一个事件固定是 level=END。

    调用方只需消费事件：`END.code == 0` 为成功。`bello_url` 给定时跳过 Bello 解析
    （自定义更新）；否则按 `branch` 解析最近一次成功构建。
    """
    env_ip = (env_ip or "").strip()
    if not env_ip:
        yield {"level": "ERROR", "message": "缺少目标环境 IP"}
        yield {"level": "END", "message": "升级失败", "code": 1}
        return

    lock = _env_lock(env_ip)
    if not lock.acquire(blocking=False):
        yield {"level": "ERROR",
               "message": f"环境 {env_ip} 正在升级中（定时任务或人工更新尚未结束），本次拒绝并发执行"}
        yield {"level": "END", "message": "升级失败", "code": 1}
        return

    ended = False
    try:
        conn = resolve_env_conn(env_ip, port=ssh_port, user=ssh_user, password=ssh_password)

        if not bello_url:
            if not (branch or "").strip():
                raise UpgradeError("build", "缺少升级包分支")
            channel = normalize_channel(branch)
            yield {"level": "INFO",
                   "message": f"按{CHANNEL_LABELS[channel]}渠道在打包列表里查找最近一次打包"
                              f"（{PACKAGE_PROJECT_NAME} / {PACKAGE_BRANCH_PREFIX}*；"
                              f"模块分支含 main=主干，不含 main=发布分支）..."}
            target = resolve_chart_build(branch)
            yield {"level": "INFO",
                   "message": f"找到打包：{target['package_build_branch']}"
                              f"（构建 ID={target['package_build_id']}，完成于 "
                              f"{target['package_build_time'] or '时间未知'}）"}
            yield {"level": "INFO",
                   "message": f"一级审核（模块分支）：{target['module_note']} "
                              f"→ {CHANNEL_LABELS[target['channel']]}，与所选渠道一致"}
            yield {"level": "INFO", "message": f"打包记录：{target['package_build_url']}"}
            total_chart = len(target["chart_packages"])
            for i, (name, url) in enumerate(target["chart_packages"], 1):
                yield {"level": "INFO",
                       "message": f"chart 包 {i}/{total_chart}：{name} -> {url}"}
            total_img = len(target["image_packages"])
            for i, (name, url) in enumerate(target["image_packages"], 1):
                yield {"level": "INFO", "message": f"镜像 {i}/{total_img}：{name} -> {url}"}
            if not total_img:
                yield {"level": "WARN",
                       "message": f"该打包的依赖里没有 {IMAGE_PROJECT_NAME} 镜像清单"}
            else:
                yield {"level": "INFO",
                       "message": f"二级审核（制品地址）：chart 包 {target['chart_branch']}、"
                                  f"镜像 {target['image_branch']} 的地址均包含模块分支标签，通过"}
            bello_url = target["bello_url"]
            yield {"level": "INFO", "message": f"制品清单地址：{bello_url}"}

        from tools.fastgpt_deploy import deploy_fastgpt

        for event in deploy_fastgpt(bello_url, env_ip, conn.port, conn.user, conn.password):
            if event.get("level") == "END":
                ended = True
                if event.get("code") == 0:
                    remark = _mark_env_updated(env_ip)
                    yield {"level": "DONE",
                           "message": "更新完成" + (f"；{env_ip} 备注已更新为 {remark}" if remark else "")}
            yield event
    except UpgradeError as exc:
        logger.warning("[upgrade] %s %s: %s", env_ip, exc.kind, exc)
        yield {"level": "ERROR", "message": str(exc)}
    except Exception as exc:  # 兜底：任何未分类异常都要收尾成 END，不能让前端一直转圈
        logger.exception("[upgrade] %s 升级异常: %s", env_ip, exc)
        yield {"level": "ERROR", "message": f"升级异常: {exc}"}
    finally:
        lock.release()

    if not ended:
        yield {"level": "END", "message": "升级失败", "code": 1}


__all__ = [
    "CHANNELS",
    "CHANNEL_LABELS",
    "CHANNEL_PREFIXES",
    "CHART_PROJECT_NAME",
    "DEFAULT_BRANCH",
    "DEFAULT_SSH_PASSWORD",
    "DEFAULT_SSH_PORT",
    "DEFAULT_SSH_USER",
    "EnvConn",
    "IMAGE_PROJECT_NAME",
    "PACKAGE_BRANCH_PREFIX",
    "PACKAGE_PROJECT_NAME",
    "UpgradeError",
    "normalize_channel",
    "resolve_chart_build",
    "resolve_env_conn",
    "resolve_vma_build",
    "upgrade_fastgpt",
]
