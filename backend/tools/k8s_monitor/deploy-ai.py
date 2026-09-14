#!/usr/bin/env python3
"""
K8S AI 监控服务一键部署脚本（支持任意服务器）
自动构建镜像、导入集群、部署服务，并将 Grafana / Prometheus 地址接入正确。

构建方式自动检测（按优先级）:
  1. 服务器 docker（docker build + 导入 ctr）
  2. 服务器 nerdctl（run + exec + commit，适用于无 docker/buildkit 的环境）
  3. 本机 docker（docker build + docker save + 上传导入）

用法:
  python deploy-ai.py <服务器IP> <SSH端口> <用户名> <密码> [选项]

示例:
  python deploy-ai.py 10.109.96.136 22 root mypassword
  python deploy-ai.py 10.109.96.136 22 root mypassword --node-port 32688 --grafana-port 32630 \
      --prometheus-url http://prometheus.monitoring.svc:9090

选项:
  --node-port <port>        AI 服务 NodePort（默认 32688）
  --grafana-port <port>     Grafana NodePort（默认 32630）
  --prometheus-url <url>    Prometheus 集群内地址（默认 http://prometheus.monitoring.svc:9090）
  --image <name>            镜像名称（默认 ai-analyzer:latest）
  --base-image <image>      nerdctl 构建时使用的基础镜像（须含 python3 + pip，默认 diting）
  --pip-index <url>         nerdctl 构建时 pip 依赖源（默认 mirrors.sangfor.com 内网源）
"""
import argparse
import os
import re
import subprocess
import sys
import time

try:
    import paramiko
except ImportError:
    print("缺少依赖: pip install paramiko")
    sys.exit(1)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
AI_SERVICE_DIR = os.path.join(BASE_DIR, "ai-service")
REMOTE_DIR = "/tmp/ai-service"
DEPLOY_TEMPLATE = os.path.join(AI_SERVICE_DIR, "k8s", "deployment.yaml")

DEFAULT_BASE_IMAGE = ("10.72.10.202:8082/diting/develop-1.3.0/"
                      "c86_64-20260624101053464-a86a2b2a-87f173db/diting:latest")
DEFAULT_PIP_INDEX = "http://mirrors.sangfor.com/pypi/simple"

# 上传时排除的目录/文件（模块化版 app/、Ollama 相关均不需要）
EXCLUDE_DIRS = {"__pycache__", "app"}
EXCLUDE_FILES = {"ollama-deployment.yaml", "ollama-init-job.yaml"}


def parse_args():
    p = argparse.ArgumentParser(description="K8S AI 监控服务部署")
    p.add_argument("host", help="服务器 IP")
    p.add_argument("ssh_port", type=int, help="SSH 端口")
    p.add_argument("user", help="SSH 用户名")
    p.add_argument("password", help="SSH 密码")
    p.add_argument("--node-port", type=int, default=32688, help="AI 服务 NodePort（默认 32688，特殊端口减少冲突）")
    p.add_argument("--grafana-port", type=int, default=32630, help="Grafana NodePort（默认 32630）")
    p.add_argument("--prometheus-url", default="http://prometheus.monitoring.svc:9090",
                   help="Prometheus 集群内地址")
    p.add_argument("--image", default="ai-analyzer:latest", help="镜像名称（默认 ai-analyzer:latest）")
    p.add_argument("--base-image", default=DEFAULT_BASE_IMAGE,
                   help="nerdctl 构建用的基础镜像（须含 python3+pip）")
    p.add_argument("--pip-index", default=DEFAULT_PIP_INDEX, help="pip 依赖源")
    p.add_argument("--node-name", default="",
                   help="把 AI 助手用 nodeSelector 钉在该 k8s 节点名上。"
                        "镜像只导入了本节点，且 /app/config 是 hostPath 持久化，"
                        "多节点集群下不钉会在别的节点 ImagePullBackOff + 丢配置")
    return p.parse_args()


def run(ssh, cmd, timeout=120, stdin_data=None):
    si, so, se = ssh.exec_command(cmd, timeout=timeout)
    if stdin_data is not None:
        si.write(stdin_data)
        si.channel.shutdown_write()
    out = so.read().decode("utf-8", errors="replace").strip()
    err = se.read().decode("utf-8", errors="replace").strip()
    return out if out else err


def upload_dir(ssh, local_dir, remote_dir):
    """递归上传目录（SFTP）"""
    sftp = ssh.open_sftp()
    try:
        sftp.mkdir(remote_dir)
    except IOError:
        pass
    for root, dirs, files in os.walk(local_dir):
        rel = os.path.relpath(root, local_dir)
        dirs[:] = [d for d in dirs if d not in EXCLUDE_DIRS]
        rdir = remote_dir if rel == "." else f"{remote_dir}/{rel.replace(os.sep, '/')}"
        if rel != ".":
            try:
                sftp.mkdir(rdir)
            except IOError:
                pass
        for f in files:
            if f in EXCLUDE_FILES or f.endswith(".pyc"):
                continue
            sftp.put(os.path.join(root, f), f"{rdir}/{f}")
    sftp.close()
    print("  [OK] 源码已上传到", remote_dir)


def put_into_container(ssh, local_path, remote_path):
    """通过 exec + stdin 将文件写入构建容器（避免 nerdctl cp 兼容性问题）"""
    with open(local_path, "rb") as f:
        data = f.read()
    return run(ssh, f'nerdctl -n k8s.io exec -i ai-build sh -c "mkdir -p /app && cat > {remote_path}"',
               stdin_data=data)


def build_with_docker(ssh, args):
    """服务器 docker 构建"""
    remote_ctr = run(ssh, "command -v ctr")
    print("  [1] 使用服务器 docker 构建镜像 ...")
    r = run(ssh, f"cd {REMOTE_DIR} && docker build -t {args.image} .", timeout=900)
    if "Successfully" not in r and "Writing image" not in r:
        print(f"  [ERROR] 构建失败: {r}")
        return False
    if remote_ctr:
        print("  [2] 导入镜像到 containerd (ctr) ...")
        print(run(ssh, f"docker save {args.image} | ctr -n k8s.io images import -", timeout=900))
    return True


def build_with_nerdctl(ssh, args):
    """服务器 nerdctl 构建（run + exec + commit，无 docker/buildkit 也可用）"""
    # 基础镜像自动适配：节点可能预置了其他版本的 diting 镜像（如 x86_64-20260520.../diting），
    # 默认版本不存在时，找到节点已有的 diting 镜像并打 tag 为默认名，避免尝试外网拉取
    base_short = args.base_image.rsplit('/', 1)[-1]
    check = run(ssh, f"nerdctl -n k8s.io image inspect {args.base_image} >/dev/null 2>&1 && echo EXISTS || echo MISSING")
    if "MISSING" in check:
        candidates = run(ssh, "nerdctl -n k8s.io images --format '{{.Repository}}:{{.Tag}}' "
                              "| grep -E '/diting:' | head -1")
        if not candidates:
            print(f"  [ERROR] 节点无基础镜像 {base_short}，且找不到可用的 diting 镜像")
            return False
        found = candidates.splitlines()[0].strip()
        print(f"  [0] 节点无 {base_short}，使用已有镜像 {found} 打 tag ...")
        r = run(ssh, f"nerdctl -n k8s.io tag {found} {args.base_image}")
        if r and "error" in r.lower():
            print(f"  [ERROR] 打 tag 失败: {r[:300]}")
            return False

    print(f"  [1] 启动构建容器 (基于 {base_short}) ...")
    run_out = run(ssh, f"nerdctl -n k8s.io rm -f ai-build 2>/dev/null; "
                       f"nerdctl -n k8s.io run -d --name ai-build --entrypoint sleep {args.base_image} infinity")
    # 等待容器真正就绪（nerdctl run -d 后 containerd 可能需要几秒初始化）
    container_ready = False
    for wait_i in range(6):
        inspect = run(ssh, "nerdctl -n k8s.io inspect ai-build >/dev/null 2>&1 && echo OK || echo FAIL")
        if "OK" in inspect:
            container_ready = True
            break
        if wait_i == 0 and ("FATA" in (run_out or "") or "Error" in (run_out or "")):
            # 首次就明确失败（如镜像不存在），不再等待
            break
        print(f"    等待容器就绪 ... ({wait_i + 1}/6)")
        time.sleep(3)
    if not container_ready:
        # CNI bridge 插件缺失时，回退到 --network=host（不需要 CNI）
        if run_out and "CNI" in run_out:
            print("  [INFO] 检测到 CNI 插件缺失，尝试 --network=host 模式 ...")
            run_out = run(ssh, f"nerdctl -n k8s.io rm -f ai-build 2>/dev/null; "
                               f"nerdctl -n k8s.io run -d --network host --name ai-build --entrypoint sleep {args.base_image} infinity")
            for wait_i in range(6):
                inspect = run(ssh, "nerdctl -n k8s.io inspect ai-build >/dev/null 2>&1 && echo OK || echo FAIL")
                if "OK" in inspect:
                    container_ready = True
                    break
                print(f"    等待容器就绪 (host 模式) ... ({wait_i + 1}/6)")
                time.sleep(3)
        if not container_ready:
            print(f"  [ERROR] 启动构建容器失败，容器未创建: {run_out[:300] if run_out else '(无输出)'}")
            return False

    print("  [2] 写入源码到容器 ...")
    for f in ("app.py", "dashboard.html", "requirements.txt"):
        r = put_into_container(ssh, os.path.join(AI_SERVICE_DIR, f), f"/app/{f}")
        print(f"    {f}: {'OK' if not r else r[:200]}")
    
    # 上传 Grafana 仪表盘 JSON（用于构建指标目录）
    print("  [2.1] 写入 Grafana 仪表盘配置 ...")
    # 创建 k8s 子目录
    run(ssh, "nerdctl -n k8s.io exec ai-build mkdir -p /app/k8s")
    # 上传 k8s/dashboard.json
    r = put_into_container(ssh, os.path.join(AI_SERVICE_DIR, "k8s", "dashboard.json"), "/app/k8s/dashboard.json")
    print(f"    k8s/dashboard.json: {'OK' if not r else r[:200]}")
    # 上传 apisix_dashboard_current.json（在上级目录）
    r = put_into_container(ssh, os.path.join(BASE_DIR, "apisix_dashboard_current.json"), "/app/apisix_dashboard_current.json")
    print(f"    apisix_dashboard_current.json: {'OK' if not r else r[:200]}")

    print(f"  [3] 容器内安装 Python 依赖 (源: {args.pip_index}) ...")
    r = run(ssh, f"nerdctl -n k8s.io exec ai-build pip3 install --no-cache-dir -r /app/requirements.txt "
                 f"-i {args.pip_index} --trusted-host mirrors.sangfor.com 2>&1 | tail -4", timeout=900)
    if "Successfully installed" not in r:
        print(f"  [WARN] pip 安装可能失败: {r[:300]}")
    else:
        print(f"  {r.splitlines()[-1][:200]}")

    print("  [4] commit 镜像 ...")
    r = run(ssh, f"nerdctl -n k8s.io commit "
                 "--change 'CMD [\"/bin/sh\",\"-c\",\"cd /app && exec uvicorn app:app --host 0.0.0.0 --port 8080\"]' "
                 f"ai-build {args.image} && nerdctl -n k8s.io rm -f ai-build && echo COMMIT_OK")
    if "COMMIT_OK" not in r:
        print(f"  [ERROR] commit 失败: {r}")
        return False
    print(f"  [OK] 镜像 {args.image} 已构建")
    return True


def build_with_local_docker(ssh, args):
    """本机 docker 构建 + 上传导入"""
    remote_ctr = run(ssh, "command -v ctr")
    print("  [1] 使用本机 docker 构建镜像 ...")
    r = subprocess.run(["docker", "build", "-t", args.image, AI_SERVICE_DIR],
                       capture_output=True, text=True, timeout=900)
    if r.returncode != 0:
        print(f"  [ERROR] 本机构建失败: {r.stderr[-500:]}")
        return False
    tar_path = os.path.join(BASE_DIR, "ai-analyzer.tar")
    print("  [2] 导出并上传镜像 ...")
    r = subprocess.run(["docker", "save", "-o", tar_path, args.image],
                       capture_output=True, text=True, timeout=900)
    if r.returncode != 0:
        print(f"  [ERROR] docker save 失败: {r.stderr[-500:]}")
        return False
    sftp = ssh.open_sftp()
    sftp.put(tar_path, "/tmp/ai-analyzer.tar")
    sftp.close()
    os.remove(tar_path)
    if remote_ctr:
        print(run(ssh, "ctr -n k8s.io images import /tmp/ai-analyzer.tar", timeout=900))
    else:
        print(run(ssh, "docker load -i /tmp/ai-analyzer.tar", timeout=900))
    return True


def build_image(ssh, args):
    """自动选择构建方式：服务器 docker -> 服务器 nerdctl -> 本机 docker"""
    if run(ssh, "command -v docker"):
        if build_with_docker(ssh, args):
            return True
    if run(ssh, "command -v nerdctl"):
        print("  服务器无 docker，使用 nerdctl 构建 ...")
        if build_with_nerdctl(ssh, args):
            return True
    # 检查本机是否有 docker（Windows 可能未安装，直接调用会 FileNotFoundError）
    try:
        local_docker = subprocess.run(["docker", "version"], capture_output=True, text=True)
        if local_docker.returncode == 0:
            print("  服务器无 docker/nerdctl，使用本机 docker 构建 ...")
            if build_with_local_docker(ssh, args):
                return True
    except FileNotFoundError:
        print("  本机未安装 docker，跳过本机构建")
    except Exception as e:
        print(f"  本机 docker 检查异常: {e}")
    print("  [ERROR] 服务器无 docker/nerdctl，本机也无 docker，无法构建镜像。")
    return False


def gen_deployment(args):
    """基于模板生成部署 yaml（替换 NodePort / Prometheus / Grafana 地址，可选钉节点）"""
    with open(DEPLOY_TEMPLATE, encoding="utf-8") as f:
        content = f.read()
    content = re.sub(r"nodePort: \d+", f"nodePort: {args.node_port}", content)
    content = re.sub(r"image: [^\s]+", f"image: {args.image}", content)
    content = re.sub(
        r'(name: PROMETHEUS_URL\n\s+value: )"[^"]*"',
        lambda m: f'{m.group(1)}"{args.prometheus_url}"',
        content
    )
    content = re.sub(
        r'(name: GRAFANA_PORT\n\s+value: )"\d+"',
        lambda m: f'{m.group(1)}"{args.grafana_port}"',
        content
    )

    # 钉节点：插在 Pod spec 的 containers 之前（与 containers 同级，缩进 6 空格）
    # 原因：镜像只 import 到本节点的 containerd，且 /app/config 是 hostPath；
    # 不钉的话 Pod 可能被调度到别的节点 → ImagePullBackOff + LLM 配置丢失。
    node_name = getattr(args, "node_name", "") or ""
    if node_name:
        nl = "\r\n" if "\r\n" in content else "\n"
        block = (f"{nl}      nodeSelector:{nl}"
                 f"        kubernetes.io/hostname: {node_name}")
        content, n = re.subn(rf"{re.escape(nl)}      containers:", block + rf"{nl}      containers:",
                             content, count=1)
        if n:
            print(f"  [OK] 已为 AI 助手加 nodeSelector: kubernetes.io/hostname={node_name}")
        else:
            print("  [WARN] 未找到 containers 锚点，nodeSelector 未注入（模板可能已改动）")
    return content


def main(args=None):
    """args 为 None 时从命令行解析；也可由一键部署脚本直接传入配置对象"""
    if args is None:
        args = parse_args()

    print(f"[1/8] 连接服务器 {args.user}@{args.host}:{args.ssh_port} ...")
    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    ssh.connect(args.host, port=args.ssh_port, username=args.user, password=args.password,
                timeout=60, banner_timeout=60, auth_timeout=60)
    print("  [OK] SSH 连接成功\n")

    print("[2/8] 环境检查 ...")
    r = run(ssh, "kubectl version --client --short 2>/dev/null || kubectl version --client 2>/dev/null | head -1")
    print(f"  kubectl: {r}")
    r = run(ssh, "kubectl get nodes --no-headers | wc -l")
    print(f"  节点数: {r}")
    docker = run(ssh, "command -v docker") or "无"
    nerdctl = run(ssh, "command -v nerdctl") or "无"
    print(f"  构建工具: docker={docker.split('/')[-1]}, nerdctl={nerdctl.split('/')[-1]}\n")

    print("[3/8] 创建 monitoring namespace（如不存在）...")
    r = run(ssh, "kubectl create namespace monitoring --dry-run=client -o yaml | kubectl apply -f -")
    print(f"  {r}\n")

    print("[4/8] 上传 AI 服务源码 ...")
    upload_dir(ssh, AI_SERVICE_DIR, REMOTE_DIR)
    print()

    print("[5/8] 构建并导入镜像 ...")
    if not build_image(ssh, args):
        ssh.close()
        sys.exit(1)
    print()

    print("[6/8] 生成并应用部署配置 ...")
    yaml_content = gen_deployment(args)
    sftp = ssh.open_sftp()
    with sftp.file(f"{REMOTE_DIR}/deployment.yaml", "w") as f:
        f.write(yaml_content)
    sftp.close()
    r = run(ssh, f"kubectl apply -f {REMOTE_DIR}/deployment.yaml")
    print(f"  {r}")

    # 强制重启 Pod 以加载新镜像（imagePullPolicy=IfNotPresent 下，
    # 即使镜像内容已更新，tag 不变时 K8S 不会自动重启 Pod）
    print("  强制重启 AI 助手 Pod ...")
    r = run(ssh, "kubectl rollout restart deployment/ai-analyzer -n monitoring")
    print(f"  {r}")

    print("[7/8] 等待服务就绪 ...")
    r = run(ssh, "kubectl rollout status deployment/ai-analyzer -n monitoring --timeout=240s", timeout=300)
    print(f"  {r}")

    print("[8/8] 验证服务 ...")
    ok = False
    for i in range(6):
        r = run(ssh, f"curl -s http://localhost:{args.node_port}/api/health")
        if '"ok"' in r:
            print(f"  [OK] AI 服务已就绪: {r}")
            ok = True
            break
        print(f"  等待服务响应 ... ({i + 1}/6)  {r[:100]}")
        time.sleep(8)
    if not ok:
        print("  [WARN] 服务未就绪，请检查: kubectl get pods -n monitoring")

    print()
    print("=" * 66)
    print("  AI 服务部署完成!")
    print("=" * 66)
    print(f"  AI 服务:     http://{args.host}:{args.node_port}")
    print(f"  Grafana:     http://{args.host}:{args.grafana_port}  (admin/admin123)")
    print(f"  Prometheus:  {args.prometheus_url}")
    print()
    print("  使用说明:")
    print(f"  1. 打开 http://{args.host}:{args.node_port} 使用 AI 监控助手")
    print(f"  2. 点击右上角「设置」配置 LLM（OpenAI 或 Anthropic 协议）")
    print(f"  3. 点击「Grafana」跳转到 Grafana 仪表盘")
    print()
    print("  其他服务器部署: python deploy-ai.py <IP> <SSH端口> <用户名> <密码> "
          f"--node-port {args.node_port} --grafana-port {args.grafana_port} "
          f"--prometheus-url {args.prometheus_url}")
    print("=" * 66)

    ssh.close()
    print("\n[OK] 全部完成")


if __name__ == "__main__":
    main()
