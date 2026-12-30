/**
 * PLNRAPP-932: the command service — a text («перенеси мои просроченные на пятницу») → a plan of ordinary mutations.
 * Two steps: the model turns the text into an intent by `commandIntent` (names, phrases, a filter — no ids), then
 * `resolveIntent` maps it to tasks and mutator calls deterministically: only the tasks the user may change by hand
 * (project role admin/member, the module `ai` on in the project; deletion — admin), names → ids of the task's project,
 * dates — `resolveDate`. Callers: the palette (`POST /api/ai/commands/plan`), voice control, phone capture.
 */
import { sql, type SQL } from 'drizzle-orm';
import { generateKeyBetween } from 'fractional-indexing';
import { z } from 'zod';
import { HttpError, type Db } from '@planar/server-kit';
import { textToDoc, uuidv7 } from '@planar/shared';
import {
  COMMAND_AUTO,
  COMMAND_MANY,
  COMMAND_MAX,
  type CommandChange,
  type CommandItem,
  type CommandMutation,
  type CommandPlan,
  type CommandReason,
} from '../shared/index.js';
import { resolveDate } from './command-dates.js';
import { generateStructured, type LlmConnection, type LlmUsage } from './llm.js';

type Q = Pick<Db, 'execute'>;
type Row = Record<string, unknown>;

const CATEGORIES = ['backlog', 'todo', 'in_progress', 'done', 'cancelled'] as const;
const names = z.array(z.string()).max(50);
const setMode = z.enum(['set', 'add', 'remove']);

/** What the model returns. Dates — ISO or the user's words («пятница», «на неделю позже», «+3d», «none»). */
export const commandIntent = z.object({
  /** what will be done, short, in the language of the command */
  summary: z.string().max(500),
  /** the command is not about tasks, is ambiguous or names nothing: ask instead */
  unclear: z.boolean().nullish(),
  question: z.string().max(500).nullish(),
  targets: z
    .object({
      /** the tasks selected on the screen («эти», «выбранные», «these») */
      selected: z.boolean().nullish(),
      /** task keys from the text: `PRJ-12` */
      refs: names.nullish(),
      filter: z
        .object({
          /** 'me', 'none' or a person's name/login */
          assignee: z.string().nullish(),
          statuses: names.nullish(),
          categories: z.array(z.enum(CATEGORIES)).nullish(),
          /** not done and not cancelled */
          open: z.boolean().nullish(),
          /** due date before today, not done */
          overdue: z.boolean().nullish(),
          dueFrom: z.string().nullish(),
          dueTo: z.string().nullish(),
          noDue: z.boolean().nullish(),
          labels: names.nullish(),
          priorities: z.array(z.number().int().min(0).max(4)).nullish(),
          /** a part of the title */
          text: z.string().nullish(),
          /** a project by name; none — the current project, or every project when there is none */
          project: z.string().nullish(),
          allProjects: z.boolean().nullish(),
        })
        .nullish(),
    })
    .nullish(),
  /** changes of every target task */
  set: z
    .object({
      status: z.string().nullish(),
      priority: z.number().int().min(0).max(4).nullish(),
      dueDate: z.string().nullish(),
      startDate: z.string().nullish(),
      assignees: z.object({ mode: setMode, users: names }).nullish(),
      labels: z.object({ mode: setMode, names }).nullish(),
      project: z.string().nullish(),
      title: z.string().max(500).nullish(),
    })
    .nullish(),
  /** new tasks; parent 'target' — a subtask of each target task («разбей на подзадачи») */
  create: z
    .array(
      z.object({
        title: z.string().min(1).max(500),
        /** PLNRAPP-934: the details of a captured note — plain text, links kept */
        description: z.string().max(10_000).nullish(),
        parent: z.enum(['target', 'none']).nullish(),
        project: z.string().nullish(),
        status: z.string().nullish(),
        priority: z.number().int().min(0).max(4).nullish(),
        dueDate: z.string().nullish(),
        startDate: z.string().nullish(),
        assignees: names.nullish(),
        labels: names.nullish(),
      }),
    )
    .max(50)
    .nullish(),
  /** archive or delete the target tasks */
  remove: z.enum(['archive', 'delete']).nullish(),
});
export type CommandIntent = z.infer<typeof commandIntent>;

export interface CommandInput {
  userId: string;
  text: string;
  /** the project on the screen */
  projectId?: string | null;
  /** the tasks selected on the screen */
  selectedTaskIds?: string[];
  /** the client's local day, `YYYY-MM-DD`; default — the server's UTC day */
  today?: string;
  /** PLNRAPP-934: `capture` — a note from the phone, only new tasks in `projectId` */
  mode?: 'command' | 'capture';
}

interface Project {
  id: string;
  spaceId: string;
  name: string;
  key: string;
  role: 'admin' | 'member';
}
interface Status {
  id: string;
  projectId: string;
  name: string;
  category: string;
  rank: string;
}
interface Label {
  id: string;
  projectId: string;
  name: string;
}
interface User {
  id: string;
  name: string;
  login: string;
  spaces: Set<string>;
}
interface Task {
  id: string;
  projectId: string;
  spaceId: string;
  title: string;
  number: number | null;
  statusId: string;
  priority: number;
  dueDate: string | null;
  startDate: string | null;
  dueTime: string | null;
  startTime: string | null;
  dueRemindMin: number | null;
}

/** What the command may touch: writable projects with the module on, their dictionaries and people. */
export interface CommandContext {
  userId: string;
  today: string;
  me: { name: string; login: string };
  projectId: string | null;
  projects: Map<string, Project>;
  statuses: Status[];
  labels: Label[];
  users: Map<string, User>;
  selected: Task[];
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
const uuids = (ids: string[]) => `{${ids.join(',')}}`;
const ME = /^(me|myself|i|я|мне|меня|себе|себя|мой|мои|мою)$/;

/** exact name first, then a unique prefix / part (3+ letters): «Иван» → «Иван Петров»; two Ivans — no match */
function pick<T>(list: T[], name: string, keys: (x: T) => string[]): T | undefined {
  const n = norm(name);
  if (!n) return undefined;
  const ks = (x: T) => keys(x).map(norm);
  const exact = list.find((x) => ks(x).includes(n));
  if (exact || n.length < 3) return exact;
  for (const ok of [(k: string) => k.startsWith(n), (k: string) => k.includes(n)]) {
    const found = list.filter((x) => ks(x).some(ok));
    if (found.length) return found.length === 1 ? found[0] : undefined;
  }
  return undefined;
}

const taskCols = sql`t.id, t.project_id as "projectId", t.space_id as "spaceId", t.title, t.number,
  t.status_id as "statusId", t.priority, t.due_date::text as "dueDate", t.start_date::text as "startDate",
  t.due_time as "dueTime", t.start_time as "startTime", t.due_remind_min as "dueRemindMin"`;

export async function commandContext(q: Q, input: CommandInput): Promise<CommandContext> {
  const uid = input.userId;
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  const me = (await q.execute(sql`select name, login from users where id = ${uid}::uuid`))
    .rows[0] as { name: string; login: string } | undefined;
  if (!me) throw new HttpError(401, 'unauthenticated', 'Нет пользователя');
  const projects = new Map<string, Project>();
  for (const p of (
    await q.execute(
      sql`select * from (select p.id, p.space_id as "spaceId", p.name, p.key, project_role(${uid}::uuid, p.id) as role
          from projects p where p.archived_at is null and 'ai' = any(p.modules)) x
          where role in ('admin', 'member') order by name`,
    )
  ).rows as unknown as Project[])
    projects.set(p.id, p);
  const ids = uuids([...projects.keys()]);
  const statuses = (
    await q.execute(
      sql`select id, project_id as "projectId", name, category, rank from statuses
          where project_id = any(${ids}::uuid[]) order by rank collate "C"`,
    )
  ).rows as unknown as Status[];
  const labels = (
    await q.execute(
      sql`select id, project_id as "projectId", name from labels where project_id = any(${ids}::uuid[]) order by name`,
    )
  ).rows as unknown as Label[];
  const spaces = uuids([...new Set([...projects.values()].map((p) => p.spaceId))]);
  const users = new Map<string, User>();
  for (const r of (
    await q.execute(
      sql`select u.id, u.name, u.login, sm.space_id as "spaceId" from space_members sm
          join users u on u.id = sm.user_id where sm.space_id = any(${spaces}::uuid[]) and u.deactivated_at is null`,
    )
  ).rows as { id: string; name: string; login: string; spaceId: string }[]) {
    const u = users.get(r.id) ?? { id: r.id, name: r.name, login: r.login, spaces: new Set() };
    u.spaces.add(r.spaceId);
    users.set(r.id, u);
  }
  const sel = (input.selectedTaskIds ?? []).slice(0, COMMAND_MAX);
  const selected = sel.length
    ? ((
        await q.execute(
          sql`select ${taskCols} from tasks t where t.id = any(${uuids(sel)}::uuid[])
              and t.archived_at is null and t.project_id = any(${ids}::uuid[])`,
        )
      ).rows as unknown as Task[])
    : [];
  const projectId = input.projectId && projects.has(input.projectId) ? input.projectId : null;
  return { userId: uid, today, me, projectId, projects, statuses, labels, users, selected };
}

const WEEKDAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

/** The model's input: the rules and the screen — «я», the project, its statuses, labels and people, the selection. */
const CAPTURE_RULES = `
This is not a command but a note captured from the phone («Поделиться»): a shared text or link, a voice note transcript, a caption of a screenshot.
- Turn it into new tasks ("create"), one per separate thing to do; usually one. Never "set", "remove" or "targets".
- "title" — short, in the language of the note; "description" — the details of the note in its own words, every link kept as is.
- Due dates and assignees only when the note names them; the user himself — "me".
- "unclear" only when the note is empty or meaningless.`;

export function commandPrompt(
  ctx: CommandContext,
  text: string,
  mode: CommandInput['mode'] = 'command',
) {
  const system = `You turn a user's command for the task tracker Planar into an intent (JSON by the schema).
Rules:
- Never invent ids. Use names exactly as listed below (statuses, labels, people, projects); people — by name or login; the user himself — "me".
- Targets: "selected" when the command speaks about the selected tasks («эти», «выбранные», "these", "selected"); "refs" — task keys from the text (KEY-12); otherwise "filter" (e.g. «мои просроченные» → assignee "me", overdue true). Without a project in the text the filter works in the current project, or in every project when there is no current one; "allProjects" — the command says «все»/«везде»/"all".
- Dates: ISO YYYY-MM-DD, or the user's own words for a relative date: «пятница», «следующий понедельник», «завтра», «через 3 дня», «на неделю позже», "next friday", "a week later", "+3d"; "none" clears the date. Do not compute relative dates yourself.
- Priority: 0 none, 1 urgent, 2 high, 3 medium, 4 low.
- «Разбей задачу на подзадачи» / "split into subtasks": "create" items with parent "target" (the target task is the parent); invent short titles of the parts.
- New tasks: "create" items with the fields the command names.
- Archive / delete — "remove"; never remove unless the command asks for it.
- The command is not about tasks, is ambiguous, or the target is unclear: "unclear" true and a short "question" in the language of the command.
- "summary" — one short sentence of what will be done, in the language of the command.${mode === 'capture' ? CAPTURE_RULES : ''}`;
  const lines: string[] = [
    `Today: ${ctx.today} (${WEEKDAY_NAMES[(new Date(ctx.today).getUTCDay() + 6) % 7]})`,
    `Me: ${ctx.me.name} (login ${ctx.me.login})`,
  ];
  const cur = ctx.projectId ? ctx.projects.get(ctx.projectId) : undefined;
  if (cur) {
    lines.push(`Current project: ${cur.name} (key ${cur.key})`);
    const st = ctx.statuses.filter((s) => s.projectId === cur.id);
    lines.push(`Statuses: ${st.map((s) => `${s.name} [${s.category}]`).join(', ')}`);
    const lb = ctx.labels.filter((l) => l.projectId === cur.id);
    if (lb.length) lines.push(`Labels: ${lb.map((l) => l.name).join(', ')}`);
    const ppl = [...ctx.users.values()].filter((u) => u.spaces.has(cur.spaceId)).slice(0, 100);
    lines.push(`People: ${ppl.map((u) => `${u.name} (${u.login})`).join(', ')}`);
  } else {
    lines.push('Current project: none');
    const st = [...new Set(ctx.statuses.map((s) => s.name))].slice(0, 50);
    lines.push(`Status names: ${st.join(', ')}`);
  }
  lines.push(
    `Projects: ${[...ctx.projects.values()]
      .slice(0, 100)
      .map((p) => p.name)
      .join(', ')}`,
  );
  if (ctx.selected.length)
    lines.push(
      `Selected tasks (${ctx.selected.length}): ${ctx.selected
        .slice(0, 30)
        .map((t) => `${refOf(ctx, t) ?? '—'} «${t.title}»`)
        .join('; ')}`,
    );
  else lines.push('Selected tasks: none');
  lines.push('', `${mode === 'capture' ? 'Note' : 'Command'}: ${text}`);
  return { system, prompt: lines.join('\n') };
}

const refOf = (ctx: CommandContext, t: Pick<Task, 'projectId' | 'number'>) => {
  const p = ctx.projects.get(t.projectId);
  return p && t.number != null ? `${p.key}-${t.number}` : null;
};

/** The target tasks: the selection, the keys and the filter — only writable ones, at most COMMAND_MAX + 1. */
async function targetsOf(
  q: Q,
  ctx: CommandContext,
  t: NonNullable<CommandIntent['targets']>,
  unknown: string[],
): Promise<Task[]> {
  const conds: SQL[] = [];
  const f = t.filter;
  let ids: string[] | null = null;
  if (t.selected) ids = ctx.selected.map((x) => x.id);
  if (t.refs?.length) {
    const byRef: string[] = [];
    for (const ref of t.refs) {
      const m = /^([a-z][a-z0-9]*)-(\d+)$/i.exec(ref.trim());
      const p = m && [...ctx.projects.values()].find((x) => norm(x.key) === norm(m[1]!));
      const r =
        p &&
        (
          await q.execute(
            sql`select id from tasks where project_id = ${p.id}::uuid and number = ${+m![2]!} and archived_at is null`,
          )
        ).rows[0];
      if (r) byRef.push(r.id as string);
      else unknown.push(ref);
    }
    ids = [...(ids ?? []), ...byRef];
  }
  if (ids) conds.push(sql`t.id = any(${uuids(ids)}::uuid[])`);
  let projectIds = [...ctx.projects.keys()];
  if (f?.project) {
    const p = pick([...ctx.projects.values()], f.project, (x) => [x.name, x.key]);
    if (p) projectIds = [p.id];
    else {
      unknown.push(f.project);
      return [];
    }
  } else if (!ids && !f?.allProjects && ctx.projectId) projectIds = [ctx.projectId];
  conds.push(sql`t.project_id = any(${uuids(projectIds)}::uuid[])`);
  if (f) {
    const people = [...ctx.users.values()];
    if (f.assignee) {
      const a = norm(f.assignee);
      if (/^(none|nobody|unassigned|никто|никого|без исполнителя|нет)$/.test(a))
        conds.push(sql`not exists (select 1 from task_assignees x where x.task_id = t.id)`);
      else {
        const u = ME.test(a)
          ? ctx.users.get(ctx.userId)
          : pick(people, f.assignee, (x) => [x.name, x.login]);
        if (!u) {
          unknown.push(f.assignee);
          return [];
        }
        conds.push(
          sql`exists (select 1 from task_assignees x where x.task_id = t.id and x.user_id = ${u.id}::uuid)`,
        );
      }
    }
    if (f.statuses?.length) {
      const want = new Set(f.statuses.map(norm));
      const st = ctx.statuses.filter((s) => want.has(norm(s.name)));
      if (!st.length) {
        unknown.push(...f.statuses);
        return [];
      }
      conds.push(sql`t.status_id = any(${uuids(st.map((s) => s.id))}::uuid[])`);
    }
    const cats = new Set<string>(f.categories ?? []);
    if (cats.size) conds.push(sql`s.category = any(${`{${[...cats].join(',')}}`}::text[])`);
    if (f.open || f.overdue) conds.push(sql`s.category not in ('done', 'cancelled')`);
    if (f.overdue) conds.push(sql`t.due_date < ${ctx.today}::date`);
    if (f.noDue) conds.push(sql`t.due_date is null`);
    for (const [phrase, op] of [
      [f.dueFrom, '>='],
      [f.dueTo, '<='],
    ] as const) {
      if (!phrase) continue;
      const d = resolveDate(phrase, ctx.today);
      if (!d) {
        unknown.push(phrase);
        return [];
      }
      conds.push(sql`t.due_date ${sql.raw(op)} ${d}::date`);
    }
    if (f.labels?.length)
      conds.push(
        sql`exists (select 1 from task_labels tl join labels l on l.id = tl.label_id
            where tl.task_id = t.id and replace(lower(l.name), 'ё', 'е') = any(${`{${f.labels.map((l) => JSON.stringify(norm(l))).join(',')}}`}::text[]))`,
      );
    if (f.priorities?.length)
      conds.push(sql`t.priority = any(${`{${f.priorities.join(',')}}`}::int[])`);
    if (f.text) conds.push(sql`t.title ilike ${`%${f.text.replace(/[\\%_]/g, (c) => '\\' + c)}%`}`);
  }
  if (!ids && !f) return [];
  return (
    await q.execute(
      sql`select ${taskCols} from tasks t join statuses s on s.id = t.status_id
          where t.archived_at is null and ${sql.join(conds, sql` and `)}
          order by t.project_id, t.number nulls last, t.id limit ${COMMAND_MAX + 1}`,
    )
  ).rows as unknown as Task[];
}

/** The intent → the plan. Deterministic: the same intent over the same data gives the same mutations (but new ids). */
export async function resolveIntent(
  q: Q,
  ctx: CommandContext,
  intent: CommandIntent,
): Promise<CommandPlan> {
  const unknown: string[] = [];
  const items: CommandItem[] = [];
  const mutations: CommandMutation[] = [];
  const undo: CommandMutation[] = [];
  const reasons = new Set<CommandReason>();
  let undoable = true;
  const people = [...ctx.users.values()];
  const statusName = (id: string | null) => ctx.statuses.find((s) => s.id === id)?.name ?? null;
  const userNames = (ids: Iterable<string>) =>
    [...ids].map((id) => ctx.users.get(id)?.name ?? '—').join(', ') || null;
  const labelNames = (ids: Iterable<string>) =>
    [...ids].map((id) => ctx.labels.find((l) => l.id === id)?.name ?? '—').join(', ') || null;
  const userOf = (name: string, spaceId: string) => {
    const u = ME.test(norm(name))
      ? ctx.users.get(ctx.userId)
      : pick(
          people.filter((x) => x.spaces.has(spaceId)),
          name,
          (x) => [x.name, x.login, `@${x.login}`],
        );
    if (!u) unknown.push(name);
    return u;
  };
  const labelOf = (name: string, projectId: string) => {
    const l = pick(
      ctx.labels.filter((x) => x.projectId === projectId),
      name,
      (x) => [x.name],
    );
    if (!l) unknown.push(name);
    return l;
  };
  const statusOf = (name: string, projectId: string) => {
    const st = ctx.statuses.filter((x) => x.projectId === projectId);
    const s = pick(st, name, (x) => [x.name]);
    if (!s) unknown.push(name);
    return s;
  };
  const projectOf = (name: string) => {
    const p = pick([...ctx.projects.values()], name, (x) => [x.name, x.key]);
    if (!p) unknown.push(name);
    return p;
  };
  const date = (phrase: string, current: string | null) => {
    const d = resolveDate(phrase, ctx.today, current);
    if (d === undefined) unknown.push(phrase);
    return d;
  };

  const needTargets = !!(
    intent.set ||
    intent.remove ||
    intent.create?.some((c) => c.parent === 'target')
  );
  let targets: Task[] = [];
  if (needTargets && !intent.unclear) {
    const t = intent.targets ?? {};
    // nothing named — the selection, if any («отметь сделанными»)
    const named = t.selected || t.refs?.length || t.filter;
    targets = named
      ? await targetsOf(q, ctx, t, unknown)
      : ctx.selected.length
        ? await targetsOf(q, ctx, { selected: true }, unknown)
        : [];
    if (!named && !ctx.selected.length) reasons.add('unclear');
  }
  if (targets.length > COMMAND_MAX)
    throw new HttpError(
      422,
      'invalid_request',
      `Команда задевает больше ${COMMAND_MAX} задач — уточните фильтр`,
    );

  const ids = uuids(targets.map((t) => t.id));
  const assigned = new Map<string, Set<string>>();
  const labelled = new Map<string, Set<string>>();
  if (targets.length) {
    for (const r of (
      await q.execute(
        sql`select task_id as "taskId", user_id as v from task_assignees where task_id = any(${ids}::uuid[])`,
      )
    ).rows as { taskId: string; v: string }[])
      assigned.set(r.taskId, (assigned.get(r.taskId) ?? new Set()).add(r.v));
    for (const r of (
      await q.execute(
        sql`select task_id as "taskId", label_id as v from task_labels where task_id = any(${ids}::uuid[])`,
      )
    ).rows as { taskId: string; v: string }[])
      labelled.set(r.taskId, (labelled.get(r.taskId) ?? new Set()).add(r.v));
  }

  const s = intent.set;
  const moveTo = s?.project ? projectOf(s.project) : undefined;
  for (const t of targets) {
    if (!s && !intent.remove) break;
    // deletion — an admin of the project, as by hand
    if (intent.remove === 'delete' && ctx.projects.get(t.projectId)?.role !== 'admin') continue;
    const changes: CommandChange[] = [];
    const patch: Row = {};
    const back: Row = {};
    const pid = moveTo?.id ?? t.projectId;
    if (moveTo && moveTo.id !== t.projectId) {
      patch.projectId = moveTo.id;
      back.projectId = t.projectId;
      back.statusId = t.statusId;
      changes.push({
        field: 'project',
        from: ctx.projects.get(t.projectId)?.name ?? null,
        to: moveTo.name,
      });
    }
    if (s?.status) {
      const st = statusOf(s.status, pid);
      if (st && st.id !== t.statusId) {
        patch.statusId = st.id;
        back.statusId = t.statusId;
        changes.push({ field: 'status', from: statusName(t.statusId), to: st.name });
      }
    }
    if (s?.priority != null && s.priority !== t.priority) {
      patch.priority = s.priority;
      back.priority = t.priority;
      changes.push({ field: 'priority', from: String(t.priority), to: String(s.priority) });
    }
    for (const [f, tf] of [
      ['dueDate', 'dueTime'],
      ['startDate', 'startTime'],
    ] as const) {
      const phrase = s?.[f];
      if (!phrase) continue;
      const d = date(phrase, t[f]);
      if (d === undefined || d === t[f]) continue;
      patch[f] = d;
      back[f] = t[f];
      // clearing a date clears its time: the undo brings both back
      if (d === null && t[tf]) {
        back[tf] = t[tf];
        if (f === 'dueDate') back.dueRemindMin = t.dueRemindMin;
      }
      changes.push({ field: f, from: t[f], to: d });
    }
    if (s?.title && targets.length === 1 && s.title !== t.title) {
      patch.title = s.title;
      back.title = t.title;
      changes.push({ field: 'title', from: t.title, to: s.title });
    }
    const taskUndo: CommandMutation[] = [];
    if (Object.keys(patch).length) {
      mutations.push({ name: 'task.update', args: { id: t.id, ...patch } });
      taskUndo.push({ name: 'task.update', args: { id: t.id, ...back } });
    }
    const spaceId = moveTo?.spaceId ?? t.spaceId;
    const allFound = (found: (string | undefined)[]) =>
      // a name that matched nothing: the field is left as is (a «set» would drop everyone else)
      found.every(Boolean) ? new Set(found as string[]) : null;
    const namedUsers =
      s?.assignees && allFound(s.assignees.users.map((n) => userOf(n, spaceId)?.id));
    if (s?.assignees && namedUsers) {
      const cur = assigned.get(t.id) ?? new Set<string>();
      const named = namedUsers;
      const want =
        s.assignees.mode === 'set'
          ? named
          : s.assignees.mode === 'add'
            ? new Set([...cur, ...named])
            : new Set([...cur].filter((x) => !named.has(x)));
      for (const u of want)
        if (!cur.has(u)) {
          mutations.push({ name: 'task.assign', args: { id: uuidv7(), taskId: t.id, userId: u } });
          taskUndo.push({ name: 'task.unassign', args: { taskId: t.id, userId: u } });
        }
      for (const u of cur)
        if (!want.has(u)) {
          mutations.push({ name: 'task.unassign', args: { taskId: t.id, userId: u } });
          taskUndo.push({ name: 'task.assign', args: { id: uuidv7(), taskId: t.id, userId: u } });
        }
      if ([...want].some((u) => !cur.has(u)) || [...cur].some((u) => !want.has(u)))
        changes.push({ field: 'assignees', from: userNames(cur), to: userNames(want) });
    }
    const namedLabels = s?.labels && allFound(s.labels.names.map((n) => labelOf(n, pid)?.id));
    if (s?.labels && namedLabels) {
      const cur = labelled.get(t.id) ?? new Set<string>();
      const named = namedLabels;
      const want =
        s.labels.mode === 'set'
          ? named
          : s.labels.mode === 'add'
            ? new Set([...cur, ...named])
            : new Set([...cur].filter((x) => !named.has(x)));
      for (const l of want)
        if (!cur.has(l)) {
          mutations.push({
            name: 'task.addLabel',
            args: { id: uuidv7(), taskId: t.id, labelId: l },
          });
          taskUndo.push({ name: 'task.removeLabel', args: { taskId: t.id, labelId: l } });
        }
      for (const l of cur)
        if (!want.has(l)) {
          mutations.push({ name: 'task.removeLabel', args: { taskId: t.id, labelId: l } });
          taskUndo.push({
            name: 'task.addLabel',
            args: { id: uuidv7(), taskId: t.id, labelId: l },
          });
        }
      if ([...want].some((l) => !cur.has(l)) || [...cur].some((l) => !want.has(l)))
        changes.push({ field: 'labels', from: labelNames(cur), to: labelNames(want) });
    }
    if (intent.remove === 'archive') {
      mutations.push({ name: 'task.archive', args: { id: t.id } });
      // restore is for an admin of the project only
      if (ctx.projects.get(t.projectId)?.role === 'admin')
        taskUndo.push({ name: 'task.restore', args: { id: t.id } });
      else undoable = false;
      reasons.add('archive');
      changes.push({ field: 'archived', from: null, to: null });
    } else if (intent.remove === 'delete') {
      mutations.push({ name: 'task.delete', args: { id: t.id } });
      undoable = false;
      reasons.add('delete');
      changes.push({ field: 'deleted', from: null, to: null });
    }
    if (!changes.length) continue;
    undo.push(...taskUndo.reverse());
    items.push({ taskId: t.id, ref: refOf(ctx, t), title: t.title, changes });
  }

  // new tasks: after the last task of their status (the rank order of the client: code units)
  const last = new Map<string, string | null>();
  const rankIn = async (projectId: string, statusId: string) => {
    const k = `${projectId}:${statusId}`;
    if (!last.has(k))
      last.set(
        k,
        ((
          await q.execute(
            sql`select max(rank collate "C") as r from tasks where project_id = ${projectId}::uuid and status_id = ${statusId}::uuid`,
          )
        ).rows[0]?.r as string | null) ?? null,
      );
    const r = generateKeyBetween(last.get(k)!, null);
    last.set(k, r);
    return r;
  };
  for (const c of intent.unclear ? [] : (intent.create ?? [])) {
    const parents: (Task | null)[] = c.parent === 'target' ? targets : [null];
    if (c.parent === 'target' && !targets.length) reasons.add('unclear');
    for (const parent of parents) {
      const p = parent
        ? ctx.projects.get(parent.projectId)
        : c.project
          ? projectOf(c.project)
          : ctx.projectId
            ? ctx.projects.get(ctx.projectId)
            : undefined;
      if (!p) {
        if (!c.project) reasons.add('unclear');
        continue;
      }
      const st = ctx.statuses.filter((x) => x.projectId === p.id);
      const status =
        (c.status ? statusOf(c.status, p.id) : undefined) ??
        st.find((x) => x.category === 'todo') ??
        st[0];
      if (!status) continue;
      const id = uuidv7();
      const args: Row = {
        id,
        projectId: p.id,
        statusId: status.id,
        title: c.title,
        rank: await rankIn(p.id, status.id),
      };
      const changes: CommandChange[] = [{ field: 'created', from: null, to: p.name }];
      if (parent) {
        args.parentId = parent.id;
        changes.push({ field: 'parent', from: null, to: parent.title });
      }
      changes.push({ field: 'status', from: null, to: status.name });
      const desc = c.description?.trim();
      if (desc) {
        args.description = textToDoc(desc, []);
        changes.push({ field: 'description', from: null, to: desc });
      }
      if (c.priority != null) {
        args.priority = c.priority;
        changes.push({ field: 'priority', from: null, to: String(c.priority) });
      }
      for (const f of ['dueDate', 'startDate'] as const) {
        const d = c[f] ? date(c[f], null) : undefined;
        if (!d) continue;
        args[f] = d;
        changes.push({ field: f, from: null, to: d });
      }
      const us = [
        ...new Set(
          (c.assignees ?? []).map((n) => userOf(n, p.spaceId)?.id).filter((x): x is string => !!x),
        ),
      ];
      if (us.length) {
        args.assignees = us.map((userId) => ({ id: uuidv7(), userId }));
        changes.push({ field: 'assignees', from: null, to: userNames(us) });
      }
      const ls = [
        ...new Set(
          (c.labels ?? []).map((n) => labelOf(n, p.id)?.id).filter((x): x is string => !!x),
        ),
      ];
      if (ls.length) {
        args.labels = ls.map((labelId) => ({ id: uuidv7(), labelId }));
        changes.push({ field: 'labels', from: null, to: labelNames(ls) });
      }
      mutations.push({ name: 'task.create', args });
      // task.delete is for an admin only: the undo of a creation — the archive (any member)
      undo.push({ name: 'task.archive', args: { id } });
      items.push({ taskId: id, ref: null, title: c.title, changes });
    }
  }

  if (intent.unclear) reasons.add('unclear');
  if (items.length > COMMAND_MANY) reasons.add('many');
  const question = intent.unclear || !items.length ? (intent.question ?? null) : null;
  if (intent.unclear) {
    items.length = 0;
    mutations.length = 0;
    undo.length = 0;
  }
  const rs = [...reasons];
  return {
    summary: intent.summary,
    items,
    mutations,
    undo: undoable ? undo.reverse() : [],
    undoable,
    confirm: rs.length > 0,
    reasons: rs,
    auto:
      !rs.length && undoable && items.length > 0 && items.length <= COMMAND_AUTO && !unknown.length,
    question,
    unknown: [...new Set(unknown)],
  };
}

/** The model step: the intent and what it cost. Tests and other callers may pass their own. */
export type Interpret = (o: {
  system: string;
  prompt: string;
}) => Promise<{ intent: CommandIntent; usage: LlmUsage }>;

export const llmInterpret =
  (c: LlmConnection): Interpret =>
  async (o) => {
    const r = await generateStructured(c, {
      schema: commandIntent,
      system: o.system,
      prompt: o.prompt,
      maxOutputTokens: 4000,
    });
    return { intent: r.object, usage: r.usage };
  };

/**
 * PLNRAPP-934: a captured note may only create tasks — whatever the model returned, the plan changes nothing that
 * exists: no targets, changes, removal, subtasks of a target; the project is the one picked on the capture screen.
 */
export const captureOnly = (i: CommandIntent): CommandIntent => ({
  summary: i.summary,
  unclear: i.unclear,
  question: i.question,
  create: (i.create ?? []).map((c) => ({ ...c, parent: 'none', project: null })),
});

/** The service: text → plan. Throws HttpError (no access, too many tasks). */
export async function planCommand(
  q: Q,
  input: CommandInput,
  interpret: Interpret,
): Promise<{ plan: CommandPlan; intent: CommandIntent; usage: LlmUsage }> {
  const ctx = await commandContext(q, input);
  const { intent, usage } = await interpret(commandPrompt(ctx, input.text, input.mode));
  return {
    plan: await resolveIntent(q, ctx, input.mode === 'capture' ? captureOnly(intent) : intent),
    intent,
    usage,
  };
}
