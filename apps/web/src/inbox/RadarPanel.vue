<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ChevronDown, ChevronRight, RefreshCw, Settings2 } from '@lucide/vue';
import { api } from '../api/http';
import { useAuth } from '../auth/useAuth';
import { enabledForProject } from '../modules/registry';
import { db, mutate, newId } from '../sync';
import { useUsers } from '../task/queries';
import { Button, Dialog, IconButton } from '../ui';
import { openTask, openTaskFor } from '../views/open';
import { localToday } from '../views/filter';
import RadarSettings from './RadarSettings.vue';
import type { RadarFeed, RadarSignal } from './radar';

// PLNRAPP-935: «Радар рисков» on top of «My day»: the server feed of the level's projects with the radar module;
// «Обновить» recomputes it (the digest by the button), each signal — why (its facts) and quick actions
const props = defineProps<{ projectIds: string[] }>();
const { t } = useI18n();
const router = useRouter();
const { user } = useAuth();
const users = useUsers();
const on = computed(() => enabledForProject('radar', props.projectIds));
const feed = ref<RadarFeed | null>(null);
const loading = ref(false);
const error = ref('');
const open = ref(true);
const setupOf = ref<string | null>(null);

async function load() {
  if (!on.value) return;
  loading.value = true;
  error.value = '';
  try {
    feed.value = (await api<{ data: RadarFeed }>('GET', '/api/v1/radar')).data;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}
watch(on, (v) => v && void load(), { immediate: true });

const projects = computed(() =>
  (feed.value?.projects ?? []).filter((p) => props.projectIds.includes(p.id)),
);
const total = computed(() => projects.value.reduce((n, p) => n + p.signals.length, 0));
const name = (id: string | null) => users.value?.find((u) => u.id === id)?.name ?? '?';
const str = (v: unknown) => (Array.isArray(v) ? v.join(', ') : String(v ?? '—'));
function why(s: RadarSignal) {
  const f = Object.fromEntries(Object.entries(s.facts).map(([k, v]) => [k, str(v)]));
  if (s.kind === 'stale') f.lastActivity = new Date(String(s.facts.lastActivity)).toLocaleString();
  if (s.kind === 'overload')
    return t(`radar.why.${s.facts.mode === 'hours' ? 'overloadHours' : 'overloadCount'}`, {
      ...f,
      who: name(s.userId),
    });
  return t(`radar.why.${s.kind}`, f);
}

async function dismiss(s: RadarSignal) {
  await api('POST', '/api/v1/radar/dismiss', { key: s.key, fingerprint: s.fingerprint });
  await load();
}
async function postpone(s: RadarSignal) {
  await mutate('task.update', { id: s.taskId!, dueDate: localToday(7) });
  await load();
}
/** a direct chat with the assignee: the existing one or a new one */
async function write(userId: string) {
  const me = user.value!.id;
  const want = [me, userId].sort().join();
  const members = await db.table<{ channelId: string; userId: string }>('chatMembers').toArray();
  const by = new Map<string, string[]>();
  for (const m of members) by.set(m.channelId, [...(by.get(m.channelId) ?? []), m.userId]);
  let id = [...by].find(([, u]) => u.sort().join() === want)?.[0];
  if (!id) {
    id = newId();
    await mutate('chat.dm.create', {
      id,
      members: [me, userId].map((u) => ({ id: newId(), userId: u })),
    });
  }
  void router.push(`/m/chat/c/${id}`);
}
const chatOn = computed(() => enabledForProject('chat'));
</script>

<template>
  <section v-if="on" data-testid="radar" class="border-b border-border px-4 py-2">
    <div class="flex items-center gap-2">
      <button
        type="button"
        class="flex items-center gap-1 rounded-md text-sm font-medium outline-none focus-visible:ring-2 ring-focus"
        :aria-expanded="open"
        @click="open = !open"
      >
        <ChevronDown v-if="open" :size="14" aria-hidden="true" />
        <ChevronRight v-else :size="14" aria-hidden="true" />
        {{ t('radar.title') }}
        <span v-if="feed" data-testid="radar-count" class="text-fg-muted">{{ total }}</span>
      </button>
      <span v-if="feed?.hidden" class="text-xs text-fg-subtle">{{
        t('radar.hidden', { n: feed.hidden })
      }}</span>
      <span class="flex-1" />
      <Button
        size="sm"
        variant="ghost"
        data-testid="radar-refresh"
        :disabled="loading"
        @click="load"
      >
        <RefreshCw :size="14" aria-hidden="true" />{{ t('radar.refresh') }}
      </Button>
    </div>
    <p v-if="error" class="text-sm text-danger">{{ error }}</p>
    <div v-if="open && feed" class="flex flex-col gap-3 pt-2">
      <p v-if="!total" class="text-sm text-fg-muted">{{ t('radar.empty') }}</p>
      <div v-for="p in projects" :key="p.id" class="flex flex-col gap-1">
        <div class="flex items-center gap-1 text-xs text-fg-subtle">
          <span>{{ p.key }} · {{ p.name }}</span>
          <IconButton
            v-if="p.canConfigure"
            :icon="Settings2"
            size="sm"
            :label="t('radar.settings')"
            data-testid="radar-settings"
            @click="setupOf = p.id"
          />
        </div>
        <div
          v-for="s in p.signals"
          :key="s.key"
          data-testid="radar-signal"
          :data-kind="s.kind"
          class="flex flex-col gap-1 rounded-lg border border-border p-2 text-sm"
        >
          <div class="flex min-w-0 items-baseline gap-2">
            <span class="shrink-0 text-xs font-medium text-warning">{{
              t(`radar.kind.${s.kind}`)
            }}</span>
            <button
              v-if="s.taskId"
              type="button"
              class="min-w-0 truncate rounded-md text-left outline-none focus-visible:ring-2 ring-focus"
              @click="openTask(String(s.facts.task))"
            >
              {{ s.facts.task }} {{ s.facts.title }}
            </button>
          </div>
          <span class="break-words text-fg-muted">{{ why(s) }}</span>
          <details class="text-xs text-fg-subtle">
            <summary class="cursor-pointer">{{ t('radar.facts') }}</summary>
            <dl class="grid grid-cols-[auto_1fr] gap-x-2" data-testid="radar-facts">
              <template v-for="(v, k) in s.facts" :key="k">
                <dt>{{ k }}</dt>
                <dd class="break-words">{{ str(v) }}</dd>
              </template>
            </dl>
          </details>
          <div class="flex flex-wrap gap-1">
            <template v-if="s.taskId">
              <Button size="sm" variant="ghost" @click="openTask(String(s.facts.task))">{{
                t('radar.open')
              }}</Button>
              <Button size="sm" variant="ghost" @click="openTaskFor(String(s.facts.task), 'a')">{{
                t('radar.reassign')
              }}</Button>
              <Button size="sm" variant="ghost" data-testid="radar-postpone" @click="postpone(s)">{{
                t('radar.postpone')
              }}</Button>
            </template>
            <Button
              v-if="chatOn && s.userId && s.userId !== user?.id"
              size="sm"
              variant="ghost"
              @click="write(s.userId)"
              >{{ t('radar.write') }}</Button
            >
            <Button size="sm" variant="ghost" data-testid="radar-dismiss" @click="dismiss(s)">{{
              t('radar.dismiss')
            }}</Button>
          </div>
        </div>
      </div>
    </div>
    <Dialog
      :open="!!setupOf"
      :title="t('radar.settings')"
      @update:open="(v: boolean) => !v && (setupOf = null)"
    >
      <RadarSettings
        v-if="setupOf"
        :project-id="setupOf"
        @saved="
          setupOf = null;
          load();
        "
      />
    </Dialog>
  </section>
</template>
