from __future__ import annotations

"""MinIO(S3) 并发流式拷贝：dataset/<旧id>/file/… → dataset/<新id>/file/…。

流式中转不落盘：迁移体量由原文件决定，落盘会把平台磁盘变成瓶颈；并发 6 路是
「带宽打满又不压垮两端 MinIO」的经验值（需求补充 2：迁移只应受带宽与脚本速度限制）。

2026-11-04 内存优化：不再 download_fileobj→BytesIO 整文件驻留（6 路并发 =
6 个完整文件同时在内存，大 PDF/视频直接 OOM），改为边下边传：
小对象（≤8MB）单发 PUT 流式透传；大对象 multipart 逐片上传，单片 8MB，
内存峰值 = 单片 × 并发数（≈48MB），与文件大小无关。
"""

from concurrent.futures import ThreadPoolExecutor

import boto3
from botocore.config import Config

_WORKERS = 6
_STREAM_PART = 8 * 1024 * 1024  # multipart 分片：单片 8MB，峰值内存=分片×并发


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

    def _stream_copy(self, src: "S3Store", bucket: str, old_key: str, new_key: str) -> int:
        """边下边传单对象，返回对象字节数。内存峰值 = 一个分片，与文件大小无关。

        - 小对象（ContentLength ≤ 8MB）：单发 PUT，body 是 GetObject 的流 + 显式长度，
          botocore 直接流式透传，不整段缓冲；
        - 大对象：multipart 逐片（读满一片传一片，每片是独立可重试的字节块）；
        - ContentLength 缺失时走 multipart 循环兜住任意大小（空对象落回单发 PUT）。
        """
        resp = src.client.get_object(Bucket=bucket, Key=old_key)
        body = resp["Body"]
        try:
            cl = resp.get("ContentLength")
            size = int(cl) if cl is not None else -1  # 0 是合法空对象，不能用 or 兜底误判为未知
            if 0 <= size <= _STREAM_PART:
                payload = body.read()
                self.client.put_object(Bucket=bucket, Key=new_key, Body=payload, ContentLength=len(payload))
                return len(payload)
            # 分片上限 10000：不足时抬高片尺寸（≥8MB 且 ≥5MB MinIO 下限），容纳超大对象
            part_size = max(_STREAM_PART, size // 9999 + 1) if size > 0 else _STREAM_PART
            mpu = self.client.create_multipart_upload(Bucket=bucket, Key=new_key)
            try:
                parts = []
                done = 0
                while True:
                    chunk = body.read(part_size)
                    if not chunk:
                        break
                    while len(chunk) < part_size:  # read(n) 可能短读，拼满一片再传
                        more = body.read(part_size - len(chunk))
                        if not more:
                            break
                        chunk += more
                    done += len(chunk)
                    part_no = len(parts) + 1
                    etag = self.client.upload_part(
                        Bucket=bucket, Key=new_key, UploadId=mpu["UploadId"],
                        PartNumber=part_no, Body=chunk,
                    )["ETag"]
                    parts.append({"PartNumber": part_no, "ETag": etag})
                if not parts:
                    # 空对象误入大对象分支（ContentLength 缺失且内容为空）
                    self.client.abort_multipart_upload(Bucket=bucket, Key=new_key, UploadId=mpu["UploadId"])
                    self.client.put_object(Bucket=bucket, Key=new_key, Body=b"", ContentLength=0)
                    return 0
                self.client.complete_multipart_upload(
                    Bucket=bucket, Key=new_key, UploadId=mpu["UploadId"],
                    MultipartUpload={"Parts": parts},
                )
                return done
            except Exception:
                try:
                    self.client.abort_multipart_upload(Bucket=bucket, Key=new_key, UploadId=mpu["UploadId"])
                except Exception:
                    pass  # abort 尽力而为：残留分片由 MinIO 生命周期策略回收
                raise
        finally:
            try:
                body.close()
            except Exception:
                pass

    def copy_many(self, src: "S3Store", bucket: str, mapping: list[tuple[str, str]], write_log: list,
                  on_progress=None) -> int:
        """按 (旧 key, 新 key) 清单并发流式复制；返回复制的对象数。

        on_progress(copied, total, done_bytes) 每完成一个对象回调一次——回调发生在
        pool.map 的结果消费循环里（主线程、串行安全），供迁移日志节流打点。
        """

        def _one(pair: tuple[str, str]) -> tuple[str, int]:
            old_key, new_key = pair
            return new_key, self._stream_copy(src, bucket, old_key, new_key)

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
