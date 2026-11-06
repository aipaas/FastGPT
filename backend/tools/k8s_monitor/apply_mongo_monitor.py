#!/usr/bin/env python3
"""只应用「MongoDB 中间件」监控增量，不重跑整个监控栈。

做四件事（幂等，可重复执行）:
  1. 从 default/mongodb-secret 生成 monitoring/mongo-exporter-uri（连接串，不落盘到日志/ps）
  2. 部署 monitoring/mongo-exporter（percona/mongodb_exporter，:9216）+ Service
  3. 往 monitoring/prometheus-config 追加 mongodb-exporter 抓取 job 并重启 Prometheus
  4. 往 monitoring/grafana-dashboards 注入 mongodb_overview_dashboard.json（uid=mongodb-overview）

用法（与 deploy_all.py 一致）:
  python apply_mongo_monitor.py <服务器IP> <SSH端口> <用户名> <密码>
  python apply_mongo_monitor.py --payload-stdin     # 凭据走 stdin JSON，避免进 ps

前置：deploy_all.py 已部署 Prometheus/Grafana；default 命名空间里有 FastGPT 的 MongoDB
（StatefulSet fastgpt-mongodb，Service fastgpt-mongodb:27017，副本集 rs0）。
凭据只从集群里的 default/mongodb-secret 读取，本脚本不接收、不打印任何账号密码。
"""
import json
import os
import sys
import time

import paramiko
import yaml

HERE = os.path.dirname(os.path.abspath(__file__))
EXPORTER_YAML = os.path.join(HERE, "mongo_exporter.yaml")
DASHBOARD_PATH = os.path.join(HERE, "mongodb_overview_dashboard.json")
DASHBOARD_KEY = "mongodb-overview.json"
JOB_NAME = "mongodb-exporter"
EXPORTER_SVC = "mongo-exporter.monitoring.svc.cluster.local:9216"
PROM_NODEPORT = 32690
GRAFANA_NODEPORT = 32630

MONGO_JOB = {
    "job_name": JOB_NAME,
    "metrics_path": "/metrics",
    "scrape_interval": "30s",
    # exporter 要现场查 serverStatus/dbStats，超时给宽一点，避免大库时偶发 context deadline
    "scrape_timeout": "20s",
    "static_configs": [{"targets": [EXPORTER_SVC]}],
}

# 从集群里的 Secret 拼连接串并直接建成新 Secret：账号密码只存在于远端进程内存与 k8s Secret 中
_URI_SCRIPT = r'''
set -e
python3 - <<'PY'
import base64, json, subprocess, urllib.parse
raw = subprocess.check_output(["kubectl", "get", "secret", "mongodb-secret",
                               "-n", "default", "-o", "json"])
d = json.loads(raw)["data"]
u = base64.b64decode(d["mongodb-username"]).decode()
p = base64.b64decode(d["mongodb-password"]).decode()
uri = "mongodb://%s:%s@fastgpt-mongodb.default.svc.cluster.local:27017/admin?authSource=admin" % (
    urllib.parse.quote(u, safe=""), urllib.parse.quote(p, safe=""))
with open("/tmp/mongo_uri.env", "w") as f:
    f.write("MONGODB_URI=%s\n" % uri)
PY
kubectl create secret generic mongo-exporter-uri -n monitoring \
  --from-env-file=/tmp/mongo_uri.env --dry-run=client -o yaml | kubectl apply -f -
rm -f /tmp/mongo_uri.env
'''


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
        sys.exit("用法: python apply_mongo_monitor.py <服务器IP> <SSH端口> <用户名> <密码>")
    return argv[0], str(argv[1]), argv[2], argv[3]


def main():
    host, port, user, password = parse_creds()
    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    ssh.connect(host, port=int(port), username=user, password=password,
                timeout=60, banner_timeout=60, auth_timeout=60)

    def run(cmd, timeout=120):
        _, so, se = ssh.exec_command(cmd, timeout=timeout)
        out = so.read().decode("utf-8", "replace").strip()
        err = se.read().decode("utf-8", "replace").strip()
        return out or err

    def upload(text, path):
        sftp = ssh.open_sftp()
        with sftp.file(path, "w") as f:
            f.write(text)
        sftp.close()

    # ---------- 0. 前置检查 ----------
    print("[0/4] 前置检查 ...")
    if "NotFound" in run("kubectl get secret mongodb-secret -n default -o name 2>&1"):
        sys.exit("[ERROR] default/mongodb-secret 不存在。本脚本依赖 FastGPT 的 MongoDB 已部署；"
                 "若 Mongo 在别的命名空间/别的 Secret，请改脚本里的来源。")
    print("  default/mongodb-secret 存在")

    # ---------- 1. 连接串 Secret ----------
    print("[1/4] 生成 monitoring/mongo-exporter-uri ...")
    got = run("kubectl get secret mongo-exporter-uri -n monitoring -o jsonpath='{.data.MONGODB_URI}' 2>/dev/null")
    if got and "Error" not in got[:40] and "NotFound" not in got:
        print("  已存在，跳过（如需轮换密码请先删除该 Secret 再重跑）")
    else:
        print("  " + run(_URI_SCRIPT))

    # ---------- 2. exporter ----------
    print("[2/4] 部署 mongo-exporter ...")
    with open(EXPORTER_YAML, encoding="utf-8") as f:
        upload(f.read(), "/tmp/mongo-exporter.yaml")
    print("  " + run("kubectl apply -f /tmp/mongo-exporter.yaml"))
    run("kubectl rollout status deployment mongo-exporter -n monitoring --timeout=180s")
    print("  " + run("kubectl get pods -n monitoring -l app=mongo-exporter "
                     "-o custom-columns=NAME:.metadata.name,READY:.status.containerStatuses[0].ready,"
                     "RESTARTS:.status.containerStatuses[0].restartCount,NODE:.spec.nodeName --no-headers"))
    up = run("kubectl exec -n monitoring deploy/mongo-exporter -- wget -qO- http://127.0.0.1:9216/metrics 2>/dev/null | grep -c '^mongodb_' || true")
    if not (up or "").strip().isdigit():
        print("  [WARN] 无法在容器内自检（distroless 镜像没有 shell/wget 属正常），继续由 Prometheus 校验")

    # ---------- 3. Prometheus 抓取 job ----------
    print("[3/4] 检查 Prometheus 抓取配置 ...")
    cur = run("kubectl get configmap prometheus-config -n monitoring -o jsonpath='{.data.prometheus\\.yml}'")
    cur = cur.strip("'")
    if not cur or "Error" in cur[:40]:
        sys.exit(f"[ERROR] 读不到 prometheus-config: {cur[:200]}")
    if JOB_NAME in cur:
        print(f"  prometheus-config 已包含 {JOB_NAME}，跳过")
    else:
        cfg = yaml.safe_load(cur)
        cfg.setdefault("scrape_configs", []).append(MONGO_JOB)
        new_cfg = yaml.safe_dump(cfg, allow_unicode=True, sort_keys=False, default_flow_style=False)
        upload(new_cfg, "/tmp/prometheus.yml")
        print("  " + run("kubectl create configmap prometheus-config -n monitoring "
                         "--from-file=prometheus.yml=/tmp/prometheus.yml --dry-run=client -o yaml "
                         "| kubectl apply -f -"))
        print("  " + run("kubectl rollout restart deployment prometheus -n monitoring"))
        run("kubectl rollout status deployment prometheus -n monitoring --timeout=180s")
        print("  Prometheus 已重启")

    # ---------- 4. Grafana 大盘 ----------
    print("[4/4] 注入 Grafana 大盘 ...")
    with open(DASHBOARD_PATH, encoding="utf-8") as f:
        dashboard = json.load(f)
    cm_yaml = run("kubectl get configmap grafana-dashboards -n monitoring -o yaml")
    if not cm_yaml or "Error" in cm_yaml[:40]:
        sys.exit(f"[ERROR] 读不到 grafana-dashboards: {cm_yaml[:200]}")
    cm = yaml.safe_load(cm_yaml)
    data = cm.setdefault("data", {})
    new_value = json.dumps(dashboard, ensure_ascii=False, indent=2)
    if data.get(DASHBOARD_KEY) == new_value:
        print(f"  grafana-dashboards 已是最新 {DASHBOARD_KEY}，跳过")
    else:
        data[DASHBOARD_KEY] = new_value
        for key in ("resourceVersion", "uid", "generation", "creationTimestamp",
                    "managedFields", "selfLink", "annotations"):
            cm.get("metadata", {}).pop(key, None)
        cm.pop("status", None)
        upload(yaml.safe_dump(cm, allow_unicode=True, sort_keys=False), "/tmp/grafana-dashboards.yaml")
        print("  " + run("kubectl apply -f /tmp/grafana-dashboards.yaml"))
        print("  " + run("kubectl rollout restart deployment grafana -n monitoring"))
        run("kubectl rollout status deployment grafana -n monitoring --timeout=180s")
        print("  Grafana 已重启")

    # ---------- 校验 ----------
    print("校验（最长等 90s）...")
    targets_up = 0
    for i in range(9):
        time.sleep(10)
        up = run(f"curl -s 'http://localhost:{PROM_NODEPORT}/api/v1/query?query=up%7Bjob%3D%22{JOB_NAME}%22%7D' "
                 "| python3 -c \"import json,sys;d=json.load(sys.stdin);"
                 "r=d['data']['result'];print(r[0]['value'][1] if r else 0)\" 2>/dev/null")
        series = run(f"curl -s 'http://localhost:{PROM_NODEPORT}/api/v1/query?query=count(%7B__name__%3D~%22mongodb_ss_.%2A%22%7D)' "
                     "| python3 -c \"import json,sys;d=json.load(sys.stdin);"
                     "r=d['data']['result'];print(int(float(r[0]['value'][1])) if r else 0)\" 2>/dev/null")
        print(f"  mongodb-exporter up={up or '?'}  mongodb_ss_* 序列数={series or '?'}")
        if (up or "") == "1" and (series or "").isdigit() and int(series) > 0:
            targets_up = 1
            break
        if i == 8:
            print("  [WARN] 指标仍未入库。排查顺序：")
            print("         1) kubectl logs -n monitoring deploy/mongo-exporter --tail=50  → 连接串/认证是否报错")
            print("         2) kubectl get secret mongo-exporter-uri -n monitoring  → key 是否为 MONGODB_URI")
            print("         3) 在 exporter 所在节点 curl <podIP>:9216/metrics")
            sys.exit(1)

    health = run(f"curl -s -o /dev/null -w '%{{http_code}}' http://localhost:{GRAFANA_NODEPORT}/api/health")
    print(f"\n[OK] 抓取正常，Grafana /api/health={health}")
    print(f"     大盘: http://{host}:{GRAFANA_NODEPORT}/d/mongodb-overview")
    print("     （Grafana provisioning 轮询 30s，刷新即可）")


if __name__ == "__main__":
    main()
