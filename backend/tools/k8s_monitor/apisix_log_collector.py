#!/usr/bin/env python3
"""
APISIX 访问日志采集服务 v4
- 定期从 kubectl logs 获取 APISIX 访问日志 + 错误日志
- 解析日志并存储到 SQLite
- 错误请求持久化记录 + 白名单分类
- APISIX error log 采集、解析、白名单过滤
- 提供 HTTP API 接口
"""
import subprocess
import json
import sqlite3
import time
import re
from datetime import datetime
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
import threading
import os
import sys

# 配置
DB_PATH = "/tmp/apisix_logs.db"
APISIX_POD_LABEL = "app.kubernetes.io/name=apisix"
APISIX_NAMESPACE = "default"
COLLECT_INTERVAL = 10  # 秒
KUBECTL_TAIL_LINES = 5000  # 单次 kubectl logs 拉取行数上限（流量大时避免截断丢失日志）
MAX_LOG_LINES = 10000  # 最大存储日志条数
MAX_ERROR_RECORDS = 50000  # 最大错误记录条数
MAX_ERROR_LOGS = 20000  # 最大 error log 条数

# FastGPT 接口文档
FASTGPT_APIS_FILE = "/tmp/fastgpt_apis.json"

# 日志输出
LOG_FILE = "/var/log/apisix_collector.log"

def log(msg):
    """输出日志"""
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    log_msg = f"[{timestamp}] {msg}"
    print(log_msg, flush=True)
    try:
        with open(LOG_FILE, 'a', encoding='utf-8') as f:
            f.write(log_msg + "\n")
    except:
        pass

# ============================================================
# 数据库初始化
# ============================================================
def init_db():
    """初始化 SQLite 数据库"""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    
    # 访问日志表
    c.execute('''
        CREATE TABLE IF NOT EXISTS access_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp REAL,
            remote_addr TEXT,
            method TEXT,
            url TEXT,
            status INTEGER,
            response_time REAL,
            body_bytes_sent INTEGER,
            upstream_addr TEXT,
            upstream_status TEXT,
            upstream_response_time REAL,
            route_name TEXT,
            created_at REAL DEFAULT (strftime('%s', 'now'))
        )
    ''')
    
    # 接口定义表
    c.execute('''
        CREATE TABLE IF NOT EXISTS api_definitions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            method TEXT,
            path TEXT,
            tag TEXT,
            summary TEXT,
            UNIQUE(method, path)
        )
    ''')
    
    # 错误记录表（持久化，不受 access_logs 清理影响）
    c.execute('''
        CREATE TABLE IF NOT EXISTS error_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp REAL,
            remote_addr TEXT,
            method TEXT,
            url TEXT,
            status INTEGER,
            response_time REAL,
            body_bytes_sent INTEGER,
            upstream_addr TEXT,
            upstream_status TEXT,
            route_name TEXT,
            is_expected INTEGER DEFAULT 0,
            whitelist_rule TEXT DEFAULT '',
            created_at REAL DEFAULT (strftime('%s', 'now'))
        )
    ''')
    
    # 错误白名单表（标记合理的错误模式）
    c.execute('''
        CREATE TABLE IF NOT EXISTS error_whitelist (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            pattern TEXT,
            match_type TEXT DEFAULT 'url_prefix',
            status_filter TEXT DEFAULT '',
            description TEXT DEFAULT '',
            created_at REAL DEFAULT (strftime('%s', 'now')),
            UNIQUE(pattern, match_type, status_filter)
        )
    ''')
    
    # APISIX error log 表（持久化保存 nginx error log）
    c.execute('''
        CREATE TABLE IF NOT EXISTS error_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp REAL,
            level TEXT DEFAULT 'error',
            message TEXT,
            client TEXT DEFAULT '',
            request TEXT DEFAULT '',
            upstream TEXT DEFAULT '',
            host TEXT DEFAULT '',
            raw_line TEXT DEFAULT '',
            is_expected INTEGER DEFAULT 0,
            whitelist_rule TEXT DEFAULT '',
            created_at REAL DEFAULT (strftime('%s', 'now'))
        )
    ''')
    
    # APISIX error log 白名单（按错误消息关键词过滤合理错误）
    c.execute('''
        CREATE TABLE IF NOT EXISTS error_log_whitelist (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            pattern TEXT,
            match_type TEXT DEFAULT 'msg_contains',
            description TEXT DEFAULT '',
            created_at REAL DEFAULT (strftime('%s', 'now')),
            UNIQUE(pattern, match_type)
        )
    ''')
    
    # 创建索引
    c.execute('CREATE INDEX IF NOT EXISTS idx_timestamp ON access_logs(timestamp)')
    c.execute('CREATE INDEX IF NOT EXISTS idx_url ON access_logs(url)')
    c.execute('CREATE INDEX IF NOT EXISTS idx_status ON access_logs(status)')
    c.execute('CREATE INDEX IF NOT EXISTS idx_err_timestamp ON error_records(timestamp)')
    c.execute('CREATE INDEX IF NOT EXISTS idx_err_url ON error_records(url)')
    c.execute('CREATE INDEX IF NOT EXISTS idx_err_status ON error_records(status)')
    c.execute('CREATE INDEX IF NOT EXISTS idx_err_expected ON error_records(is_expected)')
    c.execute('CREATE INDEX IF NOT EXISTS idx_elog_timestamp ON error_logs(timestamp)')
    c.execute('CREATE INDEX IF NOT EXISTS idx_elog_level ON error_logs(level)')
    c.execute('CREATE INDEX IF NOT EXISTS idx_elog_expected ON error_logs(is_expected)')
    
    conn.commit()
    conn.close()
    log(f"[DB] 数据库初始化完成: {DB_PATH}")

# ============================================================
# 日志采集
# ============================================================
def collect_logs():
    """从 kubectl logs 采集 APISIX 访问日志"""
    try:
        # 获取最近 1 分钟的日志
        cmd = f"kubectl logs -n {APISIX_NAMESPACE} -l {APISIX_POD_LABEL} --since=1m --tail={KUBECTL_TAIL_LINES}"
        result = subprocess.run(cmd.split(), capture_output=True, text=True, timeout=10)
        
        if result.returncode != 0:
            log(f"[COLLECT] kubectl 失败: {result.stderr}")
            return 0
        
        logs = result.stdout.strip().split('\n')
        count = 0
        # APISIX_ERR_MSG 暂存，待 access 日志全部入库后统一更新 error_message（避免跨日志流顺序竞态）
        err_msg_updates = []
        
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        for line in logs:
            if not line.strip():
                continue
            
            # 检测是否为 APISIX_ERR_MSG 日志行（由 serverless-post-function 插件输出）
            if 'APISIX_ERR_MSG:' in line:
                msg_match = re.search(r'APISIX_ERR_MSG:(.+)', line)
                if msg_match:
                    parts = msg_match.group(1).split('|', 2)
                    if len(parts) == 3:
                        url, status_str, message = parts
                        # 去掉 nginx 在日志行尾附加的上下文（while sending to client, client: ... 等）
                        message = re.split(r'\s+while\s+|\s*,\s*client:', message, maxsplit=1)[0]
                        try:
                            status = int(status_str)
                            err_msg_updates.append((url, status, message))
                        except ValueError:
                            pass
                continue
            
            # 检测是否为 error/warn log 行
            is_error_line = False
            if re.search(r'\[(error|warn|crit|alert|emerg)\]', line):
                is_error_line = True
            
            if is_error_line:
                parsed_err = parse_error_log(line)
                if parsed_err:
                    record_error_log(c, parsed_err, line)
                    count += 1
                continue
            
            # 跳过其他非 access log 行（如 kubectl 前缀、E0827 等）
            if 'E0827' in line:
                continue
            
            # 解析 nginx access log 格式
            parsed = parse_access_log(line)
            if parsed:
                # 跳过 APISIX admin 探测流量（/apisix/ 前缀，非业务请求，避免污染明细窗口）
                if parsed['url'].startswith('/apisix/'):
                    continue
                # 检查是否已存在
                c.execute('SELECT id FROM access_logs WHERE timestamp=? AND url=?', 
                         (parsed['timestamp'], parsed['url']))
                if not c.fetchone():
                    c.execute('''
                        INSERT INTO access_logs 
                        (timestamp, remote_addr, method, url, status, response_time, 
                         body_bytes_sent, upstream_addr, upstream_status, upstream_response_time, route_name)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ''', (
                        parsed['timestamp'],
                        parsed['remote_addr'],
                        parsed['method'],
                        parsed['url'],
                        parsed['status'],
                        parsed['response_time'],
                        parsed['body_bytes_sent'],
                        parsed.get('upstream_addr', ''),
                        parsed.get('upstream_status', ''),
                        parsed.get('upstream_response_time', 0),
                        parsed.get('route_name', '')
                    ))
                    count += 1
                    # 错误请求自动归档到 error_records（排除静态资源）
                    if parsed['status'] >= 400 and not is_static_resource(parsed['url']):
                        record_error(c, parsed)
        
        # APISIX_ERR_MSG 统一在 access 日志入库后更新，保证同批日志中 error 行先于 access 行时也能命中新记录
        for err_url, err_status, err_message in err_msg_updates:
            update_error_message(c, err_url, err_status, err_message)
        
        conn.commit()
        conn.close()
        
        # 清理旧数据
        cleanup_old_logs()
        cleanup_old_error_records()
        cleanup_old_error_logs()
        
        if count > 0:
            log(f"[COLLECT] 采集到 {count} 条新日志（含 error log）")
        return count
        
    except subprocess.TimeoutExpired:
        log("[COLLECT] kubectl 超时")
        return 0
    except Exception as e:
        log(f"[COLLECT] 采集失败: {e}")
        return 0

def parse_access_log(line):
    """解析 nginx access log 格式"""
    try:
        # APISIX access log 格式（从 kubectl logs 输出）:
        # 10.109.96.144 - - [27/Aug/2026:08:46:44 +0000] apisix-admin.default.svc.cluster.local:9180 "GET /apisix/admin/upstreams/c2816e6c HTTP/1.1" 404 39 0.001 "-" "Go-http-client/1.1" - - - "http://apisix-admin.default.svc.cluster.local:9180"
        # 新版本末尾加了 response_body:
        # ... "http://upstream" "{\"message\":\"error\"}"
        
        # 更灵活的正则表达式
        pattern = r'^(\S+) - \S+ \[([^\]]+)\] \S+ "(\S+) (\S+) \S+" (\d+) (\d+) ([\d.]+)'
        match = re.match(pattern, line)
        
        if not match:
            return None
        
        remote_addr = match.group(1)
        time_str = match.group(2)
        method = match.group(3)
        url = match.group(4)
        status = int(match.group(5))
        body_bytes = int(match.group(6))
        response_time = float(match.group(7))
        
        # 解析时间
        try:
            dt = datetime.strptime(time_str, "%d/%b/%Y:%H:%M:%S %z")
            timestamp = dt.timestamp()
        except:
            timestamp = time.time()
        
        # 提取 upstream 信息（在日志后面）
        upstream_addr = ''
        upstream_status = ''
        upstream_response_time = 0
        
        # 尝试匹配 upstream 信息
        upstream_match = re.search(r'" (\d+\.\d+\.\d+\.\d+:\d+) (\d+) ([\d.]+)', line)
        if upstream_match:
            upstream_addr = upstream_match.group(1)
            upstream_status = upstream_match.group(2)
            upstream_response_time = float(upstream_match.group(3))
        
        # 提取 response_body（日志末尾最后一个引号字段）
        response_body = ''
        body_match = re.search(r'"http://[^"]*"\s+"(.*)"\s*$', line)
        if body_match:
            response_body = body_match.group(1)
            # 反转义 nginx 的引号转义
            response_body = response_body.replace('\\"', '"').replace('\\\\', '\\')
        
        return {
            'timestamp': timestamp,
            'remote_addr': remote_addr,
            'method': method,
            'url': url,
            'status': status,
            'response_time': response_time * 1000,  # 转为毫秒
            'body_bytes_sent': body_bytes,
            'upstream_addr': upstream_addr,
            'upstream_status': upstream_status,
            'upstream_response_time': upstream_response_time * 1000,
            'route_name': '',
            'response_body': response_body
        }
    except Exception as e:
        return None

def cleanup_old_logs():
    """清理旧日志"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        c.execute('SELECT COUNT(*) FROM access_logs')
        total = c.fetchone()[0]
        
        if total > MAX_LOG_LINES:
            delete_count = total - MAX_LOG_LINES
            c.execute('''
                DELETE FROM access_logs WHERE id IN (
                    SELECT id FROM access_logs ORDER BY timestamp ASC LIMIT ?
                )
            ''', (delete_count,))
            conn.commit()
            log(f"[CLEANUP] 清理了 {delete_count} 条旧日志")
        
        conn.close()
    except Exception as e:
        log(f"[CLEANUP] 清理失败: {e}")

# ============================================================
# 静态资源过滤
# ============================================================

def is_static_resource(url):
    """检查 URL 是否是静态资源
    
    静态资源包括：
    - /_next/static/ 前缀
    - /static/ 前缀
    - 常见静态文件扩展名：.js, .css, .png, .jpg, .gif, .ico, .svg, .woff, .woff2, .ttf, .eot, .map
    """
    url_path = url.split('?')[0]  # 去掉查询参数
    
    # 检查路径前缀
    if url_path.startswith('/_next/static/') or url_path.startswith('/static/'):
        return True
    
    # 检查文件扩展名
    static_extensions = ('.js', '.css', '.png', '.jpg', '.jpeg', '.gif', '.ico', '.svg', 
                         '.woff', '.woff2', '.ttf', '.eot', '.map', '.webp', '.bmp')
    if url_path.lower().endswith(static_extensions):
        return True
    
    return False


# ============================================================
# 错误记录 & 白名单
# ============================================================

def load_whitelist_rules():
    """从数据库加载白名单规则"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT pattern, match_type, status_filter FROM error_whitelist')
        rules = c.fetchall()
        conn.close()
        return rules
    except Exception as e:
        log(f"[WHITELIST] 加载白名单失败: {e}")
        return []


def match_whitelist(url, status, rules):
    """检查一个错误请求是否匹配白名单规则
    
    Returns: (is_expected: bool, matched_rule: str)
    """
    url_path = url.split('?')[0]  # 去掉查询参数
    for pattern, match_type, status_filter in rules:
        # 状态码过滤
        if status_filter:
            try:
                filter_status = int(status_filter)
                if status != filter_status:
                    continue
            except ValueError:
                pass  # 空字符串表示不过滤状态码
        
        # 匹配类型
        if match_type == 'url_prefix':
            if url_path.startswith(pattern):
                return True, f"{match_type}:{pattern}"
        elif match_type == 'url_contains':
            if pattern in url_path:
                return True, f"{match_type}:{pattern}"
        elif match_type == 'url_exact':
            if url_path == pattern:
                return True, f"{match_type}:{pattern}"
        elif match_type == 'status_only':
            # 仅按状态码匹配（pattern 字段忽略）
            try:
                if status == int(pattern):
                    return True, f"status={pattern}"
            except ValueError:
                pass
    
    return False, ''


def record_error(cursor, parsed):
    """将错误请求写入 error_records 表"""
    try:
        rules = load_whitelist_rules()
        is_expected, matched_rule = match_whitelist(parsed['url'], parsed['status'], rules)
        
        # 从 response_body 中提取 error_message
        error_message = ''
        response_body = parsed.get('response_body', '')
        if response_body:
            try:
                body_json = json.loads(response_body)
                if isinstance(body_json, dict):
                    # 优先取 message 字段，其次取 msg、error
                    error_message = body_json.get('message') or body_json.get('msg') or body_json.get('error') or ''
                    if isinstance(error_message, str):
                        error_message = error_message[:200]  # 限制长度
                    else:
                        error_message = str(error_message)[:200]
            except (json.JSONDecodeError, TypeError):
                # 不是 JSON，直接用响应体前 200 字符
                error_message = response_body[:200]
        
        # 去重：同一秒内相同 URL 和状态码视为重复
        cursor.execute(
            'SELECT id FROM error_records WHERE timestamp=? AND url=? AND status=?',
            (parsed['timestamp'], parsed['url'], parsed['status'])
        )
        if cursor.fetchone():
            return
        
        # 检查 error_message 字段是否存在（兼容旧表结构）
        try:
            cursor.execute('''
                INSERT INTO error_records 
                (timestamp, remote_addr, method, url, status, response_time,
                 body_bytes_sent, upstream_addr, upstream_status, route_name,
                 is_expected, whitelist_rule, error_message)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (
                parsed['timestamp'],
                parsed['remote_addr'],
                parsed['method'],
                parsed['url'],
                parsed['status'],
                parsed['response_time'],
                parsed['body_bytes_sent'],
                parsed.get('upstream_addr', ''),
                parsed.get('upstream_status', ''),
                parsed.get('route_name', ''),
                1 if is_expected else 0,
                matched_rule,
                error_message
            ))
        except Exception:
            # 旧表结构没有 error_message 字段，回退到不带 error_message 的插入
            cursor.execute('''
                INSERT INTO error_records 
                (timestamp, remote_addr, method, url, status, response_time,
                 body_bytes_sent, upstream_addr, upstream_status, route_name,
                 is_expected, whitelist_rule)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (
                parsed['timestamp'],
                parsed['remote_addr'],
                parsed['method'],
                parsed['url'],
                parsed['status'],
                parsed['response_time'],
                parsed['body_bytes_sent'],
                parsed.get('upstream_addr', ''),
                parsed.get('upstream_status', ''),
                parsed.get('route_name', ''),
                1 if is_expected else 0,
                matched_rule
            ))
    except Exception as e:
        log(f"[ERROR_RECORD] 记录错误请求失败: {e}")


def update_error_message(cursor, url, status, message):
    """更新 error_records 表中匹配记录的 error_message 字段
    
    优先更新同接口最新一条空记录；若不存在空记录则覆盖最新一条（兜底），
    防止 error 日志行先于 access 日志入库导致消息丢失。
    url 参数来自 APISIX uri（不含 query string），而入库 url 可能带 query，
    因此匹配时同时支持两种形式。
    """
    try:
        # 检查 error_message 字段是否存在
        cursor.execute("PRAGMA table_info(error_records)")
        columns = [row[1] for row in cursor.fetchall()]
        if 'error_message' not in columns:
            return
        
        # 匹配完整 url 或去掉 query 后的 url（APISIX uri 不带 query）
        url_cond = "(url = ? OR (instr(url, '?') > 0 AND substr(url, 1, instr(url, '?') - 1) = ?))"
        
        # 1) 优先更新最新一条空记录
        cursor.execute(
            f'''
            UPDATE error_records SET error_message = ?
            WHERE id = (
                SELECT id FROM error_records
                WHERE {url_cond} AND status = ?
                  AND (error_message = '' OR error_message IS NULL)
                ORDER BY timestamp DESC LIMIT 1
            )
            ''', (message[:200], url, url, status)
        )
        # 2) 无空记录时覆盖最新一条记录（保证 message 能写入，避免错序丢失）
        if cursor.rowcount == 0:
            cursor.execute(
                f'''
                UPDATE error_records SET error_message = ?
                WHERE id = (
                    SELECT id FROM error_records
                    WHERE {url_cond} AND status = ?
                    ORDER BY timestamp DESC LIMIT 1
                )
                ''', (message[:200], url, url, status)
            )
    except Exception as e:
        log(f"[ERROR_RECORD] 更新 error_message 失败: {e}")


def cleanup_old_error_records():
    """清理超出数量限制的旧错误记录"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT COUNT(*) FROM error_records')
        total = c.fetchone()[0]
        if total > MAX_ERROR_RECORDS:
            delete_count = total - MAX_ERROR_RECORDS
            c.execute('''
                DELETE FROM error_records WHERE id IN (
                    SELECT id FROM error_records ORDER BY timestamp ASC LIMIT ?
                )
            ''', (delete_count,))
            conn.commit()
            log(f"[CLEANUP] 清理了 {delete_count} 条旧错误记录")
        conn.close()
    except Exception as e:
        log(f"[CLEANUP] 清理错误记录失败: {e}")


def parse_error_log(line):
    """解析 APISIX/nginx error log 格式
    
    典型格式:
    2026/08/27 08:46:44 [error] 12345#0: *6789 connect() failed (111: Connection refused) while connecting to upstream, client: 10.109.96.144, server: _, request: "GET /api/v1/chat HTTP/1.1", upstream: "http://10.109.96.100:8080/api/v1/chat", host: "api.example.com"
    """
    try:
        # 提取时间、级别
        m = re.match(r'^(\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2}) \[(\w+)\]', line)
        if not m:
            return None
        
        time_str = m.group(1)
        level = m.group(2)
        
        # 解析时间
        try:
            dt = datetime.strptime(time_str, "%Y/%m/%d %H:%M:%S")
            timestamp = dt.timestamp()
        except Exception:
            timestamp = time.time()
        
        # 提取关键字段
        client = ''
        request = ''
        upstream = ''
        host = ''
        
        client_m = re.search(r'client: ([\d.]+)', line)
        if client_m:
            client = client_m.group(1)
        
        request_m = re.search(r'request: "([^"]*)"', line)
        if request_m:
            request = request_m.group(1)
        
        upstream_m = re.search(r'upstream: "([^"]*)"', line)
        if upstream_m:
            upstream = upstream_m.group(1)
        
        host_m = re.search(r'host: "([^"]*)"', line)
        if host_m:
            host = host_m.group(1)
        
        # 提取核心错误消息（去掉时间/级别/PID 前缀，去掉 client/server/request 等后缀）
        msg_start = line.find('] ') 
        if msg_start >= 0:
            msg = line[msg_start + 2:]
            # 去掉 PID 前缀 (如 "12345#0: *6789 ")
            msg = re.sub(r'^\d+#\d+: \*\d+ ', '', msg)
            # 截断尾部结构化字段
            for field in [', client:', ', server:', ', request:', ', upstream:', ', host:']:
                idx = msg.find(field)
                if idx > 0:
                    msg = msg[:idx]
                    break
        else:
            msg = line
        
        return {
            'timestamp': timestamp,
            'level': level,
            'message': msg.strip(),
            'client': client,
            'request': request,
            'upstream': upstream,
            'host': host,
        }
    except Exception as e:
        log(f"[PARSE_ERR] 解析 error log 失败: {e}")
        return None


def load_error_log_whitelist_rules():
    """从数据库加载 error log 白名单规则"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT pattern, match_type FROM error_log_whitelist')
        rules = c.fetchall()
        conn.close()
        return rules
    except Exception as e:
        log(f"[WHITELIST] 加载 error log 白名单失败: {e}")
        return []


def match_error_log_whitelist(message, level, rules):
    """检查 error log 是否匹配白名单
    
    Returns: (is_expected: bool, matched_rule: str)
    """
    for pattern, match_type in rules:
        if match_type == 'msg_contains':
            if pattern.lower() in message.lower():
                return True, f"msg_contains:{pattern}"
        elif match_type == 'msg_exact':
            if pattern.lower() == message.lower():
                return True, f"msg_exact:{pattern}"
        elif match_type == 'level':
            if level == pattern:
                return True, f"level:{pattern}"
        elif match_type == 'request_prefix':
            # 从 message 中提取 request 路径来匹配
            req_m = re.search(r'request: "(\w+) (\S+)', message)
            if req_m and message.startswith(pattern):
                return True, f"request_prefix:{pattern}"
    return False, ''


def record_error_log(cursor, parsed, raw_line):
    """将 error log 写入 error_logs 表"""
    try:
        rules = load_error_log_whitelist_rules()
        is_expected, matched_rule = match_error_log_whitelist(
            parsed['message'], parsed['level'], rules
        )
        
        # 去重：同一秒内相同消息视为重复
        cursor.execute(
            'SELECT id FROM error_logs WHERE timestamp=? AND message=?',
            (parsed['timestamp'], parsed['message'])
        )
        if cursor.fetchone():
            return
        
        cursor.execute('''
            INSERT INTO error_logs
            (timestamp, level, message, client, request, upstream, host,
             raw_line, is_expected, whitelist_rule)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ''', (
            parsed['timestamp'],
            parsed['level'],
            parsed['message'],
            parsed['client'],
            parsed['request'],
            parsed['upstream'],
            parsed['host'],
            raw_line,
            1 if is_expected else 0,
            matched_rule
        ))
    except Exception as e:
        log(f"[ERROR_LOG] 记录 error log 失败: {e}")


def cleanup_old_error_logs():
    """清理超出数量限制的旧 error log"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT COUNT(*) FROM error_logs')
        total = c.fetchone()[0]
        if total > MAX_ERROR_LOGS:
            delete_count = total - MAX_ERROR_LOGS
            c.execute('''
                DELETE FROM error_logs WHERE id IN (
                    SELECT id FROM error_logs ORDER BY timestamp ASC LIMIT ?
                )
            ''', (delete_count,))
            conn.commit()
            log(f"[CLEANUP] 清理了 {delete_count} 条旧 error log")
        conn.close()
    except Exception as e:
        log(f"[CLEANUP] 清理 error log 失败: {e}")


def reapply_error_log_whitelist():
    """error log 白名单变更后，重新分类已有记录"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        rules = load_error_log_whitelist_rules()
        
        c.execute('SELECT id, message, level FROM error_logs')
        rows = c.fetchall()
        
        updated = 0
        for row_id, message, level in rows:
            is_expected, matched_rule = match_error_log_whitelist(message, level, rules)
            new_expected = 1 if is_expected else 0
            c.execute(
                'UPDATE error_logs SET is_expected=?, whitelist_rule=? WHERE id=?',
                (new_expected, matched_rule, row_id)
            )
            if new_expected != 0:
                updated += 1
        
        conn.commit()
        conn.close()
        log(f"[WHITELIST] error log 重新分类完成，{updated}/{len(rows)} 条标记为预期错误")
    except Exception as e:
        log(f"[WHITELIST] error log 重新分类失败: {e}")


def reapply_whitelist():
    """白名单规则变更后，重新扫描已有错误记录的分类"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        rules = load_whitelist_rules()
        
        c.execute('SELECT id, url, status FROM error_records')
        rows = c.fetchall()
        
        updated = 0
        for row_id, url, status in rows:
            is_expected, matched_rule = match_whitelist(url, status, rules)
            new_expected = 1 if is_expected else 0
            c.execute(
                'UPDATE error_records SET is_expected=?, whitelist_rule=? WHERE id=?',
                (new_expected, matched_rule, row_id)
            )
            if new_expected != 0:
                updated += 1
        
        conn.commit()
        conn.close()
        log(f"[WHITELIST] 重新分类完成，共 {len(rows)} 条记录，{updated} 条标记为预期错误")
    except Exception as e:
        log(f"[WHITELIST] 重新分类失败: {e}")


# ============================================================
# 加载 FastGPT 接口定义
# ============================================================
def load_api_definitions():
    """从 JSON 文件加载 FastGPT 接口定义"""
    try:
        if not os.path.exists(FASTGPT_APIS_FILE):
            log(f"[API] 接口定义文件不存在: {FASTGPT_APIS_FILE}")
            return 0
        
        with open(FASTGPT_APIS_FILE, 'r', encoding='utf-8') as f:
            content = f.read()
            apis = json.loads(content)
        
        log(f"[API] 读取到 {len(apis)} 个接口定义")
        
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        # 清空旧数据
        c.execute('DELETE FROM api_definitions')
        
        # 插入新数据
        inserted = 0
        for api in apis:
            try:
                c.execute('''
                    INSERT INTO api_definitions (method, path, tag, summary)
                    VALUES (?, ?, ?, ?)
                ''', (api['method'], api['path'], api['tag'], api.get('summary', '')))
                inserted += 1
            except Exception as e:
                pass  # 忽略重复
        
        conn.commit()
        conn.close()
        log(f"[API] 成功加载 {inserted} 个接口定义")
        return inserted
    except Exception as e:
        log(f"[API] 加载失败: {e}")
        import traceback
        log(traceback.format_exc())
        return 0

# ============================================================
# HTTP API 服务
# ============================================================
class APIServer(BaseHTTPRequestHandler):
    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        params = parse_qs(parsed.query)
        
        if path == '/api/health':
            self.send_json({'status': 'ok', 'service': 'apisix-log-collector'})
        
        elif path == '/api/recent_requests':
            limit = int(params.get('limit', [100])[0])
            self.send_json(get_recent_requests(limit))
        
        elif path == '/api/uncovered_apis':
            self.send_json(get_uncovered_apis())
        
        elif path == '/api/error_requests':
            self.send_json(get_error_requests())
        
        elif path == '/api/error_records':
            self.send_json(get_error_records(params))
        
        elif path == '/api/error_summary':
            self.send_json(get_error_summary())
        
        elif path == '/api/whitelist':
            self.send_json(get_whitelist())
        
        elif path == '/api/error_logs':
            self.send_json(get_error_logs(params))
        
        elif path == '/api/error_log_summary':
            self.send_json(get_error_log_summary())
        
        elif path == '/api/error_log_whitelist':
            self.send_json(get_error_log_whitelist())
        
        elif path == '/api/coverage':
            self.send_json(get_coverage_stats())
        
        elif path == '/api/stats':
            self.send_json(get_stats())
        
        else:
            self.send_error(404)
    
    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        content_length = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(content_length).decode('utf-8') if content_length > 0 else '{}'
        
        try:
            data = json.loads(body)
        except json.JSONDecodeError:
            self.send_json({'error': '无效的 JSON 数据'})
            return
        
        if path == '/api/whitelist/add':
            self.send_json(add_whitelist_rule(data))
        
        elif path == '/api/whitelist/remove':
            self.send_json(remove_whitelist_rule(data))
        
        elif path == '/api/error_log_whitelist/add':
            self.send_json(add_error_log_whitelist_rule(data))
        
        elif path == '/api/error_log_whitelist/remove':
            self.send_json(remove_error_log_whitelist_rule(data))
        
        else:
            self.send_error(404)
    
    def send_json(self, data):
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        self.wfile.write(json.dumps(data, ensure_ascii=False).encode('utf-8'))
    
    def log_message(self, format, *args):
        pass

def get_recent_requests(limit=100):
    """获取最近的请求记录"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        c.execute('''
            SELECT timestamp, method, url, status, response_time, remote_addr, 
                   upstream_addr, upstream_status
            FROM access_logs
            ORDER BY timestamp DESC
            LIMIT ?
        ''', (limit,))
        
        rows = c.fetchall()
        conn.close()
        
        return {
            'requests': [
                {
                    'timestamp': row[0],
                    'time': datetime.fromtimestamp(row[0]).strftime('%Y-%m-%d %H:%M:%S'),
                    'method': row[1],
                    'url': row[2],
                    'status': row[3],
                    'response_time': row[4],
                    'remote_addr': row[5],
                    'upstream_addr': row[6],
                    'upstream_status': row[7]
                }
                for row in rows
            ]
        }
    except Exception as e:
        return {'error': str(e)}

def get_uncovered_apis():
    """获取未覆盖的接口"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        # 获取所有已访问的 URL
        c.execute('SELECT DISTINCT url FROM access_logs')
        visited_urls = set(row[0].split('?')[0] for row in c.fetchall())  # 移除查询参数
        
        # 获取所有接口定义
        c.execute('SELECT method, path, tag, summary FROM api_definitions')
        all_apis = c.fetchall()
        conn.close()
        
        # 检查哪些接口未被访问
        uncovered = []
        for method, path, tag, summary in all_apis:
            # 简单的路径匹配
            matched = any(url.startswith(path) for url in visited_urls)
            
            if not matched:
                uncovered.append({
                    'method': method,
                    'path': path,
                    'tag': tag,
                    'summary': summary
                })
        
        # 按路径排序
        uncovered.sort(key=lambda x: x['path'])
        
        return {
            'total_apis': len(all_apis),
            'covered': len(all_apis) - len(uncovered),
            'uncovered': uncovered[:100],  # 限制返回数量
            'coverage_rate': (len(all_apis) - len(uncovered)) / len(all_apis) * 100 if all_apis else 0
        }
    except Exception as e:
        return {'error': str(e)}

def get_error_requests():
    """获取错误请求（从 access_logs 实时查询，向后兼容）"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        c.execute('''
            SELECT timestamp, method, url, status, response_time, remote_addr
            FROM access_logs
            WHERE status >= 400
            ORDER BY timestamp DESC
            LIMIT 100
        ''')
        
        rows = c.fetchall()
        conn.close()
        
        return {
            'errors': [
                {
                    'timestamp': row[0],
                    'time': datetime.fromtimestamp(row[0]).strftime('%Y-%m-%d %H:%M:%S'),
                    'method': row[1],
                    'url': row[2],
                    'status': row[3],
                    'response_time': row[4],
                    'remote_addr': row[5]
                }
                for row in rows
            ]
        }
    except Exception as e:
        return {'error': str(e)}


def get_error_records(params):
    """获取持久化的错误记录（支持分页、分类过滤）
    
    参数:
    - limit: 返回条数（默认 200）
    - expected: 过滤分类（1=预期错误, 0=真实异常, 不传=全部）
    - status: 按状态码过滤
    - keyword: URL 关键词搜索
    """
    try:
        limit = int(params.get('limit', [200])[0])
        expected = params.get('expected', [None])[0]
        status_filter = params.get('status', [None])[0]
        keyword = params.get('keyword', [None])[0]
        
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        conditions = []
        values = []
        
        if expected is not None:
            conditions.append('is_expected = ?')
            values.append(int(expected))
        if status_filter is not None:
            conditions.append('status = ?')
            values.append(int(status_filter))
        if keyword is not None:
            conditions.append('url LIKE ?')
            values.append(f'%{keyword}%')
        
        where_clause = ' AND '.join(conditions) if conditions else '1=1'
        values.append(limit)
        
        c.execute(f'''
            SELECT timestamp, method, url, status, response_time, remote_addr,
                   upstream_addr, upstream_status, is_expected, whitelist_rule
            FROM error_records
            WHERE {where_clause}
            ORDER BY timestamp DESC
            LIMIT ?
        ''', values)
        
        rows = c.fetchall()
        
        # 总数统计
        c.execute(f'SELECT COUNT(*) FROM error_records WHERE {where_clause}', values[:-1])
        total = c.fetchone()[0]
        
        conn.close()
        
        return {
            'total': total,
            'records': [
                {
                    'timestamp': row[0],
                    'time': datetime.fromtimestamp(row[0]).strftime('%Y-%m-%d %H:%M:%S'),
                    'method': row[1],
                    'url': row[2],
                    'status': row[3],
                    'response_time': row[4],
                    'remote_addr': row[5],
                    'upstream_addr': row[6],
                    'upstream_status': row[7],
                    'is_expected': bool(row[8]),
                    'whitelist_rule': row[9]
                }
                for row in rows
            ]
        }
    except Exception as e:
        return {'error': str(e)}


def get_error_summary():
    """错误记录汇总统计：按状态码和 URL 分组，区分预期/真实异常"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        # 总体统计
        c.execute('SELECT COUNT(*), SUM(is_expected) FROM error_records')
        total, expected_count = c.fetchone()
        total = total or 0
        expected_count = expected_count or 0
        
        # 按状态码分组
        c.execute('''
            SELECT status, COUNT(*) as cnt, SUM(is_expected) as expected_cnt
            FROM error_records
            GROUP BY status
            ORDER BY cnt DESC
        ''')
        status_groups = [
            {
                'status': row[0],
                'count': row[1],
                'expected': row[2] or 0,
                'real': row[1] - (row[2] or 0)
            }
            for row in c.fetchall()
        ]
        
        # 高频错误 URL Top 20
        c.execute('''
            SELECT url, status, COUNT(*) as cnt, MAX(is_expected) as is_expected
            FROM error_records
            GROUP BY url, status
            ORDER BY cnt DESC
            LIMIT 20
        ''')
        top_urls = [
            {
                'url': row[0],
                'status': row[1],
                'count': row[2],
                'is_expected': bool(row[3])
            }
            for row in c.fetchall()
        ]
        
        conn.close()
        
        return {
            'total_errors': total,
            'expected_errors': expected_count,
            'real_errors': total - expected_count,
            'by_status': status_groups,
            'top_urls': top_urls
        }
    except Exception as e:
        return {'error': str(e)}


# ============================================================
# 白名单管理 API
# ============================================================

def get_whitelist():
    """获取所有白名单规则"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT id, pattern, match_type, status_filter, description, created_at FROM error_whitelist ORDER BY id')
        rows = c.fetchall()
        conn.close()
        
        return {
            'rules': [
                {
                    'id': row[0],
                    'pattern': row[1],
                    'match_type': row[2],
                    'status_filter': row[3],
                    'description': row[4],
                    'created_at': datetime.fromtimestamp(row[5]).strftime('%Y-%m-%d %H:%M:%S') if row[5] else ''
                }
                for row in rows
            ]
        }
    except Exception as e:
        return {'error': str(e)}


def add_whitelist_rule(data):
    """添加白名单规则
    
    参数:
    - pattern: 匹配模式（URL 前缀/关键词/精确路径/状态码）
    - match_type: url_prefix | url_contains | url_exact | status_only
    - status_filter: 可选，限定特定状态码（如 404）
    - description: 规则说明
    """
    try:
        pattern = data.get('pattern', '').strip()
        match_type = data.get('match_type', 'url_prefix').strip()
        status_filter = str(data.get('status_filter', '')).strip()
        description = data.get('description', '').strip()
        
        if not pattern and match_type != 'status_only':
            return {'error': 'pattern 不能为空'}
        if match_type not in ('url_prefix', 'url_contains', 'url_exact', 'status_only'):
            return {'error': f'不支持的 match_type: {match_type}'}
        
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('''
            INSERT INTO error_whitelist (pattern, match_type, status_filter, description)
            VALUES (?, ?, ?, ?)
        ''', (pattern, match_type, status_filter, description))
        conn.commit()
        rule_id = c.lastrowid
        conn.close()
        
        # 重新分类已有错误记录
        reapply_whitelist()
        
        log(f"[WHITELIST] 新增规则 #{rule_id}: {match_type}:{pattern} (status={status_filter or 'any'})")
        return {'status': 'ok', 'id': rule_id}
    except sqlite3.IntegrityError:
        return {'error': '该规则已存在'}
    except Exception as e:
        return {'error': str(e)}


def remove_whitelist_rule(data):
    """删除白名单规则"""
    try:
        rule_id = data.get('id')
        if not rule_id:
            return {'error': '缺少 id 参数'}
        
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('DELETE FROM error_whitelist WHERE id=?', (rule_id,))
        if c.rowcount == 0:
            conn.close()
            return {'error': f'规则 #{rule_id} 不存在'}
        conn.commit()
        conn.close()
        
        # 重新分类已有错误记录
        reapply_whitelist()
        
        log(f"[WHITELIST] 删除规则 #{rule_id}")
        return {'status': 'ok'}
    except Exception as e:
        return {'error': str(e)}


# ============================================================
# Error Log 查询 & 白名单管理 API
# ============================================================

def get_error_logs(params):
    """获取 APISIX error log 记录（支持分页、分类过滤）
    
    参数:
    - limit: 返回条数（默认 200）
    - expected: 过滤（1=预期, 0=真实异常, 不传=全部）
    - level: 按级别过滤（error/warn/crit）
    - keyword: 消息关键词搜索
    """
    try:
        limit = int(params.get('limit', [200])[0])
        expected = params.get('expected', [None])[0]
        level_filter = params.get('level', [None])[0]
        keyword = params.get('keyword', [None])[0]
        
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        conditions = []
        values = []
        
        if expected is not None:
            conditions.append('is_expected = ?')
            values.append(int(expected))
        if level_filter is not None:
            conditions.append('level = ?')
            values.append(level_filter)
        if keyword is not None:
            conditions.append('message LIKE ?')
            values.append(f'%{keyword}%')
        
        where_clause = ' AND '.join(conditions) if conditions else '1=1'
        values.append(limit)
        
        c.execute(f'''
            SELECT timestamp, level, message, client, request, upstream, host,
                   is_expected, whitelist_rule
            FROM error_logs
            WHERE {where_clause}
            ORDER BY timestamp DESC
            LIMIT ?
        ''', values)
        
        rows = c.fetchall()
        
        # 总数
        c.execute(f'SELECT COUNT(*) FROM error_logs WHERE {where_clause}', values[:-1])
        total = c.fetchone()[0]
        
        conn.close()
        
        return {
            'total': total,
            'logs': [
                {
                    'timestamp': row[0],
                    'time': datetime.fromtimestamp(row[0]).strftime('%Y-%m-%d %H:%M:%S'),
                    'level': row[1],
                    'message': row[2],
                    'client': row[3],
                    'request': row[4],
                    'upstream': row[5],
                    'host': row[6],
                    'is_expected': bool(row[7]),
                    'whitelist_rule': row[8]
                }
                for row in rows
            ]
        }
    except Exception as e:
        return {'error': str(e)}


def get_error_log_summary():
    """Error log 汇总统计"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        # 总体
        c.execute('SELECT COUNT(*), SUM(is_expected) FROM error_logs')
        total, expected_count = c.fetchone()
        total = total or 0
        expected_count = expected_count or 0
        
        # 按级别分组
        c.execute('''
            SELECT level, COUNT(*) as cnt, SUM(is_expected) as expected_cnt
            FROM error_logs
            GROUP BY level
            ORDER BY cnt DESC
        ''')
        level_groups = [
            {
                'level': row[0],
                'count': row[1],
                'expected': row[2] or 0,
                'real': row[1] - (row[2] or 0)
            }
            for row in c.fetchall()
        ]
        
        # 高频错误消息 Top 20（按消息去重聚合）
        c.execute('''
            SELECT message, level, COUNT(*) as cnt, MAX(is_expected) as is_expected
            FROM error_logs
            GROUP BY message, level
            ORDER BY cnt DESC
            LIMIT 20
        ''')
        top_messages = [
            {
                'message': row[0],
                'level': row[1],
                'count': row[2],
                'is_expected': bool(row[3])
            }
            for row in c.fetchall()
        ]
        
        conn.close()
        
        return {
            'total': total,
            'expected': expected_count,
            'real': total - expected_count,
            'by_level': level_groups,
            'top_messages': top_messages
        }
    except Exception as e:
        return {'error': str(e)}


def get_error_log_whitelist():
    """获取 error log 白名单规则"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT id, pattern, match_type, description, created_at FROM error_log_whitelist ORDER BY id')
        rows = c.fetchall()
        conn.close()
        
        return {
            'rules': [
                {
                    'id': row[0],
                    'pattern': row[1],
                    'match_type': row[2],
                    'description': row[3],
                    'created_at': datetime.fromtimestamp(row[4]).strftime('%Y-%m-%d %H:%M:%S') if row[4] else ''
                }
                for row in rows
            ]
        }
    except Exception as e:
        return {'error': str(e)}


def add_error_log_whitelist_rule(data):
    """添加 error log 白名单规则
    
    参数:
    - pattern: 匹配关键词（如 "Connection refused"、"upstream timed out"）
    - match_type: msg_contains | msg_exact | level
    - description: 规则说明
    """
    try:
        pattern = data.get('pattern', '').strip()
        match_type = data.get('match_type', 'msg_contains').strip()
        description = data.get('description', '').strip()
        
        if not pattern:
            return {'error': 'pattern 不能为空'}
        if match_type not in ('msg_contains', 'msg_exact', 'level'):
            return {'error': f'不支持的 match_type: {match_type}'}
        
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('''
            INSERT INTO error_log_whitelist (pattern, match_type, description)
            VALUES (?, ?, ?)
        ''', (pattern, match_type, description))
        conn.commit()
        rule_id = c.lastrowid
        conn.close()
        
        # 重新分类
        reapply_error_log_whitelist()
        
        log(f"[WHITELIST] 新增 error log 规则 #{rule_id}: {match_type}:{pattern}")
        return {'status': 'ok', 'id': rule_id}
    except sqlite3.IntegrityError:
        return {'error': '该规则已存在'}
    except Exception as e:
        return {'error': str(e)}


def remove_error_log_whitelist_rule(data):
    """删除 error log 白名单规则"""
    try:
        rule_id = data.get('id')
        if not rule_id:
            return {'error': '缺少 id 参数'}
        
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('DELETE FROM error_log_whitelist WHERE id=?', (rule_id,))
        if c.rowcount == 0:
            conn.close()
            return {'error': f'规则 #{rule_id} 不存在'}
        conn.commit()
        conn.close()
        
        reapply_error_log_whitelist()
        
        log(f"[WHITELIST] 删除 error log 规则 #{rule_id}")
        return {'status': 'ok'}
    except Exception as e:
        return {'error': str(e)}


def get_coverage_stats():
    """获取覆盖率统计"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        c.execute('SELECT COUNT(*) FROM api_definitions')
        total_apis = c.fetchone()[0]
        
        # 获取已访问的 URL
        c.execute('SELECT DISTINCT url FROM access_logs')
        visited_urls = set(row[0].split('?')[0] for row in c.fetchall())
        
        # 获取所有接口定义
        c.execute('SELECT path FROM api_definitions')
        all_paths = [row[0] for row in c.fetchall()]
        
        conn.close()
        
        # 计算覆盖的接口数
        covered = sum(1 for path in all_paths if any(url.startswith(path) for url in visited_urls))
        
        coverage_rate = (covered / total_apis * 100) if total_apis > 0 else 0
        
        return {
            'total_apis': total_apis,
            'covered': covered,
            'visited_urls': len(visited_urls),
            'coverage_rate': coverage_rate
        }
    except Exception as e:
        return {'error': str(e)}

def get_stats():
    """获取总体统计"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        c.execute('SELECT COUNT(*) FROM access_logs')
        total_requests = c.fetchone()[0]
        
        c.execute('SELECT COUNT(*) FROM access_logs WHERE status >= 400')
        error_requests = c.fetchone()[0]
        
        c.execute('SELECT AVG(response_time) FROM access_logs')
        avg_response_time = c.fetchone()[0] or 0
        
        one_hour_ago = time.time() - 3600
        c.execute('SELECT COUNT(*) FROM access_logs WHERE timestamp > ?', (one_hour_ago,))
        recent_requests = c.fetchone()[0]
        
        conn.close()
        
        return {
            'total_requests': total_requests,
            'error_requests': error_requests,
            'error_rate': (error_requests / total_requests * 100) if total_requests > 0 else 0,
            'avg_response_time': avg_response_time,
            'recent_requests_1h': recent_requests
        }
    except Exception as e:
        return {'error': str(e)}

# ============================================================
# 主函数
# ============================================================
def main():
    log("=" * 60)
    log("APISIX 访问日志采集服务 v4（含 error log 采集 + 白名单分类）")
    log("=" * 60)
    
    # 初始化数据库
    init_db()
    
    # 加载接口定义
    api_count = load_api_definitions()
    log(f"[INIT] 接口定义加载完成: {api_count} 个")
    
    # 启动日志采集线程
    def collect_loop():
        while True:
            collect_logs()
            time.sleep(COLLECT_INTERVAL)
    
    collect_thread = threading.Thread(target=collect_loop, daemon=True)
    collect_thread.start()
    log(f"[START] 日志采集已启动，间隔 {COLLECT_INTERVAL} 秒")
    
    # 启动 HTTP 服务器
    server_port = 8888
    server = HTTPServer(('0.0.0.0', server_port), APIServer)
    log(f"[START] HTTP API 服务已启动: http://0.0.0.0:{server_port}")
    log(f"[API] 端点:")
    log(f"  - /api/health")
    log(f"  - /api/recent_requests?limit=100")
    log(f"  - /api/uncovered_apis")
    log(f"  - /api/error_requests        (实时错误请求，向后兼容)")
    log(f"  - /api/error_records          (持久化错误记录，支持分页/分类)")
    log(f"  - /api/error_summary          (错误汇总统计)")
    log(f"  - /api/whitelist              (查看白名单规则)")
    log(f"  - POST /api/whitelist/add     (添加白名单规则)")
    log(f"  - POST /api/whitelist/remove  (删除白名单规则)")
    log(f"  - /api/error_logs             (APISIX error log 记录)")
    log(f"  - /api/error_log_summary      (error log 汇总统计)")
    log(f"  - /api/error_log_whitelist    (查看 error log 白名单)")
    log(f"  - POST /api/error_log_whitelist/add    (添加 error log 白名单)")
    log(f"  - POST /api/error_log_whitelist/remove (删除 error log 白名单)")
    log(f"  - /api/coverage")
    log(f"  - /api/stats")
    log("=" * 60)
    
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("\n[STOP] 服务已停止")
        server.shutdown()

if __name__ == '__main__':
    main()
