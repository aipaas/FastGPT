#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Standalone script to create VM on HCI platform from VMA package.

Usage:
    python create_vm.py \
        --hci_ip 10.103.66.180 \
        --hci_username admin \
        --hci_password "Admin@123." \
        --file_path http://example.com/package.vma \
        --ip 10.103.66.126

Requirements:
    pip install requests pycryptodome paramiko
"""

import argparse
import json
import os
import re
import subprocess
import sys
import time
import tempfile
from urllib.parse import urlparse

import ssl

import requests
import urllib3
from requests.adapters import HTTPAdapter
from Crypto.PublicKey import RSA
from Crypto.Cipher import PKCS1_v1_5
from binascii import a2b_hex, b2a_hex
from Crypto.Util.number import bytes_to_long

# Optional SSH support
try:
    import paramiko
    HAS_PARAMIKO = True
except ImportError:
    HAS_PARAMIKO = False

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)


class _LegacyTLSAdapter(HTTPAdapter):
    """兼容老版本 HCI HTTPS 服务的 TLS adapter。

    部分 HCI 设备只支持旧式密码套件，新版 OpenSSL 默认安全等级（SECLEVEL=1/2）
    下会直接报 `SSLV3_ALERT_HANDSHAKE_FAILURE`。显式构造 SECLEVEL=0 的
    SSLContext 可稳定握手（TLSv1.2）。
    """

    def init_poolmanager(self, *args, **kwargs):
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        try:
            ctx.set_ciphers("DEFAULT@SECLEVEL=0")
        except ssl.SSLError:
            pass  # 极老环境无 SECLEVEL 概念，保持默认
        kwargs["ssl_context"] = ctx
        return super().init_poolmanager(*args, **kwargs)


class HCIAmbiguousVMError(RuntimeError):
    """同一个 IP 匹配到多台虚拟机，且无法判断该操作哪一台。

    典型场景：VMA 模板克隆出的历史虚拟机都保留着同一个 IP，只有当前在用的
    那台是运行态；若都没有运行，只能靠分组/创建时间判断，仍有歧义时宁可不操作。
    """

    def __init__(self, ip_address, candidates):
        self.ip_address = ip_address
        self.candidates = candidates or []
        super().__init__(f"IP {ip_address} 匹配到多台虚拟机，无法唯一确定目标")


class HCIClient:
    """HCI REST API Client for VM operations."""

    def __init__(
        self,
        cluster_ip,
        username,
        password,
        port=443,
        ssh_port=22,
        ssh_username="root",
        ssh_password=None,
    ):
        raw_endpoint = str(cluster_ip or "").strip()
        parsed = urlparse(raw_endpoint if "://" in raw_endpoint else f"//{raw_endpoint}")
        self.cluster_ip = parsed.hostname or raw_endpoint.split(":", 1)[0]
        self.port = int(parsed.port or port)
        self.ssh_port = int(ssh_port or 22)
        self.ssh_username = ssh_username or "root"
        self.base_url = f"https://{self.cluster_ip}:{self.port}"
        self.username = username
        self.password = password

        self.session = requests.Session()
        self.session.verify = False
        self.session.mount("https://", _LegacyTLSAdapter())

        # Auth state
        self.csrf_token = ""
        self.cookie = ""
        self.api_version = ""

        # SSH (lazy init)
        self._ssh = None
        # HCI Web API credentials and HCI SSH credentials are independent.
        # Keep the legacy derived password only for callers that do not provide
        # an explicit SSH password.
        self._ssh_password = (
            ssh_password if ssh_password is not None else password + "sangfornetwork"
        )

        self._login()

    # ======================== Auth ========================

    def _get_rsa_modulus(self):
        """Extract RSA public key modulus from HCI login page."""
        resp = self.session.get(
            f"{self.base_url}/login", timeout=(10, 20), verify=False
        )
        resp.raise_for_status()
        match = re.search(
            r"""RSAModulus\s*:\s*['"]([0-9a-f]{512})['"]""", resp.text, re.I
        )
        if not match:
            raise RuntimeError("Failed to get RSA modulus from login page")
        return match.group(1)

    def _encrypt_password(self, password, modulus_hex):
        """Encrypt password using RSA with the given public key modulus."""
        e = 0x10001
        n = bytes_to_long(a2b_hex(modulus_hex))
        key = RSA.construct((n, e))
        cipher = PKCS1_v1_5.new(key)
        encrypted = cipher.encrypt(password.encode("utf-8"))
        return b2a_hex(encrypted).decode("utf-8")

    def _login(self):
        """Authenticate with HCI and store session credentials (with retry)."""
        last_exc = None
        for attempt in range(1, 4):
            try:
                return self._login_once()
            except (requests.exceptions.SSLError,
                    requests.exceptions.ConnectionError,
                    requests.exceptions.Timeout) as e:
                # HCI 的 HTTPS 服务偶发拒绝握手/连接（高负载时更明显），退避重试
                last_exc = e
                time.sleep(2 * attempt)
        raise last_exc

    def _login_once(self):
        """Authenticate with HCI and store session credentials."""
        # 1. Get RSA modulus from login page
        modulus = self._get_rsa_modulus()

        # 2. Get secret token
        resp = self.session.get(
            f"{self.base_url}/vapi/json/access/secret",
            timeout=(10, 20),
            verify=False,
        )
        resp.raise_for_status()
        secret = resp.json().get("data", {}).get("secret", "")
        if not secret:
            raise RuntimeError("HCI 登录失败：未获取到登录密钥")

        # 3. Encrypt password
        encrypted_pwd = self._encrypt_password(self.password, modulus)

        # 4. POST login
        resp = self.session.post(
            f"{self.base_url}/vapi/extjs/access/ticket",
            data={
                "username": self.username,
                "password": encrypted_pwd,
                "secret": secret,
                "hardware": "",
                "certinfo": "",
            },
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            timeout=(10, 20),
            verify=False,
        )
        try:
            resp_json = resp.json()
        except ValueError as exc:
            raise RuntimeError(
                f"HCI 登录失败：响应不是有效 JSON（HTTP {resp.status_code}）"
            ) from exc
        if resp_json is None or not isinstance(resp_json, dict):
            raise RuntimeError(f"Login failed: unexpected response: {resp.text[:300]}")
        if resp.status_code != 200 or resp_json.get("success") != 1:
            message = resp_json.get("message") or resp_json.get("errcode") or resp.text[:300]
            raise RuntimeError(f"HCI 登录失败（HTTP {resp.status_code}）：{message}")
        data = resp_json.get("data") or {}

        self.csrf_token = data.get("CSRFPreventionToken", "")
        self.cookie = resp.headers.get("Set-Cookie", "")
        if not self.csrf_token or not self.cookie:
            raise RuntimeError("HCI 登录失败：响应中缺少会话凭据")

        # 5. Get API version for X-HCI-REQUIRED header (admin only)
        try:
            ver = self._api_get(
                "/vapi/extjs/cluster/api_version", timeout=(10, 30), retry=1
            )
            if ver:
                self.api_version = ver.get("api_version", "").replace("_", ".")
        except Exception:
            pass

    @property
    def _auth_headers(self):
        """Build auth headers for API requests."""
        h = {
            "CSRFPreventionToken": self.csrf_token,
            "Cookie": self.cookie,
            "Accept-Language": "zh_CN",
        }
        if self.api_version:
            h["X-HCI-REQUIRED"] = self.api_version
        return h

    # ======================== Generic Request ========================

    def _api_request(self, method, url, json_params=None, data=None,
                     params=None, headers=None, timeout=(30, 7200), retry=3):
        """Send authenticated API request to HCI."""
        full_url = f"{self.base_url}{url}"
        req_headers = dict(self._auth_headers)
        if headers:
            req_headers.update(headers)

        while retry > 0:
            resp = self.session.request(
                method, full_url,
                json=json_params, data=data,
                headers=req_headers, params=params,
                verify=False, timeout=timeout,
            )

            if resp.status_code in (200, 201):
                try:
                    result = resp.json()
                except ValueError:
                    return resp.text

                code = result.get("code", -1)
                if code == 401:
                    self._login()
                    req_headers = dict(self._auth_headers)
                    if headers:
                        req_headers.update(headers)
                    retry -= 1
                    continue
                if code == 0:
                    return result.get("data")
                if result.get("success") == 1:
                    return result.get("data")
                raise RuntimeError(f"API error: {result.get('message', result)}")

            elif resp.status_code == 401:
                self._login()
                req_headers = dict(self._auth_headers)
                if headers:
                    req_headers.update(headers)
                retry -= 1
                continue
            else:
                try:
                    msg = resp.json().get("message", resp.text)
                except Exception:
                    msg = resp.text
                raise RuntimeError(f"HTTP {resp.status_code}: {msg}")

        raise RuntimeError(f"Request failed after retries: {method} {url}")

    def _api_get(self, url, **kwargs):
        return self._api_request("GET", url, **kwargs)

    def _api_post(self, url, **kwargs):
        return self._api_request("POST", url, **kwargs)

    def _api_put(self, url, **kwargs):
        return self._api_request("PUT", url, **kwargs)

    def _api_delete(self, url, **kwargs):
        return self._api_request("DELETE", url, **kwargs)

    def _api_post_form(self, url, data=None, **kwargs):
        """POST with form-encoded data (for HCI VAPI endpoints)."""
        kwargs.pop("json_params", None)
        return self._api_request("POST", url, data=data, **kwargs)

    # ======================== Environment Discovery ========================

    def get_online_host_ids(self):
        """Get list of online host node IDs."""
        hosts = self._api_get("/vapi/json/cluster/hosts")
        result = []
        for h in hosts:
            if h.get("status") == 1:
                result.append(h["nodeid"])
                print(f"    host: {h['nodeid']}")
        return result

    def get_network_ids(self):
        """Get available EVS network interface IDs."""
        resp = self._api_get(
            "/vapi/extjs/network/v1.0/assembly-line/vm-iface?node_id=cluster"
        )
        vm_ifaces = resp.get("vm_links", [])
        ids = []
        for iface in vm_ifaces:
            if (iface.get("type") == "evs"
                    and iface.get("conn_status") == 1
                    and len(iface.get("connect", [])) > 0):
                conn = iface["connect"][0]
                nid = f"{conn['evs_id']}:{conn['id']}"
                ids.append(nid)
                print(f"    network: {nid}")
        return ids

    def try_get_storage_id(self):
        """Attempt to auto-discover storage ID via REST API."""
        for ep in [
            "/vapi/extjs/cluster/storage",
            "/vapi/json/cluster/storage",
            "/hci/vt/api/v1/datastores",
        ]:
            try:
                result = self._api_get(ep)
                if isinstance(result, list) and len(result) > 0:
                    sid = result[0].get("id", "")
                    if sid:
                        return sid
                elif isinstance(result, dict):
                    items = result if "id" in result else result.get("data", [])
                    if isinstance(items, list) and len(items) > 0:
                        sid = items[0].get("id", "")
                        if sid:
                            return sid
            except Exception:
                continue
        return None

    # ======================== SSH Direct Import ========================

    @property
    def ssh(self):
        """Lazy-init SSH connection to HCI backend."""
        if not HAS_PARAMIKO:
            raise RuntimeError("paramiko is required for SSH. Run: pip install paramiko")
        if self._ssh is None:
            client = paramiko.SSHClient()
            client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
            client.connect(
                self.cluster_ip,
                port=self.ssh_port,
                username=self.ssh_username,
                password=self._ssh_password,
                timeout=15,
            )
            self._ssh = client
        return self._ssh

    def _ssh_exec(self, cmd, timeout=600):
        """Execute command via SSH and return stdout."""
        _, stdout, stderr = self.ssh.exec_command(cmd, timeout=timeout)
        exit_code = stdout.channel.recv_exit_status()
        out = stdout.read().decode("utf-8", errors="replace").strip()
        err = stderr.read().decode("utf-8", errors="replace").strip()
        if exit_code != 0:
            raise RuntimeError(f"SSH cmd failed (rc={exit_code}): {err or out}")
        return out

    def ssh_download_and_upload(self, vma_url, storage_id, host_id, storage_policy=None):
        """Download VMA via SSH on HCI backend, then upload locally. Returns file_id."""
        filename = re.sub(
            r'[%\\/:\?\"<>\|`;&\$\(\) ]', '_',
            os.path.basename(vma_url.split("?")[0]) or f"image_{int(time.time())}.vma"
        )
        remote_path = f"/tmp/{filename}"

        # 1. Download VMA directly on HCI backend
        print(f"  SSH: downloading VMA on HCI backend ...")
        print(f"    URL  -> {vma_url}")
        print(f"    Path -> {remote_path}")
        self._ssh_exec(f'wget -q --show-progress -O "{remote_path}" "{vma_url}"', timeout=3600)

        # 2. Verify file
        size_out = self._ssh_exec(f'stat -c "%s" "{remote_path}" 2>/dev/null || echo 0')
        file_size = int(size_out.strip('"'))
        print(f"  SSH: download complete ({file_size / (1024*1024):.1f} MB)")

        if file_size == 0:
            raise RuntimeError("Downloaded VMA file is empty")

        # 3. Upload via local curl on HCI (skip network round-trip)
        print(f"  SSH: uploading to HCI storage via localhost ...")
        init_resp = self._api_get("/hci/vt/api/v1/file/uploadinit")
        task_id = init_resp.get("id")

        upload_params = (
            f"taskID={task_id}"
            f"&storageID={storage_id}"
            f"&fileName={filename}"
            f"&filePath=/{storage_id}/vm_import/Unpack_{host_id}/{int(time.time()*1000)}/Skyops"
            f"&fileSize={file_size}"
            f"&uploadType=VMIMPORT"
        )
        if storage_policy:
            upload_params += f"&storagePolicy={storage_policy}"

        curl_cmd = (
            f'curl -sS -k -X POST'
            f'  -H "CSRFPreventionToken: {self.csrf_token}"'
            f'  -H "Cookie: {self.cookie}"'
            f'  -H "Accept-Language: zh_CN"'
            f'  -F "=@{remote_path}"'
            f'  "https://127.0.0.1:{self.port}/hci/vt/api/v1/file/upload?{upload_params}"'
        )
        result_str = self._ssh_exec(curl_cmd, timeout=7200)
        result = json.loads(result_str)

        # 4. Cleanup remote temp file
        try:
            self._ssh_exec(f'rm -f "{remote_path}"')
            print("  SSH: cleaned up remote temp file.")
        except Exception:
            pass

        if result.get("code") == 0:
            file_id = result.get("data", {}).get("id")
            print(f"  Upload complete. File ID: {file_id}")
            return file_id
        raise RuntimeError(f"SSH upload failed: {result}")

    # ======================== VM Operations ========================

    def upload_image(self, image_path, storage_id, host_id, storage_policy=None):
        """Upload VMA image file to HCI storage."""
        filename = re.sub(
            r'[%\\/:\?\"<>\|`;&\$\(\) ]', '_',
            os.path.basename(image_path)
        )
        file_size = os.path.getsize(image_path)
        print(f"  Uploading {filename} ({file_size / (1024 * 1024):.1f} MB) ...")

        # Get upload task ID
        init_resp = self._api_get("/hci/vt/api/v1/file/uploadinit")
        task_id = init_resp.get("id")

        params = {
            "taskID": task_id,
            "storageID": storage_id,
            "fileName": filename,
            "filePath": f"/{storage_id}/vm_import/Unpack_{host_id}"
                        f"/{int(time.time() * 1000)}/Skyops",
            "fileSize": str(file_size),
            "uploadType": "VMIMPORT",
        }
        if storage_policy:
            params["storagePolicy"] = storage_policy

        # 大文件上传改用 curl 子进程分块流式发送：
        # requests/urllib3 的 multipart 会把整个文件缓冲进内存（7.6G VMA 曾把
        # uvicorn 撑到 12GB 被 OOM killer 杀掉，表现为前端 network error）。
        # curl -F 同样按块流式读取文件，内存占用恒定在几 MB；
        # 注意必须用 -F（multipart/form-data），HCI 上传接口不认 -T 的原始字节流
        # （报「解析上传的文件流错误」）。
        query = "&".join(f"{k}={v}" for k, v in params.items())
        curl_cmd = [
            "curl", "-sS", "-k", "-X", "POST",
            "-H", f"CSRFPreventionToken: {self.csrf_token}",
            "-H", f"Cookie: {self.cookie}",
            "-H", "Accept-Language: zh_CN",
            "-F", f"=@{image_path}",
            f"{self.base_url}/hci/vt/api/v1/file/upload?{query}",
        ]
        if self.api_version:
            curl_cmd[2:2] = ["-H", f"X-HCI-REQUIRED: {self.api_version}"]

        try:
            proc = subprocess.run(
                curl_cmd, capture_output=True, timeout=7200
            )
        except FileNotFoundError:
            raise RuntimeError("curl 未安装，无法执行大文件上传")

        stdout = (proc.stdout or b"").decode("utf-8", "ignore").strip()
        if proc.returncode != 0:
            stderr = (proc.stderr or b"").decode("utf-8", "ignore").strip()
            raise RuntimeError(
                f"Upload curl failed (exit {proc.returncode}): {stderr[:500]}"
            )

        try:
            result = json.loads(stdout)
        except ValueError:
            raise RuntimeError(f"Upload API 响应异常: {stdout[:500]}")

        if result.get("code") == 0:
            file_id = result.get("data", {}).get("id")
            print(f"  Upload complete. File ID: {file_id}")
            return file_id
        raise RuntimeError(f"Upload API error: {result}")

    def import_vm(self, host_id, storage_id, file_id, sync=True):
        """Import VM from uploaded VMA image."""
        print(f"  Importing VM (file: {file_id}) ...")
        res = self._api_post(
            "/hci/vt/api/v1/vms/actions/import",
            json_params={
                "hostID": host_id,
                "datastoreID": storage_id,
                "fileID": file_id,
            },
        )
        task_id = res.get("taskID")
        vm_id = None
        if task_id:
            if sync:
                print(f"  Waiting for import task {task_id} ...")
                self.wait_task(task_id, timeout=7200, poll_interval=20)
            vm_id = self._vm_id_from_upid(task_id)
        print(f"  VM imported. VM ID: {vm_id}")
        return vm_id, task_id

    @staticmethod
    def _vm_id_from_upid(upid):
        """Extract VM ID from UPID string."""
        m = re.search(
            r"^UPID:(.+):(.+):(.+):(.+):(.+):(\w*):(.+):$"
            r"|^(host-[0-9a-z]{12}):(.+):(.+):(.+)$",
            upid,
        )
        if m:
            return m.group(6)
        raise RuntimeError(f"Cannot extract VM ID from UPID: {upid}")

    def wait_task(self, task_id, timeout=600, poll_interval=20):
        """Poll task progress until 100% or timeout.

        注意：`process=-1` 表示任务失败/异常（如移动分组时"批量修改分组失败"、
        "获取文件锁失败"），**不是**完成。真正的完成标志是 progress=100 或
        endtime 有值。看到 -1 时抛出异常，避免调用方误以为成功。
        """
        start = time.time()
        time.sleep(10)
        while True:
            elapsed = time.time() - start
            if elapsed > timeout:
                raise RuntimeError(f"Task {task_id} timed out ({timeout}s)")
            try:
                data = self._api_get(
                    f"/vapi/json/log/process?upid={task_id}&noerr=1"
                )
                # process 可能是字符串（实测失败任务返回 {"process":"-1"}），
                # 不转 int 的话 == -1 / == 100 都判不中：失败任务会空转到超时
                # 而不是立刻报错（2026-10-30 实测：VMA 文件被删后的导入任务
                # 卡在 "process":"-1" 空转 1800s）。
                try:
                    progress = int(data.get("process", 0))
                except (TypeError, ValueError):
                    progress = 0
                status = data.get("status", "")
                endtime = data.get("endtime", "")
                message = (data.get("message") or "").strip()

                if endtime or progress == 100 or status == "completed":
                    print(f"    Task {task_id}: done (progress={progress}, status={status})")
                    time.sleep(3)
                    return
                if progress == -1 or status == "failed" or status == "error":
                    # process=-1 是失败标志，不是完成
                    raise RuntimeError(
                        f"Task {task_id} failed (progress={progress}): {message or 'unknown error'}"
                    )
                print(f"    Task {task_id}: {progress}%")
            except RuntimeError:
                raise
            except Exception as e:
                print(f"    Task check error: {e}")
            time.sleep(poll_interval)

    def set_vm_cpu_memory(self, vm_id, cpu, memory_gb):
        """Set VM CPU and memory configuration via Perl API."""
        print(f"  Setting CPU={cpu}, Memory={memory_gb}GB ...")
        import requests as _req
        config = self._api_get(f"/vapi/json/cluster/vm/{vm_id}/config")
        url = f"{self.base_url}/vapi/json/cluster/vm/{vm_id}/edit"
        headers = {"CSRFPreventionToken": self.csrf_token, "Cookie": self.cookie}
        data = {
            "vmid": vm_id,
            "name": config["name"],
            "memory": memory_gb * 1024,
            "cores": 1,
            "sockets": cpu,
            "cpu": config.get("cpu", "core2duo"),
            "host": config.get("host", "cluster"),
            "cfgstorage": config.get("cfgstorage"),
        }
        if config.get("ostype"):
            data["ostype"] = config["ostype"]
        # Preserve existing disk and NIC config
        for k, v in config.items():
            if k.startswith(("ide", "scsi", "virtio", "sata", "net")) and v and str(v) not in ("None", "none"):
                data[k] = v
        # 统一维护 bootdisk/boot/high_performance_disks/dir 等保留字段，防止 HCI 清空
        self._apply_preserved_fields(data, config)
        resp = self.session.put(url, headers=headers, data=data, verify=False, timeout=120)
        if not resp.ok:
            print(f"  Warning: CPU/memory set failed: HTTP {resp.status_code}")
            return
        result = resp.json()
        task_id = result.get("data") if result.get("success") else None
        if task_id:
            self.wait_task(task_id, timeout=300)
        print("  CPU/Memory configured.")

    def configure_vm(self, vm_id, network_id, cpu, memory_gb, ostype="l2664", nic_index=0,
                     vm_name=None, disks=None, group_id=None, storage_id=None):
        """一发 /edit 完成 VM 编辑：ostype/NIC/CPU/内存/改名，可选加盘与移入分组。

        HCI 的 /edit 是整配置替换（缺失字段被清空，见 _apply_preserved_fields），
        因此配置、加盘、分组目录必须在同一次 /edit 里提交。2026-10-30 实测：
        /edit 带 dir 既可保留分组，也可改 dir 直接移入分组（等效 move_vms_to_group，
        且没有异步移动任务的等待/竞态问题）。
        """
        parts = network_id.split(":")
        if len(parts) < 2:
            raise RuntimeError(f"Invalid network_id format: {network_id}")
        evs_node_id = parts[0]
        vlan_group_id = parts[1]

        config = self._api_get(f"/vapi/json/cluster/vm/{vm_id}/config")
        url = f"{self.base_url}/vapi/json/cluster/vm/{vm_id}/edit"
        headers = {"CSRFPreventionToken": self.csrf_token, "Cookie": self.cookie}

        # Use provided name or keep original
        name = vm_name if vm_name else config["name"]
        data = {
            "vmid": vm_id,
            "name": name,
            "memory": memory_gb * 1024,
            "cores": 1,
            "sockets": cpu,
            "cpu": config.get("cpu", "core2duo"),
            "host": config.get("host", "cluster"),
            "cfgstorage": config.get("cfgstorage"),
            "ostype": ostype,
        }
        # Preserve existing disks; replace target NIC
        for k, v in config.items():
            if k.startswith(("ide", "scsi", "virtio", "sata", "net")) and v and str(v) not in ("None", "none"):
                if k != f"net{nic_index}":
                    data[k] = v
        # connect=on：NIC 一并连上，开机后 set_vm_ip 就不必再补发 /edit 修 connect
        # （HCI 归一化时默认给 connect=off，见 set_vm_ip 的兜底逻辑）。2026-10-30 实测
        # 关机态携带 connect=on 的 /edit 可正常落盘。
        data[f"net{nic_index}"] = (
            f"virtio,peer_device_type=evs,peer_device_id={evs_node_id},"
            f"peer_vlan_group_id={vlan_group_id},connect=on"
        )

        # 可选：本次一并挂载的数据盘（与配置同一次 /edit 提交）
        new_slots = []
        if disks:
            storage = storage_id or config.get("cfgstorage")
            if not storage:
                raise RuntimeError("Cannot determine storage_id for disk creation")
            new_slots = self._find_free_disk_slots(config, len(disks))
            for slot, size_gb in zip(new_slots, disks):
                print(f"    Queuing {slot}: {size_gb}GB")
                data[slot] = f"{storage}:{size_gb}"

        # 统一维护 bootdisk/boot/high_performance_disks/dir 等保留字段，防止 HCI 清空
        self._apply_preserved_fields(data, config, extra_disk_slots=new_slots)

        # 可选：移入分组（/edit 直接改 dir，覆盖上面保留的原分组值）
        if group_id:
            data["dir"] = self._resolve_group_dir(group_id)

        resp = self.session.put(url, headers=headers, data=data, verify=False, timeout=180)
        if not resp.ok:
            raise RuntimeError(f"VM configure failed: HTTP {resp.status_code}: {resp.text[:200]}")
        result = resp.json()
        task_id = result.get("data") if result.get("success") else None
        if task_id:
            self.wait_task(task_id, timeout=300)
        print(f"  OS type={ostype}, NIC {nic_index}, CPU={cpu}, Memory={memory_gb}GB, Name={name} configured.")
        if disks:
            print(f"  Disks added: {disks} GB -> {new_slots}")
        if group_id:
            time.sleep(3)
            actual = self.get_vm_group(vm_id)
            if str(actual) == str(self._resolve_group_dir(group_id).rstrip("/").split("/")[-1]):
                print(f"  VM {vm_id} moved into group {group_id} (verified).")
            else:
                print(f"  WARNING: group not applied, config.dir leaf={actual!r} (expect {group_id!r})")


    def set_vm_ostype(self, vm_id, ostype="l2664"):
        """Set VM OS type via Perl API."""
        print(f"  Setting OS type to {ostype} ...")
        import requests as _req
        config = self._api_get(f"/vapi/json/cluster/vm/{vm_id}/config")
        url = f"{self.base_url}/vapi/json/cluster/vm/{vm_id}/edit"
        headers = {"CSRFPreventionToken": self.csrf_token, "Cookie": self.cookie}
        data = {
            "vmid": vm_id,
            "name": config["name"],
            "memory": config["memory"],
            "cores": config.get("cores", 1),
            "sockets": config.get("sockets", 1),
            "cpu": config.get("cpu", "core2duo"),
            "host": config.get("host", "cluster"),
            "cfgstorage": config.get("cfgstorage"),
            "ostype": ostype,
        }
        # Preserve existing disk and NIC config
        for k, v in config.items():
            if k.startswith(("ide", "scsi", "virtio", "sata", "net")) and v and str(v) not in ("None", "none"):
                data[k] = v
        # 统一维护 bootdisk/boot/high_performance_disks/dir 等保留字段，防止 HCI 清空
        self._apply_preserved_fields(data, config)
        resp = self.session.put(url, headers=headers, data=data, verify=False, timeout=120)
        if not resp.ok:
            print(f"  Warning: OS type set failed: HTTP {resp.status_code}")
            return
        result = resp.json()
        task_id = result.get("data") if result.get("success") else None
        if task_id:
            self.wait_task(task_id, timeout=300)
        print("  OS type configured.")

    def start_vm(self, vm_id):
        """Start VM (skip if already running)."""
        try:
            info = self._api_get(f"/hci/vt/api/v1/vms/{vm_id}")
            if info.get("powerState") == "POWERED_ON":
                print(f"  VM {vm_id} is already running.")
                return
        except Exception:
            pass

        print(f"  Starting VM {vm_id} ...")
        self._api_post(
            f"/hci/vt/api/v1/vms/{vm_id}/actions/start",
            json_params={"id": vm_id},
        )
        # Start VM task uses different progress tracking, poll powerState instead
        print("  Waiting for VM to power on ...")
        start_time = time.time()
        while time.time() - start_time < 600:
            time.sleep(15)
            try:
                info = self._api_get(f"/hci/vt/api/v1/vms/{vm_id}")
                state = info.get("powerState", "")
                if state == "POWERED_ON":
                    print(f"  VM {vm_id} started successfully.")
                    return
            except Exception:
                pass
        print(f"  Warning: VM {vm_id} start timed out, check manually.")

    def start_vm_async(self, vm_id):
        """Trigger VM start without waiting (caller handles timing via retries)."""
        try:
            info = self._api_get(f"/hci/vt/api/v1/vms/{vm_id}")
            if info.get("powerState") == "POWERED_ON":
                print(f"  VM {vm_id} is already running.")
                return
        except Exception:
            pass
        print(f"  Starting VM {vm_id} ...")
        self._api_post(
            f"/hci/vt/api/v1/vms/{vm_id}/actions/start",
            json_params={"id": vm_id},
        )

    def stop_vm(self, vm_id):
        """Hard stop a VM."""
        self._api_post(
            f"/hci/vt/api/v1/vms/{vm_id}/actions/stop",
            json_params={"id": vm_id, "kill": "HARD"},
        )

    def delete_vm(self, vm_id):
        """Delete a VM."""
        self._api_delete(f"/hci/vt/api/v1/vms/{vm_id}")

    # ---- vapi 电源/删除接口（与 HCI Web 控制台同一套接口，适配新版 HCI）----
    #
    # 老接口 /hci/vt/api/v1/vms/{id}/actions/* 在部分 HCI 版本上不可用或语义不同
    # （stop 固定 kill HARD），控制台实际调用的是下面这组 vapi 接口：
    #   POST /vapi/extjs/cluster/vm/{id}/status/start   开机
    #   POST /vapi/extjs/cluster/vm/{id}/status/stop    关机（ACPI，优雅关机）
    #   POST /vapi/json/cluster/vm/{id}/delete          删除（diskremain=1，与控制台默认行为一致）
    # 列表页的电源/释放操作统一走这组接口，部署流程仍保留老接口。

    def get_vm_power_state(self, vm_id):
        """返回 POWERED_ON / POWERED_OFF 等电源状态；查不到时返回空串。"""
        try:
            info = self._api_get(
                f"/hci/vt/api/v1/vms/{vm_id}", timeout=(10, 30), retry=1
            )
            if isinstance(info, dict) and info.get("powerState"):
                return str(info["powerState"])
        except Exception:
            pass
        # 兜底：从 vapi 集群列表里按 vmid 找 running/status
        try:
            for vm in self._api_get("/vapi/json/cluster/vms", timeout=(10, 30)) or []:
                if str(vm.get("vmid")) == str(vm_id):
                    running = vm.get("running") == 1 or vm.get("status") == "running"
                    return "POWERED_ON" if running else "POWERED_OFF"
        except Exception:
            pass
        return ""

    def vm_exists(self, vm_id):
        """虚拟机是否仍在集群列表中。

        列表接口失败时保守返回 True（宁可不删，也不把查询失败当成已删除）。
        """
        try:
            vms = self._api_get(
                "/vapi/json/cluster/vms", timeout=(10, 30), retry=1
            ) or []
        except Exception:
            return True
        return any(str(vm.get("vmid")) == str(vm_id) for vm in vms)

    def start_vm_vapi(self, vm_id):
        """开机（控制台同款接口，不等待开机完成）。"""
        self._api_post(
            f"/vapi/extjs/cluster/vm/{vm_id}/status/start", timeout=(10, 60)
        )

    def stop_vm_vapi(self, vm_id):
        """关机（控制台同款接口，ACPI 优雅关机，不等待关机完成）。"""
        self._api_post(
            f"/vapi/extjs/cluster/vm/{vm_id}/status/stop", timeout=(10, 60)
        )

    def delete_vm_vapi(self, vm_id):
        """删除虚拟机（控制台同款接口，diskremain=1 与页面默认一致）。"""
        self._api_post_form(
            f"/vapi/json/cluster/vm/{vm_id}/delete",
            data={"diskremain": 1},
            timeout=(10, 120),
        )

    @staticmethod
    def _ip_from_vm_config(config):
        """从虚拟机 config 的 ip_netN 字段解析 IPv4 地址。

        字段形如 "net0=FE:FC...,ip=10.109.127.250,mask=255.255.224.0,..."，
        可能有多块网卡；只取 ip= 段。
        """
        for key, value in (config or {}).items():
            if not str(key).startswith("ip_net") or not isinstance(value, str):
                continue
            for part in value.split(","):
                part = part.strip()
                if part.startswith("ip="):
                    ip = part.split("=", 1)[1].strip()
                    if ip:
                        return ip
        return ""

    def find_vms_by_ip(self, ip_address, group_name=None, max_workers=16):
        """返回所有把网卡 IP 配置成 ip_address 的虚拟机概要。

        vapi 的集群列表不带 IP（关机 VM 的 nets 为空），IP 落在单机 config 的
        ip_netN 上，只能逐台取 config。扫描顺序按「先开后关」：
        1. 只看开机态（历史克隆机都是关机态，占着同一个在用 IP 的只可能是开机那台）；
        2. 没命中再按维护人分组扫（部署时会写入用户分组）；
        3. 还没有就全量扫。返回
        ``[{vmid, name, status, running, groupname, create_time}]``。
        """
        target = str(ip_address or "").strip()
        if not target:
            return []
        vms = self._api_get("/vapi/json/cluster/vms", timeout=(10, 60)) or []
        if not vms:
            return []

        # 1) 开机且 IP 一致：这是「当前在用的那台」最硬的证据
        running_vms = [
            vm for vm in vms
            if vm.get("running") == 1 or vm.get("status") == "running"
        ]
        candidates = self._scan_configs_for_ip(running_vms, target, max_workers)
        if candidates:
            return candidates

        # 2) 关机态（历史克隆）里按维护人分组缩小，再 3) 全量
        narrowed = []
        if group_name:
            narrowed = [
                vm for vm in vms
                if str(vm.get("groupname") or "") == str(group_name)
            ]
        candidates = self._scan_configs_for_ip(narrowed, target, max_workers)
        if not candidates and narrowed and len(narrowed) != len(vms):
            candidates = self._scan_configs_for_ip(vms, target, max_workers)
        return candidates

    def _scan_configs_for_ip(self, vms, target, max_workers=16):
        """并发读取每台虚拟机的 config，返回命中 target IP 的概要列表。"""
        headers = dict(self._auth_headers)
        # 每个工作线程复用一个 Session，并同样挂 _LegacyTLSAdapter：
        # 部分 HCI 只支持旧密码套件，裸 requests.get 会 SSLV3_ALERT_HANDSHAKE_FAILURE。
        # Session 不跨线程共享（requests.Session 不保证线程安全）。
        import threading

        _local = threading.local()

        def _thread_session():
            sess = getattr(_local, "session", None)
            if sess is None:
                sess = requests.Session()
                sess.verify = False
                sess.mount("https://", _LegacyTLSAdapter())
                _local.session = sess
            return sess

        def _probe(vm):
            vm_id = vm.get("vmid")
            try:
                resp = _thread_session().get(
                    f"{self.base_url}/vapi/json/cluster/vm/{vm_id}/config",
                    headers=headers,
                    verify=False,
                    timeout=(10, 20),
                )
                if resp.status_code != 200:
                    return None
                payload = resp.json()
                data = payload.get("data") if isinstance(payload, dict) else None
                if not isinstance(data, dict):
                    return None
                if self._ip_from_vm_config(data) != target:
                    return None
                return {
                    "vmid": vm_id,
                    "name": vm.get("name") or "",
                    "status": vm.get("status") or "",
                    "running": bool(
                        vm.get("running") == 1 or vm.get("status") == "running"
                    ),
                    "groupname": vm.get("groupname") or "",
                    "create_time": int(vm.get("create_time") or 0),
                }
            except Exception:
                return None

        from concurrent.futures import ThreadPoolExecutor

        with ThreadPoolExecutor(max_workers=max_workers) as pool:
            return [item for item in pool.map(_probe, vms) if item]

    def find_vm_by_ip(self, ip_address, group_name=None, max_workers=16):
        """按 IP 反查唯一 vmid；无法唯一确定时抛 HCIAmbiguousVMError。

        判定顺序：
        1. 开机态里 IP 一致的虚拟机（find_vms_by_ip 已优先只扫开机态）；
        2. 只有一台命中；
        3. 优先维护人分组，再取分组内创建时间最新的一台
           （部署登记环境时是「按 IP 覆盖」，最新那台对应当前环境）；
        4. 仍有歧义则报错，绝不猜着删。
        """
        candidates = self.find_vms_by_ip(ip_address, group_name, max_workers)
        if not candidates:
            return None

        running = [c for c in candidates if c["running"]]
        if len(running) == 1:
            return running[0]["vmid"]
        if len(running) > 1:
            raise HCIAmbiguousVMError(ip_address, running)
        if len(candidates) == 1:
            return candidates[0]["vmid"]

        in_group = [
            c for c in candidates
            if group_name and c["groupname"] == str(group_name)
        ]
        if in_group:
            ordered = sorted(in_group, key=lambda c: c["create_time"], reverse=True)
            if len(ordered) > 1 and ordered[0]["create_time"] == ordered[1]["create_time"]:
                raise HCIAmbiguousVMError(ip_address, ordered)
            return ordered[0]["vmid"]

        raise HCIAmbiguousVMError(ip_address, candidates)

    # ======================== Disk Configuration ========================

    def add_vm_disks(self, vm_id, disk_sizes_gb, storage_id=None):
        """
        Add additional disks to a VM.

        NOTE: The VM must be STOPPED before adding disks.
        Disk hot-plug is not supported on all HCI versions.

        Args:
            vm_id: VM ID
            disk_sizes_gb: List of disk sizes in GB, e.g., [50, 100, 300]
            storage_id: Storage ID (uses VM's default storage if not provided)

        Returns:
            List of disk slots that were configured
        """
        if not disk_sizes_gb:
            return []

        print(f"  Adding {len(disk_sizes_gb)} disk(s): {disk_sizes_gb} GB each...")

        # Get current VM config
        config = self._api_get(f"/vapi/json/cluster/vm/{vm_id}/config")
        if not storage_id:
            storage_id = config.get("cfgstorage")

        if not storage_id:
            raise RuntimeError("Cannot determine storage_id for disk creation")

        # Find available data-disk slots.
        # VMA 导入的系统盘固定在 ide0（boot），ide2 为 cdrom。
        # 数据盘继续挂到 ide 通道（本 HCI 集群仅支持 IDE 总线），
        # 但必须保证 bootdisk 指向系统盘——见下方 _apply_preserved_fields。
        new_slots = self._find_free_disk_slots(config, len(disk_sizes_gb))

        url = f"{self.base_url}/vapi/json/cluster/vm/{vm_id}/edit"
        headers = {
            "CSRFPreventionToken": self.csrf_token,
            "Cookie": self.cookie,
        }
        data = {
            "vmid": vm_id,
            "name": config["name"],
            "memory": config["memory"],
            "cores": config.get("cores", 1),
            "sockets": config.get("sockets", 1),
            "cpu": config.get("cpu", "core2duo"),
            "host": config.get("host", "cluster"),
            "cfgstorage": storage_id,
        }
        if config.get("ostype"):
            data["ostype"] = config["ostype"]
        # Preserve ALL existing disk and NIC config to avoid overwriting them
        for k, v in config.items():
            if k.startswith(("ide", "scsi", "virtio", "sata", "net")) and v and str(v) not in ("None", "none"):
                data[k] = v

        # Queue all new disks in a single PUT call
        for slot, size_gb in zip(new_slots, disk_sizes_gb):
            print(f"    Queuing {slot}: {size_gb}GB")
            data[slot] = f"{storage_id}:{size_gb}"

        # 统一维护 bootdisk/boot/high_performance_disks/dir 等保留字段：
        # 显式锁定启动盘为系统盘——HCI 的 /edit 若缺失 boot/bootdisk 会清空引导配置，
        # 导致新增的 IDE 数据盘（ide1 等）被 HCI 标记为 high_performance_disks 并从
        # 第一个数据盘引导，使初始化脚本找不到系统盘而失败。
        self._apply_preserved_fields(data, config, extra_disk_slots=new_slots)

        resp = self.session.put(url, headers=headers, data=data, verify=False, timeout=180)
        if not resp.ok:
            raise RuntimeError(f"Failed to add disks: HTTP {resp.status_code}: {resp.text[:200]}")

        result = resp.json()
        task_id = result.get("data") if result.get("success") else None
        if task_id:
            print(f"    Task {task_id}")
            self.wait_task(task_id, timeout=300)

        # Verify all disks were added
        time.sleep(3)
        new_config = self._api_get(f"/vapi/json/cluster/vm/{vm_id}/config")
        configured_slots = []
        for slot in new_slots:
            if new_config.get(slot):
                print(f"    {slot} added successfully")
                configured_slots.append(slot)
            else:
                print(f"    WARNING: {slot} not found in config after add")

        return configured_slots

    @staticmethod
    def _find_free_disk_slots(config, count):
        """找 count 个空闲数据盘槽位。

        VMA 导入的系统盘固定在 ide0（boot），ide2 为 cdrom，
        数据盘从 ide1/ide3~ide7 依次取（本 HCI 集群仅支持 IDE 总线）。
        """
        used_slots = {k for k in config if k.startswith(("ide", "scsi", "virtio", "sata"))}
        available = [p for p in ["ide1", "ide3", "ide4", "ide5", "ide6", "ide7"]
                     if p not in used_slots]
        if len(available) < count:
            raise RuntimeError(
                f"Not enough disk slots. Need {count}, have {len(available)}"
            )
        return available[:count]

    @staticmethod
    def _detect_bootdisk(config):
        """从 VM config 探测系统盘（启动盘）槽位。

        优先级:
        1. ide0 —— VMA 导入时系统盘恒挂 ide0（40 台 platform-pack 实机验证）。
           当 config 里 bootdisk 被污染成数据盘（如 ide1）时，这里强制纠正回 ide0。
        2. config 中已有的 bootdisk（兼容非标准布局，如手动建的 VM）。
        3. 第一个非 cdrom 的 ide/scsi/virtio/sata 磁盘槽位。

        Returns:
            str or None: 启动盘槽位，如 'ide0'；无法确定时返回 None。
        """
        # 优先：ide0 是真实磁盘（VMA 导入的系统盘）时锁定它。
        # 实测 platform-pack VM 中 ide0 恒为 vm-disk-1 系统盘，
        # 而 bootdisk 可能被 HCI 误写为 ide1(数据盘) 或清空。
        ide0 = str(config.get("ide0") or "")
        if ide0 and ide0.lower() != "none" and "media=cdrom" not in ide0:
            return "ide0"
        # 其次：已有 bootdisk（仅当 ide0 非系统盘时，避免盲信污染值）
        existing = config.get("bootdisk")
        if existing and str(existing).lower() not in ("none", ""):
            return existing
        # 兜底：按总线优先级找第一个真实磁盘（media != cdrom）
        for prefix in ("ide", "scsi", "virtio", "sata"):
            for idx in range(8):
                slot = f"{prefix}{idx}"
                val = str(config.get(slot) or "")
                if val and val.lower() != "none" and "media=cdrom" not in val:
                    return slot
        return None

    def _apply_preserved_fields(self, data, config, extra_disk_slots=None):
        """统一维护 /edit 必须显式携带的字段，防止 HCI 整配置替换时被清空。

        实测 HCI 行为（/edit 提交的 data 缺失字段即被清空）：
        - 缺失 bootdisk/boot → 引导配置被清空。
        - 缺失 high_performance_disks → 该字段整体清空(置 None)，
          系统盘 ide0 丢失"高性能盘"标记，引导时被跳过而落到第一个数据盘(ide1=50G)。
        - 缺失 dir（分组目录）→ 分组被清空。2026-10-30 实测：移入分组成功后
          configure_vm 发一发 /edit，config.dir 立刻变 None；/edit 载荷带上 dir
          则分组保留。加盘、set_vm_ip 的 NIC connect 修复同理。

        因此每次 /edit 都必须显式携带这些字段。本方法统一计算并写入 data。

        Args:
            data: 即将提交给 /edit 的参数字典（就地修改）。
            config: VM 当前 config（用于探测系统盘与现有磁盘槽位）。
            extra_disk_slots: 本次调用新增的磁盘槽位列表（如 add_vm_disks 新加的盘）。
        """
        bootdisk = self._detect_bootdisk(config)
        if bootdisk:
            data["bootdisk"] = bootdisk
            data["boot"] = "c" if bootdisk.startswith(("scsi", "virtio")) else "cd"
        # 收集全部真实磁盘槽位（系统盘 + 现有数据盘 + 本次新增），排除 cdrom
        slots = []
        if bootdisk:
            slots.append(bootdisk)
        for k, v in config.items():
            if k.startswith(("ide", "scsi", "virtio", "sata")) and v \
                    and str(v).lower() not in ("none", "") and "media=cdrom" not in str(v):
                if k not in slots:
                    slots.append(k)
        if extra_disk_slots:
            for s in extra_disk_slots:
                if s not in slots:
                    slots.append(s)

        def _sort_key(slot):
            prefix = slot.rstrip("0123456789")
            idx = int(slot[len(prefix):]) if slot[len(prefix):].isdigit() else 99
            return (prefix, idx)

        data["high_performance_disks"] = ",".join(sorted(slots, key=_sort_key))

        # dir（分组目录）：有值才带上；空/None 表示本就不在分组，无需处理
        dir_val = config.get("dir")
        if dir_val and str(dir_val).lower() != "none":
            data["dir"] = dir_val

    # ======================== IP Configuration ========================

    def set_vm_ip(self, vm_id, ip_address, netmask="255.255.255.0", gateway=None,
                  nic_index=0, dns=None):
        """
        Configure VM IP address via HCI REST API (edit network adapter).

        Args:
            vm_id: VM ID
            ip_address: IP address to configure
            netmask: Subnet mask (default: 255.255.255.0)
            gateway: Gateway IP (optional)
            nic_index: Network interface index (default: 0)
            dns: DNS server IP (optional)

        Returns:
            API response
        """
        prefix = self._netmask_to_prefix(netmask)
        print(f"  Configuring IP {ip_address}/{prefix} on NIC {nic_index}...")

        # Strategy: connect NIC first (sets connect=on in VTP), then set IP via hci API
        import requests as _req

        adapter_id = f"{vm_id}:net{nic_index}"

        # Step 1: Ensure NIC is connected via Perl edit API (connect=off -> connect=on)
        config = self._api_get(f"/vapi/json/cluster/vm/{vm_id}/config")
        net_key = f"net{nic_index}"
        net_config = str(config.get(net_key, ""))
        if not net_config or net_config == "None":
            print(f"  WARNING: NIC {nic_index} not found in VM config, skipping IP config")
            return None

        if "connect=off" in net_config:
            new_net = net_config.replace("connect=off", "connect=on")
            url = f"{self.base_url}/vapi/json/cluster/vm/{vm_id}/edit"
            headers = {"CSRFPreventionToken": self.csrf_token, "Cookie": self.cookie}
            data = {
                "vmid": vm_id,
                "name": config["name"],
                "memory": config["memory"],
                "cores": config.get("cores", 1),
                "sockets": config.get("sockets", 1),
                "cpu": config.get("cpu", "core2duo"),
                "host": config.get("host", "cluster"),
                "cfgstorage": config.get("cfgstorage"),
                net_key: new_net,
            }
            if config.get("ostype"):
                data["ostype"] = config["ostype"]
            for k, v in config.items():
                if k.startswith(("ide", "scsi", "virtio", "sata", "net")) and v and str(v) not in ("None", "none"):
                    if k != net_key:
                        data[k] = v
            # 统一维护 bootdisk/boot/high_performance_disks/dir 等保留字段，防止 HCI 清空
            self._apply_preserved_fields(data, config)
            resp = self.session.put(url, headers=headers, data=data, verify=False, timeout=120)
            if resp.ok and resp.json().get("success") and resp.json().get("data"):
                self.wait_task(resp.json()["data"], timeout=120)
            time.sleep(3)

        # Step 2: Set IP via hci API (works only when NIC is connected)
        ipv4 = {"address": ip_address, "prefixLength": prefix}
        if gateway:
            ipv4["gateway"] = gateway
        if dns:
            ipv4["dns"] = [dns]

        try:
            # 必须走 self.session（挂了 _LegacyTLSAdapter）；裸 requests 在
            # 默认 SECLEVEL=2 下与 HCI 老 TLS 栈握手会直接失败（handshake failure）
            resp = self.session.put(
                f"{self.base_url}/hci/vt/api/v1/vmnetworkadapters/{adapter_id}",
                headers={"CSRFPreventionToken": self.csrf_token, "Cookie": self.cookie},
                json={"id": adapter_id, "ipv4": ipv4},
                verify=False, timeout=60,
            )
            print(f"  IP set HTTP {resp.status_code}: {resp.text[:300]}")
            if resp.status_code == 404:
                raise RuntimeError(f"NIC adapter {adapter_id} not found (VM may not be running)")
            r = resp.json()
            if r.get("code", 0) != 0:
                raise RuntimeError(f"IP set failed: {r.get('message', r)}")
            task_id = r.get("data", {}).get("taskID") if isinstance(r.get("data"), dict) else None
            if task_id:
                print(f"  Waiting for IP task {task_id} ...")
                self.wait_task(task_id, timeout=300)
            print(f"  IP configured: {ip_address}/{prefix}")
            return r
        except Exception as e:
            raise RuntimeError(str(e))

    @staticmethod
    def _netmask_to_prefix(netmask):
        """Convert netmask to prefix length (e.g., 255.255.255.0 -> 24)"""
        try:
            return sum(bin(int(x)).count('1') for x in netmask.split('.'))
        except Exception:
            return 24  # Default to /24

    # ======================== VM Group Operations ========================

    def list_vm_groups(self):
        """List all VM groups. Returns list of group dicts."""
        try:
            result = self._api_get("/hci/vt/api/v1/vmgroups")
            if isinstance(result, list):
                return result
        except Exception:
            pass
        return []

    def find_group_by_name(self, name):
        """Find a VM group by name. Returns group_id or None."""
        groups = self.list_vm_groups()
        print(f"  Available groups: {groups}")
        for g in groups:
            if g.get("name") == name:
                # Try multiple possible id field names
                gid = g.get("id") or g.get("dirId") or g.get("dir_id") or g.get("groupId") or g.get("group_id")
                if gid:
                    return str(gid)
        return None

    def create_group(self, name, parent_dir=None):
        """Create a new VM group. Returns group_id."""
        print(f"  Creating group '{name}' ...")
        data = {
            "name": name,
            "is_async": 0,
        }
        if parent_dir:
            data["parent_dir"] = parent_dir

        group_id = self._api_post_form(
            "/vapi/extjs/cluster/add_group",
            data=data,
        )
        print(f"  Group created: {group_id}")
        return group_id

    def get_vm_group(self, vm_id):
        """Get current group ID of a VM. Returns group_id or None.

        实测：分组位置在 config.dir 字段（嵌套分组时为 'parent/child' 路径）。
        读 dir 的最后一个路径段即当前分组；config 里没有 dir_id/group_id。
        """
        try:
            config = self._api_get(f"/vapi/json/cluster/vm/{vm_id}/config")
            dir_val = config.get("dir") or ""
            if not dir_val or str(dir_val).lower() == "none":
                return None
            # 嵌套路径 'a/b/c' -> 取最后一段为当前分组
            return str(dir_val).rstrip("/").split("/")[-1]
        except Exception:
            return None

    def _resolve_group_dir(self, group_id):
        """Resolve a group leaf id to HCI's full dir path (ancestorID/.../leafID).

        move_vms_to_group 要求 target_dir 为分组完整路径（实测 VM config.dir 形如
        '潘李超id/FastGPTid'）；只传末级 id 会被 HCI 静默忽略、VM 实际不移动。
        依据 vmgroups 的 parentID 链自底向上拼出路径；顶层分组即其自身 id。
        """
        gid = str(group_id or "").strip()
        if not gid or "/" in gid:            # 空 或 已是完整路径
            return gid
        parent_of = {str(g.get("id")): str(g.get("parentID") or "")
                     for g in self.list_vm_groups()}
        if gid not in parent_of:             # 未知分组：原样返回，交给 HCI 判定
            return gid
        chain, cur, seen = [], gid, set()
        while cur and cur not in seen:
            seen.add(cur)
            chain.append(cur)
            cur = parent_of.get(cur, "")
        return "/".join(reversed(chain))

    def move_vm_to_group(self, vm_id, group_id, wait_timeout=180):
        """Move a VM to the specified group, waiting for the task to truly finish.

        实测坑点（HCI 6.x）：
        - 接口为 POST /vapi/json/cluster/move_vms_to_group（非 /vapi/extjs/），
          form 参数 vms=<vmid>（逗号分隔字符串）、target_dir=<分组完整路径>。
        - target_dir 必须是 parentID/.../leafID 的完整路径，仅传末级 id 不生效（静默不移）。
        - 移动是异步任务，POST 返回 UPID 后必须等 endtime 出现才算真正完成；
          process=-1 是"失败/获取文件锁失败"，由 wait_task 抛异常。
        - 移动要求 VM 处于关机状态；本方法假设调用方已 stop_vm。
        """
        target_dir = self._resolve_group_dir(group_id)
        leaf = target_dir.rstrip("/").split("/")[-1]

        current_group = self.get_vm_group(vm_id)
        if current_group and str(current_group) == str(leaf):
            print(f"  VM {vm_id} is already in group {target_dir}, skipping move.")
            return True

        print(f"  Moving VM {vm_id} to group dir '{target_dir}' ...")
        upid = self._api_post_form(
            "/vapi/json/cluster/move_vms_to_group",
            data={"vms": str(vm_id), "target_dir": target_dir},
            headers={"Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"},
            timeout=(30, 60),
        )
        if upid:
            # 严格等待：endtime 出现才算完成，process=-1 会由 wait_task 抛异常
            self.wait_task(upid, timeout=wait_timeout, poll_interval=10)

        # 验证移动结果：轮询 dir 字段直到末级变为目标分组
        import time as _time
        deadline = _time.time() + 30
        while _time.time() < deadline:
            if self.get_vm_group(vm_id) == str(leaf):
                print(f"  VM {vm_id} verified in group {target_dir}.")
                return True
            _time.sleep(3)
        # 未验证到也返回（task 已成功，仅回查超时），由调用方决定是否告警
        print(f"  WARNING: 未能回查确认 VM {vm_id} 已在分组 {target_dir}（任务已结束）")
        return True

    def get_or_create_group(self, group_id=None, group_name=None, parent_dir=None):
        """Get group_id by ID or name, creating if needed.

        Args:
            group_id: Direct group ID.
            group_name: Group name to find or create.
            parent_dir: Parent directory for new group creation.

        Returns:
            group_id string, or None if no group specified.
        """
        if group_id:
            return group_id
        if not group_name:
            return None
        # Try to find existing group by name
        existing = self.find_group_by_name(group_name)
        if existing:
            print(f"  Found existing group '{group_name}': {existing}")
            return existing
        # Create new group
        return self.create_group(group_name, parent_dir)


# ======================== Download Helper ========================

def download_file(url, local_path):
    """Download file from URL with progress display."""
    print(f"  Downloading: {url}")
    resp = requests.get(url, stream=True, verify=False, timeout=600)
    resp.raise_for_status()
    total = int(resp.headers.get("content-length", 0))
    downloaded = 0
    with open(local_path, "wb") as f:
        for chunk in resp.iter_content(chunk_size=8 * 1024 * 1024):
            f.write(chunk)
            downloaded += len(chunk)
            if total:
                pct = downloaded / total * 100
                mb_done = downloaded / (1024 * 1024)
                mb_total = total / (1024 * 1024)
                print(
                    f"\r  Progress: {pct:.1f}% "
                    f"({mb_done:.0f}/{mb_total:.0f} MB)",
                    end="",
                )
    print()
    return local_path


def _local_download_and_upload(client, file_path, storage_id, host_id, storage_policy):
    """Download VMA locally (if URL) then upload to HCI. Returns file_id."""
    cleanup_file = None
    if file_path.startswith(("http://", "https://")):
        temp_dir = tempfile.mkdtemp(prefix="vma_download_", dir="/var/tmp")
        url_name = (
            os.path.basename(file_path.split("?")[0])
            or f"image_{int(time.time())}.vma"
        )
        local_path = os.path.join(temp_dir, url_name)
        download_file(file_path, local_path)
        image_path = local_path
        cleanup_file = temp_dir
    else:
        image_path = file_path
        if not os.path.isfile(image_path):
            raise FileNotFoundError(f"VMA file not found: {image_path}")

    print(f"  => File: {image_path}")
    file_id = client.upload_image(image_path, storage_id, host_id, storage_policy)

    # 上传成功后立即释放本地临时文件（大 VMA 动辄数 GB，不能等部署流程走完）
    if cleanup_file:
        import shutil
        try:
            shutil.rmtree(cleanup_file, ignore_errors=True)
            print(f"  Cleaned up temp: {cleanup_file}")
        except Exception:
            pass

    print("  Waiting for file to settle (30s) ...")
    time.sleep(30)
    return file_id


# ======================== Main Workflow ========================

def create_vm(params):
    """
    Create a VM on HCI from a VMA package.

    Required params:
        hci_ip, hci_username, hci_password, file_path
    Optional params:
        ip, cpu (12), mem_gb (24), storage_id, host_id,
        network_id, storage_policy, group_id, group_name, parent_dir,
        disks (list of disk sizes in GB), netmask, gateway, dns
    """
    hci_ip = params["hci_ip"]
    hci_username = params["hci_username"]
    hci_password = params["hci_password"]
    file_path = params["file_path"]
    vm_ip = params.get("ip")
    cpu = params.get("cpu", 12)
    mem_gb = params.get("mem_gb", 24)
    storage_id = params.get("storage_id")
    host_id = params.get("host_id")
    network_id = params.get("network_id")
    storage_policy = params.get("storage_policy")
    group_id = params.get("group_id")
    group_name = params.get("group_name")
    parent_dir = params.get("parent_dir")

    # Disk configuration
    disks = params.get("disks", [])  # List of disk sizes in GB
    netmask = params.get("netmask", "255.255.255.0")
    gateway = params.get("gateway")

    total_steps = 7 if (group_id or group_name) else 6
    if disks:
        total_steps += 1  # Add step for disk configuration
    if vm_ip:
        total_steps += 1  # Add step for IP configuration + connectivity
        total_steps += 1  # Add step for post-boot image pull + deployment

    print("=" * 60)
    print("  HCI VM Creation Tool")
    print("=" * 60)

    # Step 1: Login
    print(f"\n[1/{total_steps}] Logging in to HCI ...")
    client = HCIClient(hci_ip, hci_username, hci_password)
    print("  Login successful.")

    # Step 2: Discover environment
    print(f"\n[2/{total_steps}] Discovering environment ...")
    if not host_id:
        host_ids = client.get_online_host_ids()
        if not host_ids:
            raise RuntimeError("No online hosts found on HCI")
        host_id = host_ids[0]
    print(f"  => Host ID: {host_id}")

    if not storage_id:
        storage_id = client.try_get_storage_id()
        if not storage_id:
            raise RuntimeError(
                "Cannot auto-discover storage_id. "
                "Please provide --storage_id parameter. "
                "You can find it in HCI web console under Storage management."
            )
    print(f"  => Storage ID: {storage_id}")

    if not network_id:
        network_ids = client.get_network_ids()
        if not network_ids:
            raise RuntimeError("No available network interfaces found")
        network_id = network_ids[0]
    print(f"  => Network ID: {network_id}")

    # Step 3: Download & Upload VMA
    is_url = file_path.startswith(("http://", "https://"))
    if is_url and HAS_PARAMIKO:
        # SSH direct: download on HCI backend, upload locally on HCI
        print(f"\n[3/{total_steps}] Downloading VMA via SSH on HCI backend ...")
        try:
            file_id = client.ssh_download_and_upload(
                file_path, storage_id, host_id, storage_policy
            )
            print("  Waiting for file to settle (30s) ...")
            time.sleep(30)
        except Exception as e:
            print(f"  SSH direct failed: {e}")
            print("  Falling back to local download + upload ...")
            file_id = _local_download_and_upload(
                client, file_path, storage_id, host_id, storage_policy
            )
    else:
        # Fallback: local download + upload
        label = "Downloading & uploading VMA" if is_url else "Uploading VMA"
        print(f"\n[3/{total_steps}] {label} ...")
        file_id = _local_download_and_upload(
            client, file_path, storage_id, host_id, storage_policy
        )

    # Step 4: Import VM
    print(f"\n[4/{total_steps}] Importing VM from VMA ...")
    vm_id, _ = client.import_vm(host_id, storage_id, file_id)
    if not vm_id:
        raise RuntimeError("Failed to get VM ID after import")

    # Step 5: Configure VM (ostype + NIC + CPU/Memory in one Perl API call)
    print(f"\n[5/{total_steps}] Configuring VM ...")
    # Generate unique VM name with timestamp to avoid conflicts
    ts = time.strftime("%m%d%H%M%S")
    vm_name = params.get("vm_name") or f"platform-pack_{ts}"
    try:
        client.configure_vm(vm_id, network_id, cpu, mem_gb, vm_name=vm_name)
    except Exception as e:
        print(f"  Warning: VM configuration failed: {e}")

    current_step = 6

    # Step 6: Add disks (if specified, VM must be stopped)
    if disks:
        print(f"\n[{current_step}/{total_steps}] Adding disks {disks} GB ...")
        # Stop VM before adding disks (required for disk hot-plug)
        print("  Stopping VM for disk configuration...")
        try:
            client.stop_vm(vm_id)
            time.sleep(10)  # Wait for VM to stop
        except Exception as e:
            print(f"  Warning: Stop VM failed: {e}")

        try:
            configured = client.add_vm_disks(vm_id, disks, storage_id)
            print(f"  Configured disks: {configured}")
        except Exception as e:
            print(f"  Warning: Disk configuration failed: {e}")
            print("  You may need to add disks manually via HCI web console")
        current_step += 1

    # Step 7: Move to group (if specified)
    if group_id or group_name:
        print(f"\n[{current_step}/{total_steps}] Setting VM group ...")
        try:
            resolved_group = client.get_or_create_group(group_id, group_name, parent_dir)
            if resolved_group:
                client.move_vm_to_group(vm_id, resolved_group)
            else:
                print("  No group specified, skipping.")
        except Exception as e:
            print(f"  Warning: Group assignment failed: {e} (VM created, configure group manually)")
        current_step += 1

    # Start VM (fire and forget - no waiting, IP config + connectivity check handle timing)
    print(f"\n[{current_step}/{total_steps}] Starting VM ...")
    client.start_vm_async(vm_id)
    current_step += 1

    # Configure IP then verify connectivity - retry handles VM boot timing
    dns = params.get("dns")
    vm_password = params.get("vm_password", "adminsangfornetwork")
    vm_ssh_port = params.get("vm_ssh_port", 22345)
    if vm_ip:
        print(f"\n[{current_step}/{total_steps}] Configuring IP and verifying connectivity ...")
        ip_ok = False
        reachable = False
        # Up to 20 attempts x 30s = 10 min total
        for attempt in range(1, 21):
            # Try to set IP if not yet succeeded
            if not ip_ok:
                try:
                    client.set_vm_ip(vm_id, vm_ip, netmask, gateway, nic_index=0, dns=dns)
                    ip_ok = True
                    print(f"  IP configured: {vm_ip}")
                except Exception as e:
                    print(f"  IP config attempt {attempt}: {e}")

            # Check connectivity via SSH
            try:
                import paramiko as _pm
                _c = _pm.SSHClient()
                _c.set_missing_host_key_policy(_pm.AutoAddPolicy())
                _c.connect(vm_ip, port=vm_ssh_port, username="root", password=vm_password, timeout=10)
                _c.close()
                reachable = True
                print(f"  => VM SSH reachable at {vm_ip}:{vm_ssh_port} (attempt {attempt})")
                break
            except Exception:
                pass

            if attempt < 20:
                print(f"  Waiting for VM to boot ... ({attempt}/20)")
                time.sleep(30)

        if not ip_ok:
            print(f"  Warning: IP configuration failed, configure manually in VM")
        if not reachable:
            print(f"  Warning: {vm_ip}:{vm_ssh_port} not reachable after 10 min (VM may still be booting)")
        current_step += 1

    # Post-boot: pull images and run deployment script via SSH into VM
    if vm_ip and reachable:
        print(f"\n[{current_step}/{total_steps}] Pulling images and running deployment ...")
        try:
            import paramiko as _pm
            vm_ssh = _pm.SSHClient()
            vm_ssh.set_missing_host_key_policy(_pm.AutoAddPolicy())
            vm_ssh.connect(vm_ip, port=vm_ssh_port, username="root", password=vm_password, timeout=30)

            def _exec(cmd, timeout=300):
                print(f"  $ {cmd}")
                _, stdout, stderr = vm_ssh.exec_command(cmd, timeout=timeout)
                rc = stdout.channel.recv_exit_status()
                out = stdout.read().decode("utf-8", errors="replace").strip()
                err = stderr.read().decode("utf-8", errors="replace").strip()
                if out:
                    print(f"    {out[:500]}")
                if err:
                    print(f"    stderr: {err[:200]}")
                return rc, out

            # Pull and tag mongo image
            rc, _ = _exec("nerdctl -n k8s.io pull mirrors.sangfor.com/mongo:4.4.30", timeout=300)
            if rc != 0:
                print(f"  Warning: mongo pull failed (rc={rc}), continuing...")
            _exec("nerdctl -n k8s.io tag mirrors.sangfor.com/mongo:4.4.30 mongo:4.4.30", timeout=60)

            # Run deployment script in background
            _exec("nohup /sf/deployment/init_k8s_cluster.sh --mode install > /sf/log/today/init_k8s_cluster_nohup.log 2>&1 &", timeout=30)
            print(f"  Deployment script started. Log: /sf/log/today/init_k8s_cluster_nohup.log")

            vm_ssh.close()
        except Exception as e:
            print(f"  Warning: Post-boot setup failed: {e}")
        current_step += 1

    # Summary
    print("\n" + "=" * 60)
    print("  VM created successfully!")
    print(f"  VM ID:      {vm_id}")
    print(f"  Host:       {host_id}")
    print(f"  CPU:        {cpu} cores")
    print(f"  Memory:     {mem_gb} GB")
    print(f"  Network:    {network_id}")
    if disks:
        print(f"  Disks:      {disks} GB (additional)")
    if vm_ip:
        print(f"  Target IP:  {vm_ip}")
    if group_id or group_name:
        print(f"  Group:      {resolved_group}")
    print("=" * 60)

    return {"vm_id": vm_id, "status": "success"}


def main():
    parser = argparse.ArgumentParser(
        description="Create VM on HCI platform from VMA package",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  # With VMA URL:
  python create_vm.py \
    --hci_ip 10.109.96.120 \
    --hci_username admin \
    --hci_password "Test@123" \
    --file_path "http://10.72.10.203/products/platform-pack/aipaas-develop-1.2.0/x86_64-20260401020035900-2146ab50-c1170b53/platform-pack2.1.0_X86(20260401024747).vma" \
    --ip 10.109.96.138 \
    --netmask 255.255.224.0 \
    --gateway 10.109.96.1 \
    --group_name "胡龙丰" 2>&1
        """,
    )

    # Required
    parser.add_argument("--hci_ip", required=True,
                        help="HCI cluster IP address")
    parser.add_argument("--hci_username", required=True,
                        help="HCI username")
    parser.add_argument("--hci_password", required=True,
                        help="HCI password")
    parser.add_argument("--file_path", required=True,
                        help="VMA file path or download URL")

    # Optional with defaults
    parser.add_argument("--ip", default=None,
                        help="Target VM IP address")
    parser.add_argument("--cpu", type=int, default=12,
                        help="CPU cores (default: 12)")
    parser.add_argument("--mem_gb", type=int, default=24,
                        help="Memory in GB (default: 24)")

    # Disk configuration
    parser.add_argument("--disks", type=str, default="50,100,300",
                        help="Additional disk sizes in GB, comma-separated "
                             "(e.g., '50,100,300'). Note: VM will be stopped to add disks.")

    # IP configuration
    parser.add_argument("--netmask", default="255.255.255.0",
                        help="Subnet mask for IP configuration (default: 255.255.255.0)")
    parser.add_argument("--gateway", default=None,
                        help="Gateway IP for IP configuration")
    parser.add_argument("--dns", default=None,
                        help="DNS server IP for IP configuration")

    # Auto-discovered if not provided
    parser.add_argument("--storage_id", default=None,
                        help="Storage ID (auto-discovered if omitted)")
    parser.add_argument("--host_id", default=None,
                        help="Host ID (auto-discovered if omitted)")
    parser.add_argument("--network_id", default=None,
                        help="Network interface ID (auto-discovered if omitted)")
    parser.add_argument("--storage_policy", default=None,
                        help="Storage policy ID")

    # VM Group
    parser.add_argument("--group_id", default=None,
                        help="Target VM group ID to move the VM into")
    parser.add_argument("--group_name", default=None,
                        help="VM group name (find existing or create new)")
    parser.add_argument("--parent_dir", default=None,
                        help="Parent directory ID for new group creation")
    parser.add_argument("--vm_password", default="adminsangfornetwork",
                        help="VM root SSH password for post-boot setup (default: adminsangfornetwork)")
    parser.add_argument("--vm_ssh_port", type=int, default=22345,
                        help="VM SSH port for connectivity check and post-boot setup (default: 22345)")

    args = parser.parse_args()

    # Parse disk sizes
    disks = []
    if args.disks:
        try:
            disks = [int(x.strip()) for x in args.disks.split(",") if x.strip()]
        except ValueError:
            print("Error: --disks must be comma-separated integers (e.g., '50,100,300')",
                  file=sys.stderr)
            sys.exit(1)

    # Build params dict
    params = vars(args)
    params["disks"] = disks

    try:
        result = create_vm(params)
        print(json.dumps(result, indent=2, ensure_ascii=False))
    except Exception as e:
        print(f"\nERROR: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
