"""SshExecutor：paramiko 远程执行 docker / docker-compose / ss。

设计要点：
- 连接：每实例一个 SSHClient，懒连接 + Lock 只保护建连/重连；每次操作独立
  channel（transport 多路复用，并发安全）；keepalive 30s；断开 → 重连一次 → 重试。
- 单发命令：exec_command，所有参数 shlex.quote 后 join（远程 shell 词切分）。
- 流式 exec：open_session → pty → 远程 sh 包一层（$$ 写远程 pidfile）→ pump 线程
  chan.recv（1s 超时复用为 select 超时）；stop/超时 = 远程 kill 进程组 + chan.close。
- put_files：内存 GNU tar → SFTP 落临时文件 → docker cp -a <tmp> <ctr>:<dest> →
  finally rm。规避 paramiko exec_command 写 stdin 超 32KB 窗口的死锁风险。
"""
import shlex
import socket
import threading
import time
import uuid
from typing import Optional

import paramiko

from ...config import settings
from ..errors import DockerError, ExecutorError
from . import session as sess_mod
from .base import (FileEntry, FileSpec, ExecResult, ProviderExecutor,
                   build_tar, parse_listeners, parse_published_ports,
                   parse_ssh_dir_entries)

_SSH_CONNECT_TIMEOUT = 10
_SSH_BANNER_TIMEOUT = 10


def _remote_line(parts: list[str]) -> str:
    """远程命令组装：逐参数 shlex.quote，避免 shell 词切分注入。"""
    return shlex.join(str(p) for p in parts)


class SshExecutor(ProviderExecutor):
    def __init__(self, host: str, ssh_port: int = 22, ssh_user: str = "root",
                 ssh_password: str = "", ssh_key_path: str = "",
                 docker_bin: str = "", compose_bin: str = "", data_dir: str = "",
                 host_ip: str = "", port_scan_start: Optional[int] = None,
                 port_scan_end: Optional[int] = None, reserved_bases: str = "",
                 ssh_keygen_bin: str = ""):
        self.host = host
        self.ssh_port = ssh_port or 22
        self.ssh_user = ssh_user or "root"
        self.ssh_password = ssh_password or ""
        self.ssh_key_path = ssh_key_path or ""
        self.docker_bin = docker_bin or settings.desktop_docker_bin
        self.compose_bin = compose_bin or settings.desktop_compose_bin
        self.data_dir = data_dir or "~/webtop-compose"   # ssh 用户主目录（可写；`~` 由远程 shell 展开）
        self.host_ip = host_ip or ""
        self.port_scan_start = port_scan_start or settings.desktop_port_scan_start
        self.port_scan_end = port_scan_end or settings.desktop_port_scan_end
        self.reserved_bases = tuple(
            int(x) for x in (reserved_bases or settings.desktop_reserved_bases).split(",")
            if x.strip()
        ) or settings.reserved_base_list
        self.ssh_keygen_bin = ssh_keygen_bin or settings.desktop_ssh_keygen_bin

        self._client: Optional[paramiko.SSHClient] = None
        self._conn_lock = threading.Lock()

    # ---------- 连接管理 ----------

    def _connect(self) -> None:
        """建连（锁内）：失败转 DockerError 中文提示。"""
        client = paramiko.SSHClient()
        client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        try:
            client.connect(
                hostname=self.host,
                port=self.ssh_port,
                username=self.ssh_user,
                password=self.ssh_password or None,
                key_filename=self.ssh_key_path or None,
                timeout=_SSH_CONNECT_TIMEOUT,
                banner_timeout=_SSH_BANNER_TIMEOUT,
                allow_agent=False,
                look_for_keys=False,
            )
        except paramiko.AuthenticationException:
            raise DockerError(502, "ssh_auth_failed",
                              f"SSH 认证失败: {self.ssh_user}@{self.host}:{self.ssh_port}")
        except (paramiko.SSHException, OSError) as e:
            raise DockerError(502, "ssh_connect_failed",
                              f"SSH 连接失败: {self.ssh_user}@{self.host}:{self.ssh_port}: {e}")
        try:
            client.get_transport().set_keepalive(30)
        except Exception:
            pass
        self._client = client

    def _get_client(self) -> paramiko.SSHClient:
        """取可用连接；无连接或断线 → 锁内重连。通道操作不加锁（多路复用安全）。"""
        client = self._client
        if client is not None:
            try:
                if client.get_transport() is not None and client.get_transport().is_active():
                    return client
            except Exception:
                pass
        with self._conn_lock:
            client = self._client
            if client is not None:
                try:
                    if client.get_transport() is not None and client.get_transport().is_active():
                        return client
                except Exception:
                    pass
            self._connect()
            return self._client

    # ---------- 单发命令 ----------

    def _exec(self, parts: list[str], timeout: int = 60, user: str = "root") -> ExecResult:
        """远程执行单发命令：失败（连接/超时/非零）统一语义。"""
        line = _remote_line(parts)
        try:
            client = self._get_client()
        except DockerError:
            raise
        try:
            _, stdout, stderr = client.exec_command(line, timeout=timeout, get_pty=False)
            out = stdout.read()
            err = stderr.read()
            code = stdout.channel.recv_exit_status()
        except paramiko.SSHException as e:
            raise DockerError(502, "ssh_exec_failed", f"远程执行失败: {e}")
        return ExecResult(exit_code=code, stdout=out, stderr=err)

    def _exec_str(self, parts: list[str], timeout: int = 60, user: str = "root") -> str:
        r = self._exec(parts, timeout=timeout, user=user)
        return r.stdout.decode(errors="replace")

    def compose(self, project: str, yaml_path: str, *args: str,
                timeout: int = 120) -> ExecResult:
        r = self._exec(
            [self.compose_bin, "-f", yaml_path, "-p", project, *args],
            timeout=timeout,
        )
        if r.exit_code != 0:
            detail = (r.stderr or r.stdout or b"").decode(errors="replace").strip()[-2000:]
            raise DockerError(502, "docker_compose_failed",
                              f"远程 compose 失败: {self.compose_bin} -f {yaml_path} -p {project} {args}\n{detail}",
                              detail=detail)
        return r

    def up(self, project: str, yaml_path: str) -> None:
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
        try:
            out = self._exec_str([self.docker_bin, "inspect", "--format",
                                  "{{.State.Status}}", container_name], timeout=10)
        except DockerError:
            return "absent"
        return out.strip() or "absent"

    def host_listeners(self) -> set[int]:
        try:
            out = self._exec_str(["ss", "-tln"], timeout=10)
        except DockerError:
            return set()
        return parse_listeners(out)

    def docker_published_ports(self) -> set[int]:
        try:
            out = self._exec_str([self.docker_bin, "ps", "--format", "{{.Ports}}"], timeout=10)
        except DockerError:
            return set()
        return parse_published_ports(out)

    # ---------- 执行 ----------

    def exec_run(self, container: str, cmd: list[str], user: str = "root",
                 timeout: int = 30) -> ExecResult:
        return self._exec([self.docker_bin, "exec", "-u", user, container, *cmd], timeout=timeout)

    def exec_start(self, container: str, cmd: str, user: str = "abc",
                   timeout_sec: int = 300):
        """流式执行：远程 sh 包一层（$$ 写 pidfile）+ docker exec -t -u <user> sh -c <cmd>。"""
        run_id = uuid.uuid4().hex[:12]
        remote_cmd = _remote_line([
            "sh", "-c",
            f"echo $$ > /tmp/.webtop-exec-{run_id}.pid; "
            f"{self.docker_bin} exec -t -u {user} {container} sh -c {shlex.quote(cmd)}",
        ])
        try:
            client = self._get_client()
            chan = client.get_transport().open_session()
            chan.get_pty()
            chan.exec_command(remote_cmd)
            chan.settimeout(1.0)
        except (paramiko.SSHException, OSError) as e:
            raise DockerError(502, "ssh_exec_failed", f"启动远程执行失败: {e}")
        session = sess_mod.ExecSession(run_id, container, timeout_sec)
        session.chan = chan
        session.client = client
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
        self._terminate_session(session)
        session.finish(-1)
        return True

    async def exec_stream_async(self, session):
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
        """后台线程：chan.recv 轮询（1s 超时复用为 select）；EOF 取退出码。"""
        try:
            while True:
                remaining = session.deadline - time.monotonic()
                if remaining <= 0:
                    session.timed_out = True
                    session.append(f"\n[已超时 {session.timeout_sec}s，进程已终止]\n".encode())
                    break
                try:
                    chunk = session.chan.recv(4096)
                except socket.timeout:
                    continue   # 1s 轮询超时：继续循环查 TTL/stop
                except paramiko.SSHException as e:
                    session.disconnected = True
                    session.append(f"\n[连接中断: {e}]\n".encode())
                    break
                except OSError:
                    session.disconnected = True
                    session.append("\n[连接中断]\n".encode())
                    break
                if chunk:
                    session.append(chunk)
                    continue
                # EOF：进程已退出，取真实退出码
                try:
                    code = session.chan.recv_exit_status()
                except Exception:
                    code = -1
                session.finish(code)
                return
            if session.timed_out:
                session.finish(-1)
        finally:
            self._terminate_session(session)

    def _terminate_session(self, session) -> None:
        """杀远程进程组（pidfile）+ 关 channel。"""
        try:
            self._exec([self.docker_bin, "exec", "-u", "root", session.container, "sh", "-c",
                        f"pid=$(cat /tmp/.webtop-exec-{session.run_id}.pid 2>/dev/null); "
                        f'[ -n "$pid" ] && kill -TERM -$pid 2>/dev/null; '
                        f"rm -f /tmp/.webtop-exec-{session.run_id}.pid"], timeout=10)
        except Exception:
            pass
        try:
            session.chan.close()
        except Exception:
            pass

    # ---------- compose 文件落盘（远程：sftp + 执行） ----------

    def ensure_dir(self, remote_dir: str) -> None:
        try:
            r = self._exec(["/bin/mkdir", "-p", remote_dir], timeout=10)
            if r.exit_code != 0:
                raise DockerError(502, "ssh_mkdir_failed",
                                  f"创建远程目录失败: {remote_dir}\n"
                                  f"{r.stderr.decode(errors='replace')[-200:]}")
        except DockerError:
            raise
        except (paramiko.SSHException, OSError) as e:
            raise DockerError(502, "ssh_mkdir_failed", f"创建远程目录失败: {remote_dir}: {e}")

    def write_compose_file(self, path: str, content: str) -> None:
        try:
            client = self._get_client()
            # 用 exec mkdir -p 建目录（sftp.mkdir 在目录已存在时抛错）
            dir_path = path.rsplit("/", 1)[0]
            try:
                r = self._exec(["/bin/mkdir", "-p", dir_path], timeout=10)
                if r.exit_code != 0:
                    raise DockerError(502, "compose_write_failed",
                                      f"创建远程目录失败: {dir_path}\n"
                                      f"{r.stderr.decode(errors='replace')[-200:]}")
            except DockerError:
                raise
            sftp = client.open_sftp()
            try:
                with sftp.open(path, "w") as f:
                    f.write(content.encode())
            finally:
                sftp.close()
        except (paramiko.SSHException, OSError) as e:
            raise DockerError(502, "compose_write_failed", f"写远程 compose 文件失败: {path}: {e}")

    def remove_compose_file(self, path: str) -> None:
        try:
            client = self._get_client()
            sftp = client.open_sftp()
            try:
                try:
                    sftp.remove(path)
                except OSError:
                    pass   # 不存在 → 容错
            finally:
                sftp.close()
        except Exception:
            pass

    # ---------- 文件注入（SFTP 临时 tar） ----------

    def put_files(self, container: str, dest_dir: str, files: list[FileSpec],
                  timeout: int = 60) -> None:
        """远程注入：内存 tar → sftp 落远程临时文件 → 容器内 tar 解包 → 清理。

        不用 `docker cp -a <tar> <ctr>:<dest>`：对已存在目录 docker 只复制文件
        不自动解包 tar（本地 stdin 直通才触发解包；paramiko exec_command 写 stdin
        有 32KB 窗口死锁风险）。改为在容器内用 tar 解包，效果等同且无死锁。
        """
        for f in files:
            if not f.rel_path or f.rel_path.startswith(".") or "/" in f.rel_path:
                raise ExecutorError(400, "invalid_filename", f"非法文件名: {f.rel_path!r}")
        # 预建目标目录（幂等；-u abc 保证新建目录归 abc）
        r = self.exec_run(container, ["sh", "-c", "mkdir -p " + shlex.quote(dest_dir)], user="abc")
        if r.exit_code != 0:
            raise DockerError(502, "docker_exec_failed",
                              f"创建目录失败: {dest_dir}\n"
                              f"{r.stderr.decode(errors='replace')[-2000:]}")
        tar_bytes = build_tar(files)
        tmp = f"/tmp/.webtop-upload-{uuid.uuid4().hex[:12]}.tar"
        # 容器 overlay 根文件系统的 docker cp 在本宿主不可靠（exit 0 但文件不落盘），
        # 而命名卷 /config 可正常落盘 → tar 先传进 /config，再容器内解包到目标。
        tmp_ctr = f"/config/.webtop-upload-{uuid.uuid4().hex[:12]}.tar"
        try:
            try:
                client = self._get_client()
                sftp = client.open_sftp()
                try:
                    with sftp.open(tmp, "wb") as f:
                        f.write(tar_bytes)
                finally:
                    sftp.close()
            except (paramiko.SSHException, OSError) as e:
                raise DockerError(502, "ssh_sftp_failed", f"上传临时文件失败: {e}")
            # 先 docker cp 进容器 /config（命名卷，可靠），再容器内解包 + 清理
            r = self._exec([self.docker_bin, "cp", tmp, f"{container}:{tmp_ctr}"],
                           timeout=timeout)
            if r.exit_code != 0:
                detail = (r.stderr or r.stdout or b"").decode(errors="replace").strip()[-2000:]
                raise DockerError(502, "docker_cp_failed",
                                  f"docker cp 失败: {container}:{tmp_ctr}\n{detail}")
            r = self._exec([self.docker_bin, "exec", "-u", "root", container,
                            "sh", "-c", f"tar -xpf {tmp_ctr} -C {shlex.quote(dest_dir)} && rm -f {tmp_ctr}"],
                           timeout=timeout)
            if r.exit_code != 0:
                detail = (r.stderr or r.stdout or b"").decode(errors="replace").strip()[-2000:]
                raise DockerError(502, "docker_tar_failed",
                                  f"容器内解包失败: {container}:{dest_dir}\n{detail}")
        finally:
            try:
                self._exec(["/bin/rm", "-f", tmp], timeout=10)
            except Exception:
                pass

    def read_dir(self, container: str, path: str, timeout: int = 30) -> list[FileEntry]:
        """远程列目录：docker cp 到 stdout 重定向为远程临时 tar → sftp 取回 → 清理。

        不能直接 `docker cp <path> <remote_tmp>`——对不存在的目标路径 docker 会
        自动建目录而非写文件；须用 shell 重定向把 stdout 归档落盘。
        """
        tmp = f"/tmp/.webtop-read-{uuid.uuid4().hex[:12]}.tar"
        redirect = _remote_line([
            "sh", "-c",
            f"{self.docker_bin} cp -a {shlex.quote(f'{container}:{path}')} - > {tmp}",
        ])
        try:
            try:
                client = self._get_client()
                _, stdout, stderr = client.exec_command(redirect, timeout=timeout)
                code = stdout.channel.recv_exit_status()
                err = stderr.read().decode(errors="replace")
                if code != 0:
                    return []   # 路径不存在/容器不可用 → 调用层无需区分
            except (paramiko.SSHException, OSError):
                return []
            try:
                sftp = client.open_sftp()
                try:
                    with sftp.open(tmp, "rb") as f:
                        raw = f.read()
                finally:
                    sftp.close()
            except (paramiko.SSHException, OSError):
                return []
        finally:
            try:
                self._exec(["/bin/rm", "-f", tmp], timeout=10)
            except Exception:
                pass
        return parse_ssh_dir_entries(raw, path)

    def read_file(self, container: str, path: str, user: str = "abc",
                  timeout: int = 30) -> Optional[bytes]:
        r = self.exec_run(container, ["cat", path], user=user, timeout=timeout)
        return r.stdout if r.exit_code == 0 else None

    # ---------- 连通性 ----------

    def ping(self) -> None:
        r = self._exec([self.docker_bin, "version"], timeout=10)
        if r.exit_code != 0:
            detail = (r.stderr or r.stdout or b"").decode(errors="replace").strip()[-200:]
            raise DockerError(502, "docker_permission",
                              f"远程 docker 不可用：{detail or '权限不足或 daemon 未运行'}")
