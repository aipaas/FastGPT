#!/usr/bin/env python3
"""kb_migrate 内存优化与进度汇总的纯逻辑冒烟（不连任何远端，本地秒级跑完）。

覆盖 2026-11-04 两批改动的新机制：
  1. S3Store._stream_copy：小对象单发 PUT / 大对象 multipart 逐片 / 短读拼满 / 失败 abort；
  2. MilvusStore._iter_paged：id 游标批生成器（每批至多 _BATCH_ROWS，游标单调前进）；
  3. migrator._OverallBar：所有阶段汇总为一根进度条的百分比折算。

验证体例沿用仓库 scripts/smoke_*：每条断言注明「哪种错误改法会让它退化成恒真」。
用法: python scripts/smoke_kb_migrate_stream.py
"""
from __future__ import annotations

import io
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from tools.kb_migrate.milvus_store import _BATCH_ROWS, MilvusStore  # noqa: E402
from tools.kb_migrate.s3_store import _STREAM_PART, S3Store  # noqa: E402

FAILURES = []


def check(cond: bool, why: str) -> None:
    if cond:
        print(f"  ok - {why}")
    else:
        print(f"FAIL - {why}")
        FAILURES.append(why)


class ShortReadBody(io.RawIOBase):
    """每次 read(n) 最多返回 step 字节的流：模拟网络短读，逼出拼片循环。"""

    def __init__(self, data: bytes, step: int = 1024):
        self._buf = io.BytesIO(data)
        self._step = step
        self.max_request = 0

    def readable(self):
        return True

    def read(self, size=-1):
        if not size or size < 0:  # 遵守 io 契约：不带参数读到 EOF
            return self._buf.read()
        self.max_request = max(self.max_request, size)
        return self._buf.read(min(size, self._step))


class FakeSrcClient:
    def __init__(self, payload: bytes, content_length=None):
        self.payload = payload
        self.content_length = content_length if content_length is not None else len(payload)

    def get_object(self, Bucket, Key):
        resp = {"Body": ShortReadBody(self.payload)}
        if self.content_length is not None:
            resp["ContentLength"] = self.content_length
        return resp


class FakeDstClient:
    """记录写入动作的假 S3：put/upload_part/complete/abort 全留痕。"""

    def __init__(self):
        self.puts = []
        self.mpus = {}
        self.parts = []
        self.completed = []
        self.aborted = []
        self.fail_part_no = None  # 让第 N 片抛错，验证 abort 路径

    def put_object(self, Bucket, Key, Body, ContentLength=None):
        self.puts.append((Key, Body if isinstance(Body, bytes) else Body.read(), ContentLength))

    def create_multipart_upload(self, Bucket, Key):
        mpu_id = f"mpu-{len(self.mpus)}"
        self.mpus[mpu_id] = Key
        return {"UploadId": mpu_id}

    def upload_part(self, Bucket, Key, UploadId, PartNumber, Body):
        if self.fail_part_no == PartNumber:
            raise RuntimeError("模拟网络失败")
        body = Body if isinstance(Body, bytes) else Body.read()
        self.parts.append((UploadId, PartNumber, body))
        return {"ETag": f"etag-{PartNumber}"}

    def complete_multipart_upload(self, Bucket, Key, UploadId, MultipartUpload):
        self.completed.append((UploadId, Key, MultipartUpload["Parts"]))

    def abort_multipart_upload(self, Bucket, Key, UploadId):
        self.aborted.append((UploadId, Key))


def make_store(dst_client) -> S3Store:
    """不建 boto3 client：只测 _stream_copy 的编排逻辑，client 用假桩注入。"""
    store = S3Store.__new__(S3Store)
    store.client = dst_client
    return store


def main() -> int:
    print("[1] 小对象（≤8MB）单发 PUT，返回字节数即对象大小")
    dst = FakeDstClient()
    src = FakeSrcClient(b"x" * 1000)
    size = make_store(dst)._stream_copy(FakeS3(src), "b", "old", "new")
    # 只断言 size==1000 会放过「PUT 内容被拼错」——还要断言落盘内容与长度一致。
    check(size == 1000, "返回 ContentLength 一致的字节数")
    check(dst.puts and dst.puts[0][0] == "new" and dst.puts[0][1] == b"x" * 1000, "单发 PUT 内容逐字节一致")
    check(not dst.mpus, "小对象不走 multipart（防实现无脑全走分片）")

    print("[2] 空对象（ContentLength=0）原样传空，不误判未知长度")
    dst = FakeDstClient()
    size = make_store(dst)._stream_copy(FakeS3(FakeSrcClient(b"", content_length=0)), "b", "old", "new")
    check(size == 0 and dst.puts and dst.puts[0][1] == b"", "空对象返回 0 且 PUT 空内容（防 0 被 or 兜底成未知长度）")

    print("[3] 大对象 multipart：片片满 8MB、仅末片短、PartNumber 连续、complete 收齐")
    dst = FakeDstClient()
    payload = bytes(range(256)) * (_STREAM_PART // 256 + 2)  # 8MB+ 出头，2 片
    size = make_store(dst)._stream_copy(FakeS3(FakeSrcClient(payload, content_length=None)), "b", "old", "new")
    check(size == len(payload), "ContentLength 缺失时按实际读取字节计数")
    bodies = [p[2] for p in dst.parts]
    check(all(len(b) == _STREAM_PART for b in bodies[:-1]) and len(bodies[-1]) <= _STREAM_PART,
          "除末片外每片恰满 8MB（防短读直接上传造成片数虚高/片过小）")
    check([p[1] for p in dst.parts] == list(range(1, len(bodies) + 1)), "PartNumber 从 1 连续递增")
    check(dst.completed and [q["PartNumber"] for q in dst.completed[0][2]] == [p[1] for p in dst.parts],
          "complete 收齐全部分片（防漏片只传部分）")
    check(b"".join(bodies) == payload, "分片拼接逐字节还原原文（防拼片丢字节）")

    print("[4] 中途失败 abort 分片并外抛（不留孤儿 multipart）")
    dst = FakeDstClient()
    dst.fail_part_no = 2
    try:
        make_store(dst)._stream_copy(FakeS3(FakeSrcClient(payload, content_length=None)), "b", "old", "new")
        check(False, "分片失败必须外抛（防吞异常把半成品当成功）")
    except RuntimeError:
        check(dst.aborted and not dst.completed, "失败后 abort_multipart_upload 且不 complete")

    print("[5] Milvus _iter_paged：批大小封顶、游标单调、尾批短读即停")
    calls = []

    def fake_post(path, payload, timeout=None):
        calls.append(payload)
        # 每次返回 limit 条，id 从上一游标+1 起；第 4 批返回短批收尾
        limit = payload["limit"]
        start = 1 if "id >" not in payload["filter"] else int(payload["filter"].split("id > ")[1]) + 1
        n = 137 if len(calls) == 4 else limit
        return [{"id": start + i} for i in range(n)]

    store = MilvusStore.__new__(MilvusStore)
    store.db = "fastgpt"
    store._post = fake_post
    batches = list(store._iter_paged("c", 'datasetId == "d"', ["id"]))
    check(all(len(b) <= _BATCH_ROWS for b in batches), "每批不超过 _BATCH_ROWS（防退化成一次拉全量）")
    check(len(batches) == 4 and len(batches[-1]) == 137, "短批（<500）作为末批后停止（防死循环）")
    ids = [r["id"] for b in batches for r in b]
    check(ids == sorted(ids) and len(ids) == len(set(ids)), "id 全局单调且无重复（游标推进不重不漏）")
    check(all("id >" in c["filter"] for c in calls[1:]), "除首批外都带 id 游标条件（防退回 offset 翻页超限）")

    print("[6] _OverallBar：所有阶段汇总为一根进度条")
    from tools.kb_migrate.migrator import _OverallBar

    def collect(total):
        bar = _OverallBar(total)
        out = []
        return bar, bar.wrap(out.append), out

    # 场景 A：单库四阶段逐段推进
    bar, emit, out = collect(1)
    bar.start()
    for phase, d, t in [("copy_files", 0, 2), ("copy_files", 2, 2),
                        ("copy_vectors", 1, 4), ("copy_vectors", 4, 4),
                        ("copy_docs", 4, 4), ("verify", 1, 1)]:
        emit({"level": "INFO", "phase": phase, "phase_done": d, "phase_total": t})
    emit({"level": "END", "phase": "done"})
    pcts = [e["pct"] for e in out]
    check(all("pct" in e for e in out), "每个事件都带 pct（前端只读不折算）")
    check(pcts == sorted(pcts), "pct 全程单调不回退（防换阶段/换库时进度条归零）")
    check(pcts[-1] == 100, "END 事件强制 100（防收尾停在 95% 等残余事件）")
    check(out[1]["pct"] == 35, "文件阶段收尾恰为 35%（权重口径：文件 .35/向量 .5/文档 .1/校验 .05）")

    # 场景 B：跳过 copy_files（无原文件库）——向量首事件即应含文件权重份额
    bar, emit, out = collect(1)
    bar.start()
    emit({"level": "INFO", "phase": "copy_vectors", "phase_done": 0, "phase_total": 10})
    check(out[0]["pct"] == 35, "跳过阶段瞬间记满（防跳过阶段权重落空、进度条虚慢）")

    # 场景 C：双库边界，第二库起步即 50%
    bar, emit, out = collect(2)
    bar.start()
    emit({"level": "INFO", "phase": "verify", "phase_done": 1, "phase_total": 1})
    bar.finish()
    bar.start()
    emit({"level": "INFO", "phase": "copy_files", "phase_done": 0, "phase_total": 1})
    check(out[-1]["pct"] == 50, "第一库走完、第二库起步即 50%（库等权）")

    # 场景 D：失败库也占份额（进度条是任务进度不是成功进度）
    bar, emit, out = collect(2)
    bar.start()
    emit({"level": "INFO", "phase": "copy_files", "phase_done": 1, "phase_total": 10})
    bar.finish()  # 模拟失败收尾
    bar.start()
    emit({"level": "INFO", "phase": "copy_files", "phase_done": 10, "phase_total": 10})
    check(out[-1]["pct"] >= 65, "失败库收尾后份额照给（防失败库把进度条卡死）")

    if FAILURES:
        print(f"\n{len(FAILURES)} 条断言失败")
        return 1
    print("\n全部断言通过")
    return 0


class FakeS3:
    """duck-type S3Store：_stream_copy 只用到 self.client。"""

    def __init__(self, client):
        self.client = client


if __name__ == "__main__":
    sys.exit(main())
