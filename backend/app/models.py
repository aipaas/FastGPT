from sqlalchemy import Column, Integer, Text, ForeignKey
from .database import Base


class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True, autoincrement=True)
    username = Column(Text, unique=True, nullable=False)
    password_hash = Column(Text, nullable=False)
    name = Column(Text, default="")
    role = Column(Text, default="user")


class BareMetal(Base):
    __tablename__ = "bare_metals"
    id = Column(Integer, primary_key=True, autoincrement=True)
    ip_address = Column(Text, default="")
    key = Column(Text, default="")
    gpu_type = Column(Text, default="")
    aicp_version = Column(Text, default="")
    ske = Column(Text, default="")
    scp = Column(Text, default="")
    creator = Column(Text, default="")
    remark = Column(Text, default="")


class Model(Base):
    __tablename__ = "models"
    id = Column(Integer, primary_key=True, autoincrement=True)
    model_type = Column(Text, default="")
    model_name = Column(Text, default="")
    api = Column(Text, default="")
    key = Column(Text, default="")
    bare_metal_id = Column(
        Integer, ForeignKey("bare_metals.id", ondelete="SET NULL"), nullable=True
    )
    creator = Column(Text, default="")


class HCI(Base):
    __tablename__ = "hci"
    id = Column(Integer, primary_key=True, autoincrement=True)
    link = Column(Text, default="")
    architecture = Column(Text, default="")
    hci_username = Column(Text, default="")
    hci_key = Column(Text, default="")
    gateway = Column(Text, default="")
    netmask = Column(Text, default="")
    maintainer = Column(Text, default="")
    restriction = Column(Text, default="")
    remark = Column(Text, default="")


class FastGPTEnv(Base):
    __tablename__ = "fastgpt_envs"
    id = Column(Integer, primary_key=True, autoincrement=True)
    env_ip = Column(Text, default="")
    login_info = Column(Text, default="")
    env_version = Column(Text, default="")
    sys_architecture = Column(Text, default="")
    maintainer = Column(Text, default="")
    hci_id = Column(
        Integer, ForeignKey("hci.id", ondelete="SET NULL"), nullable=True
    )
    remark = Column(Text, default="")


class Database(Base):
    __tablename__ = "databases"
    id = Column(Integer, primary_key=True, autoincrement=True)
    db_type = Column(Text, default="")
    db_version = Column(Text, default="")
    link = Column(Text, default="")
    login_info = Column(Text, default="")
    maintainer = Column(Text, default="")
    remark = Column(Text, default="")
