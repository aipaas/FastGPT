from __future__ import annotations

"""Milvus REST v2 读写（不引 pymilvus，requests 走 SSH 隧道）。

实测结构（见实施计划数据地图）：db=fastgpt，共享单表 modeldata_v2
（id Int64 PK autoId=false, vector FloatVector dim=1536, text VarChar,
sparse SparseFloatVector(函数输出), createTime Int64, teamId/datasetId/
collectionId VarChar(64)）。

两个实测踩坑固化在这里：
1. collections/list 不带 dbName 查的是 default 库（空的）——所有请求
   都显式带 dbName="fastgpt"；
2. sparse 是 BM25 函数输出字段，插入时**不传**，由 text 计算——
   传了会被拒或产生双写。
"""

import time

import requests

_BATCH_ROWS = 500  # 1536 维 float ≈ 6KB/行，500 行 ≈ 3MB/请求，兼顾吞吐与单请求时长


class MilvusStore:
    def __init__(self, local_port: int, db_name: str = "fastgpt"):
        # local_port = SSH 隧道映射的本地端口（ClusterIP 从平台侧不可达）
        self.base = f"http://127.0.0.1:{local_port}/v2/vectordb"
        self.db = db_name

    def _post(self, path: str, payload: dict, timeout: int = 120) -> dict:
        body = {"dbName": self.db, **payload}
        resp = requests.post(f"{self.base}{path}", json=body, timeout=timeout)
        resp.raise_for_status()
        data = resp.json()
        if data.get("code") not in (0, "0"):
            raise RuntimeError(f"Milvus {path} 失败：{data.get('message')}")
        return data.get("data")

    def describe(self, collection: str) -> dict | None:
        try:
            return self._post("/collections/describe", {"collectionName": collection})
        except requests.HTTPError as exc:
            if exc.response is not None and exc.response.status_code == 404:
                return None
            raise

    def dim(self, collection: str) -> int | None:
        """取向量维度；集合不存在返回 None。维度以 schema 实测为准，不按模型名猜。"""
        info = self.describe(collection)
        if not info:
            return None
        for field in info.get("fields", []):
            if field.get("name") == "vector":
                for param in field.get("params", []):
                    if param.get("key") == "dim":
                        return int(param["value"])
        return None

    def create_like(self, collection: str, template: dict) -> None:
        """照 A 的 schema 在 B 建同构集合（表缺失场景；决议 5 明确不在此列报错）。"""
        fields = []
        for field in template.get("fields", []):
            entry = {
                "fieldName": field["name"],
                "dataType": field["type"],
                "isPrimary": bool(field.get("primaryKey")),
            }
            if field.get("autoID") is not None:
                entry["autoID"] = bool(field["autoID"])
            params = {p["key"]: p["value"] for p in field.get("params", [])}
            if "dim" in params:
                entry["elementTypeParams"] = {"dim": str(params["dim"])}
            if "max_length" in params:
                entry["elementTypeParams"] = {
                    **entry.get("elementTypeParams", {}),
                    "max_length": str(params["max_length"]),
                }
            if field.get("isFunctionOutput"):
                # 函数输出字段（sparse/BM25）不能作为普通字段直接建，
                # 需走 function 声明；照抄 template 的 functions 段。
                continue
            fields.append(entry)
        functions = template.get("functions") or []
        payload: dict = {"collectionName": collection, "fields": fields}
        if functions:
            payload["functions"] = functions
        # describe 返回里没有 functions 就退回最小可用：不带 sparse，
        # 检索时 BM25 稀疏路缺位但稠密向量路完整（已在结果里告警）。
        self._post("/collections/create", payload, timeout=60)

    def _query_paged(self, collection: str, filter_expr: str, output_fields: list[str],
                     on_progress=None) -> list[dict]:
        """按 id 游标翻页拉全量。

        2026-11-02 实测踩坑：offset 翻页在 offset+limit > 16384 时会被 QueryNode 拒
        （query results exceed the limit size），大库必炸（123 的 26 文件库 >1.6 万行）。
        改用 `id > 上一批最大 id` 前进：无行数上限，也不依赖返回顺序（每批取 max(id)）。
        """
        rows: list[dict] = []
        cursor: int | None = None
        while True:
            expr = filter_expr if cursor is None else f"{filter_expr} && id > {cursor}"
            batch = self._post(
                "/entities/query",
                {
                    "collectionName": collection,
                    "filter": expr,
                    "outputFields": output_fields,
                    "limit": _BATCH_ROWS,
                },
            ) or []
            if not batch:
                return rows
            rows.extend(batch)
            if on_progress:
                on_progress(len(rows))
            cursor = max(int(r["id"]) for r in batch)
            if len(batch) < _BATCH_ROWS:
                return rows

    def query_by_dataset(self, collection: str, dataset_oid_hex: str, on_progress=None) -> list[dict]:
        """拉取该知识库的全部向量行（含 vector 本体，id 游标分页见 _query_paged）。"""
        return self._query_paged(
            collection,
            f'datasetId == "{dataset_oid_hex}"',
            ["id", "vector", "text", "createTime", "teamId", "datasetId", "collectionId"],
            on_progress=on_progress,
        )

    def insert_rows(self, collection: str, rows: list[dict], write_log: list, on_progress=None) -> None:
        """批量插入（sparse 不传，见模块注释）。每批记日志供 undo；on_progress(已写条数) 供日志打点。"""
        for i in range(0, len(rows), _BATCH_ROWS):
            chunk = rows[i : i + _BATCH_ROWS]
            self._post(
                "/entities/insert",
                {"collectionName": collection, "data": chunk},
                timeout=300,
            )
            write_log.append(("milvus", collection, [r["id"] for r in chunk]))
            if on_progress:
                on_progress(i + len(chunk))
            time.sleep(0.05)  # 轻微让流：给 compaction 一点喘息，避免大库连环插入把 querynode 打满

    def count_by_dataset(self, collection: str, dataset_oid_hex: str) -> int:
        # query 没有 count 接口，用 id 游标分页拉 id 统计（只在收尾校验跑一次，可接受）；
        # 原来单发 limit:16384 会在大库上超限报错/计错数（同 _query_paged 的踩坑）。
        return len(self._query_paged(collection, f'datasetId == "{dataset_oid_hex}"', ["id"]))

    def undo(self, collection: str, ids: list) -> None:
        if not ids:
            return
        self._post(
            "/entities/delete",
            {"collectionName": collection, "filter": f"id in {json_list(ids)}"},
            timeout=120,
        )


def json_list(ids: list) -> str:
    """Milvus 过滤表达式的 list 字面量（id 是 int64，不加引号）。"""
    return "[" + ",".join(str(i) for i in ids) + "]"
