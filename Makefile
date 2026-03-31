.PHONY: dev-backend dev-frontend install-backend install-frontend build-frontend docker-up docker-down

# Development
dev-backend:
	cd backend && ../backend/venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 21554 --reload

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
