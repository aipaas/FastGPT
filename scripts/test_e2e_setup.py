# 端到端对接测试：创建 mock LDAP 实例 → 启动 → 远端验证连通 → 一键对接
import json
import sys
import time
import urllib.request
import urllib.error

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
BASE = "http://127.0.0.1:21555/api"
TOKEN = ""
ENV_ID = None
LDAP_ID = None


def api(method, path, body=None):
    headers = {"Content-Type": "application/json"}
    if TOKEN:
        headers["Authorization"] = f"Bearer {TOKEN}"
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:400]


# 0. 登录
code, login = api("POST", "/auth/login", {"username": "21554", "password": "21554"})
TOKEN = login["token"]
print("[0] login OK")

# 1. 查目标环境
code, envs = api("GET", "/fastgpt_envs/options")
print("[1] envs:", envs)
ENV_ID = next((e["id"] for e in envs if "10.109.96.44" in (e.get("env_ip") or "")), None)
if not ENV_ID:
    print("    10.109.96.44 不在环境列表，需要先在页面上添加")
    print(json.dumps({"env_id": None, "ldap_id": None}))
    raise SystemExit(0)

# 2. 查/建 mock LDAP 实例
code, ldaps = api("GET", "/mock_ldaps")
row = next((r for r in ldaps if r.get("port") == 19046), None)
if row:
    LDAP_ID = row["id"]
    print("[2] reuse ldap id", LDAP_ID)
else:
    code, created = api("POST", "/mock_ldaps", {
        "name": "E2E-10.109.96.44", "port": 19046, "host": "10.49.20.36",
        "base_dn": "dc=e2e,dc=local", "bind_dn": "cn=sync,dc=e2e,dc=local",
        "bind_password": "e2epw", "user_count": 50, "org_count": 10, "org_depth": 4,
        "seed": 44, "edge_cases": True, "multi_dept_ratio": 0.3,
        "inactive_ratio": 0.1, "latency_ms": 0, "error_rate": 0.0,
        "keep_running": False, "description": "远端对接验证",
    })
    LDAP_ID = created["id"]
    print("[2] created ldap id", LDAP_ID, code)

# 3. 启动实例
code, st = api("POST", f"/mock-ldaps/{LDAP_ID}/start")
print("[3] start:", code, str(st)[:120])
time.sleep(2)

# 4. 远端连通验证
sys.path.insert(0, r"D:\project\AI_Builder_ENV\backend")
from tools.fastgpt_deploy import ssh_connect, run_ssh_command

client = ssh_connect("10.109.96.44", 22345, "root", "adminsangfornetwork")
code, out, _ = run_ssh_command(client, "curl -s --max-time 5 http://10.49.20.36:19046/health", timeout=30)
print("[4] remote -> ldap health:", out.strip()[:120])
client.close()

print(json.dumps({"env_id": ENV_ID, "ldap_id": LDAP_ID}))
