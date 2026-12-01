#!/usr/bin/env python3
"""
FastGPT 环境部署工具（阶段化，支持断点续跑）。

通过 HCI API 在虚拟化平台上部署 FastGPT 环境虚拟机：登录 HCI → 上传 VMA →
导入 VM → 编辑规格/加盘/分组 → 配 IP → 启动并等 SSH → 初始化（init_k8s_cluster.sh）。

流水线按 ``tools.deploy_stages`` 的阶段机组织（BELO_STAGES）：每个阶段完成后产物
（file_id / vm_id / ...）写进断点，失败可「从该阶段重试」——重试只重跑该阶段及其
后续阶段，不重导 VMA。各阶段重入安全：

- 上传：断点里已有 file_id 且 HCI 上文件还在 → 跳过；
- 导入：断点里已有 vm_id 且 VM 还在 → 跳过（不再产生第二台 VM）；
- 加盘：已有数据盘 → 只改配置不重复加盘；
- 启动：SSH 已通 → 跳过；VM 开着但连不上 → 断电重启再等（「重试重启」即此）；
- 初始化：日志已有成功标记 → 跳过 init 重跑（ssh-acl/清 pod 照常执行）。

调用方式: from tools.fastgpt_bello_deploy import bello_deploy_fastgpt, BELO_STAGES
"""

import glob
import os
import shutil
import sys
import time
from typing import Any, Dict, Generator, List, Optional

import urllib3

from tools.deploy_stages import Stage, StageContext, StageError, run_stages

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# 导入 backend/tools/create_vm.py 中的 HCIClient
# 该文件已纳入版本控制（此前依赖仓库根目录/上一级的 create_vm.py，易因分发漂移而缺失）
try:
    from tools.create_vm import HCIClient as _HCIBase, _local_download_and_upload
    _HCI_AVAILABLE = True
except ImportError as _e:
    _HCIBase = None  # type: ignore[assignment,misc]
    _local_download_and_upload = None  # type: ignore[assignment]
    _HCI_AVAILABLE = False
    _HCI_IMPORT_ERROR = str(_e)

DEPLOY_DISKS = [50, 100, 300]
VM_SSH_PORT = 22345
VM_PASSWORD = "adminsangfornetwork"

_POWERED_ON_STATES = {
    "POWERED_ON", "POWERING_ON", "STARTING", "REBOOTING", "MIGRATING", "RECOVERING",
}


def _cleanup_local_temp():
    """清理本地 /var/tmp/vma_download_* 残留目录，确保环境干净。"""
    for d in glob.glob("/var/tmp/vma_download_*"):
        try:
            shutil.rmtree(d, ignore_errors=True)
        except Exception:
            pass


if _HCI_AVAILABLE:
    class _HCIClient(_HCIBase):  # type: ignore[misc]
        """扩展 HCIClient，增加 VMA 文件的删除/存在性探测（断点续跑用）。"""

        def delete_vma_file(self, file_id: str):
            """删除 HCI 存储中的 VMA 文件。"""
            self._api_delete(f"/hci/vt/api/v1/file/{file_id}")

        def vma_file_exists(self, file_id: str) -> bool:
            """VMA 文件是否还在 HCI 存储上。

            探测失败一律按「不存在」处理（宁可重传 7GB 3 分钟，
            也不能拿着悬空 file_id 去导入）。
            """
            try:
                info = self._api_get(f"/hci/vt/api/v1/file/{file_id}")
                return bool(info)
            except Exception:  # noqa: BLE001
                return False
else:
    _HCIClient = None  # type: ignore[assignment,misc]


# ---------------------------------------------------------------- 阶段共用小工具

def _hci_client(ctx: StageContext):
    """按 ctx.data 里的 HCI 凭证建客户端；句柄缓存在 ctx.runtime 供后续阶段复用。"""
    if not _HCI_AVAILABLE:
        raise StageError(f"无法加载 HCIClient: {_HCI_IMPORT_ERROR}")
    cached = ctx.runtime.get("hci_client")
    if cached is not None:
        return cached
    data = ctx.data
    client = _HCIClient(
        data["hci_ip"],
        data["hci_username"],
        data["hci_password"],
        ssh_port=int(data.get("backend_port") or 22),
        ssh_username=data.get("backend_username") or "root",
        ssh_password=data.get("backend_password"),
    )
    ctx.runtime["hci_client"] = client
    return client


def _ssh_connect(target_ip: str, timeout: int = 10):
    import paramiko as _pm

    client = _pm.SSHClient()
    client.set_missing_host_key_policy(_pm.AutoAddPolicy())
    client.connect(target_ip, port=VM_SSH_PORT, username="root",
                   password=VM_PASSWORD, timeout=timeout)
    return client


def _ssh_reachable(target_ip: str, timeout: int = 10) -> bool:
    try:
        conn = _ssh_connect(target_ip, timeout=timeout)
        conn.close()
        return True
    except Exception:  # noqa: BLE001
        return False


def _count_data_disks(config: Dict[str, Any]) -> int:
    """统计 VM 配置里除引导盘外的数据盘数量（判断加盘阶段是否已做过）。"""
    boot = None
    try:
        from tools.create_vm import HCIClient as _C
        boot = _C._detect_bootdisk(config)  # noqa: SLF001 - 同工具类共享判盘逻辑
    except Exception:  # noqa: BLE001
        pass
    count = 0
    for key, value in (config or {}).items():
        if not str(key).startswith(("ide", "scsi", "virtio", "sata")):
            continue
        if not value or str(value) in ("None", "none"):
            continue
        if boot and key == boot:
            continue
        count += 1
    return count


def _power_cycle(client, ctx: StageContext, vm_id: str) -> Generator[dict, None, None]:
    """断电重启：VM 开着就先强制关机，再开机。产出事件供上层转发。"""
    yield ctx.emit("INFO", "  SSH 不通，断电重启虚拟机后重试...")
    try:
        client.stop_vm(vm_id)  # 老接口的 stop 语义即强制关机
    except Exception as exc:  # noqa: BLE001
        yield ctx.emit("WARN", f"  强制关机警告 (继续): {exc}")
    deadline = time.time() + 90
    while time.time() < deadline:
        state = client.get_vm_power_state(vm_id)
        if state and state not in _POWERED_ON_STATES:
            break
        time.sleep(5)
    try:
        client.start_vm_async(vm_id)
        yield ctx.emit("INFO", "  重启指令已发送")
    except Exception as exc:  # noqa: BLE001
        yield ctx.emit("WARN", f"  启动警告 (继续): {exc}")


# ---------------------------------------------------------------- 阶段实现

def _stage_login(ctx: StageContext) -> Generator[dict, None, Optional[Dict[str, Any]]]:
    """[1/2] 登录 HCI + 发现宿主机/存储/网络。失败多半是凭证或平台问题，重试意义同重跑。"""
    yield ctx.emit("INFO", "  登录 HCI...")
    try:
        client = _hci_client(ctx)
        yield ctx.emit("INFO", "  登录成功")
        host_ids = client.get_online_host_ids()
        if not host_ids:
            raise RuntimeError("未发现在线宿主机")
        host_id = host_ids[0]
        yield ctx.emit("INFO", f"  宿主机: {host_id}")
        storage_id = client.try_get_storage_id()
        if not storage_id:
            raise RuntimeError("无法自动发现存储ID，请在HCI记录中配置")
        yield ctx.emit("INFO", f"  存储:   {storage_id}")
        network_ids = client.get_network_ids()
        if not network_ids:
            raise RuntimeError("未发现可用网络接口")
        network_id = network_ids[0]
        yield ctx.emit("INFO", f"  网络:   {network_id}")
    except StageError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise StageError(f"登录/发现环境失败: {exc}") from exc
    return {"host_id": host_id, "storage_id": storage_id, "network_id": network_id}


def _stage_upload_vma(ctx: StageContext) -> Generator[dict, None, Optional[Dict[str, Any]]]:
    """下载 VMA 并上传至 HCI。断点续跑：file_id 还在就直接复用。"""
    client = _hci_client(ctx)
    file_id = str(ctx.data.get("file_id") or "")
    if file_id:
        if client.vma_file_exists(file_id):
            yield ctx.emit("INFO", f"  断点续跑：VMA 文件已上传（file_id={file_id}），跳过下载上传")
            return {"file_id": file_id}
        yield ctx.emit("INFO", "  断点里的 VMA 文件已不在 HCI 上，重新下载上传...")

    yield ctx.emit("INFO", "  下载 VMA 并上传至 HCI...")
    try:
        new_file_id = _local_download_and_upload(  # type: ignore[misc]
            client, ctx.data["vma_url"], ctx.data["storage_id"], ctx.data["host_id"], None,
        )
    except Exception as exc:  # noqa: BLE001
        _cleanup_local_temp()
        raise StageError(f"VMA 上传失败: {exc}") from exc
    _cleanup_local_temp()
    yield ctx.emit("INFO", f"  文件ID: {new_file_id}")
    return {"file_id": str(new_file_id)}


def _stage_import_vm(ctx: StageContext) -> Generator[dict, None, Optional[Dict[str, Any]]]:
    """导入虚拟机。断点续跑：vm_id 还在就跳过，绝不重复导入第二台。"""
    client = _hci_client(ctx)
    vm_id = str(ctx.data.get("vm_id") or "")
    if vm_id:
        if client.vm_exists(vm_id):
            yield ctx.emit("INFO", f"  断点续跑：虚拟机 vmid={vm_id} 已存在，跳过导入")
            return {"vm_id": vm_id}
        yield ctx.emit("INFO", f"  断点里的虚拟机 vmid={vm_id} 已不存在，重新导入...")

    try:
        new_vm_id, _ = client.import_vm(
            ctx.data["host_id"], ctx.data["storage_id"], ctx.data["file_id"],
        )
        if not new_vm_id:
            raise RuntimeError("未能获取 VM ID")
    except Exception as exc:  # noqa: BLE001
        raise StageError(f"VM 导入失败: {exc}") from exc
    yield ctx.emit("INFO", f"  VM ID: {new_vm_id}")
    # 内部事件：调用方（vma_trial / 手动部署）拿它落 vm_id 记录，不进日志
    yield {"level": "_CLEANUP_INFO", "vm_id": str(new_vm_id)}
    return {"vm_id": str(new_vm_id)}


def _stage_edit_vm(ctx: StageContext) -> Generator[dict, None, Optional[Dict[str, Any]]]:
    """编辑虚拟机：CPU/内存/网卡/OS、加盘、移入分组（一次 /edit）。

    HCI 的 /edit 为整配置替换，配置/加盘/分组目录必须同一次提交：
    分多发 /edit 时，缺失 dir 的那发会把分组清空（移入次次失败的根因）。
    2026-10-30 实测：移入成功后一发不带 dir 的 /edit，config.dir 即变 None；
    /edit 带 dir 既可保留分组、也可直接改 dir 移入分组，故三件事合并为一发）。

    重入安全：configure_vm 的 disks 是「加盘」语义，重跑前先看已有数据盘，
    挂过就不再加（否则重试一次叠一套 450G 盘）。
    """
    client = _hci_client(ctx)
    vm_id = str(ctx.data["vm_id"])
    target_ip = ctx.data["target_ip"]
    cpu = int(ctx.data.get("cpu") or 12)
    memory = int(ctx.data.get("memory") or 24)
    group_name = ctx.data.get("group_name") or None

    # 编辑/加盘/移入分组均要求 VM 关机态（导入后默认关机，此处兜底确保）
    try:
        client.stop_vm(vm_id)
        yield ctx.emit("INFO", "  VM 已停止")
        time.sleep(10)
    except Exception as exc:  # noqa: BLE001
        yield ctx.emit("WARN", f"  停机警告 (继续): {exc}")

    resolved_group = None
    if group_name:
        try:
            resolved_group = client.get_or_create_group(group_name=group_name)
            if not resolved_group:
                yield ctx.emit("WARN", f"  分组 '{group_name}' 获取失败，本次不写入分组")
        except Exception as exc:  # noqa: BLE001
            yield ctx.emit("WARN", f"  分组获取警告 (继续): {exc}")
    else:
        yield ctx.emit("INFO", "  未指定分组，跳过分组设置")

    disks_to_add: Optional[List[int]] = list(DEPLOY_DISKS)
    try:
        config = client._api_get(f"/vapi/json/cluster/vm/{vm_id}/config")  # noqa: SLF001
        existing = _count_data_disks(config or {})
        if existing >= len(DEPLOY_DISKS):
            disks_to_add = None
            yield ctx.emit("INFO", f"  已有 {existing} 个数据盘，跳过加盘（只改配置）")
        elif existing > 0:
            disks_to_add = list(DEPLOY_DISKS[existing:])
            yield ctx.emit("INFO", f"  已有 {existing} 个数据盘，补挂剩余 {disks_to_add}")
    except Exception as exc:  # noqa: BLE001 - 探测失败按没挂过处理，交给 configure_vm 再报错
        yield ctx.emit("WARN", f"  读取 VM 磁盘配置失败（按未加盘处理）: {exc}")

    network_id = ctx.data["network_id"]
    try:
        # 重试同一 VM 时沿用断点里的名字，不给同一台机器换两个名字
        vm_name = str(ctx.data.get("vm_name") or "")
        if not vm_name:
            vm_name = f"platform-pack_{time.strftime('%m%d%H%M%S')}"
        client.configure_vm(vm_id, network_id, cpu, memory, vm_name=vm_name,
                            disks=disks_to_add, group_id=resolved_group)
        yield ctx.emit("INFO", f"  编辑完成: 名称={vm_name}, CPU={cpu}, "
                               f"内存={memory}GB, 磁盘={DEPLOY_DISKS} GB")
    except Exception as exc:  # noqa: BLE001 - 与历史行为一致：编辑失败只警告，
        # 不翻整条部署（IP/启动不依赖编辑结果）；阶段记录留在断点里，
        # 后续阶段失败时可直接「从编辑阶段重试」。
        yield ctx.emit("WARN", f"  虚拟机编辑警告 (继续): {exc}")

    if resolved_group:
        actual_group = client.get_vm_group(vm_id)
        if actual_group:
            yield ctx.emit("INFO", f"  已移入分组 '{group_name}'")
        else:
            yield ctx.emit("WARN", f"  分组 '{group_name}' 移入未生效（config.dir 为空）")
    return {"vm_name": vm_name}


def _stage_set_ip(ctx: StageContext) -> Generator[dict, None, Optional[Dict[str, Any]]]:
    """配置 IP（关机态，开机前完成）。

    IP 下发走 vmnetworkadapters，实测关机态配置、开机即生效（guest 侧随开机
    应用，2026-10-30 用 10.109.96.126 实测 ping/SSH 开机即通）。必须在开机前
    完成：开机后不再对 VM 做任何写操作（不热编辑）。重配幂等。
    """
    client = _hci_client(ctx)
    vm_id = str(ctx.data["vm_id"])
    target_ip = ctx.data["target_ip"]
    netmask = ctx.data.get("netmask") or "255.255.255.0"
    gateway = ctx.data.get("gateway")

    for attempt in range(1, 4):
        try:
            client.set_vm_ip(vm_id, target_ip, netmask, gateway, nic_index=0)
            yield ctx.emit("INFO", f"  IP 已配置: {target_ip}/{netmask}")
            return {}
        except Exception as exc:  # noqa: BLE001
            yield ctx.emit("INFO", f"  IP 配置尝试 {attempt}/3: {exc}")
            time.sleep(5)
    raise StageError("IP 配置失败（关机态），请检查网关/网段后重试")


def _stage_boot(ctx: StageContext) -> Generator[dict, None, Optional[Dict[str, Any]]]:
    """启动虚拟机并等 SSH 就绪（含系统就绪等待）。

    重入安全（「重试重启」即本阶段）：
    - SSH 已通 → 环境已经起好，跳过启动/等待（重试后续阶段时不折腾 VM）；
    - VM 开着但 SSH 不通 → 断电重启再等一轮；
    - VM 关着 → 开机等待。
    开机后只做观察，不再写 VM 配置（不热编辑）。
    """
    target_ip = ctx.data["target_ip"]
    if _ssh_reachable(target_ip):
        yield ctx.emit("INFO", f"  SSH 已就绪: {target_ip}:{VM_SSH_PORT}，跳过启动与等待")
        return {}
    if os.environ.get("DEPLOY_SKIP_BOOT") == "1":  # 测试钩子：mock 环境下不真连 SSH
        yield ctx.emit("INFO", "  测试环境（DEPLOY_SKIP_BOOT=1），跳过启动与 SSH 等待")
        return {}

    client = _hci_client(ctx)
    vm_id = str(ctx.data["vm_id"])
    state = client.get_vm_power_state(vm_id)
    running = state in _POWERED_ON_STATES
    if running:
        # 重试语义：开机中却连不上 → 断电重启
        yield from _power_cycle(client, ctx, vm_id)
    else:
        yield ctx.emit("INFO", "  启动指令已发送")
        try:
            client.start_vm_async(vm_id)
        except Exception as exc:  # noqa: BLE001
            yield ctx.emit("WARN", f"  启动警告 (继续): {exc}")

    reachable = False
    for attempt in range(1, 21):
        if _ssh_reachable(target_ip):
            reachable = True
            yield ctx.emit("INFO", f"  VM SSH 可达: {target_ip}:{VM_SSH_PORT} (第{attempt}次)")
            break
        if attempt < 20:
            yield ctx.emit("INFO", f"  等待VM启动... ({attempt}/20)")
            time.sleep(30)

    if not reachable:
        raise StageError(f"10分钟内无法SSH连通 {target_ip}:{VM_SSH_PORT}"
                         "（可重试本阶段：会断电重启虚拟机再等）")

    _wait_total = 300
    for _remaining in range(_wait_total, 0, -10):
        yield ctx.emit("INFO", f"  等待系统完全就绪，剩余 {_remaining}s...")
        time.sleep(10)
    yield ctx.emit("INFO", "  系统就绪等待完成")
    return {}


def _stage_init(ctx: StageContext) -> Generator[dict, None, Optional[Dict[str, Any]]]:
    """初始化：init_k8s_cluster.sh → ssh-acl enable-ssh → 清理 Completed Pod。

    init 成功标记（日志 'disable ssh success'）已在 → 跳过 init 重跑，
    但收尾两步（ssh-acl / 清 pod）幂等，照常执行。重跑 init 时截断旧日志，
    保证成功标记只可能来自本次运行。
    """
    target_ip = ctx.data["target_ip"]
    try:
        vm_ssh = _ssh_connect(target_ip, timeout=30)
    except Exception as exc:  # noqa: BLE001
        raise StageError(f"SSH 连接失败: {exc}") from exc

    _INIT_LOG = "/sf/log/today/init_k8s_cluster_nohup.log"
    _SUCCESS_MARKER = "disable ssh success"

    def _exec(cmd: str, timeout: int = 30):
        _, out, _ = vm_ssh.exec_command(cmd, timeout=timeout)
        return out

    def _launch_init():
        """启动 init_k8s_cluster.sh。
        使用 setsid 创建独立会话，彻底与当前 SSH channel 隔离，
        防止 channel 关闭时 sshd 向进程组发送 SIGHUP/SIGTERM。
        """
        out = _exec(
            "rm -f /sf/log/today/init_k8s_cluster.sh.log"
            " /sf/log/today/init_master.sh.log;"
            " setsid /sf/deployment/init_k8s_cluster.sh --mode install"
            " > /sf/log/today/init_k8s_cluster_nohup.log 2>&1 &",
            timeout=60,
        )
        out.channel.recv_exit_status()  # 等待 shell 本身退出（后台进程不受影响）

    def _init_script_running():
        """检查 init_k8s_cluster.sh 或 init_master.sh 是否仍在运行。

        注意两点：
        1. 用 `[.]` 包裹扩展名，避免 pgrep 匹配到执行本命令的 shell 自身；
        2. 用 if/else 只输出一行。写成 `a && echo 1 || b && echo 1 || echo 0`
           时 POSIX 左结合会导致命中时输出两行 "1"，调用方 strip() 后判不相等，
           把「正在运行」误判成「已退出」。
        """
        out = _exec(
            "if pgrep -f 'init_k8s_cluster[.]sh' > /dev/null 2>&1"
            " || pgrep -f 'init_master[.]sh' > /dev/null 2>&1;"
            " then echo 1; else echo 0; fi"
        )
        return out.read().decode().strip() == "1"

    def _init_script_failed():
        out = _exec(f"grep -q '\\[ERROR\\]' {_INIT_LOG} 2>/dev/null && echo 1 || echo 0")
        return out.read().decode().strip() == "1"

    def _init_log_success():
        """日志中出现 'disable ssh success' = 脚本完整执行到收尾。

        这是唯一的成功判据：nohup + & 使退出码不可得，k8s 节点 Ready
        也不代表 helm 装完（cert-manager 自带 15 分钟超时窗）。
        """
        out = _exec(f"grep -q '{_SUCCESS_MARKER}' {_INIT_LOG} 2>/dev/null && echo 1 || echo 0")
        return out.read().decode().strip() == "1"

    def _last_log_line():
        out = _exec(f"tail -n 1 {_INIT_LOG} 2>/dev/null | cut -c1-120")
        return out.read().decode().strip()

    def _image_import_running():
        """检查 nerdctl import/load 后台进程是否仍在运行。
        仅匹配 import/load 子命令，避免与 k8s 运行期持续调用的其他 nerdctl 进程混淆。
        """
        out = _exec("ps aux | grep -E 'nerdctl.*(import|load)' | grep -v grep"
                    " > /dev/null 2>&1 && echo 1 || echo 0")
        return out.read().decode().strip() == "1"

    try:
        if _init_log_success():
            yield ctx.emit("INFO", f"  初始化已完成（日志已有 '{_SUCCESS_MARKER}'），"
                                   "跳过 init 重跑，只做收尾")
        else:
            yield ctx.emit("INFO", "  等待 5s 后启动初始化脚本...")
            time.sleep(5)
            _launch_init()
            yield ctx.emit("INFO", "  init_k8s_cluster.sh 已在后台启动（setsid 会话隔离）")
            yield ctx.emit("INFO", f"  成功标准：init 脚本退出 + 日志出现 '{_SUCCESS_MARKER}'，轮询中...")
            time.sleep(10)

            # ── 轮询直到 init 脚本退出且日志出现成功标志（最长 2 小时）──────
            _init_elapsed = 0
            _retried = False
            _init_ok = False
            _exited_rounds = 0

            while _init_elapsed < 7200:
                time.sleep(30)
                _init_elapsed += 30
                _m, _s = divmod(_init_elapsed, 60)

                if _init_script_running():
                    _exited_rounds = 0
                    _tail = _last_log_line()
                    yield ctx.emit("INFO", (
                        f"  初始化进行中... ({_tail or '暂无输出'}，已等待 {_m}m{_s:02d}s)"
                    ))
                    continue

                # 脚本已退出：唯一成功标志是日志出现 'disable ssh success'
                if _init_log_success():
                    _init_ok = True
                    break

                # 进程消失但标志未出现：给两轮（60s）宽限，排除 pgrep/日志落盘竞态
                _exited_rounds += 1
                if _exited_rounds < 2:
                    yield ctx.emit("INFO", (
                        f"  init 已退出但未见成功标志，稍后再确认...（已等待 {_m}m{_s:02d}s）"
                    ))
                    continue

                # 失败 → 重试一次（钩子竞态类失败常可自愈），仍失败则如实报错
                if not _retried:
                    yield ctx.emit("WARN", (
                        f"  init_k8s_cluster.sh 首次执行未成功（日志无 '{_SUCCESS_MARKER}'，"
                        f"ERROR={'是' if _init_script_failed() else '否'}，"
                        f"已等待 {_m}m{_s:02d}s），等待后台镜像导入完成后重试..."
                    ))
                    # 等待 nerdctl import 全部完成（最长 10 分钟）
                    for _w in range(1, 21):
                        if not _image_import_running():
                            yield ctx.emit("INFO", "  后台镜像导入已完成")
                            break
                        yield ctx.emit("INFO", f"  等待镜像导入完成... ({_w}/20)")
                        time.sleep(30)
                        _init_elapsed += 30

                    yield ctx.emit("INFO", "  重新执行 init_k8s_cluster.sh...")
                    _launch_init()
                    _retried = True
                    _exited_rounds = 0
                    time.sleep(10)
                    continue

                break

            if not _init_ok:
                raise StageError(f"初始化失败/超时（详见 VM {_INIT_LOG}；可重试本阶段）")

            yield ctx.emit("INFO", f"  初始化成功（日志出现 '{_SUCCESS_MARKER}'）")

        # ── 初始化完成后：执行 ssh-acl.sh enable-ssh（幂等）───────────────
        yield ctx.emit("INFO", "  执行 ssh-acl.sh enable-ssh...")
        acl_out = _exec("/sf/bin/ssh-acl.sh enable-ssh", timeout=60)
        for line in acl_out:
            yield ctx.emit("INFO", f"  {line.rstrip()}")
        acl_out.channel.recv_exit_status()

        # ── 删除所有 Completed 状态的 Pod（幂等）──────────────────────────
        yield ctx.emit("INFO", "  清理 Completed 状态 Pod...")
        po_out = _exec(
            "kubectl get po -A --no-headers 2>/dev/null"
            " | awk '$4==\"Completed\"{print \"-n \" $1 \" \" $2}'",
            timeout=30,
        )
        completed_pods = po_out.read().decode().strip()
        if completed_pods:
            for pod_args in completed_pods.splitlines():
                del_cmd = f"kubectl delete po {pod_args}"
                yield ctx.emit("INFO", f"  $ {del_cmd}")
                del_out = _exec(del_cmd)
                del_out.channel.recv_exit_status()
            yield ctx.emit("INFO", "  Completed Pod 清理完成")
        else:
            yield ctx.emit("INFO", "  无 Completed Pod 需清理")
    finally:
        vm_ssh.close()
    return {}


# ---------------------------------------------------------------- 阶段表

BELO_STAGES: List[Stage] = [
    Stage("bello_login", "登录 HCI / 发现环境", _stage_login),
    Stage("bello_upload_vma", "下载并上传 VMA", _stage_upload_vma),
    Stage("bello_import_vm", "导入虚拟机", _stage_import_vm),
    Stage("bello_edit_vm", "编辑虚拟机（规格/磁盘/分组）", _stage_edit_vm),
    Stage("bello_set_ip", "配置 IP", _stage_set_ip),
    Stage("bello_boot", "启动虚拟机 / 等待 SSH", _stage_boot),
    Stage("bello_init", "系统初始化（init_k8s_cluster）", _stage_init),
]


# ---------------------------------------------------------------- 兼容入口

def bello_deploy_fastgpt(
    hci_ip: str,
    hci_username: str,
    hci_password: str,
    target_ip: str,
    cpu: int,
    memory: int,
    vma_url: str,
    gateway: str | None = None,
    netmask: str = "255.255.255.0",
    group_name: str | None = None,
    backend_port: int = 22,
    backend_username: str = "root",
    backend_password: str | None = None,
) -> Generator[dict, None, None]:
    """整套部署一口气跑完（不带断点）。事件结构与历史版本一致。

    需要断点续跑的调用方（周期部署 / 手动部署）请直接用 ``BELO_STAGES`` +
    ``tools.deploy_stages.run_stages``，本函数只是「一次跑完」的兼容包装。
    """
    data: Dict[str, Any] = {
        "hci_ip": hci_ip, "hci_username": hci_username, "hci_password": hci_password,
        "backend_port": backend_port, "backend_username": backend_username,
        "backend_password": backend_password,
        "target_ip": target_ip, "cpu": cpu, "memory": memory, "vma_url": vma_url,
        "gateway": gateway, "netmask": netmask, "group_name": group_name,
    }

    def emit(level: str, message: str) -> dict:
        return {"level": level, "message": message}

    yield emit("INFO", "=== FastGPT 环境部署开始 ===")
    yield emit("INFO", f"  HCI:       {hci_ip} ({hci_username})")
    yield emit("INFO", f"  目标IP:    {target_ip}")
    yield emit("INFO", f"  网关:      {gateway or '(自动)'}  子网掩码: {netmask}")
    yield emit("INFO", f"  规格:      {cpu}核 {memory}GB")
    yield emit("INFO", f"  磁盘:      {DEPLOY_DISKS} GB")
    yield emit("INFO", f"  VMA:       {vma_url}")
    if group_name:
        yield emit("INFO", f"  分组:      {group_name}")

    ctx = StageContext(data=data, checkpoint={}, emit=emit)
    try:
        ok = yield from run_stages(BELO_STAGES, ctx)
    finally:
        _cleanup_local_temp()

    if not ok:
        yield emit("END", "部署失败", code=1)
        return

    yield emit("INFO", "")
    yield emit("INFO", "=" * 40)
    yield emit("DONE", "部署完成！")
    yield emit("INFO", f"  VM ID:    {data.get('vm_id') or '(未知)'}")
    yield emit("INFO", f"  IP:       {target_ip}")
    yield emit("INFO", f"  CPU:      {cpu} 核")
    yield emit("INFO", f"  内存:     {memory} GB")
    yield emit("INFO", f"  磁盘:     {DEPLOY_DISKS} GB")
    yield emit("END", "部署成功", code=0)
