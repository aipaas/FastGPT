import asyncio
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

    # Obtain token once; all subsequent calls reuse it
    token, token_err = await _get_fastgpt_token(ip)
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


async def _get_fastgpt_token(ip: str) -> tuple[str, Optional[str]]:
    """Obtain fastgpt_token via adminGenerateToken. Returns (token, error)."""
    base = f"https://{ip}:19443"
    _, out = await _run_curl(
        'curl', '-k', '-s', '--max-time', '15',
        '-X', 'POST', f'{base}/api/support/user/account/adminGenerateToken',
        '-H', 'Content-Type: application/json',
        '-H', 'rootkey: sk-fastgpt-7d2f8e4a1b9c3f5d6e0a2b4c8d1f3e5a',
        '-d', json.dumps({"username": "root"}),
    )
    if not out.strip():
        return '', '接口无响应'
    try:
        token = json.loads(out)['data']['token']
        return token, None
    except Exception:
        return '', out[:200]


async def _config_model(ip: str, token: str, model: m.Model, model_type: str) -> Optional[str]:
    """Config embedding/rerank/LLM via PUT model update + POST create channel."""
    name = model.model_name
    api = model.api or ''
    key = model.key or ''
    base = f"https://{ip}:19443"

    if model_type == 'embedding':
        metadata = {
            "provider": "SangforAICP", "model": name, "name": name,
            "type": "embedding", "defaultToken": 1000, "maxToken": 8192,
            "charsPointsPrice": 0, "inputPrice": "", "outputPrice": "",
            "isActive": True, "isDefault": False,
            "isDefaultDatasetTextModel": False, "isDefaultDatasetImageModel": False,
            "requestUrl": "", "requestAuth": "", "normalization": False,
            "batchSize": 1, "avatar": "", "isCustom": False,
        }
    elif model_type == 'rerank':
        metadata = {
            "provider": "SangforAICP", "model": name, "name": name,
            "type": "rerank", "charsPointsPrice": 0, "inputPrice": "", "outputPrice": "",
            "isActive": True, "isDefault": False,
            "isDefaultDatasetTextModel": False, "isDefaultDatasetImageModel": False,
            "requestUrl": "", "requestAuth": "", "avatar": "model/huggingface", "isCustom": True,
        }
    else:  # LLM
        metadata = {
            "model": name, "name": name, "charsPointsPrice": 0,
            "inputPrice": "", "outputPrice": "", "isActive": True, "isDefault": False,
            "isDefaultDatasetTextModel": False, "isDefaultDatasetImageModel": False,
            "type": "llm", "requestUrl": "", "requestAuth": "",
            "showTopP": False, "showStopSign": False, "toolChoice": True, "vision": False,
            "reasoning": True, "censor": True, "datasetProcess": True,
            "usedInClassify": True, "usedInExtractFields": True, "usedInToolCall": True,
            "useInEvaluation": True, "defaultSystemChatPrompt": "",
            "maxContext": 16384, "quoteMaxToken": 16384, "maxResponse": 16384,
            "maxTemperature": "", "provider": "SangforAICP", "isCustom": True,
        }

    # Call 1: PUT model update
    _, out1 = await _run_curl(
        'curl', '-k', '-s', '--max-time', '15',
        '-X', 'PUT', f'{base}/api/core/ai/model/update',
        '-H', 'Content-Type: application/json',
        '-H', f'Cookie: fastgpt_token={token}',
        '-d', json.dumps({"model": name, "metadata": metadata}),
    )
    if not out1.strip():
        return "模型更新接口无响应"
    try:
        r1 = json.loads(out1)
        if r1.get('code') not in (200, None) and r1.get('code') is not None:
            return f"模型更新失败: code={r1.get('code')} msg={r1.get('message', out1[:200])}"
    except json.JSONDecodeError:
        pass

    # Call 2: POST create channel
    channel_body = {
        "type": 50, "name": name, "base_url": api,
        "models": [name], "model_mapping": {}, "key": key, "priority": 1,
    }
    _, out2 = await _run_curl(
        'curl', '-k', '-s', '--max-time', '15',
        '-X', 'POST', f'{base}/api/aiproxy/api/createChannel',
        '-H', 'Content-Type: application/json',
        '-H', f'Cookie: fastgpt_token={token}',
        '-d', json.dumps(channel_body),
    )
    if not out2.strip():
        return "渠道创建接口无响应"
    try:
        r2 = json.loads(out2)
        if r2.get('success') is False or (r2.get('code') not in (200, None) and r2.get('code') is not None):
            return f"渠道创建失败: {r2.get('message', out2[:300])}"
    except json.JSONDecodeError:
        pass

    return None


async def _config_p2t(ip: str, token: str, model: m.Model) -> Optional[str]:
    """Config p2t: create channel + update config."""
    api = model.api or ''
    key = model.key or ''
    name = model.model_name
    base = f"https://{ip}:19443"

    # Step 1: create channel
    channel_body = {
        "type": 48, "name": name, "base_url": api,
        "models": [name], "model_mapping": {}, "key": key, "priority": 1,
    }
    _, out_ch = await _run_curl(
        'curl', '-k', '-s', '--max-time', '15',
        '-X', 'POST', f'{base}/api/aiproxy/api/createChannel',
        '-H', 'Content-Type: application/json',
        '-H', f'Cookie: fastgpt_token={token}',
        '-d', json.dumps(channel_body),
    )
    if not out_ch.strip():
        return "渠道创建接口无响应"

    # Step 2: update config with p2t url/key
    config_body = _build_p2t_config(api, key)
    _, out_cfg = await _run_curl(
        'curl', '-k', '-s', '--max-time', '15',
        '-X', 'POST', f'https://{ip}:29443/api/admin/routes/settings/updateConfig',
        '-H', 'Content-Type: application/json',
        '-H', f'Cookie: fastgpt_token={token}',
        '-d', json.dumps(config_body),
    )
    if not out_cfg.strip():
        return "配置更新接口无响应"

    return None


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
