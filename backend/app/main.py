from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from .config import settings
from .routers import auth, crud, deploy, desktops, providers, monitor

app = FastAPI(title="AI Builder ENV")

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
app.include_router(deploy.router, prefix="/api", tags=["deploy"])
app.include_router(desktops.router, prefix="/api", tags=["desktops"])
app.include_router(providers.router, prefix="/api", tags=["desktop-providers"])
app.include_router(monitor.router, prefix="/api", tags=["k8s-monitor"])

# Serve frontend build output
dist_dir = Path(__file__).parent.parent.parent / "frontend" / "dist"
if dist_dir.exists():
    app.mount("/", StaticFiles(directory=str(dist_dir), html=True), name="static")
