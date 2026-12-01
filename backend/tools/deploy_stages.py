"""阶段机：把部署流水线拆成可断点续跑的阶段。

部署链路（周期部署 / 手动 Bello 部署）过去都是一串到底的生成器：任何一步失败只能
整套重来（重导 VMA、重建 VM）。这里把流水线拆成独立阶段（Stage），每个阶段：

1. 完成后把产物（file_id / vm_id / vma_url ...）与状态写进断点（checkpoint JSON，
   落在 vma_trial_runs.checkpoint 或 task_runs.checkpoint），进程被杀也能看到断在哪；
2. 重试时从指定阶段（from_key）续跑：之前的阶段沿用断点产物跳过，之后的阶段依次重跑；
3. 阶段自身负责「重入安全」：重跑同一阶段不产生副作用（如导入前查 VM 是否已存在、
   加盘前查盘是否已挂过），所以「从该阶段重试」对任何阶段都成立。

断点结构（持久化的 JSON）::

    {
      "pipeline": [{"key": "bello_import_vm", "title": "导入虚拟机"}, ...],
      "stages": {
        "bello_import_vm": {"status": "done", "at": "...", "outputs": {"vm_id": "..."}},
        ...
      },
      "data": {"vm_id": "...", "file_id": "...", ...}   # 跨阶段产物（= 运行 state）
    }

status：pending | running | done | skipped | failed | interrupted。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Callable, Dict, Generator, List, Optional, Tuple

# 阶段函数：yield {"level","message"} 事件，return 产物字典（并入 ctx.data）。
# 失败抛 StageError（人读错误由 runner 落日志与断点）。
StageFn = Callable[["StageContext"], Generator[dict, None, Optional[Dict[str, Any]]]]

# (是否跳过, 原因) —— 供「未勾选自动授权」这类可选阶段用
SkipIfFn = Callable[["StageContext"], Tuple[bool, str]]


class StageError(RuntimeError):
    """阶段失败。message 面向用户，直接进日志与执行记录。"""


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


@dataclass
class Stage:
    key: str          # 稳定标识：断点 / 重试 from_stage 都按它对齐
    title: str        # 人读阶段名（前端阶段列表直接展示）
    run: StageFn
    skip_if: Optional[SkipIfFn] = None


class StageContext:
    """一次流水线执行的共享上下文。

    - ``data``：跨阶段产物，与调用方的 state 就地共享（vm_id / env_id / ...）；
    - ``checkpoint``：可序列化断点，经 ``persist`` 落库；
    - ``runtime``：进程内句柄（SSH 连接等），不落库，续跑时由各阶段自行重建。
    """

    def __init__(self, data: Dict[str, Any], checkpoint: Dict[str, Any],
                 emit: Callable[[str, str], dict],
                 persist: Optional[Callable[[Dict[str, Any]], None]] = None):
        self.data = data
        self.checkpoint = checkpoint
        self.emit = emit
        self.persist = persist or (lambda _cp: None)
        self.runtime: Dict[str, Any] = {}
        self.last_error: str = ""
        self.checkpoint.setdefault("stages", {})
        self.checkpoint.setdefault("data", {})

    # ---- 断点读写 ----------------------------------------------------

    def mark(self, key: str, status: str, **extra: Any) -> None:
        entry: Dict[str, Any] = dict(self.checkpoint["stages"].get(key) or {})
        entry["status"] = status
        entry["at"] = _now()
        entry.update(extra)
        self.checkpoint["stages"][key] = entry
        self.checkpoint["data"] = dict(self.data)
        self.persist(self.checkpoint)

    def stage_entry(self, key: str) -> Dict[str, Any]:
        return dict(self.checkpoint["stages"].get(key) or {})

    def snapshot(self) -> Dict[str, Any]:
        self.checkpoint["data"] = dict(self.data)
        return self.checkpoint


def set_pipeline(checkpoint: Dict[str, Any], stages: List[Stage]) -> None:
    """把本次流水线的阶段目录写进断点，前端阶段列表据此渲染（含标题）。"""
    checkpoint["pipeline"] = [{"key": s.key, "title": s.title} for s in stages]


def first_incomplete(pipeline: List[Any], checkpoint: Dict[str, Any]) -> Optional[str]:
    """续跑缺省起点：第一个未完成（failed/running/pending/缺失）的阶段。

    ``pipeline`` 是 ``checkpoint["pipeline"]``（{"key","title"} 列表），
    也接受纯 key 字符串列表；读取端（API）拿不到 Stage 对象，故按 key 对齐。
    """
    entries = (checkpoint or {}).get("stages") or {}
    for item in pipeline or []:
        key = item["key"] if isinstance(item, dict) else str(item)
        status = (entries.get(key) or {}).get("status")
        if status not in ("done", "skipped"):
            return key
    return None


def stages_view(checkpoint: Dict[str, Any]) -> List[Dict[str, Any]]:
    """把断点翻译成前端展示用的阶段列表（key/title/status/at/error）。

    阶段目录（含标题）就在断点的 ``pipeline`` 里，读取端无需 Stage 定义。
    """
    pipeline = (checkpoint or {}).get("pipeline") or []
    entries = (checkpoint or {}).get("stages") or {}
    out: List[Dict[str, Any]] = []
    for item in pipeline:
        key = str(item.get("key") or "")
        entry = entries.get(key) or {}
        out.append({
            "key": key,
            "title": item.get("title") or key,
            "status": entry.get("status") or "pending",
            "at": entry.get("at") or "",
            "error": entry.get("error") or "",
        })
    return out


def run_stages(stages: List[Stage], ctx: StageContext,
               from_key: Optional[str] = None) -> Generator[dict, None, bool]:
    """顺序执行阶段；from_key 之前的阶段跳过（沿用断点产物）。

    返回 True 表示全部执行完；False 表示有阶段失败（流水线中止，
    断点里留下失败阶段，供「从该阶段重试」）。
    """
    keys = [s.key for s in stages]
    if from_key is not None and from_key not in keys:
        yield ctx.emit("ERROR", f"未知阶段 {from_key!r}，可选: {', '.join(keys)}")
        return False

    ctx.checkpoint.setdefault("pipeline", [])
    if not ctx.checkpoint["pipeline"]:
        set_pipeline(ctx.checkpoint, stages)

    reached = from_key is None
    total = len(stages)
    for idx, st in enumerate(stages, 1):
        if not reached:
            if st.key == from_key:
                reached = True
            else:
                yield ctx.emit("INFO", f"  续跑：跳过已完成阶段「{st.title}」")
                continue

        if st.skip_if is not None:
            skip, reason = st.skip_if(ctx)
            if skip:
                ctx.mark(st.key, "skipped", error=reason)
                yield ctx.emit("INFO", f"[{idx}/{total}] {st.title}：跳过（{reason}）")
                continue

        yield ctx.emit("INFO", f"[{idx}/{total}] {st.title}...")
        ctx.mark(st.key, "running")
        try:
            outputs = yield from st.run(ctx)
        except StageError as exc:
            ctx.last_error = str(exc)
            ctx.mark(st.key, "failed", error=str(exc))
            yield ctx.emit("ERROR", f"阶段「{st.title}」失败: {exc}")
            return False
        except Exception as exc:  # noqa: BLE001 - 阶段异常统一收敛成可读错误
            msg = f"{type(exc).__name__}: {exc}"
            ctx.last_error = msg
            ctx.mark(st.key, "failed", error=msg)
            yield ctx.emit("ERROR", f"阶段「{st.title}」异常: {msg}")
            return False

        if outputs:
            ctx.data.update(outputs)
            ctx.checkpoint["data"].update(outputs)
        ctx.mark(st.key, "done")
    return True
