<script setup lang="ts">
import { useAuthStore } from '../stores/auth'
import { useTableStore } from '../stores/table'

const auth = useAuthStore()
const table = useTableStore()

const emit = defineEmits<{ edit: [row: Record<string, any>] }>()

function fallbackCopy(text: string) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px'
  document.body.appendChild(ta)
  ta.select()
  document.execCommand('copy')
  document.body.removeChild(ta)
}

function copyCell(event: MouseEvent, row: Record<string, any>, col: any) {
  let text = ''
  if (col.type === 'fk_bare_metal') text = table.getBareMetalLabel(row[col.key])
  else if (col.type === 'fk_hci') text = table.getHciLabel(row[col.key])
  else text = String(row[col.key] ?? '')

  const onSuccess = () => {
    const btn = event.currentTarget as HTMLElement
    btn.classList.add('copied')
    btn.innerHTML = '&#x2713;'
    setTimeout(() => {
      btn.classList.remove('copied')
      btn.innerHTML = '&#x2398;'
    }, 1200)
  }

  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(onSuccess)
  } else {
    fallbackCopy(text)
    onSuccess()
  }
}
</script>

<template>
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th v-for="col in table.currentColumns" :key="col.key">{{ col.label }}</th>
          <th v-if="auth.loggedIn" style="width:120px">操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="table.pagedRows.length === 0">
          <td :colspan="auth.loggedIn ? table.currentColumns.length + 1 : table.currentColumns.length" class="empty-cell">暂无数据</td>
        </tr>
        <tr v-for="row in table.pagedRows" :key="row.id">
          <td v-for="col in table.currentColumns" :key="col.key" :class="{ 'cell-nowrap': col.nowrap }">
            <div class="cell-wrap" v-if="row[col.key]">
              <span class="cell-text">
                <template v-if="col.type === 'fk_bare_metal'">{{ table.getBareMetalLabel(row[col.key]) }}</template>
                <template v-else-if="col.type === 'fk_hci'">{{ table.getHciLabel(row[col.key]) }}</template>
                <template v-else-if="col.link"><a :href="col.link.replace('{value}', row[col.key])" target="_blank" class="cell-link">{{ row[col.key] }}</a></template>
                <template v-else>{{ row[col.key] }}</template>
              </span>
              <button class="copy-btn" @click="copyCell($event, row, col)" title="复制">&#x2398;</button>
            </div>
          </td>
          <td v-if="auth.loggedIn">
            <template v-if="auth.canEdit(row)">
              <button class="btn btn-sm btn-outline" @click="emit('edit', row)">编辑</button>
              <button class="btn btn-sm btn-danger" @click="table.removeRow(row.id)">删除</button>
            </template>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
