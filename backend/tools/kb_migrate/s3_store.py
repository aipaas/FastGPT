from __future__ import annotations

"""MinIO(S3) 并发流式拷贝：dataset/<旧id>/file/… → dataset/<新id>/file/…。

流式中转（download_fileobj → upload_fileobj）不落盘：迁移体量由原文件
决定，落盘会把平台磁盘变成瓶颈；并发 6 路是「带宽打满又不压垮两端
MinIO」的经验值（需求补充 2：迁移只应受带宽与脚本速度限制）。
"""

import io
from concurrent.futures import ThreadPoolExecutor

import boto3
from botocore.config import Config

_WORKERS = 6


class S3Store:
    def __init__(self, local_port: int, ak: str, sk: str, force_path_style: bool = True):
        # local_port = SSH 隧道映射的本地端口（MinIO ClusterIP 从平台侧不可达）
        self.client = boto3.client(
            "s3",
            endpoint_url=f"http://127.0.0.1:{local_port}",
            aws_access_key_id=ak,
            aws_secret_access_key=sk,
            region_name="us-east-1",  # 实测 STORAGE_REGION=us-east-1，MinIO 不校验但签名要带
            config=Config(
                retries={"max_attempts": 3},
                s3={"addressing_style": "path" if force_path_style else "auto"},
                signature_version="s3v4",
            ),
        )

    def ping(self, bucket: str) -> None:
        self.client.head_bucket(Bucket=bucket)

    def list_keys(self, bucket: str, prefix: str) -> list[str]:
        keys: list[str] = []
        paginator = self.client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=bucket, Prefix=prefix):
            for obj in page.get("Contents", []):
                keys.append(obj["Key"])
        return keys

    def copy_many(self, src: "S3Store", bucket: str, mapping: list[tuple[str, str]], write_log: list,
                  on_progress=None) -> int:
        """按 (旧 key, 新 key) 清单并发复制；返回复制的对象数。

        on_progress(copied, total, done_bytes) 每完成一个对象回调一次——回调发生在
        pool.map 的结果消费循环里（主线程、串行安全），供迁移日志节流打点。
        """

        def _one(pair: tuple[str, str]) -> tuple[str, int]:
            old_key, new_key = pair
            buf = io.BytesIO()
            src.client.download_fileobj(bucket, old_key, buf)
            # 字节数必须在 upload 前取（下载完游标在末尾=tell 即大小）：s3transfer
            # 完成 upload 后会替调用方 close buf（upload.py: self._fileobj.close()），
            # 事后 getbuffer()/seek 都会抛 "I/O operation on closed file."（2026-11-02 踩坑）
            size = buf.tell()
            buf.seek(0)
            self.client.upload_fileobj(buf, bucket, new_key)
            return new_key, size

        copied = 0
        done_bytes = 0
        with ThreadPoolExecutor(max_workers=_WORKERS) as pool:
            for new_key, size in pool.map(_one, mapping):
                write_log.append(("s3", bucket, [new_key]))
                copied += 1
                done_bytes += size
                if on_progress:
                    on_progress(copied, len(mapping), done_bytes)
        return copied

    def undo(self, bucket: str, keys: list[str]) -> None:
        # MinIO 对批量 DeleteObjects 强制要求 Content-MD5 头（boto3 不自动
        # 携带，实测报 MissingContentMD5）——回滚改为逐个 delete_object，
        # 对象数有限（每库几十个），逐删既绕开该要求又保留逐条容错。
        for key in keys:
            try:
                self.client.delete_object(Bucket=bucket, Key=key)
            except Exception:
                pass  # 回滚尽力而为：单个对象删不掉不应中断整批（migrator 会汇总残留）
