# -*- coding: utf-8 -*-
"""授权平台客户端（tools/license_platform.py）：HMAC 签名、三步接口契约、重试语义。"""
import hashlib
import hmac
import json
import time

import pytest
import requests

from tools.license_platform import (
    APPLY_PATH,
    ACTIVATE_PATH,
    FILE_PATH,
    LicenseError,
    LicensePlatform,
    build_platform,
    wait_until,
)


class FakeResp:
    def __init__(self, payload, headers=None):
        self._payload = payload
        self.status_code = 200
        self.headers = headers or {}
        self.text = json.dumps(payload, ensure_ascii=False)

    def json(self):
        return self._payload


class FakeRawResp:
    """下载接口的原始文件流（content-disposition 带文件名）。"""

    def __init__(self, text, filename="from-header.lic"):
        self.status_code = 200
        self.headers = {"content-disposition": f'attachment; filename="{filename}"'}
        self.text = text

    def json(self):
        raise ValueError("not json")


def _install_router(monkeypatch, routes):
    """按 URL 子串路由打桩 requests.Session.request，并记录每次调用（按插入顺序匹配）。"""
    calls = []

    def fake_request(self, method, url, **kwargs):
        calls.append({"method": method, "url": url, **kwargs})
        for key, payload in routes.items():
            if key in url:
                if isinstance(payload, list):      # 队列：依次出队（用于重试场景）
                    payload = payload.pop(0) if len(payload) > 1 else payload[0]
                if isinstance(payload, FakeRawResp):
                    return payload
                return FakeResp(payload)
        return FakeResp({"code": 500, "message": f"unexpected url {url}"})

    monkeypatch.setattr(requests.Session, "request", fake_request)
    return calls


def _client():
    return LicensePlatform("https://lic.example:4431", "sf_autotest", "secret-key")


def test_generate_signs_and_posts_trial_body(monkeypatch):
    calls = _install_router(monkeypatch, {"test/trial": {"code": 0, "data": {"licno": "L1", "token": "T0"}}})
    client = _client()
    out = client.generate(
        gateway_id="D901B63DE72B729D", product="SF-FastGPT", version="1.0.3",
        customer="hlf", module={"SF_FASTGPT": {"expiredTime": "2027-02-24"}},
    )
    assert out == {"licno": "L1", "token": "T0"}
    call = calls[0]
    assert APPLY_PATH in call["url"] and call["method"] == "POST"
    # HMAC 签名：sign = hmac_sha256(key, time)
    params = call["params"]
    assert params["platform_type"] == "sf_autotest"
    expect = hmac.new(b"secret-key", params["time"].encode(), hashlib.sha256).hexdigest()
    assert params["sign"] == expect
    body = call["json"]
    assert body["id"] == "D901B63DE72B729D"
    assert body["product"] == "SF-FastGPT" and body["version"] == "1.0.3"
    assert body["customer"] == "hlf"
    assert body["module"]["SF_FASTGPT"]["expiredTime"] == "2027-02-24"


def test_platform_error_carries_raw_response(monkeypatch):
    _install_router(monkeypatch, {"test/trial": {"code": 1009, "message": "当前身份无权访问该功能"}})
    with pytest.raises(LicenseError) as exc:
        _client().generate(gateway_id="G", product="SF-FastGPT", version="1.0.3",
                           customer="hlf", module={})
    assert "1009" in str(exc.value) and "无权访问" in str(exc.value)


def test_activate_uses_auth_headers(monkeypatch):
    calls = _install_router(monkeypatch, {"rpc/config/activate": {"code": 0, "data": {"token": "T1"}}})
    out = _client().activate("L1", ["device-info-1"])
    assert out["token"] == "T1"
    call = calls[0]
    assert ACTIVATE_PATH in call["url"]
    assert call["json"] == {"licno": "L1", "devinfo_list": ["device-info-1"]}
    headers = call["headers"]
    assert headers["x-platform-type"] == "sf_autotest" and headers["x-sign"]
    assert headers["x-time"].isdigit()


def test_download_returns_file_text(monkeypatch):
    calls = _install_router(monkeypatch, {"rpc/config/file": {"code": 0, "data": {"file": "lic-text"}}})
    name, text = _client().download("L1", "T1")
    assert text == "lic-text" and name == "L1.lic"
    assert calls[0]["params"]["licno"] == "L1" and calls[0]["params"]["token"] == "T1"


def test_apply_down_lic_full_flow_writes_file(monkeypatch, tmp_path):
    _install_router(monkeypatch, {
        "test/trial": {"code": 0, "data": {"licno": "L9", "token": "T0"}},
        "rpc/config/activate": {"code": 0, "data": {"token": "T9"}},
        "rpc/config/file": {"code": 0, "data": {"file": "[global]\nlicno = L9\n"}},
    })
    target = tmp_path / "out.lic"
    events = []
    out = _client().apply_down_lic(
        gateway_id="G1", device_info="dev-info", module={"SF_FASTGPT": {}},
        product="SF-FastGPT", version="1.0.3", customer="hlf",
        file_path=str(target), on_event=lambda lv, msg: events.append((lv, msg)),
    )
    assert out["licno"] == "L9" and out["token"] == "T9"
    assert target.read_text(encoding="utf-8").startswith("[global]")
    assert any("L9" in msg for _, msg in events)


def test_wait_until_retries_then_succeeds(monkeypatch):
    monkeypatch.setattr(time, "sleep", lambda _s: None)
    attempts = []

    def flaky():
        attempts.append(1)
        if len(attempts) < 3:
            raise LicenseError("boom")
        return "ok"

    assert wait_until(flaky, timeout=60, interval=1) == "ok"
    assert len(attempts) == 3


def test_wait_until_times_out(monkeypatch):
    monkeypatch.setattr(time, "sleep", lambda _s: None)

    def always_fail():
        raise LicenseError("still broken")

    with pytest.raises(TimeoutError):
        wait_until(always_fail, timeout=0, interval=1, message="超时提示")


def test_build_platform_auth_selection():
    # 什么都没配 → 报错提示两种认证
    with pytest.raises(LicenseError, match="HMAC|会话"):
        build_platform({"base_url": "https://x", "platform_type": "", "platform_key": "",
                        "session_cookie": ""})
    # 只有会话 Cookie → session 模式（临时）
    client = build_platform({"base_url": "https://x/", "platform_type": "", "platform_key": "",
                             "session_cookie": "lic_sid=SID123"})
    assert client.base_url == "https://x" and client.mode == "session"
    assert client.cookies.get("lic_sid") == "SID123"
    # HMAC 身份齐全 → 优先 hmac
    client = build_platform({"base_url": "https://x", "platform_type": "t", "platform_key": "k",
                             "session_cookie": "lic_sid=SID123"})
    assert client.mode == "hmac"


# ---- 会话 Cookie 模式（临时）：Web 接口契约 ----

def _session_client():
    return LicensePlatform("https://lic.example:4431", "", "", session_cookie="lic_sid=SID123")


def test_session_generate_posts_web_config(monkeypatch):
    calls = _install_router(monkeypatch, {
        "auth/context": {"code": 0, "data": {"csrf_token": "CS1"}},
        "config/activate": {"code": 0, "data": {"token": "T"}},"config/download": {"code": 0, "data": {}},
        "licensesys/config": {"code": 0, "data": {"licno": "L2"}},
    })
    out = _session_client().generate(
        gateway_id="G1", product="SF-FastGPT", version="1.0.3", customer="hlf",
        module={"SF_FASTGPT": {"expiredTime": "2027-02-24"}},
    )
    assert out["licno"] == "L2"
    # 先取 csrf，再打 Web 生成口
    assert "auth/context" in calls[0]["url"]
    call = calls[1]
    assert call["url"].endswith("/lic/v1/licensesys/config")
    assert call["headers"]["License-CSRFToken"] == "CS1"
    body = call["json"]
    assert body["lictype"] == "test" and body["true_date"] is True
    assert body["module"]["SF_FASTGPT"]["expiredTime"] == "2027-02-24"


def test_session_activate_confirms_on_412006(monkeypatch):
    calls = _install_router(monkeypatch, {
        "auth/context": {"code": 0, "data": {"csrf_token": "CS1"}},
        "config/activate": [
            {"code": 412006, "message": "需要确认"},
            {"code": 0, "data": {"token": "T2"}},
        ],
    })
    out = _session_client().activate("L2", ["dev-info"])
    assert out["token"] == "T2"
    activate_calls = [c for c in calls if "config/activate" in c["url"]]
    assert activate_calls[0]["json"]["certain"] is False
    assert activate_calls[1]["json"]["certain"] is True
    assert activate_calls[1]["json"]["devinfo_list"] == ["dev-info"]


def test_session_download_reads_raw_file(monkeypatch):
    _install_router(monkeypatch, {
        "auth/context": {"code": 0, "data": {"csrf_token": "CS1"}},
        "config/download": FakeRawResp("[global]\nlicno = L2\n", filename="hlf_G1.lic"),
    })
    name, text = _session_client().download("L2", "T2")
    assert name == "hlf_G1.lic" and text.startswith("[global]")


def test_session_csrf_refresh_on_1005(monkeypatch):
    calls = _install_router(monkeypatch, {
        "auth/context": [
            {"code": 0, "data": {"csrf_token": "CS-OLD"}},
            {"code": 0, "data": {"csrf_token": "CS-NEW"}},
        ],
        "config/activate": [
            {"code": 1005, "message": "无效的CSRF-TOKEN"},
            {"code": 0, "data": {"token": "T3"}},
        ],
    })
    out = _session_client().activate("L2", ["dev-info"])
    assert out["token"] == "T3"
    activate_calls = [c for c in calls if "config/activate" in c["url"]]
    assert activate_calls[0]["headers"]["License-CSRFToken"] == "CS-OLD"
    assert activate_calls[1]["headers"]["License-CSRFToken"] == "CS-NEW"


def test_apply_down_lic_clock_skew_1004_compensates(monkeypatch, tmp_path):
    """tlx 同款自愈：1004 = 时钟偏移，取平台时间补偿后重试（签名时间戳带偏移）。"""
    calls = _install_router(monkeypatch, {
        "test/trial": [
            {"code": 1004, "message": "认证失效，请重新登录"},
            {"code": 0, "data": {"licno": "L1", "token": "T0"}},
        ],
        "rpc/config/activate": {"code": 0, "data": {"token": "T1"}},
        "rpc/config/file": {"code": 0, "data": {"file": "lic-text"}},
    })
    client = _client()
    monkeypatch.setattr(client, "_fetch_server_time_offset", lambda: 3600)
    out = client.apply_down_lic(
        gateway_id="G1", device_info="dev-info", module={"SF_FASTGPT": {}},
        product="SF-FastGPT", version="1.0.3", customer="hlf",
        file_path=str(tmp_path / "out.lic"),
    )
    assert out["licno"] == "L1" and client._time_offset == 3600
    trial_calls = [c for c in calls if "test/trial" in c["url"]]
    assert len(trial_calls) == 2
    assert int(trial_calls[1]["params"]["time"]) - int(trial_calls[0]["params"]["time"]) >= 3590
