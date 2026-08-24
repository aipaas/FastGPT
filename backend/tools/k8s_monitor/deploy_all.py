#!/usr/bin/env python3
"""
K8S 全量监控一键部署脚本（监控栈 + AI 监控助手）
用法: python deploy_all.py <服务器IP> <SSH端口> <用户名> <密码>
示例: python deploy_all.py 10.109.96.144 22345 root adminsangfornetwork
部署内容: Prometheus + Node Exporter + Grafana(17面板) + 告警规则 + AI 监控助手
"""
import paramiko
import json
import time
import sys
import os

# ============ 参数解析 ============
if len(sys.argv) < 5:
    print("用法: python deploy_all.py <服务器IP> <SSH端口> <用户名> <密码>")
    print("示例: python deploy_all.py 10.109.96.144 22345 root adminsangfornetwork")
    sys.exit(1)

HOST = sys.argv[1]
PORT = int(sys.argv[2])
USER = sys.argv[3]
PASS = sys.argv[4]

# 可选参数: --ai-node-port <端口>（AI 助手 NodePort，默认 32688，特殊端口减少冲突）
AI_NODE_PORT = 32688
if "--ai-node-port" in sys.argv:
    idx = sys.argv.index("--ai-node-port")
    if idx + 1 < len(sys.argv):
        AI_NODE_PORT = int(sys.argv[idx + 1])
        sys.argv = sys.argv[:idx] + sys.argv[idx + 2:]
        HOST, PORT, USER, PASS = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]

# 镜像源 (根据实际环境调整)
MIRROR = "mirrors.sangfor.com"
PROMETHEUS_IMAGE = f"{MIRROR}/prom/prometheus:v2.54.1"
GRAFANA_IMAGE = f"{MIRROR}/grafana/grafana:11.2.0"
NODE_EXPORTER_IMAGE = f"{MIRROR}/prom/node-exporter:v1.8.2"
KSM_IMAGE = f"{MIRROR}/kube-state-metrics/kube-state-metrics:v2.13.0"

# ============ SSH 连接 ============
print(f"[1/12] 连接服务器 {USER}@{HOST}:{PORT} ...")
ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect(HOST, port=PORT, username=USER, password=PASS, timeout=60, banner_timeout=60, auth_timeout=60)
print("  [OK] SSH 连接成功\n")

def run(cmd, timeout=60):
    si, so, se = ssh.exec_command(cmd, timeout=timeout)
    out = so.read().decode('utf-8', errors='replace').strip()
    err = se.read().decode('utf-8', errors='replace').strip()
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

# ============ 创建 Namespace ============
print("[3/12] 创建 monitoring namespace ...")
r = run('kubectl create namespace monitoring --dry-run=client -o yaml | kubectl apply -f -')
print(f"  {r}\n")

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

# 仪表盘配置：从独立模板文件加载（ai-service/k8s/dashboard.json，便于单独维护）
DASHBOARD_JSON_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ai-service", "k8s", "dashboard.json")
with open(DASHBOARD_JSON_PATH, encoding="utf-8") as f:
    dashboard_json = json.load(f)
dashboard_json_str = json.dumps(dashboard_json, ensure_ascii=False, indent=2)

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

# 创建 grafana-dashboards ConfigMap (包含仪表盘 JSON)
grafana_dashboards_cm = f'''
apiVersion: v1
kind: ConfigMap
metadata:
  name: grafana-dashboards
  namespace: monitoring
data:
  k8s-full-monitor.json: |
{_yaml_indent(dashboard_json_str)}'''

r = upload_and_apply(grafana_config_cm, 'grafana-config')
print(f"  数据源配置: {r}")
r = upload_and_apply(grafana_dashboards_cm, 'grafana-dashboards')
print(f"  仪表盘配置: {r}")
print()

# ============ Prometheus Deployment + Service ============
print("[8/12] 部署 Prometheus + Node Exporter + Grafana ...")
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

r = run('curl -s http://localhost:32690/api/v1/targets 2>&1 | python3 -c "import sys,json; d=json.load(sys.stdin); targets=d.get(\'data\',{}).get(\'activeTargets\',[]); jobs={}; [jobs.__setitem__(t[\'labels\'].get(\'job\',\'?\'), jobs.get(t[\'labels\'].get(\'job\',\'?\'),0)+1) for t in targets if t[\'health\']==\'up\']; print(f\'  采集目标: {len(targets)} 个, 按 Job:\'); [print(f\'    {k}: {v} up\') for k,v in sorted(jobs.items())]" 2>&1')
print(r)

# ============ 输出结果 ============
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

deploy_ai.main(SimpleNamespace(
    host=HOST,
    ssh_port=PORT,
    user=USER,
    password=PASS,
    node_port=AI_NODE_PORT,
    grafana_port=32630,
    prometheus_url="http://prometheus.monitoring.svc:9090",
    image="ai-analyzer:latest",
    base_image=deploy_ai.DEFAULT_BASE_IMAGE,
    pip_index=deploy_ai.DEFAULT_PIP_INDEX,
))

print()
print("=" * 60)
print("  一键部署全部完成!")
print("=" * 60)
print(f"  Grafana:        http://{node_ip}:32630  (admin/admin123)")
print(f"  Prometheus:     http://{node_ip}:32690")
print(f"  AI 监控助手:    http://{node_ip}:32688")
print("  AI 助手使用: 打开页面后在「设置」中配置一次 LLM（配置自动持久化）")
print("=" * 60)

print("\n[OK] 全部完成")
