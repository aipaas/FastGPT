# -*- coding: utf-8 -*-
"""SSE 泵（app/sse_stream.py）：长任务日志流的收尾语义。"""
import asyncio

from app.sse_stream import sse_events


async def _collect(gen, ended=None):
    frames = []
    async for frame in sse_events(None, gen, on_end=(ended.append if ended is not None else None)):
        frames.append(frame)
    return frames


def test_drains_events_after_end():
    """END 只是结论，不是流的终点。

    2026-11 回归：旧实现见到 END 立刻 break，但 END 之后还有尾部动作
    （Bello 部署要登记 FastGPT 资源），结果登记被生成器 close 打断，接口却报成功。
    """
    def gen():
        yield {"level": "INFO", "message": "before"}
        yield {"level": "END", "code": 0}
        yield {"level": "INFO", "message": "after-end"}

    ended = []
    frames = asyncio.run(_collect(gen(), ended))

    text = "".join(frames)
    assert "before" in text and "after-end" in text
    assert ended == [0]


def test_generator_exception_becomes_error_frame():
    def gen():
        yield {"level": "INFO", "message": "start"}
        raise RuntimeError("boom")

    ended = []
    frames = asyncio.run(_collect(gen(), ended))
    assert any('"level": "ERROR"' in f and "boom" in f for f in frames)
    assert ended == [None]


def test_end_code_reported_when_generator_stops_early():
    def gen():
        yield {"level": "END", "code": 1}

    ended = []
    asyncio.run(_collect(gen(), ended))
    assert ended == [1]
