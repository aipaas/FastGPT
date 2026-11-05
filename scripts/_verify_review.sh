#!/usr/bin/env bash
# 代码 review（agent 检视）155 上线验证：任务族端点 + agent 预检 + 批量建任务跑一次 + 日志/报告落库
# 只读为主；会新建配置的任务在第 D 节，收尾第 H 节删除，不留脏数据。
set -u
cd /home/ubuntu/AI_Builder_ENV/backend || exit 1
PY=./.venv/bin/python
BASE=http://127.0.0.1:21555
TOK=$($PY - <<'PYEOF'
import sys
sys.path.insert(0, ".")
from app.auth import create_token
print(create_token("21554", "root", "杨锦浩", 60))
PYEOF
)
AUTH="Authorization: Bearer $TOK"

# 从 JSON 里按 "k1,k2=..." 取值，取不到的键跳过
jqx() { $PY -c '
import json,sys
keys=sys.argv[1].split(",")
data=json.load(sys.stdin)
out=[]
for k in keys:
    v=data
    ok=True
    for part in k.split("."):
        if isinstance(v, dict) and part in v:
            v=v[part]
        elif isinstance(v, list) and part.isdigit():
            if int(part) >= len(v):   # 空清单（本轮任务没出问题）不能让脚本当场挂掉
                ok = False
                break
            v=v[int(part)]
        else:
            ok=False
            break
    out.append("" if not ok else (json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else str(v)))
print(" | ".join(out))
' "$1"; }

echo "=== A. 任务列表（首访应补出 agent-builder 默认任务）+ 调度器 job 与图谱时间"
curl -s -H "$AUTH" "$BASE/api/review-scan/configs" | $PY -c '
import json,sys
rows=json.load(sys.stdin)
print("configs:", len(rows))
for r in rows:
    print(" -", r["id"], r["name"], "| repo=", r["repo_name"], "| enabled=", r["enabled"],
          "|", r["schedule_desc"], "| next=", r["next_run_time"], "| graph=", r["graph_updated_at"],
          "| snap=", r["snapshot_status"], "| last=", r["last_run_status"], r["last_run_time"],
          "| task=", (r.get("last_task") or {}).get("status"), (r.get("last_task") or {}).get("stage"))
'
echo "--- jobs（多任务 = 多 job，next_run_time 由调度器现取）"
curl -s -H "$AUTH" "$BASE/api/review-scan/jobs" | $PY -c '
import json,sys
for job in json.load(sys.stdin):
    print(job["id"], job["next_run_time"], job["trigger"])
'

echo
echo "=== B. 建任务的选仓来源 /repos：图谱已登记的仓在前，未建图谱的补在后"
curl -s -H "$AUTH" "$BASE/api/review-scan/repos" | $PY -c '
import json,sys
rows=json.load(sys.stdin)
print("repos:", len(rows))
for r in rows:
    print(" -", r["name"], "| branch=", r["branch"], "| graph_updated_at=", r["graph_updated_at"],
          "| has_graph=", r["has_graph"], "| snapshot=", r["snapshot_status"] or "-",
          "| in_kb=", r["in_kb"], "| commit=", (r["indexed_commit"] or "")[:8])
'

echo
echo "=== C. agent 配置读取（跟随本机登录）与一键探测（含登录态）"
curl -s -H "$AUTH" "$BASE/api/review-scan/agent" | jqx "tool,platform,executable,detected_path,permission_flag,timeout_seconds,concurrency"
echo "--- GET /agent/detect（只读：候选路径逐个 --version + 登录态冒烟）"
for TOOL in claude csc; do
  curl -s -H "$AUTH" "$BASE/api/review-scan/agent/detect?tool=$TOOL" | $PY -c '
import json,sys
d=json.load(sys.stdin)
login=d.get("login") or {}
print("tool=", d.get("tool"), "platform=", d.get("platform"), "recommended=", d.get("recommended"))
print("  login.ok=", login.get("ok"), "detail=", (login.get("detail") or "")[:160])
for c in d.get("candidates") or []:
    print("  ", c.get("source"), c.get("path"), "ok=", c.get("ok"),
          "version=", (c.get("version") or "")[:60], "error=", (c.get("error") or "")[:80])
'
done
echo "--- 平台入口（与 review-scan 旧入口读写同一行）"
curl -s -H "$AUTH" "$BASE/api/platform/agent" | jqx "tool,platform,detected_path,timeout_seconds,concurrency"
curl -s -H "$AUTH" "$BASE/api/platform/agent/detect?tool=claude" | jqx "tool,recommended,login"
echo "--- POST /agent/check（CLI 找得到吗 / 本机登录态跑得通吗；保留给脚本与外部）"
curl -s -X POST -H "$AUTH" "$BASE/api/review-scan/agent/check" | $PY -c '
import json,sys
d=json.load(sys.stdin)
print("installed=", d.get("installed"), "configured=", d.get("configured"), "reachable=", d.get("reachable"))
print("path=", d.get("path"))
print("detail:", (d.get("detail") or "").strip()[:600])
'
echo "--- 开放接口（只读探测；需在「平台设置」先生成 abk_ 密钥）"
if [ -n "$OPEN_API_KEY" ]; then
  curl -s -H "X-API-Key: $OPEN_API_KEY" "$BASE/api/open/agent" | jqx "tool,installed,detected_path,login"
  curl -s -H "X-API-Key: $OPEN_API_KEY" "$BASE/api/open/review/configs" | jqx "id,name,repo_name,scan_branch,enabled,agent_tool"
else
  echo "跳过：设置 OPEN_API_KEY=abk_... 后重跑本段（不要复用其他人的密钥）"
fi
echo "--- PUT /agent 原样回写：缺省字段不覆盖"
BEFORE=$(curl -s -H "$AUTH" "$BASE/api/review-scan/agent")
echo "$BEFORE" | jqx "tool,executable,detected_path,timeout_seconds"
curl -s -X PUT -H "$AUTH" -H 'Content-Type: application/json' \
  -d "$($PY -c 'import json,sys; d=json.load(sys.stdin); print(json.dumps({"tool": d["tool"], "executable": d["executable"], "timeout_seconds": d["timeout_seconds"]}))' <<<"$BEFORE")" \
  "$BASE/api/review-scan/agent" | jqx "tool,executable,detected_path,timeout_seconds"

echo
echo "=== D. 批量建任务：选两个还没建过任务的仓；重名落 skipped，不存在的仓落 failed"
# 先清上一轮可能残留的 VERIFY-* 配置（中途退出会把它们留在库里）
for OLD in $(curl -s -H "$AUTH" "$BASE/api/review-scan/configs" | $PY -c '
import json,sys
print(" ".join(str(r["id"]) for r in json.load(sys.stdin) if str(r["name"]).startswith("VERIFY-")))
'); do
  echo "pre-clean config $OLD"
  curl -s -o /dev/null -w "  DELETE -> HTTP %{http_code}\n" -X DELETE -H "$AUTH" \
    "$BASE/api/review-scan/configs/$OLD"
done
# 已有的（仓+分支）不能重复建：一任务一仓是后端约束，所以选仓要先排掉已被占用的组合
USED=$(curl -s -H "$AUTH" "$BASE/api/review-scan/configs" | $PY -c '
import json,sys
rows=json.load(sys.stdin)
print("|".join(r["repo_name"] + "::" + r["scan_branch"] for r in rows))
')
READY=$(curl -s -H "$AUTH" "$BASE/api/review-scan/repos" | $PY -c '
import json,sys
used=set(sys.argv[1].split("|")) if sys.argv[1] else set()
rows=[r for r in json.load(sys.stdin)
      if r["has_graph"] and (r["name"] + "::" + r["branch"]) not in used]
print(" ".join(r["name"] + "::" + r["branch"] for r in rows[:2]))
' "$USED")
set -- $READY
P1=${1:-}; P2=${2:-}
R1=${P1%%::*}; B1=${P1#*::}
R2=${P2%%::*}; B2=${P2#*::}
[ -z "$P1" ] && B1=""
[ -z "$P2" ] && B2=""
if [ -z "$R1" ]; then echo "所有已建图谱的仓都已有 review 任务，先清一轮再跑"; fi
echo "选仓：${R1:-无}/${B1:-?} 与 ${R2:-无}/${B2:-?}"
$PY -c '
import json,sys
r1, b1, r2, b2 = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
items = [
    {"name": "VERIFY-ab", "repo_name": r1, "scan_branch": b1, "enabled": True,
     "schedule_mode": "daily", "cron_hour": 3, "cron_minute": 0, "interval_minutes": 0,
     "include_submodule": True, "agent_tool": "claude", "agent_model": ""},
]
if r2:
    items.append({"name": "VERIFY-fc", "repo_name": r2, "scan_branch": b2, "enabled": False,
                  "schedule_mode": "interval", "cron_hour": 0, "cron_minute": 0, "interval_minutes": 120,
                  "include_submodule": False, "agent_tool": "claude", "agent_model": ""})
# 重名（已存在）+ 不存在的仓：分别落 skipped / failed
items.append({"name": "VERIFY-ab", "repo_name": r2 or r1, "scan_branch": b2 or b1})
items.append({"name": "VERIFY-bad", "repo_name": "nonexistent-repo", "scan_branch": "main"})
print(json.dumps({"items": items, "run_now": True}, ensure_ascii=False))
' "$R1" "$B1" "$R2" "$B2" > /tmp/review_batch.json
BATCH=$(curl -s -X POST -H "$AUTH" -H 'Content-Type: application/json' -d @/tmp/review_batch.json \
  "$BASE/api/review-scan/configs/batch")
echo "$BATCH" | jqx "created,skipped,failed,run_skipped"
CREATED_IDS=$(echo "$BATCH" | $PY -c '
import json,sys
print(" ".join(str(r["id"]) for r in json.load(sys.stdin).get("created") or []))
')
CID=$(echo "$CREATED_IDS" | cut -d' ' -f1)
TID=""
if [ -z "$CID" ]; then
  echo "本轮没建出任何配置，跳过 E~G"
else
  TID=$(curl -s -H "$AUTH" "$BASE/api/review-scan/tasks?config_id=$CID&limit=5" | $PY -c '
import json,sys
rows=json.load(sys.stdin)
print(rows[0]["id"] if rows else "")
')
fi
echo "created_ids=[$CREATED_IDS] 主查 config_id=$CID task_id=$TID"
echo "--- 同名再建一次应整批 skipped（任务名全局唯一）"
curl -s -X POST -H "$AUTH" -H 'Content-Type: application/json' -d @/tmp/review_batch.json \
  "$BASE/api/review-scan/configs/batch" | jqx "created,skipped"
echo "--- 多任务并存后：每仓一个 job（未启用的那条不挂 job）"
curl -s -H "$AUTH" "$BASE/api/review-scan/jobs" | $PY -c '
import json,sys
for job in json.load(sys.stdin):
    print(job["id"], job["next_run_time"], job["trigger"])
'

echo
echo "=== E. 任务执行与日志：轮询到终态，失败要给出可读原因（不许静默空报告）"
if [ -n "$TID" ]; then
  for i in $(seq 1 60); do
    LINE=$(curl -s -H "$AUTH" "$BASE/api/review-scan/tasks/$TID")
    echo "$LINE" | jqx "status,stage,progress,scanned_files,total_files,issue_count"
    case "$(echo "$LINE" | jqx "status")" in
      success|failed|cancelled|skipped) break ;;
    esac
    sleep 3
  done
  curl -s -H "$AUTH" "$BASE/api/review-scan/tasks/$TID" | $PY -c '
import json,sys
d=json.load(sys.stdin)
print("task_no=", d["task_no"], "| repo=", d["repo_name"], "| trigger=", d["trigger"],
      "| base..head=", (d.get("base_commit") or "")[:8], "..", (d.get("commit_hash") or "")[:8])
print("error_message:", (d.get("error_message") or "").strip()[:800])
print("graph_updated_at:", d.get("graph_updated_at"))
'
  echo "--- 日志增量读（第一次取到尾，第二次从新 offset 读应为空）"
  curl -s -H "$AUTH" "$BASE/api/review-scan/tasks/$TID/log?offset=0&limit=20" | $PY -c '
import json,sys
d=json.load(sys.stdin)
print("lines=", len(d["lines"]), "next offset=", d["offset"])
for ln in d["lines"][:8]:
    print("  ", ln.get("level"), (ln.get("message") or "")[:160])
' > /tmp/log1.txt 2>&1
  cat /tmp/log1.txt
  OFF=$(awk '/next offset=/{print $NF}' /tmp/log1.txt)
  curl -s -H "$AUTH" "$BASE/api/review-scan/tasks/$TID/log?offset=${OFF:-0}&limit=20" | $PY -c '
import json,sys
d=json.load(sys.stdin)
print("增量二读 lines=", len(d["lines"]), "offset=", d["offset"], "（应为 0）")
'
else
  echo "(未建出任务，跳过)"
fi

echo
echo "=== F. 报告口径：问题清单 / facets（issue_type 由 agent 自由填，无机械判据枚举）/ 导出"
# 拿一条“真有问题”的任务看报表口径：未配置鉴权时本轮新建的任务跑不到出报告那步，
# 但历史报告必须在新端点下仍然可读（facets 去折算、导出补仓名与 submodule 开关）。
FID=$(curl -s -H "$AUTH" "$BASE/api/review-scan/tasks?limit=50" | $PY -c '
import json,sys
cand=[t for t in json.load(sys.stdin) if int(t.get("issue_count") or 0) > 0]
print(cand[0]["id"] if cand else "")
')
echo "取数任务 id=$FID（本轮 task_id=$TID）"
for WHO in $FID $TID; do
  [ -n "$WHO" ] || continue
  echo "--- task $WHO"
  curl -s -H "$AUTH" "$BASE/api/review-scan/tasks/$WHO/issues?limit=2" | jqx "total,items.0.issue_type,items.0.confidence,items.0.surface_kind,items.0.code_location"
  curl -s -H "$AUTH" "$BASE/api/review-scan/tasks/$WHO/facets" | $PY -c '
import json,sys
d=json.load(sys.stdin)
for k in ("issue_types","severities","targets","surface_kinds","confidences"):
    print(k, [(i["value"], i["count"]) for i in d.get(k, [])])
'
  curl -s -H "$AUTH" "$BASE/api/review-scan/tasks/$WHO/export.json" | jqx "task.scope.repository_name,task.scope.include_submodule,task.agent,task.issue_total"
done

echo
echo "=== G. 调度改动即时重建 job：暂停 -> job 被摘；改每 2 分钟 -> interval job"
if [ -n "$CID" ]; then
curl -s -X POST -H "$AUTH" "$BASE/api/review-scan/configs/$CID/toggle?enabled=0" | jqx "enabled,next_run_time"
curl -s -H "$AUTH" "$BASE/api/review-scan/jobs" | $PY -c "
import json,sys
job='review_scan_$CID'
print(job, 'in jobs:', [j['id'] for j in json.load(sys.stdin)].count(job))
"
curl -s -X PUT -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"enabled":true,"schedule_mode":"interval","interval_minutes":2}' \
  "$BASE/api/review-scan/configs/$CID" | jqx "enabled,schedule_mode,interval_minutes,schedule_desc,next_run_time"
fi

echo
echo "=== H. 收尾：先取消还在跑的执行，再删本轮建的配置（历史任务保留，config_id 置空）"
for CID in $CREATED_IDS; do
curl -s -H "$AUTH" "$BASE/api/review-scan/tasks?config_id=$CID&limit=10" | $PY -c '
import json,sys
ACTIVE={"queued","running","preparing","diffing","matching","agent_reviewing","parsing"}
for t in json.load(sys.stdin):
    if t["status"] in ACTIVE:
        print(t["id"])
' | while read -r ACTIVE_ID; do
  echo "cancel task $ACTIVE_ID"
  curl -s -X POST -H "$AUTH" "$BASE/api/review-scan/tasks/$ACTIVE_ID/cancel" | jqx "success,status,stage"
  sleep 2
done
curl -s -o /dev/null -w "DELETE config $CID -> HTTP %{http_code}\n" -X DELETE -H "$AUTH" \
  "$BASE/api/review-scan/configs/$CID"
done
curl -s -H "$AUTH" "$BASE/api/review-scan/configs" | $PY -c '
import json,sys
print("remaining:", [(r["id"], r["name"]) for r in json.load(sys.stdin)])
'
