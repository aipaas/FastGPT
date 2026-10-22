.PHONY: dev-backend dev-frontend install-backend install-frontend build-frontend docker-up docker-down

# Development
# --reload-dir 必须收窄到源码目录：不加时 uvicorn 监听整个仓库根，而知识库流水线
# 会往 backend/data/kb/** 写检出内容、索引产物和 JSONL 日志——这些写入会触发重载，
# 直接打断正在跑的 clone/analyze（表现为任务永远 running 或索引半途而废）。
dev-backend:
	backend/venv/bin/uvicorn backend.app.main:app --host 0.0.0.0 --port 21555 --reload \
		--reload-dir backend/app --reload-dir backend/tools

dev-frontend:
	cd frontend && npm run dev

install-backend:
	python3 -m venv backend/venv
	backend/venv/bin/pip install -r backend/requirements.txt

install-frontend:
	cd frontend && npm install

build-frontend:
	cd frontend && npm run build

# Docker
docker-up:
	docker-compose up --build -d

docker-down:
	docker-compose down
