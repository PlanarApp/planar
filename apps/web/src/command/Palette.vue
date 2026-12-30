<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Mic, SearchX, Square } from '@lucide/vue';
import { Dialog, EmptyState, Input } from '../ui';
import { db, useQuery } from '../sync';
import { useSpeech } from '../speech/speech';
import { navPath, navTarget } from './nav';
import { useSelection, openTask } from '../views';
import { useExtensions } from '../modules/registry';
import { buildCommands, projectOf, type Cmd } from './commands';
import { useSearch, type Hit } from './search';
import { useProviderGroups } from './providers';
import type { LocalizedText } from '../modules/types';
import { ui } from './hotkeys';

const { t, te, locale } = useI18n();
const router = useRouter();
const route = useRoute();
const selection = useSelection();
const ext = useExtensions('commands');
const searchExt = useExtensions('search');
const search = useSearch();

const query = ref('');
const label = (l: LocalizedText) =>
  typeof l === 'object' ? l[locale.value as 'ru' | 'en'] : te(l) ? t(l) : l;
const providerGroups = useProviderGroups(query, () => searchExt.value, label);
const active = ref(0);
const cmds = ref<Cmd[]>([]);
const confirming = ref<Cmd | null>(null);
// PLNRAPP-937: voice — the heard text goes into the field (seen and editable), nothing runs by itself
const speech = useSpeech({ locale: () => locale.value });
const voiceShown = computed(() => speech.settings.value.mode !== 'off');
const listening = computed(() => speech.state.value !== 'idle');
const projectKey = useQuery(async () => {
  const id = projectOf(route);
  return id
    ? ((await db.table<{ id: string; key: string }>('projects').get(id))?.key ?? null)
    : null;
});
async function listen() {
  if (listening.value) return speech.stop();
  const heard = await speech.start();
  if (!heard) return;
  query.value = heard;
  await nextTick();
  // the spoken phrase is a navigation or a command, not a search: its item is the one Enter runs
  const i = items.value.findIndex((x) => x.id === 'nav' || x.id.startsWith('q:'));
  if (i >= 0) active.value = i;
}
const speechError = computed(() => {
  const e = speech.error.value;
  if (!e) return '';
  if (e.code === 'unsupported')
    return t(
      speech.settings.value.mode === 'browser' ? 'cmd.voice.noBrowser' : 'cmd.voice.unsupported',
    );
  if (e.code === 'denied') return t('cmd.voice.denied');
  if (e.code === 'no-speech') return t('cmd.voice.noSpeech');
  return t('cmd.voice.failed', { message: e.message });
});

watch(
  () => ui.palette,
  async (open) => {
    if (!open) return speech.cancel();
    query.value = ui.query;
    ui.query = '';
    confirming.value = null;
    const voice = ui.voice;
    ui.voice = false;
    if (voice && voiceShown.value) void listen();
    cmds.value = await buildCommands({
      t,
      locale: locale.value,
      router,
      selected: [...selection.selected.value],
      ext: ext.value,
    });
  },
  { immediate: true },
);
watch([query, confirming], () => (active.value = 0));

interface Item {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  run: () => void | Promise<void>;
  confirm?: string;
}
const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е');
const items = computed<Item[]>(() => {
  if (confirming.value) {
    const c = confirming.value;
    return [{ id: 'ok', label: c.confirm ?? c.label, group: c.label, run: c.run }];
  }
  const ws = norm(query.value).split(/\s+/).filter(Boolean);
  const cs = cmds.value.filter((c) => !c.withQuery && ws.every((w) => norm(c.label).includes(w)));
  // C-modules v17: commands on the text itself (an AI command) — after every match, so Enter still opens a found task
  const q = query.value.trim();
  const withQuery = q
    ? cmds.value
        .filter((c) => c.withQuery)
        .map((c) => ({ ...c, id: `q:${c.id}`, label: `${c.label}: «${q}»`, run: () => c.run(q) }))
    : [];
  void search.ready.value;
  const hits = ws.length ? search.search(query.value) : [];
  const gT = t('cmd.groupTasks');
  const nav = navTarget(query.value, projectKey.value);
  const navItem: Item[] = nav
    ? [
        {
          id: 'nav',
          label:
            nav.kind === 'task'
              ? t('cmd.voice.openTask', { ref: nav.ref })
              : t(`cmd.voice.work.${nav.w}`),
          group: t('cmd.groupGo'),
          run: () => void router.push(navPath(nav)),
        },
      ]
    : [];
  return [
    ...navItem,
    ...cs,
    ...hits.map((h: Hit) => ({
      id: 'task:' + h.id,
      label: `${h.ref}  ${h.title}`,
      group: gT,
      run: () => openTask(h.ref),
    })),
    ...providerGroups.value.flatMap((g) =>
      g.hits.map((h) => ({
        id: `${g.key}:${h.id}`,
        label: h.subtitle ? `${h.title}  ${h.subtitle}` : h.title,
        group: g.label,
        run: () => void router.push(h.to),
      })),
    ),
    ...withQuery,
  ];
});

const run = async (it: Item | undefined) => {
  if (!it) return;
  const c = cmds.value.find((x) => x.id === it.id);
  if (c?.confirm && !confirming.value) {
    confirming.value = c;
    return;
  }
  ui.palette = false;
  await it.run();
};
const onKey = (e: KeyboardEvent) => {
  const n = items.value.length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    active.value = n ? (active.value + (e.key === 'ArrowDown' ? 1 : -1) + n) % n : 0;
  } else if (e.key === 'Enter') {
    e.preventDefault();
    void run(items.value[active.value]);
  }
};
</script>

<template>
  <Dialog v-model:open="ui.palette" :title="t('cmd.title')">
    <div class="flex flex-col gap-2" @keydown="onKey">
      <div class="flex items-center gap-1">
        <Input
          v-model="query"
          class="min-w-0 flex-1"
          :label="t('cmd.title')"
          hide-label
          :placeholder="listening ? t('cmd.voice.listening') : t('cmd.placeholder')"
        />
        <!-- a plain button: the palette is mounted without TooltipProvider in places (tests, the host) -->
        <button
          v-if="voiceShown"
          type="button"
          :aria-label="listening ? t('cmd.voice.stop') : t('cmd.voice.start')"
          :title="`${listening ? t('cmd.voice.stop') : t('cmd.voice.start')} (Ctrl+Shift+K)`"
          :aria-pressed="listening"
          :class="[
            'inline-flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-bg-muted outline-none focus-visible:outline-2 focus-visible:outline-focus md:size-8',
            listening ? 'bg-bg-muted text-danger' : 'text-fg-muted hover:text-fg',
          ]"
          data-testid="palette-mic"
          @click="listen"
        >
          <component :is="listening ? Square : Mic" :size="16" />
        </button>
      </div>
      <p v-if="speech.state.value === 'transcribing'" class="text-xs text-fg-muted" role="status">
        {{ t('cmd.voice.transcribing') }}
      </p>
      <p v-else-if="listening" class="text-xs text-fg-muted" role="status">
        {{ speech.text.value || t('cmd.voice.listening') }}
      </p>
      <p
        v-if="speechError"
        class="text-xs text-danger"
        role="alert"
        data-testid="palette-voice-error"
      >
        {{ speechError }}
      </p>
      <ul role="listbox" class="max-h-80 overflow-auto">
        <template v-for="(it, i) in items" :key="it.id">
          <li
            v-if="i === 0 || items[i - 1].group !== it.group"
            role="presentation"
            class="px-2 pt-2 text-xs text-fg-subtle"
          >
            {{ it.group }}
          </li>
          <li
            role="option"
            :aria-selected="i === active"
            class="flex cursor-pointer items-center justify-between rounded-md px-2 py-2 text-sm md:py-1"
            :class="i === active ? 'bg-bg-muted' : ''"
            @mousemove="active = i"
            @click="run(it)"
          >
            <span class="truncate">{{ it.label }}</span>
            <kbd v-if="it.shortcut" class="text-xs text-fg-subtle">{{ it.shortcut }}</kbd>
          </li>
        </template>
        <li v-if="!items.length" role="presentation">
          <EmptyState class="!pt-4 !pb-2" :icon="SearchX" :title="t('cmd.empty')" />
        </li>
      </ul>
    </div>
  </Dialog>
</template>
