from __future__ import annotations

"""迁移编排：预检 → 复制（S3→Milvus→Mongo）→ ID 重写 → 模型挂靠 → 校验 → 补偿。

核心不变式（实施计划 §4）：
  1. 所有主键换新、所有引用走映射表（id_gen.deep_rewrite）；
  2. B 侧先写内容后写 datasets 主文档——主文档是可见性开关，写它之前
     失败都算「无痕」，之后失败靠写入日志逆序补偿；
  3. 模型挂靠按名字+类型匹配 B 的 ai_models，缺模型宁可失败也不静默
     换绑（换绑会让向量与查询空间错位，检索悄悄失效）；
  4. dim 不一致时暂停等用户裁决（决议 5）：继续=重嵌入降级路径，
     取消/超时=按失败补偿回滚。
"""

import queue
import threading
import time
import uuid

from .endpoints import EnvEndpoints, SshGateway, resolve_endpoints
from .id_gen import deep_rewrite, new_data_id, new_oid_hex, rewrite_file_id
from .milvus_store import MilvusStore
from .mongo_store import (
    COL_AI_MODELS,
    COL_DATASETS,
    DSET_COLLECTIONS,
    DSET_DATAS,
    MongoStore,
)
from .s3_store import S3Store

MILVUS_COLLECTION = "modeldata_v2"
_DECISION_TIMEOUT = 1800  # dim 裁决最长等 30 分钟，无人应答按取消收尾

# ---- 进度日志节流（2026-11-02 日志细化）----
# 过程行按「每 N 条 / 每 S 秒」双节流，先到为准：小库自然只有一两行，
# 大库（实测 26 文件 / 28727 向量行）也不会把 SSE 日志刷爆。
_PROGRESS_EVERY = 5000
_PROGRESS_SECONDS = 2.0


class _Throttle:
    def __init__(self, every: int = _PROGRESS_EVERY, seconds: float = _PROGRESS_SECONDS):
        self.every = every
        self.seconds = seconds
        self._next_at = every
        self._next_time = time.time() + seconds

    def tick(self, n: int) -> bool:
        now = time.time()
        if n >= self._next_at or now >= self._next_time:
            self._next_at = n + self.every
            self._next_time = now + self.seconds
            return True
        return False


# ---- 全程单一进度条折算（2026-11-04 进度条汇总）----
# 口径：总进度 =（已完成库数 + 当前库阶段加权完成度）/ 总库数，库等权；
# 库内阶段权重见 _PHASE_WEIGHTS，阶段内按 phase_done/phase_total 线性。
# 后序阶段的事件到达时前序阶段自动补满——无原文件/重嵌入跳过的阶段瞬间记满，
# 权重不落空，也不需要调用方显式声明哪些阶段会跑。
_PHASE_ORDER = ("copy_files", "copy_vectors", "copy_docs", "verify")
_PHASE_WEIGHTS = {"copy_files": 0.35, "copy_vectors": 0.5, "copy_docs": 0.1, "verify": 0.05}


class _OverallBar:
    """把阶段事件折算成整体百分比（挂在 emit 上，每个事件带 pct 0-100）。"""

    def __init__(self, total: int) -> None:
        self.total = max(total, 1)
        self.completed = 0
        self.frac: dict[str, float] = {}

    def start(self) -> None:
        """进入下一个知识库：阶段完成度清零。"""
        self.frac = {p: 0.0 for p in _PHASE_ORDER}

    def finish(self) -> None:
        """当前知识库收尾（成功/失败都算走完，进度条是任务进度不是成功进度）。"""
        self.completed += 1
        self.frac = {}

    def wrap(self, emit):
        def _emit(event: dict) -> None:
            if event.get("level") == "END":
                event["pct"] = 100
            else:
                event.setdefault("pct", self._pct(event))
            emit(event)

        return _emit

    def _pct(self, event: dict) -> int:
        phase = event.get("phase")
        if phase in _PHASE_ORDER and self.frac:
            i = _PHASE_ORDER.index(phase)
            for p in _PHASE_ORDER[:i]:  # 后序阶段到达 → 前序补满（含跳过阶段）
                self.frac[p] = 1.0
            d, t = event.get("phase_done"), event.get("phase_total")
            if d is not None and t:
                self.frac[phase] = max(self.frac.get(phase, 0.0), min(1.0, d / t))
        wsum = sum(_PHASE_WEIGHTS.values())
        cur = sum(_PHASE_WEIGHTS[p] * self.frac.get(p, 0.0) for p in _PHASE_ORDER) / wsum
        return min(100, max(0, round((self.completed + cur) / self.total * 100)))


class TaskState:
    """一次迁移任务的事件流 + 裁决信箱（SSE 端点与 decision 端点共享）。"""

    def __init__(self) -> None:
        self.task_id = uuid.uuid4().hex[:12]
        self.events: queue.Queue = queue.Queue()
        self._decision: str | None = None
        self._decision_event = threading.Event()
        self.finished = False

    def emit(self, event: dict) -> None:
        self.events.put(event)

    def decide(self, action: str) -> None:
        self._decision = action
        self._decision_event.set()

    def wait_decision(self, timeout: int = _DECISION_TIMEOUT) -> str | None:
        if self._decision_event.wait(timeout):
            return self._decision
        return None


def run_migration(
    state: TaskState,
    src_ip: str,
    dst_ip: str,
    dataset_ids: list[str],
    src_creds: dict,
    dst_creds: dict,
) -> None:
    """任务线程入口：任何异常都转成 ERROR/END 事件，不外抛。"""
    bar = _OverallBar(len(dataset_ids))
    emit = bar.wrap(state.emit)  # 每个事件带整体 pct（进度条汇总，2026-11-04）
    src_gw = dst_gw = None
    try:
        emit({"level": "INFO", "phase": "precheck", "message": f"连接迁出侧 {src_ip}…"})
        src_gw = SshGateway(src_ip, int(src_creds["ssh_port"]), src_creds["ssh_user"], src_creds["ssh_password"])
        src_ep = resolve_endpoints(src_gw)
        emit({"level": "INFO", "phase": "precheck", "message": f"连接迁入侧 {dst_ip}…"})
        dst_gw = SshGateway(dst_ip, int(dst_creds["ssh_port"]), dst_creds["ssh_user"], dst_creds["ssh_password"])
        dst_ep = resolve_endpoints(dst_gw)

        src = _Stores(src_gw, src_ep)
        dst = _Stores(dst_gw, dst_ep)
        src.mongo.ping()
        dst.mongo.ping()

        # ---- 迁入侧预检：模型非空（决议 4 在后端也拦一道，不只靠前端置灰）----
        dst_models = dst.mongo.fetch_ai_models()
        has_llm = any(m.get("type") == "llm" for m in dst_models)
        has_emb = any(m.get("type") == "embedding" for m in dst_models)
        if not has_llm or not has_emb:
            raise RuntimeError(
                f"迁入侧模型不满足条件：llm={'有' if has_llm else '无'}，embedding={'有' if has_emb else '无'}（决议 4：任一为空不允许迁入）"
            )

        # ---- 向量表预检：缺失则按 A 的 schema 建；dim 以 schema 实测为准 ----
        src_schema = src.milvus.describe(MILVUS_COLLECTION)
        if not src_schema:
            raise RuntimeError(f"迁出侧 Milvus 找不到 {MILVUS_COLLECTION}——该环境可能不是目标版本")
        dim_src = _schema_dim(src_schema)
        dim_dst = dst.milvus.dim(MILVUS_COLLECTION)
        if dim_dst is None:
            dst.milvus.create_like(MILVUS_COLLECTION, src_schema)
            dim_dst = dst.milvus.dim(MILVUS_COLLECTION)
        emit({"level": "INFO", "phase": "precheck", "message": f"向量维度：迁出 {dim_src} / 迁入 {dim_dst}"})

        owner_team, owner_tmb = dst.mongo.fetch_owner()
        src_models = {str(m["_id"]): m for m in src.mongo.fetch_ai_models()}
        dst_by_name = {(m.get("model"), m.get("type")): str(m["_id"]) for m in dst_models}

        # ObjectId hex 统一小写：前端/接口可能给出大写 hex，映射表按小写建键
        dataset_ids = [str(d).lower() for d in dataset_ids]
        total = len(dataset_ids)
        results = []
        for idx, ds_id in enumerate(dataset_ids, 1):
            bar.start()
            try:
                blocked_reembed = False
                if dim_src != dim_dst:
                    emit({
                        "level": "WARN",
                        "phase": "blocked",
                        "reason": "dim_mismatch",
                        "dataset_id": ds_id,
                        "message": f"向量维度不一致（迁出 {dim_src} ≠ 迁入 {dim_dst}），等待裁决…",
                    })
                    decision = state.wait_decision()
                    if decision != "reembed_continue":
                        raise RuntimeError(f"dim 不一致（{dim_src}≠{dim_dst}）且未选择重嵌入，已取消")
                    blocked_reembed = True
                    emit({"level": "INFO", "phase": "reembed", "message": "已选择重嵌入降级：跳过向量拷贝，迁文本后按迁入侧模型重建"})

                result = _migrate_one(
                    emit, idx, total, ds_id, src, dst,
                    src_models, dst_by_name, owner_team, owner_tmb,
                    blocked_reembed,
                )
                results.append(result)
            except Exception as exc:  # 单库失败不拖垮整批（决议：逐库独立事务单元）
                emit({"level": "ERROR", "phase": "error", "dataset_id": ds_id, "message": f"迁移失败：{exc}"})
                results.append({"dataset_id": ds_id, "status": "failed", "error": str(exc)})
            finally:
                bar.finish()  # 失败也走完该库的进度份额，进度条单调不回退

        emit({"level": "END", "phase": "done", "message": "迁移结束", "results": results})
    except Exception as exc:
        emit({"level": "ERROR", "phase": "error", "message": str(exc)})
        emit({"level": "END", "phase": "done", "message": "迁移中止", "results": []})
    finally:
        state.finished = True
        if src_gw:
            src_gw.close()
        if dst_gw:
            dst_gw.close()


class _Stores:
    """一台环境的三库客户端（端口都指向 SSH 隧道的本地端口）。"""

    def __init__(self, gw: SshGateway, ep: EnvEndpoints):
        self.mongo = MongoStore(
            gw.forward(ep.mongo_ip, ep.mongo_port),
            ep.mongo_user, ep.mongo_password, ep.mongo_db,
        )
        self.milvus = MilvusStore(gw.forward(ep.milvus_ip, ep.milvus_port), ep.milvus_db)
        self.s3 = S3Store(
            gw.forward(ep.s3_ip, ep.s3_port),
            ep.s3_ak, ep.s3_sk, ep.s3_force_path_style,
        )
        self.ep = ep


def _schema_dim(schema: dict) -> int:
    for field in schema.get("fields", []):
        if field.get("name") == "vector":
            for p in field.get("params", []):
                if p.get("key") == "dim":
                    return int(p["value"])
    raise RuntimeError("Milvus schema 里没有 vector 维度信息")


def _migrate_one(
    emit, idx: int, total: int, ds_id: str,
    src: _Stores, dst: _Stores,
    src_models: dict, dst_by_name: dict,
    owner_team: str, owner_tmb: str,
    reembed: bool,
) -> dict:
    started = time.time()
    name = "?"
    write_log: list = []  # (kind, bucket/coll, keys) —— 补偿回滚依据
    try:
        ds_doc = src.mongo.fetch_dataset_doc(ds_id)
        if not ds_doc:
            raise RuntimeError("迁出侧不存在该知识库")
        name = ds_doc.get("name", ds_id)
        emit({"level": "INFO", "phase": "copy_files", "dataset": name, "done": idx, "total": total,
              "message": f"[{idx}/{total}] 读取「{name}」…"})
        bundle = src.mongo.fetch_dataset_bundle(ds_id)
        # 规模预告：总量先亮出来，各阶段"还剩多少"才有参照。向量行数=切块 indexes 数
        # （一行对应一条 Milvus 记录，一 chunk 多索引时天然大于切块数）。
        est_vectors = sum(len(d.get("indexes", [])) for d in bundle.get(DSET_DATAS, []))
        est_files = sum(
            1 for d in bundle.get(DSET_COLLECTIONS, [])
            if isinstance(d.get("fileId"), str) and d.get("fileId", "").startswith("dataset/")
        )
        emit({"level": "INFO", "phase": "copy_files", "dataset": name, "done": idx, "total": total,
              "message": f"「{name}」规模：{est_files} 文件 / {len(bundle.get(DSET_COLLECTIONS, []))} 集合 / "
                         f"{len(bundle.get(DSET_DATAS, []))} 切块 / {est_vectors} 向量行"})

        # ---- 模型挂靠（2026-11-02 决议）----
        # embedding 必须同名：向量是在该模型的向量空间里算出来的，换绑会让查询向量与
        # 库内向量错位、检索悄悄失效——宁可失败报因。LLM（agentModel）不要求同名：
        # 各环境实例名常带后缀（如 FP8-128 vs FP8(126)），它只影响后续自动索引行为，
        # 选个能用的即可（同名优先，否则按名排序取迁入侧首个 LLM 保证确定性），
        # 并把换绑写进事件与结果备注，不静默。
        bound = {}
        bind_notes: list[str] = []
        for field in ("vectorModelId", "agentModelId"):
            old_model_id = str(ds_doc.get(field) or "")
            old_model = src_models.get(old_model_id)
            if not old_model:
                raise RuntimeError(f"迁出侧 ai_models 找不到 {field}={old_model_id}")
            key = (old_model.get("model"), old_model.get("type"))
            new_model_id = dst_by_name.get(key)
            if not new_model_id and field == "agentModelId":
                llm_choices = sorted((k[0], vid) for k, vid in dst_by_name.items() if k[1] == "llm")
                if not llm_choices:
                    raise RuntimeError("迁入侧没有任何 LLM，无法挂靠 agentModel——请先在迁入侧配置 LLM")
                pick_name, new_model_id = llm_choices[0]
                bind_notes.append(f"agentModel「{key[0] or old_model_id}」迁入侧无同名，已挂可用 LLM「{pick_name}」")
            if not new_model_id:
                raise RuntimeError(
                    f"迁入侧缺少同名 embedding 模型「{key[0]}」，无法挂靠——embedding 必须同名，请先在迁入侧配置同名模型"
                )
            bound[field] = new_model_id
        for n in bind_notes:
            emit({"level": "WARN", "phase": "copy_files", "dataset": name, "done": idx, "total": total,
                  "message": n})

        # ---- 构建 id 映射：实体换新、归属改写到迁入侧 owner ----
        id_map: dict[str, str] = {ds_id: new_oid_hex()}
        data_id_map: dict[str, str] = {}
        taken_ids: set[int] = set()
        old_team_tmb: set[str] = set()
        old_parent = ds_doc.get("parentId")

        for coll in bundle:
            for doc in bundle[coll]:
                id_map[str(doc["_id"])] = new_oid_hex()
                for field in ("teamId", "tmbId"):
                    if doc.get(field):
                        old_team_tmb.add(str(doc[field]))
        # indexes 子文档 _id 也换新（同一改写机制，避免任何旧 id 泄漏到 B）
        for doc in bundle.get(DSET_DATAS, []):
            for index in doc.get("indexes", []):
                if index.get("_id"):
                    id_map[str(index["_id"])] = new_oid_hex()
                if index.get("dataId"):
                    data_id_map[str(index["dataId"])] = str(new_data_id(taken_ids))
        if ds_doc.get("teamId"):
            old_team_tmb.add(str(ds_doc["teamId"]))
        if ds_doc.get("tmbId"):
            old_team_tmb.add(str(ds_doc["tmbId"]))
        for old_ref in old_team_tmb:
            # 归属（决议 2）：全部指向迁入侧目标团队/成员
            id_map[old_ref] = owner_team if old_ref == str(ds_doc.get("teamId")) else owner_tmb

        # ---- S3 原文件复制（fileId 即 S3 key：dataset/<datasetId>/file/…）----
        file_pairs: list[tuple[str, str]] = []
        for doc in bundle.get(DSET_COLLECTIONS, []):
            file_id = doc.get("fileId")
            if isinstance(file_id, str) and file_id.startswith("dataset/"):
                new_file_id = rewrite_file_id(file_id, id_map)
                file_pairs.append((file_id, new_file_id))
        files_copied = 0
        if file_pairs:
            n_files = len(file_pairs)
            emit({"level": "INFO", "phase": "copy_files", "dataset": name, "done": idx, "total": total,
                  "message": f"复制原文件 {n_files} 个…", "phase_done": 0, "phase_total": n_files})
            t_files = time.time()
            file_th = _Throttle(every=5)  # 文件进度按"每 5 个"打点（计划口径），行数步长对文件不适用

            def _file_prog(done: int, total_f: int, done_bytes: int) -> None:
                if file_th.tick(done):
                    emit({"level": "INFO", "phase": "copy_files", "dataset": name, "done": idx, "total": total,
                          "message": f"原文件 {done}/{total_f}（{done_bytes / 1048576:.1f} MB）…",
                          "phase_done": done, "phase_total": total_f})

            keys = _copy_files(src, dst, file_pairs, write_log, on_progress=_file_prog)
            files_copied = keys
            emit({"level": "INFO", "phase": "copy_files", "dataset": name, "done": idx, "total": total,
                  "message": f"原文件 {files_copied}/{n_files} ✓ {time.time() - t_files:.0f}s",
                  "phase_done": files_copied, "phase_total": n_files})

        # ---- Milvus 向量行（批流水：读一批→改写→写一批→丢一批）----
        # 2026-11-04 内存优化：旧实现全量 rows + new_rows 都驻留到写完才释放，
        # 1536 维 Python float ≈ 49KB/行，28727 行 ≈ 1.4GB、10 万行 ≈ 5GB，大库必 OOM。
        # id 映射（data_id_map/taken_ids）在读向量前已从 bundle 建好，逐批改写无依赖，
        # 峰值从整库降到单批（500 行 ≈ 25MB）。向量 list 在 rows/new_rows 间共享引用，
        # 不双份；下一批重绑定后上一批即被 GC。
        vectors = 0
        if not reembed:
            t_vec = time.time()
            prog_th = _Throttle()
            emit({"level": "INFO", "phase": "copy_vectors", "dataset": name, "done": idx, "total": total,
                  "message": f"读写向量与 BM25 文本（预计 {est_vectors} 行，500 行/批流水）…",
                  "phase_done": 0, "phase_total": est_vectors})

            vec_floats = 0
            for rows in src.milvus.iter_by_dataset(MILVUS_COLLECTION, ds_id):
                new_rows = []
                for row in rows:
                    old_id = row.get("id")
                    new_id = data_id_map.get(str(old_id))
                    if new_id is None:
                        # 行在 Milvus 有、mongo indexes 没有（孤儿行）——换新 id 一并搬走
                        new_id = str(new_data_id(taken_ids))
                    new_rows.append({
                        "id": int(new_id),
                        "vector": row["vector"],
                        "text": row.get("text", ""),
                        "createTime": row.get("createTime", int(time.time() * 1000)),
                        "teamId": id_map.get(row.get("teamId", ""), owner_team),
                        "datasetId": id_map[ds_id],
                        "collectionId": id_map.get(row.get("collectionId", ""), id_map[ds_id]),
                    })
                vec_floats += sum(len(r.get("vector") or []) for r in new_rows)
                dst.milvus.insert_rows(MILVUS_COLLECTION, new_rows, write_log)
                vectors += len(new_rows)
                if prog_th.tick(vectors):
                    rate = vectors / max(time.time() - t_vec, 0.001)
                    emit({"level": "INFO", "phase": "copy_vectors", "dataset": name, "done": idx, "total": total,
                          "message": f"读写向量 {vectors}/{est_vectors}"
                                     f"（{vectors / max(est_vectors, 1) * 100:.0f}%，{rate:.0f} 行/s）…",
                          "phase_done": vectors, "phase_total": est_vectors})
            read_mb = vec_floats * 4 / 1048576
            emit({"level": "INFO", "phase": "copy_vectors", "dataset": name, "done": idx, "total": total,
                  "message": f"向量与 BM25 文本完成：{vectors} 行 / 向量体积约 {read_mb:.0f} MB / "
                             f"{time.time() - t_vec:.0f}s（{vectors / max(time.time() - t_vec, 0.001):.0f} 行/s）",
                  "phase_done": vectors, "phase_total": max(vectors, est_vectors)})

        # ---- Mongo 文档（深改写后写入；datasets 主文档最后）----
        total_docs = sum(len(v) for v in bundle.values())
        docs_done = 0
        emit({"level": "INFO", "phase": "copy_docs", "dataset": name, "done": idx, "total": total,
              "message": "写入切块与集合文档…", "phase_done": 0, "phase_total": total_docs})
        from .mongo_store import (  # 局部导入：常量归属 mongo_store 单一事实源
            DSET_SYNONYM_MAPPINGS, DSET_SYNONYMS, DSET_TAGS, DSET_TEXTS,
        )

        rewritten_counts = {}
        for coll_name in list(bundle):
            # 逐集合 pop 释放原文档：deep_rewrite 副本与原文不整库同时驻留（2026-11-04）。
            # bundle 的其余用途（规模预告/文件清单/id 映射）都在此循环前完成。
            docs = bundle.pop(coll_name)
            new_docs = []
            for doc in docs:
                new_doc = deep_rewrite(doc, id_map, data_id_map)
                # parentId 语义（决议 6）：迁移集内映射保留层级；集外一律落顶层
                if "parentId" in doc:
                    new_doc["parentId"] = id_map.get(str(doc["parentId"])) if doc.get("parentId") else None
                if coll_name == DSET_COLLECTIONS and isinstance(doc.get("fileId"), str):
                    new_doc["fileId"] = rewrite_file_id(doc["fileId"], id_map)
                if coll_name == DSET_DATAS and not reembed:
                    pass  # indexes[].dataId 已由 data_id_map 改写
                if reembed and coll_name == DSET_DATAS:
                    # 重嵌入降级：抹掉旧 dataId，交给重建流程（见下方注释）
                    for index in new_doc.get("indexes", []):
                        index.pop("dataId", None)
                    new_doc["indexStatus"] = "waiting"
                new_docs.append(new_doc)
            dst.mongo.insert_docs(write_log, coll_name, new_docs)
            rewritten_counts[coll_name] = len(new_docs)
            docs_done += len(new_docs)
            emit({"level": "INFO", "phase": "copy_docs", "dataset": name, "done": idx, "total": total,
                  "message": f"{coll_name} {len(new_docs)} 条 ✓",
                  "phase_done": docs_done, "phase_total": total_docs})

        new_ds = deep_rewrite(ds_doc, id_map, data_id_map)
        new_ds["parentId"] = id_map.get(str(old_parent)) if old_parent else None
        new_ds["vectorModelId"] = bound["vectorModelId"]
        new_ds["agentModelId"] = bound["agentModelId"]
        dst.mongo.insert_docs(write_log, COL_DATASETS, [new_ds])
        dst.mongo.insert_permission(write_log, id_map[ds_id], owner_team, owner_tmb)
        emit({"level": "INFO", "phase": "copy_docs", "dataset": name, "done": idx, "total": total,
              "message": "主文档与权限已写入，知识库在迁入侧可见 ✓",
              "phase_done": total_docs, "phase_total": total_docs})

        # ---- 校验：B 侧切块数 == A 侧；向量数（非降级）== A 侧 ----
        src_counts = src.mongo.count_by_dataset(ds_id)
        dst_counts = dst.mongo.count_by_dataset(id_map[ds_id])
        for coll_name in (DSET_COLLECTIONS, DSET_DATAS):
            if src_counts.get(coll_name, 0) != dst_counts.get(coll_name, 0):
                raise RuntimeError(
                    f"校验失败：{coll_name} 迁出 {src_counts.get(coll_name, 0)} ≠ 迁入 {dst_counts.get(coll_name, 0)}"
                )
        if not reembed and vectors != src_counts.get(DSET_DATAS, 0) and vectors < src_counts.get(DSET_DATAS, 0):
            # 向量行数允许 > 切块数（一 chunk 多索引），不允许少
            raise RuntimeError(f"校验失败：向量行 {vectors} < 切块数 {src_counts.get(DSET_DATAS, 0)}")
        emit({"level": "INFO", "phase": "verify", "dataset": name, "done": idx, "total": total,
              "message": "计数对齐："
                         f"collections {src_counts.get(DSET_COLLECTIONS, 0)}={dst_counts.get(DSET_COLLECTIONS, 0)}，"
                         f"datas {src_counts.get(DSET_DATAS, 0)}={dst_counts.get(DSET_DATAS, 0)}，"
                         f"向量 {vectors}，文件 {files_copied} ✓",
              "phase_done": 1, "phase_total": 1})

        reembed_note = ""
        if reembed:
            # 降级路径的向量重建：FastGPT rebuildEmbedding 要求新 vectorModelId
            # 与当前不同，而我们已按决议挂到同名模型上，接口多半会拒——
            # 这里 best-effort 调一次，失败就把结论写进结果让用户在界面手动重建。
            reembed_note = "（向量待重建：切块已迁、indexStatus=waiting，需在迁入侧知识库训练队列触发重建）"
            emit({"level": "WARN", "phase": "reembed", "dataset": name,
                  "message": f"重嵌入降级完成：{reembed_note}"})

        duration = round(time.time() - started, 1)
        emit({"level": "INFO", "phase": "verify", "dataset": name, "done": idx, "total": total,
              "message": f"「{name}」完成：collections={rewritten_counts.get(DSET_COLLECTIONS, 0)} "
                         f"datas={rewritten_counts.get(DSET_DATAS, 0)} vectors={vectors} files={files_copied}（{duration}s）"})
        return {
            "dataset_id": ds_id, "new_dataset_id": id_map[ds_id], "name": name,
            "status": "degraded" if reembed else "success",
            "collections": rewritten_counts.get(DSET_COLLECTIONS, 0),
            "datas": rewritten_counts.get(DSET_DATAS, 0),
            "vectors": vectors, "files": files_copied,
            "model_binding": {"vector": bound["vectorModelId"], "agent": bound["agentModelId"]},
            "note": "；".join(bind_notes + ([reembed_note] if reembed_note else [])),
            "duration_sec": duration,
        }
    except Exception as exc:
        _rollback(write_log, dst, emit)
        raise exc


def _copy_files(src: _Stores, dst: _Stores, pairs: list[tuple[str, str]], write_log: list, on_progress=None) -> int:
    """原文件 key 落在私有桶（实测）；公桶同 key 存在时一并搬。

    on_progress(done, total, done_bytes) 由 copy_many 逐对象回调（主线程内、串行安全）；
    只有私有桶报进度——公桶镜像（previewURL 类）通常为空，收尾行用返回总数兜住。
    """
    total = 0
    private = [(old, new) for old, new in pairs]
    total += dst.s3.copy_many(src.s3, dst.ep.s3_private_bucket, private, write_log, on_progress=on_progress)
    # 公桶镜像（previewURL 类对象）：只搬存在的，缺失不报错
    public_pairs = [(old, new) for old, new in pairs if old in set(src.s3.list_keys(dst.ep.s3_public_bucket, "dataset/"))]
    if public_pairs:
        total += dst.s3.copy_many(src.s3, dst.ep.s3_public_bucket, public_pairs, write_log)
    return total


def _rollback(write_log: list, dst: _Stores, emit) -> None:
    """按写入日志逆序清掉 B 上半成品（决议：失败不留残迹）。"""
    emit({"level": "WARN", "phase": "rollback", "message": "开始补偿回滚…"})
    undo_errors = []
    for kind, where, keys in reversed(write_log):
        try:
            if kind == "mongo":
                dst.mongo.undo(where, keys)
            elif kind == "milvus":
                dst.milvus.undo(where, keys)
            elif kind == "s3":
                dst.s3.undo(where, keys)
        except Exception as exc:  # 补偿尽力而为，失败逐条记录不中断
            undo_errors.append(f"{kind}:{where}:{exc}")
    if undo_errors:
        emit({"level": "WARN", "phase": "rollback", "message": f"回滚残留待人工处理：{undo_errors}"})
    else:
        emit({"level": "INFO", "phase": "rollback", "message": "回滚完成，迁入侧无残留"})
