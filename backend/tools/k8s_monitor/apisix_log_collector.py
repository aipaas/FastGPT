#!/usr/bin/env python3
"""
APISIX 访问日志采集服务 v2
- 定期从 kubectl logs 获取 APISIX 访问日志
- 解析日志并存储到 SQLite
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
MAX_LOG_LINES = 10000  # 最大存储日志条数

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
    
    # 创建索引
    c.execute('CREATE INDEX IF NOT EXISTS idx_timestamp ON access_logs(timestamp)')
    c.execute('CREATE INDEX IF NOT EXISTS idx_url ON access_logs(url)')
    c.execute('CREATE INDEX IF NOT EXISTS idx_status ON access_logs(status)')
    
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
        cmd = f"kubectl logs -n {APISIX_NAMESPACE} -l {APISIX_POD_LABEL} --since=1m --tail=500"
        result = subprocess.run(cmd.split(), capture_output=True, text=True, timeout=10)
        
        if result.returncode != 0:
            log(f"[COLLECT] kubectl 失败: {result.stderr}")
            return 0
        
        logs = result.stdout.strip().split('\n')
        count = 0
        
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        for line in logs:
            if not line.strip():
                continue
            
            # 跳过非 access log 行（如 error log）
            if 'warn]' in line or 'error]' in line or 'E0827' in line:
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
        
        conn.commit()
        conn.close()
        
        # 清理旧数据
        cleanup_old_logs()
        
        if count > 0:
            log(f"[COLLECT] 采集到 {count} 条新日志")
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
            'route_name': ''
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
        
        elif path == '/api/coverage':
            self.send_json(get_coverage_stats())
        
        elif path == '/api/stats':
            self.send_json(get_stats())
        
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
    """获取错误请求"""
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
    log("APISIX 访问日志采集服务 v2")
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
    log(f"  - /api/error_requests")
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
