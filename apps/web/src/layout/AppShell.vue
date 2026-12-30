<script setup lang="ts">
import AwayReplay from '../history/AwayReplay.vue';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { DialogContent, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui';
import { useI18n } from 'vue-i18n';
import { useAuth } from '../auth/useAuth';
import { toast } from '../ui/toast';
import { useBreakpoint } from '../ui/useBreakpoint';
import Sidebar from './Sidebar.vue';
import TopBar from './TopBar.vue';
import InstallSheet from '../pwa/InstallSheet.vue';
import PushSheet from '../inbox/PushSheet.vue';
import { mobileNav } from './nav';
import { contentWidth, sidePanels, taskPanelWidth } from '../ui/taskPanelWidth';
import {
  RAIL_WIDTH,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  setSidebarWidth,
  sidebarMode,
  sidebarWidth,
} from './sidebarWidth';

const { isMobile } = useBreakpoint();
// the content area width: a wide side panel switches the section tabs to the mobile look
const main = ref<HTMLElement>();
let ro: ResizeObserver | undefined;
onMounted(() => {
  if (!main.value || typeof ResizeObserver === 'undefined') return;
  ro = new ResizeObserver(() => (contentWidth.value = main.value?.clientWidth ?? Infinity));
  ro.observe(main.value);
});
onBeforeUnmount(() => ro?.disconnect());
const { t } = useI18n();
const route = useRoute();
// following a link closes the panel; a click on a link to the current route doesn't change route — we catch the click
const closeOnLink = (e: MouseEvent) => {
  if ((e.target as Element).closest('a[href]')) mobileNav.value = false;
};
// drag the divider: window listeners until the button is released
const onDown = () => {
  const move = (e: PointerEvent) => setSidebarWidth(e.clientX);
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
};
const onKey = (e: KeyboardEvent) => {
  const d = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0;
  if (d) setSidebarWidth(sidebarWidth.value + d);
};
watch(
  () => route.fullPath,
  () => (mobileNav.value = false),
);
// PLNRAPP-934: captures saved offline or shared while the app was closed — a reminder at start and back online
const remindCaptures = async () => {
  if (route.name === 'capture') return;
  const { listCaptures } = await import('../capture/queue');
  const n = (await listCaptures().catch(() => [])).length;
  if (n)
    toast(t('capture.pending', { n }), 10_000, {
      label: t('capture.open'),
      run: () => void router.push('/capture'),
    });
};
onMounted(() => {
  void remindCaptures();
  window.addEventListener('online', remindCaptures);
});
onBeforeUnmount(() => window.removeEventListener('online', remindCaptures));
// the first sign-in after the cloud created the instance (GET /api/auth/handoff -> ?welcome=1): how to sign in next time
const { user } = useAuth();
const router = useRouter();
watch(
  () => route.query.welcome,
  (w) => {
    if (!w) return;
    toast(t('auth.welcome', { login: user.value?.login ?? 'admin' }), 30_000);
    const query = { ...route.query };
    delete query.welcome;
    void router.replace({ query });
  },
  { immediate: true },
);
</script>

<template>
  <div class="flex h-full bg-bg text-fg">
    <div
      v-if="!isMobile && sidebarMode !== 'hidden'"
      class="relative flex shrink-0 [&>aside]:w-full"
      :style="{ width: (sidebarMode === 'rail' ? RAIL_WIDTH : sidebarWidth) + 'px' }"
    >
      <Sidebar />
      <div
        v-if="sidebarMode === 'full'"
        role="separator"
        aria-orientation="vertical"
        tabindex="0"
        data-testid="sidebar-resize"
        :aria-valuenow="sidebarWidth"
        :aria-valuemin="SIDEBAR_MIN"
        :aria-valuemax="SIDEBAR_MAX"
        class="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none outline-none hover:bg-accent/40 focus-visible:bg-accent/60"
        @pointerdown.prevent="onDown"
        @keydown="onKey"
      />
    </div>
    <DialogRoot v-if="isMobile" v-model:open="mobileNav">
      <DialogPortal>
        <DialogOverlay class="fixed inset-0 z-40 bg-overlay" />
        <DialogContent
          aria-describedby="undefined"
          class="fixed inset-y-0 left-0 z-50 flex w-70 max-w-full bg-sidebar-bg pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] outline-none [&>aside]:w-full"
          @click="closeOnLink"
        >
          <DialogTitle class="sr-only">{{ t('topbar.nav') }}</DialogTitle>
          <Sidebar />
        </DialogContent>
      </DialogPortal>
    </DialogRoot>
    <div class="flex min-w-0 flex-1 flex-col">
      <TopBar />
      <!-- an open task side panel takes its width from the screen instead of covering it;
           relative: absolute content (sr-only labels) is clipped by main and does not stretch the document (PLNRAPP-382) -->
      <main
        ref="main"
        class="relative min-h-0 flex-1 overflow-auto"
        :style="sidePanels > 0 && !isMobile ? { paddingRight: `${taskPanelWidth}px` } : undefined"
      >
        <RouterView />
      </main>
    </div>
    <InstallSheet />
    <AwayReplay />
    <PushSheet />
  </div>
</template>
