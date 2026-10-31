from __future__ import annotations

"""MongoDB 读写：按知识库打包/写入 + 写入日志（补偿回滚的依据）。

只做搬运层——ID 重写规则在 id_gen.deep_rewrite，编排在 migrator。
写入日志（write_log）逐条记录 (kind, key)：失败时 migrator 按逆序
undo，保证 B 上不留「看得见却没数据」的半成品。
"""

from typing import Any

from pymongo import MongoClient

# 一个知识库牵涉的全部 Mongo 集合（实测数据地图，见实施计划「远端环境事实」）。
# dataset_trainings 是过程态队列、计费/应用绑定非知识库内容物——都不在列。
DSET_COLLECTIONS = "dataset_collections"
DSET_DATAS = "dataset_datas"
DSET_TEXTS = "dataset_data_texts"
DSET_TAGS = "dataset_collection_tags_v2"
DSET_SYNONYMS = "dataset_synonyms"
DSET_SYNONYM_MAPPINGS = "dataset_synonym_mappings"
COL_DATASETS = "datasets"
COL_PERMISSIONS = "resource_permissions"
COL_AI_MODELS = "ai_models"
COL_TEAMS = "teams"
COL_TEAM_MEMBERS = "team_members"

# 逐库内容集合：以 datasetId 挂接（synonyms/texts 实测可能为空表，照抄不碍事）
_PER_DATASET = (DSET_COLLECTIONS, DSET_DATAS, DSET_TEXTS, DSET_TAGS, DSET_SYNONYMS, DSET_SYNONYM_MAPPINGS)

# 文档里的 id 字段（值是 ObjectId）：fetch 时转 hex 字符串给纯函数改写层，
# insert 时再转回 ObjectId——FastGPT 的 mongoose 按 ObjectId 存取，
# 落成字符串会让它的关联查询全部失配（实测 e2e：字符串 vectorModelId
# 查 ai_models 直接 null）。**只按字段名转换**，不按「长得像 hex 就转」，
# 避免把切块正文里的 24 位 hex 误伤。
_ID_FIELDS = {
    "_id", "teamId", "tmbId", "datasetId", "collectionId", "parentId", "resourceId",
    "vectorModelId", "agentModelId",
}


def _stringify_ids(obj):
    """递归把 ObjectId 值转 hex 字符串（读出方向）。"""
    from bson import ObjectId

    if isinstance(obj, ObjectId):
        return str(obj)
    if isinstance(obj, dict):
        return {k: _stringify_ids(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_stringify_ids(v) for v in obj]
    return obj


def _oidify_ids(obj, in_id_field: bool = False):
    """把 id 字段里的 hex 字符串转回 ObjectId（写入方向）。"""
    from bson import ObjectId

    if isinstance(obj, dict):
        return {k: _oidify_ids(v, k in _ID_FIELDS) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_oidify_ids(v, in_id_field) for v in obj]
    if in_id_field and isinstance(obj, str) and len(obj) == 24:
        try:
            return ObjectId(obj)
        except Exception:
            return obj
    return obj


class MongoStore:
    def __init__(self, local_port: int, user: str, password: str, db_name: str):
        # directConnection：经隧道直连单点，不走副本集发现（发现地址是集群
        # DNS 名，平台侧解析不了，见 ssh_tunnel 模块注释）。local_port 是
        # SSH 隧道映射到 127.0.0.1 的本地端口。
        uri = (
            f"mongodb://{user}:{password}@127.0.0.1:{local_port}/{db_name}"
            "?authSource=admin&directConnection=true&authMechanism=SCRAM-SHA-1"
        )
        self.client = MongoClient(uri, serverSelectionTimeoutMS=8000)
        self.db = self.client[db_name]

    def ping(self) -> None:
        self.client.admin.command("ping")

    # ---------- 读（迁出侧） ----------

    def fetch_dataset_doc(self, dataset_oid_hex: str) -> dict | None:
        doc = self.db[COL_DATASETS].find_one({"_id": _oid(dataset_oid_hex)}, {"__v": 0})
        return _stringify_ids(doc) if doc else None

    def fetch_dataset_bundle(self, dataset_oid_hex: str) -> dict[str, list]:
        """打包该知识库在各集合下的全部文档（id 转 hex 字符串，供纯函数改写）。"""
        oid = _oid(dataset_oid_hex)
        bundle: dict[str, list] = {}
        for coll in _PER_DATASET:
            bundle[coll] = _stringify_ids(list(self.db[coll].find({"datasetId": oid}, {"__v": 0})))
        return bundle

    def fetch_ai_models(self) -> list[dict]:
        return list(self.db[COL_AI_MODELS].find({}, {"model": 1, "type": 1}))

    def fetch_owner(self) -> tuple[str, str]:
        """迁入侧归属目标（决议 2）：第一个团队 + 其 owner 成员。"""
        team = self.db[COL_TEAMS].find_one({}, {"_id": 1})
        if not team:
            raise RuntimeError("迁入侧没有 teams 文档，无法构造归属")
        tmb = self.db[COL_TEAM_MEMBERS].find_one(
            {"teamId": team["_id"], "role": "owner"}, {"_id": 1}
        ) or self.db[COL_TEAM_MEMBERS].find_one({"teamId": team["_id"]}, {"_id": 1})
        if not tmb:
            raise RuntimeError("迁入侧没有 team_members 文档，无法构造归属")
        return str(team["_id"]), str(tmb["_id"])

    def count_by_dataset(self, dataset_oid_hex: str) -> dict[str, int]:
        oid = _oid(dataset_oid_hex)
        return {coll: self.db[coll].count_documents({"datasetId": oid}) for coll in _PER_DATASET}

    # ---------- 写（迁入侧，全部记日志） ----------

    def insert_docs(self, write_log: list, coll_name: str, docs: list[dict]) -> None:
        if not docs:
            return
        # 500/批：单批过大会让 insert 的网络往返变成一次性长阻塞，
        # SSE 进度粒度变差；过小则往返开销占比高。
        for i in range(0, len(docs), 500):
            chunk = docs[i : i + 500]
            self.db[coll_name].insert_many(_oidify_ids(chunk), ordered=False)
            write_log.append(("mongo", coll_name, [str(d["_id"]) for d in chunk]))

    def insert_permission(self, write_log: list, dataset_new_oid: str, team_oid: str, tmb_oid: str) -> None:
        """B 侧构造凭证（决议 8）：给目标成员建 dataset 全量权限，形态对齐 A 侧实测。"""
        from .id_gen import new_oid_hex

        doc = {
            "_id": _oid(new_oid_hex()),
            "teamId": _oid(team_oid),
            "tmbId": _oid(tmb_oid),
            "resourceType": "dataset",
            "permission": 4294967295,
            "resourceId": _oid(dataset_new_oid),
        }
        self.db[COL_PERMISSIONS].insert_one(doc)
        write_log.append(("mongo", COL_PERMISSIONS, [str(doc["_id"])]))

    # ---------- 补偿 ----------

    def undo(self, coll_name: str, id_hexes: list[str]) -> None:
        self.db[coll_name].delete_many({"_id": {"$in": [_oid(x) for x in id_hexes]}})


def _oid(hex_str: str):
    """hex → bson ObjectId；lazy import 避免无谓的顶层依赖。"""
    from bson import ObjectId

    return ObjectId(hex_str)
