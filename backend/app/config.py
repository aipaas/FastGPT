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

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8"}


settings = Settings()
