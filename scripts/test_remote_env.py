# 从 10.109.96.44 节点探测平台各 IP 的可达性（找出 mock 回连用 IP）
import sys

sys.path.insert(0, r"D:\project\AI_Builder_ENV\backend")
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from tools.fastgpt_deploy import ssh_connect, run_ssh_command

client = ssh_connect("10.109.96.44", 22345, "root", "adminsangfornetwork")
ips = ["10.49.20.36", "10.48.52.12"]

for ip in ips:
    code, out, err = run_ssh_command(
        client, f"ping -c 2 -W 2 {ip} >/dev/null 2>&1 && echo PING_OK || echo PING_FAIL", timeout=30)
    print(f"{ip}: {(out or '').strip()}")

client.close()
print("REACH DONE")
