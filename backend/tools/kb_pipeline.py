"""代码知识库（GitNexus 图谱索引）更新流水线执行器。

phase 状态机：git_sync → staleness → analyze → publish → cleanup
每次执行落一条 KBRunRecord + 一个 JSONL 全量日志；由后台线程（run-now/重试）或
APScheduler 执行器线程（cron）驱动，同一仓库通过文件锁互斥。

安全边界：只有位于 kb_data_dir 下的专用检出才允许 fetch/reset --hard；
checkout_dir 指向外部目录（开发者本地仓）时 git_sync 降级为只读，仅索引写入
其 .gitnexus/，绝不改动工作区。
"""

from __future__ import annotations

import json
import shutil
import subprocess
import threading
import time
from datetime import datetime
from pathlib import Path

from app.config import settings
from app.database import SessionLocal
from app import models as m
from app import kb_mcp_manager
from tools import kb_locks
from tools import kb_gitlab_publisher as publisher

# 失败分类中允许自动重试的类别；analyzer/analyzer_timeout/disk/lock/interrupted 不自动重试
RETRYABLE_ERROR_KINDS = {"network", "git", "publish", "registry", "auth"}

_cancel_events: dict[int, threading.Event] = {}
_cancel_lock = threading.Lock()


class PipelineError(Exception):
    def __init__(self, error_kind: str, message: str):
        super().__init__(message)
        self.error_kind = error_kind


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _kb_data_dir() -> Path:
    return Path(settings.kb_data_dir).expanduser().resolve()


def _checkout_dir(cfg: m.KBRepoConfig) -> Path:
    if (cfg.checkout_dir or "").strip():
        return Path(cfg.checkout_dir).expanduser().resolve()
    return _kb_data_dir() / "checkouts" / cfg.name


def _is_external(checkout: Path, data_dir: Path) -> bool:
    """检出目录不在 kb_data_dir 下 → 外部目录，只读同步。"""
    try:
        return not checkout.is_relative_to(data_dir)
    except ValueError:
        return True


# ---------------------------------------------------------------- 子进程/日志

class _RunLog:
    """JSONL 逐行日志：SSE/日志接口与文件同源。"""

    def __init__(self, path: Path):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        self._fh = path.open("a", encoding="utf-8")

    def log(self, level: str, message: str) -> None:
        line = {"ts": _now(), "level": level, "message": message}
        self._fh.write(json.dumps(line, ensure_ascii=False) + "\n")
        self._fh.flush()

    def close(self) -> None:
        try:
            self._fh.close()
        except Exception:
            pass


def read_log_tail(log_path: str, offset: int = 0, limit: int = 200) -> dict:
    """从 JSONL 日志按行偏移读取增量内容，供前端轮询/日志抽屉使用。"""
    path = Path(log_path)
    if not path.exists():
        return {"lines": [], "offset": offset}
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    chunk = lines[offset:offset + limit]
    parsed = []
    for raw in chunk:
        try:
            parsed.append(json.loads(raw))
        except Exception:
            parsed.append({"ts": "", "level": "INFO", "message": raw})
    return {"lines": parsed, "offset": min(offset + len(chunk), len(lines))}


def _classify_git_error(message: str) -> str:
    lowered = message.lower()
    for token in ("could not read", "timed out", "unable to access", "connection",
                  "network", "resolve host", "TLS", "remote end hung up", "401", "403"):
        if token.lower() in lowered:
            return "network"
    return "git"


def _git(args: list[str], cwd: Path | None = None, timeout: int = 300) -> str:
    cmd = ["git"] + (["-C", str(cwd)] if cwd else []) + args
    try:
        result = subprocess.run(cmd, capture_output=True, text=True,
                                encoding="utf-8", errors="replace", timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        raise PipelineError("network", f"git {' '.join(args)} 超时({timeout}s)") from exc
    except FileNotFoundError as exc:
        raise PipelineError("git", "git 命令不可用") from exc
    if result.returncode != 0:
        msg = (result.stderr or result.stdout or "").strip()[:400]
        raise PipelineError(_classify_git_error(msg), f"git {' '.join(args)} 失败: {msg}")
    return result.stdout.strip()


def _git_safe(args: list[str], cwd: Path | None = None) -> str:
    """探测类 git 命令：失败返回空串而不抛错。"""
    try:
        return _git(args, cwd)
    except PipelineError:
        return ""


def _gitnexus_invoker(checkout: Path) -> tuple[list[str], bool]:
    """返回 (命令前缀, 是否显式传仓库路径)。全局 CLI 优先，回落仓内 run.cjs。"""
    exe = shutil.which(settings.kb_gitnexus_cmd)
    if exe:
        return [exe], True
    node = shutil.which("node")
    runner = checkout / ".gitnexus" / "run.cjs"
    if node and runner.exists():
        return [node, str(runner)], False
    raise PipelineError(
        "analyzer",
        f"GitNexus CLI 不可用：安装全局 gitnexus（npm i -g gitnexus）或确保检出内含 .gitnexus/run.cjs",
    )


# LadybugDB 默认 max_db_size=16 GiB，agent-builder 级 monorepo（含 FastGPT submodule
# 全量索引）增量重建会触顶原生崩溃（退出码 0xC0000005）。虚拟地址上限仅 mmap 预留，
# 调高无实际内存代价，故 analyze 子进程统一放宽到 64 GiB。
_LBUG_MAX_DB_SIZE = str(64 * 1024 ** 3)


def _classify_analyze_error(message: str, returncode: int) -> str:
    lowered = message.lower()
    if "maximum database size" in lowered or "max_db_size" in lowered:
        return "disk"
    if "buffer pool" in lowered or "out of memory" in lowered:
        return "disk"
    return "analyzer"


def _stream_subprocess(cmd: list[str], cwd: Path, timeout: int, log: _RunLog,
                       cancel: threading.Event, on_heartbeat,
                       extra_env: dict[str, str] | None = None) -> None:
    """流式执行长命令：逐行入日志，支持取消/超时/心跳。"""
    env = None
    if extra_env:
        import os
        env = {**os.environ, **extra_env}
    proc = subprocess.Popen(cmd, cwd=str(cwd), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            text=True, encoding="utf-8", errors="replace", bufsize=1, env=env)
    assert proc.stdout is not None
    deadline = time.monotonic() + timeout
    last_beat = time.monotonic()
    tail_text = ""
    try:
        for raw in proc.stdout:
            line = raw.rstrip()
            if line:
                log.log("INFO", line[:500])
                tail_text = (tail_text + "\n" + line)[-2000:]
            if cancel.is_set():
                proc.kill()
                raise PipelineError("interrupted", "任务被取消")
            if time.monotonic() > deadline:
                proc.kill()
                raise PipelineError("analyzer_timeout", f"analyze 超过 {timeout}s 未结束，已终止")
            if time.monotonic() - last_beat > 30:
                on_heartbeat()
                last_beat = time.monotonic()
        proc.wait(timeout=120)
    finally:
        proc.stdout.close()
        if proc.poll() is None:
            proc.kill()
    if proc.returncode != 0:
        raise PipelineError(_classify_analyze_error(tail_text, proc.returncode),
                            f"analyze 退出码 {proc.returncode}" +
                            (f"；末行: {tail_text[-300:]}" if tail_text else ""))


# ---------------------------------------------------------------- 各 phase

def _phase_git_sync(cfg: m.KBRepoConfig, log: _RunLog) -> tuple[str, bool, Path]:
    """对齐远端分支并同步 submodule。返回 (HEAD, submodule_partial, 检出路径)。"""
    checkout = _checkout_dir(cfg)
    data_dir = _kb_data_dir()

    if not (checkout / ".git").exists():
        if checkout.exists() and any(checkout.iterdir()):
            raise PipelineError("git", f"检出目录已存在但不是 git 仓库: {checkout}")
        if _is_external(checkout, data_dir):
            raise PipelineError("git", f"外部检出目录不存在: {checkout}（外部目录不会被自动 clone）")
        log.log("INFO", f"首次检出：clone {cfg.repo_url} ({cfg.branch}) → {checkout}")
        checkout.parent.mkdir(parents=True, exist_ok=True)
        _git(["clone", "--branch", cfg.branch, cfg.repo_url, str(checkout)], timeout=3600)

    if _is_external(checkout, data_dir):
        head = _git(["rev-parse", "HEAD"], checkout)
        log.log("WARN", f"外部检出（只读模式）：跳过 fetch/reset，按当前 HEAD={head[:9]} 索引")
        return head, False, checkout

    log.log("INFO", f"fetch origin {cfg.branch} ...")
    _git(["fetch", "origin", cfg.branch], checkout, timeout=900)
    remote_head = _git(["rev-parse", f"origin/{cfg.branch}"], checkout)
    local_head = _git_safe(["rev-parse", "HEAD"], checkout)
    if remote_head != local_head:
        log.log("INFO", f"HEAD {local_head[:9] or '(无)'} → {remote_head[:9]}，reset --hard 对齐")
        _git(["checkout", "-B", cfg.branch, f"origin/{cfg.branch}"], checkout)
        _git(["reset", "--hard", f"origin/{cfg.branch}"], checkout)
    else:
        log.log("INFO", f"HEAD 已与远端一致 ({remote_head[:9]})")

    partial = False
    if (checkout / ".gitmodules").exists():
        if cfg.include_pro:
            sync_args: list[list[str]] = [["submodule", "sync", "--recursive"],
                                          ["submodule", "update", "--init", "--recursive", "--force"]]
        else:
            # 不递归：只初始化一层 submodule（FastGPT），嵌套 pro 保持未初始化
            sync_args = [["submodule", "sync"], ["submodule", "update", "--init", "--force"]]
        for args in sync_args:
            try:
                log.log("INFO", "git " + " ".join(args))
                _git(args, checkout, timeout=1800)
            except PipelineError as exc:
                # pin 滞后（not our ref）等场景：主仓照常索引，标记 partial 留痕
                partial = True
                log.log("WARN", f"submodule 同步降级（继续索引主仓）: {exc}")
    return _git(["rev-parse", "HEAD"], checkout), partial, checkout


def _read_meta(checkout: Path) -> dict:
    meta_path = checkout / ".gitnexus" / "meta.json"
    if not meta_path.exists():
        return {}
    try:
        return json.loads(meta_path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _phase_staleness(cfg: m.KBRepoConfig, checkout: Path, head: str, want_mode: str,
                     log: _RunLog) -> tuple[str, bool]:
    """判定实际执行模式。返回 (mode, noop)。"""
    meta = _read_meta(checkout)
    indexed = str(meta.get("lastCommit") or "")
    if not meta:
        log.log("INFO", "无既有索引（meta.json 缺失）→ 全量 analyze")
        return "full", False
    log.log("INFO", f"已索引提交 {indexed[:9]}，当前 HEAD {head[:9]}")
    if want_mode == "full":
        log.log("INFO", "人工指定全量重建 → analyze --force")
        return "full", False
    if indexed == head:
        # CLI 版本漂移不改变新鲜度判定，仅提示（全量重建走人工按钮）
        identity = meta.get("runnerIdentity") or {}
        current_cli = _current_gitnexus_version(checkout)
        if identity.get("cliVersion") and current_cli and identity["cliVersion"] != current_cli:
            log.log("WARN", f"分析器版本漂移：索引 {identity['cliVersion']} vs 当前 {current_cli}；"
                            f"如遇异常建议人工全量重建")
        # 图谱新鲜但语义嵌入缺失（如历史 WAL 损坏丢嵌入）：仍需一次仅补嵌入的 analyze（不 --force，复用 parse-cache）
        if _embeddings_wanted(cfg) and _embeddings_missing(meta):
            emb = int((meta.get("stats") or {}).get("embeddings") or 0)
            nodes = int((meta.get("stats") or {}).get("nodes") or 0)
            log.log("INFO", f"图谱已新鲜但嵌入不足（{emb}/{nodes}）→ 仅补建语义嵌入（复用 parse-cache）")
            return "incremental", False
        log.log("INFO", "索引已新鲜且嵌入完整，本次无需 analyze")
        return "noop", True
    try:
        distance = int(_git(["rev-list", "--count", f"{indexed}..HEAD"], checkout))
    except PipelineError:
        distance = -1  # 历史重写/提交不可达：增量 analyze 自行处理
    log.log("INFO", f"落后 {distance if distance >= 0 else '?'} 个提交 → 增量 analyze（parse-cache 命中未变文件）")
    return "incremental", False


def _current_gitnexus_version(checkout: Path) -> str:
    try:
        base, _ = _gitnexus_invoker(checkout)
        out = subprocess.run(base + ["-V"], capture_output=True, text=True, timeout=30).stdout
        return out.strip()
    except Exception:
        return ""


def _embeddings_wanted(cfg: m.KBRepoConfig) -> bool:
    return bool(cfg.embeddings_enabled if cfg.embeddings_enabled is not None
                else settings.kb_embeddings_enabled)


def _embeddings_missing(meta: dict) -> bool:
    """图谱已新鲜但向量缺失（如历史 WAL 损坏丢嵌入）：以 meta.stats.embeddings 为唯一权威判据。

    不依赖 capabilities.vectorSearch.status（健康态为 'vector-index' 而非 'available'，易误判）；
    部分节点天然不可嵌入（embeddings<nodes 正常），仅当完全为 0 才视为需补建。
    """
    if not meta:
        return False
    stats = meta.get("stats") or {}
    return int(stats.get("embeddings") or 0) <= 0


def _embedding_args(cfg: m.KBRepoConfig) -> tuple[list[str], dict[str, str]]:
    """构造 analyze 的语义嵌入参数与环境变量。

    返回 (命令行片段, 额外 env)。启用时 --embeddings <limit>（limit=0 解除 5w 上限、
    全量重建嵌入）；配了外部端点则走 OpenAI 兼容服务（不传本地 device），否则回落本地 ONNX。
    """
    if not _embeddings_wanted(cfg):
        return [], {}
    limit = settings.kb_embedding_node_limit
    args = ["--embeddings", str(limit)]
    base_url = settings.kb_embedding_base_url.strip()
    if base_url:
        args += ["--embedding-base-url", base_url]
        if settings.kb_embedding_model.strip():
            args += ["--embedding-model", settings.kb_embedding_model.strip()]
        if settings.kb_embedding_api_key.strip():
            args += ["--embedding-auth-token", settings.kb_embedding_api_key.strip()]
        if settings.kb_embedding_dims > 0:
            args += ["--embedding-dims", str(settings.kb_embedding_dims)]
    else:
        if settings.kb_embedding_device:
            args += ["--embedding-device", settings.kb_embedding_device]
    return args, {}


def _phase_analyze(cfg: m.KBRepoConfig, checkout: Path, mode: str, log: _RunLog,
                   cancel: threading.Event, on_heartbeat) -> None:
    base, with_path = _gitnexus_invoker(checkout)
    cmd = base + (["analyze", str(checkout)] if with_path else ["analyze"])
    cmd += ["--index-only"]  # 不回写 AGENTS.md/skills，检出保持干净
    if mode == "full":
        cmd += ["--force", "--no-parse-cache"]
    embed_args, embed_env = _embedding_args(cfg)
    cmd += embed_args
    cmd += ["--workers", str(cfg.workers or 8)]
    timeout = settings.kb_analyze_timeout_full if mode == "full" else settings.kb_analyze_timeout_incremental
    # 首次重建全量嵌入（十万级节点）远比纯图谱慢，启用嵌入时超时按全量档走
    if embed_args and timeout < settings.kb_analyze_timeout_full:
        timeout = settings.kb_analyze_timeout_full
    log.log("INFO", f"执行: {' '.join(cmd)}（超时 {timeout}s）")
    _stream_subprocess(cmd, checkout, timeout, log, cancel, on_heartbeat,
                       extra_env={"GITNEXUS_LBUG_MAX_DB_SIZE": _LBUG_MAX_DB_SIZE, **embed_env})
    log.log("INFO", "analyze 完成")


def _phase_publish(cfg: m.KBRepoConfig, checkout: Path, head: str, mode: str,
                   log: _RunLog) -> tuple[str, str]:
    """打包槽位并推送 GitLab。未配置目标时 skipped（不算失败）。"""
    project_id = (cfg.gitlab_project_id or settings.kb_gitlab_project_id).strip()
    token = settings.kb_gitlab_token.strip()
    gitnexus_dir = checkout / ".gitnexus"
    if not gitnexus_dir.exists():
        raise PipelineError("publish", f"索引目录不存在: {gitnexus_dir}")
    if not (project_id and token) and not (cfg.artifact_repo_url or "").strip():
        log.log("WARN", "未配置 GitLab 产物目标（kb_gitlab_project_id/token 或 artifact_repo_url），跳过推送")
        return "skipped", ""

    meta = _read_meta(checkout)
    manifest = publisher.make_manifest(
        cfg.name, cfg.branch, str(meta.get("lastCommit") or head), head, mode, meta)
    out_dir = _kb_data_dir() / "artifacts" / cfg.name
    tar = publisher.build_artifact(gitnexus_dir, out_dir, cfg.name, manifest)
    size_mb = tar.stat().st_size / 1024 / 1024
    log.log("INFO", f"产物已打包 {tar.name}（{size_mb:.1f} MB）")

    url = ""
    try:
        if project_id and token:
            url = publisher.publish_package(tar, manifest, settings.kb_gitlab_url, project_id, token)
            deleted = publisher.prune_packages(settings.kb_gitlab_url, project_id, token, cfg.name)
            log.log("INFO", f"GitLab 包上传成功，清理旧包 {deleted} 个")
        else:
            raise publisher.PublishFailed("registry", "未配置 package registry，转 orphan 兜底")
    except publisher.PublishFailed as exc:
        if exc.error_kind == "registry" and cfg.artifact_repo_url.strip():
            log.log("WARN", f"Generic Packages 不可用，orphan 分支兜底推送: {exc}")
            url = publisher.publish_orphan(tar, manifest, cfg.artifact_repo_url.strip())
        else:
            kind = "network" if exc.error_kind in ("registry", "auth") else exc.error_kind
            raise PipelineError(kind, f"产物推送失败: {exc}") from exc

    # 本地 tar 只保留最近 3 份（GitLab 侧由 prune_packages 保留 5 份）
    tars = sorted(out_dir.glob(f"{cfg.name}--*.tar.gz"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in tars[3:]:
        old.unlink(missing_ok=True)
    log.log("INFO", f"产物推送完成: {url}")
    return "pushed", url


# ---------------------------------------------------------------- 记录与线程入口

def _update(db, record: m.KBRunRecord, **fields) -> None:
    for key, value in fields.items():
        setattr(record, key, value)
    db.commit()


def create_run(db, repo_id: int, trigger: str, mode: str) -> int:
    """登记一次待执行 run（同仓 running 互斥由 DB 层先行拒绝）。"""
    running = db.query(m.KBRunRecord).filter(
        m.KBRunRecord.repo_id == repo_id,
        m.KBRunRecord.status.in_(["pending", "running"]),
    ).first()
    if running:
        raise PipelineError("lock", f"仓库已有运行中的任务 (run #{running.id})")
    record = m.KBRunRecord(repo_id=repo_id, trigger=trigger, mode=mode,
                           status="pending", phase="queued", started_at=_now(), created_at=_now())
    db.add(record)
    db.commit()
    return int(record.id)


def cancel_run(run_id: int) -> None:
    with _cancel_lock:
        event = _cancel_events.get(run_id)
        if event:
            event.set()


def execute_run(run_id: int, retry_count: int = 0) -> str:
    """驱动一次完整流水线（同步执行；调用方负责线程）。返回终态。"""
    db = SessionLocal()
    log: _RunLog | None = None
    lock_path: Path | None = None
    record: m.KBRunRecord | None = None
    final = "failed"
    try:
        record = db.query(m.KBRunRecord).filter(m.KBRunRecord.id == run_id).first()
        cfg = db.get(m.KBRepoConfig, record.repo_id) if record else None
        if not record or not cfg:
            return final
        record.retry_count = retry_count
        data_dir = _kb_data_dir()
        log_path = data_dir / "logs" / f"run-{run_id}.jsonl"
        record.log_path = str(log_path)
        record.status = "running"
        db.commit()

        log = _RunLog(log_path)
        cancel = threading.Event()
        with _cancel_lock:
            _cancel_events[run_id] = cancel
        log.log("INFO", f"=== 知识库流水线启动 repo={cfg.name} trigger={record.trigger} mode={record.mode} ===")

        try:
            lock_path = kb_locks.acquire(data_dir / "locks", cfg.name, f"run-{run_id}")
        except kb_locks.LockBusy as exc:
            raise PipelineError("lock", str(exc)) from exc

        try:
            # 1. git_sync
            record.phase = "git_sync"
            db.commit()
            head, partial, checkout = _phase_git_sync(cfg, log)
            record.after_commit = head
            record.submodule_partial = 1 if partial else 0
            disk_free = shutil.disk_usage(checkout).free
            if disk_free < 2 * 1024 ** 3:
                raise PipelineError("disk", f"磁盘余量不足 2GB: {disk_free / 1024 ** 3:.1f}GB")

            # 2. staleness
            record.phase = "staleness"
            db.commit()
            meta_before = _read_meta(checkout)
            record.before_commit = str(meta_before.get("lastCommit") or "")
            mode, noop = _phase_staleness(cfg, checkout, head, record.mode, log)
            record.mode = mode

            if noop:
                record.status = "partial" if partial else "success"
                record.phase = "done"
                record.indexed_commit = head
                cfg.last_synced_commit = head
                cfg.last_indexed_commit = str(meta_before.get("lastCommit") or head)
            else:
                # analyze 重写 .gitnexus（LadybugDB）与常驻 MCP 网关争用同一 DB：
                # 若该仓网关在跑，先停、成功后按原常驻期望重新拉起（避免读写冲突）
                mcp_wanted = bool(cfg.mcp_enabled) and kb_mcp_manager.status_mcp(cfg) == "running"
                if mcp_wanted:
                    try:
                        kb_mcp_manager.stop_mcp(db, cfg)
                        log.log("INFO", "已暂停该仓 MCP 网关（analyze 独占重建索引）")
                    except Exception as exc:
                        log.log("WARN", f"暂停 MCP 网关失败：{exc}")

                # 3. analyze
                record.phase = "analyze"
                db.commit()
                _phase_analyze(cfg, checkout, mode, log, cancel,
                               lambda: kb_locks.heartbeat(lock_path))

                meta_after = _read_meta(checkout)
                indexed = str(meta_after.get("lastCommit") or "")
                record.indexed_commit = indexed
                if indexed != head:
                    raise PipelineError("analyzer",
                                        f"analyze 完成后 indexed={indexed[:9]} 仍不等于 HEAD={head[:9]}")

                # 4. publish
                record.phase = "publish"
                db.commit()
                publish_status, artifact_url = _phase_publish(cfg, checkout, head, mode, log)
                record.publish_status = publish_status
                record.artifact_url = artifact_url

                # 5. cleanup（GitLab 端裁剪已在 publish 内完成）
                record.phase = "cleanup"
                db.commit()
                _prune_local_logs(data_dir / "logs")

                cfg.last_synced_commit = head
                cfg.last_indexed_commit = indexed
                record.status = "partial" if partial else "success"
                record.phase = "done"

                # 索引重建完成 → 恢复先前暂停的 MCP 网关
                if mcp_wanted:
                    try:
                        kb_mcp_manager.start_mcp(db, cfg)
                        log.log("INFO", "已恢复该仓 MCP 网关")
                    except Exception as exc:
                        log.log("WARN", f"恢复 MCP 网关失败：{exc}")
        finally:
            if lock_path:
                kb_locks.release(lock_path)

        cfg.last_status = record.status
        cfg.last_run_time = _now()
        db.commit()
        final = record.status
        log.log(record.status.upper(), f"=== 流水线结束 status={record.status} "
                                       f"indexed={record.indexed_commit[:9] or '-'} "
                                       f"publish={record.publish_status or '-'} ===")
    except PipelineError as exc:
        final = "failed"
        if record is not None:
            record.status = "failed"
            record.error_kind = exc.error_kind
            record.error_message = str(exc)[:1000]
            cfg_row = db.get(m.KBRepoConfig, record.repo_id)
            if cfg_row:
                cfg_row.last_status = "failed"
                cfg_row.last_run_time = _now()
            db.commit()
        if log:
            log.log("ERROR", f"流水线失败 [{exc.error_kind}] {exc}")
    except Exception as exc:  # 未分类异常统一按 analyzer 留痕
        final = "failed"
        import traceback
        if record is not None:
            record.status = "failed"
            record.error_kind = "analyzer"
            record.error_message = f"{type(exc).__name__}: {exc}"[:1000]
            db.commit()
        if log:
            log.log("ERROR", f"未预期异常: {exc}\n{traceback.format_exc()[:2000]}")
        else:
            print(f"[kb_pipeline] run {run_id} 未预期异常: {exc}")
            traceback.print_exc()
    finally:
        with _cancel_lock:
            _cancel_events.pop(run_id, None)
        if log:
            if record is not None:
                record.duration_sec = _duration(record.started_at)
                db.commit()
            log.close()
        db.close()
    return final


def _duration(started_iso: str) -> int:
    try:
        return max(0, int((datetime.now() - datetime.fromisoformat(started_iso)).total_seconds()))
    except Exception:
        return 0


def _prune_local_logs(log_dir: Path, keep: int = 50) -> None:
    logs = sorted(log_dir.glob("run-*.jsonl"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in logs[keep:]:
        old.unlink(missing_ok=True)


def start_pipeline_thread(run_id: int, retry_count: int = 0) -> threading.Thread:
    """后台线程执行（run-now/重试入口）；cron 路径直接同步调用 execute_run。"""
    thread = threading.Thread(target=execute_run, args=(run_id, retry_count), daemon=True)
    thread.start()
    return thread


def create_and_start(repo_id: int, trigger: str, mode: str = "auto") -> int:
    """登记 + 起线程的一站式入口，返回 run_id。"""
    db = SessionLocal()
    try:
        run_id = create_run(db, repo_id, trigger, mode)
    finally:
        db.close()
    start_pipeline_thread(run_id)
    return run_id


def reconcile_interrupted_runs(db) -> int:
    """启动自愈：上次进程退出留下的 running/pending 记录标记为 interrupted 失败。"""
    stale = db.query(m.KBRunRecord).filter(m.KBRunRecord.status.in_(["pending", "running"])).all()
    for record in stale:
        record.status = "failed"
        record.error_kind = "interrupted"
        record.error_message = "服务重启导致的中断（启动自检标记）"
        record.finished_at = _now()
        cfg = db.get(m.KBRepoConfig, record.repo_id)
        if cfg:
            cfg.last_status = "failed"
    db.commit()
    return len(stale)
