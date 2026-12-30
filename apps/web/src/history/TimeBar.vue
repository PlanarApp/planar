<script setup lang="ts">
// PLNRAPP-931: the time machine bar of the project screen — a slider over the journal's days and an exact
// date/time; the past is marked and read-only, «Сейчас» returns to the present.
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { History, Undo2 } from '@lucide/vue';
import { Button } from '../ui';
import { HISTORY_DAYS, pastAt, type PastResult } from './past';

const props = defineProps<{ state: PastResult | undefined }>();
const { t, locale } = useI18n();

const STEP = 15 * 60_000;
const now = ref(Date.now());
const min = computed(() => now.value - HISTORY_DAYS * 86_400_000);
// the slider's position while dragging; committed on release
const draft = ref<number>();
const value = computed(() => draft.value ?? (pastAt.value ? Date.parse(pastAt.value) : now.value));
watch(pastAt, () => {
  draft.value = undefined;
  now.value = Date.now();
});

const commit = (ms: number) => {
  const v = Math.min(Math.max(ms, min.value), Date.now());
  pastAt.value = new Date(v).toISOString();
};
const label = computed(() =>
  new Date(value.value).toLocaleString(locale.value, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }),
);
// datetime-local works in local time without seconds
const pad = (n: number) => String(n).padStart(2, '0');
const local = computed(() => {
  const d = new Date(value.value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
});
const localMin = computed(() => {
  const d = new Date(min.value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T00:00`;
});
function onDate(e: Event) {
  const v = (e.target as HTMLInputElement).value;
  if (v) commit(new Date(v).getTime());
}
const status = computed(() => {
  const s = props.state;
  if (!s) return t('history.loading');
  // an error is shown in place of the view
  if ('error' in s) return '';
  return s.local ? t('history.local') : '';
});
</script>

<template>
  <div
    role="region"
    :aria-label="t('history.open')"
    class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning/40 bg-warning/10 px-3 py-1.5 text-sm"
    data-testid="time-bar"
  >
    <span class="flex items-center gap-1.5 font-medium text-warning">
      <History class="size-4" aria-hidden="true" />
      {{ t('history.past') }}: <span data-testid="time-label">{{ label }}</span>
      <span class="font-normal text-fg-muted">· {{ t('history.readOnly') }}</span>
    </span>
    <input
      type="range"
      class="min-w-32 flex-1 accent-[var(--color-warning)]"
      :min="min"
      :max="now"
      :step="STEP"
      :value="value"
      :aria-label="t('history.moment')"
      :aria-valuetext="label"
      data-testid="time-slider"
      @input="draft = Number(($event.target as HTMLInputElement).value)"
      @change="commit(Number(($event.target as HTMLInputElement).value))"
    />
    <input
      type="datetime-local"
      class="h-7 rounded-md border border-border bg-bg px-1.5 text-sm text-fg"
      :min="localMin"
      :value="local"
      :aria-label="t('history.moment')"
      data-testid="time-input"
      @change="onDate"
    />
    <Button size="sm" :icon="Undo2" compact data-testid="time-now" @click="pastAt = null">
      {{ t('history.now') }}
    </Button>
    <span v-if="status" class="w-full text-xs text-fg-muted" data-testid="time-status">{{
      status
    }}</span>
  </div>
</template>
