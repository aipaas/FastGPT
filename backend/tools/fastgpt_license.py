"""部署后授权编排器：FastGPT 出网关序号/设备信息 → 授权平台申请/激活/下载 → 导回 FastGPT。

对应的人工流程（本模块自动化）：
  1. 从 FastGPT 获取网关序号（activation-context.gatewayId）
  2. 在授权平台生成授权（HMAC 试用授权口，SF-FastGPT 模板）
  3. 从 FastGPT 获取设备信息（activation-context.deviceInfo）并在平台激活
  4. 下载 .lic 存 data/licenses/
  5. 上传回 FastGPT（/api/admin/license/sangfor/active）授权生效

FastGPT 侧接口挂在 fastgpt-pro（多数环境不直露 :3006，由主 API 网关 :19443 代理
/api/admin/*）；登录走主 API :19443 的密码链（无独立密码登录口，session token 同部署共享）。
"""

from __future__ import annotations

import calendar
from datetime import date, datetime
from pathlib import Path
from typing import Generator, Optional

from tools.kb_migrate.env_api import EnvApi
from tools.license_platform import (
    LicenseError,
    LicensePlatform,
    build_platform,
    wait_until,
)

LICENSE_PRO_PORT = 3006                      # fastgpt-pro（license 路由所在服务）
LICENSE_STATE_PATH = "/api/admin/license/auth"
ACTIVATION_CONTEXT_PATH = "/api/admin/license/sangfor/activation-context"
LICENSE_IMPORT_PATH = "/api/admin/license/sangfor/active"

_RETRIABLE = dict(timeout=60, interval=10)   # 设备信息未就绪等场景的重试窗口


class LicenseFlowError(RuntimeError):
    """部署后授权链路失败；message 面向操作者，带足够上下文。"""


def add_months(d: date, months: int) -> date:
    """日历月加法（月末夹取）：2026-11-24 + 3 个月 = 2027-02-24。"""
    total = d.month - 1 + int(months)
    year = d.year + total // 12
    month = total % 12 + 1
    day = min(d.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def build_sf_module(cfg: dict, expired_time: str) -> dict:
    """SF-FastGPT 模块参数（授权平台 module 块）：配额/功能开关取全局默认值。

    平台按模块名收参数（AGENT_BASE 的 module 也是按模块名嵌套的）；
    SF-FastGPT 的模块名是下划线 SF_FASTGPT——实测带连字符会报 402035，平铺报 1001。
    """
    return {
        "SF_FASTGPT": {
            "expiredTime": expired_time,
            "maxUsers": str(cfg.get("max_users") or "unlimited"),
            "maxApps": str(cfg.get("max_apps") or "unlimited"),
            "maxDatasets": str(cfg.get("max_datasets") or "unlimited"),
            "sso": bool(int(cfg.get("feature_sso", 1) or 0)),
            "pay": bool(int(cfg.get("feature_pay", 1) or 0)),
            "customTemplates": bool(int(cfg.get("feature_custom_templates", 1) or 0)),
            "datasetEnhance": bool(int(cfg.get("feature_dataset_enhance", 1) or 0)),
            "batchEval": bool(int(cfg.get("feature_batch_eval", 1) or 0)),
            "HA": bool(int(cfg.get("feature_ha", 1) or 0)),
        }
    }


def compute_expired_time(cfg: dict, override: str = "") -> str:
    """授权有效期：显式覆盖优先，否则申请当天起 duration_months 个月。"""
    override = str(override or "").strip()
    if override:
        try:
            datetime.strptime(override, "%Y-%m-%d")
        except ValueError:
            raise LicenseFlowError(f"授权有效期格式应为 YYYY-MM-DD：{override}")
        return override
    months = int(cfg.get("duration_months") or 3)
    return add_months(date.today(), months).strftime("%Y-%m-%d")


class FastGPTLicenseClient:
    """部署环境的授权接口封装（fastgpt-pro :3006 + 主 API 登录）。"""

    def __init__(self, ip: str, login_password: str, *, pro_port: int = LICENSE_PRO_PORT):
        self.ip = ip
        self.main = EnvApi(ip, "root", login_password)                 # :19443 登录取 token
        self.pro = EnvApi(ip, "root", login_password,
                          base=f"https://{ip}:{pro_port}")            # license 路由会话
        # 实测：多数环境 :3006（fastgpt-pro 直连）不暴露，/api/admin/* 由主 API 网关
        # （:19443）代理；候选顺序 = 主网关优先，pro 直连（https/http）回退。
        self._pro_bases = [f"https://{ip}:19443",
                           f"https://{ip}:{pro_port}", f"http://{ip}:{pro_port}"]

    def login(self) -> None:
        """主 API 密码链登录；token 同部署共享，直接给 license 路由用。"""
        self.main.login()
        self.pro.token = self.main.token
        self.pro.password = self.main.password

    def _pick_pro_base(self) -> str:
        """探测 license 端点在哪个入口有 JSON 应答（404/连不上换下一个候选）。"""
        last_err: Exception | None = None
        for base in self._pro_bases:
            try:
                resp = self.pro.session.get(
                    f"{base}{LICENSE_STATE_PATH}",
                    headers=self.pro._headers(),
                    timeout=10,
                )
                if "json" in (resp.headers.get("content-type") or ""):
                    self.pro.base = base
                    return base
                last_err = RuntimeError(f"{base} 返回非 JSON（HTTP {resp.status_code}）")
            except Exception as exc:  # noqa: BLE001 - 连接类异常换下一个候选
                last_err = exc
        raise LicenseFlowError(f"license 接口在所有入口均不可达：{last_err}")

    @staticmethod
    def _unwrap(body: dict, action: str) -> dict:
        if not isinstance(body, dict):
            raise LicenseFlowError(f"{action}失败：响应不是 JSON 对象：{str(body)[:200]}")
        if body.get("error"):
            raise LicenseFlowError(f"{action}失败:{body.get('error')}")
        code = body.get("code")
        if isinstance(code, int) and code not in (0, 200):
            raise LicenseFlowError(f"{action}失败：{body.get('message') or body}")
        return body.get("data") if isinstance(body.get("data"), dict) else {}

    def license_state(self) -> Optional[dict]:
        """当前授权数据；未激活返回 None。"""
        resp = self.pro.session.get(
            f"{self.pro.base}{LICENSE_STATE_PATH}",
            headers=self.pro._headers(),
            timeout=15,
        ).json()
        data = resp.get("data") if isinstance(resp, dict) else None
        return data if isinstance(data, dict) and data else None

    def activation_context(self) -> dict:
        """{gatewayId, deviceInfo, deviceInfoAvailable}。"""
        resp = self.pro.session.get(
            f"{self.pro.base}{ACTIVATION_CONTEXT_PATH}",
            headers=self.pro._headers(),
            timeout=15,
        ).json()
        data = self._unwrap(resp, "获取网关序号/设备信息")
        return {
            "gateway_id": str(data.get("gatewayId") or ""),
            "device_info": str(data.get("deviceInfo") or ""),
            "device_info_available": bool(data.get("deviceInfoAvailable")),
        }

    def import_license(self, file_name: str, license_text: str) -> dict:
        """把 .lic 传回 FastGPT 激活（≤1MB，文件名须 .lic）。"""
        if not str(file_name).lower().endswith(".lic"):
            raise LicenseFlowError(f"授权文件名须以 .lic 结尾：{file_name}")
        if len(license_text.encode("utf-8")) > 1024 * 1024:
            raise LicenseFlowError("授权文件超过 1MB")
        resp = self.pro.session.post(
            f"{self.pro.base}{LICENSE_IMPORT_PATH}",
            json={"fileName": file_name, "license": license_text},
            headers=self.pro._headers(),
            timeout=30,
        ).json()
        return self._unwrap(resp, "导入授权文件")


# ---------------------------------------------------------------- 编排流程


def _load_settings() -> dict:
    from app.database import SessionLocal
    from app import license_settings

    db = SessionLocal()
    try:
        return license_settings.payload(license_settings.ensure_settings(db))
    finally:
        db.close()


def _save_dir() -> str:
    from app.config import settings as app_settings

    if str(app_settings.license_dir or "").strip():
        return str(app_settings.license_dir)
    return str(Path(app_settings.database_path).resolve().parent / "licenses")


def run_apply_license(
    ip: str,
    login_password: str,
    *,
    overrides: Optional[dict] = None,
    force: bool = False,
    settings: Optional[dict] = None,
    save_dir: Optional[str] = None,
) -> Generator[dict, None, dict]:
    """完整授权链；产出 {level,message} 事件，成功时最后一条为 RESULT（data=结果）。

    失败直接抛异常（调用方决定语义：手动任务=失败；部署后=WARN 不翻结果）。
    """
    overrides = dict(overrides or {})
    cfg = settings if settings is not None else _load_settings()
    result: dict = {"success": False, "skipped": False, "ip": ip}

    def flow() -> Generator[dict, None, None]:
        nonlocal result
        if not int(cfg.get("enabled", 1) or 0):
            yield {"level": "INFO", "message": "部署后授权未启用（平台设置总开关关闭），跳过"}
            result = {**result, "success": True, "skipped": True, "message": "授权功能未启用"}
            yield {"level": "RESULT", "message": "授权功能未启用", "data": result}
            return

        yield {"level": "INFO", "message": f"部署后授权：登录 FastGPT（{ip}）"}
        client = FastGPTLicenseClient(ip, login_password)
        client.login()
        client._pick_pro_base()

        state = client.license_state()
        if state and not force:
            expired = ""
            try:
                expired = str(state.get("SF_FASTGPT", {}).get("expiredTime") or "")
            except Exception:  # noqa: BLE001 - 状态形状未知时不阻塞跳过判断
                pass
            msg = f"环境已授权（到期 {expired or '未知'}），跳过；如需重签请用强制重新授权"
            yield {"level": "INFO", "message": msg}
            result = {**result, "success": True, "skipped": True, "message": msg,
                      "expired_time": expired}
            yield {"level": "RESULT", "message": msg, "data": result}
            return

        def _context() -> dict:
            ctx = client.activation_context()
            if not ctx["gateway_id"] or not ctx["device_info_available"] or not ctx["device_info"]:
                raise LicenseFlowError("设备信息未就绪（activation-context 未返回 gatewayId/deviceInfo）")
            return ctx

        yield {"level": "INFO", "message": "获取网关序号与设备信息（activation-context）"}
        try:
            ctx = wait_until(_context, message="设备信息未就绪", **_RETRIABLE)
        except TimeoutError as exc:
            raise LicenseFlowError(str(exc)) from exc
        gateway_id, device_info = ctx["gateway_id"], ctx["device_info"]
        yield {"level": "INFO", "message": f"网关序号={gateway_id}"}

        expired_time = compute_expired_time(cfg, overrides.get("expired_time"))
        customer = str(overrides.get("customer") or cfg.get("customer") or "hlf").strip() or "hlf"
        module = build_sf_module(cfg, expired_time)
        yield {"level": "INFO",
               "message": f"申请授权：{cfg.get('product')} {cfg.get('version')}，"
                          f"有效期至 {expired_time}，客户信息 {customer}"}

        platform = build_platform(cfg)
        file_path = LicensePlatform.get_save_path(customer, gateway_id, save_dir or _save_dir())

        try:
            lic = platform.apply_down_lic(
                gateway_id=gateway_id,
                device_info=device_info,
                module=module,
                product=str(cfg.get("product") or "SF-FastGPT"),
                version=str(cfg.get("version") or "1.0.3"),
                customer=customer,
                file_path=file_path,
                remark=str(overrides.get("remark") or ""),
            )
        except (LicenseError, TimeoutError) as exc:
            raise LicenseFlowError(f"授权平台申请/下载失败：{exc}") from exc

        yield {"level": "INFO", "message": f"导入授权文件到 FastGPT（{lic['file_name']}）"}
        client.import_license(lic["file_name"], lic["file_text"])

        state_after = client.license_state()
        if not state_after:
            raise LicenseFlowError("授权文件已导入但 FastGPT 仍显示未激活，请检查 aipaas-sn 侧授权状态")

        result = {
            "success": True,
            "skipped": False,
            "ip": ip,
            "gateway_id": gateway_id,
            "licno": lic["licno"],
            "expired_time": expired_time,
            "file_path": lic["file_path"],
            "message": "授权成功",
        }
        yield {"level": "RESULT", "message": "授权成功", "data": result}

    yield from flow()
    return result
