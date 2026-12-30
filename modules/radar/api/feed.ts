import { sql, type SQL } from 'drizzle-orm';
import type { Q } from '@planar/server-kit';
import {
  configOf,
  evaluate,
  explain,
  visible,
  type RadarConfig,
  type Signal,
  type Snapshot,
} from '../shared/index.js';

type Exec = Pick<Q, 'execute'>;
type Row = Record<string, unknown>;
const rows = async (q: Exec, s: SQL) => (await q.execute(s)).rows as Row[];
const iso = (col: SQL) => sql`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

export interface RadarProject {
  id: string;
  spaceId: string;
  name: string;
  key: string;
  modules: string[];
  membersMode: string;
  role: string;
}

/** Local date (YYYY-MM-DD) of the user's time zone; unknown / empty — UTC. */
export async function todayOf(q: Exec, userId: string, now: Date): Promise<string> {
  const [r] = await rows(
    q,
    sql`select (${now.toISOString()}::timestamptz at time zone coalesce(z.name, 'UTC'))::date::text as d
      from users u left join pg_timezone_names z on z.name = u.timezone where u.id = ${userId}`,
  );
  return (r?.d as string | undefined) ?? now.toISOString().slice(0, 10);
}

/** Projects with the radar module the user has access to (PJ-11 project_role), not archived. */
export async function radarProjects(
  q: Exec,
  userId: string,
  projectIds?: string[],
): Promise<RadarProject[]> {
  const only = projectIds?.length
    ? sql`and p.id in (${sql.join(
        projectIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql``;
  return (await rows(
    q,
    sql`select * from (select p.id, p.space_id as "spaceId", p.name, p.key, p.modules,
        p.members_mode as "membersMode", project_role(${userId}::uuid, p.id) as role, p.rank
      from projects p where 'radar' = any(p.modules) and p.archived_at is null ${only}) x
      where role is not null order by rank collate "C"`,
  )) as unknown as RadarProject[];
}

export async function configFor(q: Exec, projectId: string): Promise<RadarConfig> {
  const [r] = await rows(q, sql`select config from radar_settings where project_id = ${projectId}`);
  return configOf(r?.config);
}

/** The project's data the rules need; parts of modules off in the project are null / empty. */
export async function loadSnapshot(
  q: Exec,
  p: Pick<RadarProject, 'id' | 'spaceId' | 'key' | 'modules'>,
  cfg: RadarConfig,
  now: Date,
  today: string,
): Promise<Snapshot> {
  const at = now.toISOString();
  const on = (m: string) => p.modules.includes(m);
  const est = on('time')
    ? sql`(select e.minutes from time_estimates e where e.task_id = t.id limit 1)`
    : sql`null::int`;
  const tasks = await rows(
    q,
    sql`select t.id, ${p.key} || '-' || t.number as key, t.title, s.category, t.due_date::text as "dueDate",
        coalesce((select array_agg(a.user_id::text order by a.user_id) from task_assignees a where a.task_id = t.id),
          '{}') as "assigneeIds",
        ${iso(sql`greatest(t.created_at, t.updated_at,
          (select max(v.created_at) from activity v where v.task_id = t.id))`)} as "lastActivity",
        ${est} as "estimateMin"
      from tasks t join statuses s on s.id = t.status_id
      where t.project_id = ${p.id} and t.archived_at is null and s.category not in ('done', 'cancelled')
      order by t.number`,
  );
  const blocks = cfg.blocking
    ? await rows(
        q,
        sql`select l.task_id as "from", l.target_id as "to" from task_links l
          join tasks a on a.id = l.task_id where l.kind = 'blocks' and a.project_id = ${p.id}`,
      )
    : [];
  const milestones =
    cfg.milestone && on('goals')
      ? await rows(
          q,
          sql`select m.id, m.name, m.date::text as date,
              coalesce(array_agg(t.id::text order by t.number) filter (where t.id is not null
                and t.archived_at is null and s.category not in ('done', 'cancelled')), '{}') as "openTaskIds",
              (count(t.id) filter (where t.archived_at is null))::int as total
            from goals_milestones m
            left join goals_milestone_tasks mt on mt.milestone_id = m.id
            left join tasks t on t.id = mt.task_id
            left join statuses s on s.id = t.status_id
            where m.project_id = ${p.id} and m.date >= ${today}::date - 14
            group by m.id order by m.date, m.id`,
        )
      : null;
  const capacities =
    cfg.overload && on('workload')
      ? Object.fromEntries(
          (
            await rows(
              q,
              sql`select user_id as u, hours_per_week as h from workload_capacities where space_id = ${p.spaceId}`,
            )
          ).map((r) => [r.u as string, r.h as number]),
        )
      : null;
  // a reopen: completedAt from a value back to null (server-tx writes changes as [old, new])
  const reopens = cfg.reopens
    ? await rows(
        q,
        sql`select v.task_id as "taskId", v.created_at >= ${at}::timestamptz - interval '7 days' as recent
          from activity v join tasks t on t.id = v.task_id
          where t.project_id = ${p.id} and v.kind = 'updated'
            and v.created_at >= ${at}::timestamptz - interval '14 days' and v.created_at <= ${at}::timestamptz
            and v.changes ? 'completedAt' and v.changes->'completedAt'->>0 is not null
            and v.changes->'completedAt'->>1 is null`,
      )
    : [];
  // AI tone: only with the ai module in the project; assessments older than 2 days are stale
  const tone =
    cfg.tone && on('ai')
      ? await rows(
          q,
          sql`select task_id as "taskId", score, reason, comment_ids as "commentIds" from radar_tone
            where project_id = ${p.id} and checked_at > ${at}::timestamptz - interval '2 days'`,
        )
      : [];
  return {
    projectId: p.id,
    today,
    now: at,
    tasks: tasks as unknown as Snapshot['tasks'],
    blocks: blocks as unknown as Snapshot['blocks'],
    milestones: milestones as unknown as Snapshot['milestones'],
    capacities,
    reopens: {
      recent: reopens.filter((r) => r.recent).map((r) => r.taskId as string),
      previous: reopens.filter((r) => !r.recent).length,
    },
    tone: tone as unknown as Snapshot['tone'],
  };
}

export interface FeedSignal extends Signal {
  /** the facts in words (Russian), for the digest and agents */
  why: string;
}
export interface FeedProject {
  id: string;
  name: string;
  key: string;
  /** the user may change the radar settings of the project (project admin) */
  canConfigure: boolean;
  notify: boolean;
  signals: FeedSignal[];
}
export interface Feed {
  generatedAt: string;
  today: string;
  projects: FeedProject[];
  /** signals hidden by the user («Не важно») with unchanged data */
  hidden: number;
}

/** The user's feed: the radar projects they can see, the signals by each project's settings, minus hidden ones. */
export async function radarFeed(
  q: Exec,
  userId: string,
  o: { projectIds?: string[]; now?: Date } = {},
): Promise<Feed> {
  const now = o.now ?? new Date();
  const today = await todayOf(q, userId, now);
  const hidden = new Map(
    (
      await rows(q, sql`select key, fingerprint from radar_dismissals where user_id = ${userId}`)
    ).map((r) => [r.key as string, r.fingerprint as string]),
  );
  const names = new Map(
    (await rows(q, sql`select id, name from users`)).map((r) => [r.id as string, r.name as string]),
  );
  const name = (id: string) => names.get(id) ?? '?';
  let hiddenCount = 0;
  const projects: FeedProject[] = [];
  for (const p of await radarProjects(q, userId, o.projectIds)) {
    const cfg = await configFor(q, p.id);
    const all = evaluate(await loadSnapshot(q, p, cfg, now, today), cfg);
    const shown = visible(all, hidden);
    hiddenCount += all.length - shown.length;
    projects.push({
      id: p.id,
      name: p.name,
      key: p.key,
      canConfigure: p.role === 'admin',
      notify: cfg.notify,
      signals: shown.map((s) => ({ ...s, why: explain(s, name) })),
    });
  }
  return { generatedAt: now.toISOString(), today, projects, hidden: hiddenCount };
}

/** The digest text: a line per project with counts, then up to `max` reasons. */
export function digestText(projects: FeedProject[], max = 10): string {
  const withSignals = projects.filter((p) => p.signals.length);
  const total = withSignals.reduce((n, p) => n + p.signals.length, 0);
  const lines = [`Радар рисков: ${total} сигн. в ${withSignals.length} проект(ах)`];
  let left = max;
  for (const p of withSignals) {
    lines.push(`${p.key} «${p.name}»: ${p.signals.length}`);
    for (const s of p.signals.slice(0, Math.max(0, left))) lines.push(`• ${s.why}`);
    left -= p.signals.length;
  }
  if (left < 0) lines.push(`…и ещё ${-left}`);
  return lines.join('\n');
}
