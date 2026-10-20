# 轮询观察对接日志直到结束
import json
import sys
import time
import urllib.request

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

req = urllib.request.Request(
    "http://127.0.0.1:21555/api/auth/login",
    data=json.dumps({"username": "21554", "password": "21554"}).encode(),
    headers={"Content-Type": "application/json"}, method="POST")
with urllib.request.urlopen(req, timeout=10) as r:
    token = json.loads(r.read().decode())["token"]

last = 0
for _ in range(90):
    time.sleep(2)
    req = urllib.request.Request(
        "http://127.0.0.1:21555/api/mock-ldaps/2/sync-log",
        headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=10) as r:
        st = json.loads(r.read().decode())
    entries = st.get("entries", [])
    for e in entries[last:]:
        print(f"{e['ts'][11:19]} [{e['level']}] {e['message'][:150]}")
    last = len(entries)
    if not st.get("running") and entries:
        print("=== finished, last:", json.dumps(st.get("last"), ensure_ascii=False)[:300])
        break
