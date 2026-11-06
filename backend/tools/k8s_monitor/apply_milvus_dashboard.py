#!/usr/bin/env python3
"""只应用「Milvus 检索性能」监控增量，不重跑整个监控栈。

做三件事（幂等，可重复执行）:
  1. 往 monitoring/prometheus-config 追加 milvus-pods 抓取 job（milvus-* Pod 的 :9091/metrics）
     并 rollout restart prometheus
  2. 往 monitoring/grafana-dashboards 注入 milvus-retrieval.json（uid=milvus-retrieval）
     并重启 grafana pod 让 provisioning 立即加载
  3. 校验：prometheus target 是否 up、milvus_* 指标是否已入库

用法（与 deploy_all.py 一致）:
  python apply_milvus_dashboard.py <服务器IP> <SSH端口> <用户名> <密码>
  python apply_milvus_dashboard.py --payload-stdin     # 凭据走 stdin JSON，避免进 ps

前置：Prometheus/Grafana 已由 deploy_all.py 部署；集群里 Milvus 在 default 命名空间，
metrics 端口 9091（Milvus 默认开启 metrics.enable=true）。
"""
import json
import os
import sys
import time

import paramiko
import yaml

HERE = os.path.dirname(os.path.abspath(__file__))
DASHBOARD_PATH = os.path.join(HERE, "milvus_retrieval_dashboard.json")
DASHBOARD_KEY = "milvus-retrieval.json"
JOB_NAME = "milvus-pods"
PROM_NODEPORT = 32690
GRAFANA_NODEPORT = 32630

# 与 deploy_all.py 的 kubernetes-pods job 同样的语义：默认命名空间里的 milvus-* 组件
MILVUS_JOB = {
    "job_name": JOB_NAME,
    "metrics_path": "/metrics",
    "scrape_interval": "15s",
    "kubernetes_sd_configs": [{"role": "pod", "namespaces": {"names": ["default"]}}],
    "relabel_configs": [
        {
            "source_labels": ["__meta_kubernetes_pod_name"],
            "action": "keep",
            "regex": "milvus-(proxy|querynode|datanode|indexnode|rootcoord|querycoord|datacoord|mixcoord|streamingnode).*",
        },
        {
            "source_labels": ["__meta_kubernetes_pod_ip"],
            "action": "replace",
            "regex": "(.+)",
            "replacement": "$1:9091",
            "target_label": "__address__",
        },
        {
            "source_labels": ["__meta_kubernetes_pod_name"],
            "action": "replace",
            "target_label": "milvus_pod",
        },
        {
            "source_labels": ["__meta_kubernetes_pod_name"],
            "action": "replace",
            "regex": "milvus-([a-z]+).*",
            "target_label": "milvus_role",
        },
        {
            "source_labels": ["__meta_kubernetes_namespace"],
            "action": "replace",
            "target_label": "kubernetes_namespace",
        },
    ],
}


def parse_creds():
    argv = [a for a in sys.argv[1:] if not a.startswith("--")]
    if "--payload-stdin" in sys.argv:
        payload = json.loads(sys.stdin.read() or "{}")
        nodes = [n for n in (payload.get("nodes") or []) if str(n.get("host", "")).strip()]
        if not nodes:
            sys.exit("[ERROR] --payload-stdin 载荷里没有任何有效节点")
        n = nodes[0]
        return str(n["host"]), str(n.get("port") or "22"), str(n.get("user") or "root"), str(n.get("password") or "")
    if len(argv) < 4:
        sys.exit("用法: python apply_milvus_dashboard.py <服务器IP> <SSH端口> <用户名> <密码>")
    return argv[0], str(argv[1]), argv[2], argv[3]


def main():
    host, port, user, password = parse_creds()
    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    ssh.connect(host, port=int(port), username=user, password=password,
                timeout=60, banner_timeout=60, auth_timeout=60)

    def run(cmd, timeout=90):
        _, so, se = ssh.exec_command(cmd, timeout=timeout)
        out = so.read().decode("utf-8", "replace").strip()
        err = se.read().decode("utf-8", "replace").strip()
        return out or err

    def apply_yaml(text, label):
        path = f"/tmp/{label}.yaml"
        sftp = ssh.open_sftp()
        with sftp.file(path, "w") as f:
            f.write(text)
        sftp.close()
        return run(f"kubectl apply -f {path}")

    # ---------- 1. Prometheus 抓取 job ----------
    print("[1/3] 检查 Prometheus 抓取配置 ...")
    cur = run("kubectl get configmap prometheus-config -n monitoring -o jsonpath='{.data.prometheus\\.yml}'")
    cur = cur.strip("'")
    if not cur or "Error" in cur[:40]:
        sys.exit(f"[ERROR] 读不到 prometheus-config（monitoring 命名空间是否已部署）: {cur[:200]}")

    if JOB_NAME in cur:
        print(f"  prometheus-config 已包含 {JOB_NAME}，跳过")
    else:
        cfg = yaml.safe_load(cur)
        cfg.setdefault("scrape_configs", []).append(MILVUS_JOB)
        new_cfg = yaml.safe_dump(cfg, allow_unicode=True, sort_keys=False, default_flow_style=False)
        path = "/tmp/prometheus.yml"
        sftp = ssh.open_sftp()
        with sftp.file(path, "w") as f:
            f.write(new_cfg)
        sftp.close()
        print("  " + run("kubectl create configmap prometheus-config -n monitoring "
                         "--from-file=prometheus.yml=/tmp/prometheus.yml --dry-run=client -o yaml "
                         "| kubectl apply -f -"))
        print("  " + run("kubectl rollout restart deployment prometheus -n monitoring"))
        run("kubectl rollout status deployment prometheus -n monitoring --timeout=180s")
        print("  Prometheus 已重启")

    # ---------- 2. Grafana 大盘 ----------
    print("[2/3] 注入 Grafana 大盘 ...")
    with open(DASHBOARD_PATH, encoding="utf-8") as f:
        dashboard = json.load(f)
    cm_yaml = run("kubectl get configmap grafana-dashboards -n monitoring -o yaml")
    if not cm_yaml or "Error" in cm_yaml[:40]:
        sys.exit(f"[ERROR] 读不到 grafana-dashboards: {cm_yaml[:200]}")
    cm = yaml.safe_load(cm_yaml)
    data = cm.setdefault("data", {})
    new_value = json.dumps(dashboard, ensure_ascii=False, indent=2)
    already = data.get(DASHBOARD_KEY) == new_value
    if already:
        print(f"  grafana-dashboards 已是最新 {DASHBOARD_KEY}，跳过")
    else:
        data[DASHBOARD_KEY] = new_value
        # 从集群 get 出来的对象带着只读字段，原样 apply 会冲突，清掉再提交
        for key in ("resourceVersion", "uid", "generation", "creationTimestamp",
                    "managedFields", "selfLink", "annotations"):
            cm.get("metadata", {}).pop(key, None)
        cm.pop("status", None)
        print("  " + apply_yaml(yaml.safe_dump(cm, allow_unicode=True, sort_keys=False), "grafana-dashboards"))
        print("  " + run("kubectl rollout restart deployment grafana -n monitoring"))
        run("kubectl rollout status deployment grafana -n monitoring --timeout=180s")
        print("  Grafana 已重启")

    # ---------- 3. 校验 ----------
    print("[3/3] 校验（最长等 90s）...")
    targets_ok = 0
    for _ in range(9):
        time.sleep(10)
        up = run(f"curl -s 'http://localhost:{PROM_NODEPORT}/api/v1/targets?state=active' "
                 "| python3 -c \"import json,sys;d=json.load(sys.stdin);"
                 f"print(sum(1 for t in d['data']['activeTargets'] "
                 f"if t['labels'].get('job')=='{JOB_NAME}' and t['health']=='up'))\" 2>/dev/null")
        series = run(f"curl -s 'http://localhost:{PROM_NODEPORT}/api/v1/query?query=count(milvus_proxy_sq_latency_count)' "
                     "| python3 -c \"import json,sys;d=json.load(sys.stdin);"
                     "r=d['data']['result'];print(int(float(r[0]['value'][1])) if r else 0)\" 2>/dev/null")
        print(f"  milvus-pods targets up={up or '?'}  已入库 metric 数={series or '?'}")
        if (up or "").isdigit() and int(up) > 0 and (series or "").isdigit() and int(series) > 0:
            targets_ok = int(up)
            break
        if _ == 8:
            sample = run(f"curl -s 'http://localhost:{PROM_NODEPORT}/api/v1/label/__name__/values' "
                         "| python3 -c \"import json,sys;d=json.load(sys.stdin);"
                         "print(','.join([n for n in d['data'] if n.startswith('milvus_proxy_sq')][:8]) or '无 milvus_* 指标')\" 2>/dev/null")
            print(f"  [WARN] 指标仍未入库（现有 milvus_proxy_sq* 指标: {sample}）。排查顺序：")
            print("         1) kubectl get pods -n default | grep milvus  → Pod 是否带 9091 端口 / metrics.enable 是否为 false")
            print(f"         2) curl -s http://localhost:{PROM_NODEPORT}/api/v1/targets  → 看 milvus-pods 的 lastError")
            print("         3) 若 Milvus 不在 default 命名空间，改 job 的 namespaces/relabel 后重跑本脚本")
            sys.exit(1)

    health = run(f"curl -s -o /dev/null -w '%{{http_code}}' -u admin:admin123 "
                 f"http://localhost:{GRAFANA_NODEPORT}/api/health")
    print(f"\n[OK] 抓取正常（{targets_ok} 个 target up），Grafana /api/health={health}")
    print(f"     大盘: http://{host}:{GRAFANA_NODEPORT}/d/milvus-retrieval")
    print("     （Grafana 首次加载 provisioning 可能有 30s 延迟，刷新即可）")


if __name__ == "__main__":
    main()
