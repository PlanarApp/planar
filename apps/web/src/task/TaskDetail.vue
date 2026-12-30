<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  inject,
  nextTick,
  onMounted,
  provide,
  reactive,
  ref,
  watch,
} from 'vue';
import { useI18n } from 'vue-i18n';
import { routerKey, useRoute } from 'vue-router';
import {
  Archive,
  ArrowLeft,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleDot,
  Eye,
  EyeOff,
  Flag,
  History,
  Link,
  Link2,
  ListChecks,
  ListTree,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Pin,
  PinOff,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  Clock,
  LoaderCircle,
  MessageCircleQuestion,
  AppWindow,
  Maximize2,
  PanelRight,
  Tag,
  Users,
  X,
} from '@lucide/vue';
import { useAuth } from '../auth/useAuth';
import { mutate, newId, useQuery } from '../sync';
import { router as appRouter } from '../router';
import {
  AssigneePicker,
  LabelPicker,
  PriorityPicker,
  StatusPicker,
  TaskDatesPicker,
  deleteTask,
  restoreTask,
  setAssignees,
  setLabels,
  updateTask,
  useLabels,
  useMembers,
  useProjectAdmin,
  useStatuses,
  type TaskView,
} from '../tasks';
import { useExtensions } from '../modules/registry';
import {
  TASK_ACTIVITY,
  activeByPanel,
  activityOf,
  useActivity,
  type Activity,
} from '../modules/activity';
import { useSpaces, useTask } from '../tasks/queries';
import {
  Avatar,
  AvatarStack,
  Button,
  IconButton,
  Menu,
  Popover,
  overlayOpen,
  useBreakpoint,
  type MenuItem,
} from '../ui';
import { takePendingAction, taskOpenMode, type TaskOpenMode } from '../views/open';
import { useHotkey } from '../command/hotkeys';
import { toggleToday } from '../inbox/myDay';
import { setTaskPanelPinned, taskPanelPinned } from '../ui/taskPanelWidth';
import { toast } from '../ui/toast';
import FavStar from '../ui/FavStar.vue';
import { favorites } from '../layout/nav';
import Attachments from './Attachments.vue';
import Checklist from './Checklist.vue';
import FieldsBlock from '../fields/FieldsBlock.vue';
import { useFieldDefs } from '../fields';
import { isEmptyValue } from './emptyFields';
import Editor from './editor/Editor.vue';
import Feed from './Feed.vue';
import TaskHistory from '../history/TaskHistory.vue';
import { pastAt } from '../history/past';
import { usePresence } from '../presence/presence';
import PresenceAvatars from '../presence/PresenceAvatars.vue';
import PresenceTyping from '../presence/PresenceTyping.vue';
import { ASIDE_DEFAULT, ASIDE_MIN, asideMax, asideWidth, setAsideWidth } from './asideWidth';
import {
  useAttachments,
  useChecklist,
  useComments,
  useSubtasks,
  useUsers,
  useWatchers,
} from './queries';
import Subtasks from './Subtasks.vue';
import AssignedComments from './AssignedComments.vue';
import { TO_TASK } from './thread';
import { plainDoc, selectionDraft } from './selectionDraft';
import { quickCreate } from '../command/hotkeys';
import { useTaskMenu, type TaskMenuField } from '../tasks/taskMenu';
import LinksBlock from '../links/LinksBlock.vue';
import { useTaskLinks } from '../links';

const props = defineProps<{ task: TaskView; mode: 'panel' | 'page' }>();
const emit = defineEmits<{ close: [] }>();
const { t, locale } = useI18n();
const sideSheet = computed(() => props.mode === 'panel' && taskOpenMode.value === 'side');
const { user } = useAuth();
const router = inject(routerKey, null);
const route = router ? useRoute() : null;
const statuses = useStatuses(
  () => props.task.spaceId,
  () => props.task.projectId,
);
const members = useMembers(() => props.task.spaceId);
// selected text in the description or a comment → the creation dialog prefilled from it (PLNRAPP-684):
// a subtask — of this task in its project, a task — this project by default; the link is by id: the number comes from the server
provide(TO_TASK, (text, sub, done) => {
  const d = selectionDraft(text);
  quickCreate(props.task.projectId, {
    title: d.title,
    description: d.description === null ? null : plainDoc(d.description),
    descriptionOpen: d.description !== null,
    parent: sub
      ? { id: props.task.id, title: props.task.title, projectId: props.task.projectId }
      : null,
    onCreated: (id) => done(`/t/${id}`),
  });
});
useLabels(
  () => props.task.spaceId,
  () => props.task.projectId,
);
const users = useUsers();
// PLNRAPP-155: an archived task (opened from the Archive or by a link) — who and when, restore for an admin
const admin = useProjectAdmin();
const archivedNote = computed(() => {
  const at = props.task.archivedAt;
  if (!at) return '';
  const who = users.value?.find((u) => u.id === props.task.archivedBy)?.name ?? '—';
  const when = new Date(at).toLocaleString(locale.value, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return t('archive.by', { who, when });
});
const watchers = useWatchers(props.task.id);
// subtask's parent — a breadcrumb link
const parent = useTask(() => props.task.parentId ?? '');
// breadcrumbs: space / project
const spaces = useSpaces();
const crumbs = computed(() => {
  const s = spaces.value?.find((x) => x.id === props.task.spaceId);
  return { space: s?.name ?? '', project: s?.projects.find((p) => p.id === props.task.projectId) };
});
// status — a badge in its own color, as in ClickUp
const statusColor = computed(
  () => statuses.value?.find((s) => s.id === props.task.statusId)?.color ?? null,
);
const memberList = computed(() =>
  (members.value ?? []).map((m) => ({ id: m.id, name: m.name, avatarFile: m.avatarFile })),
);

// PLNRAPP-933: who else has the task open, and which field they edit
const presence = usePresence('tasks', () => props.task.id);

// --- header
const title = ref(props.task.title);
let savedTitle = props.task.title;
// textarea height follows the text (a pasted line break becomes a space on save)
const titleEl = ref<HTMLTextAreaElement>();
watch(
  [title, titleEl],
  async () => {
    await nextTick();
    const el = titleEl.value;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  },
  { immediate: true },
);
function commitTitle() {
  const s = title.value.replace(/\s*\n\s*/g, ' ').trim();
  if (!s) title.value = props.task.title;
  else if (s !== savedTitle) {
    savedTitle = s;
    void updateTask(props.task.id, { title: s });
  }
}
watch(
  () => props.task.title,
  (v) => {
    if (title.value === savedTitle) title.value = v;
    savedTitle = v;
  },
);
function cancelTitle(e: KeyboardEvent) {
  title.value = savedTitle;
  (e.target as HTMLElement).blur();
}

const watcherPeople = computed(() =>
  (watchers.value ?? []).map((w) => ({
    name: users.value?.find((u) => u.id === w.userId)?.name ?? '?',
  })),
);

// --- watchers
const mine = computed(() => watchers.value?.find((w) => w.userId === user.value?.id));
const toggleWatch = () =>
  mine.value
    ? mutate('task.unwatch', { taskId: props.task.id })
    : mutate('task.watch', { id: newId(), taskId: props.task.id });

// --- menu: the same items as the task context menu in views (PLNRAPP-830); «Open» — the page of the task
// (on the page itself — disabled), deletion closes the panel
// the value fields of the menu open the form's own picker (a collapsed empty field is shown first);
// data-inline-edit on the field while opening: the closing menu does not take the focus back (that closes the picker)
const fieldOpen = reactive<Record<TaskMenuField, boolean>>({
  status: false,
  priority: false,
  assignee: false,
  dates: false,
});
const opening = ref<TaskMenuField | null>(null);
const menuFor = useTaskMenu(
  () => props.task.spaceId,
  (field) => {
    kept.value.add(field);
    opening.value = field;
    requestAnimationFrame(() => {
      fieldOpen[field] = true;
      opening.value = null;
    });
  },
);
const { isMobile } = useBreakpoint();
const menu = computed<MenuItem[]>(() =>
  menuFor(props.task).map((it) => {
    if (!('id' in it)) return it;
    if (it.id === 'open')
      return {
        ...it,
        actions: it.actions?.map((a) =>
          a.id !== 'open'
            ? a
            : props.mode === 'page' || !router
              ? { ...a, disabled: true }
              : {
                  ...a,
                  onSelect: () => void router.push(`/t/${encodeURIComponent(props.task.key)}`),
                },
        ),
      };
    return it.id === 'delete' ? { ...it, onSelect: remove } : it;
  }),
);
const OPEN_MODES = [
  { id: 'modal', icon: AppWindow },
  { id: 'side', icon: PanelRight },
  { id: 'page', icon: Maximize2 },
] as const;
// header copy buttons (PLNRAPP-65): the key in the breadcrumbs — the key, the button next to it — the link
const copy = (text: string, note: string) =>
  navigator.clipboard?.writeText(text).then(() => toast(note, 2500));
const copyKey = () => void copy(props.task.key, t('taskMenu.idCopied'));
const copyLink = () =>
  void copy(new URL(`/t/${props.task.key}`, location.origin).href, t('sidebar.linkCopied'));
// switching mode applies at once: panel ↔ page — navigation, window ↔ side panel — in place
function setOpenMode(m: TaskOpenMode) {
  taskOpenMode.value = m;
  if (!router) return;
  const key = props.task.key;
  if (props.mode === 'panel' && m === 'page') void router.replace(`/t/${encodeURIComponent(key)}`);
  else if (props.mode === 'page' && m !== 'page')
    void router.replace({
      name: 'project',
      params: { projectId: props.task.projectId },
      query: { task: key },
    });
}
async function remove() {
  await deleteTask(props.task.id);
  emit('close');
}

// --- open subtask
function open(key: string) {
  if (!router) return;
  void (props.mode === 'panel'
    ? router.push({ query: { ...route?.query, task: key } })
    : router.push(`/t/${key}`));
}
// PLNRAPP-561/562: an assigned comment → the feed's jump to it (?comment=, PLNRAPP-214): scroll and blink;
// the app router — the one the feed watches (the card is also rendered without an injected router)
function openComment(id: string) {
  void appRouter.replace({ query: { ...appRouter.currentRoute.value.query, comment: id } });
}

// --- attachments: drag onto the panel
const attachments = ref<InstanceType<typeof Attachments>>();
const onDrop = (e: DragEvent) => {
  if ((e.target as HTMLElement).closest?.('.ProseMirror')) return; // an image in the description — not an attachment
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length) {
    tab.value = 'attachments';
    void attachments.value?.addFiles(files);
  }
};
const onKeydown = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement;
  if (
    e.key === 'Escape' &&
    !overlayOpen(e) &&
    !el.closest('input, textarea, [contenteditable="true"], [role="listbox"]')
  )
    emit('close');
};

// --- keys of the open task (PLNRAPP-79): work from anywhere but input fields
const root = ref<HTMLElement>();
const feed = ref<InstanceType<typeof Feed>>();
// drag the divider between the main part and the comments panel (desktop layout only)
const split = ref<HTMLElement>();
const splitW = () => split.value?.clientWidth ?? 0;
const onAsideDown = (e: PointerEvent) => {
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  const move = (ev: PointerEvent) => {
    const r = split.value?.getBoundingClientRect();
    if (r) setAsideWidth(r.right - ev.clientX, r.width);
  };
  const up = () => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
};
const onAsideKey = (e: KeyboardEvent) => {
  const d = e.key === 'ArrowLeft' ? 16 : e.key === 'ArrowRight' ? -16 : 0; // the panel is on the right
  if (!d) return;
  e.preventDefault();
  setAsideWidth(asideWidth.value + d, splitW());
};
// a hotkey on an empty field opens it from under the cut
const pickerOf = (name: string) => async () => {
  kept.value.add(name);
  await nextTick();
  root.value?.querySelector<HTMLElement>(`[data-col="${name}"] button`)?.click();
};
const focusIn = (selector: string) =>
  root.value?.querySelector<HTMLElement>(`${selector} input`)?.focus();
// the subtasks / checklist / links tab with its "add" field focused (PLNRAPP-97)
const addIn = (key: 'subtasks' | 'checklist' | 'links') => async () => {
  tab.value = key;
  await nextTick();
  focusIn(`[data-tab=${key}]`);
};
const actions: Record<string, () => void> = {
  s: pickerOf('status'),
  a: pickerOf('assignee'),
  m: () => feed.value?.focusComposer(),
  d: () => void toggleToday(props.task),
  t: pickerOf('labels'),
  p: pickerOf('priority'),
  w: () => void toggleWatch(),
  space: pickerOf('time:timer'),
  '>': addIn('subtasks'),
  '-': addIn('checklist'),
  l: addIn('links'),
};
const hkLabel: Record<string, string> = { '>': 'subtask', '-': 'checklist' };
for (const [key, run] of Object.entries(actions))
  useHotkey(key, run, { label: `cmd.hk.${hkLabel[key] ?? key}` });
onMounted(() => actions[takePendingAction()]?.());

// --- module tabs
const extensions = useExtensions('taskPanels', () => props.task.projectId);
const panels = computed(() => extensions.value.filter((p) => !p.property));
// property panels (a sprint or milestone picker) are rows of the properties list, not tabs
const propertyPanels = computed(() =>
  extensions.value
    .filter((p) => p.property)
    .map((p) => ({ ...p, view: defineAsyncComponent(() => p.component().then((m) => m.default)) })),
);
// records per tab (documents, time, MRs, repeat rule): the tab shows there is something inside;
// for property rows — whether the row is filled (PLNRAPP-830)
const counts = useQuery(async () =>
  Object.fromEntries(
    await Promise.all(
      extensions.value.map(
        async (p) => [p.key, p.count ? await p.count(props.task.id) : 0] as const,
      ),
    ),
  ),
);
// built-in tabs with a count too: attachments before Documents (PLNRAPP-105), subtasks and the
// checklist right after it (PLNRAPP-100), links before Plugins (PLNRAPP-106)
const subtasks = useSubtasks(props.task.id);
const checklist = useChecklist(props.task.id);
const files = useAttachments(props.task.id);
const links = useTaskLinks(() => props.task.id);
// PLNRAPP-561: assigned comments (replies too) — the tab after the subtasks, hidden while there are none;
// PLNRAPP-819: the count — open ones only, all resolved — no count
const comments = useComments(props.task.id);
const assigned = computed(() => (comments.value ?? []).filter((c) => c.assigneeId));
const tabs = computed(() => {
  // PLNRAPP-892: a module tab with hideEmpty — only when the task has its records
  const ps = panels.value.filter((p) => !(p.hideEmpty && p.count && !counts.value?.[p.key]));
  const docs = ps.findIndex((p) => p.key === 'docs:pages');
  const plugins = ps.findIndex((p) => p.key === 'plugins:panel');
  const linksAt = plugins < 0 ? ps.length : plugins;
  // without Documents (docs = -1) the built-in tabs come first
  const part = (from: number, to: number) => ps.slice(Math.max(from, 0), Math.max(to, 0));
  return [
    ...part(0, docs),
    { key: 'attachments', label: 'task.attachments', icon: Paperclip },
    ...part(docs, docs + 1),
    { key: 'subtasks', label: 'task.subtasks', icon: ListTree },
    ...(assigned.value.length
      ? [{ key: 'assigned', label: 'task.assignedComments', icon: MessageSquare }]
      : []),
    { key: 'checklist', label: 'task.checklist', icon: ListChecks },
    ...part(docs + 1, linksAt),
    // PLNRAPP-931: the task at a past moment, «Вернуть как было» (links stay right before Plugins)
    { key: 'history', label: 'history.taskTab', icon: History },
    { key: 'links', label: 'links.title', icon: Link2 },
    // no plugins with a task panel — no Plugins tab
    ...ps
      .slice(linksAt)
      .filter((p) => !(p.key === 'plugins:panel' && p.count && counts.value?.[p.key] === 0)),
  ];
});
// --- empty fields under the cut (PLNRAPP-830): the row key — its data-col; status and the AI row are always shown.
// A field that has been filled while the form is open stays (a picker does not vanish when its value is cleared).
const fieldDefs = useFieldDefs(() => props.task.projectId);
const filled = computed<Record<string, boolean>>(() => ({
  assignee: props.task.assigneeIds.length > 0,
  dates: !!(props.task.startDate || props.task.dueDate),
  priority: props.task.priority !== 0,
  labels: props.task.labelIds.length > 0,
  // a module row without a count (the timer) — an action, always shown, like the watchers row with «Watch»
  ...Object.fromEntries(
    propertyPanels.value.map((p) => [p.key, !p.count || !!counts.value?.[p.key]]),
  ),
  ...Object.fromEntries(
    (fieldDefs.value ?? []).map((d) => [`field:${d.id}`, !isEmptyValue(props.task.fields[d.id])]),
  ),
}));
const showEmpty = ref(false);
const kept = ref(new Set<string>());
watch(
  () => props.task.id,
  () => {
    showEmpty.value = false;
    kept.value = new Set();
  },
);
watch(
  filled,
  (f) => {
    for (const [k, v] of Object.entries(f)) if (v && !kept.value.has(k)) kept.value.add(k);
  },
  { immediate: true },
);
const emptyCount = computed(
  () => Object.keys(filled.value).filter((k) => !filled.value[k] && !kept.value.has(k)).length,
);
const shown = (key: string) => showEmpty.value || !!filled.value[key] || kept.value.has(key);
// closed / total (PLNRAPP-102, -103)
const ratio = (done: number, all: number) => (all ? `${done}/${all}` : 0);
const closed = (statusId: string) =>
  ['done', 'cancelled'].includes(statuses.value?.find((s) => s.id === statusId)?.category ?? '');
const tabCounts = computed<Record<string, number | string | undefined>>(() => ({
  ...counts.value,
  attachments: files.value?.length,
  subtasks: ratio(
    (subtasks.value ?? []).filter((s) => closed(s.statusId)).length,
    subtasks.value?.length ?? 0,
  ),
  assigned: assigned.value.filter((c) => !c.resolvedAt).length,
  checklist: ratio(
    (checklist.value ?? []).filter((i) => i.done).length,
    checklist.value?.length ?? 0,
  ),
  links: links.value?.length,
  // PLNRAPP-884: the module's runs running or waiting (the «AI» tab) — updated by the server's work signals
  ...activeByPanel(activity.value),
}));
// attachments are open by default (PLNRAPP-105); `?panel=ai:runs` — the link to the AI run from a list row (PLNRAPP-322)
// opened from the project's time machine — its history at the same moment
const tab = ref<string | null>(
  typeof route?.query.panel === 'string'
    ? route.query.panel
    : pastAt.value
      ? 'history'
      : 'attachments',
);
const active = computed(() => panels.value.find((p) => p.key === tab.value) ?? null);
const lt = (x: string | { ru: string; en: string }) =>
  typeof x === 'string' ? t(x) : (x[locale.value as 'ru' | 'en'] ?? x.ru);
// PLNRAPP-202: background work of the modules (AI runs) on the task — a ring around the status while it runs,
// the line under it; the comments and the checklist take their items from here
const activity = useActivity(
  'tasks',
  () => props.task.id,
  () => props.task.projectId,
);
const work = computed(() => activityOf(activity.value));
/** PLNRAPP-402: «5 мин · 3.1k ток. · $0.02» — the sum of the AI's runs of the task, when any run has finished */
const aiUsage = computed(() => {
  const u = work.value?.usage;
  if (!u || !u.runs) return '';
  const tok = u.inputTokens + u.outputTokens;
  return t('tasks.aiUsage', {
    time:
      u.seconds < 60
        ? `${Math.round(u.seconds)} ${t('tasks.aiSec')}`
        : `${Math.round(u.seconds / 60)} ${t('tasks.aiMin')}`,
    tokens: tok < 1000 ? tok : `${(tok / 1000).toFixed(1)}k`,
    cost: u.cost == null ? '' : ` · $${u.cost.toFixed(2)}`,
  });
});
const AI_ICON = {
  queued: Clock,
  running: LoaderCircle,
  waiting_human: MessageCircleQuestion,
  waiting_subtasks: ListTree,
  done: CheckCircle2,
  failed: AlertCircle,
};
async function openRun(a: Activity) {
  if (!a.panel) return;
  tab.value = `${a.moduleId}:${a.panel}`;
  await nextTick();
  root.value
    ?.querySelector('[data-testid="task-panel-body"]')
    ?.scrollIntoView({ block: 'nearest' });
}
async function cancelWork(a: Activity) {
  if (!a.cancel) return;
  activity.value = activity.value.filter((x) => x !== a);
  await a.cancel().catch(() => {});
}
provide(TASK_ACTIVITY, { items: activity, open: openRun, cancel: cancelWork });
const panelComponent = computed(() => {
  const c = active.value?.component;
  return c ? defineAsyncComponent(() => c().then((m) => m.default)) : null;
});
</script>

<template>
  <article
    ref="root"
    :class="[
      '@container flex h-full w-full flex-col bg-bg',
      mode === 'page' && 'mx-auto max-w-7xl',
    ]"
    :aria-label="task.key"
    @keydown="onKeydown"
    @dragover.prevent
    @drop.prevent="onDrop"
  >
    <!-- mobile: narrow back/star buttons (full touch height) and tight paddings — more room for the path (PLNRAPP-127) -->
    <div class="flex h-11 shrink-0 items-center border-b border-border px-1 md:gap-1 md:px-3">
      <IconButton
        class="max-md:w-8 md:hidden"
        :icon="ArrowLeft"
        :label="t('task.close')"
        data-testid="back"
        @click="emit('close')"
      />
      <!-- боковой лист: крестик слева от крошек -->
      <IconButton
        v-if="sideSheet"
        class="max-md:hidden"
        :icon="X"
        :label="t('task.close')"
        shortcut="Esc"
        data-testid="close"
        @click="emit('close')"
      />
      <FavStar
        class="max-md:w-8"
        :fav="favorites.has('task', task.id)"
        data-testid="task-favorite"
        @click="
          favorites.toggle({ kind: 'task', id: task.id, name: task.title, to: `/t/${task.key}` })
        "
      />
      <nav
        class="flex min-w-0 flex-1 items-center gap-1 text-sm text-fg-muted"
        aria-label="breadcrumb"
      >
        <span class="truncate max-md:hidden">{{ crumbs.space }}</span>
        <ChevronRight v-if="crumbs.space" :size="14" class="shrink-0 max-md:hidden" />
        <RouterLink
          v-if="crumbs.project && router"
          :to="`/p/${crumbs.project.id}`"
          class="truncate rounded px-1 hover:bg-bg-muted hover:text-fg"
          >{{ crumbs.project.name }}</RouterLink
        >
        <ChevronRight v-if="crumbs.project" :size="14" class="shrink-0" />
        <template v-if="task.parentId && parent">
          <button
            type="button"
            class="min-w-0 truncate rounded px-1 hover:bg-bg-muted hover:text-fg"
            data-testid="crumb-parent"
            @click="open(parent.key)"
          >
            <span class="font-mono text-xs">{{ parent.key }}</span> {{ parent.title }}
          </button>
          <ChevronRight :size="14" class="shrink-0" />
        </template>
        <button
          type="button"
          class="shrink-0 rounded px-1 font-mono text-xs text-fg hover:bg-bg-muted"
          :title="t('task.copyKey')"
          data-testid="copy-key"
          @click="copyKey"
        >
          {{ task.key }}
        </button>
        <IconButton
          size="sm"
          :icon="Link"
          :label="t('taskMenu.copyLink')"
          data-testid="copy-link"
          @click="copyLink"
        />
      </nav>
      <PresenceAvatars :presence="presence" />
      <!-- закрепить: боковая панель отодвигает экран, иначе — поверх (PLNRAPP-65) -->
      <IconButton
        v-if="sideSheet && !isMobile"
        size="sm"
        :icon="taskPanelPinned ? PinOff : Pin"
        :label="taskPanelPinned ? t('task.unpin') : t('task.pin')"
        :active="taskPanelPinned"
        data-testid="side-pin"
        @click="setTaskPanelPinned(!taskPanelPinned)"
      />
      <!-- «Открывать как» — переключатель иконок, как в ClickUp/Plane -->
      <div
        v-if="!isMobile && router"
        role="group"
        :aria-label="t('task.openAs.label')"
        class="flex items-center rounded-md border border-border p-0.5"
        data-testid="open-as"
      >
        <button
          v-for="m in OPEN_MODES"
          :key="m.id"
          type="button"
          :aria-label="t(`task.openAs.${m.id}`)"
          :title="t(`task.openAs.${m.id}`)"
          :aria-pressed="taskOpenMode === m.id"
          :data-mode="m.id"
          :class="[
            'flex size-6 items-center justify-center rounded outline-none focus-visible:ring-2 ring-focus',
            taskOpenMode === m.id ? 'bg-bg-muted text-fg' : 'text-fg-subtle hover:text-fg',
          ]"
          @click="setOpenMode(m.id)"
        >
          <component :is="m.icon" :size="14" />
        </button>
      </div>
      <Menu :items="menu" align="end">
        <template #trigger>
          <IconButton :icon="MoreHorizontal" :label="t('task.menu')" />
        </template>
      </Menu>
      <IconButton
        v-if="!sideSheet"
        class="max-md:hidden"
        :icon="X"
        :label="t('task.close')"
        shortcut="Esc"
        data-testid="close"
        @click="emit('close')"
      />
    </div>
    <div
      v-if="task.archivedAt"
      role="status"
      data-testid="archived-banner"
      class="flex flex-wrap items-center gap-2 border-b border-border bg-bg-muted px-4 py-2 text-sm"
    >
      <Archive :size="14" class="shrink-0" />
      <span class="min-w-0 flex-1">{{ archivedNote }}</span>
      <Button
        v-if="admin(task.spaceId, task.projectId)"
        size="sm"
        data-testid="archived-restore"
        @click="restoreTask(task.id)"
        >{{ t('archive.restore') }}</Button
      >
    </div>

    <div
      ref="split"
      class="flex min-h-0 flex-1 flex-col overflow-y-auto @4xl:flex-row @4xl:overflow-hidden"
    >
      <div class="flex min-w-0 flex-1 flex-col gap-6 px-4 py-5 @2xl:px-8 @4xl:overflow-y-auto">
        <header>
          <!-- textarea: a long title wraps by words; Enter saves, so there are no line breaks -->
          <textarea
            ref="titleEl"
            v-model="title"
            rows="1"
            :aria-label="t('task.title')"
            class="block w-full min-w-0 resize-none overflow-hidden rounded-md bg-transparent px-2 py-1.5 -mx-2 text-2xl font-semibold leading-snug outline-none hover:bg-bg-muted focus-visible:ring-2 ring-focus"
            @keydown.enter.prevent="commitTitle"
            @keydown.esc.stop.prevent="cancelTitle"
            @input="presence.typing('title')"
            @blur="(commitTitle(), presence.idle())"
          />
          <PresenceTyping :presence="presence" field="title" />
        </header>

        <section
          :aria-label="t('task.description')"
          class="text-base"
          @input="presence.typing('description')"
          @focusout="presence.idle()"
        >
          <div class="mb-1 flex items-baseline gap-2">
            <h3 class="text-sm font-medium text-fg-muted">{{ t('task.description') }}</h3>
            <PresenceTyping :presence="presence" field="description" />
          </div>
          <Editor
            :members="memberList"
            :label="t('task.description')"
            :placeholder="t('task.descriptionPlaceholder')"
            image
            refs
            collapsible
            :model-value="task.description"
            :collab="{ name: `task:${task.id}` }"
            @attach="(fs) => attachments?.addFiles(fs)"
          />
        </section>

        <dl class="grid gap-x-10 gap-y-1 text-sm @2xl:grid-cols-2" data-testid="task-props">
          <div class="flex min-h-9 items-center">
            <dt class="flex w-32 shrink-0 items-center gap-2 text-fg-muted">
              <CircleDot :size="15" />{{ t('tasks.status') }}
            </dt>
            <dd
              class="min-w-0 rounded-md"
              :style="
                statusColor && { background: `color-mix(in srgb, ${statusColor} 16%, transparent)` }
              "
              data-testid="status-pill"
              data-col="status"
              :data-inline-edit="opening === 'status' || undefined"
            >
              <StatusPicker
                v-model:open="fieldOpen.status"
                :model-value="task.statusId"
                :space-id="task.spaceId"
                :project-id="task.projectId"
                @update:model-value="(v?: string) => v && updateTask(task.id, { statusId: v })"
              />
            </dd>
          </div>
          <div v-if="work" class="flex min-h-9 items-center" data-testid="task-ai-row">
            <dt class="flex w-32 shrink-0 items-center gap-2 text-fg-muted">
              <Sparkles :size="15" />{{ t('tasks.aiRow') }}
            </dt>
            <dd class="flex min-w-0 flex-wrap items-center" data-col="ai">
              <button
                type="button"
                :class="[
                  'inline-flex items-center gap-1.5 rounded-sm px-1 text-sm outline-none hover:bg-bg-muted focus-visible:ring-2 ring-focus',
                  work.state === 'failed' ? 'text-danger' : 'text-fg',
                ]"
                data-testid="task-ai-state"
                :data-state="work.state"
                @click="openRun(work)"
              >
                <component
                  :is="AI_ICON[work.state]"
                  :size="14"
                  :class="work.state === 'running' && 'animate-spin motion-reduce:animate-none'"
                  aria-hidden="true"
                />
                {{ t(`tasks.aiState.${work.state}`) }}
              </button>
              <button
                v-if="work.state === 'queued' && work.cancel"
                type="button"
                class="ml-2 rounded-sm px-1 text-xs text-fg-muted underline outline-none hover:text-fg focus-visible:ring-2 ring-focus"
                data-testid="task-ai-cancel"
                @click="cancelWork(work)"
              >
                {{ t('task.aiCancel') }}
              </button>
              <!-- small, under the status -->
              <span
                v-if="aiUsage"
                class="basis-full px-1 text-xs text-fg-muted"
                data-testid="task-ai-usage"
                >{{ aiUsage }}</span
              >
            </dd>
          </div>
          <div v-if="shown('assignee')" class="flex min-h-9 items-center">
            <dt class="flex w-32 shrink-0 items-center gap-2 text-fg-muted">
              <Users :size="15" />{{ t('tasks.assignee') }}
            </dt>
            <dd
              class="min-w-0"
              data-col="assignee"
              :data-inline-edit="opening === 'assignee' || undefined"
            >
              <AssigneePicker
                v-model:open="fieldOpen.assignee"
                :model-value="task.assigneeIds"
                :space-id="task.spaceId"
                @update:model-value="(v: string[]) => setAssignees(task.id, v)"
              />
            </dd>
          </div>
          <div v-if="shown('dates')" class="flex min-h-9 items-center">
            <dt class="flex w-32 shrink-0 items-center gap-2 text-fg-muted">
              <CalendarDays :size="15" />{{ t('task.dates') }}
            </dt>
            <dd
              class="min-w-0"
              data-col="dates"
              :data-inline-edit="opening === 'dates' || undefined"
            >
              <TaskDatesPicker
                v-model:open="fieldOpen.dates"
                :task-id="task.id"
                :start="task.startDate"
                :due="task.dueDate"
                :start-time="task.startTime"
                :due-time="task.dueTime"
                :due-remind-min="task.dueRemindMin"
                @update:start="(v: string | null) => updateTask(task.id, { startDate: v })"
                @update:due="(v: string | null) => updateTask(task.id, { dueDate: v })"
                @update:start-time="(v: string | null) => updateTask(task.id, { startTime: v })"
                @update:due-time="(v: string | null) => updateTask(task.id, { dueTime: v })"
                @update:due-remind-min="
                  (v: number | null) => updateTask(task.id, { dueRemindMin: v })
                "
              />
            </dd>
          </div>
          <div v-if="shown('priority')" class="flex min-h-9 items-center">
            <dt class="flex w-32 shrink-0 items-center gap-2 text-fg-muted">
              <Flag :size="15" />{{ t('tasks.priorityTitle') }}
            </dt>
            <dd
              class="min-w-0"
              data-col="priority"
              :data-inline-edit="opening === 'priority' || undefined"
            >
              <PriorityPicker
                v-model:open="fieldOpen.priority"
                :model-value="task.priority"
                @update:model-value="(v: number) => updateTask(task.id, { priority: v })"
              />
            </dd>
          </div>
          <div v-if="shown('labels')" class="flex min-h-9 items-center">
            <dt class="flex w-32 shrink-0 items-center gap-2 text-fg-muted">
              <Tag :size="15" />{{ t('tasks.labels') }}
            </dt>
            <dd class="min-w-0" data-col="labels">
              <LabelPicker
                :model-value="task.labelIds"
                :space-id="task.spaceId"
                :project-id="task.projectId"
                @update:model-value="(v: string[]) => setLabels(task.id, v)"
              />
            </dd>
          </div>
          <div class="flex min-h-9 items-center">
            <dt class="flex w-32 shrink-0 items-center gap-2 text-fg-muted">
              <Eye :size="15" />{{ t('task.watchers') }}
            </dt>
            <dd class="flex min-w-0 items-center gap-1">
              <!-- read-only: the list only opens, watching is changed by the button next to it (PLNRAPP-821) -->
              <Popover v-if="watcherPeople.length" align="start">
                <template #trigger>
                  <button
                    type="button"
                    class="inline-flex items-center rounded-md px-1 py-1 outline-none hover:bg-bg-muted focus-visible:ring-2 ring-focus"
                    :aria-label="t('task.watchers')"
                    data-testid="watchers"
                  >
                    <AvatarStack :people="watcherPeople" />
                  </button>
                </template>
                <ul
                  class="flex max-h-64 min-w-40 flex-col gap-1 overflow-y-auto"
                  data-testid="watchers-list"
                >
                  <li
                    v-for="(p, i) in watcherPeople"
                    :key="i"
                    class="flex items-center gap-2 text-sm"
                  >
                    <Avatar :name="p.name" size="xs" />{{ p.name }}
                  </li>
                </ul>
              </Popover>
              <IconButton
                size="sm"
                :icon="mine ? EyeOff : Eye"
                :label="mine ? t('task.unwatch') : t('task.watch')"
                shortcut="W"
                data-testid="watch"
                @click="toggleWatch"
              />
            </dd>
          </div>
          <template v-for="p in propertyPanels" :key="p.key">
            <div v-if="shown(p.key)" class="flex min-h-9 items-center">
              <dt class="flex w-32 shrink-0 items-center gap-2 text-fg-muted">
                <component :is="p.icon" v-if="p.icon" :size="15" />{{ lt(p.label) }}
              </dt>
              <dd class="min-w-0" :data-col="p.key">
                <component :is="p.view" :task-id="task.id" />
              </dd>
            </div>
          </template>
          <FieldsBlock :task="task" :visible="(id: string) => shown(`field:${id}`)" />
          <div v-if="emptyCount" class="flex min-h-9 items-center @2xl:col-span-2">
            <button
              type="button"
              class="-mx-1 inline-flex items-center gap-1.5 rounded-md px-1 py-1 text-fg-muted outline-none hover:bg-bg-muted hover:text-fg focus-visible:ring-2 ring-focus"
              :aria-expanded="showEmpty"
              data-testid="empty-fields-toggle"
              @click="showEmpty = !showEmpty"
            >
              <component :is="showEmpty ? ChevronUp : ChevronDown" :size="15" aria-hidden="true" />
              {{ showEmpty ? t('task.hideEmptyFields') : t('task.emptyFields', { n: emptyCount }) }}
            </button>
          </div>
        </dl>

        <section :aria-label="t('task.extensions')">
          <div role="tablist" class="flex flex-wrap gap-1">
            <Button
              v-for="p in tabs"
              :key="p.key"
              role="tab"
              size="sm"
              :variant="tab === p.key ? 'primary' : 'secondary'"
              :icon="p.icon"
              :aria-selected="tab === p.key"
              :title="tab === p.key ? undefined : lt(p.label)"
              @click="tab = tab === p.key ? null : p.key"
            >
              <!-- the label — only on the selected tab, the others: the icon and the count -->
              <span :class="tab !== p.key && 'sr-only'">{{ lt(p.label) }}</span>
              <span
                v-if="tabCounts[p.key]"
                class="ml-0.5 rounded-full bg-bg-muted px-1.5 text-2xs text-fg"
                :data-testid="`tab-count-${p.key}`"
                >{{ tabCounts[p.key] }}</span
              >
            </Button>
          </div>
          <!-- always mounted: files dropped on the panel or the editor upload through it -->
          <div v-show="tab === 'attachments'" class="mt-2" data-tab="attachments">
            <Attachments ref="attachments" :task-id="task.id" />
          </div>
          <div v-if="tab === 'subtasks'" class="mt-2" data-tab="subtasks">
            <Subtasks :task="task" :statuses="statuses ?? []" @open="open" />
          </div>
          <div v-else-if="tab === 'assigned' && assigned.length" class="mt-2" data-tab="assigned">
            <AssignedComments :comments="assigned" @open="openComment" />
          </div>
          <div v-else-if="tab === 'checklist'" class="mt-2" data-tab="checklist">
            <Checklist
              :task-id="task.id"
              :space-id="task.spaceId"
              :project-id="task.projectId"
              :statuses="statuses ?? []"
              @open="open"
            />
          </div>
          <div v-else-if="tab === 'links'" class="mt-2" data-tab="links">
            <LinksBlock
              :task="task"
              data-testid="links-block"
              class="min-w-0 [&_.flex-wrap>div:last-child]:min-w-40 [&_.flex-wrap>div:last-child]:flex-1"
            />
          </div>
          <div v-else-if="tab === 'history'" class="mt-2" data-tab="history">
            <TaskHistory :key="task.id" :task="task" />
          </div>
          <div
            v-else-if="panelComponent"
            class="mt-2 rounded-lg border border-border p-3"
            data-testid="task-panel-body"
          >
            <component :is="panelComponent" :task-id="task.id" />
          </div>
        </section>
      </div>

      <aside
        class="relative flex shrink-0 flex-col border-t border-border bg-bg-subtle p-4 @4xl:min-h-0 @4xl:w-(--aside-w) @4xl:max-w-3/5 @4xl:border-t-0 @4xl:border-l"
        :style="{ '--aside-w': `${asideWidth}px` }"
        :aria-label="t('task.activity')"
      >
        <div
          role="separator"
          aria-orientation="vertical"
          tabindex="0"
          data-testid="aside-resize"
          :aria-label="t('task.asideResize')"
          :aria-valuenow="asideWidth"
          :aria-valuemin="ASIDE_MIN"
          :aria-valuemax="Math.round(asideMax(splitW() || 1200))"
          class="absolute inset-y-0 -left-1 z-10 hidden w-2 cursor-col-resize touch-none outline-none hover:bg-accent/40 focus-visible:bg-accent/60 @4xl:block"
          @pointerdown.prevent="onAsideDown"
          @keydown="onAsideKey"
          @dblclick="setAsideWidth(ASIDE_DEFAULT)"
        />
        <Feed ref="feed" :task="task" class="@4xl:min-h-0 @4xl:flex-1" />
      </aside>
    </div>
  </article>
</template>
