### 3.2 ChatSlider（主导航侧边栏）

**文件**：`projects\app\src\pageComponents\chat\SfSlider\index.tsx`

```
ChatSlider [MotionFlex, h=100%, flexDir=column]
├── LogoSection               # Logo 区域（展开显示宽图，折叠显示方图）
│   ├── 展开态：Image (135x33px) + 折叠按钮图标
│   └── 折叠态：Image (33x33px)
│
├── NavigationSection         # 导航菜单区
│   ├── 折叠态：仅图标 ActionButton（展开/HOME/收藏/团队应用）
│   └── 展开态：图标+文字 ActionButton（HOME/收藏/团队应用）
│
├── [展开态] AnimatedSection  # 最近使用应用列表区
│   ├── MyDivider
│   ├── 标题行："最近使用"
│   └── MyBox [滚动容器]
│       └── 应用列表项 (Avatar + name)
│
└── BottomSection             # 底部区域
    ├── 设置按钮（管理员+Plus版本）
    └── UserAvatarPopover / 未登录占位
```

**折叠动画**：使用 `framer-motion`，宽度由父级 `Box` 控制（`72px ↔ 220px`），内部通过 `AnimatePresence + MotionBox` 实现文字淡入淡出。

使用MCP mcp_getDsl工具获取交互稿的DSL配置,整理出布局信息。
基于最新的布局信息完成修改