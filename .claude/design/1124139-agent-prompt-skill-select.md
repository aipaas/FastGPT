# IPD 1124139【澄清】Agent提示词支持选择Skill并提示选择方式 — 设计文档

## 一、需求解读

> Agent配置提示词这里，当前是@去选择可用工具的，要加上 Skill，放在第一个选项中，交互方式和工具一致；同时，在"提示词"label旁增加灰色文字提示"@选择工具/Skill 等"

两个交付点：
1. @ 菜单新增 **Skill** 分类（放第一个选项，交互与工具一致）
2. "提示词" label 旁新增灰色提示

改动范围：**工作流 Agent 节点** + **Agent 类型应用**（两处）。

## 二、现状梳理

| 项 | 工作流 Agent 节点 (NodeAgent) | Agent 类型应用 (ChatAgent/EditForm) |
|---|---|---|
| @ 菜单 (SkillPickerPlugin) | ✅ 已接入 | ✅ 已接入 |
| @ 菜单首列分类 | 系统工具 / 我的工具 / 我的Agent —— **无 Skill** | 同左（共享 useSkillManager） |
| "提示词"灰色提示 | ✅ 已有 `PromptSkillTip`："@选择 Skill 及工具，"/"选择变量" | ❌ 无 |
| Skill 手动选择区（skills 字段） | ✅ SkillSelectModal + skills input | ✅ SkillSelect |
| {{@id@}} 标签渲染 | ✅ SkillLabelPlugin | ✅ 同左 |

关键结论：
- 两处**共享** `useSkillManager` hook（`projects/app/src/pageComponents/app/detail/Edit/ChatAgent/hooks/useSkillManager.tsx`）构建 @ 菜单首列 → 加 "Skill" 分类只改这一处，两处同时生效。
- Skill（AgentSkill 技能）数据源：`getSkillList({ source: 'mine', parentId })`，支持文件夹（`AgentSkillTypeEnum.folder`）。
- 技能存于 `selectedAgentSkills`（应用）/ `skills` input（工作流节点）。
- `{{@id@}}` 仅是编辑器内展示占位符，运行时**不被解析**；真正执行依赖 `skills`/`selectedTools` 结构化字段。
- `useSkillManager` 目前只接收 tools 字段的 setter，不接收 skills 字段的 setter。

## 三、已确认决策（用户）

1. **Skill 存储**：@ 选中 Skill → 插入 `{{@skillId@}}` 到提示词 + 同步写入 skills 字段（与工具一致）。
2. **提示文案**：工作流节点保留现有文案；Agent 类型应用新增需求文案"@选择工具/Skill 等"。
3. **文件夹**：@ 菜单中 Skill 分类支持文件夹多级展开（与"我的工具"一致）。
4. **标签渲染**：@ 选中 Skill 后占位符渲染成技能标签（合并进 SkillLabelPlugin 的 selectedSkills）。

## 四、实现方案

### ① useSkillManager.tsx（核心，一处改两处生效）

- 新增入参：`selectedAgentSkills`、`onAddSkill(skill)`、`onRemoveSkill(skillId)`。
- `skillOption.list` 首位新增分类：
  ```ts
  { id: 'skill', label: t('skill:xxx'), icon: 'core/skill/default', canClick: false }
  ```
- `onSelect('skill')`：
  - 加载根目录 `getSkillList({ source: 'mine', parentId: '' })`；
  - 映射为 `SkillItemType`：`id: _id`、`label: name`、`icon: avatar`、`isFolder: type === AgentSkillTypeEnum.folder`、`canClick: !isFolder`、`description`；
  - `onFolderLoad(folderId)`：`getSkillList({ source: 'mine', parentId: folderId })` 递归加载；
  - `onClick(skillId)`：去重 → `onAddSkill({ skillId, name, description, avatar })` → 返回 skillId 插入 `{{@skillId@}}`。
- `selectedSkills`：合并 `selectedAgentSkills` → `SkillLabelItemType`（`id: skillId`、`name`、`icon: avatar`、`skillType: FlowNodeTypeEnum.tool`、`status: 'noConfig'`），使技能占位符渲染为黄色标签。

### ② 调用方接线

- `useAgentSkillManager.ts`（NodeAgent）：从 `skillsInput` 读出选中技能，传入 `selectedAgentSkills`/`onAddSkill`/`onRemoveSkill`。
- `ChatAgent/EditForm.tsx`：把现有 `selectedAgentSkills`/`onAddSkill`/`onRemoveSkill` 传给 `useSkillManager`。

### ③ ChatAgent/EditForm.tsx —— 灰色提示

"提示词" `FormLabel` 旁新增灰色提示，复用 NodeAgent `PromptSkillTip` 样式（11px / `myGray.500` / info 图标），文案"@选择工具/Skill 等"。

### ④ i18n（zh-CN/zh-Hant/en）

新增 Skill 分类名 key、提示文案 key（复用/新增 `workflow:agent.*` 命名空间）。

## 五、不改动

- `SkillPickerPlugin`、`SkillLabelPlugin`、`PromptEditor` —— 复用现有 @ 交互与标签机制。
- 运行时（`{{@id@}}` 不解析，执行依赖 skills 字段）—— 现有逻辑已满足。

## 六、验证

1. 两处编辑页 @ 菜单首列为"Skill"，可逐级进文件夹选中；
2. 选中后：提示词插入 `{{@skillId@}}`、skills 字段同步新增、标签正常渲染；
3. 局部 lint + 构建通过。

---

## TODO List

- [x] 1. `useSkillManager.tsx` 新增入参 `selectedAgentSkills`/`onAddAgentSkill`/`onRemoveAgentSkill`
- [x] 2. `useSkillManager.tsx` 在 `skillOption.list` 首位新增 "Skill" 分类 + `onSelect('skill')` + 文件夹加载 + onClick 添加技能
- [x] 3. `useSkillManager.tsx` `selectedSkills` 合并技能，支持标签渲染
- [x] 4. `useAgentSkillManager.ts`（NodeAgent）传入 skills setter
- [x] 5. `ChatAgent/EditForm.tsx` 传入 skills setter + "提示词"灰色提示
- [x] 6. i18n 三语新增 key（`app.my_skills` / `app.agent_prompt_select_tip`）
- [x] 7. typecheck + eslint 验证通过
