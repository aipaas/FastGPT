# 前端 UI 重构：Naive UI（2026-10-10）

## 目标

在不改变任何现有业务逻辑的前提下，把平台界面从"自写 CSS + 原生控件"整体迁移到开源组件库，
提升视觉一致性与交互体验（提示、确认、加载、空态、响应式）。

## 组件库选型：Naive UI

| 候选 | 结论 |
|------|------|
| **Naive UI** | ✅ 选定。Vue 3 原生（本项目即 Vue 3 + TS + Vite），零第三方运行时依赖、TS 类型完备、主题可全量覆写（亮/暗）、组件齐全（Layout/Menu/DataTable/Form/Modal/Log/Tree/Code/Slider…），且不需要额外图标库（沿用内联 SVG） |
| Element Plus | 生态大，但视觉偏传统后台，主题定制需 SCSS 变量覆盖，与现有暗色令牌迁移成本更高 |
| Ant Design Vue | 体积与依赖更重（dayjs 等），风格与现有 Sky-blue 主色差异大 |
| MUI / Chakra UI | React 生态，技术栈不匹配 |

只新增 1 个生产依赖 `naive-ui`（21 个子包），未引入图标库、未引入额外构建插件。

## 主要改动点

### 布局与导航
- 新增 `AppShell.vue`：Naive `n-layout` 三段式布局（顶栏 + 可折叠侧边栏 + 内容区）
- 新增 `AppSidebar.vue`：`n-menu` 分组导航（资源 / 工具），替代原横向 `TabNav`（已删除）
- `AppHeader.vue` 重写：品牌区 + 待办角标（`n-badge`）+ 明暗切换 + 用户下拉（`n-dropdown`：改密码 / 登出）
- 响应式：窗口 < 900px 时侧边栏转为 `n-drawer` 抽屉，顶栏出现菜单按钮

### 主题
- 新增 `src/config/theme.ts`：亮/暗两套 `themeOverrides`，沿用原主色（亮 `#5B8FB9` / 暗 `#38BDF8`）
- `App.vue` 改为 `n-config-provider` + `n-message-provider` + `n-dialog-provider` + `n-notification-provider` + `n-global-style`，明暗仍由 `theme` store 的 `data-theme` 驱动

### 数据展示
- `DataTable.vue`：原生 `table` → `n-data-table`（列定义 + render 函数，保留外键/链接/复制/探测/编辑删除逻辑），横向滚动、空态 `n-empty`
- `PaginationBar.vue` → `n-pagination`；`FilterBar.vue` → `n-radio-button` 分段过滤
- `ToolsPanel.vue`：工具入口改为 `n-grid` 响应式卡片（2/3/4/5/6 列），带图标与说明文案

### 表单与弹窗
- `FormModal` / `LoginModal` / `TodoModal` / `ChangePasswordModal` / `DeployModal` / `BelloDeployModal`：
  原生弹窗 → `n-modal preset="card"`，表单 → `n-form` + `n-input` / `n-input-number` / `n-select` / `n-switch`
- 部署日志：`div.deploy-log` → `n-log`（自动滚动、等宽、trim）
- 9 个大型弹窗（ModelConfig / ScheduledTasks / MockLLM / MockTools / MockFiles / MockSites / MockLdap / MockDingtalk / MonitorDeploy）：
  原生 `button` → `n-button`、`input` → `n-input` / `n-input-number` / `n-checkbox`；主弹窗外壳统一为 `n-modal`（内部业务脚本零改动）
- Mock 钉钉 / Mock LDAP 两个弹窗的 UI 层重写为 Naive：配置列表 `n-data-table`、表单 `n-form` + 数量快捷按钮 + `n-slider`、
  数据页 `n-tabs`（数据 / 接入说明 / 调用留痕）、部门 `n-tree`、代码块 `n-code`、清单步骤 `n-collapse`

### 交互反馈
- 新增 `src/utils/notify.ts`：把散落的 `alert` / `confirm` 统一为 Naive `message` / `dialog`（`stores/table.ts` 与各弹窗已接入）

### 样式
- `assets/style.css` 精简为：设计令牌 + 重置 + 滚动条 + 二级弹窗/原生 select·table 的最小兼容样式，
  其余全部交给 Naive 主题

## 验证

- `vue-tsc -b` 类型检查通过
- `npm run build` 构建通过（dist 1.26 MB / gzip 358 KB）
- 后端静态托管 `frontend/dist`，重启或刷新即生效

## 备注

- 迁移过程中曾误删两个未纳入版本控制的弹窗模板（MockDingtalk / MockLdap），其 script 层完整保留，UI 层已按 Naive 重写
- 一次性的 `.ui_migrate.ps1` 迁移脚本位于仓库根目录，可随时删除
- 后续可选优化：改按需 `import` 或引入 `unplugin-vue-components` 可进一步减小打包体积
