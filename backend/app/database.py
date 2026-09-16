import hashlib
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import sessionmaker, DeclarativeBase
from .config import settings

engine = create_engine(
    f"sqlite:///{settings.database_path}",
    connect_args={"check_same_thread": False},
)


@event.listens_for(engine, "connect")
def _set_sqlite_pragma(dbapi_conn, connection_record):
    cursor = dbapi_conn.cursor()
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _hash_password(password: str) -> str:
    return hashlib.sha256(password.encode()).hexdigest()


SEED_USERS = [
    ("21554", "杨锦浩", "root"),
    ("25278", "柯戈扬", "admin"),
    ("w66334", "胡龙丰", "admin"),
    ("44871", "潘李超", "admin"),
    ("31202", "苏祥成", "admin"),
    ("10037", "熊涛", "admin"),
    ("94619", "白军强", "user"),
    ("82020", "陈志", "user"),
    ("11519", "冯亚臣", "user"),
    ("32663", "付宏科", "user"),
    ("30010", "何小燕", "user"),
    ("76887", "赖奕新", "user"),
    ("64078", "李俊鹏", "user"),
    ("12612", "容福炬", "user"),
    ("78712", "孙嘉齐", "user"),
    ("72536", "王文启", "user"),
    ("62204", "岳兴明", "user"),
    ("10194", "曾建凡", "user"),
    ("64146", "张林", "user"),
    ("14864", "郑斯戈", "user"),
]


def init_db():
    """Create all tables that don't exist yet."""
    from . import models  # noqa: F401 — ensure all tables are registered before create_all
    Base.metadata.create_all(bind=engine)

    # Add 'creator' column to bare_metals and models if missing (migration)
    insp = inspect(engine)
    for table_name in ("bare_metals", "models"):
        cols = [c["name"] for c in insp.get_columns(table_name)]
        if "creator" not in cols:
            with engine.connect() as conn:
                conn.execute(
                    __import__("sqlalchemy").text(
                        f"ALTER TABLE {table_name} ADD COLUMN creator TEXT DEFAULT ''"
                    )
                )
                conn.commit()

    # Add 'remark' column to models if missing (migration 2026-09)
    model_cols = [c["name"] for c in insp.get_columns("models")]
    if "remark" not in model_cols:
        with engine.connect() as conn:
            conn.execute(text("ALTER TABLE models ADD COLUMN remark TEXT DEFAULT ''"))
            conn.commit()

    # Add 'gateway' and 'netmask' columns to hci if missing (migration v0.2.4)
    hci_cols = [c["name"] for c in insp.get_columns("hci")]
    for col in ("gateway", "netmask"):
        if col not in hci_cols:
            with engine.connect() as conn:
                conn.execute(
                    __import__("sqlalchemy").text(
                        f"ALTER TABLE hci ADD COLUMN {col} TEXT DEFAULT ''"
                    )
                )
                conn.commit()

    # 迁移 fastgpt_auto_update_configs 表结构
    try:
        fau_cols = [c["name"] for c in insp.get_columns("fastgpt_auto_update_configs")]
        if "branch" not in fau_cols:
            with engine.connect() as conn:
                conn.execute(__import__("sqlalchemy").text(
                    "ALTER TABLE fastgpt_auto_update_configs ADD COLUMN branch TEXT DEFAULT 'aipaas-develop-1.3.0'"
                ))
                conn.commit()
    except Exception:
        pass

    # 迁移 mock_models：keep_running 自愈开关 + 思考形态两列 + (host, port) 唯一
    try:
        mock_cols = [c["name"] for c in insp.get_columns("mock_models")]
        if "keep_running" not in mock_cols:
            with engine.connect() as conn:
                conn.execute(text(
                    "ALTER TABLE mock_models ADD COLUMN keep_running BOOLEAN DEFAULT 0"
                ))
                conn.commit()
        # 思考形态：老库补列，默认值与 mock_llm_server._config 的初值一致（none / 自动生成）
        for col, ddl in (
            ("reasoning_mode",
             "ALTER TABLE mock_models ADD COLUMN reasoning_mode TEXT DEFAULT 'none'"),
            ("reasoning_text",
             "ALTER TABLE mock_models ADD COLUMN reasoning_text TEXT DEFAULT ''"),
        ):
            if col not in mock_cols:
                with engine.connect() as conn:
                    conn.execute(text(ddl))
                    conn.commit()
        with engine.connect() as conn:
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_mock_models_host_port "
                "ON mock_models(host, port)"
            ))
            conn.commit()
    except Exception:
        pass

    # 迁移 mock_tools：(host, port) 唯一（表由 create_all 自动建，模型自带唯一约束；此处幂等兜底）
    try:
        mt_cols = [c["name"] for c in insp.get_columns("mock_tools")]
        with engine.connect() as conn:
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_mock_tools_host_port "
                "ON mock_tools(host, port)"
            ))
            # 旧表补列：enable_https(HTTPS 服务) + mcp_auth(MCP 端点鉴权形态)
            if "enable_https" not in mt_cols:
                conn.execute(text(
                    "ALTER TABLE mock_tools ADD COLUMN enable_https BOOLEAN DEFAULT 0"
                ))
            if "mcp_auth" not in mt_cols:
                conn.execute(text(
                    "ALTER TABLE mock_tools ADD COLUMN mcp_auth TEXT DEFAULT 'none'"
                ))
            conn.commit()
    except Exception:
        pass

    # 迁移 mock_files：(host, port) 唯一（表由 create_all 自动建，模型自带唯一约束；此处幂等兜底）
    try:
        mf_cols = [c["name"] for c in insp.get_columns("mock_files")]
        with engine.connect() as conn:
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_mock_files_host_port "
                "ON mock_files(host, port)"
            ))
            # 旧表补列兜底（新增字段时同步在此追加）
            if "auth_token" not in mf_cols:
                conn.execute(text("ALTER TABLE mock_files ADD COLUMN auth_token TEXT DEFAULT 'test123'"))
            if "base_path" not in mf_cols:
                conn.execute(text("ALTER TABLE mock_files ADD COLUMN base_path TEXT DEFAULT ''"))
            if "preview_url_base" not in mf_cols:
                conn.execute(text(
                    "ALTER TABLE mock_files ADD COLUMN preview_url_base TEXT DEFAULT 'http://10.57.1.91:9998'"
                ))
            conn.commit()
    except Exception:
        pass

    seed_users()


def seed_users():
    """Sync users table with SEED_USERS list."""
    from .models import User

    db = SessionLocal()
    try:
        seed_usernames = {u[0] for u in SEED_USERS}
        # Remove users not in seed list
        db.query(User).filter(User.username.notin_(seed_usernames)).delete(synchronize_session="fetch")
        # Upsert seed users
        for username, name, role in SEED_USERS:
            existing = db.query(User).filter(User.username == username).first()
            if existing:
                existing.name = name
                existing.role = role
            else:
                db.add(User(
                    username=username,
                    password_hash=_hash_password(username),
                    name=name,
                    role=role,
                ))
        db.commit()
    finally:
        db.close()


# 不在模块加载时初始化（避免 scheduler 循环导入），由 main.py startup_event 调用 init_db
