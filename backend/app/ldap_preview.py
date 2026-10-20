#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""按 FastGPT sso-service 的映射规则，推算「这台 Mock LDAP 会被导入成什么」。

为什么要在平台侧复刻这套规则
  「随机生成一批用户和部门」本身不难，难的是**说清这批数据到了 FastGPT 里会变成什么**。
  同一个目录，换一种成员关系模式（LDAP_MEMBERSHIP_MODE），导入后的部门树和成员归属就
  不一样：user_attribute 看的是用户自己的 ou，group_member_dn 看的是组的 member，
  posix_member_uid 看的是组的 memberUid。若平台只把「我生成了 7 个部门、29 个用户」摆出来，
  使用者无法判断该期待什么，导入结果一有出入就会先怀疑数据生成器。
  所以这里把 sso-service 的映射逻辑原样搬过来，在**连目标环境之前**就给出
  「预计导入 N 个部门 / M 个用户 / 每人挂在哪几个部门」，并把它与实际导入结果对照。

复刻来源与口径
  sso-service v1.0.0 dist/index.cjs 中的：
    normalizeDn / normalizeIdentifier / getParentDn / getRdnValue /
    getLdapAttributeValues / getFirstAttributeValue / getOrgName /
    mapLdapOrganizations / getOrgIdsForValue / getUserRecord / mergeUserRecord /
    appendUserOrgs / mapLdapUsers / mapLdapUsersFromGroups
  逐条对齐，**包括下面这几个 quirk**。这里刻意不复刻成"我认为应该的样子"：
  预测结果要和线上一致才有用，与线上不一致的"更正确"反而是噪音。
    · normalizeDn 用裸逗号切分（`,\\s*`），不做 RFC 4514 转义感知：含转义逗号的 DN 会被
      在转义处切开、其后空格被吃掉。所幸父子两侧用的是同一套归一化，所以层级仍自洽。
    · getRdnValue 是转义感知的，但**不反转义**：走 RDN 回退拿到的名字会带反斜杠。
    · 同名部门会全部命中：一个用户的 ou 值会把他挂进所有同名部门。
    · 部门按 DN 段数升序返回（保证父先于子）；顶级多于一个时插入虚拟 ROOT 并把所有顶级
      挂到它下面。
    · 反向模式（group_member_dn / posix_member_uid）下，不进任何组的用户**仍会被导入**，
      只是不挂任何部门。

输入是什么
  不是拼装出来的摘要，而是**按该模式的过滤器真查一遍 LDAP 拿到的条目**
  （见 backend/tools/ldap_client.py 的 mode_overview / search）。
  换句话说：过滤这一步交给真实的 LDAP 检索，这里只做「拿到条目之后怎么映射」。
  这样既不需要在平台侧再写一个过滤器引擎，也避免了"用生成器的规则去验证生成器"。
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

_BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(_BACKEND_DIR) not in sys.path:      # 允许脚本方式直接运行（冒烟脚本会这么用）
    sys.path.insert(0, str(_BACKEND_DIR))

from tools.ldap_client import MEMBERSHIP_MODES  # noqa: E402

VIRTUAL_ROOT_ID = "ldap-virtual-root"
VIRTUAL_ROOT_NAME = "ROOT"

# 用户侧默认取值（与 SSO 的 getLdapConfig 出厂值逐字一致）
DEFAULT_USER_OPTIONS = {
    "username_attribute": "uid",
    "member_name_attribute": "displayName",
    "contact_attribute": "mail",
    "avatar_attribute": "",
    "username_prefix": "ldap-",
}


# ══════════════════════════════════════════════════════════════════════
# 与 SSO 对齐的基础函数
# ══════════════════════════════════════════════════════════════════════


def normalize_dn(dn: str) -> str:
    """SSO 的 normalizeDn：逗号后空格归一 + 整体小写（**不感知 RFC 4514 转义**，见模块注释）。"""
    return ",".join(part.strip() for part in re.split(r",\s*", dn.strip())).lower()


def normalize_identifier(value: str) -> str:
    return value.strip().lower()


def _first_unescaped_comma(dn: str) -> int:
    escaped = False
    for index, ch in enumerate(dn):
        if ch == "\\" and not escaped:
            escaped = True
            continue
        if ch == "," and not escaped:
            return index
        escaped = False
    return -1


def get_parent_dn(dn: str) -> str:
    """SSO 的 getParentDn：去掉第一段 RDN 后的父 DN（归一化）；无父级返回空串。

    这里**是**转义感知的（与 normalizeDn 不一致，这正是线上行为）。
    """
    index = _first_unescaped_comma(dn)
    return normalize_dn(dn[index + 1:]) if index >= 0 else ""


def get_rdn_value(dn: str) -> str:
    """SSO 的 getRdnValue：取第一段 RDN 中 '=' 之后的值。

    转义感知（不会在 `\\,` 处截断），但**不做反转义**——回退到 RDN 时名字里会留反斜杠。
    """
    index = _first_unescaped_comma(dn)
    head = dn[:index] if index >= 0 else dn
    eq = head.find("=")
    return head[eq + 1:].strip() if eq >= 0 else head


def get_attr_values(entry: dict, attribute: str) -> list:
    """SSO 的 getLdapAttributeValues：属性名大小写不敏感，丢弃空值。"""
    if not attribute:
        return []
    attrs = entry.get("attrs") or {}
    key = next((k for k in attrs if k.lower() == attribute.lower()), None)
    if key is None:
        return []
    values = attrs[key]
    values = values if isinstance(values, list) else [values]
    return [str(v) for v in values if v not in ("", None)]


def get_first_attr_value(entry: dict, attribute: str) -> str:
    values = get_attr_values(entry, attribute)
    return values[0] if values else ""


def get_org_name(entry: dict, name_attribute: str) -> str:
    return get_first_attr_value(entry, name_attribute) or get_rdn_value(entry["dn"])


# ══════════════════════════════════════════════════════════════════════
# 组织映射
# ══════════════════════════════════════════════════════════════════════


def map_organizations(org_entries: list, name_attribute: str = "ou") -> dict:
    """SSO 的 mapLdapOrganizations。返回 {orgs, virtual_root, rdn_fallback[]}。"""
    orgs = []
    rdn_fallback = []
    for entry in org_entries:
        name = get_org_name(entry, name_attribute)
        if not name:
            continue
        if not get_first_attr_value(entry, name_attribute):
            rdn_fallback.append({"dn": entry["dn"], "name": name})
        orgs.append({
            "id": normalize_dn(entry["dn"]),
            "name": name,
            "parent_dn": get_parent_dn(entry["dn"]),
        })

    known_ids = {org["id"] for org in orgs}
    # 同名不同 DN 会得到两个不同 id（id 来自 DN），但在 user_attribute 模式下按名字匹配时
    # 会同时命中——先把重名统计出来，供预览给出解释。
    name_counts: dict = {}
    for org in orgs:
        name_counts[org["name"]] = name_counts.get(org["name"], 0) + 1

    mapped = [{
        "id": org["id"],
        "name": org["name"],
        "parentId": org["parent_dn"] if org["parent_dn"] in known_ids else "",
    } for org in orgs]
    # 按 DN 段数升序：FastGPT 侧要保证父部门先于子部门存在（JS 的 sort 与本处同为稳定排序）
    mapped.sort(key=lambda org: len(org["id"].split(",")))

    roots = [org for org in mapped if not org["parentId"]]
    virtual_root = len(roots) > 1
    if virtual_root:
        mapped = [{"id": VIRTUAL_ROOT_ID, "name": VIRTUAL_ROOT_NAME, "parentId": ""}] + [
            org if org["parentId"] else {**org, "parentId": VIRTUAL_ROOT_ID} for org in mapped
        ]
    duplicate_ids = len(orgs) - len(known_ids)
    return {
        "orgs": mapped,
        "virtual_root": virtual_root,
        "duplicate_ids": duplicate_ids,
        "duplicate_names": sorted([n for n, c in name_counts.items() if c > 1]),
        "rdn_fallback": rdn_fallback,
    }


def get_org_ids_for_value(value: str, orgs: list, value_type: str) -> list:
    """SSO 的 getOrgIdsForValue：先按 DN 直配（dn / name_or_dn），再按名字全匹配。"""
    normalized = normalize_dn(value)
    if value_type in ("dn", "name_or_dn"):
        for org in orgs:
            if org["id"] == normalized:
                return [org["id"]]
    lowered = value.lower()
    return [org["id"] for org in orgs if org["name"].lower() == lowered]


# ══════════════════════════════════════════════════════════════════════
# 用户映射
# ══════════════════════════════════════════════════════════════════════


def get_user_record(entry: dict, options: dict):
    """SSO 的 getUserRecord：无用户名属性 → 跳过该条目（返回 None）。"""
    raw_username = get_first_attr_value(entry, options["username_attribute"])
    if not raw_username:
        return None
    username = f"{options['username_prefix']}{raw_username}"
    member_name = (get_first_attr_value(entry, options["member_name_attribute"])
                   or get_first_attr_value(entry, "cn") or raw_username)
    record = {"username": username, "memberName": member_name}
    avatar = get_first_attr_value(entry, options.get("avatar_attribute", ""))
    if avatar:
        record["avatar"] = avatar
    contact = get_first_attr_value(entry, options.get("contact_attribute", ""))
    if contact:
        record["contact"] = contact
    return {"username": username, "rawUsername": raw_username,
            "dn": normalize_dn(entry["dn"]), "record": record}


def _merge_user_record(user_map: dict, record: dict, org_ids: list) -> None:
    """SSO 的 mergeUserRecord：同名用户合并，先到者优先，组织 id 取并集。"""
    current = user_map.get(record["username"])
    merged = list(dict.fromkeys([*(current or {}).get("orgs", []),
                                 *record.get("orgs", []), *org_ids]))
    merged_record = {
        "username": (current or {}).get("username") or record["username"],
        "memberName": (current or {}).get("memberName") or record["memberName"],
    }
    avatar = (current or {}).get("avatar") or record.get("avatar")
    if avatar:
        merged_record["avatar"] = avatar
    contact = (current or {}).get("contact") or record.get("contact")
    if contact:
        merged_record["contact"] = contact
    if merged:
        merged_record["orgs"] = merged
    user_map[record["username"]] = merged_record


def _append_user_orgs(user_map: dict, username: str, org_id: str) -> None:
    """SSO 的 appendUserOrgs：目标用户不存在时显式跳过（防御）；组织去重。"""
    current = user_map.get(username)
    if not current:
        return
    orgs = list(dict.fromkeys([*(current.get("orgs") or []), org_id]))
    user_map[username] = {**current, "orgs": orgs}


def map_users(user_entries: list, orgs: list, options: dict,
              mode_cfg: dict) -> dict:
    """SSO 的 mapLdapUsers（正向）：从用户条目自身属性（ou / memberOf）解析所属部门。"""
    user_map: dict = {}
    skipped = []
    unresolved = []
    for entry in user_entries:
        user = get_user_record(entry, options)
        if user is None:
            skipped.append(entry["dn"])
            continue
        org_ids = []
        for value in get_attr_values(entry, mode_cfg["membership_attr"]):
            found = get_org_ids_for_value(value, orgs, mode_cfg["value_type"])
            if not found:
                unresolved.append({"dn": entry["dn"], "value": value})
            org_ids.extend(found)
        org_ids = list(dict.fromkeys(org_ids))
        _merge_user_record(user_map, user["record"], org_ids)
    return {"users": list(user_map.values()), "skipped": skipped, "unresolved": unresolved}


def map_users_from_groups(user_entries: list, group_entries: list, orgs: list,
                          user_options: dict, mode_cfg: dict) -> dict:
    """SSO 的 mapLdapUsersFromGroups（反向）：遍历组的成员反查用户；嵌套组有意不展开。

    注意：所有带用户名属性的用户都会先被放进结果（orgs 为空），所以**不进任何组的用户
    照样会被导入**，只是没有部门。
    """
    user_map: dict = {}
    users_by_dn: dict = {}
    users_by_id: dict = {}
    skipped = []
    for entry in user_entries:
        user = get_user_record(entry, user_options)
        if user is None:
            skipped.append(entry["dn"])
            continue
        _merge_user_record(user_map, user["record"], [])
        users_by_dn[user["dn"]] = user["username"]
        # posix 模式的 memberUid 是用「用户名属性」的值去反查用户的
        user_id = get_first_attr_value(entry, mode_cfg.get("user_id_attribute")
                                       or user_options["username_attribute"])
        if user_id:
            users_by_id[normalize_identifier(user_id)] = user["username"]

    org_ids = {org["id"] for org in orgs}
    unresolved = []
    for group in group_entries:
        group_id = normalize_dn(group["dn"])
        if group_id not in org_ids:
            continue
        for member_value in get_attr_values(group, mode_cfg["membership_attr"]):
            if mode_cfg["value_type"] == "dn":
                username = users_by_dn.get(normalize_dn(member_value))
            else:
                username = users_by_id.get(normalize_identifier(member_value))
            if username:
                _append_user_orgs(user_map, username, group_id)
            else:
                unresolved.append({"group": group["dn"], "value": member_value})
    return {"users": list(user_map.values()), "skipped": skipped, "unresolved": unresolved}


# ══════════════════════════════════════════════════════════════════════
# 对外：一次预览
# ══════════════════════════════════════════════════════════════════════


def preview_from_entries(mode: str, org_entries: list, user_entries: list,
                         user_options: dict | None = None,
                         org_filters: dict | None = None) -> dict:
    """把「按某模式真查到的 LDAP 条目」推成 FastGPT 侧的导入结果。

    org_filters 只用于回显（说明这次的部门/用户是按什么过滤器取的），不参与映射。
    """
    if mode not in MEMBERSHIP_MODES:
        raise ValueError(f"未知成员关系模式：{mode}（可选 {', '.join(MEMBERSHIP_MODES)}）")
    mode_cfg = MEMBERSHIP_MODES[mode]
    options = {**DEFAULT_USER_OPTIONS, **(user_options or {})}
    if mode == "posix_member_uid":
        mode_cfg = {**mode_cfg,
                    "user_id_attribute": options["username_attribute"]}

    org_mapping = map_organizations(org_entries, mode_cfg["org_name_attr"])
    orgs = org_mapping["orgs"]

    if mode in ("group_member_dn", "posix_member_uid"):
        user_mapping = map_users_from_groups(user_entries, org_entries, orgs,
                                            options, mode_cfg)
    else:
        user_mapping = map_users(user_entries, orgs, options, mode_cfg)

    users = user_mapping["users"]
    memberships = sum(len(u.get("orgs") or []) for u in users)
    without_org = [u["username"] for u in users if not u.get("orgs")]
    # 真实层级：在**已导入的部门集合内**往上数祖先，而不是数 DN 段数。
    # 组模式的组 DN 都是 cn=x,ou=groups,dc=…（5 段），但它们彼此平级、父节点不在结果里，
    # 数段数会得出"5 层"这种看着吓人、实际毫无意义的数字。
    by_id = {org["id"]: org for org in orgs if org["id"] != VIRTUAL_ROOT_ID}
    depth = 0
    for org_id in by_id:
        hops, cur = 0, by_id[org_id]["parentId"]
        while cur in by_id and hops <= len(by_id):
            hops += 1
            cur = by_id[cur]["parentId"]
        depth = max(depth, hops + 1)
    fastgpt_depth = depth + (1 if org_mapping["virtual_root"] else 0)

    warnings = []
    if org_mapping["virtual_root"]:
        warnings.append(
            "部门有多个顶级节点，FastGPT 侧会额外插入一个虚拟部门 ROOT"
            f"（id={VIRTUAL_ROOT_ID}）并把这些顶级挂在它下面——所以导入后的部门数会比 LDAP 里多 1。"
        )
    if org_mapping["duplicate_names"]:
        names = "、".join(org_mapping["duplicate_names"])
        warnings.append(
            f"存在同名部门（{names}）：user_attribute 模式按名字匹配，"
            "成员的 ou 写出这个名字时会同时落进这几个同名部门（别当成重复导入的 bug）。"
        )
    if org_mapping["duplicate_ids"]:
        warnings.append(
            f"有 {org_mapping['duplicate_ids']} 个组织的 DN 归一化后完全相同："
            "SSO 会视为同一个部门，其中一个会被覆盖——请检查是否有同名同父的部门。"
        )
    if org_mapping["rdn_fallback"]:
        samples = "、".join(f"{r['name']}（{r['dn']}）" for r in org_mapping["rdn_fallback"][:3])
        warnings.append(
            f"有 {len(org_mapping['rdn_fallback'])} 个组织取不到名称属性，走了 DN 回退：{samples}。"
            "SSO 的 RDN 取值不做反转义，名字里可能带反斜杠（这是它的实现如此，不是数据坏了）。"
        )
    if user_mapping["skipped"]:
        warnings.append(
            f"有 {len(user_mapping['skipped'])} 个用户条目缺用户名属性"
            f"（{options['username_attribute']}）被跳过，不会出现在 FastGPT 里。"
        )
    if user_mapping["unresolved"]:
        samples = user_mapping["unresolved"][:3]
        detail = "；".join(
            f"{s.get('dn') or s.get('group')} → {s['value']!r}" for s in samples)
        warnings.append(
            f"有 {len(user_mapping['unresolved'])} 处成员关系没匹配上任何部门"
            f"（{detail}），这些归属会被丢弃（用户仍会导入）。"
        )
    if without_org:
        warnings.append(
            f"有 {len(without_org)} 个用户不属任何部门"
            f"（{'、'.join(without_org[:5])}{' 等' if len(without_org) > 5 else ''}）："
            "他们仍然会被导入，只是部门为空。"
        )

    return {
        "mode": mode,
        "mode_label": mode_cfg["label"],
        "org_filters": org_filters or {},
        "counts": {
            "ldap_org_entries": len(org_entries),
            "orgs": len(orgs),
            "orgs_real": len([o for o in orgs if o["id"] != VIRTUAL_ROOT_ID]),
            "virtual_root": org_mapping["virtual_root"],
            "org_depth": depth,
            "fastgpt_depth": fastgpt_depth,
            "ldap_user_entries": len(user_entries),
            "users": len(users),
            "users_without_org": len(without_org),
            "memberships": memberships,
            "entries_skipped": len(user_mapping["skipped"]),
            "membership_unresolved": len(user_mapping["unresolved"]),
        },
        "orgs": orgs,
        "users": users,
        "warnings": warnings,
    }
