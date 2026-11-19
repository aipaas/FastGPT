<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import {
  getDefectMcp, startDefectMcp, restartDefectMcp, stopDefectMcp, getDefectMcpCodeIndex,
  type DefectMcpInfo, type DefectMcpCodeIndexItem,
} from '../api/defect'
import { startKbGateway } from '../api/knowledge_base'
import { notifyError, notifySuccess } from '../utils/notify'

// 整页嵌入式面板（同 KnowledgeBaseModal）：由侧边导航切换，不自带关闭按钮
const props = defineProps<{ show: boolean }>()

const info = ref<DefectMcpInfo | null>(null)
const loading = ref(false)
const busy = ref(false)
const error = ref('')

/**
 * 可一起挂载的代码索引入口：平台只下发统一网关 gitnexus-all 一条。
 * 图谱选择交给它的 list_graphs（名字与「代码图谱」页的别名一致），
 * 不再按仓库下发一串 gitnexus-<别名>，避免客户端里全是同工具不同名的条目。
 */
const gateway = ref<DefectMcpCodeIndexItem | null>(null)
const gatewayBusy = ref(false)

const running = computed(() => info.value?.status === 'running')
const statusLabel = computed(() => {
  const s = info.value?.status
  return s === 'running' ? '运行中' : s === 'error' ? '异常' : '已停止'
})
const readonlyTools = computed(() => (info.value?.tools || []).filter((t) => t.readonly))
const writeTools = computed(() => (info.value?.tools || []).filter((t) => !t.readonly))

/** 合并后的 mcpServers：create-td + 统一网关，一段 JSON 一次配完 */
const mergedJson = computed(() => {
  let servers: Record<string, unknown> = {}
  try {
    servers = { ...(JSON.parse(info.value?.json_config || '{}').mcpServers || {}) }
  } catch {
    servers = {}  // 后端结构不符预期时宁可为空，也不粘出半段坏配置
  }
  if (gateway.value?.entry) servers[gateway.value.server_name] = gateway.value.entry
  return JSON.stringify({ mcpServers: servers }, null, 2)
})

/** 发给本地 agent 的整段文本：一段带约束与验收条件的话 + 可粘贴的 JSON 配置 */
const guideText = computed(() => {
  const gw = gateway.value?.entry ? gateway.value : null
  const withIndex = !!gw
  const targets = ['create-td', ...(gw ? [gw.server_name] : [])].join(' / ')
  const lines: string[] = [
    '请你帮我增量配置 MCP 工具：把下面的 mcpServers 配置合并到我本地 AI 客户端（Claude Code / Cursor / Qoder / Cherry Studio 等）的 MCP 配置里，要求：',
    '',
    `1. 只新增或更新下面 JSON 里出现的这几项（${targets}），其余已有条目原样保留，不要重排、不要覆盖；`,
    `2. 如果已经存在同名项（${targets}），先把它们当前的配置贴给我看，等我确认后再改；`,
    withIndex
      ? '3. create-td 的 headers.Authorization 目前是占位符 Bearer <你自己的 IPD token>，请提醒我替换成我自己的 IPD token（IPD 左下角头像 → 个人设置 → token），不要自行改成其它值；gitnexus-all 的 Bearer 是平台已签好的统一网关令牌，原样保留；'
      : '3. headers 里的 Authorization 目前是占位符 Bearer <你自己的 IPD token>，请提醒我替换成我自己的 IPD token（IPD 左下角头像 → 个人设置 → token），不要自行改成其它值；',
    '4. 传输方式必须是 streamable-http（不是 SSE / stdio），也不需要我在本地安装任何脚本或 Node 环境；',
    withIndex
      ? '5. 配好后分别列出每个 MCP 的工具清单：create-td 这 6 个必须全在——td_env_probe、td_env_inspect、td_env_logs、td_draft_defect、td_submit_defect、td_env_close；gitnexus-all 必须能调 list_graphs / list_repos，它返回的图谱名字与「代码图谱」页的别名一致，不要自己编名字。有缺失或鉴权被拒，直接告诉我原因，不要自己猜。'
      : '5. 配好后列出这个 MCP 的工具清单，确认这 6 个都在：td_env_probe、td_env_inspect、td_env_logs、td_draft_defect、td_submit_defect、td_env_close；有缺失或鉴权被拒，直接告诉我原因，不要自己猜。',
  ]
  // 定位表态不再靠这段一次性话术：td_draft_defect 不带 localize 会直接阻塞并要求先问人
  lines.push(withIndex
    ? '6. 出草案时 create-td 会先拦一道「这一单要不要做代码级根因定位」，你必须原样转问我、不要替我决定：我说要定位，你就先用 gitnexus-all 的 list_graphs 选出对应图谱（按名字/分支/用途说明，拿不准先问我），再带 repo 参数调 query / context / impact 查平台同步下来的最新代码，最后带 localize="done" + 根因结论 + 依据（索引返回的 indexed_commit 与你实际查过的文件路径）重新出草案，依据不齐它不会放行；我说不定位，就带 localize="skip"，缺陷正文会写明「未做代码级定位」。查不到、或环境实际版本与索引 commit 对不上也要照实说，不要把推测当根因。'
    : '6. 出草案时 create-td 会先拦一道「这一单要不要做代码级根因定位」，你必须原样转问我、不要替我决定；本机没挂代码索引时我一般答「不定位」，你带 localize="skip" 重新出草案即可，缺陷正文会写明「未做代码级定位」。')
  lines.push('', '配置 JSON：', mergedJson.value, '')
  lines.push(withIndex
    ? '配好后我会直接对你说「连 xx.xx.xx.xx 取 FastGPT 1.6.0 的证据，提一个缺陷：……」，取证、查代码定位、出稿、建单都由你完成；连接信息（host、端口、用户名、密码）和目标版本我会在对话里告诉你。'
    : '配好后我会直接对你说「连 xx.xx.xx.xx 取 FastGPT 1.6.0 的证据，提一个缺陷：……」，取证、出稿、建单都由你完成；连接信息（host、端口、用户名、密码）和目标版本我会在对话里告诉你。')
  return lines.join('\n')
})

async function load() {
  loading.value = true
  error.value = ''
  try {
    info.value = await getDefectMcp()
  } catch (e: any) {
    error.value = e?.response?.data?.detail || '读取 MCP 接入信息失败'
  } finally {
    loading.value = false
  }
  await loadCodeIndexes()
}

async function loadCodeIndexes() {
  try {
    const { items } = await getDefectMcpCodeIndex()
    gateway.value = items[0] || null
  } catch {
    gateway.value = null
  }
}

/** 统一网关没起来时，直接在面板里拉起（平台级服务，仅管理员可操作） */
async function onStartGateway() {
  gatewayBusy.value = true
  error.value = ''
  try {
    await startKbGateway()
    notifySuccess('统一网关已启动')
  } catch (e: any) {
    error.value = e?.response?.data?.detail || '启动统一网关失败'
    notifyError(error.value)
  } finally {
    gatewayBusy.value = false
  }
  await loadCodeIndexes()
}

async function run(label: string, fn: () => Promise<DefectMcpInfo>) {
  busy.value = true
  error.value = ''
  try {
    info.value = await fn()
    notifySuccess(label)
  } catch (e: any) {
    error.value = e?.response?.data?.detail || `${label}失败`
    notifyError(error.value)
  } finally {
    busy.value = false
  }
}

const onStart = () => run('服务已就绪', startDefectMcp)
const onRestart = () => run('服务已重启', restartDefectMcp)
const onStop = () => run('服务已停止', stopDefectMcp)

function fallbackCopy(text: string) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px'
  document.body.appendChild(ta)
  ta.select()
  try {
    document.execCommand('copy')
  } finally {
    document.body.removeChild(ta)
  }
}

function copyText(value: string, label: string) {
  if (!value) return
  // 以 http:// 访问属 insecure context，navigator.clipboard 为 undefined，需回退 execCommand
  const done = () => notifySuccess(`${label}已复制`)
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(value).then(done).catch(() => { fallbackCopy(value); done() })
  } else {
    fallbackCopy(value)
    done()
  }
}

watch(() => props.show, (v) => { if (v) load() }, { immediate: true })

onBeforeUnmount(() => { info.value = null })
</script>

<template>
  <div v-if="show" class="flex min-h-0 min-w-0 flex-1 flex-col">
    <!-- 状态条 -->
    <div class="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3">
      <Badge :variant="running ? 'secondary' : 'outline'">{{ statusLabel }}</Badge>
      <div class="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" :disabled="loading || busy" @click="load">刷新</Button>
        <Button v-if="!running" size="sm" :disabled="busy" @click="onStart">{{ busy ? '启动中…' : '启动服务' }}</Button>
        <template v-else>
          <Button variant="outline" size="sm" :disabled="busy" @click="onRestart">重启</Button>
          <Button variant="outline" size="sm" :disabled="busy" @click="onStop">停止</Button>
        </template>
      </div>
    </div>

    <div v-if="error" class="mb-3 shrink-0 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{{ error }}</div>

    <div class="min-h-0 flex-1 overflow-y-auto pr-1">
      <!-- 未运行 -->
      <div v-if="!running" class="rounded-lg border p-6">
        <p class="text-sm font-semibold">缺陷单 MCP 未运行</p>
        <p class="mt-1 max-w-3xl text-sm text-muted-foreground">
          平台负责把这个 MCP 服务托起来；取证、出稿、建单都在你自己的机器上由 AI 客户端通过 MCP 完成，
          平台不参与执行、不保存任何人的 IPD token。
        </p>
        <p class="mt-2 text-xs text-muted-foreground">
          「启动服务」不会自动执行，避免打开页面就常驻进程；启动后由开机自愈保持存活。
        </p>
        <Button class="mt-4" size="sm" :disabled="busy" @click="onStart">{{ busy ? '启动中…' : '启动服务' }}</Button>
      </div>

      <template v-else-if="info">
        <!-- ① 复制配置 -->
        <section class="mb-4 rounded-lg border">
          <div class="flex items-center justify-between border-b bg-muted/40 px-4 py-2">
            <span class="text-sm font-semibold">① 复制配置到你的 AI 客户端</span>
            <Button variant="outline" size="xs" @click="copyText(guideText, '文本')">复制文本</Button>
          </div>
          <div class="px-4 py-3">
            <!-- 代码索引只下发统一网关一条：图谱名由 list_graphs 给，和「代码图谱」页的别名一致 -->
            <div class="mb-3 rounded-lg border bg-muted/20 px-3 py-2">
              <p class="text-xs font-semibold">代码索引：统一网关（默认一并下发，不用逐个仓勾选）</p>
              <div v-if="gateway" class="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                <span class="font-mono">{{ gateway.server_name }}</span>
                <Badge :variant="gateway.status === 'running' ? 'secondary' : 'outline'" class="text-[10px]">
                  {{ gateway.status === 'running' ? '运行中' : '未运行' }}
                </Badge>
                <Button
                  v-if="gateway.status !== 'running' && gateway.global_enabled"
                  variant="outline"
                  size="xs"
                  :disabled="gatewayBusy"
                  @click="onStartGateway"
                >{{ gatewayBusy ? '启动中…' : '启动统一网关' }}</Button>
              </div>
              <p v-else class="mt-1 text-xs text-muted-foreground">
                统一网关还没配置；到「代码图谱」页的「统一网关」里启动后回来，即可把查代码的能力一起配上。
              </p>
              <template v-if="gateway?.graphs?.length">
                <p class="mt-1.5 text-xs text-muted-foreground">
                  它当前包含 {{ gateway.graphs.length }} 个图谱（与「代码图谱」页同名，list_graphs 原样返回）：
                </p>
                <div class="mt-1 flex flex-wrap gap-1.5">
                  <span v-for="g in gateway.graphs" :key="g.name" class="inline-flex items-center gap-1 rounded border bg-background px-1.5 py-0.5 text-[11px]">
                    <span class="font-mono">{{ g.name }}</span>
                    <span class="text-muted-foreground">{{ g.branch || '—' }}</span>
                    <span v-if="g.indexed_commit" class="font-mono text-muted-foreground">{{ g.indexed_commit.slice(0, 8) }}</span>
                    <span v-if="g.status !== 'running'" class="text-amber-600">未运行</span>
                  </span>
                </div>
              </template>
              <p v-if="gateway && gateway.status !== 'running'" class="mt-1.5 text-xs text-amber-600">
                统一网关未运行，下面这段配置现在连不上；先启动网关再复制。
              </p>
            </div>
            <div class="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700">
              <code class="font-mono">create-td</code> 段的 <code class="font-mono">Authorization</code> 需要替换成<strong>你自己的 IPD token</strong>（IPD 左下角头像 → 个人设置 → token）。
              建单人就是这个 token 对应的账号；<template v-if="gateway?.entry"><code class="font-mono">X-MCP-Auth</code> 与 <code class="font-mono">gitnexus-all</code> 段的 Bearer 都是平台签好的服务令牌，不用改。</template><template v-else><code class="font-mono">X-MCP-Auth</code> 是平台签好的服务令牌，不用改。</template>
            </div>
            <!-- 不限高、不自带滚动：长文本就地换行，滑动交给整页，避免框内嵌套滚动条 -->
            <pre class="rounded-lg border bg-muted/40 p-3 text-left font-mono text-xs whitespace-pre-wrap break-words">{{ guideText }}</pre>
            <p class="mt-2 text-xs text-muted-foreground">
              多数客户端（Claude Code / Cursor / Qoder / Cherry Studio 等）都认这套 <code class="font-mono">mcpServers</code> 结构；
              传输类型为 <code class="font-mono">streamable-http</code>，不需要在本地装任何脚本或 Node 环境。
            </p>
            <p class="mt-2 text-xs text-muted-foreground">
              参数由 agent 自己填，你只需要说清环境、版本和现象。中途需要你拍板的地方（计划版本对不上、模块推不出来、机器没有 kubectl、
              声明版本与实测不一致）由 agent 在对话里问你，平台不做拦截。默认连接参数：端口 22345、用户 root、出厂密码；环境改过密码时在对话里告诉它即可。
            </p>
          </div>
        </section>

        <!-- ② 能力边界 -->
        <section class="mb-4 rounded-lg border">
          <div class="border-b bg-muted/40 px-4 py-2 text-sm font-semibold">② 它能做什么</div>
          <div class="px-4 py-3">
            <table class="w-full text-sm">
              <thead>
                <tr class="text-left text-xs text-muted-foreground">
                  <th class="pb-1 font-normal">工具</th>
                  <th class="pb-1 font-normal">用途</th>
                  <th class="pb-1 text-right font-normal">性质</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="t in info.tools" :key="t.name" class="border-t">
                  <td class="py-1.5 pr-2 font-mono text-xs">{{ t.name }}</td>
                  <td class="py-1.5 pr-2">{{ t.title }}</td>
                  <td class="py-1.5 text-right">
                    <Badge :variant="t.readonly ? 'outline' : 'destructive'" class="text-[10px]">
                      {{ t.readonly ? '只读' : '不可逆' }}
                    </Badge>
                  </td>
                </tr>
              </tbody>
            </table>
            <p class="mt-2 text-xs text-muted-foreground">
              {{ readonlyTools.length }} 个只读工具只执行固定命令（kubectl get / logs、读版本文件），命令是服务端预置的，agent 不能自己拼 shell；
              唯一不可逆的是 {{ writeTools.length }} 个建单动作，提交前必须由你确认草稿。
            </p>
            <p class="mt-2 text-xs text-muted-foreground">
              这些工具只负责<strong>取证</strong>。代码级的根因结论来自你本地挂上的 gitnexus-all（统一网关，平台定时同步的最新代码）：
              出草案那一步每轮都会先问你「要不要做代码级定位」——答要就得交出依据（indexed_commit + 查过的文件），答不要就不写根因段；
              索引分支与环境实际版本对不上时只告警不拦，根因段会带上“按平台最新代码推得”的注解。
            </p>
          </div>
        </section>
      </template>
    </div>
  </div>
</template>
