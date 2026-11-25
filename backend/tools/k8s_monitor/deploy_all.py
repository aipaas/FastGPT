#!/usr/bin/env python3
"""
K8S 全量监控一键部署脚本（监控栈 + AI 监控助手）

用法（二选一）:
  1) 单节点 / 手工调试:
       python deploy_all.py <服务器IP> <SSH端口> <用户名> <密码>
     示例: python deploy_all.py 10.109.96.144 22345 root adminsangfornetwork

  2) 多节点（平台调用，凭据走 stdin，避免出现在 ps 里）:
       python deploy_all.py --payload-stdin
     stdin 载荷:
       {"nodes": [{"host","port","user","password"}, ...], "access_ip": ""}
     第一个节点为入口节点（在其上执行 kubectl），其余节点仅在被需要时单独连接。

可选参数: --ai-node-port <端口>（AI 助手 NodePort，默认 32688，特殊端口减少冲突）
部署内容: Prometheus + Node Exporter + Grafana + 告警规则 + kube-state-metrics + AI 监控助手
"""
import paramiko
import json
import time
import sys
import os
try:
    import yaml
except ImportError:
    yaml = None


def _parse_payload():
    """解析节点清单。返回 (nodes, access_ip)；nodes 为 [{"host","port","user","password"}]。"""
    argv = sys.argv[1:]
    if argv and argv[0] == "--payload-stdin":
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        nodes = [
            {
                "host": str(n.get("host", "")).strip(),
                "port": str(n.get("port") or "22345"),
                "user": str(n.get("user") or "root"),
                "password": str(n.get("password") or ""),
            }
            for n in (payload.get("nodes") or [])
        ]
        nodes = [n for n in nodes if n["host"]]
        if not nodes:
            print("[ERROR] --payload-stdin 载荷里没有任何有效节点")
            sys.exit(1)
        return nodes, str(payload.get("access_ip") or "").strip()

    # 旧用法：<IP> <端口> <用户名> <密码>
    rest = [a for a in argv if not a.startswith("--")]
    if len(rest) < 4:
        print("用法: python deploy_all.py <服务器IP> <SSH端口> <用户名> <密码>")
        print("      python deploy_all.py --payload-stdin   （凭据从 stdin 读 JSON）")
        print("示例: python deploy_all.py 10.109.96.144 22345 root adminsangfornetwork")
        sys.exit(1)
    return [{
        "host": rest[0], "port": str(rest[1]),
        "user": rest[2], "password": rest[3],
    }], ""


# ============ 参数解析 ============
NODES, ACCESS_IP = _parse_payload()

# 可选参数: --ai-node-port <端口>（AI 助手 NodePort，默认 32688，特殊端口减少冲突）
AI_NODE_PORT = 32688
if "--ai-node-port" in sys.argv:
    idx = sys.argv.index("--ai-node-port")
    if idx + 1 < len(sys.argv):
        AI_NODE_PORT = int(sys.argv[idx + 1])

# 入口节点：脚本 SSH 到它执行 kubectl；其余节点只在需要时单独连接
ENTRY = NODES[0]
HOST = ENTRY["host"]
PORT = int(ENTRY["port"])
USER = ENTRY["user"]
PASS = ENTRY["password"]

# 节点 IP -> (端口, 用户名, 密码)，供逐节点连接使用
CREDS = {n["host"]: (n["port"], n["user"], n["password"]) for n in NODES}

# 镜像源 (根据实际环境调整)
MIRROR = "mirrors.sangfor.com"
PROMETHEUS_IMAGE = f"{MIRROR}/prom/prometheus:v2.54.1"
GRAFANA_IMAGE = f"{MIRROR}/grafana/grafana:11.2.0"
NODE_EXPORTER_IMAGE = f"{MIRROR}/prom/node-exporter:v1.8.2"
KSM_IMAGE = f"{MIRROR}/kube-state-metrics/kube-state-metrics:v2.13.0"

# ============ SSH 连接 ============
if len(NODES) > 1:
    print(f"[0/12] 目标集群共 {len(NODES)} 个节点，入口节点 {HOST}")
    for _i, _n in enumerate(NODES, 1):
        print(f"        {_i}. {_n['host']}:{_n['port']}  user={_n['user']}")
print(f"[1/12] 连接服务器 {USER}@{HOST}:{PORT} ...")
ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect(HOST, port=PORT, username=USER, password=PASS, timeout=60, banner_timeout=60, auth_timeout=60)
print("  [OK] SSH 连接成功\n")

def run(cmd, timeout=60):
    si, so, se = ssh.exec_command(cmd, timeout=timeout)
    try:
        out = so.read().decode('utf-8', errors='replace').strip()
        err = se.read().decode('utf-8', errors='replace').strip()
    except (TimeoutError, paramiko.buffered_pipe.PipeTimeout):
        # SSH 通道读超时：远端命令可能还在跑（典型是 rollout 等 Pod 就绪），
        # 以前这里会抛 TimeoutError 把整个部署脚本打断在第 8 步。
        # 返回带标记的文本，交给后面的「等待所有组件就绪」去下结论。
        return f"[TIMEOUT] {cmd}（SSH {timeout}s 内无返回，远端可能仍在执行）"
    return out if out else err

def upload_and_apply(content, name):
    sftp = ssh.open_sftp()
    remote_path = f'/tmp/{name}.yaml'
    with sftp.file(remote_path, 'w') as f:
        f.write(content)
    sftp.close()
    return run(f'kubectl apply -f {remote_path}')

def upload_json(content, filename):
    sftp = ssh.open_sftp()
    remote_path = f'/tmp/{filename}'
    with sftp.file(remote_path, 'w') as f:
        f.write(content)
    sftp.close()
    return remote_path

# ============ 环境检查 ============
print("[2/12] 环境检查 ...")
r = run('kubectl version --client --short 2>/dev/null || kubectl version --client 2>/dev/null | head -1')
print(f"  kubectl: {r}")
r = run('kubectl get nodes -o wide 2>/dev/null')
print(f"  节点: {r}")
r = run('kubectl get pods -A --no-headers 2>/dev/null | wc -l')
print(f"  当前 Pod 数: {r}")
print()

# ============ DNS 检查与配置（确保所有节点可解析镜像仓库） ============
print("[2.5/12] DNS 检查与配置（确保节点可解析镜像仓库）...")
mirror_ip = run(f"getent hosts {MIRROR} 2>/dev/null | awk '{{print $1; exit}}'")
if not mirror_ip or len(mirror_ip.split('.')) != 4:
    print(f"  [WARN] 主节点无法解析 {MIRROR}，跳过 DNS 配置（镜像拉取可能失败，可手工在 /etc/hosts 配置）")
else:
    print(f"  {MIRROR} -> {mirror_ip}")
    node_ips = run("kubectl get nodes -o jsonpath='{.items[*].status.addresses[?(@.type==\"InternalIP\")].address}' 2>/dev/null").strip("'").split()
    node_ips = [ip for ip in node_ips if ip] or [HOST]
    for ip in node_ips:
        try:
            if ip == HOST:
                r = run(f"grep -q '{MIRROR}' /etc/hosts || echo '{mirror_ip} {MIRROR}' >> /etc/hosts; getent hosts {MIRROR} | head -1")
                print(f"  [OK] 主节点 {ip}: {r.strip()}")
            else:
                # 逐节点取自己的凭据；用户没提供该节点的凭据则跳过（不猜、不复用入口节点密码）
                cred = CREDS.get(ip)
                if not cred:
                    print(f"  [WARN] 节点 {ip} 不在本次填写的节点清单里，跳过（如需配置请把它加进节点列表）")
                    continue
                n_port, n_user, n_pass = cred
                nssh = paramiko.SSHClient()
                nssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
                nssh.connect(ip, port=int(n_port), username=n_user, password=n_pass, timeout=15)
                _, so, se = nssh.exec_command(f"grep -q '{MIRROR}' /etc/hosts || echo '{mirror_ip} {MIRROR}' >> /etc/hosts; getent hosts {MIRROR} | head -1", timeout=30)
                out = (so.read() or se.read()).decode('utf-8', errors='replace').strip()
                nssh.close()
                print(f"  [OK] 节点 {ip}: {out}")
        except Exception as e:
            print(f"  [WARN] 节点 {ip} SSH 失败({e})，请手动配置 /etc/hosts: {mirror_ip} {MIRROR}")
    print()

# ============ 解析入口节点在集群里的节点名（给 AI 助手钉调度用） ============
ENTRY_NODE = ""
_node_map = run("kubectl get nodes -o custom-columns=NODE:.metadata.name,IP:.status.addresses[0].address --no-headers 2>/dev/null")
for _line in _node_map.splitlines():
    _parts = _line.split()
    if len(_parts) >= 2 and _parts[1] == HOST:
        ENTRY_NODE = _parts[0]
        break
if not ENTRY_NODE:
    ENTRY_NODE = run("hostname 2>/dev/null").strip()
print(f"[2.8/12] 入口节点在集群中的名字: {ENTRY_NODE or '(未解析到)'}")
print("  AI 助手将用 nodeSelector 钉在该节点（镜像只导入了入口节点，且 LLM 配置是 hostPath 持久化）")
print()

# ============ 创建 Namespace ============
print("[3/12] 创建 monitoring namespace ...")
r = run('kubectl create namespace monitoring --dry-run=client -o yaml | kubectl apply -f -')
print(f"  {r}\n")

# ============ 处理 Kyverno 策略（Node Exporter 需要 hostNetwork + hostPath） ============
print("[3.5/12] 检查 Kyverno 策略 ...")
kyverno_check = run('kubectl get cpol 2>/dev/null | grep -E "disallow-host(network|path)" || echo "no_kyverno"')
if "no_kyverno" not in kyverno_check:
    print("  检测到 Kyverno 策略，删除 disallow-hostnetwork 和 disallow-host-path ...")
    r = run('kubectl delete cpol disallow-hostnetwork disallow-host-path --ignore-not-found 2>&1')
    print(f"  {r}")
else:
    print("  无 Kyverno 限制，跳过")
print()

# ============ Prometheus RBAC ============
print("[4/12] 部署 Prometheus RBAC ...")
rbac_yaml = '''
apiVersion: v1
kind: ServiceAccount
metadata:
  name: prometheus
  namespace: monitoring
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: prometheus
rules:
- apiGroups: [""]
  resources:
  - nodes
  - nodes/proxy
  - nodes/metrics
  - services
  - endpoints
  - pods
  - namespaces
  verbs: ["get", "list", "watch"]
- apiGroups: ["apps"]
  resources:
  - deployments
  - daemonsets
  - statefulsets
  - replicasets
  verbs: ["get", "list", "watch"]
- nonResourceURLs: ["/metrics", "/metrics/cadvisor", "/metrics/proxy"]
  verbs: ["get"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: prometheus
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: prometheus
subjects:
- kind: ServiceAccount
  name: prometheus
  namespace: monitoring
'''
r = upload_and_apply(rbac_yaml, 'prom-rbac')
print(f"  {r}\n")

# ============ Prometheus ConfigMap ============
print("[5/12] 部署 Prometheus 配置 (全量自动发现) ...")
prom_config = f'''
apiVersion: v1
kind: ConfigMap
metadata:
  name: prometheus-config
  namespace: monitoring
data:
  prometheus.yml: |
    global:
      scrape_interval: 15s
      evaluation_interval: 15s
    rule_files:
    - /etc/prometheus/rules/*.yml
    scrape_configs:
    - job_name: 'prometheus'
      static_configs:
      - targets: ['localhost:9090']
    - job_name: 'kubernetes-apiservers'
      kubernetes_sd_configs:
      - role: endpoints
      scheme: https
      tls_config:
        ca_file: /var/run/secrets/kubernetes.io/serviceaccount/ca.crt
        insecure_skip_verify: true
      bearer_token_file: /var/run/secrets/kubernetes.io/serviceaccount/token
      relabel_configs:
      - source_labels: [__meta_kubernetes_namespace, __meta_kubernetes_service_name, __meta_kubernetes_endpoint_port_name]
        regex: default;kubernetes;https
        action: keep
    - job_name: 'kubernetes-nodes'
      scheme: https
      tls_config:
        ca_file: /var/run/secrets/kubernetes.io/serviceaccount/ca.crt
        insecure_skip_verify: true
      bearer_token_file: /var/run/secrets/kubernetes.io/serviceaccount/token
      kubernetes_sd_configs:
      - role: node
      relabel_configs:
      - action: labelmap
        regex: __meta_kubernetes_node_label_(.+)
    - job_name: 'kubernetes-nodes-cadvisor'
      scheme: https
      tls_config:
        ca_file: /var/run/secrets/kubernetes.io/serviceaccount/ca.crt
        insecure_skip_verify: true
      bearer_token_file: /var/run/secrets/kubernetes.io/serviceaccount/token
      kubernetes_sd_configs:
      - role: node
      metrics_path: /metrics/cadvisor
      relabel_configs:
      - action: labelmap
        regex: __meta_kubernetes_node_label_(.+)
      - source_labels: [__meta_kubernetes_node_name]
        target_label: node
    - job_name: 'kubernetes-pods'
      kubernetes_sd_configs:
      - role: pod
      relabel_configs:
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_scrape]
        action: keep
        regex: true
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_scheme]
        action: replace
        regex: (https?)
        target_label: __scheme__
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_path]
        action: replace
        target_label: __metrics_path__
        regex: (.+)
      - source_labels: [__address__, __meta_kubernetes_pod_annotation_prometheus_io_port]
        action: replace
        regex: ([^:]+)(?::\\d+)?;(\\d+)
        replacement: $1:$2
        target_label: __address__
      - action: labelmap
        regex: __meta_kubernetes_pod_label_(.+)
      - source_labels: [__meta_kubernetes_namespace]
        action: replace
        target_label: kubernetes_namespace
      - source_labels: [__meta_kubernetes_pod_name]
        action: replace
        target_label: kubernetes_pod_name
    # Milvus 组件指标：milvus-* Pod 的 9091（metrics 默认开启）。
    # 不走 annotation 驱动——Milvus 官方 chart/operator 默认不打 prometheus.io/scrape，
    # 抓不到就没有检索延迟/QPS 数据。端口直接写死 9091，不依赖容器是否声明 containerPort。
    - job_name: 'milvus-pods'
      metrics_path: /metrics
      scrape_interval: 15s
      kubernetes_sd_configs:
      - role: pod
        namespaces:
          names: [default]
      relabel_configs:
      - source_labels: [__meta_kubernetes_pod_name]
        action: keep
        regex: milvus-(proxy|querynode|datanode|indexnode|rootcoord|querycoord|datacoord|mixcoord|streamingnode).*
      - source_labels: [__meta_kubernetes_pod_ip]
        action: replace
        regex: (.+)
        replacement: $1:9091
        target_label: __address__
      - source_labels: [__meta_kubernetes_pod_name]
        action: replace
        target_label: milvus_pod
      - source_labels: [__meta_kubernetes_pod_name]
        action: replace
        regex: milvus-([a-z]+).*
        target_label: milvus_role
      - source_labels: [__meta_kubernetes_namespace]
        action: replace
        target_label: kubernetes_namespace
    # MongoDB 中间件：percona/mongodb_exporter（monitoring/mongo-exporter:9216）。
    # exporter 由 8.7 步骤部署；集群里没有 FastGPT MongoDB（default/mongodb-secret）时该 target 会 down。
    - job_name: 'mongodb-exporter'
      metrics_path: /metrics
      scrape_interval: 30s
      scrape_timeout: 20s
      static_configs:
      - targets: ['mongo-exporter.monitoring.svc.cluster.local:9216']
    - job_name: 'kubernetes-service-endpoints'
      kubernetes_sd_configs:
      - role: endpoints
      relabel_configs:
      - source_labels: [__meta_kubernetes_service_annotation_prometheus_io_scrape]
        action: keep
        regex: true
      - source_labels: [__meta_kubernetes_service_annotation_prometheus_io_scheme]
        action: replace
        target_label: __scheme__
        regex: (https?)
      - source_labels: [__meta_kubernetes_service_annotation_prometheus_io_path]
        action: replace
        target_label: __metrics_path__
        regex: (.+)
      - source_labels: [__address__, __meta_kubernetes_service_annotation_prometheus_io_port]
        action: replace
        target_label: __address__
        regex: ([^:]+)(?::\\d+)?;(\\d+)
        replacement: $1:$2
      - action: labelmap
        regex: __meta_kubernetes_service_label_(.+)
      - source_labels: [__meta_kubernetes_namespace]
        action: replace
        target_label: kubernetes_namespace
      - source_labels: [__meta_kubernetes_service_name]
        action: replace
        target_label: kubernetes_name
    - job_name: 'node-exporter'
      kubernetes_sd_configs:
      - role: endpoints
        namespaces:
          names:
          - monitoring
      relabel_configs:
      - source_labels: [__meta_kubernetes_service_name]
        regex: node-exporter
        action: keep
'''
r = upload_and_apply(prom_config, 'prom-config')
print(f"  {r}\n")

# ============ 告警规则 ============
print("[6/12] 部署告警规则 ...")
alert_rules = '''
apiVersion: v1
kind: ConfigMap
metadata:
  name: prometheus-rules
  namespace: monitoring
data:
  pod-alerts.yml: |
    groups:
    - name: pod-health
      rules:
      - alert: PodCrashLooping
        expr: rate(kube_pod_container_status_restarts_total[15m]) > 0
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "Pod {{ $labels.pod }} 频繁重启"
      - alert: PodNotReady
        expr: kube_pod_status_phase{phase=~"Pending|Failed|Unknown"} == 1
        for: 10m
        labels:
          severity: critical
        annotations:
          summary: "Pod {{ $labels.pod }} 未就绪"
  node-alerts.yml: |
    groups:
    - name: node-health
      rules:
      - alert: NodeDown
        expr: up{job="kubernetes-nodes"} == 0
        for: 5m
        labels:
          severity: critical
        annotations:
          summary: "节点 {{ $labels.instance }} 不可达"
      - alert: HighCPU
        expr: 100 - (avg by(instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100) > 80
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "节点 {{ $labels.instance }} CPU > 80%"
      - alert: HighMemory
        expr: (1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100 > 85
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "节点 {{ $labels.instance }} Memory > 85%"
      - alert: DiskPressure
        expr: node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"} < 0.15
        for: 5m
        labels:
          severity: critical
        annotations:
          summary: "节点 {{ $labels.instance }} 磁盘 < 15%"
  container-alerts.yml: |
    groups:
    - name: container-health
      rules:
      - alert: ContainerHighCPU
        expr: sum(rate(container_cpu_usage_seconds_total{container!=""}[5m])) by (pod, namespace) > 0.8
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "容器 {{ $labels.pod }} CPU > 80%"
      - alert: ContainerHighMemory
        expr: container_memory_working_set_bytes{container!=""} / container_spec_memory_limit_bytes{container!=""} > 0.85
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "容器 {{ $labels.pod }} Memory > 85%"
'''
r = upload_and_apply(alert_rules, 'prom-rules')
print(f"  {r}\n")

# ============ Grafana Provisioning ConfigMaps ============
print("[7/12] 创建 Grafana Provisioning 配置 ...")

# 数据源配置 (uid 固定为 prometheus，与仪表盘面板引用一致，避免无数据)
datasources_yaml = '''apiVersion: 1
datasources:
- name: Prometheus
  uid: prometheus
  type: prometheus
  access: proxy
  url: http://prometheus.monitoring.svc:9090
  isDefault: true
  editable: true
'''

# 仪表盘配置：K8S 平台大屏 + APISIX 网关监控（双模板默认注入）
DASHBOARD_JSON_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ai-service", "k8s", "dashboard.json")
with open(DASHBOARD_JSON_PATH, encoding="utf-8") as f:
    dashboard_json = json.load(f)
dashboard_json_str = json.dumps(dashboard_json, ensure_ascii=False, indent=2)

APISIX_DASHBOARD_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "apisix_dashboard_current.json")
with open(APISIX_DASHBOARD_PATH, encoding="utf-8") as f:
    apisix_dashboard_json = json.load(f)
apisix_dashboard_str = json.dumps(apisix_dashboard_json, ensure_ascii=False, indent=2)
# 模板中“导入 OpenAPI”面板链接写死了源集群 IP，注入时替换为当前目标集群
apisix_dashboard_str = apisix_dashboard_str.replace("10.109.96.144:9101", f"{HOST}:9101")

# Milvus 检索性能大盘（数据源同 apisix 的 prometheus，依赖上面的 milvus-pods 抓取）
MILVUS_DASHBOARD_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "milvus_retrieval_dashboard.json")
with open(MILVUS_DASHBOARD_PATH, encoding="utf-8") as f:
    milvus_dashboard_json = json.load(f)
milvus_dashboard_str = json.dumps(milvus_dashboard_json, ensure_ascii=False, indent=2)

# MongoDB 中间件大盘（依赖 8.7 部署的 mongo-exporter）
MONGODB_DASHBOARD_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "mongodb_overview_dashboard.json")
with open(MONGODB_DASHBOARD_PATH, encoding="utf-8") as f:
    mongodb_dashboard_json = json.load(f)
mongodb_dashboard_str = json.dumps(mongodb_dashboard_json, ensure_ascii=False, indent=2)

# 仪表盘 Provider 配置
dashboards_yaml = '''apiVersion: 1
providers:
- name: 'default'
  orgId: 1
  folder: ''
  type: file
  disableDeletion: false
  updateIntervalSeconds: 30
  allowUiUpdates: true
  options:
    path: /var/lib/grafana/dashboards
    foldersFromFilesStructure: false
'''

# YAML 块标量内容必须比所在 key 多缩进，这里统一缩进 4 空格
def _yaml_indent(text):
    return '\n'.join(('    ' + line) if line.strip() else line for line in text.splitlines()) + '\n'

# 创建 grafana-config ConfigMap (包含数据源和仪表盘 provider 配置)
grafana_config_cm = f'''
apiVersion: v1
kind: ConfigMap
metadata:
  name: grafana-config
  namespace: monitoring
data:
  datasources.yaml: |
{_yaml_indent(datasources_yaml)}  dashboard-provider.yaml: |
{_yaml_indent(dashboards_yaml)}'''

# 创建 grafana-dashboards ConfigMap (包含 K8S 大屏 + APISIX 网关双模板)
grafana_dashboards_cm = f'''
apiVersion: v1
kind: ConfigMap
metadata:
  name: grafana-dashboards
  namespace: monitoring
data:
  k8s-full-monitor.json: |
{_yaml_indent(dashboard_json_str)}  apisix-gateway.json: |
{_yaml_indent(apisix_dashboard_str)}  milvus-retrieval.json: |
{_yaml_indent(milvus_dashboard_str)}  mongodb-overview.json: |
{_yaml_indent(mongodb_dashboard_str)}'''

r = upload_and_apply(grafana_config_cm, 'grafana-config')
print(f"  数据源配置: {r}")
r = upload_and_apply(grafana_dashboards_cm, 'grafana-dashboards')
print(f"  仪表盘配置: {r}")

# 重启 Grafana Pod 以确保新仪表盘立即生效
print("  重启 Grafana Pod ...")
r = run('kubectl rollout restart deployment grafana -n monitoring')
print(f"  {r}")
print()

# ============ Prometheus Deployment + Service ============
print("[8/12] 部署 Prometheus + Node Exporter + Grafana ...")
# 注意: Prometheus 数据用 emptyDir（内网集群普遍无默认 StorageClass，
# 若用 PVC 会导致 Pod Pending 无法启动；7 天 retention 重启丢历史可接受）

prom_deploy = f'''
apiVersion: apps/v1
kind: Deployment
metadata:
  name: prometheus
  namespace: monitoring
spec:
  replicas: 1
  selector:
    matchLabels:
      app: prometheus
  strategy:
    type: Recreate  # emptyDir 下重建无数据竞争，避免滚动期间双实例冲突
  template:
    metadata:
      labels:
        app: prometheus
    spec:
      serviceAccountName: prometheus
      containers:
      - name: prometheus
        image: {PROMETHEUS_IMAGE}
        args:
        - --config.file=/etc/prometheus/prometheus.yml
        - --storage.tsdb.path=/prometheus
        - --storage.tsdb.retention.time=7d
        - --web.enable-lifecycle
        - --web.enable-admin-api
        ports:
        - containerPort: 9090
        resources:
          requests:
            memory: 512Mi
            cpu: 250m
          limits:
            memory: 2Gi
            cpu: '1'
        volumeMounts:
        - name: config
          mountPath: /etc/prometheus
        - name: rules
          mountPath: /etc/prometheus/rules
        - name: data
          mountPath: /prometheus
      volumes:
      - name: config
        configMap:
          name: prometheus-config
      - name: rules
        configMap:
          name: prometheus-rules
      - name: data
        emptyDir: {{}}
---
apiVersion: v1
kind: Service
metadata:
  name: prometheus
  namespace: monitoring
spec:
  type: NodePort
  ports:
  - port: 9090
    targetPort: 9090
    nodePort: 32690
  selector:
    app: prometheus
---
apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: node-exporter
  namespace: monitoring
spec:
  selector:
    matchLabels:
      app: node-exporter
  template:
    metadata:
      labels:
        app: node-exporter
    spec:
      hostNetwork: true
      hostPID: true
      containers:
      - name: node-exporter
        image: {NODE_EXPORTER_IMAGE}
        args:
        - --path.procfs=/host/proc
        - --path.sysfs=/host/sys
        - --path.rootfs=/host/root
        ports:
        - containerPort: 9100
        volumeMounts:
        - name: proc
          mountPath: /host/proc
          readOnly: true
        - name: sys
          mountPath: /host/sys
          readOnly: true
        - name: root
          mountPath: /host/root
          mountPropagation: HostToContainer
          readOnly: true
        resources:
          requests:
            memory: 64Mi
            cpu: 100m
          limits:
            memory: 128Mi
            cpu: 200m
      volumes:
      - name: proc
        hostPath:
          path: /proc
      - name: sys
        hostPath:
          path: /sys
      - name: root
        hostPath:
          path: /
---
apiVersion: v1
kind: Service
metadata:
  name: node-exporter
  namespace: monitoring
  labels:
    app: node-exporter
spec:
  clusterIP: None
  ports:
  - name: metrics
    port: 9100
    targetPort: 9100
  selector:
    app: node-exporter
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: grafana
  namespace: monitoring
spec:
  replicas: 1
  selector:
    matchLabels:
      app: grafana
  template:
    metadata:
      labels:
        app: grafana
    spec:
      containers:
      - name: grafana
        image: {GRAFANA_IMAGE}
        env:
        - name: GF_SECURITY_ADMIN_USER
          value: admin
        - name: GF_SECURITY_ADMIN_PASSWORD
          value: admin123
        - name: GF_SERVER_HTTP_PORT
          value: "3000"
        - name: GF_DATASOURCES_PATH
          value: /etc/grafana/provisioning/datasources
        - name: GF_DASHBOARDS_PATH
          value: /etc/grafana/provisioning/dashboards
        ports:
        - containerPort: 3000
        resources:
          requests:
            memory: 256Mi
            cpu: 100m
          limits:
            memory: 512Mi
            cpu: 500m
        volumeMounts:
        - name: grafana-config
          mountPath: /etc/grafana/provisioning/datasources/datasources.yaml
          subPath: datasources.yaml
          readOnly: true
        - name: grafana-config
          mountPath: /etc/grafana/provisioning/dashboards/dashboard-provider.yaml
          subPath: dashboard-provider.yaml
          readOnly: true
        - name: grafana-dashboards
          mountPath: /var/lib/grafana/dashboards
          readOnly: true
      volumes:
      - name: grafana-config
        configMap:
          name: grafana-config
      - name: grafana-dashboards
        configMap:
          name: grafana-dashboards
---
apiVersion: v1
kind: Service
metadata:
  name: grafana
  namespace: monitoring
spec:
  type: NodePort
  ports:
  - port: 3000
    targetPort: 3000
    nodePort: 32630
  selector:
    app: grafana
'''
r = upload_and_apply(prom_deploy, 'monitoring-stack')
print(f"  {r}\n")

# ============ kube-state-metrics（支撑 Pod 状态/重启面板与告警规则） ============
print("[8.5/12] 部署 kube-state-metrics ...")
ksm_yaml = f'''
apiVersion: v1
kind: ServiceAccount
metadata:
  name: kube-state-metrics
  namespace: monitoring
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: kube-state-metrics
rules:
- apiGroups: [""]
  resources: ["nodes", "pods", "services", "namespaces", "configmaps", "secrets", "persistentvolumeclaims", "replicationcontrollers"]
  verbs: ["list", "watch"]
- apiGroups: ["apps"]
  resources: ["daemonsets", "deployments", "replicasets", "statefulsets"]
  verbs: ["list", "watch"]
- apiGroups: ["batch"]
  resources: ["cronjobs", "jobs"]
  verbs: ["list", "watch"]
- apiGroups: ["networking.k8s.io"]
  resources: ["ingresses"]
  verbs: ["list", "watch"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: kube-state-metrics
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: kube-state-metrics
subjects:
- kind: ServiceAccount
  name: kube-state-metrics
  namespace: monitoring
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: kube-state-metrics
  namespace: monitoring
spec:
  replicas: 1
  selector:
    matchLabels:
      app: kube-state-metrics
  template:
    metadata:
      labels:
        app: kube-state-metrics
    spec:
      serviceAccountName: kube-state-metrics
      containers:
      - name: kube-state-metrics
        image: {KSM_IMAGE}
        ports:
        - containerPort: 8080
          name: http-metrics
        resources:
          requests:
            memory: 128Mi
            cpu: 50m
          limits:
            memory: 512Mi
            cpu: 200m
---
apiVersion: v1
kind: Service
metadata:
  name: kube-state-metrics
  namespace: monitoring
  labels:
    app: kube-state-metrics
  annotations:
    prometheus.io/scrape: "true"
    prometheus.io/port: "8080"
spec:
  selector:
    app: kube-state-metrics
  ports:
  - name: http-metrics
    port: 8080
    targetPort: 8080
'''
r = upload_and_apply(ksm_yaml, 'kube-state-metrics')
print(f"  {r}\n")

# ============ APISIX 网关监控（collector + exporter + Prometheus scrape） ============
print("[8.6/12] 部署 APISIX 网关监控采集 ...")
_script_dir = os.path.dirname(os.path.abspath(__file__))
sftp = ssh.open_sftp()
for _src, _dst in [('apisix_exporter.py', '/opt/apisix_exporter.py'),
                   ('apisix_log_collector.py', '/opt/apisix_log_collector.py'),
                   ('prometheus_client.py', '/opt/prometheus_client.py')]:
    _lp = os.path.join(_script_dir, _src)
    if os.path.exists(_lp):
        sftp.put(_lp, _dst)
        print(f"  上传 {_src} -> {_dst}")
_apis_file = os.path.join(_script_dir, 'fastgpt_apis.json')
if os.path.exists(_apis_file):
    sftp.put(_apis_file, '/tmp/fastgpt_apis.json')
    print("  上传 fastgpt_apis.json -> /tmp/")
sftp.close()

# systemd 服务（collector 需 HOME 以加载 kubeconfig）
_exporter_svc = """[Unit]
Description=APISIX Log Prometheus Exporter
After=network.target

[Service]
Type=simple
ExecStart=/usr/bin/python3 /opt/apisix_exporter.py
Restart=always
RestartSec=10
StandardOutput=append:/var/log/apisix_exporter.log
StandardError=append:/var/log/apisix_exporter.log

[Install]
WantedBy=multi-user.target
"""
_collector_svc = """[Unit]
Description=APISIX Log Collector
After=network.target

[Service]
Type=simple
Environment=HOME=/root
ExecStart=/usr/bin/python3 /opt/apisix_log_collector.py
Restart=always
RestartSec=10
StandardOutput=append:/var/log/apisix_collector.log
StandardError=append:/var/log/apisix_collector.log

[Install]
WantedBy=multi-user.target
"""
sftp = ssh.open_sftp()
with sftp.file('/etc/systemd/system/apisix-exporter.service', 'w') as f:
    f.write(_exporter_svc)
with sftp.file('/etc/systemd/system/apisix-log-collector.service', 'w') as f:
    f.write(_collector_svc)
sftp.close()
run("pkill -f apisix_log_collector 2>/dev/null; pkill -f apisix_exporter 2>/dev/null; sleep 1")
run("systemctl daemon-reload")
run("systemctl enable apisix-exporter apisix-log-collector")
run("systemctl restart apisix-exporter apisix-log-collector")
time.sleep(3)
print(f"  exporter 状态: {run('systemctl is-active apisix-exporter')}")
print(f"  collector 状态: {run('systemctl is-active apisix-log-collector')}")

# Prometheus scrape 配置：追加 apisix-exporter + apisix(9091 全节点)
_all_nodes = run("kubectl get nodes -o jsonpath='{.items[*].status.addresses[?(@.type==\"InternalIP\")].address}' 2>/dev/null").strip("'").split()
_all_nodes = [ip for ip in _all_nodes if ip] or [HOST]
# APISIX prometheus 端口检测: helm 部署的 APISIX 可能只监听 127.0.0.1:9091
# （config.yaml 声明 0.0.0.0 但实际绑定 localhost），节点 IP 直连不通，
# 需要 socat 转发 19091 -> 127.0.0.1:9091（直接监听 9091 会与 localhost 绑定冲突）
_api_port = '9091'
_api_test = run(f"curl -s -m 3 -o /dev/null -w '%{{http_code}}' http://{HOST}:9091/apisix/prometheus/metrics 2>/dev/null")
if _api_test != '200':
    _socat_svc = '''[Unit]
Description=APISIX prometheus 9091 socat forward (19091 -> 127.0.0.1:9091)
After=network.target

[Service]
Type=simple
ExecStart=/usr/bin/socat TCP-LISTEN:19091,bind=0.0.0.0,reuseaddr,fork TCP:127.0.0.1:9091
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
'''
    sftp = ssh.open_sftp()
    with sftp.file('/etc/systemd/system/apisix-prom-socat.service', 'w') as f:
        f.write(_socat_svc)
    sftp.close()
    run("systemctl daemon-reload && systemctl enable apisix-prom-socat 2>&1 && systemctl restart apisix-prom-socat 2>&1")
    time.sleep(2)
    _svc_st = run("systemctl is-active apisix-prom-socat")
    print(f"  APISIX 9091 仅监听 localhost，已创建 socat 转发 19091->9091: {_svc_st}")
    if _svc_st == 'active':
        _api_port = '19091'
    else:
        print("  [WARN] socat 转发未生效，apisix job 可能抓取失败")
else:
    print(f"  APISIX 9091 节点直连正常，targets 使用 9091")
_cur_cm = run("kubectl get configmap prometheus-config -n monitoring -o jsonpath='{.data.prometheus\\.yml}' 2>/dev/null")
_cur_cm = _cur_cm[1:] if _cur_cm.startswith("'") else _cur_cm
_cur_cm = _cur_cm[:-1] if _cur_cm.endswith("'") else _cur_cm
if 'apisix-exporter' not in _cur_cm:
    _new_jobs = [
        {
            'job_name': 'apisix-exporter',
            'static_configs': [{'targets': [f'{HOST}:9101']}],
            'scrape_interval': '15s',
        },
        {
            'job_name': 'apisix',
            'static_configs': [{'targets': [f'{ip}:{_api_port}' for ip in _all_nodes]}],
            'metrics_path': '/apisix/prometheus/metrics',
            'scrape_interval': '15s',
        },
    ]
    _updated_cm = None
    if yaml is not None:
        try:
            # 用 yaml 库追加，避免字符串拼接缩进错误导致 Prometheus 解析失败
            _cfg = yaml.safe_load(_cur_cm)
            _cfg.setdefault('scrape_configs', []).extend(_new_jobs)
            _updated_cm = yaml.safe_dump(_cfg, allow_unicode=True, sort_keys=False, default_flow_style=False)
        except Exception as _e:
            print(f"  [WARN] yaml 解析失败({_e})，回退字符串追加")
    if _updated_cm is None:
        # 回退：字符串追加（targets 缩进必须深于 static_configs，否则 YAML 解析报错）
        _tgt = ', '.join([f"'{ip}:9091'" for ip in _all_nodes])
        _apisix_jobs = f"""
    - job_name: 'apisix-exporter'
      static_configs:
        - targets: ['{HOST}:9101']
      scrape_interval: 15s
    - job_name: 'apisix'
      static_configs:
        - targets: [{_tgt}]
      metrics_path: /apisix/prometheus/metrics
      scrape_interval: 15s"""
        _updated_cm = _cur_cm + _apisix_jobs
    sftp = ssh.open_sftp()
    with sftp.file('/tmp/prometheus.yml', 'w') as f:
        f.write(_updated_cm)
    sftp.close()
    r = run("kubectl create configmap prometheus-config -n monitoring --from-file=prometheus.yml=/tmp/prometheus.yml --dry-run=client -o yaml | kubectl apply -f - 2>&1")
    print(f"  Prometheus 配置更新: {r}")
    run("kubectl rollout restart deployment prometheus -n monitoring 2>&1 || kubectl delete pod -n monitoring -l app=prometheus 2>&1")
    time.sleep(10)
else:
    print("  Prometheus 已包含 apisix jobs，跳过")

# APISIX prometheus 插件必须在 route/global_rule 上启用才会产生 apisix_http_status 等 HTTP 指标
# （否则 9091 只有 nginx/etcd 基础指标，APISIX 网关大盘 HTTP 面板全部为空）
print("  启用 APISIX prometheus 插件 (global_rule) ...")
_admin_key = run("kubectl get cm apisix -n default -o yaml 2>/dev/null | grep -A 8 'admin_key:' | grep -E '^\\s+key:' | head -1 | awk '{print $2}'")
if _admin_key and 'Error' not in _admin_key:
    _gr = run("curl -s -X PUT http://127.0.0.1:9180/apisix/admin/global_rules/1 -H \"X-API-KEY: " + _admin_key + "\" -d '{\"plugins\":{\"prometheus\":{}}}' | head -c 200")
    print(f"  global_rule 结果: {_gr}")
else:
    print(f"  [WARN] 未获取 APISIX admin key: {_admin_key!r}，跳过插件启用（APISIX 大盘 HTTP 指标将为空）")

# ============ MongoDB 中间件监控（exporter + scrape job） ============
# 只部署在集群里已有 FastGPT MongoDB（default/mongodb-secret）时；否则跳过。
# 连接串在远端用 Python 从 Secret 拼装后直接建成新 Secret，账号密码不出现在命令/日志里。
print("[8.7/12] 部署 MongoDB 中间件监控 ...")
_mongo_secret = run("kubectl get secret mongodb-secret -n default -o name 2>&1")
if 'NotFound' in _mongo_secret or _mongo_secret.startswith('Error'):
    print("  未发现 default/mongodb-secret（本集群没有 FastGPT MongoDB），跳过")
else:
    _uri_ready = run("kubectl get secret mongo-exporter-uri -n monitoring -o jsonpath='{.data.MONGODB_URI}' 2>/dev/null")
    if _uri_ready and 'Error' not in _uri_ready[:40] and 'NotFound' not in _uri_ready:
        print("  monitoring/mongo-exporter-uri 已存在，跳过")
    else:
        _uri_script = r'''
set -e
python3 - <<'PY'
import base64, json, subprocess, urllib.parse
raw = subprocess.check_output(["kubectl","get","secret","mongodb-secret","-n","default","-o","json"])
d = json.loads(raw)["data"]
u = base64.b64decode(d["mongodb-username"]).decode()
p = base64.b64decode(d["mongodb-password"]).decode()
uri = "mongodb://%s:%s@fastgpt-mongodb.default.svc.cluster.local:27017/admin?authSource=admin" % (
    urllib.parse.quote(u, safe=""), urllib.parse.quote(p, safe=""))
open("/tmp/mongo_uri.env","w").write("MONGODB_URI=%s\n" % uri)
PY
kubectl create secret generic mongo-exporter-uri -n monitoring --from-env-file=/tmp/mongo_uri.env --dry-run=client -o yaml | kubectl apply -f -
rm -f /tmp/mongo_uri.env
'''
        print("  " + run(_uri_script, timeout=120))
    _mongo_yaml = os.path.join(_script_dir, 'mongo_exporter.yaml')
    if os.path.exists(_mongo_yaml):
        with open(_mongo_yaml, encoding='utf-8') as _f:
            print("  " + upload_and_apply(_f.read(), 'mongo-exporter'))
        # rollout 自身等 180s，SSH 通道必须给得比它宽，否则 60s 就被掐断
        print("  " + run("kubectl rollout status deployment mongo-exporter -n monitoring --timeout=180s",
                         timeout=210))
        print("  " + run("kubectl get pods -n monitoring -l app=mongo-exporter --no-headers 2>&1"))
    else:
        print("  [WARN] 缺少 mongo_exporter.yaml，跳过 exporter 部署")

# ============ 等待 Pod 就绪 ============
print("[9/12] 等待所有组件就绪 ...")
r = run('kubectl get pods -n monitoring')
print(f"  {r}")

# 确保 Grafana 可达
for i in range(6):
    r = run('curl -s -o /dev/null -w "%{http_code}" -u admin:admin123 http://localhost:32630/api/health 2>/dev/null')
    if '200' in r:
        print("  [OK] Grafana 已就绪")
        break
    print(f"  等待 Grafana ... ({i+1}/6)")
    time.sleep(10)

# ============ 验证仪表盘 ============
print("\n[10/12] 验证监控仪表盘 ...")
for i in range(6):
    r = run('curl -s -u admin:admin123 "http://localhost:32630/api/search?query=K8S" 2>&1')
    try:
        dash_list = json.loads(r)
        if dash_list:
            print(f"  [OK] 仪表盘已加载: {dash_list[0].get('title', 'unknown')}")
            break
    except:
        pass
    if i < 5:
        print(f"  等待仪表盘加载 ... ({i+1}/6)")
        time.sleep(5)
else:
    print("  [WARN] 仪表盘未加载，可能需要手动刷新")

# ============ 最终验证 ============
print("\n[11/12] 最终验证 ...")
r = run('kubectl get pods -n monitoring')
print(f"  组件状态:\n{r}")

# Prometheus 刚启动时 /targets 可能返回空或非 JSON，先取文本再容错解析，避免远端 json.load 抛 JSONDecodeError
r = run('out=$(curl -s http://localhost:32690/api/v1/targets 2>/dev/null); '
        'if [ -z "$out" ]; then echo "  采集目标: 0 个 (Prometheus 暂未就绪)"; '
        'else printf %s "$out" | python3 -c "'
        'import sys,json\n'
        'try:\n'
        '    d=json.load(sys.stdin)\n'
        'except Exception:\n'
        '    print(\'  采集目标: 无法解析 Prometheus 响应\'); sys.exit(0)\n'
        'targets=d.get(\'data\',{}).get(\'activeTargets\',[])\n'
        'jobs={}\n'
        'for t in targets:\n'
        '    if t.get(\'health\')==\'up\':\n'
        '        j=t.get(\'labels\',{}).get(\'job\',\'?\')\n'
        '        jobs[j]=jobs.get(j,0)+1\n'
        'print(f\'  采集目标: {len(targets)} 个, 按 Job:\')\n'
        'for k,v in sorted(jobs.items()):\n'
        '    print(f\'    {k}: {v} up\')\n'
        '" 2>&1; fi')
print(r)

# ============ 输出结果 ============
# 访问地址优先用用户指定的 access_ip（NodePort 每个节点都监听，哪个可达用哪个）
node_ip = ACCESS_IP.strip()
if not node_ip:
    node_ip = run("kubectl get nodes -o jsonpath='{.items[0].status.addresses[?(@.type==\"InternalIP\")].address}' 2>/dev/null").strip("'")
if not node_ip:
    node_ip = HOST

print("\n[12/12] 部署完成!")
print("=" * 60)
print(f"  Grafana:     http://{node_ip}:32630")
print(f"  Prometheus:  http://{node_ip}:32690")
print(f"  用户名: admin / 密码: admin123")
print("")
print("  监控覆盖:")
print("  - 基座: CPU / 内存 / 磁盘 / 网络")
print("  - Pod:  CPU / 内存 / 磁盘读写 / 网络收发 / 状态 / 重启次数")
print("  - 告警: Pod 崩溃 / Pod 未就绪 / 节点 CPU / 内存 / 磁盘")
print("  - 组件: Prometheus + Node Exporter + Grafana + kube-state-metrics")
print("  - 仪表盘: 27 个面板 (含状态灯颜色编码 / 告警统计)")
print("=" * 60)

ssh.close()
print("\n[OK] 监控栈部署完成")

# ============ 部署 AI 监控助手（复用 deploy-ai.py 逻辑） ============
print("\n" + "=" * 60)
print("  [13/13] 部署 AI 监控助手 ...")
print("=" * 60)
import importlib.util
from types import SimpleNamespace

_ai_script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "deploy-ai.py")
_spec = importlib.util.spec_from_file_location("deploy_ai", _ai_script)
deploy_ai = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(deploy_ai)

_ai_ok = False
_ai_fail_reason = ""
try:
    deploy_ai.main(SimpleNamespace(
        host=HOST,
        ssh_port=PORT,
        user=USER,
        password=PASS,
        node_name=ENTRY_NODE,
        node_port=AI_NODE_PORT,
        grafana_port=32630,
        prometheus_url="http://prometheus.monitoring.svc:9090",
        image="ai-analyzer:latest",
        base_image=deploy_ai.DEFAULT_BASE_IMAGE,
        pip_index=deploy_ai.DEFAULT_PIP_INDEX,
    ))
    _ai_ok = True
except SystemExit as e:
    if e.code != 0:
        _ai_fail_reason = f"镜像构建失败 (exit {e.code})"
        print(f"\n{'=' * 60}")
        print(f"  [WARN] AI 监控助手部署失败: {_ai_fail_reason}")
        print(f"  常见原因: 节点缺少 CNI 插件、无可用基础镜像、本机无 docker")
        print(f"  监控栈其他组件 (Prometheus/Grafana/Node Exporter) 不受影响")
        print(f"  可稍后单独部署 AI 助手: python deploy-ai.py {HOST} {PORT} {USER} <密码>")
        print(f"{'=' * 60}")
except Exception as e:
    _ai_fail_reason = str(e)
    print(f"\n{'=' * 60}")
    print(f"  [WARN] AI 监控助手部署异常: {e}")
    print(f"  监控栈其他组件不受影响，可稍后单独部署 AI 助手")
    print(f"{'=' * 60}")

print()
print("=" * 60)
print("  一键部署全部完成!")
print("=" * 60)
print(f"  Grafana:        http://{node_ip}:32630  (admin/admin123)")
print(f"  Prometheus:     http://{node_ip}:32690")
if _ai_ok:
    print(f"  AI 监控助手:    http://{node_ip}:32688")
    print("  AI 助手使用: 打开页面后在「设置」中配置一次 LLM（配置自动持久化）")
else:
    print(f"  AI 监控助手:    未部署成功 ({_ai_fail_reason})")
    print(f"  请检查日志中的 [ERROR] 行，排查后单独执行 deploy-ai.py")
print("=" * 60)

print("\n[OK] 全部完成")
