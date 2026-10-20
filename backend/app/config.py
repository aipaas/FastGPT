from pydantic_settings import BaseSettings
from pathlib import Path


class Settings(BaseSettings):
    database_path: str = "./data/env.db"
    jwt_secret: str = "ai-builder-env-secret-key-2024"
    # 默认登录有效期（分钟）：7 天，避免频繁要求重新登录
    jwt_expire_minutes: int = 10080
    # 勾选「记住我」时的有效期（分钟）：30 天
    jwt_remember_expire_minutes: int = 43200
    default_ssh_port: int = 22
    default_ssh_user: str = "root"
    default_ssh_pass: str = "adminsangfornetwork"
    backend_port: int = 21555
    # 本地开发时直接扫描已 checkout 的 agent-builder；部署环境可用环境变量覆盖。
    # 指向 git 仓库时扫描前会自动 fetch 并以临时 worktree 取远端最新代码；非 git 目录则按现状扫描。
    i18n_scan_source: str = "D:/project/agent-builder"

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8"}


settings = Settings()
