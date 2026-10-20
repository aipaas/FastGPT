#!/usr/bin/env python3
"""在远程服务器重新构建前端并重启后端"""

import paramiko
import sys
import os

# 强制使用 UTF-8 输出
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

# 2. 重新构建前端
print(">>> 重新构建前端...", flush=True)
stdin, stdout, stderr = ssh.exec_command(f"cd {REMOTE_DIR}/frontend && npm run build 2>&1 | tail -5")
output = stdout.read().decode('utf-8', errors='replace')
# 过滤特殊字符
output = ''.join(c if ord(c) < 128 else ' ' for c in output)
print(output, flush=True)

# 3. 启动后端
print(">>> 启动后端服务...", flush=True)
stdin, stdout, stderr = ssh.exec_command(f"cd {REMOTE_DIR} && nohup backend/venv/bin/uvicorn backend.app.main:app --host 0.0.0.0 --port 21555 --reload > /dev/null 2>&1 &")
stdout.read()

# 4. 检查服务状态
stdin, stdout, stderr = ssh.exec_command(f"sleep 2 && ps aux | grep uvicorn | grep -v grep")
print("\n>>> 服务状态:", flush=True)
output = stdout.read().decode('utf-8', errors='replace')
output = ''.join(c if ord(c) < 128 else ' ' for c in output)
print(output, flush=True)

print("=== 完成 ===\n", flush=True)
print("请刷新浏览器页面 (Ctrl+Shift+R 强制刷新)", flush=True)

ssh.close()
