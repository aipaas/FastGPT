#!/usr/bin/env python3
"""
FastGPT 制品下载与升级执行器（纯执行层）。

职责只有两件：把 Bello 上的制品拉到目标机、用 helm 升级 chart。
「升级哪个构建」由 tools/fastgpt_upgrade.py 决定（唯一入口），本模块不再查包、不再判分支。

失败语义（2026-11 修正）：任何一步没做成都必须让整次升级判失败。
早期版本 helm 升级失败只 yield 一条 ERROR 就继续，最后照样 yield END code=0，
界面显示「部署完成」而实际没升上去——这条路径已封死。

支持两种调用方式:
1. 作为 generator: from tools.fastgpt_deploy import deploy_fastgpt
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
BELLO_USER_ID = "w66334"

DOWNLOAD_DIR = "/tmp/fastgpt-artifacts"
HELM_NAMESPACE = "default"

# chart 升级规格：
# - patterns：包名前缀候选。1.6.0 起 chart 工程由 fastgpt-chart 更名为 agent-builder-chart，
#   制品名可能跟着改，故两个前缀都试（新名优先）。
# - releases：release 名候选（按序探测已存在的那个）。fastgpt-sso 历史上被误写成
#   "fastgpt-sso-v4.11.1.tgz" 当 release 名，这里保留为兜底候选，避免在老环境上重复 install。
# - required：核心 chart 缺包 = 本次构建有问题，必须失败；附属 chart（sso/sft-bridge）并非每个
#   环境/分支都出包，缺包按「不涉及」跳过。
CHART_SPECS = (
    {"key": "fastgpt-chart",
     "patterns": ("agent-builder-chart", "fastgpt-chart"),
     "releases": ("fastgpt-chart",),
     "required": True},
    {"key": "fastgpt-sso",
     "patterns": ("fastgpt-sso",),
     "releases": ("fastgpt-sso", "fastgpt-sso-v4.11.1.tgz"),
     "required": False},
    {"key": "sft-bridge",
     "patterns": ("sft-bridge",),
     "releases": ("sft-bridge",),
     "required": False},
)

# 兼容旧引用（头部日志展示用）
UPGRADE_CHARTS = [spec["key"] for spec in CHART_SPECS]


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


def parse_packages(packages: list) -> List[Tuple[str, str]]:
    """解析 packages 列表，去除 name 中的大小信息（如 ' 646.54MB'）"""
    artifacts = []
    for pkg in packages:
        name = pkg.get("name", "")
        url = pkg.get("url", "")
        clean_name = name.rsplit(' ', 1)[0] if ' ' in name else name
        if clean_name and url:
            artifacts.append((clean_name, url))
    return artifacts


def fetch_requires_artifacts(build_id: str, headers: dict) -> List[Tuple[str, str]]:
    """从 /requires 接口获取依赖构建的所有制品（包含镜像）"""
    artifacts = []
    start = 0
    limit = 50

    while True:
        url = (f"http://bello.sangfor.com/build/v1/canning/scheduler/build/item"
               f"/{build_id}/requires?start={start}&limit={limit}&project_name=&dependee=")
        resp = requests.get(url, headers=headers, verify=False, timeout=30)
        resp_json = resp.json()

        data = resp_json.get("data", []) or []
        total = resp_json.get("total", 0)

        for build_item in data:
            for art in parse_packages(build_item.get("packages", [])):
                artifacts.append(art)

        start += limit
        if start >= total:
            break

    return artifacts


def fetch_artifacts_from_bello(url_or_json: str) -> List[Tuple[str, str]]:
    """从 bello 获取制品列表（主构建 + 依赖构建镜像）

    支持两种方式：
    1. 传入前端页面 URL 或 API URL
    2. 传入前端获取到的 packages JSON 数据（字符串格式）
    """
    token = get_bello_token()
    headers = {"Content-Type": "application/json", "authorization": token}

    main_packages = []
    build_id = None

    if url_or_json.strip().startswith('['):
        # 直接是 packages JSON 数据
        main_packages = json.loads(url_or_json)
    else:
        api_url = url_or_json

        # 检测前端页面 URL，提取 build id 并构造 API URL
        match = re.search(r'detail/(\d+)', url_or_json)
        if match:
            build_id = match.group(1)
            api_url = f"http://bello.sangfor.com/build/v1/canning/scheduler/build/item/{build_id}"

        resp = requests.get(api_url, headers=headers, verify=False, timeout=30)

        content_type = resp.headers.get('Content-Type', '')
        if 'application/json' not in content_type and 'text/json' not in content_type:
            raise Exception(f"Bello API 返回非 JSON 数据，Content-Type: {content_type}")

        resp_json = resp.json()
        main_packages = resp_json.get("data", {}).get("packages", [])

    artifacts = parse_packages(main_packages)

    # 从 /requires 获取依赖构建的镜像
    if build_id:
        requires_artifacts = fetch_requires_artifacts(build_id, headers)
        artifacts.extend(requires_artifacts)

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


def _pull_image(client: paramiko.SSHClient, ref: str) -> Tuple[int, str, str, str]:
    """ctr 拉镜像，两种 scheme 兜底。

    内网 registry 的 scheme 因环境而异：docker.sangfor.com 对外只讲 HTTPS，但部分环境的
    containerd 只配了明文 HTTP。写死任何一种都会在一部分环境上必然失败，所以沿用历史的
    `--plain-http` 优先，失败后再用默认 HTTPS 重试一次，并回报实际生效的 scheme。
    """
    last = (1, "", "", "")
    for flag, scheme in (("--plain-http", "http"), ("", "https")):
        cmd = f"ctr -n k8s.io image pull {flag} {ref}".replace("  ", " ")
        exit_code, output, error = run_ssh_command(client, cmd, timeout=3600)
        last = (exit_code, output, error, scheme)
        if exit_code == 0:
            return last
    return last


def download_artifacts_gen(client: paramiko.SSHClient, artifacts: List[Tuple[str, str]]) -> Generator[dict, None, None]:
    run_ssh_command(client, f"rm -rf {DOWNLOAD_DIR} && mkdir -p {DOWNLOAD_DIR}")

    yield {"level": "INFO", "message": "=" * 50}
    yield {"level": "INFO", "message": "开始下载制品"}
    yield {"level": "INFO", "message": "=" * 50}

    total = len(artifacts)
    failed = []
    for i, (name, url) in enumerate(artifacts):
        yield {"level": "INFO", "message": f"[{i+1}/{total}] 处理: {name}"}

        if url.startswith('http://') or url.startswith('https://'):
            cmd = f"wget -q --show-progress -O {DOWNLOAD_DIR}/{name} '{url}' || curl -o {DOWNLOAD_DIR}/{name} '{url}'"
            yield {"level": "INFO", "message": f"执行: {cmd[:100]}..."}
            exit_code, output, error = run_ssh_command(client, cmd, timeout=3600)
        else:
            # 镜像：不做 wget，走 ctr（scheme 由 _pull_image 兜底）
            exit_code, output, error, scheme = _pull_image(client, url)
            if exit_code != 0:
                yield {"level": "WARN",
                       "message": f"[{i+1}/{total}] 镜像拉取（http/https 均失败）: {name}"}
            elif scheme == "https":
                yield {"level": "WARN",
                       "message": f"[{i+1}/{total}] 该环境 ctr 需要默认 HTTPS（--plain-http 拉不到），"
                                  f"已按 HTTPS 重试成功，建议修正环境 containerd 的 registry 配置"}

        if exit_code == 0:
            yield {"level": "INFO", "message": f"[{i+1}/{total}] 成功: {name}"}
        else:
            yield {"level": "ERROR", "message": f"[{i+1}/{total}] 失败: {name} - {error[:200]}"}
            failed.append(name)

    if failed:
        raise RuntimeError(f"以下制品下载/拉取失败，中止升级以防止部署损坏: {', '.join(failed)}")


def _find_chart_file(client: paramiko.SSHClient, patterns: Tuple[str, ...]) -> str:
    """按前缀候选找 chart 包（下载目录每次开头都清空，命中即本次构建的包）。"""
    for pattern in patterns:
        _, out, _ = run_ssh_command(
            client, f"ls {DOWNLOAD_DIR}/{pattern}-*.tgz 2>/dev/null | head -1")
        found = (out or "").strip()
        if found:
            return found
    return ""


def _pick_release(client: paramiko.SSHClient, candidates: Tuple[str, ...]) -> Tuple[str, bool]:
    """按候选顺序找已存在的 release，返回 (release 名, 是否已存在)。"""
    for release in candidates:
        _, out, _ = run_ssh_command(
            client, f"helm status {release} -n {HELM_NAMESPACE} >/dev/null 2>&1 && echo 'YES' || echo 'NO'")
        if 'YES' in (out or ""):
            return release, True
    return candidates[0], False


def upgrade_charts_gen(client: paramiko.SSHClient) -> Generator[dict, None, None]:
    yield {"level": "INFO", "message": "=" * 50}
    yield {"level": "INFO", "message": "开始升级 Helm Charts"}
    yield {"level": "INFO", "message": "=" * 50}

    failures: List[str] = []
    for spec in CHART_SPECS:
        chart_key = spec["key"]
        yield {"level": "INFO", "message": f"升级: {chart_key}"}

        chart_file = _find_chart_file(client, spec["patterns"])
        if not chart_file:
            if spec["required"]:
                msg = (f"本次构建未提供 {chart_key} 的 chart 包"
                       f"（已查找 {' / '.join(p + '-*.tgz' for p in spec['patterns'])}），中止升级")
                yield {"level": "ERROR", "message": msg}
                failures.append(msg)
            else:
                yield {"level": "INFO", "message": f"本构建/环境不包含 {chart_key}，跳过"}
            continue

        release, exists = _pick_release(client, spec["releases"])
        yield {"level": "INFO", "message": f"  Chart 文件: {chart_file}"}
        yield {"level": "INFO", "message": f"  Release: {release}"}
        yield {"level": "INFO", "message": f"  Namespace: {HELM_NAMESPACE}"}

        action = "upgrade" if exists else "install"
        cmd = f"helm {action} {release} {chart_file} -n {HELM_NAMESPACE}"
        yield {"level": "INFO", "message": f"执行: {cmd[:100]}..."}
        exit_code, output, error = run_ssh_command(client, cmd, timeout=600)

        if exit_code == 0:
            yield {"level": "INFO", "message": f"{'升级' if exists else '安装'}成功: {chart_key} ({release})"}
            continue

        detail = (error or output or "").strip()[:300]
        msg = f"{'升级' if exists else '安装'}失败: {chart_key} ({release}) - {detail}"
        if exists:
            msg += f"；如需回滚可执行 helm rollback {release} -n {HELM_NAMESPACE}"
        yield {"level": "ERROR", "message": msg}
        failures.append(msg)

    if failures:
        # 关键点：helm 失败必须让整次升级失败，不能只打日志后照常报“完成”
        raise RuntimeError("Helm 升级未全部成功，判定本次升级失败: " + " | ".join(failures))


def post_check_gen(client: paramiko.SSHClient) -> Generator[dict, None, None]:
    """升级后的软检查：列出未就绪 pod。只告警不判定失败（避免误伤，例如正在滚动的旧 pod）。"""
    yield {"level": "INFO", "message": "升级后检查：列出未就绪的 pod"}
    cmd = (f"kubectl -n {HELM_NAMESPACE} get pods --no-headers 2>/dev/null "
           f"| grep -vE ' (Running|Completed) ' | head -20")
    try:
        _, out, _ = run_ssh_command(client, cmd, timeout=120)
    except Exception as exc:  # kubectl 不存在/超时都不该影响升级结论
        yield {"level": "INFO", "message": f"跳过 pod 检查: {exc}"}
        return
    pending = (out or "").strip()
    if pending:
        yield {"level": "WARN", "message": "以下 pod 尚未就绪，请人工确认是否正常滚动：\n" + pending}
    else:
        yield {"level": "INFO", "message": "pod 状态检查通过（无异常项）"}


def deploy_fastgpt(
    bello_url: str,
    host: str,
    port: str = "22345",
    user: str = "root",
    password: str = "adminsangfornetwork",
) -> Generator[dict, None, None]:
    """Main deploy generator — yields log events as dicts.

    注意：本函数不判分支/不查包，调用方应是 tools/fastgpt_upgrade.upgrade_fastgpt。
    """
    yield {"level": "INFO", "message": "=" * 50}
    yield {"level": "INFO", "message": "  FastGPT 制品下载与部署工具"}
    yield {"level": "INFO", "message": "=" * 50}
    yield {"level": "INFO", "message": f"配置信息:"}
    yield {"level": "INFO", "message": f"  Bello URL: {bello_url}"}
    yield {"level": "INFO", "message": f"  目标服务器: {host}:{port}"}
    yield {"level": "INFO", "message": f"  SSH 用户: {user}"}
    yield {"level": "INFO", "message": f"  升级 Charts: {', '.join(UPGRADE_CHARTS)}"}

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
        yield from post_check_gen(client)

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

    exit_code = 1
    for event in deploy_fastgpt(bello_url, host, port, user, password):
        print(json.dumps(event), flush=True)
        if event.get("level") == "END":
            exit_code = 0 if event.get("code") == 0 else 1
    sys.exit(exit_code)


if __name__ == "__main__":
    main()
