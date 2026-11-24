"""SF-FastGPT 部署后授权的授权平台配置（单行）。

与 `agent_settings` 同一套口径：配置属于平台而不是某个业务入口——
周期部署后自动授权与环境列表手动「申请授权」共用这里的默认参数，
避免两条链路各自一套值。HMAC 身份（platform_type/key）由授权平台发放。
"""

from __future__ import annotations

from datetime import datetime

from fastapi import HTTPException

from . import models as m

# 允许界面更新的字段（其余如 id/updated_at/updater 由后端维护）
_TEXT_FIELDS = (
    "base_url", "platform_type", "platform_key", "session_cookie",
    "product", "version", "customer",
    "max_users", "max_apps", "max_datasets",
)
_INT_FIELDS = (
    "enabled", "duration_months",
    "feature_sso", "feature_pay", "feature_custom_templates",
    "feature_dataset_enhance", "feature_batch_eval", "feature_ha",
)


def payload(cfg) -> dict:
    return {
        "enabled": int(cfg.enabled or 0),
        "base_url": str(cfg.base_url or ""),
        "platform_type": str(cfg.platform_type or ""),
        "platform_key": str(cfg.platform_key or ""),
        "session_cookie": str(cfg.session_cookie or ""),
        "product": str(cfg.product or "SF-FastGPT"),
        "version": str(cfg.version or "1.0.3"),
        "customer": str(cfg.customer or "hlf"),
        "duration_months": int(cfg.duration_months or 3),
        "max_users": str(cfg.max_users or "unlimited"),
        "max_apps": str(cfg.max_apps or "unlimited"),
        "max_datasets": str(cfg.max_datasets or "unlimited"),
        "feature_sso": int(cfg.feature_sso or 0),
        "feature_pay": int(cfg.feature_pay or 0),
        "feature_custom_templates": int(cfg.feature_custom_templates or 0),
        "feature_dataset_enhance": int(cfg.feature_dataset_enhance or 0),
        "feature_batch_eval": int(cfg.feature_batch_eval or 0),
        "feature_ha": int(cfg.feature_ha or 0),
        "updated_at": str(cfg.updated_at or ""),
        "updater": str(cfg.updater or ""),
    }


def ensure_settings(db) -> m.LicensePlatformSetting:
    """单行配置：首次落库用模型默认值，之后以库为准（界面可改）。"""
    row = (db.query(m.LicensePlatformSetting)
           .order_by(m.LicensePlatformSetting.id.asc()).first())
    if row:
        return row
    row = m.LicensePlatformSetting(updated_at=datetime.now().isoformat(timespec="seconds"),
                                   updater="system")
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def apply_update(db, cfg, data: dict, updater: str) -> dict:
    """按"缺省即不覆盖"更新；0/1 开关与整数做类型收敛，base_url 去尾斜杠。"""
    for field, value in data.items():
        if value is None or field not in _TEXT_FIELDS + _INT_FIELDS:
            continue
        if field in _INT_FIELDS:
            try:
                value = int(value)
            except (TypeError, ValueError):
                raise HTTPException(status_code=422, detail=f"{field} 必须是整数")
        else:
            value = str(value).strip()
        setattr(cfg, field, value)

    base_url = str(cfg.base_url or "").strip()
    if not base_url.startswith(("http://", "https://")):
        raise HTTPException(status_code=422, detail="base_url 必须以 http:// 或 https:// 开头")
    cfg.base_url = base_url.rstrip("/")
    if int(cfg.duration_months or 0) < 1 or int(cfg.duration_months or 0) > 60:
        raise HTTPException(status_code=422, detail="duration_months 必须在 1~60 之间")

    cfg.updated_at = datetime.now().isoformat(timespec="seconds")
    cfg.updater = updater
    db.commit()
    db.refresh(cfg)
    return payload(cfg)


__all__ = ["payload", "apply_update", "ensure_settings"]
