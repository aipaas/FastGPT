# -*- coding: utf-8 -*-
"""一键对接生成的 values 回归测试（不启动进程、不连 SSH）。

只钉死一件事：**同步链路指向 Mock，登录链路指向真实第三方端点**。
这类 URL 写错了不会有任何报错，只会在用户点「登录」时报 404，
所以用测试把正确值固定住。
"""
from types import SimpleNamespace

from app.routers.sync_apply import _dingtalk_values_yaml, _sync_values_yaml


def _kv(yaml_text: str) -> dict[str, str]:
    out = {}
    for line in yaml_text.splitlines():
        line = line.strip()
        if line.startswith("#") or ":" not in line:
            continue
        key, _, value = line.partition(":")
        value = value.strip()
        if value.startswith('"') and value.endswith('"'):
            value = value[1:-1]
        out[key.strip()] = value
    return out


class TestDingtalkValues:
    def test_login_and_sync_both_point_to_mock(self):
        base = "http://10.0.0.5:19005"
        yaml_text = _dingtalk_values_yaml(
            SimpleNamespace(app_key="k", app_secret="s"), base)
        kv = _kv(yaml_text)

        # 同步：企业级 token 与通讯录接口都走 Mock
        assert kv["DINGTALK_TOPAPI_BASE_URL"] == base
        assert kv["DINGTALK_APP_ACCESS_TOKEN_URL"] == f"{base}/gettoken"

        # 登录：三个地址也指 Mock，登录与同步在同一实例内闭环
        # （mock 授权页 → code → 用户 accessToken → users/me → getbyunionid 反解 userid）
        assert kv["SSO_TARGET_URL"] == f"{base}/oauth2/auth"
        assert kv["DINGTALK_OAUTH_TOKEN_URL"] == f"{base}/v1.0/oauth2/userAccessToken"
        # 兼容旧版镜像的旧变量名，值与首选名一致
        assert kv["DINGTALK_TOKEN_URL"] == kv["DINGTALK_OAUTH_TOKEN_URL"]
        assert kv["DINGTALK_GET_USER_INFO_URL"] == f"{base}/v1.0/contact/users/me"

        assert kv["SSO_PROVIDER"] == "dingtalk"


class TestFeishuWecomValues:
    def test_feishu_mock_only_takes_over_login(self):
        file_name, yaml_text = _sync_values_yaml(
            SimpleNamespace(provider="feishu", app_id="a", app_secret="s"),
            "http://10.0.0.5:19004", SimpleNamespace(env_ip="10.0.0.9"))
        kv = _kv(yaml_text)

        assert file_name == "values-feishusync.yaml"

        # 登录三个地址可覆盖，全部指向 Mock
        for key in ("SSO_TARGET_URL", "FEISHU_TOKEN_URL", "FEISHU_GET_USER_INFO_URL"):
            assert kv[key].startswith("http://10.0.0.5:19004"), key
        # 通讯录地址写死在 sso-service（open.feishu.cn），values 里不应出现任何覆盖键
        assert not [k for k in kv if "DEPARTMENT" in k or "USER_LIST" in k]

    def test_wecom_mock_takes_over_both_login_and_sync(self):
        file_name, yaml_text = _sync_values_yaml(
            SimpleNamespace(provider="wecom", corp_id="c", agent_id="1",
                            app_secret="s", sync_secret="t"),
            "http://10.0.0.5:19004", SimpleNamespace(env_ip="10.0.0.9"))
        kv = _kv(yaml_text)

        assert file_name == "values-wecomsync.yaml"

        for key in ("WECOM_TOKEN_URL", "WECOM_GET_DEPARTMENT_LIST_URL",
                    "WECOM_GET_USER_LIST_URL", "WECOM_GET_USER_ID_URL",
                    "WECOM_TARGET_URL_OAUTH"):
            assert kv[key].startswith("http://10.0.0.5:19004"), key
