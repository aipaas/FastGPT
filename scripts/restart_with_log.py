#!/usr/bin/env python3
"""在远程服务器重新构建前端并重启后端（带日志）"""

import paramiko
import sys

sys.stdout.reconfigure(encoding='utf-8', errors='replace')

REMOTE_HOST = "10.109.96.128"
REMOTE_PORT = 22
REMOTE_USER = "yangjh"
REMOTE_PASSWORD = "yjh970706"
REMOTE_DIR = "/home/yangjh/workspace/AI_Builder_ENV"

ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect(REMOTE_HOST, port=REMOTE_PORT, username=REMOTE_USER, password=REMOTE_PASSWORD)

print("=== 在远程服务器执行操作 ===\n", flush=True)

# 1. 杀掉所有uvicorn进程
print(">>> 杀掉旧进程...", flush=True)
stdin, stdout, stderr = ssh.exec_command(f"pkill -f 'uvicorn backend.app.main:app'")
stdout.read()

# 2. 创建日志目录
print(">>> 创建日志目录...", flush=True)
stdin, stdout, stderr = ssh.exec_command(f"mkdir -p {REMOTE_DIR}/logs")
stdout.read()

# 3. 启动后端（带日志）
# 注意：必须加 "< /dev/null"，否则后台进程会持有 SSH 通道的 stdin fd，
# 导致 stdout.read() 永远等不到 EOF 而阻塞（paramiko + nohup 经典问题）
print(">>> 启动后端服务（带日志）...", flush=True)
# 注意：必须在括号子 shell 中后台执行 nohup，否则 `cd X && nohup ... &` 会把
# 整个列表放到后台，子 shell 仍在前台等待 uvicorn 退出，SSH 通道收不到 EOF，
# stdout.read() 会一直阻塞到超时（paramiko 经典问题）。
stdin, stdout, stderr = ssh.exec_command(
    f"cd {REMOTE_DIR} && (nohup backend/venv/bin/uvicorn backend.app.main:app "
    f"--host 0.0.0.0 --port 21555 --reload > logs/backend.log 2>&1 < /dev/null &)",
    timeout=30,
)
stdout.read()

# 4. 等待启动并检查
import time
time.sleep(3)

# 5. 检查进程
stdin, stdout, stderr = ssh.exec_command(f"ps aux | grep uvicorn | grep -v grep")
output = ''.join(c if ord(c) < 128 else ' ' for c in stdout.read().decode())
print("\n>>> 服务状态:", flush=True)
print(output, flush=True)

# 6. 查看启动日志
stdin, stdout, stderr = ssh.exec_command(f"tail -50 {REMOTE_DIR}/logs/backend.log")
output = ''.join(c if ord(c) < 128 else ' ' for c in stdout.read().decode())
print("\n>>> 启动日志:", flush=True)
print(output, flush=True)

print("\n=== 完成 ===", flush=True)
print("访问: http://10.109.96.128:21555", flush=True)

ssh.close()
