#!/usr/bin/env python3
"""HCI 分组/移入链路原始返回探针（不创建 VM，只打 API 形态）。

用途：定位「移入分组次次不成功」的根因——
  1. GET  /hci/vt/api/v1/vmgroups              列表形态 / 字段名
  2. POST /vapi/extjs/cluster/add_group        建组返回形态（data 是否为组 id）
  3.      _resolve_group_dir 计算的 target_dir 是否与 config.dir 同一命名空间
  4. POST /vapi/json/cluster/move_vms_to_group 移动返回形态（是否 UPID）

用法: python scripts/hci_group_probe.py [group_name]
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from tools.create_vm import HCIClient  # noqa: E402

HCI = "https://10.109.96.120"
USER, PW = "admin", "Test@123"


def dump(label, resp):
    body = resp.text
    try:
        body = json.dumps(resp.json(), ensure_ascii=False, indent=2)
    except Exception:
        pass
    print(f"\n===== {label} =====")
    print(f"HTTP {resp.status_code}")
    print(body[:3000])


def main():
    group = sys.argv[1] if len(sys.argv) > 1 else "probe-move-test"
    client = HCIClient(HCI, USER, PW)
    print("login OK")

    s, h = client.session, client._auth_headers

    # 1. vmgroups 原始返回
    r = s.get(f"{client.base_url}/hci/vt/api/v1/vmgroups", headers=h, verify=False, timeout=30)
    dump("GET /hci/vt/api/v1/vmgroups", r)
    groups = (r.json() or {}).get("data") if r.ok else None
    print(f"\nunwrap(_api_request).type={type(groups).__name__} "
          f"is_list={isinstance(groups, list)} len={len(groups) if isinstance(groups, list) else '-'}")
    if isinstance(groups, list) and groups:
        print(f"first_item_keys={sorted(groups[0].keys())}")
        print(f"first_item={json.dumps(groups[0], ensure_ascii=False)}")

    # 2. find_group_by_name 的实际行为
    found = client.find_group_by_name(group)
    print(f"\nfind_group_by_name({group!r}) -> {found!r}")

    # 3. add_group 原始返回（find 不到才建，避免重复建组）
    if not found:
        r = s.post(
            f"{client.base_url}/vapi/extjs/cluster/add_group",
            headers={**h, "Content-Type": "application/x-www-form-urlencoded"},
            data={"name": group, "is_async": 0},
            verify=False, timeout=30,
        )
        dump("POST /vapi/extjs/cluster/add_group", r)
        created = (r.json() or {}).get("data") if r.ok else None
        print(f"\ncreate_group 返回 data -> {created!r} (type={type(created).__name__})")

    # 4. 建组后再列一次 + 解析 target_dir
    r = s.get(f"{client.base_url}/hci/vt/api/v1/vmgroups", headers=h, verify=False, timeout=30)
    groups = (r.json() or {}).get("data") if r.ok else None
    print(f"\n建组后 vmgroups 条目数 = {len(groups) if isinstance(groups, list) else 'N/A'}")
    gid = client.find_group_by_name(group) or created if not found else found
    print(f"find_group_by_name 二次确认 -> {gid!r}")
    if gid:
        print(f"_resolve_group_dir({gid!r}) -> {client._resolve_group_dir(gid)!r}")
        for g in (groups or []):
            if group in str(g):
                print(f"命中条目: {json.dumps(g, ensure_ascii=False)}")

    # 5. 任意一台 VM 的 config.dir 形态（只读）
    try:
        vms = client._api_get("/hci/vt/api/v1/vms")
        items = vms if isinstance(vms, list) else (vms or {}).get("data") or (vms or {}).get("items") or []
        print(f"\nVM 列表条目数={len(items) if isinstance(items, list) else '?'}")
        for vm in (items or [])[:5]:
            vmid = vm.get("id") or vm.get("vmID") or vm.get("vmId")
            if not vmid:
                continue
            cfg = client._api_get(f"/vapi/json/cluster/vm/{vmid}/config")
            print(f"  vm={vmid} name={cfg.get('name')} dir={cfg.get('dir')!r} "
                  f"power={vm.get('powerState')}")
    except Exception as e:
        print(f"VM 列表探测失败(不影响主链路): {e}")

    # 6. 用真实组 id 发起移动前的 dry-check：target_dir 组装
    print("\n===== move 参数组装（未真正发送）=====")
    if gid:
        target_dir = client._resolve_group_dir(gid)
        print(f"POST /vapi/json/cluster/move_vms_to_group "
              f"data={{'vms': '<vm_id>', 'target_dir': {target_dir!r}}}")


if __name__ == "__main__":
    main()
