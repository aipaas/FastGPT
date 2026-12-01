#!/usr/bin/env python3
"""Paramiko 版远程执行（替代 scripts/_rexec.ps1，免 Posh-SSH 依赖）。

用法: python scripts/_rexec.py "shell 命令"
"""
import sys

import paramiko

HOST = "10.109.96.155"
USER = "ubuntu"
PASS = "Admin@123."


def main() -> int:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "hostname && pwd"
    # Windows 控制台默认 GBK，远端输出里的 ✓/中文会把 stdout 打崩
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(HOST, username=USER, password=PASS, timeout=20)
    _, out, err = client.exec_command(cmd, timeout=300)
    exit_code = out.channel.recv_exit_status()
    sys.stdout.write(out.read().decode("utf-8", "replace"))
    sys.stderr.write(err.read().decode("utf-8", "replace"))
    print(f"\nEXIT={exit_code}")
    client.close()
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
