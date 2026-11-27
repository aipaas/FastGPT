import asyncio
import hashlib
import json
from typing import Any, Optional
from urllib.parse import quote
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import SessionLocal, get_db
from .. import models as m
from ..task_runner import create_task, start_callable_task

# 整表要登录：/model-probe 是“平台代跑 curl”，匿名可调等于拿平台当内网跳板
# （入参直接给 api 地址与 key）；其余端点原本已有函数级鉴权。
router = APIRouter(dependencies=[Depends(get_current_user)])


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
def fastgpt_model_config(
    body: ModelConfigRequest,
    user: dict = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """把选中的模型推到 FastGPT 环境（后台任务，结果见 RESULT 事件）。

    提交前先校验环境与管理员密码，避免用户点了按钮才发现配置不存在。"""
    ip = body.fastgpt_ip
    # 用 FastGPT 管理员(root/密码)登录换取 token,密码取环境记录的「登录信息」,
    # 无需 rootkey,各环境只需保证 login_info 填写真实的管理员密码。
    env = db.query(m.FastGPTEnv).filter(m.FastGPTEnv.env_ip == ip).first()
    if not env:
        raise HTTPException(
            status_code=400,
            detail=f"FastGPT 环境 {ip} 不存在,请先在环境信息中添加该环境",
        )
    if not (env.login_info or ""):
        raise HTTPException(
            status_code=400,
            detail=f"FastGPT 环境 {ip} 未填写登录信息(管理员密码),请先在环境信息中补充",
        )

    task_id = create_task(
        kind="model_config",
        title=f"配置模型 · {ip}",
        target=ip,
        operator=user.get("name") or "",
    )
    start_callable_task(task_id, lambda h: _model_config_job(body.model_dump(), h))
    return {"task_id": task_id}


def _model_config_job(payload: dict, handle) -> None:
    ip = payload["fastgpt_ip"]
    db = SessionLocal()
    try:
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
        handle.log("INFO", f"登录 {ip} 获取 FastGPT 令牌…")

        def get_model(mid: Optional[int]) -> Optional[m.Model]:
            if mid is None:
                return None
            return db.query(m.Model).get(mid)

        async def run() -> dict:
            # 每次配置动作都重新登录获取新 token,即时用于本次所有模型操作。
            # 刻意不做跨请求缓存 —— token 无存活窗口,天然规避会话过期问题;
            # 且模型配置属于低频手动操作,一次登录远低于 FastGPT 登录频率限制。
            token, used_password, token_err = await _get_token_with_fallback(ip, password)
            if token_err:
                raise HTTPException(status_code=500,
                                    detail=f"获取FastGPT Token失败: {token_err}")
            if used_password != password:
                # 登记口令已过期（如新 VMA 初始口令 123456 被记成 Admin@123）：
                # 兼容链试出真实口令后回写 login_info，后续链路不再走回退。
                env.login_info = used_password
                db.commit()
                handle.log("INFO",
                           f"环境 {ip} 登记口令已失效，兼容链试出真实口令并回写 login_info")

            results = []
            errors = []
            for model_type_key, model_id in [
                ('embedding', payload.get('embedding_id')),
                ('rerank', payload.get('rerank_id')),
                ('LLM', payload.get('llm_id')),
            ]:
                if model_id is None:
                    continue
                model = get_model(model_id)
                if not model:
                    errors.append(f"{model_type_key}: 模型记录不存在")
                    continue
                err, channel_id = await _config_model(ip, token, model, model_type_key)
                if err:
                    errors.append(f"{model_type_key}: {err}")
                    handle.log("WARN", f"{model_type_key}({model.model_name}) 配置失败: {err}")
                else:
                    note = _caps_note(model, _FASTGPT_TYPE_MAP.get(model_type_key, model_type_key))
                    results.append(
                        f"{model_type_key}({model.model_name}) 配置成功"
                        f"(渠道 {_channel_name(model.model_name)} #{channel_id}){note}"
                    )
                    handle.log("INFO", f"{model_type_key}({model.model_name}) 配置成功")

            if payload.get('p2t_id') is not None:
                model = get_model(payload['p2t_id'])
                if not model:
                    errors.append("p2t: 模型记录不存在")
                else:
                    err = await _config_p2t(ip, token, model)
                    if err:
                        errors.append(f"p2t: {err}")
                        handle.log("WARN", f"p2t({model.model_name}) 配置失败: {err}")
                    else:
                        results.append(f"p2t({model.model_name}) 配置成功")
                        handle.log("INFO", f"p2t({model.model_name}) 配置成功")

            if errors and not results:
                raise HTTPException(status_code=500, detail="; ".join(errors))
            return {"ok": True, "results": results, "errors": errors}

        data = asyncio.run(run())
        handle.emit({"level": "RESULT", "message": "模型配置完成", "data": data})
    finally:
        db.close()


async def _get_token_with_fallback(ip: str, password: str) -> tuple[str, str, Optional[str]]:
    """按兼容链登录取 token：登记口令优先，被拒再试初始/默认口令。

    FastGPT 管理员口令不固定：新 VMA 镜像初始是 123456，老镜像是 Admin@123，
    用户还可能改过——只试登记口令一个值会把「登记过期」误报成登录失败。
    与 tools/kb_migrate/env_api.py 的 DEFAULT_LOGIN_PASSWORDS 同口径：
    只在「账号或密码被拒」时换下一个候选，网络/协议类错误直接报错不吞。
    返回 (token, 实际可用口令, error)。
    """
    from tools.kb_migrate.env_api import DEFAULT_LOGIN_PASSWORDS

    candidates = [password] + [p for p in DEFAULT_LOGIN_PASSWORDS if p != password]
    last_err = ""
    for pwd in candidates:
        token, err = await _get_fastgpt_token(ip, pwd)
        if token:
            return token, pwd, None
        last_err = err or last_err
        if err and "账号或密码" not in err:
            # 非口令类故障（网络/协议）：换口令重试只会掩盖真实原因
            return "", pwd, err
    return "", password, last_err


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
                    f"(FastGPT root 管理员密码,初始一般是 123456,老镜像是 Admin@123)"
                )
            return '', f"FastGPT 登录失败: {data.get('message') or out[:200]}"
        return data['data']['token'], None
    except (json.JSONDecodeError, KeyError, TypeError):
        return '', out[:200]


# FastGPT(V4.17.3+)模型接口适配:
# 上游「管理员模型管理重构」(49e69c181)后又做了「成员级模型/渠道隔离 + AI Proxy」
# (6c545ea1e),模型管理 API 再次整体搬迁,并从 admin 命名空间移回 core:
#   /api/admin/settings/model/{list,detail,create,update}
#     -> /api/core/ai/model/{config,detail,create,update}?channelType=system
# 同时引入「渠道作用域」channelType(system/team),系统模型一律传 'system' 且要求 root。
# 同一重构把上游端点搬进 AI Proxy 渠道(模型的 requestUrl/requestAuth 退化为 legacy
# 直连兼容,写上会绕过渠道),平台配置改为「建渠道 + 挂渠道」,详见下方渠道注释块。
# 老的 admin/settings/model/* 已从路由表移除,实测返回 404 HTML(不是 JSON 错误信封),
# 因此模型列表这一步会直接失败——详见 changelogs/202610/20261013-*.md。
#
# 系统配置(p2t)同样搬过两次: /api/admin/routes/settings/{getConfig,updateConfig}
#   -> Pro 的 /api/proApi/admin/system/{getConfig,updateConfig}
#   -> Agent Builder BFF 的 /api/admin/system/{getConfig,updateConfig}
# 现网(平台只对 https://<ip>:19443 这类 BFF 入口发请求)只认后者: BFF 自己把
# /api/admin/* 转给 pro;/api/proApi/* 在 BFF 上没有路由, 实测 404 {"code":"NOT_FOUND"}。
# 语义始终是整文档覆盖, 详见 _config_p2t。
#
# CSRF 中间件(checkCsrf)依然生效:带 fastgpt_token Cookie 的 GET 不补
# fastgpt-web-request 头会被拦成 403 csrf_invalid,所有管理端调用都要带。

# 前端传入的 model_type_key 大小写与 FastGPT 的 type enum 不一致
# (前端用 "LLM",FastGPT 用 "llm"),统一在此归一化。
_FASTGPT_TYPE_MAP = {
    'LLM': 'llm',
    'embedding': 'embedding',
    'rerank': 'rerank',
}

# 模型/渠道作用域:系统级模型必须走 system(要求 root),与 team 私有模型区分。
_MODEL_CHANNEL_TYPE = 'system'

# 渠道的提供商协议类型(providerMetas 整数枚举:1=openai、14=anthropic、36=deepseek)。
# 平台登记的上游都是 OpenAI 兼容端点,渠道供应商固定用 OpenAI(用户确认,无需按上游细分)。
_CHANNEL_PROVIDER_OPENAI = 1
# 渠道状态:1=启用 / 2=停用。平台配置即生效,创建后立即启用。
_CHANNEL_STATUS_ENABLE = 1

# 这几种状态码在新版多指向环境侧问题而非模型配置本身,单独给出可执行的提示,
# 避免用户拿着 404/403 去排查模型名冲突。
_ADMIN_HTTP_HINT = {
    401: "登录态失效,请确认环境「登录信息」填的是该环境真实的 root 密码",
    403: "无系统管理员权限,新版模型管理要求以 root 账号登录",
    404: "接口不存在,目标环境可能不是本版本适配的 FastGPT(V4.17.3+,模型管理在 /api/core/ai/model/*)",
}


def _cap_bool(value: str) -> Optional[bool]:
    """能力列存库值(yes/no/na/unknown/空)→三态布尔;None 表示未探出不覆盖。"""
    v = (value or '').strip().lower()
    if v == 'yes':
        return True
    if v == 'no':
        return False
    return None


def _probed_config(model: m.Model, model_type: str) -> dict[str, object]:
    """把能力探测落库结果(probe_service 回填的 models 表字段)翻译成 FastGPT config 覆盖项。

    只返回确实探到的键(yes/no 或数值>0);unknown/na/未探测一律不出现——
    create 时自然退回默认值,update 时不会把环境侧已有配置冲掉。
    键名与 FastGPT OpenAPI(/core/ai/model/create|update 的 modelData.config)逐一对应:
    vision/audio/video/reasoning/reasoningEffort/functionCall/toolChoice 均为 boolean。
    """
    overrides: dict[str, object] = {}
    max_ctx = getattr(model, 'max_context', None)
    max_tok = getattr(model, 'max_tokens', None)
    if model_type == 'llm':
        if max_ctx:
            overrides['maxContext'] = int(max_ctx)
            # 引用文本预算不得超过上下文本身
            overrides['quoteMaxToken'] = min(int(max_ctx), 16384)
        if max_tok:
            overrides['maxResponse'] = int(max_tok)
        for cfg_key, attr in (
            ('vision', 'vision'),
            ('audio', 'audio'),
            ('video', 'video'),
            ('reasoning', 'reasoning'),
            ('reasoningEffort', 'reasoning_config'),
        ):
            flag = _cap_bool(getattr(model, attr, '') or '')
            if flag is not None:
                overrides[cfg_key] = flag
        # 工具调用必须同时落 toolChoice 和 functionCall 两个键:
        # 新版 FastGPT 的运行时与模型页开关只认 config.toolChoice
        # (agentLoop: toolCallMode = toolChoice ? 'toolChoice' : 'prompt';页面「支持工具调用」
        # 绑定的也是 toolChoice),functionCall 仅是老引擎/老页面的兼容位。
        # 只写 functionCall 会让模型退回 prompt 文本协议,表现为「工具调用配不上去」。
        tool_call = _cap_bool(getattr(model, 'function_call', '') or '')
        if tool_call is not None:
            overrides['functionCall'] = tool_call
            overrides['toolChoice'] = tool_call
    elif model_type == 'embedding':
        # embedding 探测侧只把上限写进 max_context(超长输入报错解析)
        if max_ctx:
            overrides['maxToken'] = int(max_ctx)
    elif model_type == 'rerank':
        # rerank 探测侧只把上限写进 max_tokens
        if max_tok:
            overrides['maxToken'] = int(max_tok)
    return overrides


def _caps_note(model: m.Model, model_type: str) -> str:
    """给配置结果消息追加「本次按探测能力自动应用了哪些参数」。"""
    o = _probed_config(model, model_type)
    if not o:
        return ''
    return "（按探测能力自动配置: " + ", ".join(f"{k}={v}" for k, v in o.items()) + "）"


def _build_model_data(model: m.Model, model_type: str) -> dict[str, Any]:
    """Build a FastGPT system model document (AIModelDocumentDataSchema) from a Model row.

    模型类型专属参数必须收进 config:新版 LLM 要求 maxContext/maxResponse/quoteMaxToken
    必填,而 embedding 要求 defaultToken/maxToken 必填,缺失会被 create 接口拒绝。
    默认值之上叠加能力探测结果(_probed_config):探到什么配什么,未探到的保持默认。

    上游地址/密钥**不再**写进 modelData:requestUrl/requestAuth 是 legacy 直连路径,
    写上会让运行时绕过 AI Proxy 渠道直接打上游(legacy/requestUrl.ts),渠道的
    路由/配额/调用日志全部失效。上游端点统一由渠道承载(_build_channel_data),
    模型只声明「模型名 + 类型 + 能力参数」,路由经渠道 models 关联完成。
    """
    name = model.model_name or ''

    base: dict[str, Any] = {
        "type": model_type,
        # 作用域显式声明为系统级:新版 create 按 scope 推导模型归属,
        # 只靠 zod 默认值也能过,但显式写出与 channelType='system' 一致,避免依赖默认值。
        "scope": "system",
        # 提供商标识只决定页面图标(avatar 由 provider 派生),不影响路由。
        # 渠道供应商固定 OpenAI(协议 type=1),模型侧同名对齐,与 testclaw-fastgpt
        # 渠道用例 build_model_data(provider='openai') 同口径。
        "provider": "openai",
        "model": name,
        "name": name,
        # create 接口不传 isActive 时默认落库为停用,必须显式开启
        "isActive": True,
    }
    if model_type == 'embedding':
        base["config"] = {
            "defaultToken": 1000,
            "maxToken": 8192,
            "weight": 0,
            "normalization": False,
            "batchSize": 10,
        }
    elif model_type == 'rerank':
        base["config"] = {"maxToken": 3000}
    else:  # llm
        base["config"] = {
            "maxContext": 16384,
            "maxResponse": 16384,
            "quoteMaxToken": 16384,
        }
    base['config'].update(_probed_config(model, model_type))
    if model_type == 'embedding':
        # defaultToken 不得超过探测到的 maxToken 上限
        base['config']['defaultToken'] = min(1000, base['config']['maxToken'])
    return base


# ---- AI Proxy 渠道(V4.17.3+「成员级模型/渠道隔离」引入的上游承载方式) ----
#
# 上游地址/密钥由渠道承载,模型经「渠道 models 列表包含该模型 model 名」与渠道关联
# (服务端没有独立的关联表:create 的 channelIds / updateChannels 都只是把模型名
# 写进渠道 models,见 service/core/ai/model/channel/binding.ts)。因此配置一个模型 =
# 1) upsert 一条承载它的渠道;2) 写模型文档(create 带 channelIds / update 后
# updateChannels 显式补链,两步幂等)。
# 渠道名在系统作用域内唯一(重名创建会被拒 channelNameConflict),故按模型名派生
# 稳定渠道名做 upsert,重复配置不会堆出重复渠道。

def _channel_name(model_name: str) -> str:
    """按模型名派生稳定渠道名(upsert 的定位键,系统作用域内唯一)。"""
    return f"模型配置-{model_name}"


def _build_channel_data(model: m.Model) -> dict[str, Any]:
    """把 Model 行翻译成渠道请求体(AIProxy ChannelConfig,不含 channelType)。

    models 必须与模型文档的 model 字段一致(「渠道服务的上游模型名(与模型 model
    字段匹配)」),渠道就是靠这个名字把调用路由到 base_url + key 的上游。
    """
    name = model.model_name or ''
    return {
        "name": _channel_name(name),
        "type": _CHANNEL_PROVIDER_OPENAI,
        "key": model.key or '',
        "base_url": (model.api or '').rstrip('/'),
        "models": [name],
        "status": _CHANNEL_STATUS_ENABLE,
    }


async def _find_channel(
    ip: str, token: str, channel_name: str
) -> tuple[Optional[dict[str, Any]], Optional[str]]:
    """按渠道名精确查系统渠道,返回 (渠道条目, None) 或 (None, 错误);未命中 (None, None)。

    列表接口的 search 是模糊匹配(名称、模型等),须再按名字精确过滤;
    服务端只保证渠道名唯一,不保证模糊搜索只命中一条。
    """
    payload, err = await _admin_request(
        ip, token, 'GET',
        f'/api/core/ai/model/channel/list?channelType={_MODEL_CHANNEL_TYPE}'
        f'&search={quote(channel_name)}&pageNum=1&pageSize=100',
    )
    if err:
        return None, f"获取渠道列表失败: {err}"

    items = (payload or {}).get('list')
    if not isinstance(items, list):
        return None, "获取渠道列表失败: 响应缺少 list 字段"

    return next(
        (c for c in items if isinstance(c, dict) and c.get('name') == channel_name),
        None,
    ), None


async def _ensure_channel(
    ip: str, token: str, model: m.Model
) -> tuple[Optional[Any], Optional[str]]:
    """确保 Model 行对应的系统渠道存在且上游配置一致,返回 (channel_id, 错误)。

    命中已有渠道 → update(base_url/key/models 随模型行变化,支持改地址、轮换密钥);
    未命中 → create。渠道 update 是 patch 语义(未提供的字段保持不变),这里把
    平台管理的字段全部显式下发,保证重复配置收敛到同一状态(幂等)。
    """
    channel_data = _build_channel_data(model)
    name = channel_data['name']
    existing, err = await _find_channel(ip, token, name)
    if err:
        return None, err

    if existing is None:
        payload, err = await _admin_request(
            ip, token, 'POST', '/api/core/ai/model/channel/create',
            {**channel_data, 'channelType': _MODEL_CHANNEL_TYPE},
        )
        if err:
            return None, f"渠道创建失败: {err}"
        channel_id = (payload or {}).get('id')
        if channel_id is None:
            return None, "渠道创建失败: 响应缺少渠道 ID"
        return channel_id, None

    channel_id = existing.get('id')
    if channel_id is None:
        return None, "渠道已存在但列表未返回 id,无法更新"
    _, err = await _admin_request(
        ip, token, 'PUT', '/api/core/ai/model/channel/update',
        {**channel_data, 'id': channel_id, 'channelType': _MODEL_CHANNEL_TYPE},
    )
    if err:
        return None, f"渠道更新失败: {err}"
    return channel_id, None


async def _link_model_channel(
    ip: str, token: str, model_id: str, channel_id: Any
) -> Optional[str]:
    """把渠道显式关联到模型(POST /api/core/ai/model/updateChannels,已关联时服务端忽略,幂等)。

    与 create 时的 channelIds 同一语义(把模型名写进渠道 models);
    增量式 add,不动模型已关联的其他渠道。
    """
    _, err = await _admin_request(
        ip, token, 'POST', '/api/core/ai/model/updateChannels',
        {
            'modelId': model_id,
            'channelType': _MODEL_CHANNEL_TYPE,
            'addChannelIds': [channel_id],
        },
    )
    return f"渠道关联失败: {err}" if err else None


async def _admin_call(
    ip: str, token: str, method: str, path: str, body: Optional[dict[str, Any]] = None
) -> tuple[Optional[dict[str, Any]], int, Optional[str]]:
    """调用 FastGPT 管理员接口,返回 (data, HTTP 状态码, 错误描述)。

    状态码单独回传是给「需要按路由是否存在决定下一步」的调用方用的(系统配置新旧前缀
    探测);多数调用方只需 data/err,用 _admin_request 即可。
    """
    cmd = [
        'curl', '-k', '-s', '--max-time', '20',
        # 业务错误与路由缺失都靠状态码区分,单独取出来拼可执行的提示
        '-w', '\n__HTTP__%{http_code}',
        '-X', method, f'https://{ip}:19443{path}',
        '-H', 'Content-Type: application/json',
        '-H', f'Cookie: fastgpt_token={token}',
        # 新版 CSRF 中间件会拦截「带 fastgpt_token Cookie 且无 rootkey/Authorization」的
        # GET 请求,直接回 403 csrf_invalid(Missing fastgpt-web-request header)。list/detail
        # 正好是这个形状,不补标记则模型配置在第一步查列表就失败。
        # 服务端只校验该头是「非空字符串」,值取 FastGPT 前端同名常量(FASTGPT_WEB_REQUEST_VALUE)。
        '-H', 'fastgpt-web-request: 1',
    ]
    if body is not None:
        cmd += ['-d', json.dumps(body)]

    _, stdout = await _run_curl(*cmd)
    out, _, status_text = stdout.rpartition('__HTTP__')
    out = out.strip()
    status = int(status_text) if status_text.strip().isdigit() else 0

    if not out:
        return None, status, f"接口无响应(HTTP {status})"

    try:
        data = json.loads(out)
    except json.JSONDecodeError:
        data = None

    if isinstance(data, dict) and data.get('code') == 200:
        return data.get('data'), status, None

    if isinstance(data, dict):
        msg = data.get('message') or data.get('statusText')
        if not msg and data.get('zodError'):
            msg = json.dumps(data['zodError'], ensure_ascii=False)[:200]
        if msg:
            hint = _ADMIN_HTTP_HINT.get(status)
            return None, status, f"{hint}({msg})" if hint else str(msg)

    return None, status, _ADMIN_HTTP_HINT.get(status, f"HTTP {status}: {out[:200]}")


async def _admin_request(
    ip: str, token: str, method: str, path: str, body: Optional[dict[str, Any]] = None
) -> tuple[Optional[dict[str, Any]], Optional[str]]:
    """调用 FastGPT 管理员接口,统一处理 code/statusText 响应信封。

    成功返回 (data, None),失败返回 (None, 错误描述)。
    """
    data, _status, err = await _admin_call(ip, token, method, path, body)
    return data, err


async def _find_model(
    ip: str, token: str, model_type: str, model_name: str
) -> tuple[Optional[dict[str, Any]], Optional[str]]:
    """按 type + model 名查已存在的系统模型,返回 (列表项, None) 或 (None, 错误)。

    未命中时两者皆为 None。注意列表接口会脱敏 requestUrl/requestAuth,该结果只能
    用于判断存在性与取 modelId,不能回写给 update。
    """
    payload, err = await _admin_request(
        ip, token, 'GET', f'/api/core/ai/model/config?channelType={_MODEL_CHANNEL_TYPE}'
    )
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


async def _create_model(
    ip: str, token: str, model_data: dict[str, Any], channel_id: Any
) -> Optional[str]:
    """POST /api/core/ai/model/create -> error or None.

    channelIds 随创建一并关联渠道(服务端把模型名写进渠道 models,幂等)。
    渠道 ID 统一转字符串提交:实测契约是字符串数组,而渠道列表/create 返回的 id
    是整数(与 testclaw-fastgpt 用例封装 create_model 的处理一致;zod coerce 两种都收)。
    """
    _, err = await _admin_request(
        ip, token, 'POST', '/api/core/ai/model/create',
        {
            'modelData': model_data,
            'channelType': _MODEL_CHANNEL_TYPE,
            'channelIds': [str(channel_id)],
        },
    )
    return f"模型创建失败: {err}" if err else None


async def _update_model(
    ip: str, token: str, model_id: str, model_data: dict[str, Any]
) -> Optional[str]:
    """PUT /api/core/ai/model/update -> error or None."""
    _, err = await _admin_request(
        ip, token, 'PUT', '/api/core/ai/model/update',
        {
            'modelId': model_id,
            'modelData': model_data,
            'channelType': _MODEL_CHANNEL_TYPE,
        },
    )
    return f"模型更新失败: {err}" if err else None


async def _config_model(
    ip: str, token: str, model: m.Model, model_type: str
) -> tuple[Optional[str], Optional[Any]]:
    """Config embedding/rerank/LLM:走渠道逻辑 —— 渠道承载上游,模型挂渠道。

    流程:
      1. 按 type + model 查已有系统模型(第一跳兼做版本/登录态探路,失败即止损,
         不会先在环境里留下半截渠道);
      2. 渠道按名字 upsert(_ensure_channel:base_url/key/models=[模型名]);
      3. 模型不存在 → create 并以 channelIds 关联渠道;已存在 → detail 合并 update
         后 updateChannels 显式补链(幂等)。

    成功返回 (None, channel_id);失败返回 (错误, None)。

    update 的 modelData 是整个文档:服务端对 config 做整体 $set 替换,未回传的子键会被丢弃
    (内置 LLM 的 config 有 11 个键,本函数只产出 3 个);同时 requestUrl/requestAuth 等可选
    字段缺失时会被 $unset 清除。而列表接口把 requestUrl/requestAuth 脱敏成 null,拿列表项
    回写必然清空配置。因此已存在时先取 detail(未脱敏的完整快照)再合并覆盖。
    requestUrl/requestAuth 从合并结果里**剔除**:旧配置可能带直连字段,回传会保留
    legacy 直连、继续绕过渠道;剔除即 $unset,强制路由收敛到渠道。
    """
    model_type = _FASTGPT_TYPE_MAP.get(model_type, model_type)
    model_data = _build_model_data(model, model_type)

    existing, err = await _find_model(ip, token, model_type, model_data['model'])
    if err:
        return err, None

    channel_id, err = await _ensure_channel(ip, token, model)
    if err:
        return err, None

    if existing is None:
        err = await _create_model(ip, token, model_data, channel_id)
        return (err, None) if err else (None, channel_id)

    model_id = existing.get('modelId')
    if not model_id:
        return "模型已存在但列表未返回 modelId,无法更新", None

    detail, err = await _admin_request(
        ip, token, 'GET',
        f'/api/core/ai/model/detail?modelId={model_id}&channelType={_MODEL_CHANNEL_TYPE}',
    )
    if err:
        return f"读取模型详情失败: {err}", None

    # detail 的 data 形状随版本而异:一种直接把模型对象放在 data 上,另一种包一层
    # {model, channels}(当前版本实测为后者)。模型对象自身也有个叫 model 的字符串
    # 字段(模型名),所以用「data.model 是否为对象」来区分,避免把模型名当成配置。
    current = detail if isinstance(detail, dict) else {}
    if isinstance(current.get('model'), dict):
        current = current['model']

    if not current.get('type'):
        return "读取模型详情失败: 响应缺少模型字段", None

    # detail 返回的是运行时快照,带 modelId/avatar 两个 update schema 不认识的字段
    # (update 的 schema 是「各类型文档 omit({tmbId, teamId})」,zod 对象默认 strip,
    # 多传不报错但会留下无谓噪音,这里显式剔除保持负载干净)。
    # model 一并剔除:模型名由 modelId 定位,重命名不是本函数职责(传回同名也无意义)。
    # requestUrl/requestAuth 剔除即 $unset 旧直连配置(见函数 docstring)。
    merged = {
        k: v for k, v in current.items()
        if k not in ('modelId', 'avatar', 'model', 'requestUrl', 'requestAuth')
    }
    merged.update({'isActive': True})
    # 能力探测参数覆盖 detail 里的既有 config：config 是整体 $set，
    # 不叠加则探测到的工具调用(toolChoice/functionCall)/视觉/思考等能力位永远进不去
    # （未探测的键保持原值）。
    overrides = _probed_config(model, model_type)
    if overrides:
        cfg = merged.get('config')
        base_cfg: dict[str, Any] = cfg if isinstance(cfg, dict) else {}
        merged['config'] = {**base_cfg, **overrides}
    err = await _update_model(ip, token, model_id, merged)
    if err:
        return err, None
    err = await _link_model_channel(ip, token, model_id, channel_id)
    return (err, None) if err else (None, channel_id)


def _merge_p2t_config(current: dict[str, Any], api: str, key: str) -> Optional[dict[str, Any]]:
    """把 p2t 的 url/key 合并进 getConfig 读到的整份系统配置。

    updateConfig 是**整文档覆盖**:写什么就存什么(服务端 MongoSystemConfigs.create
    插入新版本),所以必须原样回传其余字段,只动 fastgpt.systemEnv.customPdfParse 的
    两个子键。契约变了(两个顶层键都不在)时返回 None 而不是拿空对象去覆盖,
    避免把整个环境的系统配置冲成空。
    """
    if 'fastgpt' not in current and 'fastgptPro' not in current:
        return None

    fastgpt = current.get('fastgpt')
    if not isinstance(fastgpt, dict):
        fastgpt = {}
    current['fastgpt'] = fastgpt
    if not isinstance(current.get('fastgptPro'), dict):
        current['fastgptPro'] = {}

    # 服务端 beforeUpdateConfig 会直接读写 fastgpt.feConfigs.sso,
    # 缺了这个键会在写入侧抛异常,这里补一个空对象兜底(其余键原样保留)。
    if not isinstance(fastgpt.get('feConfigs'), dict):
        fastgpt['feConfigs'] = {}

    system_env = fastgpt.setdefault('systemEnv', {})
    if not isinstance(system_env, dict):
        system_env = {}
        fastgpt['systemEnv'] = system_env

    # 只覆盖 customPdfParse 的 url/key,其余子键(含未识别的)原样保留
    pdf = system_env.get('customPdfParse')
    if not isinstance(pdf, dict):
        pdf = {}
    pdf['url'] = api
    pdf['key'] = key
    system_env['customPdfParse'] = pdf
    return current


# 系统配置(整文档)读写前缀按部署形态不同,顺序即优先级:
#   /api/admin/system/*        —— SANGFOR Agent Builder BFF(平台现网形态):BFF 把
#                                 /api/admin/* 转给 pro;旧前缀在 BFF 上没有路由,
#                                 实测返回 404 {"code":"NOT_FOUND"}
#   /api/proApi/admin/system/* —— 纯 FastGPT 主应用形态:app 的 proApi 兜底转发给 pro
_SYSTEM_CONFIG_BASES = ('/api/admin/system', '/api/proApi/admin/system')


async def _read_system_config(
    ip: str, token: str
) -> tuple[Optional[str], Optional[dict[str, Any]], Optional[str]]:
    """按前缀优先级读系统配置,返回 (命中的前缀, 配置, 错误)。

    只有「路由不存在」(404/405) 才换前缀重试:鉴权/网络失败换前缀也一样失败,
    早报错比连打两次更有用。
    """
    errors: list[str] = []
    for base in _SYSTEM_CONFIG_BASES:
        current, status, err = await _admin_call(ip, token, 'GET', f'{base}/getConfig')
        if err is None:
            return base, current, None
        errors.append(f'{base}: {err}')
        if status not in (404, 405):
            break
    return None, None, '；'.join(errors)


async def _config_p2t(ip: str, token: str, model: m.Model) -> Optional[str]:
    """Config p2t: 把模型的 url/key 写进系统配置的 systemEnv.customPdfParse。

    版本适配:系统配置接口搬过两次(/api/admin/routes/settings/* -> Pro 的
    /api/proApi/admin/system/* -> Agent Builder BFF 的 /api/admin/system/*)。语义始终是
    **整文档覆盖**——直接回传本地模板会把该环境其余 feConfigs/systemEnv 配置一并冲掉。
    因此必须「先读全量再合并」,与 _config_model 的 detail->合并->update 同理;
    写入沿用读取成功的前缀,不让读写两处各猜一次。
    """
    base, current, err = await _read_system_config(ip, token)
    if err:
        # 系统配置接口有产品授权门限：未激活一律回「系统未激活」。此时不是接口/网络问题，
        # 换前缀重试也没用，直接把出路写进提示（先授权再补配 p2t）。
        hint = ""
        if "系统未激活" in err:
            hint = "（环境未激活产品授权，系统配置接口被拦；请先完成授权再配置 p2t）"
        return f"读取系统配置失败: {err}{hint}"
    if not isinstance(current, dict):
        return "读取系统配置失败: 响应格式异常"

    merged = _merge_p2t_config(current, str(model.api or ''), str(model.key or ''))
    if merged is None:
        return "读取系统配置失败: 响应未包含 fastgpt/fastgptPro,接口契约可能已变更"

    _, err = await _admin_request(ip, token, 'POST', f'{base}/updateConfig', merged)
    return f"p2t 配置更新失败: {err}" if err else None

