#!/usr/bin/env python3
"""
同步项目到远程服务器脚本 (使用paramiko SFTP)
用法: python sync_to_remote.py
"""

import os
import sys
from pathlib import Path
import paramiko

# 配置（部署目标 = 10.109.96.155：new_ui 分支代码的实测部署机；128 已弃用不管）
REMOTE_HOST = "10.109.96.155"
REMOTE_PORT = 22
REMOTE_USER = "ubuntu"
REMOTE_PASSWORD = "Admin@123."
REMOTE_DIR = "/home/ubuntu/AI_Builder_ENV"

# 获取项目根目录
SCRIPT_DIR = Path(__file__).parent.parent
LOCAL_DIR = SCRIPT_DIR

# 要同步的目录和文件 (使用正斜杠路径)
SYNC_ITEMS = [
    ("backend/app", True),
    ("backend/tools", True),
    ("backend/requirements.txt", False),
    ("frontend/src", True),
    # 构建契约的一部分：远端 npm install/run build 只认远端自己的清单与配置，
    # 不同步会出现「依赖/别名漂移→缺包或 @/ 解析失败→构建失败」（实测踩坑）
    ("frontend/package.json", False),
    ("frontend/package-lock.json", False),
    ("frontend/tsconfig.json", False),
    ("frontend/tsconfig.app.json", False),
    ("frontend/tsconfig.node.json", False),
    ("frontend/vite.config.ts", False),
    ("frontend/index.html", False),
    ("frontend/components.json", False),
    ("changelogs", True),
    ("scripts", True),
    ("CHANGELOG.md", False),
    ("README.md", False),
    ("docker-compose.yml", False),
    ("Dockerfile.backend", False),
    ("Dockerfile.frontend", False),
    ("nginx.conf", False),
    ("Makefile", False),
]

# 排除的文件/目录
EXCLUDE_PATTERNS = ['__pycache__', '.pyc', '.git', 'node_modules', '.idea', '.db', 'dist']


def should_exclude(name):
    """检查是否应该排除"""
    for pattern in EXCLUDE_PATTERNS:
        if pattern in name:
            return True
    return False


def get_ssh_sftp():
    """创建SSH和SFTP连接"""
    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    ssh.connect(REMOTE_HOST, port=REMOTE_PORT, username=REMOTE_USER, password=REMOTE_PASSWORD)
    sftp = ssh.open_sftp()
    return ssh, sftp


def ensure_remote_dir(sftp, remote_path):
    """递归创建远程目录"""
    dirs = []
    path = remote_path
    while path != '/':
        try:
            sftp.stat(path)
            break
        except FileNotFoundError:
            dirs.append(path)
            path = os.path.dirname(path)

    for d in reversed(dirs):
        try:
            sftp.mkdir(d)
        except:
            pass


def upload_dir(sftp, local_path, remote_path):
    """上传目录"""
    ensure_remote_dir(sftp, remote_path)

    for item in os.listdir(local_path):
        if should_exclude(item):
            continue

        local_item = os.path.join(local_path, item)
        # 关键：使用正斜杠连接远程路径
        remote_item = remote_path + "/" + item

        if os.path.isdir(local_item):
            upload_dir(sftp, local_item, remote_item)
        else:
            upload_file(sftp, local_item, remote_item)


def upload_file(sftp, local_path, remote_path):
    """上传单个文件"""
    ensure_remote_dir(sftp, os.path.dirname(remote_path))
    sftp.put(local_path, remote_path)
    print(f"  已上传: {os.path.basename(local_path)}")


def sync():
    """执行同步"""
    print(f"=== 开始同步到 {REMOTE_USER}@{REMOTE_HOST}:{REMOTE_DIR} ===\n")

    ssh, sftp = get_ssh_sftp()

    try:
        for local_rel, is_dir in SYNC_ITEMS:
            local_path = str(LOCAL_DIR / local_rel)
            # 关键：使用正斜杠拼接远程路径
            remote_path = REMOTE_DIR + "/" + local_rel

            if not os.path.exists(local_path):
                print(f"跳过 (不存在): {local_rel}")
                continue

            print(f">>> 同步: {local_rel}")

            if is_dir:
                upload_dir(sftp, local_path, remote_path)
            else:
                upload_file(sftp, local_path, remote_path)

        print("\n=== 同步完成 ===")

    except Exception as e:
        print(f"\n同步失败: {e}")
        raise
    finally:
        sftp.close()
        ssh.close()


if __name__ == "__main__":
    sync()