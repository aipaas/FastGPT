#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Mock OAuth 2.0 IdP（FastGPT SSO / 通用 OAuth2 登录验证）。

设计口径与平台其它 Mock 一致：
  - 一个实例一个端口，`/health` 是就绪门，`/config` 回显非敏感参数，`/log` 是调用留痕；
  - 被测协议是标准的 authorize / token / userinfo 三个端点；
  - 默认自动放行（无登录页），便于 CI 与手工联调；可通过 `?user=` 指定要登录的 mock 用户。

被测程序（FastGPT fastgpt-sso 的 oauth2 provider）预期：
  GET  {base}/oauth/authorize?redirect_uri=&client_id=&response_type=code&scope=&state=
       -> 302 {redirect_uri}?code=...&state=...
  POST {base}/oauth/token   (application/x-www-form-urlencoded)
       grant_type=authorization_code&code=&client_id=&client_secret=&redirect_uri=
       -> {"access_token": "...", "token_type": "Bearer", "expires_in": 3600}
  GET  {base}/oauth/userinfo  Authorization: Bearer <access_token>
       -> {"data": {"username": "...", "name": "...", "email": "...", "avatar": "..."}}

控制面（仅平台回环读取）：GET /health /config /log /users /（使用说明页）。
"""

from __future__ import annotations

import argparse
import json
import secrets
import shutil
import threading
import time
from collections import deque
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse, urlunparse

_SERVICE = "mock-oauth2-server"
_VERSION = "1.0.0"
DEFAULT_PORT = 19007
_LOG_MAX = 200

_ARGS: dict = {}
_USERS: dict[str, dict] = {}
_CODES: dict[str, dict] = {}
_TOKENS: dict[str, dict] = {}
_LOCK = threading.Lock()
_LOG: deque = deque(maxlen=_LOG_MAX)
_LOG_COUNTS: dict[str, int] = {}
_STARTED_AT = time.time()


def _now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def _log(entry: dict) -> None:
    with _LOCK:
        _LOG.append(entry)
        api = entry.get("api") or entry.get("path") or "?"
        _LOG_COUNTS[api] = _LOG_COUNTS.get(api, 0) + 1


def _log_snapshot() -> dict:
    with _LOCK:
        return {"running": True, "entries": list(_LOG), "counts": dict(_LOG_COUNTS)}


def _default_users() -> list[dict]:
    return [
        {"username": "qa-user", "memberName": "QA User", "contact": "qa-user@example.com", "avatar": ""},
        {"username": "qa-user-2", "memberName": "QA User 2", "contact": "qa-user-2@example.com", "avatar": ""},
    ]


def _normalize_users(raw: list) -> list[dict]:
    out: list[dict] = []
    seen: set[str] = set()
    for item in raw or []:
        if not isinstance(item, dict):
            continue
        username = str(item.get("username") or item.get("name") or "").strip()
        if not username or username in seen:
            continue
        seen.add(username)
        out.append({
            "username": username,
            "memberName": str(item.get("memberName") or item.get("member_name") or item.get("name") or username),
            "contact": str(item.get("contact") or item.get("email") or f"{username}@example.com"),
            "avatar": str(item.get("avatar") or ""),
        })
    return out or _default_users()


def _load_users(data_dir: Path, users_json: str, users_file: str) -> list[dict]:
    if users_json.strip():
        try:
            return _normalize_users(json.loads(users_json))
        except Exception:
            return _default_users()
    path = Path(users_file) if users_file.strip() else (data_dir / "users.json")
    if path.exists():
        try:
            return _normalize_users(json.loads(path.read_text(encoding="utf-8")))
        except Exception:
            return _default_users()
    return _default_users()


def _user_public(user: dict) -> dict:
    return {
        "username": user["username"],
        "name": user["memberName"],
        "email": user["contact"],
        "avatar": user["avatar"],
    }


def _err(status: int, error: str, description: str) -> tuple[int, dict]:
    return status, {"error": error, "error_description": description}


def _choose_user(query: dict) -> dict | None:
    requested = (query.get("user") or query.get("login_hint") or [""])[0].strip()
    if requested:
        return _USERS.get(requested)
    default = str(_ARGS.get("default_user") or "").strip()
    if default and default in _USERS:
        return _USERS[default]
    return next(iter(_USERS.values())) if _USERS else None


def _redirect_with(redirect_uri: str, params: dict[str, str]) -> str:
    parsed = urlparse(redirect_uri)
    query = parse_qs(parsed.query)
    for key, value in params.items():
        if value:
            query[key] = [value]
    return urlunparse((parsed.scheme, parsed.netloc, parsed.path,
                       parsed.params, urlencode(query, doseq=True), parsed.fragment))


def _endpoints(base: str) -> dict:
    return {
        "authorize": f"{base}/oauth/authorize",
        "token": f"{base}/oauth/token",
        "userinfo": f"{base}/oauth/userinfo",
        "userinfo_alias": f"{base}/api/user",
    }


def _fastgpt_sso_config(base: str) -> dict:
    """FastGPT SSO 对接所需的 6 个核心参数（client_secret 是 mock 假凭证，故意暴露）。"""
    return {
        "OAUTH2_AUTHORIZE_URL": f"{base}/oauth/authorize",
        "OAUTH2_CLIENT_ID": str(_ARGS.get("client_id") or ""),
        "OAUTH2_CLIENT_SECRET": str(_ARGS.get("client_secret") or ""),
        "OAUTH2_TOKEN_URL": f"{base}/oauth/token",
        "OAUTH2_USER_INFO_URL": f"{base}/oauth/userinfo",
        "OAUTH2_USERNAME_MAP": "data.username",
    }


def _config_payload(base: str) -> dict:
    return {
        "service": _SERVICE,
        "version": _VERSION,
        "instance": _ARGS.get("instance_name") or "Mock OAuth2",
        "started_at": _STARTED_AT,
        "host": _ARGS.get("host"),
        "port": _ARGS.get("port"),
        "base_url": base,
        "client_id": _ARGS.get("client_id"),
        "scope": _ARGS.get("scope"),
        "default_user": _ARGS.get("default_user"),
        "require_secret": bool(_ARGS.get("require_secret")),
        "token_ttl": int(_ARGS.get("token_ttl") or 3600),
        "code_ttl": int(_ARGS.get("code_ttl") or 300),
        "users": [{"username": u["username"], "name": u["memberName"], "email": u["contact"]} for u in _USERS.values()],
        "endpoints": _endpoints(base),
        "fastgpt_sso_config": _fastgpt_sso_config(base),
        "fastgpt_sso_mapping": {
            "OAUTH2_AUTHORIZE_URL": f"{base}/oauth/authorize",
            "OAUTH2_TOKEN_URL": f"{base}/oauth/token",
            "OAUTH2_USER_INFO_URL": f"{base}/oauth/userinfo",
            "OAUTH2_CLIENT_ID": _ARGS.get("client_id"),
            "OAUTH2_CLIENT_SECRET": _ARGS.get("client_secret"),
            "OAUTH2_SCOPE": _ARGS.get("scope"),
            "OAUTH2_USERNAME_MAP": "data.username",
            "OAUTH2_MEMBER_NAME_MAP": "data.name",
            "OAUTH2_CONTACT_MAP": "data.email",
            "OAUTH2_AVATAR_MAP": "data.avatar",
        },
    }


def _usage_html(base: str) -> bytes:
    users = "".join(f"<li><code>{u['username']}</code> — {u['memberName']} ({u['contact']})</li>"
                    for u in _USERS.values())
    return f"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>Mock OAuth 2.0</title>
<style>body{{font-family:system-ui,sans-serif;max-width:860px;margin:40px auto;line-height:1.6;padding:0 16px}}
code{{background:#f2f4f7;padding:2px 5px;border-radius:4px}}pre{{background:#f7f8fa;padding:12px;overflow:auto}}</style>
</head><body>
<h1>Mock OAuth 2.0</h1>
<p>实例：<b>{_ARGS.get('instance_name')}</b>　Base URL：<code>{base}</code></p>
<h2>端点</h2>
<ul>
<li>授权：<code>GET {base}/oauth/authorize</code></li>
<li>换 token：<code>POST {base}/oauth/token</code></li>
<li>用户信息：<code>GET {base}/oauth/userinfo</code>（别名 <code>/api/user</code>）</li>
<li>控制面：<code>/health</code> <code>/config</code> <code>/log</code> <code>/users</code></li>
</ul>
<h2>Mock 用户</h2><ul>{users}</ul>
<p>在授权 URL 上追加 <code>&amp;user=用户名</code> 可指定本次登录的用户；不指定时使用
<code>{_ARGS.get('default_user')}</code>。</p>
<h2>FastGPT SSO 配置（6 项核心参数）</h2>
<p>也可直接请求 <code>GET {base}/fastgpt-sso-config</code> 获取同样内容。</p>
<pre>{chr(10).join(f'{k}={v}' for k, v in _fastgpt_sso_config(base).items())}</pre>
</body></html>""".encode("utf-8")


class OAuth2Handler(BaseHTTPRequestHandler):
    server_version = f"{_SERVICE}/{_VERSION}"
    # 被测方和平台轮询都会频繁建连；HTTP/1.0 + Connection: close 让每个请求处理完就退出线程，
    # 避免 HTTP/1.1 keep-alive 在轮询场景下堆积 CLOSE-WAIT 线程把服务拖死。
    protocol_version = "HTTP/1.0"

    def setup(self) -> None:
        super().setup()
        # 慢客户端/半开连接最多占住一个线程 15s，然后由框架关闭
        try:
            self.connection.settimeout(15)
        except Exception:
            pass

    def log_message(self, fmt: str, *args) -> None:  # 静音默认访问日志（留痕走 /log）
        return

    # ---------- helpers ----------
    def _base(self) -> str:
        host = self.headers.get("Host") or f"{_ARGS.get('host')}:{_ARGS.get('port')}"
        return f"http://{host}"

    def _json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Connection", "close")
        self.close_connection = True
        self.end_headers()
        try:
            self.wfile.write(body)
        except OSError:
            pass

    def _html(self, status: int, body: bytes) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.close_connection = True
        self.end_headers()
        try:
            self.wfile.write(body)
        except OSError:
            pass

    def _redirect(self, location: str) -> None:
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.close_connection = True
        self.end_headers()

    def _read_body(self) -> tuple[dict, str]:
        length = int(self.headers.get("Content-Length", "0") or 0)
        raw = self.rfile.read(length) if length else b""
        text = raw.decode("utf-8", "replace")
        ctype = (self.headers.get("Content-Type") or "").lower()
        if "application/json" in ctype:
            try:
                data = json.loads(text) if text.strip() else {}
                return (data if isinstance(data, dict) else {}), text
            except Exception:
                return {}, text
        data = {k: v[0] for k, v in parse_qs(text).items()}
        return data, text

    def _record(self, path: str, status: int, started: float, user: str = "", note: str = "") -> None:
        _log({
            "ts": _now_iso(),
            "method": self.command,
            "path": path,
            "status": status,
            "duration_ms": round((time.time() - started) * 1000),
            "user": user,
            "note": note,
        })

    def _bearer(self) -> str:
        auth = self.headers.get("Authorization") or ""
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        return ""

    # ---------- HTTP ----------
    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        self.end_headers()

    def do_GET(self) -> None:
        started = time.time()
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        if path == "/health":
            self._record(path, 200, started)
            return self._json(200, {"status": "ok", "service": _SERVICE, "instance": _ARGS.get("instance_name")})

        if path == "/config":
            self._record(path, 200, started)
            return self._json(200, _config_payload(self._base()))

        if path in ("/fastgpt-sso-config", "/oauth2/config"):
            self._record(path, 200, started)
            return self._json(200, _fastgpt_sso_config(self._base()))

        if path == "/users":
            self._record(path, 200, started)
            return self._json(200, {"users": _config_payload(self._base())["users"]})

        if path == "/log":
            self._record(path, 200, started)
            return self._json(200, _log_snapshot())

        if path in ("/", "/index.html"):
            self._record(path, 200, started)
            return self._html(200, _usage_html(self._base()))

        if path == "/oauth/authorize":
            return self._authorize(query, started)

        if path in ("/oauth/userinfo", "/api/user", "/userinfo"):
            return self._userinfo(query, started)

        if path == "/oauth/callback-demo":
            code = (query.get("code") or [""])[0]
            state = (query.get("state") or [""])[0]
            self._record(path, 200, started, note="demo callback")
            body = f"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>Mock OAuth 2.0 — 授权成功</title>
<style>body{{font-family:system-ui,sans-serif;max-width:760px;margin:40px auto;line-height:1.6;padding:0 16px}}
code,pre{{background:#f2f4f7;border-radius:4px}}code{{padding:2px 5px}}pre{{padding:12px;overflow:auto}}</style>
</head><body><h1>授权成功</h1>
<p>code：<code>{code or '(缺失)'}</code>　state：<code>{state or '(无)'}</code></p>
<p>用下面的命令换 access_token：</p>
<pre>curl -s -X POST {self._base()}/oauth/token \\
  -H "Content-Type: application/x-www-form-urlencoded" \\
  -d "grant_type=authorization_code&amp;code={code}&amp;client_id={_ARGS.get('client_id')}&amp;client_secret={_ARGS.get('client_secret')}"</pre>
<p>结果里的 access_token 可直接用于 <code>GET /oauth/userinfo</code>。</p>
</body></html>""".encode("utf-8")
            return self._html(200, body)

        self._record(path, 404, started, note="not found")
        return self._json(404, {"error": "not_found", "path": path})

    def do_POST(self) -> None:
        started = time.time()
        parsed = urlparse(self.path)
        path = parsed.path
        if path == "/oauth/token":
            return self._token(started)
        self._record(path, 404, started, note="not found")
        return self._json(404, {"error": "not_found", "path": path})

    # ---------- OAuth2 ----------
    def _authorize(self, query: dict, started: float) -> None:
        redirect_uri = (query.get("redirect_uri") or [""])[0].strip()
        client_id = (query.get("client_id") or [""])[0].strip()
        state = (query.get("state") or [""])[0]
        if not redirect_uri:
            self._record("/oauth/authorize", 400, started, note="missing redirect_uri")
            return self._json(*_err(400, "invalid_request", "redirect_uri is required"))
        expected_client = str(_ARGS.get("client_id") or "")
        if expected_client and client_id and client_id != expected_client:
            self._record("/oauth/authorize", 400, started, note="client_id mismatch")
            return self._json(*_err(400, "unauthorized_client", f"client_id must be {expected_client}"))

        user = _choose_user(query)
        if user is None:
            self._record("/oauth/authorize", 400, started, note="unknown user")
            return self._json(*_err(400, "invalid_request",
                                    "unknown user; available: " + ", ".join(_USERS.keys())))

        code = "mock-code-" + secrets.token_urlsafe(18)
        with _LOCK:
            _CODES[code] = {
                "user": user,
                "redirect_uri": redirect_uri,
                "client_id": client_id or expected_client,
                "expires_at": time.time() + int(_ARGS.get("code_ttl") or 300),
            }
        location = _redirect_with(redirect_uri, {"code": code, "state": state})
        self._record("/oauth/authorize", 302, started, user=user["username"], note="auto-approve")
        return self._redirect(location)

    def _token(self, started: float) -> None:
        body, raw = self._read_body()
        grant_type = str(body.get("grant_type") or "authorization_code")
        code = str(body.get("code") or "").strip()
        client_id = str(body.get("client_id") or "").strip()
        client_secret = str(body.get("client_secret") or "")
        redirect_uri = str(body.get("redirect_uri") or "").strip()

        if grant_type != "authorization_code":
            self._record("/oauth/token", 400, started, note="unsupported grant_type")
            return self._json(*_err(400, "unsupported_grant_type", "only authorization_code is supported"))
        if not code:
            self._record("/oauth/token", 400, started, note="missing code")
            return self._json(*_err(400, "invalid_request", "code is required"))

        with _LOCK:
            record = _CODES.get(code)
            if not record:
                self._record("/oauth/token", 400, started, note="unknown code")
                return self._json(*_err(400, "invalid_grant", "code is invalid or already used"))
            if record["expires_at"] < time.time():
                _CODES.pop(code, None)
                self._record("/oauth/token", 400, started, note="expired code")
                return self._json(*_err(400, "invalid_grant", "code expired"))
            expected_client = str(_ARGS.get("client_id") or "")
            if expected_client and client_id and client_id != expected_client:
                self._record("/oauth/token", 400, started, note="client_id mismatch")
                return self._json(*_err(400, "invalid_client", f"client_id must be {expected_client}"))
            if bool(_ARGS.get("require_secret")):
                expected_secret = str(_ARGS.get("client_secret") or "")
                if client_secret != expected_secret:
                    self._record("/oauth/token", 401, started, note="client_secret mismatch")
                    return self._json(*_err(401, "invalid_client", "client_secret is incorrect"))
            if redirect_uri and record.get("redirect_uri") and redirect_uri != record["redirect_uri"]:
                self._record("/oauth/token", 400, started, note="redirect_uri mismatch")
                return self._json(*_err(400, "invalid_grant", "redirect_uri does not match authorize request"))
            _CODES.pop(code, None)
            access_token = "mock-access-" + secrets.token_urlsafe(24)
            token_ttl = int(_ARGS.get("token_ttl") or 3600)
            _TOKENS[access_token] = {
                "user": record["user"],
                "expires_at": time.time() + token_ttl,
            }

        self._record("/oauth/token", 200, started, user=record["user"]["username"], note="issued")
        return self._json(200, {
            "access_token": access_token,
            "token_type": "Bearer",
            "expires_in": token_ttl,
            "scope": _ARGS.get("scope") or "",
        })

    def _userinfo(self, query: dict, started: float) -> None:
        token = self._bearer() or (query.get("access_token") or [""])[0].strip()
        if not token:
            self._record("/oauth/userinfo", 401, started, note="missing bearer token")
            return self._json(*_err(401, "invalid_token", "missing bearer token"))
        with _LOCK:
            record = _TOKENS.get(token)
            if not record:
                self._record("/oauth/userinfo", 401, started, note="unknown token")
                return self._json(*_err(401, "invalid_token", "unknown or expired access_token"))
            if record["expires_at"] < time.time():
                _TOKENS.pop(token, None)
                self._record("/oauth/userinfo", 401, started, note="expired token")
                return self._json(*_err(401, "invalid_token", "access_token expired"))
            user = record["user"]

        data = _user_public(user)
        self._record("/oauth/userinfo", 200, started, user=user["username"])
        # 同时给顶层字段与 FastGPT 默认映射使用的 data.*，方便不同客户端直接取用
        return self._json(200, {
            "sub": user["username"],
            "username": data["username"],
            "name": data["name"],
            "email": data["email"],
            "avatar": data["avatar"],
            "data": data,
        })


class OAuth2HTTPServer(ThreadingHTTPServer):
    """并发轮询场景下加大 accept backlog，避免瞬间排队把新连接挡在门外。"""
    daemon_threads = True
    request_queue_size = 128


def main() -> None:
    parser = argparse.ArgumentParser(description=_SERVICE)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--instance-name", default="Mock OAuth2")
    parser.add_argument("--data-dir", default="")
    parser.add_argument("--client-id", default="fastgpt-qa")
    parser.add_argument("--client-secret", default="qa-secret")
    parser.add_argument("--scope", default="openid profile email")
    parser.add_argument("--default-user", default="qa-user")
    parser.add_argument("--users-json", default="")
    parser.add_argument("--users-file", default="")
    parser.add_argument("--token-ttl", type=int, default=3600)
    parser.add_argument("--code-ttl", type=int, default=300)
    parser.add_argument("--require-secret", type=int, default=1)
    args = parser.parse_args()

    global _ARGS, _USERS
    data_dir = Path(args.data_dir).resolve() if args.data_dir else (Path(__file__).resolve().parent / ".data" / "oauth2")
    data_dir.mkdir(parents=True, exist_ok=True)

    _ARGS = {
        "host": args.host,
        "port": args.port,
        "instance_name": args.instance_name,
        "client_id": args.client_id,
        "client_secret": args.client_secret,
        "scope": args.scope,
        "default_user": args.default_user,
        "token_ttl": max(1, args.token_ttl),
        "code_ttl": max(1, args.code_ttl),
        "require_secret": bool(args.require_secret),
    }
    users = _load_users(data_dir, args.users_json, args.users_file)
    _USERS = {u["username"]: u for u in users}
    if _ARGS["default_user"] not in _USERS:
        _ARGS["default_user"] = next(iter(_USERS))

    # 落盘快照：平台/使用者可以直接看实例当前扮演哪些用户（不含 client_secret）
    (data_dir / "users.json").write_text(json.dumps(users, ensure_ascii=False, indent=2), encoding="utf-8")
    (data_dir / "config.json").write_text(
        json.dumps(_config_payload(f"http://{args.host}:{args.port}"), ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    server = OAuth2HTTPServer((args.host, args.port), OAuth2Handler)
    server.daemon_threads = True
    print(f"[{_SERVICE}] v{_VERSION} instance={args.instance_name!r} "
          f"listen=http://{args.host}:{args.port} users={list(_USERS)} default={_ARGS['default_user']}",
          flush=True)
    print(f"[{_SERVICE}] authorize={args.host}:{args.port}/oauth/authorize "
          f"token=/oauth/token userinfo=/oauth/userinfo", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
