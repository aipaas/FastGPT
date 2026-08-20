"""compose 文件生成：参数 → yaml.dump → 文本。纯函数，不触碰 docker。

移植自 webtop-api 的 compose_gen.py；block_size 由调用方（service 层）传入，
不再依赖全局 config。
"""
import yaml


def render(name: str, base_port: int, image: str, puid: int, pgid: int,
           tz: str, shm_size: str, block_size: int = 21) -> str:
    """按 webtop 21 端口块模板生成 compose 文本。

    约定（name=test1）：容器/项目名 webtop-test1、卷 test1-config、
    端口块 45000-45020（CUSTOM_PORT=base、HTTPS=base+1、WS=base+2）。
    """
    last = base_port + block_size - 1
    data = {
        "services": {
            name: {
                "image": image,
                "container_name": f"webtop-{name}",
                "privileged": True,
                "environment": [
                    f"PUID={puid}",
                    f"PGID={pgid}",
                    f"TZ={tz}",
                    f"CUSTOM_PORT={base_port}",
                    f"CUSTOM_HTTPS_PORT={base_port + 1}",
                    f"CUSTOM_WS_PORT={base_port + 2}",
                    "LC_ALL=zh_CN.UTF-8",
                ],
                "volumes": [f"{name}-config:/config"],
                "ports": [f"{base_port}-{last}:{base_port}-{last}"],
                "shm_size": shm_size,
                "restart": "unless-stopped",
            }
        },
        # name: 固定卷名（否则 compose 会加项目名前缀变成 webtop-<name>_<name>-config）
        "volumes": {f"{name}-config": {"name": f"{name}-config", "driver": "local"}},
    }
    return yaml.dump(data, sort_keys=False, allow_unicode=True)
