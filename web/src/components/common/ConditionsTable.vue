<script setup lang="ts">
import { faCircleCheck, faCircleQuestion, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons'
import type { Condition } from '@/api/types'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import { age } from '@/util/format'

const props = defineProps<{ conditions: Condition[] | undefined; goodWhenFalse?: string[] }>()

const looks = {
  good: { icon: faCircleCheck, text: 'text-ok', words: '(good)' },
  bad: { icon: faTriangleExclamation, text: 'text-warn', words: '(needs attention)' },
  unknown: { icon: faCircleQuestion, text: 'text-fg-subtle', words: '' },
}
function look({ type, status }: Condition) {
  if (status === 'Unknown') return looks.unknown
  return (status === 'True') !== !!props.goodWhenFalse?.includes(type) ? looks.good : looks.bad
}
</script>

<template>
  <ScrollArea label="Conditions">
    <table class="table-dense">
      <thead>
        <tr>
          <th class="w-56">Condition</th>
          <th class="w-24">Status</th>
          <th class="w-48">Reason</th>
          <th>Message</th>
          <th class="w-28">Changed</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="c in conditions ?? []" :key="c.type">
          <td class="font-medium">{{ c.type }}</td>
          <td>
            <span :class="look(c).text"><Fa :icon="look(c).icon" /> {{ c.status }} <span class="sr-only">{{ look(c).words }}</span></span>
          </td>
          <td>{{ c.reason }}</td>
          <td class="min-w-64 py-1 break-words whitespace-normal">{{ c.message }}</td>
          <td class="text-fg-muted">{{ c.lastTransitionTime ? `${age(c.lastTransitionTime)} ago` : '—' }}</td>
        </tr>
        <tr v-if="!conditions?.length">
          <td colspan="5" class="h-12 text-center text-fg-subtle">No conditions reported</td>
        </tr>
      </tbody>
    </table>
  </ScrollArea>
</template>
