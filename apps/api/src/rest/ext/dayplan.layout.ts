// PLNRAPP-936: day plan layout — tasks into the free time of the working day. Pure: minutes of the local day in,
// blocks out; the service (dayplan.service.ts) loads tasks, estimates, capacity and meetings.

export interface Interval {
  start: number;
  end: number;
}

export interface PlanTask {
  id: string;
  /** 1 urgent … 4 low, 0 none */
  priority: number;
  /** due before the planned day */
  overdue: boolean;
  /** 'HH:MM' or null */
  dueTime: string | null;
  /** estimate in minutes; null — the default one is used */
  minutes: number | null;
  /** pinned start (minutes) — set by the user, kept as is */
  pinned: number | null;
}

export interface LayoutInput {
  workStart: number;
  workEnd: number;
  /** nothing is planned before it (now, for today) */
  from: number;
  busy: Interval[];
  tasks: PlanTask[];
  defaultMinutes: number;
  /** daily capacity in minutes (workload); null — the working hours only */
  capacity: number | null;
}

export interface Block extends Interval {
  taskId: string;
  pinned: boolean;
  /** false — the default estimate */
  estimated: boolean;
}

export interface Overflow {
  taskId: string;
  minutes: number;
  estimated: boolean;
  /** time — no free time left; capacity — over the daily capacity */
  reason: 'time' | 'capacity';
}

export interface Layout {
  blocks: Block[];
  overflow: Overflow[];
  /** minutes of placed tasks (pinned included) */
  plannedMinutes: number;
  /** free working minutes left after `from` */
  freeMinutes: number;
}

/** a piece of a task split around meetings is at least this long (unless the rest is shorter) */
export const MIN_CHUNK = 15;

const rankOf = (p: number) => (p === 0 ? 5 : p);

/** free gaps of [from, end) minus the occupied intervals */
export function gaps(from: number, end: number, occupied: Interval[]): Interval[] {
  const out: Interval[] = [];
  let at = from;
  for (const o of [...occupied].sort((a, b) => a.start - b.start)) {
    if (o.end <= at) continue;
    if (o.start >= end) break;
    if (o.start > at) out.push({ start: at, end: Math.min(o.start, end) });
    at = Math.max(at, o.end);
  }
  if (at < end) out.push({ start: at, end });
  return out;
}

/** the earliest pieces for `minutes` in the gaps, or null when they do not fit */
function take(free: Interval[], minutes: number): Interval[] | null {
  const out: Interval[] = [];
  let left = minutes;
  for (const g of free) {
    const len = g.end - g.start;
    const n = Math.min(len, left);
    if (n < Math.min(MIN_CHUNK, left)) continue;
    out.push({ start: g.start, end: g.start + n });
    left -= n;
    if (!left) return out;
  }
  return null;
}

/** order of the not pinned tasks: overdue, priority, due time, then as given (manual order) */
export function order(tasks: PlanTask[]): PlanTask[] {
  return tasks
    .map((t, i) => ({ t, i }))
    .sort(
      (a, b) =>
        Number(b.t.overdue) - Number(a.t.overdue) ||
        rankOf(a.t.priority) - rankOf(b.t.priority) ||
        (a.t.dueTime ?? '99').localeCompare(b.t.dueTime ?? '99') ||
        a.i - b.i,
    )
    .map((x) => x.t);
}

export function layoutDay(x: LayoutInput): Layout {
  const from = Math.max(x.workStart, x.from);
  const blocks: Block[] = [];
  const overflow: Overflow[] = [];
  let planned = 0;
  const occupied: Interval[] = [...x.busy];
  const mins = (t: PlanTask) => t.minutes ?? x.defaultMinutes;
  for (const t of x.tasks) {
    if (t.pinned === null) continue;
    const b = { start: t.pinned, end: Math.min(1440, t.pinned + mins(t)) };
    blocks.push({ ...b, taskId: t.id, pinned: true, estimated: t.minutes !== null });
    occupied.push(b);
    planned += mins(t);
  }
  let free = gaps(from, x.workEnd, occupied);
  for (const t of order(x.tasks.filter((t) => t.pinned === null))) {
    const m = mins(t);
    const est = t.minutes !== null;
    if (x.capacity !== null && planned + m > x.capacity) {
      overflow.push({ taskId: t.id, minutes: m, estimated: est, reason: 'capacity' });
      continue;
    }
    const got = take(free, m);
    if (!got) {
      overflow.push({ taskId: t.id, minutes: m, estimated: est, reason: 'time' });
      continue;
    }
    for (const g of got) blocks.push({ ...g, taskId: t.id, pinned: false, estimated: est });
    occupied.push(...got);
    free = gaps(from, x.workEnd, occupied);
    planned += m;
  }
  return {
    blocks: blocks.sort((a, b) => a.start - b.start || a.end - b.end),
    overflow,
    plannedMinutes: planned,
    freeMinutes: free.reduce((s, g) => s + g.end - g.start, 0),
  };
}

export const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const toHhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
