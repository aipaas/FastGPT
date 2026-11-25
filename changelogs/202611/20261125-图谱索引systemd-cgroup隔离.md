# 2026-11-25 图谱索引不再连坐整个平台：analyze / mock 放进独立 cgroup

`backend/tools/sysd.py`（新增）+ `backend/app/config.py` + `backend/tools/kb_pipeline.py`
+ `backend/app/mock_manager.py` + `backend/tests/test_sysd.py`

## 现象（155 2026-11-25 实测）

代码图谱跑一次失败一次，`kb_run_records` 里全是：

```
status=failed  error_kind=interrupted  error_message=服务重启导致的中断（启动自检标记）
```

不是图谱报错，是**整个后端 unit 被 systemd-oomd 杀掉后重启**：

```
systemd-oomd: Killed .../ai-builder-env.service due to memory pressure for
  .../user@1000.service being 77.22% > 50.00% for > 20s with reclaim activity
```

一天内 4 次：11:49（58 个进程）、12:09（42 个）、12:20、12:27（均被连带）。

## 为什么

`gitnexus analyze`（node）与 API、全部 mock 工具服务、MCP 网关**在同一个 cgroup**
（`ai-builder-env.service`，`MemoryHigh=6G / MemoryMax=8G / MemorySwapMax=1G`）。
索引时 node 内存冲高 → user slice 内存压力超 50% 持续 20s → oomd 按 slice 压力挑最大的
cgroup 开刀 → 整 unit 一起死，`Restart=on-failure` 3 秒后拉起，正在跑的索引被启动自检
标成 interrupted。

**单纯调大 `MemoryMax` 无效**：oomd 是按 slice 压力触发的，不看 unit 上限；加内存只能降低
触发概率，仍是"一次索引 = 整平台重启一次"。

## 做了什么

1. **`tools/sysd.py`（新）**：systemd --user transient unit 的构造与查询。
   - `scope_command()`：一次性重活 → `systemd-run --user --scope`，
     自带 `MemoryMax` / `MemorySwapMax`，`PartOf=<本服务>`（API 停/重启时 scope 一起停，
     不留孤儿 analyze）；
   - `service_command()`：常驻 mock → transient service（`Type=simple`，
     `StandardOutput=append:<原日志>`，日志落点不变）；
   - `available()`：非 systemd 会话 / 无 `XDG_RUNTIME_DIR` / `AI_BUILDER_NO_SYSD=1`
     一律判不可用，调用方回落原来的 `subprocess.Popen`，本地 Windows 开发不变。
2. **kb_pipeline**：`_stream_subprocess` 把 analyze 包进独立 scope（默认
   `MemoryMax=8192MB`、`MemorySwapMax=0`）；取消/超时用 `systemctl stop <unit>.scope`
   整组停掉，避免 kill 掉 launcher 后 analyze 被孤儿化继续写检出目录。
   隔离不可用时只打一次 WARN。
3. **mock_manager**：mock 启动优先走 transient service，失败静默回落 Popen；
   pidfile 照旧写 MainPID，`/health` 就绪校验与收养逻辑不变。
4. **config**：新增 `kb_analyze_isolate / kb_analyze_scope_memory_max_mb(8192) /
   kb_analyze_scope_swap_max_mb(0) / mock_isolate_units / mock_unit_memory_max_mb`；
   `kb_analyze_heap_mb` 6144 → **5120**（16G 机器留出平台自身余量）。
5. **顺带修「同步中」卡死**：索引成功、group_sync/snapshot 期间被重启时，
   `cfg.last_status` 会停在 running，界面永远显示"同步中"。现在终态时同步写入
   `cfg.last_status`，`reconcile_interrupted_runs` 里再按最近一条终态记录兜底回填。

## 验证

- 新增 `tests/test_sysd.py`（6 例：环境变量禁用、不可用时返回 None、scope/service
  命令行形状、MemoryMax/PartOf/日志追加参数、unit 后缀处理）。
- 后端全量 **775 passed**；Windows 本地无 systemd，所有路径按设计回落 Popen。
- 线上验证计划：重启后跑一次图谱，日志里应出现
  `analyze 隔离运行：kb-analyze-xxxx.scope（MemoryMax=8192MB, MemorySwapMax=0MB,
  PartOf=ai-builder-env.service）`，`systemd-cgls` 里 analyze 不再挂在 API unit 下。
