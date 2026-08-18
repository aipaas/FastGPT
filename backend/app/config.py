from pydantic_settings import BaseSettings
from pathlib import Path


class Settings(BaseSettings):
    database_path: str = "./data/env.db"
    jwt_secret: str = "ai-builder-env-secret-key-2024"
    jwt_expire_minutes: int = 1440
    default_ssh_port: int = 22345
    default_ssh_user: str = "root"
    default_ssh_pass: str = "adminsangfornetwork"
    backend_port: int = 21554

    # ---------- 桌面（webtop）配置 ----------
    desktop_host_ip: str = ""            # 访问 URL 主机（空 → 自动探测 hostname -I 首个非回环 IP）
    desktop_port_scan_start: int = 45000
    desktop_port_scan_end: int = 60000
    desktop_reserved_bases: str = "43000,44000"   # 逗号分隔保留块起点
    desktop_block_size: int = 21
    desktop_default_image: str = "mirrors.sangfor.com/linuxserver/webtop:ubuntu-xfce"
    desktop_default_puid: int = 1005
    desktop_default_pgid: int = 1001
    desktop_default_tz: str = "Etc/Shanghai"
    desktop_default_shm_size: str = "1gb"
    desktop_compose_dir: str = "./data/compose"          # local provider 默认 data_dir
    desktop_docker_bin: str = "docker"
    desktop_compose_bin: str = "/usr/local/bin/docker-compose"
    desktop_ssh_connect_timeout: int = 10
    desktop_ssh_banner_timeout: int = 10
    desktop_exec_session_ttl: int = 600
    desktop_ssh_keygen_bin: str = "ssh-keygen"           # 私钥→公钥推导（SSH 密钥导入用）
    desktop_templates_source_db: str = "/data/home/ljp/desktop/webtop-api/data/webtop.db"
    # 命令模板种子来源（迁移 webtop 全局模板；空 = 禁用种子）

    @property
    def reserved_base_list(self) -> tuple[int, ...]:
        return tuple(int(x) for x in self.desktop_reserved_bases.split(",") if x.strip())

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8"}


settings = Settings()
