"""LocalExecutor：subprocess 直连宿主机 docker / docker-compose / ss。

移植自 webtop-api 的 docker_backend.py（★战略抽象层★），差异：
- 二进制路径来自 provider 行 / settings 默认，不再读全局 config；
- compose 文件落盘（ensure_dir/write/remove）在本地就是 Path 读写；
- put_files 保留 stdin 直通 docker cp -a -。
"""
import subprocess
import threading
import time
from pathlib import Path
from typing import Optional

from ...config import settings
from ..errors import DockerError, ExecutorError
from .base import (FileEntry, FileSpec, ExecResult, ProviderExecutor,
                   build_tar, parse_listeners, parse_published_ports,
                   parse_ssh_dir_entries)
from . import session as sess_mod


class LocalExecutor(ProviderExecutor):
    def __init__(self, docker_bin: str = "", compose_bin: str = "",
                 data_dir: str = "", host_ip: str = "",
                 port_scan_start: Optional[int] = None,
                 port_scan_end: Optional[int] = None,
                 reserved_bases: str = "", ssh_keygen_bin: str = ""):
        self.docker_bin = docker_bin or settings.desktop_docker_bin
        self.compose_bin = compose_bin or settings.desktop_compose_bin
        self.data_dir = Path(data_dir or settings.desktop_compose_dir)
        self.host_ip = host_ip or settings.desktop_host_ip
        self.port_scan_start = port_scan_start or settings.desktop_port_scan_start
        self.port_scan_end = port_scan_end or settings.desktop_port_scan_end
        self.reserved_bases = tuple(
            int(x) for x in (reserved_bases or settings.desktop_reserved_bases).split(",")
            if x.strip()
        ) or settings.reserved_base_list
        self.ssh_keygen_bin = ssh_keygen_bin or settings.desktop_ssh_keygen_bin

    # ---------- 核心封装：所有 compose 命令的唯一通路 ----------

    def _run(self, cmd: list[str], timeout: int, input: Optional[bytes] = None,
             fail_msg: str = "") -> subprocess.CompletedProcess:
        """subprocess 统一封装：失败统一转 DockerError。"""
        try:
            proc = subprocess.run(cmd, capture_output=True, input=input, timeout=timeout)
        except FileNotFoundError:
            raise DockerError(500, "bin_missing",
                              f"找不到命令: {cmd[0]}")
        except subprocess.TimeoutExpired:
            raise DockerError(504, "cmd_timeout", f"命令超时 {timeout}s: {' '.join(cmd)}")
        if proc.returncode != 0:
            detail = (proc.stderr or proc.stdout or "").decode(errors="replace").strip()[-2000:]
            raise DockerError(502, "cmd_failed",
                              f"{fail_msg or '命令失败'}: {' '.join(cmd)}\n{detail}",
                              detail=detail)
        return proc

    def compose(self, project: str, yaml_path: str, *args: str,
                timeout: int = 120) -> ExecResult:
        """所有 compose 文件可能不同目录，必须显式 -p 项目名。"""
        p = Path(yaml_path)
        if not p.exists():
            raise DockerError(500, "yaml_missing", f"compose 文件不存在: {yaml_path}")
        proc = self._run([self.compose_bin, "-f", str(p), "-p", project, *args], timeout)
        stdout = proc.stdout if isinstance(proc.stdout, bytes) else proc.stdout.encode()
        stderr = proc.stderr if isinstance(proc.stderr, bytes) else proc.stderr.encode()
        return ExecResult(exit_code=0, stdout=stdout, stderr=stderr)

    def up(self, project: str, yaml_path: str) -> None:
        """up -d：创建/启动容器。幂等，start 接口也用它。"""
        self.compose(project, yaml_path, "up", "-d", timeout=180)

    def stop(self, project: str, yaml_path: str) -> None:
        self.compose(project, yaml_path, "stop", timeout=60)

    def restart(self, project: str, yaml_path: str) -> None:
        self.compose(project, yaml_path, "restart", timeout=60)

    def down(self, project: str, yaml_path: str, purge: bool = False) -> None:
        args = ["down", "-v"] if purge else ["down"]
        self.compose(project, yaml_path, *args, timeout=60)

    # ---------- 状态与端口探测 ----------

    def container_status(self, container_name: str) -> str:
        proc = subprocess.run(
            [self.docker_bin, "inspect", "--format", "{{.State.Status}}", container_name],
            capture_output=True, text=True, timeout=10,
        )
        if proc.returncode != 0:
            return "absent"
        return proc.stdout.strip() or "absent"

    def host_listeners(self) -> set[int]:
        try:
            out = subprocess.run(["ss", "-tln"], capture_output=True, text=True,
                                 timeout=10).stdout
        except (subprocess.TimeoutExpired, FileNotFoundError):
            return set()
        return parse_listeners(out)

    def docker_published_ports(self) -> set[int]:
        try:
            out = subprocess.run([self.docker_bin, "ps", "--format", "{{.Ports}}"],
                                 capture_output=True, text=True, timeout=10).stdout
        except (subprocess.TimeoutExpired, FileNotFoundError):
            return set()
        return parse_published_ports(out)

    # ---------- 执行 ----------

    def exec_run(self, container: str, cmd: list[str], user: str = "root",
                 timeout: int = 30) -> ExecResult:
        """docker exec -u <user> 执行命令；非零退出码是正常返回值。"""
        try:
            proc = subprocess.run(
                [self.docker_bin, "exec", "-u", user, container, *cmd],
                capture_output=True, timeout=timeout,
            )
        except FileNotFoundError:
            raise DockerError(500, "docker_bin_missing", f"找不到 docker: {self.docker_bin}")
        except subprocess.TimeoutExpired:
            raise DockerError(504, "docker_timeout", f"docker exec 超时 {timeout}s")
        return ExecResult(exit_code=proc.returncode, stdout=proc.stdout, stderr=proc.stderr)

    def exec_start(self, container: str, cmd: str, user: str = "abc",
                   timeout_sec: int = 300):
        """启动流式执行：docker exec -t pty；sh PID 写容器内 pidfile 供进程组清理。"""
        import uuid
        run_id = uuid.uuid4().hex[:12]
        wrapper = f"echo $$ > /tmp/.webtop-exec-{run_id}.pid; " + cmd
        proc = subprocess.Popen(
            [self.docker_bin, "exec", "-t", "-u", user, container, "sh", "-c", wrapper],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        )
        session = sess_mod.ExecSession(run_id, container, timeout_sec)
        session.proc = proc
        sess_mod.register(session, settings.desktop_exec_session_ttl)
        threading.Thread(target=self._pump_session, args=(session,), daemon=True).start()
        return session

    def get_session(self, run_id: str):
        return sess_mod.get_session(run_id)

    def exec_stop(self, run_id: str) -> bool:
        session = self.get_session(run_id)
        if session is None or session.done:
            return False
        session.stopped = True   # 优先于 pump 线程的自然结束结果
        session.append("\n[已中止]\n".encode())
        self._terminate_session_process(session)
        session.finish(-1)
        return True

    async def exec_stream_async(self, session):
        """异步消费会话输出（asyncio 轮询缓冲）；末帧 __EXIT__ JSON。"""
        import asyncio
        import json
        offset = 0
        while True:
            chunks = session.drain(offset)
            for c in chunks:
                offset += 1
                yield c
            if session.done and not session.drain(offset):
                break
            await asyncio.sleep(0.1)
        yield ("\n__EXIT__:" + json.dumps({
            "exit_code": session.exit_code if session.exit_code is not None else -1,
            "duration_ms": int((time.monotonic() - session.started_at) * 1000),
        }) + "\n").encode()

    # ---------- 内部 ----------

    def _pump_session(self, session) -> None:
        """后台线程：select 读输出 → 缓冲；超时/EOF 处理；finally 确保进程清理。"""
        import os
        import select
        try:
            while True:
                remaining = session.deadline - time.monotonic()
                if remaining <= 0:
                    session.timed_out = True
                    session.append(f"\n[已超时 {session.timeout_sec}s，进程已终止]\n".encode())
                    break
                ready, _, _ = select.select([session.proc.stdout], [], [], min(1.0, remaining))
                if ready:
                    chunk = os.read(session.proc.stdout.fileno(), 4096)
                    if chunk:
                        session.append(chunk)
                        continue
                    break   # pty 主端 EOF：子进程已退出
            if session.timed_out:
                session.finish(-1)
            else:
                session.finish(session.proc.wait())
        finally:
            self._terminate_session_process(session)

    def _terminate_session_process(self, session) -> None:
        """杀 docker CLI + 按 pidfile 杀容器内进程组（TERM 负 pid = 整个进程组）。"""
        try:
            if session.proc.poll() is None:
                session.proc.terminate()
                try:
                    session.proc.wait(timeout=3)
                except Exception:
                    session.proc.kill()
        except Exception:
            pass
        try:
            subprocess.run(
                [self.docker_bin, "exec", "-u", "root", session.container, "sh", "-c",
                 f"pid=$(cat /tmp/.webtop-exec-{session.run_id}.pid 2>/dev/null); "
                 f'[ -n "$pid" ] && kill -TERM -$pid 2>/dev/null; '
                 f"rm -f /tmp/.webtop-exec-{session.run_id}.pid"],
                capture_output=True, timeout=10,
            )
        except Exception:
            pass

    # ---------- compose 文件落盘（本地 = Path 读写） ----------

    def ensure_dir(self, remote_dir: str) -> None:
        Path(remote_dir).mkdir(parents=True, exist_ok=True)

    def write_compose_file(self, path: str, content: str) -> None:
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        try:
            p.write_text(content)
        except OSError as e:
            raise DockerError(502, "compose_write_failed", f"写 compose 文件失败: {path}: {e}")

    def remove_compose_file(self, path: str) -> None:
        try:
            Path(path).unlink(missing_ok=True)
        except OSError:
            pass

    # ---------- 文件注入 ----------

    def put_files(self, container: str, dest_dir: str, files: list[FileSpec],
                  timeout: int = 60) -> None:
        import shlex
        # 防御校验：rel_path 只允许单级文件名
        for f in files:
            if not f.rel_path or f.rel_path.startswith(".") or "/" in f.rel_path:
                raise ExecutorError(400, "invalid_filename", f"非法文件名: {f.rel_path!r}")
        # 预建目标目录（幂等；-u abc 保证新建目录归 abc）
        r = self.exec_run(container, ["sh", "-c", "mkdir -p " + shlex.quote(dest_dir)], user="abc")
        if r.exit_code != 0:
            raise DockerError(502, "docker_exec_failed",
                              f"创建目录失败: {dest_dir}\n"
                              f"{r.stderr.decode(errors='replace')[-2000:]}")
        # 内存构建 tar → docker cp -a -（stdin 直通，-a 让 daemon 按 tar 头 uid/gid/mode 落盘）
        tar_bytes = build_tar(files)
        try:
            proc = subprocess.run(
                [self.docker_bin, "cp", "-a", "-", f"{container}:{dest_dir}"],
                input=tar_bytes, capture_output=True, timeout=timeout,
            )
        except subprocess.TimeoutExpired:
            raise DockerError(504, "docker_timeout", f"docker cp 超时 {timeout}s")
        if proc.returncode != 0:
            detail = proc.stderr.decode(errors="replace").strip()[-2000:]
            raise DockerError(502, "docker_cp_failed",
                              f"docker cp 失败: {container}:{dest_dir}\n{detail}")

    def read_dir(self, container: str, path: str, timeout: int = 30) -> list[FileEntry]:
        try:
            proc = subprocess.run(
                [self.docker_bin, "cp", "-a", f"{container}:{path}", "-"],
                capture_output=True, timeout=timeout,
            )
        except subprocess.TimeoutExpired:
            raise DockerError(504, "docker_timeout", f"docker cp 超时 {timeout}s")
        if proc.returncode != 0 or not proc.stdout:
            return []
        return parse_ssh_dir_entries(proc.stdout, path)

    def read_file(self, container: str, path: str, user: str = "abc",
                  timeout: int = 30) -> Optional[bytes]:
        r = self.exec_run(container, ["cat", path], user=user, timeout=timeout)
        return r.stdout if r.exit_code == 0 else None

    # ---------- 连通性 ----------

    def ping(self) -> None:
        try:
            proc = subprocess.run([self.docker_bin, "version"],
                                  capture_output=True, text=True, timeout=10)
        except (subprocess.TimeoutExpired, FileNotFoundError):
            raise DockerError(502, "docker_unavailable",
                              f"无法执行 docker: {self.docker_bin} 不可用或未安装")
        if proc.returncode != 0:
            raise DockerError(502, "docker_permission",
                              f"docker 不可用：{proc.stderr.strip()[-200:] or '权限不足或 daemon 未运行'}")
