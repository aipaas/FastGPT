"""执行器层错误：统一错误模型（保留 webtop 的错误码语义：409/502/504…）。

router 层捕获 ExecutorError → 转 HTTPException(status_code=status, detail=message)。
"""


class ExecutorError(Exception):
    """执行器/编排层业务错误：status 为 HTTP 语义码，code 为机器可读标识。"""

    def __init__(self, status: int, code: str, message: str, detail: str = ""):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.detail = detail


class DockerError(ExecutorError):
    """docker / docker-compose / ssh 子进程失败的专属子类。"""
