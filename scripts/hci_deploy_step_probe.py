#!/usr/bin/env python3
"""FastGPT 部署 [3/11]→[6/11] 实测：VMA 上传→导入→编辑→加盘→移入分组，不开机。

逐步打印 HCI 原始返回，专抓「移入分组次次不成功」的根因：
  - 移动 POST 的原始响应（是否 UPID、success/code）
  - wait_task 轮询的原始进度
  - 移动前后 config.dir 实际值
  - /edit（加盘）之后 dir 是否被清空

用法: python scripts/hci_deploy_step_probe.py
"""
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from tools.create_vm import HCIClient, _local_download_and_upload  # noqa: E402

HCI = "https://10.109.96.120"
USER, PW = "admin", "Test@123"
VMA = r"C:\Users\User\Downloads\platform-pack2.1.0_X86(20261030092846).vma"
GROUP_NAME = "probe-move-test"          # 探针专用分组（已存在）
GROUP_ID = "a913a4cba96c"
DISKS = [50, 100, 300]
CPU, MEM = 12, 24


def ts():
    return time.strftime("%H:%M:%S")


def raw(label, resp):
    try:
        body = json.dumps(resp.json(), ensure_ascii=False)
    except Exception:
        body = resp.text
    print(f"[{ts()}] ===== {label} =====\n  HTTP {resp.status_code}  {body[:800]}", flush=True)


def move_raw(client, vm_id, target_dir):
    """按生产参数发移动请求，但全程打印原始返回（不走封装）。"""
    s, h = client.session, client._auth_headers
    r = s.post(
        f"{client.base_url}/vapi/json/cluster/move_vms_to_group",
        headers={**h, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"},
        data={"vms": str(vm_id), "target_dir": target_dir},
        verify=False, timeout=(30, 60),
    )
    raw(f"POST move_vms_to_group target_dir={target_dir!r}", r)
    data = (r.json() or {}).get("data") if r.ok else None
    print(f"  unwrapped data -> {data!r} (type={type(data).__name__})", flush=True)
    return data


def dir_of(client, vm_id):
    cfg = client._api_get(f"/vapi/json/cluster/vm/{vm_id}/config")
    return cfg.get("dir")


def main():
    t0 = time.time()
    client = HCIClient(HCI, USER, PW)
    print(f"[{ts()}] login OK", flush=True)

    host_id = client.get_online_host_ids()[0]
    storage_id = client.try_get_storage_id()
    network_id = client.get_network_ids()[0]
    print(f"[{ts()}] host={host_id} storage={storage_id} net={network_id}", flush=True)

    # ── [3/11] 上传 VMA ───────────────────────────────────────────────
    print(f"[{ts()}] 上传 VMA ({Path(VMA).stat().st_size/1024**3:.2f} GB) ...", flush=True)
    file_id = _local_download_and_upload(client, VMA, storage_id, host_id, None)
    print(f"[{ts()}] 上传完成 file_id={file_id}", flush=True)

    # ── [4/11] 导入 ───────────────────────────────────────────────────
    print(f"[{ts()}] 导入虚拟机 ...", flush=True)
    vm_id, task = client.import_vm(host_id, storage_id, file_id)
    print(f"[{ts()}] 导入完成 vm_id={vm_id} task={task}", flush=True)
    print(f"[{ts()}] 导入后 config.dir = {dir_of(client, vm_id)!r}", flush=True)

    # ── 移动预演（导入后立刻测一发，抓原始返回）────────────────────────
    target_dir = client._resolve_group_dir(GROUP_ID)
    print(f"\n[{ts()}] >>> 移动预演（导入后、编辑前）target_dir={target_dir!r}", flush=True)
    upid = move_raw(client, vm_id, target_dir)
    if upid:
        try:
            client.wait_task(upid, timeout=180, poll_interval=10)
        except Exception as e:
            print(f"  wait_task 异常: {e}", flush=True)
    time.sleep(5)
    print(f"  移动预演后 config.dir = {dir_of(client, vm_id)!r}", flush=True)

    # ── [5/11] 编辑 + 加盘 ────────────────────────────────────────────
    print(f"\n[{ts()}] [5/11] configure_vm ...", flush=True)
    ts_name = time.strftime("%m%d%H%M%S")
    client.configure_vm(vm_id, network_id, CPU, MEM, vm_name=f"probe-movetest_{ts_name}")
    print(f"[{ts()}] configure 完成后 config.dir = {dir_of(client, vm_id)!r}", flush=True)

    try:
        client.stop_vm(vm_id)
        time.sleep(10)
    except Exception as e:
        print(f"  stop 警告: {e}", flush=True)

    print(f"[{ts()}] add_vm_disks {DISKS} ...", flush=True)
    client.add_vm_disks(vm_id, DISKS, storage_id)
    print(f"[{ts()}] 加盘后 config.dir = {dir_of(client, vm_id)!r}", flush=True)

    # ── [6/11] 正式移入分组（生产同款封装，看它的真实行为）──────────────
    print(f"\n[{ts()}] >>> [6/11] move_vm_to_group（生产封装）", flush=True)
    try:
        ok = client.move_vm_to_group(vm_id, GROUP_ID)
        print(f"  move_vm_to_group 返回 {ok!r}", flush=True)
    except Exception as e:
        print(f"  move_vm_to_group 异常: {e}", flush=True)
    print(f"  移入后 config.dir = {dir_of(client, vm_id)!r}", flush=True)

    print(f"\n[{ts()}] 全程耗时 {time.time()-t0:.0f}s  vm_id={vm_id}（未开机，可手工清理）", flush=True)


if __name__ == "__main__":
    main()
