# 分享链接：登录态污染匿名身份，导致免密链接对话记录「无权限」

- 关联提交：`dbb4641db050545b6d27854e87ad2a2f612cbacf`（[AI-COMMIT][FIX] 修复分享链接免密登录关闭时对话日志使用者显示为shareChat而非用户名）
- 状态：待修复
- 日期：2026-09-10

## 1. 问题现象

同一部署、同一浏览器下，先用「免密登录开启」的分享链接聊天，再去「免密登录关闭」的分享链接登录，回到第一条链接刷新后：

- 弹出错误：`没有权限操作此对话记录`（`ChatErrEnum.unAuthChat`，code 504000）
- 侧边栏历史为空
- 点「新对话」后恢复正常

## 2. 复现步骤（用户提供）

1. 浏览器打开**免密开启**的链接（应用 B），聊一句 → 对话 A，此时 `outLinkUid = shareChat-X`
2. 同一浏览器打开**免密关闭**的链接（应用 C）→ 要求登录 → 登录成功 → `setLocalUId(tmbId)`，`localUId` 变为 `tmbId`
3. 回到第 1 步的链接，刷新 → `allowAnonymous=true` 且 `localUId=tmbId` 不以 `shareChat-` 开头 → 被强制重置为 `shareChat-Y`
4. 恢复出对话 A 的 `chatId`，服务端比对 `shareChat-X !== shareChat-Y` → `unAuthChat`，侧边栏空

## 3. 根因分析

### 3.1 直接原因（代码链路已验证）

`localUId`（`shareChatStore`，localStorage 持久化，**全浏览器唯一槽位**）被两种语义完全不同的身份共用：

| 场景 | 写入位置 | 值 |
| --- | --- | --- |
| 免密开启的链接 | `share.tsx:513` | `shareChat-xxx`（匿名身份） |
| 免密关闭的链接 | `share.tsx:566` / `share.tsx:591`（dbb4641 引入） | `tmbId`（登录身份） |

失败链路：

1. 登录页把 `tmbId` 写入匿名身份槽位 → `shareChatStore.localUId = tmbId`
2. 匿名页刷新时自愈逻辑 `share.tsx:514-519` 判定"残留非匿名值" → 重新生成 `shareChat-Y`
3. `MongoChat.outLinkUid` 仍是 `shareChat-X`，与新的 `shareChat-Y` 不匹配
4. 服务端鉴权失败：
   - `packages/service/support/permission/auth/chat.ts:177` → `chat.outLinkUid !== uid` → `ChatErrEnum.unAuthChat`
   - `projects/app/src/pages/api/v2/chat/completions.ts:624` → `chat.outLinkUid !== uid`（同上）
5. 侧边栏历史按 `(shareId, outLinkUid)` 查询 → `shareChat-Y` 下无记录 → 空列表

> 注意：提交 dbb4641 同时给 `completions.ts` 增加了 `authCert` 解析登录态的 `userTmbId`（`completions.ts:628-638`），但该值只用于 `runningUserInfo`（`completions.ts:367`），不参与 `MongoAppChatLog.userId` 归属，因此当时选择"前端替换 outLinkUid"的路线。

### 3.2 5-Why

```
匿名链接的对话 A 打不开
  → 为什么？outLinkUid 从 shareChat-X 变成了 shareChat-Y
  → 为什么？匿名页自愈逻辑发现 localUId 不以 shareChat- 开头，重新生成
  → 为什么？localUId 里存的是 tmbId
  → 为什么？登录页把 tmbId 写进了 localUId
  → 为什么？匿名身份与登录身份被建模成同一个字段（单槽复用），而非各自独立存储 + 按场景取用
根因：身份模型缺失 —— 两种语义不同的身份共用一个持久化槽位
```

### 3.3 正交问题（本次不修，另行处理）

`chatId` 同样存在跨分享链接串用：`useChatStore.lastChatId` 是全局值，仅按 `source` 前缀（`share`）恢复（`useChatStore.ts:81-82`），不区分 `shareId`。同一应用有两条分享链接时，新标签页会恢复另一条链接的 `chatId`，触发同一类 `unAuthChat`。此为 dbb4641 之前即存在的既有问题，本次保持最小改动不处理。

## 4. 方案选型

### 4.1 被否方案：加强"自愈重置"

第 3 步观察到的那段 `allowAnonymous && !localUId.startsWith('shareChat-')` 就地重置，是**事后补救**，不解决串写本身，反而制造了新的匿名身份。**不可行。**

### 4.2 采用方案：身份分离（登录态不落 `localUId`）

- **匿名身份**：继续持久化在 `localUId`（`shareChat-xxx`），仅免密开启的链接读写
- **登录身份**：`outLinkUid = tmbId`，改为组件内存态 `loginUId`，**不再写入 localStorage**
- `localUId` 自愈分支保留（用于清理历史版本残留的 `tmbId`，此时不再有正常路径产生该残留）

优点：
- 根因层面隔离，两种身份再无交叉写
- 不改变现有匿名访客的 uid，**无历史数据迁移成本**
- 登录身份本就可由登录态（`getTokenLogin` / 登录回调）实时获取，无需持久化

### 4.3 备选方案：`localUIdMap[shareId]`

按 shareId 分 key 存储，隔离更彻底；但升级后匿名 uid 会变一次，已有匿名对话历史需要额外迁移逻辑才能保住，改动面更大。本次不采用。

## 5. 改动清单

| 文件 | 改动 |
| --- | --- |
| `projects/app/src/web/core/chat/utils.ts` | 新增纯函数 `getShareChatOutLinkUid`，承载 outLinkUid 取值优先级（可单测） |
| `projects/app/src/pages/chat/share.tsx` | 新增 `loginUId` 内存态；登录路径改为写 `loginUId`；`chatHistoryProviderParams.outLinkUid` 改用纯函数计算；更新自愈分支注释 |
| `projects/app/test/web/core/chat/getShareChatOutLinkUid.test.ts` | 新增单测，覆盖 bug 场景与优先级回归 |

**保持不变的契约**：

- `authToken || customUid` 优先级最高（外部鉴权链接）
- 免密开启链接的 `outLinkUid` 仍为持久化的 `shareChat-xxx`
- 免密关闭链接的 `outLinkUid` 仍为登录用户 `tmbId`（保证日志"使用者"显示用户名，即 dbb4641 的诉求）

## 6. TODO

- [x] T1 新增 `getShareChatOutLinkUid` 纯函数（`web/core/chat/utils.ts`）
- [x] T2 `share.tsx` 增加 `loginUId` 状态，两处登录回调改写入 `loginUId`
- [x] T3 `share.tsx` 的 `chatHistoryProviderParams` 改用 `getShareChatOutLinkUid`
- [x] T4 更新自愈分支注释（说明仅用于历史残留清理）
- [x] T5 新增单测 `getShareChatOutLinkUid.test.ts`（含 bug 复现场景）
- [x] T6 运行局部测试：`getShareChatOutLinkUid.test.ts` 9/9 通过
- [x] T7 ESLint 检查改动文件：0 error（2 个 warning 为改动前既有）
- [x] T8 类型检查：`cd projects/app && tsc --noEmit` 无输出（通过）
- [ ] T9 人工回归验证（见第 7 节，需在可用环境执行）
- [ ] T10 全量测试（本机离线环境缺少 MongoDB 二进制，无法执行）

## 7. 验证方案

| 场景 | 预期 |
| --- | --- |
| V1 复现步骤 1→2→3（bug 场景） | 匿名链接刷新后仍访问对话 A，侧边栏有记录，无报错 |
| V2 免密关闭链接登录后对话 | 日志"使用者"显示用户名（dbb4641 行为不回归） |
| V3 免密关闭链接未登录 | 显示登录弹窗，不发起分享鉴权请求 |
| V4 带 `authToken` 的链接 | 仍以 `authToken` 作为 outLinkUid |
| V5 历史残留（localStorage 里是 tmbId 的旧浏览器）打开免密链接 | 重置为新的 `shareChat-xxx`（自愈分支保留） |
| V6 免密开启链接，浏览器已登录账号 | 仍使用匿名 `shareChat-xxx`（不因登录态改变身份） |

## 8. 修复记录

- 改动文件：
  - `projects/app/src/web/core/chat/utils.ts`（新增 `getShareChatOutLinkUid`）
  - `projects/app/src/pages/chat/share.tsx`（`loginUId` 内存态 + 取值改走纯函数）
  - `projects/app/test/web/core/chat/getShareChatOutLinkUid.test.ts`（新增）
- Bug 场景测试：`getShareChatOutLinkUid.test.ts` 9/9 通过（其中「免密开启链接：即使浏览器已登录，仍使用匿名身份」直击本次 bug）
- 回归测试：`cd projects/app && tsc --noEmit` 通过；ESLint 0 error
- 未执行：全量测试（本机离线，`test/globalSetup.ts` 依赖 MongoDB 内存实例，无网络无本地 mongod）；人工回归 V1–V6 未执行
- 残余风险：
  1. `loginUId` 依赖 `getTokenLogin()` / 登录回调返回 `user.team.tmbId`；若该字段缺失（异常会话），免密关闭链接会因 `outLinkUid` 为空而不渲染对话（改动前会回退到 `shareChat-xxx`，属于错误归因，不回退更安全）
  2. 3.3 节的 `chatId` 跨分享链接串用问题未处理（用户确认另案）
