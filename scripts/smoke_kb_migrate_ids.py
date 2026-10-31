#!/usr/bin/env python3
"""kb_migrate ID 生成与引用改写纯函数冒烟（不连任何远端，本地秒级跑完）。

验证体例沿用仓库 scripts/smoke_*：每条断言注明「哪种错误改法会让它退化成恒真」。
用法: python scripts/smoke_kb_migrate_ids.py
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from tools.kb_migrate.id_gen import (  # noqa: E402
    deep_rewrite,
    is_oid_hex,
    new_data_id,
    new_oid_hex,
    rewrite_file_id,
)

FAILURES = []


def check(cond: bool, why: str) -> None:
    """断言 + 抗退化说明。why 必须回答：什么错误改法会让这行变恒真。"""
    if cond:
        print(f"  ok - {why}")
    else:
        print(f"FAIL - {why}")
        FAILURES.append(why)


def main() -> int:
    print("[1] new_oid_hex 形态与去重")
    a, b = new_oid_hex(), new_oid_hex()
    # 若实现改成固定返回常量，len/int 两条仍过，is_oid_hex(a) 恒真——
    # 所以必须断言 a != b（20 位随机下两次碰撞概率 ~1e-24）。
    check(len(a) == 24 and is_oid_hex(a), "生成 24 位 hex 且通过 is_oid_hex 校验")
    check(a != b, "两次生成不同（防实现退化成常量）")
    check(not is_oid_hex("zz" + "0" * 22) and not is_oid_hex("abc"), "is_oid_hex 拒绝非 hex 与短串")

    print("[2] new_data_id 唯一性与避让")
    taken: set[int] = set()
    ids = [new_data_id(taken) for _ in range(1000)]
    # 只断言范围会放过「每次都返回同一个合法值」——必须断言集合大小。
    check(len(set(ids)) == 1000, "1000 次生成互不重复（防实现退化成定值）")
    check(all(0 < i < 2**63 for i in ids), "全部落在 int64 正区间（Milvus Int64 PK 约束）")
    forced = set(ids[:10]) | {123}
    before = set(forced)  # 函数会把新 id 回填 taken，比对必须用调用前快照
    v = new_data_id(forced)
    check(v not in before and v in forced, "taken 集合避让生效并回填（防忽略 taken 参数）")

    print("[3] deep_rewrite 只改映射表命中的整值")
    old_ds, new_ds = "a" * 24, new_oid_hex()
    old_coll, new_coll = "b" * 24, new_oid_hex()
    id_map = {old_ds: new_ds, old_coll: new_coll}
    data_id_map = {"3505096007583088": "9000000000000001"}
    doc = {
        "_id": "c" * 24,  # 未入映射表 → 原样（调用方另建映射）
        "datasetId": old_ds,
        "collectionId": old_coll,
        "q": f"正文提到 {old_ds} 但不该被改",
        "indexes": [{"type": "default", "dataId": "3505096007583088", "text": "x", "_id": "d" * 24}],
        "chunkIndex": 0,
    }
    out = deep_rewrite(doc, id_map, data_id_map)
    # 若实现改成「按前缀/子串替换」，q 里的旧 id 也会被改——专断言原文保留。
    check(out["datasetId"] == new_ds and out["collectionId"] == new_coll, "命中映射表的 id 被改写")
    check(old_ds in out["q"], "正文里的 24 位 hex 不被误改（只认映射表整值）")
    check(out["indexes"][0]["dataId"] == "9000000000000001", "dataId 按 data_id_map 改写")
    check(out["indexes"][0]["_id"] == "d" * 24 and out["_id"] == "c" * 24, "未入映射的 id 原样保留")
    check(out["chunkIndex"] == 0 and out["indexes"][0]["text"] == "x", "非 id 值原样保留")
    check(deep_rewrite("3505096007583088", id_map, data_id_map) == "9000000000000001", "顶层字符串同样可映射")

    print("[4] rewrite_file_id 的 S3 key 前缀改写")
    old_key = f"dataset/{old_ds}/file/f9449b4b51ae4fefad84e882c71f7e40.doc"
    new_key = rewrite_file_id(old_key, id_map)
    check(new_key == f"dataset/{new_ds}/file/f9449b4b51ae4fefad84e882c71f7e40.doc", "key 中 datasetId 段被换新")
    check(rewrite_file_id("dataset/unknown/file/x.pdf", id_map) == "dataset/unknown/file/x.pdf", "未命中映射的 key 原样返回")

    if FAILURES:
        print(f"\n{len(FAILURES)} 条断言失败")
        return 1
    print("\n全部断言通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
