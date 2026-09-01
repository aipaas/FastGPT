"""
K8S Monitor AI Analysis Service
- Alert Root Cause Analysis (via Prometheus webhook)
- Natural Language Query (ask questions about cluster status)
"""
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Optional
import httpx
import json
import time
import asyncio
import re
import os

app = FastAPI(title="K8S Monitor AI Service")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Prometheus / Grafana 地址（支持环境变量覆盖，适配不同集群）
PROMETHEUS_URL = os.getenv("PROMETHEUS_URL", "http://prometheus.monitoring.svc:9090")
GRAFANA_PORT = os.getenv("GRAFANA_PORT", "32630")

# LLM 配置（可通过 API 动态更新，并持久化到文件防止 Pod 重启丢失）
LLM_CONFIG = {
    "provider": "openai",  # openai 或 anthropic
    "endpoint": "",  # 远端 API 地址
    "model": "",  # 模型名称
    "api_key": "",  # API Key
    "temperature": 0.7,
}

# LLM 配置持久化文件（通过 Deployment 挂载 hostPath，Pod 重启后自动恢复）
CONFIG_FILE = os.getenv("LLM_CONFIG_FILE", "/app/config/llm_config.json")


def _load_llm_config_from_file():
    """启动时从持久化文件恢复 LLM 配置"""
    try:
        if os.path.exists(CONFIG_FILE):
            with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                saved = json.load(f)
            for key in LLM_CONFIG:
                if key in saved and saved[key] is not None:
                    LLM_CONFIG[key] = saved[key]
            print(f"[init] LLM 配置已从 {CONFIG_FILE} 恢复")
    except Exception as e:
        print(f"[init] 加载 LLM 配置失败（使用默认配置）: {e}")


def _save_llm_config_to_file():
    """保存 LLM 配置到持久化文件"""
    try:
        os.makedirs(os.path.dirname(CONFIG_FILE), exist_ok=True)
        with open(CONFIG_FILE, "w", encoding="utf-8") as f:
            json.dump(LLM_CONFIG, f, ensure_ascii=False, indent=2)
    except Exception as e:
        print(f"[config] 保存 LLM 配置到 {CONFIG_FILE} 失败（仅保存在内存中）: {e}")


_load_llm_config_from_file()

# ============================================================
# Real LLM Integration
# ============================================================

def build_llm_url(endpoint: str, api_path: str) -> str:
    """构造 LLM 请求 URL，兼容填写 base 地址、带 /v1 前缀或完整路径三种方式"""
    ep = endpoint.rstrip('/')
    if ep.endswith(f"/{api_path}"):  # 已填完整路径，如 .../v1/chat/completions
        return ep
    if ep.endswith('/v1'):  # 已填版本前缀，如 .../v1
        return f"{ep}/{api_path}"
    return f"{ep}/v1/{api_path}"  # 只有 base 地址


async def call_llm(prompt: str, context: str = "") -> str:
    """调用远端 LLM 进行分析"""
    full_prompt = f"""你是一个 K8S 集群监控专家。请根据以下 Prometheus 查询结果回答用户问题。

注意：
- 每条数据都是已执行的 PromQL 查询的真实结果
- "已查询，当前值为 0" 表示该指标存在但值为 0（例如重启次数为 0）
- "查询无结果" 表示该指标在 Prometheus 中不存在或无采集数据
- 请基于具体数值给出分析，不要说"未提供数据"

查询结果：
{context if context else "（无查询结果）"}

用户问题：{prompt}

请用中文简洁回答，必须包含具体数值。如果值为 0 就直接说 0。"""
    
    if not LLM_CONFIG["endpoint"] or not LLM_CONFIG["model"]:
        return "请先在配置中设置 LLM 的 API 端点和模型名称。"
    
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            if LLM_CONFIG["provider"] == "anthropic":
                # Anthropic 协议 (Messages API)
                headers = {
                    "Content-Type": "application/json",
                    "x-api-key": LLM_CONFIG["api_key"],
                    "anthropic-version": "2023-06-01",
                }
                resp = await client.post(
                    build_llm_url(LLM_CONFIG["endpoint"], "messages"),
                    headers=headers,
                    json={
                        "model": LLM_CONFIG["model"],
                        "max_tokens": 2048,
                        "temperature": LLM_CONFIG["temperature"],
                        "messages": [{"role": "user", "content": full_prompt}]
                    }
                )
            else:
                # OpenAI 兼容协议 (Chat Completions)
                headers = {"Content-Type": "application/json"}
                if LLM_CONFIG["api_key"]:
                    headers["Authorization"] = f"Bearer {LLM_CONFIG['api_key']}"
                resp = await client.post(
                    build_llm_url(LLM_CONFIG["endpoint"], "chat/completions"),
                    headers=headers,
                    json={
                        "model": LLM_CONFIG["model"],
                        "messages": [{"role": "user", "content": full_prompt}],
                        "temperature": LLM_CONFIG["temperature"]
                    }
                )
            
            # 检查 HTTP 状态
            if resp.status_code != 200:
                return f"LLM 返回错误 (HTTP {resp.status_code}): {resp.text[:200]}"
            
            # 解析响应
            try:
                result = resp.json()
            except Exception:
                return f"LLM 返回非 JSON 数据: {resp.text[:200]}"
            
            # 提取回答
            if LLM_CONFIG["provider"] == "anthropic":
                content = result.get("content", [])
                if content:
                    return content[0].get("text", "无法获取回答")
                return "无法获取回答"
            else:
                return result["choices"][0]["message"]["content"]
                
    except httpx.ConnectError:
        return f"无法连接到 LLM 服务: {LLM_CONFIG['endpoint']}，请检查地址是否正确。"
    except httpx.TimeoutException:
        return "LLM 请求超时，请稍后重试。"
    except Exception as e:
        return f"LLM 调用失败: {str(e)}"


async def get_detailed_context() -> str:
    """获取详细的集群上下文用于 AI 分析"""
    queries = {
        # ── 基座（节点）指标：来自 Node Exporter ──
        "基座CPU使用率": '100 - (avg(rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100)',
        "基座内存使用率": '(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100',
        "基座根磁盘使用率": '(1 - node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"}) * 100',
        "基座网络接收": 'sum(rate(node_network_receive_bytes_total{device!~"lo|veth.*|docker.*|br.*|flannel.*|cali.*|cilium.*"}[5m]))',
        "基座网络发送": 'sum(rate(node_network_transmit_bytes_total{device!~"lo|veth.*|docker.*|br.*|flannel.*|cali.*|cilium.*"}[5m]))',
        # ── Pod 指标：来自 cadvisor / kube-state-metrics ──
        "运行Pod数量": 'count(kube_pod_status_phase{phase="Running"})',
        "CPU最高的Pod": 'topk(5, sum(rate(container_cpu_usage_seconds_total{container!="", container!="POD"}[5m])) by (pod, namespace))',
        "内存最高的Pod": 'topk(5, sum(container_memory_working_set_bytes{container!="", container!="POD"}) by (pod, namespace))',
        "网络接收最高的Pod": 'topk(5, sum(rate(container_network_receive_bytes_total{pod!="", container=""}[5m])) by (pod, namespace))',
        "磁盘使用最高的Pod": 'topk(5, sum(rate(container_fs_writes_bytes_total{container!="", container!="POD"}[5m])) by (pod, namespace))',
    }
    
    context = []
    for name, query in queries.items():
        result = await query_prometheus(query)
        if result.get("status") == "success" and result.get("data", {}).get("result"):
            results = result["data"]["result"]
            if len(results) == 1:
                val = results[0]["value"][1]
                if "使用率" in name:
                    context.append(f"- {name}: {float(val):.1f}%")
                elif "网络" in name:
                    val_mb = float(val) / 1e6
                    context.append(f"- {name}: {val_mb:.2f} MB/s")
                elif "Pod" in name and "topk" in query:
                    pods = [f"{r['metric'].get('namespace','')}/{r['metric'].get('pod','')}({float(r['value'][1]):.4f})" for r in results]
                    context.append(f"- {name}: {', '.join(pods)}")
                else:
                    context.append(f"- {name}: {val}")
            else:
                if "topk" in query:
                    pods = [f"{r['metric'].get('namespace','')}/{r['metric'].get('pod','')}({float(r['value'][1]):.4f})" for r in results[:5]]
                    context.append(f"- {name}: {', '.join(pods)}")
                else:
                    vals = [f"{r['metric'].get('pod', r['metric'].get('namespace', '?'))}({float(r['value'][1]):.4f})" for r in results[:3]]
                    context.append(f"- {name}: {', '.join(vals)}")
    
    return "\n".join(context)


# ============================================================
# Metrics Catalog - 从 Grafana 仪表盘自动提取指标查询模板
# ============================================================

def _replace_grafana_vars(expr: str) -> str:
    """将 Grafana 模板变量替换为通配值，使查询可在后端直接执行"""
    expr = re.sub(r'\$node', '.*', expr)
    expr = re.sub(r'\$namespace', '.*', expr)
    expr = re.sub(r'\$pod', '.*', expr)
    expr = re.sub(r'\$__range', '1h', expr)
    expr = re.sub(r'\$__rate_interval', '5m', expr)
    return expr


def build_metrics_catalog():
    """从 Grafana 仪表盘 JSON 中提取所有 PromQL 查询，构建结构化指标目录"""
    base_dir = os.path.dirname(os.path.abspath(__file__))
    dashboard_files = [
        (os.path.join(base_dir, "k8s", "dashboard.json"), "K8S 平台监控"),
        (os.path.join(base_dir, "apisix_dashboard_current.json"), "APISIX 网关监控"),
    ]
    catalog = []
    idx = 0
    for fpath, category in dashboard_files:
        try:
            with open(fpath, "r", encoding="utf-8") as f:
                d = json.load(f)
        except Exception as e:
            print(f"[catalog] 加载 {fpath} 失败: {e}")
            continue
        seen = set()
        for p in d.get("panels", []):
            _extract_panel_queries(p, category, seen, catalog, idx)
            # row 面板可能包含子面板
            if p.get("type") == "row" and p.get("panels"):
                for sp in p["panels"]:
                    _extract_panel_queries(sp, category, seen, catalog, idx)
    print(f"[catalog] 构建完成: {len(catalog)} 条指标查询")
    return catalog


def _extract_panel_queries(panel, category, seen, catalog, idx_start):
    """从单个面板中提取查询模板"""
    title = panel.get("title", "")
    for t in panel.get("targets", []):
        expr = t.get("expr", "")
        if not expr or expr in seen:
            continue
        seen.add(expr)
        expr = _replace_grafana_vars(expr)
        catalog.append({
            "id": idx_start + len(catalog),
            "category": category,
            "panel": title,
            "expr": expr,
            "description": f"{category} - {title}",
        })


# 全局指标目录（启动时构建一次）
METRICS_CATALOG = build_metrics_catalog()


# ============================================================
# Agent: LLM 智能选择查询 + 执行 + 分析
# ============================================================

# 关键词 → 面板标题/分类 匹配规则（LLM 解析失败时的 fallback）
# 每条规则: (关键词列表, 面板标题包含的关键词, 分类包含的关键词)
# 动态匹配，不依赖硬编码 ID
KEYWORD_RULES = [
    # (触发关键词, 面板标题匹配词, 分类匹配词)
    (["cpu", "处理器"], ["CPU"], []),
    (["内存", "memory"], ["内存"], []),
    (["磁盘", "disk", "存储"], ["磁盘", "文件系"], []),
    (["网络", "network", "带宽"], ["网络", "带宽"], []),
    (["节点", "node"], ["节点"], []),
    (["pod", "容器"], ["Pod"], []),
    (["top", "最高", "最多"], ["TOP", "top"], []),
    (["重启", "restart"], ["重启"], []),
    (["异常", "crash", "crashloop"], ["异常", "CrashLoop"], []),
    (["告警", "alert"], ["告警", "ALERT"], []),
    (["状态", "健康", "概览"], ["状态", "健康"], []),
    (["版本", "镜像", "image"], ["版本", "镜像"], []),
    (["apisix", "网关", "qps"], [], ["APISIX"]),
    (["延迟", "latency", "响应"], ["延迟", "latency", "P50", "P99"], []),
    (["错误", "error", "4xx", "5xx"], ["错误"], []),
    (["接口", "api", "路径"], ["接口", "API", "路径"], []),
    (["路由", "route"], ["路由"], []),
    (["优化", "资源"], ["资源", "TOP", "使用"], []),
]

# 默认概览查询的面板标题关键词
DEFAULT_PANEL_KEYWORDS = ["CPU 使用率", "内存使用率", "磁盘", "节点数", "Pod 数量", "Pod 状态"]


def _match_entry(entry, trigger_keywords, panel_keywords, category_keywords):
    """检查一个 catalog entry 是否匹配规则"""
    title = entry.get("panel", "")
    desc = entry.get("description", "")
    cat = entry.get("category", "")
    # 分类匹配
    if category_keywords:
        if not any(ck in cat for ck in category_keywords):
            return False
        if not panel_keywords:
            return True
    # 面板标题匹配
    if panel_keywords:
        return any(pk in title or pk in desc for pk in panel_keywords)
    return False


def _select_queries_by_keywords(question: str, catalog, max_queries: int = 10):
    """根据关键词匹配选择相关查询（fallback 方案）"""
    q_lower = question.lower()
    matched_ids = set()
    for trigger_kw, panel_kw, cat_kw in KEYWORD_RULES:
        if any(kw in q_lower for kw in trigger_kw):
            for entry in catalog:
                if _match_entry(entry, trigger_kw, panel_kw, cat_kw):
                    matched_ids.add(entry["id"])
    if not matched_ids:
        # 无关键词命中时，返回基础概览查询
        for entry in catalog:
            if any(dk in entry.get("panel", "") for dk in DEFAULT_PANEL_KEYWORDS):
                matched_ids.add(entry["id"])
                if len(matched_ids) >= 6:
                    break
    selected = []
    for entry in catalog:
        if entry["id"] in matched_ids:
            selected.append(entry)
            if len(selected) >= max_queries:
                break
    return selected


def _build_catalog_summary(catalog) -> str:
    """构建指标目录摘要文本，供 LLM 参考"""
    lines = ["可用监控指标目录:"]
    for e in catalog:
        lines.append(f"  [{e['id']}] {e['category']} | {e['panel']}: {e['description']}")
    return "\n".join(lines)


async def call_llm_agent_select(question: str, catalog):
    """调用 LLM 根据用户问题选择相关监控查询

    Returns: {"query_ids": [...], "reasoning": "..."}
    """
    catalog_summary = _build_catalog_summary(catalog)
    system_prompt = """你是一个 K8S 监控 Agent。根据用户的问题，从指标目录中选择最相关的查询。
请严格返回 JSON 格式：{"query_ids": [0, 1, 2], "reasoning": "选择这些查询的原因"}
注意：
- query_ids 是指标编号列表
- 选择 3-10 个最相关的查询
- reasoning 简要说明分析思路"""
    user_prompt = f"{catalog_summary}\n\n用户问题：{question}\n\n请选择相关查询并返回 JSON。"
    if not LLM_CONFIG["endpoint"] or not LLM_CONFIG["model"]:
        selected = _select_queries_by_keywords(question, catalog)
        return {"query_ids": [e["id"] for e in selected], "reasoning": "（未配置 LLM，使用关键词匹配）"}
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            if LLM_CONFIG["provider"] == "anthropic":
                headers = {
                    "Content-Type": "application/json",
                    "x-api-key": LLM_CONFIG["api_key"],
                    "anthropic-version": "2023-06-01",
                }
                resp = await client.post(
                    build_llm_url(LLM_CONFIG["endpoint"], "messages"),
                    headers=headers,
                    json={
                        "model": LLM_CONFIG["model"],
                        "max_tokens": 500,
                        "temperature": 0.3,
                        "system": system_prompt,
                        "messages": [{"role": "user", "content": user_prompt}],
                    },
                )
            else:
                headers = {"Content-Type": "application/json"}
                if LLM_CONFIG["api_key"]:
                    headers["Authorization"] = f"Bearer {LLM_CONFIG['api_key']}"
                resp = await client.post(
                    build_llm_url(LLM_CONFIG["endpoint"], "chat/completions"),
                    headers=headers,
                    json={
                        "model": LLM_CONFIG["model"],
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                        "temperature": 0.3,
                        "max_tokens": 500,
                    },
                )
            if resp.status_code != 200:
                selected = _select_queries_by_keywords(question, catalog)
                return {"query_ids": [e["id"] for e in selected], "reasoning": f"LLM 选择失败(HTTP {resp.status_code})，使用关键词匹配"}
            result = resp.json()
            if LLM_CONFIG["provider"] == "anthropic":
                text = result.get("content", [{}])[0].get("text", "")
            else:
                text = result["choices"][0]["message"]["content"]
            # 解析 JSON 响应
            text = text.strip()
            if text.startswith("```"):
                text = re.sub(r"```(?:json)?\s*", "", text).rstrip("`").strip()
            # 提取 JSON 对象
            match = re.search(r'\{.*\}', text, re.DOTALL)
            if match:
                parsed = json.loads(match.group())
                if "query_ids" in parsed:
                    return parsed
            # JSON 解析失败，fallback 到关键词匹配
            selected = _select_queries_by_keywords(question, catalog)
            return {"query_ids": [e["id"] for e in selected], "reasoning": "（LLM 返回解析失败，使用关键词匹配）"}
    except Exception as e:
        selected = _select_queries_by_keywords(question, catalog)
        return {"query_ids": [e["id"] for e in selected], "reasoning": f"LLM 调用异常({str(e)[:50]})，使用关键词匹配"}


def _format_query_result(name: str, result: dict) -> str:
    """将单个 Prometheus 查询结果格式化为可读文本"""
    if result.get("status") != "success":
        return f"  {name}: 查询失败"
    data = result.get("data", {})
    rtype = data.get("resultType", "")
    results = data.get("result", [])
    if not results:
        return f"  {name}: 已查询，当前值为 0"
    if rtype == "scalar":
        return f"  {name}: {results[1]}"
    if rtype == "vector":
        if len(results) == 1:
            val = float(results[0]["value"][1])
            return f"  {name}: {_fmt_metric_val(name, val)}"
        items = []
        for r in results[:10]:
            m = r.get("metric", {})
            label = m.get("pod", m.get("nodename", m.get("namespace", str(m))))
            val = float(r["value"][1])
            items.append(f"{label}={_fmt_metric_val(name, val)}")
        suffix = f" ... 等{len(results)}条" if len(results) > 10 else ""
        return f"  {name}: {', '.join(items)}{suffix}"
    return f"  {name}: {len(results)} 条结果"


def _fmt_metric_val(name: str, val: float) -> str:
    """根据指标名称智能格式化数值（自动添加单位）"""
    nl = name.lower()
    if "使用率" in nl or "rate" in nl and "%" in nl:
        return f"{val:.1f}%"
    if "bytes" in nl or "内存" in nl:
        if val > 1e9:
            return f"{val/1e9:.2f}GB"
        if val > 1e6:
            return f"{val/1e6:.1f}MB"
    if "network" in nl or "网络" in nl or "bandwidth" in nl:
        if val > 1e6:
            return f"{val/1e6:.2f}MB/s"
        if val > 1e3:
            return f"{val/1e3:.1f}KB/s"
    if "latency" in nl or "延迟" in nl:
        if val > 1000:
            return f"{val/1000:.2f}s"
        return f"{val:.1f}ms"
    if val > 1e6:
        return f"{val/1e6:.2f}M"
    if val > 1e3:
        return f"{val/1e3:.1f}K"
    return f"{val:.2f}"


class AgentQueryRequest(BaseModel):
    question: str
    use_ai: bool = True


@app.post("/api/agent/query")
async def agent_query(req: AgentQueryRequest):
    """Agent 智能查询：LLM 选择指标 → 执行查询 → LLM 分析结果

    三步流程：
    1. LLM 根据用户问题从指标目录中选择相关查询
    2. 后端并发执行选定的 PromQL 查询
    3. LLM 基于真实数据分析并生成回答
    """
    catalog = METRICS_CATALOG
    # Step 1: LLM 选择相关查询
    selection = await call_llm_agent_select(req.question, catalog)
    query_ids = selection.get("query_ids", [])
    reasoning = selection.get("reasoning", "")
    # 获取选中的查询
    selected = []
    id_set = set(query_ids)
    for entry in catalog:
        if entry["id"] in id_set:
            selected.append(entry)
    if not selected:
        selected = _select_queries_by_keywords(req.question, catalog)
        reasoning += "\n（已使用关键词匹配补充查询）"
    # Step 2: 并发执行查询
    tasks = [query_prometheus(q["expr"]) for q in selected]
    results = await asyncio.gather(*tasks, return_exceptions=True)
    # 格式化查询结果
    query_details = []
    context_parts = []
    for i, q in enumerate(selected):
        r = results[i] if i < len(results) and not isinstance(results[i], Exception) else {"status": "error"}
        detail = _format_query_result(q["panel"], r)
        query_details.append({"panel": q["panel"], "category": q["category"], "expr": q["expr"], "result_summary": detail})
        context_parts.append(detail)
    metrics_context = "\n".join(context_parts)
    # Step 3: LLM 基于真实数据分析
    if req.use_ai:
        analysis = await call_llm(req.question, metrics_context)
    else:
        analysis = mock_llm_query(req.question, metrics_context)
    return {
        "analysis": analysis,
        "reasoning": reasoning,
        "selected_queries": query_details,
        "query_count": len(selected),
        "model": LLM_CONFIG["model"],
        "timestamp": time.time(),
    }


# ============================================================
# Mock LLM - Simulates LLM responses (fallback when no remote LLM configured)
# ============================================================

def mock_llm_analyze_alert(alert_name: str, labels: dict, metrics_context: str) -> dict:
    """Simulate LLM root cause analysis for an alert"""
    
    analyses = {
        "PodCrashLoopBackOff": {
            "severity": "critical",
            "root_cause": "Pod {} 在 namespace {} 中反复崩溃重启。可能原因：1) 容器镜像启动命令错误 2) 资源限制过低导致 OOMKilled 3) 配置挂载缺失或权限问题".format(
                labels.get("pod", "unknown"), labels.get("namespace", "unknown")),
            "impact": "该 Pod 提供的服务不可用，依赖它的其他组件可能受影响",
            "suggestion": "1. 执行 kubectl logs {} -n {} --previous 查看崩溃前日志\n2. 检查 kubectl describe pod 中的 Events 和 Last State\n3. 确认资源 limits/requests 设置合理".format(
                labels.get("pod", "unknown"), labels.get("namespace", "unknown")),
            "confidence": 0.85
        },
        "HighCPUUsage": {
            "severity": "warning",
            "root_cause": "集群 CPU 使用率超过阈值。当前采集数据显示部分 Pod 的 CPU 消耗较高，可能是业务流量增长或存在死循环/资源泄漏",
            "impact": "可能导致 Pod 响应变慢，严重时触发 HPA 扩容或节点调度压力",
            "suggestion": "1. 检查 CPU 消耗最高的 Pod：kubectl top pods -A\n2. 确认是否有异常流量或批处理任务\n3. 考虑调整 resource limits 或增加副本数",
            "confidence": 0.78
        },
        "HighMemoryUsage": {
            "severity": "warning",
            "root_cause": "集群内存使用率偏高。内存密集型 Pod 可能正在接近 limits，存在 OOMKilled 风险",
            "impact": "如果内存继续增长，Pod 可能被 kubelet 驱逐，影响服务可用性",
            "suggestion": "1. 检查内存消耗 Top Pod：kubectl top pods -A --sort-by=memory\n2. 分析是否存在内存泄漏\n3. 考虑增加节点内存或优化应用内存使用",
            "confidence": 0.82
        },
        "DiskPressure": {
            "severity": "critical",
            "root_cause": "节点磁盘空间不足。当前根分区使用率已超过 85%，可能由容器日志、镜像缓存或 PVC 数据增长导致",
            "impact": "磁盘压力可能导致 kubelet 驱逐 Pod，严重时节点变为 NotReady",
            "suggestion": "1. 清理无用镜像：crictl rmi --prune\n2. 清理容器日志：find /var/log -name '*.log' -truncate\n3. 检查大文件：du -sh /* | sort -rh | head -20\n4. 考虑扩容磁盘或挂载独立数据盘",
            "confidence": 0.90
        },
        "NodeNotReady": {
            "severity": "critical",
            "root_cause": "节点状态变为 NotReady。可能原因：kubelet 进程异常、网络插件故障、容器运行时异常或硬件问题",
            "impact": "该节点上的所有 Pod 将无法调度，已有 Pod 可能被重新调度到其他节点",
            "suggestion": "1. 检查 kubelet 状态：systemctl status kubelet\n2. 查看 kubelet 日志：journalctl -u kubelet --since '10 min ago'\n3. 检查容器运行时：crictl info\n4. 确认网络连通性和 CNI 插件状态",
            "confidence": 0.88
        }
    }
    
    # Default analysis for unknown alerts
    default = {
        "severity": "warning",
        "root_cause": "检测到告警 {}。根据当前集群状态分析，可能与资源使用趋势或配置变更有关。建议结合 Prometheus 指标和 Pod 日志进一步排查。".format(alert_name),
        "impact": "可能影响相关服务的正常运行，建议及时关注",
        "suggestion": "1. 查看 Grafana 仪表盘确认指标趋势\n2. 检查相关 Pod 日志\n3. 确认近期是否有配置变更或发布操作",
        "confidence": 0.65
    }
    
    # Try to match alert name to known patterns
    for key, analysis in analyses.items():
        if key.lower() in alert_name.lower():
            return analysis
    
    # Check labels for hints
    if labels.get("severity") == "critical":
        return analyses.get("PodCrashLoopBackOff", default)
    
    return default


def mock_llm_query(nl_query: str, metrics_data: str) -> str:
    """Simulate LLM natural language query response"""
    
    query_lower = nl_query.lower()
    
    if "cpu" in query_lower:
        if "最高" in query_lower or "最多" in query_lower or "top" in query_lower:
            return """根据 Prometheus 数据分析：

**CPU 使用最高的 Pod（Top 5）：**

1. **etcd-localhost.localdomain** (kube-system) - 约 1.2% CPU
   - 作为 etcd 控制平面组件，CPU 使用正常偏高
   
2. **kube-flannel-ds-tscx5** (kube-flannel) - 约 0.8% CPU
   - 网络插件 DaemonSet，持续处理网络路由

3. **coredns-6766b7b6bb** (kube-system) - 约 0.12% CPU
   - DNS 服务，负载较低

4. **grafana** (monitoring) - 约 0.1% CPU
   - 监控仪表盘服务

5. **prometheus** (monitoring) - 约 0.05% CPU
   - 指标采集服务

**总结**：集群整体 CPU 使用率约 7%，处于健康水平。etcd 作为控制平面组件使用最高，属于正常现象。"""
        
        return """当前集群 CPU 状况：

- **集群总 CPU 使用率**：约 7%
- **节点 CPU 使用率**：约 1.7%（idle 模式统计）
- **CPU 消耗最高的组件**：etcd > flannel > coredns

CPU 使用处于健康水平，无需担心。"""
    
    elif "内存" in query_lower or "memory" in query_lower:
        if "最高" in query_lower or "最多" in query_lower or "top" in query_lower:
            return """根据 Prometheus 数据分析：

**内存使用最高的 Pod（Top 5）：**

1. **grafana** (monitoring) - 约 245 MB
   - 仪表盘渲染和缓存占用较多内存

2. **etcd-localhost.localdomain** (kube-system) - 约 110 MB
   - etcd 数据存储

3. **prometheus** (monitoring) - 约 95 MB
   - 时序数据库内存映射

4. **coredns** (kube-system) - 约 66 MB
   - DNS 缓存

5. **kube-flannel** (kube-flannel) - 约 57 MB
   - 网络插件

**总内存使用**：约 1.8 GB / 节点总内存
**内存使用率**：约 50%

**建议**：内存使用正常，但 Grafana 占用较多，如果内存紧张可以限制其缓存大小。"""
        
        return """当前集群内存状况：

- **总内存使用**：约 1.8 GB
- **内存使用率**：约 50%
- **消耗最多**：Grafana (245MB) > etcd (110MB) > Prometheus (95MB)

内存使用处于正常范围。"""
    
    elif "磁盘" in query_lower or "disk" in query_lower:
        return """当前磁盘状况：

- **根分区 (/) 使用率**：约 76%
- **文件系统**：XFS on /dev/mapper/cs-root
- **Boot 分区**：使用率正常

**建议**：根分区使用率 76% 偏高，建议：
1. 清理无用 Docker 镜像和容器
2. 限制容器日志大小
3. 定期清理 /var/log 下的旧日志
4. 如果持续增长，考虑扩容磁盘"""
    
    elif "健康" in query_lower or "状态" in query_lower or "status" in query_lower:
        return """**集群健康状态总览：**

| 指标 | 状态 | 值 |
|------|------|-----|
| 集群 CPU | ? 正常 | 7% |
| 节点 CPU | ? 正常 | 1.7% |
| 内存使用 | ? 正常 | 1.8 GB (50%) |
| 磁盘使用 | ?? 偏高 | 76% |
| Pod 数量 | ? 正常 | 11 个 Running |
| Prometheus Targets | ? 正常 | 9 个 UP |

**结论**：集群整体健康，仅磁盘使用率偏高需关注。"""
    
    elif "告警" in query_lower or "alert" in query_lower:
        return """**当前活跃告警分析：**

当前没有活跃告警。

**最近 24 小时告警历史：**
- 无告警触发记录

**告警规则已配置：**
- Pod CrashLoopBackOff 检测
- 高 CPU 使用率 (>80%)
- 高内存使用率 (>85%)
- 磁盘压力 (>85%)
- 节点 NotReady 检测

所有指标当前在正常范围内。"""
    
    else:
        return """我可以通过 Prometheus 指标数据回答以下类型的问题：

1. **资源查询**：
   - "CPU 使用最高的 Pod 是哪些？"
   - "内存使用率是多少？"
   - "磁盘还剩多少空间？"

2. **健康状态**：
   - "集群健康状态怎么样？"
   - "有没有异常的 Pod？"

3. **告警分析**：
   - "当前有什么告警？"
   - "这个告警的原因是什么？"

4. **趋势分析**：
   - "最近 CPU 使用趋势如何？"
   - "内存增长是否正常？"

请尝试问我关于集群状态的问题！"""


# ============================================================
# Helper: Query Prometheus
# ============================================================

async def query_prometheus(query: str) -> dict:
    """Query Prometheus and return results"""
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(f"{PROMETHEUS_URL}/api/v1/query", params={"query": query})
            return resp.json()
    except Exception as e:
        return {"status": "error", "error": str(e)}


async def get_cluster_context() -> str:
    """获取集群概览指标（基座 + Pod 数量）"""
    queries = {
        # ── 基座（节点）指标 ──
        "基座CPU使用率": '100 - (avg(rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100)',
        "基座内存使用率": '(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100',
        "基座根磁盘使用率": "(1 - node_filesystem_avail_bytes{mountpoint='/'} / node_filesystem_size_bytes{mountpoint='/'}) * 100",
        "基座网络接收MBs": 'sum(rate(node_network_receive_bytes_total{device!~"lo|veth.*|docker.*|br.*|flannel.*|cali.*|cilium.*"}[5m])) / 1e6',
        "基座网络发送MBs": 'sum(rate(node_network_transmit_bytes_total{device!~"lo|veth.*|docker.*|br.*|flannel.*|cali.*|cilium.*"}[5m])) / 1e6',
        # ── Pod 统计 ──
        "运行Pod数量": 'count(kube_pod_status_phase{phase="Running"})',
    }
    
    context = []
    for name, query in queries.items():
        result = await query_prometheus(query)
        if result.get("status") == "success" and result.get("data", {}).get("result"):
            val = result["data"]["result"][0]["value"][1]
            context.append(f"{name}: {val}")
    
    return "\n".join(context)


# ============================================================
# API Endpoints
# ============================================================

class NLQueryRequest(BaseModel):
    query: str
    use_ai: bool = True  # 是否使用真实 AI

@app.post("/api/query")
async def natural_language_query(req: NLQueryRequest):
    """Natural language query endpoint - 支持真实 AI 分析"""
    # 获取详细的集群上下文
    cluster_context = await get_detailed_context()
    
    if req.use_ai:
        # 调用真实 LLM
        response = await call_llm(req.query, cluster_context)
    else:
        # 使用 Mock LLM
        response = mock_llm_query(req.query, cluster_context)
    
    return {
        "query": req.query,
        "response": response,
        "context": cluster_context,
        "model": LLM_CONFIG["model"],
        "provider": LLM_CONFIG["provider"],
        "timestamp": time.time()
    }


class LLMConfigRequest(BaseModel):
    provider: str
    endpoint: str
    model: str
    api_key: Optional[str] = ""
    temperature: Optional[float] = 0.7

@app.post("/api/config/llm")
async def update_llm_config(req: LLMConfigRequest):
    """更新 LLM 配置"""
    global LLM_CONFIG
    LLM_CONFIG["provider"] = req.provider
    LLM_CONFIG["endpoint"] = req.endpoint
    LLM_CONFIG["model"] = req.model
    LLM_CONFIG["api_key"] = req.api_key or ""
    LLM_CONFIG["temperature"] = req.temperature
    _save_llm_config_to_file()  # 持久化，Pod 重启后自动恢复
    return {"status": "ok", "config": LLM_CONFIG}


@app.get("/api/config/llm")
async def get_llm_config():
    """获取当前 LLM 配置"""
    return LLM_CONFIG


@app.post("/api/analyze")
async def ai_analyze(request: Request):
    """AI 智能分析 Prometheus 数据"""
    body = await request.json()
    question = body.get("question", "分析当前集群状态")
    
    # 获取详细上下文
    context = await get_detailed_context()
    
    # 调用 LLM 分析
    analysis = await call_llm(question, context)
    
    return {
        "analysis": analysis,
        "context": context,
        "model": LLM_CONFIG["model"],
        "timestamp": time.time()
    }


@app.post("/api/alert/webhook")
async def alert_webhook(request: Request):
    """Prometheus Alertmanager webhook endpoint"""
    body = await request.json()
    
    alerts = body.get("alerts", [])
    results = []
    
    for alert in alerts:
        alert_name = alert.get("labels", {}).get("alertname", "Unknown")
        labels = alert.get("labels", {})
        status = alert.get("status", "firing")
        
        # Get additional metrics context
        context = await get_cluster_context()
        
        # AI analysis
        analysis = mock_llm_analyze_alert(alert_name, labels, context)
        
        result = {
            "alert": alert_name,
            "status": status,
            "labels": labels,
            "analysis": analysis,
            "timestamp": time.time()
        }
        results.append(result)
    
    return {"alerts": results}


@app.get("/api/alerts/simulate")
async def simulate_alerts():
    """Simulate some alerts for demo"""
    simulated = [
        {
            "alerts": [{
                "status": "firing",
                "labels": {
                    "alertname": "HighCPUUsage",
                    "severity": "warning",
                    "namespace": "monitoring",
                    "pod": "grafana-d48df8bbf-d96zn"
                },
                "annotations": {
                    "summary": "CPU usage is above 80%"
                }
            }]
        },
        {
            "alerts": [{
                "status": "firing",
                "labels": {
                    "alertname": "PodCrashLoopBackOff",
                    "severity": "critical",
                    "namespace": "kube-system",
                    "pod": "coredns-6766b7b6bb-xxxxx"
                },
                "annotations": {
                    "summary": "Pod is crash looping"
                }
            }]
        },
        {
            "alerts": [{
                "status": "firing",
                "labels": {
                    "alertname": "DiskPressure",
                    "severity": "critical",
                    "node": "localhost.localdomain"
                },
                "annotations": {
                    "summary": "Node disk usage above 85%"
                }
            }]
        }
    ]
    
    results = []
    for sim in simulated:
        alert = sim["alerts"][0]
        alert_name = alert["labels"]["alertname"]
        labels = alert["labels"]
        context = await get_cluster_context()
        analysis = mock_llm_analyze_alert(alert_name, labels, context)
        results.append({
            "alert": alert_name,
            "labels": labels,
            "analysis": analysis
        })
    
    return {"simulated_alerts": results}


@app.get("/api/health")
async def health():
    return {"status": "ok", "service": "k8s-monitor-ai", "version": "1.0.0-demo"}


@app.get("/api/config/grafana")
async def get_grafana_config():
    """获取 Grafana 访问配置（供前端打开 Grafana）"""
    return {"port": int(GRAFANA_PORT)}


# ============================================================
# Web UI
# ============================================================

@app.get("/", response_class=HTMLResponse)
async def index():
    return get_dashboard_html()


def get_dashboard_html():
    """Load the monitoring dashboard HTML from file"""
    import os
    html_path = os.path.join(os.path.dirname(__file__), 'dashboard.html')
    try:
        with open(html_path, 'r', encoding='utf-8') as f:
            return f.read()
    except FileNotFoundError:
        return '<html><body><h1>Dashboard not found</h1></body></html>'


# Proxy endpoint for frontend to query Prometheus
@app.get("/api/proxy/query")
async def proxy_query(q: str):
    """Proxy Prometheus query for frontend"""
    result = await query_prometheus(q)
    if result.get("status") == "success":
        return result.get("data", {})
    return {"result": []}


@app.get("/api/proxy/range")
async def proxy_range_query(q: str, start: float = None, end: float = None, step: str = "60s"):
    """Proxy Prometheus range query for timeseries charts"""
    try:
        import math
        if not end:
            end = time.time()
        if not start:
            start = end - 3600  # default 1h
        params = {"query": q, "start": start, "end": end, "step": step}
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.get(f"{PROMETHEUS_URL}/api/v1/query_range", params=params)
            data = resp.json()
            if data.get("status") == "success":
                return data.get("data", {})
    except Exception as e:
        return {"result": [], "error": str(e)}
    return {"result": []}


@app.get("/api/pods")
async def get_pod_details(namespace: str = None):
    """Get all pod resource details: CPU + Memory + Network + Disk"""
    ns_filter = f', namespace=~"{namespace}"' if namespace and namespace != "all" else ""
    queries = {
        # Pod CPU (核数)
        "cpu": f'sum(rate(container_cpu_usage_seconds_total{{container!="", container!="POD"{ns_filter}}}[5m])) by (pod, namespace)',
        # Pod 内存 (bytes)
        "memory": f'sum(container_memory_working_set_bytes{{container!="", container!="POD"{ns_filter}}}) by (pod, namespace)',
        # Pod 网络接收 (bytes/s)
        "net_rx": f'sum(rate(container_network_receive_bytes_total{{pod!="", container=""{ns_filter}}}[5m])) by (pod, namespace)',
        # Pod 网络发送 (bytes/s)
        "net_tx": f'sum(rate(container_network_transmit_bytes_total{{pod!="", container=""{ns_filter}}}[5m])) by (pod, namespace)',
        # Pod 磁盘写入 (bytes/s)
        "disk_write": f'sum(rate(container_fs_writes_bytes_total{{container!="", container!="POD"{ns_filter}}}[5m])) by (pod, namespace)',
    }
    
    pods = {}
    for metric_name, q in queries.items():
        result = await query_prometheus(q)
        if result.get("status") == "success":
            for r in result["data"]["result"]:
                key = f"{r['metric'].get('namespace','')}/{r['metric'].get('pod','')}"
                if key not in pods:
                    pods[key] = {
                        "pod": r["metric"].get("pod", ""),
                        "namespace": r["metric"].get("namespace", ""),
                    }
                pods[key][metric_name] = float(r["value"][1])
    
    pod_list = sorted(pods.values(), key=lambda x: x.get("cpu", 0), reverse=True)
    return {"pods": pod_list}


@app.get("/api/namespaces")
async def get_namespaces():
    """Get list of all namespaces with running pods"""
    q = 'count(kube_pod_status_phase{phase="Running"}) by (namespace)'
    result = await query_prometheus(q)
    namespaces = ["all"]
    if result.get("status") == "success":
        for r in result["data"]["result"]:
            ns = r["metric"].get("namespace", "")
            if ns:
                namespaces.append(ns)
    return {"namespaces": sorted(namespaces)}


@app.get("/api/node/overview")
async def get_node_overview():
    """Get node (基座) overview metrics"""
    queries = {
        # ── 基座 CPU / 内存 / 磁盘 ──
        "cpu": '100 - (avg(rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100)',
        "memory": '(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100',
        "disk": '(1 - node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"}) * 100',
        # ── 基座网络 (bytes/s) ──
        "net_rx": 'sum(rate(node_network_receive_bytes_total{device!~"lo|veth.*|docker.*|br.*|flannel.*|cali.*|cilium.*"}[5m]))',
        "net_tx": 'sum(rate(node_network_transmit_bytes_total{device!~"lo|veth.*|docker.*|br.*|flannel.*|cali.*|cilium.*"}[5m]))',
        # ── Pod 统计 ──
        "pod_count": 'count(kube_pod_status_phase{phase="Running"})',
        "mem_total": 'node_memory_MemTotal_bytes',
        "mem_used": 'node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes',
        "mem_avail": 'node_memory_MemAvailable_bytes',
    }
    overview = {}
    for name, q in queries.items():
        result = await query_prometheus(q)
        if result.get("status") == "success" and result.get("data", {}).get("result"):
            overview[name] = float(result["data"]["result"][0]["value"][1])
    return overview


async def _query_at(query: str, ts: float = None) -> float:
    """查询 Prometheus 指定时刻的单一数值（无数据返回 None）"""
    try:
        params = {"query": query}
        if ts:
            params["time"] = str(ts)
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(f"{PROMETHEUS_URL}/api/v1/query", params=params)
            data = resp.json()
        if data.get("status") == "success" and data.get("data", {}).get("result"):
            return float(data["data"]["result"][0]["value"][1])
    except Exception:
        pass
    return None


@app.get("/api/overview")
async def get_overview():
    """核心指标概览（当前值 + 5 分钟前值，供前端状态灯/趋势箭头展示）"""
    now = time.time()
    prev = now - 300  # 5 分钟前
    queries = {
        "cpu": '100 - (avg(rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100)',
        "memory": '(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100',
        "disk": '(1 - node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"}) * 100',
        "pod_count": 'count(kube_pod_status_phase{phase="Running"})',
        "pod_restarts": 'sum(max by (namespace, pod) (kube_pod_container_status_restarts_total))',
        "pod_abnormal": 'count(kube_pod_status_phase{phase=~"Pending|Failed"} == 1)',
        "active_alerts": 'count(ALERTS{alertstate="firing"})',
        "nodes_up": 'count(up{job="kubernetes-nodes"} == 1)',
        "nodes_total": 'count(up{job="kubernetes-nodes"})',
    }
    # 计数类指标：无数据视为 0（例如当前没有异常 Pod / 活跃告警时查询结果为空）
    COUNT_QUERIES = {"pod_count", "pod_abnormal", "active_alerts", "nodes_up", "nodes_total"}
    overview = {}
    for name, q in queries.items():
        cur = await _query_at(q, now)
        old = await _query_at(q, prev)
        if cur is None and name in COUNT_QUERIES:
            cur = 0
        if old is None and name in COUNT_QUERIES:
            old = 0
        if cur is not None:
            overview[name] = {"value": round(cur, 2), "prev": round(old, 2) if old is not None else None}
    return overview


@app.get("/api/pod-versions")
async def get_pod_versions():
    """获取所有 Pod 的版本信息（容器镜像）及所在节点
    
    数据来源：kube-state-metrics（通过 Prometheus 查询）
    等效 kubectl 命令:
      kubectl get pods -o json | jq -r '.items[] | .metadata.namespace as $ns |
        .metadata.name as $pod | .spec.nodeName as $node |
        .spec.containers[] | [$ns, $pod, .name, .image, $node] | @tsv'
    """
    # 1) Pod 容器镜像信息（来自 kube-state-metrics）
    q_image = 'kube_pod_container_info{container!=""}'
    # 2) Pod 所在节点信息
    q_node = 'kube_pod_info'

    img_result, node_result = await asyncio.gather(
        query_prometheus(q_image),
        query_prometheus(q_node),
    )

    # 构建 node 映射: (namespace, pod) -> node_name
    node_map: dict[tuple[str, str], str] = {}
    if node_result.get("status") == "success":
        for r in node_result["data"].get("result", []):
            ns = r["metric"].get("namespace", "")
            pod = r["metric"].get("pod", "")
            node = r["metric"].get("node", "")
            if ns and pod:
                node_map[(ns, pod)] = node

    # 组装结果
    pods: dict[str, dict] = {}  # key: "ns/pod" -> 聚合记录
    if img_result.get("status") == "success":
        for r in img_result["data"].get("result", []):
            ns = r["metric"].get("namespace", "")
            pod = r["metric"].get("pod", "")
            container = r["metric"].get("container", "")
            image = r["metric"].get("image", "")
            node = node_map.get((ns, pod), "")
            key = f"{ns}/{pod}"
            if key not in pods:
                pods[key] = {
                    "namespace": ns,
                    "pod": pod,
                    "node": node,
                    "containers": [],
                }
            pods[key]["containers"].append({
                "container": container,
                "image": image,
            })

    pod_list = sorted(pods.values(), key=lambda x: (x["node"], x["namespace"], x["pod"]))

    # 提取去重节点列表（供前端筛选）
    nodes = sorted({p["node"] for p in pod_list if p["node"]})

    return {"pods": pod_list, "nodes": nodes}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8080)

