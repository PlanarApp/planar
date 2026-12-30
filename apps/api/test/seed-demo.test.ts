import { createHash } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { actionSchema, filterSchema, triggerSchema } from '@planar/module-automations/shared';
import { AI_STATES, FIELD_OPERATORS, type FilterOperator } from '@planar/shared';
import { formFields } from '@planar/module-forms/shared';
import { aiActions, AI_RUN_EVENT_TYPES } from '@planar/module-ai/shared';
import { projectTemplateSchema, taskTemplateSchema } from '@planar/module-templates/shared';
import { radarFeed } from '@planar/module-radar/api';
import { resetDemo, seedDemo } from '../src/db/seed-demo.js';
import { testDb } from './db.js';

const db = testDb();
afterAll(() => db.$client.end());

const NOW = new Date('2026-03-10T12:00:00Z');
const q = <T>(text: string) => db.$client.query(text).then((r) => r.rows as T[]);

/** Hash of every application table (rows in a stable order). */
async function snapshot() {
  const tables = await q<{ t: string }>(
    `select tablename as t from pg_tables where schemaname = 'public' order by 1`,
  );
  const out: Record<string, string> = {};
  for (const { t } of tables) {
    const rows = await q<{ r: string }>(`select r::text from "${t}" r order by 1`);
    out[t] = createHash('sha256')
      .update(rows.map((x) => x.r).join('\n'))
      .digest('hex');
  }
  return out;
}

describe('seed-demo', () => {
  it('без флага на непустой базе — ошибка; пустая заполняется', async () => {
    await seedDemo(db, NOW);
    await expect(seedDemo(db, NOW)).rejects.toThrow('demo seed: database is not empty');
  });

  it('состав: пользователи, пространства, задачи, спринты, модули', async () => {
    const [c] = await q<Record<string, number>>(`select
      (select count(*)::int from users where login not in ('automation', 'ai')) as users,
      (select count(*)::int from users u join space_members m on m.user_id = u.id
         where u.login = 'ai' and u.bot and u.deactivated_at is null and m.role = 'member') as bot,
      (select count(*)::int from users where login = 'demo' and password_hash = '!') as demo,
      (select count(*)::int from spaces
         where id::text <> (select value#>>'{}' from settings where id = 'root_space')) as spaces,
      (select count(*)::int from spaces
         where id::text = (select value#>>'{}' from settings where id = 'root_space')) as root,
      (select count(*)::int from tasks where due_date > '${NOW.toISOString().slice(0, 10)}') as future,
      (select count(*)::int from tasks t join statuses s on s.id = t.status_id
         where t.due_date < '${NOW.toISOString().slice(0, 10)}' and s.category in ('todo','in_progress')) as overdue,
      (select count(*)::int from sprints_cycles where closed_at is not null) as closed,
      (select count(*)::int from sprints_cycles where closed_at is null
         and start_date <= '${NOW.toISOString().slice(0, 10)}' and end_date >= '${NOW.toISOString().slice(0, 10)}') as active`);
    expect(c!.users).toBeGreaterThanOrEqual(8);
    expect(c!.users).toBeLessThanOrEqual(12);
    expect(c!.demo).toBe(1);
    expect(c!.bot).toBeGreaterThanOrEqual(4); // the bot «ИИ» is a member of every space
    expect(c!.spaces).toBeGreaterThanOrEqual(4);
    expect(c!.spaces).toBeLessThanOrEqual(5);
    expect(c!.root).toBe(1); // Workspace level: without it group tabs have no scope
    expect(c!.future).toBeGreaterThan(0);
    expect(c!.overdue).toBeGreaterThan(0);
    expect([c!.closed, c!.active]).toEqual([1, 1]);
    for (const t of [
      'goals_goals',
      'time_entries',
      'dashboards_widgets',
      'docs_pages',
      'docs_versions',
      'docs_comments',
      'chat_messages',
      'recurring_rules',
      'comments',
      'checklist_items',
      'favorites',
      'field_defs',
      'saved_views',
      'task_watchers',
      'automations_rules',
      'templates_templates',
      'forms_forms',
      'forms_links',
      'workload_capacities',
    ])
      expect(
        (await q<{ n: number }>(`select count(*)::int as n from ${t}`))[0]!.n,
        t,
      ).toBeGreaterThan(0);
    // shared modules are off without settings.enabled_modules — chat data would be invisible (PLNRAPP-126)
    const [m] = await q<{ v: string[] }>(
      `select value as v from settings where id = 'enabled_modules'`,
    );
    expect(m?.v).toContain('chat');
  });

  it('PLNRAPP-709, PLNRAPP-868: «Мой день» maya по dueDate — сегодня, просроченное, завтра и потом', async () => {
    const rows = await q<{ due: string }>(`select t.due_date::text as due from tasks t
      join task_assignees a on a.task_id = t.id
      join users u on u.id = a.user_id and u.login = 'maya'
      join statuses s on s.id = t.status_id and s.category in ('todo', 'in_progress')
      where t.due_date is not null and t.archived_at is null`);
    const at = (d: number) => new Date(NOW.getTime() + d * 864e5).toISOString().slice(0, 10);
    const n = (p: (due: string) => boolean) => rows.filter((r) => p(r.due)).length;
    expect(n((d) => d === at(0))).toBeGreaterThanOrEqual(3);
    expect(n((d) => d === at(1))).toBeGreaterThanOrEqual(1);
    expect(n((d) => d < at(0))).toBeGreaterThanOrEqual(1);
    expect(n((d) => d > at(1))).toBeGreaterThanOrEqual(1);
  });

  it('PLNRAPP-935: радар рисков maya в Roadmap — просрочено, без движения, блокирует другие', async () => {
    const [maya] = await q<{ id: string }>(`select id from users where login = 'maya'`);
    const feed = await radarFeed(db, maya!.id, { now: NOW });
    const rdm = feed.projects.find((p) => p.key === 'RDM')!;
    expect([...new Set(rdm.signals.map((s) => s.kind))]).toEqual(
      expect.arrayContaining(['overdue', 'stale', 'blocking']),
    );
  });

  it('ИИ в комментариях страницы: решённое поручение и ответ бота в ветке', async () => {
    const [r] = await q<{ n: number }>(`select count(*)::int as n from docs_comments a
      join users u on u.id = a.assignee_id and u.login = 'ai' and u.bot
      join docs_comments r on r.parent_id = a.id
      join users ru on ru.id = r.author_id and ru.login = 'ai'
      join docs_pages g on g.id = a.page_id and g.project_id is not null
      where a.resolved_at is not null and a.resolved_by = u.id`);
    expect(r!.n).toBeGreaterThan(0);
  });

  it('JSON модулей проходит их схемы (иначе экраны демо пустые)', async () => {
    type J = Record<string, unknown>;
    for (const r of await q<J>(`select trigger, conditions, actions from automations_rules`)) {
      triggerSchema.parse(r.trigger);
      filterSchema.parse(r.conditions);
      for (const a of r.actions as unknown[]) actionSchema.parse(a);
    }
    // a view filter is the automations' language plus `aiStatus` (PLNRAPP-663: client-side, not in automations)
    type F = { op: string; rules: { field: string; operator: FilterOperator; value?: unknown }[] };
    for (const v of await q<{ filter: F }>(`select filter from saved_views`)) {
      const ai = v.filter.rules.filter((r) => r.field === 'aiStatus');
      filterSchema.parse({ ...v.filter, rules: v.filter.rules.filter((r) => !ai.includes(r)) });
      for (const r of ai) {
        expect(FIELD_OPERATORS.aiStatus).toContain(r.operator);
        for (const x of r.value as string[]) expect(AI_STATES).toContain(x);
      }
    }
    for (const t of await q<J>(`select kind, data from templates_templates`))
      (t.kind === 'task' ? taskTemplateSchema : projectTemplateSchema).parse(t.data);
    for (const f of await q<J>(`select fields from forms_forms`)) formFields.parse(f.fields);
    const ai = await q<J>(`select checks from ai_actions`);
    expect(ai.length).toBeGreaterThan(0);
    for (const a of ai) aiActions.shape.checks.parse(a.checks);
    const runs = await q<{ state: string; n: number }>(
      `select state, count(*)::int as n from ai_runs group by state`,
    );
    expect(runs.map((r) => r.state).sort()).toEqual([
      'cancelled',
      'done',
      'failed',
      'queued',
      'running',
      'waiting_human',
      'waiting_subtasks',
    ]);
    const [lim] = await q<{ n: number }>(
      `select count(*)::int as n from ai_runs r join ai_project_limits l using (project_id) where r.restart_of is not null`,
    );
    // two manual restarts and the engine's rework of «Development» (PLNRAPP-404)
    expect(lim!.n).toBe(3);
    // PLNRAPP-408: the coordination demo runs on the autopilot
    expect(
      (await q<{ autopilot: boolean }>(`select autopilot from ai_project_limits`))[0]!.autopilot,
    ).toBe(true);
    // the agent's log of the demo agent run: events of the known types only
    const evs = await q<{ type: string }>(`select type from ai_run_events`);
    expect(evs.length).toBeGreaterThan(0);
    for (const e of evs) expect(AI_RUN_EVENT_TYPES).toContain(e.type);
    expect((await q<{ enabled: boolean }>(`select enabled from ai_settings`))[0]!.enabled).toBe(
      true,
    );
    // the pack «Разработка»: its documents exist, hashes point at them
    const [pk] = await q<{ hashes: Record<string, string>; n: number }>(
      `select hashes, (select count(*)::int from docs_pages d where d.id::text = any(select jsonb_object_keys(p.hashes))) as n
       from ai_harness_packs p where pack_key = 'dev'`,
    );
    expect(Object.keys(pk!.hashes)).toHaveLength(13);
    expect(pk!.n).toBe(13);
    // the pack «Продажи» lives in its own project, inactive like «Разработка»
    const [sl] = await q<{
      hashes: Record<string, string>;
      n: number;
      active: boolean;
      pk: string;
    }>(
      `select hashes, active, pr.key as pk,
         (select count(*)::int from docs_pages d where d.id::text = any(select jsonb_object_keys(p.hashes))) as n
       from ai_harness_packs p join projects pr on pr.id = p.project_id where pack_key = 'sales'`,
    );
    expect(sl).toMatchObject({ pk: 'SLS', active: false });
    expect(sl!.n).toBe(Object.keys(sl!.hashes).length);
    expect(sl!.n).toBe(12);
  });

  it('--reset очищает всё кроме журнала миграций; тот же now — те же данные', async () => {
    const [{ n: migrations }] = (await q<{ n: number }>(
      `select count(*)::int as n from drizzle.__drizzle_migrations`,
    )) as [{ n: number }];
    await resetDemo(db, NOW); // the journal `changes` holds the _reset row of migration 0032 until the first reset
    const first = await snapshot();
    await resetDemo(db, NOW);
    expect(await snapshot()).toEqual(first);
    const [after] = await q<{ n: number }>(
      `select count(*)::int as n from drizzle.__drizzle_migrations`,
    );
    expect(after!.n).toBe(migrations);
  });
});
