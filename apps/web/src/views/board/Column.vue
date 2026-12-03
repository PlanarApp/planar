<script setup lang="ts">
import { useSelection } from '../selection';
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { observeElementRect, useVirtualizer } from '@tanstack/vue-virtual';
import type { Rect, Virtualizer } from '@tanstack/vue-virtual';
import { VueDraggable } from 'vue-draggable-plus';
import { ChevronsLeft, Plus } from '@lucide/vue';
import type { Row } from '@planar/shared';
import {
  TaskDatesPicker,
  noDates,
  type TaskDates,
  type TaskGroup,
  type TaskView,
} from '../../tasks';
import { Input } from '../../ui';
import type { CardCol } from './CardField.vue';
import TaskCard from '../list/TaskCard.vue';
import type { TaskField } from '../options';
import { dragged, endTaskDrag, startTaskDrag } from '../../tasks/dropToProject';

const VIRTUAL_FROM = 50;
const CARD = 84; // estimated card height with the gap, px; the real one — by content (measureElement)

const props = defineProps<{
  group: TaskGroup;
  members: Row<'users'>[];
  labels: Row<'labels'>[];
  collapsed: boolean;
  mobile: boolean;
  fields: TaskField[];
  blocked: ReadonlySet<string>;
  /** task id → task, for the parent line of a subtask */
  parents?: ReadonlyMap<string, { key: string; title: string }>;
  spaceId?: string;
  /** show empty fields (click — set a value) */
  showEmpty?: boolean;
  /** the header can be dragged (status order) */
  sortable?: boolean;
  /** project id → name (the "Project" field) */
  projects?: ReadonlyMap<string, string>;
  /** without "+" and quick creation (group summary) */
  noAdd?: boolean;
  /** whole task names on the cards (the "Wrap task names" option) */
  wrap?: boolean;
  /** the task key on the card (the "Show task key" option) */
  showKey?: boolean;
  /** tag names instead of tag icons on mobile (the "Show tag names" option) */
  labelNames?: boolean;
  /** the board's keyboard-focused card (ringed, scrolled into view) */
  focusedId?: string | null;
  /** PLNRAPP-293: how many tasks a drag of a selected card carries; > 1 — the «+N» badge in the drag preview */
  groupSize?: number;
}>();
const emit = defineEmits<{
  toggle: [];
  open: [key: string];
  add: [title: string, dates: TaskDates];
  move: [id: string, from: string, to: string, beforeId: string | null];
  dragStart: [id: string];
}>();
const { t } = useI18n();
// card fields: filled ones, and with "Show empty fields" — all enabled in the view
const CARD_COLS: CardCol[] = ['project', 'priority', 'dueDate', 'labels', 'assignee'];
const filled = (x: TaskView, c: CardCol) =>
  c === 'project'
    ? true
    : c === 'priority'
      ? !!x.priority
      : c === 'dueDate'
        ? !!(x.dueDate || x.startDate)
        : c === 'assignee'
          ? x.assigneeIds.length > 0
          : x.labelIds.some((l) => label(l));
const cardCols = (x: TaskView) =>
  CARD_COLS.filter((c) => props.fields.includes(c) && (props.showEmpty || filled(x, c)));
// field pickers — only on the card under the cursor; the cursor left — back to the display (except an open choice)
const hotId = ref<string | null>(null);
let wait: ReturnType<typeof setInterval> | undefined;
function cardLeave(e: PointerEvent) {
  const el = e.currentTarget as HTMLElement;
  clearInterval(wait);
  const open = () => !!el.querySelector('[aria-expanded="true"]');
  if (!open()) return void (hotId.value = null);
  wait = setInterval(() => {
    if (!open()) (clearInterval(wait), el.matches(':hover') || (hotId.value = null));
  }, 150);
}
onBeforeUnmount(() => clearInterval(wait));
// Ctrl/Cmd — add to the selection, Shift — range in the column; a plain click opens the task
const sel = useSelection();
function onCard(x: TaskView, e: MouseEvent) {
  // mobile (PLNRAPP-281): while something is selected, a tap toggles the card instead of opening it
  if (e.metaKey || e.ctrlKey || (props.mobile && sel.selected.value.size)) sel.toggle(x.id);
  else if (e.shiftKey)
    sel.range(
      props.group.tasks.map((y) => y.id),
      x.id,
    );
  else emit('open', x.key);
}

const scroller = useTemplateRef<HTMLElement>('scroller');
const virtual = computed(() => props.group.tasks.length > VIRTUAL_FROM);
const virt = useVirtualizer(
  computed(() => ({
    count: virtual.value ? props.group.tasks.length : 0,
    getScrollElement: () => scroller.value,
    estimateSize: () => CARD,
    overscan: 6,
    // zero height (first frame, happy-dom) — we take 600px, otherwise nothing gets rendered
    initialRect: { width: 280, height: 600 },
    observeElementRect: (i: Virtualizer<HTMLElement, Element>, cb: (r: Rect) => void) =>
      observeElementRect(i, (r) => cb(r.height ? r : { ...r, height: 600 })),
  })),
);
const rows = computed(() => {
  if (!virtual.value) return { items: props.group.tasks, first: 0, top: 0, bottom: 0 };
  const v = virt.value.getVirtualItems();
  return {
    items: v.map((x) => props.group.tasks[x.index]),
    first: v[0]?.index ?? 0,
    top: v[0]?.start ?? 0,
    bottom: v.length ? virt.value.getTotalSize() - v[v.length - 1].end : 0,
  };
});

// the keyboard-focused card is scrolled into view (a virtual column renders it first)
watch(
  () => props.focusedId,
  async (id) => {
    const i = props.group.tasks.findIndex((x) => x.id === id);
    if (i < 0) return;
    if (virtual.value) virt.value.scrollToIndex(i);
    await nextTick();
    scroller.value
      ?.querySelector(`[data-id="${id}"]`)
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  },
);

const label = (id: string) => props.labels.find((l) => l.id === id);

let anchor: ChildNode | null = null;
let started = false;
const onStart = (e: { item: HTMLElement }) => {
  anchor = e.item.nextSibling;
  const task = props.group.tasks.find((x) => x.id === dataId(e.item));
  started = !!task;
  if (task) (startTaskDrag(task), emit('dragStart', task.id));
};
const dataId = (n: Element | null) => n?.getAttribute('data-id') ?? null;
const nextCard = (el: Element | null) => {
  while (el && !el.hasAttribute('data-id')) el = el.nextElementSibling;
  return el;
};
/** Sortable's DOM moves items itself; the data comes from the replica, so we put the DOM back in place. */
function onEnd(e: {
  item: HTMLElement;
  from: HTMLElement;
  to: HTMLElement;
  oldDraggableIndex?: number;
  newDraggableIndex?: number;
}) {
  // dropped onto a sidebar project: its drop has already moved the task — only the DOM goes back
  const onProject = started && !dragged.value;
  endTaskDrag(null);
  if (onProject) {
    if (e.from !== e.to) (e.item.remove(), e.from.insertBefore(e.item, anchor));
    return;
  }
  const id = dataId(e.item)!;
  const from = e.from.dataset.col!;
  // inside the column vue-draggable-plus has already returned the DOM to place (waits for update:modelValue) — the position comes from the indices
  if (from === e.to.dataset.col) {
    const o = e.oldDraggableIndex,
      n = e.newDraggableIndex;
    // dropped in the same place: a single card — no plan (planMove); a group gathers there
    if (o === undefined || n === undefined) return;
    const rest = rows.value.items.filter((x) => x.id !== id);
    return emit('move', id, from, from, rest[n]?.id ?? null);
  }
  const beforeId = dataId(nextCard(e.item.nextElementSibling));
  e.item.remove();
  e.from.insertBefore(e.item, anchor);
  emit('move', id, from, e.to.dataset.col!, beforeId);
}

const adding = ref(false);
const form = useTemplateRef<HTMLFormElement>('form');
async function startAdd() {
  adding.value = true;
  await nextTick();
  form.value?.querySelector('input')?.focus();
}
const title = ref('');
const dates = ref(noDates()); // PLNRAPP-922: the dates picker of the task card
const datesOpen = ref(false);
function submit() {
  const v = title.value.trim();
  if (v) emit('add', v, dates.value);
  title.value = '';
  dates.value = noDates();
  adding.value = false;
}
// leaving the form submits it, but not into the dates picker (its popover is outside the form); deferred: a tap on
// the picker button blurs the input before the click opens the picker
const leave = () =>
  setTimeout(() => !datesOpen.value && !form.value?.contains(document.activeElement) && submit());
</script>

<template>
  <button
    v-if="collapsed"
    :data-column="group.key"
    type="button"
    class="flex h-full w-10 shrink-0 flex-col items-center gap-2 rounded-md bg-bg-subtle py-2 text-sm text-fg-muted focus-visible:ring-2 ring-focus"
    :aria-label="`${group.label}: ${t('board.expand')}`"
    @click="emit('toggle')"
  >
    <span class="text-xs">{{ group.tasks.length }}</span>
    <span class="[writing-mode:vertical-rl] font-medium text-fg">{{ group.label }}</span>
  </button>
  <section
    v-else
    :data-column="group.key"
    class="flex h-full shrink-0 snap-start flex-col rounded-md bg-bg-subtle"
    :class="mobile ? 'w-[61vw]' : 'w-[280px]'"
    :aria-label="group.label"
  >
    <header
      class="flex items-center gap-2 px-3 py-2 text-sm"
      :class="sortable && 'cursor-grab'"
      :data-col-handle="sortable || undefined"
    >
      <span
        v-if="group.color"
        class="size-2 rounded-full"
        :style="{ background: group.color }"
        aria-hidden="true"
      />
      <h3 class="truncate font-medium text-fg">{{ group.label }}</h3>
      <span class="text-fg-muted">{{ group.tasks.length }}</span>
      <button
        v-if="!noAdd"
        type="button"
        class="ml-auto rounded-sm p-1 text-fg-subtle hover:bg-bg-muted focus-visible:ring-2 ring-focus"
        :aria-label="t('board.add')"
        data-testid="column-add"
        @click="startAdd"
      >
        <Plus :size="14" aria-hidden="true" />
      </button>
      <button
        type="button"
        :class="noAdd && 'ml-auto'"
        class="rounded-sm p-1 text-fg-subtle hover:bg-bg-muted focus-visible:ring-2 ring-focus"
        :aria-label="t('board.collapse')"
        data-testid="collapse"
        @click="emit('toggle')"
      >
        <ChevronsLeft :size="14" aria-hidden="true" />
      </button>
    </header>
    <div ref="scroller" class="flex min-h-0 flex-1 flex-col overflow-y-auto px-2">
      <form
        v-if="adding"
        ref="form"
        class="mb-2 flex items-center gap-1"
        @submit.prevent="submit"
        @keydown.esc="adding = false"
        @focusout="leave"
      >
        <Input v-model="title" class="min-w-0 flex-1" :label="t('board.newTitle')" hide-label />
        <TaskDatesPicker
          v-model:open="datesOpen"
          v-model:start="dates.startDate"
          v-model:due="dates.dueDate"
          v-model:start-time="dates.startTime"
          v-model:due-time="dates.dueTime"
          v-model:due-remind-min="dates.dueRemindMin"
        />
      </form>
      <VueDraggable
        :model-value="rows.items"
        :data-col="group.key"
        group="board"
        :animation="150"
        draggable="[data-id]"
        filter="[data-no-drag]"
        :prevent-on-filter="false"
        :delay="300"
        :delay-on-touch-only="true"
        :touch-start-threshold="6"
        class="min-h-8 flex-1 pb-4"
        :style="{ paddingTop: rows.top + 'px', paddingBottom: rows.bottom + 'px' }"
        :force-fallback="false"
        @start="onStart"
        @end="onEnd"
      >
        <article
          v-for="(x, n) in rows.items"
          :key="x.id"
          :ref="(el) => virtual && virt.measureElement(el as Element | null)"
          :data-index="rows.first + n"
          :data-id="x.id"
          :data-task="x.key"
          :data-task-id="x.id"
          tabindex="0"
          :class="[
            // inset ring: the column scrolls, an outer ring of the top card is cut off under the header
            'relative mb-2 flex cursor-grab flex-col gap-1 rounded-lg border bg-surface p-2 text-sm ring-inset focus-visible:ring-2 ring-focus',
            sel.selected.value.has(x.id) ? 'border-accent bg-accent-subtle' : 'border-border',
            sel.active.value && 'pr-8',
            focusedId === x.id && 'ring-2',
          ]"
          @click="onCard(x, $event)"
          @pointerenter="hotId = x.id"
          @pointerleave="cardLeave"
        >
          <!-- PLNRAPP-291: чекбокс выбора — только в режиме выделения -->
          <label
            v-if="sel.active.value"
            class="absolute right-1 top-1 flex size-7 items-center justify-center"
            data-no-drag
            data-testid="card-check"
            @click.stop
          >
            <input
              type="checkbox"
              :checked="sel.selected.value.has(x.id)"
              :aria-label="t('list.select')"
              class="size-4"
              @change="sel.toggle(x.id)"
            />
          </label>
          <!-- PLNRAPP-293: «+N» — только на превью перетаскивания (класс sortable-drag на карточке и её призраке) -->
          <span
            v-if="(groupSize ?? 0) > 1 && sel.selected.value.has(x.id)"
            class="absolute right-1 top-1.5 z-10 hidden h-5 min-w-6 items-center justify-center rounded-full bg-accent px-1.5 text-xs font-medium text-accent-fg in-[.sortable-drag]:flex"
            data-testid="drag-count"
            aria-hidden="true"
            >+{{ (groupSize ?? 0) - 1 }}</span
          >
          <!-- карточка общая с мобильным Списком; на мобилке поля — иконки, пикеры смонтированы сразу -->
          <TaskCard
            :task="x"
            :space-id="spaceId ?? x.spaceId"
            :cols="cardCols(x)"
            :blocked="blocked.has(x.id)"
            :members="members"
            :labels="labels"
            :hot="mobile || hotId === x.id"
            :parent="x.parentId ? parents?.get(x.parentId) : undefined"
            :project-name="projects?.get(x.projectId)"
            :wrap="wrap"
            :show-key="showKey"
            :label-names="labelNames"
            :status="fields.includes('status')"
            :ai="fields.includes('ai')"
            :git="fields.includes('git')"
          />
        </article>
      </VueDraggable>
    </div>
  </section>
</template>
