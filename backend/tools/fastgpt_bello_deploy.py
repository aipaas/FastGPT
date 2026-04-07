#!/usr/bin/env python3
"""
FastGPT 环境部署工具
功能：通过 HCI API 在虚拟化平台上部署 FastGPT 环境虚拟机，
      等待 k8s 初始化完成后执行 ssh-acl.sh enable-ssh，最后清理 VMA 文件。

调用方式: from tools.fastgpt_bello_deploy import bello_deploy_fastgpt
"""

import os
import sys
import time
from typing import Generator

import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# 导入 create_vm.py 中的 HCIClient
_workspace_dir = os.path.abspath(
    os.path.join(os.path.dirname(__file__), '..', '..', '..')
)
if _workspace_dir not in sys.path:
    sys.path.insert(0, _workspace_dir)

try:
    from create_vm import HCIClient as _HCIBase, _local_download_and_upload
    _HCI_AVAILABLE = True
except ImportError as _e:
    _HCIBase = None  # type: ignore[assignment,misc]
    _local_download_and_upload = None  # type: ignore[assignment]
    _HCI_AVAILABLE = False
    _HCI_IMPORT_ERROR = str(_e)

DEPLOY_DISKS = [50, 100, 300]
VM_SSH_PORT = 22345
VM_PASSWORD = "adminsangfornetwork"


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

    # ── Step 1: 登录 HCI ────────────────────────────────────────────
    yield {"level": "INFO", "message": ""}
    yield {"level": "INFO", "message": "[1/11] 登录 HCI..."}
    try:
        client = _HCIClient(hci_ip, hci_username, hci_password)
        yield {"level": "INFO", "message": "  登录成功"}
    except Exception as e:
        yield {"level": "ERROR", "message": f"登录 HCI 失败: {e}"}
        yield {"level": "END", "message": "部署失败", "code": 1}
        return

    # ── Step 2: 发现环境 ─────────────────────────────────────────────
    yield {"level": "INFO", "message": "[2/11] 发现环境信息..."}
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
    yield {"level": "INFO", "message": "[3/11] 下载 VMA 并上传至 HCI..."}
    file_id = None
    try:
        file_id = _local_download_and_upload(client, vma_url, storage_id, host_id, None)  # type: ignore[misc]
        yield {"level": "INFO", "message": f"  文件ID: {file_id}"}
    except Exception as e:
        yield {"level": "ERROR", "message": f"VMA 上传失败: {e}"}
        yield {"level": "END", "message": "部署失败", "code": 1}
        return

    # ── Step 4: 导入 VM ──────────────────────────────────────────────
    yield {"level": "INFO", "message": "[4/11] 导入虚拟机..."}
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

    # ── Step 5: 配置 VM ──────────────────────────────────────────────
    yield {"level": "INFO", "message": "[5/11] 配置虚拟机 (CPU/内存/网卡/OS类型)..."}
    try:
        ts = time.strftime("%m%d%H%M%S")
        vm_name = f"platform-pack_{ts}"
        client.configure_vm(vm_id, network_id, cpu, memory, vm_name=vm_name)
        yield {"level": "INFO", "message": f"  名称={vm_name}, CPU={cpu}, 内存={memory}GB"}
    except Exception as e:
        yield {"level": "INFO", "message": f"  配置警告 (继续): {e}"}

    # ── Step 6: 添加磁盘 ─────────────────────────────────────────────
    yield {"level": "INFO", "message": f"[6/11] 停机并添加磁盘 {DEPLOY_DISKS} GB..."}
    try:
        client.stop_vm(vm_id)
        yield {"level": "INFO", "message": "  VM 已停止"}
        time.sleep(10)
        client.add_vm_disks(vm_id, DEPLOY_DISKS, storage_id)
        yield {"level": "INFO", "message": "  磁盘添加完成"}
    except Exception as e:
        yield {"level": "INFO", "message": f"  磁盘配置警告 (继续): {e}"}

    # ── Step 7: 移入分组 ─────────────────────────────────────────────
    if group_name:
        yield {"level": "INFO", "message": f"[7/11] 移入分组 '{group_name}'..."}
        try:
            resolved_group = client.get_or_create_group(group_name=group_name)
            if resolved_group:
                client.move_vm_to_group(vm_id, resolved_group)
                # 回查确认是否真正移入
                actual_group = client.get_vm_group(vm_id)
                if actual_group and str(actual_group) == str(resolved_group):
                    yield {"level": "INFO", "message": f"  已移入分组: {group_name}"}
                else:
                    yield {"level": "WARN", "message": f"  分组移入验证失败（API返回成功但回查不符），继续..."}
            else:
                yield {"level": "INFO", "message": "  分组获取失败，跳过"}
        except Exception as e:
            yield {"level": "WARN", "message": f"  分组移入警告 (继续): {e}"}
    else:
        yield {"level": "INFO", "message": "[7/11] 未指定分组，跳过"}

    # ── Step 8: 启动 VM ──────────────────────────────────────────────
    yield {"level": "INFO", "message": "[8/11] 启动虚拟机..."}
    try:
        client.start_vm_async(vm_id)
        yield {"level": "INFO", "message": "  启动指令已发送"}
    except Exception as e:
        yield {"level": "INFO", "message": f"  启动警告 (继续): {e}"}

    # ── Step 9: 配置IP + 等待SSH就绪 ─────────────────────────────────
    yield {"level": "INFO", "message": "[9/11] 配置IP、等待VM就绪..."}
    ip_ok = False
    reachable = False

    for attempt in range(1, 21):
        if not ip_ok:
            try:
                client.set_vm_ip(vm_id, target_ip, netmask, gateway, nic_index=0)
                ip_ok = True
                yield {"level": "INFO", "message": f"  IP 已配置: {target_ip}/{netmask}"}
            except Exception as e:
                yield {"level": "INFO", "message": f"  IP 配置尝试 {attempt}/20: {e}"}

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

    if not ip_ok:
        yield {"level": "ERROR", "message": "IP 配置失败，请手动配置后重试"}
        yield {"level": "END", "message": "部署失败", "code": 1}
        return

    if not reachable:
        yield {"level": "ERROR", "message": f"10分钟内无法SSH连通 {target_ip}:{VM_SSH_PORT}，部署中止"}
        yield {"level": "END", "message": "部署失败", "code": 1}
        return

    yield {"level": "INFO", "message": "  等待系统完全就绪 (60s)..."}
    time.sleep(60)

    # ── Step 10: 拉取 MongoDB 镜像 ────────────────────────────────────
    yield {"level": "INFO", "message": "[10/11] 拉取 MongoDB 镜像..."}
    try:
        import paramiko as _pm
        _mongo_ssh = _pm.SSHClient()
        _mongo_ssh.set_missing_host_key_policy(_pm.AutoAddPolicy())
        _mongo_ssh.connect(target_ip, port=VM_SSH_PORT, username="root",
                           password=VM_PASSWORD, timeout=30)

        for _cmd in [
            "nerdctl -n k8s.io pull mirrors.sangfor.com/mongo:4.4.30",
            "nerdctl -n k8s.io tag mirrors.sangfor.com/mongo:4.4.30 mongo:4.4.30",
        ]:
            yield {"level": "INFO", "message": f"  $ {_cmd}"}
            _, _out, _err = _mongo_ssh.exec_command(_cmd, timeout=300)
            for _line in _out:
                yield {"level": "INFO", "message": f"  {_line.rstrip()}"}
            _exit = _out.channel.recv_exit_status()
            if _exit != 0:
                _err_msg = _err.read().decode().strip()
                _mongo_ssh.close()
                yield {"level": "ERROR", "message": f"  命令失败 (exit {_exit}): {_err_msg}"}
                yield {"level": "ERROR", "message": "MongoDB 镜像拉取/标记失败，无法继续部署，请检查镜像仓库连通性"}
                yield {"level": "END", "message": "部署失败", "code": 1}
                return

        _mongo_ssh.close()
        yield {"level": "INFO", "message": "  MongoDB 镜像准备完成"}
    except Exception as e:
        yield {"level": "ERROR", "message": f"  MongoDB 镜像拉取异常: {e}"}
        yield {"level": "ERROR", "message": "MongoDB 镜像拉取失败，无法继续部署"}
        yield {"level": "END", "message": "部署失败", "code": 1}
        return

    # ── Step 11: 初始化 ───────────────────────────────────────────────
    yield {"level": "INFO", "message": "[11/11] 执行初始化..."}
    try:
        import paramiko as _pm
        vm_ssh = _pm.SSHClient()
        vm_ssh.set_missing_host_key_policy(_pm.AutoAddPolicy())
        vm_ssh.connect(target_ip, port=VM_SSH_PORT, username="root",
                       password=VM_PASSWORD, timeout=30)

        # 启动初始化脚本（nohup 后台，原封不动）
        vm_ssh.exec_command(
            "nohup /sf/deployment/init_k8s_cluster.sh --mode install"
            " > /sf/log/today/init_k8s_cluster_nohup.log &"
        )
        yield {"level": "INFO", "message": "  init_k8s_cluster.sh 已在后台启动"}
        time.sleep(3)

        # tail -f 跟踪日志，实时 yield 到前端
        yield {"level": "INFO", "message": "  跟踪日志 /sf/log/today/init_k8s_cluster_nohup.log ..."}
        _, tail_stdout, _ = vm_ssh.exec_command(
            "tail -f /sf/log/today/init_k8s_cluster_nohup.log",
            timeout=7200,
        )
        for line in tail_stdout:
            yield {"level": "INFO", "message": line.rstrip("\n")}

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
