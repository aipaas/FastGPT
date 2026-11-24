"""把同步生成器包装成 SSE 流（升级/部署类长任务共用）。

同一段「run_in_executor 取下一事件 + keepalive + 断连收尾」过去在 deploy.py 里写了两份、
auto_update.py 里又一份，任何一处改超时/收尾都得改三遍。这里只留一份。
"""
from __future__ import annotations

import asyncio
import json
from typing import AsyncIterator, Callable, Generator, Optional

from fastapi import Request

# 单个远程步骤（ctr pull / helm）可能几分钟没有任何输出：不发字节的话，中间的代理或
# 公司 NAT 会把连接当成空闲而重置（约 5 分钟 → 浏览器报 network error）。
# 必须明显小于链路上最短的 idle 超时；代价约等于 0。
SSE_KEEPALIVE_SECONDS = 20


async def sse_events(request: Optional[Request], gen: Generator[dict, None, None],
                     *, on_end: Optional[Callable[[Optional[int]], None]] = None,
                     keepalive: int = SSE_KEEPALIVE_SECONDS) -> AsyncIterator[str]:
    """消费同步生成器并产出 SSE 帧。

    - 生成器在 executor 线程里推进（其中可能有阻塞的 SSH/Bello 调用）；
    - 超过 `keepalive` 秒没有事件时发 `: keepalive` 注释帧；
    - 收到 `level=END` 只记录结论（END.code，0=成功），**不提前终止**：END 之后生成器
      可能还有尾部工作（例如 Bello 部署在「部署完成」之后才登记 FastGPT 资源）。
      流一直消费到生成器自然结束；最后一个 END 的 code 就是本次结论。
    - 客户端断连时跳出循环，仍会在 finally 里等掉在途的 next()、close 生成器（释放环境锁等），
      并把 END.code 交给 `on_end` 回调（在 executor 里跑，回调里可以做数据库回写）。
    """
    loop = asyncio.get_running_loop()

    def _next():
        try:
            return next(gen)
        except StopIteration:
            return None
        except Exception as exc:  # 生成器里的异常也要变成一条日志，而不是断流
            return {"level": "ERROR", "message": f"生成器异常: {exc}"}

    end_code: Optional[int] = None
    # 在途的 next()：超时后必须复用同一个 future，否则会在同一个生成器上并发推进
    pending: Optional[asyncio.Future] = None
    try:
        while True:
            if request is not None and await request.is_disconnected():
                break
            if pending is None:
                pending = loop.run_in_executor(None, _next)
            try:
                # shield：keepalive 超时不能取消已在线程里跑的 next()
                event = await asyncio.wait_for(asyncio.shield(pending), timeout=keepalive)
            except asyncio.TimeoutError:
                yield ": keepalive\n\n"
                continue
            pending = None
            if event is None:
                break
            if event.get("level") == "END":
                end_code = event.get("code")
            yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
    finally:
        # 断连时可能还有一次 next() 卡在 executor 里；先等掉再 close，否则 close() 会在
        # 生成器「执行中」抛 generator already executing，锁/资源就没人释放了。
        if pending is not None:
            try:
                await asyncio.wait_for(asyncio.shield(pending), timeout=5)
            except (asyncio.TimeoutError, asyncio.CancelledError):
                pass
            except Exception:
                pass
        close = getattr(gen, "close", None)
        if callable(close):
            try:
                await loop.run_in_executor(None, close)
            except Exception:
                pass
        if on_end is not None:
            try:
                await loop.run_in_executor(None, on_end, end_code)
            except Exception:
                pass


def sse_response(it) -> "object":
    """StreamingResponse 的统一头部（Content-Type/Cache-Control/Connection）。"""
    from fastapi.responses import StreamingResponse

    return StreamingResponse(
        it,
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )


__all__ = ["SSE_KEEPALIVE_SECONDS", "sse_events", "sse_response"]
