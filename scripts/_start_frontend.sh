#!/usr/bin/env bash
# Start AI_Builder_ENV frontend vite dev on port 5199 (5173 is held by an
# unrelated docker container 'rag-evaluation-frontend'). Backend /api proxy to 21555 is set in vite.config.
set -u
cd /home/ubuntu/AI_Builder_ENV/frontend || exit 1
PORT=5199
echo "node=$(node -v)  vite=$(ls node_modules/.bin/vite 2>/dev/null || echo MISSING)"
node -e "const p=require('./package.json'); console.log('dev-script:', p.scripts && p.scripts.dev)" 2>/dev/null

# stop any prior vite we own
pkill -f "vite.*--port $PORT" 2>/dev/null
sleep 1

LOG=/home/ubuntu/AI_Builder_ENV/frontend/vite.dev.log
: > "$LOG"
setsid nohup node_modules/.bin/vite --host 0.0.0.0 --port $PORT --strictPort >>"$LOG" 2>&1 < /dev/null &
disown
echo "VITE_PID=$!"

for i in $(seq 1 30); do
  code=$(curl -s -o /dev/null -m 2 -w '%{http_code}' http://127.0.0.1:$PORT/ 2>/dev/null || echo 000)
  if [ "$code" = "200" ]; then echo "VITE_UP after ${i}s code=$code"; break; fi
  sleep 1
done
echo "===== vite log tail ====="
tail -15 "$LOG"
echo "===== /api proxy check ====="
curl -s -o /dev/null -m 5 -w 'apikb=%{http_code}\n' "http://127.0.0.1:$PORT/api/kb/status"
