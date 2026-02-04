# Dashboard 子导航动态生成逻辑详解

## 📋 概述

Dashboard 的侧边导航中有两个模块的子导航是**动态生成**的：
1. **模板市场**（Template Market）- 根据模板标签动态生成
2. **插件管理**（System Plugin）- 根据插件组动态生成

## 🎨 模板市场子导航生成

### 数据来源

#### API 接口
```typescript
// projects/app/src/web/core/app/api/template.ts
export const getTemplateTagList = () => {
  return useSystemStore.getState()?.feConfigs?.isPlus
    ? GET<TemplateTypeSchemaType[]>('/proApi/core/app/template/getTemplateTypes')
    : Promise.resolve(defaultTemplateTypes);
};
```

#### 数据类型
```typescript
// packages/global/core/app/type.d.ts
export type TemplateTypeSchemaType = {
  typeName: string;    // 标签名称（支持 i18n key）
  typeId: string;      // 标签 ID
  typeOrder: number;   // 排序顺序
};
```

#### 默认数据（非 Plus 版本）
```typescript
// packages/web/core/workflow/constants.ts
export const defaultTemplateTypes: TemplateTypeSchemaType[] = [
  {
    typeName: i18nT('common:templateTags.Writing'),
    typeId: AppTemplateTypeEnum.writing,
    typeOrder: 0
  },
  {
    typeName: i18nT('common:templateTags.Image_generation'),
    typeId: AppTemplateTypeEnum.imageGeneration,
    typeOrder: 1
  },
  {
    typeName: i18nT('common:templateTags.Web_search'),
    typeId: AppTemplateTypeEnum.webSearch,
    typeOrder: 2
  },
  {
    typeName: i18nT('common:templateTags.Roleplay'),
    typeId: AppTemplateTypeEnum.roleplay,
    typeOrder: 3
  },
  {
    typeName: i18nT('common:templateTags.Office_services'),
    typeId: AppTemplateTypeEnum.officeServices,
    typeOrder: 4
  }
];
```

### 生成逻辑

#### 1. 数据获取
```typescript
// projects/app/src/pageComponents/dashboard/Container.tsx
const { data: templateTags = [], loading: isLoadingTemplatesTags } = useRequest2(
  () =>
    currentTab === TabEnum.app_templates
      ? getTemplateTagList().then((res) => [
          // 添加"推荐"标签
          {
            typeId: AppTemplateTypeEnum.recommendation,
            typeName: t('app:templateMarket.templateTags.Recommendation'),
            typeOrder: 0
          },
          ...res
        ])
      : Promise.resolve([]),
  {
    manual: false,
    refreshDeps: [currentTab]
  }
);
```

#### 2. 模板列表获取
```typescript
const { data: templateList = [], loading: isLoadingTemplates } = useRequest2(
  () =>
    currentTab === TabEnum.app_templates
      ? getTemplateMarketItemList({ type: appType })
      : Promise.resolve([]),
  {
    manual: false,
    refreshDeps: [currentTab, appType]
  }
);
```

#### 3. 子导航生成
```typescript
const groupList = useMemo(() => {
  const groups = [
    // ... 其他分组
    
    // 模板市场分组
    {
      groupId: TabEnum.app_templates,
      groupAvatar: 'common/templateMarket',
      groupName: t('common:template_market'),
      children: [
        // 过滤并映射模板标签
        ...templateTags
          .map((tag) => {
            // 筛选出包含该标签的模板
            const templates = templateList.filter((template) =>
              template.tags.includes(tag.typeId)
            );
            return {
              ...tag,
              templates
            };
          })
          // 只保留有模板的标签
          .filter((tag) => tag.templates.length > 0)
          .map((tag, index) => ({
            typeId: tag.typeId,
            typeName: t(tag.typeName as any),
            isActive: index === 0 && !currentType
          })),
        
        // 添加"贡献模板"入口（如果配置了）
        ...(feConfigs?.appTemplateCourse
          ? [
              {
                typeId: AppTemplateTypeEnum.contribute,
                typeName: t('common:contribute_app_template'),
                onClick: () => {
                  window.open(feConfigs.appTemplateCourse);
                }
              }
            ]
          : [])
      ]
    }
  ];

  return groups;
}, [currentType, feConfigs.appTemplateCourse, t, templateList, templateTags]);
```

### 生成流程图

```
┌─────────────────────────────────────────────────────────────┐
│                    1. 进入模板市场页面                        │
│                  (/dashboard/templateMarket)                 │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│              2. 调用 getTemplateTagList()                    │
│         ┌─────────────────────────────────────┐             │
│         │  Plus 版本: 从后端 API 获取          │             │
│         │  非Plus: 使用默认 defaultTemplateTypes│             │
│         └─────────────────────────────────────┘             │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│              3. 添加"推荐"标签到列表顶部                      │
│         { typeId: 'recommendation', typeName: '推荐' }       │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│              4. 获取模板列表 (templateList)                   │
│              getTemplateMarketItemList()                     │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│              5. 为每个标签筛选关联的模板                      │
│         templates = templateList.filter(t =>                 │
│           t.tags.includes(tag.typeId)                        │
│         )                                                    │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│              6. 过滤掉没有模板的标签                          │
│         .filter(tag => tag.templates.length > 0)            │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│              7. 映射为子导航项                                │
│         { typeId, typeName, isActive }                      │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│              8. 添加"贡献模板"入口（可选）                    │
│         如果配置了 feConfigs.appTemplateCourse               │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│              9. 渲染侧边导航                                  │
└─────────────────────────────────────────────────────────────┘
```

### 关键特性

#### 1. 动态过滤
- 只显示**至少包含一个模板**的标签
- 如果某个标签下没有模板，该标签不会显示在导航中

#### 2. 国际化支持
```typescript
typeName: t(tag.typeName as any)
```
- `tag.typeName` 可以是 i18n key（如 `'common:templateTags.Writing'`）
- 通过 `t()` 函数转换为对应语言的文本

#### 3. 排序
- "推荐"标签始终在第一位（`typeOrder: 0`）
- 其他标签按照 `typeOrder` 排序

#### 4. 外部链接
```typescript
{
  typeId: AppTemplateTypeEnum.contribute,
  typeName: t('common:contribute_app_template'),
  onClick: () => {
    window.open(feConfigs.appTemplateCourse);
  }
}
```
- "贡献模板"是一个外部链接
- 点击后在新窗口打开配置的 URL

## 🔌 插件管理子导航生成

### 数据来源

#### API 接口
```typescript
// projects/app/src/web/core/app/api/plugin.ts
export const getPluginGroups = () => {
  return useSystemStore.getState()?.feConfigs?.isPlus
    ? GET<PluginGroupSchemaType[]>('/proApi/core/app/plugin/getPluginGroups')
    : Promise.resolve([defaultGroup]);
};
```

#### 数据类型
```typescript
// packages/service/core/app/plugin/type.d.ts
export type PluginGroupSchemaType = {
  groupId: string;          // 插件组 ID
  groupAvatar: string;      // 插件组图标
  groupName: string;        // 插件组名称（支持 i18n key）
  groupTypes: TGroupType[]; // 插件类型列表
  groupOrder: number;       // 排序顺序
};

export type TGroupType = {
  typeId: string;    // 类型 ID
  typeName: string;  // 类型名称（支持 i18n key）
};
```

#### 默认数据（非 Plus 版本）
```typescript
// 需要查看 defaultGroup 的定义
// 通常包含一些默认的插件组
```

### 生成逻辑

#### 1. 数据获取
```typescript
const { data: pluginGroups = [], loading: isLoadingToolGroups } = useRequest2(
  () =>
    getPluginGroups().then((res) =>
      res.map((item) => ({
        ...item,
        // 为每个插件组添加"全部"类型
        groupTypes: [
          {
            typeId: 'all',
            typeName: t('app:type.All')
          },
          ...item.groupTypes
        ]
      }))
    ),
  {
    manual: false
  }
);
```

#### 2. 子导航生成
```typescript
const groupList = useMemo(() => {
  const groups = [
    // 团队应用分组
    {
      groupId: TabEnum.apps,
      groupAvatar: 'common/app',
      groupName: t('common:core.module.template.Team app'),
      children: [
        { typeId: 'all', typeName: t('app:type.All') },
        { typeId: AppTypeEnum.assistant, typeName: t('app:type.Smart customer service') },
        // ...
      ]
    },
    
    // 动态生成插件组
    ...pluginGroups.map((group) => ({
      groupId: group.groupId,
      groupAvatar: group.groupAvatar,
      groupName: t(group.groupName as any),
      children: group.groupTypes.map((type, index) => ({
        typeId: type.typeId,
        typeName: t(type.typeName as any),
        isActive: index === 0 && !currentType
      }))
    })),
    
    // 模板市场分组
    // ...
  ];

  return groups;
}, [currentType, pluginGroups, t]);
```

### 生成流程图

```
┌─────────────────────────────────────────────────────────────┐
│              1. 进入插件管理页面                              │
│            (/dashboard/[pluginGroupId])                     │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│              2. 调用 getPluginGroups()                       │
│         ┌─────────────────────────────────────┐             │
│         │  Plus 版本: 从后端 API 获取          │             │
│         │  非Plus: 使用默认 defaultGroup       │             │
│         └─────────────────────────────────────┘             │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│              3. 为每个插件组添加"全部"类型                    │
│         groupTypes: [                                       │
│           { typeId: 'all', typeName: '全部' },              │
│           ...original groupTypes                            │
│         ]                                                    │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│              4. 映射为侧边导航分组                            │
│         每个插件组成为一个独立的导航分组                      │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│              5. 映射插件类型为子导航项                        │
│         children: groupTypes.map(type => ({                 │
│           typeId: type.typeId,                              │
│           typeName: t(type.typeName),                       │
│           isActive: index === 0 && !currentType             │
│         }))                                                  │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│              6. 渲染侧边导航                                  │
│         每个插件组显示为一个可展开的分组                      │
└─────────────────────────────────────────────────────────────┘
```

### 关键特性

#### 1. 多插件组支持
- 可以为不同的插件类型创建多个分组
- 每个分组有独立的 ID、图标和名称

#### 2. 自动添加"全部"选项
```typescript
groupTypes: [
  {
    typeId: 'all',
    typeName: t('app:type.All')
  },
  ...item.groupTypes
]
```
- 每个插件组的第一个选项始终是"全部"
- 用于显示该组下的所有插件

#### 3. 国际化支持
```typescript
groupName: t(group.groupName as any)
typeName: t(type.typeName as any)
```
- `groupName` 和 `typeName` 都支持 i18n key
- 通过 `t()` 函数转换

#### 4. 动态路由
```typescript
// 路由示例
/dashboard/[pluginGroupId]        // 插件组列表页
/dashboard/[pluginGroupId]?type=xxx  // 特定类型的插件
```
- 使用 Next.js 动态路由
- `pluginGroupId` 从 URL 参数获取

## 🔄 数据流对比

### 模板市场 vs 插件管理

| 特性 | 模板市场 | 插件管理 |
|------|---------|---------|
| **数据来源** | `getTemplateTagList()` | `getPluginGroups()` |
| **Plus 版本** | 后端 API | 后端 API |
| **非 Plus 版本** | `defaultTemplateTypes` | `defaultGroup` |
| **分组数量** | 1 个（模板市场） | 多个（每个插件组一个） |
| **子项数量** | 动态（根据模板数量过滤） | 固定（来自配置） |
| **过滤逻辑** | 只显示有模板的标签 | 显示所有配置的类型 |
| **特殊项** | "推荐" + "贡献模板" | "全部" |
| **路由** | `/dashboard/templateMarket` | `/dashboard/[pluginGroupId]` |

## 🎯 实际使用示例

### 模板市场导航结构

```
模板市场 ▼
  ├─ 推荐          (typeId: 'recommendation')
  ├─ 写作助手      (typeId: 'writing')
  ├─ 图像生成      (typeId: 'imageGeneration')
  ├─ 网络搜索      (typeId: 'webSearch')
  ├─ 角色扮演      (typeId: 'roleplay')
  ├─ 办公服务      (typeId: 'officeServices')
  └─ 贡献模板      (外部链接)
```

### 插件管理导航结构

```
团队应用 ▼
  ├─ 全部
  ├─ 智能客服
  ├─ 简单应用
  ├─ 工作流
  └─ 插件

AI 助手 ▼        (插件组 1)
  ├─ 全部
  ├─ 对话类
  └─ 工具类

数据处理 ▼      (插件组 2)
  ├─ 全部
  ├─ 数据导入
  └─ 数据导出

模板市场 ▼
  └─ (同上)
```

## 🛠️ 自定义和扩展

### 添加新的模板标签

#### 1. 后端配置（Plus 版本）
```typescript
// 调用后端 API 添加新标签
POST /proApi/core/app/template/addTemplateType
{
  "typeName": "common:templateTags.NewCategory",
  "typeId": "newCategory",
  "typeOrder": 5
}
```

#### 2. 前端默认配置（非 Plus 版本）
```typescript
// packages/web/core/workflow/constants.ts
export const defaultTemplateTypes: TemplateTypeSchemaType[] = [
  // ... 现有标签
  {
    typeName: i18nT('common:templateTags.NewCategory'),
    typeId: AppTemplateTypeEnum.newCategory,
    typeOrder: 5
  }
];
```

#### 3. 添加国际化文本
```typescript
// locales/zh-CN/common.json
{
  "templateTags": {
    "NewCategory": "新分类"
  }
}

// locales/en/common.json
{
  "templateTags": {
    "NewCategory": "New Category"
  }
}
```

### 添加新的插件组

#### 1. 后端配置（Plus 版本）
```typescript
// 调用后端 API 添加新插件组
POST /proApi/core/app/plugin/addPluginGroup
{
  "groupId": "newPluginGroup",
  "groupAvatar": "common/newPlugin",
  "groupName": "common:pluginGroups.NewGroup",
  "groupTypes": [
    {
      "typeId": "type1",
      "typeName": "common:pluginTypes.Type1"
    }
  ],
  "groupOrder": 1
}
```

#### 2. 前端默认配置（非 Plus 版本）
```typescript
// 需要修改 defaultGroup 的定义
const defaultGroup: PluginGroupSchemaType = {
  groupId: 'newPluginGroup',
  groupAvatar: 'common/newPlugin',
  groupName: 'common:pluginGroups.NewGroup',
  groupTypes: [
    {
      typeId: 'type1',
      typeName: 'common:pluginTypes.Type1'
    }
  ],
  groupOrder: 1
};
```

## 📊 性能优化

### 1. 按需加载
```typescript
// 只在当前标签页时才加载数据
const { data: templateTags } = useRequest2(
  () =>
    currentTab === TabEnum.app_templates
      ? getTemplateTagList()
      : Promise.resolve([]),
  {
    manual: false,
    refreshDeps: [currentTab]
  }
);
```

### 2. 数据缓存
- 使用 `useRequest2` 的缓存机制
- 避免重复请求相同数据

### 3. 计算优化
```typescript
// 使用 useMemo 缓存计算结果
const groupList = useMemo(() => {
  // 复杂的计算逻辑
}, [currentType, pluginGroups, t, templateList, templateTags]);
```

## 🐛 常见问题

### 问题 1：模板标签不显示

**可能原因**：
1. 标签下没有模板
2. API 请求失败
3. 类型过滤逻辑错误

**排查步骤**：
```typescript
// 检查原始标签数据
console.log('templateTags:', templateTags);

// 检查模板列表
console.log('templateList:', templateList);

// 检查过滤后的结果
const filteredTags = templateTags
  .map((tag) => {
    const templates = templateList.filter((template) =>
      template.tags.includes(tag.typeId)
    );
    return { ...tag, templates };
  })
  .filter((tag) => tag.templates.length > 0);
console.log('filteredTags:', filteredTags);
```

### 问题 2：插件组不显示

**可能原因**：
1. API 请求失败
2. 权限不足
3. 配置错误

**排查步骤**：
```typescript
// 检查插件组数据
console.log('pluginGroups:', pluginGroups);

// 检查 Plus 配置
const feConfigs = useSystemStore.getState()?.feConfigs;
console.log('isPlus:', feConfigs?.isPlus);

// 检查 API 响应
getPluginGroups().then(console.log);
```

### 问题 3：国际化文本不显示

**可能原因**：
1. i18n key 配置错误
2. 翻译文件缺失
3. `t()` 函数调用错误

**排查步骤**：
```typescript
// 检查原始 key
console.log('typeName:', tag.typeName);

// 检查翻译结果
console.log('translated:', t(tag.typeName as any));

// 检查翻译文件
// locales/zh-CN/common.json
// locales/en/common.json
```

## 📚 相关文件

### API 层
- `projects/app/src/web/core/app/api/template.ts` - 模板 API
- `projects/app/src/web/core/app/api/plugin.ts` - 插件 API

### 类型定义
- `packages/global/core/app/type.d.ts` - 模板类型
- `packages/service/core/app/plugin/type.d.ts` - 插件类型

### 常量配置
- `packages/web/core/workflow/constants.ts` - 默认模板类型

### 组件
- `projects/app/src/pageComponents/dashboard/Container.tsx` - 导航容器

### 文档
- `docs/Dashboard导航条架构文档.md` - 导航架构总览
- `docs/Dashboard子导航动态生成逻辑.md` - 本文档
