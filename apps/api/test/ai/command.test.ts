import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { uuidv7 } from '@planar/shared';
import {
  commandContext,
  commandPrompt,
  planCommand,
  resolveIntent,
  type CommandIntent,
  type Interpret,
} from '@planar/module-ai/api';
import { aiConnections as C } from '@planar/module-ai/api/schema';
import { activity, tasks, users } from '../../src/db/schema.js';
import { createUser, loginCookie, ORIGIN } from '../auth.js';
import { db, getApp, useApp } from '../auth/harness.js';
import { services, taskArgs, world, type World } from '../sync/helpers.js';

useApp();

// 2026-12-30 — Wednesday
const TODAY = '2026-12-30';
let w: World;
let st: Record<string, string>;
let label: string;
let a: string; // tasks of the member
let b: string;
let other: string; // a task of the admin
let memberName: string;
let adminName: string;

const create = async (over: Record<string, unknown>) => {
  const args = taskArgs(w, over);
  await w.admin.ok('task.create', args);
  return args.id as string;
};
const ctxOf = (o: { userId?: string; projectId?: string | null; selected?: string[] } = {}) =>
  commandContext(db, {
    userId: o.userId ?? w.member.userId,
    text: '',
    projectId: o.projectId === undefined ? w.projectId : o.projectId,
    selectedTaskIds: o.selected,
    today: TODAY,
  });
const plan = async (intent: CommandIntent, o: Parameters<typeof ctxOf>[0] = {}) =>
  resolveIntent(db, await ctxOf(o), intent);
/** applies the plan as the client does: push with via 'command' */
const apply = async (userId: string, muts: { name: string; args: unknown }[]) => {
  const { results } = await services(db).push.push(userId, {
    clientId: uuidv7(),
    mutations: muts.map((m, i) => ({ id: i + 1, name: m.name, args: m.args, via: 'command' })),
  });
  return results;
};
const task = async (id: string) => (await db.select().from(tasks).where(eq(tasks.id, id)))[0]!;
const assignees = async (id: string) =>
  (
    await db.execute(sql`select user_id as u from task_assignees where task_id = ${id}::uuid`)
  ).rows.map((r) => r.u);

beforeAll(async () => {
  w = await world(db);
  await w.admin.ok('project.setModule', { projectId: w.projectId, moduleId: 'ai', enabled: true });
  const rows = (
    await db.execute(sql`select id, category from statuses where project_id = ${w.projectId}::uuid`)
  ).rows as { id: string; category: string }[];
  st = Object.fromEntries(rows.map((r) => [r.category, r.id]));
  label = uuidv7();
  await w.admin.ok('label.create', {
    id: label,
    projectId: w.projectId,
    name: 'Срочно',
    color: '#f00',
  });
  const name = async (id: string) =>
    (await db.select().from(users).where(eq(users.id, id)))[0]!.name;
  memberName = await name(w.member.userId);
  adminName = await name(w.admin.userId);
});

beforeEach(async () => {
  // the previous test's tasks leave the scope of commands (archived)
  await db.execute(sql`update tasks set archived_at = now() where archived_at is null`);
  const me = [{ id: uuidv7(), userId: w.member.userId }];
  a = await create({ title: 'Отчёт', dueDate: '2026-12-20', statusId: st.todo, assignees: me });
  b = await create({
    title: 'Счёт',
    dueDate: '2026-12-28',
    dueTime: '10:00',
    statusId: st.in_progress,
    assignees: [{ id: uuidv7(), userId: w.member.userId }],
  });
  // done — not overdue
  await create({
    title: 'Старое',
    dueDate: '2026-12-01',
    statusId: st.done,
    assignees: [{ id: uuidv7(), userId: w.member.userId }],
  });
  other = await create({
    title: 'Чужая',
    dueDate: '2026-12-01',
    statusId: st.todo,
    assignees: [{ id: uuidv7(), userId: w.admin.userId }],
  });
});

describe('команды: типовые фразы → план (PLNRAPP-932)', () => {
  it('«перенеси мои просроченные на пятницу» / "move my overdue tasks to Friday": фильтр + срок', async () => {
    for (const summary of ['Перенести мои просроченные на пятницу', 'Move my overdue to Friday']) {
      const p = await plan({
        summary,
        targets: { filter: { assignee: 'me', overdue: true } },
        set: { dueDate: summary.startsWith('M') ? 'Friday' : 'на пятницу' },
      });
      expect(p.items.map((i) => i.taskId).sort()).toEqual([a, b].sort());
      expect(p.items[0]!.changes).toEqual([
        { field: 'dueDate', from: expect.any(String), to: '2027-01-01' },
      ]);
      expect(p.mutations).toEqual(
        expect.arrayContaining([
          { name: 'task.update', args: { id: a, dueDate: '2027-01-01' } },
          { name: 'task.update', args: { id: b, dueDate: '2027-01-01' } },
        ]),
      );
      expect(p).toMatchObject({ confirm: false, auto: true, undoable: true, question: null });
      expect(p.undo).toEqual(
        expect.arrayContaining([
          { name: 'task.update', args: { id: a, dueDate: '2026-12-20' } },
          { name: 'task.update', args: { id: b, dueDate: '2026-12-28' } },
        ]),
      );
    }
  });

  it('«сдвинь выбранные на неделю позже» / "push the selected a week later": от текущего срока каждой задачи', async () => {
    const p = await plan(
      { summary: 'x', targets: { selected: true }, set: { dueDate: 'на неделю позже' } },
      { selected: [a, b] },
    );
    const due = Object.fromEntries(
      p.mutations.map((m) => [m.args.id as string, m.args.dueDate as string]),
    );
    expect(due).toEqual({ [a]: '2026-12-27', [b]: '2027-01-04' });
    // nothing named — the selection
    const q = await plan({ summary: 'x', set: { dueDate: 'a week later' } }, { selected: [a] });
    expect(q.mutations).toEqual([{ name: 'task.update', args: { id: a, dueDate: '2026-12-27' } }]);
  });

  it('«назначь на меня и поставь высокий приоритет и метку Срочно» — исполнители, приоритет, метки; отмена обратна', async () => {
    const p = await plan(
      {
        summary: 'x',
        targets: { refs: [], selected: true },
        set: {
          priority: 2,
          status: 'In Progress',
          assignees: { mode: 'set', users: [adminName] },
          labels: { mode: 'add', names: ['срочно'] },
        },
      },
      { selected: [a] },
    );
    expect(p.items[0]!.changes.map((x) => x.field)).toEqual([
      'status',
      'priority',
      'assignees',
      'labels',
    ]);
    expect(p.items[0]!.changes[2]).toEqual({ field: 'assignees', from: memberName, to: adminName });
    expect(await apply(w.member.userId, p.mutations)).toEqual(
      p.mutations.map((_, i) => ({ id: i + 1, ok: true })),
    );
    const t = await task(a);
    expect(t).toMatchObject({ priority: 2, statusId: st.in_progress });
    expect(await assignees(a)).toEqual([w.admin.userId]);
    // the history: the member's actions, marked «командой»
    const acts = await db.select().from(activity).where(eq(activity.taskId, a));
    const mine = acts.filter((x) => x.via === 'command');
    expect(mine.length).toBeGreaterThanOrEqual(4);
    expect(mine.every((x) => x.actorId === w.member.userId)).toBe(true);
    expect(acts.filter((x) => x.kind === 'created').every((x) => x.via === null)).toBe(true);
    // the undo brings everything back
    expect((await apply(w.member.userId, p.undo)).every((r) => r.ok)).toBe(true);
    expect(await task(a)).toMatchObject({ priority: 0, statusId: st.todo });
    expect(await assignees(a)).toEqual([w.member.userId]);
    expect(
      (await db.execute(sql`select 1 from task_labels where task_id = ${a}::uuid`)).rows,
    ).toHaveLength(0);
  });

  it('«создай задачу «Позвонить клиенту» на завтра, назначь Ивана» / "create a task": создание с полями', async () => {
    const p = await plan({
      summary: 'x',
      create: [
        {
          title: 'Позвонить клиенту',
          dueDate: 'завтра',
          assignees: [adminName],
          priority: 1,
          labels: ['Срочно'],
        },
        { title: 'Call the client', dueDate: 'tomorrow', status: 'Backlog' },
      ],
    });
    expect(p.items).toHaveLength(2);
    expect(p.mutations[0]).toMatchObject({
      name: 'task.create',
      args: {
        projectId: w.projectId,
        statusId: st.todo,
        title: 'Позвонить клиенту',
        dueDate: '2026-12-31',
        priority: 1,
        assignees: [{ userId: w.admin.userId }],
        labels: [{ labelId: label }],
      },
    });
    expect(p.mutations[1]!.args).toMatchObject({ statusId: st.backlog, dueDate: '2026-12-31' });
    // ranks of one status grow
    expect(p.undo.map((m) => m.name)).toEqual(['task.archive', 'task.archive']);
    expect((await apply(w.member.userId, p.mutations)).every((r) => r.ok)).toBe(true);
    const made = await task(p.items[0]!.taskId);
    expect(made).toMatchObject({ title: 'Позвонить клиенту', createdBy: w.member.userId });
    expect((await apply(w.member.userId, p.undo)).every((r) => r.ok)).toBe(true);
    expect((await task(p.items[0]!.taskId)).archivedAt).not.toBeNull();
  });

  it('«разбей задачу на подзадачи» / "split into subtasks": подзадачи цели', async () => {
    const p = await plan(
      {
        summary: 'x',
        targets: { selected: true },
        create: [
          { title: 'Собрать данные', parent: 'target' },
          { title: 'Write it up', parent: 'target' },
        ],
      },
      { selected: [a] },
    );
    expect(p.mutations.map((m) => [m.name, m.args.parentId, m.args.title])).toEqual([
      ['task.create', a, 'Собрать данные'],
      ['task.create', a, 'Write it up'],
    ]);
    expect(p.mutations[0]!.args.rank! < p.mutations[1]!.args.rank!).toBe(true);
    expect(p.items[0]!.changes).toContainEqual({ field: 'parent', from: null, to: 'Отчёт' });
    expect((await apply(w.member.userId, p.mutations)).every((r) => r.ok)).toBe(true);
  });

  it('перенос между проектами: статус того же имени в новом проекте; отмена возвращает', async () => {
    const p2 = uuidv7();
    await w.admin.ok('project.create', {
      id: p2,
      spaceId: w.spaceId,
      name: 'Второй',
      key: `S${Date.now() % 100000}`,
      rank: 'a1',
    });
    await w.admin.ok('project.setModule', { projectId: p2, moduleId: 'ai', enabled: true });
    const p = await plan(
      { summary: 'x', targets: { selected: true }, set: { project: 'второй', status: 'Done' } },
      { selected: [a] },
    );
    const done2 = (
      await db.execute(
        sql`select id from statuses where project_id = ${p2}::uuid and category = 'done'`,
      )
    ).rows[0]!.id;
    expect(p.mutations).toEqual([
      { name: 'task.update', args: { id: a, projectId: p2, statusId: done2 } },
    ]);
    expect(p.undo).toEqual([
      { name: 'task.update', args: { id: a, projectId: w.projectId, statusId: st.todo } },
    ]);
    expect((await apply(w.member.userId, p.mutations)).every((r) => r.ok)).toBe(true);
    expect((await apply(w.member.userId, p.undo)).every((r) => r.ok)).toBe(true);
    expect(await task(a)).toMatchObject({ projectId: w.projectId, statusId: st.todo });
  });

  it('очистка срока снимает и время; отмена возвращает оба', async () => {
    const p = await plan(
      { summary: 'x', targets: { selected: true }, set: { dueDate: 'без срока' } },
      { selected: [b] },
    );
    expect(p.undo).toEqual([
      {
        name: 'task.update',
        args: { id: b, dueDate: '2026-12-28', dueTime: '10:00', dueRemindMin: null },
      },
    ]);
  });
});

describe('команды: подтверждение, права, непонятное', () => {
  it('удаление и архив требуют подтверждения; удаление — только админу проекта', async () => {
    const del = { summary: 'x', targets: { filter: { overdue: true } }, remove: 'delete' } as const;
    // the member is not an admin: nothing to delete
    const m = await plan(del);
    expect(m.items).toHaveLength(0);
    const ad = await plan(del, { userId: w.admin.userId });
    expect(ad.items.map((i) => i.taskId).sort()).toEqual([a, b, other].sort());
    expect(ad).toMatchObject({
      confirm: true,
      reasons: ['delete'],
      undoable: false,
      undo: [],
      auto: false,
    });
    const arc = await plan({ ...del, remove: 'archive' });
    expect(arc).toMatchObject({
      confirm: true,
      reasons: ['archive'],
      undoable: false,
      auto: false,
    });
    const arcAdmin = await plan({ ...del, remove: 'archive' }, { userId: w.admin.userId });
    expect(arcAdmin.undoable).toBe(true);
    expect(arcAdmin.undo.every((u) => u.name === 'task.restore')).toBe(true);
  });

  it('больше 3 задач — предпросмотр, больше 20 — подтверждение', async () => {
    for (let i = 0; i < 20; i++) await create({ title: `N${i}`, statusId: st.todo });
    const all = await plan({
      summary: 'x',
      targets: { filter: { open: true } },
      set: { priority: 3 },
    });
    expect(all.items.length).toBe(23);
    expect(all).toMatchObject({ confirm: true, reasons: ['many'], auto: false });
    const some = await plan({
      summary: 'x',
      targets: { filter: { text: 'N1' } },
      set: { priority: 3 },
    });
    expect(some.items.length).toBe(11); // N1, N10…N19
    expect(some).toMatchObject({ confirm: false, auto: false });
  });

  it('гость и чужой не меняют ничего; модуль ИИ выключен в проекте — задачи не видны', async () => {
    const intent = {
      summary: 'x',
      targets: { filter: { allProjects: true } },
      set: { priority: 1 },
    };
    expect((await plan(intent, { userId: w.guest.userId })).items).toHaveLength(0);
    expect((await plan(intent, { userId: w.outsider.userId, projectId: null })).items).toHaveLength(
      0,
    );
    await w.admin.ok('project.setModule', {
      projectId: w.projectId,
      moduleId: 'ai',
      enabled: false,
    });
    try {
      expect((await plan(intent, { projectId: null })).items).toHaveLength(0);
    } finally {
      await w.admin.ok('project.setModule', {
        projectId: w.projectId,
        moduleId: 'ai',
        enabled: true,
      });
    }
  });

  it('непонятная команда — вопрос, ничего не применяется; незнакомые имена — в unknown', async () => {
    const p = await plan({
      summary: 'Не понял',
      unclear: true,
      question: 'Какие задачи?',
      targets: { filter: { overdue: true } },
      set: { priority: 1 },
    });
    expect(p).toMatchObject({
      items: [],
      mutations: [],
      question: 'Какие задачи?',
      confirm: true,
      reasons: ['unclear'],
    });
    const u = await plan(
      {
        summary: 'x',
        targets: { selected: true },
        set: { status: 'Нет такого', dueDate: 'когда-нибудь' },
      },
      { selected: [a] },
    );
    expect(u.items).toHaveLength(0);
    expect(u.unknown).toEqual(['Нет такого', 'когда-нибудь']);
    // «User» fits several people — ambiguous, nobody is picked
    const amb = await plan(
      {
        summary: 'x',
        targets: { selected: true },
        set: { assignees: { mode: 'set', users: ['User'] } },
      },
      { selected: [a] },
    );
    expect(amb.unknown).toEqual(['User']);
    expect(amb.items).toHaveLength(0);
    // a change without a target and without a selection — unclear
    const none = await plan({ summary: 'x', set: { priority: 1 } });
    expect(none).toMatchObject({ items: [], confirm: true, reasons: ['unclear'] });
  });

  it('контекст модели: «я», проект, статусы, метки, люди, выбранные задачи', async () => {
    const ctx = await ctxOf({ selected: [a] });
    const { prompt } = commandPrompt(ctx, 'перенеси мои просроченные на пятницу');
    expect(prompt).toContain('Today: 2026-12-30 (Wednesday)');
    expect(prompt).toContain(`Me: ${memberName}`);
    expect(prompt).toContain('In Progress [in_progress]');
    expect(prompt).toContain('Labels: Срочно');
    expect(prompt).toContain(adminName);
    expect(prompt).toContain('«Отчёт»');
    expect(prompt).toContain('Command: перенеси мои просроченные на пятницу');
  });

  it('planCommand: модель — подменяемый шаг', async () => {
    const interpret: Interpret = async () => ({
      intent: {
        summary: 's',
        targets: { filter: { assignee: 'me', overdue: true } },
        set: { priority: 1 },
      },
      usage: { inputTokens: 1, outputTokens: 1, cost: null },
    });
    const r = await planCommand(
      db,
      { userId: w.member.userId, text: 't', projectId: w.projectId, today: TODAY },
      interpret,
    );
    expect(r.plan.items).toHaveLength(2);
  });
});

describe('захват с телефона: режим capture (PLNRAPP-934)', () => {
  const interpretOf =
    (intent: CommandIntent): Interpret =>
    async () => ({ intent, usage: { inputTokens: 1, outputTokens: 1, cost: null } });

  it('только новые задачи в выбранном проекте: изменения, удаление, цели и подзадачи цели отброшены', async () => {
    const r = await planCommand(
      db,
      {
        userId: w.member.userId,
        text: 'купить домен, позвонить Ивану',
        projectId: w.projectId,
        today: TODAY,
        mode: 'capture',
      },
      interpretOf({
        summary: 'Две задачи',
        targets: { filter: { assignee: 'me' } },
        set: { priority: 1 },
        remove: 'delete',
        create: [
          {
            title: 'Купить домен',
            description: 'planar.example\nhttps://example.com/domains',
            dueDate: 'завтра',
            assignees: ['me'],
            parent: 'target',
            project: 'Чужой проект',
          },
          { title: 'Позвонить Ивану' },
        ],
      }),
    );
    const p = r.plan;
    expect(p.items.map((i) => i.title)).toEqual(['Купить домен', 'Позвонить Ивану']);
    expect(p.mutations.map((m) => m.name)).toEqual(['task.create', 'task.create']);
    const first = p.mutations[0]!.args;
    expect(first.projectId).toBe(w.projectId);
    expect(first.parentId).toBeUndefined();
    expect(first.dueDate).toBe('2026-12-31');
    expect(first.description).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'planar.example' }] },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'https://example.com/domains' }],
        },
      ],
    });
    expect(p.items[0]!.changes).toContainEqual({
      field: 'description',
      from: null,
      to: 'planar.example\nhttps://example.com/domains',
    });
    expect(p.unknown).toEqual([]);
    // the plan applies as the palette's does: the task with its description
    const res = await apply(w.member.userId, p.mutations);
    expect(res.every((x) => x.ok)).toBe(true);
    const t = await task(first.id as string);
    expect(t.title).toBe('Купить домен');
    expect(t.description).toEqual(first.description);
    expect(await assignees(t.id)).toEqual([w.member.userId]);
  });

  it('промпт захвата: правила заметки и «Note:»; у команды их нет', async () => {
    const ctx = await ctxOf();
    const cap = commandPrompt(ctx, 'баг: падает вход', 'capture');
    expect(cap.system).toContain('captured from the phone');
    expect(cap.prompt).toContain('Note: баг: падает вход');
    const cmd = commandPrompt(ctx, 'x');
    expect(cmd.system).not.toContain('captured from the phone');
    expect(cmd.prompt).toContain('Command: x');
  });
});

describe('команды: POST /api/ai/commands/plan', () => {
  const KEY = randomBytes(32).toString('base64');
  let srv: http.Server;
  let base: string;
  let answer: unknown;
  let lastPrompt = '';
  const cookies: Record<string, string> = {};
  const call = (who: string, body: unknown) =>
    getApp()
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: 'POST',
        url: '/api/ai/commands/plan',
        payload: body as object,
        headers: { cookie: cookies[who]!, origin: ORIGIN },
      });

  beforeAll(async () => {
    process.env.PLANAR_SECRET_KEY = KEY;
    cookies.root = await loginCookie(db, (await createUser(db, { role: 'admin' })).id);
    cookies.member = await loginCookie(db, w.member.userId);
    cookies.outsider = await loginCookie(db, w.outsider.userId);
    srv = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (x) => (raw += x));
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : {};
        lastPrompt = JSON.stringify(body.messages ?? body);
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            id: 'c1',
            object: 'chat.completion',
            created: 1,
            model: 'fake',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: JSON.stringify(answer) },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
          }),
        );
      });
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    process.env.WEBHOOKS_ALLOW_HOSTS = '127.0.0.1';
  });
  afterAll(() => {
    delete process.env.WEBHOOKS_ALLOW_HOSTS;
    srv.close();
  });

  it('без подключения — 409; чужой проект — 404; с подключением — план и расход в ai_runs', async () => {
    await db.delete(C);
    expect((await call('member', { text: 'x', projectId: w.projectId })).statusCode).toBe(409);
    const put = await getApp()
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: 'PUT',
        url: '/api/ai/connections',
        payload: {
          scope: 'workspace',
          provider: 'openai-compatible',
          baseUrl: base,
          apiKey: 'sk-x',
          model: 'fake-1',
          priceIn: 1,
          priceOut: 1,
        },
        headers: { cookie: cookies.root!, origin: ORIGIN },
      });
    expect(put.statusCode).toBe(200);
    expect((await call('outsider', { text: 'x', projectId: w.projectId })).statusCode).toBe(404);
    expect((await call('member', { text: '' })).statusCode).toBe(400);
    answer = {
      summary: 'Перенести мои просроченные на пятницу',
      targets: { filter: { assignee: 'me', overdue: true } },
      set: { dueDate: 'на пятницу' },
    };
    const r = await call('member', {
      text: 'перенеси мои просроченные на пятницу',
      projectId: w.projectId,
      today: TODAY,
    });
    expect(r.statusCode).toBe(200);
    const p = r.json().plan;
    expect(p.items).toHaveLength(2);
    expect(p.summary).toBe('Перенести мои просроченные на пятницу');
    expect(lastPrompt).toContain('перенеси мои просроченные на пятницу');
    const run = (
      await db.execute(
        sql`select kind, state, input_tokens as i, output_tokens as o, project_id as p from ai_runs where kind = 'command'`,
      )
    ).rows;
    expect(run).toEqual([{ kind: 'command', state: 'done', i: 100, o: 50, p: w.projectId }]);
  });

  it('захват: без проекта — 400; с проектом — только создание, расход «захват» в ai_runs', async () => {
    expect((await call('member', { text: 'x', mode: 'capture' })).statusCode).toBe(400);
    answer = {
      summary: 'Задача из заметки',
      set: { priority: 1 },
      targets: { filter: { assignee: 'me' } },
      create: [{ title: 'Починить вход', description: 'Скриншот приложен' }],
    };
    const r = await call('member', {
      text: 'не работает вход на телефоне',
      projectId: w.projectId,
      mode: 'capture',
      today: TODAY,
    });
    expect(r.statusCode).toBe(200);
    const p = r.json().plan;
    expect(p.mutations.map((m: { name: string }) => m.name)).toEqual(['task.create']);
    expect(lastPrompt).toContain('captured from the phone');
    const log = (
      await db.execute(
        sql`select log from ai_runs where kind = 'command' order by started_at desc limit 1`,
      )
    ).rows[0]!.log as string;
    expect(log.startsWith('захват')).toBe(true);
  });

  it('модуль выключен в проекте — 403', async () => {
    await w.admin.ok('project.setModule', {
      projectId: w.projectId,
      moduleId: 'ai',
      enabled: false,
    });
    try {
      const r = await call('member', { text: 'x', projectId: w.projectId });
      expect(r.statusCode).toBe(403);
    } finally {
      await w.admin.ok('project.setModule', {
        projectId: w.projectId,
        moduleId: 'ai',
        enabled: true,
      });
    }
  });
});
