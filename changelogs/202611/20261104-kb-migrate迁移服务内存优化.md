# 版本内数据迁移：迁移服务内存优化 + 进度条汇总（2026-11-04）

- 版本：0.3.3.2 → **0.3.3.3**
- 验证：本地冒烟 `scripts/smoke_kb_migrate_stream.py`（新增 22 条断言）、
  `scripts/smoke_kb_migrate_ids.py`（既有）、`vue-tsc -b`；**未做真实环境端到端迁移**（见「验证状态」）

本次针对部署服务器上的 OOM 风险优化迁移服务内存模型，改三件事（外加一处顺带），
并把迁移进度条汇总为一根；全部不动迁移语义：ID 重写规则、写入日志/补偿回滚、
模型挂靠、dim 裁决、SSE 事件字段（`phase_done`/`phase_total` 语义不变）原样保留。

---

## 0. 背景：为什么说有 OOM 风险

迁移进程的内存峰值此前由**整库数据驻留**决定，与文件/向量体量线性相关：

| 数据 | 旧行为 | 峰值估算 |
|---|---|---|
| Milvus 向量行 | 全量 `rows` + 改写副本 `new_rows` 驻留到写完才释放 | 1536 维 Python float ≈ 49KB/行：28727 行（实测库）≈ **1.4GB**，10 万行 ≈ **5GB** |
| S3 原文件 | `download_fileobj→BytesIO` 整文件驻留 × 6 路并发 | 单个大 PDF/视频几百 MB，6 个撞上就是 **GB 级** |
| Mongo 文档 | bundle 全量 + `deep_rewrite` 副本双份 | ≈ 2 倍文档体积（文本为主，比向量小一个量级） |

日志里的「约 X MB」按 float32 字节数统计，比 Python 实际占用小约 8 倍，容易低估。
另 `/execute` 不限任务并发、compose 无 `mem_limit`——并发任务峰值直接倍增，OOM 时
是整机被拖垮而不只是迁移失败。

## 1. Milvus 向量改批流水（主修复）

**文件**：`backend/tools/kb_migrate/milvus_store.py`、`backend/tools/kb_migrate/migrator.py`

- `milvus_store._query_paged`（拉全量 list）改为 `_iter_paged` **生成器**逐批产出
  （每批 ≤500 行，id 游标分页逻辑不变），对外暴露 `iter_by_dataset`；
  `count_by_dataset` 改消费生成器计数。
- `migrator._migrate_one` 向量段改为**读一批 → 改写 → 写一批 → 丢一批**：
  id 映射（`data_id_map`/`taken_ids`）在读向量前已从 bundle 建好，逐批改写无依赖；
  孤儿行换新 id 逻辑保留。向量 list 在 `rows`/`new_rows` 间共享引用不双份，
  下一批重绑定后上一批即被 GC。
- 峰值从**整库**降到**单批**（500 行 ≈ 25MB），与库大小无关。
- 进度事件合并为「读写向量」单流（原「读取/写入」两段），`phase_done`/`phase_total`
  仍为向量行数，前端进度条契约不变；收尾报「向量体积约 X MB」改为按实际搬运
  向量字节数统计。

顺带：Mongo 文档段改 `bundle.pop(coll_name)` 逐集合释放原文档，`deep_rewrite`
副本与原文不再整库同时驻留（峰值 ≈ 1 倍多文档体积，而非 2 倍）。

## 2. S3 拷贝改边下边传（主修复）

**文件**：`backend/tools/kb_migrate/s3_store.py`

- 删掉 `download_fileobj→BytesIO` 整文件缓冲（连带消掉「upload 后 buf 被
  s3transfer 关闭、事后取字节数报 I/O on closed file」的踩坑面——字节数改为
  从 `GetObject ContentLength` 上传前取得）。
- 新增 `_stream_copy`：
  - 小对象（≤8MB）：单发 `PUT`，body 是 GetObject 流 + 显式长度，botocore
    流式透传不整段缓冲；
  - 大对象：`multipart` 逐片上传，单片 8MB（短读拼满一片再传；片数上限 10000
    不足时抬高片尺寸）；每片是独立可重试的字节块（旧流式方案重试不可回卷的问题
    一并消除）；
  - 中途失败 `abort_multipart_upload` 后外抛，不落孤儿分片（abort 也尽力而为，
    残留靠 MinIO 生命周期回收）；
  - `ContentLength=0` 的空对象按已知长度走单发 PUT，不误判为未知长度。
- 内存峰值 = **单片 × 并发数（8MB × 6 ≈ 48MB）**，与文件大小无关。
- `copy_many` 的并发/进度回调/写入日志接口不变。

## 3. `/execute` 单任务闸 + 任务表清理

**文件**：`backend/app/routers/kb_migrate.py`、`frontend/src/api/kb_migrate.ts`

- **同一时间只允许一个迁移任务**：已有未完成任务时新请求 409（带在跑的
  task_id）；完成的任务自动让位。迁移峰值内存与任务数成正比，并发直接倍增，
  这是内存模型收口的另一半。
- `_TASKS` 任务表清理：SSE 流收尾/断连的 `finally` 里清已结束任务；上一任务
  finished 后残留（客户端断连没消费到 END 的场景）由下一次 `execute` 惰性清掉
  ——原实现只在消费到 END 时 pop，断连即永久泄漏 `TaskState` + 事件队列。
- `decision` 端点补「任务已结束」404（原实现 finished 后仍可裁决）。
- 前端 `executeMigration` 错误信息带出后端 detail（否则 409 只显示「HTTP 409」）。

## 4. 进度条：所有阶段汇总为一根

**文件**：`backend/tools/kb_migrate/migrator.py`、`frontend/src/api/kb_migrate.ts`、
`frontend/src/components/KbMigrateModal.vue`

原进度条按「当前阶段」重置：换阶段（复制原文件→复制向量→写入文档→校验）、
换知识库都会归零重来，多库迁移观感是反复横跳。改为**全程单一汇总进度条**：

- **口径**：总进度 =（已完成库数 + 当前库阶段加权完成度）/ 总库数，库等权；
  库内阶段权重：原文件 .35 / 向量 .5 / 文档 .1 / 校验 .05，阶段内按
  `phase_done/phase_total` 线性。
- **折算在后端**（`_OverallBar`，挂在 emit 上）：每个事件带新字段 `pct`（0-100），
  后端才知道各阶段的真实总量；前端只渲染，不做二次折算。
- **跳过的阶段自动记满**：后序阶段事件到达时前序阶段补满（无原文件的库、
  重嵌入跳过向量拷贝的场景权重不落空），无需调用方声明哪些阶段会跑。
- **单调不回退**：阶段内取历史最大完成度；库失败也走完该库份额（进度条是
  任务进度不是成功进度，成败看结果表）；END 强制 100。
- 前端 caption 给当前阶段明细与库序（`[2/5] 复制向量 14000/28727 · 总 43%`），
  `phase_done/phase_total` 字段照旧供明细；copy_docs/verify 阶段事件补了
  阶段进度字段（文档条数/校验步），与文案同源。

## 5. 行为差异（对外可见）

| 角度 | 旧行为 | 新行为 |
|---|---|---|
| 进度日志 | 「读取向量」→「写入向量」两段 | 「读写向量」单流，粒度同为 500 行/2s 节流 |
| 向量体积口径 | 按读出向量 float32 字节 | 按实际搬运向量字节（同口径，措辞标明「向量体积」） |
| 并发迁移 | 允许多任务并行 | 单任务，后来者 409 |
| 任务结束 | SSE 消费到 END 才清任务表 | 流收尾即清；finished 残留下一次 execute 清 |
| 迁移语义 | —— | **不变**（ID 重写/补偿回滚/挂靠/dim 裁决/校验全保留） |
| 进度条 | 按当前阶段重置，换阶段/换库归零重来 | 全程单一汇总条（`pct` 后端折算），单调不回退；caption 带阶段明细与库序 |

## 6. 内存收益量化

| 场景（dim=1536） | 旧峰值（向量段） | 新峰值（向量段） |
|---|---|---|
| 28,727 行（实测库） | ≈ 1.4 GB | ≈ 25 MB |
| 100,000 行 | ≈ 4.9 GB | ≈ 25 MB |
| 500,000 行 | ≈ 24 GB（必炸） | ≈ 25 MB |

| 场景（原文件） | 旧峰值（S3 段） | 新峰值（S3 段） |
|---|---|---|
| 单个 500MB 文件 | 500 MB | ≤ 8 MB |
| 6 个大文件并发 | 3 GB+ | ≤ 48 MB |

## 7. 残留风险（如实记录，本次未处理）

1. **Mongo 文本仍全量读出**（`fetch_dataset_bundle`）：bundle + 改写副本峰值
   仍随切块文本量增长（已减半）。纯文本大库（切块文本 GB 级）仍可能吃紧，
   进一步要做需按 collection 分页读改写。
2. **`write_log` 逐批存全量 id**：百万行级是几十 MB 的 int 列表，可容忍。
3. **compose 无 `mem_limit`**：OOM 兜底没加（加了会限制正常业务，需按部署机
   规格定），内存打满仍可能拖垮整机。
4. **客户端断连不主动取消任务**：任务会跑完当前库再自然结束（dim 裁决等
   30 分钟超时兜底）；中途强杀依赖进程退出。断连的 SSE 流由 409 闸门保证
   不会叠加第二个任务。

## 8. 验证状态

- ✅ `scripts/smoke_kb_migrate_stream.py`（新增）：`_stream_copy` 小对象单发 /
  空对象 / multipart 分片尺寸与拼片还原 / PartNumber 连续 / complete 收齐 /
  失败 abort 外抛；`_iter_paged` 批封顶 / 游标单调不重不漏 / 短批收尾 /
  非首批带 id 游标条件；`_OverallBar` pct 全带 / 单调不回退 / END=100 /
  跳过阶段记满 / 库等权边界 / 失败库占份额——共 22 条断言全过。
- ✅ `scripts/smoke_kb_migrate_ids.py`（既有）：全过，ID 重写语义未动。
- ✅ `python -m py_compile` 四个后端文件；`vue-tsc -b` 前端类型检查过。
- ⚠️ **未做真实环境端到端迁移**：批流水/流式拷贝只在假桩层验证过编排逻辑，
  未连真实 MinIO/Milvus/Mongo 对拍。上线前建议用 10.109.96.124 的 26 文件
  库（28727 向量行）做一次真机迁移，观察进程 RSS（旧实现 ~1.4GB，新实现
  预期 <300MB）并对齐计数校验结果。
