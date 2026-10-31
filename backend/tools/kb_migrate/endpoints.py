from __future__ import annotations

"""目标环境端点解析：SSH 上跑 kubectl 拿三库 ClusterIP 与连接凭证。

为什么不存库：平台的 fastgpt_envs 只登记 SSH/登录凭证（见
backend/app/models.py FastGPTEnv），三库口令属于环境内部实现细节，
只在运行时从 fastgpt pod 的 env 读取——平台不落任何目标库口令，
换版本/改密后也不需要平台跟着改。

实测（A=10.109.96.124 / B=10.109.96.125 同构）：
  kubectl get svc → fastgpt-mongodb / milvus / fastgpt-minio 三个 ClusterIP；
  fastgpt pod env → MONGODB_URI / MILVUS_ADDRESS / STORAGE_* 一族。
"""

from dataclasses import dataclass

from .ssh_tunnel import SshGateway

# 服务名是 chart 固定值（两环境实测一致）；若换 chart 需同步改这里。
_SVC_MONGO = "fastgpt-mongodb"
_SVC_MILVUS = "milvus"
_SVC_MINIO = "fastgpt-minio"


class EndpointError(RuntimeError):
    """端点解析失败（不是 FastGPT 环境 / 结构变了）。"""


@dataclass
class EnvEndpoints:
    mongo_ip: str
    mongo_port: int
    mongo_user: str
    mongo_password: str
    mongo_db: str
    milvus_ip: str
    milvus_port: int
    milvus_db: str          # 实测数据在独立库 "fastgpt"，default 库是空的
    s3_ip: str
    s3_port: int
    s3_ak: str
    s3_sk: str
    s3_private_bucket: str
    s3_public_bucket: str
    s3_force_path_style: bool


def _cluster_ips(gw: SshGateway) -> dict[str, str]:
    code, out, err = gw.run(
        f"kubectl get svc -n default {_SVC_MONGO} {_SVC_MILVUS} {_SVC_MINIO} "
        "-o custom-columns=NAME:.metadata.name,IP:.spec.clusterIP --no-headers"
    )
    if code != 0:
        raise EndpointError(f"kubectl get svc 失败：{err.strip() or out.strip()}")
    ips: dict[str, str] = {}
    for line in out.splitlines():
        parts = line.split()
        if len(parts) == 2:
            ips[parts[0]] = parts[1]
    missing = [n for n in (_SVC_MONGO, _SVC_MILVUS, _SVC_MINIO) if n not in ips]
    if missing:
        raise EndpointError(f"集群里找不到服务 {missing}——该环境可能不是 FastGPT 部署")
    return ips


def _fastgpt_pod_env(gw: SshGateway) -> dict[str, str]:
    # fastgpt 主 pod 命名形态 fastgpt-<replicaset-hash>-<pod-hash>；
    # 用 hex 正则排除 fastgpt-aiproxy / fastgpt-pro 等同前缀兄弟 pod。
    code, out, err = gw.run(
        "kubectl get pods -n default --no-headers | "
        "awk '$1 ~ /^fastgpt-[0-9a-f]+-[a-z0-9]+$/ {print $1; exit}'"
    )
    pod = out.strip()
    if code != 0 or not pod:
        raise EndpointError(f"找不到 fastgpt 主 pod：{err.strip() or out.strip()}")
    code, out, err = gw.run(f"kubectl exec {pod} -- env", timeout=60)
    if code != 0:
        raise EndpointError(f"读取 fastgpt pod env 失败：{err.strip()}")
    env: dict[str, str] = {}
    for line in out.splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            env[k.strip()] = v
    return env


def _parse_mongo_uri(uri: str) -> tuple[str, str, str]:
    """从 MONGODB_URI 抠出 user / password / db 名（authSource 等参数原样保留给调用方）。"""
    try:
        scheme_sep = uri.index("://")
        rest = uri[scheme_sep + 3 :]
        at = rest.rindex("@")
        creds = rest[:at]
        user, password = creds.split(":", 1)
        path_and_params = rest[at + 1 :]
        path = path_and_params.split("?", 1)[0]
        db = path.split("/", 1)[1] if "/" in path else "fastgpt"
        return user, password, db
    except ValueError as exc:
        raise EndpointError(f"MONGODB_URI 格式不符合预期：{uri[:40]}…") from exc


def resolve_endpoints(gw: SshGateway) -> EnvEndpoints:
    """解析一台环境的三库端点与凭证。gw 由调用方持有并负责 close。"""
    ips = _cluster_ips(gw)
    env = _fastgpt_pod_env(gw)

    mongo_uri = env.get("MONGODB_URI", "")
    if not mongo_uri:
        raise EndpointError("fastgpt pod env 缺 MONGODB_URI——版本结构可能已变化")
    user, password, db = _parse_mongo_uri(mongo_uri)

    milvus_addr = env.get("MILVUS_ADDRESS", "")  # http://milvus.default:19530
    s3_endpoint = env.get("STORAGE_S3_ENDPOINT", "")  # http://fastgpt-minio.default:9000
    if not milvus_addr or not s3_endpoint:
        raise EndpointError("fastgpt pod env 缺 MILVUS_ADDRESS / STORAGE_S3_ENDPOINT")

    return EnvEndpoints(
        mongo_ip=ips[_SVC_MONGO],
        mongo_port=27017,
        mongo_user=user,
        mongo_password=password,
        mongo_db=db,
        milvus_ip=ips[_SVC_MILVUS],
        milvus_port=int(milvus_addr.rsplit(":", 1)[1].strip("/")),
        milvus_db="fastgpt",  # 实测 database/list = ["default","fastgpt"]，数据在 fastgpt
        s3_ip=ips[_SVC_MINIO],
        s3_port=int(s3_endpoint.rsplit(":", 1)[1].strip("/")),
        s3_ak=env.get("STORAGE_ACCESS_KEY_ID", ""),
        s3_sk=env.get("STORAGE_SECRET_ACCESS_KEY", ""),
        s3_private_bucket=env.get("STORAGE_PRIVATE_BUCKET", "fastgpt-private"),
        s3_public_bucket=env.get("STORAGE_PUBLIC_BUCKET", "fastgpt-public"),
        s3_force_path_style=env.get("STORAGE_S3_FORCE_PATH_STYLE", "true").lower() == "true",
    )
