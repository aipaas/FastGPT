# -*- coding: utf-8 -*-
"""tools/sysd.py：重活 / 常驻进程的 systemd --user 隔离参数构造。

真正拉起 transient unit 需要 systemd 会话，这里只验证「不可用时静默回落」和
「可用时命令行形状正确」——线上行为由 155 的实测日志兜底。
"""
from tools import sysd


class TestAvailability:
    def test_disabled_by_env(self, monkeypatch):
        monkeypatch.setattr(sysd, "_PROBE_RESULT", None)
        monkeypatch.setenv("AI_BUILDER_NO_SYSD", "1")
        try:
            assert sysd.available() is False
        finally:
            monkeypatch.setattr(sysd, "_PROBE_RESULT", None)

    def test_commands_return_none_when_unavailable(self, monkeypatch):
        monkeypatch.setattr(sysd, "available", lambda: False)
        assert sysd.scope_command("kb-x", ["/bin/true"]) is None
        assert sysd.service_command("mk-x", ["/bin/true"]) is None


class TestCommandShape:
    def test_scope_command(self, monkeypatch):
        monkeypatch.setattr(sysd, "available", lambda: True)
        argv = sysd.scope_command(
            "kb-analyze-abc", ["node", "cli.js"],
            memory_max_mb=8192, swap_max_mb=0, part_of="ai-builder-env.service",
        )
        assert argv[:5] == ["systemd-run", "--user", "--scope", "--quiet", "--collect"]
        assert "--unit=kb-analyze-abc" in argv
        assert "--property=MemoryMax=8192M" in argv
        assert "--property=MemorySwapMax=0M" in argv
        assert "--property=PartOf=ai-builder-env.service" in argv
        assert argv[-3:] == ["--", "node", "cli.js"]

    def test_scope_command_without_limits(self, monkeypatch):
        monkeypatch.setattr(sysd, "available", lambda: True)
        argv = sysd.scope_command("kb-analyze-x", ["node"])
        assert not any(a.startswith("--property=MemoryMax") for a in argv)
        assert not any(a.startswith("--property=PartOf") for a in argv)

    def test_service_command_logs_append(self, monkeypatch):
        monkeypatch.setattr(sysd, "available", lambda: True)
        argv = sysd.service_command(
            "mkfile-1", ["python", "server.py"],
            cwd="/opt/x", log_path="/var/log/mock.log", memory_max_mb=1024,
        )
        assert "--property=Type=simple" in argv
        assert "--property=WorkingDirectory=/opt/x" in argv
        assert "--property=StandardOutput=append:/var/log/mock.log" in argv
        assert "--property=StandardError=append:/var/log/mock.log" in argv
        assert "--property=MemoryMax=1024M" in argv
        assert argv[-3:] == ["--", "python", "server.py"]


class TestUnitRef:
    def test_unit_ref_keeps_suffix(self):
        assert sysd._unit_ref("kb-x", "scope") == "kb-x.scope"
        assert sysd._unit_ref("kb-x", "service") == "kb-x.service"
        assert sysd._unit_ref("kb-x.service", "scope") == "kb-x.service"
