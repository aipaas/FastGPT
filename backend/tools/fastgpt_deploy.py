#!/usr/bin/env python3
"""
FastGPT 制品下载与部署工具
功能：从 bello 获取制品信息，SSH 到目标环境下载镜像和 chart，并自动升级

支持两种调用方式:
1. 作为 generator: from backend.tools.fastgpt_deploy import deploy_fastgpt
2. 命令行: python3 fastgpt_deploy.py <bello_url> <host> [port] [user] [password]
"""

import json
import re
import sys
import time
import requests
import urllib3
import paramiko
from typing import Generator, List, Tuple

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# ==================== 默认配置 ====================
DEFAULT_SSH_PORT = 22345
DEFAULT_SSH_USER = "root"
DEFAULT_SSH_PASS = "adminsangfornetwork"
BELLO_TOKEN = "65a0652b78fd3e8605556deb1710320e"

UPGRADE_CHARTS = ["fastgpt-chart", "fastgpt-sso", "sft-bridge"]


BELLO_USER_ID = "w66334"


def get_bello_token() -> str:
    url = "http://bello.sangfor.com/bello/users/token-get"
    data = {"account": BELLO_USER_ID, "code": BELLO_TOKEN}
    resp = requests.post(url, json=data, headers={"Content-Type": "application/json"},
                         verify=False, timeout=30)
    resp_json = resp.json()
    try:
        return resp_json["data"]["accessToken"]
    except (KeyError, TypeError):
        raise Exception(f"获取 bello token 失败: {resp_json}")


def fetch_artifacts_from_bello(bello_url: str) -> List[Tuple[str, str]]:
    """从 Bello API 动态获取制品列表"""
    token = get_bello_token()

    match = re.search(r'detail/(\d+)', bello_url)
    if not match:
        raise Exception("无法从 URL 中提取构建 ID")
    build_id = match.group(1)

    api_url = f"http://bello.sangfor.com/build/v1/canning/scheduler/build/item/{build_id}"
    headers = {"Content-Type": "application/json", "authorization": token}
    resp = requests.get(api_url, headers=headers, verify=False, timeout=30)

    content_type = resp.headers.get('Content-Type', '')
    if 'application/json' not in content_type and 'text/json' not in content_type:
        raise Exception(f"Bello API 返回非 JSON 数据，Content-Type: {content_type}")

    resp_json = resp.json()
    packages = resp_json.get("data", {}).get("packages", [])
    if not packages:
        raise Exception("构建信息中无制品数据")

    artifacts = []
    for pkg in packages:
        name = pkg.get("name", "")
        url = pkg.get("url", "")
        clean_name = name.rsplit(' ', 1)[0] if ' ' in name else name
        if clean_name and url:
            artifacts.append((clean_name, url))
    return artifacts


def extract_build_id(url: str) -> str:
    match = re.search(r'detail/(\d+)', url)
    return match.group(1) if match else ""


def ssh_connect(host: str, port: int, user: str, password: str) -> paramiko.SSHClient:
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(host, port=int(port), username=user, password=password, timeout=30)
    return client


def run_ssh_command(client: paramiko.SSHClient, command: str, timeout: int = 300) -> tuple:
    stdin, stdout, stderr = client.exec_command(command, timeout=timeout)
    output = ""
    error = ""
    while not stdout.channel.exit_status_ready():
        if stdout.channel.recv_ready():
            output += stdout.channel.recv(4096).decode('utf-8', errors='ignore')
        if stderr.channel.recv_stderr_ready():
            error += stderr.channel.recv_stderr(4096).decode('utf-8', errors='ignore')
        time.sleep(0.1)
    output += stdout.read().decode('utf-8', errors='ignore')
    error += stderr.read().decode('utf-8', errors='ignore')
    return stdout.channel.exit_status, output, error


def download_artifacts_gen(client: paramiko.SSHClient, artifacts: List[Tuple[str, str]]) -> Generator[dict, None, None]:
    download_dir = "/tmp/fastgpt-artifacts"
    run_ssh_command(client, f"mkdir -p {download_dir}")

    yield {"level": "INFO", "message": "=" * 50}
    yield {"level": "INFO", "message": "开始下载制品"}
    yield {"level": "INFO", "message": "=" * 50}

    total = len(artifacts)
    failed = []
    for i, (name, url) in enumerate(artifacts):
        yield {"level": "INFO", "message": f"[{i+1}/{total}] 处理: {name}"}

        if url.startswith('http://') or url.startswith('https://'):
            # Step 1: 下载 tar 包到本地
            dl_cmd = f"wget -q -O {download_dir}/{name} '{url}' || curl -o {download_dir}/{name} '{url}'"
            yield {"level": "INFO", "message": f"执行: {dl_cmd[:100]}..."}
            exit_code, output, error = run_ssh_command(client, dl_cmd, timeout=600)
            if exit_code != 0:
                yield {"level": "ERROR", "message": f"[{i+1}/{total}] 下载失败: {name} - {error[:200]}"}
                failed.append(name)
                continue
            yield {"level": "INFO", "message": f"[{i+1}/{total}] 下载成功: {name}"}

            # Step 2: 镜像 tar 包需导入 containerd（helm chart .tgz 跳过）
            is_chart = any(name.startswith(c) for c in UPGRADE_CHARTS) or name.endswith('.tgz')
            if not is_chart:
                import_cmd = f"ctr -n k8s.io images import {download_dir}/{name}"
                yield {"level": "INFO", "message": f"  导入镜像: {import_cmd}"}
                imp_exit, imp_out, imp_err = run_ssh_command(client, import_cmd, timeout=300)
                if imp_exit == 0:
                    yield {"level": "INFO", "message": f"  镜像导入成功"}
                else:
                    yield {"level": "ERROR", "message": f"  镜像导入失败 (exit {imp_exit}): {imp_err[:200]}"}
                    failed.append(name)
        else:
            cmd = f"ctr -n k8s.io image pull --plain-http {url}"
            yield {"level": "INFO", "message": f"执行: {cmd[:100]}..."}
            exit_code, output, error = run_ssh_command(client, cmd, timeout=600)
            if exit_code == 0:
                yield {"level": "INFO", "message": f"[{i+1}/{total}] 成功: {name}"}
            else:
                yield {"level": "ERROR", "message": f"[{i+1}/{total}] 失败: {name} - {error[:200]}"}
                failed.append(name)

    if failed:
        raise RuntimeError(f"以下制品下载/拉取失败，中止升级以防止部署损坏: {', '.join(failed)}")


def upgrade_charts_gen(client: paramiko.SSHClient) -> Generator[dict, None, None]:
    download_dir = "/tmp/fastgpt-artifacts"
    chart_configs = {
        "fastgpt-chart": {"path": f"{download_dir}/fastgpt-chart-*.tgz", "release": "fastgpt-chart", "namespace": "default"},
        "fastgpt-sso": {"path": f"{download_dir}/fastgpt-sso-*.tgz", "release": "fastgpt-sso-v4.11.1.tgz", "namespace": "default"},
        "sft-bridge": {"path": f"{download_dir}/sft-bridge-*.tgz", "release": "sft-bridge", "namespace": "default"},
    }

    yield {"level": "INFO", "message": "=" * 50}
    yield {"level": "INFO", "message": "开始升级 Helm Charts"}
    yield {"level": "INFO", "message": "=" * 50}

    for chart_name, config in chart_configs.items():
        yield {"level": "INFO", "message": f"升级: {chart_name}"}

        find_cmd = f"ls {config['path']} 2>/dev/null | head -1"
        exit_code, chart_file, _ = run_ssh_command(client, find_cmd)
        chart_file = chart_file.strip()

        if not chart_file:
            yield {"level": "WARN", "message": f"未找到 chart 文件: {config['path']}"}
            continue

        yield {"level": "INFO", "message": f"  Chart 文件: {chart_file}"}
        yield {"level": "INFO", "message": f"  Release: {config['release']}"}
        yield {"level": "INFO", "message": f"  Namespace: {config['namespace']}"}

        check_cmd = f"helm status {config['release']} -n {config['namespace']} >/dev/null 2>&1 && echo 'YES' || echo 'NO'"
        exit_code, result, _ = run_ssh_command(client, check_cmd)
        release_exists = 'YES' in result

        # 先 apply CRDs（helm upgrade 不会自动更新已存在的 CRD）
        crd_cmd = f"helm show crds {chart_file} 2>/dev/null | kubectl apply -f - 2>&1"
        crd_exit, crd_out, _ = run_ssh_command(client, crd_cmd, timeout=60)
        if crd_exit == 0 and crd_out.strip():
            yield {"level": "INFO", "message": f"  CRD 已更新: {crd_out.strip()[:200]}"}

        if release_exists:
            upgrade_cmd = f"helm upgrade {config['release']} {chart_file} -n {config['namespace']}"
        else:
            upgrade_cmd = f"helm install {config['release']} {chart_file} -n {config['namespace']}"

        yield {"level": "INFO", "message": f"执行: {upgrade_cmd[:100]}..."}
        exit_code, output, error = run_ssh_command(client, upgrade_cmd, timeout=300)

        if exit_code == 0:
            yield {"level": "INFO", "message": f"{'升级' if release_exists else '安装'}成功: {chart_name}"}
        else:
            yield {"level": "ERROR", "message": f"{'升级' if release_exists else '安装'}失败: {chart_name} - {error[:200]}"}


def deploy_fastgpt(
    bello_url: str,
    host: str,
    port: str = "22345",
    user: str = "root",
    password: str = "adminsangfornetwork",
) -> Generator[dict, None, None]:
    """Main deploy generator — yields log events as dicts."""
    yield {"level": "INFO", "message": "=" * 50}
    yield {"level": "INFO", "message": "  FastGPT 制品下载与部署工具"}
    yield {"level": "INFO", "message": "=" * 50}
    yield {"level": "INFO", "message": f"配置信息:"}
    yield {"level": "INFO", "message": f"  Bello URL: {bello_url}"}
    yield {"level": "INFO", "message": f"  目标服务器: {host}:{port}"}
    yield {"level": "INFO", "message": f"  SSH 用户: {user}"}
    yield {"level": "INFO", "message": f"  升级 Charts: {', '.join(UPGRADE_CHARTS)}"}

    build_id = extract_build_id(bello_url)
    if not build_id:
        yield {"level": "ERROR", "message": "无法从 URL 中提取构建 ID"}
        yield {"level": "END", "message": "部署失败", "code": 1}
        return
    yield {"level": "INFO", "message": f"构建 ID: {build_id}"}

    yield {"level": "INFO", "message": "正在从 Bello 获取制品列表..."}
    try:
        artifacts = fetch_artifacts_from_bello(bello_url)
        yield {"level": "INFO", "message": f"[OK] 获取到 {len(artifacts)} 个制品"}
    except Exception as e:
        yield {"level": "ERROR", "message": f"获取制品列表失败: {e}"}
        yield {"level": "END", "message": "部署失败", "code": 1}
        return

    yield {"level": "INFO", "message": f"连接到远程服务器: {user}@{host}:{port}..."}
    try:
        client = ssh_connect(host, int(port), user, password)
        yield {"level": "INFO", "message": "SSH 连接成功"}
    except Exception as e:
        yield {"level": "ERROR", "message": f"SSH 连接失败: {e}"}
        yield {"level": "END", "message": "部署失败", "code": 1}
        return

    try:
        yield from download_artifacts_gen(client, artifacts)
        yield from upgrade_charts_gen(client)

        yield {"level": "INFO", "message": "=" * 50}
        yield {"level": "DONE", "message": "所有操作完成"}
        yield {"level": "INFO", "message": "=" * 50}
        yield {"level": "END", "message": "部署完成", "code": 0}
    except Exception as e:
        yield {"level": "ERROR", "message": f"执行异常: {e}"}
        yield {"level": "END", "message": "部署失败", "code": 1}
    finally:
        client.close()


# ==================== CLI 入口 (向后兼容) ====================
def main():
    if len(sys.argv) < 3:
        print(json.dumps({"level": "ERROR", "message": "用法: python3 fastgpt_deploy.py <bello_url> <host> [port] [user] [password]"}), flush=True)
        sys.exit(1)

    bello_url = sys.argv[1]
    host = sys.argv[2]
    port = sys.argv[3] if len(sys.argv) > 3 else str(DEFAULT_SSH_PORT)
    user = sys.argv[4] if len(sys.argv) > 4 else DEFAULT_SSH_USER
    password = sys.argv[5] if len(sys.argv) > 5 else DEFAULT_SSH_PASS

    for event in deploy_fastgpt(bello_url, host, port, user, password):
        print(json.dumps(event), flush=True)


if __name__ == "__main__":
    main()
