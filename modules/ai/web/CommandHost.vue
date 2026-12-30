<script setup lang="ts">
// PLNRAPP-932: the preview of a text command — every change of every task, then «Apply» (twice when it is dangerous).
import { computed, ref, watch } from 'vue';
import { Button, Dialog, formatDue, useI18n } from '@planar/web/modules';
import type { CommandChange } from '../shared/index.js';
import { applyPlan, closeCommand, cmd } from './command';
import { tr, type Key } from './data';

const { t, locale } = useI18n();
const confirming = ref(false);
watch(
  () => cmd.plan,
  () => (confirming.value = false),
);

const value = (c: CommandChange, v: string | null) => {
  if (v == null || v === '') return '—';
  if (c.field === 'priority') return t(`tasks.priority.${v}`);
  if (c.field === 'dueDate' || c.field === 'startDate') return formatDue(v, locale.value);
  return v;
};
const line = (c: CommandChange, isNew: boolean) => {
  const name = tr(`cmdF_${c.field}` as Key);
  if (c.field === 'archived' || c.field === 'deleted') return name;
  if (isNew) return `${name}: ${value(c, c.to)}`;
  return `${name}: ${value(c, c.from)} → ${value(c, c.to)}`;
};
const n = computed(() => cmd.plan?.items.length ?? 0);
const apply = async () => {
  const p = cmd.plan;
  if (!p || !n.value) return;
  if (p.confirm && !confirming.value) {
    confirming.value = true;
    return;
  }
  closeCommand();
  await applyPlan(p);
};
</script>

<template>
  <Dialog
    :open="!!cmd.req"
    :title="tr('cmdTitle')"
    :description="cmd.req?.text"
    size="lg"
    @update:open="(v) => !v && closeCommand()"
  >
    <p v-if="cmd.busy" class="text-sm text-fg-muted" role="status">{{ tr('cmdThinking') }}</p>
    <p v-else-if="cmd.error" class="text-sm text-danger" role="alert">{{ cmd.error }}</p>
    <div v-else-if="cmd.plan" class="flex flex-col gap-3 text-sm" data-testid="command-plan">
      <p class="font-medium text-fg">{{ cmd.plan.summary }}</p>
      <p v-if="cmd.plan.question" class="text-fg">{{ cmd.plan.question }}</p>
      <p v-if="n" class="text-fg-muted">{{ tr('cmdCount').replace('{n}', String(n)) }}</p>
      <p v-else-if="!cmd.plan.question" class="text-fg-muted">{{ tr('cmdNothing') }}</p>
      <p v-if="cmd.plan.unknown.length" class="text-warning">
        {{ tr('cmdUnknown').replace('{names}', cmd.plan.unknown.join(', ')) }}
      </p>
      <ul v-if="n" class="flex max-h-96 flex-col gap-2 overflow-auto">
        <li
          v-for="i in cmd.plan.items"
          :key="i.taskId"
          class="rounded-md border border-border px-3 py-2"
          data-testid="command-item"
        >
          <div class="truncate text-fg">
            <span v-if="i.ref" class="mr-2 text-fg-subtle">{{ i.ref }}</span>{{ i.title }}
          </div>
          <ul class="mt-1 text-xs text-fg-muted">
            <li v-for="(c, k) in i.changes" :key="k">
              {{ line(c, !i.ref && i.changes[0]?.field === 'created') }}
            </li>
          </ul>
        </li>
      </ul>
      <template v-if="n && cmd.plan.confirm">
        <p v-for="r in cmd.plan.reasons" :key="r" class="text-warning" role="alert">
          {{ tr(`cmdR_${r}` as Key) }}
        </p>
      </template>
      <p v-if="n && !cmd.plan.undoable" class="text-warning">{{ tr('cmdNoUndo') }}</p>
    </div>
    <template #footer>
      <Button @click="closeCommand()">{{ tr('cmdCancel') }}</Button>
      <Button v-if="cmd.plan && n" variant="primary" data-testid="command-apply" @click="apply">
        {{ confirming ? tr('cmdConfirm').replace('{n}', String(n)) : tr('cmdApply') }}
      </Button>
    </template>
  </Dialog>
</template>
