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


class EnvApi:
    def __init__(self, ip: str, login_user: str, login_password: str):
        self.base = f"https://{ip}:19443"
        self.user = login_user
        self.password = login_password
        self.token = ""
        self.session = requests.Session()
        self.session.verify = False

    def login(self) -> None:
        try:
            pre = self.session.get(
                f"{self.base}/api/support/user/account/preLogin",
                params={"username": self.user},
                timeout=_TIMEOUT,
            ).json()
            code = (pre.get("data") or {}).get("code", "")
            pwd_hash = hashlib.sha256(self.password.encode()).hexdigest()
            resp = self.session.post(
                f"{self.base}/api/support/user/account/loginByPassword",
                json={"username": self.user, "password": pwd_hash, "code": code},
                headers={"fastgpt-web-request": "1"},
                timeout=_TIMEOUT,
            ).json()
            token = (resp.get("data") or {}).get("token", "")
            if not token:
                raise EnvApiError(f"登录失败：{resp.get('message', '未返回 token')}")
            self.token = token
        except EnvApiError:
            raise
        except Exception as exc:
            raise EnvApiError(f"FastGPT 登录请求失败（{self.base}）：{exc}") from exc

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
