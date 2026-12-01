import hashlib
import logging
import shutil
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import sessionmaker, DeclarativeBase
from .config import settings

logger = logging.getLogger(__name__)

engine = create_engine(
    f"sqlite:///{settings.database_path}",
    connect_args={"check_same_thread": False},
    pool_pre_ping=True,
)


@event.listens_for(engine, "connect")
def _set_sqlite_pragma(dbapi_conn, connection_record):
    cursor = dbapi_conn.cursor()
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA synchronous=NORMAL")
    cursor.execute("PRAGMA busy_timeout=10000")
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
    from pathlib import Path
    db_parent = Path(settings.database_path).parent
    db_parent.mkdir(parents=True, exist_ok=True)
    free_bytes = shutil.disk_usage(db_parent).free
    if free_bytes < 256 * 1024 * 1024:
        raise RuntimeError(f"SQLite data volume has only {free_bytes} bytes free")
    from . import models  # noqa: F401 — ensure all tables are registered before create_all
    Base.metadata.create_all(bind=engine)
    # i18n 扫描任务参数字段的兼容迁移。
    insp = inspect(engine)
    i18n_columns = [c["name"] for c in insp.get_columns("i18n_scan_tasks")] if "i18n_scan_tasks" in insp.get_table_names() else []
    with engine.connect() as conn:
        if "scan_branch" not in i18n_columns:
            conn.execute(text("ALTER TABLE i18n_scan_tasks ADD COLUMN scan_branch TEXT DEFAULT 'main' NOT NULL"))
        if "scan_languages" not in i18n_columns:
            conn.execute(text("ALTER TABLE i18n_scan_tasks ADD COLUMN scan_languages TEXT DEFAULT 'zh-CN,zh-Hant,en' NOT NULL"))
        if "ai_enabled" not in i18n_columns:
            conn.execute(text("ALTER TABLE i18n_scan_tasks ADD COLUMN ai_enabled BOOLEAN DEFAULT 0 NOT NULL"))
        if "ai_model_id" not in i18n_columns:
            conn.execute(text("ALTER TABLE i18n_scan_tasks ADD COLUMN ai_model_id INTEGER"))
        conn.commit()
    # Rename-compatible migration for i18n scan conclusions. Existing rows
    # keep their old values while new API responses use scan_result.
    insp = inspect(engine)
    if "i18n_scan_issues" in insp.get_table_names():
        issue_columns = [c["name"] for c in insp.get_columns("i18n_scan_issues")]
        with engine.connect() as conn:
            if "scan_result" not in issue_columns:
                conn.execute(text("ALTER TABLE i18n_scan_issues ADD COLUMN scan_result TEXT DEFAULT '疑似问题' NOT NULL"))
            if "import_chain" not in issue_columns:
                conn.execute(text("ALTER TABLE i18n_scan_issues ADD COLUMN import_chain TEXT DEFAULT '' NOT NULL"))
            if "target" not in issue_columns:
                conn.execute(text("ALTER TABLE i18n_scan_issues ADD COLUMN target TEXT DEFAULT 'agent-builder' NOT NULL"))
                conn.execute(text("UPDATE i18n_scan_issues SET target = 'agent-builder' WHERE target IS NULL OR target = ''"))
            if "language_status" in issue_columns:
                conn.execute(text("""
                    UPDATE i18n_scan_issues
                    SET scan_result = CASE language_status
                        WHEN '有问题' THEN '确认问题'
                        WHEN '疑似有问题' THEN '疑似问题'
                        WHEN '无问题' THEN '非问题'
                        WHEN '不适用' THEN '疑似问题'
                        WHEN '无法判断' THEN '疑似问题'
                        ELSE scan_result
                    END
                    WHERE language_status IS NOT NULL AND language_status <> ''
                """))
            conn.commit()
    with engine.connect() as conn:
        conn.execute(text("PRAGMA wal_checkpoint(TRUNCATE)"))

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

    # 迁移裸金属 SSH 连接字段
    try:
        bare_cols = [c["name"] for c in insp.get_columns("bare_metals")]
        with engine.connect() as conn:
            for col, ddl in (
                ("ssh_username", "TEXT DEFAULT 'root'"),
                ("ssh_port", "TEXT DEFAULT '22'"),
                ("ssh_password", "TEXT DEFAULT ''"),
            ):
                if col not in bare_cols:
                    conn.execute(text(f"ALTER TABLE bare_metals ADD COLUMN {col} {ddl}"))
            if "key" in bare_cols:
                conn.execute(text(
                    "UPDATE bare_metals SET ssh_password = key "
                    "WHERE (ssh_password IS NULL OR ssh_password = '') AND key IS NOT NULL AND key != ''"
                ))
            conn.commit()
    except Exception:
        logger.exception("Failed to migrate bare_metal SSH fields")
        raise

    # 迁移 HCI 后端登录字段
    try:
        hci_cols = [c["name"] for c in insp.get_columns("hci")]
        with engine.connect() as conn:
            for col, ddl in (
                ("backend_port", "TEXT DEFAULT '22'"),
                ("backend_username", "TEXT DEFAULT 'root'"),
                ("backend_password", "TEXT DEFAULT 'adminsangfornetwork'"),
            ):
                if col not in hci_cols:
                    conn.execute(text(f"ALTER TABLE hci ADD COLUMN {col} {ddl}"))
            conn.commit()
    except Exception:
        logger.exception("Failed to migrate HCI backend fields")
        raise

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

    # 部署阶段机断点续跑字段（2026-12）：vma_trial_runs / task_runs 落阶段断点，
    # task_runs 另存原始请求 payload 供「重试」重建流水线参数。
    try:
        for table_name, columns in (
            ("vma_trial_runs", (
                ("checkpoint", "TEXT DEFAULT ''"),
                ("parent_run_id", "INTEGER"),
            )),
            ("task_runs", (
                ("checkpoint", "TEXT DEFAULT ''"),
                ("payload", "TEXT DEFAULT ''"),
                ("parent_task_id", "INTEGER"),
            )),
        ):
            cols = [c["name"] for c in insp.get_columns(table_name)]
            with engine.connect() as conn:
                for col, ddl in columns:
                    if col not in cols:
                        conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col} {ddl}"))
                conn.commit()
    except Exception:
        logger.exception("Failed to migrate deploy checkpoint fields")
        raise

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
        logger.exception("Failed to migrate fastgpt_auto_update_configs")
        raise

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
        logger.exception("Failed to migrate mock_models")
        raise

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
            # 旧表补列：extra_args(额外启动参数，白名单见 mock_manager)
            if "extra_args" not in mt_cols:
                conn.execute(text(
                    "ALTER TABLE mock_tools ADD COLUMN extra_args TEXT DEFAULT ''"
                ))
            conn.commit()
    except Exception:
        logger.exception("Failed to migrate mock_tools")
        raise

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
        logger.exception("Failed to migrate mock_files")
        raise

    # 迁移 mock_ldaps：(host, port) 唯一（表由 create_all 自动建，模型自带唯一约束；此处幂等兜底）
    try:
        ml_cols = [c["name"] for c in insp.get_columns("mock_ldaps")]
        with engine.connect() as conn:
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_mock_ldaps_host_port "
                "ON mock_ldaps(host, port)"
            ))
            # 旧表补列兜底（新增字段时同步在此追加）
            if "base_dn" not in ml_cols:
                conn.execute(text("ALTER TABLE mock_ldaps ADD COLUMN base_dn TEXT DEFAULT 'dc=example,dc=com'"))
            if "bind_dn" not in ml_cols:
                conn.execute(text("ALTER TABLE mock_ldaps ADD COLUMN bind_dn TEXT DEFAULT 'cn=fastgpt-sync,dc=example,dc=com'"))
            if "bind_password" not in ml_cols:
                conn.execute(text("ALTER TABLE mock_ldaps ADD COLUMN bind_password TEXT DEFAULT ''"))
            if "user_count" not in ml_cols:
                conn.execute(text("ALTER TABLE mock_ldaps ADD COLUMN user_count INTEGER DEFAULT 20"))
            if "org_count" not in ml_cols:
                conn.execute(text("ALTER TABLE mock_ldaps ADD COLUMN org_count INTEGER DEFAULT 0"))
            if "org_depth" not in ml_cols:
                conn.execute(text("ALTER TABLE mock_ldaps ADD COLUMN org_depth INTEGER DEFAULT 3"))
            if "seed" not in ml_cols:
                conn.execute(text("ALTER TABLE mock_ldaps ADD COLUMN seed INTEGER DEFAULT 20260930"))
            if "edge_cases" not in ml_cols:
                conn.execute(text("ALTER TABLE mock_ldaps ADD COLUMN edge_cases BOOLEAN DEFAULT 1"))
            if "enable_tls" not in ml_cols:
                conn.execute(text("ALTER TABLE mock_ldaps ADD COLUMN enable_tls BOOLEAN DEFAULT 0"))
            # 一键对接 FastGPT：同步配置（2026-10）
            for col, ddl in (
                ("sync_enabled", "BOOLEAN DEFAULT 0"),
                ("sync_interval_minutes", "INTEGER DEFAULT 0"),
                ("sync_env_id", "INTEGER"),
                ("sync_mode", "TEXT DEFAULT 'user_attribute'"),
            ):
                if col not in ml_cols:
                    conn.execute(text(f"ALTER TABLE mock_ldaps ADD COLUMN {col} {ddl}"))
            # 数据形态参数（2026-10）：多部门比例/离职比例/延迟/故障注入
            for col, ddl in (
                ("multi_dept_ratio", "REAL DEFAULT 0.1"),
                ("inactive_ratio", "REAL DEFAULT 0.05"),
                ("latency_ms", "INTEGER DEFAULT 0"),
                ("error_rate", "REAL DEFAULT 0.0"),
            ):
                if col not in ml_cols:
                    conn.execute(text(f"ALTER TABLE mock_ldaps ADD COLUMN {col} {ddl}"))
            conn.commit()
    except Exception:
        logger.exception("Failed to migrate mock_ldaps")
        raise

    # 迁移 mock_dingtalks：(host, port) 唯一（表由 create_all 自动建，模型自带唯一约束；此处幂等兜底）
    try:
        md_cols = [c["name"] for c in insp.get_columns("mock_dingtalks")]
        with engine.connect() as conn:
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_mock_dingtalks_host_port "
                "ON mock_dingtalks(host, port)"
            ))
            # 旧表补列兜底（新增字段时同步在此追加）
            if "root_name" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN root_name TEXT DEFAULT 'Mock 科技有限公司'"))
            if "user_count" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN user_count INTEGER DEFAULT 20"))
            if "dept_count" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN dept_count INTEGER DEFAULT 10"))
            if "dept_depth" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN dept_depth INTEGER DEFAULT 3"))
            if "multi_dept_ratio" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN multi_dept_ratio FLOAT DEFAULT 0.1"))
            if "inactive_ratio" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN inactive_ratio FLOAT DEFAULT 0.05"))
            if "seed" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN seed INTEGER DEFAULT 20261010"))
            if "edge_cases" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN edge_cases BOOLEAN DEFAULT 1"))
            if "app_key" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN app_key TEXT DEFAULT 'dingmockappkey'"))
            if "app_secret" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN app_secret TEXT DEFAULT 'dingmockappsecret'"))
            if "require_token" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN require_token BOOLEAN DEFAULT 0"))
            if "page_size" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN page_size INTEGER DEFAULT 20"))
            if "max_page_size" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN max_page_size INTEGER DEFAULT 100"))
            if "latency_ms" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN latency_ms INTEGER DEFAULT 0"))
            if "error_rate" not in md_cols:
                conn.execute(text("ALTER TABLE mock_dingtalks ADD COLUMN error_rate FLOAT DEFAULT 0"))
            # 一键对接 FastGPT：同步配置（2026-10）
            for col, ddl in (
                ("sync_enabled", "BOOLEAN DEFAULT 0"),
                ("sync_interval_minutes", "INTEGER DEFAULT 0"),
                ("sync_env_id", "INTEGER"),
            ):
                if col not in md_cols:
                    conn.execute(text(f"ALTER TABLE mock_dingtalks ADD COLUMN {col} {ddl}"))
            conn.commit()
    except Exception:
        logger.exception("Failed to migrate mock_dingtalks")
        raise

    # 迁移 mock_syncs（企业微信 / 飞书 通讯录同步）：(host, port) 唯一 + 旧表补列兜底
    try:
        ms_cols = [c["name"] for c in insp.get_columns("mock_syncs")]
        with engine.connect() as conn:
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_mock_syncs_host_port "
                "ON mock_syncs(host, port)"
            ))
            for col, ddl in (
                ("provider", "TEXT DEFAULT 'wecom'"),
                ("root_name", "TEXT DEFAULT 'Mock 科技有限公司'"),
                ("user_count", "INTEGER DEFAULT 20"),
                ("dept_count", "INTEGER DEFAULT 10"),
                ("dept_depth", "INTEGER DEFAULT 3"),
                ("multi_dept_ratio", "FLOAT DEFAULT 0.1"),
                ("inactive_ratio", "FLOAT DEFAULT 0.05"),
                ("seed", "INTEGER DEFAULT 20261010"),
                ("edge_cases", "BOOLEAN DEFAULT 1"),
                ("corp_id", "TEXT DEFAULT 'mockcorp'"),
                ("agent_id", "TEXT DEFAULT '1000002'"),
                ("app_id", "TEXT DEFAULT 'mockfeishuappid'"),
                ("app_secret", "TEXT DEFAULT 'mock-app-secret'"),
                ("sync_secret", "TEXT DEFAULT 'mock-sync-secret'"),
                ("require_token", "BOOLEAN DEFAULT 1"),
                ("visible_ratio", "FLOAT DEFAULT 0.7"),
                ("page_size", "INTEGER DEFAULT 20"),
                ("max_page_size", "INTEGER DEFAULT 100"),
                ("latency_ms", "INTEGER DEFAULT 0"),
                ("error_rate", "FLOAT DEFAULT 0"),
                ("keep_running", "BOOLEAN DEFAULT 1"),
                ("sync_enabled", "BOOLEAN DEFAULT 0"),
                ("sync_interval_minutes", "INTEGER DEFAULT 0"),
                ("sync_env_id", "INTEGER"),
            ):
                if col not in ms_cols:
                    conn.execute(text(f"ALTER TABLE mock_syncs ADD COLUMN {col} {ddl}"))
            conn.commit()
    except Exception:
        logger.exception("Failed to migrate mock_syncs")
        raise

    # 迁移 databases 探测字段（2026-10 新增）
    try:
        db_cols = [c["name"] for c in insp.get_columns("databases")]
        with engine.connect() as conn:
            for col, ddl in (
                ("probe_status", "TEXT DEFAULT ''"),
                ("probe_detail", "TEXT DEFAULT ''"),
                ("probed_at", "TEXT DEFAULT ''"),
            ):
                if col not in db_cols:
                    conn.execute(text(f"ALTER TABLE databases ADD COLUMN {col} {ddl}"))
            conn.commit()
    except Exception:
        logger.exception("Failed to migrate databases")
        raise

    # 迁移 license_platform_settings（部署后授权的授权平台配置，2026-11）：
    # 旧库表由早期模型建出，create_all 不补列；新列缺一列查询整表就报
    # no such column，这里按模型全列幂等补。
    try:
        if "license_platform_settings" in insp.get_table_names():
            lps_cols = [c["name"] for c in insp.get_columns("license_platform_settings")]
            with engine.connect() as conn:
                for col, ddl in (
                    ("enabled", "INTEGER DEFAULT 1"),
                    ("base_url", "TEXT DEFAULT 'https://200.200.4.21:4431'"),
                    ("platform_type", "TEXT DEFAULT ''"),
                    ("platform_key", "TEXT DEFAULT ''"),
                    ("session_cookie", "TEXT DEFAULT ''"),
                    ("product", "TEXT DEFAULT 'SF-FastGPT'"),
                    ("version", "TEXT DEFAULT '1.0.3'"),
                    ("customer", "TEXT DEFAULT 'hlf'"),
                    ("duration_months", "INTEGER DEFAULT 3"),
                    ("max_users", "TEXT DEFAULT 'unlimited'"),
                    ("max_apps", "TEXT DEFAULT 'unlimited'"),
                    ("max_datasets", "TEXT DEFAULT 'unlimited'"),
                    ("feature_sso", "INTEGER DEFAULT 1"),
                    ("feature_pay", "INTEGER DEFAULT 1"),
                    ("feature_custom_templates", "INTEGER DEFAULT 1"),
                    ("feature_dataset_enhance", "INTEGER DEFAULT 1"),
                    ("feature_batch_eval", "INTEGER DEFAULT 1"),
                    ("feature_ha", "INTEGER DEFAULT 1"),
                    ("updated_at", "TEXT DEFAULT ''"),
                    ("updater", "TEXT DEFAULT ''"),
                ):
                    if col not in lps_cols:
                        conn.execute(text(
                            f"ALTER TABLE license_platform_settings ADD COLUMN {col} {ddl}"
                        ))
                conn.commit()
    except Exception:
        logger.exception("Failed to migrate license_platform_settings")
        raise

    # 迁移探测字段（models/hci/bare_metals/fastgpt_envs，2026-10 新增）
    probe_cols = {
        "models": [
            ("probe_status", "TEXT DEFAULT ''"),
            ("latency_ms", "INTEGER"),
            ("probed_at", "TEXT DEFAULT ''"),
            ("max_tokens", "INTEGER"),
            ("max_context", "INTEGER"),
            ("vision", "TEXT DEFAULT ''"),
            ("function_call", "TEXT DEFAULT ''"),
            ("audio", "TEXT DEFAULT ''"),
            ("video", "TEXT DEFAULT ''"),
            ("reasoning", "TEXT DEFAULT ''"),
            ("reasoning_config", "TEXT DEFAULT ''"),
            ("capabilities_probed_at", "TEXT DEFAULT ''"),
        ],
        "hci": [
            ("probe_status", "TEXT DEFAULT ''"),
            ("probe_detail", "TEXT DEFAULT ''"),
            ("probed_at", "TEXT DEFAULT ''"),
        ],
        "bare_metals": [
            ("probe_status", "TEXT DEFAULT ''"),
            ("probe_detail", "TEXT DEFAULT ''"),
            ("probed_at", "TEXT DEFAULT ''"),
        ],
        "fastgpt_envs": [
            ("probe_status", "TEXT DEFAULT ''"),
            ("probed_at", "TEXT DEFAULT ''"),
            ("model_count", "INTEGER"),
            ("dataset_count", "INTEGER"),
            ("app_count", "INTEGER"),
            ("index_count", "INTEGER"),
            ("pod_version", "TEXT DEFAULT ''"),
            ("pod_images", "TEXT DEFAULT ''"),
            ("memory", "INTEGER DEFAULT 24"),
            ("ssh_password", "TEXT DEFAULT 'adminsangfornetwork'"),
            ("ssh_port", "TEXT DEFAULT '22345'"),
            ("ssh_username", "TEXT DEFAULT 'root'"),
            ("login_username", "TEXT DEFAULT 'root'"),
            ("hci_vm_id", "TEXT DEFAULT ''"),
            # 管理员口令每 1 分钟校验（2026-12）
            ("login_checked_at", "TEXT DEFAULT ''"),
            ("login_check_detail", "TEXT DEFAULT ''"),
        ],
        "vma_trial_configs": [
            ("name", "TEXT DEFAULT ''"),
            ("creator", "TEXT DEFAULT ''"),
            ("last_progress", "TEXT DEFAULT ''"),
            ("delete_old_vm", "INTEGER DEFAULT 1"),
            ("auto_license", "INTEGER DEFAULT 1"),
        ],
        "vma_trial_runs": [
            ("config_id", "INTEGER"),
            ("config_name", "TEXT DEFAULT ''"),
            ("progress", "TEXT DEFAULT ''"),
        ],
    }
    for tbl, cols in probe_cols.items():
        try:
            existing = [c["name"] for c in insp.get_columns(tbl)]
            with engine.connect() as conn:
                for col, ddl in cols:
                    if col not in existing:
                        conn.execute(text(f"ALTER TABLE {tbl} ADD COLUMN {col} {ddl}"))
                conn.commit()
        except Exception:
            logger.exception("Failed to migrate %s", tbl)
            raise

    # 代码知识库：语义嵌入开关（2026-10）
    try:
        if "kb_repo_configs" in insp.get_table_names():
            kb_cols = [c["name"] for c in insp.get_columns("kb_repo_configs")]
            with engine.connect() as conn:
                if "embeddings_enabled" not in kb_cols:
                    conn.execute(text("ALTER TABLE kb_repo_configs ADD COLUMN embeddings_enabled INTEGER DEFAULT 1"))
                conn.commit()
    except Exception:
        logger.exception("Failed to migrate kb_repo_configs")
        raise

    # 代码知识库：MCP 接入网关列（2026-10）
    try:
        if "kb_repo_configs" in insp.get_table_names():
            kb_cols = [c["name"] for c in insp.get_columns("kb_repo_configs")]
            mcp_ddl = {
                "mcp_enabled": "INTEGER DEFAULT 0",
                "mcp_port": "INTEGER DEFAULT 0",
                "mcp_token": "TEXT DEFAULT ''",
                "mcp_status": "TEXT DEFAULT 'stopped'",
            }
            with engine.connect() as conn:
                for col, ddl in mcp_ddl.items():
                    if col not in kb_cols:
                        conn.execute(text(f"ALTER TABLE kb_repo_configs ADD COLUMN {col} {ddl}"))
                conn.commit()
    except Exception:
        logger.exception("Failed to migrate kb_repo_configs (mcp)")
        raise

    # 代码知识库：MCP 服务快照列（2026-10 读写分离）
    try:
        if "kb_repo_configs" in insp.get_table_names():
            insp = inspect(engine)
            kb_cols = [c["name"] for c in insp.get_columns("kb_repo_configs")]
            kb_serve_ddl = {
                "snapshot_status": "TEXT DEFAULT ''",
                "snapshot_at": "TEXT DEFAULT ''",
                "snapshot_commit": "TEXT DEFAULT ''",
                "snapshot_bytes": "INTEGER DEFAULT 0",
            }
            with engine.connect() as conn:
                for col, ddl in kb_serve_ddl.items():
                    if col not in kb_cols:
                        conn.execute(text(f"ALTER TABLE kb_repo_configs ADD COLUMN {col} {ddl}"))
                conn.commit()
    except Exception:
        logger.exception("Failed to migrate kb_repo_configs (serve snapshot)")
        raise

    # 代码知识库：embedding 模型选择 + 跨库组成员列（2026-10）
    try:
        if "kb_repo_configs" in insp.get_table_names():
            kb_cols = [c["name"] for c in insp.get_columns("kb_repo_configs")]
            with engine.connect() as conn:
                if "embedding_model_id" not in kb_cols:
                    conn.execute(text("ALTER TABLE kb_repo_configs ADD COLUMN embedding_model_id INTEGER"))
                if "cross_repo" not in kb_cols:
                    conn.execute(text("ALTER TABLE kb_repo_configs ADD COLUMN cross_repo INTEGER DEFAULT 1"))
                if "last_group_sync" not in kb_cols:
                    conn.execute(text("ALTER TABLE kb_repo_configs ADD COLUMN last_group_sync TEXT DEFAULT ''"))
                conn.commit()
    except Exception:
        logger.exception("Failed to migrate kb_repo_configs (embedding/group)")
        raise

    # 代码知识库：命名跨库组 + 间隔定时（2026-10 优化）
    try:
        if "kb_repo_configs" in insp.get_table_names():
            insp = inspect(engine)
            kb_cols = [c["name"] for c in insp.get_columns("kb_repo_configs")]
            kb_group_ddl = {
                "group_name": "TEXT DEFAULT ''",
                "schedule_mode": "TEXT DEFAULT 'daily'",
                "interval_minutes": "INTEGER DEFAULT 0",
            }
            with engine.connect() as conn:
                for col, ddl in kb_group_ddl.items():
                    if col not in kb_cols:
                        conn.execute(text(f"ALTER TABLE kb_repo_configs ADD COLUMN {col} {ddl}"))
                conn.commit()
    except Exception:
        logger.exception("Failed to migrate kb_repo_configs (named group/interval)")
        raise

    # 代码知识库：统一网关的「应用场景」列（2026-11）
    # 场景说明随网关清单下发给模型做多图谱选型，故必须能在界面直接改（不是备注的复用）。
    try:
        if "kb_repo_configs" in insp.get_table_names():
            kb_cols = [c["name"] for c in insp.get_columns("kb_repo_configs")]
            with engine.connect() as conn:
                if "scene" not in kb_cols:
                    conn.execute(text("ALTER TABLE kb_repo_configs ADD COLUMN scene TEXT DEFAULT ''"))
                conn.commit()
    except Exception:
        logger.exception("Failed to migrate kb_repo_configs (scene)")
        raise

    # 代码知识库：单次运行进度（percent/detail，2026-10 界面进度条）
    try:
        if "kb_run_records" in insp.get_table_names():
            run_cols = [c["name"] for c in insp.get_columns("kb_run_records")]
            run_ddl = {"percent": "INTEGER DEFAULT 0", "detail": "TEXT DEFAULT ''",
                       "creator": "TEXT DEFAULT ''"}
            with engine.connect() as conn:
                for col, ddl in run_ddl.items():
                    if col not in run_cols:
                        conn.execute(text(f"ALTER TABLE kb_run_records ADD COLUMN {col} {ddl}"))
                conn.commit()
    except Exception:
        logger.exception("Failed to migrate kb_run_records (progress)")
        raise

    # 扫描任务/问题/配置：定时执行归因 + 报表要素列 + review 任务化（一任务一仓 + agent 检视）。
    # 全部是带默认值的列，历史任务与既有行为不受影响。
    migrate_scan_tables(engine)

    seed_users()


def migrate_scan_tables(target_engine) -> None:
    """scan_* 三张表的加列与历史行归位（单独成函数：迁移能用临时库直接跑用例验证）。

    新列全部带默认值，所以旧库升上来不会把历史 review 任务和它们的报告读空；
    ADD COLUMN 的 DEFAULT 会把已有行填成新默认仓名，再补一条 UPDATE 是为那种
    “列已经存在但值为空串”的中间态（先加过列、又跑过旧版写入）兜底。
    """
    scan_ddl = {
        "i18n_scan_tasks": {
            "enabled_exclusions": "TEXT DEFAULT ''",
            "trigger": "TEXT DEFAULT 'manual'",
            "config_id": "INTEGER",
            "scan_mode": "TEXT DEFAULT 'full'",
            "base_commit": "TEXT DEFAULT ''",
            "window_mode": "TEXT DEFAULT ''",
            "window_head": "TEXT DEFAULT ''",
            "diff_local": "INTEGER DEFAULT 1",
            "diff_upstream": "INTEGER DEFAULT 1",
            "repo_name": "TEXT DEFAULT ''",
            "agent_tool": "TEXT DEFAULT ''",
            "agent_model": "TEXT DEFAULT ''",
            # 一提交一任务：父任务=窗口，子任务=单提交；coverage_* 是覆盖度账本
            "parent_task_id": "INTEGER",
            "commit_subject": "TEXT DEFAULT ''",
            "commit_index": "INTEGER DEFAULT 0",
            "commit_total": "INTEGER DEFAULT 0",
            "coverage_files": "INTEGER DEFAULT 0",
            "coverage_total": "INTEGER DEFAULT 0",
            "coverage_json": "TEXT DEFAULT ''",
        },
        "scan_configs": {
            "repo_name": "TEXT DEFAULT 'agent-builder'",
            "agent_tool": "TEXT DEFAULT 'claude'",
            "agent_model": "TEXT DEFAULT ''",
            "api_key_id": "INTEGER",
            "window_mode": "TEXT DEFAULT 'since_last'",
            "window_recent": "INTEGER DEFAULT 20",
            "window_from_commit": "TEXT DEFAULT ''",
            "window_to_commit": "TEXT DEFAULT ''",
        },
        "i18n_scan_issues": {
            "seq_no": "INTEGER DEFAULT 0",
            "surface_kind": "TEXT DEFAULT ''",
            "expected_symptom": "TEXT DEFAULT ''",
            "repro_path": "TEXT DEFAULT ''",
            "backend_entry": "TEXT DEFAULT ''",
            "impact": "TEXT DEFAULT ''",
            "plain_summary": "TEXT DEFAULT ''",
            "business_impact": "TEXT DEFAULT ''",
            "affected_entries": "TEXT DEFAULT ''",
            "code_snippet": "TEXT DEFAULT ''",
            "confidence": "TEXT DEFAULT '已证'",
        },
        # agent CLI 绝对路径：跨 Windows/Linux 部署时不靠改代码或重装环境来换 claude 位置。
        "review_agent_settings": {
            "executable": "TEXT DEFAULT ''",
        },
    }
    insp = inspect(target_engine)
    tables = set(insp.get_table_names())
    try:
        with target_engine.connect() as conn:
            for table, ddl in scan_ddl.items():
                if table not in tables:
                    continue
                cols = {c["name"] for c in insp.get_columns(table)}
                for col, spec in ddl.items():
                    if col not in cols:
                        conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col} {spec}"))
            # 历史 review 行归位：旧版只扫 agent-builder，快照目录名就是它的仓名。
            # 不给历史 task 回填仓名（不猜旧任务跑在哪个仓上），界面按空值显示“—”。
            if "scan_configs" in tables:
                conn.execute(text(
                    "UPDATE scan_configs SET repo_name = 'agent-builder' "
                    "WHERE pipeline_code = 'agent-builder-review' "
                    "AND (repo_name IS NULL OR repo_name = '')"
                ))
            conn.commit()
    except Exception:
        logger.exception("Failed to migrate scan tables")
        raise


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
