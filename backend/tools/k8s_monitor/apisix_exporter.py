#!/usr/bin/env python3
"""
APISIX Log Prometheus Exporter v2
从 SQLite 数据库读取日志采集数据，暴露为 Prometheus metrics + REST API
端口: 9101
"""
import sqlite3
import json
import time
import re
import os
import sys
import threading
from http.server import HTTPServer, BaseHTTPRequestHandler
from datetime import datetime

from prometheus_client import Counter, Gauge, Histogram, CollectorRegistry, generate_latest, CONTENT_TYPE_LATEST

try:
    import yaml
except ImportError:
    yaml = None

# 配置
DB_PATH = "/tmp/apisix_logs.db"
FASTGPT_APIS_FILE = "/tmp/fastgpt_apis.json"
EXPORTER_PORT = 9101
UPDATE_INTERVAL = 15  # 秒

LOG_FILE = "/var/log/apisix_exporter.log"

def log(msg):
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    line = f"[{ts}] {msg}"
    print(line, flush=True)
    try:
        with open(LOG_FILE, 'a', encoding='utf-8') as f:
            f.write(line + "\n")
    except:
        pass

# ============================================================
# Prometheus Metrics
# ============================================================
REGISTRY = CollectorRegistry()

REQUESTS_TOTAL = Counter(
    'apisix_log_requests_total', 'Total requests from access log',
    ['method', 'path', 'status'], registry=REGISTRY
)
ERRORS_TOTAL = Counter(
    'apisix_log_errors_total', 'Error requests (4xx/5xx)',
    ['method', 'path', 'status'], registry=REGISTRY
)
COVERAGE_GAUGE = Gauge(
    'apisix_api_coverage', 'API coverage rate', ['type'], registry=REGISTRY
)
API_VISITS = Gauge(
    'apisix_api_visits_total', 'Total visits per API path',
    ['method', 'path'], registry=REGISTRY
)
API_AVG_LATENCY = Gauge(
    'apisix_api_avg_latency_ms', 'Average response time per API (ms)',
    ['method', 'path'], registry=REGISTRY
)
API_LAST_ACCESS = Gauge(
    'apisix_api_last_access_timestamp', 'Last access time per API',
    ['method', 'path'], registry=REGISTRY
)
API_STATUS_DIST = Gauge(
    'apisix_api_status_distribution', 'Status code distribution per API',
    ['method', 'path', 'status_group'], registry=REGISTRY
)
UNCOVERED_API = Gauge(
    'apisix_uncovered_api_info', 'API defined in docs but never accessed',
    ['method', 'path', 'tag', 'summary'], registry=REGISTRY
)
RECENT_REQUEST_DETAIL = Gauge(
    'apisix_recent_request_detail', 'Recent request details (last 200 requests within 15min)',
    ['seq', 'req_time', 'method', 'path', 'status', 'response_ms'], registry=REGISTRY
)
BANDWIDTH_TOTAL = Counter(
    'apisix_log_bytes_total', 'Total bytes transferred',
    ['direction'], registry=REGISTRY
)

# ── 统一错误明细指标（合并 HTTP 错误 + nginx error log）──
UNIFIED_ERROR_DETAIL = Gauge(
    'apisix_unified_error_detail',
    'Unified error table: interface, status code, error message, count',
    ['path', 'status', 'error_msg', 'is_expected'], registry=REGISTRY
)
UNIFIED_ERROR_LAST_TIME = Gauge(
    'apisix_unified_error_last_time',
    'Last error timestamp per error type (unix epoch)',
    ['path', 'status', 'error_msg', 'is_expected'], registry=REGISTRY
)
UNIFIED_ERROR_SUMMARY = Gauge(
    'apisix_unified_error_summary', 'Unified error summary statistics',
    ['type'], registry=REGISTRY
)

log("[INIT] Prometheus metrics defined")

# ============================================================
# DataStore
# ============================================================
class DataStore:
    def __init__(self):
        self.api_definitions = []
        self.visited_urls = set()
        self.covered_apis = set()
        self.uncovered_apis = []

    def load_from_db(self):
        try:
            conn = sqlite3.connect(DB_PATH)
            c = conn.cursor()
            c.execute('SELECT method, path, tag, summary FROM api_definitions')
            self.api_definitions = [
                {'method': r[0], 'path': r[1], 'tag': r[2], 'summary': r[3] or ''}
                for r in c.fetchall()
            ]
            c.execute('SELECT DISTINCT url FROM access_logs')
            self.visited_urls = set()
            for r in c.fetchall():
                self.visited_urls.add(r[0].split('?')[0])
            conn.close()
            log(f"[DATA] Loaded {len(self.api_definitions)} APIs, {len(self.visited_urls)} visited URLs")
        except Exception as e:
            log(f"[DATA] Load failed: {e}")

    def normalize_path(self, path):
        if path.startswith('/api/'):
            return path[4:]
        if path.startswith('/api/proApi/'):
            return '/proApi' + path[12:]
        return path

    def compute_coverage(self):
        """计算接口覆盖率：访问命中的接口写入 api_covered 表持久化标记

        此前覆盖判断依赖 access_logs 滚动表（10000 行上限，旧记录会被清理），
        URL 滚出窗口后对应接口即被算作未覆盖，导致覆盖率出现“先增后减”。
        改为永久标记后，覆盖率随历史访问持续累积，不再随日志清理回退。
        """
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        try:
            c.execute('CREATE TABLE IF NOT EXISTS api_covered ('
                      'method TEXT NOT NULL, path TEXT NOT NULL, first_seen REAL, '
                      'PRIMARY KEY (method, path))')
            # 1) 当前窗口内访问命中的定义 -> 幂等标记（精确或 {param} 段匹配）
            for api in self.api_definitions:
                api_path = api['path']
                api_method = api['method']
                hit = False
                for url in self.visited_urls:
                    norm_url = self.normalize_path(url)
                    if norm_url == api_path:
                        hit = True
                        break
                    api_parts = api_path.split('/')
                    url_parts = norm_url.split('/')
                    if len(url_parts) >= len(api_parts):
                        all_match = True
                        for i, ap in enumerate(api_parts):
                            if ap.startswith('{') and ap.endswith('}'):
                                continue
                            if i >= len(url_parts) or ap != url_parts[i]:
                                all_match = False
                                break
                        if all_match:
                            hit = True
                            break
                if hit:
                    c.execute(
                        'INSERT OR IGNORE INTO api_covered (method, path, first_seen) VALUES (?, ?, ?)',
                        (api_method, api_path, time.time())
                    )
            conn.commit()
            # 2) covered = 已标记 ∩ 当前定义；uncovered = 从未访问
            c.execute('SELECT method, path FROM api_covered')
            marked = set(c.fetchall())
        finally:
            conn.close()

        self.covered_apis = set()
        self.uncovered_apis = []
        for api in self.api_definitions:
            if (api['method'], api['path']) in marked:
                self.covered_apis.add(api['path'])
            else:
                self.uncovered_apis.append(api)
        self.uncovered_apis.sort(key=lambda x: x['path'])
        total = len(self.api_definitions)
        covered = len(self.covered_apis)
        rate = (covered / total * 100) if total > 0 else 0
        log(f"[COVERAGE] {covered}/{total} = {rate:.1f}%")
        return rate

store = DataStore()

# ============================================================
# URL -> 接口定义匹配（支持 {param} 路径参数）
# ============================================================
def _api_display_path(method, url_path):
    """将实际访问路径匹配到接口定义模板路径，支持 {param} 参数段

    匹配规则（针对 FastGPT 接口文档：定义无 /api 前缀，访问 URL 带 /api）：
    - 先对 URL 做 normalize（去掉 /api 前缀）再与同 method 的定义做段级比较
    - 定义中 {xxx} 段匹配 URL 任意一段（等长匹配）
    - 静态段数最多（最具体）的定义优先；未匹配返回原路径
    - 展示统一保留 /api 前缀风格，如 /api/core/dataset/{id}/detail
    """
    try:
        if not store.api_definitions:
            return url_path
        norm_url = store.normalize_path(url_path)
        url_segs = [s for s in norm_url.split('/') if s]
        best = None
        best_score = -1
        for api in store.api_definitions:
            if api['method'] != method:
                continue
            def_path = api['path']
            def_segs = [s for s in store.normalize_path(def_path).split('/') if s]
            if len(def_segs) != len(url_segs):
                continue
            score = 0
            matched = True
            for ds, us in zip(def_segs, url_segs):
                if ds.startswith('{') and ds.endswith('}'):
                    continue  # {param} 通配一段
                if ds != us:
                    matched = False
                    break
                score += 1
            if matched and score > best_score:
                best_score = score
                best = def_path
        if best is None:
            return url_path
        # 展示时保留 /api 前缀（定义本身通常不带，如 /core/xxx -> /api/core/xxx）
        if best.startswith('/api'):
            return best
        return '/api' + best if best.startswith('/') else best
    except Exception:
        return url_path

# ============================================================
# REST API 数据查询函数
# ============================================================
def get_uncovered_apis_grouped():
    """获取未覆盖接口（按 method+path 分组，带数量）"""
    try:
        store.load_from_db()
        store.compute_coverage()
        grouped = {}
        for api in store.uncovered_apis:
            key = (api['method'], api['path'])
            if key not in grouped:
                grouped[key] = {
                    'method': api['method'],
                    'path': api['path'],
                    'tag': api['tag'],
                    'summary': api['summary'],
                    'count': 1
                }
            else:
                grouped[key]['count'] += 1
        return sorted(grouped.values(), key=lambda x: (x['method'], x['path']))
    except Exception as e:
        log(f"[API] get_uncovered_apis error: {e}")
        return []

def parse_multipart(body, boundary):
    """解析 multipart/form-data，返回 {field_name: content}（仅文本内容）"""
    result = {}
    sep = ('--' + boundary).encode()
    parts = body.split(sep)
    for part in parts:
        if not part or part in (b'--', b'--\r\n'):
            continue
        # 头与正文以 \r\n\r\n 分隔
        head, _, content = part.partition(b'\r\n\r\n')
        if not head:
            continue
        head_str = head.decode('utf-8', errors='replace')
        name = None
        m = re.search(r'name="([^"]+)"', head_str)
        if m:
            name = m.group(1)
        if name:
            result[name] = content.rstrip(b'\r\n')
    return result


def parse_openapi(content):
    """解析 OpenAPI/Swagger 文档（yaml 或 json），提取接口清单
    返回 [{method, path, tag, summary}]（path 保持文档原样，如 /core/app/list）
    """
    if not content:
        raise ValueError('文件内容为空')
    doc = None
    # 优先 JSON，失败回退 YAML
    try:
        doc = json.loads(content)
    except Exception:
        if yaml is None:
            raise ValueError('解析失败：文件不是合法 JSON 且服务器缺少 PyYAML')
        try:
            doc = yaml.safe_load(content)
        except Exception as e:
            raise ValueError(f'无法解析 OpenAPI 文件: {e}')
    if not isinstance(doc, dict):
        raise ValueError('OpenAPI 文档根节点必须是对象')
    paths = doc.get('paths')
    if not isinstance(paths, dict):
        raise ValueError('文档缺少 paths 定义')
    apis = []
    for path, item in paths.items():
        if not isinstance(item, dict):
            continue
        for method, op in item.items():
            method = method.lower()
            if method not in ('get', 'post', 'put', 'delete', 'patch', 'head', 'options'):
                continue
            if not isinstance(op, dict):
                op = {}
            tags = op.get('tags') or []
            tag = tags[0] if tags else (op.get('operationId') or '未分类')
            summary = op.get('summary') or op.get('operationId') or ''
            apis.append({
                'method': method.upper(),
                'path': path,
                'tag': str(tag)[:80],
                'summary': str(summary)[:200],
            })
    if not apis:
        raise ValueError('文档中未解析到任何接口 (paths 为空)')
    return apis


def import_openapi(body, content_type=''):
    """导入 OpenAPI 文档：解析 -> 写 api_definitions -> 同步 fastgpt_apis.json -> 重算覆盖率"""
    raw = body
    if content_type.startswith('multipart/form-data'):
        m = re.search(r'boundary=([^;\s]+)', content_type)
        if not m:
            raise ValueError('multipart 缺少 boundary')
        fields = parse_multipart(body, m.group(1))
        raw = fields.get('file') or fields.get('openapi') or b''
    if isinstance(raw, bytes):
        raw = raw.decode('utf-8', errors='replace')
    apis = parse_openapi(raw)

    # 写入 SQLite（清空重建，保持 UNIQUE(method,path)）
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('DELETE FROM api_definitions')
    inserted = 0
    seen = set()
    for api in apis:
        key = (api['method'], api['path'])
        if key in seen:
            continue
        seen.add(key)
        c.execute('INSERT INTO api_definitions (method, path, tag, summary) VALUES (?, ?, ?, ?)',
                  (api['method'], api['path'], api['tag'], api['summary']))
        inserted += 1
    conn.commit()
    conn.close()
    log(f"[IMPORT] 导入 {inserted} 个接口定义")

    # 同步 fastgpt_apis.json，collector 重启后仍保持新清单
    try:
        with open(FASTGPT_APIS_FILE, 'w', encoding='utf-8') as f:
            json.dump([{'tag': a['tag'], 'method': a['method'], 'path': a['path'], 'summary': a['summary']}
                       for a in apis if (a['method'], a['path']) in seen], f, ensure_ascii=False, indent=2)
        log(f"[IMPORT] 已同步 {FASTGPT_APIS_FILE}")
    except Exception as e:
        log(f"[IMPORT] 同步 fastgpt_apis.json 失败: {e}")

    # 立即重算并刷新指标（Prometheus 下次抓取即为新数据）
    store.load_from_db()
    rate = store.compute_coverage()
    try:
        update_metrics()
    except Exception as e:
        log(f"[IMPORT] 指标刷新失败: {e}")
    return {
        'status': 'ok',
        'message': f'导入成功：{inserted} 个接口，已根据历史访问记录重新计算覆盖率',
        'total': len(store.api_definitions),
        'imported': inserted,
        'covered': len(store.covered_apis),
        'uncovered': len(store.uncovered_apis),
        'rate': round(rate, 1),
    }


def get_recent_requests(limit=100):
    """获取最近的请求记录"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute(
            'SELECT timestamp, method, url, status, response_time '
            'FROM access_logs ORDER BY timestamp DESC LIMIT ?',
            (limit,)
        )
        rows = c.fetchall()
        conn.close()
        result = []
        for ts, method, url, status, rt in rows:
            dt = datetime.fromtimestamp(ts).strftime('%Y-%m-%d %H:%M:%S') if ts else ''
            result.append({
                'time': dt,
                'method': method,
                'path': _api_display_path(method, url.split('?')[0]),
                'status': str(status),
                'response_time_ms': f"{rt:.1f}"
            })
        return result
    except Exception as e:
        log(f"[API] get_recent_requests error: {e}")
        return []

# ============================================================
# Update Prometheus Metrics
# ============================================================
_prev_requests = set()
_prev_errors = set()
_prev_bytes = set()

def update_metrics():
    global _prev_requests, _prev_errors, _prev_bytes
    try:
        store.load_from_db()
        coverage_rate = store.compute_coverage()

        COVERAGE_GAUGE.labels(type='rate').set(coverage_rate)
        COVERAGE_GAUGE.labels(type='covered').set(len(store.covered_apis))
        COVERAGE_GAUGE.labels(type='total').set(len(store.api_definitions))

        # 先清空旧 series：已覆盖接口/已滚出窗口的请求必须从 scrape 响应消失（否则 Prometheus 一直保留旧值）
        UNCOVERED_API.clear()
        for api in store.uncovered_apis:
            UNCOVERED_API.labels(
                method=api['method'], path=api['path'],
                tag=api['tag'], summary=api['summary']
            ).set(1)

        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()

        c.execute(
            'SELECT method, url, status, COUNT(*) as cnt, '
            'AVG(response_time) as avg_rt, '
            'MAX(timestamp) as last_ts, '
            'SUM(body_bytes_sent) as total_bytes '
            'FROM access_logs GROUP BY method, url, status'
        )
        rows = c.fetchall()

        path_stats = {}
        req_counter = {}  # (method, path, status) -> 累计请求数（归一后同接口多 URL 需合并）
        err_counter = {}
        for method, url, status, cnt, avg_rt, last_ts, total_bytes in rows:
            # 将带路径参数的 URL 归一为接口定义模板（如 /api/core/dataset/xxx -> /api/core/dataset/{id}）
            path = _api_display_path(method, url.split('?')[0])
            key = (method, path)
            if key not in path_stats:
                path_stats[key] = {'count': 0, 'rt_sum': 0, 'rt_cnt': 0, 'last_ts': 0, 'bytes': 0, 'status_dist': {}}
            ps = path_stats[key]
            ps['count'] += cnt
            ps['rt_sum'] += avg_rt * cnt
            ps['rt_cnt'] += cnt
            ps['last_ts'] = max(ps['last_ts'], last_ts)
            ps['bytes'] += total_bytes
            status_group = f"{status // 100}xx"
            ps['status_dist'][status_group] = ps['status_dist'].get(status_group, 0) + cnt

            rc_key = (method, path, str(status))
            req_counter[rc_key] = req_counter.get(rc_key, 0) + cnt
            if status >= 400:
                err_counter[rc_key] = err_counter.get(rc_key, 0) + cnt

        # 归一合并后统一设置请求/错误计数（不能逐行 set，否则同 series 会互相覆盖）
        for (method, path, status), cnt in req_counter.items():
            REQUESTS_TOTAL.labels(method=method, path=path, status=status)._value.set(cnt)
        for (method, path, status), cnt in err_counter.items():
            ERRORS_TOTAL.labels(method=method, path=path, status=status)._value.set(cnt)

        for (method, path), ps in path_stats.items():
            API_VISITS.labels(method=method, path=path).set(ps['count'])
            if ps['rt_cnt'] > 0:
                API_AVG_LATENCY.labels(method=method, path=path).set(ps['rt_sum'] / ps['rt_cnt'])
            API_LAST_ACCESS.labels(method=method, path=path).set(ps['last_ts'])
            for sg, cnt in ps['status_dist'].items():
                API_STATUS_DIST.labels(method=method, path=path, status_group=sg).set(cnt)

        # 请求级明细指标：最近 200 条业务请求且 24 小时内（seq=rowid 保证唯一 series）
        # 只统计 /api/ 业务请求，避免 /apisix/ 探测流量挤占明细窗口
        RECENT_REQUEST_DETAIL.clear()
        c.execute(
            'SELECT rowid, timestamp, method, url, status, response_time '
            'FROM access_logs WHERE url LIKE \'/api/%\' ORDER BY timestamp DESC LIMIT 200'
        )
        _now = time.time()
        for rowid, ts, method, url, status, rt in c.fetchall():
            if _now - ts > 86400:
                continue
            req_path = _api_display_path(method, url.split('?')[0])
            req_time = datetime.fromtimestamp(ts).strftime('%Y-%m-%d %H:%M:%S')
            RECENT_REQUEST_DETAIL.labels(
                seq=str(rowid), req_time=req_time, method=method,
                path=req_path, status=str(status), response_ms=f"{rt:.1f}"
            ).set(1)

        c.execute('SELECT SUM(body_bytes_sent) FROM access_logs')
        total_bytes_out = c.fetchone()[0] or 0
        BANDWIDTH_TOTAL.labels(direction='out')._value.set(total_bytes_out)

        c.execute('SELECT COUNT(*), AVG(body_bytes_sent) FROM access_logs')
        row = c.fetchone()
        if row and row[0]:
            BANDWIDTH_TOTAL.labels(direction='in')._value.set(row[0] * 500)

        # ── 统一错误明细指标（合并 HTTP 错误 + nginx error log）──
        _update_unified_error_metrics(c)

        conn.close()
        log(f"[UPDATE] Metrics updated: {len(path_stats)} API paths")
    except Exception as e:
        log(f"[UPDATE] Error: {e}")
        import traceback
        log(traceback.format_exc())


def _extract_path_from_request(request_str):
    """从 error log 的 request 字段提取路径，如 'GET /api/v1/chat HTTP/1.1' -> '/api/v1/chat'"""
    if not request_str:
        return '(unknown)'
    parts = request_str.split()
    if len(parts) >= 2:
        return parts[1].split('?')[0]  # 去掉查询参数
    return request_str.split('?')[0]


def _truncate_msg(msg, max_len=80):
    """截断错误消息以控制 Prometheus label 基数"""
    msg = msg.strip().replace('"', "'")
    if len(msg) <= max_len:
        return msg
    return msg[:max_len] + '...'


def _update_unified_error_metrics(c):
    """统一错误明细：从 error_records 表读取，按 path+status+error_message 分组"""
    try:
        # 检查表是否存在
        c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='error_records'")
        if not c.fetchone():
            return

        # 检查 error_message 字段是否存在
        c.execute("PRAGMA table_info(error_records)")
        columns = [row[1] for row in c.fetchall()]
        has_error_message = 'error_message' in columns

        # 查询 HTTP 错误记录（细分组，Python 端再按接口模板收敛合并）
        if has_error_message:
            c.execute('''
                SELECT method, url, status, is_expected, MAX(timestamp) as last_ts, 
                       COALESCE(NULLIF(error_message, ''), 'HTTP ' || status) as err_msg,
                       COUNT(*) as cnt
                FROM error_records
                GROUP BY method, url, status, is_expected, err_msg
                ORDER BY cnt DESC
                LIMIT 500
            ''')
        else:
            c.execute('''
                SELECT method, url, status, is_expected, MAX(timestamp) as last_ts, 
                       'HTTP ' || status as err_msg,
                       COUNT(*) as cnt
                FROM error_records
                GROUP BY url, status, is_expected
                ORDER BY cnt DESC
                LIMIT 500
            ''')
        rows = c.fetchall()

        # 收敛合并：path 归一为接口模板，同接口同状态合并为一行（动态 message 不再拆行），
        # error_msg 取最近一次错误的原因
        # key: (path, status, expected_label) -> {count, last_ts, err_msg}
        stats = {}
        for method, url, status, is_expected, last_ts, error_msg, cnt in rows:
            path = _api_display_path(method, url.split('?')[0])
            error_msg = _truncate_msg(error_msg or f'HTTP {status}')
            expected_label = 'expected' if is_expected else 'real'
            stats_key = (path, str(status), expected_label)
            if stats_key not in stats:
                stats[stats_key] = {'count': 0, 'last_ts': 0, 'err_msg': ''}
            v = stats[stats_key]
            v['count'] += cnt
            if (last_ts or 0) >= v['last_ts']:
                v['last_ts'] = last_ts or 0
                v['err_msg'] = error_msg

        # 更新 Prometheus 指标
        UNIFIED_ERROR_DETAIL.clear()
        UNIFIED_ERROR_LAST_TIME.clear()
        for (path, status, is_expected), v in stats.items():
            UNIFIED_ERROR_DETAIL.labels(
                path=path, status=status, error_msg=v['err_msg'], is_expected=is_expected
            ).set(v['count'])
            UNIFIED_ERROR_LAST_TIME.labels(
                path=path, status=status, error_msg=v['err_msg'], is_expected=is_expected
            ).set(v['last_ts'])

        # 汇总
        total = sum(v['count'] for v in stats.values())
        UNIFIED_ERROR_SUMMARY.labels(type='total').set(total)

        log(f"[UPDATE] Unified error metrics: {len(stats)} groups, {total} total")
    except Exception as e:
        log(f"[UPDATE] Unified error metrics failed: {e}")


def get_unified_error_detail():
    """REST API: 返回统一错误明细 JSON（含最近报错时间）"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()

        c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='error_records'")
        if not c.fetchone():
            conn.close()
            return []

        # 检查 error_message 字段是否存在
        c.execute("PRAGMA table_info(error_records)")
        columns = [row[1] for row in c.fetchall()]
        has_error_message = 'error_message' in columns

        if has_error_message:
            c.execute('''
                SELECT method, url, status, is_expected, MAX(timestamp) as last_ts, 
                       COALESCE(NULLIF(error_message, ''), 'HTTP ' || status) as err_msg,
                       COUNT(*) as cnt
                FROM error_records
                GROUP BY method, url, status, is_expected, err_msg
                ORDER BY cnt DESC
                LIMIT 500
            ''')
        else:
            c.execute('''
                SELECT method, url, status, is_expected, MAX(timestamp) as last_ts, 
                       'HTTP ' || status as err_msg,
                       COUNT(*) as cnt
                FROM error_records
                GROUP BY method, url, status, is_expected
                ORDER BY cnt DESC
                LIMIT 500
            ''')
        rows = c.fetchall()
        conn.close()

        # 收敛合并：path 归一为接口模板，同接口同状态合并，err_msg 取最近一次
        merged = {}
        for method, url, status, is_expected, last_ts, error_msg, cnt in rows:
            path = _api_display_path(method, url.split('?')[0])
            expected = 'expected' if is_expected else 'real'
            key = (method, path, str(status), expected)
            if key not in merged:
                merged[key] = {'count': 0, 'last_ts': last_ts or 0, 'error_msg': error_msg or f'HTTP {status}'}
            m = merged[key]
            m['count'] += cnt
            if (last_ts or 0) >= m['last_ts']:
                m['last_ts'] = last_ts or 0
                m['error_msg'] = error_msg or f'HTTP {status}'

        result = []
        for (method, path, status, expected), m in merged.items():
            last_time_str = ''
            if m['last_ts']:
                last_time_str = datetime.fromtimestamp(m['last_ts']).strftime('%Y-%m-%d %H:%M:%S')

            result.append({
                'path': path,
                'method': method,
                'status': status,
                'error_msg': m['error_msg'],
                'is_expected': expected,
                'count': m['count'],
                'last_time': last_time_str,
            })
        return result
    except Exception as e:
        log(f"[API] get_unified_error_detail error: {e}")
        return []

# ============================================================
# HTTP Server
# ============================================================
UPLOAD_PAGE = '''<!DOCTYPE html>
<html lang="zh">
<head>
<meta charset="utf-8">
<title>导入 OpenAPI 接口清单</title>
<style>
  body { margin:0; font-family: "Microsoft YaHei", "PingFang SC", sans-serif; background:#0b0e11; color:#e0e1e3; display:flex; align-items:center; justify-content:center; min-height:100vh; }
  .card { background:#141619; border:1px solid #2d2f33; border-radius:10px; padding:36px 44px; width:420px; box-shadow:0 8px 30px rgba(0,0,0,.5); }
  h2 { margin:0 0 6px; font-size:20px; color:#f5f6f7; }
  .desc { font-size:13px; color:#8e8e8e; margin:0 0 22px; line-height:1.6; }
  .btn { display:block; width:100%; background:#1f60c4; color:#fff; border:none; border-radius:6px; padding:12px 0; font-size:15px; cursor:pointer; margin-top:14px; }
  .btn:hover { background:#2b6fd8; }
  .btn:disabled { background:#3a4a6b; cursor:wait; }
  .file { width:100%; box-sizing:border-box; font-size:13px; color:#b6b6b6; background:#0f1114; border:1px dashed #3d3d3d; border-radius:6px; padding:12px; }
  .result { margin-top:16px; font-size:13px; line-height:1.9; background:#0f1114; border-radius:6px; padding:12px 14px; display:none; word-break:break-all; }
  .result.ok { display:block; color:#9bcb6b; border:1px solid #2c4620; }
  .result.err { display:block; color:#e38a8a; border:1px solid #5a2c2c; }
  .meta { margin-top:18px; font-size:11px; color:#5f6368; }
</style>
</head>
<body>
<div class="card">
  <h2>导入 OpenAPI 接口清单</h2>
  <p class="desc">上传 OpenAPI 2/3 规范的 yaml / json 文件，替换当前接口全量清单，并立即根据历史访问记录重新计算覆盖率与未覆盖接口。</p>
  <input class="file" type="file" id="file" accept=".yaml,.yml,.json">
  <button class="btn" id="btn">导入并重新计算</button>
  <div class="result" id="result"></div>
  <div class="meta">APISIX 监控 Exporter v9 · 导入后请在 Grafana 大盘刷新查看未覆盖接口清单</div>
</div>
<script>
  const btn = document.getElementById('btn');
  const file = document.getElementById('file');
  const result = document.getElementById('result');
  btn.onclick = async function () {
    const f = file.files[0];
    result.className = 'result';
    if (!f) { result.textContent = '请先选择文件'; result.className = 'result err'; return; }
    const fd = new FormData();
    fd.append('file', f);
    btn.disabled = true; btn.textContent = '导入中，请稍候...';
    try {
      const r = await fetch('/api/import-openapi', { method: 'POST', body: fd });
      const d = await r.json();
      if (r.ok) {
        result.className = 'result ok';
        result.innerHTML = '✅ 导入成功！<br>' + d.message + '<br><br>接口总数：' + d.total + '　已覆盖：' + d.covered + '　未覆盖：' + d.uncovered + '<br>覆盖率：' + d.rate + '%';
      } else {
        result.className = 'result err';
        result.textContent = '❌ 导入失败：' + (d.message || d.error || ('HTTP ' + r.status));
      }
    } catch (e) {
      result.className = 'result err';
      result.textContent = '❌ 请求失败：' + e;
    }
    btn.disabled = false; btn.textContent = '导入并重新计算';
  };
</script>
</body>
</html>
'''

class MetricsHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path == '/api/import-openapi':
            try:
                length = int(self.headers.get('Content-Length') or 0)
                if length <= 0 or length > 5 * 1024 * 1024:
                    raise ValueError('请求体为空或超过 5MB 限制')
                body = self.rfile.read(length)
                data = import_openapi(body, self.headers.get('Content-Type', ''))
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
                self.send_header('Access-Control-Allow-Headers', 'Content-Type')
                self.end_headers()
                self.wfile.write(json.dumps(data, ensure_ascii=False).encode('utf-8'))
            except ValueError as e:
                log(f"[IMPORT] 参数错误: {e}")
                self.send_error(400, str(e))
            except Exception as e:
                log(f"[IMPORT] 导入失败: {e}")
                import traceback
                log(traceback.format_exc())
                self.send_error(500, str(e))
        else:
            self.send_error(404)

    def do_OPTIONS(self):
        # 预检请求（浏览器跨域上传时需要）
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

    def do_GET(self):
        if self.path == '/upload':
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.end_headers()
            self.wfile.write(UPLOAD_PAGE.encode('utf-8'))

        elif self.path == '/metrics':
            try:
                update_metrics()
                output = generate_latest(REGISTRY).decode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', CONTENT_TYPE_LATEST)
                self.end_headers()
                self.wfile.write(output.encode('utf-8'))
            except Exception as e:
                self.send_error(500, str(e))

        elif self.path == '/api/health':
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps({'status': 'ok'}).encode())

        elif self.path == '/api/coverage':
            try:
                store.load_from_db()
                rate = store.compute_coverage()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({
                    'total': len(store.api_definitions),
                    'covered': len(store.covered_apis),
                    'rate': round(rate, 1),
                    'uncovered_count': len(store.uncovered_apis)
                }, ensure_ascii=False).encode('utf-8'))
            except Exception as e:
                self.send_error(500, str(e))

        elif self.path == '/api/uncovered-apis':
            try:
                data = get_uncovered_apis_grouped()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                self.wfile.write(json.dumps(data, ensure_ascii=False).encode('utf-8'))
            except Exception as e:
                self.send_error(500, str(e))

        elif self.path.startswith('/api/recent-requests'):
            try:
                limit = 100
                if '?' in self.path:
                    params = dict(p.split('=') for p in self.path.split('?')[1].split('&') if '=' in p)
                    limit = int(params.get('limit', '100'))
                data = get_recent_requests(limit)
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                self.wfile.write(json.dumps(data, ensure_ascii=False).encode('utf-8'))
            except Exception as e:
                self.send_error(500, str(e))

        elif self.path == '/api/error-detail':
            try:
                data = get_unified_error_detail()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                self.wfile.write(json.dumps(data, ensure_ascii=False).encode('utf-8'))
            except Exception as e:
                self.send_error(500, str(e))

        else:
            self.send_error(404)

    def log_message(self, format, *args):
        pass

# ============================================================
# 后台更新线程
# ============================================================
def update_loop():
    while True:
        try:
            update_metrics()
        except Exception as e:
            log(f"[THREAD] Error: {e}")
        time.sleep(UPDATE_INTERVAL)

# ============================================================
# Main
# ============================================================
def main():
    log("=" * 60)
    log("APISIX Log Prometheus Exporter v2")
    log(f"Port: {EXPORTER_PORT}")
    log(f"Database: {DB_PATH}")
    log(f"API definitions: {FASTGPT_APIS_FILE}")
    log("=" * 60)

    store.load_from_db()
    store.compute_coverage()

    t = threading.Thread(target=update_loop, daemon=True)
    t.start()
    log(f"[START] Update thread started (interval: {UPDATE_INTERVAL}s)")

    server = HTTPServer(('0.0.0.0', EXPORTER_PORT), MetricsHandler)
    log(f"[START] HTTP server listening on :{EXPORTER_PORT}")
    log(f"[ENDPOINTS]")
    log(f"  - /metrics              Prometheus metrics")
    log(f"  - /api/health           Health check")
    log(f"  - /api/coverage         Coverage stats")
    log(f"  - /api/uncovered-apis   Uncovered APIs (JSON)")
    log(f"  - /api/recent-requests  Recent requests (JSON)")
    log(f"  - /api/error-detail     Unified error detail (JSON)")
    log(f"  GET /upload              OpenAPI 导入页")
    log(f"  POST /api/import-openapi  Import OpenAPI yaml/json (multipart file 字段)")
    log("=" * 60)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("[STOP] Server stopped")
        server.shutdown()

if __name__ == '__main__':
    main()
