#!/usr/bin/env python3
"""Paramiko 版远程上传（替代 scripts/_rput.ps1，免 Posh-SSH 依赖）。

sync_to_remote.py 不含 backend/tests（SYNC_ITEMS 里没有），跑远程用例前用本脚本补：
    python scripts/_rput.py backend/tests /home/ubuntu/AI_Builder_ENV/backend/tests

用法: python scripts/_rput.py <本地路径> <远端路径>
目录会递归上传（覆盖同名文件），单文件直接传。

注意：Git Bash 会把 `/home/...` 这类参数自动改写成 `C:/Program Files/Git/home/...`
（MSYS 路径转换），脚本已自动纠正；也可用 MSYS2_ARG_CONV_EXCL='*' 规避。
"""
import os
import sys

import paramiko

HOST = "10.109.96.155"
USER = "ubuntu"
PASS = "Admin@123."

_REMOTE_ROOTS = ("/home/", "/root/", "/opt/", "/tmp/", "/var/", "/etc/", "/usr/")


def _fix_msys_path(path: str) -> str:
    """纠正 Git Bash 的 MSYS 参数改写：`C:/Program Files/Git/home/x` → `/home/x`。"""
    if len(path) >= 3 and path[1] == ":" and path[0].isalpha():
        for root in _REMOTE_ROOTS:
            idx = path.find(root)
            if idx > 0:
                return path[idx:]
    return path


def _mkdir_p(sftp, remote_dir: str) -> None:
    parts = remote_dir.replace("\\", "/").split("/")
    path = ""
    for part in parts:
        if not part:
            continue
        path += "/" + part
        try:
            sftp.stat(path)
        except IOError:
            sftp.mkdir(path)


def _put_dir(sftp, local_dir: str, remote_dir: str, count: list) -> None:
    _mkdir_p(sftp, remote_dir)
    for entry in sorted(os.listdir(local_dir)):
        if entry in ("__pycache__", ".pytest_cache", "node_modules") or entry.endswith(".pyc"):
            continue
        local_path = os.path.join(local_dir, entry)
        remote_path = f"{remote_dir.rstrip('/')}/{entry}"
        if os.path.isdir(local_path):
            _put_dir(sftp, local_path, remote_path, count)
        else:
            sftp.put(local_path, remote_path)
            count[0] += 1
            print(f"  上传: {remote_path}")


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__)
        return 2
    local_path, remote_path = sys.argv[1], _fix_msys_path(sys.argv[2])
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(HOST, username=USER, password=PASS, timeout=20)
    sftp = client.open_sftp()
    count = [0]
    try:
        if os.path.isdir(local_path):
            _put_dir(sftp, local_path, remote_path, count)
        else:
            sftp.put(local_path, remote_path)
            count[0] += 1
            print(f"  上传: {remote_path}")
    finally:
        sftp.close()
        client.close()
    print(f"=== 完成，共 {count[0]} 个文件 ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
