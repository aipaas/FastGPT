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


# FastGPT 新版(develop-1.4.0)模型接口适配:
# 模型体系重构后,自定义模型以扁平字段存储,通过 requestUrl/requestAuth 直连 API,
# 不再需要 metadata 嵌套结构和 aiproxy 渠道。配置流程:先查询已存在,不存在则创建,存在则按需更新。

# 前端传入的 model_type_key 大小写与 FastGPT 的 type enum 不一致
# (前端用 "LLM",FastGPT 用 "llm"),统一在此归一化。
_FASTGPT_TYPE_MAP = {
    'LLM': 'llm',
    'embedding': 'embedding',
    'rerank': 'rerank',
}


def _build_model_fields(model: m.Model, model_type: str) -> dict:
    """Build flattened FastGPT model fields from AI_Builder_ENV Model row."""
    name = model.model_name or ''
    api = (model.api or '').rstrip('/')
    key = model.key or ''

    base = {
        "model": name,
        "name": name,
        "provider": "SangforAICP",
        "isActive": True,
        "isCustom": True,
        "isShared": True,
        "requestUrl": "",
        "requestAuth": key,
    }
    if model_type == 'embedding':
        base.update({
            "type": "embedding",
            "requestUrl": f"{api}/embeddings",
            "batchSize": 10,
            "defaultToken": 1000,
            "maxToken": 8192,
            "normalization": False,
        })
    elif model_type == 'rerank':
        base.update({
            "type": "rerank",
            "requestUrl": f"{api}/rerank",
            "maxToken": 3000,
        })
    else:  # llm
        base.update({
            "type": "llm",
            "requestUrl": f"{api}/chat/completions",
            "maxContext": 16384,
            "maxResponse": 16384,
            "quoteMaxToken": 16384,
        })
    return base


async def _list_models(ip: str, token: str) -> tuple[list, Optional[str]]:
    """POST /api/core/ai/model/list -> (models, error)."""
    base = f"https://{ip}:19443"
    _, out = await _run_curl(
        'curl', '-k', '-s', '--max-time', '15',
        '-X', 'POST', f'{base}/api/core/ai/model/list',
        '-H', 'Content-Type: application/json',
        '-H', f'Cookie: fastgpt_token={token}',
        '-d', json.dumps({}),
    )
    if not out.strip():
        return [], '模型列表接口无响应'
    try:
        data = json.loads(out)
        # 成功响应: {code:200, data: [...]}; 分页时 data: {list, total}
        payload = data.get('data') if isinstance(data, dict) else data
        if isinstance(payload, list):
            return payload, None
        if isinstance(payload, dict) and isinstance(payload.get('list'), list):
            return payload['list'], None
        msg = data.get('message', out[:200]) if isinstance(data, dict) else out[:200]
        return [], f"获取模型列表失败: {msg}"
    except json.JSONDecodeError:
        return [], out[:200]


async def _create_model(ip: str, token: str, fields: dict) -> Optional[str]:
    """POST /api/core/ai/model/create -> error or None."""
    base = f"https://{ip}:19443"
    _, out = await _run_curl(
        'curl', '-k', '-s', '--max-time', '15',
        '-X', 'POST', f'{base}/api/core/ai/model/create',
        '-H', 'Content-Type: application/json',
        '-H', f'Cookie: fastgpt_token={token}',
        '-d', json.dumps(fields),
    )
    if not out.strip():
        return "模型创建接口无响应"
    try:
        data = json.loads(out)
        payload = data.get('data') if isinstance(data, dict) else None
        if isinstance(payload, dict) and payload.get('id'):
            return None
        msg = data.get('message', out[:200]) if isinstance(data, dict) else out[:200]
        return f"模型创建失败: {msg}"
    except json.JSONDecodeError:
        return out[:200]


async def _update_model(ip: str, token: str, model_id: str, patch: dict) -> Optional[str]:
    """PUT /api/core/ai/model/update -> error or None."""
    base = f"https://{ip}:19443"
    body = {"id": model_id, **patch}
    _, out = await _run_curl(
        'curl', '-k', '-s', '--max-time', '15',
        '-X', 'PUT', f'{base}/api/core/ai/model/update',
        '-H', 'Content-Type: application/json',
        '-H', f'Cookie: fastgpt_token={token}',
        '-d', json.dumps(body),
    )
    if not out.strip():
        return "模型更新接口无响应"
    try:
        data = json.loads(out)
        # FastGPT jsonRes 成功响应恒为 code=200;失败返回 409(引用冲突)/500 等
        code = data.get('code') if isinstance(data, dict) else None
        if code != 200:
            msg = data.get('message', out[:200]) if isinstance(data, dict) else out[:200]
            return f"模型更新失败: code={code} msg={msg}"
        return None
    except json.JSONDecodeError:
        return out[:200]


async def _config_model(ip: str, token: str, model: m.Model, model_type: str) -> Optional[str]:
    """Config embedding/rerank/LLM: ensure model exists via requestUrl/requestAuth direct-call.

    新版 FastGPT 模型以 _id 为标识、字段扁平化。这里先查询列表做幂等:
    无同 model 名 -> 创建; 有 -> 每次幂等更新 requestUrl/requestAuth(列表接口不返回这两个字段,
    无法判断是否已配置,统一重写保证一致;update 为幂等操作,重复调用无副作用)。
    """
    model_type = _FASTGPT_TYPE_MAP.get(model_type, model_type)
    fields = _build_model_fields(model, model_type)

    models, err = await _list_models(ip, token)
    if err:
        return err

    existing = next(
        (m for m in models
         if m.get('type') == model_type and m.get('model') == fields['model']),
        None
    )

    if existing is None:
        return await _create_model(ip, token, fields)

    # 已存在:列表不含 requestUrl/requestAuth,无法比对,直接幂等更新确保与本次配置一致
    return await _update_model(ip, token, existing['id'], {
        'requestUrl': fields['requestUrl'],
        'requestAuth': fields['requestAuth'],
    })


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
