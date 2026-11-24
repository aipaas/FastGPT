from __future__ import annotations

"""FastGPT HTTP 探测：登录 / listV2 知识库清单 / 模型清单。

登录四步与 CSRF 头沿用平台既有实现（backend/app/routers/model_config.py
的 _get_fastgpt_token、backend/app/probe_service.py 的 _fg_login）：
  GET  /api/support/user/account/preLogin?username=root  → 一次性 code
  POST /api/support/user/account/loginByPassword（password 取 sha256）→ token
  之后每个请求带 Cookie: fastgpt_token=<token> 与 fastgpt-web-request: 1
（checkCsrf 只放行带 fastgpt-web-request/rootkey/Authorization 的非 GET）

探测判定 = SSH 可达 + 登录成功 + listV2 成功，三关都过才算 FastGPT 环境。
"""

import hashlib

import requests
import urllib3

urllib3.disable_warnings()  # 环境证书是自签的（https://ip:19443），探测场景可接受

_TIMEOUT = 15


class EnvApiError(RuntimeError):
    pass


# 默认登录口令兼容链（2026-11-02 决议）：默认先 Admin@123，不通再试 123456。
# 只在"登录被拒（未回 token）"时换下一个候选；网络/协议类异常直接抛，
# 不用换口令掩盖真实故障。
DEFAULT_LOGIN_PASSWORDS = ("Admin@123", "123456")


class EnvApi:
    def __init__(self, ip: str, login_user: str, login_password: str, base: str | None = None):
        # base 可覆盖：部署后授权走 fastgpt-pro 的 :3006（license 路由所在服务），默认仍指主 API。
        self.base = (base or f"https://{ip}:19443").rstrip("/")
        self.user = login_user
        self.password = login_password
        self.token = ""
        self.session = requests.Session()
        self.session.verify = False

    def login(self) -> None:
        """按候选口令链登录：主口令（fastgpt_envs 登记值或默认）优先，被拒则依次试兼容链。

        环境的 web 口令可能非默认（如 125），只试一个默认口令必然 account_error；
        逐个候选试到拿到 token 为止，失败时把试过的口令写进报错方便定位。
        """
        candidates = [self.password] + [p for p in DEFAULT_LOGIN_PASSWORDS if p != self.password]
        last_msg = "未返回 token"
        for pwd in candidates:
            try:
                pre = self.session.get(
                    f"{self.base}/api/support/user/account/preLogin",
                    params={"username": self.user},
                    timeout=_TIMEOUT,
                ).json()
                code = (pre.get("data") or {}).get("code", "")
                pwd_hash = hashlib.sha256(pwd.encode()).hexdigest()
                resp = self.session.post(
                    f"{self.base}/api/support/user/account/loginByPassword",
                    json={"username": self.user, "password": pwd_hash, "code": code},
                    headers={"fastgpt-web-request": "1"},
                    timeout=_TIMEOUT,
                ).json()
                token = (resp.get("data") or {}).get("token", "")
                if token:
                    self.token = token
                    self.password = pwd
                    return
                last_msg = resp.get("message") or last_msg
            except Exception as exc:
                raise EnvApiError(f"FastGPT 登录请求失败（{self.base}）：{exc}") from exc
        tried = "、".join(candidates)
        raise EnvApiError(f"登录失败：{last_msg}（已试口令: {tried}）")

    def _headers(self) -> dict:
        return {
            "Cookie": f"fastgpt_token={self.token}",
            "fastgpt-web-request": "1",
            "Content-Type": "application/json",
        }

    def list_datasets(self) -> list[dict]:
        """全量知识库（分页拉完）：{id, name, type}。"""
        items: list[dict] = []
        page = 1
        while True:
            resp = self.session.post(
                f"{self.base}/api/core/dataset/listV2",
                json={"pageNum": page, "pageSize": 100, "parentId": None, "searchKey": ""},
                headers=self._headers(),
                timeout=_TIMEOUT,
            ).json()
            data = resp.get("data") or {}
            batch = data.get("list") or data.get("data") or []
            for it in batch:
                items.append({"id": str(it.get("id") or it.get("_id")), "name": it.get("name", ""), "type": it.get("type", "dataset")})
            total = int(data.get("total") or 0)
            if len(items) >= total or not batch:
                return items
            page += 1

    def list_models(self) -> list[dict]:
        """系统模型清单：[{name, type}]——B 探测的 LLM/embedding 非空门槛用它。

        响应形态实测是 {data: {models: [...]}}（与 model_config.py 的
        `(payload or {}).get('models')` 解析一致）；老版本可能直接回列表，
        两种都兼容。
        """
        resp = self.session.get(
            f"{self.base}/api/core/ai/model/config",
            params={"channelType": "system"},
            headers=self._headers(),
            timeout=_TIMEOUT,
        ).json()
        data = resp.get("data") or {}
        models = data.get("models") if isinstance(data, dict) else data
        out: list[dict] = []
        for m in models or []:
            if isinstance(m, dict):
                out.append({"name": m.get("model") or m.get("name", ""), "type": m.get("type", "")})
        return out
