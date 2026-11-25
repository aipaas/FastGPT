#!/usr/bin/env bash
# 平台后端重启：优先走 systemd --user（Restart=on-failure、KillMode=process，mock 子进程不会被带走），
# 只有 unit 不存在或启动失败时才回退到旧的 setsid 托管方式。
#
# 注意：回退 setsid 是**降级**——后端脱离 systemd 后，kb analyze 的 transient scope
# 拿不到 PartOf=ai-builder-env.service，unit 级 MemoryMax 也不再生效。非必要不要走这条路。
set -u
cd /home/ubuntu/AI_Builder_ENV || exit 1
export PATH=/home/ubuntu/npm-global/bin:/usr/local/nodejs/bin:$PATH
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
echo "gitnexus: $(command -v gitnexus)"
echo "csc: $(command -v csc)"

old_pid="$(systemctl --user show -p MainPID --value ai-builder-env.service 2>/dev/null || echo 0)"

wait_up() {
  # 判定"新一轮起来了"要同时满足：MainPID 变了 + unit active + health 通。
  # 只看 health 会在旧进程优雅退出期间就返回 true（旧 uvicorn 还在应答请求）；
  # 反过来，旧进程退出慢于 25s 时又会把 systemd 正在等的重启误判成失败，
  # 进而 stop unit 回退 setsid——实测 2026-11-24 就是这样把后端踢出了 systemd。
  for i in $(seq 1 90); do
    pid="$(systemctl --user show -p MainPID --value ai-builder-env.service 2>/dev/null || echo 0)"
    if [ -n "$pid" ] && [ "$pid" != "0" ] && [ "$pid" != "$old_pid" ] \
       && [ "$(systemctl --user is-active ai-builder-env.service 2>/dev/null)" = "active" ] \
       && curl -s -o /dev/null -m 2 http://127.0.0.1:21555/api/health 2>/dev/null; then
      echo "BACKEND_UP after ${i}s (pid=$pid)"
      return 0
    fi
    sleep 1
  done
  return 1
}

wait_health() {
  for i in $(seq 1 25); do
    if curl -s -o /dev/null -m 2 http://127.0.0.1:21555/api/health 2>/dev/null; then
      echo "BACKEND_UP after ${i}s"
      return 0
    fi
    sleep 1
  done
  return 1
}

if systemctl --user cat ai-builder-env.service >/dev/null 2>&1; then
  echo "[restart] systemd --user restart ai-builder-env.service"
  systemctl --user restart ai-builder-env.service
  if wait_up; then
    systemctl --user is-active ai-builder-env.service
    echo "pid=$(pgrep -f 'uvicorn backend.app.main' | tr '\n' ' ')"
    systemctl --user status ai-builder-env.service --no-pager 2>/dev/null | head -12
    exit 0
  fi
  echo "[restart] systemd 启动后未就绪，回退 setsid（降级：后端将脱离 systemd）；下面是最近日志："
  journalctl --user -u ai-builder-env.service -n 30 --no-pager 2>/dev/null
  systemctl --user stop ai-builder-env.service >/dev/null 2>&1 || true
fi

echo "[restart] fallback: setsid detached uvicorn"
pkill -f 'uvicorn backend.app.main' 2>/dev/null
sleep 3
pkill -9 -f 'uvicorn backend.app.main' 2>/dev/null
sleep 1
setsid nohup backend/.venv/bin/uvicorn backend.app.main:app --host 0.0.0.0 --port 21555 >> backend/backend.log 2>&1 < /dev/null &
disown
wait_health || true
echo "pid=$(pgrep -f 'uvicorn backend.app.main' | tr '\n' ' ')"
tail -5 backend/backend.log
