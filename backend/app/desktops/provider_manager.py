"""provider 行 ↔ 执行器缓存：取用前比对行快照，凭据/路径变更则重建。

service 层取执行器的唯一入口：get_executor(provider_row)。
LocalExecutor 为单例（二进制路径相同）；SshExecutor 每 provider 一实例（内部持 SSHClient）。
"""
import threading
from typing import Optional

from .executors.base import ProviderExecutor
from .executors.local import LocalExecutor
from .executors.ssh import SshExecutor
from ..models import DesktopProvider


def _snapshot(p: DesktopProvider) -> tuple:
    """行快照：任何影响执行器的字段变更 → 快照不同 → 重建。"""
    return (p.kind, p.host, p.ssh_port, p.ssh_user, p.ssh_password, p.ssh_key_path,
            p.docker_bin, p.compose_bin, p.data_dir, p.host_ip,
            p.port_scan_start, p.port_scan_end, p.reserved_bases)


class ProviderManager:
    def __init__(self):
        self._cache: dict[int, tuple[ProviderExecutor, tuple]] = {}
        self._lock = threading.Lock()

    def invalidate(self, provider_id: int) -> None:
        with self._lock:
            self._cache.pop(provider_id, None)

    def get_executor(self, p: DesktopProvider) -> ProviderExecutor:
        snap = _snapshot(p)
        with self._lock:
            cached = self._cache.get(p.id)
            if cached is not None and cached[1] == snap:
                return cached[0]
            if p.kind == "local":
                ex = LocalExecutor(
                    docker_bin=p.docker_bin, compose_bin=p.compose_bin,
                    data_dir=p.data_dir, host_ip=p.host_ip,
                    port_scan_start=p.port_scan_start, port_scan_end=p.port_scan_end,
                    reserved_bases=p.reserved_bases,
                )
            elif p.kind == "ssh":
                ex = SshExecutor(
                    host=p.host, ssh_port=p.ssh_port, ssh_user=p.ssh_user,
                    ssh_password=p.ssh_password, ssh_key_path=p.ssh_key_path,
                    docker_bin=p.docker_bin, compose_bin=p.compose_bin,
                    data_dir=p.data_dir, host_ip=p.host_ip,
                    port_scan_start=p.port_scan_start, port_scan_end=p.port_scan_end,
                    reserved_bases=p.reserved_bases,
                )
            else:
                raise ValueError(f"未知 provider kind: {p.kind!r}")
            self._cache[p.id] = (ex, snap)
            return ex


provider_manager = ProviderManager()
