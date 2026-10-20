# 验证 LDAP 新参数：创建带全部新参数的实例 → 启动 → 验证 /data 与 TCP 行为
import json
import time
import urllib.request
import urllib.error

BASE = "http://127.0.0.1:21555/api"
TOKEN = ""


def api(method, path, body=None):
    headers = {"Content-Type": "application/json"}
    if TOKEN:
        headers["Authorization"] = f"Bearer {TOKEN}"
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers=headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:400]


# 0. 登录
code, login = api("POST", "/auth/login", {"username": "21554", "password": "21554"})
assert code == 200 and login.get("success"), f"login failed: {login}"
TOKEN = login["token"]
print("login OK")

# 1. 创建实例（带新参数）——CRUD 动态路由用下划线表名
code, created = api("POST", "/mock_ldaps", {
    "name": "参数验证-临时",
    "port": 19044,
    "base_dn": "dc=test,dc=local",
    "bind_dn": "cn=sync,dc=test,dc=local",
    "bind_password": "pw123",
    "user_count": 30,
    "org_count": 8,
    "org_depth": 4,
    "seed": 42,
    "edge_cases": True,
    "multi_dept_ratio": 0.3,
    "inactive_ratio": 0.2,
    "latency_ms": 0,
    "error_rate": 0.0,
    "keep_running": False,
    "description": "自动化参数验证",
})
print("create:", code, created.get("id") if isinstance(created, dict) else created)
cid = created["id"] if isinstance(created, dict) else None
if not cid:
    raise SystemExit(1)

# 2. 启动
code, started = api("POST", f"/mock-ldaps/{cid}/start")
print("start:", code, str(started)[:150])

# 3. 拉数据摘要
time.sleep(2)
code, data = api("GET", f"/mock-ldaps/{cid}/data")
if code == 200 and isinstance(data, dict):
    print("counts:", data.get("counts"))
    print("config:", json.dumps(data.get("config"), ensure_ascii=False))
    ek = data.get("edge_kinds") or data.get("extras") or {}
    print("edge:", json.dumps(ek, ensure_ascii=False)[:400])
else:
    print("data:", code, str(data)[:200])

# 4. TCP 连通性
import socket

s = socket.socket()
s.settimeout(3)
try:
    s.connect(("127.0.0.1", 19044))
    print("tcp port 19044: OK")
finally:
    s.close()

# 5. 清理
api("POST", f"/mock-ldaps/{cid}/stop")
code, _ = api("DELETE", f"/mock-ldaps/{cid}")
print("cleanup:", code)
print("DONE")
