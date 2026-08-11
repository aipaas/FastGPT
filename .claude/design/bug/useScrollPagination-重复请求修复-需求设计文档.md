# useScrollPagination 重复请求修复 — 需求与设计文档

## 1. 问题背景

进入 `/account/team?teamTab=member` 时，network 面板出现**两次相同参数**的 `getTeamMembers` 请求；在成员搜索框输入时，请求次数"时 1 时 2"不稳定。

## 2. 根因分析

`useScrollPagination`（packages/web/hooks/useScrollPagination.tsx）内部存在**两套互相重叠的重新加载触发链**：

| 触发链 | 触发时机 | 位置 |
|---|---|---|
| ① 内层 `useRequest`（`manual: false` + `refreshDeps`） | 挂载时自动执行一次；`refreshDeps` 变化时再执行一次 | L375-389 |
| ② `paramsKey` + `useEffect`（commit `6738696d4` 新增） | 挂载时执行一次；`JSON.stringify(params)` 变化时再执行一次 | L395-400 |

两条链最终都调用 `loadData({ init: true })` → 发出同一个请求。因此：

- **挂载时**：① 的 auto-run + ② 的 mount effect → **2 个相同请求**。
- **`params`/`refreshDeps` 变化时**：① 的 refreshDeps 刷新 + ② 的 paramsKey 刷新 → **2 个请求**。

**为什么"时 1 时 2"**：① 的请求经过 ahooks 的 `debounce(200)`/`throttle(500)` 延迟约 200ms 才发出，② 立即发出。若第 1 个（立即）请求在 200ms 内未完成，`useLockFn`（L222）会丢弃延迟到达的第 2 个调用；若已完成则两个都发出。请求耗时与 200ms 防抖窗口"赛跑"，故次数不稳定（已用 Node 模拟复现：网络 100ms→2 次、300ms→1 次）。

> commit `6738696d4`（作者：郑斯戈14864）为给 account/usage 页加搜索而新增了 ②，但未移除 ① 的 refreshDeps 机制，导致两者重叠。

## 3. 修复方案（根治）

### 3.1 思路（最终定稿）

**把"重新加载"收敛为单一入口，并拆成两条互斥路径**，同时满足"首屏立即加载"与"搜索防抖"：

- **路径 1（挂载）**：独立的 `useEffect(..., [])`，挂载时**立即**调用 `loadData({ init: true })`——不走防抖，保证首屏不延迟。
- **路径 2（参数/依赖变化）**：`useUpdateEffect`（ahooks，跳过挂载）监听 `[paramsKey, ...refreshDeps]`，变化时经 `useDebounceFn`/`useThrottleFn` **防抖后**调用 `loadData`。
- 两条路径互斥：路径 2 跳过挂载，路径 1 仅在挂载执行 → 挂载 1 次、每次变化 1 次，**不可能双发**。
- 原内层 `useRequest`（`manual:false` + `refreshDeps`）整体移除，因为它的"挂载自动执行 + refreshDeps 刷新"正是与 paramsKey effect 重叠的来源；改用 `useDebounceFn`/`useThrottleFn` 复刻其防抖/节流语义（组合顺序与原来一致：`throttle(debounce(fn))`）。

### 3.2 具体改动（仅改 useScrollPagination.tsx）

```tsx
// ① options 中显式解构（替代原 ...props 转发给 useRequest）
function useScrollPagination(api, {
    scrollLoadType = 'bottom', pageSize = 10, params, EmptyTip,
    showErrorToast = true, disabled = false, pollingInterval, showNoMore = true,
    refreshDeps,      // 新增
    throttleWait,     // 新增
    debounceWait      // 新增
  }) {
  // ...（paramsRef 保留，loadData 不变）

  // 1. 挂载：立即加载一次（不走防抖）
  useEffect(() => {
    if (disabled) return;
    loadData({ init: true });
  }, []);

  // 2. 参数/依赖变化：防抖后加载（跳过挂载，与上面互斥）
  const reload = useMemoizedFn(() => loadData({ init: true }));
  const debouncedReload = useDebounceFn(reload, { wait: debounceWait || 0 });
  const throttledReload = useThrottleFn(debouncedReload.run, { wait: throttleWait || 0 });
  const paramsKey = useMemo(() => (params ? JSON.stringify(params) : ''), [params]);
  useUpdateEffect(
    () => {
      if (disabled) return;
      if (throttleWait) throttledReload.run();
      else if (debounceWait) debouncedReload.run();
      else reload();
    },
    [paramsKey, ...(refreshDeps || [])]
  );

  // 3. 轮询兜底（原 useRequest 的 pollingInterval，当前无调用方使用）
  const dataRef = useRef(data);
  dataRef.current = data;
  useEffect(() => {
    if (!pollingInterval) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      loadData({ init: true, silent: dataRef.current.length > 0 });
    }, pollingInterval);
    return () => clearInterval(timer);
  }, [pollingInterval]);
}
```

**新增依赖**：`useUpdateEffect`、`useDebounceFn`、`useThrottleFn`（均来自 ahooks，仓库已安装）。

### 3.3 行为对比（改动前后）

| 场景 | 改动前 | 改动后 |
|---|---|---|
| 挂载（任意调用方） | 2 次（auto-run + paramsKey effect） | **1 次（立即）** |
| `params` 变化（仅传 params，如 usage） | 1 次（paramsKey） | 1 次（防抖后） |
| `params`+`refreshDeps` 同时变化（重叠调用方） | 2 次（refreshDeps + paramsKey） | **1 次** |
| 仅 `refreshDeps` 变化（非 params 依赖，如 `isOpen`） | 1 次 | 1 次 |
| 搜索输入（MemberTable，debounce 200ms） | 立即发 + 延迟发，时 1 时 2 | **稳定 1 次**（停顿 200ms 后） |

## 4. 影响范围与回归风险控制

### 4.1 调用方全量核对

仓库内共 **25 处** `useScrollPagination` 调用，逐类核对（修复后语义均保留）：

- **传 `params`（含仅 params）**：usage、LogFilters、TrainingStates、TagManageModal、OrgManage(orgMembers)、DatabaseExceptionModal、ExceptionInfoModal 等 → paramsKey 驱动 reload，行为不变（挂载从 2 次降为 1 次，属修复）。
- **传 `params` + `refreshDeps` 重叠**：MemberTable、OrgMemberManageModal(allMembers)、MemberModal、useOrg、Audit(getOperationLogs)、chatContext、HelperBot、Log、DataCard、DataList、evaluation-task-detail、PublishHistoriesSlider、NodeCard、CreateModal、OptimizeRecords、TagManageModal(collections) → 双触发降为单次，reload 语义不变。
- **`refreshDeps` 含非 params 依赖**：NodeCard(`isOpen`)、useOrg(`path`) → 合并数组保留这些依赖，行为不变。
- **`refreshDeps` 为对象引用**：chatContext(`[params]`)、Audit(`[searchParams]`)、HelperBot(`[requestParams]`)、Log(`[filterProps]`) → 沿用原"引用变化即 reload"语义，不新增渲染期请求。
- **无 params 无 refreshDeps**：Audit(members)、ChangeOwnerModal → 挂载 1 次（原 2 次，修复）。

### 4.2 已知取舍（已按用户决策定稿）

按用户要求"**首屏立即加载 + 搜索防抖**"，最终采用双路径方案：挂载走独立的立即加载 effect，搜索走 `useDebounceFn(200)`（保留原 `throttleWait:500` 的 maxWait 语义，组合顺序与原来一致 `throttle(debounce(fn))`）。因此：

- **挂载无延迟**：首屏立即 1 次请求。
- **搜索稳定防抖**：单次输入停顿 200ms 后 1 次请求；快速连续输入收敛为 1 次（取最新关键词）。
- **连续长输入（>500ms）偶发 2 次**：这是原 `throttle(500)` 的 `maxWait` 兜底语义（每 500ms 至少发一次），属原样保留、非竞态、确定性行为。

### 4.3 已验证无回归的机制

- `paramsRef` 保留 → `loadData` 始终取最新 params，闭包陈旧问题不受影响。
- `loadData` 的 `useLockFn` 丢弃并发 → 双路径互斥 + 单触发，无新增竞态。
- `disabled` 检查保留（挂载 effect 与 useUpdateEffect 内都判 `if (disabled) return`）→ NodeCard（`disabled: !isOpen`）等联动行为不变。
- `pollingInterval` 兜底保留（当前无调用方使用），以 `setInterval` + `document.visibilityState` 复刻原 `pollingWhenHidden:false` 语义，静默加载避免闪烁。
- 原 `useRequest` 的 `onError`/`onSuccess`/`refreshDepsAction`/`loadingDelay` 等选项：已核对**无调用方使用**，移除不构成回归（`...props` 一并移除，签名类型 `& Parameters<typeof useRequest>[1]` 保留，调用方传额外属性仍被接受、只是不再透传）。
- `refreshList`/`fetchData`/`setData`/`ScrollData`/`total`/`isLoading` 等返回值接口不变，调用方无感知。

## 5. 多场景验证矩阵（供同步验证）

修复前后请在 network 面板核对以下场景，请求次数应如右列：

| # | 场景 | 页面/入口 | 改动前（典型） | 改动后 |
|---|---|---|---|---|
| 1 | 进入团队-成员 Tab | `/account/team?teamTab=member` | 2 次 | 1 次 |
| 2 | 成员搜索框输入 1~n 个字符/清空 | 同上 | 时 1 时 2 | 稳定 1 次（停顿后） |
| 3 | 组织成员搜索 | 团队-组织-成员管理弹窗（OrgMemberManageModal） | 时 1 时 2 | 稳定 1 次 |
| 4 | 权限管理-成员选择器搜索 | 团队-权限管理（MemberModal） | 时 1 时 2 | 1 次 |
| 5 | 组织树导航 | 团队-组织（useOrg，`getTeamMembers`） | 每次导航 2 次 | 1 次 |
| 6 | 纯 params 搜索 | 账户-使用记录（usage，`getTeamMembers`） | 挂载 2 次、搜索 1 次 | 挂载 1 次、搜索 1 次 |
| 7 | 无 params 列表 | 团队-审计日志（Audit members，`getTeamMembers`） | 挂载 2 次 | 挂载 1 次 |
| 8 | 聊天记录列表 | 对话页（chatContext，`getChatHistories`） | 参数/引用变化 2 次 | 1 次 |
| 9 | 模型日志筛选 | 账户-模型日志（Log，`getChannelLog`） | 筛选变化 2 次 | 1 次 |
| 10 | 数据卡片搜索 | 知识库-数据（DataCard，`getDatasetDataList`） | 搜索变化 2 次 | 1 次 |

> 验证时注意：若第 1 个请求耗时长于 200ms，改动前的第 2 个请求可能被 `useLockFn` 丢弃而显示为 1 次——这正是"时 1 时 2"的来源。改动后应稳定为预期次数。

## 6. 待确认

1. ~~挂载 +200ms 取舍~~ → 已按用户决策改双路径方案（挂载立即 + 搜索防抖），无该取舍。
2. 修复实施分支：已在当前工作区实施（改 `packages/web/hooks/useScrollPagination.tsx` 单文件），是否在当前分支提交，还是另开分支？
3. 是否需要按第 5 节验证矩阵在多场景手动核对后再提交？

> 实施状态：已改代码 + 通过 ESLint / tsc / Node 模拟验证（见 4.2、5 节）。
