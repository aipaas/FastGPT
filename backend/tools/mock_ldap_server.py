#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
FastGPT Mock LDAP Server —— FastGPT SSO「成员/组织同步」验证服务。

本服务扮演一个 LDAPv3 目录：随机生成「指定数量的用户 + 多元化的部门/组」，
供 FastGPT 的 sso-service 以四种成员关系模式（LDAP_MEMBERSHIP_MODE）之一拉取，
用来验证「同步模式」下的成员导入、部门树还原、分页、绑定鉴权与 TLS 配置。

━━ 为什么手写 LDAPv3（纯 stdlib，不引 ldap3/python-ldap）
  ① 目标环境（内网离线）装不上任何 LDAP 库，本平台的 requirements.txt 也不带它；
  ② 服务端只需要 LDAPv3 的一个子集：BindRequest(simple) / SearchRequest(base|one|sub)
     / UnbindRequest / AbandonRequest + 分页控制（1.2.840.113556.1.4.319）；
  ③ 手写才能把「数据多元化」直接长成 SSO 各模式要的形状，而不是先装一个目录再往里灌。
  本实现已在对侧真机（fastgpt-sso-service v1.0.0）上跑通四种模式与真分页。

━━ 为什么 LDAP 与 HTTP 同端口（首字节分派）
  mock_manager 的就绪判定只看 HTTP `/health`（无 TCP 兜底），而端口台账（跨表
  (host,port) 唯一、启动前 409 占用检查、pidfile 身份、(host,port) 进程扫描）全部
  建立在「一个实例一个端口」上。若把 HTTP 控制面放到 `port+1000`，就得在 mock_manager
  的 4 处引入派生端口规则，还会撞上「我这个实例的控制端口 = 你那个实例的 LDAP 端口」
  这类跨实例冲突。首字节分派让两者共用同一端口：LDAP 请求以 0x30（BER SEQUENCE）开头，
  HTTP 请求以 ASCII 方法名开头，二者不可能混淆。于是本 kind **零改动**沿用上游全部端口语义。
  TLS 打开时先握手再分派，所以 `ldaps://` 与 `https://` 也在同一端口上成立。

━━ 数据生成（确定性 + 多元化）
  同一 `--seed` + 同一参数 ⇒ 每次启动生成完全一致的数据（可反复对拍）。覆盖：
    · 多层级部门树（1~`--org-depth` 层，含业务线/职能/研发/虚拟团队/项目组/大区等类型）
    · 同名部门（跨父节点的重名 OU：按名字匹配部门时会「一用户落进两部门」）
    · 空部门（匹配组织过滤器但无成员）、成员不全的部门（只在 ou 上归属，不组内成员）
    · 四种成员关系模式**同源**覆盖：用户 ou 属性 / 组 member(DN) / 用户 memberOf(DN) /
      组 memberUid(uid)，另含 groupOfUniqueNames.uniqueMember 变体
    · 边界用户：无部门、多部门、Unicode/emoji、DN 需转义的特殊字符、超长名、
      无邮箱、邮箱重复、仅二进制 jpegPhoto 头像、空显示名
    · 反例条目：inetOrgPerson 但无 uid（应被 (uid=*) 过滤掉，用来证明过滤器生效）

━━ 端点（HTTP 控制面，与 LDAP 同端口）
  GET /health   就绪探测（mock_manager 据此判定启动成功）
  GET /config   运行参数回显（不含绑定口令）
  GET /data     生成的数据摘要（用户/部门/组/边界用例，平台据此推算导入结果）
  GET /log      bind/search 留痕（最近 200 条）：回答「FastGPT 到底连上来没有、搜了什么」
  其余方法/路径：405 / 404。

━━ 入参
  --host/--port        绑定地址与端口（默认 0.0.0.0:19004）
  --base-dn            目录根（默认 dc=example,dc=com）
  --user-count         随机用户数（默认 20）
  --org-count          随机部门数（0=按用户数自动）
  --org-depth          部门树最大层数（默认 3）
  --seed               随机种子（同种子同数据）
  --bind-dn/--bind-password  绑定账号（平台生成后透传；口令为空=允许匿名绑定）
  --instance-name      实例名（回显在 /config，便于确认端口归属）
  --data-dir           数据目录（平台按实例 id 传入；每次启动清空重建）
  --enable-tls         以 ldaps:// 服务（自签证书读自本文件同目录 certs/）
  --no-edge-cases      不生成边界用例（只出「干净」数据）

━━ 人工验证
  平台侧「接入清单」会按所选模式给出可直接复制的完整 env 清单与验证命令。
  也可用仓库自带的 stdlib 客户端直接对拍：
    python backend/tools/ldap_client.py --host <ip> --port <port> \
        --bind-dn '<bind_dn>' --bind-password '<pwd>' --base-dn '<base_dn>' --all-modes
"""

from __future__ import annotations

import argparse
import base64
import json
import random
import shutil
import socket
import socketserver
import ssl
import sys
import threading
import time
from collections import deque
from datetime import datetime
from pathlib import Path

_SERVICE = "FastGPT Mock LDAP Server"
_VERSION = "1.0.0"
DEFAULT_PORT = 19004
PAGED_CONTROL_OID = "1.2.840.113556.1.4.319"

# 1x1 透明 JPEG（base64）：作为 jpegPhoto 二进制头像的替身，用来验证
# 「头像属性配成二进制属性时会怎样」——文本解出来是乱码，故推荐用 labeledURI。
JPEG_B64 = (
    "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a"
    "HBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDs0NDH/wAALCAABAAEBAREA/8QAFAABAAAAAAAA"
    "AAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=="
)

# ══════════════════════════════════════════════════════════════════════
# BER 编解码（LDAPv3 的报文外壳）
# ══════════════════════════════════════════════════════════════════════

RESULT_SUCCESS = 0
RESULT_OPERATIONS_ERROR = 1
RESULT_PROTOCOL_ERROR = 2
RESULT_INVALID_CREDENTIALS = 49
RESULT_UNAVAILABLE = 52
RESULT_BUSY = 51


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


def enc_int(v: int) -> bytes:
    if v == 0:
        body = b"\x00"
    else:
        body = b""
        n = v
        while n:
            body = bytes([n & 0xFF]) + body
            n >>= 8
        if body[0] & 0x80:
            body = b"\x00" + body
    return tlv(0x02, body)


def enc_enum(v: int) -> bytes:
    return tlv(0x0A, enc_int(v)[2:])


def enc_bool(v: bool) -> bytes:
    return tlv(0x01, b"\xff" if v else b"\x00")


def enc_str(v) -> bytes:
    if isinstance(v, str):
        v = v.encode("utf-8")
    return tlv(0x04, v)


def enc_seq(payload: bytes) -> bytes:
    return tlv(0x30, payload)


def enc_set(payload: bytes) -> bytes:
    return tlv(0x31, payload)


def parse_tlv(data: bytes, pos: int):
    """返回 (tag, value, next_pos)。"""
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
    """逐个产出构造类型值里的 (tag, value)。"""
    pos = 0
    while pos < len(value):
        tag, val, pos = parse_tlv(value, pos)
        yield tag, val


def ber_int(value: bytes) -> int:
    return int.from_bytes(value, "big", signed=True) if value else 0


# ══════════════════════════════════════════════════════════════════════
# DN 工具
# ══════════════════════════════════════════════════════════════════════


def escape_dn_value(value: str) -> str:
    """按 RFC 4514 转义 RDN 值。

    必须做：本服务会生成含 `,` `&` `(` `)` 的显示名（如 `Smith, John (QA) & Co.`），
    拼进 DN 后若不过滤，目录里会出现一个「被拆成两段」的 DN，客户端按 DN 反查成员时
    永远匹配不上——而这种错在界面上看不见（用户照样能导入，只是部门归属静默丢了）。
    """
    out = []
    for i, ch in enumerate(value):
        if ch in ',+"\\<>;=':
            out.append("\\" + ch)
        elif ch == "\x00":
            out.append("\\00")
        elif ch == " " and (i == 0 or i == len(value) - 1):
            out.append("\\ ")
        else:
            out.append(ch)
    return "".join(out)


def first_rdn_value(dn: str) -> str:
    """取 DN 首段的 '=' 之后的值。"""
    head = dn.split(",")[0]
    _, _, value = head.partition("=")
    return value.strip()


def split_dn(dn: str) -> list:
    """按**未转义**的逗号切分 DN 段。

    RFC 4514 里 `\\,` 是 RDN 值的一部分而不是分隔符。本服务会生成含逗号的部门名
    （`AI, Data & Platform 组`），DN 写作 `ou=AI\\, Data & Platform 组,ou=...`；
    若按裸逗号切，这一段会被拆成两段，父节点判定、作用域判定全体错位——
    而错法是静默的：检索仍返回条目，只是层级与归属悄悄不对。
    """
    parts, cur, i = [], [], 0
    while i < len(dn):
        ch = dn[i]
        if ch == "\\" and i + 1 < len(dn):
            cur.append(dn[i:i + 2])
            i += 2
            continue
        if ch == ",":
            parts.append("".join(cur).strip())
            cur = []
            i += 1
            continue
        cur.append(ch)
        i += 1
    parts.append("".join(cur).strip())
    return [p for p in parts if p]


def dn_parts(dn: str) -> list:
    return [p.lower() for p in split_dn(dn)]


def normalize_dn(dn: str) -> str:
    """与 SSO 服务同一套归一化：每段 trim + 整体小写（切分同样是转义感知的）。"""
    return ",".join(split_dn(dn)).lower()


def parent_dn(dn: str) -> str:
    """取父 DN（与 SSO 的 getParentDn 同口径：跳过被转义的逗号）。"""
    parts = split_dn(dn)
    return ",".join(parts[1:]).lower() if len(parts) > 1 else ""


def in_scope(entry_dn: str, base_dn: str, scope: int) -> bool:
    if scope == 0:
        return entry_dn.lower() == base_dn.lower()
    e, b = dn_parts(entry_dn), dn_parts(base_dn)
    if scope == 2:
        if not b:
            return True
        return len(e) >= len(b) and e[len(e) - len(b):] == b
    # scope 1：恰好下一层
    if len(e) != len(b) + 1:
        return False
    return e[1:] == b


# ══════════════════════════════════════════════════════════════════════
# 过滤器引擎
# ══════════════════════════════════════════════════════════════════════


def get_vals(attrs: dict, name: str) -> list:
    """LDAP 属性名大小写不敏感，宽松查表。"""
    name = name.lower()
    for key, values in attrs.items():
        if key.lower() == name:
            return values
    return []


def _eq(entry_attrs: dict, attr: str, want: str) -> bool:
    return any(str(v).lower() == want.lower() for v in get_vals(entry_attrs, attr))


def _sub_match(value: str, subs: list) -> bool:
    pos = 0
    for stype, sval in subs:
        if stype == "initial":
            if not value.startswith(sval):
                return False
            pos = len(sval)
        elif stype == "final":
            if not value.endswith(sval):
                return False
            pos = len(value)
        else:  # any
            idx = value.find(sval, pos)
            if idx < 0:
                return False
            pos = idx + len(sval)
    return True


def parse_filter(tag: int, value: bytes):
    if tag == 0xA0:
        return ("and", [parse_filter(t, v) for t, v in iter_children(value)])
    if tag == 0xA1:
        return ("or", [parse_filter(t, v) for t, v in iter_children(value)])
    if tag == 0xA2:
        t, v = next(iter_children(value))
        return ("not", parse_filter(t, v))
    if tag in (0xA3, 0xA5, 0xA6, 0xA8):
        attr = val = None
        for _, v in iter_children(value):
            if attr is None:
                attr = v.decode("utf-8")
            else:
                val = v.decode("utf-8")
        kind = {0xA3: "eq", 0xA5: "ge", 0xA6: "le", 0xA8: "eq"}[tag]
        return (kind, attr, val)
    if tag == 0xA4:
        attr, subs = None, []
        for _, v in iter_children(value):
            if attr is None:
                attr = v.decode("utf-8")
            else:
                for st, sv in iter_children(v):
                    stype = {0x80: "initial", 0x81: "any", 0x82: "final"}.get(st, "any")
                    subs.append((stype, sv.decode("utf-8")))
        return ("sub", attr, subs)
    if tag == 0x87:
        return ("present", value.decode("utf-8"))
    # extensibleMatch 等：一律不命中，但绝不因此让同步崩掉
    return ("none",)


def match_filter(entry: dict, filt) -> bool:
    kind = filt[0]
    if kind == "and":
        return all(match_filter(entry, f) for f in filt[1])
    if kind == "or":
        return any(match_filter(entry, f) for f in filt[1])
    if kind == "not":
        return not match_filter(entry, filt[1])
    if kind in ("eq", "ge", "le"):
        attr, want = filt[1], filt[2]
        vals = [str(v) for v in get_vals(entry["attrs"], attr)]
        if kind == "eq":
            return _eq(entry["attrs"], attr, want)
        return any(v >= want for v in vals) if kind == "ge" else any(v <= want for v in vals)
    if kind == "present":
        return bool(get_vals(entry["attrs"], filt[1]))
    if kind == "sub":
        # 子串断言对大小写不敏感（目录里这些属性都是 caseIgnoreMatch 系）；
        # 只把「条目值」小写而把「过滤器值」原样比对，会让 (cn=Smith*) 查不到
        # cn="Smith, John"——过滤器看着没写错，结果却是空，最难查的那种。
        attr, subs = filt[1], [(st, sv.lower()) for st, sv in filt[2]]
        return any(_sub_match(str(v).lower(), subs) for v in get_vals(entry["attrs"], attr))
    return False


# ══════════════════════════════════════════════════════════════════════
# 目录数据生成
# ══════════════════════════════════════════════════════════════════════

# 部门词库按「类型」分组：类型只用于生成时的配比与摘要里的分类展示，不影响 LDAP 属性
# （LDAP 里部门就是一个 OU）。多类型是为了让导入后的部门形态不千篇一律。
DEPT_VOCAB = [
    ("业务线", ["技术中心", "产品中心", "交付中心", "市场中心", "运营中心", "服务支撑中心"]),
    ("职能", ["人力资源部", "财务部", "法务合规部", "行政管理部", "质量管理部", "供应链管理部"]),
    ("研发", ["平台研发部", "应用研发部", "数据研发部", "基础架构组", "中间件组",
              "前端工程组", "测试开发组", "算法工程组", "运维保障组"]),
    ("虚拟团队", ["AI 攻坚组", "信创适配组", "性能优化组", "安全响应组", "降本增效组"]),
    ("项目组", ["星火项目组", "天枢项目组", "磐石项目组", "昆仑项目组"]),
    ("大区", ["华东大区", "华北大区", "华南大区", "西部大区", "东北大区"]),
]

TITLES = ["工程师", "高级工程师", "资深工程师", "技术专家", "组长", "经理", "总监", "专员", "主管"]
EMPLOYEE_TYPES = ["正式", "正式", "正式", "外包", "实习", "顾问"]
SURNAMES = ["张", "王", "李", "赵", "刘", "陈", "杨", "黄", "周", "吴", "徐", "孙", "马", "朱", "胡"]
GIVEN = ["伟", "芳", "娜", "敏", "静", "磊", "洋", "勇", "艳", "杰", "涛", "明", "超", "霞", "平"]
PINYIN = ["zhangwei", "wangfang", "lina", "minjie", "jing.liu", "leiyang", "yong.chen",
          "yan_huang", "jie-zhou", "tao.wu", "ming-xu", "chao.sun"]
CITIES = ["北京", "上海", "深圳", "杭州", "成都", "西安", "武汉", "南京"]


def build_departments(rng: random.Random, count: int, max_depth: int) -> list:
    """生成部门树：每个部门随机挂到一个未达深度上限的父节点下，否则为顶层。

    返回按生成顺序排列的部门列表（每项 name/parent_index/depth/path/kind/code）。
    生成顺序保证「父节点一定先于子节点」，故 path 可以一趟算完。
    """
    depts: list = []
    used: set = set()
    top_quota = max(1, min(count, 1 + count // 3))  # 顶层不会太多，树才有形状
    for _ in range(count):
        kind, names = rng.choice(DEPT_VOCAB)
        base = rng.choice(names)
        name, suffix = base, 2
        while name.lower() in used:
            name = f"{base}{suffix}部"
            suffix += 1
        used.add(name.lower())
        candidates = [d for d in depts if d["depth"] < max_depth]
        if len(depts) < top_quota or not candidates:
            parent = None
        else:
            shallow = sorted(candidates, key=lambda d: (d["depth"], d["name"]))
            parent = rng.choice(shallow[:max(1, len(shallow) // 2 + 1)])
        depts.append({
            "name": name, "kind": kind,
            "parent_index": depts.index(parent) if parent else None,
            "depth": (parent["depth"] + 1) if parent else 1,
        })

    # 随机挂树可能只堆出 2 层，而「多层级部门能否被还原」正是要验证的东西，
    # 所以这里补一条深链，保证真的出现 --org-depth 层（父节点一定在子节点之前，
    # 且只搬无子节点的部门，搬完不会有环、也不会留下悬空的孙节点）。
    if max_depth >= 2 and len(depts) >= 2:
        target = min(max_depth, len(depts))
        for _ in range(len(depts)):
            deepest = max(depts, key=lambda d: d["depth"])
            if deepest["depth"] >= target:
                break
            with_children = {d["parent_index"] for d in depts if d["parent_index"] is not None}
            movable = [i for i, d in enumerate(depts)
                       if d is not deepest and i not in with_children]
            if not movable:
                break
            moved = depts[movable[-1]]
            moved["parent_index"] = depts.index(deepest)
            moved["depth"] = deepest["depth"] + 1

    # 刻意让一个部门名含逗号（半角，英文团队名里常见）：它的 OU/组 DN 必须被 RFC 4514
    # 转义成 `ou=AI\, Data & Platform 组,...`。任何「按裸逗号切 DN」的实现（取父节点、
    # 判作用域、DN 归一去重）都会在这里拆错段，而错法是静默的——条目照样返回，只是层级
    # 与归属悄悄不对，所以要有一条真数据来压这个路径。
    if len(depts) >= 2:
        depts[1]["name"] = "AI, Data & Platform 组"
        depts[1]["note"] = "部门名含半角逗号：DN 需按 RFC 4514 转义，验证取父节点/去重是否转义感知"

    # 再刻意制造一对同名部门，但必须落在不同父节点下：同名同父会生成完全相同的 DN，
    # 目录里会出现两条同 DN 记录，客户端取谁由顺序决定——这种数据不可用于验证。
    if len(depts) >= 3:
        first = depts[0]
        for other in depts[2:]:
            if other["parent_index"] != first["parent_index"]:
                other["name"] = first["name"]
                other["duplicate_of"] = "同名部门（跨父节点）"
                break

    # path 不能按列表顺序算：深链补齐可能把叶子挂到「列表中更靠后」的父节点上，
    # 顺序计算会先算子再算父导致 KeyError。这里用记忆化递归按依赖解析。
    def _dept_path(dept: dict) -> str:
        if "path" in dept:
            return dept["path"]
        parent = depts[dept["parent_index"]] if dept["parent_index"] is not None else None
        dept["path"] = f"{_dept_path(parent)}/{dept['name']}" if parent else dept["name"]
        return dept["path"]

    for index, dept in enumerate(depts):
        _dept_path(dept)
        dept["code"] = f"D{(index + 1) * 137 % 9000 + 1000}"
    return depts


def build_directory(base_dn: str, user_count: int, org_count: int, org_depth: int,
                    seed: int, bind_dn: str, edge_cases: bool = True,
                    multi_dept_ratio: float = 0.1, inactive_ratio: float = 0.05) -> dict:
    """生成目录条目与数据摘要。同 (参数, seed) ⇒ 完全一致的数据。"""
    rng = random.Random(seed)
    base_dn = base_dn.strip()
    base_rdn_value = first_rdn_value(base_dn)
    people_dn = f"ou=people,{base_dn}"
    groups_dn = f"ou=groups,{base_dn}"
    company_dn = f"ou=company,{base_dn}"

    if org_count <= 0:
        org_count = max(2, min(20, round(user_count / 2) or 2))
    depts = build_departments(rng, org_count, max(1, org_depth))

    entries: list = []
    org_entries: list = []
    user_entries: list = []
    users: list = []

    # ── 目录骨架 ──
    entries.append({
        "dn": base_dn,
        "attrs": {"objectClass": ["top", "domain"], "dc": [base_rdn_value]},
    })
    entries.append({
        "dn": people_dn,
        "attrs": {"objectClass": ["top", "organizationalUnit"], "ou": ["people"]},
    })
    entries.append({
        "dn": groups_dn,
        "attrs": {"objectClass": ["top", "organizationalUnit"], "ou": ["groups"]},
    })
    # 部门容器刻意用 container 而不是 organizationalUnit：SSO 取部门的过滤器默认是
    # (objectClass=organizationalUnit)，若容器本身也是 OU，它会被当成一个叫 company 的
    # 部门混进导入结果（多出一个查不到来源的部门）。容器用 container 就不会自命中。
    entries.append({
        "dn": company_dn,
        "attrs": {"objectClass": ["top", "container"], "ou": ["company"], "cn": ["company"],
                  "description": ["FastGPT 部门树容器（LDAP_USER_ATTRIBUTE_ORG_BASE_DN 建议指向它）"]},
    })

    # ── 部门 OU（模式 1 的部门来源）──
    # DN 依赖父节点的 DN：深链补齐可能让父节点排在列表更靠后，不能按列表序算，
    # 同样用记忆化递归按依赖解析。
    dept_dns: list = [""] * len(depts)

    def _dept_dn(i: int) -> str:
        if dept_dns[i]:
            return dept_dns[i]
        dept = depts[i]
        parent = _dept_dn(dept["parent_index"]) if dept["parent_index"] is not None else company_dn
        dept_dns[i] = f"ou={escape_dn_value(dept['name'])},{parent}"
        return dept_dns[i]

    for index, dept in enumerate(depts):
        dn = _dept_dn(index)
        entries.append({
            "dn": dn,
            "attrs": {
                "objectClass": ["top", "organizationalUnit"],
                "ou": [dept["name"]],
                "description": [f"{dept['kind']}｜部门编码 {dept['code']}｜层级 {dept['depth']}"
                                f"｜路径 {dept['path']}"],
            },
        })
        org_entries.append({
            "dn": dn, "name": dept["name"], "parent_dn": parent_dn(dn),
            "depth": dept["depth"], "kind": dept["kind"], "path": dept["path"],
            "code": dept["code"], "duplicate_of": dept.get("duplicate_of"),
            "note": dept.get("note"), "user_count": 0,
        })
    dept_by_dn = {e["dn"]: e for e in org_entries}

    # ── 用户 ──
    def make_user(uid: str, cn: str, mail, dept_names: list, dept_dn_list: list,
                  member_of: list, extra: dict, edge: str = "") -> None:
        first, _, last = cn.partition(" ")
        attrs = {
            "objectClass": ["top", "person", "organizationalPerson", "inetOrgPerson"],
            "uid": [uid],
            "cn": [cn] if cn else [],
            "sn": [last or first or uid],
            "givenName": [first] if first else [],
            "displayName": [cn] if cn else [],
            "title": [rng.choice(TITLES)],
            "employeeType": [rng.choice(EMPLOYEE_TYPES)],
            "employeeNumber": [f"E{rng.randint(100000, 999999)}"],
            "telephoneNumber": [f"1{rng.randint(3000000000, 9999999999)}"],
            "l": [rng.choice(CITIES)],
        }
        if mail is not None:
            attrs["mail"] = [mail]
        if dept_names:
            # 模式 1（user_attribute）按名字匹配部门：多个 ou ⇒ 落到多个部门
            attrs["ou"] = list(dept_names)
            attrs["departmentNumber"] = [dept_by_dn[d]["code"] for d in dept_dn_list
                                        if d in dept_by_dn] or ["-"]
        if member_of:
            attrs["memberOf"] = list(member_of)
        attrs.update(extra)
        dn = f"uid={escape_dn_value(uid)},{people_dn}"
        user_entries.append({"dn": dn, "attrs": attrs})
        users.append({
            "uid": uid, "cn": cn or "", "display_name": cn or "",
            "mail": mail or "", "dn": dn,
            "departments": list(dept_names), "dept_dns": list(dept_dn_list),
            # groups = 组名（便于人读）；group_dns = memberOf 里实际写入的组 DN
            # （user_group 模式按 DN 匹配部门，所以推算导入结果必须用 DN 那一份）
            "groups": [g.split(",")[0].partition("=")[2] for g in member_of],
            "group_dns": list(member_of),
            "avatar": "labeledURI" if "labeledURI" in attrs else
                      ("jpegPhoto" if "jpegPhoto" in attrs else ""),
            "edge": edge or None,
        })
        for dn_ in dept_dn_list:
            if dn_ in dept_by_dn:
                dept_by_dn[dn_]["user_count"] += 1

    seen_uids: set = set()
    for _ in range(max(0, user_count)):
        while True:
            roll = rng.random()
            if roll < 0.25:
                uid = f"{rng.randint(10000, 99999)}"
            elif roll < 0.65:
                uid = f"{rng.choice(PINYIN).split('.')[0]}{rng.randint(1, 99)}"
            else:
                uid = f"{rng.choice(PINYIN).split('.')[0]}.{rng.randint(1, 99)}"
            if uid.lower() not in seen_uids:
                seen_uids.add(uid.lower())
                break
        style = rng.random()
        if style < 0.45:
            cn = f"{rng.choice(SURNAMES)}{rng.choice(GIVEN)}"
        elif style < 0.8:
            cn = f"{rng.choice(PINYIN).split('.')[0].capitalize()} {rng.choice(SURNAMES)}"
        else:
            cn = f"{rng.choice(SURNAMES)}{rng.choice(GIVEN)} {rng.choice(PINYIN)}"
        mail = f"{uid}@example.com"
        # 部门归属由 multi_dept_ratio 控制：按比例把用户分进两个部门，
        # 其余单部门；不用固定 10% 硬编码，参数可调（0=全部单部门）。
        roll = rng.random()
        if roll < multi_dept_ratio and len(depts) >= 2:   # 多部门（比例可调）
            idxs = rng.sample(range(len(depts)), 2)
            names = [depts[j]["name"] for j in idxs]
            dns_ = [dept_dns[j] for j in idxs]
            member_of = [f"cn={escape_dn_value(depts[j]['name'])},{groups_dn}" for j in idxs]
        else:
            j = rng.randrange(len(depts))
            names = [depts[j]["name"]]
            dns_ = [dept_dns[j]]
            member_of = [f"cn={escape_dn_value(depts[j]['name'])},{groups_dn}"]
        extra = {}
        # 离职/停用（比例可调）：正常用户仍写入 enabled，离职用户写 disabled，
        # 同步侧可用 LDAP_USER_FILTER 过滤掉，这也是该参数的验证目标。
        if inactive_ratio > 0 and rng.random() < inactive_ratio:
            extra["enabled"] = ["false"]
        else:
            extra["enabled"] = ["true"]
        avatar = rng.random()
        if avatar < 0.7:
            extra["labeledURI"] = [f"https://avatars.example.com/{uid}.png"]
        elif avatar < 0.75:
            extra["jpegPhoto"] = [base64.b64decode(JPEG_B64)]
        make_user(uid, cn, mail, names, dns_, member_of, extra)

    # ── 边界用例（固定 uid，便于清单里逐条核对）──
    edge_cases_out: list = []
    if edge_cases:
        d1, d1_dn = (depts[0]["name"], dept_dns[0]) if depts else ("company", company_dn)
        d2, d2_dn = (depts[1]["name"], dept_dns[1]) if len(depts) > 1 else (d1, d1_dn)
        deep, deep_dn = (depts[-1]["name"], dept_dns[-1]) if depts else (d1, d1_dn)
        g1 = f"cn={escape_dn_value(d1)},{groups_dn}"
        g2 = f"cn={escape_dn_value(d2)},{groups_dn}"

        def edge(uid, cn, mail, names, dns_, groups, extra, kind, note, avatar=None):
            if avatar == "labeledURI":
                extra = {**extra, "labeledURI": [f"https://avatars.example.com/{uid}.png"]}
            make_user(uid, cn, mail, names, dns_, groups, extra, edge=kind)
            edge_cases_out.append({"uid": uid, "kind": kind, "note": note})

        edge("u-nodep", "无部门员工", "u-nodep@example.com", [], [], [], {},
             "no_department",
             "不属任何部门：验证「无部门用户」是否仍被导入，以及在 FastGPT 里挂在哪")
        edge("u-multi", "多部门 员工", "u-multi@example.com", [d1, d2], [d1_dn, d2_dn], [g1, g2], {},
             "multi_department",
             "同属两个部门：user_attribute 模式下有两个 ou 值，应落到两个部门")
        edge("u-special", "Smith, John (QA) & Co.", "u-special@example.com", [deep], [deep_dn],
             [f"cn={escape_dn_value(deep)},{groups_dn}"], {},
             "special_chars",
             "含 `,` `&` `(` `)` 的显示名：DN 转义必须正确，否则部门归属会静默丢失。"
             "FastGPT 成员名上限 20 字，超限/为空时成员名会回落为用户名（ldap-<uid>），属预期行为")
        edge("u-longname", "超长显示名" + "测试" * 40, "u-longname@example.com", [deep], [deep_dn],
             [f"cn={escape_dn_value(deep)},{groups_dn}"], {},
             "long_name",
             "超长显示名 + 最深部门：字段与 DN 长度的边界。FastGPT 成员名上限 20 字，"
             "该成员名会回落为用户名 ldap-u-longname，属预期行为")
        edge("u-nomail", "无邮箱员工", None, [d1], [d1_dn], [g1], {},
             "no_mail", "无 mail：contact 缺失时 FastGPT 侧是否仍能导入")
        edge("u-dupmail", "重复邮箱员工", "u-nodep@example.com", [d1], [d1_dn], [g1], {},
             "duplicate_mail",
             "与 u-nodep 共用邮箱：验证是否按邮箱去重（按设计应按 uid 区分）")

    # ── 组（模式 2/3/4 的部门来源；cn 与部门同名 ⇒ 各模式看到的部门名一致）──
    # 组 DN ∈ ou=groups；同一容器下 cn 必须唯一，而部门名可能重名（同名部门是刻意造的），
    # 故重名部门的后一个组补部门编码后缀，并如实记在 note 里。
    used_cn: set = set()
    group_entries: list = []
    uid_by_dept_dn: dict = {}
    dn_by_dept_dn: dict = {}
    for user in users:
        for dn_ in user["dept_dns"]:
            uid_by_dept_dn.setdefault(dn_, []).append(user["uid"])
            dn_by_dept_dn.setdefault(dn_, []).append(user["dn"])

    def group_object(cn: str, member_dns: list, member_uids: list, object_class: list,
                     gid: int, note: str, dept_index=None) -> None:
        attrs = {"objectClass": list(object_class), "cn": [cn], "description": [note]}
        if "posixGroup" in object_class:
            attrs["gidNumber"] = [str(gid)]
        if member_dns:
            attrs["member"] = list(member_dns)
        if "groupOfUniqueNames" in object_class:
            attrs["uniqueMember"] = list(member_dns)
        if member_uids:
            attrs["memberUid"] = list(member_uids)
        dn = f"cn={escape_dn_value(cn)},{groups_dn}"
        entries.append({"dn": dn, "attrs": attrs})
        group_entries.append({
            "dn": dn, "cn": cn, "object_class": list(object_class),
            "member_dns": list(member_dns), "member_uids": list(member_uids),
            "unique_member_dns": list(attrs.get("uniqueMember", [])),
            "dept_index": dept_index, "note": note,
        })

    for index, dept in enumerate(depts):
        cn = dept["name"]
        note = "部门组：三种「组」模式共用同一份成员（member=DN / memberUid=uid / memberOf 反向）"
        if cn in used_cn:
            cn = f"{dept['name']}（{dept['code']}）"
            note += f"；部门名重名，组名补编码避免同容器 cn 冲突（原部门：{dept['path']}）"
        used_cn.add(cn)
        dn_ = dept_dns[index]
        member_dns = list(dn_by_dept_dn.get(dn_, []))
        member_uids = list(uid_by_dept_dn.get(dn_, []))
        # 其中一个部门组刻意「只列部分成员」：用户 memberOf 仍指向该组（照抄真实目录里
        # 反向属性滞后于 member 的常见状态），于是 group/posix_group 模式下这些人不进该部门，
        # user_group 模式却进——模式差异是真实存在的，清单里会写明差额来源，不要当成 bug。
        if index == 0 and len(member_uids) > 2:
            member_uids = member_uids[:len(member_uids) // 2]
            member_dns = member_dns[:len(member_dns) // 2]
            note += ("；本组刻意只列一半成员（member/memberUid 不含全部人，但这些人"
                     "memberOf 仍指向本组）：验证「按 ou/memberOf 归属却不在组成员里」的模式差异")
        group_object(cn, member_dns, member_uids,
                     ["top", "groupOfNames", "posixGroup"], 2000 + index, note,
                     dept_index=index)
    all_uids = [u["uid"] for u in users]
    all_dns = [u["dn"] for u in users]
    group_object("all-staff", all_dns, all_uids,
                 ["top", "groupOfNames", "posixGroup"], 2900,
                 "全员组：group/posix 模式下会作为一个额外部门出现（全体成员）")
    quota = max(1, len(users) // 4)
    group_object("vpn-users", all_dns[:quota], all_uids[:quota],
                 ["top", "groupOfNames", "groupOfUniqueNames", "posixGroup"], 2901,
                 "groupOfUniqueNames 变体（uniqueMember=DN）：必须同时带 groupOfNames "
                 "才会被默认过滤器当作部门")
    group_object("empty-team", [], [],
                 ["top", "posixGroup"], 2902,
                 "空部门（仅 posixGroup、无任何成员）：考察部门无人时 FastGPT 侧是否正常")

    # ── 反例：inetOrgPerson 但没有 uid，应被默认过滤器 (uid=*) 排除 ──
    no_uid_dn = f"cn=no-uid-record,{people_dn}"
    entries.append({
        "dn": no_uid_dn,
        "attrs": {
            "objectClass": ["top", "person", "organizationalPerson", "inetOrgPerson"],
            "cn": ["no-uid-record"], "sn": ["no-uid"],
            "displayName": ["无 uid 的记录（不应被导入）"], "mail": ["no-uid@example.com"],
        },
    })

    # 检索引擎只看这一个列表：目录骨架 + 部门 OU + 组 + 反例记录 + 全部用户。
    # （用户单独生成是为了顺带产出 summary.users，但检索时必须在同一份数据里，
    #   否则出现「摘要里有 29 个用户、LDAP 搜出 0 个」这种自相矛盾。）
    all_entries = entries + user_entries

    summary = {
        "service": _SERVICE,
        "version": _VERSION,
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "base_dn": base_dn,
        "user_base_dn": people_dn,
        "org_container_dn": company_dn,
        "group_base_dn": groups_dn,
        "bind_dn": bind_dn,
        "seed": seed,
        "user_count": user_count,
        "org_count": org_count,
        "org_depth": org_depth,
        "counts": {
            "users": len(users),
            "users_importable": len([u for u in users if u["uid"]]),
            "users_without_department": len([u for u in users if not u["departments"]]),
            "departments": len(org_entries),
            "department_depth_max": max([d["depth"] for d in org_entries], default=0),
            "department_max_users": max([d["user_count"] for d in org_entries], default=0),
            "groups": len(group_entries),
            "groups_without_member": len([g for g in group_entries if not g["member_uids"]]),
            "directory_entries": len(entries),
            "total_entries": len(entries) + len(user_entries),
        },
        "departments": org_entries,
        "groups": group_entries,
        "users": users,
        "edge_cases": edge_cases_out,
        "excluded_records": [
            {"dn": no_uid_dn,
             "why": "inetOrgPerson 但无 uid：默认过滤器 (&(objectClass=inetOrgPerson)(uid=*)) 不命中"},
        ],
    }
    return {"entries": all_entries, "summary": summary}


# ══════════════════════════════════════════════════════════════════════
# 运行期状态
# ══════════════════════════════════════════════════════════════════════

_DATA_ROOT: Path | None = None
_INSTANCE = ""
_SUMMARY: dict = {}
_ENTRIES: list = []
_BIND: list = []           # [(dn, password)]；口令为空 = 允许匿名绑定
_TLS_ENABLED = False
_LATENCY_MS = 0            # 每个请求统一延迟（毫秒），模拟慢速网络/慢服务器
_ERROR_RATE = 0.0          # 绑定/搜索请求按此概率直接失败（0~1），故障注入

_LOG_MAX = 200
_logs: deque = deque(maxlen=_LOG_MAX)
_log_counts: dict = {}
_log_lock = threading.Lock()


def log_call(kind: str, detail: str) -> None:
    with _log_lock:
        _logs.append({"ts": datetime.now().strftime("%H:%M:%S"), "kind": kind, "detail": detail})
        _log_counts[kind] = _log_counts.get(kind, 0) + 1


def log_snapshot() -> dict:
    with _log_lock:
        return {
            "running": True,
            "count": len(_logs),
            "counts": dict(sorted(_log_counts.items(), key=lambda kv: (-kv[1], kv[0]))),
            "entries": list(_logs),
        }


# ══════════════════════════════════════════════════════════════════════
# LDAP 协议处理
# ══════════════════════════════════════════════════════════════════════


def search_entry_payload(dn: str, attrs: dict, requested: list, types_only: bool):
    """构造 SearchResultEntry 的属性部分，按请求的属性名裁剪。"""
    req_lower = [r.lower() for r in requested]
    all_attrs = len(requested) == 0 or "*" in requested
    if "1.1" in req_lower and not all_attrs:
        return dn, b""
    pairs = []
    if all_attrs:
        pairs = list(attrs.items())
    else:
        for name in requested:
            if name == "*":
                continue
            if name.lower() == "entrydn":
                pairs.append(("entryDN", [dn]))
                continue
            pairs.append((name, get_vals(attrs, name)))
    body = b""
    for name, values in pairs:
        values = [] if types_only else values
        vals = b"".join(enc_str(v) for v in values)
        body += enc_seq(enc_str(name) + enc_set(vals))
    return dn, body


def root_dse(requested: list):
    attrs = {
        "objectClass": ["top"],
        "namingContexts": [_SUMMARY.get("base_dn", "dc=example,dc=com")],
        "supportedLDAPVersion": ["3"],
        "supportedControl": [PAGED_CONTROL_OID],
        "vendorName": [_SERVICE],
    }
    return search_entry_payload("", attrs, requested, False)


class LdapHandler(socketserver.BaseRequestHandler):
    """每个连接一个线程；进入这里时首字节已被外层分派器确认是 0x30。"""

    def log(self, msg: str) -> None:
        sys.stdout.write(msg + "\n")
        sys.stdout.flush()

    def read_exact(self, n: int):
        buf = b""
        while len(buf) < n:
            chunk = self.request.recv(n - len(buf))
            if not chunk:
                return None
            buf += chunk
        return buf

    def read_message(self):
        head = self.read_exact(2)
        if head is None:
            return None, None
        tag, first = head[0], head[1]
        if first & 0x80:
            lenb = self.read_exact(first & 0x7F)
            if lenb is None:
                return None, None
            length = int.from_bytes(lenb, "big")
        else:
            length = first
        body = self.read_exact(length)
        if body is None:
            return None, None
        return tag, body

    def send(self, msg_id: int, op_payload: bytes, controls: bytes = b"") -> None:
        self.request.sendall(enc_seq(enc_int(msg_id) + op_payload + controls))

    def handle(self) -> None:
        peer = "%s:%s" % self.client_address
        self.log("connect from %s" % peer)
        log_call("connect", peer)
        while True:
            try:
                tag, body = self.read_message()
            except OSError:
                break
            if tag is None:
                break
            if tag != 0x30:
                self.log("unexpected top-level tag 0x%02x" % tag)
                log_call("protocol_error", "top-level tag 0x%02x" % tag)
                break
            try:
                if not self.dispatch(body):
                    break
            except Exception as exc:  # 单个请求出错不拖垮整条连接
                self.log("error handling message: %r" % (exc,))
                log_call("error", repr(exc))
                break
        self.log("disconnect %s" % peer)

    def dispatch(self, body: bytes) -> bool:
        children = list(iter_children(body))
        if not children:
            return False
        msg_id = ber_int(children[0][1])
        op_tag, op_val = children[1]
        controls = b""
        for t, v in children[2:]:
            if t == 0xA0:
                controls = v
        if op_tag == 0x60:
            self.handle_bind(msg_id, op_val)
            return True
        if op_tag == 0x42:
            log_call("unbind", "id=%d" % msg_id)
            return False
        if op_tag == 0x50:
            return True
        if op_tag == 0x63:
            self.handle_search(msg_id, op_val, controls)
            return True
        if op_tag == 0x77:
            # 明确不支持 StartTLS：FastGPT 的 ldapjs 客户端一旦看到任何 LDAP_TLS_* 就强制
            # 用 ldaps://（隐式 TLS），不会走 StartTLS；这里如实拒绝，免得"以为协商上了"。
            self.log("extended request rejected (StartTLS unsupported)")
            log_call("extended_rejected", "StartTLS/扩展操作不支持")
            payload = tlv(0x78, enc_enum(RESULT_UNAVAILABLE) + enc_str("") +
                          enc_str("extended operations are not supported; use ldaps:// for TLS"))
            self.send(msg_id, payload)
            return True
        self.log("unsupported operation tag 0x%02x" % op_tag)
        payload = tlv(0x78, enc_enum(RESULT_PROTOCOL_ERROR) + enc_str("") + enc_str("unsupported"))
        self.send(msg_id, payload)
        return True

    def handle_bind(self, msg_id: int, value: bytes) -> None:
        kids = list(iter_children(value))
        version = ber_int(kids[0][1])
        bind_dn = kids[1][1].decode("utf-8")
        simple_pw = kids[2][1].decode("utf-8")
        if _LATENCY_MS > 0:
            time.sleep(_LATENCY_MS / 1000.0)
        if _ERROR_RATE > 0 and random.random() < _ERROR_RATE:
            self.log("bind dn=%r -> fault-injected unavailable" % bind_dn)
            log_call("bind_fault", "error_rate=%.0f%%" % (_ERROR_RATE * 100))
            self.send(msg_id, tlv(0x61, enc_enum(RESULT_UNAVAILABLE) + enc_str("") +
                                  enc_str("fault injection (error_rate)")))
            return
        ok = False
        if bind_dn == "" and not any(pw for _, pw in _BIND):
            ok = True  # 未配置口令时允许匿名
        for dn, pw in _BIND:
            if bind_dn and bind_dn.lower() == dn.lower() and pw and simple_pw == pw:
                ok = True
        code = RESULT_SUCCESS if ok else RESULT_INVALID_CREDENTIALS
        self.log("bind dn=%r v%d -> %s" % (bind_dn, version, "ok" if ok else "invalidCredentials"))
        log_call("bind_ok" if ok else "bind_fail", "dn=%s" % (bind_dn or "(anonymous)"))
        payload = tlv(0x61, enc_enum(code) + enc_str("") +
                      enc_str("" if ok else "invalid credentials"))
        self.send(msg_id, payload)

    def handle_search(self, msg_id: int, value: bytes, controls: bytes) -> None:
        kids = list(iter_children(value))
        base = kids[0][1].decode("utf-8")
        scope = ber_int(kids[1][1])
        types_only = kids[5][1] != b"\x00"
        filt = parse_filter(kids[6][0], kids[6][1])
        requested = [v.decode("utf-8") for _, v in iter_children(kids[7][1])] if len(kids) > 7 else []
        if _LATENCY_MS > 0:
            time.sleep(_LATENCY_MS / 1000.0)
        if _ERROR_RATE > 0 and random.random() < _ERROR_RATE:
            self.log("search base=%r -> fault-injected busy" % base)
            log_call("search_fault", "error_rate=%.0f%%" % (_ERROR_RATE * 100))
            self.send(msg_id, tlv(0x65, enc_enum(RESULT_BUSY) + enc_str("") +
                                  enc_str("fault injection (error_rate)")))
            return
        paged, page_size, cookie = self.paged_request(controls)
        self.log("search base=%r scope=%d paged=%s size=%d" % (base, scope, paged, page_size))
        log_call("search", "base=%s scope=%d paged=%s page_size=%d"
                 % (base or "(root)", scope, paged, page_size))

        if base == "" and scope == 0:
            dn, attr_body = root_dse(requested)
            self.send(msg_id, tlv(0x64, enc_str(dn) + enc_seq(attr_body)))
            self.send(msg_id, tlv(0x65, enc_enum(RESULT_SUCCESS) + enc_str("") + enc_str("")),
                      self.paged_response(paged, 1, b""))
            return

        matched = [e for e in _ENTRIES
                   if in_scope(e["dn"], base, scope) and match_filter(e, filt)]

        if paged and page_size > 0:
            # 真分页：cookie 就是下一页的偏移量，客户端必须循环取完
            offset = int(cookie) if cookie else 0
            page = matched[offset:offset + page_size]
            nxt = offset + page_size
            next_cookie = str(nxt).encode() if nxt < len(matched) else b""
        else:
            page, next_cookie = matched, b""

        for entry in page:
            dn, attr_body = search_entry_payload(entry["dn"], entry["attrs"], requested, types_only)
            self.send(msg_id, tlv(0x64, enc_str(dn) + enc_seq(attr_body)))
        self.send(msg_id, tlv(0x65, enc_enum(RESULT_SUCCESS) + enc_str("") + enc_str("")),
                  self.paged_response(paged, len(matched), next_cookie))
        log_call("search_result", "base=%s 命中 %d 条，本页 %d 条"
                 % (base or "(root)", len(matched), len(page)))

    def paged_request(self, controls: bytes):
        if not controls:
            return False, 0, b""
        for seq_tag, seq_val in iter_children(controls):
            if seq_tag != 0x30:
                continue
            parts = list(iter_children(seq_val))
            if not parts or parts[0][1].decode("utf-8", "replace") != PAGED_CONTROL_OID:
                continue
            ctrl_value = None
            for t, v in parts[1:]:
                if t == 0x04:
                    ctrl_value = v
            if ctrl_value is None:
                return True, 0, b""
            # controlValue 是「包着 BER SEQUENCE 的 OCTET STRING」，两层都要剥掉：
            # 直接把 SEQUENCE 塞进 controlValue 会让 ldapjs 报 Expected 0x4: got 0x30。
            wrapped = list(iter_children(ctrl_value))
            if not wrapped:
                return True, 0, b""
            inner = list(iter_children(wrapped[0][1]))
            size = ber_int(inner[0][1]) if len(inner) > 0 else 0
            cookie = inner[1][1] if len(inner) > 1 else b""
            return True, size, cookie
        return False, 0, b""

    def paged_response(self, requested: bool, total: int, cookie: bytes = b"") -> bytes:
        if not requested:
            return b""
        inner = enc_seq(enc_int(total) + enc_str(cookie))
        control = enc_seq(enc_str(PAGED_CONTROL_OID) + enc_bool(False) + enc_str(inner))
        return tlv(0xA0, control)


# ══════════════════════════════════════════════════════════════════════
# HTTP 控制面（极简，仅 GET；与 LDAP 同端口）
# ══════════════════════════════════════════════════════════════════════

_HTTP_MAX_HEAD = 16 * 1024
_HTTP_ROUTES = ("/health", "/config", "/data", "/log")


def _http_payload(path: str):
    if path in ("/health", "/"):
        return {"status": "ok", "service": _SERVICE, "instance": _INSTANCE, "tls": _TLS_ENABLED}
    if path == "/config":
        return {
            "service": _SERVICE, "version": _VERSION, "instance": _INSTANCE,
            "base_dn": _SUMMARY.get("base_dn"), "user_base_dn": _SUMMARY.get("user_base_dn"),
            "org_container_dn": _SUMMARY.get("org_container_dn"),
            "group_base_dn": _SUMMARY.get("group_base_dn"),
            "bind_dn": _SUMMARY.get("bind_dn"),
            "seed": _SUMMARY.get("seed"), "user_count": _SUMMARY.get("user_count"),
            "org_count": _SUMMARY.get("org_count"), "org_depth": _SUMMARY.get("org_depth"),
            "counts": _SUMMARY.get("counts"), "tls": _TLS_ENABLED,
            # 绑定口令刻意不回显：平台从自己的库读（少一处密钥上线，实例不必承载它）
            "note": "绑定口令不在本端点回显；LDAP_URL 用 ldap://<FastGPT 能访问到的 IP>:<port>",
        }
    if path == "/data":
        return _SUMMARY
    if path == "/log":
        return log_snapshot()
    return None


def _http_reply(conn: socket.socket, status: int, payload: dict) -> None:
    body = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    reason = {200: "OK", 400: "Bad Request", 404: "Not Found", 405: "Method Not Allowed",
              431: "Request Header Fields Too Large"}.get(status, "OK")
    # Connection: close：控制面只被平台/curl 偶尔打一下，省掉 keep-alive 状态机
    head = (f"HTTP/1.1 {status} {reason}\r\n"
            f"Content-Type: application/json; charset=utf-8\r\n"
            f"Content-Length: {len(body)}\r\n"
            f"Connection: close\r\n\r\n").encode("utf-8")
    try:
        conn.sendall(head + body)
    except OSError:
        pass


def handle_http(conn: socket.socket) -> None:
    """读一个 HTTP 请求并回 JSON。控制面只读，故只支持 GET。"""
    buf = b""
    while b"\r\n\r\n" not in buf:
        if len(buf) > _HTTP_MAX_HEAD:
            _http_reply(conn, 431, {"error": "request header too large"})
            return
        chunk = conn.recv(4096)
        if not chunk:
            return
        buf += chunk
    head, _, rest = buf.partition(b"\r\n\r\n")
    lines = head.decode("utf-8", "replace").split("\r\n")
    parts = lines[0].split(" ")
    if len(parts) < 3:
        _http_reply(conn, 400, {"error": "malformed request line"})
        return
    method, target = parts[0], parts[1]
    headers = {}
    for line in lines[1:]:
        if ":" in line:
            k, _, v = line.partition(":")
            headers[k.strip().lower()] = v.strip()
    length = int(headers.get("content-length") or 0)
    while len(rest) < length:
        chunk = conn.recv(4096)
        if not chunk:
            break
        rest += chunk

    path = target.split("?", 1)[0].rstrip("/") or "/"
    if method != "GET":
        _http_reply(conn, 405, {"error": "only GET is supported on the control plane",
                               "routes": list(_HTTP_ROUTES)})
        return
    payload = _http_payload(path)
    if payload is None:
        _http_reply(conn, 404, {"error": "not found", "routes": list(_HTTP_ROUTES)})
        return
    _http_reply(conn, 200, payload)


# ══════════════════════════════════════════════════════════════════════
# 同端口双协议分派
# ══════════════════════════════════════════════════════════════════════


class _PrefixedConn:
    """把「已经读出来的首字节」退回给读取方的薄包装。

    存在的唯一理由是 **SSLSocket.recv() 不允许非零 flags**：本来的判定用
    `recv(1, socket.MSG_PEEK)`（不消费字节，两边处理函数都从第一个字节读起），
    但那在 TLS 上直接抛 `ValueError: non-zero flags not allowed in calls to recv()`
    —— 表现为 ldaps:// 与 https:// 两种连接**全都没人应答**（进程还在监听，
    curl 只能看到 "server closed abruptly"）。明文时不会暴露，所以只有真跑 TLS 才看得见。

    改法：先 `recv(1)` 真读一个字节，再把它塞进这个包装的缓冲区。两个处理函数都只用
    `recv` / `sendall`（见 handle_http 与 LdapHandler），因此在它们看来与 peek 之后
    再从第一个字节读起完全等价，且对明文与 TLS 同样成立。
    """

    __slots__ = ("_sock", "_buf")

    def __init__(self, sock, prefix: bytes) -> None:
        self._sock = sock
        self._buf = prefix

    def recv(self, n: int = -1) -> bytes:
        if self._buf:
            # 缓冲区里就是"最早的那些字节"，必须先给出去；n>=len 时整块交出。
            if n is None or n < 0 or n >= len(self._buf):
                data, self._buf = self._buf, b""
                return data
            data, self._buf = self._buf[:n], self._buf[n:]
            return data
        return self._sock.recv(4096 if (n is None or n < 0) else n)

    def sendall(self, data) -> None:
        self._sock.sendall(data)

    def close(self) -> None:
        self._sock.close()

    def settimeout(self, value) -> None:
        self._sock.settimeout(value)

    def fileno(self) -> int:
        return self._sock.fileno()


class DualProtocolHandler(socketserver.BaseRequestHandler):
    """首字节定协议：0x30 = LDAP(BER SEQUENCE)，其余按 HTTP 处理。

    判定必须**不依赖 MSG_PEEK**（TLS 下不可用，见 _PrefixedConn）：真读 1 字节，
    再经 _PrefixedConn 退回给对应的处理函数。
    """

    def handle(self) -> None:
        try:
            first = self.request.recv(1)
        except OSError:
            return
        if not first:
            return
        conn = _PrefixedConn(self.request, first)
        if first[0] == 0x30:
            LdapHandler(conn, self.client_address, self.server).handle()
        else:
            handle_http(conn)


class ThreadedServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


# ══════════════════════════════════════════════════════════════════════
# 入口
# ══════════════════════════════════════════════════════════════════════


def _certs_dir() -> str:
    """本文件同目录 certs/（自签证书所在），与 mock_tool_server 共用同一份。"""
    return str(Path(__file__).resolve().parent / "certs")


def main() -> None:
    global _LATENCY_MS, _ERROR_RATE
    parser = argparse.ArgumentParser(description=_SERVICE)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--base-dn", default="dc=example,dc=com")
    parser.add_argument("--user-count", type=int, default=20)
    parser.add_argument("--org-count", type=int, default=0, help="0=按用户数自动")
    parser.add_argument("--org-depth", type=int, default=3)
    parser.add_argument("--seed", type=int, default=20260930)
    parser.add_argument("--bind-dn", default="cn=fastgpt-sync,dc=example,dc=com")
    parser.add_argument("--bind-password", default="")
    parser.add_argument("--instance-name", default="Mock LDAP")
    parser.add_argument("--data-dir", default="")
    parser.add_argument("--multi-dept-ratio", type=float, default=0.1)
    parser.add_argument("--inactive-ratio", type=float, default=0.05)
    parser.add_argument("--latency-ms", type=int, default=0)
    parser.add_argument("--error-rate", type=float, default=0.0)
    parser.add_argument("--enable-tls", type=int, default=0,
                        help="1=以 ldaps:// 服务（证书读自本文件同目录 certs/{cert.pem,key.pem}）")
    parser.add_argument("--no-edge-cases", action="store_true", help="不生成边界用例数据")
    args = parser.parse_args()

    global _DATA_ROOT, _INSTANCE, _SUMMARY, _ENTRIES, _BIND, _TLS_ENABLED

    data_dir = args.data_dir or str(Path(__file__).resolve().parent / ".data" / "ldap")
    if not str(data_dir).strip():
        raise SystemExit("data-dir 不能为空")
    _DATA_ROOT = Path(data_dir).resolve()
    _INSTANCE = args.instance_name

    bind_dn = args.bind_dn.strip()
    if bind_dn and not bind_dn.lower().endswith(args.base_dn.strip().lower()):
        # 绑定 DN 不落在目录根下时，本服务照样能 bind 成功（只比对字符串），
        # 但那是不真实的目录形态，容易让人以为"这样也行"——直接拒绝更省事。
        raise SystemExit(f"bind-dn 必须以 base-dn（{args.base_dn}）结尾")
    _BIND = [(bind_dn, args.bind_password)] if bind_dn else []

    _TLS_ENABLED = bool(args.enable_tls)
    cert = Path(_certs_dir()) / "cert.pem"
    key = Path(_certs_dir()) / "key.pem"
    if _TLS_ENABLED and not (cert.exists() and key.exists()):
        raise SystemExit(
            "enable-tls=1 但缺少自签证书：请在部署环境生成 " + _certs_dir() +
            "/{cert.pem,key.pem}（仓库附生成脚本 scripts/gen_mock_certs.sh / .ps1）。"
        )

    built = build_directory(
        base_dn=args.base_dn, user_count=args.user_count, org_count=args.org_count,
        org_depth=args.org_depth, seed=args.seed, bind_dn=bind_dn,
        edge_cases=not args.no_edge_cases,
        multi_dept_ratio=min(1.0, max(0.0, args.multi_dept_ratio)),
        inactive_ratio=min(1.0, max(0.0, args.inactive_ratio)),
    )
    _ENTRIES = built["entries"]
    _SUMMARY = built["summary"]
    _SUMMARY["instance"] = _INSTANCE
    _SUMMARY["port"] = args.port
    _SUMMARY["tls"] = _TLS_ENABLED
    _SUMMARY["config"] = {
        "multi_dept_ratio": min(1.0, max(0.0, args.multi_dept_ratio)),
        "inactive_ratio": min(1.0, max(0.0, args.inactive_ratio)),
        "latency_ms": max(0, args.latency_ms),
        "error_rate": min(1.0, max(0.0, args.error_rate)),
    }

    # 落盘一份数据摘要（清空重建，与 mock_site_server.build_site 同一套路）：
    # 排查"导入的部门为什么是这几个"时，可直接看实例当时到底生成了什么。
    if _DATA_ROOT.exists():
        shutil.rmtree(_DATA_ROOT)
    _DATA_ROOT.mkdir(parents=True, exist_ok=True)
    (_DATA_ROOT / "directory.json").write_text(
        json.dumps(_SUMMARY, ensure_ascii=False, indent=2), encoding="utf-8")

    server = ThreadedServer((args.host, args.port), DualProtocolHandler)
    if _TLS_ENABLED:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(str(cert), str(key))
        server.socket = ctx.wrap_socket(server.socket, server_side=True)

    scheme = "ldaps" if _TLS_ENABLED else "ldap"
    print(f"{_SERVICE} v{_VERSION} 实例 {_INSTANCE!r} 监听 {scheme}://{args.host}:{args.port} "
          f"(base_dn={_SUMMARY['base_dn']}, bind_dn={bind_dn or '(匿名)'}, "
          f"用户 {_SUMMARY['counts']['users']} / 部门 {_SUMMARY['counts']['departments']} / "
          f"组 {_SUMMARY['counts']['groups']}, seed={args.seed}, "
          f"multi_dept={args.multi_dept_ratio:.0%}, inactive={args.inactive_ratio:.0%}, "
          f"latency={args.latency_ms}ms, error_rate={args.error_rate:.0%}, "
          f"edge_cases={'off' if args.no_edge_cases else 'on'})", flush=True)
    print(f"控制面: http{'s' if _TLS_ENABLED else ''}://{args.host}:{args.port}/health "
          f"（同端口：LDAP 请求以 0x30 开头，HTTP 以其方法名开头）", flush=True)
    print(f"数据摘要: {_DATA_ROOT / 'directory.json'}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
