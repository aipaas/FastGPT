#!/usr/bin/env bash
set -u
cd /home/ubuntu/AI_Builder_ENV || exit 1
export PATH=/home/ubuntu/npm-global/bin:/usr/local/nodejs/bin:$PATH
echo "gitnexus: $(command -v gitnexus)"
echo "csc: $(command -v csc)"
# stop old backend
pkill -f 'uvicorn backend.app.main' 2>/dev/null
sleep 3
pkill -9 -f 'uvicorn backend.app.main' 2>/dev/null
sleep 1
# start backend
setsid nohup backend/.venv/bin/uvicorn backend.app.main:app --host 0.0.0.0 --port 21555 >> backend/backend.log 2>&1 < /dev/null &
disown
# wait for port
for i in $(seq 1 20); do
  if curl -s -o /dev/null http://127.0.0.1:21555/health 2>/dev/null || curl -s -o /dev/null http://127.0.0.1:21555/docs 2>/dev/null; then
    echo "BACKEND_UP after ${i}s"; break
  fi
  sleep 1
done
echo "pid=$(pgrep -f 'uvicorn backend.app.main' | tr '\n' ' ')"
tail -5 backend/backend.log
