/**
 * 解析测试面板的内置 Mock 数据源（纯前端演示数据）。
 *
 * 背景：后端尚未实现解析流水线/数据集（见 ParseTestModal 头注释），此前本文件
 * 缺失导致 `vue-tsc` 无法通过、前端构建被阻塞。这里只补齐**引用契约**所需的
 * 最小数据与函数（清单 / 数据集选项 / 汇总 / ID 生成），不承载任何真实评测
 * 逻辑——后端流水线落地后整体替换本模块即可，ParseTestModal 无需改动。
 */

export interface PipelineMetricDetail {
  page: number
  textScore: number
  orderScore: number
  formulaScore: number
  formulaCdm: number
  tableScore: number
  tableTeds: number
  tableTedsS: number
  textBlocks: number
  tables: number
  formulas: number
  summary: string
}

export interface PipelineRun {
  id: string
  name: string
  triggeredAt: string
  dataset: string
  envLabel: string
  status: 'running' | 'done' | 'failed'
  textScore: number
  orderScore: number
  formulaScore: number
  formulaCdm: number
  tableScore: number
  tableTeds: number
  tableTedsS: number
  detail: PipelineMetricDetail[]
  remark?: string
}

/** 可选数据集（新建任务表单的下拉数据源） */
export const DATASET_OPTIONS: { id: string; name: string; docCount: number; description: string }[] = [
  { id: 'ds-general', name: '通用解析数据集', docCount: 12, description: '覆盖文本/公式/表格的通用文档集，用于日常回归' },
  { id: 'ds-complex', name: '复杂版式数据集', docCount: 8, description: '多栏、密集公式与合并单元格表格的高难文档集' },
  { id: 'ds-scan', name: '扫描件数据集', docCount: 6, description: '扫描 PDF 与图片型页面，验证 OCR 与版面还原' },
]

/** 生成一页评测明细（分数围绕 base 抖动，形态与 ParseTestModal.genMockDetail 一致） */
function makePage(page: number, base: number): PipelineMetricDetail {
  const j = (v: number) => Number(Math.min(0.99, v).toFixed(3))
  const ts = j(base + (page % 3) * 0.01)
  const os = j(base - (page % 2) * 0.02)
  const fs = j(base + 0.02)
  const tbs = j(base - 0.03)
  return {
    page,
    textScore: ts,
    orderScore: os,
    formulaScore: fs,
    formulaCdm: j(fs * 0.97),
    tableScore: tbs,
    tableTeds: j(tbs * 0.95),
    tableTedsS: j(tbs * 0.92),
    textBlocks: 3 + ((page * 5) % 12),
    tables: page % 3,
    formulas: page % 2,
    summary: '自动评测完成，各项解析指标已汇总',
  }
}

function makeDetail(pages: number, base: number): PipelineMetricDetail[] {
  return Array.from({ length: pages }, (_, i) => makePage(i + 1, base))
}

/** 按明细汇总各指标平均分（新建任务模拟完成后回填分数用） */
export function summarize(detail: PipelineMetricDetail[]) {
  const avg = (pick: (p: PipelineMetricDetail) => number) =>
    detail.length ? Number((detail.reduce((s, p) => s + pick(p), 0) / detail.length).toFixed(3)) : 0
  return {
    textScore: avg((p) => p.textScore),
    orderScore: avg((p) => p.orderScore),
    formulaScore: avg((p) => p.formulaScore),
    formulaCdm: avg((p) => p.formulaCdm),
    tableScore: avg((p) => p.tableScore),
    tableTeds: avg((p) => p.tableTeds),
    tableTedsS: avg((p) => p.tableTedsS),
  }
}

let runSeq = 1003

/** 新建任务的 ID 生成（同页会话内自增，仅演示用） */
export function nextRunId(): string {
  runSeq += 1
  return `pr-${runSeq}`
}

const demo1 = makeDetail(8, 0.88)
const demo2 = makeDetail(6, 0.79)

/** 面板初始清单（「刷新」按钮即重置回这份数据） */
export const PIPELINE_RUNS: PipelineRun[] = [
  {
    id: 'pr-1001',
    name: '解析评测-通用文档基线',
    triggeredAt: '2026-10-30 10:12:00',
    dataset: DATASET_OPTIONS[0].name,
    envLabel: '10.109.96.124',
    status: 'done',
    ...summarize(demo1),
    detail: demo1,
  },
  {
    id: 'pr-1002',
    name: '解析评测-复杂版式抽测',
    triggeredAt: '2026-10-31 09:40:00',
    dataset: DATASET_OPTIONS[1].name,
    envLabel: '10.109.96.125',
    status: 'done',
    ...summarize(demo2),
    detail: demo2,
  },
]
