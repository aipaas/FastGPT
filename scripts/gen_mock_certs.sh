#!/usr/bin/env bash
# 生成 FastGPT Mock 工具 Server 的自签 TLS 证书（--enable-https=1 时实例启动前需存在）。
#
# 用法:
#   bash scripts/gen_mock_certs.sh [repo_root] [additional_ip]
# 示例:
#   bash scripts/gen_mock_certs.sh                          # 用仓库根目录, 只含回环 SAN
#   bash scripts/gen_mock_certs.sh . 10.109.96.128          # 追加平台内网 IP 到 SAN
#
# 产物: <repo_root>/backend/tools/certs/{cert.pem,key.pem}
# 由 mock_tool_server.py 启动时按「本文件同目录 certs/」读取。
# 证书为演示自签: FastGPT/浏览器连接该 https 需放行自签
#   (FastGPT Node 侧 NODE_TLS_REJECT_UNAUTHORIZED=0 或信任该 CA; curl 用 -k)。
# 不新增任何 pip 依赖, 仅用系统 openssl。
set -euo pipefail

ROOT="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
EXTRA_IP="${2:-}"
DIR="$ROOT/backend/tools/certs"
mkdir -p "$DIR"
cd "$DIR"

SAN="IP:127.0.0.1,DNS:localhost"
if [ -n "$EXTRA_IP" ]; then
  SAN="$SAN,IP:${EXTRA_IP}"
fi

# MSYS_NO_PATHCONV=1 不可省：Git Bash 会把 `-subj "/CN=..."` 当路径转换成
# `D:/software/Git/CN=...`，openssl 随即报 "subject name is expected to be in the format
# /type0=value0/..."，于是**只写出 key.pem、不生成 cert.pem**（服务端随后因缺证书拒绝启动）。
# 该变量在 Linux 上无副作用（脚本只跑 bash）。
MSYS_NO_PATHCONV=1 openssl req -x509 -newkey rsa:2048 -sha256 -days 3650 -nodes \
  -keyout key.pem -out cert.pem \
  -subj "/CN=FastGPT-Mock-Tools" \
  -addext "subjectAltName=${SAN}"

echo "generated:"
echo "  cert: $DIR/cert.pem"
echo "  key : $DIR/key.pem"
