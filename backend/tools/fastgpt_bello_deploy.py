#!/usr/bin/env python3
"""
FastGPT Bello 部署工具
功能：通过 Bello API 在 HCI 环境上部署 FastGPT 虚拟机

调用方式: from backend.tools.fastgpt_bello_deploy import bello_deploy_fastgpt
"""

import requests
from typing import Generator
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

BELLO_URL = "http://Bello.sangfor.com"
DEPLOY_DISKS = [150, 50, 100, 300]


def _get_bello_token(user_id: str, code: str) -> str:
    """获取 Bello 访问 token"""
    url = f"{BELLO_URL}/bello/users/token-get"
    resp = requests.post(
        url,
        json={"account": user_id, "code": code},
        headers={"Content-Type": "application/json"},
        verify=False,
        timeout=30,
    )
    data = resp.json().get("data", {})
    token = data.get("accessToken")
    if not token:
        raise RuntimeError(f"获取 Bello token 失败: {data}")
    return token


def bello_deploy_fastgpt(
    hci_ip: str,
    hci_username: str,
    hci_password: str,
    target_ip: str,
    cpu: int,
    memory: int,
    vma_url: str,
    bello_user_id: str,
    bello_code: str,
) -> Generator[dict, None, None]:
    """
    通过 Bello API 部署 FastGPT 虚拟机。
    Yields {"level": str, "message": str} 事件字典。
    """
    yield {"level": "INFO", "message": f"部署参数:"}
    yield {"level": "INFO", "message": f"  HCI: {hci_ip} ({hci_username})"}
    yield {"level": "INFO", "message": f"  目标IP: {target_ip}"}
    yield {"level": "INFO", "message": f"  规格: {cpu}核 {memory}GB"}
    yield {"level": "INFO", "message": f"  磁盘: {DEPLOY_DISKS}"}
    yield {"level": "INFO", "message": f"  VMA: {vma_url}"}

    # Step 1: 获取 Bello token
    yield {"level": "INFO", "message": "正在获取 Bello 认证 token..."}
    try:
        token = _get_bello_token(bello_user_id, bello_code)
        yield {"level": "INFO", "message": "Bello 认证成功"}
    except Exception as e:
        yield {"level": "ERROR", "message": f"Bello 认证失败: {e}"}
        yield {"level": "END", "message": "部署失败", "code": 1}
        return

    # Step 2: 调用部署 API
    yield {"level": "INFO", "message": "正在调用 Bello 部署 API..."}
    deploy_url = f"{BELLO_URL}/bello/testbed/ai-paas/deploy"
    headers = {"Content-Type": "application/json", "authorization": token}
    payload = {
        "hci_ip": hci_ip,
        "hci_username": hci_username,
        "hci_password": hci_password,
        "file_path": vma_url,
        "ip": target_ip,
        "cpu": cpu,
        "mem_gb": memory,
        "disks": DEPLOY_DISKS,
        "nics": [],
    }

    yield {"level": "INFO", "message": f"请求参数: hci_ip={hci_ip}, hci_username={hci_username}, hci_password={hci_password}"}

    try:
        resp = requests.post(
            deploy_url,
            json=payload,
            headers=headers,
            verify=False,
            timeout=600,
        )
        result = resp.json()
    except requests.exceptions.Timeout:
        yield {"level": "ERROR", "message": "Bello API 请求超时（600s）"}
        yield {"level": "END", "message": "部署失败", "code": 1}
        return
    except Exception as e:
        yield {"level": "ERROR", "message": f"Bello API 请求异常: {e}"}
        yield {"level": "END", "message": "部署失败", "code": 1}
        return

    # Step 3: 处理响应
    yield {"level": "INFO", "message": f"Bello API 响应: {result}"}

    code = result.get("code", -1)
    if code == 200 or code == 0 or result.get("success") or result.get("result"):
        task_id = result.get("data", "")
        yield {"level": "DONE", "message": f"部署任务已提交成功，任务ID: {task_id}"}
        yield {"level": "END", "message": "API 调用成功，具体进度请留意 DIM 消息", "code": 0}
    else:
        msg = result.get("message") or result.get("msg") or str(result)
        yield {"level": "ERROR", "message": f"部署失败: {msg}"}
        yield {"level": "END", "message": "部署失败", "code": 1}
