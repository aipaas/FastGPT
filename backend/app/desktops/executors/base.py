"""★战略抽象层★：桌面执行器接口 + 共享纯函数。

全系统唯一允许触碰 docker / docker-compose / ss / ssh 的模块族。
两个实现：LocalExecutor（subprocess 直连宿主）、SshExecutor（paramiko 远程执行）。
service/router 层绝不直接调用子进程或 SSH，一律经 ProviderExecutor 多态分派。
"""
import io
import re
import tarfile
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import AsyncIterator, Optional

from ..errors import DockerError

# 匹配宿主机已发布端口，如 "0.0.0.0:43000-43020->43000-43020/tcp" 中的 "43000-43020->"
_PUBLISHED_RE = re.compile(r"(\d+)(?:-(\d+))?->")


@dataclass
class FileSpec:
    """待注入容器的单文件描述：tar 头直接携带 uid/gid/mode。"""
    rel_path: str   # 单级文件名（禁 "/"、空、"." 开头）
    content: bytes
    mode: int       # 权限位，如 0o600
    uid: int
    gid: int


@dataclass
class FileEntry:
    """容器内目录条目（read_dir 返回）。"""
    name: str
    mode: int
    size: int
    uid: int
    gid: int
    is_dir: bool


@dataclass
class ExecResult:
    """执行结果：退出码是正常数据，非零不抛错。"""
    exit_code: int
    stdout: bytes
    stderr: bytes


def build_tar(files: list[FileSpec]) -> bytes:
    """内存构建 GNU tar（uid/gid/mode 随头走）——本地/远程共用同一产物。

    校验与 tar 构建分离，便于两种执行器复用：本地直接 stdin 直通
    docker cp -a -；远程经 SFTP 落临时文件再 docker cp。
    """
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.GNU_FORMAT) as tf:
        for f in files:
            ti = tarfile.TarInfo(f.rel_path)
            ti.size = len(f.content)
            ti.mode = f.mode
            ti.uid, ti.gid = f.uid, f.gid
            ti.uname = ti.gname = "abc"
            ti.mtime = int(time.time())   # 避免 mtime=0 显示成 1970
            tf.addfile(ti, io.BytesIO(f.content))
    return buf.getvalue()


def parse_listeners(text: str) -> set[int]:
    """解析 `ss -tln` 输出：全部本地监听端口（0.0.0.0/*/具体 IP 均视为占用）。"""
    ports = set()
    for line in text.splitlines()[1:]:
        parts = line.split()
        if len(parts) < 4:
            continue
        addr = parts[3].rsplit(":", 1)[-1]  # Local Address:Port 列，如 0.0.0.0:45000
        if addr.isdigit():
            ports.add(int(addr))
    return ports


def parse_published_ports(text: str) -> set[int]:
    """解析 `docker ps --format {{.Ports}}` 输出：宿主已发布端口（含区间展开）。"""
    ports = set()
    for line in text.splitlines():
        for m in _PUBLISHED_RE.finditer(line):
            start = int(m.group(1))
            end = int(m.group(2)) if m.group(2) else start
            ports.update(range(start, end + 1))
    return ports


def parse_ssh_dir_entries(tar_bytes: bytes, root_path: str) -> list[FileEntry]:
    """解析 `docker cp` tar 输出：容器内目录的直接子项（读远端目录用）。

    docker cp 目录到 stdout 时，tar 成员名是「相对父目录的 basename + 子路径」
    （如 /config/.ssh → .ssh/authorized_keys），因此前缀取 basename 而非全路径。
    """
    base = root_path.rstrip("/").rsplit("/", 1)[-1]
    prefix = base + "/"
    root_name = prefix.rstrip("/")
    entries = []
    try:
        with tarfile.open(fileobj=io.BytesIO(tar_bytes), mode="r:*") as tf:
            for m in tf.getmembers():
                name = m.name
                if name.startswith("./"):          # 防御性剥掉 ./
                    name = name[2:]
                name = name.rstrip("/")
                if not name or name == root_name:
                    continue                        # 跳过根目录成员与空名
                if not name.startswith(prefix):
                    continue
                rel = name[len(prefix):]
                if not rel or "/" in rel:
                    continue                        # 只取直接子项
                entries.append(FileEntry(
                    name=rel, mode=m.mode, size=0 if m.isdir() else m.size,
                    uid=m.uid, gid=m.gid, is_dir=m.isdir(),
                ))
    except tarfile.TarError:
        return []
    entries.sort(key=lambda e: e.name)
    return entries


class ProviderExecutor(ABC):
    """桌面提供方执行器接口。两个实现必须满足同样的契约。"""

    # ---------- 生命周期 ----------

    @abstractmethod
    def compose(self, project: str, yaml_path: str, *args: str,
                timeout: int = 120) -> ExecResult:
        """执行 <compose_bin> -f <yaml> -p <project> <args>；非零退出码 → DockerError。"""

    @abstractmethod
    def up(self, project: str, yaml_path: str) -> None:
        """up -d：幂等创建/启动容器。"""

    @abstractmethod
    def stop(self, project: str, yaml_path: str) -> None:
        ...

    @abstractmethod
    def restart(self, project: str, yaml_path: str) -> None:
        ...

    @abstractmethod
    def down(self, project: str, yaml_path: str, purge: bool = False) -> None:
        """down；purge=True 时 -v 连命名卷一起删。"""

    # ---------- 状态与端口探测 ----------

    @abstractmethod
    def container_status(self, container_name: str) -> str:
        """running/exited/created/restarting/paused/dead/absent。"""

    @abstractmethod
    def host_listeners(self) -> set[int]:
        """宿主机全部监听端口（ss -tln）。"""

    @abstractmethod
    def docker_published_ports(self) -> set[int]:
        """宿主机 docker 已发布端口（docker ps 展开区间）。"""

    # ---------- 执行 ----------

    @abstractmethod
    def exec_run(self, container: str, cmd: list[str], user: str = "root",
                 timeout: int = 30) -> ExecResult:
        """一次性执行；非零退出码是正常返回值（调用层自行判断）。"""

    @abstractmethod
    def exec_start(self, container: str, cmd: str, user: str = "abc",
                   timeout_sec: int = 300) -> "ExecSession":
        """启动一次流式执行会话（pty 实时输出，会话注册表管理生命周期）。"""

    @abstractmethod
    def get_session(self, run_id: str) -> Optional["ExecSession"]:
        ...

    @abstractmethod
    def exec_stop(self, run_id: str) -> bool:
        """中止会话：杀进程组；已结束返回 False。"""

    @abstractmethod
    async def exec_stream_async(self, session: "ExecSession") -> AsyncIterator[bytes]:
        """消费会话输出；末帧为 `__EXIT__:{"exit_code":N,"duration_ms":M}`。"""

    # ---------- 文件 ----------

    @abstractmethod
    def ensure_dir(self, remote_dir: str) -> None:
        """mkdir -p（compose 目录）。"""

    @abstractmethod
    def write_compose_file(self, path: str, content: str) -> None:
        """写 compose 文件（远程经 sftp）；失败 → DockerError。"""

    @abstractmethod
    def remove_compose_file(self, path: str) -> None:
        """删 compose 文件（容错：不存在不报错）。"""

    @abstractmethod
    def put_files(self, container: str, dest_dir: str, files: list[FileSpec],
                  timeout: int = 60) -> None:
        """向容器 dest_dir 注入文件（tar 头 uid/gid/mode 落盘）。"""

    @abstractmethod
    def read_dir(self, container: str, path: str, timeout: int = 30) -> list[FileEntry]:
        """列容器内目录；路径不存在/容器不可用 → []。"""

    @abstractmethod
    def read_file(self, container: str, path: str, user: str = "abc",
                  timeout: int = 30) -> Optional[bytes]:
        """读容器内单文件；不存在 → None。"""

    # ---------- 连通性 ----------

    @abstractmethod
    def ping(self) -> None:
        """连通性自检：docker 可用性单发检查；失败抛 ExecutorError（中文提示）。"""
