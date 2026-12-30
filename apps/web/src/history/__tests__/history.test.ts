import 'fake-indexeddb/auto';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import { uuidv7, type Row } from '@planar/shared';
import en from '../../i18n/en';
import ru from '../../i18n/ru';
import { db } from '../../sync';
import type { TaskView } from '../../tasks';

const ops = vi.hoisted(() => ({
  updateTask: vi.fn(async () => {}),
  setAssignees: vi.fn(async () => {}),
  setLabels: vi.fn(async () => {}),
}));
vi.mock('../../tasks', async (orig) => ({ ...(await orig<object>()), ...ops }));

const { loadProjectPast, localProjectPast } = await import('../past');
const { checkAway, groupAway, awaySince, setAwayHours } = await import('../away');
const TaskHistory = (await import('../TaskHistory.vue')).default;
const { toasts } = await import('../../ui/toast');

const space = uuidv7();
const project = uuidv7();
const user = uuidv7();
const T0 = '2026-12-01T10:00:00.000Z';
const AT = '2026-12-10T12:00:00.000Z';
const task = (id: string, over: Partial<Row<'tasks'>> = {}): Row<'tasks'> =>
  ({
    id,
    spaceId: space,
    projectId: project,
    number: 1,
    parentId: null,
    statusId: 's-done',
    title: 'Стало',
    description: null,
    priority: 0,
    rank: 'b',
    dueDate: null,
    startDate: null,
    dueTime: null,
    startTime: null,
    dueRemindMin: null,
    createdBy: user,
    completedAt: null,
    fields: {},
    cycleId: null,
    archivedAt: null,
    archivedBy: null,
    commentsAssigned: 0,
    commentsResolved: 0,
    commentsOpenAssignees: [],
    createdAt: T0,
    updatedAt: T0,
    ...over,
  }) as Row<'tasks'>;
const act = (
  taskId: string,
  createdAt: string,
  kind: Row<'activity'>['kind'],
  changes: Record<string, unknown> = {},
  actorId = user,
): Row<'activity'> =>
  ({
    id: uuidv7(),
    spaceId: space,
    taskId,
    actorId,
    kind,
    changes,
    viaTokenId: null,
    createdAt,
  }) as Row<'activity'>;

const a = uuidv7();
const b = uuidv7();

beforeEach(async () => {
  await db.open();
  await Promise.all(db.tables.map((t) => t.clear()));
  await db.table('projects').put({ id: project, spaceId: space, key: 'PRJ', name: 'П', rank: 'a' });
  await db.table('tasks').bulkPut([task(a), task(b, { number: 2, title: 'Новая' })]);
  await db
    .table('taskAssignees')
    .put({ id: uuidv7(), spaceId: space, taskId: a, userId: user, createdAt: T0 });
  await db
    .table('activity')
    .bulkPut([
      act(a, '2026-12-11T00:00:00.000Z', 'updated', { title: ['Было', 'Стало'] }),
      act(a, '2026-12-11T01:00:00.000Z', 'assignee_added', { userId: user }),
      act(b, '2026-12-12T00:00:00.000Z', 'created'),
    ]);
});
afterEach(() => vi.unstubAllGlobals());

describe('машина времени: прошлое проекта (PLNRAPP-931)', () => {
  it('офлайн по реплике: заголовок и исполнители тогда, созданная позже задача скрыта', async () => {
    await db._meta.put({ key: 'bootstrapAt', value: T0 });
    const r = await localProjectPast(project, AT);
    expect('tasks' in r && r.local).toBe(true);
    const tasks = (r as { tasks: TaskView[] }).tasks;
    expect(tasks.map((x) => [x.key, x.title, x.assigneeIds])).toEqual([['PRJ-1', 'Было', []]]);
  });

  it('офлайн раньше начала локальной истории — понятная ошибка, не пустой проект', async () => {
    await db._meta.put({ key: 'bootstrapAt', value: '2026-12-20T00:00:00.000Z' });
    expect(await localProjectPast(project, AT)).toEqual({ error: 'offline' });
    await db._meta.delete('bootstrapAt');
    expect(await localProjectPast(project, AT)).toEqual({ error: 'offline' });
  });

  it('онлайн — ответ сервера; 400 — вне журнала; сеть недоступна — реплика', async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        data: {
          at: AT,
          from: T0,
          tasks: [{ ...task(a), title: 'С сервера', key: 'PRJ-1', assigneeIds: [], labelIds: [] }],
        },
      }),
    );
    vi.stubGlobal('fetch', fetch);
    const r = await loadProjectPast(project, AT);
    expect((r as { tasks: TaskView[] }).tasks[0]).toMatchObject({
      title: 'С сервера',
      key: 'PRJ-1',
    });
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toBe(
      `/api/v1/projects/${project}/history?at=${encodeURIComponent(AT)}`,
    );
    vi.stubGlobal('fetch', async () =>
      Response.json({ code: 'invalid_request', message: 'x' }, { status: 400 }),
    );
    expect(await loadProjectPast(project, AT)).toEqual({ error: 'range' });
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    await db._meta.put({ key: 'bootstrapAt', value: T0 });
    const off = await loadProjectPast(project, AT);
    expect((off as { tasks: TaskView[]; local: boolean }).local).toBe(true);
  });
});

describe('история задачи и «Вернуть как было»', () => {
  const view = (): TaskView => ({
    ...task(a, { createdAt: '2026-12-01T00:00:00.000Z' }),
    key: 'PRJ-1',
    assigneeIds: [user],
    labelIds: [],
    assignedComments: { total: 0, resolved: 0, assignedToMe: false },
  });

  it('показывает отличающиеся поля на момент и возвращает поле мутацией с отменой в тосте', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-30T00:00:00.000Z'), toFake: ['Date'] });
    const rows = await db.table('activity').toArray();
    vi.stubGlobal('fetch', async () => Response.json({ rows }));
    const { pastAt } = await import('../past');
    pastAt.value = AT;
    const w = mount(TaskHistory, {
      props: { task: view() },
      global: { plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru, en } })] },
    });
    await vi.waitFor(() => expect(w.find('[data-testid=task-history-title]').exists()).toBe(true));
    expect(w.get('[data-testid=task-history-title]').text()).toContain('Было');
    expect(w.find('[data-testid=task-history-assigneeIds]').exists()).toBe(true);
    await w.get('[data-testid=task-history-revert-title]').trigger('click');
    await flushPromises();
    expect(ops.updateTask).toHaveBeenCalledWith(a, { title: 'Было' }, false);
    // «Отменить» в тосте возвращает текущее значение
    const undo = toasts.value.at(-1)!.action!;
    undo.run();
    expect(ops.updateTask).toHaveBeenLastCalledWith(a, { title: 'Стало' }, false);
    await w.get('[data-testid=task-history-revert-assigneeIds]').trigger('click');
    await flushPromises();
    expect(ops.setAssignees).toHaveBeenCalledWith(a, []);
    // the slider moves the moment: after the changes — the same as now
    await w
      .get('[data-testid=task-history-slider]')
      .setValue(String(Date.parse('2026-12-20T00:00:00.000Z')));
    expect(w.find('[data-testid=task-history-same]').exists()).toBe(true);
    pastAt.value = null;
    vi.useRealTimers();
  });
});

describe('«Пока тебя не было»', () => {
  it('плашка — только после отсутствия дольше порога; 0 — выключено', () => {
    const now = Date.parse('2026-12-30T12:00:00.000Z');
    localStorage.clear();
    setAwayHours(8);
    awaySince.value = null;
    checkAway(now);
    expect(awaySince.value).toBeNull();
    checkAway(now + 2 * 3_600_000);
    expect(awaySince.value).toBeNull();
    checkAway(now + 12 * 3_600_000);
    expect(awaySince.value).toBe(new Date(now + 2 * 3_600_000).toISOString());
    awaySince.value = null;
    setAwayHours(0);
    checkAway(now + 100 * 3_600_000);
    expect(awaySince.value).toBeNull();
    setAwayHours(8);
  });

  it('группирует чужие изменения по задачам: создано, закрыто, переехало; свои не считаются', () => {
    const other = uuidv7();
    const since = '2026-12-10T00:00:00.000Z';
    const g = groupAway(
      [
        act(a, '2026-12-11T00:00:00.000Z', 'updated', { statusId: ['s-todo', 's-done'] }, other),
        act(b, '2026-12-11T01:00:00.000Z', 'created', {}, other),
        act(a, '2026-12-11T02:00:00.000Z', 'updated', { projectId: ['p1', 'p2'] }, other),
        act(b, '2026-12-11T03:00:00.000Z', 'updated', { title: ['x', 'y'] }, user),
        act(b, '2026-12-01T00:00:00.000Z', 'commented', {}, other),
      ],
      since,
      user,
      (id) => id === 's-done',
    );
    expect(g.map((x) => [x.taskId, x.events.map((e) => e.kind)])).toEqual([
      [a, ['closed', 'moved']],
      [b, ['created']],
    ]);
  });
});

describe('«Пока тебя не было»: плашка и проигрывание', () => {
  it('после долгого отсутствия — плашка с числом задач; «Показать» открывает проигрывание по задачам', async () => {
    const { DOMWrapper } = await import('@vue/test-utils');
    const AwayReplay = (await import('../AwayReplay.vue')).default;
    const other = uuidv7();
    await db.table('users').put({ id: other, login: 'eva', name: 'Ева' });
    await db
      .table('activity')
      .bulkPut([
        act(
          a,
          new Date(Date.now() - 3_600_000).toISOString(),
          'updated',
          { title: ['x', 'y'] },
          other,
        ),
        act(b, new Date(Date.now() - 1_800_000).toISOString(), 'created', {}, other),
      ]);
    localStorage.setItem('planar.lastSeen', String(Date.now() - 24 * 3_600_000));
    setAwayHours(8);
    const { TooltipProvider } = await import('reka-ui');
    const { defineComponent, h } = await import('vue');
    const w = mount(
      defineComponent({ render: () => h(TooltipProvider, null, () => h(AwayReplay)) }),
      {
        global: { plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru, en } })] },
        attachTo: document.body,
      },
    );
    await vi.waitFor(() => expect(w.find('[data-testid=away-banner]').exists()).toBe(true));
    expect(w.get('[data-testid=away-banner]').text()).toContain('изменены задачи: 2');
    await w.get('[data-testid=away-show]').trigger('click');
    const body = new DOMWrapper(document.body);
    await vi.waitFor(() => expect(body.find('[data-testid=away-summary]').exists()).toBe(true));
    expect(body.get('[data-testid=away-summary]').text()).toContain('создано: 1');
    expect(body.find(`[data-testid=away-task-${a}]`).exists()).toBe(true);
    expect(body.get(`[data-testid=away-task-${a}]`).text()).toContain('Ева');
    await body.get('[data-testid=away-next]').trigger('click');
    await vi.waitFor(() => expect(body.find(`[data-testid=away-task-${b}]`).exists()).toBe(true));
    expect(w.find('[data-testid=away-banner]').exists()).toBe(false);
    w.unmount();
  });
});
