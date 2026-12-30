import { api } from '../api/http';
import { mutate } from '../sync';

/**
 * Day plan (PLNRAPP-936): the server lays «My day» out in the working hours around the calendar meetings
 * (GET /api/v1/me/day-plan, the MCP tool get_day_plan — one algorithm). A pin is the task's start date + time:
 * the server keeps a pinned block where it is and rebuilds the rest around it.
 */
export interface PlanTaskRef {
  taskId: string;
  key: string;
  title: string;
  priority: number;
  dueDate: string | null;
  minutes: number;
  /** false — the default estimate (no estimate on the task) */
  estimated: boolean;
}
export interface PlanBlock extends PlanTaskRef {
  start: string;
  end: string;
  pinned: boolean;
}
export interface PlanOverflow extends PlanTaskRef {
  reason: 'time' | 'capacity';
}
export interface DayPlan {
  date: string;
  timezone: string;
  workStart: string;
  workEnd: string;
  from: string;
  defaultMinutes: number;
  capacityMinutes: number | null;
  plannedMinutes: number;
  freeMinutes: number;
  calendar: { connected: boolean; host: string | null; error: string | null };
  busy: { start: string; end: string; title: string }[];
  blocks: PlanBlock[];
  overflow: PlanOverflow[];
}
export interface DayPlanPrefs {
  workStart: string;
  workEnd: string;
  defaultMinutes: number;
  calendar: { connected: boolean; host: string | null };
}

export const loadPlan = () =>
  api<{ data: DayPlan }>('GET', '/api/v1/me/day-plan').then((r) => r.data);
export const loadPrefs = () =>
  api<{ data: DayPlanPrefs }>('GET', '/api/v1/me/day-plan/prefs').then((r) => r.data);
export const savePrefs = (p: {
  workStart?: string;
  workEnd?: string;
  defaultMinutes?: number;
  icsUrl?: string | null;
}) => api<{ data: DayPlanPrefs }>('PUT', '/api/v1/me/day-plan/prefs', p).then((r) => r.data);

export const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const toHhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** the pin step: a dragged block snaps to a quarter of an hour */
export const STEP = 15;
export const snap = (m: number) => Math.max(0, Math.min(1440 - STEP, Math.round(m / STEP) * STEP));

/** pin the task to a time of the planned day (its start date + time) */
export const pinTask = (taskId: string, date: string, minutes: number) =>
  mutate('task.update', { id: taskId, startDate: date, startTime: toHhmm(snap(minutes)) });

/** unpin: the start time goes, the start date stays — the plan places the task itself again */
export const unpinTask = (taskId: string) => mutate('task.update', { id: taskId, startTime: null });

/**
 * Side-by-side columns of overlapping blocks (pins may overlap each other or planned blocks): within a run of
 * overlapping blocks each takes the first free column, all of them share the run's column count.
 * The blocks come sorted by start.
 */
export function columns(blocks: { start: string; end: string }[]): { col: number; cols: number }[] {
  const out = blocks.map(() => ({ col: 0, cols: 1 }));
  let run: number[] = [];
  let ends: number[] = [];
  let runEnd = -1;
  const flush = () => {
    for (const i of run) out[i]!.cols = ends.length;
    run = [];
    ends = [];
  };
  blocks.forEach((b, i) => {
    const s = toMin(b.start);
    const e = toMin(b.end);
    if (s >= runEnd) {
      flush();
      runEnd = -1;
    }
    let c = ends.findIndex((x) => x <= s);
    if (c < 0) c = ends.push(e) - 1;
    else ends[c] = e;
    out[i]!.col = c;
    run.push(i);
    runEnd = Math.max(runEnd, e);
  });
  flush();
  return out;
}
