<script setup lang="ts">
// PLNRAPP-931: the task at a past moment — a slider over its whole history (activity has no retention limit), the
// fields then and now, «Вернуть как было» for a field that differs: a regular mutation with «Отменить» in the toast.
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Undo2 } from '@lucide/vue';
import { stateAt, type HistoryAct, type PastTask, type Row } from '@planar/shared';
import { ApiError, api } from '../api/http';
import { db } from '../sync';
import {
  setAssignees,
  setLabels,
  updateTask,
  useLabels,
  useMembers,
  useStatuses,
  type TaskView,
} from '../tasks';
import { useSpaces } from '../tasks/queries';
import { formatDue } from '../views/list/due';
import { Button } from '../ui';
import { toast } from '../ui/toast';
import { pastAt } from './past';

const props = defineProps<{ task: TaskView }>();
const { t, locale } = useI18n();

const acts = shallowRef<HistoryAct[]>();
/** the replica's history starts at its bootstrap (offline) */
const since = ref<string | null>(null);
async function load() {
  try {
    acts.value = (
      await api<{ rows: HistoryAct[] }>('GET', `/api/tasks/${props.task.id}/activity`)
    ).rows;
    since.value = null;
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 0)) throw e;
    acts.value = await db
      .table<Row<'activity'>>('activity')
      .where('taskId')
      .equals(props.task.id)
      .toArray();
    since.value = ((await db._meta.get('bootstrapAt'))?.value as string | undefined) ?? '';
  }
}
onMounted(() => void load().catch(() => (acts.value = [])));
// a change of the task (a revert too) adds activity: reload it
watch(
  () => [props.task.updatedAt, props.task.assigneeIds.join(), props.task.labelIds.join()],
  () => void load().catch(() => undefined),
);

const STEP = 60_000;
const now = ref(Date.now());
const min = computed(() => Date.parse(props.task.createdAt));
const at = ref(
  Math.max(min.value, pastAt.value ? Date.parse(pastAt.value) : now.value - 86_400_000),
);
const iso = computed(() => new Date(at.value).toISOString());
const label = computed(() =>
  new Date(at.value).toLocaleString(locale.value, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }),
);

/** the task then; null — it did not exist yet; undefined — loading or no local data */
const then = computed<PastTask | null | undefined>(() => {
  if (!acts.value) return undefined;
  if (since.value !== null && (!since.value || since.value > iso.value)) return undefined;
  const r = stateAt({
    at: iso.value,
    tasks: [props.task],
    assignees: props.task.assigneeIds.map((userId) => ({ taskId: props.task.id, userId })),
    labels: props.task.labelIds.map((labelId) => ({ taskId: props.task.id, labelId })),
    activity: acts.value,
  });
  return r[0] ?? null;
});

const statuses = useStatuses(() => props.task.spaceId);
const members = useMembers(() => props.task.spaceId);
const labels = useLabels(() => props.task.spaceId);
const spaces = useSpaces();
const nameOf = (id: string) => members.value?.find((m) => m.id === id)?.name ?? '—';
const list = (v: string[], f: (id: string) => string) => (v.length ? v.map(f).join(', ') : '—');
const date = (v: unknown) => (v ? formatDue(String(v).slice(0, 10), locale.value) : '—');

type Key =
  | 'title'
  | 'statusId'
  | 'assigneeIds'
  | 'labelIds'
  | 'priority'
  | 'dueDate'
  | 'startDate'
  | 'projectId';
const FIELDS: Record<Key, (v: unknown) => string> = {
  title: (v) => String(v ?? '—'),
  statusId: (v) => statuses.value?.find((s) => s.id === v)?.name ?? '—',
  assigneeIds: (v) => list(v as string[], nameOf),
  labelIds: (v) => list(v as string[], (id) => labels.value?.find((l) => l.id === id)?.name ?? '—'),
  priority: (v) => t(`tasks.priority.${Number(v)}`),
  dueDate: date,
  startDate: date,
  projectId: (v) => spaces.value?.flatMap((s) => s.projects).find((p) => p.id === v)?.name ?? '—',
};
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const rows = computed(() => {
  const p = then.value;
  if (!p) return [];
  return (Object.keys(FIELDS) as Key[]).map((k) => ({
    key: k,
    then: FIELDS[k](p[k]),
    now: FIELDS[k](props.task[k]),
    changed: !same(p[k], props.task[k]),
    // a move between projects is not undone here (statuses differ); a status of another project — neither
    revertable: k !== 'projectId' && (k !== 'statusId' || p.projectId === props.task.projectId),
  }));
});

async function apply(k: Key, v: unknown) {
  const id = props.task.id;
  if (k === 'assigneeIds') await setAssignees(id, v as string[]);
  else if (k === 'labelIds') await setLabels(id, v as string[]);
  else await updateTask(id, { [k]: v }, false);
}
async function revert(k: Key) {
  const p = then.value;
  if (!p) return;
  const prev = props.task[k];
  await apply(k, p[k]);
  toast(t('history.reverted', { field: t(`history.fields.${k}`) }), 8000, {
    label: t('archive.undo'),
    run: () => void apply(k, prev),
  });
}
</script>

<template>
  <div class="flex flex-col gap-2 text-sm" data-testid="task-history">
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-fg-muted">{{ t('history.taskAt') }}</span>
      <span class="font-medium" data-testid="task-history-label">{{ label }}</span>
    </div>
    <input
      v-model.number="at"
      type="range"
      class="w-full accent-[var(--color-warning)]"
      :min="min"
      :max="now"
      :step="STEP"
      :aria-label="t('history.moment')"
      :aria-valuetext="label"
      data-testid="task-history-slider"
    />
    <p v-if="acts === undefined" class="text-fg-muted">{{ t('history.loading') }}</p>
    <p v-else-if="then === undefined" class="text-fg-muted" data-testid="task-history-offline">
      {{ t('history.offline') }}
    </p>
    <p v-else-if="then === null" class="text-fg-muted" data-testid="task-history-none">
      {{ t('history.notYet') }}
    </p>
    <p
      v-else-if="!rows.some((r) => r.changed)"
      class="text-fg-muted"
      data-testid="task-history-same"
    >
      {{ t('history.same') }}
    </p>
    <dl v-if="then" class="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1">
      <template v-for="r in rows.filter((x) => x.changed)" :key="r.key">
        <dt class="text-fg-muted">{{ t(`history.fields.${r.key}`) }}</dt>
        <dd class="min-w-0" :data-testid="`task-history-${r.key}`">
          <span class="text-fg">{{ r.then }}</span>
          <span class="text-fg-subtle"> → {{ r.now }}</span>
        </dd>
        <Button
          v-if="r.revertable"
          size="sm"
          :icon="Undo2"
          compact
          :data-testid="`task-history-revert-${r.key}`"
          @click="revert(r.key)"
        >
          {{ t('history.revert') }}
        </Button>
        <span v-else />
      </template>
    </dl>
  </div>
</template>
