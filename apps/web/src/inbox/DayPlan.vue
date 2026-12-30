<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { CalendarClock, Pin, PinOff, RefreshCw, Settings2, TriangleAlert, X } from '@lucide/vue';
import { syncState } from '../sync';
import type { TaskView } from '../tasks';
import { Button, Dialog, IconButton, Input } from '../ui';
import { toast } from '../ui/toast';
import { openTask } from '../views';
import { localToday } from '../views/filter';
import {
  columns,
  loadPlan,
  loadPrefs,
  pinTask,
  savePrefs,
  snap,
  STEP,
  toHhmm,
  toMin,
  unpinTask,
  type DayPlan,
  type PlanBlock,
} from './dayPlan';
import { planFor, unplan } from './myDay';

// Day plan of «My day» (PLNRAPP-936): the server lays the tasks out around the calendar meetings; a drag or
// ↑/↓ on a block pins it (start date + time) and the server rebuilds the rest; the plan reloads after own
// changes reach the server and every few minutes («now» moves, a task that took longer pushes the rest)
const props = defineProps<{ tasks: TaskView[] }>();
const { t } = useI18n();
const plan = ref<DayPlan | null>(null);
const loading = ref(false);
const failed = ref(false);

async function load() {
  loading.value = true;
  try {
    plan.value = await loadPlan();
    failed.value = false;
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

// own edits (due date, pin, status) — reload once they are pushed, so the server plans with them
const sig = computed(() =>
  props.tasks
    .map((x) => [x.id, x.dueDate, x.startDate, x.startTime, x.statusId, x.priority, x.rank].join())
    .join(';'),
);
// the local change lands in the replica before the push queue counts it: wait a moment, then reload once
// the queue is empty; the end of a push (pending → 0) reloads too
let soon: ReturnType<typeof setTimeout> | undefined;
function schedule() {
  clearTimeout(soon);
  soon = setTimeout(() => {
    if (syncState.value.pending === 0) void load();
  }, 400);
}
watch(sig, schedule);
watch(
  () => syncState.value.pending,
  (p, old) => p === 0 && old > 0 && schedule(),
);
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  void load();
  timer = setInterval(() => void load(), 5 * 60_000);
});
onBeforeUnmount(() => {
  clearInterval(timer);
  clearTimeout(soon);
});

// the timeline: whole hours around the working day and everything on it
const PX = 1.2;
const range = computed(() => {
  const p = plan.value;
  if (!p) return { from: 9 * 60, to: 18 * 60 };
  const all = [
    toMin(p.workStart),
    toMin(p.workEnd),
    ...p.busy.flatMap((b) => [toMin(b.start), toMin(b.end)]),
    ...p.blocks.flatMap((b) => [toMin(b.start), toMin(b.end)]),
  ];
  return {
    from: Math.floor(Math.min(...all) / 60) * 60,
    to: Math.min(1440, Math.ceil(Math.max(...all) / 60) * 60),
  };
});
const hours = computed(() => {
  const out: number[] = [];
  for (let m = range.value.from; m < range.value.to; m += 60) out.push(m);
  return out;
});
const top = (m: number) => (m - range.value.from) * PX;
const box = (s: string, e: string) => ({
  top: `${top(toMin(s))}px`,
  height: `${Math.max(18, (toMin(e) - toMin(s)) * PX)}px`,
});
// task blocks: the right half next to meetings, else the whole lane; overlapping ones side by side
const cols = computed(() => columns(plan.value?.blocks ?? []));
const place = (b: PlanBlock, i: number) => {
  const from = plan.value!.busy.length ? 50 : 0;
  const { col, cols: n } = cols.value[i]!;
  const w = (100 - from) / n;
  return {
    ...box(b.start, b.end),
    left: `calc(${from + col * w}% + 4px)`,
    width: `calc(${w}% - 8px)`,
  };
};
const isToday = computed(() => plan.value?.date === localToday());
// «now» only inside the working day: before it the plan starts at the workday start, not at now
const nowLine = computed(() =>
  isToday.value && plan.value && toMin(plan.value.from) > toMin(plan.value.workStart)
    ? top(toMin(plan.value.from))
    : null,
);

const dur = (m: number) =>
  m >= 60
    ? m % 60
      ? t('dayPlan.hm', { h: Math.floor(m / 60), m: m % 60 })
      : t('dayPlan.h', { h: m / 60 })
    : t('dayPlan.m', { m });
const overflowMin = computed(() => plan.value?.overflow.reduce((s, o) => s + o.minutes, 0) ?? 0);

// pins: drop on the timeline or ↑/↓ on a focused block
const lane = ref<HTMLElement>();
const pin = (taskId: string, m: number) => void pinTask(taskId, plan.value!.date, m);
function onDragStart(e: DragEvent, b: PlanBlock) {
  e.dataTransfer?.setData('text/plain', b.taskId);
  // the grab point inside the block: the block's top follows the pointer, not its middle
  const grab = (e.offsetY || 0) / PX;
  e.dataTransfer?.setData('application/x-planar-grab', String(grab));
}
function onDrop(e: DragEvent) {
  const id = e.dataTransfer?.getData('text/plain');
  if (!id || !lane.value) return;
  const grab = Number(e.dataTransfer?.getData('application/x-planar-grab') || 0);
  const y = e.clientY - lane.value.getBoundingClientRect().top;
  pin(id, snap(range.value.from + y / PX - grab));
}
function onKey(e: KeyboardEvent, b: PlanBlock) {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  e.preventDefault();
  pin(b.taskId, toMin(b.start) + (e.key === 'ArrowUp' ? -STEP : STEP));
}

const tomorrow = () => localToday(1);
const allToTomorrow = () =>
  Promise.all(plan.value!.overflow.map((o) => planFor(o.taskId, tomorrow())));

// settings: working hours, default estimate, the ICS link of the calendar
const prefsOpen = ref(false);
const form = ref({ workStart: '', workEnd: '', defaultMinutes: '', icsUrl: '' });
const connected = ref<{ connected: boolean; host: string | null }>({
  connected: false,
  host: null,
});
const saving = ref(false);
const formError = ref('');
async function openPrefs() {
  const p = await loadPrefs();
  form.value = {
    workStart: p.workStart,
    workEnd: p.workEnd,
    defaultMinutes: String(p.defaultMinutes),
    icsUrl: '',
  };
  connected.value = p.calendar;
  formError.value = '';
  prefsOpen.value = true;
}
async function save(disconnect = false) {
  const f = form.value;
  const minutes = Number(f.defaultMinutes);
  if (
    !/^\d\d:\d\d$/.test(f.workStart) ||
    !/^\d\d:\d\d$/.test(f.workEnd) ||
    f.workStart >= f.workEnd
  )
    return void (formError.value = t('dayPlan.prefs.badHours'));
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 480)
    return void (formError.value = t('dayPlan.prefs.badMinutes'));
  saving.value = true;
  try {
    connected.value = (
      await savePrefs({
        workStart: f.workStart,
        workEnd: f.workEnd,
        defaultMinutes: minutes,
        ...(disconnect ? { icsUrl: null } : f.icsUrl.trim() ? { icsUrl: f.icsUrl.trim() } : {}),
      })
    ).calendar;
    if (!disconnect) prefsOpen.value = false;
    f.icsUrl = '';
    void load();
  } catch (e) {
    formError.value = e instanceof Error ? e.message : String(e);
  } finally {
    saving.value = false;
  }
}
watch(failed, (f) => f && toast(t('dayPlan.failed')));
</script>

<template>
  <section data-testid="day-plan" class="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3">
    <div class="flex flex-wrap items-center gap-2 text-sm">
      <span class="font-medium" data-testid="day-plan-summary">
        <template v-if="plan">
          {{ t('dayPlan.planned', { v: dur(plan.plannedMinutes) }) }} ·
          {{ t('dayPlan.free', { v: dur(plan.freeMinutes) }) }}
          <template v-if="plan.capacityMinutes !== null">
            · {{ t('dayPlan.capacity', { v: dur(plan.capacityMinutes) }) }}
          </template>
        </template>
      </span>
      <span v-if="plan" class="text-fg-muted">
        {{ plan.workStart }}–{{ plan.workEnd }}
        <template v-if="plan.calendar.connected">
          · {{ t('dayPlan.calendarOn', { host: plan.calendar.host }) }}</template
        >
      </span>
      <span class="flex-1" />
      <IconButton
        :icon="RefreshCw"
        size="sm"
        :label="t('dayPlan.refresh')"
        data-testid="day-plan-refresh"
        :disabled="loading"
        @click="load"
      />
      <IconButton
        :icon="Settings2"
        size="sm"
        :label="t('dayPlan.prefs.title')"
        data-testid="day-plan-prefs"
        @click="openPrefs"
      />
    </div>

    <p
      v-if="plan?.calendar.error"
      role="status"
      data-testid="day-plan-calendar-error"
      class="flex items-center gap-2 rounded-md bg-danger-subtle px-3 py-2 text-sm text-danger"
    >
      <TriangleAlert :size="14" aria-hidden="true" />{{ t('dayPlan.calendarError') }}
    </p>

    <!-- overload: what does not fit, with where to move it -->
    <div
      v-if="plan?.overflow.length"
      data-testid="day-plan-overflow"
      role="alert"
      class="flex flex-col gap-2 rounded-md border border-warning p-3"
    >
      <div class="flex flex-wrap items-center gap-2 text-sm">
        <TriangleAlert :size="16" class="text-warning" aria-hidden="true" />
        <span class="font-medium">{{
          t('dayPlan.overflow', { n: plan.overflow.length, v: dur(overflowMin) })
        }}</span>
        <span class="flex-1" />
        <Button size="sm" data-testid="day-plan-all-tomorrow" @click="allToTomorrow">
          <CalendarClock :size="14" aria-hidden="true" />{{ t('myDay.allToTomorrow') }}
        </Button>
      </div>
      <ul class="flex flex-col gap-1">
        <li
          v-for="o in plan.overflow"
          :key="o.taskId"
          data-testid="day-plan-overflow-item"
          class="flex flex-wrap items-center gap-2 text-sm"
        >
          <button type="button" class="truncate text-left hover:underline" @click="openTask(o.key)">
            <span class="text-fg-muted">{{ o.key }}</span> {{ o.title }}
          </button>
          <span class="text-xs text-fg-muted"
            >{{ dur(o.minutes) }}{{ o.estimated ? '' : ` ${t('dayPlan.byDefault')}` }} ·
            {{ t(`dayPlan.reason.${o.reason}`) }}</span
          >
          <span class="flex-1" />
          <Button size="sm" variant="ghost" @click="planFor(o.taskId, tomorrow())">{{
            t('myDay.toTomorrow')
          }}</Button>
          <Button size="sm" variant="ghost" @click="unplan(o.taskId)">{{
            t('dayPlan.unplan')
          }}</Button>
        </li>
      </ul>
    </div>

    <p v-if="plan && !plan.blocks.length && !plan.overflow.length" class="text-sm text-fg-muted">
      {{ t('dayPlan.empty') }}
    </p>

    <!-- the timeline: hours, meetings, task blocks (drag or ↑/↓ — pin) -->
    <div v-if="plan" class="relative flex" :style="{ height: `${(range.to - range.from) * PX}px` }">
      <div class="relative w-12 shrink-0 text-xs text-fg-subtle" aria-hidden="true">
        <span
          v-for="h in hours"
          :key="h"
          class="absolute -translate-y-1/2"
          :style="{ top: `${top(h)}px` }"
          >{{ toHhmm(h) }}</span
        >
      </div>
      <div
        ref="lane"
        data-testid="day-plan-lane"
        class="relative flex-1 border-l border-border"
        @dragover.prevent
        @drop.prevent="onDrop"
      >
        <div
          v-for="h in hours"
          :key="h"
          class="absolute inset-x-0 border-t border-border"
          :style="{ top: `${top(h)}px` }"
        />
        <!-- outside the working hours -->
        <div
          class="absolute inset-x-0 bg-bg-muted"
          :style="{ top: 0, height: `${top(toMin(plan.workStart))}px` }"
        />
        <div
          class="absolute inset-x-0 bottom-0 bg-bg-muted"
          :style="{ top: `${top(toMin(plan.workEnd))}px` }"
        />
        <div
          v-if="nowLine !== null"
          class="absolute inset-x-0 z-10 border-t-2 border-danger"
          :style="{ top: `${nowLine}px` }"
          data-testid="day-plan-now"
        />
        <div
          v-for="(b, i) in plan.busy"
          :key="`busy-${i}`"
          data-testid="day-plan-busy"
          class="absolute left-1 right-1/2 overflow-hidden rounded-md border border-border-strong bg-bg-subtle px-2 text-xs text-fg-muted"
          :style="box(b.start, b.end)"
        >
          {{ b.start }}–{{ b.end }} {{ b.title || t('dayPlan.busy') }}
        </div>
        <div
          v-for="(b, i) in plan.blocks"
          :key="`${b.taskId}-${i}`"
          data-testid="day-plan-block"
          :data-task="b.taskId"
          draggable="true"
          tabindex="0"
          :aria-label="`${b.key} ${b.title}, ${b.start}–${b.end}${b.pinned ? `, ${t('dayPlan.pinned')}` : ''}. ${t('dayPlan.moveHint')}`"
          :class="[
            'absolute flex cursor-grab items-start gap-1 overflow-hidden rounded-md border px-2 py-0.5 text-xs outline-none focus-visible:outline-2 focus-visible:outline-focus',
            b.pinned ? 'border-accent bg-accent-subtle' : 'border-border-strong bg-surface',
          ]"
          :style="place(b, i)"
          @dragstart="onDragStart($event, b)"
          @keydown="onKey($event, b)"
        >
          <button
            type="button"
            class="min-w-0 flex-1 truncate text-left hover:underline"
            @click="openTask(b.key)"
          >
            <span class="text-fg-muted">{{ b.start }}–{{ b.end }}</span>
            <span class="ml-1 text-fg-muted">{{ b.key }}</span> {{ b.title }}
            <span
              v-if="!b.estimated"
              class="ml-1 text-fg-subtle"
              data-testid="day-plan-default-estimate"
              >{{ t('dayPlan.byDefault') }}</span
            >
          </button>
          <button
            type="button"
            class="shrink-0 rounded text-fg-muted hover:text-fg"
            :aria-label="b.pinned ? t('dayPlan.unpin') : t('dayPlan.pin')"
            :title="b.pinned ? t('dayPlan.unpin') : t('dayPlan.pin')"
            data-testid="day-plan-pin"
            @click="b.pinned ? unpinTask(b.taskId) : pin(b.taskId, toMin(b.start))"
          >
            <component :is="b.pinned ? PinOff : Pin" :size="14" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>

    <Dialog v-model:open="prefsOpen" :title="t('dayPlan.prefs.title')" size="sm">
      <form class="flex flex-col gap-3" data-testid="day-plan-prefs-form" @submit.prevent="save()">
        <div class="flex gap-2">
          <Input
            v-model="form.workStart"
            type="time"
            :label="t('dayPlan.prefs.workStart')"
            class="flex-1"
          />
          <Input
            v-model="form.workEnd"
            type="time"
            :label="t('dayPlan.prefs.workEnd')"
            class="flex-1"
          />
        </div>
        <Input
          v-model="form.defaultMinutes"
          type="number"
          min="5"
          max="480"
          :label="t('dayPlan.prefs.defaultMinutes')"
        />
        <Input
          v-model="form.icsUrl"
          type="url"
          :label="t('dayPlan.prefs.ics')"
          :placeholder="
            connected.connected
              ? t('dayPlan.prefs.icsSet', { host: connected.host })
              : 'https://…/basic.ics'
          "
        />
        <p class="text-xs text-fg-muted">{{ t('dayPlan.prefs.icsHint') }}</p>
        <div v-if="connected.connected" class="flex items-center gap-2 text-xs text-fg-muted">
          {{ t('dayPlan.calendarOn', { host: connected.host }) }}
          <Button size="sm" variant="ghost" data-testid="day-plan-disconnect" @click="save(true)">
            <X :size="14" aria-hidden="true" />{{ t('dayPlan.prefs.disconnect') }}
          </Button>
        </div>
        <p v-if="formError" role="alert" class="text-xs text-danger">{{ formError }}</p>
        <div class="flex justify-end gap-2">
          <Button variant="ghost" @click="prefsOpen = false">{{ t('ui.cancel') }}</Button>
          <Button variant="primary" type="submit" :loading="saving">{{
            t('dayPlan.prefs.save')
          }}</Button>
        </div>
      </form>
    </Dialog>
  </section>
</template>
