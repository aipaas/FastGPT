"""桌面业务编排：provider 管理、端口分配（按 provider 隔离）、compose 生成/落盘、
生命周期、exec、ssh-keys 导入。

移植自 webtop-api 的 desktop_service / exec_service / ssh_service，差异：
- 存储用 SQLAlchemy（Session 注入），归属用 name 字符串（root/admin 全权）；
- 所有 docker/ssh 调用经 provider_manager 分派执行器（唯一入口）；
- compose 文件不落库：render() 为纯函数，每次 compose 前无条件重写，down 也拿得到 yaml。
"""
import re
import shlex
import subprocess
import threading
from datetime import datetime
from typing import Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..config import settings
from ..models import Desktop, DesktopProvider, ExecTemplate
from . import compose_gen
from .errors import DockerError, ExecutorError
from .executors.base import FileSpec, ProviderExecutor
from .provider_manager import provider_manager
from .seed_templates import SEED_TEMPLATES

NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,31}$")

# 流式执行会话 → 创建它的执行器（拉流/中止时按 run_id 找到对应实现）
_session_executors: dict[str, "ProviderExecutor"] = {}

# 每 provider 一把进程内端口分配锁；跨进程兜底 = (provider_id, base_port) UNIQUE
_alloc_locks: dict[int, threading.Lock] = {}
_alloc_locks_guard = threading.Lock()


def _alloc_lock(provider_id: int) -> threading.Lock:
    with _alloc_locks_guard:
        return _alloc_locks.setdefault(provider_id, threading.Lock())


def project_name(name: str) -> str:
    return f"webtop-{name}"


def container_name(name: str) -> str:
    return f"webtop-{name}"


def _now() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


# ---------- 权限 ----------

def _can_manage(user: dict, desktop: Desktop) -> bool:
    """root/admin 全权；user 仅 owner == user['name']。"""
    return user["role"] in ("root", "admin") or desktop.owner == user["name"]


def _require_provider_admin(user: dict) -> None:
    if user["role"] not in ("root", "admin"):
        raise HTTPException(403, detail="仅管理员可管理桌面提供方")


def _require_can_manage(user: dict, desktop: Desktop) -> None:
    if not _can_manage(user, desktop):
        raise HTTPException(403, detail="无权操作此桌面")


# ---------- provider CRUD ----------

def _provider_or_404(db: Session, provider_id: int) -> DesktopProvider:
    p = db.get(DesktopProvider, provider_id)
    if p is None:
        raise HTTPException(404, detail=f"提供方 {provider_id} 不存在")
    return p


def _serialize_provider(p: DesktopProvider) -> dict:
    """响应永不返回 ssh_password。"""
    return {
        "id": p.id, "name": p.name, "kind": p.kind, "host": p.host,
        "ssh_port": p.ssh_port, "ssh_user": p.ssh_user, "ssh_key_path": p.ssh_key_path,
        "docker_bin": p.docker_bin, "compose_bin": p.compose_bin, "data_dir": p.data_dir,
        "host_ip": p.host_ip, "port_scan_start": p.port_scan_start,
        "port_scan_end": p.port_scan_end, "reserved_bases": p.reserved_bases,
        "remark": p.remark, "creator": p.creator, "created_at": p.created_at,
    }


def list_providers(db: Session, user: dict) -> list[dict]:
    _require_provider_admin(user)
    return [_serialize_provider(p) for p in db.query(DesktopProvider).order_by(DesktopProvider.id).all()]


def provider_options(db: Session) -> list[dict]:
    return [{"id": p.id, "name": p.name, "kind": p.kind}
            for p in db.query(DesktopProvider).order_by(DesktopProvider.id).all()]


def create_provider(db: Session, user: dict, data: dict) -> dict:
    _require_provider_admin(user)
    name = (data.get("name") or "").strip()
    if not name or len(name) > 64:
        raise HTTPException(400, detail="提供方名称需为 1-64 字符")
    if db.query(DesktopProvider).filter(DesktopProvider.name == name).first():
        raise HTTPException(409, detail=f"提供方名称 {name!r} 已存在")
    kind = data.get("kind", "local")
    if kind not in ("local", "ssh"):
        raise HTTPException(400, detail="kind 仅支持 local / ssh")
    if kind == "ssh" and not (data.get("host") or "").strip():
        raise HTTPException(400, detail="ssh 提供方必须填 host")
    p = DesktopProvider(
        name=name, kind=kind,
        host=(data.get("host") or "").strip(),
        ssh_port=int(data.get("ssh_port") or 22),
        ssh_user=(data.get("ssh_user") or "root").strip(),
        ssh_password=data.get("ssh_password") or "",
        ssh_key_path=(data.get("ssh_key_path") or "").strip(),
        docker_bin=(data.get("docker_bin") or "").strip(),
        compose_bin=(data.get("compose_bin") or "").strip(),
        data_dir=(data.get("data_dir") or "").strip(),
        host_ip=(data.get("host_ip") or "").strip(),
        port_scan_start=data.get("port_scan_start"),
        port_scan_end=data.get("port_scan_end"),
        reserved_bases=(data.get("reserved_bases") or "").strip(),
        remark=(data.get("remark") or "").strip(),
        creator=user["name"], created_at=_now(),
    )
    db.add(p)
    db.commit()
    db.refresh(p)
    return _serialize_provider(p)


def update_provider(db: Session, user: dict, provider_id: int, data: dict) -> dict:
    _require_provider_admin(user)
    p = _provider_or_404(db, provider_id)
    name = (data.get("name") or "").strip()
    if not name:
        raise HTTPException(400, detail="提供方名称不能为空")
    dup = db.query(DesktopProvider).filter(
        DesktopProvider.name == name, DesktopProvider.id != provider_id).first()
    if dup:
        raise HTTPException(409, detail=f"提供方名称 {name!r} 已存在")
    kind = data.get("kind", p.kind)
    if kind not in ("local", "ssh"):
        raise HTTPException(400, detail="kind 仅支持 local / ssh")
    if kind == "ssh" and not (data.get("host") or "").strip():
        raise HTTPException(400, detail="ssh 提供方必须填 host")
    for field, value in data.items():
        if field in ("ssh_password",) and not value:
            continue   # 空密码 = 保持不变
        if hasattr(p, field):
            setattr(p, field, value)
    p.name = name
    p.kind = kind
    db.commit()
    db.refresh(p)
    provider_manager.invalidate(provider_id)   # 凭据/路径变更 → 执行器重建
    return _serialize_provider(p)


def delete_provider(db: Session, user: dict, provider_id: int) -> dict:
    _require_provider_admin(user)
    p = _provider_or_404(db, provider_id)
    n = db.query(Desktop).filter(Desktop.provider_id == provider_id).count()
    if n:
        raise HTTPException(409, detail=f"该提供方下还有 {n} 个桌面，请先处理桌面再删除")
    db.delete(p)
    db.commit()
    provider_manager.invalidate(provider_id)
    return {"deleted": True}


def test_provider(db: Session, user: dict, provider_id: int) -> dict:
    """连通性测试：executor.ping()（docker version 单发）。"""
    _require_provider_admin(user)
    p = _provider_or_404(db, provider_id)
    ex = provider_manager.get_executor(p)
    try:
        ex.ping()
        return {"ok": True, "detail": "连接正常，docker 可用"}
    except ExecutorError as e:
        return {"ok": False, "detail": e.message}


# ---------- 执行器与 compose 路径 ----------

def _executor(p: DesktopProvider) -> ProviderExecutor:
    return provider_manager.get_executor(p)


def _compose_path(p: DesktopProvider, name: str) -> str:
    """compose 文件路径：provider.data_dir / <name>.yml（执行器侧派生默认目录）。"""
    data_dir = p.data_dir or (
        settings.desktop_compose_dir if p.kind == "local" else "~/webtop-compose"
    )
    return f"{data_dir.rstrip('/')}/{name}.yml"


def _rewrite_compose(ex: ProviderExecutor, path: str, desktop: Desktop,
                     block_size: int = 0) -> None:
    """无条件重写 compose 文件（render 纯函数、幂等）；失败 → 不进入 compose。"""
    bs = block_size or settings.desktop_block_size
    content = compose_gen.render(
        desktop.name, desktop.base_port, desktop.image, desktop.puid, desktop.pgid,
        desktop.tz, desktop.shm_size, block_size=bs,
    )
    try:
        ex.write_compose_file(path, content)
    except DockerError as e:
        raise HTTPException(502, detail=e.message)


# ---------- 端口分配（按 provider 隔离） ----------

def _block_in_use(base: int, block_size: int, host_ports: set[int],
                  docker_ports: set[int], used_bases: list[int]) -> bool:
    block = set(range(base, base + block_size))
    for used in used_bases:
        if block & set(range(used, used + block_size)):
            return True
    if host_ports & block:
        return True
    if docker_ports & block:
        return True
    return False


def _reserved_bases(p: DesktopProvider) -> tuple[int, ...]:
    if p.reserved_bases.strip():
        return tuple(int(x) for x in p.reserved_bases.split(",") if x.strip())
    return settings.reserved_base_list


def _allocate_base(db: Session, p: DesktopProvider, explicit: Optional[int],
                   block_size: int) -> int:
    start = p.port_scan_start or settings.desktop_port_scan_start
    end = p.port_scan_end or settings.desktop_port_scan_end
    reserved = _reserved_bases(p)
    with _alloc_lock(p.id):
        ex = _executor(p)
        host_ports = ex.host_listeners()
        docker_ports = ex.docker_published_ports()
        used = [r[0] for r in db.query(Desktop.base_port).filter(
            Desktop.provider_id == p.id).all()]

        if explicit is not None:
            last = explicit + block_size - 1
            for r in reserved:
                if explicit <= r + block_size - 1 and last >= r:
                    raise HTTPException(409, detail=f"端口块 {explicit}-{last} 命中保留段（起点 {r}）")
            if explicit < start or last > end:
                raise HTTPException(409, detail=f"端口块 {explicit}-{last} 超出允许区间 {start}-{end}")
            if _block_in_use(explicit, block_size, host_ports, docker_ports, used):
                raise HTTPException(409, detail=f"端口块 {explicit}-{last} 已被占用")
            return explicit

        base = start
        while base + block_size - 1 <= end:
            if not _block_in_use(base, block_size, host_ports, docker_ports, used):
                return base
            base += 1
        raise HTTPException(507, detail=f"扫描区间 {start}-{end} 内无空闲 {block_size} 端口块")


# ---------- 桌面 CRUD 与生命周期 ----------

def _desktop_or_404(db: Session, desktop_id: int) -> Desktop:
    d = db.get(Desktop, desktop_id)
    if d is None:
        raise HTTPException(404, detail=f"桌面 {desktop_id} 不存在")
    return d


def create_desktop(db: Session, user: dict, data: dict) -> dict:
    name = (data.get("name") or "").strip()
    if not NAME_RE.match(name):
        raise HTTPException(400, detail="名称需为小写字母/数字开头，仅含小写字母数字与连字符，最长 32")
    p = _provider_or_404(db, int(data["provider_id"]))
    if db.query(Desktop).filter(Desktop.provider_id == p.id,
                                Desktop.name == name).first():
        raise HTTPException(409, detail=f"该提供方下已存在桌面 {name!r}")

    block_size = settings.desktop_block_size
    base = _allocate_base(db, p, data.get("base_port"), block_size)
    desktop = Desktop(
        name=name, provider_id=p.id, base_port=base,
        image=data.get("image") or settings.desktop_default_image,
        puid=int(data.get("puid") if data.get("puid") is not None else settings.desktop_default_puid),
        pgid=int(data.get("pgid") if data.get("pgid") is not None else settings.desktop_default_pgid),
        tz=data.get("tz") or settings.desktop_default_tz,
        shm_size=data.get("shm_size") or settings.desktop_default_shm_size,
        auto_start=bool(data.get("auto_start", True)),
        owner=user["name"], created_at=_now(),
    )
    db.add(desktop)
    try:
        db.commit()
    except Exception as e:
        db.rollback()
        raise HTTPException(409, detail=f"创建失败（端口或名称冲突）: {e}")
    db.refresh(desktop)

    ex = _executor(p)
    path = _compose_path(p, name)
    start_error = None
    if desktop.auto_start:
        try:
            _rewrite_compose(ex, path, desktop, block_size)
            ex.up(project_name(name), path)
        except ExecutorError as e:
            start_error = e.message   # up 失败仍视为创建成功（201），客户端可稍后 /start
    return desktop_to_dict(db, desktop)


def list_desktops(db: Session, user: dict) -> list[dict]:
    q = db.query(Desktop)
    if user["role"] not in ("root", "admin"):
        q = q.filter(Desktop.owner == user["name"])
    return [desktop_to_dict(db, d) for d in q.order_by(Desktop.id.desc()).all()]


def _resolve_host(p: DesktopProvider) -> str:
    """访问 URL 主机：provider.host_ip（覆盖）→ provider.host（ssh）→ settings/自动探测。"""
    if p.host_ip:
        return p.host_ip
    if p.kind == "ssh" and p.host:
        return p.host
    return settings.desktop_host_ip or _default_host_ip()


def _default_host_ip() -> str:
    """取宿主机第一个非回环 IPv4 地址（移植 webtop _default_host_ip）。"""
    import socket
    try:
        out = subprocess.run(["hostname", "-I"], capture_output=True, text=True,
                             timeout=5).stdout.split()
        for addr in out:
            if addr and not addr.startswith("127."):
                return addr
    except Exception:
        pass
    try:
        return socket.gethostbyname(socket.gethostname())
    except Exception:
        return "127.0.0.1"


def desktop_to_dict(db: Session, d: Desktop, include_yaml: bool = False) -> dict:
    p = _provider_or_404(db, d.provider_id)
    ex = _executor(p)
    status = ex.container_status(container_name(d.name))
    host = _resolve_host(p)
    data = {
        "id": d.id, "name": d.name, "provider_id": d.provider_id,
        "provider_name": p.name, "provider_kind": p.kind,
        "base_port": d.base_port,
        "ports": {"http": d.base_port, "https": d.base_port + 1, "ws": d.base_port + 2},
        "urls": {"http": f"http://{host}:{d.base_port}",
                 "https": f"https://{host}:{d.base_port + 1}"},
        "status": status, "auto_start": d.auto_start, "image": d.image,
        "puid": d.puid, "pgid": d.pgid, "tz": d.tz, "shm_size": d.shm_size,
        "owner": d.owner, "created_at": d.created_at,
    }
    if include_yaml:
        path = _compose_path(p, d.name)
        data["yaml"] = compose_gen.render(
            d.name, d.base_port, d.image, d.puid, d.pgid, d.tz, d.shm_size,
            block_size=settings.desktop_block_size)
    return data


def get_desktop(db: Session, user: dict, desktop_id: int) -> dict:
    d = _desktop_or_404(db, desktop_id)
    _require_can_manage(user, d)
    return desktop_to_dict(db, d, include_yaml=True)


def start_desktop(db: Session, user: dict, desktop_id: int) -> dict:
    d = _desktop_or_404(db, desktop_id)
    _require_can_manage(user, d)
    p = _provider_or_404(db, d.provider_id)
    ex = _executor(p)
    path = _compose_path(p, d.name)
    try:
        _rewrite_compose(ex, path, d)
        ex.up(project_name(d.name), path)
    except ExecutorError as e:
        raise HTTPException(502, detail=e.message)
    return {"started": True, "status": ex.container_status(container_name(d.name))}


def stop_desktop(db: Session, user: dict, desktop_id: int) -> dict:
    d = _desktop_or_404(db, desktop_id)
    _require_can_manage(user, d)
    p = _provider_or_404(db, d.provider_id)
    ex = _executor(p)
    path = _compose_path(p, d.name)
    try:
        _rewrite_compose(ex, path, d)
        ex.stop(project_name(d.name), path)
    except ExecutorError as e:
        raise HTTPException(502, detail=e.message)
    return {"stopped": True, "status": ex.container_status(container_name(d.name))}


def restart_desktop(db: Session, user: dict, desktop_id: int) -> dict:
    d = _desktop_or_404(db, desktop_id)
    _require_can_manage(user, d)
    p = _provider_or_404(db, d.provider_id)
    ex = _executor(p)
    path = _compose_path(p, d.name)
    try:
        _rewrite_compose(ex, path, d)
        if ex.container_status(container_name(d.name)) == "absent":
            ex.up(project_name(d.name), path)   # 未创建过则先 up
        else:
            ex.restart(project_name(d.name), path)
    except ExecutorError as e:
        raise HTTPException(502, detail=e.message)
    return {"restarted": True, "status": ex.container_status(container_name(d.name))}


def delete_desktop(db: Session, user: dict, desktop_id: int, purge: bool) -> dict:
    d = _desktop_or_404(db, desktop_id)
    _require_can_manage(user, d)
    p = _provider_or_404(db, d.provider_id)
    ex = _executor(p)
    path = _compose_path(p, d.name)
    try:
        _rewrite_compose(ex, path, d)
        if purge or ex.container_status(container_name(d.name)) != "absent":
            ex.down(project_name(d.name), path, purge=purge)
        ex.remove_compose_file(path)
    except ExecutorError as e:
        raise HTTPException(502, detail=e.message)
    db.delete(d)
    db.commit()
    return {"deleted": True, "purge": purge}


# ---------- exec ----------

def exec_command(db: Session, user: dict, desktop_id: int, cmd: str,
                 exec_user: str = "abc", stream: bool = True,
                 timeout_sec: int = 300) -> dict:
    d = _desktop_or_404(db, desktop_id)
    _require_can_manage(user, d)
    p = _provider_or_404(db, d.provider_id)
    ex = _executor(p)
    ctr = container_name(d.name)
    if exec_user not in ("abc", "root"):
        raise HTTPException(400, detail="user 仅支持 abc / root")
    if stream:
        session = ex.exec_start(ctr, cmd, user=exec_user, timeout_sec=timeout_sec)
        _session_executors[session.run_id] = ex   # 拉流/中止时按 run_id 找到执行器
        return {"run_id": session.run_id, "status": "running"}
    try:
        r = ex.exec_run(ctr, ["sh", "-c", cmd], user=exec_user, timeout=timeout_sec)
    except ExecutorError as e:
        raise HTTPException(502, detail=e.message)
    return {"exit_code": r.exit_code,
            "stdout": r.stdout.decode(errors="replace"),
            "stderr": r.stderr.decode(errors="replace")}


async def exec_stream_async(run_id: str):
    """拉流：按 run_id 找到创建它的执行器（会话注册表全局共享），消费缓冲输出。"""
    holder = _session_executors.get(run_id)
    if holder is None:
        raise HTTPException(404, detail=f"执行会话 {run_id} 不存在或已过期")
    session = holder.get_session(run_id)
    if session is None:
        raise HTTPException(404, detail=f"执行会话 {run_id} 不存在或已过期")
    async for chunk in holder.exec_stream_async(session):
        yield chunk


def exec_stop(run_id: str) -> dict:
    holder = _session_executors.get(run_id)
    if holder is None:
        raise HTTPException(404, detail=f"执行会话 {run_id} 不存在或已过期")
    stopped = holder.exec_stop(run_id)
    return {"stopped": stopped}


# ---------- ssh-keys（移植 ssh_service 逻辑） ----------

SSH_KEY_TYPES = {"ed25519": "id_ed25519", "rsa": "id_rsa", "ecdsa": "id_ecdsa"}
_MAX_KEY_BYTES = 65536
_SSH_DIR = "/config/.ssh"
_PUB_RE = re.compile(r"^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521)\s+\S+")
_FILENAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


def _derive_public_key(private_key: str) -> str:
    """私钥 → 公钥（宿主 ssh-keygen -y，临时文件用完即删）。"""
    import tempfile
    try:
        with tempfile.NamedTemporaryFile("w", suffix=".key", delete=False) as f:
            f.write(private_key)
            tmp = f.name
        proc = subprocess.run(
            [settings.desktop_ssh_keygen_bin, "-y", "-f", tmp],
            capture_output=True, text=True, timeout=10,
        )
    except (subprocess.TimeoutExpired, FileNotFoundError, OSError) as e:
        raise HTTPException(502, detail=f"ssh-keygen 不可用: {e}")
    finally:
        try:
            import os
            os.unlink(tmp)
        except Exception:
            pass
    if proc.returncode != 0:
        raise HTTPException(400, detail="私钥无效：" + (proc.stderr or "").strip()[-200:])
    return proc.stdout.strip()


def list_ssh_keys(db: Session, user: dict, desktop_id: int) -> list[dict]:
    d = _desktop_or_404(db, desktop_id)
    _require_can_manage(user, d)
    p = _provider_or_404(db, d.provider_id)
    ex = _executor(p)
    entries = ex.read_dir(container_name(d.name), _SSH_DIR)
    return [{"name": e.name, "mode": oct(e.mode), "size": e.size,
             "is_dir": e.is_dir} for e in entries]


def import_ssh_keys(db: Session, user: dict, desktop_id: int,
                    private_key: str = "", public_key: str = "",
                    filename: str = "") -> dict:
    d = _desktop_or_404(db, desktop_id)
    _require_can_manage(user, d)
    p = _provider_or_404(db, d.provider_id)
    ex = _executor(p)

    private_key = (private_key or "").strip()
    public_key = (public_key or "").strip()
    if not private_key and not public_key:
        raise HTTPException(400, detail="私钥和公钥至少提供其一")
    if len(private_key) > _MAX_KEY_BYTES or len(public_key) > _MAX_KEY_BYTES:
        raise HTTPException(400, detail=f"密钥内容超过 {_MAX_KEY_BYTES} 字节上限")

    # 推导/校验公钥
    derived = None
    if private_key:
        if not private_key.startswith("-----BEGIN"):
            raise HTTPException(400, detail="私钥需为 PEM 格式（-----BEGIN ... -----）")
        # OpenSSH 私钥必须保留尾部换行（strip 掉会导致 ssh-keygen 报 libcrypto 错误）
        derive_input = private_key + "\n" if not private_key.endswith("\n") else private_key
        derived = _derive_public_key(derive_input)
        if public_key and public_key.split()[0] != derived.split()[0]:
            raise HTTPException(400, detail="提供的公钥与私钥不匹配")
        if not public_key:
            public_key = derived
    if not _PUB_RE.match(public_key):
        raise HTTPException(400, detail="公钥格式无效（需单行 ssh-ed25519/ssh-rsa/ecdsa 格式）")

    # 文件名
    fname = filename or SSH_KEY_TYPES.get(public_key.split()[0].replace("ssh-", ""), "id_ed25519")
    if not _FILENAME_RE.match(fname):
        raise HTTPException(400, detail="文件名仅允许字母数字 . _ -，最长 64")

    # 读取现有 authorized_keys（若存在）并合并去重
    ctr = container_name(d.name)
    existing_auth = ex.read_file(ctr, f"{_SSH_DIR}/authorized_keys", user="abc") or b""
    existing = set()
    keep = []
    for line in existing_auth.decode(errors="replace").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            keep.append(line)
            continue
        parts = line.split()
        if len(parts) >= 2:
            key = (parts[0], parts[1])
            if key in existing:
                continue
            existing.add(key)
        keep.append(line)

    pub_comment = public_key.split(None, 2)
    key_id = (pub_comment[0], pub_comment[1]) if len(pub_comment) >= 2 else (public_key, "")
    if key_id not in existing:
        existing.add(key_id)
        keep.append(public_key)
    new_auth = "\n".join(keep).rstrip() + "\n"

    files = []
    if private_key:
        files.append(FileSpec(fname, private_key.encode(), 0o600, 1005, 1001))
    files.append(FileSpec(f"{fname}.pub", public_key.encode(), 0o644, 1005, 1001))
    files.append(FileSpec("authorized_keys", new_auth.encode(), 0o600, 1005, 1001))

    try:
        ex.put_files(ctr, _SSH_DIR, files)
    except ExecutorError as e:
        raise HTTPException(502, detail=e.message)
    return {"imported": True, "filename": fname}


# ---------- 命令模板 ----------

def _serialize_template(t: ExecTemplate) -> dict:
    return {"id": t.id, "name": t.name, "description": t.description,
            "command": t.command, "owner": t.owner, "created_at": t.created_at}


def _template_or_404(db: Session, template_id: int) -> ExecTemplate:
    t = db.get(ExecTemplate, template_id)
    if t is None:
        raise HTTPException(404, detail=f"模板 {template_id} 不存在")
    return t


def _validate_template(name: str, command: str) -> tuple[str, str]:
    name = (name or "").strip()
    command = (command or "").strip()
    if not name or len(name) > 64:
        raise HTTPException(400, detail="模板名称需为 1-64 字符")
    if not command:
        raise HTTPException(400, detail="命令不能为空")
    return name, command


def list_templates(db: Session, user: dict) -> list[dict]:
    """root/admin 看全部；user 看全局 + 自己的。"""
    q = db.query(ExecTemplate)
    if user["role"] not in ("root", "admin"):
        q = q.filter((ExecTemplate.owner == "") | (ExecTemplate.owner == user["name"]))
    return [_serialize_template(t) for t in q.order_by(ExecTemplate.id).all()]


def create_template(db: Session, user: dict, name: str, description: str, command: str) -> dict:
    name, command = _validate_template(name, command)
    if db.query(ExecTemplate).filter(ExecTemplate.name == name).first():
        raise HTTPException(409, detail=f"模板名 {name!r} 已存在")
    # root/admin 建全局（owner=""）；普通用户建私有
    owner = "" if user["role"] in ("root", "admin") else user["name"]
    t = ExecTemplate(name=name, description=(description or "").strip(),
                     command=command, owner=owner, created_at=_now())
    db.add(t)
    try:
        db.commit()
    except Exception as e:
        db.rollback()
        raise HTTPException(409, detail=f"模板名 {name!r} 已存在")
    db.refresh(t)
    return _serialize_template(t)


def update_template(db: Session, user: dict, template_id: int,
                    name: str, description: str, command: str) -> dict:
    t = _template_or_404(db, template_id)
    if user["role"] not in ("root", "admin") and t.owner != user["name"]:
        raise HTTPException(403, detail="无权修改其他用户的模板或全局模板")
    name, command = _validate_template(name, command)
    dup = db.query(ExecTemplate).filter(ExecTemplate.name == name,
                                        ExecTemplate.id != template_id).first()
    if dup:
        raise HTTPException(409, detail=f"模板名 {name!r} 已存在")
    t.name, t.description, t.command = name, (description or "").strip(), command
    db.commit()
    db.refresh(t)
    return _serialize_template(t)


def delete_template(db: Session, user: dict, template_id: int) -> dict:
    t = _template_or_404(db, template_id)
    if user["role"] not in ("root", "admin") and t.owner != user["name"]:
        raise HTTPException(403, detail="无权删除其他用户的模板或全局模板")
    db.delete(t)
    db.commit()
    return {"deleted": True}


def seed_templates(db: Session) -> int:
    """幂等写入种子模板（owner="" 全局）。返回本次新增数量。"""
    added = 0
    for tpl in SEED_TEMPLATES:
        if db.query(ExecTemplate).filter(ExecTemplate.name == tpl["name"]).first():
            continue
        db.add(ExecTemplate(name=tpl["name"], description=tpl["description"],
                            command=tpl["command"], owner="", created_at=_now()))
        added += 1
    if added:
        db.commit()
    return added
