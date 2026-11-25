import { h } from 'vue'
import type { TableName } from '../types'

export interface NavItem {
  key: string
  label: string
  /** 内联 SVG（不引入图标库，沿用原有图形） */
  icon: string
  disabled?: boolean
  desc?: string
}

/** 资源视图（对应后端 6 张表，切换逻辑不变） */
export const resourceTabs: Array<{ key: TableName; label: string; icon: string; desc: string }> = [
  {
    key: 'bare_metals',
    label: '裸金属',
    desc: '裸金属服务器资源',
    icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M12 7V3"/><path d="M2 13h20"/><circle cx="7" cy="17" r="1"/><circle cx="17" cy="17" r="1"/></svg>',
  },
  {
    key: 'models',
    label: '模型',
    desc: 'AI 模型与接口探测',
    icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a4 4 0 0 1 4 4c0 1.5-.8 2.8-2 3.4V11h3a3 3 0 0 1 3 3v1.6c1.2.6 2 1.9 2 3.4a4 4 0 0 1-8 0c0-1.5.8-2.8 2-3.4V14a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v1.6c1.2.6 2 1.9 2 3.4a4 4 0 0 1-8 0c0-1.5.8-2.8 2-3.4V14a3 3 0 0 1 3-3h3V9.4C8.8 8.8 8 7.5 8 6a4 4 0 0 1 4-4z"/></svg>',
  },
  {
    key: 'hci',
    label: 'HCI',
    desc: 'HCI 超融合环境',
    icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><circle cx="6" cy="6" r="1"/><circle cx="6" cy="18" r="1"/><path d="M18 6h-8"/><path d="M18 18h-8"/></svg>',
  },
  {
    key: 'fastgpt_envs',
    label: 'FastGPT',
    desc: 'FastGPT 部署环境',
    icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/></svg>',
  },
  {
    key: 'databases',
    label: '数据库',
    desc: '数据库实例',
    icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>',
  },
]

/** 工具入口（点击行为与重构前完全一致） */
export const toolItems: NavItem[] = [
  {
    key: 'bello-deploy',
    label: 'FastGPT 部署',
    desc: '调用 HCI API 一键部署虚拟机',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>',
  },
  {
    key: 'vma-trial',
    label: 'FastGPT 周期部署',
    desc: '按周期任务定时部署最新 VMA：清理旧机 → 安装配 IP → 自动配置模型',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18"/><path d="M8 2v4M16 2v4"/><path d="m9 15 2 2 4-4"/></svg>',
  },
  {
    key: 'update',
    label: 'FastGPT 更新',
    desc: '更新已部署环境的构建包',
    icon: '<svg width="24" height="24" viewBox="0 0 1024 1024" fill="currentColor"><path d="M43.52 541.44A32 32 0 0 1 11.52 512a500.48 500.48 0 0 1 932.48-256 30.08 30.08 0 0 1 0 32 32 32 0 0 1-28.16 16h-221.44a32 32 0 0 1-32-32 32 32 0 0 1 32-32h161.92A436.48 436.48 0 0 0 75.52 512a32 32 0 0 1-32 29.44zM512 1009.92a495.36 495.36 0 0 1-425.6-237.44 32 32 0 0 1 0-32 32.64 32.64 0 0 1 28.16-16.64h196.48a32 32 0 1 1 0 64H175.36A437.12 437.12 0 0 0 948.48 512a32 32 0 0 1 64 0A500.48 500.48 0 0 1 512 1009.92z"/></svg>',
  },
  {
    key: 'scheduled-tasks',
    label: 'FastGPT 配置升级定时任务',
    desc: '定时自动更新配置',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  },
  {
    key: 'fastgpt-images',
    label: 'FastGPT 镜像列表',
    desc: '内网 registry 各组件与 tag，一键复制拉取命令',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 3 7l9 5 9-5-9-5z"/><path d="M3 12l9 5 9-5"/><path d="M3 17l9 5 9-5"/></svg>',
  },
  {
    key: 'mock-llm',
    label: 'mock 模型',
    desc: 'OpenAI 兼容本地模型服务',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/><circle cx="9" cy="10" r="1" fill="currentColor"/><circle cx="15" cy="10" r="1" fill="currentColor"/><path d="M9 13s1 1 3 1 3-1 3-1"/></svg>',
  },
  {
    key: 'mock-tools',
    label: 'mock 工具调用',
    desc: 'HTTP / MCP 工具调用验证',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
  },
  {
    key: 'mock-files',
    label: 'mock 文件数据库',
    desc: 'FastGPT API 知识库契约验证',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M8 13h8M8 16h5"/></svg>',
  },
  {
    key: 'mock-sites',
    label: 'mock 网站数据库',
    desc: '通用知识库「网页链接」抓取验证',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
  },
  {
    key: 'mock-ldap',
    label: 'mock LDAP',
    desc: 'SSO 成员 / 组织同步验证',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="7" ry="3"/><path d="M5 5v7c0 1.7 3.1 3 7 3s7-1.3 7-3V5"/><path d="M5 12v7c0 1.7 3.1 3 7 3s7-1.3 7-3v-7"/><path d="M9 9h.01M9 16h.01"/></svg>',
  },
  {
    key: 'mock-oauth2',
    label: 'mock OAuth2',
    desc: 'FastGPT SSO OAuth2 登录验证',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M10.85 12.15 19 4"/><path d="M18 5l2 2"/><path d="M15 8l2 2"/></svg>',
  },
  {
    key: 'mock-dingtalk',
    label: 'mock 钉钉同步',
    desc: '钉钉通讯录同步验证',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3c-4 0-7 2.5-7 5.5 0 1.6.8 3.3 2.2 4.6L6 17.5l5-2.2c.7.1 1.4.2 2 .2 1 0 2-.2 2.9-.6l3.6 1.6-1-3.4c1.1-1.2 1.8-2.7 1.8-4.3C20.3 5.5 17.4 3 13.3 3z"/><path d="M9.5 9.2h.01M13.5 9.2h.01M9.5 12.3c1 .8 2.2.8 3.2 0"/></svg>',
  },
  {
    key: 'mock-wecom-sync',
    label: 'mock 企业微信同步',
    desc: '企业微信通讯录 / 登录验证',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4h8a4 4 0 0 1 4 4v5a4 4 0 0 1-4 4h-3l-4 3v-3H8a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4z"/><path d="M8.5 9h7M8.5 12.5h4.5"/></svg>',
  },
  {
    key: 'mock-feishu-sync',
    label: 'mock 飞书同步',
    desc: '飞书通讯录 / 登录验证',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 3 3 10.5l6 2.5 2.5 6L21 3z"/><path d="M9 13 21 3"/></svg>',
  },
  {
    key: 'monitor-deploy',
    label: 'FastGPT 配置监控',
    desc: '为目标环境注入监控组件',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>',
  },
  {
    key: 'i18n-scan',
    label: 'FastGPT 中英文扫描',
    desc: '扫描 agent-builder 与上游 FastGPT/pro 的中英文语言问题',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v14H4z"/><path d="M8 9h8M8 13h5"/><path d="m16 17 2 2 3-3"/></svg>',
  },
  {
    key: 'knowledge-base',
    label: 'FastGPT 代码图谱',
    desc: '多仓 GitNexus 图谱+语义索引同步与 MCP 接入',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6"/></svg>',
  },
  {
    key: 'defect-mcp',
    label: 'FastGPT 问题单提交',
    desc: '缺陷单 MCP 接入：在自己的 AI 客户端里取证、出稿、建单',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2h8a2 2 0 0 1 2 2v1h1.5A1.5 1.5 0 0 1 21 6.5v13A1.5 1.5 0 0 1 19.5 21h-15A1.5 1.5 0 0 1 3 19.5v-13A1.5 1.5 0 0 1 4.5 5H6V4a2 2 0 0 1 2-2z"/><path d="M9 3v3h6V3"/><path d="M8 12h8M8 16h5"/></svg>',
  },
  {
    key: 'code-review',
    label: 'FastGPT 代码review',
    desc: '图谱更新后按仓建任务，交给检视工具审本次合入内容',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4 4 8l4 4"/><path d="M16 4l4 4-4 4"/><path d="M12 3v6"/><path d="M12 12.5V21"/><circle cx="12" cy="10.2" r="1.4"/></svg>',
  },
  {
    key: 'kb-migrate',
    label: 'FastGPT 数据迁移',
    desc: '知识库三库整拷，跳过解析与索引',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 13h6"/><path d="m13 11 2 2-2 2"/></svg>',
  },
]

/** 效果测试分组：与「工具」并列的一级菜单，子项为各测试能力 */
export const effectTestItems: NavItem[] = [
  {
    key: 'parse-test',
    label: '解析测试',
    desc: '上传文件验证解析效果',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><circle cx="11" cy="15" r="2.5"/><path d="M13 17l2.5 2.5"/></svg>',
  },
]

/** 把内联 SVG 字符串包成 Naive menu / icon 可用的 render 函数 */
export function renderIcon(svg: string, size = 18) {
  return () =>
    h('span', {
      class: 'nav-svg-icon',
      style: `display:inline-flex;width:${size}px;height:${size}px`,
      innerHTML: svg,
    })
}

/** key 以此前缀开头的工具项，归入左侧「测试工具 mock」子菜单 */
export const MOCK_TOOL_PREFIX = 'mock-'

/** 版本内数据迁移：单独定位在「测试工具 mock」分组正下方（AppSidebar 特判） */
export const MIGRATE_TOOL_KEY = 'kb-migrate'

/** 按 key 查找工具项（供内容区标题与权限判断使用） */
export function findTool(key: string): NavItem | undefined {
  return toolItems.find((t) => t.key === key) ?? effectTestItems.find((t) => t.key === key)
}
