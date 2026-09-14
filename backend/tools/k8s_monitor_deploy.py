#!/usr/bin/env python3
"""
K8S 监控注入工具（复用 k8s-monitor-deploy 的 deploy_all.py / deploy-ai.py）

功能：SSH 到目标环境，一键部署 Prometheus + Grafana + kube-state-metrics + AI 监控助手，
并把部署日志以生成器事件（dict）形式流式输出，供 FastAPI SSE 接口实时回显。

事件格式（与 fastgpt_deploy.py 保持一致）:
  {"level": "INFO"|"WARN"|"ERROR", "message": "..."}
  {"level": "RESULT", "urls": {"ai": "...", "grafana": "...", "prometheus": "..."}}
  {"level": "END", "code": 0|1, "message": "部署完成|部署失败"}
"""

import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Generator, Optional

TOOL_DIR = Path(__file__).parent / "k8s_monitor"
SCRIPT = TOOL_DIR / "deploy_all.py"

# 行内容 -> 事件级别（注意顺序："可能失败"应先于"失败"判断）
_ERROR_HINTS = ("[error]", "failed", "fatal", " 失败", "错误", "exception", "traceback")
_WARN_HINTS = ("[warn]", "warn", "警告", "可能失败")

# 地址解析：行关键词 -> urls 字段
_URL_HINTS = (
    ("ai", ("ai 监控助手", "ai 服务", "ai 助手")),
    ("grafana", ("grafana",)),
    ("prometheus", ("prometheus",)),
)


def _inject_llm_config(ai_url: str, llm_config: dict) -> Optional[str]:
    """部署完成后调用 AI 助手的 /api/config/llm 接口注入 LLM 配置。

    返回成功描述或 None（失败）。
    """
    import urllib.request
    import urllib.error

    url = ai_url.rstrip("/") + "/api/config/llm"
    payload = {
        "provider": "openai",
        "endpoint": llm_config.get("endpoint", ""),
        "model": llm_config.get("model", ""),
        "api_key": llm_config.get("api_key", ""),
        "temperature": 0.7,
    }
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url, data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            return f"模型={llm_config.get('model', '')} 端点={llm_config.get('endpoint', '')}"
    except Exception as e:
        print(f"  [WARN] LLM 配置注入失败: {e}")
        return None


def _classify(line: str) -> str:
    low = line.lower()
    # 先判 WARN（含"可能失败"等不确定提示），再判 ERROR
    if any(h in low for h in _WARN_HINTS):
        return "WARN"
    if any(h in low for h in _ERROR_HINTS):
        return "ERROR"
    return "INFO"


def _extract_url(line: str) -> str | None:
    """提取形如 http://IP:port 的地址（排除 prometheus.monitoring.svc 集群内地址）"""
    m = re.search(r"http://[\d.]+:\d+", line)
    return m.group(0) if m else None


def deploy_k8s_monitor(
    nodes: list[dict] | str,
    access_ip: str = "",
    llm_config: Optional[dict] = None,
    port: str = "22345",
    user: str = "root",
    password: str = "adminsangfornetwork",
) -> Generator[dict, None, None]:
    """主部署生成器：subprocess 运行 deploy_all.py，逐行流式输出日志事件。

    nodes:      节点列表 [{"host","port","user","password"}, ...]，第一个为入口节点。
                也接受单个 IP 字符串（等价于单节点，兼容旧调用）。
    access_ip:  回显访问地址用的 IP；留空则由 deploy_all.py 取第一个节点。
    llm_config: 可选 LLM 配置 {"endpoint": ..., "model": ..., "api_key": ...}
                部署完成后自动注入到 AI 助手。

    节点凭据通过 stdin 以 JSON 传给子进程，不再走 argv —— argv 会暴露在后端主机的
    ps 输出里，多节点下会有多个明文密码。
    """
    if isinstance(nodes, str):
        nodes = [{"host": nodes, "port": port, "user": user, "password": password}]
    nodes = [
        {
            "host": str(n.get("host", "")).strip(),
            "port": str(n.get("port") or "22345"),
            "user": str(n.get("user") or "root"),
            "password": str(n.get("password") or ""),
        }
        for n in nodes
    ]
    nodes = [n for n in nodes if n["host"]]
    if not nodes:
        yield {"level": "ERROR", "message": "未提供任何节点 IP"}
        yield {"level": "END", "code": 1, "message": "部署失败"}
        return
    entry = nodes[0]

    yield {"level": "INFO", "message": "=" * 50}
    yield {"level": "INFO", "message": "  K8S 监控注入工具（监控栈 + AI 助手）"}
    yield {"level": "INFO", "message": "=" * 50}
    yield {"level": "INFO", "message": f"目标节点数: {len(nodes)}"}
    for i, n in enumerate(nodes, 1):
        tag = "  （入口节点，kubectl 在此执行）" if i == 1 else ""
        yield {"level": "INFO", "message": f"  节点{i}: {n['host']}:{n['port']}  user={n['user']}{tag}"}
    if access_ip:
        yield {"level": "INFO", "message": f"访问 IP:    {access_ip}"}
    yield {"level": "INFO", "message": "部署内容: Prometheus + Node Exporter + Grafana + kube-state-metrics + AI 监控助手"}

    if not SCRIPT.exists():
        yield {"level": "ERROR", "message": f"部署脚本不存在: {SCRIPT}"}
        yield {"level": "END", "code": 1, "message": "部署失败"}
        return

    yield {"level": "INFO", "message": f"启动部署脚本: {SCRIPT.name} ..."}

    env = dict(os.environ)
    env.update({"PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"})

    payload = json.dumps({"nodes": nodes, "access_ip": access_ip or ""}, ensure_ascii=False)
    try:
        proc = subprocess.Popen(
            [sys.executable, "-u", str(SCRIPT), "--payload-stdin"],
            cwd=str(TOOL_DIR),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
            bufsize=1,
        )
        # 载荷很小（< 1KB），直接写入并关闭，不会撑满管道缓冲
        proc.stdin.write(payload)
        proc.stdin.close()
    except Exception as e:
        yield {"level": "ERROR", "message": f"启动部署脚本失败: {e}"}
        yield {"level": "END", "code": 1, "message": "部署失败"}
        return

    urls: dict = {}
    try:
        assert proc.stdout is not None
        for raw in proc.stdout:
            line = raw.rstrip("\r\n")
            if not line.strip():
                continue
            yield {"level": _classify(line), "message": line}

            url = _extract_url(line)
            if url:
                for key, hints in _URL_HINTS:
                    if any(h in line.lower() for h in hints) and key not in urls:
                        urls[key] = url
                        break
    finally:
        proc.wait()

    ok = proc.returncode == 0
    if urls:
        yield {"level": "RESULT", "urls": urls}

    # 部署成功后注入 LLM 配置到 AI 助手
    if ok and llm_config and urls.get("ai"):
        yield {"level": "INFO", "message": "正在注入 LLM 配置到 AI 助手 ..."}
        inject_result = _inject_llm_config(urls["ai"], llm_config)
        if inject_result:
            yield {"level": "INFO", "message": f"  [OK] LLM 配置已注入: {inject_result}"}
        else:
            yield {"level": "WARN", "message": "  [WARN] LLM 配置注入失败，可稍后在 AI 助手「设置」中手动配置"}

    yield {"level": "INFO", "message": "=" * 50}
    if ok:
        yield {"level": "DONE", "message": "监控注入完成"}
        yield {"level": "END", "code": 0, "message": "部署完成"}
    else:
        yield {"level": "ERROR", "message": f"部署脚本退出码: {proc.returncode}"}
        yield {"level": "END", "code": 1, "message": "部署失败"}


# ==================== CLI 入口 (调试用) ====================
def main():
    argv = sys.argv[1:]
    if not argv:
        print(
            "用法:\n"
            "  单节点: python3 k8s_monitor_deploy.py <host> [port] [user] [password]\n"
            "  多节点: python3 k8s_monitor_deploy.py --nodes "
            "'[{\"host\":\"10.0.0.1\",\"password\":\"p1\"},{\"host\":\"10.0.0.2\",\"password\":\"p2\"}]' "
            "[--access-ip 10.0.0.1]",
            flush=True,
        )
        sys.exit(1)

    if argv[0] == "--nodes":
        if len(argv) < 2:
            print("--nodes 需要一个 JSON 数组参数", flush=True)
            sys.exit(1)
        nodes = json.loads(argv[1])
        access_ip = ""
        if "--access-ip" in argv:
            access_ip = argv[argv.index("--access-ip") + 1]
    else:
        host = argv[0]
        port = argv[1] if len(argv) > 1 else "22345"
        user = argv[2] if len(argv) > 2 else "root"
        password = argv[3] if len(argv) > 3 else "adminsangfornetwork"
        nodes = [{"host": host, "port": port, "user": user, "password": password}]
        access_ip = ""

    for event in deploy_k8s_monitor(nodes, access_ip):
        print(event, flush=True)


if __name__ == "__main__":
    main()
