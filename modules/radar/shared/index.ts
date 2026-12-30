import { z } from 'zod';
import type { SharedModuleManifest } from '@planar/shared';

// PLNRAPP-935 — «Радар рисков»: signals of what is stuck or burning in a project. The rules are pure functions
// over a snapshot of the project's data (api/feed.ts loads it), so every signal is reproducible from its facts.

export const SIGNAL_KINDS = [
  'stale',
  'overdue',
  'blocking',
  'milestone',
  'overload',
  'reopens',
  'tone',
] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

const n = (min: number, max: number) => z.number().int().min(min).max(max);

/** Project settings: which signals and their thresholds; delivery (notification/e-mail, chat channel). */
export const radarConfig = z.object({
  stale: z.boolean().default(true),
  /** days without activity in an «in progress» status */
  staleDays: n(1, 90).default(5),
  overdue: z.boolean().default(true),
  blocking: z.boolean().default(true),
  /** open tasks blocked by the task, the chain of «blocks» included */
  blockingMin: n(1, 50).default(2),
  milestone: z.boolean().default(true),
  milestoneDays: n(1, 60).default(7),
  milestoneOpen: n(1, 500).default(3),
  overload: z.boolean().default(true),
  /** without estimates: open tasks with a due date in the next 7 days, more than this */
  overloadTasks: n(1, 200).default(10),
  reopens: z.boolean().default(true),
  reopensMin: n(1, 100).default(3),
  /** AI tone of comments: also needs the ai module in the project */
  tone: z.boolean().default(false),
  toneMin: n(1, 10).default(7),
  /** the daily digest as a notification (and e-mail by the user's mail settings) */
  notify: z.boolean().default(true),
  /** the daily digest of the project into this chat channel; null — not sent */
  chatChannelId: z.uuid().nullable().default(null),
});
export type RadarConfig = z.output<typeof radarConfig>;
/** A change of the settings: the same fields, all optional, no defaults (absent — unchanged). */
export const radarPatch = z.object(
  Object.fromEntries(
    Object.entries(radarConfig.shape).map(([k, v]) => [k, v.unwrap().optional()]),
  ) as {
    [K in keyof typeof radarConfig.shape]: z.ZodOptional<
      ReturnType<(typeof radarConfig.shape)[K]['unwrap']>
    >;
  },
);
export const defaultConfig = (): RadarConfig => radarConfig.parse({});

/** Stored config → full config (unknown keys dropped, a broken value — the default). */
export function configOf(v: unknown): RadarConfig {
  const base = defaultConfig();
  if (!v || typeof v !== 'object') return base;
  const out: Record<string, unknown> = { ...base };
  for (const [k, val] of Object.entries(v)) {
    if (!(k in base)) continue;
    const r = radarConfig.shape[k as keyof RadarConfig].safeParse(val);
    if (r.success) out[k] = r.data;
  }
  return out as RadarConfig;
}

// ---- snapshot ----
export interface SnapTask {
  id: string;
  key: string;
  title: string;
  /** status category: only open tasks (not done / cancelled) are in the snapshot */
  category: string;
  dueDate: string | null;
  assigneeIds: string[];
  /** the last activity (any change, comment) or creation, ISO */
  lastActivity: string;
  /** time module estimate, minutes; null — none */
  estimateMin: number | null;
}
export interface SnapMilestone {
  id: string;
  name: string;
  date: string;
  openTaskIds: string[];
  total: number;
}
export interface Snapshot {
  projectId: string;
  /** YYYY-MM-DD */
  today: string;
  now: string;
  tasks: SnapTask[];
  /** «blocks»: from blocks to (both open) */
  blocks: { from: string; to: string }[];
  /** null — goals module off in the project */
  milestones: SnapMilestone[] | null;
  /** userId → hours a week; null — workload module off; absent user — 40 */
  capacities: Record<string, number> | null;
  /** reopens (a done task back to work): task ids in the last 7 days and the count in the 7 days before */
  reopens: { recent: string[]; previous: number };
  /** AI tone assessments, fresh ones only (api/feed.ts) */
  tone: { taskId: string; score: number; reason: string; commentIds: string[] }[];
}

export type Fact = string | number | boolean | string[] | null;
export interface Signal {
  /** kind + object: stable while the problem lasts */
  key: string;
  kind: SignalKind;
  projectId: string;
  /** the task of the quick actions (open, move, write to the assignee) */
  taskId: string | null;
  /** the assignee / the overloaded user */
  userId: string | null;
  /** the data the signal fired on — shown as «why» */
  facts: Record<string, Fact>;
  /** the facts that matter: a dismissed signal comes back when it changes */
  fingerprint: string;
}

export const DEFAULT_CAPACITY = 40;
const DAY = 86_400_000;
const days = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY);
export const addDays = (d: string, k: number) =>
  new Date((days(d) + k) * DAY).toISOString().slice(0, 10);
const sorted = (a: string[]) => [...a].sort();

/** All signals of a project by its settings. Order: kinds in SIGNAL_KINDS order, then by key. */
export function evaluate(s: Snapshot, cfg: RadarConfig): Signal[] {
  const out: Signal[] = [];
  const byId = new Map(s.tasks.map((t) => [t.id, t]));
  const sig = (
    kind: SignalKind,
    obj: string,
    t: SnapTask | null,
    facts: Record<string, Fact>,
    fingerprint: string,
    userId: string | null = t?.assigneeIds[0] ?? null,
  ) =>
    out.push({
      key: `${kind}:${obj}`,
      kind,
      projectId: s.projectId,
      taskId: t?.id ?? null,
      userId,
      facts: t ? { task: t.key, title: t.title, ...facts } : facts,
      fingerprint,
    });

  if (cfg.stale) {
    const edge = Date.parse(s.now) - cfg.staleDays * DAY;
    for (const t of s.tasks)
      if (t.category === 'in_progress' && Date.parse(t.lastActivity) <= edge) {
        const idle = Math.floor((Date.parse(s.now) - Date.parse(t.lastActivity)) / DAY);
        sig(
          'stale',
          t.id,
          t,
          { lastActivity: t.lastActivity, idleDays: idle, threshold: cfg.staleDays },
          t.lastActivity,
        );
      }
  }

  if (cfg.overdue)
    for (const t of s.tasks)
      if (t.dueDate && t.dueDate < s.today)
        sig(
          'overdue',
          t.id,
          t,
          { dueDate: t.dueDate, lateDays: days(s.today) - days(t.dueDate) },
          t.dueDate,
        );

  if (cfg.blocking) {
    const next = new Map<string, string[]>();
    for (const b of s.blocks)
      if (byId.has(b.from) && byId.has(b.to)) next.set(b.from, [...(next.get(b.from) ?? []), b.to]);
    for (const [from, direct] of next) {
      // the whole chain, cycle-safe
      const seen = new Set<string>();
      const queue = [...direct];
      while (queue.length) {
        const x = queue.shift()!;
        if (x === from || seen.has(x)) continue;
        seen.add(x);
        queue.push(...(next.get(x) ?? []));
      }
      if (seen.size < cfg.blockingMin) continue;
      const t = byId.get(from)!;
      const blocked = sorted([...seen]);
      sig(
        'blocking',
        from,
        t,
        {
          blocked: blocked.map((id) => byId.get(id)!.key),
          count: blocked.length,
          direct: direct.length,
          threshold: cfg.blockingMin,
        },
        blocked.join(','),
      );
    }
  }

  if (cfg.milestone && s.milestones)
    for (const m of s.milestones) {
      const left = days(m.date) - days(s.today);
      if (left > cfg.milestoneDays || m.openTaskIds.length < cfg.milestoneOpen) continue;
      sig(
        'milestone',
        m.id,
        null,
        {
          milestone: m.name,
          date: m.date,
          daysLeft: left,
          open: m.openTaskIds.length,
          total: m.total,
          tasks: sorted(m.openTaskIds.map((id) => byId.get(id)?.key ?? id)),
          thresholdDays: cfg.milestoneDays,
          thresholdOpen: cfg.milestoneOpen,
        },
        `${m.date}:${m.openTaskIds.length}`,
        null,
      );
    }

  if (cfg.overload && s.capacities) {
    const until = addDays(s.today, 6);
    const load = new Map<string, { hours: number; tasks: SnapTask[] }>();
    for (const t of s.tasks) {
      if (!t.dueDate || t.dueDate > until) continue;
      for (const u of t.assigneeIds) {
        const l = load.get(u) ?? { hours: 0, tasks: [] };
        l.hours += (t.estimateMin ?? 0) / 60 / t.assigneeIds.length;
        l.tasks.push(t);
        load.set(u, l);
      }
    }
    for (const [u, l] of [...load].sort(([a], [b]) => a.localeCompare(b))) {
      const capacity = s.capacities[u] ?? DEFAULT_CAPACITY;
      const hours = Math.round(l.hours * 10) / 10;
      const byHours = l.tasks.some((t) => t.estimateMin);
      if (byHours ? hours <= capacity : l.tasks.length <= cfg.overloadTasks) continue;
      const keys = sorted(l.tasks.map((t) => t.key));
      sig(
        'overload',
        u,
        null,
        {
          mode: byHours ? 'hours' : 'count',
          hours,
          capacity,
          count: l.tasks.length,
          threshold: cfg.overloadTasks,
          until,
          tasks: keys,
        },
        byHours ? `h:${hours}:${capacity}` : `n:${l.tasks.length}`,
        u,
      );
    }
  }

  if (cfg.reopens) {
    const recent = sorted([...new Set(s.reopens.recent)]);
    if (s.reopens.recent.length >= cfg.reopensMin && s.reopens.recent.length > s.reopens.previous)
      sig(
        'reopens',
        s.projectId,
        null,
        {
          recent: s.reopens.recent.length,
          previous: s.reopens.previous,
          tasks: recent.map((id) => byId.get(id)?.key ?? id),
          threshold: cfg.reopensMin,
        },
        `${s.reopens.recent.length}:${s.reopens.previous}`,
        null,
      );
  }

  if (cfg.tone)
    for (const x of s.tone) {
      const t = byId.get(x.taskId);
      if (!t || x.score < cfg.toneMin) continue;
      sig(
        'tone',
        t.id,
        t,
        { score: x.score, reason: x.reason, comments: x.commentIds.length, threshold: cfg.toneMin },
        sorted(x.commentIds).join(','),
      );
    }

  const rank = (k: SignalKind) => SIGNAL_KINDS.indexOf(k);
  return out.sort((a, b) => rank(a.kind) - rank(b.kind) || a.key.localeCompare(b.key));
}

/** A signal hidden by the user is not shown while its fingerprint is the same. */
export const visible = (s: Signal[], hidden: Map<string, string>): Signal[] =>
  s.filter((x) => hidden.get(x.key) !== x.fingerprint);

const plural = (k: number, one: string, few: string, many: string) => {
  const m10 = k % 10;
  const m100 = k % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};
const list = (a: Fact) =>
  Array.isArray(a) ? a.slice(0, 5).join(', ') + (a.length > 5 ? '…' : '') : '';

/**
 * «Why» in Russian for the digest (notification, e-mail, chat); the web has its own dictionary.
 * `name` — user id → name.
 */
export function explain(s: Signal, name: (id: string) => string = (id) => id): string {
  const f = s.facts;
  const task = f.task ? `${String(f.task)} «${String(f.title)}»` : '';
  switch (s.kind) {
    case 'stale':
      return `${task}: в работе без движения ${f.idleDays} дн. (порог ${f.threshold})`;
    case 'overdue':
      return `${task}: срок ${f.dueDate} прошёл ${f.lateDays} дн. назад`;
    case 'blocking':
      return `${task}: блокирует ${f.count} ${plural(Number(f.count), 'открытую задачу', 'открытые задачи', 'открытых задач')} (${list(f.blocked)})`;
    case 'milestone':
      return `Веха «${String(f.milestone)}» ${f.date}: осталось ${f.daysLeft} дн., открыто ${f.open} из ${f.total}`;
    case 'overload':
      return f.mode === 'hours'
        ? `${name(s.userId ?? '')}: ${f.hours} ч по оценкам до ${f.until} при ёмкости ${f.capacity} ч`
        : `${name(s.userId ?? '')}: ${f.count} задач со сроком до ${f.until} (порог ${f.threshold})`;
    case 'reopens':
      return `Переоткрытий за 7 дней: ${f.recent} (неделей раньше ${f.previous}): ${list(f.tasks)}`;
    case 'tone':
      return `${task}: напряжение в комментариях ${f.score}/10 — ${String(f.reason)}`;
  }
}

export const KIND_TITLE: Record<SignalKind, string> = {
  stale: 'Без движения',
  overdue: 'Просрочено',
  blocking: 'Блокирует другие',
  milestone: 'Веха под угрозой',
  overload: 'Перегруз',
  reopens: 'Рост переоткрытий',
  tone: 'Напряжение в комментариях',
};

export const shared: SharedModuleManifest = { id: 'radar', mutators: [], entities: {} };
