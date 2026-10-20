#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
FastGPT LDAP 客户端（纯 stdlib，供自检/冒烟使用）。

为什么要有它
  · FastGPT 侧拉 LDAP 的是 sso-service（Node + ldapjs），平台这边没有 LDAP 依赖；
    在「接入清单」上手前，需要一个**不依赖目标环境**就能确认「我的 Mock LDAP 数据
    确实是 SSO 会看到的样子」的手段。
  · 目标环境是内网离线，装不上 ldap3/python-ldap；纯 stdlib 才能随仓库到处跑。
  · 只实现客户端要用的那一半：BindRequest(simple) / SearchRequest / UnbindRequest
    + 分页控制（1.2.840.113556.1.4.319）。编解码与 mock_ldap_server 是两份独立实现
    （客户端只构造请求、只解析 SearchResultEntry/Done），刻意不互相 import：
    服务端是「被测对象」，用它自己的码去验证它自己的数据等于自证。

成员关系四种模式（与 SSO 的 LDAP_MEMBERSHIP_MODE 取值一一对应）
  这张表是「按模式选过滤器/属性」的唯一出处：prreview（backend/app/ldap_preview.py）
  与接入清单都从这里取，避免三处各写一份过滤器而悄悄漂移。
    user_attribute  部门=OU，用户 ou 属性列出部门名
    group           部门=组(member)，组内 member 是成员 DN
    user_group      部门=组(memberOf)，用户 memberOf 列出组 DN
    posix_group     部门=组(posixGroup)，组内 memberUid 是成员 uid

命令行
  # 四种模式全跑一遍（默认，用来核对 Mock LDAP 生成的数据）
  python backend/tools/ldap_client.py --host 127.0.0.1 --port 19004 \
      --base-dn dc=example,dc=com --bind-dn 'cn=fastgpt-sync,dc=example,dc=com' \
      --bind-password '<pwd>' --all-modes

  # 自定义过滤器检索（验证「过滤器改一行，导入结果差多少」）
  python backend/tools/ldap_client.py ... --search '(&(objectClass=inetOrgPerson)(uid=*))' \
      --base-dn ou=people,dc=example,dc=com --attrs uid,displayName,ou --page-size 2

  # 机器可读（冒烟脚本/平台自检用）
  python backend/tools/ldap_client.py ... --all-modes --json
"""

from __future__ import annotations

import argparse
import json
import re
import socket
import ssl
import sys

PAGED_CONTROL_OID = "1.2.840.113556.1.4.319"

SCOPE_BASE, SCOPE_ONE, SCOPE_SUB = 0, 1, 2
SCOPE_NAMES = {"base": 0, "one": 1, "sub": 2}

# SSO 默认取的用户过滤器（app.ldap.userFilter 的出厂值）。
# entry 少了 username 属性时 SSO 会跳过该条（不是报错），所以过滤器里带 (uid=*) 很关键。
DEFAULT_USER_FILTER = "(&(objectClass=inetOrgPerson)(uid=*))"

# 四种成员关系模式（与 SSO 的 LDAP_MEMBERSHIP_MODE 取值一一对应，取值名逐字对齐
# sso-service v1.0.0 的 LDAP_MEMBERSHIP_MODES）。
#
# 这张表是「按模式选过滤器/属性」的唯一出处：本客户端的自检、平台侧
# backend/app/ldap_preview.py 的导入结果推算、以及「接入清单」里生成的 LDAP_* 环境变量，
# 都从这里取。三处若各写一份，迟早会在某次只改一处的调整里悄悄漂移——
# 而漂移的表现是"清单说会导入 9 个部门，实际导入 10 个"，极难归因。
#
# 字段：
#   org_filter/org_name_attr       取部门的过滤器与部门名属性
#   membership_attr/value_type     成员关系写在哪、值是什么形态
#                                  （dn / name_or_dn / username）
#   user_filter                    取用户的过滤器
#   env_prefix                     该模式在 SSO 侧的环境变量前缀
#   member_keys                    该模式剩下两个键的名字：membership/member
#                                  （SSO 里 user_attribute 与 user_member_of 用
#                                   _MEMBERSHIP_ATTRIBUTE，group/posix 用 _MEMBER_ATTRIBUTE）
#   has_user_id_attr               是否存在 <前缀>_USER_ID_ATTRIBUTE（只有 posix 模式有）
MEMBERSHIP_MODES: dict = {
    "user_attribute": {
        "label": "用户属性（部门=OU，用户的 ou 列出部门名）",
        "org_filter": "(objectClass=organizationalUnit)",
        "org_name_attr": "ou",
        "membership_attr": "ou",
        "value_type": "name_or_dn",
        "user_filter": DEFAULT_USER_FILTER,
        "env_prefix": "LDAP_USER_ATTRIBUTE",
        "member_keys": ("membership", "value_type"),
        "has_user_id_attr": False,
    },
    "group_member_dn": {
        "label": "组（部门=组，组的 member 是成员 DN）",
        "org_filter": "(objectClass=groupOfNames)",
        "org_name_attr": "cn",
        "membership_attr": "member",
        "value_type": "dn",
        "user_filter": DEFAULT_USER_FILTER,
        "env_prefix": "LDAP_GROUP_MEMBER_DN",
        "member_keys": ("member", "value_type"),
        "has_user_id_attr": False,
    },
    "user_member_of": {
        "label": "用户组（部门=组，用户的 memberOf 列出组 DN）",
        "org_filter": "(objectClass=groupOfNames)",
        "org_name_attr": "cn",
        "membership_attr": "memberOf",
        "value_type": "dn",
        "user_filter": DEFAULT_USER_FILTER,
        "env_prefix": "LDAP_USER_MEMBER_OF",
        "member_keys": ("membership", "value_type"),
        "has_user_id_attr": False,
    },
    "posix_member_uid": {
        "label": "POSIX 组（部门=posixGroup，组的 memberUid 是成员 uid）",
        "org_filter": "(objectClass=posixGroup)",
        "org_name_attr": "cn",
        "membership_attr": "memberUid",
        "value_type": "username",
        "user_filter": DEFAULT_USER_FILTER,
        "env_prefix": "LDAP_POSIX_MEMBER_UID",
        "member_keys": ("member", "value_type"),
        "has_user_id_attr": True,
    },
}

# ══════════════════════════════════════════════════════════════════════
# BER 编解码（客户端方向的子集）
# ══════════════════════════════════════════════════════════════════════


def enc_len(n: int) -> bytes:
    if n < 0x80:
        return bytes([n])
    out = b""
    while n:
        out = bytes([n & 0xFF]) + out
        n >>= 8
    return bytes([0x80 | len(out)]) + out


def tlv(tag: int, payload: bytes) -> bytes:
    return bytes([tag]) + enc_len(len(payload)) + payload


def _int_body(v: int) -> bytes:
    if v == 0:
        return b"\x00"
    body, n = b"", v
    while n:
        body = bytes([n & 0xFF]) + body
        n >>= 8
    return (b"\x00" + body) if body[0] & 0x80 else body


def enc_int(v: int) -> bytes:
    return tlv(0x02, _int_body(v))


def enc_enum(v: int) -> bytes:
    return tlv(0x0A, _int_body(v))


def enc_bool(v: bool) -> bytes:
    return tlv(0x01, b"\xff" if v else b"\x00")


def enc_str(v) -> bytes:
    return tlv(0x04, v.encode("utf-8") if isinstance(v, str) else v)


def enc_seq(payload: bytes) -> bytes:
    return tlv(0x30, payload)


def enc_set(payload: bytes) -> bytes:
    return tlv(0x31, payload)


def parse_tlv(data: bytes, pos: int):
    tag = data[pos]
    pos += 1
    first = data[pos]
    pos += 1
    if first & 0x80:
        n = first & 0x7F
        length = int.from_bytes(data[pos:pos + n], "big")
        pos += n
    else:
        length = first
    return tag, data[pos:pos + length], pos + length


def iter_children(value: bytes):
    pos = 0
    while pos < len(value):
        tag, val, pos = parse_tlv(value, pos)
        yield tag, val


def ber_int(value: bytes) -> int:
    return int.from_bytes(value, "big", signed=True) if value else 0


# ══════════════════════════════════════════════════════════════════════
# 过滤器：字符串 → BER
#
# 用「过滤器文本」而不是 Python 对象，是因为要验证的东西本身就是文本：
# SSO 的 LDAP_USER_FILTER / LDAP_ORG_FILTER 是给人填的字符串，照抄进来直接检索，
# 才叫「验证了清单里写的那一行」。
# ══════════════════════════════════════════════════════════════════════


class FilterSyntaxError(ValueError):
    pass


def escape_filter_value(value: str) -> str:
    """按 RFC 4515 转义断言值：* ( ) \\ NUL 必须转成 \\XX。"""
    out = []
    for ch in value:
        if ch == "*":
            out.append("\\2a")
        elif ch == "(":
            out.append("\\28")
        elif ch == ")":
            out.append("\\29")
        elif ch == "\\":
            out.append("\\5c")
        elif ch == "\x00":
            out.append("\\00")
        else:
            out.append(ch)
    return "".join(out)


def _unescape_value(value: str) -> str:
    """还原 \\XX 转义（RFC 4515 只允许 \\后跟两位十六进制）。"""
    out, i = [], 0
    while i < len(value):
        if value[i] == "\\" and i + 2 < len(value):
            try:
                out.append(chr(int(value[i + 1:i + 3], 16)))
                i += 3
                continue
            except ValueError:
                pass
        out.append(value[i])
        i += 1
    return "".join(out)


def _parse_filter_ast(text: str):
    pos = [0]

    def skip_ws():
        while pos[0] < len(text) and text[pos[0]] in " \t\r\n":
            pos[0] += 1

    def parse():
        skip_ws()
        if pos[0] >= len(text) or text[pos[0]] != "(":
            raise FilterSyntaxError(f"过滤器第 {pos[0]} 位应为 '('：{text!r}")
        pos[0] += 1
        skip_ws()
        if pos[0] < len(text) and text[pos[0]] in "&|!":
            op = text[pos[0]]
            pos[0] += 1
            subs = []
            while True:
                skip_ws()
                if pos[0] < len(text) and text[pos[0]] == "(":
                    subs.append(parse())
                else:
                    break
            skip_ws()
            expect_close()
            if op == "!" and len(subs) != 1:
                raise FilterSyntaxError("'!' 后面必须恰好一个子过滤器")
            return {"op": {"&": "and", "|": "or", "!": "not"}[op], "subs": subs}
        start = pos[0]
        while pos[0] < len(text) and text[pos[0]] != ")":
            pos[0] += 1
        expect_close()
        return parse_attr_expr(text[start:pos[0] - 1])

    def expect_close():
        if pos[0] >= len(text) or text[pos[0]] != ")":
            raise FilterSyntaxError(f"过滤器第 {pos[0]} 位应为 ')'：{text!r}")
        pos[0] += 1

    ast = parse()
    skip_ws()
    if pos[0] != len(text):
        raise FilterSyntaxError(f"过滤器末尾有多余内容：{text[pos[0]:]!r}")
    return ast


def parse_attr_expr(expr: str):
    expr = expr.strip()
    m = re.match(r"^([^><=~]+)(>=|<=|=|~=)(.*)$", expr, re.S)
    if not m:
        raise FilterSyntaxError(f"无法解析的属性表达式：{expr!r}")
    attr, op, value = m.group(1).strip(), m.group(2), m.group(3)
    if op == ">=":
        return {"op": "ge", "attr": attr, "value": _unescape_value(value)}
    if op == "<=":
        return {"op": "le", "attr": attr, "value": _unescape_value(value)}
    if op == "~=":
        raise FilterSyntaxError("approxMatch（~=）本客户端不支持")
    raw = value
    if raw == "*":
        return {"op": "present", "attr": attr}
    # 含未转义 '*' ⇒ 子串匹配（initial/any/final）
    parts, cur, subs = [], [], []
    i = 0
    while i < len(raw):
        if raw[i] == "\\" and i + 2 < len(raw):
            cur.append(_unescape_value(raw[i:i + 3]))
            i += 3
            continue
        if raw[i] == "*":
            parts.append("".join(cur))
            cur = []
            i += 1
            continue
        cur.append(raw[i])
        i += 1
    tail = "".join(cur)
    if not parts:                       # 没有 '*'（上面的 == 分支已处理纯 '*'）
        return {"op": "eq", "attr": attr, "value": _unescape_value(raw)}
    parts.append(tail)
    if parts[0]:
        subs.append(("initial", parts[0]))
    for mid in parts[1:-1]:
        if mid:
            subs.append(("any", mid))
    if parts[-1]:
        subs.append(("final", parts[-1]))
    return {"op": "sub", "attr": attr, "subs": subs}


def filter_to_ber(ast) -> bytes:
    op = ast["op"]
    if op == "and":
        return tlv(0xA0, b"".join(filter_to_ber(s) for s in ast["subs"]))
    if op == "or":
        return tlv(0xA1, b"".join(filter_to_ber(s) for s in ast["subs"]))
    if op == "not":
        return tlv(0xA2, filter_to_ber(ast["subs"][0]))
    if op == "present":
        return tlv(0x87, ast["attr"].encode("utf-8"))
    if op == "ge":
        return tlv(0xA5, enc_str(ast["attr"]) + enc_str(escape_filter_value(ast["value"])))
    if op == "le":
        return tlv(0xA6, enc_str(ast["attr"]) + enc_str(escape_filter_value(ast["value"])))
    if op == "eq":
        return tlv(0xA3, enc_str(ast["attr"]) + enc_str(escape_filter_value(ast["value"])))
    if op == "sub":
        subs = b"".join(tlv({"initial": 0x80, "any": 0x81, "final": 0x82}[st],
                            escape_filter_value(sv).encode("utf-8"))
                        for st, sv in ast["subs"])
        return tlv(0xA4, enc_str(ast["attr"]) + enc_seq(subs))
    raise FilterSyntaxError(f"不支持的过滤器节点：{op}")


def parse_filter(text: str) -> dict:
    """过滤器文本 → AST（便于随请求一起回显与自检比对）。"""
    return _parse_filter_ast(text)


def _paged_cookie(controls_children) -> bytes:
    """从响应报文的 controls 里取出分页 cookie（空 bytes 表示取完了）。

    controlValue 是「包着 BER SEQUENCE 的 OCTET STRING」，要剥两层：
    剥不够会把 SEQUENCE 的 0x30 当成 cookie 内容——看上去"有下一页"，
    于是无限翻页；这也是自检里 `pages > 10000` 那道兜底在防的事。
    """
    for tag, value in controls_children:
        if tag != 0xA0:
            continue
        for ctag, cval in iter_children(value):
            if ctag != 0x30:
                continue
            parts = list(iter_children(cval))
            if not parts or parts[0][1].decode("utf-8", "replace") != PAGED_CONTROL_OID:
                continue
            raw = None
            for t, v in parts[1:]:
                if t == 0x04:
                    raw = v
            if raw is None:
                continue
            wrapped = list(iter_children(raw))
            if not wrapped:
                continue
            inner = list(iter_children(wrapped[0][1]))
            return inner[1][1] if len(inner) > 1 else b""
    return b""


# ══════════════════════════════════════════════════════════════════════
# 客户端
# ══════════════════════════════════════════════════════════════════════


class LdapError(Exception):
    pass


class LdapClient:
    """极简 LDAPv3 客户端：bind + search（含真分页）+ unbind。

    用法：
        with LdapClient(host, port) as c:
            c.bind(dn, pw)
            rows = c.search(base_dn, SCOPE_SUB, "(objectClass=*)", ["cn"])
    """

    def __init__(self, host: str, port: int, timeout: float = 10.0, use_tls: bool = False,
                 tls_verify: bool = False):
        self.host, self.port = host, int(port)
        self.timeout, self.use_tls, self.tls_verify = timeout, use_tls, tls_verify
        self.sock = None
        self._msg_id = 0
        self.bound_dn = ""

    # ── 连接 ──
    def connect(self) -> "LdapClient":
        raw = socket.create_connection((self.host, self.port), timeout=self.timeout)
        if self.use_tls:
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            if self.tls_verify:
                ctx.verify_mode = ssl.CERT_REQUIRED
                ctx.check_hostname = False
            else:
                # 自签证书的 Mock 实例：默认不校验链路（本客户端只用于自检，
                # 不在生产链路上承担 MITM 防护职责）
                ctx.check_hostname = False
                ctx.verify_mode = ssl.CERT_NONE
            raw = ctx.wrap_socket(raw, server_hostname=self.host)
        self.sock = raw
        return self

    def close(self) -> None:
        if self.sock is not None:
            try:
                self.sock.sendall(enc_seq(enc_int(self._next_id()) + tlv(0x42, b"")))
            except OSError:
                pass
            try:
                self.sock.close()
            except OSError:
                pass
            self.sock = None

    def __enter__(self):
        return self.connect()

    def __exit__(self, *exc):
        self.close()
        return False

    def _next_id(self) -> int:
        self._msg_id += 1
        return self._msg_id

    # ── 收发 ──
    def _read_message(self):
        def read_exact(n):
            buf = b""
            while len(buf) < n:
                chunk = self.sock.recv(n - len(buf))
                if not chunk:
                    raise LdapError("连接被对端关闭（读报文时提前 EOF）")
                buf += chunk
            return buf

        head = read_exact(2)
        tag, first = head[0], head[1]
        if first & 0x80:
            length = int.from_bytes(read_exact(first & 0x7F), "big")
        else:
            length = first
        return tag, read_exact(length)

    def _send(self, msg_id: int, op: bytes, controls: bytes = b"") -> None:
        self.sock.sendall(enc_seq(enc_int(msg_id) + op + controls))

    # ── 操作 ──
    def bind(self, dn: str = "", password: str = "") -> int:
        msg_id = self._next_id()
        op = tlv(0x60, enc_int(3) + enc_str(dn) + tlv(0x80, password.encode("utf-8")))
        self._send(msg_id, op)
        _, body = self._read_message()
        kids = list(iter_children(body))
        if not kids or kids[0][0] != 0x02:
            raise LdapError("绑定响应报文异常")
        if len(kids) < 2 or kids[1][0] != 0x61:
            if len(kids) >= 2 and kids[1][0] == 0x78:
                inner = list(iter_children(kids[1][1]))
                return ber_int(inner[0][1]) if inner else -1
            raise LdapError("绑定响应里没有 BindResponse")
        inner = list(iter_children(kids[1][1]))
        code = ber_int(inner[0][1])
        if code == 0:
            self.bound_dn = dn
        return code

    def search(self, base: str, scope: int, filter_text: str, attrs=None,
               page_size: int = 0) -> list:
        """检索并返回 [{"dn":..., "attrs": {名字: [值,...]}}]；page_size>0 时真分页取全。"""
        ast = parse_filter(filter_text) if isinstance(filter_text, str) else filter_text
        attrs = list(attrs or [])
        cookie = b""
        rows: list = []
        pages = 0
        while True:
            msg_id = self._next_id()
            op = tlv(0x63,
                     enc_str(base) + enc_enum(scope) + enc_enum(0) +
                     enc_int(0) + enc_int(0) + enc_bool(False) +
                     filter_to_ber(ast) +
                     enc_seq(b"".join(enc_str(a) for a in attrs)))
            controls = b""
            if page_size > 0:
                inner = enc_seq(enc_int(page_size) + enc_str(cookie))
                cv = enc_str(inner)   # controlValue 是「包着 SEQUENCE 的 OCTET STRING」
                controls = tlv(0xA0, enc_seq(enc_str(PAGED_CONTROL_OID) + enc_bool(True) + cv))
            self._send(msg_id, op, controls)
            pages += 1
            next_cookie = None
            while True:
                _, body = self._read_message()
                kids = list(iter_children(body))
                op_tag = kids[1][0] if len(kids) > 1 else None
                op_val = kids[1][1] if len(kids) > 1 else b""
                if op_tag == 0x64:
                    sub = list(iter_children(op_val))
                    dn = sub[0][1].decode("utf-8")
                    out: dict = {}
                    for _, seqval in iter_children(sub[1][1]):
                        pa = list(iter_children(seqval))
                        name = pa[0][1].decode("utf-8")
                        out[name] = [v.decode("utf-8", "replace")
                                     for _, v in iter_children(pa[1][1])]
                    rows.append({"dn": dn, "attrs": out})
                elif op_tag == 0x65:
                    inner = list(iter_children(op_val))
                    code = ber_int(inner[0][1])
                    if code != 0:
                        diag = inner[2][1].decode("utf-8", "replace") if len(inner) > 2 else ""
                        raise LdapError(f"检索失败：resultCode={code} {diag}")
                    next_cookie = _paged_cookie(kids[2:])
                    break
            if page_size <= 0 or not next_cookie:
                break
            cookie = next_cookie
            if pages > 10000:
                raise LdapError("分页次数异常（>10000），疑似 cookie 未推进")
        self.last_pages = pages
        return rows

    def root_dse(self, attrs=None) -> dict:
        rows = self.search("", SCOPE_BASE, "(objectClass=*)", attrs or ["namingContexts"])
        return rows[0] if rows else {}

    # ── 便捷：按模式取数（与 ldap_preview 共用同一张模式表）──
    def mode_overview(self, base_dn: str, org_base_dn: str = "", user_base_dn: str = "",
                      mode: str = "user_attribute", user_filter: str = "",
                      org_filter: str = "", user_attribute: str = "uid",
                      page_size: int = 500) -> dict:
        """按某个成员关系模式检索一遍（SSO 同步时的实际动作）。"""
        cfg = MEMBERSHIP_MODES[mode]
        org_base_dn = org_base_dn or base_dn
        user_base_dn = user_base_dn or base_dn
        org_rows = self.search(org_base_dn, SCOPE_SUB,
                               org_filter or cfg["org_filter"],
                               [cfg["org_name_attr"], cfg["membership_attr"]],
                               page_size=page_size)
        user_rows = self.search(user_base_dn, SCOPE_SUB,
                                user_filter or cfg["user_filter"],
                                [user_attribute, "displayName", "mail",
                                 cfg["membership_attr"], "ou"],
                                page_size=page_size)
        return {
            "mode": mode,
            "label": cfg["label"],
            "org_filter": org_filter or cfg["org_filter"],
            "user_filter": user_filter or cfg["user_filter"],
            "org_count": len(org_rows),
            "user_count": len(user_rows),
            "orgs": [{"dn": r["dn"],
                      "name": (r["attrs"].get(cfg["org_name_attr"]) or [""])[0]}
                     for r in org_rows],
            "users": [{"dn": r["dn"],
                       "username": (r["attrs"].get(user_attribute) or [""])[0],
                       "display_name": (r["attrs"].get("displayName") or [""])[0]}
                      for r in user_rows],
        }

    def mode_entries(self, base_dn: str, org_base_dn: str = "", user_base_dn: str = "",
                     mode: str = "user_attribute", user_filter: str = "",
                     org_filter: str = "", user_attribute: str = "uid",
                     page_size: int = 500) -> dict:
        """按模式检索一遍，回**原始条目**（给服务端按 SSO 规则推算导入结果用）。

        与 mode_overview 的差别：那个只回摘要（每条取一个名字），给人看；
        这个要喂给 ldap_preview 复刻 SSO 的映射，所以必须是完整条目。

        属性清单必须覆盖映射会用到的**全部**属性——少要一个，推算侧就会给出
        「取不到名称属性、走了 DN 回退」这类**假**警告，而人只能靠肉眼比对才能发现，
        比不报更糟。故此处与 MEMBERSHIP_MODES 同文件维护：
        组织侧要 名称属性 + 成员关系属性 + cn/ou（同名判定与 RDN 回退都用得上），
        用户侧要 用户名属性 + cn/displayName/mail + 成员关系属性 + ou。
        """
        cfg = MEMBERSHIP_MODES[mode]
        org_attrs = list(dict.fromkeys([cfg["org_name_attr"], cfg["membership_attr"], "cn", "ou"]))
        user_attrs = list(dict.fromkeys([user_attribute, "cn", "displayName", "mail",
                                        cfg["membership_attr"], "ou"]))
        org_rows = self.search(org_base_dn or base_dn, SCOPE_SUB,
                               org_filter or cfg["org_filter"], org_attrs,
                               page_size=page_size)
        org_pages = self.last_pages
        user_rows = self.search(user_base_dn or base_dn, SCOPE_SUB,
                                user_filter or cfg["user_filter"], user_attrs,
                                page_size=page_size)
        user_pages = self.last_pages
        return {
            "mode": mode,
            "org_filter": org_filter or cfg["org_filter"],
            "user_filter": user_filter or cfg["user_filter"],
            "org_entries": org_rows,
            "user_entries": user_rows,
            # 分页留痕：>1 说明真的翻过页（page_size 调小即可验证分页逻辑）
            "pages": {"org": org_pages, "user": user_pages},
        }


# ══════════════════════════════════════════════════════════════════════
# 命令行
# ══════════════════════════════════════════════════════════════════════


def _print_overview(ov: dict, show_users: bool = False) -> None:
    print(f"\n── 模式 {ov['mode']}：{ov['label']}")
    print(f"   部门过滤器 {ov['org_filter']}  → 命中 {ov['org_count']} 个部门")
    print(f"   用户过滤器 {ov['user_filter']}  → 命中 {ov['user_count']} 个用户")
    for org in ov["orgs"]:
        print(f"     · {org['name']!r:<28} {org['dn']}")
    if show_users:
        for user in ov["users"]:
            mark = "" if user["username"] else "  ← 缺 username 属性，SSO 会跳过"
            print(f"     - {user['username'] or '(空)'!r:<20} {user['display_name']!r}{mark}")


def main() -> int:
    p = argparse.ArgumentParser(description="FastGPT LDAP 客户端（纯 stdlib）")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=19004)
    p.add_argument("--base-dn", default="dc=example,dc=com")
    p.add_argument("--org-base-dn", default="", help="部门检索起点（默认同 --base-dn）")
    p.add_argument("--group-base-dn", default="",
                   help="组所在容器（group/posix_group 模式默认用这个；留空则同 --org-base-dn）")
    p.add_argument("--user-base-dn", default="", help="用户检索起点（默认同 --base-dn）")
    p.add_argument("--bind-dn", default="")
    p.add_argument("--bind-password", default="")
    p.add_argument("--tls", action="store_true", help="用 ldaps:// 连接")
    p.add_argument("--tls-verify", action="store_true", help="校验 TLS 证书链（默认不校验）")
    p.add_argument("--timeout", type=float, default=10.0)
    p.add_argument("--page-size", type=int, default=500,
                   help="分页大小（0=不分页；Mock 实例可用 2~5 验证真分页）")
    p.add_argument("--mode", default="", choices=[""] + list(MEMBERSHIP_MODES),
                   help="只跑某一个成员关系模式")
    p.add_argument("--all-modes", action="store_true", help="四种模式各跑一遍（默认行为）")
    p.add_argument("--search", default="", help="自定义过滤器检索（覆盖 --all-modes）")
    p.add_argument("--scope", default="sub", choices=list(SCOPE_NAMES))
    p.add_argument("--attrs", default="", help="自定义检索要取的属性，逗号分隔")
    p.add_argument("--user-attribute", default="uid", help="用户名属性（SSO 的 LDAP_USER_USERNAME_ATTRIBUTE）")
    p.add_argument("--user-filter", default="", help="覆盖用户过滤器")
    p.add_argument("--org-filter", default="", help="覆盖部门过滤器")
    p.add_argument("--show-users", action="store_true", help="打印命中的用户清单")
    p.add_argument("--json", action="store_true", help="输出 JSON（机器可读）")
    args = p.parse_args()

    result: dict = {"host": args.host, "port": args.port, "tls": args.tls}
    try:
        with LdapClient(args.host, args.port, timeout=args.timeout,
                        use_tls=args.tls, tls_verify=args.tls_verify) as client:
            code = client.bind(args.bind_dn, args.bind_password)
            result["bind"] = {"dn": args.bind_dn, "result_code": code, "ok": code == 0}
            if code != 0:
                result["error"] = f"绑定失败，resultCode={code}（49=invalidCredentials）"
                if args.json:
                    print(json.dumps(result, ensure_ascii=False, indent=2))
                else:
                    print(f"❌ 绑定失败：resultCode={code}"
                          + ("（用户名或口令不对）" if code == 49 else ""))
                return 3

            dse = client.root_dse(["namingContexts", "supportedLDAPVersion", "supportedControl"])
            result["root_dse"] = dse.get("attrs", {})
            if not args.json:
                print(f"✅ 绑定成功 dn={args.bind_dn or '(匿名)'}")
                print(f"   Root DSE namingContexts={result['root_dse'].get('namingContexts')}")

            if args.search:
                rows = client.search(args.base_dn, SCOPE_NAMES[args.scope], args.search,
                                     [a for a in args.attrs.split(",") if a] or ["*"],
                                     page_size=args.page_size)
                result["search"] = {"filter": args.search, "count": len(rows),
                                    "pages": getattr(client, "last_pages", 1),
                                    "entries": rows}
                if not args.json:
                    print(f"\n── 检索 {args.search} @ {args.base_dn}（scope={args.scope}，"
                          f"分页 {getattr(client, 'last_pages', 1)} 次）→ {len(rows)} 条")
                    for row in rows[:50]:
                        print(f"   {row['dn']}  {row['attrs']}")
                    if len(rows) > 50:
                        print(f"   …（仅显示前 50 条，共 {len(rows)} 条）")
            else:
                modes = [args.mode] if args.mode else list(MEMBERSHIP_MODES)
                result["modes"] = []
                for mode in modes:
                    # user_attribute 的部门是 OU；其余三种模式的部门是组，落在组容器下
                    is_group_mode = MEMBERSHIP_MODES[mode]["membership_attr"] != "ou"
                    org_base = args.org_base_dn
                    if is_group_mode and args.group_base_dn:
                        org_base = args.group_base_dn
                    ov = client.mode_overview(
                        args.base_dn, org_base, args.user_base_dn, mode=mode,
                        user_filter=args.user_filter, org_filter=args.org_filter,
                        user_attribute=args.user_attribute, page_size=args.page_size)
                    ov["pages"] = getattr(client, "last_pages", 1)
                    result["modes"].append(ov)
                    if not args.json:
                        _print_overview(ov, show_users=args.show_users)
    except (OSError, LdapError, FilterSyntaxError) as exc:
        result["error"] = f"{type(exc).__name__}: {exc}"
        if args.json:
            print(json.dumps(result, ensure_ascii=False, indent=2))
        else:
            print(f"❌ {type(exc).__name__}: {exc}")
        return 1

    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
