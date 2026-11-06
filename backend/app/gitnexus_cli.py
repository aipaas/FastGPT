"""gitnexus 可执行文件解析：全局 CLI 优先，回落检出内的 .gitnexus/run.cjs。

为什么要自己找 PATH 之外的位置：后端进程不一定从登录 shell 拉起。155 上的实测是
uvicorn 被 systemd --user 回收时 PATH 只剩 /usr/local/sbin:/usr/local/bin:/usr/bin:...，
而 npm 的全局 bin（~/.npm-global/bin）恰好不在其中——CLI 明明装着，shutil.which 却返回
None。后果分两种：新仓库（检出内没有 .gitnexus/run.cjs 可回落）当场报「GitNexus CLI
不可用」；老仓库悄悄退回 run.cjs，再去 `npm exec gitnexus@latest`，而那条路径在 pty 下
会被 npm 的安装确认提示挂死（见 kb_pipeline._analyze_env 的 npm_config_yes 兜底）。

这里把"PATH + npm 全局前缀"统一成一次解析，四个调用方（流水线 / 跨库组 / MCP 网关 /
图谱查询）共用，避免各自复制一份 shutil.which 后行为再分叉。
"""

from __future__ import annotations

import functools
import os
import shutil
import subprocess
from pathlib import Path

from .config import settings


@functools.lru_cache(maxsize=1)
def npm_bin_dirs() -> tuple[str, ...]:
    """PATH 之外的常见全局安装目录（npm 前缀 + 用户级 bin）。探测一次按进程缓存。

    `npm prefix -g` 是唯一权威来源：内网机器常把 prefix 写在 ~/.npmrc 里（155 上就是
    /home/ubuntu/npm-global），光看 ~/.npm-global 猜不到。npm 本身只在 PATH 里，
    不在就跳过这一项，其余候选照常兜底。
    """
    is_nt = os.name == "nt"
    dirs: list[str] = []

    def prefix_bin(prefix: str) -> str:
        # Windows 的全局 bin 就是 npm 前缀本身（%APPDATA%\npm），POSIX 才是前缀下的 bin/
        return prefix if is_nt else str(Path(prefix) / "bin")

    prefix = (os.environ.get("NPM_CONFIG_PREFIX") or "").strip()
    if prefix:
        dirs.append(prefix_bin(prefix))
    home = Path.home()
    if is_nt:
        appdata = (os.environ.get("APPDATA") or "").strip()
        if appdata:
            dirs.append(str(Path(appdata) / "npm"))
    else:
        dirs.append(str(home / ".npm-global" / "bin"))
        dirs.append(str(home / ".local" / "bin"))
    npm = shutil.which("npm")
    if npm:
        try:
            out = subprocess.run([npm, "prefix", "-g"], capture_output=True, text=True,
                                 encoding="utf-8", errors="replace", timeout=10)
            prefix = (out.stdout or "").strip()
            if out.returncode == 0 and prefix:
                dirs.append(prefix_bin(prefix))
        except (OSError, subprocess.TimeoutExpired):
            pass
    seen: set[str] = set()
    ordered: list[str] = []
    for d in dirs:
        if d and d not in seen:
            seen.add(d)
            ordered.append(d)
    return tuple(ordered)


def which_tool(name: str) -> str:
    """`shutil.which` + 全局安装目录兜底；找不到返回空串。

    显式路径（含目录分隔符，或配置里写死的绝对路径）不做猜测：找不到就是没装，
    让调用方走回落/报错，而不是拿一个同名但不相干的程序去执行。
    """
    name = (name or "").strip()
    if not name:
        return ""
    found = shutil.which(name)
    if found:
        return found
    if os.sep in name or (os.altsep and os.altsep in name):
        return ""
    search = os.pathsep.join([os.environ.get("PATH", ""), *npm_bin_dirs()])
    return shutil.which(name, path=search) or ""


def resolve_gitnexus(checkout: Path | None = None) -> tuple[list[str], bool]:
    """返回 (命令前缀, 是否显式传仓库路径)；装不上时返回 ([], False)。

    第二项是调用约定差异：全局 CLI 接受 `analyze <repo>`，仓内 run.cjs 自己知道 cwd
    对应哪个仓，多传一个路径反而被当成未知参数。
    """
    exe = which_tool(settings.kb_gitnexus_cmd)
    if exe:
        return [exe], True
    node = which_tool("node")
    if node and checkout is not None:
        runner = Path(checkout) / ".gitnexus" / "run.cjs"
        if runner.exists():
            return [node, str(runner)], False
    return [], False
