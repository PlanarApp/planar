<script setup lang="ts">
// PLNRAPP-931: «Пока тебя не было» — the banner after a long absence and the replay of the others' changes since
// then, from the replica (works offline): grouped by task, stepped through or played, with a slider to rewind.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronLeft, ChevronRight, ExternalLink, History, Pause, Play, X } from '@lucide/vue';
import type { Row } from '@planar/shared';
import { useAuth } from '../auth/useAuth';
import { db } from '../sync';
import { useLive } from '../links/live';
import { useUsers } from '../task/queries';
import { Button, Dialog, IconButton } from '../ui';
import { openTask } from '../views';
import { awaySince, groupAway, openReplay, replaySince, trackAway, type AwayEvent } from './away';

const { t, locale } = useI18n();
const { user } = useAuth();
trackAway();

const since = computed(() => replaySince.value ?? awaySince.value);
// nothing is read until there is a moment: the shell mounts this for the whole session
const live = <T,>(table: string) =>
  useLive(since, async (s) => (s ? await db.table<T>(table).toArray() : []));
const acts = useLive(since, async (s) =>
  s ? (await db.table<Row<'activity'>>('activity').toArray()).filter((a) => a.createdAt > s) : [],
);
const statuses = live<Row<'statuses'>>('statuses');
const projects = live<Row<'projects'>>('projects');
const labels = live<Row<'labels'>>('labels');
const users = useUsers();

const statusOf = (id: unknown) => statuses.value?.find((s) => s.id === id);
const groups = computed(() =>
  groupAway(acts.value ?? [], since.value ?? '', user.value?.id, (id) =>
    ['done', 'cancelled'].includes(statusOf(id)?.category ?? ''),
  ),
);
const tasks = useLive(
  () => groups.value.map((g) => g.taskId).join(','),
  async (ids) =>
    ids ? (await db.table<Row<'tasks'>>('tasks').bulkGet(ids.split(','))).filter(Boolean) : [],
);
const taskOf = (id: string) => tasks.value?.find((x) => x?.id === id);
const keyOf = (x: Row<'tasks'>) =>
  `${projects.value?.find((p) => p.id === x.projectId)?.key ?? '?'}-${x.number ?? '…'}`;
const nameOf = (id: string) => users.value?.find((u) => u.id === id)?.name ?? '—';
const count = (k: AwayEvent['kind']) =>
  groups.value.filter((g) => g.events.some((e) => e.kind === k)).length;
const people = computed(
  () => new Set(groups.value.flatMap((g) => g.events.map((e) => e.act.actorId))).size,
);

function describe(e: AwayEvent): string {
  const a = e.act;
  const c = a.changes as Record<string, unknown>;
  if (e.kind === 'closed')
    return t('history.away.closed', {
      status: statusOf((c.statusId as unknown[])[1])?.name ?? '—',
    });
  if (a.kind === 'updated' && c.projectId) {
    const p = projects.value?.find((x) => x.id === (c.projectId as unknown[])[1]);
    return t('history.away.movedTo', { what: p?.name ?? '—' });
  }
  if (a.kind === 'updated' && c.statusId)
    return t('history.away.status', {
      from: statusOf((c.statusId as unknown[])[0])?.name ?? '—',
      to: statusOf((c.statusId as unknown[])[1])?.name ?? '—',
    });
  if (a.kind === 'updated')
    return t('task.act.updated', {
      fields: Object.keys(c)
        .map((f) => (t(`task.fields.${f}`) === `task.fields.${f}` ? f : t(`task.fields.${f}`)))
        .join(', '),
    });
  if (a.kind === 'assignee_added' || a.kind === 'assignee_removed')
    return t(`task.act.${a.kind}`, { what: nameOf(String(c.userId)) });
  if (a.kind === 'commented') return t('history.away.commented');
  if (a.kind === 'label_added' || a.kind === 'label_removed')
    return t(`task.act.${a.kind}`, {
      what: labels.value?.find((l) => l.id === c.labelId)?.name ?? '—',
    });
  return t(`task.act.${a.kind}`, { what: String(c.title ?? '') });
}
const time = (iso: string) =>
  new Date(iso).toLocaleString(locale.value, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

// the replay: one task at a time; play steps every few seconds, the slider rewinds
const pos = ref(0);
const playing = ref(false);
const PLAY_MS = 2500;
let timer: ReturnType<typeof setInterval> | undefined;
const stop = () => {
  playing.value = false;
  clearInterval(timer);
};
function play() {
  if (playing.value) return stop();
  if (pos.value >= groups.value.length - 1) pos.value = 0;
  playing.value = true;
  timer = setInterval(() => {
    if (pos.value >= groups.value.length - 1) stop();
    else pos.value++;
  }, PLAY_MS);
}
onBeforeUnmount(stop);
const current = computed(() => groups.value[Math.min(pos.value, groups.value.length - 1)]);
const open = computed({
  get: () => !!replaySince.value,
  set: (v) => {
    if (!v) {
      replaySince.value = null;
      stop();
    }
  },
});
watch(replaySince, () => (pos.value = 0));
function go(taskId: string) {
  const x = taskOf(taskId);
  if (!x) return;
  open.value = false;
  openTask(keyOf(x));
}
const banner = computed(() => !!awaySince.value && !replaySince.value && groups.value.length > 0);
</script>

<template>
  <div
    v-if="banner"
    role="status"
    class="fixed bottom-[calc(4rem+env(safe-area-inset-bottom))] left-4 z-50 flex items-center gap-1 rounded-lg border border-border bg-bg py-1 pl-3 pr-1 text-sm text-fg shadow-lg md:bottom-4"
    data-testid="away-banner"
  >
    <History class="size-4 text-fg-muted" aria-hidden="true" />
    <span class="mx-1">{{ t('history.away.banner', { n: groups.length }) }}</span>
    <Button
      size="sm"
      variant="primary"
      compact
      data-testid="away-show"
      @click="openReplay(awaySince!)"
    >
      {{ t('history.away.show') }}
    </Button>
    <IconButton
      size="sm"
      :icon="X"
      :label="t('ui.close')"
      data-testid="away-close"
      @click="awaySince = null"
    />
  </div>
  <Dialog
    v-model:open="open"
    :title="t('history.away.title')"
    :description="since ? t('history.away.since', { when: time(since) }) : undefined"
    size="lg"
  >
    <div class="flex flex-col gap-3 text-sm" data-testid="away-replay">
      <p v-if="!groups.length" class="text-fg-muted" data-testid="away-empty">
        {{ t('history.away.empty') }}
      </p>
      <template v-else>
        <p class="text-fg-muted" data-testid="away-summary">
          {{
            t('history.away.summary', {
              tasks: groups.length,
              created: count('created'),
              closed: count('closed'),
              moved: count('moved'),
              people,
            })
          }}
        </p>
        <div class="flex items-center gap-1">
          <IconButton
            size="sm"
            :icon="ChevronLeft"
            :label="t('history.away.prev')"
            :disabled="pos <= 0"
            data-testid="away-prev"
            @click="(stop(), pos--)"
          />
          <IconButton
            size="sm"
            :icon="playing ? Pause : Play"
            :label="playing ? t('history.away.pause') : t('history.away.play')"
            data-testid="away-play"
            @click="play"
          />
          <IconButton
            size="sm"
            :icon="ChevronRight"
            :label="t('history.away.next')"
            :disabled="pos >= groups.length - 1"
            data-testid="away-next"
            @click="(stop(), pos++)"
          />
          <input
            v-model.number="pos"
            type="range"
            class="mx-2 flex-1 accent-[var(--color-accent)]"
            min="0"
            :max="groups.length - 1"
            :aria-label="t('history.away.rewind')"
            data-testid="away-slider"
            @input="stop"
          />
          <span class="text-xs text-fg-muted tabular-nums"
            >{{ pos + 1 }} / {{ groups.length }}</span
          >
        </div>
        <section
          v-if="current"
          class="rounded-lg border border-border p-3"
          :data-testid="`away-task-${current.taskId}`"
        >
          <div class="mb-2 flex items-center gap-2">
            <span class="text-fg-muted">{{
              taskOf(current.taskId) ? keyOf(taskOf(current.taskId)!) : ''
            }}</span>
            <span class="min-w-0 flex-1 truncate font-medium">
              {{ taskOf(current.taskId)?.title ?? t('history.away.gone') }}
            </span>
            <Button
              v-if="taskOf(current.taskId)"
              size="sm"
              :icon="ExternalLink"
              compact
              data-testid="away-open"
              @click="go(current.taskId)"
            >
              {{ t('history.away.open') }}
            </Button>
          </div>
          <ul class="flex flex-col gap-1">
            <li v-for="e in current.events" :key="e.act.id" class="flex gap-2">
              <span class="shrink-0 text-xs text-fg-subtle tabular-nums">{{
                time(e.act.createdAt)
              }}</span>
              <span>
                <span class="font-medium">{{ nameOf(e.act.actorId) }}</span>
                {{ describe(e) }}
              </span>
            </li>
          </ul>
        </section>
        <ol
          class="flex max-h-48 flex-col gap-0.5 overflow-auto"
          :aria-label="t('history.away.tasks')"
        >
          <li v-for="(g, i) in groups" :key="g.taskId">
            <button
              type="button"
              class="w-full truncate rounded px-2 py-0.5 text-left hover:bg-bg-muted"
              :class="i === pos && 'bg-accent-subtle'"
              @click="(stop(), (pos = i))"
            >
              {{ taskOf(g.taskId)?.title ?? t('history.away.gone') }}
              <span class="text-fg-subtle">· {{ g.events.length }}</span>
            </button>
          </li>
        </ol>
      </template>
    </div>
  </Dialog>
</template>
