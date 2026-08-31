# -*- coding: utf-8 -*-
"""prometheus_client 纯标准库兼容实现（内网离线环境专用）

实现 apisix_exporter.py 所需的 API 子集：
  - Counter/Gauge/Histogram(name, doc, labelnames, registry=REGISTRY)
  - .labels(**kw).set(v) / .labels(**kw).inc(v) / .labels(**kw)._value.set(v)
  - .clear()（清除全部样本，用于让已失效 series 从抓取响应消失）
  - CollectorRegistry().register(m) / generate_latest(registry)
  - CONTENT_TYPE_LATEST
不依赖任何第三方包，可直接放在脚本同目录（sys.path[0]）被 import。
"""
import re

CONTENT_TYPE_LATEST = 'text/plain; version=0.0.4; charset=utf-8'

_ESCAPE_RE = re.compile(r'([\\"])')
_NEWLINE_RE = re.compile(r'\n')


def _escape_label_value(v):
    s = str(v)
    s = _ESCAPE_RE.sub(r'\\\1', s)
    return _NEWLINE_RE.sub(r'\\n', s)


class _LabelValue(object):
    """数值容器：兼容 ._value.set(v) 与直接 .set(v) 两种调用方式"""

    def __init__(self):
        self.val = 0.0

    def set(self, v):
        self.val = float(v)

    def inc(self, v=1.0):
        self.val += float(v)


class _LabelsProxy(object):
    """labels() 返回的代理：持有 (metric, values)，把操作转发到对应样本"""

    def __init__(self, metric, values):
        self._metric = metric
        self._values = values

    @property
    def _value(self):
        return self._metric._samples[self._values]

    def set(self, v):
        self._metric._samples[self._values].set(v)

    def inc(self, v=1.0):
        self._metric._samples[self._values].inc(v)


class _MetricBase(object):
    _type = 'gauge'

    def __init__(self, name, documentation, labelnames=(), registry=None):
        self.name = name
        self.documentation = documentation or ''
        self.labelnames = list(labelnames)
        self._samples = {}  # tuple(values) -> _LabelValue
        if registry is not None:
            registry.register(self)

    def labels(self, **labelvalues):
        values = tuple(labelvalues.get(n, '') for n in self.labelnames)
        if values not in self._samples:
            self._samples[values] = _LabelValue()
        return _LabelsProxy(self, values)

    def clear(self):
        self._samples.clear()

    def _render_lines(self):
        lines = ['# HELP {} {}'.format(self.name, self.documentation),
                 '# TYPE {} {}'.format(self.name, self._type)]
        for values, lv in self._samples.items():
            if self.labelnames:
                labels = ','.join('{}="{}"'.format(n, _escape_label_value(v))
                                  for n, v in zip(self.labelnames, values))
                lines.append('{}{{{}}} {}'.format(self.name, labels, lv.val))
            else:
                lines.append('{} {}'.format(self.name, lv.val))
        return lines


class Counter(_MetricBase):
    _type = 'counter'


class Gauge(_MetricBase):
    _type = 'gauge'


class Histogram(_MetricBase):
    """简化实现：exporter 仅 import 未实例化，提供占位即可"""

    _type = 'histogram'


class CollectorRegistry(object):
    def __init__(self):
        self._metrics = []

    def register(self, metric):
        if metric not in self._metrics:
            self._metrics.append(metric)


def generate_latest(registry):
    lines = []
    for m in registry._metrics:
        lines.extend(m._render_lines())
    return ('\n'.join(lines) + '\n').encode('utf-8')
