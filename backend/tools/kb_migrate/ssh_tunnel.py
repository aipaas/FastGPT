from __future__ import annotations

"""paramiko SSH 隧道：把目标集群的 ClusterIP 端口映射到平台本地端口。

为什么用「本地监听 + direct-tcpip」而不是让 pymongo/boto3 直连：
paramiko 的 channel 不是标准 socket，pymongo/boto3 都不接受自定义
socket 注入；起一个本地 TCP 转发器后，三家驱动都把 127.0.0.1:<port>
当普通端点用，零侵入。一条 SSH 连接上可以挂多个转发器（复用认证）。

实测踩坑：node 上解析不了 `milvus.default` 这类集群 DNS（HTTP 000），
所以远端目标一律用 ClusterIP（由 endpoints.py 解析后传入）。
"""

import socket
import threading

import paramiko

_CHUNK = 65536


class TcpForwarder(threading.Thread):
    """把本地 127.0.0.1:<local_port> 的每个连接经 SSH 转到 (remote_ip, remote_port)。"""

    def __init__(self, transport: paramiko.Transport, remote_ip: str, remote_port: int):
        super().__init__(daemon=True)
        self._transport = transport
        self._remote = (remote_ip, remote_port)
        self._server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self._server.bind(("127.0.0.1", 0))  # 0 = 系统分配空闲端口，避免并发任务撞端口
        self._server.listen(64)
        self.local_port = self._server.getsockname()[1]
        self._stopped = False

    def run(self) -> None:
        while not self._stopped:
            try:
                conn, _ = self._server.accept()
            except OSError:
                break  # stop() 关闭了监听 socket
            threading.Thread(target=self._pipe, args=(conn,), daemon=True).start()

    def _pipe(self, conn: socket.socket) -> None:
        try:
            chan = self._transport.open_channel("direct-tcpip", self._remote, conn.getpeername())
        except Exception:
            conn.close()
            return

        # 双线程阻塞互泵。不要用 select 轮询 chan.recv_ready()——响应要等
        # 本地 socket 下一次可读/超时才被泵走，Mongo hello 会被拖 30 秒，
        # 连 serverSelectionTimeout(8s) 都撑不过（实测踩坑）。
        def _pump(src_recv, dst_send, close_dst) -> None:
            try:
                while True:
                    data = src_recv(_CHUNK)
                    if not data:
                        break
                    dst_send(data)
            except Exception:
                pass
            finally:
                try:
                    close_dst()
                except Exception:
                    pass

        t1 = threading.Thread(target=_pump, args=(conn.recv, chan.sendall, chan.close), daemon=True)
        t2 = threading.Thread(target=_pump, args=(chan.recv, conn.sendall, conn.close), daemon=True)
        t1.start()
        t2.start()
        t1.join()
        t2.join()

    def stop(self) -> None:
        self._stopped = True
        try:
            self._server.close()
        except OSError:
            pass


class SshGateway:
    """一台目标机的 SSH 连接 + 其上的若干端口转发器。"""

    def __init__(self, host: str, port: int, user: str, password: str):
        self._client = paramiko.SSHClient()
        self._client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        self._client.connect(host, port=port, username=user, password=password, timeout=20)
        self._transport = self._client.get_transport()
        self._forwarders: list[TcpForwarder] = []

    def run(self, command: str, timeout: int = 300) -> tuple[int, str, str]:
        """远程执行命令（kubectl / env 读取用）。"""
        _, out, err = self._client.exec_command(command, timeout=timeout)
        code = out.channel.recv_exit_status()
        return code, out.read().decode("utf-8", "replace"), err.read().decode("utf-8", "replace")

    def forward(self, remote_ip: str, remote_port: int) -> int:
        """开一个转发器，返回本地端口。"""
        fwd = TcpForwarder(self._transport, remote_ip, remote_port)
        fwd.start()
        self._forwarders.append(fwd)
        return fwd.local_port

    def close(self) -> None:
        for fwd in self._forwarders:
            fwd.stop()
        self._client.close()
