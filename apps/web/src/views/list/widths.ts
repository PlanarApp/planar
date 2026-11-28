import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import type { Row } from '@planar/shared';
import type { TaskView } from '../../tasks';
import { formatDue } from './due';
import type { ListColumn } from './columns';

/** Text width in px with the page font (canvas); without canvas (tests) — by character count. */
let ctx: CanvasRenderingContext2D | null | undefined;
// a column measures every row: the same dates/projects/labels repeat — measured once; a loaded web font re-measures
const measured = new Map<string, number>();
globalThis.document?.fonts?.addEventListener('loadingdone', () => measured.clear());
export function textWidth(s: string, px = 14): number {
  if (ctx === undefined)
    try {
      ctx = document.createElement('canvas').getContext('2d');
    } catch {
      ctx = null;
    }
  if (!ctx) return s.length * px * 0.55;
  const k = `${px}|${s}`;
  let w = measured.get(k);
  if (w === undefined) {
    if (measured.size > 5000) measured.clear();
    ctx.font = `${px}px ${getComputedStyle(document.body).fontFamily || 'sans-serif'}`;
    measured.set(k, (w = ctx.measureText(s).width));
  }
  return w;
}

// PLNRAPP-911: a column is as wide as its value (+ the picker frame px-1.5 and the cell px-0.5 in Row.vue),
// an empty value — an icon of 16 px; no extra room — the columns stand close to each other
const MIN = 32;
const MAX = 360;
const clamp = (n: number) => Math.ceil(Math.min(MAX, Math.max(MIN, n)));

export interface WidthCtx {
  labels: Map<string, string>;
  labelNames: boolean;
  projects: Map<string, string>;
  priority: (p: number) => string;
  locale: string;
  /** PLNRAPP-911: the content width of a MEASURED column in the task's row, px (the row measures it) */
  measured?: (col: ListColumn, taskId: string) => number | undefined;
}

/**
 * PLNRAPP-911: columns whose content the list does not know (Git — module badges, AI — the activity
 * source): the row measures the content and reports its width, the column takes the widest one.
 */
export const MEASURED = new Set<ListColumn>(['git', 'ai', 'aiCost', 'aiTime']);

/** Column auto-size by row content (as in ClickUp): widest value + cell padding. */
export function autoWidth(c: ListColumn, tasks: readonly TaskView[], x: WidthCtx): number {
  let w = 0;
  if (MEASURED.has(c)) {
    for (const t of tasks) w = Math.max(w, x.measured?.(c, t.id) ?? 0);
    return clamp(w + 4); // the cell px-0.5; not measured yet / empty — the minimum
  }
  for (const t of tasks) {
    const v =
      c === 'assignee'
        ? // AvatarStack: up to 3 avatars of 20px with a 4px overlap, then "+N"
          t.assigneeIds.length
          ? 20 + 16 * (Math.min(t.assigneeIds.length, 3) - 1) + (t.assigneeIds.length > 3 ? 16 : 0)
          : 16
        : c === 'dueDate'
          ? t.dueDate || t.startDate
            ? // DatesValue: «12 Nov – 19 Nov»; only a start — «from 12 Nov» (+16 for «from»)
              textWidth(
                [t.startDate, t.dueDate]
                  .filter((d): d is string => !!d)
                  .map((d) => formatDue(d, x.locale))
                  .join(' – '),
              ) + (t.startDate && !t.dueDate ? 16 : 0)
            : 16
          : c === 'priority'
            ? t.priority
              ? textWidth(x.priority(t.priority)) + 22
              : 16
            : c === 'labels'
              ? // LabelsValue: a 14px tag icon, with names — a 12px icon and the name
                t.labelIds.reduce(
                  (s, id) => s + (x.labelNames ? textWidth(x.labels.get(id) ?? '', 12) + 18 : 18),
                  0,
                )
              : textWidth(x.projects.get(t.projectId) ?? '');
    if (v > w) w = v;
  }
  return clamp(w + 16);
}

/** List column widths: auto-size by content (the list has no header row to drag a width in). */
export function useColumnWidths(
  columns: MaybeRefOrGetter<readonly ListColumn[]>,
  tasks: MaybeRefOrGetter<readonly TaskView[] | undefined>,
  x: MaybeRefOrGetter<WidthCtx>,
) {
  const widths = computed(() => {
    const ts = toValue(tasks) ?? [];
    const c = toValue(x);
    return Object.fromEntries(
      toValue(columns).map((col) => [col, autoWidth(col, ts, c)]),
    ) as Record<ListColumn, number>;
  });
  return { widths };
}

/** PLNRAPP-911: below this room for the name the list switches to cards (the name is unreadable). */
export const TITLE_MIN = 160;

/**
 * PLNRAPP-911: width of the parent label in the name's cell of Row.vue (min-w-20 max-w-48, text-xs:
 * key, gap-1, title, gap-1, «›») plus gap-1 before the name. The label shrinks together with the name,
 * so its full width is subtracted — the name gets at least the rest.
 */
export function parentWidth(p: { key: string; title: string }): number {
  const natural = textWidth(p.key, 12) + 4 + textWidth(p.title, 12) + 4 + textWidth('›', 12);
  return Math.ceil(Math.min(192, Math.max(80, natural))) + 4;
}

/**
 * PLNRAPP-911: room left for the name in the wide row (the layout of Row.vue), px.
 * area — list width; cols — widths of the columns shown; depth/fold/status — what stands before the name;
 * extra — the key, the parent label, the blocked icon in the name's cell.
 */
export function titleRoom(
  area: number,
  o: { cols: readonly number[]; status: boolean; depth: number; fold: boolean; extra: number },
): number {
  // checkbox cell w-4, menu «…» size-7; then the optional items
  const parts = [16, 28];
  if (o.depth) parts.push(o.depth * 20);
  if (o.fold) parts.push(12); // fold chevron size-5 with -mx-1 or its spacer w-3
  if (o.status) parts.push(28); // compact status picker: 16 px icon + px-1.5
  if (o.cols.length) parts.push(o.cols.reduce((s, w) => s + w, 0));
  // gap-2 between the row items (the name's cell is one more item), padding pl-4 pr-3
  return area - 28 - parts.reduce((s, w) => s + w, 0) - 8 * parts.length - o.extra;
}

export type { Row };
