# App 详情 - Logs 页面分析文档

> 文件路径：`projects/app/src/pageComponents/app/detail/Logs/index.tsx`  
> 分析日期：2026-04-25

---

## 一、页面布局草图

```
┌─────────────────────────────────────────────────────────────────┐
│  Logs 容器 (index.tsx)                                           │
│  Flex column, h=full, py=[4,6], rounded=lg                      │
│                                                                  │
│  ┌── Tab 切换栏 ────────────────────────────────────────────┐   │
│  │  px=[4,8]  borderBottom                                   │   │
│  │                                                            │   │
│  │  [📊 应用数据 (ProTag)]  [📋 日志明细]    [升级 ProTag]  │   │
│  │  ← 激活态: primary.600 + myGray.05 背景 →               │   │
│  │  ← 非 Plus 时 chart 模式右侧显示 "升级" 按钮 →          │   │
│  └────────────────────────────────────────────────────────────┘  │
│                                                                  │
│  ┌── 条件渲染 ──────────────────────────────────────────────┐   │
│  │  viewMode === 'table' → LogTable                          │   │
│  │  viewMode === 'chart' → LogChart                          │   │
│  └────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

### 1.1 LogTable 布局草图

```
┌─────────────────────────────────────────────────────────────────┐
│  LogTable  px=[4,8]                                              │
│                                                                  │
│  ┌── 筛选栏 (Flex, gap=3, wrap) ────────────────────────────┐  │
│  │  [来源下拉多选 200px] [日期范围 250px] [成员多选 226px*]  │  │
│  │  [搜索框 230px]                    [同步提示*] [列配置] [导出]│  │
│  │  * isPlus 才显示成员多选; showSyncPopover 才显示同步提示   │  │
│  └────────────────────────────────────────────────────────────┘  │
│                                                                  │
│  ┌── 数据表格 (TableContainer, mt=[2,4], flex=1, overflowY) ─┐  │
│  │  Table variant=simple, fontSize=sm                         │  │
│  │  ┌──────┬────────┬──────────┬─────────┬──┬──────┬───────┐│  │
│  │  │ □全选│ 来源   │ 创建时间 │ 最后对话│..│ 反馈 │ 操作 ││  │
│  │  ├──────┼────────┼──────────┼─────────┼──┼──────┼───────┤│  │
│  │  │ □    │ API    │2024/01/01│2024/01/02│..│ 👍1  │ 🗑️  ││  │
│  │  │ □    │ 分享链接│...      │ ...     │..│  -   │ 🗑️  ││  │
│  │  │ ...  │ ...    │ ...      │ ...     │..│ ...  │ ...  ││  │
│  │  └──────┴────────┴──────────┴─────────┴──┴──────┴───────┘│  │
│  │  列由 logKeys (localStorage) 动态控制                      │  │
│  │  空态: EmptyTip                                            │  │
│  └────────────────────────────────────────────────────────────┘  │
│                                                                  │
│  ┌── FloatingActionBar ──────────────────────────────────────┐  │
│  │  [删除(N)] ← 批量选中后浮出                                │  │
│  │                        [← 分页 Pagination →]              │  │
│  └────────────────────────────────────────────────────────────┘  │
│                                                                  │
│  DetailLogsModal (动态加载, detailLogsId 有值时弹出)            │
└─────────────────────────────────────────────────────────────────┘
```

### 1.2 LogChart 布局草图（仅 isPlus）

```
┌─────────────────────────────────────────────────────────────────┐
│  LogChart  isLoading 态用 MyBox 覆盖                             │
│                                                                  │
│  ┌── HeaderControl ──────────────────────────────────────────┐  │
│  │  [来源多选 226px]  [日期范围 240px]                        │  │
│  └────────────────────────────────────────────────────────────┘  │
│                                                                  │
│  ┌── TotalData 汇总卡片 ─────────────────────────────────────┐  │
│  │  Flex gap=4, mt=2, wrap                                    │  │
│  │  ┌─────────────────┐ ┌─────────────────┐ ┌─────────────┐  │  │
│  │  │ 总用户数        │ │ 总对话数        │ │ 总积分      │  │  │
│  │  │ [icon] 455      │ │ [icon] 22112    │ │ [icon] ...  │  │  │
│  │  └─────────────────┘ └─────────────────┘ └─────────────┘  │  │
│  │  非 Plus: 数字模糊化 (blur 7.5px)                          │  │
│  │  ℹ️ 说明文字                                               │  │
│  └────────────────────────────────────────────────────────────┘  │
│                                                                  │
│  ┌── Accordion ──────────────────────────────────────────────┐  │
│  │  ▼ 用户数据          [时间粒度下拉: 日/周/月/季]           │  │
│  │  ┌──────────────────┐ ┌──────────────────┐               │  │
│  │  │ 折线图: 用户数   │ │ 堆叠柱图: 用户留存│               │  │
│  │  │ h=300px          │ │ h=300px          │               │  │
│  │  └──────────────────┘ └──────────────────┘               │  │
│  │  ┌──────────────────┐ ┌──────────────────┐               │  │
│  │  │ 折线图: 消耗积分 │ │ 折线图: 渠道来源 │               │  │
│  │  └──────────────────┘ └──────────────────┘               │  │
│  │                                                            │  │
│  │  ▼ 对话数据          [时间粒度下拉]                        │  │
│  │  ┌──────────────────┐ ┌──────────────────┐               │  │
│  │  │ 折线图: 对话条数 │ │ 折线图: 对话次数 │               │  │
│  │  └──────────────────┘ └──────────────────┘               │  │
│  │  ┌──────────────────┐ ┌──────────────────┐               │  │
│  │  │ 折线图: 错误率   │ │ 折线图: 均积分   │               │  │
│  │  └──────────────────┘ └──────────────────┘               │  │
│  │                                                            │  │
│  │  ▼ 应用效果          [时间粒度下拉]                        │  │
│  │  ┌──────────────────┐ ┌──────────────────┐               │  │
│  │  │ 折线图: 用户反馈 │ │ 折线图: 平均响应 │               │  │
│  │  └──────────────────┘ └──────────────────┘               │  │
│  └────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

---

## 二、组件树结构

```
Logs (index.tsx)
├── [Tab 切换] viewMode: 'chart' | 'table'
│   ├── ProTag
│   └── ProText (升级按钮, !isPlus + chart mode)
├── LogTable (viewMode === 'table')
│   ├── MultipleSelect (来源)
│   ├── DateRangePicker
│   ├── MultipleSelect (成员, isPlus)
│   ├── Input (搜索)
│   ├── SyncLogKeysPopover (showSyncPopover)
│   ├── LogKeysConfigPopover
│   ├── PopoverConfirm (导出按钮)
│   ├── Table / Thead / Tbody
│   │   ├── FeedbackTypeFilter (反馈列标题)
│   │   └── UserIpTypeFilter (地区列标题)
│   ├── EmptyTip
│   ├── FloatingActionBar (批量操作)
│   ├── Pagination
│   └── DetailLogsModal (dynamic, 详情弹窗)
└── LogChart (viewMode === 'chart')
    ├── HeaderControl
    │   ├── MultipleSelect (来源)
    │   └── DateRangePicker
    ├── TotalData
    │   └── 3x 汇总卡片
    └── Accordion (3个折叠面板)
        ├── 用户数据: LineChart × 3 + BarChart × 1
        ├── 对话数据: LineChart × 4
        └── 应用效果: LineChart × 2
```

---

## 三、状态管理

### 3.1 Logs (index.tsx) 共享状态

| 状态 | 类型 | 初始值 | 说明 |
|------|------|--------|------|
| `viewMode` | `'chart' \| 'table'` | `isPlus ? 'chart' : 'table'` | 视图模式 |
| `dateRange` | `DateRangeType` | 近7天 (from: -6天 00:00:00, to: 今天 23:59:59) | 日期范围，向下传递 |
| `chatSources` | `ChatSourceEnum[]` | 全部渠道 | 来源筛选，向下传递 |
| `isSelectAllSource` | `boolean` | `true` | 是否全选来源 |

### 3.2 LogTable 本地状态

| 状态 | 类型 | 初始值 | 说明 |
|------|------|--------|------|
| `detailLogsId` | `string \| undefined` | `undefined` | 详情弹窗对应的 chatId |
| `feedbackType` | `'all' \| 'has_feedback' \| 'good' \| 'bad'` | `'all'` | 反馈类型筛选 |
| `unreadOnly` | `boolean` | `false` | 仅看未读 |
| `userIpType` | `UserIpTypeValue` | `'all'` | 地区/IP 显示模式 |
| `tmbInputValue` | `string` | `''` | 成员搜索关键词 |
| `selectTmbIds` | `string[]` | `[]` | 已选成员 ID |
| `chatSearch` | `string` | `''` | 对话内容搜索关键词 |
| `logKeys` | `AppLogKeysType[]` | `DefaultAppLogKeys` | **localStorage** 存储，列配置 |
| `selectedItems` | `AppLogsListItemType[]` | `[]` | 表格多选项 (useTableMultipleSelect) |

### 3.3 LogChart 本地状态

| 状态 | 类型 | 初始值 | 说明 |
|------|------|--------|------|
| `userTimespan` | `AppLogTimespanEnum` | `day` | 用户数据时间粒度 |
| `chatTimespan` | `AppLogTimespanEnum` | `day` | 对话数据时间粒度 |
| `appTimespan` | `AppLogTimespanEnum` | `day` | 应用效果时间粒度 |
| `offset` | `string` | `offsetOptions[0].value` | 用户留存偏移量 |

---

## 四、数据请求逻辑

### 4.1 请求汇总表

| 请求函数 | 所在组件 | 触发时机 | 接口路径（推测） | 参数 |
|---------|---------|---------|----------------|------|
| `getAppChatLogs` | LogTable | `params` 变化时（分页 hook） | `GET /api/core/app/logs` | appId, dateStart, dateEnd, sources, tmbIds, chatSearch, feedbackType, unreadOnly, page, pageSize |
| `getLogKeys` | LogTable | 组件挂载 + appId 变化 | `GET /api/core/app/logs/logKeys` | `{ appId }` |
| `getTeamMembers` | LogTable | tmbInputValue 变化（isPlus） | `GET /api/support/user/team/members` | `{ searchKey }` |
| `getAppChartData` | LogChart | 筛选条件变化（isPlus 才执行） | `GET /api/core/app/logs/chartData` | appId, dateStart, dateEnd, offset, source, userTimespan, chatTimespan, appTimespan |
| `getAppTotalData` | LogChart/TotalData | appId + isPlus 变化 | `GET /api/core/app/logs/totalData` | `{ appId }` |
| `batchDeleteChatHistories` | LogTable | 点击删除确认 | `DELETE /api/core/chat/history/batchDelete` | `{ appId, chatIds }` |
| `downloadFetch('/api/core/app/logs/exportLogs')` | LogTable | 导出确认 | `POST /api/core/app/logs/exportLogs` | appId, dateStart, dateEnd, sources, tmbIds, chatSearch, logKeys, feedbackType, unreadOnly, sourcesMap, title |

### 4.2 LogTable 数据请求流程

```
组件挂载
  │
  ├── [并行] getLogKeys(appId)
  │     └─ onSuccess: 若本地 logKeys 为空则使用团队配置，否则保留本地
  │
  └── [并行] getTeamMembers(isPlus=true)
        └─ useScrollPagination, searchKey 驱动

筛选条件变化 (params 对象 deep 比较)
  └── usePagination → getAppChatLogs(params)
        └─ 返回: { data: logs[], total, pageNum, pageSize }

行点击
  └── setDetailLogsId(item.chatId) → 弹出 DetailLogsModal(dynamic import)

点击删除/批量删除
  └── batchDeleteChatHistories → 成功后 getData(pageNum) 刷新当前页
```

### 4.3 LogChart 数据请求流程

```
组件挂载 (isPlus)
  │
  ├── getAppTotalData(appId)       → totalUsers, totalChats, totalPoints
  │
  └── getAppChartData(params)      → userData[], chatData[], appData[]
        依赖: appId, dateRange, offset, chatSources,
              userTimespan, chatTimespan, appTimespan

客户端数据加工 (useMemo: formatChartData)
  ├── processChartData → 按时间粒度生成完整时间序列 + 填充空值
  ├── user: userCount, newUserCount, retentionUserCount, points, sourceCountMap
  ├── chat: chatItemCount, chatCount, pointsPerChat, errorCount, errorRate
  ├── app:  goodFeedBackCount, badFeedBackCount, avgDuration
  └── cumulative: 各维度汇总值（sum 或 avg）

非 Plus 用户
  └── 使用 fakeChartData（模拟数据），数字模糊化展示
```

### 4.4 LogKeys（列配置）持久化机制

```
localStorage key: `app_log_keys_${appId}`

优先级:
  1. 本地 localStorage 配置（个人偏好）
  2. 团队配置 teamLogKeys（接口拉取）
  3. DefaultAppLogKeys（默认值）

showSyncPopover 逻辑:
  本地启用列 !== 团队启用列 → 显示同步提示 Popover
```

---

## 五、交互行为清单

| 编号 | 触发操作 | 页面响应 |
|------|---------|---------|
| IB-01 | 点击「应用数据」Tab | viewMode → 'chart'，渲染 LogChart（isPlus 才可用） |
| IB-02 | 点击「日志明细」Tab | viewMode → 'table'，渲染 LogTable |
| IB-03 | 非 Plus 用户点击「应用数据」Tab | 显示「升级」ProText 按钮，图表内容模糊处理 |
| IB-04 | 更改日期范围 | dateRange 更新 → LogTable/LogChart 同步重新请求 |
| IB-05 | 更改来源筛选 | chatSources 更新 → 触发列表/图表刷新 |
| IB-06 | LogTable 点击表格行 | 打开 DetailLogsModal（chatId） |
| IB-07 | LogTable 勾选多行 → 点击「删除(N)」 | 弹出确认框 → 确认后批量删除并刷新 |
| IB-08 | LogTable 点击行内删除图标 | PopoverConfirm → 确认删除单条 |
| IB-09 | LogTable 点击「导出」 | PopoverConfirm → 确认后下载 CSV 文件 |
| IB-10 | 更改成员筛选（isPlus） | selectTmbIds → 触发列表刷新 |
| IB-11 | 输入对话搜索关键词 | chatSearch → 触发列表刷新 |
| IB-12 | 点击反馈列标题 | FeedbackTypeFilter 弹出 → 选择类型 → feedbackType 更新 |
| IB-13 | LogChart 切换时间粒度 | userTimespan/chatTimespan/appTimespan → 图表数据重算 |
| IB-14 | LogTable 列配置 Popover | 开关列显示/隐藏，写入 localStorage |
| IB-15 | 出现同步提示 Popover | 本地列配置 ≠ 团队配置时，提供「同步」操作 |

---

## 六、边界条件与异常状态

| 场景 | 处理方式 |
|------|---------|
| 日志列表为空 | 显示 `EmptyTip`（`t('app:logs_empty')`） |
| 非 Plus 用户查看图表 | 使用 `fakeChartData`，数字 `blur(7.5px)`，显示升级引导 |
| 成员下拉（isPlus=false） | 隐藏成员筛选 Selector |
| 导出数量超限 | PopoverConfirm 内显示 total 数量提示 |
| logKeys 本地配置与团队配置不一致 | 显示 `SyncLogKeysPopover` |
| 加载中 | MyBox `isLoading` 覆盖整个区域 |
| `AI-TODO[T-01]` 详情弹窗的数据加载失败处理 | 建议确认方式: 查阅 DetailLogsModal 实现 |
| `AI-TODO[T-02]` 导出失败时的错误反馈方式 | 建议确认方式: 查阅 downloadFetch 实现 |

---

## 七、关键工具 Hooks

| Hook | 用途 |
|------|------|
| `usePagination(getAppChatLogs)` | 分页获取日志列表，params 变化自动刷新 |
| `useScrollPagination(getTeamMembers)` | 成员列表滚动分页加载 |
| `useRequest(getLogKeys)` | 手动模式，获取团队列配置 |
| `useRequest(getAppChartData)` | 图表数据，isPlus=false 时 manual=true |
| `useTableMultipleSelect` | 表格多选逻辑 + FloatingActionBar |
| `useMultipleSelect` | 来源、成员多选下拉 |
| `useLocalStorageState` | 列配置持久化到 localStorage |
| `useContextSelector(AppContext)` | 读取 appId、appDetail.name |
| `useConfirm` | 批量删除确认弹窗 |

---

## AI-TODO 汇总（待人工确认）

| 编号 | 所在章节 | 不确定内容 | 建议确认方式 |
|------|---------|-----------|------------|
| T-01 | 六、边界条件 | DetailLogsModal 加载失败时的错误处理方式 | 查阅 `DetailLogsModal.tsx` 实现 |
| T-02 | 六、边界条件 | 导出接口失败时前端反馈形式（Toast/弹窗） | 查阅 `downloadFetch` 工具函数 |
