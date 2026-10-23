#!/usr/bin/env bash
set -u
cd /home/ubuntu/AI_Builder_ENV/frontend || exit 1
export PATH=/home/ubuntu/npm-global/bin:$PATH
# stop old vite
pkill -f 'vite' 2>/dev/null
sleep 2
setsid nohup npm run dev -- --host 0.0.0.0 --port 5173 >> /home/ubuntu/AI_Builder_ENV/frontend/vite.log 2>&1 < /dev/null &
disown
for i in $(seq 1 30); do
  if curl -s -o /dev/null http://127.0.0.1:5173/ 2>/dev/null; then
    echo "FRONTEND_UP after ${i}s"; break
  fi
  sleep 1
done
echo "vite pids=$(pgrep -f vite | tr '\n' ' ')"
tail -8 /home/ubuntu/AI_Builder_ENV/frontend/vite.log
