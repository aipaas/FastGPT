from __future__ import annotations

"""版本内数据迁移：FastGPT 知识库三库（MongoDB / Milvus / MinIO）整拷工具包。

包内分层（与实施计划 §2 一致）：
  endpoints   —— SSH 上解析三库 ClusterIP 与连接凭证（运行时读取，不落盘）
  ssh_tunnel  —— paramiko direct-tcpip 本地端口转发（pymongo/boto3/requests 复用）
  env_api     —— FastGPT HTTP 探测（登录 / listV2 / 模型清单）
  mongo_store —— MongoDB 读写与写入日志（补偿回滚依据）
  milvus_store—— Milvus REST v2 读写（不引 pymilvus）
  s3_store    —— MinIO(S3) 并发流式拷贝
  id_gen      —— 新 ObjectId / int64 dataId 与引用深改写（纯函数，冒烟覆盖）
  migrator    —— 编排：预检→复制→ID 重写→模型挂靠→校验→补偿→SSE 事件
"""
