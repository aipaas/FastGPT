"""代码知识库（GitNexus 索引）可选仓库目录。

作为"创建同步任务"对话框的仓库下拉来源：仅提供 name + git remote + 默认分支，
不自动落库为 KBRepoConfig 行。用户选中某仓 + 分支后才创建对应同步任务。

remote 均为 SSH 地址，运行机需配好对应 git SSH 凭据（见部署前置假设）。
"""

from __future__ import annotations

# 每项：name（唯一标识，落库为 KBRepoConfig.name）、remote（git clone 地址）、default_branch
KB_REPO_CATALOG: list[dict] = [
    {"name": "agent-builder", "remote": "git@git.sangfor.com:aipaas/apps/agent-builder.git", "default_branch": "main"},
    {"name": "fastgpt-chart", "remote": "git@mq.code.sangfor.org:AI-PaaS/fastgpt-chart.git", "default_branch": "main"},
    {"name": "fastgpt-plugin", "remote": "git@mq.code.sangfor.org:AI-PaaS/fastgpt-plugin.git", "default_branch": "main"},
    {"name": "pdf2text", "remote": "git@mq.code.sangfor.org:AI-PaaS/pdf2text.git", "default_branch": "main"},
    {"name": "diting", "remote": "git@mq.code.sangfor.org:AI-PaaS/diting.git", "default_branch": "main"},
    {"name": "aipaas-sft", "remote": "git@mq.code.sangfor.org:AI-PaaS/aipaas-sft.git", "default_branch": "main"},
    {"name": "dative", "remote": "git@mq.code.sangfor.org:AI-PaaS/dative.git", "default_branch": "main"},
    {"name": "fastgpt-deploy", "remote": "git@mq.code.sangfor.org:AI-PaaS/fastgpt-deploy.git", "default_branch": "main"},
    {"name": "fastgpt-upgrade", "remote": "git@mq.code.sangfor.org:AI-PaaS/fastgpt-upgrade.git", "default_branch": "main"},
    {"name": "file-parse", "remote": "git@mq.code.sangfor.org:AI-PaaS/file-parse.git", "default_branch": "main"},
]


def catalog_items() -> list[dict]:
    """返回仓库目录副本（供 /kb/catalog 暴露，前端下拉选仓 + 带出 remote/默认分支）。"""
    return [dict(item) for item in KB_REPO_CATALOG]


def find(name: str) -> dict | None:
    for item in KB_REPO_CATALOG:
        if item["name"] == name:
            return dict(item)
    return None
