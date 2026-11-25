import sys
from pathlib import Path

# 添加 backend 目录到 Python 路径
backend_dir = Path(__file__).parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from .config import settings
from .routers import auth, crud, deploy, monitor, model_config, auto_update, mock_llm, mock_tools, mock_files, mock_sites, mock_ldap, mock_dingtalk, mock_sync, mock_oauth2, oauth2_apply, probes, ldap_apply, sync_apply, i18n_scan, code_review, knowledge_base, defect_mcp, kb_migrate, platform, fastgpt_images, env_power, vma_trial, tasks
from .database import engine, Base
from tools.scheduler import init_scheduler_from_db, get_updater
from tools.kb_scheduler import init_kb_scheduler_from_db, get_kb_scheduler
from tools.review_scheduler import init_review_scheduler_from_db, get_review_scheduler
from tools.vma_trial_scheduler import init_vma_trial_scheduler_from_db, get_vma_trial_scheduler
from .probe_service import get_probe_service

app = FastAPI(title="AI Builder ENV")


@app.get("/api/health", tags=["health"])
async def health():
    return {"status": "ok"}

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# API routes
app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(crud.router, prefix="/api", tags=["crud"])
app.include_router(auto_update.router, prefix="/api", tags=["auto_update"])
app.include_router(deploy.router, prefix="/api", tags=["deploy"])
app.include_router(env_power.router, prefix="/api", tags=["env_power"])
app.include_router(tasks.router, prefix="/api", tags=["tasks"])
app.include_router(monitor.router, prefix="/api", tags=["k8s-monitor"])
app.include_router(model_config.router, prefix="/api", tags=["model_config"])
app.include_router(mock_llm.router, prefix="/api", tags=["mock_llm"])
app.include_router(mock_tools.router, prefix="/api", tags=["mock_tools"])
app.include_router(mock_files.router, prefix="/api", tags=["mock_files"])
app.include_router(mock_sites.router, prefix="/api", tags=["mock_sites"])
app.include_router(mock_ldap.router, prefix="/api", tags=["mock_ldap"])
app.include_router(mock_dingtalk.router, prefix="/api", tags=["mock_dingtalk"])
app.include_router(mock_sync.router, prefix="/api", tags=["mock_sync"])
app.include_router(mock_oauth2.router, prefix="/api", tags=["mock_oauth2"])
app.include_router(oauth2_apply.router, prefix="/api", tags=["oauth2_apply"])
app.include_router(probes.router, prefix="/api", tags=["probes"])
app.include_router(ldap_apply.router, prefix="/api", tags=["ldap_apply"])
app.include_router(sync_apply.router, prefix="/api", tags=["sync_apply"])
app.include_router(i18n_scan.router, prefix="/api", tags=["i18n_scan"])
app.include_router(code_review.router, prefix="/api", tags=["code_review"])
app.include_router(knowledge_base.router, prefix="/api", tags=["knowledge_base"])
app.include_router(defect_mcp.router, prefix="/api", tags=["defect_mcp"])
app.include_router(kb_migrate.router, prefix="/api", tags=["kb_migrate"])
app.include_router(platform.router, prefix="/api", tags=["platform"])
app.include_router(fastgpt_images.router, prefix="/api", tags=["fastgpt_images"])
app.include_router(vma_trial.router, prefix="/api", tags=["vma_trial"])


@app.on_event("startup")
async def startup_event():
    # 初始化数据库（创建表、迁移、种子用户）
    from .database import init_db
    init_db()

    # 上次进程退出时仍在跑的部署/更新任务：线程已消失，统一标为 interrupted
    from .task_runner import finalize_interrupted_tasks
    interrupted = finalize_interrupted_tasks()
    if interrupted:
        print(f"[tasks] 标记 {interrupted} 个中断任务")

    # 周期部署同样是进程内流水线：重启后把卡在 running 的执行记录收敛掉，
    # 否则列表上会一直显示「运行中」、进度停在最后一步
    from tools.vma_trial import finalize_interrupted_runs
    interrupted_runs = finalize_interrupted_runs()
    if interrupted_runs:
        print(f"[vma-trial] 标记 {interrupted_runs} 个中断的周期部署")

    # 初始化调度器并从数据库加载任务
    from .database import get_db
    db = next(get_db())
    try:
        init_scheduler_from_db(db)
        get_updater().start()

        # 收养并同步 Mock Server 运行实况（孤儿/pidfile/keep_running 自愈）
        from .mock_manager import reconcile_mock_servers
        summary = reconcile_mock_servers(db)
        print(f"[mock] reconcile 完成: {summary}")

        # 初始化 LDAP/钉钉 定时同步调度器
        sync_apply.init_sync_scheduler(db)

        # 代码知识库（GitNexus 图谱索引）：启动自检 + 加载定时任务
        init_kb_scheduler_from_db(db)
        get_kb_scheduler().start()

        # 代码 review 扫描：启动自检（共用任务表的中断行）+ 配置落库 + 重建定时 job
        init_review_scheduler_from_db(db)
        get_review_scheduler().start()

        # VMA 每日试用：启动自检 + 重建每日/间隔 job（释放旧虚拟机靠它）
        init_vma_trial_scheduler_from_db(db)
        get_vma_trial_scheduler().start()

        # 收养 MCP 接入网关（跨重启常驻：pidfile + TCP 实况，与 mock 同款）
        if settings.kb_mcp_enabled:
            from .kb_mcp_manager import reconcile_kb_mcp_servers
            mcp_summary = reconcile_kb_mcp_servers(db)
            print(f"[kb-mcp] reconcile 完成: {mcp_summary}")

        # 缺陷单 MCP（全局单实例）：期望常驻则确保在跑
        if settings.defect_mcp_enabled:
            from .defect_mcp_manager import reconcile as reconcile_defect_mcp
            dmcp_summary = reconcile_defect_mcp(db)
            print(f"[defect-mcp] reconcile 完成: {dmcp_summary}")

        # 代码图谱统一网关（聚合层）：放在各仓网关 reconcile 之后，清单才能拿到实况状态
        if settings.kb_gateway_enabled and settings.kb_mcp_enabled:
            from .kb_gateway import reconcile as reconcile_kb_gateway
            gw_summary = reconcile_kb_gateway(db)
            print(f"[kb-gateway] reconcile 完成: {gw_summary}")
    finally:
        db.close()

    # 启动资源池探测服务（模型/能力/HCI/裸金属/FastGPT 环境）
    get_probe_service().start()


@app.on_event("shutdown")
async def shutdown_event():
    # 关闭调度器
    get_updater().shutdown()
    get_kb_scheduler().shutdown()
    get_review_scheduler().shutdown()
    get_vma_trial_scheduler().shutdown()
    get_probe_service().shutdown()

# Serve frontend build output
dist_dir = Path(__file__).parent.parent.parent / "frontend" / "dist"
if dist_dir.exists():
    app.mount("/", StaticFiles(directory=str(dist_dir), html=True), name="static")
