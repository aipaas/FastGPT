#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
FastGPT Mock 钉钉 Server —— 钉钉「通讯录同步」验证服务。

本服务扮演钉钉开放平台的通讯录接口：按 seed 随机生成**指定人数的用户 + 随机分配的部门树**，
供被测的同步程序（FastGPT SSO 的钉钉同步、自建同步脚本等）拉取，用来验证部门树还原、
成员分页、一人多部门、离职/停用人员、token 获取与失败重试等链路。

━━ 为什么是纯 stdlib（http.server，不引 fastapi/uvicorn）
  ① 目标环境（内网离线）装不上多余依赖，本平台的 requirements.txt 也不带 LDAP/钉钉 SDK；
  ② 这个服务要同时说两套钉钉协议（新版 v1.0 驼峰 + 旧版 topapi 下划线），用裸 handler
     自己做路径分派最直接，也便于把「未实现的接口」统一回成钉钉风格的错误体；
  ③ 与既有 mock_ldap_server 同构：一个端口、`/health` 就绪门、`/config` 回显、
     `/data` 数据快照、`/log` 协议留痕，平台侧（mock_manager）零改动即可托管。

━━ 数据生成（确定性 + 可随机分配）
  同一 `--seed` + 同一组参数 ⇒ 每次启动生成完全一致的数据（可反复对拍）。
    · 部门树：根部门固定 deptId=1，其余部门随机挂到深度小于 `--dept-depth` 的节点下
      （浅层权重更高，形态接近真实组织），部门名从词库组合，不会重名
    · 人员：中文姓名 / 手机号 / 工号 / 职位 / 邮箱 / 办公地点随机；
      **部门随机分配**——先随机主部门，再按 `--multi-dept-ratio` 追加 1~2 个兼岗部门
      （这些人会在多个部门的成员列表里出现，用来验证「一人多部门」不被去重或重复建人）
    · 边界用例（`--no-edge-cases` 关闭）：只挂根部门的「无部门」用户、无手机号用户、
      超长姓名、含 emoji/Unicode 的姓名、**同名部门**、离职（active=false）人员

━━ 端点（2026-10-10 已按真实钉钉逐个对拍校准，见各接口注释里的「实测」）
  ── 钉钉协议（被测程序打这些）──
  GET  /gettoken                                   旧版 token（?appkey=&appsecret=）
  POST /v1.0/oauth2/accessToken                    新版 token（body: appKey/appSecret）
  POST /topapi/v2/department/listsub               子部门列表（5 字段）
  POST /topapi/v2/department/get                   部门详情（19 字段，与 listsub 不同形状）
  POST /topapi/v2/department/listsubid             子部门 ID 列表
  POST /topapi/v2/user/list                        部门用户（分页，**cursor 必填**）
  POST /topapi/v2/user/get                         用户详情（与 user/list 不同形状）
  POST /topapi/user/listid                         部门 userid 列表
  POST /topapi/user/count                          员工人数
  POST /topapi/user/getbyunionid  [本次新增]        unionid → userid（扁平 result）
  GET  /v1.0/contact/users/{unionId}               用户详情（**按 unionId 查**）
  ── 登录链路（OAuth 用户流，2026-11-18 补齐）──
  GET  /oauth2/auth                                授权页（SSO_TARGET_URL；选人后 302 回 redirect_uri）
  POST /v1.0/oauth2/userAccessToken                code → 用户级 accessToken
  GET  /v1.0/contact/users/me                      用户级 accessToken → unionId 等用户信息
  ── 钉钉确实没有、但仍按钉钉原样报错的路径 ──
  下列 v1.0 路径真实钉钉返回 `InvalidAction.NotFound`（实测），本 mock 原样复现，
  避免针对不存在的接口写出「永远绿」的测试：
    /v1.0/contact/departments、/v1.0/contact/departments/{id}、
    /v1.0/contact/users（列表）、/v1.0/contact/users/count
  其余钉钉风格路径：404 且带 `mock.notImplemented`（方便看同步程序还调了什么）。

  ⚠️ 登录链路曾是缺口（登录拿到的 unionId 在 mock 通讯录里查不到 → getbyunionid 40035）。
  现在补齐三个接口后，登录与同步在**同一个实例内闭环**：授权页签发 code → 换用户
  accessToken → users/me 返回该 mock 成员的 unionId → getbyunionid 反解出同一个 userid，
  最终身份 `dingtalk-<userid>` 与同步出来的用户完全一致。
  仍有一个环境前提：授权页由**浏览器**加载，浏览器必须能直连 mock 的端口。

  ── 控制面（平台/curl 读取，不参与被测协议）──
  GET /health   就绪探测（mock_manager 据此判定启动成功）
  GET /config   运行参数回显（不含 app_secret）
  GET /data     本次生成的 mock 数据摘要（部门树/人员样例/计数/边界用例）
  GET /users    人员分页（page/size/keyword/dept_id），供界面浏览本次 mock 数据
  GET /log      调用留痕（最近 200 条）：回答「同步程序到底打过来没有、翻了几页」

━━ 入参
  --host/--port            绑定地址与端口（默认 0.0.0.0:19005）
  --instance-name          实例名（回显在 /config）
  --data-dir               数据目录（平台按实例 id 传入；每次启动清空重建）
  --seed                   随机种子（同种子同数据）
  --user-count             人员数量
  --dept-count             部门数量（不含根部门）
  --dept-depth             部门树最大层数
  --multi-dept-ratio       一人多部门比例（0~1）
  --inactive-ratio         离职/停用比例（0~1）
  --root-name              根部门（企业）名称
  --app-key/--app-secret   /gettoken 与 oauth2/accessToken 返回的凭证
  --field-permissions      模拟「字段权限」已开通的字段，逗号分隔；**默认 all = 全部下发**，
                           让同步把 mobile/email 拿到（联系方式不为空）。要复现真实组织的
                           「字段权限未开通」现状时显式传空：--field-permissions ""。
                           可选 mobile / telephone / email / job_number / work_place /
                           hired_date / state_code。真实钉钉在这些字段权限未开通时
                           **根本不下发该字段**
                           （实测本组织 user/list、user/get 都没有 mobile/email/job_number/
                           work_place/hired_date/state_code），mock 若无脑全发，会让「拿手机号
                           当唯一键」这类代码在 mock 上通过、上真环境静默拿到 undefined。
  --page-size              未传 size 时的默认分页大小
  --max-page-size          单页条数上限（用于验证翻页）
  --latency-ms             统一响应延迟（测超时/性能）
  --error-rate             故障注入比例 0~1（测重试）
  --require-token          1=业务接口校验 access_token / x-acs-dingtalk-access-token
  --no-edge-cases          不生成边界用例数据
"""

from __future__ import annotations

import argparse
import json
import random
import secrets
import shutil
import threading
import time
from collections import deque
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse

_SERVICE = "FastGPT Mock 钉钉 Server"
_VERSION = "1.0.0"
DEFAULT_PORT = 19005
_LOG_MAX = 200

# 登录链路的一次性 code / 用户级 accessToken（进程内，重启即失效；与真钉钉一样，
# code 只能用一次、5 分钟过期；用户 token 2 小时）。
_CODE_TTL_S = 300
_USER_TOKEN_TTL_S = 7200
_CODES: dict[str, dict] = {}
_USER_TOKENS: dict[str, dict] = {}
_TOKEN_LOCK = threading.Lock()

# ══════════════════════════════════════════════════════════════════════
# 数据生成
# ══════════════════════════════════════════════════════════════════════

SURNAMES = list("王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严")

GIVEN_SINGLE = list("伟芳娜敏静丽强磊洋勇军杰娟涛明超霞平刚英华文玉梅红萍鹏辉龙琪琳燕婷雪云飞晨阳波斌宇浩安")
GIVEN_DOUBLE = [
    "建国", "志强", "晓明", "雪松", "云飞", "嘉怡", "子涵", "雨欣", "浩然", "思远",
    "若曦", "梓萱", "一鸣", "天宇", "佳琪", "梦琪", "雅静", "俊杰", "文轩", "欣怡",
    "子豪", "宇航", "雨泽", "诗涵", "佳明", "志伟", "秀英", "丽娟", "海燕", "晨曦",
]

DEPT_BASES = [
    "技术", "产品研发", "产品", "设计", "测试", "运维", "平台", "基础架构", "算法",
    "市场", "品牌", "销售", "大客户", "渠道", "售前", "人力资源", "财务", "法务",
    "行政", "采购", "客户成功", "售后服务", "运营", "数据分析", "安全合规",
    "供应链", "战略投资", "国际市场", "培训发展", "质量管理", "解决方案",
]
DEPT_SUFFIXES = ["部", "中心", "组", "事业部", "办公室", "团队", "研究所"]
REGIONS = ["华东", "华南", "华北", "华中", "西南", "西北", "东北", "海外"]

TITLES = [
    "专员", "高级专员", "主管", "经理", "高级经理", "总监", "高级总监", "副总裁",
    "工程师", "高级工程师", "资深技术专家", "架构师", "产品经理", "高级产品经理",
    "交互设计师", "测试工程师", "运维工程师", "数据分析师", "销售代表", "客户经理",
    "HRBP", "部门助理",
]
WORK_PLACES = ["杭州", "北京", "上海", "深圳", "广州", "成都", "武汉", "西安", "南京", "苏州"]
MOBILE_PREFIX = ["3", "5", "7", "8", "9"]


def _clamp_int(value, low: int, high: int, default: int) -> int:
    try:
        n = int(value)
    except (TypeError, ValueError):
        return default
    return max(low, min(high, n))


def _clamp_float(value, low: float, high: float, default: float) -> float:
    try:
        n = float(value)
    except (TypeError, ValueError):
        return default
    return max(low, min(high, n))


def build_dingtalk(
    *,
    seed: int,
    user_count: int,
    dept_count: int,
    dept_depth: int,
    multi_dept_ratio: float,
    inactive_ratio: float,
    root_name: str,
    edge_cases: bool,
    userid_format: str = "mock",
) -> dict:
    """生成部门树 + 人员。同一 seed 与参数 ⇒ 完全一致的数据。

    userid_format: "mock"（默认，mock<seq>）| "workcode"（77<seq:06d>，如 77000001，
    模拟客户场景里「企微 userid 本身是泛微工号形态」——切泛微同步后同名认领的主载体）。
    """
    rnd = random.Random(seed)

    # ── 部门树 ──
    used_names = {root_name}
    departments = [{
        "deptId": 1, "name": root_name, "parentId": 0, "depth": 0,
        "order": 0, "sourceIdentifier": "mock-root",   # 实测根部门 order=0
    }]
    child_seq = {1: 0}
    next_id = 2

    def _dept_name() -> str:
        for _ in range(30):
            region = rnd.choice(REGIONS) if rnd.random() < 0.25 else ""
            name = f"{region}{rnd.choice(DEPT_BASES)}{rnd.choice(DEPT_SUFFIXES)}"
            if name not in used_names:
                used_names.add(name)
                return name
        i = len(used_names) + 1
        name = f"事业群{i}"
        while name in used_names:
            i += 1
            name = f"事业群{i}"
        used_names.add(name)
        return name

    for _ in range(dept_count):
        candidates = [d for d in departments if d["depth"] < dept_depth]
        if not candidates:
            break
        weights = [1.0 / (d["depth"] + 1) ** 1.6 for d in candidates]
        parent = rnd.choices(candidates, weights=weights, k=1)[0]
        child_seq[parent["deptId"]] = child_seq.get(parent["deptId"], 0) + 1
        dept_id = next_id
        next_id += 1
        departments.append({
            "deptId": dept_id,
            "name": _dept_name(),
            "parentId": parent["deptId"],
            "depth": parent["depth"] + 1,
            "order": child_seq[parent["deptId"]],
            "sourceIdentifier": f"mock-dept-{dept_id}",
        })

    # 边界用例：同名部门（挂在不同父节点下，按名字匹配部门时会「一人落进两部门」）
    if edge_cases and len(departments) >= 3:
        dup_source = rnd.choice([d for d in departments if d["deptId"] != 1] or departments)
        parent = rnd.choice([d for d in departments if d["deptId"] != dup_source["deptId"]] or departments)
        child_seq[parent["deptId"]] = child_seq.get(parent["deptId"], 0) + 1
        departments.append({
            "deptId": next_id, "name": dup_source["name"], "parentId": parent["deptId"],
            "depth": parent["depth"] + 1, "order": child_seq[parent["deptId"]],
            "sourceIdentifier": f"mock-dept-dup-{next_id}",
        })
        next_id += 1

    # ── 人员 ──
    has_real_depts = dept_count > 0
    now_ms = int(time.time() * 1000)
    users: list[dict] = []

    edge_no_mobile_at = edge_cases and user_count >= 5
    edge_long_name_at = edge_cases and user_count >= 6
    edge_unicode_at = edge_cases and user_count >= 7
    edge_root_only_at = edge_cases and user_count >= 8 and has_real_depts

    for i in range(1, user_count + 1):
        # 部门随机分配：根部门权重低（真实组织里直属根部门的人本就少）
        weights = [0.15 if d["deptId"] == 1 else 1.0 for d in departments] if has_real_depts else [1.0]
        primary = rnd.choices(departments, weights=weights, k=1)[0]
        dept_id_list = [primary["deptId"]]
        if has_real_depts and multi_dept_ratio > 0 and rnd.random() < multi_dept_ratio:
            others = [d for d in departments if d["deptId"] != primary["deptId"]]
            if others:
                extra = rnd.sample(others, k=min(len(others), rnd.randint(1, 2)))
                dept_id_list.extend(d["deptId"] for d in extra)

        seq = f"{i:06d}"
        email = f"mock{seq}@mock-dingtalk.local"
        surname = rnd.choice(SURNAMES)
        given = rnd.choice(GIVEN_DOUBLE) if rnd.random() < 0.65 else rnd.choice(GIVEN_SINGLE)
        name = f"{surname}{given}"

        # 边界用例：只挂根部门的「无部门」用户（i==8 时强制只留根部门）
        if edge_root_only_at and i == 8:
            dept_id_list = [1]
        # 边界用例：超长姓名 / Unicode+emoji 姓名 / 无手机号
        if edge_long_name_at and i == 6:
            name = f"{surname}{given}" + "很长很长的姓名测试" * 4
        if edge_unicode_at and i == 7:
            name = f"{surname}{given}·😀(Müller)"
        mobile = ""
        if not (edge_no_mobile_at and i == 5):
            # 11 位手机号：1 + 1 位网络号 + 9 位随机
            mobile = "1" + rnd.choice(MOBILE_PREFIX) + f"{rnd.randint(0, 999999999):09d}"

        hired_ms = now_ms - rnd.randint(30, 365 * 6) * 86400000
        users.append({
            "userId": (f"77{i:06d}" if userid_format == "workcode" else f"mock{seq}"),
            "unionId": f"mockUid_{seq}_{rnd.randint(100000, 999999)}",
            "name": name,
            "avatar": "",
            "stateCode": "86",
            "mobile": mobile,
            "telephone": "",
            "jobNumber": f"M{2020 + rnd.randint(0, 5)}{rnd.randint(1, 9999):04d}",
            "title": rnd.choice(TITLES),
            "email": email,
            "orgEmail": email,
            "workPlace": rnd.choice(WORK_PLACES),
            "deptIdList": dept_id_list,
            "deptOrderList": [{"deptId": d, "order": rnd.randint(1000000, 99999999)} for d in dept_id_list],
            "hiredDate": hired_ms,
            # 实测：create_time 是 ISO8601 带 Z，且**只有 user/get 返回**（user/list 没有）
            "createTime": datetime.fromtimestamp(hired_ms / 1000, tz=timezone.utc)
                                  .strftime("%Y-%m-%dT%H:%M:%S.000Z"),
            "active": not (inactive_ratio > 0 and rnd.random() < inactive_ratio),
            "admin": i == 1,
            "boss": i == 1,
            "senior": rnd.random() < 0.15,
            "exclusiveAccount": False,
            # 实测：user/list 是标量 leader(bool)；user/get 是 leader_in_dept[].leader
            "leader": rnd.random() < 0.15,
            # 实测：role_list 只有 user/get 返回
            "roleList": [{
                "group_name": "默认",
                "id": 5000000000 + i,
                "name": "管理员" if i == 1 else "企业员工",
            }],
            "extension": "{}",
            "remark": "",
        })

    # ── 统计 ──
    dept_user_count: dict[int, int] = {}
    direct: dict[int, int] = {}
    for u in users:
        direct[u["deptIdList"][0]] = direct.get(u["deptIdList"][0], 0) + 1
        for d in u["deptIdList"]:
            dept_user_count[d] = dept_user_count.get(d, 0) + 1

    children_map: dict[int, list[int]] = {}
    for d in departments:
        children_map.setdefault(d["parentId"], []).append(d["deptId"])
    total_map: dict[int, int] = {}

    def _walk(dept_id: int) -> int:
        s = direct.get(dept_id, 0)
        for c in children_map.get(dept_id, []):
            s += _walk(c)
        total_map[dept_id] = s
        return s

    if departments:
        _walk(1)

    # 实测 department/get：member_count 含子部门，owning_member_count 只算直属成员
    for d in departments:
        d["owningCount"] = direct.get(d["deptId"], 0)
        d["memberCount"] = total_map.get(d["deptId"], 0)
    # 实测：dept_group_chat_id / org_dept_owner 只有根部门有值，子部门为空串
    if departments:
        departments[0]["chatId"] = "chat" + f"{rnd.getrandbits(128):032x}"
        departments[0]["owner"] = users[0]["userId"] if users else ""

    name_of = {d["deptId"]: d["name"] for d in departments}
    active_count = sum(1 for u in users if u["active"])
    depth_max = max((d["depth"] for d in departments), default=0)

    edge_labels: list[str] = []
    if edge_cases:
        edge_labels = [
            "只挂根部门的「无部门」用户（第 8 个用户）",
            "无手机号用户（第 5 个用户 mobile 为空）",
            "超长姓名（第 6 个用户）",
            "Unicode/emoji 姓名（第 7 个用户）",
            "同名部门（两个不同父节点下的同名部门）",
        ]
        if inactive_ratio > 0:
            edge_labels.append(f"离职/停用人员（比例 {inactive_ratio:.0%}）")
        if multi_dept_ratio > 0:
            edge_labels.append(f"一人多部门（比例 {multi_dept_ratio:.0%}）")

    summary = {
        "service": _SERVICE,
        "version": _VERSION,
        "instance": _INSTANCE,
        "port": _PORT,
        "seed": seed,
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "config": {
            "root_name": root_name,
            "user_count": user_count,
            "dept_count": dept_count,
            "dept_depth": dept_depth,
            "multi_dept_ratio": multi_dept_ratio,
            "inactive_ratio": inactive_ratio,
            "edge_cases": edge_cases,
        },
        "counts": {
            "users": len(users),
            "departments": len(departments),
            "departments_exclude_root": len(departments) - 1,
            "active_users": active_count,
            "inactive_users": len(users) - active_count,
            "multi_dept_users": sum(1 for u in users if len(u["deptIdList"]) > 1),
            "root_only_users": sum(1 for u in users if u["deptIdList"] == [1]),
            "department_depth_max": depth_max,
            "department_max_users": max(dept_user_count.values(), default=0),
        },
        "departments": [
            {
                "deptId": d["deptId"], "name": d["name"], "parentId": d["parentId"],
                "depth": d["depth"], "direct": direct.get(d["deptId"], 0),
                "total": total_map.get(d["deptId"], 0),
            }
            for d in departments
        ],
        "top_departments": sorted(
            ({"deptId": k, "name": name_of.get(k, str(k)), "count": v} for k, v in dept_user_count.items()),
            key=lambda x: -x["count"],
        )[:10],
        # 只回样例：全量人员走 /users 分页，避免快照把几万条塞进一次响应
        "users_sample": [
            {
                "userId": u["userId"], "name": u["name"], "mobile": u["mobile"],
                "title": u["title"], "jobNumber": u["jobNumber"],
                "deptNames": [name_of.get(d, str(d)) for d in u["deptIdList"]],
                "active": u["active"],
                "hiredDate": datetime.fromtimestamp(u["hiredDate"] / 1000).strftime("%Y-%m-%d"),
            }
            for u in users[:20]
        ],
        "edge_cases": edge_labels,
    }
    return {"departments": departments, "users": users, "summary": summary}


# ══════════════════════════════════════════════════════════════════════
# 钉钉字段形态转换
# ══════════════════════════════════════════════════════════════════════

def _perm(name: str) -> bool:
    """该「字段权限」是否已开通。控制 mobile/email/job_number/... 这类条件下发字段。"""
    perms = _ARGS.get("field_perms") or set()
    return "all" in perms or name in perms


def _cond(out: dict, name: str, value) -> dict:
    """仅在对应字段权限开通时才下发该 key —— 对齐真钉钉「没权限就整个 key 不出现」。"""
    if _perm(name):
        out[name] = value
    return out


def to_legacy_dept_list(d: dict) -> dict:
    """实测 /topapi/v2/department/listsub：result 每项**只有这 5 个字段**，没有再多了。"""
    return {
        "auto_add_user": True,
        "create_dept_group": True,
        "dept_id": d["deptId"],
        "name": d["name"],
        "parent_id": d["parentId"],
    }


def to_legacy_dept_get(d: dict) -> dict:
    """实测 /topapi/v2/department/get：19 字段，与 listsub **不是同一形状**。

    注意：dept_permits / user_permits / outer_permit_depts / outer_permit_users
    真实返回是**数组** `[]`（旧版 mock 错给成了字符串 ""）。
    """
    return {
        "attrs": [],
        "auto_add_user": True,
        "auto_approve_apply": False,
        "create_dept_group": True,
        "dept_group_chat_id": d.get("chatId", ""),
        "dept_id": d["deptId"],
        "dept_permits": [],
        "emp_apply_join_dept": False,
        "group_contain_sub_dept": True,
        "hide_dept": False,
        "member_count": d.get("memberCount", 0),
        "name": d["name"],
        "order": d.get("order", 0),
        "org_dept_owner": d.get("owner", ""),
        "outer_dept": False,
        "outer_permit_depts": [],
        "outer_permit_users": [],
        "owning_member_count": d.get("owningCount", 0),
        "user_permits": [],
    }


def to_v1_dept(d: dict) -> dict:
    """v1.0 部门对象。

    ⚠️ 未对拍，且**当前没有任何路由在用**：真实 `/v1.0/contact/departments*` 返回
    InvalidAction.NotFound（路径不存在），所以本 mock 也按原样报错、不再返回部门对象。
    保留这个函数只作形状占位。
    """
    return {
        "deptId": d["deptId"], "name": d["name"], "parentId": d["parentId"],
        "createDeptGroup": False, "autoAddUser": True,
        "deptType": "org" if d["deptId"] == 1 else "dept",
        "deptGroupName": "", "deptGroupUnionId": "", "hideDept": False,
        "deptPermits": [], "userPermits": [], "order": d.get("order", 0),
        "sourceIdentifier": d.get("sourceIdentifier", ""), "extension": "{}",
        "memberCount": d.get("memberCount", 0),
    }


def to_legacy_user_list(u: dict) -> dict:
    """实测 /topapi/v2/user/list：**13 个字段**，部门顺序是**标量** `dept_order`。

    没有 mobile/email/job_number/work_place/hired_date/state_code —— 字段权限未开通时
    钉钉直接不下发（--field-permissions 默认 all 全下发，传空可复现真实现状）。
    也**没有** senior/dept_order_list。
    """
    out = {
        "active": u["active"],
        "admin": u["admin"],
        "avatar": u["avatar"],
        "boss": u["boss"],
        "dept_id_list": u["deptIdList"],
        # 实测为标量，取主部门（deptIdList[0]）的顺序号；不是 dept_order_list 数组
        "dept_order": u["deptOrderList"][0]["order"] if u["deptOrderList"] else 0,
        "exclusive_account": u["exclusiveAccount"],
        "hide_mobile": False,
        "leader": u["leader"],
        "name": u["name"],
        "title": u["title"],
        "unionid": u["unionId"],
        "userid": u["userId"],
    }
    _cond(out, "mobile", u["mobile"])
    _cond(out, "telephone", u["telephone"])
    _cond(out, "email", u["email"])
    _cond(out, "job_number", u["jobNumber"])
    _cond(out, "work_place", u["workPlace"])
    _cond(out, "hired_date", u["hiredDate"])
    _cond(out, "state_code", u["stateCode"])
    return out


def to_legacy_user_get(u: dict) -> dict:
    """实测 /topapi/v2/user/get：与 user/list **形状不同** —— 多 create_time(ISO) /
    dept_order_list(数组) / leader_in_dept / real_authed / role_list / senior。
    """
    out = {
        "active": u["active"],
        "admin": u["admin"],
        "avatar": u["avatar"],
        "boss": u["boss"],
        "create_time": u["createTime"],
        "dept_id_list": u["deptIdList"],
        "dept_order_list": [{"dept_id": o["deptId"], "order": o["order"]} for o in u["deptOrderList"]],
        "exclusive_account": u["exclusiveAccount"],
        "hide_mobile": False,
        "leader_in_dept": [{"dept_id": d, "leader": bool(u["leader"])} for d in u["deptIdList"]],
        "name": u["name"],
        "real_authed": True,
        "role_list": u["roleList"],
        "senior": u["senior"],
        "title": u["title"],
        "unionid": u["unionId"],
        "userid": u["userId"],
    }
    _cond(out, "mobile", u["mobile"])
    _cond(out, "telephone", u["telephone"])
    _cond(out, "email", u["email"])
    _cond(out, "job_number", u["jobNumber"])
    _cond(out, "work_place", u["workPlace"])
    _cond(out, "hired_date", u["hiredDate"])
    _cond(out, "state_code", u["stateCode"])
    return out


def to_v1_user(u: dict) -> dict:
    """v1.0 用户对象。

    ⚠️ 部分未对拍：`/v1.0/contact/users/{unionId}` 路径真实存在，但用本组织账号查
    返回 invalidParameter.user.notFound，拿不到成功样本；字段名按钉钉公开文档的驼峰写，
    **启用前请用真实 token 对一次**。
    """
    out = {
        "unionId": u["unionId"], "userId": u["userId"], "name": u["name"],
        "avatar": u["avatar"], "stateCode": u["stateCode"],
        "hideMobile": False, "title": u["title"],
        "deptIdList": u["deptIdList"],
        "deptOrderList": [{"deptId": o["deptId"], "order": o["order"]} for o in u["deptOrderList"]],
        "extension": u["extension"],
        "active": u["active"], "admin": u["admin"], "boss": u["boss"],
        "senior": u["senior"], "exclusiveAccount": u["exclusiveAccount"],
        "realAuthed": True, "loginId": u["email"], "remark": u["remark"],
    }
    _cond(out, "mobile", u["mobile"])
    _cond(out, "telephone", u["telephone"])
    _cond(out, "email", u["email"])
    _cond(out, "orgEmail", u["orgEmail"])
    _cond(out, "jobNumber", u["jobNumber"])
    _cond(out, "workPlace", u["workPlace"])
    _cond(out, "hiredDate", u["hiredDate"])
    return out


# ══════════════════════════════════════════════════════════════════════
# 运行时状态
# ══════════════════════════════════════════════════════════════════════

_DATA_ROOT = Path()
_INSTANCE = "Mock 钉钉"
_PORT = DEFAULT_PORT
_DEPARTMENTS: list[dict] = []
_USERS: list[dict] = []
_SUMMARY: dict = {}

_ARGS: dict = {}
_LOG: deque = deque(maxlen=_LOG_MAX)
_LOG_LOCK = threading.Lock()
_LOG_COUNTS: dict = {}


def log_event(api: str, method: str, path: str, params: str, status: int, count=None, duration_ms: int = 0) -> None:
    """记一条调用留痕。这是「同步程序到底干了什么」的唯一观测面。"""
    entry = {
        "ts": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "api": api, "method": method, "path": path,
        "params": params[:300] if params else "",
        "status": status, "count": count, "duration_ms": duration_ms,
    }
    with _LOG_LOCK:
        _LOG.append(entry)
        _LOG_COUNTS[api] = _LOG_COUNTS.get(api, 0) + 1


def log_snapshot() -> dict:
    with _LOG_LOCK:
        return {"running": True, "entries": list(_LOG), "counts": dict(_LOG_COUNTS)}


def _dept_by_id(dept_id: str):
    for d in _DEPARTMENTS:
        if str(d["deptId"]) == str(dept_id):
            return d
    return None


def _children_of(dept_id) -> list[dict]:
    return [d for d in _DEPARTMENTS if str(d["parentId"]) == str(dept_id)]


def _users_of_dept(dept_id) -> list[dict]:
    return [u for u in _USERS if any(str(x) == str(dept_id) for x in u["deptIdList"])]


def _user_by_id(user_id: str):
    for u in _USERS:
        if u["userId"] == user_id or u["unionId"] == user_id:
            return u
    return None


def _paginate(items: list, cursor_raw, size_raw) -> dict:
    total = len(items)
    try:
        cursor = max(0, int(cursor_raw or 0))
    except (TypeError, ValueError):
        cursor = 0
    try:
        size = int(size_raw) if size_raw not in (None, "") else int(_ARGS["page_size"])
    except (TypeError, ValueError):
        size = int(_ARGS["page_size"])
    size = max(1, min(size, int(_ARGS["max_page_size"])))
    page = items[cursor:cursor + size]
    next_cursor = cursor + len(page)
    return {"list": page, "nextCursor": next_cursor, "hasMore": next_cursor < total, "total": total}


def _rid() -> str:
    # 刻意带 mock- 前缀：真实钉钉的 request_id 形如 "16kh52i9i38ij"，
    # 这里故意可区分，免得排查时把 mock 的 id 当成线上 trace。
    return f"mock-{int(time.time() * 1000):x}-{random.randint(10 ** 7, 10 ** 8 - 1)}"


def _v1_rid() -> str:
    """v1.0 的 requestid 形如 01A12502-456C-7CCC-A52F-78E0EAE42C7B（实测）。"""
    def hx(n: int) -> str:
        return "".join(random.choice("0123456789ABCDEF") for _ in range(n))
    return f"01A{hx(5)}-{hx(4)}-{hx(4)}-{hx(4)}-{hx(12)}"


def _legacy_ok(result) -> dict:
    """旧版成功体。实测每个旧版响应顶层都带 request_id（旧 mock 漏了）。"""
    return {"errcode": 0, "errmsg": "ok", "result": result, "request_id": _rid()}


def _legacy_err(errcode: int, errmsg: str) -> dict:
    """旧版错误体：**HTTP 200** + errcode（实测 40 / 40009 / 40035 / 60003 都是 200）。"""
    return {"errcode": errcode, "errmsg": errmsg, "request_id": _rid()}


def _v1_not_found() -> dict:
    """实测：真钉钉对不存在的 v1.0 路径的回复（HTTP 404）。"""
    return {
        "code": "InvalidAction.NotFound",
        "requestid": _v1_rid(),
        "message": "Specified api is not found, please check your url and method.",
    }


# ══════════════════════════════════════════════════════════════════════
# 登录链路：授权页 + 一次性 code + 用户级 accessToken
# ══════════════════════════════════════════════════════════════════════

def _prune_tokens(now: float) -> None:
    for store in (_CODES, _USER_TOKENS):
        for key in [k for k, v in store.items() if v["expires"] <= now]:
            store.pop(key, None)


def _issue_code(user_id: str) -> str:
    code = secrets.token_urlsafe(18)
    with _TOKEN_LOCK:
        _prune_tokens(time.time())
        _CODES[code] = {"userid": user_id, "expires": time.time() + _CODE_TTL_S}
    return code


def _consume_code(code: str) -> str | None:
    """一次性：取到就删。真钉钉的 code 同样是 5 分钟、只能用一次。"""
    if not code:
        return None
    with _TOKEN_LOCK:
        info = _CODES.pop(code, None)
    if not info or info["expires"] <= time.time():
        return None
    return str(info["userid"])


def _issue_user_token(user_id: str) -> str:
    token = secrets.token_urlsafe(24)
    with _TOKEN_LOCK:
        _prune_tokens(time.time())
        _USER_TOKENS[token] = {"userid": user_id, "expires": time.time() + _USER_TOKEN_TTL_S}
    return token


def _user_of_token(token: str) -> str | None:
    if not token:
        return None
    with _TOKEN_LOCK:
        info = _USER_TOKENS.get(token)
    if not info or info["expires"] <= time.time():
        return None
    return str(info["userid"])


def _append_query(url: str, params: dict) -> str:
    sep = "&" if "?" in url else "?"
    return f"{url}{sep}{urlencode(params)}"


def _html_escape(value) -> str:
    return (str(value).replace("&", "&amp;").replace("<", "&lt;")
            .replace(">", "&gt;").replace('"', "&quot;"))


def _authorize_html(query: dict) -> str:
    """授权页：列出 mock 成员，点谁就带着 code 302 回 redirect_uri。

    页面由**浏览器**加载（SSO_TARGET_URL），因此要求浏览器能直连本实例端口。
    """
    get = lambda k: str((query.get(k) or [""])[0] or "")  # noqa: E731
    redirect_uri, state = get("redirect_uri"), get("state")
    error = ""
    if not redirect_uri.lower().startswith(("http://", "https://")):
        error = "redirect_uri 必须是 http(s) 绝对地址"
    elif "\r" in redirect_uri or "\n" in redirect_uri:
        error = "redirect_uri 含非法字符（CR/LF）"

    rows: list[str] = []
    note = ""
    if not error:
        users = sorted(_USERS, key=lambda u: u["userId"])[:200]
        for u in users:
            href = _append_query(redirect_uri, {"code": _issue_code(u["userId"]), "state": state})
            rows.append(
                f'<a class="user" href="{_html_escape(href)}">'
                f'<b>{_html_escape(u["name"])}</b>'
                f'<span>{_html_escape(u["userId"])} · unionId {_html_escape(u["unionId"])}</span></a>'
            )
        if len(_USERS) > len(users):
            note = f"仅列出前 {len(users)} 个成员（共 {len(_USERS)} 个）"

    title = "Mock 钉钉 授权登录"
    users_html = ('<div class="err">' + _html_escape(error) + '</div>') if error else "".join(rows)
    return f"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>{_html_escape(title)}</title>
<style>
body{{font-family:-apple-system,Segoe UI,Microsoft YaHei,sans-serif;margin:0;background:#f1f5f9;color:#0f172a}}
.wrap{{max-width:760px;margin:32px auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:20px 24px}}
h1{{font-size:18px;margin:0 0 4px}} .sub{{color:#64748b;font-size:13px;margin-bottom:16px}}
.user{{display:flex;justify-content:space-between;gap:16px;padding:10px 12px;border:1px solid #e2e8f0;
border-radius:8px;margin-bottom:8px;text-decoration:none;color:inherit}}
.user:hover{{border-color:#1677ff;background:#eff6ff}}
.user span{{color:#64748b;font-size:12px}}
.err{{color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;padding:10px 12px;border-radius:8px}}
.note{{color:#64748b;font-size:12px;margin-top:12px}}
</style></head><body><div class="wrap">
<h1>{_html_escape(title)}</h1>
<div class="sub">实例 {_html_escape(_INSTANCE)} · 选一个成员完成登录（code 一次性有效，300 秒过期）</div>
{users_html}
<div class="note">{_html_escape(note) or '点击成员后回到调用方 redirect_uri，最终登录身份为 dingtalk-&lt;userid&gt;。'}</div>
</div></body></html>"""


# ══════════════════════════════════════════════════════════════════════
# 钉钉接口路由
# ══════════════════════════════════════════════════════════════════════

def _num(value, default):
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def route_dingtalk(method: str, path: str, query: dict, body: dict, headers=None):
    """返回 (status, payload, api_name, count)；未匹配返回 None。

    headers 只有登录链路需要（users/me 从 x-acs-dingtalk-access-token 取用户级 token）。
    """
    q = lambda k, d=None: (query.get(k) or [d])[0] if isinstance(query.get(k), list) else (query.get(k) if query.get(k) is not None else d)  # noqa: E731

    if path == "/gettoken":
        return 200, {
            "errcode": 0, "errmsg": "ok",
            "access_token": _ARGS["access_token"], "expires_in": 7200,
        }, "获取 access_token（旧版）", None

    if path == "/v1.0/oauth2/accessToken":
        return 200, {"accessToken": _ARGS["access_token"], "expireIn": 7200}, "获取 access_token（v1.0）", None

    # ── v1.0：下面这几条路径**真实钉钉不存在**（实测全部 InvalidAction.NotFound）──
    #    原样复现，免得针对不存在的接口写出「永远绿」的测试。
    if (path == "/v1.0/contact/departments"
            or path.startswith("/v1.0/contact/departments/")
            or path == "/v1.0/contact/users"
            or path == "/v1.0/contact/users/count"):
        return 404, _v1_not_found(), "不存在的 v1.0 接口（钉钉原样报错）", None

    if path.startswith("/v1.0/contact/users/") and path != "/v1.0/contact/users/me":
        # 实测：这里收的是 **unionId**，不是 userId（旧 mock 按 userId 查，语义错了）。
        # /me 是登录用户信息（用户级 token），由下面的登录链路处理，别当成 unionId=me。
        union_id = path.rsplit("/", 1)[-1]
        user = next((u for u in _USERS if u["unionId"] == union_id), None)
        if not user:
            return 404, {"code": "invalidParameter.user.notFound", "requestid": _v1_rid(),
                         "message": "找不到该用户"}, "获取用户详情（v1.0）", None
        return 200, {"result": to_v1_user(user)}, "获取用户详情（v1.0）", 1

    # ── 旧版 topapi ──
    if path == "/topapi/v2/department/listsub":
        dept_id = _num(body.get("dept_id") or body.get("deptId") or q("dept_id"), 1)
        if _dept_by_id(dept_id) is None:
            return 200, _legacy_err(60003, "部门不存在"), "获取子部门列表（旧版）", None
        subs = _children_of(dept_id)
        return 200, _legacy_ok([to_legacy_dept_list(d) for d in subs]), "获取子部门列表（旧版）", len(subs)

    if path == "/topapi/v2/department/get":
        dept_id = _num(body.get("dept_id") or body.get("deptId") or q("dept_id"), 1)
        dept = _dept_by_id(dept_id)
        if not dept:
            # 实测：不存在的 dept_id 报 40009「不合法的参数id」（旧 mock 用的 60121 是错的）
            return 200, _legacy_err(40009, "不合法的参数id"), "获取部门详情（旧版）", None
        return 200, _legacy_ok(to_legacy_dept_get(dept)), "获取部门详情（旧版）", 1

    if path == "/topapi/v2/department/listsubid":
        dept_id = _num(body.get("dept_id") or body.get("deptId") or q("dept_id"), 1)
        if _dept_by_id(dept_id) is None:
            return 200, _legacy_err(60003, "部门不存在"), "获取子部门 ID 列表（旧版）", None
        ids = [d["deptId"] for d in _children_of(dept_id)]
        return 200, _legacy_ok({"dept_id_list": ids}), "获取子部门 ID 列表（旧版）", len(ids)

    if path == "/topapi/v2/user/list":
        dept_id = body.get("dept_id") or body.get("deptId") or q("dept_id")
        if dept_id in (None, ""):
            return 200, _legacy_err(40001, "dept_id 不能为空"), "获取部门用户详情（旧版）", None
        # 实测：cursor 是**必填**。旧 mock 当可选（缺省 0），会让不传 cursor 的客户端
        # 在 mock 上一路绿灯、上真环境直接 errcode 40。
        cursor = body.get("cursor") if body.get("cursor") is not None else q("cursor")
        if cursor in (None, ""):
            return 200, _legacy_err(40, "Missing required arguments:cursor"), "获取部门用户详情（旧版）", None
        if _dept_by_id(dept_id) is None:
            return 200, _legacy_err(60003, "部门不存在"), "获取部门用户详情（旧版）", None
        page = _paginate(_users_of_dept(dept_id), cursor, body.get("size") or q("size"))
        return 200, _legacy_ok({
            "list": [to_legacy_user_list(u) for u in page["list"]],
            "next_cursor": page["nextCursor"], "has_more": page["hasMore"],
        }), "获取部门用户详情（旧版）", len(page["list"])

    if path == "/topapi/v2/user/get":
        user_id = body.get("userid") or body.get("userId") or q("userid")
        user = _user_by_id(user_id) if user_id else None
        if not user:
            return 200, _legacy_err(60121, "用户不存在"), "获取用户详情（旧版）", None
        return 200, _legacy_ok(to_legacy_user_get(user)), "获取用户详情（旧版）", 1

    if path == "/topapi/user/getbyunionid":
        # 【本次新增】SSO 目录同步实际会调的 4 个接口之一（另三个是 listsub /
        # department/get / user/list）。实测 result 是**扁平** {contact_type, userid}。
        union_id = body.get("unionid") or body.get("unionId") or q("unionid")
        user = next((u for u in _USERS if u["unionId"] == union_id), None) if union_id else None
        if not user:
            # 实测：查不到的 unionid 报 40035「不合法的参数 unionid」
            return 200, _legacy_err(40035, "不合法的参数 unionid"), "unionid 换 userid（旧版）", None
        return 200, _legacy_ok({"contact_type": 0, "userid": user["userId"]}), "unionid 换 userid（旧版）", 1

    if path == "/topapi/user/listid":
        dept_id = _num(body.get("dept_id") or body.get("deptId") or q("dept_id"), 1)
        if _dept_by_id(dept_id) is None:
            return 200, _legacy_err(60003, "部门不存在"), "获取部门 userid 列表（旧版）", None
        ids = [u["userId"] for u in _users_of_dept(dept_id)]
        return 200, _legacy_ok({"userid_list": ids}), "获取部门 userid 列表（旧版）", len(ids)

    if path == "/topapi/user/count":
        only_active = body.get("only_active")
        only_active = True if only_active is None else bool(only_active)
        n = sum(1 for u in _USERS if u["active"]) if only_active else len(_USERS)
        return 200, _legacy_ok({"count": n}), "获取员工人数（旧版）", None

    # ---- 登录链路（OAuth 用户流）----
    if path == "/v1.0/oauth2/userAccessToken":
        # FastGPT sso 的 dingtalk provider 会 POST {clientId, clientSecret, code, grantType}，
        # **只看响应里的 accessToken 是否非空**（与真钉钉 v1.0 同形状）。
        if (body.get("grantType") or q("grantType") or "") not in ("", "authorization_code"):
            return 400, {"code": "invalidGrantType", "message": "grantType 不支持",
                         "requestid": _v1_rid()}, "登录：code 换用户 accessToken", None
        user_id = _consume_code(str(body.get("code") or q("code") or ""))
        if not user_id:
            return 400, {"code": "invalidCode", "message": "code 无效或已使用",
                         "requestid": _v1_rid()}, "登录：code 换用户 accessToken", None
        return 200, {
            "accessToken": _issue_user_token(user_id),
            "refreshToken": _issue_user_token(user_id),
            "expireIn": _USER_TOKEN_TTL_S,
            "corpId": "",
        }, "登录：code 换用户 accessToken", 1

    if path == "/v1.0/contact/users/me":
        # 实测：这里要的是**用户级** token（x-acs-dingtalk-access-token），不是
        # /gettoken 的企业 token。FastGPT 只读 unionId（另有 avatarUrl/nick/mobile/email）。
        token = ""
        if headers is not None:
            token = headers.get("x-acs-dingtalk-access-token") or ""
        user_id = _user_of_token(str(token).strip())
        if not user_id:
            return 401, {"code": "InvalidAuthentication",
                         "message": "不合法的access_token", "requestid": _v1_rid()}, \
                "登录：取当前用户信息", None
        user = _user_by_id(user_id)
        if not user:
            return 404, {"code": "invalidParameter.user.notFound",
                         "message": "用户不存在", "requestid": _v1_rid()}, \
                "登录：取当前用户信息", None
        return 200, {
            "unionId": user["unionId"],
            "openId": f"mockOpen_{user['userId']}",
            "nick": user["name"],
            "avatarUrl": user.get("avatar") or "",
            "mobile": user["mobile"],
            "email": user["email"],
            "stateCode": user.get("stateCode") or "86",
        }, "登录：取当前用户信息", 1

    return None


def _is_dingtalk_path(path: str) -> bool:
    return path.startswith("/v1.0/") or path.startswith("/topapi/") or path == "/gettoken"


# ══════════════════════════════════════════════════════════════════════
# HTTP handler
# ══════════════════════════════════════════════════════════════════════

class DingtalkHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "MockDingtalk/1.0"

    def log_message(self, fmt: str, *args) -> None:  # 静音默认访问日志（留痕走 /log）
        return

    # ---- 分发 ----
    def _handle(self, method: str) -> None:
        started = time.time()
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        query = parse_qs(parsed.query)
        # 实测：真钉钉**每个** v1.0 响应都带 x-acs-request-id 头（成功也带）
        self._is_v1 = path.startswith("/v1.0/")

        body: dict = {}
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            raw = self.rfile.read(length)
            try:
                body = json.loads(raw.decode("utf-8"))
                if not isinstance(body, dict):
                    body = {}
            except Exception:
                body = {}

        # ── 控制面 ──
        if path in ("/health", "/"):
            return self._json(200, {"status": "ok", "service": _SERVICE, "instance": _INSTANCE})
        if path == "/config":
            return self._json(200, {
                "service": _SERVICE, "version": _VERSION, "instance": _INSTANCE,
                "port": _PORT, "seed": _SUMMARY.get("seed"),
                "root_name": _SUMMARY.get("config", {}).get("root_name"),
                "user_count": _SUMMARY.get("config", {}).get("user_count"),
                "dept_count": _SUMMARY.get("config", {}).get("dept_count"),
                "dept_depth": _SUMMARY.get("config", {}).get("dept_depth"),
                "multi_dept_ratio": _SUMMARY.get("config", {}).get("multi_dept_ratio"),
                "inactive_ratio": _SUMMARY.get("config", {}).get("inactive_ratio"),
                "edge_cases": _SUMMARY.get("config", {}).get("edge_cases"),
                "counts": _SUMMARY.get("counts"),
                "app_key": _ARGS["app_key"],
                "page_size": _ARGS["page_size"], "max_page_size": _ARGS["max_page_size"],
                "latency_ms": _ARGS["latency_ms"], "error_rate": _ARGS["error_rate"],
                "require_token": _ARGS["require_token"],
                "field_permissions": sorted(_ARGS.get("field_perms") or []),
                "login_endpoints": {
                    "authorize_page": "/oauth2/auth",
                    "code_to_token": "/v1.0/oauth2/userAccessToken",
                    "user_info": "/v1.0/contact/users/me",
                },
                # app_secret 刻意不回显：平台从自己的库读，实例不必成为它的第二个出口
                "note": "app_secret 不在本端点回显；被测程序用 /gettoken 换取 access_token；"
                        "登录走 /oauth2/auth 选人 → code → 用户 accessToken → users/me",
            })
        if path == "/data":
            return self._json(200, _SUMMARY)
        if path == "/log":
            return self._json(200, log_snapshot())
        if path == "/users":
            return self._control_users(query)

        # ── 钉钉协议 ──
        if _is_dingtalk_path(path):
            return self._dingtalk(method, path, query, body)

        # ── 登录入口（浏览器打开；不是钉钉 API，单独走 HTML）──
        if path == "/oauth2/auth" and method == "GET":
            body_html = _authorize_html(query).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body_html)))
            self.end_headers()
            try:
                self.wfile.write(body_html)
            except OSError:
                pass
            return

        return self._json(404, {"error": "not found", "routes":
                                ["/health", "/config", "/data", "/log", "/users", "/oauth2/auth"]})

    def _control_users(self, query: dict) -> None:
        """界面浏览本次 mock 数据用的人员分页（不参与被测协议）。"""
        try:
            page = max(1, int((query.get("page") or ["1"])[0]))
        except (TypeError, ValueError):
            page = 1
        try:
            size = max(1, min(200, int((query.get("size") or ["20"])[0])))
        except (TypeError, ValueError):
            size = 20
        keyword = ((query.get("keyword") or [""])[0] or "").strip().lower()
        dept_id = (query.get("dept_id") or [""])[0] or ""

        items = _USERS
        if dept_id:
            items = [u for u in items if any(str(x) == str(dept_id) for x in u["deptIdList"])]
        if keyword:
            items = [u for u in items if keyword in " ".join(
                [u["userId"], u["name"], u["mobile"], u["title"], u["email"], u["jobNumber"], u["workPlace"]]
            ).lower()]
        total = len(items)
        start = (page - 1) * size
        name_of = {d["deptId"]: d["name"] for d in _DEPARTMENTS}
        return self._json(200, {
            "total": total, "page": page, "size": size,
            "list": [{
                "userId": u["userId"], "name": u["name"], "mobile": u["mobile"],
                "title": u["title"], "jobNumber": u["jobNumber"],
                "deptNames": [name_of.get(d, str(d)) for d in u["deptIdList"]],
                "active": u["active"],
                "hiredDate": datetime.fromtimestamp(u["hiredDate"] / 1000).strftime("%Y-%m-%d"),
            } for u in items[start:start + size]],
        })

    def _dingtalk(self, method: str, path: str, query: dict, body: dict) -> None:
        started = time.time()
        params = json.dumps({k: v for k, v in query.items()}, ensure_ascii=False) if query else ""
        if body:
            params = (params + " " if params else "") + json.dumps(body, ensure_ascii=False)

        # 故障注入（测重试）：v1.0 用 HTTP 500 + code，旧版用 errcode != 0
        if _ARGS["error_rate"] > 0 and random.random() < _ARGS["error_rate"]:
            v1 = path.startswith("/v1.0/")
            payload = ({"code": "mockInternalError", "message": "mock 服务注入的随机故障", "requestid": _rid()}
                       if v1 else {"errcode": 50001, "errmsg": "mock 服务注入的随机故障"})
            status = 500 if v1 else 200
            log_event("故障注入", method, path, params, status, None, int((time.time() - started) * 1000))
            return self._json_with_delay(status, payload)

        if _ARGS["latency_ms"] > 0:
            time.sleep(_ARGS["latency_ms"] / 1000.0)

        # 登录链路的两个接口不走企业 access_token 校验：
        # userAccessToken 用一次性 code，users/me 用**用户级** token（各自在路由里校验）。
        if _ARGS["require_token"] and path not in (
            "/gettoken", "/v1.0/oauth2/accessToken",
            "/v1.0/oauth2/userAccessToken", "/v1.0/contact/users/me",
        ):
            provided = ((query.get("access_token") or [""])[0] or body.get("access_token")
                        or self.headers.get("x-acs-dingtalk-access-token")
                        or (self.headers.get("Authorization") or "").replace("Bearer ", ""))
            if provided != _ARGS["access_token"]:
                v1 = path.startswith("/v1.0/")
                payload = ({"code": "accessTokenInvalid", "message": "access_token 无效", "requestid": _rid()}
                           if v1 else {"errcode": 40001, "errmsg": "access_token 无效"})
                log_event("鉴权失败", method, path, params, 401, None, int((time.time() - started) * 1000))
                return self._json(401, payload)

        matched = route_dingtalk(method, path, query, body, self.headers)
        if matched is None:
            payload = {
                "errcode": 404, "errmsg": f"mock 服务未实现该接口：{method} {path}",
                "code": "mock.notImplemented", "message": f"mock 服务未实现该接口：{method} {path}",
            }
            log_event("未实现接口", method, path, params, 404, None, int((time.time() - started) * 1000))
            return self._json(404, payload)

        status, payload, api_name, count = matched
        log_event(api_name, method, path, params, status, count, int((time.time() - started) * 1000))
        return self._json(status, payload)

    # ---- 输出 ----
    def _json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        # 实测 v1.0 响应头带 x-acs-request-id（成功响应也带；body 里有 requestid 则取同值）
        rid = payload.get("requestid") if isinstance(payload, dict) else None
        if rid:
            self.send_header("x-acs-request-id", str(rid))
        elif getattr(self, "_is_v1", False):
            self.send_header("x-acs-request-id", _v1_rid())
        self.end_headers()
        try:
            self.wfile.write(body)
        except OSError:
            pass

    def _json_with_delay(self, status: int, payload: dict) -> None:
        if _ARGS["latency_ms"] > 0:
            time.sleep(_ARGS["latency_ms"] / 1000.0)
        return self._json(status, payload)

    def do_GET(self) -> None:
        self._handle("GET")

    def do_POST(self) -> None:
        self._handle("POST")

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        self.end_headers()


# ══════════════════════════════════════════════════════════════════════
# 入口
# ══════════════════════════════════════════════════════════════════════

def main() -> None:
    parser = argparse.ArgumentParser(description=_SERVICE)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--instance-name", default="Mock 钉钉")
    parser.add_argument("--data-dir", default="")
    parser.add_argument("--seed", type=int, default=20261010)
    parser.add_argument("--user-count", type=int, default=20)
    parser.add_argument("--dept-count", type=int, default=10)
    parser.add_argument("--dept-depth", type=int, default=3)
    parser.add_argument("--multi-dept-ratio", type=float, default=0.1)
    parser.add_argument("--inactive-ratio", type=float, default=0.05)
    parser.add_argument("--root-name", default="Mock 科技有限公司")
    parser.add_argument("--app-key", default="dingmockappkey")
    parser.add_argument("--app-secret", default="dingmockappsecret")
    parser.add_argument("--page-size", type=int, default=20)
    parser.add_argument("--max-page-size", type=int, default=100)
    parser.add_argument("--latency-ms", type=int, default=0)
    parser.add_argument("--error-rate", type=float, default=0.0)
    parser.add_argument("--require-token", type=int, default=0)
    parser.add_argument("--field-permissions", default="all")
    parser.add_argument("--no-edge-cases", action="store_true")
    args = parser.parse_args()

    global _DATA_ROOT, _INSTANCE, _PORT, _DEPARTMENTS, _USERS, _SUMMARY, _ARGS

    data_dir = args.data_dir or str(Path(__file__).resolve().parent / ".data" / "dingtalk")
    _DATA_ROOT = Path(data_dir).resolve()
    _INSTANCE = args.instance_name
    _PORT = args.port

    _ARGS = {
        "app_key": args.app_key,
        "app_secret": args.app_secret,
        # 被测程序用 /gettoken 换到的就是这个串；校验模式下业务接口必须带上它
        "access_token": f"mock_access_token_{args.app_key}_{args.port}",
        "page_size": max(1, args.page_size),
        "max_page_size": max(1, args.max_page_size),
        "latency_ms": max(0, args.latency_ms),
        "error_rate": min(1.0, max(0.0, args.error_rate)),
        "require_token": bool(args.require_token),
        # 默认 all＝全部下发（mobile/email 等），传空可复现真实组织「字段权限未开通」现状
        "field_perms": {s.strip().lower() for s in (args.field_permissions or "").split(",") if s.strip()},
    }

    built = build_dingtalk(
        seed=args.seed,
        user_count=max(0, args.user_count),
        dept_count=max(0, args.dept_count),
        dept_depth=max(1, args.dept_depth),
        multi_dept_ratio=min(1.0, max(0.0, args.multi_dept_ratio)),
        inactive_ratio=min(1.0, max(0.0, args.inactive_ratio)),
        root_name=args.root_name.strip() or "Mock 科技有限公司",
        edge_cases=not args.no_edge_cases,
    )
    _DEPARTMENTS = built["departments"]
    _USERS = built["users"]
    _SUMMARY = built["summary"]
    _SUMMARY["instance"] = _INSTANCE
    _SUMMARY["port"] = _PORT
    _SUMMARY["app_key"] = _ARGS["app_key"]

    # 落盘一份数据快照（清空重建，与 mock_ldap_server 同一套路）
    if _DATA_ROOT.exists():
        shutil.rmtree(_DATA_ROOT)
    _DATA_ROOT.mkdir(parents=True, exist_ok=True)
    (_DATA_ROOT / "dingtalk.json").write_text(
        json.dumps(_SUMMARY, ensure_ascii=False, indent=2), encoding="utf-8")

    server = ThreadingHTTPServer((args.host, args.port), DingtalkHandler)
    server.daemon_threads = True

    counts = _SUMMARY["counts"]
    print(f"{_SERVICE} v{_VERSION} 实例 {_INSTANCE!r} 监听 http://{args.host}:{args.port} "
          f"(用户 {counts['users']} / 部门 {counts['departments']} / 深度 {counts['department_depth_max']}, "
          f"seed={args.seed}, edge_cases={'off' if args.no_edge_cases else 'on'})", flush=True)
    print(f"控制面: http://{args.host}:{args.port}/health "
          f"（另有 /config /data /log /users）", flush=True)
    print(f"数据快照: {_DATA_ROOT / 'dingtalk.json'}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
