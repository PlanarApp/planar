<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Row } from '@planar/shared';
import { api } from '../api/http';
import { enabledForProject } from '../modules/registry';
import { db, useQuery } from '../sync';
import { Button } from '../ui';

// PLNRAPP-935: radar settings of a project (its admin): signals, thresholds, the digest delivery
const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ saved: [] }>();
const { t } = useI18n();
type Cfg = Record<string, boolean | number | string | null>;
const cfg = ref<Cfg | null>(null);
const error = ref('');
const url = computed(() => `/api/v1/projects/${props.projectId}/radar-settings`);
onMounted(async () => {
  try {
    cfg.value = (await api<{ data: Cfg }>('GET', url.value)).data;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }
});
// signal → its thresholds
const SIGNALS: [string, string[]][] = [
  ['stale', ['staleDays']],
  ['overdue', []],
  ['blocking', ['blockingMin']],
  ['milestone', ['milestoneDays', 'milestoneOpen']],
  ['overload', ['overloadTasks']],
  ['reopens', ['reopensMin']],
  ['tone', ['toneMin']],
];
const projects = useQuery(() => db.table<Row<'projects'>>('projects').toArray());
const spaceId = computed(() => projects.value?.find((p) => p.id === props.projectId)?.spaceId);
const channels = useQuery(() =>
  db
    .table<{
      id: string;
      kind: string;
      spaceId: string | null;
      name: string | null;
      archivedAt: string | null;
    }>('chatChannels')
    .toArray(),
);
const spaceChannels = computed(() =>
  (channels.value ?? []).filter(
    (c) => c.kind === 'channel' && c.spaceId === spaceId.value && !c.archivedAt,
  ),
);
async function save() {
  error.value = '';
  try {
    await api('PUT', url.value, cfg.value!);
    emit('saved');
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }
}
</script>

<template>
  <form
    v-if="cfg"
    class="flex flex-col gap-3 text-sm"
    data-testid="radar-settings-form"
    @submit.prevent="save"
  >
    <fieldset v-for="[k, nums] in SIGNALS" :key="k" class="flex flex-col gap-1">
      <label class="flex items-center gap-2 font-medium">
        <input
          v-model="cfg[k]"
          type="checkbox"
          role="switch"
          class="size-4"
          :data-testid="`radar-on-${k}`"
        />
        {{ t(`radar.kind.${k}`) }}
      </label>
      <label v-for="n in nums" :key="n" class="flex items-center gap-2 pl-6 text-fg-muted">
        <input
          v-model.number="cfg[n]"
          type="number"
          min="1"
          class="w-20 rounded-md border border-border bg-bg px-2 py-1"
          :disabled="!cfg[k]"
        />
        {{ t(`radar.cfg.${n}`) }}
      </label>
      <p v-if="k === 'tone'" class="pl-6 text-xs text-fg-subtle">{{ t('radar.cfg.toneHint') }}</p>
    </fieldset>
    <label class="flex items-center gap-2">
      <input v-model="cfg.notify" type="checkbox" role="switch" class="size-4" />
      {{ t('radar.cfg.notify') }}
    </label>
    <label v-if="enabledForProject('chat')" class="flex items-center gap-2">
      {{ t('radar.cfg.chat') }}
      <select v-model="cfg.chatChannelId" class="rounded-md border border-border bg-bg px-2 py-1">
        <option :value="null">{{ t('radar.cfg.noChat') }}</option>
        <option v-for="c in spaceChannels" :key="c.id" :value="c.id"># {{ c.name }}</option>
      </select>
    </label>
    <p v-if="error" class="text-danger">{{ error }}</p>
    <div class="flex justify-end">
      <Button type="submit" variant="primary" data-testid="radar-save">{{
        t('radar.cfg.save')
      }}</Button>
    </div>
  </form>
  <p v-else-if="error" class="text-sm text-danger">{{ error }}</p>
</template>
