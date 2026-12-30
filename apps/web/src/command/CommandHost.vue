<script setup lang="ts">
import { defineAsyncComponent, ref, watch } from 'vue';
import { useAuth } from '../auth/useAuth';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { quickCreate, ui, useHotkey } from './hotkeys';

// heavy parts — lazily, on first open; only hotkeys in the initial chunk
const Palette = defineAsyncComponent(() => import('./Palette.vue'));
const CheatSheet = defineAsyncComponent(() => import('./CheatSheet.vue'));
const QuickCreate = defineAsyncComponent(() => import('./QuickCreate.vue'));
const creating = ref(false);
watch(
  () => ui.create,
  (v) => v && (creating.value = true),
  { immediate: true },
);
const palette = ref(false);
const cheat = ref(false);
watch(
  () => ui.palette,
  (v) => v && (palette.value = true),
  { immediate: true },
);
watch(
  () => ui.cheat,
  (v) => v && (cheat.value = true),
  { immediate: true },
);

const router = useRouter();
const route = useRoute();
const { t } = useI18n();
const open = (query = '') => {
  ui.query = query;
  ui.palette = true;
};
// Shift — the palette listening at once (PLNRAPP-937); the same physical key, so one hotkey
useHotkey(
  'mod+k',
  (e) => {
    if (ui.palette) return void (ui.palette = false);
    ui.voice = e.shiftKey;
    open();
  },
  { label: 'cmd.hk.palette' },
);
useHotkey('/', () => open(), { label: 'cmd.hk.search' });
useHotkey('?', () => (ui.cheat = true), { label: 'cmd.hk.cheat' });
useHotkey(
  'c',
  async () => {
    const c = await import('./commands');
    quickCreate(c.projectOf(route) ?? '');
  },
  { label: 'cmd.hk.create' },
);
useHotkey('g i', () => void router.push('/inbox'), { label: 'cmd.hk.inbox' });
useHotkey('g m', () => void router.push('/my'), { label: 'cmd.hk.my' });
useHotkey('g s', () => void (useAuth().isAdmin.value && router.push('/w/settings')), {
  label: 'cmd.hk.settings',
});
</script>

<template>
  <Palette v-if="palette" />
  <CheatSheet v-if="cheat" />
  <QuickCreate
    v-if="creating"
    :description="ui.createDescription"
    :description-open="ui.createDescriptionOpen"
    :initial-title="ui.createTitle"
    :parent="ui.createParent"
  />
</template>
