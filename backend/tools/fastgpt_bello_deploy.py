#!/usr/bin/env python3
"""
FastGPT 环境部署工具
功能：通过 HCI API 在虚拟化平台上部署 FastGPT 环境虚拟机，
      等待 k8s 初始化完成后执行 ssh-acl.sh enable-ssh，最后清理 VMA 文件。

调用方式: from tools.fastgpt_bello_deploy import bello_deploy_fastgpt
"""

import glob
import os
import shutil
import sys
import time
from typing import Generator

import urllib3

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


def _cleanup_local_temp():
    """清理本地 /var/tmp/vma_download_* 残留目录，确保环境干净。"""
    for d in glob.glob("/var/tmp/vma_download_*"):
        try:
            shutil.rmtree(d, ignore_errors=True)
        except Exception:
            pass


if _HCI_AVAILABLE:
    class _HCIClient(_HCIBase):  # type: ignore[misc]
        """扩展 HCIClient，增加删除已上传 VMA 文件的能力。"""

        def delete_vma_file(self, file_id: str):
            """删除 HCI 存储中的 VMA 文件。"""
            self._api_delete(f"/hci/vt/api/v1/file/{file_id}")
else:
    _HCIClient = None  # type: ignore[assignment,misc]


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
    """
    通过 HCI API 直接部署 FastGPT 环境虚拟机。
    等待 init_k8s_cluster.sh 初始化完成后执行 /sf/bin/ssh-acl.sh enable-ssh，
    最后删除 HCI 上的 VMA 文件。
    Yields {"level": str, "message": str} 事件字典。
    """
    if not _HCI_AVAILABLE:
        yield {"level": "ERROR", "message": f"无法加载 HCIClient: {_HCI_IMPORT_ERROR}"}
        yield {"level": "END", "message": "部署失败", "code": 1}
        return

    yield {"level": "INFO", "message": "=== FastGPT 环境部署开始 ==="}
    yield {"level": "INFO", "message": f"  HCI:       {hci_ip} ({hci_username})"}
    yield {"level": "INFO", "message": f"  目标IP:    {target_ip}"}
    yield {"level": "INFO", "message": f"  网关:      {gateway or '(自动)'}  子网掩码: {netmask}"}
    yield {"level": "INFO", "message": f"  规格:      {cpu}核 {memory}GB"}
    yield {"level": "INFO", "message": f"  磁盘:      {DEPLOY_DISKS} GB"}
    yield {"level": "INFO", "message": f"  VMA:       {vma_url}"}
    if group_name:
        yield {"level": "INFO", "message": f"  分组:      {group_name}"}

    client = None
    file_id = None

    try:
        # ── Step 1: 登录 HCI ────────────────────────────────────────────
        yield {"level": "INFO", "message": ""}
        yield {"level": "INFO", "message": "[1/8] 登录 HCI..."}
        try:
            client = _HCIClient(
                hci_ip,
                hci_username,
                hci_password,
                ssh_port=backend_port,
                ssh_username=backend_username,
                ssh_password=backend_password,
            )
            yield {"level": "INFO", "message": "  登录成功"}
        except Exception as e:
            yield {"level": "ERROR", "message": f"登录 HCI 失败: {e}"}
            yield {"level": "END", "message": "部署失败", "code": 1}
            return

        # ── Step 2: 发现环境 ─────────────────────────────────────────────
        yield {"level": "INFO", "message": "[2/8] 发现环境信息..."}
        try:
            host_ids = client.get_online_host_ids()
            if not host_ids:
                raise RuntimeError("未发现在线宿主机")
            host_id = host_ids[0]
            yield {"level": "INFO", "message": f"  宿主机: {host_id}"}

            storage_id = client.try_get_storage_id()
            if not storage_id:
                raise RuntimeError("无法自动发现存储ID，请在HCI记录中配置")
            yield {"level": "INFO", "message": f"  存储:   {storage_id}"}

            network_ids = client.get_network_ids()
            if not network_ids:
                raise RuntimeError("未发现可用网络接口")
            network_id = network_ids[0]
            yield {"level": "INFO", "message": f"  网络:   {network_id}"}
        except Exception as e:
            yield {"level": "ERROR", "message": f"环境发现失败: {e}"}
            yield {"level": "END", "message": "部署失败", "code": 1}
            return

        # ── Step 3: 下载 & 上传 VMA ──────────────────────────────────────
        yield {"level": "INFO", "message": "[3/8] 下载 VMA 并上传至 HCI..."}
        try:
            file_id = _local_download_and_upload(client, vma_url, storage_id, host_id, None)  # type: ignore[misc]
            yield {"level": "INFO", "message": f"  文件ID: {file_id}"}
        except Exception as e:
            yield {"level": "ERROR", "message": f"VMA 上传失败: {e}"}
            yield {"level": "END", "message": "部署失败", "code": 1}
            return

        # ── Step 4: 导入 VM ──────────────────────────────────────────────
        yield {"level": "INFO", "message": "[4/8] 导入虚拟机..."}
        vm_id = None
        try:
            vm_id, _ = client.import_vm(host_id, storage_id, file_id)
            if not vm_id:
                raise RuntimeError("未能获取 VM ID")
            yield {"level": "INFO", "message": f"  VM ID: {vm_id}"}
            yield {"level": "_CLEANUP_INFO", "vm_id": vm_id}
        except Exception as e:
            yield {"level": "ERROR", "message": f"VM 导入失败: {e}"}
            yield {"level": "END", "message": "部署失败", "code": 1}
            return

        # ── Step 5: 编辑虚拟机（配置 + 加盘 + 移入分组，一次 /edit）────────
        # HCI 的 /edit 为整配置替换，配置/加盘/分组目录必须同一次提交：
        # 分多发 /edit 时，缺失 dir 的那发会把分组清空（移入次次失败的根因。
        # 2026-10-30 实测：移入成功后一发不带 dir 的 /edit，config.dir 即变 None；
        # /edit 带 dir 既可保留分组、也可直接改 dir 移入分组，故三件事合并为一发）。
        yield {"level": "INFO", "message": "[5/8] 编辑虚拟机（CPU/内存/网卡/OS、加盘、移入分组）..."}

        # 编辑/加盘/移入分组均要求 VM 关机态（导入后默认关机，此处兜底确保）
        try:
            client.stop_vm(vm_id)
            yield {"level": "INFO", "message": "  VM 已停止"}
            time.sleep(10)
        except Exception as e:
            yield {"level": "WARN", "message": f"  停机警告 (继续): {e}"}

        resolved_group = None
        if group_name:
            try:
                resolved_group = client.get_or_create_group(group_name=group_name)
                if not resolved_group:
                    yield {"level": "WARN", "message": f"  分组 '{group_name}' 获取失败，本次不写入分组"}
            except Exception as e:
                yield {"level": "WARN", "message": f"  分组获取警告 (继续): {e}"}
        else:
            yield {"level": "INFO", "message": "  未指定分组，跳过分组设置"}

        try:
            ts = time.strftime("%m%d%H%M%S")
            vm_name = f"platform-pack_{ts}"
            client.configure_vm(vm_id, network_id, cpu, memory, vm_name=vm_name,
                                disks=DEPLOY_DISKS, group_id=resolved_group)
            yield {"level": "INFO", "message": f"  编辑完成: 名称={vm_name}, CPU={cpu}, 内存={memory}GB, 磁盘={DEPLOY_DISKS} GB"}
        except Exception as e:
            yield {"level": "WARN", "message": f"  虚拟机编辑警告 (继续): {e}"}

        if resolved_group:
            actual_group = client.get_vm_group(vm_id)
            if actual_group:
                yield {"level": "INFO", "message": f"  已移入分组 '{group_name}'"}
            else:
                yield {"level": "WARN", "message": f"  分组 '{group_name}' 移入未生效（config.dir 为空）"}

        # ── Step 6: 配置 IP（关机态，开机前完成）──────────────────────────
        # IP 下发走 vmnetworkadapters，实测关机态配置、开机即生效（guest 侧随开机
        # 应用，2026-10-30 用 10.109.96.126 实测 ping/SSH 开机即通）。必须在开机前
        # 完成：开机后不再对 VM 做任何写操作（不热编辑）。
        yield {"level": "INFO", "message": f"[6/8] 配置 IP（关机态）{target_ip}/{netmask}..."}
        ip_ok = False
        for attempt in range(1, 4):
            try:
                client.set_vm_ip(vm_id, target_ip, netmask, gateway, nic_index=0)
                ip_ok = True
                yield {"level": "INFO", "message": f"  IP 已配置: {target_ip}/{netmask}"}
                break
            except Exception as e:
                yield {"level": "INFO", "message": f"  IP 配置尝试 {attempt}/3: {e}"}
                time.sleep(5)
        if not ip_ok:
            yield {"level": "ERROR", "message": "IP 配置失败（关机态），请检查网关/网段后重试"}
            yield {"level": "END", "message": "部署失败", "code": 1}
            return

        # ── Step 7: 启动 VM + 等待 SSH 就绪 ──────────────────────────────
        # 开机后只做观察，不再写 VM 配置（不热编辑）。
        yield {"level": "INFO", "message": "[7/8] 启动虚拟机..."}
        try:
            client.start_vm_async(vm_id)
            yield {"level": "INFO", "message": "  启动指令已发送"}
        except Exception as e:
            yield {"level": "INFO", "message": f"  启动警告 (继续): {e}"}

        reachable = False
        for attempt in range(1, 21):
            try:
                import paramiko as _pm
                _c = _pm.SSHClient()
                _c.set_missing_host_key_policy(_pm.AutoAddPolicy())
                _c.connect(target_ip, port=VM_SSH_PORT, username="root",
                           password=VM_PASSWORD, timeout=10)
                _c.close()
                reachable = True
                yield {"level": "INFO", "message": f"  VM SSH 可达: {target_ip}:{VM_SSH_PORT} (第{attempt}次)"}
                break
            except Exception:
                pass

            if attempt < 20:
                yield {"level": "INFO", "message": f"  等待VM启动... ({attempt}/20)"}
                time.sleep(30)

        if not reachable:
            yield {"level": "ERROR", "message": f"10分钟内无法SSH连通 {target_ip}:{VM_SSH_PORT}，部署中止"}
            yield {"level": "END", "message": "部署失败", "code": 1}
            return

        _wait_total = 300
        for _remaining in range(_wait_total, 0, -10):
            yield {"level": "INFO", "message": f"  等待系统完全就绪，剩余 {_remaining}s..."}
            time.sleep(10)
        yield {"level": "INFO", "message": "  系统就绪等待完成"}

        # ── Step 8: 初始化 ───────────────────────────────────────────────
        yield {"level": "INFO", "message": "[8/8] 执行初始化..."}
        try:
            import paramiko as _pm
            vm_ssh = _pm.SSHClient()
            vm_ssh.set_missing_host_key_policy(_pm.AutoAddPolicy())
            vm_ssh.connect(target_ip, port=VM_SSH_PORT, username="root",
                           password=VM_PASSWORD, timeout=30)

            def _launch_init():
                """启动 init_k8s_cluster.sh。
                使用 setsid 创建独立会话，彻底与当前 SSH channel 隔离，
                防止 channel 关闭时 sshd 向进程组发送 SIGHUP/SIGTERM。
                """
                _, _o, _ = vm_ssh.exec_command(
                    "rm -f /sf/log/today/init_k8s_cluster.sh.log"
                    " /sf/log/today/init_master.sh.log;"
                    " setsid /sf/deployment/init_k8s_cluster.sh --mode install"
                    " > /sf/log/today/init_k8s_cluster_nohup.log 2>&1 &"
                )
                _o.channel.recv_exit_status()  # 等待 shell 本身退出（后台进程不受影响）

            def _init_script_running():
                """检查 init_k8s_cluster.sh 或 init_master.sh 是否仍在运行。"""
                _, _o, _ = vm_ssh.exec_command(
                    "pgrep -f 'init_k8s_cluster' > /dev/null 2>&1 && echo 1"
                    " || pgrep -f 'init_master' > /dev/null 2>&1 && echo 1"
                    " || echo 0"
                )
                return _o.read().decode().strip() == "1"

            def _init_script_failed():
                """检查 init_k8s_cluster.sh.log 是否包含 ERROR（脚本已失败退出）。"""
                _, _o, _ = vm_ssh.exec_command(
                    "grep -c '\\[ERROR\\]' /sf/log/today/init_k8s_cluster.sh.log 2>/dev/null || echo 0"
                )
                try:
                    return int(_o.read().decode().strip()) > 0
                except ValueError:
                    return False

            # init 的权威结果文件：chart.sh 的 _set_deployment_status 在脚本收尾时
            # 写入 {"systemInfo": {...}, "status": "success|failure"}。
            _RESULT_FILE = "/boot/firmware/current/package/helms/deploy_charts.result"

            def _result_mtime():
                _, _o, _ = vm_ssh.exec_command(
                    f"stat -c %Y {_RESULT_FILE} 2>/dev/null || echo 0", timeout=30
                )
                return _o.read().decode().strip()

            def _deploy_result(prev_mtime):
                """读 init 写入的部署结果：'success' / 'failure' / None。

                用 mtime 与启动前基线比对区分「本次运行写入」与「包内陈旧值」，
                避免脚本早期崩溃没写结果时误信 VMA 里的旧文件。
                """
                if _result_mtime() == prev_mtime:
                    return None
                _, _o, _ = vm_ssh.exec_command(f"cat {_RESULT_FILE} 2>/dev/null", timeout=30)
                _txt = _o.read().decode()
                if '"status"' not in _txt:
                    return None
                return "success" if "success" in _txt else "failure"

            def _image_import_running():
                """检查 nerdctl import/load 后台进程是否仍在运行。
                仅匹配 import/load 子命令，避免与 k8s 运行期持续调用的其他 nerdctl 进程混淆。
                """
                _, _o, _ = vm_ssh.exec_command(
                    "ps aux | grep -E 'nerdctl.*(import|load)' | grep -v grep"
                    " > /dev/null 2>&1 && echo 1 || echo 0"
                )
                return _o.read().decode().strip() == "1"

            def _check_k8s_ready():
                """检查 kubelet 是否 active 且存在 Ready 节点。
                返回 (ready: bool, status_str: str)。
                """
                _, _o, _ = vm_ssh.exec_command("systemctl is-active kubelet 2>/dev/null")
                _kubelet = _o.read().decode().strip()
                if _kubelet != "active":
                    return False, f"kubelet={_kubelet}"
                # grep -c 始终输出数字（0 匹配时输出 "0"，exit 1），不加 || echo 0
                # 避免 "0\n0" 导致 int() 解析失败
                _, _o, _ = vm_ssh.exec_command(
                    "kubectl get nodes --no-headers 2>/dev/null | grep -c ' Ready'"
                )
                try:
                    _cnt = int(_o.read().decode().strip())
                    return _cnt > 0, f"kubelet=active nodes_ready={_cnt}"
                except ValueError:
                    return False, "kubelet=active nodes_ready=unknown"

            # ── 启动初始化脚本 ──────────────────────────────────────────
            yield {"level": "INFO", "message": "  等待 5s 后启动初始化脚本..."}
            time.sleep(5)
            _result_mtime_before = _result_mtime()
            _launch_init()
            yield {"level": "INFO", "message": "  init_k8s_cluster.sh 已在后台启动（setsid 会话隔离）"}
            yield {"level": "INFO", "message": "  就绪标准：init 脚本退出 + deploy_charts.result=success + k8s Ready，轮询中..."}
            time.sleep(10)

            # ── 轮询直到 init 脚本退出且结果为成功（最长 2 小时）───────────
            # 就绪判据必须以 init 自己的结果为准：k8s Ready 远早于 helm chart 装完
            # （cert-manager 一装就是 15 分钟超时窗），只看 Ready 会在脚本仍在跑
            # （甚至随后失败）时就误报成功。实测 2026-10-30：cert-manager 钩子竞态
            # 失败 → deploy_charts.result=failure → init exit 1，而工具早已按 k8s
            # Ready 报了「部署成功」。
            _init_elapsed = 0
            _retried = False
            _init_ok = False

            while _init_elapsed < 7200:
                time.sleep(30)
                _init_elapsed += 30
                _m, _s = divmod(_init_elapsed, 60)

                if _init_script_running():
                    _ready, _status = _check_k8s_ready()
                    yield {"level": "INFO", "message": f"  初始化进行中... ({_status}，已等待 {_m}m{_s:02d}s)"}
                    continue

                # 脚本已退出：以它写入的 deploy_charts.result 为准
                _result = _deploy_result(_result_mtime_before)
                _ready, _status = _check_k8s_ready()
                _failed = (_result == "failure") or (_result is None and _init_script_failed())

                if not _failed and _ready:
                    _init_ok = True
                    break

                if not _failed:
                    # 结果尚未写入或 k8s 未 Ready：再观察一会
                    yield {"level": "INFO", "message": f"  init 已退出，等待就绪... ({_status}，已等待 {_m}m{_s:02d}s)"}
                    continue

                # 失败 → 重试一次（钩子竞态类失败常可自愈），仍失败则如实报错
                if not _retried:
                    yield {"level": "WARN", "message": (
                        f"  init_k8s_cluster.sh 首次执行失败（deploy_charts.result={_result}，"
                        f"已等待 {_m}m{_s:02d}s），等待后台镜像导入完成后重试..."
                    )}
                    # 等待 nerdctl import 全部完成（最长 10 分钟）
                    for _w in range(1, 21):
                        if not _image_import_running():
                            yield {"level": "INFO", "message": "  后台镜像导入已完成"}
                            break
                        yield {"level": "INFO", "message": f"  等待镜像导入完成... ({_w}/20)"}
                        time.sleep(30)
                        _init_elapsed += 30

                    yield {"level": "INFO", "message": "  重新执行 init_k8s_cluster.sh..."}
                    _result_mtime_before = _result_mtime()  # 以重试为新基线
                    _launch_init()
                    _retried = True
                    time.sleep(10)
                    continue

                yield {"level": "ERROR", "message": (
                    f"  init_k8s_cluster.sh 重试后仍失败（deploy_charts.result={_result}）"
                )}
                break

            if not _init_ok:
                vm_ssh.close()
                yield {"level": "ERROR", "message": "  初始化失败/超时（详见 VM /sf/log/today/init_k8s_cluster.sh.log）"}
                yield {"level": "END", "message": "部署失败", "code": 1}
                return

            yield {"level": "INFO", "message": "  初始化成功（deploy_charts.result=success，k8s Ready）"}

            # ── 初始化完成后：执行 ssh-acl.sh enable-ssh ─────────────────
            yield {"level": "INFO", "message": "  执行 ssh-acl.sh enable-ssh..."}
            _, _acl_out, _ = vm_ssh.exec_command(
                "/sf/bin/ssh-acl.sh enable-ssh", timeout=60
            )
            for _line in _acl_out:
                yield {"level": "INFO", "message": f"  {_line.rstrip()}"}
            _acl_out.channel.recv_exit_status()

            # ── 删除所有 Completed 状态的 Pod ───────────────────────────
            yield {"level": "INFO", "message": "  清理 Completed 状态 Pod..."}
            _, _po_out, _ = vm_ssh.exec_command(
                "kubectl get po -A --no-headers 2>/dev/null"
                " | awk '$4==\"Completed\"{print \"-n \" $1 \" \" $2}'",
                timeout=30,
            )
            _completed_pods = _po_out.read().decode().strip()
            if _completed_pods:
                for _pod_args in _completed_pods.splitlines():
                    _del_cmd = f"kubectl delete po {_pod_args}"
                    yield {"level": "INFO", "message": f"  $ {_del_cmd}"}
                    _, _del_out, _ = vm_ssh.exec_command(_del_cmd, timeout=30)
                    _del_out.channel.recv_exit_status()
                yield {"level": "INFO", "message": "  Completed Pod 清理完成"}
            else:
                yield {"level": "INFO", "message": "  无 Completed Pod 需清理"}

            vm_ssh.close()
        except Exception as e:
            yield {"level": "ERROR", "message": f"初始化阶段异常: {e}"}
            yield {"level": "END", "message": "部署失败", "code": 1}
            return

        yield {"level": "INFO", "message": ""}
        yield {"level": "INFO", "message": "=" * 40}
        yield {"level": "DONE", "message": "部署完成！"}
        yield {"level": "INFO", "message": f"  VM ID:    {vm_id}"}
        yield {"level": "INFO", "message": f"  IP:       {target_ip}"}
        yield {"level": "INFO", "message": f"  CPU:      {cpu} 核"}
        yield {"level": "INFO", "message": f"  内存:     {memory} GB"}
        yield {"level": "INFO", "message": f"  磁盘:     {DEPLOY_DISKS} GB"}
        yield {"level": "END", "message": "部署成功", "code": 0}

    finally:
        # 不管成功还是失败，最后一步一定是清理环境
        _cleanup_local_temp()
