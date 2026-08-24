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

import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Generator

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
    host: str,
    port: str = "22345",
    user: str = "root",
    password: str = "adminsangfornetwork",
) -> Generator[dict, None, None]:
    """主部署生成器：subprocess 运行 deploy_all.py，逐行流式输出日志事件。"""
    yield {"level": "INFO", "message": "=" * 50}
    yield {"level": "INFO", "message": "  K8S 监控注入工具（监控栈 + AI 助手）"}
    yield {"level": "INFO", "message": "=" * 50}
    yield {"level": "INFO", "message": f"目标服务器: {host}:{port}"}
    yield {"level": "INFO", "message": f"SSH 用户:   {user}"}
    yield {"level": "INFO", "message": "部署内容: Prometheus + Node Exporter + Grafana + kube-state-metrics + AI 监控助手"}

    if not SCRIPT.exists():
        yield {"level": "ERROR", "message": f"部署脚本不存在: {SCRIPT}"}
        yield {"level": "END", "code": 1, "message": "部署失败"}
        return

    yield {"level": "INFO", "message": f"启动部署脚本: {SCRIPT.name} ..."}

    env = dict(os.environ)
    env.update({"PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"})

    try:
        proc = subprocess.Popen(
            [sys.executable, "-u", str(SCRIPT), host, str(port), user, password],
            cwd=str(TOOL_DIR),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
            bufsize=1,
        )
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
    yield {"level": "INFO", "message": "=" * 50}
    if ok:
        yield {"level": "DONE", "message": "监控注入完成"}
        yield {"level": "END", "code": 0, "message": "部署完成"}
    else:
        yield {"level": "ERROR", "message": f"部署脚本退出码: {proc.returncode}"}
        yield {"level": "END", "code": 1, "message": "部署失败"}


# ==================== CLI 入口 (调试用) ====================
def main():
    if len(sys.argv) < 2:
        print("用法: python3 k8s_monitor_deploy.py <host> [port] [user] [password]", flush=True)
        sys.exit(1)
    host = sys.argv[1]
    port = sys.argv[2] if len(sys.argv) > 2 else "22345"
    user = sys.argv[3] if len(sys.argv) > 3 else "root"
    password = sys.argv[4] if len(sys.argv) > 4 else "adminsangfornetwork"
    for event in deploy_k8s_monitor(host, port, user, password):
        print(event, flush=True)


if __name__ == "__main__":
    main()
