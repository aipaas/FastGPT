from __future__ import annotations

"""ID 生成与引用改写（纯函数层，scripts/smoke_kb_migrate_ids.py 直测）。

为什么需要这一层：迁移到 B 时**所有**文档主键必须换新——共享的
Milvus `modeldata_v2` 以 dataId(int64) 为主键，沿用 A 的 id 在 B 上会
撞已有行（此前迁过 / B 原生数据）；Mongo 的 ObjectId 同理不能复用，
否则二次迁移覆盖第一次。引用（teamId/tmbId/datasetId/collectionId）
则通过一张「旧 id → 新 id」映射表整体改写，避免逐字段手改漏改。
"""

import random
import time

# ObjectId 形态：24 位十六进制。deep_rewrite 只认这个形态的字符串，
# 防止把普通文本（如切块内容里恰好出现的 24 位 hex）误当 id 改写——
# 因此映射表是唯一事实源：**只改写映射表里存在的键**。
_OID_LEN = 24
_OID_CHARS = "0123456789abcdef"


def new_oid_hex() -> str:
    """生成新的 24 位 hex 字符串（不依赖 bson，保持纯函数可冒烟）。

    用时间戳 4 位 + 随机 20 位：不追求全局唯一算法，只追求两次迁移
    之间不碰撞（随机 20 位 hex = 80 bit 熵，足够）。
    """
    ts = f"{int(time.time()) & 0xFFFFFF:06x}"[:6]
    rand = "".join(random.choice(_OID_CHARS) for _ in range(_OID_LEN - 6))
    return ts + rand


def new_data_id(taken: set[int] | None = None) -> int:
    """生成 Milvus 行 id（int64）：毫秒 << 20 | 随机 20 bit。

    为什么不用自增：modeldata_v2 是全环境共享表，autoId=false，
    自增序列在平台侧不存在；雪花式 id 既不与 A 侧旧 id 冲突
    （A 的 id 是另一台 Milvus 的序列），也几乎不与 B 已有行冲突。
    taken 允许调用方把本次已生成/已存在的 id 塞进来二次避让。
    """
    while True:
        value = ((int(time.time() * 1000) & 0x3FFFFFFFFFF) << 20) | random.randint(0, 0xFFFFF)
        if taken is None or value not in taken:
            if taken is not None:
                taken.add(value)
            return value


def is_oid_hex(value: str) -> bool:
    if len(value) != _OID_LEN:
        return False
    try:
        int(value, 16)
        return True
    except ValueError:
        return False


def deep_rewrite(obj, id_map: dict[str, str], data_id_map: dict[str, str]):
    """递归改写引用：24 位 hex 命中 id_map、dataId 字符串命中 data_id_map。

    只替换**映射表里存在**的键，其余值原样保留——切块正文（q/a/text）
    里就算出现 24 位 hex 或纯数字串也不会被误改。
    data_id_map 的键/值都是字符串（Mongo 里 dataId 存的是字符串化
    int64）；Milvus 行的 int 型 id 由调用方先 str() 再映射。
    """
    if isinstance(obj, dict):
        return {k: deep_rewrite(v, id_map, data_id_map) for k, v in obj.items()}
    if isinstance(obj, list):
        return [deep_rewrite(v, id_map, data_id_map) for v in obj]
    if isinstance(obj, str):
        if obj in id_map:
            return id_map[obj]
        if obj in data_id_map:
            return data_id_map[obj]
        return obj
    return obj


def rewrite_file_id(file_id: str, id_map: dict[str, str]) -> str:
    """重写 S3 key 形态的 fileId：dataset/<旧datasetId>/file/... → 新 id。

    key 里嵌的是 datasetId（可能还嵌其它实体 id，但实测只有 datasetId），
    所以按映射表逐键做子串替换；命中不到就原样返回（调用方据此告警）。
    """
    result = file_id
    for old, new in id_map.items():
        if old in result:
            result = result.replace(old, new)
    return result
