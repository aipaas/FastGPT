# 重启后端：杀旧进程 → 起新进程（脱离父进程，命令返回后继续存活）
import os
import socket
import subprocess
import sys
import time

import psutil

ROOT = r"D:\project\AI_Builder_ENV"
PORT = 21555

# 1. 杀掉所有 uvicorn 后端进程
for _ in range(3):
    killed = 0
    for p in psutil.process_iter(["pid", "name", "cmdline"]):
        try:
            cl = " ".join(p.info["cmdline"] or [])
            if "python" in p.info["name"].lower() and "uvicorn" in cl and "restart_backend" not in cl:
                p.kill()
                killed += 1
        except Exception:
            pass
    if killed == 0:
        break
    time.sleep(1.2)

# 2. 确认端口已释放
for _ in range(10):
    s = socket.socket()
    s.settimeout(1)
    try:
        s.connect(("127.0.0.1", PORT))
        s.close()
        print("port still open, waiting...")
        time.sleep(1)
    except Exception:
        print("port released")
        break

# 3. 启动新后端（DETACHED_PROCESS 让它独立于本脚本存活）
flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
logf = open(os.path.join(ROOT, "backend.err.log"), "ab")
proc = subprocess.Popen(
    [sys.executable, "-m", "uvicorn", "backend.app.main:app", "--host", "0.0.0.0", "--port", str(PORT)],
    cwd=ROOT,
    stdout=logf,
    stderr=logf,
    creationflags=flags,
    close_fds=True,
)
print("spawned backend pid:", proc.pid)

# 4. 等待就绪
deadline = time.time() + 40
ok = False
while time.time() < deadline:
    time.sleep(1.5)
    try:
        import urllib.request

        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/mock-ldaps/1/sync-log", timeout=3) as r:
            print("BACKEND READY:", r.read().decode()[:60])
            ok = True
            break
    except urllib.error.HTTPError as e:
        print("HTTP", e.code)
        ok = True
        break
    except Exception:
        continue

if not ok:
    print("backend not ready in 40s; log tail:")
    logf.flush()
    try:
        with open(os.path.join(ROOT, "backend.err.log"), "rb") as f:
            f.seek(max(0, f.seek(0, 2) - 2500))
            print(f.read().decode(errors="replace"))
    except Exception as e:
        print("log read fail:", e)
