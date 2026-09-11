import asyncio
import hashlib
import json
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from .. import models as m

router = APIRouter()


class ProbeRequest(BaseModel):
    api: str
    key: str
    model_name: str
    model_type: str  # embedding / rerank / p2t / LLM


class ModelConfigRequest(BaseModel):
    fastgpt_ip: str
    embedding_id: Optional[int] = None
    rerank_id: Optional[int] = None
    p2t_id: Optional[int] = None
    llm_id: Optional[int] = None


async def _run_curl(*args) -> tuple[int, str]:
    proc = await asyncio.create_subprocess_exec(
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, _ = await proc.communicate()
    return proc.returncode, stdout.decode()


# ---- Probe endpoint (no auth required) ----

@router.post("/model-probe")
async def probe_model(body: ProbeRequest):
    api_base = body.api.rstrip('/')
    key = body.key or ''
    name = body.model_name

    if body.model_type == 'embedding':
        cmd = [
            'curl', '-k', '-s', '--max-time', '10',
            '-X', 'POST', f'{api_base}/embeddings',
            '-H', 'Content-Type: application/json',
            '-H', f'Authorization: Bearer {key}',
            '-d', json.dumps({"input": "test", "model": name}),
        ]
    elif body.model_type == 'rerank':
        cmd = [
            'curl', '-k', '-s', '--max-time', '10',
            '-X', 'POST', f'{api_base}/rerank',
            '-H', 'Content-Type: application/json',
            '-H', f'Authorization: Bearer {key}',
            '-d', json.dumps({"query": "test", "documents": ["doc1"], "model": name}),
        ]
    elif body.model_type == 'p2t':
        cmd = [
            'curl', '-k', '-s', '--max-time', '10',
            api_base,
            '-H', f'Authorization: Bearer {key}',
        ]
    else:  # LLM
        cmd = [
            'curl', '-k', '-s', '--max-time', '15',
            '-X', 'POST', f'{api_base}/chat/completions',
            '-H', 'Content-Type: application/json',
            '-H', f'Authorization: Bearer {key}',
            '-d', json.dumps({
                "model": name,
                "messages": [{"role": "user", "content": "hi"}],
                "max_tokens": 1,
            }),
        ]

    _, stdout = await _run_curl(*cmd)

    if not stdout.strip():
        return {"ok": False, "message": "连接超时或无响应"}

    try:
        data = json.loads(stdout)
        if 'error' in data:
            err = data['error']
            msg = err.get('message', str(err)) if isinstance(err, dict) else str(err)
            return {"ok": False, "message": msg}
        return {"ok": True, "message": "探测成功"}
    except json.JSONDecodeError:
        return {"ok": True, "message": "探测成功（收到响应）"}


# ---- FastGPT model config endpoint ----

@router.post("/fastgpt-model-config")
async def fastgpt_model_config(
    body: ModelConfigRequest,
    user: dict = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ip = body.fastgpt_ip
    results = []
    errors = []

    # 用 FastGPT 管理员(root/密码)登录换取 token,密码取环境记录的「登录信息」,
    # 无需 rootkey,各环境只需保证 login_info 填写真实的管理员密码。
    env = db.query(m.FastGPTEnv).filter(m.FastGPTEnv.env_ip == ip).first()
    if not env:
        raise HTTPException(
            status_code=400,
            detail=f"FastGPT 环境 {ip} 不存在,请先在环境信息中添加该环境",
        )
    password = env.login_info or ""
    if not password:
        raise HTTPException(
            status_code=400,
            detail=f"FastGPT 环境 {ip} 未填写登录信息(管理员密码),请先在环境信息中补充",
        )

    # 每次配置动作都重新登录获取新 token,即时用于本请求内的所有模型操作。
    # 刻意不做跨请求缓存 —— token 无存活窗口,天然规避会话过期问题;
    # 且模型配置属于低频手动操作,单请求登录 1 次远低于 FastGPT 登录频率限制。
    token, token_err = await _get_fastgpt_token(ip, password)
    if token_err:
        raise HTTPException(status_code=500, detail=f"获取FastGPT Token失败: {token_err}")

    def get_model(mid: Optional[int]) -> Optional[m.Model]:
        if mid is None:
            return None
        return db.query(m.Model).get(mid)

    for model_type_key, model_id in [
        ('embedding', body.embedding_id),
        ('rerank', body.rerank_id),
        ('LLM', body.llm_id),
    ]:
        if model_id is None:
            continue
        model = get_model(model_id)
        if not model:
            errors.append(f"{model_type_key}: 模型记录不存在")
            continue
        err = await _config_model(ip, token, model, model_type_key)
        if err:
            errors.append(f"{model_type_key}: {err}")
        else:
            results.append(f"{model_type_key}({model.model_name}) 配置成功")

    if body.p2t_id is not None:
        model = get_model(body.p2t_id)
        if not model:
            errors.append("p2t: 模型记录不存在")
        else:
            err = await _config_p2t(ip, token, model)
            if err:
                errors.append(f"p2t: {err}")
            else:
                results.append(f"p2t({model.model_name}) 配置成功")

    if errors and not results:
        raise HTTPException(status_code=500, detail="; ".join(errors))

    return {"ok": True, "results": results, "errors": errors}


async def _get_fastgpt_token(ip: str, password: str) -> tuple[str, Optional[str]]:
    """Obtain fastgpt_token via FastGPT 管理员登录 (preLogin + loginByPassword).

    FastGPT 前端登录会把密码 sha256 后再发送(develop-1.1.0~1.4.0 均如此),
    服务端存的是 sha256 后的值,因此这里同样发送 sha256(password)。
    密码来自 fastgpt_envs.login_info(即 FastGPT root 管理员密码)。
    返回 (token, error)。
    """
    base = f"https://{ip}:19443"

    # 1. preLogin 获取一次性验证码(无需短信/邮箱,接口直接返回 code)
    _, out = await _run_curl(
        'curl', '-k', '-s', '--max-time', '15',
        f'{base}/api/support/user/account/preLogin?username=root',
    )
    if not out.strip():
        return '', 'preLogin 接口无响应'
    try:
        code = json.loads(out).get('data', {}).get('code')
    except (json.JSONDecodeError, AttributeError):
        return '', f'preLogin 获取验证码失败: {out[:200]}'
    if not code:
        return '', f'preLogin 未返回验证码: {out[:200]}'

    # 2. loginByPassword(密码与前端一致 sha256 后发送)
    hashed = hashlib.sha256(password.encode()).hexdigest()
    _, out = await _run_curl(
        'curl', '-k', '-s', '--max-time', '15',
        '-X', 'POST', f'{base}/api/support/user/account/loginByPassword',
        '-H', 'Content-Type: application/json',
        '-d', json.dumps({"username": "root", "password": hashed, "code": code}),
    )
    if not out.strip():
        return '', '登录接口无响应'
    try:
        data = json.loads(out)
        code = data.get('code')
        if code != 200:
            status_text = data.get('statusText') or ''
            if 'account_psw_error' in status_text:
                return '', (
                    f"FastGPT 管理员登录失败(账号或密码错误)。"
                    f"请在环境信息中为该环境更新「登录信息」"
                    f"(FastGPT root 管理员密码,默认 Admin@123)"
                )
            return '', f"FastGPT 登录失败: {data.get('message') or out[:200]}"
        return data['data']['token'], None
    except (json.JSONDecodeError, KeyError, TypeError):
        return '', out[:200]


# FastGPT main(V4.17)模型接口适配:
# 模型管理 API 从 /api/core/ai/model/* 整体迁移到 /api/admin/settings/model/*,
# 契约同时重构:模型以 modelId(ObjectId) 为标识,型号专属参数从顶层扁平字段收进
# config 嵌套对象(isCustom/isShared 等字段一并取消),且调用方必须是 root。
# 旧 develop-1.4.0 的 create/list/update 路径与扁平字段在新版已不存在,
# 详见 changelogs/202609/20260911-FastGPT模型配置适配main-V4.17.md。

# 前端传入的 model_type_key 大小写与 FastGPT 的 type enum 不一致
# (前端用 "LLM",FastGPT 用 "llm"),统一在此归一化。
_FASTGPT_TYPE_MAP = {
    'LLM': 'llm',
    'embedding': 'embedding',
    'rerank': 'rerank',
}

# 这几种状态码在新版多指向环境侧问题而非模型配置本身,单独给出可执行的提示,
# 避免用户拿着 404/403 去排查模型名冲突。
_ADMIN_HTTP_HINT = {
    401: "登录态失效,请确认环境「登录信息」填的是该环境真实的 root 密码",
    403: "无系统管理员权限,新版模型管理要求以 root 账号登录",
    404: "接口不存在,目标环境可能不是本版本适配的 FastGPT(main/V4.17+)",
}


def _build_model_data(model: m.Model, model_type: str) -> dict:
    """Build a FastGPT system model document (SystemModelDocumentDataSchema) from a Model row.

    模型类型专属参数必须收进 config:新版 LLM 要求 maxContext/maxResponse/quoteMaxToken
    必填,而 embedding 要求 defaultToken/maxToken 必填,缺失会被 create 接口拒绝。
    """
    name = model.model_name or ''
    api = (model.api or '').rstrip('/')
    key = model.key or ''

    base = {
        "type": model_type,
        "provider": "SangforAICP",
        "model": name,
        "name": name,
        # create 接口不传 isActive 时默认落库为停用,必须显式开启
        "isActive": True,
        "requestAuth": key,
    }
    if model_type == 'embedding':
        base.update({
            "requestUrl": f"{api}/embeddings",
            "config": {
                "defaultToken": 1000,
                "maxToken": 8192,
                "weight": 0,
                "normalization": False,
                "batchSize": 10,
            },
        })
    elif model_type == 'rerank':
        base.update({
            "requestUrl": f"{api}/rerank",
            "config": {"maxToken": 3000},
        })
    else:  # llm
        base.update({
            "requestUrl": f"{api}/chat/completions",
            "config": {
                "maxContext": 16384,
                "maxResponse": 16384,
                "quoteMaxToken": 16384,
            },
        })
    return base


async def _admin_request(
    ip: str, token: str, method: str, path: str, body: Optional[dict] = None
) -> tuple[Optional[dict], Optional[str]]:
    """调用 FastGPT 管理员接口,统一处理 code/statusText 响应信封。

    成功返回 (data, None),失败返回 (None, 错误描述)。
    """
    cmd = [
        'curl', '-k', '-s', '--max-time', '20',
        # 业务错误与路由缺失都靠状态码区分,单独取出来拼可执行的提示
        '-w', '\n__HTTP__%{http_code}',
        '-X', method, f'https://{ip}:19443{path}',
        '-H', 'Content-Type: application/json',
        '-H', f'Cookie: fastgpt_token={token}',
    ]
    if body is not None:
        cmd += ['-d', json.dumps(body)]

    _, stdout = await _run_curl(*cmd)
    out, _, status_text = stdout.rpartition('__HTTP__')
    out = out.strip()
    status = int(status_text) if status_text.strip().isdigit() else 0

    if not out:
        return None, f"接口无响应(HTTP {status})"

    try:
        data = json.loads(out)
    except json.JSONDecodeError:
        data = None

    if isinstance(data, dict) and data.get('code') == 200:
        return data.get('data'), None

    if isinstance(data, dict):
        msg = data.get('message') or data.get('statusText')
        if not msg and data.get('zodError'):
            msg = json.dumps(data['zodError'], ensure_ascii=False)[:200]
        if msg:
            hint = _ADMIN_HTTP_HINT.get(status)
            return None, f"{hint}({msg})" if hint else str(msg)

    return None, _ADMIN_HTTP_HINT.get(status, f"HTTP {status}: {out[:200]}")


async def _find_model(
    ip: str, token: str, model_type: str, model_name: str
) -> tuple[Optional[dict], Optional[str]]:
    """按 type + model 名查已存在的系统模型,返回 (列表项, None) 或 (None, 错误)。

    未命中时两者皆为 None。注意列表接口会脱敏 requestUrl/requestAuth,该结果只能
    用于判断存在性与取 modelId,不能回写给 update。
    """
    payload, err = await _admin_request(ip, token, 'GET', '/api/admin/settings/model/list')
    if err:
        return None, f"获取模型列表失败: {err}"

    models = (payload or {}).get('models')
    if not isinstance(models, list):
        return None, "获取模型列表失败: 响应缺少 models 字段"

    return next(
        (
            item for item in models
            if item.get('type') == model_type and item.get('model') == model_name
        ),
        None,
    ), None


async def _create_model(ip: str, token: str, model_data: dict) -> Optional[str]:
    """POST /api/admin/settings/model/create -> error or None."""
    _, err = await _admin_request(
        ip, token, 'POST', '/api/admin/settings/model/create',
        {'modelData': model_data, 'channelIds': []},
    )
    return f"模型创建失败: {err}" if err else None


async def _update_model(
    ip: str, token: str, model_id: str, model_data: dict
) -> Optional[str]:
    """PUT /api/admin/settings/model/update -> error or None."""
    _, err = await _admin_request(
        ip, token, 'PUT', '/api/admin/settings/model/update',
        {'modelId': model_id, 'modelData': model_data},
    )
    return f"模型更新失败: {err}" if err else None


async def _config_model(ip: str, token: str, model: m.Model, model_type: str) -> Optional[str]:
    """Config embedding/rerank/LLM: ensure the model exists with requestUrl/requestAuth 直连。

    update 的 modelData 是整个文档:服务端对 config 做整体 $set 替换,未回传的子键会被丢弃
    (内置 LLM 的 config 有 11 个键,本函数只产出 3 个);同时 requestUrl/requestAuth 等可选
    字段缺失时会被 $unset 清除。而列表接口把 requestUrl/requestAuth 脱敏成 null,拿列表项
    回写必然清空直连配置。因此已存在时先取 detail(未脱敏的完整快照)再合并覆盖。
    """
    model_type = _FASTGPT_TYPE_MAP.get(model_type, model_type)
    model_data = _build_model_data(model, model_type)

    existing, err = await _find_model(ip, token, model_type, model_data['model'])
    if err:
        return err
    if existing is None:
        return await _create_model(ip, token, model_data)

    model_id = existing.get('modelId')
    if not model_id:
        return "模型已存在但列表未返回 modelId,无法更新"

    detail, err = await _admin_request(
        ip, token, 'GET', f'/api/admin/settings/model/detail?modelId={model_id}'
    )
    if err:
        return f"读取模型详情失败: {err}"

    # detail 的 data 形状随版本而异:一种直接把模型对象放在 data 上,另一种包一层
    # {model, channels}。模型对象自身也有个叫 model 的字符串字段(模型名),
    # 所以用「data.model 是否为对象」来区分,避免把模型名当成配置。
    current = detail if isinstance(detail, dict) else {}
    if isinstance(current.get('model'), dict):
        current = current['model']

    if not current.get('type'):
        return "读取模型详情失败: 响应缺少模型字段"

    # detail 返回的是运行时快照,带 modelId/avatar 两个 update 不接受(strict)的字段
    merged = {k: v for k, v in current.items() if k not in ('modelId', 'avatar')}
    merged.update({
        'requestUrl': model_data['requestUrl'],
        'requestAuth': model_data['requestAuth'],
        'isActive': True,
    })
    return await _update_model(ip, token, model_id, merged)


async def _config_p2t(ip: str, token: str, model: m.Model) -> Optional[str]:
    """Config p2t: update customPdfParse url/key via the 29443 admin service's updateConfig.

    注:该端口/路由属于部署环境的独立 Admin 服务(不在 FastGPT 开源仓库 develop-1.5.0 中),
    使用 fastgpt_token Cookie 鉴权。此处校验响应,避免静默成功。
    """
    api = model.api or ''
    key = model.key or ''

    config_body = _build_p2t_config(api, key)
    _, out_cfg = await _run_curl(
        'curl', '-k', '-s', '--max-time', '15',
        '-X', 'POST', f'https://{ip}:29443/api/admin/routes/settings/updateConfig',
        '-H', 'Content-Type: application/json',
        '-H', f'Cookie: fastgpt_token={token}',
        '-d', json.dumps(config_body),
    )
    if not out_cfg.strip():
        return "p2t 配置更新接口无响应"

    try:
        data = json.loads(out_cfg)
        code = data.get('code') if isinstance(data, dict) else None
        if code is not None and code != 200:
            return (
                f"p2t 配置更新失败: code={code} "
                f"{data.get('message') or data.get('error') or out_cfg[:200]}"
            )
        return None
    except json.JSONDecodeError:
        return f"p2t 配置更新返回异常: {out_cfg[:200]}"


def _build_p2t_config(pdf_url: str, pdf_key: str) -> dict:
    return {
        "fastgpt": {
            "feConfigs": {
                "show_workorder": False, "show_emptyChat": False, "show_team_chat": False,
                "show_openai_account": False, "show_promotion": False,
                "show_dataset_feishu": True, "show_dataset_yuque": True,
                "show_publish_feishu": True, "show_publish_dingtalk": True,
                "show_publish_wecom": True, "show_publish_offiaccount": True,
                "favicon": "", "docUrl": "https://doc.fastgpt.io",
                "submitPluginRequestUrl": "", "openAPIDocUrl": "",
                "systemTitle": "FastGPT", "systemShortName": "",
                "systemLogo": "", "systemBackground": "",
                "showProtocol": True,
                "serviceProtocol": "https://doc.fastgpt.io/docs/protocol/terms",
                "privacyProtocol": "https://doc.fastgpt.io/docs/protocol/privacy",
                "customApiDomain": "", "customSharePageDomain": "",
                "uploadFileMaxAmount": "50", "uploadFileMaxSize": 150,
                "appTemplateCourse": "", "show_compliance_copywriting": False,
                "mcpServerProxyEndpoint": "", "botIframeUrl": "",
                "oauth": {"github": "", "google": "", "wechat": "", "wecom": True},
                "payConfig": {"wx": False, "alipay": False, "bank": False},
                "register_method": [], "login_method": [], "find_password_method": [],
                "bind_notification_method": [], "externalProviderWorkflowVariables": [],
                "show_pay": False, "show_git": False, "evalFileMaxLines": 1000,
                "showWecomConfig": False, "concatMd": "", "scripts": [],
                "limit": {"exportDatasetLimitMinutes": 20, "websiteSyncLimitMinuted": 60},
                "navbarItems": [],
            },
            "systemEnv": {
                "openapiPrefix": "openapi", "datasetParseMaxProcess": 4,
                "vectorMaxProcess": 10, "qaMaxProcess": 10, "hnswEfSearch": 100,
                "oneapiUrl": "", "chatApiKey": "", "vlmMaxProcess": 5,
                "tokenWorkers": 1, "datasetSqlResultLimit": 100,
                "customPdfParse": {
                    "url": pdf_url, "key": pdf_key,
                    "timeout": "720", "textinAppId": "", "textinSecretCode": "",
                    "doc2xKey": "", "price": "",
                },
                "fileUrlWhitelist": [], "hypeMaxProcess": "", "hnswMaxScanTuples": None,
                "hypeParams": {
                    "similarityThreshold": "", "maxDeltaScore": "", "minDeltaScore": "",
                    "expectRank": "", "defaultScore": "", "topK": "",
                    "min_rerank_threshold": "",
                },
            },
            "subPlans": {
                "planDescriptionUrl": "", "appRegistrationUrl": "",
                "communitySupportTip": "",
                "extraDatasetSize": {"price": 0},
                "extraPoints": {"packages": []},
            },
        },
        "fastgptPro": {
            "auth": {
                "email": {"smtp": "", "user": "", "pass": "", "register": False, "port": 465, "secure": True},
                "phone": {"SNED_PHONE_ACCESSKEYID": "", "SNED_PHONE_ACCESSSECRET": "", "SNED_PHONE_SIGNNAME": ""},
                "wechat": {"appID": "", "appSecret": ""},
                "wecom": {
                    "encodingAESKey": "", "secret": "", "suiteId": "", "token": "",
                    "advancedVersionId": "", "basicVersionId": "", "buyerUserId": "",
                    "cropId": "", "paySecret": "", "providerSecret": "",
                },
                "github": {"clientId": "", "secret": ""},
                "google": {"clientId": "", "secret": ""},
                "microsoft": {"clientId": "", "secret": "", "tenantId": "", "customButton": ""},
                "sms": {
                    "REGISTER": "", "RESET_PASSWORD": "", "BIND_NOTIFICATION": "",
                    "EXPIRE_SOON": "", "EXPIRED": "", "FREE_CLEAN": "",
                    "BIND_NOTIFICATION_EN": "", "EXPIRED_EN": "", "EXPIRE_SOON_EN": "",
                    "FREE_CLEAN_EN": "", "LACK_OF_POINTS": "", "LACK_OF_POINTS_EN": "",
                    "POINTS_TEN_PERCENT_REMAIN": "", "POINTS_TEN_PERCENT_REMAIN_EN": "",
                    "POINTS_THIRTY_PERCENT_REMAIN": "", "POINTS_THIRTY_PERCENT_REMAIN_EN": "",
                    "REGISTER_EN": "", "RESET_PASSWORD_EN": "",
                },
            },
            "censor": {
                "BAIDU_TEXT_CENSOR_CLIENTID": "", "BAIDU_TEXT_CENSOR_CLIENTSECRET": "",
                "customCensorURL": "",
            },
            "fastLogin": {},
            "pay": {"wx": {}, "alipay": {}, "bank": {}},
        },
    }
