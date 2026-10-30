#!/usr/bin/env python3
"""验证「一发 /edit（配置+加盘+移组+connect=on）+ 关机态配 IP + 再开机」。

全程盯四件事：
  1. connect=on 能否被 HCI 的 /edit 接受并落盘（决定 set_vm_ip 是否还要补发 /edit）
  2. 关机态配 IP 是否可落盘（vmnetworkadapters）
  3. 开机后 SSH 可达（证明开机前配的 IP 真的生效——不热编辑的前提）
  4. VM 内 init_k8s_cluster_nohup.log 正常开写（证明 bootdisk/高性能盘等未被 /edit 破坏）
"""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from tools.create_vm import HCIClient, _local_download_and_upload  # noqa: E402

HCI = "https://10.109.96.120"
USER, PW = "admin", "Test@123"
VMA = r"C:\Users\User\Downloads\platform-pack2.1.0_X86(20261030092846).vma"
NET = "56801820-a483-4145-b039-90731db890b5:4b1a22a1-2859-43b0-a689-11fb46a7f1aa"
GROUP_ID = "a913a4cba96c"          # probe-move-test
TEST_IP, GW, MASK = "10.109.99.240", "10.109.96.1", "255.255.224.0"
SSH_PORT, SSH_USER, SSH_PW = 22345, "root", "adminsangfornetwork"


def ts():
    return time.strftime("%H:%M:%S")


def main():
    t0 = time.time()
    c = HCIClient(HCI, USER, PW)
    host_id = c.get_online_host_ids()[0]
    storage_id = c.try_get_storage_id()
    print(f"[{ts()}] login+discover OK host={host_id} storage={storage_id}", flush=True)

    print(f"[{ts()}] 上传 VMA ...", flush=True)
    file_id = _local_download_and_upload(c, VMA, storage_id, host_id, None)
    print(f"[{ts()}] 上传完成 file_id={file_id}", flush=True)

    print(f"[{ts()}] 导入 ...", flush=True)
    vm_id, _ = c.import_vm(host_id, storage_id, file_id)
    print(f"[{ts()}] 导入完成 vm_id={vm_id}", flush=True)

    # ── 验证1：一发 /edit（配置+加盘+移组+connect=on）───────────────────
    print(f"\n[{ts()}] >>> 验证1 一发 /edit（配置+加盘+移组+connect=on）", flush=True)
    c.configure_vm(vm_id, NET, 12, 24, vm_name="probe-connect-test",
                   disks=[10], group_id=GROUP_ID)
    cfg = c._api_get(f"/vapi/json/cluster/vm/{vm_id}/config")
    net0 = str(cfg.get("net0") or "")
    print(f"  connect=on 落盘? {'connect=on' in net0}", flush=True)
    print(f"  net0 = {net0[:180]}", flush=True)
    print(f"  dir = {cfg.get('dir')!r}", flush=True)
    print(f"  disks = {[k for k in cfg if k.startswith('ide') and 'cdrom' not in str(cfg[k])]}",
          flush=True)
    print(f"  bootdisk = {cfg.get('bootdisk')!r} hp = {cfg.get('high_performance_disks')!r}",
          flush=True)

    # ── 验证2：关机态配 IP（应当 0 发 /edit，只走 adapter PUT）──────────
    print(f"\n[{ts()}] >>> 验证2 关机态配 IP {TEST_IP}", flush=True)
    c.set_vm_ip(vm_id, TEST_IP, MASK, GW, nic_index=0)
    cfg = c._api_get(f"/vapi/json/cluster/vm/{vm_id}/config")
    print(f"  配 IP 后 dir = {cfg.get('dir')!r}（应保留）", flush=True)
    print(f"  net0 connect 段 = {[p for p in str(cfg.get('net0')).split(',') if p.startswith('connect')]}",
          flush=True)

    # ── 验证3：开机 → SSH 可达（证明开机前的 IP 配置生效）────────────────
    print(f"\n[{ts()}] >>> 验证3 开机并等 SSH {TEST_IP}:{SSH_PORT}", flush=True)
    c.start_vm_async(vm_id)
    import paramiko as pm
    reachable = False
    for i in range(1, 25):
        time.sleep(15)
        try:
            cli = pm.SSHClient()
            cli.set_missing_host_key_policy(pm.AutoAddPolicy())
            cli.connect(TEST_IP, port=SSH_PORT, username=SSH_USER, password=SSH_PW, timeout=8)
            cli.close()
            reachable = True
            print(f"  SSH 可达（第 {i} 次探测，开机后约 {i*15}s）", flush=True)
            break
        except Exception:
            print(f"  等待 SSH... ({i}/24)", flush=True)
    if not reachable:
        print("  SSH 不可达 —— 开机前配 IP 未生效（关键失败）", flush=True)
        return

    # ── 验证4：跑 init 并 tail init_k8s_cluster_nohup.log ────────────────
    print(f"\n[{ts()}] >>> 验证4 VM 内启动 init 并 tail 日志", flush=True)
    cli = pm.SSHClient()
    cli.set_missing_host_key_policy(pm.AutoAddPolicy())
    cli.connect(TEST_IP, port=SSH_PORT, username=SSH_USER, password=SSH_PW, timeout=15)
    _, out, err = cli.exec_command(
        "rm -f /sf/log/today/init_k8s_cluster.sh.log /sf/log/today/init_master.sh.log;"
        " setsid /sf/deployment/init_k8s_cluster.sh --mode install"
        " > /sf/log/today/init_k8s_cluster_nohup.log 2>&1 &"
        " sleep 2; echo LAUNCHED", timeout=30)
    print("  " + out.read().decode().strip(), flush=True)
    for _ in range(4):
        time.sleep(15)
        _, out, _ = cli.exec_command(
            "echo '--- tail init_k8s_cluster_nohup.log ---'; "
            "tail -n 15 /sf/log/today/init_k8s_cluster_nohup.log 2>/dev/null; "
            "echo '--- bootdisk check ---'; lsblk -o NAME,SIZE,TYPE 2>/dev/null | head -8",
            timeout=30)
        print(out.read().decode(errors="replace"), flush=True)
    cli.close()
    print(f"[{ts()}] 全部验证完成（{time.time()-t0:.0f}s）vm_id={vm_id} —— 未清理，等结论", flush=True)


if __name__ == "__main__":
    main()
