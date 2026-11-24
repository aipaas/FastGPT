# FastGPT 自动更新逻辑示例（release 渠道）

> 本文只讲 **release（发布分支）** 渠道，main 渠道规则完全对称。
> 文中的请求/返回都是内网真实数据（2026-11-16 抓取），可照着复现。

## 0. 一句话流程

```
Bello 打包列表(platform-pack / aipaas-develop*)
      │  一级审核：看 module_branch_list，全部不含 main → release
      ▼
最近一条 release 打包记录
      │  从它的依赖 requires 里取两个构建项：
      │    agent-builder-chart                     → chart 包（helm 用）
      │    agent-builder-chart-dependencies-image  → 镜像清单（ctr 用）
      │  二级审核：每个制品地址里必须带模块分支标签
      ▼
SSH 目标环境 → 下载 chart / ctr 拉镜像 → helm upgrade → kubectl 看 pod
```

**两个最容易踩的坑：**

1. 打包产物自己的 `branch` 永远是 `aipaas-develop-*`，**看不出版本渠道**；release 还是 main 要看它的 `module_branch_list`。
2. 打包产物自己的 `packages` 是 7GB 平台整包，**绝不能拿来部署 FastGPT**；部署地址必须是依赖里的 chart 构建项（`agent-builder-chart` 的 id）。

---

## 1. 环境和凭证

| 项 | 值 |
|---|---|
| Bello | `http://bello.sangfor.com` |
| Bello 账号 / code | `w66334` / `65a0652b78fd3e8605556deb1710320e` |
| 目标环境 | SSH 默认 `22345`，`root` / `adminsangfornetwork`（环境表有配置时以表为准） |
| 下载目录 | `/tmp/fastgpt-artifacts`（每次升级前清空） |
| Helm namespace / release | `default` / `fastgpt-chart`、`fastgpt-sso`、`sft-bridge` |

---

## 2. 取 Token

```http
POST http://bello.sangfor.com/bello/users/token-get
Content-Type: application/json

{"account": "w66334", "code": "65a0652b78fd3e8605556deb1710320e"}
```

返回（节选）：

```json
{"result": true, "code": 200, "data": {"accessToken": "eyJhbGciOiJIUzI1NiIs..."}}
```

之后所有请求都带 `authorization: <accessToken>`（注意没有 `Bearer ` 前缀）。

---

## 3. 查打包列表

```http
GET http://bello.sangfor.com/build/v1/canning/scheduler/build
    ?project_name=platform-pack&account=&branch=&tag_id=&start=0&limit=100
    &project_space_id=7&project_version_id=0
```

要点：

- `account` **必须传空**。打包由不同构建账号（64078 / 10037 / 30010 …）触发，按账号过滤会漏包。
- 成功状态的写法历史上两种都有，判断用 `status.lower() in ("success", "succeeded")`。
- 只要 `branch` 以 `aipaas-develop` 开头的产物。

真实返回（节选，已按时间倒序）：

```json
[
  {"id": 507986, "branch": "aipaas-develop-1.6.0", "status": "succeeded", "end_time": "2026-11-16 06:25:15"},
  {"id": 507964, "branch": "aipaas-develop-1.6.0", "status": "succeeded", "end_time": "2026-11-16 04:57:28"},
  {"id": 507946, "branch": "aipaas-develop-1.6.0", "status": "succeeded", "end_time": "2026-11-16 04:24:47"}
]
```

自己再按 `(end_time, id)` 倒序排一次，不依赖上游顺序。

---

## 4. 一级审核：判渠道

对最近 15 条成功打包逐个取详情：

```http
GET http://bello.sangfor.com/build/v1/canning/scheduler/build/{id}
```

```json
{
  "result": true,
  "data": {
    "build_item_id": 43812739,
    "module_branch_list": [
      {"project_name": "agent-builder-chart", "branch": "daily-20261115-1914"},
      {"project_name": "agent-builder-chart-dependencies-image", "branch": "daily-20261115-1914"}
    ]
  }
}
```

判定规则（一个渠道一个渠道地看 `module_branch_list` 的**每一项**）：

| module_branch_list | 结论 |
|---|---|
| 全部 branch 含 `main`（如 `main-20261116-0431`） | main（主干） |
| 全部 branch 不含 `main`（如 `daily-20261115-1914`） | **release（发布分支）** |
| 有的含 main、有的不含 | 不可判定，跳过 |
| 列表为空 / 某项缺 branch | 不可判定，跳过 |
| 列表里没有 `agent-builder-chart` 项 | 跳过（不是 FastGPT 的包） |

本次真实运行：

```
507986  agent-builder-chart=main-20261116-0431 …      → 主干，跳过
507964  agent-builder-chart=daily-20261115-1914 …     → 发布分支，选中
```

> 注意第一条是当天最新打包，但它是 main 渠道，所以 release 更新会继续往下找，最终落到 04:57 那条。这就是为什么必须看模块分支，不能只看“最新一条”。

---

## 5. 从依赖里取 chart 和镜像

用打包记录的 `build_item_id`（本次 `43812739`）查依赖，分页取：

```http
GET http://bello.sangfor.com/build/v1/canning/scheduler/build/item/43812739/requires?start=0&limit=50&project_name=&dependee=
```

这条打包的依赖里有 **45 个**工程，绝大多数是平台件（`kubernetes`、`etcd`、`containerd`、`m-feature-*` …），**我们只要两个**：

| project_name | branch | 用途 | 本次包数 |
|---|---|---|---|
| `agent-builder-chart` | `daily-20261115-1914` | helm chart 包 | 3（含 `artifacts.md5sum`） |
| `agent-builder-chart-dependencies-image` | `daily-20261115-1914` | 容器镜像清单 | 32 |

一致性校验：这两个依赖项的 `branch` 必须与第 4 步模块分支里的同名项一致，否则说明打包记录自相矛盾，直接中止。

包的 `name` 字段带大小（如 `"fastgpt-chart-1.6.0.tgz 646.54MB"`），取文件名时按最后一个空格切掉。

### 二级审核：地址里必须有分支标签

```
chart 包   http://10.72.10.203/products/agent-builder-chart/daily-20261115-1914/x86_64-.../fastgpt-chart-1.6.0.tgz
镜像      10.72.10.203:8082/agent-builder-chart-dependencies-image/daily-20261115-1914/x86_64-.../agent-builder-backend:v1.6.0-20261115-1914
```

每个 chart / 镜像地址里都必须出现对应模块分支标签（本次 `daily-20261115-1914`）。只要有一条不带，就中止——防止“模块分支是 A、制品其实是 B”。

---

## 6. 部署地址：用 chart 构建项，不用打包产物

```
打包记录 507964  → build_item_id=43812739  → 7GB 平台包，❌ 不能用
      └ requires → agent-builder-chart 构建项 id=43812710  → ✅ 用它
```

执行器拿到的是 Bello **页面地址** `http://bello.sangfor.com/#/build/detail/43812710`，再按正则 `detail/(\d+)` 反查：

```http
GET http://bello.sangfor.com/build/v1/canning/scheduler/build/item/43812710          → chart 包清单
GET http://bello.sangfor.com/build/v1/canning/scheduler/build/item/43812710/requires → 附属包/镜像
```

这样一次只下载 3 个 chart 文件 + 拉 32 个镜像，几分钟内完成；不会碰 7GB 平台包。

> 页面地址必须带 `#/`（hash 路由），漏掉会打开 404；正则解析本身两种写法都能识别。

---

## 7. 执行器步骤（SSH）

```bash
# 1) 清理并建目录
rm -rf /tmp/fastgpt-artifacts && mkdir -p /tmp/fastgpt-artifacts

# 2) chart 等 http 制品：wget 失败回落 curl
wget -q --show-progress -O /tmp/fastgpt-artifacts/fastgpt-chart-1.6.0.tgz '<url>' \
  || curl -o /tmp/fastgpt-artifacts/fastgpt-chart-1.6.0.tgz '<url>'

# 3) 镜像（url 不以 http 开头就是镜像地址）：ctr 拉，plain-http 优先、失败回落 HTTPS
ctr -n k8s.io image pull --plain-http 10.72.10.203:8082/.../agent-builder-backend:v1.6.0-20261115-1914
# 若上面失败，自动重试：ctr -n k8s.io image pull <same ref>

# 4) helm：release 已存在就 upgrade，否则 install
helm status fastgpt-chart -n default >/dev/null 2>&1 && echo YES || echo NO
helm upgrade fastgpt-chart /tmp/fastgpt-artifacts/fastgpt-chart-1.6.0.tgz -n default

# 5) 升级后软检查（只告警，不判失败）
kubectl -n default get pods --no-headers | grep -vE ' (Running|Completed) ' | head -20
```

chart 匹配规格（新名优先，旧名兜底）：

| chart | 包名前缀 | helm release | 缺包时 |
|---|---|---|---|
| 主 chart | `agent-builder-chart-*.tgz` → `fastgpt-chart-*.tgz` | `fastgpt-chart` | **失败**（核心包缺失=本次构建有问题） |
| SSO | `fastgpt-sso-*.tgz` | `fastgpt-sso`（兜底 `fastgpt-sso-v4.11.1.tgz`） | 跳过（该分支不出包） |
| SFT 桥接 | `sft-bridge-*.tgz` | `sft-bridge` | 跳过 |

> 1.6.0 起 chart 工程已更名为 `agent-builder-chart`，但包名仍可能叫 `fastgpt-chart-1.6.0.tgz`，所以两种前缀都要找。

---

## 8. 失败语义（重要）

- 任何一步没做成 → 整次更新 `END code=1`，界面显示失败。**绝不能** helm 失败只打日志然后报“部署完成”。
- 镜像拉取失败（http/https 都失败）→ 中止，不继续 helm（否则会拉起旧镜像或 ImagePullBackOff）。
- 必需 chart 缺包 → 失败；附属 chart 缺包 → 跳过。
- helm 失败时日志会带 `helm rollback <release> -n default` 提示，可按需回滚。
- 同一环境 IP 同时只允许一次更新（进程内互斥锁），防止定时任务和人工更新互相踩。

### 真实日志样例

```
按发布分支渠道在打包列表里查找最近一次打包（platform-pack / aipaas-develop*；模块分支含 main=主干，不含 main=发布分支）...
找到打包：aipaas-develop-1.6.0（构建 ID=507964，完成于 2026-11-16 04:57:28）
一级审核（模块分支）：agent-builder-chart=daily-20261115-1914、agent-builder-chart-dependencies-image=daily-20261115-1914 → 发布分支，与所选渠道一致
打包记录：http://bello.sangfor.com/#/build/detail/507964
chart 包 2/3：fastgpt-chart-1.6.0.tgz -> http://10.72.10.203/products/agent-builder-chart/daily-20261115-1914/x86_64-20261116041129248-8a3f441b-2aef0938/fastgpt-chart-1.6.0.tgz
chart 包 3/3：fastgpt-sso-v1.0.0.tgz -> http://10.72.10.203/products/agent-builder-chart/daily-20261115-1914/x86_64-.../fastgpt-sso-v1.0.0.tgz
镜像 1/32：agent-builder-backend:v1.6.0-20261115-1914 -> 10.72.10.203:8082/agent-builder-chart-dependencies-image/daily-20261115-1914/x86_64-.../agent-builder-backend:v1.6.0-20261115-1914
...（镜像 2/32 … 32/32）
二级审核（制品地址）：chart 包 daily-20261115-1914、镜像 daily-20261115-1914 的地址均包含模块分支标签，通过
制品清单地址：http://bello.sangfor.com/#/build/detail/43812710
获取到 35 个制品
SSH 连接成功
开始下载制品 / 开始升级 Helm Charts
升级成功: fastgpt-chart (fastgpt-chart)
pod 状态检查通过（无异常项）
部署完成
```

成功后会把该环境备注写成 `YYYYMMDD已更新最新环境`。

---

## 9. 可运行的最小示例（只做 release）

依赖：`pip install requests paramiko`。用法：`python3 fastgpt_update_release.py <环境IP> [ssh端口] [ssh用户] [ssh密码]`

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""FastGPT release 渠道更新最小示例：查包 → 两级审核 → SSH 部署。

只演示 release；main 只需把 channel_of() 的判定和目标渠道换一下。
"""
import re
import sys

import paramiko
import requests
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

BELLO = "http://bello.sangfor.com"
BELLO_ACCOUNT = "w66334"
BELLO_CODE = "65a0652b78fd3e8605556deb1710320e"

SUCCESS_STATUSES = ("success", "succeeded")
PACK_PROJECT = "platform-pack"
PACK_BRANCH_PREFIX = "aipaas-develop"
CHART_PROJECT = "agent-builder-chart"
IMAGE_PROJECT = "agent-builder-chart-dependencies-image"
SCAN_LIMIT = 15

DOWNLOAD_DIR = "/tmp/fastgpt-artifacts"
NAMESPACE = "default"
CHARTS = (
    # (包名前缀候选, helm release 候选, 是否必需)
    (("agent-builder-chart", "fastgpt-chart"), ("fastgpt-chart",), True),
    (("fastgpt-sso",), ("fastgpt-sso", "fastgpt-sso-v4.11.1.tgz"), False),
    (("sft-bridge",), ("sft-bridge",), False),
)


def log(level, msg):
    print(f"[{level}] {msg}", flush=True)


def token():
    r = requests.post(f"{BELLO}/bello/users/token-get",
                      json={"account": BELLO_ACCOUNT, "code": BELLO_CODE},
                      timeout=30, verify=False)
    return r.json()["data"]["accessToken"]


def bello_get(path, params=None, headers=None):
    r = requests.get(BELLO + path, params=params, headers=headers, timeout=30, verify=False)
    body = r.json()
    if not body.get("result"):
        raise RuntimeError(f"Bello 请求失败 {path}: {body}")
    return body


# ---------------- 取包 ----------------

def query_packs(headers):
    body = bello_get("/build/v1/canning/scheduler/build", params={
        "project_name": PACK_PROJECT,
        # account 传空：打包由多个构建账号触发，按账号过滤会漏包
        "account": "", "branch": "", "tag_id": "", "start": 0, "limit": 100,
        "project_space_id": "7", "project_version_id": "0",
    }, headers=headers)
    packs = [b for b in body.get("data") or []
             if str(b.get("status", "")).lower() in SUCCESS_STATUSES
             and str(b.get("branch") or "").startswith(PACK_BRANCH_PREFIX)]
    packs.sort(key=lambda b: (str(b.get("end_time") or b.get("start_time") or ""),
                              int(b.get("id") or 0)), reverse=True)
    return packs


def build_detail(build_id, headers):
    return bello_get(f"/build/v1/canning/scheduler/build/{build_id}", headers=headers)["data"]


def requires(item_id, headers):
    out, start = [], 0
    while True:
        body = bello_get(f"/build/v1/canning/scheduler/build/item/{item_id}/requires",
                         params={"start": start, "limit": 50,
                                 "project_name": "", "dependee": ""}, headers=headers)
        out.extend(body.get("data") or [])
        start += 50
        if start >= (body.get("total") or 0):
            return out


def channel_of(label):
    """模块分支不含 main → 发布分支。"""
    return "main" if "main" in (label or "").lower() else "release"


def module_channel(module_list):
    labels = []
    for item in module_list or []:
        branch = (item.get("branch") or "").strip()
        if not branch:
            return None, f"{item.get('project_name')} 没有 branch"
        labels.append(branch)
    if not labels:
        return None, "module_branch_list 为空"
    channels = {channel_of(x) for x in labels}
    if len(channels) > 1:
        return None, "模块分支混用渠道"
    return channels.pop(), "、".join(labels)


def packages_of(item):
    """[(文件名, url)]，name 里带“ 646.54MB”要切掉。"""
    out = []
    for pkg in item.get("packages") or []:
        raw = (pkg.get("name") or "").strip()
        name = raw.rsplit(" ", 1)[0] if " " in raw else raw
        url = pkg.get("url") or ""
        if name and url:
            out.append((name, url))
    return out


def resolve_release(headers):
    """返回 {'build_item_id': chart 构建项 id, 'chart_packages': [...], 'image_packages': [...]}。"""
    packs = query_packs(headers)
    if not packs:
        raise RuntimeError("打包列表里没有成功的 aipaas-develop* 打包")

    for build in packs[:SCAN_LIMIT]:
        detail = build_detail(build["id"], headers)
        modules = detail.get("module_branch_list") or []
        channel, note = module_channel(modules)
        if channel != "release":
            log("INFO", f"跳过打包 {build['id']}：{note}（{channel or '不可判定'}）")
            continue
        chart_entry = next((m for m in modules if m.get("project_name") == CHART_PROJECT), None)
        if chart_entry is None:
            log("INFO", f"跳过打包 {build['id']}：模块分支里没有 {CHART_PROJECT}")
            continue

        pack_item_id = detail.get("build_item_id")
        deps = requires(pack_item_id, headers)
        chart_dep = next((d for d in deps if d.get("project_name") == CHART_PROJECT), None)
        image_dep = next((d for d in deps if d.get("project_name") == IMAGE_PROJECT), None)
        if chart_dep is None:
            raise RuntimeError(f"打包 {build['id']} 的依赖里没有 {CHART_PROJECT}")

        chart_label = (chart_entry.get("branch") or "").strip()
        image_entry = next((m for m in modules if m.get("project_name") == IMAGE_PROJECT), None)
        image_label = ((image_entry or {}).get("branch") or chart_label).strip()

        # 依赖分支必须与模块分支一致
        for dep, expected in ((chart_dep, chart_label), (image_dep, image_label)):
            if dep is None or not expected:
                continue
            actual = (dep.get("branch") or "").strip()
            if actual and actual != expected:
                raise RuntimeError(f"依赖 {dep['project_name']} 分支={actual} 与模块分支={expected} 不一致")

        chart_packages = packages_of(chart_dep)
        image_packages = packages_of(image_dep or {})
        if not chart_packages:
            raise RuntimeError(f"打包 {build['id']} 的 chart 依赖里没有包地址")

        # 二级审核：地址必须带模块分支标签
        bad = [url for _, url in chart_packages if chart_label not in url]
        bad += [url for _, url in image_packages if image_label not in url]
        if bad:
            raise RuntimeError(f"制品地址与模块分支不一致，已中止：{bad[:3]}")

        log("INFO", f"选中最新的发布分支打包：{build.get('branch')} "
                    f"(id={build['id']}, {build.get('end_time')})")
        log("INFO", f"模块分支：{note}；chart={chart_label}，镜像={image_label}")
        log("INFO", f"打包记录：{BELLO}/#/build/detail/{build['id']}")
        return {"build_item_id": chart_dep["id"],
                "chart_packages": chart_packages,
                "image_packages": image_packages}

    raise RuntimeError(f"最近 {SCAN_LIMIT} 个打包里没有 release 渠道的包")


def artifacts_of(build_item_id, headers):
    """chart 构建项的制品 + 其依赖的制品（镜像清单在这里）。"""
    main = bello_get(f"/build/v1/canning/scheduler/build/item/{build_item_id}",
                     headers=headers)["data"].get("packages") or []
    arts = packages_of({"packages": main})
    for dep in requires(build_item_id, headers):
        arts.extend(packages_of(dep))
    return arts


# ---------------- 部署 ----------------

def ssh_run(client, cmd, timeout=600):
    _, stdout, stderr = client.exec_command(cmd, timeout=timeout)
    out = stdout.read().decode("utf-8", "ignore")
    err = stderr.read().decode("utf-8", "ignore")
    return stdout.channel.exit_status, out, err


def download(client, artifacts):
    ssh_run(client, f"rm -rf {DOWNLOAD_DIR} && mkdir -p {DOWNLOAD_DIR}")
    failed = []
    for name, url in artifacts:
        if url.startswith(("http://", "https://")):
            cmd = (f"wget -q -O {DOWNLOAD_DIR}/{name} '{url}' "
                   f"|| curl -sS -o {DOWNLOAD_DIR}/{name} '{url}'")
            code, _, err = ssh_run(client, cmd, timeout=3600)
        else:
            # 镜像：plain-http 优先，失败回落默认 HTTPS
            code = 1
            for flag in ("--plain-http", ""):
                ref = f"ctr -n k8s.io image pull {flag} {url}".replace("  ", " ")
                code, _, err = ssh_run(client, ref, timeout=3600)
                if code == 0:
                    break
        if code != 0:
            failed.append(f"{name}: {err.strip()[:200]}")
        else:
            log("INFO", f"[OK] {name}")
    if failed:
        # 必须中止：拉不到镜像是升级失败的前兆，不能继续 helm
        raise RuntimeError("制品下载/拉取失败，中止升级: " + " | ".join(failed))


def upgrade_charts(client):
    failures = []
    for patterns, releases, required in CHARTS:
        chart_file = ""
        for pattern in patterns:
            _, out, _ = ssh_run(client, f"ls {DOWNLOAD_DIR}/{pattern}-*.tgz 2>/dev/null | head -1")
            if (out or "").strip():
                chart_file = out.strip()
                break
        if not chart_file:
            if required:
                failures.append(f"缺少 {patterns[0]} chart 包")
            else:
                log("INFO", f"本次构建不含 {patterns[0]}，跳过")
            continue

        release, exists = releases[0], False
        for cand in releases:
            _, out, _ = ssh_run(
                client, f"helm status {cand} -n {NAMESPACE} >/dev/null 2>&1 && echo YES || echo NO")
            if "YES" in (out or ""):
                release, exists = cand, True
                break

        action = "upgrade" if exists else "install"
        code, out, err = ssh_run(
            client, f"helm {action} {release} {chart_file} -n {NAMESPACE}", timeout=600)
        if code == 0:
            log("INFO", f"[OK] helm {action} {release}")
        else:
            failures.append(f"{release}: {(err or out).strip()[:300]}")
    if failures:
        # helm 失败必须让整次更新失败，不能只打日志然后报“完成”
        raise RuntimeError("Helm 升级失败: " + " | ".join(failures))


def main():
    host = sys.argv[1] if len(sys.argv) > 1 else ""
    if not host:
        print("用法: python3 fastgpt_update_release.py <环境IP> [ssh端口] [ssh用户] [ssh密码]")
        sys.exit(2)
    port = sys.argv[2] if len(sys.argv) > 2 else "22345"
    user = sys.argv[3] if len(sys.argv) > 3 else "root"
    password = sys.argv[4] if len(sys.argv) > 4 else "adminsangfornetwork"

    headers = {"Content-Type": "application/json", "authorization": token()}
    target = resolve_release(headers)
    artifacts = artifacts_of(target["build_item_id"], headers)
    log("INFO", f"制品清单地址：{BELLO}/#/build/detail/{target['build_item_id']}，"
                f"共 {len(artifacts)} 个制品")

    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(host, port=int(port), username=user, password=password, timeout=30)
    try:
        download(client, artifacts)
        upgrade_charts(client)
        _, out, _ = ssh_run(client,
                            f"kubectl -n {NAMESPACE} get pods --no-headers "
                            f"| grep -vE ' (Running|Completed) ' | head -20", timeout=120)
        if (out or "").strip():
            log("WARN", "以下 pod 尚未就绪，请人工确认：\n" + out)
        else:
            log("INFO", "pod 状态检查通过")
    finally:
        client.close()
    log("DONE", f"{host} 更新完成")


if __name__ == "__main__":
    main()
```

---

## 10. 常见问题

| 现象 | 原因 / 处理 |
|---|---|
| 报“没有 release 渠道的包” | 当天最新打包都是 main；等 release 打包出来，或看日志里被跳过的 `已检查` 列表 |
| 报“模块分支混用渠道” | 打包本身有问题，属于构建侧异常，不要强行部署 |
| 报“二级审核失败” | 模块分支与制品地址对不上，打包记录自相矛盾，找构建侧确认 |
| `ctr ... --plain-http` 报错但默认方式成功 | 该环境 containerd 只配了 HTTPS，属环境配置问题；已自动回落，建议修正 registry 配置 |
| helm 升级失败 | 环境未变更成功的可能性高，按日志里的 `helm rollback <release> -n default` 回滚 |
| 更新后 pod 起不来 | 看 `kubectl -n default get pods` + `kubectl -n default describe pod <pod>`，多为镜像拉取或资源不足 |
