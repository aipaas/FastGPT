"""授权平台客户端：SF-FastGPT 产品授权的「生成 → 激活 → 下载」。

两种认证（HMAC 身份到位前先用会话 Cookie 临时走通）：
- HMAC（目标态，tlx 同款）：query 带 platform_type / sign=hmac_sha256(key, time) / time，
  激活/下载额外带 x-sign / x-platform-type / x-time 头；走开放接口 /lic/v1/api/licensesys/*。
- 会话 Cookie（临时）：cookie lic_sid + header License-CSRFToken（GET /lic/v2/auth/context
  自动取）；走 Web 接口 /lic/v1/licensesys/config*。

两套接口路径集中在下方常量；apply_down_lic 组合流程与 wait_until 重试两种模式共用。
"""

from __future__ import annotations

import email.utils
import hashlib
import hmac
import os
import time
from typing import Callable, Optional

import requests

# ---- HMAC 开放接口（tlx 同款；对拍有差异时只改这里）----
HMAC_APPLY_PATH = "/lic/v1/api/licensesys/test/trial"                # 生成授权 → {licno, token}
HMAC_ACTIVATE_PATH = "/lic/v1/api/licensesys/rpc/config/activate"    # 设备信息激活 → {token}
HMAC_FILE_PATH = "/lic/v1/api/licensesys/rpc/config/file"            # 下载 .lic → data.file

# ---- 会话 Cookie 的 Web 接口（浏览器页面同款）----
SESSION_APPLY_PATH = "/lic/v1/licensesys/config"                     # 生成授权 → {licno}
SESSION_ACTIVATE_PATH = "/lic/v1/licensesys/config/activate"         # 激活 {licno,devinfo_list,certain} → {token}
SESSION_FILE_PATH = "/lic/v1/licensesys/config/download"             # 下载 .lic（原始文件流）
SESSION_CONTEXT_PATH = "/lic/v2/auth/context"                        # 会话校验 + csrf_token

# 兼容旧引用
APPLY_PATH = HMAC_APPLY_PATH
ACTIVATE_PATH = HMAC_ACTIVATE_PATH
FILE_PATH = HMAC_FILE_PATH

_NEED_CONFIRM_CODE = 412006          # 激活需要确认（覆盖已绑定设备）→ certain:true 重试
_CSRF_INVALID_CODE = 1005            # CSRF 失效 → 刷新 token 重试一次

EVENT_CB = Optional[Callable[[str, str], None]]


class LicenseError(RuntimeError):
    """授权平台返回异常或响应不符合契约；message 带平台原文便于定位。"""


def wait_until(fn, *, timeout: float = 60, interval: float = 10, message: str = ""):
    """轮询重试直到成功或超时（tlx wait_until 语义：异常都重试，超时抛 TimeoutError）。"""
    deadline = time.time() + timeout
    last_err: Exception | None = None
    while True:
        try:
            return fn()
        except Exception as exc:  # noqa: BLE001 - 重试策略有意吞掉类型
            last_err = exc
            if time.time() + interval >= deadline:
                raise TimeoutError(message or f"{int(timeout)}s 内重试仍失败：{last_err}") from last_err
            time.sleep(interval)


class LicensePlatform(requests.Session):
    """授权平台会话客户端（tlx LicensePlatform 的 SF-FastGPT 版）。

    platform_type/platform_key 齐全走 HMAC；否则 session_cookie 走会话（临时）。
    """

    def __init__(self, base_url: str, platform_type: str = "", platform_key: str = "",
                 *, session_cookie: str = "", verify: bool = False, timeout: int = 15):
        super().__init__()
        self.base_url = (base_url or "").rstrip("/")
        self.platform_type = platform_type or ""
        self.platform_key = platform_key or ""
        self.session_cookie = (session_cookie or "").strip()
        self.mode = "hmac" if (self.platform_type and self.platform_key) else "session"
        self.verify = verify
        self.timeout = timeout
        self._csrf = ""
        self._time_offset = 0        # 时钟偏移补偿（秒）：授权平台 1004 时自愈，tlx 同款
        if self.mode == "session" and self.session_cookie:
            # 会话 Cookie 可能整个 "lic_sid=xxx" 也可能只有值
            value = self.session_cookie.split("=", 1)[1] if "=" in self.session_cookie else self.session_cookie
            self.cookies.set("lic_sid", value)

    # ---- 请求拼接（tlx 同款：base_url + 相对路径）----
    def request(self, method, url, **kwargs):
        if url.startswith("/"):
            full_url = self.base_url + url
        else:
            full_url = self.base_url + "/" + url
        kwargs.setdefault("timeout", self.timeout)
        kwargs.setdefault("verify", self.verify)
        return super().request(method, full_url, **kwargs)

    # ---- HMAC 签名（tlx 同款）----
    def _sign(self) -> tuple[str, str]:
        time_str = str(int(time.time()) + self._time_offset)
        sign = hmac.new(
            self.platform_key.encode("utf-8"),
            msg=time_str.encode("utf-8"),
            digestmod=hashlib.sha256,
        ).hexdigest()
        return time_str, sign

    def _fetch_server_time_offset(self) -> int:
        """时钟偏移补偿（tlx 同款）：授权平台 1004 多半是本机时钟漂移，取平台 Date 头校正。"""
        try:
            resp = requests.head(self.base_url, verify=self.verify, timeout=10)
            date_hdr = resp.headers.get("Date", "")
            if date_hdr:
                server_ts = int(email.utils.mktime_tz(email.utils.parsedate_tz(date_hdr)))
                return server_ts - int(time.time())
        except Exception:  # noqa: BLE001 - 取不到就不补偿
            pass
        return 0

    def _auth_query(self) -> dict:
        time_str, sign = self._sign()
        return {"platform_type": self.platform_type, "sign": sign, "time": time_str}

    def _auth_headers(self) -> dict:
        time_str, sign = self._sign()
        return {"x-sign": sign, "x-platform-type": self.platform_type, "x-time": time_str}

    # ---- 会话认证（临时）：csrf 自动获取/失效重取 ----
    def _ensure_csrf(self, force: bool = False) -> str:
        if self._csrf and not force:
            return self._csrf
        resp = self.get(SESSION_CONTEXT_PATH)
        data = self._unwrap(resp, "校验授权平台会话")
        csrf = str(data.get("csrf_token") or "")
        if not csrf:
            raise LicenseError(f"授权平台会话返回缺少 csrf_token（lic_sid 可能已过期）：{data}")
        self._csrf = csrf
        return csrf

    def _session_headers(self) -> dict:
        return {
            "License-CSRFToken": self._ensure_csrf(),
            "Content-Type": "application/json;charset=UTF-8",
            "Origin": self.base_url,
            "Referer": self.base_url + "/",
        }

    @staticmethod
    def _unwrap(resp: requests.Response, action: str) -> dict:
        try:
            body = resp.json()
        except Exception as exc:  # noqa: BLE001
            raise LicenseError(f"{action}失败：HTTP {resp.status_code} 非 JSON 响应：{resp.text[:200]}") from exc
        return LicensePlatform._check(body, action)

    @staticmethod
    def _check(body, action: str) -> dict:
        if not isinstance(body, dict) or int(body.get("code", -1)) != 0:
            raise LicenseError(f"{action}失败，授权平台返回：{body}")
        return body.get("data") or {}

    def _session_payload(self, method: str, path: str, action: str, **kwargs) -> dict:
        """会话模式请求返回完整信封；CSRF 失效自动刷新重试一次。code!=0 由调用方判读。"""

        def _once():
            resp = self.request(method, path, headers=self._session_headers(), **kwargs)
            try:
                return resp.json()
            except Exception as exc:  # noqa: BLE001
                raise LicenseError(f"{action}失败：HTTP {resp.status_code} 非 JSON 响应：{resp.text[:200]}") from exc

        body = _once()
        if isinstance(body, dict) and body.get("code") == _CSRF_INVALID_CODE:
            self._ensure_csrf(force=True)
            body = _once()
        return body if isinstance(body, dict) else {}

    # ---- 三步接口（按 mode 分流）----
    def generate(self, *, gateway_id: str, product: str, version: str, customer: str,
                 module: dict, remark: str = "") -> dict:
        """生成授权：返回 {licno, token}（会话模式生成时无 token，激活时才有）。"""
        if self.mode == "session":
            apply_data = {
                "id": gateway_id, "customer": customer, "lictype": "test",
                "remark": remark or "", "true_date": True, "module": module,
                "product": product, "version": version, "language": "",
            }
            data = self._check(
                self._session_payload("POST", SESSION_APPLY_PATH, "申请授权", json=apply_data),
                "申请授权")
        else:
            apply_data = {
                "id": gateway_id, "version": version, "product": product,
                "customer": customer, "module": module,
            }
            if remark:
                apply_data["remark"] = remark
            resp = self.post(HMAC_APPLY_PATH, params=self._auth_query(), json=apply_data)
            data = self._unwrap(resp, "申请授权")
        licno = str(data.get("licno") or "")
        if not licno:
            raise LicenseError(f"申请授权返回缺少 licno：{data}")
        return {"licno": licno, "token": str(data.get("token") or "")}

    def activate(self, licno: str, devinfo_list: list[str]) -> dict:
        """用设备信息激活：返回 {token}（下载凭据）。412006 时 certain:true 重试。"""
        if self.mode == "session":
            data = self._session_activate(licno, devinfo_list, certain=False)
        else:
            resp = self.post(
                HMAC_ACTIVATE_PATH,
                json={"licno": licno, "devinfo_list": devinfo_list},
                headers={**self._auth_headers(), "Content-Type": "application/json;charset=UTF-8"},
            )
            data = self._unwrap(resp, "激活授权")
        return {"token": str(data.get("token") or ""), "data": data}

    def _session_activate(self, licno: str, devinfo_list: list[str], *, certain: bool) -> dict:
        body = self._session_payload(
            "POST", SESSION_ACTIVATE_PATH, "激活授权",
            json={"licno": licno, "devinfo_list": devinfo_list, "certain": certain})
        code = int(body.get("code", -1))
        if code == _NEED_CONFIRM_CODE and not certain:
            # 设备已绑定过，确认覆盖后再激活
            return self._session_activate(licno, devinfo_list, certain=True)
        return self._check(body, "激活授权")

    def download(self, licno: str, token: str) -> tuple[str, str]:
        """下载 .lic 全文：返回 (文件名, 文本)。"""
        if self.mode == "session":
            resp = self.request(
                "GET", SESSION_FILE_PATH,
                params={"licno": licno, "token": token},
                headers={"License-CSRFToken": self._ensure_csrf(),
                         "Referer": self.base_url + "/"},
            )
            disposition = resp.headers.get("content-disposition") or ""
            if "filename=" not in disposition:
                # 出错时平台回 JSON 信封，尽量把原因带出来
                try:
                    body = resp.json()
                except Exception:  # noqa: BLE001
                    raise LicenseError(
                        f"下载授权文件失败：HTTP {resp.status_code}：{resp.text[:200]}")
                raise LicenseError(f"下载授权文件失败，授权平台返回：{body}")
            filename = disposition.split("filename=")[-1].strip().strip('"')
            text = resp.text
            if not text.strip():
                raise LicenseError("下载授权文件为空")
            return (filename or f"{licno}.lic", text)
        resp = self.get(
            HMAC_FILE_PATH,
            params={"licno": licno, "token": token, **self._auth_query()},
            headers=self._auth_headers(),
        )
        data = self._unwrap(resp, "下载授权文件")
        text = data.get("file")
        if not isinstance(text, str) or not text.strip():
            raise LicenseError(f"下载授权文件返回缺少 file 字段：{str(data)[:200]}")
        return (f"{licno}.lic", text)

    # ---- 组合流程（tlx apply_down_lic 同款重试语义）----
    def apply_down_lic(self, *, gateway_id: str, device_info: str, module: dict,
                       product: str, version: str, customer: str, file_path: str,
                       remark: str = "", on_event: EVENT_CB = None) -> dict:
        """生成 → 激活（带设备信息）→ 下载 → 落盘；整体失败按 60s/10s 重试。"""

        def _log(level: str, message: str):
            if on_event:
                on_event(level, message)

        def _apply() -> dict:
            _log("INFO", f"申请授权：网关序号={gateway_id} 产品={product} {version}（{self.mode} 认证）")
            gen = self.generate(gateway_id=gateway_id, product=product, version=version,
                                customer=customer, module=module, remark=remark)
            _log("INFO", f"已生成授权 licno={gen['licno']}，用设备信息激活")
            act = self.activate(gen["licno"], [device_info])
            token = act["token"] or gen["token"]
            if not token:
                raise LicenseError("激活返回缺少 token，无法下载授权文件")
            _log("INFO", f"激活成功，下载授权文件 licno={gen['licno']}")
            filename, text = self.download(gen["licno"], token)
            os.makedirs(os.path.dirname(os.path.abspath(file_path)), exist_ok=True)
            with open(file_path, "w", encoding="utf-8", newline="\n") as f:
                f.write(text)
            _log("INFO", f"授权文件已保存：{file_path}（{filename}）")
            return {"licno": gen["licno"], "token": token, "file_path": file_path,
                    "file_text": text, "file_name": filename}

        def _apply_with_clock_fix() -> dict:
            try:
                return _apply()
            except LicenseError as exc:
                # 1004 = 时钟偏移（tlx 同款自愈）：取平台时间补偿后重试，其他错误交给 wait_until
                if self.mode == "hmac" and "1004" in str(exc) and not self._time_offset:
                    self._time_offset = self._fetch_server_time_offset()
                    if self._time_offset:
                        _log("INFO", f"检测到授权平台时钟偏移 {self._time_offset}s，已补偿重试")
                        return _apply()
                raise

        return wait_until(_apply_with_clock_fix, timeout=60, interval=10,
                          message="60s 内申请授权文件失败")

    @staticmethod
    def get_save_path(customer: str, gateway_id: str, save_dir: str) -> str:
        """tlx 同款命名：{customer}_{gatewayId}_{YYYYmmdd_HHMMSS}.lic。"""
        name = "%s_%s_%s.lic" % (
            customer or "unknown",
            gateway_id or "unknown",
            time.strftime("%Y%m%d_%H%M%S", time.localtime()),
        )
        return os.path.join(save_dir, name)


def build_platform(settings: dict) -> LicensePlatform:
    """从全局配置构建客户端：HMAC 身份齐全优先，否则用会话 Cookie（临时）。"""
    platform_type = str(settings.get("platform_type") or "")
    platform_key = str(settings.get("platform_key") or "")
    session_cookie = str(settings.get("session_cookie") or "")
    if (platform_type and platform_key) or session_cookie:
        return LicensePlatform(
            base_url=str(settings.get("base_url") or ""),
            platform_type=platform_type,
            platform_key=platform_key,
            session_cookie=session_cookie,
        )
    raise LicenseError("授权平台认证未配置：请填 HMAC 身份（platform_type/key）或临时会话 Cookie（lic_sid）")
