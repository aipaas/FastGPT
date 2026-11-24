# -*- coding: utf-8 -*-
"""部署后授权编排器（tools/fastgpt_license.py）：全链事件、跳过/强制、有效期计算。"""
from datetime import date

import pytest

import tools.fastgpt_license as fl
from tools.fastgpt_license import (
    LicenseFlowError,
    add_months,
    build_sf_module,
    compute_expired_time,
    run_apply_license,
)

BASE_SETTINGS = {
    "enabled": 1,
    "base_url": "https://lic.example:4431",
    "platform_type": "sf_autotest",
    "platform_key": "secret",
    "product": "SF-FastGPT",
    "version": "1.0.3",
    "customer": "hlf",
    "duration_months": 3,
    "max_users": "unlimited",
    "max_apps": "unlimited",
    "max_datasets": "unlimited",
    "feature_sso": 1, "feature_pay": 1, "feature_custom_templates": 1,
    "feature_dataset_enhance": 1, "feature_batch_eval": 1, "feature_ha": 1,
}


class FakeClient:
    """FastGPT 侧打桩：记录调用，状态可按用例改写。"""

    instances = []
    license_state_value = None        # None=未激活
    context_value = {"gateway_id": "G1", "device_info": "dev-info", "device_info_available": True}

    def __init__(self, ip, password, **kw):
        self.ip, self.password = ip, password
        self.imported = []
        self.login_called = False
        FakeClient.instances.append(self)

    def login(self):
        self.login_called = True

    def _pick_pro_base(self):
        return "https://fake:3006"

    def license_state(self):
        return FakeClient.license_state_value

    def activation_context(self):
        return dict(FakeClient.context_value)

    def import_license(self, file_name, license_text):
        self.imported.append((file_name, license_text))
        FakeClient.license_state_value = {"SF_FASTGPT": {"expiredTime": "2027-02-24"}}
        return {}


class FakePlatform:
    def __init__(self):
        self.calls = []

    def apply_down_lic(self, **kw):
        self.calls.append(kw)
        return {"licno": "L1", "token": "T1", "file_name": "hlf_G1_x.lic",
                "file_text": "[global]\nlicno = L1\n", "file_path": kw["file_path"]}


@pytest.fixture()
def fake_env(monkeypatch, tmp_path):
    FakeClient.instances = []
    FakeClient.license_state_value = None
    FakeClient.context_value = {"gateway_id": "G1", "device_info": "dev-info",
                                "device_info_available": True}
    platform = FakePlatform()
    monkeypatch.setattr(fl, "FastGPTLicenseClient", FakeClient)
    monkeypatch.setattr(fl, "build_platform", lambda cfg: platform)
    monkeypatch.setattr(fl, "_RETRIABLE", dict(timeout=0.01, interval=0.001))
    return platform, tmp_path


def test_add_months_clamps_month_end():
    assert add_months(date(2026, 11, 24), 3) == date(2027, 2, 24)
    assert add_months(date(2026, 1, 31), 1) == date(2026, 2, 28)


def test_compute_expired_time_override_and_default():
    cfg = {"duration_months": 3}
    today = date.today()
    expect = add_months(today, 3).strftime("%Y-%m-%d")
    assert compute_expired_time(cfg) == expect
    assert compute_expired_time(cfg, "2027-02-22") == "2027-02-22"
    with pytest.raises(LicenseFlowError):
        compute_expired_time(cfg, "2027/02/22")


def test_build_sf_module_defaults():
    module = build_sf_module(BASE_SETTINGS, "2027-02-24")
    # 平台按模块名嵌套收参：SF_FASTGPT（下划线），平铺/带连字符都会被拒
    assert set(module) == {"SF_FASTGPT"}
    inner = module["SF_FASTGPT"]
    assert inner["expiredTime"] == "2027-02-24"
    assert inner["maxUsers"] == inner["maxApps"] == inner["maxDatasets"] == "unlimited"
    assert all(inner[k] for k in ("sso", "pay", "customTemplates",
                                  "datasetEnhance", "batchEval", "HA"))


def test_run_apply_license_full_chain(fake_env):
    platform, tmp_path = fake_env
    events = list(run_apply_license("10.0.0.1", "Admin@123",
                                    settings=dict(BASE_SETTINGS), save_dir=str(tmp_path)))
    levels = [e["level"] for e in events]
    assert levels[0] == "INFO" and levels[-1] == "RESULT"
    result = events[-1]["data"]
    assert result["success"] is True and result["skipped"] is False
    assert result["gateway_id"] == "G1" and result["licno"] == "L1"
    # 有效期 = 申请当天起 3 个月
    today = date.today()
    assert result["expired_time"] == add_months(today, 3).strftime("%Y-%m-%d")
    # 平台拿到网关序号与设备信息，FastGPT 拿回 .lic 全文
    call = platform.calls[0]
    assert call["gateway_id"] == "G1" and call["device_info"] == "dev-info"
    assert call["module"]["SF_FASTGPT"]["expiredTime"] == result["expired_time"]
    assert FakeClient.instances[0].imported[0][1].startswith("[global]")


def test_run_apply_license_skips_when_activated(fake_env):
    FakeClient.license_state_value = {"SF_FASTGPT": {"expiredTime": "2027-01-01"}}
    platform, tmp_path = fake_env
    events = list(run_apply_license("10.0.0.1", "Admin@123",
                                    settings=dict(BASE_SETTINGS), save_dir=str(tmp_path)))
    assert events[-1]["level"] == "RESULT" and events[-1]["data"]["skipped"] is True
    assert platform.calls == []
    assert FakeClient.instances[0].imported == []


def test_run_apply_license_force_reapplies(fake_env):
    FakeClient.license_state_value = {"SF_FASTGPT": {"expiredTime": "2027-01-01"}}
    platform, tmp_path = fake_env
    events = list(run_apply_license("10.0.0.1", "Admin@123", force=True,
                                    settings=dict(BASE_SETTINGS), save_dir=str(tmp_path)))
    assert events[-1]["data"]["skipped"] is False
    assert len(platform.calls) == 1


def test_run_apply_license_disabled(fake_env):
    platform, tmp_path = fake_env
    settings = dict(BASE_SETTINGS, enabled=0)
    events = list(run_apply_license("10.0.0.1", "Admin@123",
                                    settings=settings, save_dir=str(tmp_path)))
    assert events[-1]["data"]["skipped"] is True
    assert platform.calls == []


def test_run_apply_license_device_info_not_ready(fake_env):
    FakeClient.context_value = {"gateway_id": "", "device_info": "", "device_info_available": False}
    _, tmp_path = fake_env
    with pytest.raises(LicenseFlowError, match="设备信息"):
        list(run_apply_license("10.0.0.1", "Admin@123",
                               settings=dict(BASE_SETTINGS), save_dir=str(tmp_path)))


def test_run_apply_license_bad_expiry_override(fake_env):
    _, tmp_path = fake_env
    with pytest.raises(LicenseFlowError, match="YYYY-MM-DD"):
        list(run_apply_license("10.0.0.1", "Admin@123",
                               overrides={"expired_time": "2027/02/22"},
                               settings=dict(BASE_SETTINGS), save_dir=str(tmp_path)))
