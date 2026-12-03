import type { ViewOptions } from '../..';
import 'fake-indexeddb/auto';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import { domainMutators } from '@planar/shared';
import en from '../../../i18n/en';
import ru from '../../../i18n/ru';
import { i18n as appI18n } from '../../../i18n';
import { db, registerMutators, startSync, stopSync } from '../../../sync';
import { setLabels, type GroupBy } from '../../../tasks';
import { ids, reset, task, until } from '../../../tasks/__tests__/data';
import { resetBreakpoint } from '../../../ui';
import { openTask, useSelection } from '../..';
import View from '../View.vue';
import { localToday } from '../../filter';
import { applyMove, boardColumns, planMove } from '../plan';

vi.mock('../..', async (orig) => ({ ...(await orig<object>()), openTask: vi.fn() }));
// the card and its subtasks open a task through ../open directly
vi.mock('../../open', async (orig) => ({ ...(await orig<object>()), openTask: vi.fn() }));
const { openTask: openFromCard } = await import('../../open');

const i18n = createI18n({
  legacy: false,
  locale: 'ru',
  fallbackLocale: 'ru',
  messages: { ru, en },
});
const options = (groupBy: GroupBy = 'status') => ({
  groupBy,
  sortBy: 'rank' as const,
  sortDir: 'asc' as const,
  showSubtasks: false,
  fields: ['status', 'assignee', 'priority', 'dueDate', 'labels'] as ViewOptions['fields'],
});

beforeAll(() => registerMutators(domainMutators));
beforeEach(async () => {
  localStorage.clear();
  await stopSync();
  await reset();
  await startSync({
    userId: ids.ann,
    fetch: (() => Promise.reject(new TypeError('offline'))) as never,
  });
  await db._queue.clear();
});

const ctx = async () => ({
  statuses: await db.table('statuses').toArray(),
  members: (await db.table('users').toArray()).filter((u) => !u.deactivatedAt),
  labels: await db.table('labels').toArray(),
});
async function columnsOf(by: GroupBy) {
  const tasks = (await db.table('tasks').toArray()).map((t) => ({
    ...t,
    key: `PLN-${t.number}`,
    assigneeIds: [] as string[],
    labelIds: [] as string[],
  }));
  for (const a of await db.table('taskAssignees').toArray())
    tasks.find((t) => t.id === a.taskId)?.assigneeIds.push(a.userId);
  return boardColumns(tasks, by, await ctx());
}
const mountView = (by: GroupBy = 'status') =>
  mount(View, {
    props: { projectId: ids.project, options: options(by) },
    global: { plugins: [i18n] },
  });

describe('board:card', () => {
  it('board:card без меток, срока и исполнителей нижней строки нет', async () => {
    await db.table('tasks').put(task(1));
    const w = mountView();
    await until(() => w.find('article').exists());
    // строка ключа (всегда) и строка статуса с именем
    expect(w.get('article').element.children).toHaveLength(2);
    w.unmount();
    await db.table('tasks').put(task(1, { dueDate: '2026-12-24' }));
    const w2 = mountView();
    await until(() => w2.text().includes('24 дек'));
    expect(
      w2.findAll('article').find((a) => a.text().includes('24 дек'))!.element.children,
    ).toHaveLength(3);
  });
  it('board:card ключ — по настройке «Показывать ключ»; у подзадачи — строка родителя с его ключом', async () => {
    const p = task(1);
    await db.table('tasks').bulkPut([p, task(2, { parentId: p.id })]);
    const w = mount(View, {
      props: {
        projectId: ids.project,
        options: { ...options('status'), showSubtasks: true, showKey: true },
      },
      global: { plugins: [i18n] },
    });
    await until(() => w.findAll('article').length === 2);
    const card = w.findAll('article').find((a) => a.find('[data-testid=card-parent]').exists())!;
    expect(card.get('[data-testid=card-key]').text()).toBe('PLN-2');
    expect(card.get('[data-testid=card-parent]').text()).toContain('PLN-1');
    await w.setProps({ options: { ...options('status'), showSubtasks: true, showKey: false } });
    await until(() => !w.find('[data-testid=card-key]').exists());
    w.unmount();
  });
  it('board:card поля «Статус» и «ИИ» вида: выключены — иконок на карточке нет', async () => {
    await db.table('tasks').put(task(1));
    const w = mount(View, {
      props: { projectId: ids.project, options: { ...options('status'), fields: ['status'] } },
      global: { plugins: [i18n] },
    });
    await until(() => w.findAll('article').length === 1);
    expect(w.find('article [role=gridcell] button').exists()).toBe(true);
    await w.setProps({ options: { ...options('status'), fields: [] } });
    await until(() => !w.find('article [role=gridcell] button').exists());
    expect(w.find('[data-testid=card-ai]').exists()).toBe(false);
    w.unmount();
  });
  it('board:card метки — иконкой метки, с «Показать имена меток» — и названием; перенос названий', async () => {
    const t = task(1, { title: 'длинное название' });
    await db.table('tasks').put(t);
    await setLabels(t.id, [ids.bug]);
    const opts = (o: Partial<ViewOptions>) => ({
      ...options('status'),
      fields: ['status', 'labels', 'ai'] as ViewOptions['fields'],
      ...o,
    });
    const w = mount(View, {
      props: {
        projectId: ids.project,
        options: opts({ showLabelNames: false, wrapTitles: false }),
      },
      global: { plugins: [i18n] },
    });
    await until(() => w.find('[data-testid=card-tag]').exists());
    const tag = () => w.get('[data-testid=card-tag]');
    expect(tag().text()).toBe('');
    expect(tag().find('svg').exists()).toBe(true);
    const title = () => w.findAll('article p[role=gridcell]').at(0)!;
    expect(title().classes()).toContain('truncate');
    await w.setProps({ options: opts({ showLabelNames: true, wrapTitles: true }) });
    await until(() => tag().text() === 'bug');
    expect(title().classes()).toContain('break-words');
    w.unmount();
  });
  it('board:sort сортировка вида — внутри колонок; «rank» — ручной порядок', async () => {
    await db
      .table('tasks')
      .bulkPut([
        task(1, { rank: 'a1', priority: 3 }),
        task(2, { rank: 'a2', priority: 1 }),
        task(3, { rank: 'a3', priority: 2 }),
      ]);
    const w = mount(View, {
      props: { projectId: ids.project, options: options('status') },
      global: { plugins: [i18n] },
    });
    const order = () => w.findAll('article').map((a) => a.attributes('data-task'));
    await until(() => order().length === 3);
    expect(order()).toEqual(['PLN-1', 'PLN-2', 'PLN-3']);
    await w.setProps({ options: { ...options('status'), sortBy: 'priority' } });
    await until(() => order().join() === 'PLN-2,PLN-3,PLN-1');
    w.unmount();
  });
  it('board:subtasks клик по значку подзадач показывает их под карточкой, повторный — скрывает', async () => {
    const p = task(1);
    await db
      .table('tasks')
      .bulkPut([
        p,
        task(2, { parentId: p.id, title: 'первая', rank: 'a1' }),
        task(3, { parentId: p.id, title: 'вторая', rank: 'a2' }),
      ]);
    const w = mount(View, {
      props: { projectId: ids.project, options: options('status') },
      global: { plugins: [i18n] },
    });
    vi.mocked(openTask).mockClear();
    await until(() => w.find('[data-testid=row-children]').exists());
    const chip = w.get('[data-testid=row-children]');
    expect(chip.attributes('aria-expanded')).toBe('false');
    await chip.trigger('click');
    await until(() => w.findAll('[data-testid=card-subtasks] li').length === 2);
    expect(w.findAll('[data-testid=card-subtasks] li').map((x) => x.text())).toEqual([
      'первая',
      'вторая',
    ]);
    expect(vi.mocked(openTask)).not.toHaveBeenCalled();
    vi.mocked(openFromCard).mockClear();
    await w.get('[data-testid=card-subtasks] [data-task=PLN-3]').trigger('click');
    expect(vi.mocked(openFromCard)).toHaveBeenCalledWith('PLN-3');
    await w.get('[data-testid=row-children]').trigger('click');
    await until(() => !w.find('[data-testid=card-subtasks]').exists());
    w.unmount();
  });
});

describe('PLNRAPP-281 мобильная доска', () => {
  it('пока есть выбор, тап по карточке переключает выбор, без выбора — открывает', async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener() {} }) as never;
    resetBreakpoint();
    const sel = useSelection();
    sel.clear();
    vi.mocked(openTask).mockClear();
    const [t1, t2] = [task(1), task(2)];
    await db.table('tasks').bulkPut([t1, t2]);
    const w = mountView();
    await until(() => w.findAll('article').length === 2);
    const card = (n: string) => w.findAll('article').find((a) => a.text().includes(n))!;
    await card('t1').trigger('click');
    expect(openTask).toHaveBeenCalledTimes(1);
    expect(sel.selected.value.size).toBe(0);
    sel.toggle(t1.id);
    await card('t2').trigger('click');
    expect([...sel.selected.value].sort()).toEqual([t1.id, t2.id].sort());
    await card('t1').trigger('click');
    expect([...sel.selected.value]).toEqual([t2.id]);
    expect(openTask).toHaveBeenCalledTimes(1);
    sel.clear();
    w.unmount();
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {} }) as never;
    resetBreakpoint();
  });
});

describe('PLNRAPP-291 режим выделения на Доске', () => {
  const mountIn = () =>
    mount(View, {
      props: { projectId: ids.project, options: options('status') },
      attachTo: document.body,
      global: { plugins: [i18n] },
    });
  it('без вызова чекбоксов нет; Cmd-клик — режим, Shift-клик — диапазон в колонке, Esc и пустое место сбрасывают', async () => {
    const sel = useSelection();
    sel.clear();
    vi.mocked(openTask).mockClear();
    await db.table('tasks').bulkPut([1, 2, 3].map((n) => task(n, { rank: `a${n}` })));
    const w = mountIn();
    await until(() => w.findAll('article').length === 3);
    const card = (n: string) => w.findAll('article').find((a) => a.text().includes(n))!;
    expect(w.find('[data-testid=card-check]').exists()).toBe(false);
    expect(w.find('[data-testid=bulk-bar]').exists()).toBe(false);
    await card('t1').trigger('click', { metaKey: true });
    expect(w.findAll('[data-testid=card-check]')).toHaveLength(3);
    expect(w.find('[data-testid=bulk-bar]').exists()).toBe(true);
    await card('t3').trigger('click', { shiftKey: true });
    expect(sel.selected.value.size).toBe(3);
    expect(openTask).not.toHaveBeenCalled();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(sel.selected.value.size).toBe(0);
    await card('t2').trigger('click', { ctrlKey: true });
    expect(w.findAll('[data-testid=card-check]')).toHaveLength(3);
    await w.get('[role=group]').trigger('click');
    expect(sel.selected.value.size).toBe(0);
    await card('t2').trigger('click');
    expect(openTask).toHaveBeenCalledTimes(1);
    w.unmount();
  });
  it('пункт «Выбрать» в контекстном меню карточки', async () => {
    const sel = useSelection();
    sel.clear();
    await db.table('tasks').bulkPut([task(1), task(2)]);
    const w = mountIn();
    await until(() => w.findAll('article').length === 2);
    await w
      .findAll('article')
      .find((a) => a.text().includes('t2'))!
      .trigger('contextmenu');
    const item = await until(() =>
      [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find(
        (x) => x.textContent?.trim() === 'Выбрать',
      ),
    );
    item!.click();
    await until(() => sel.selected.value.size === 1);
    expect(w.findAll('[data-testid=card-check]')).toHaveLength(2);
    sel.clear();
    w.unmount();
  });
});

describe('board:columns', () => {
  it('board:columns по статусу — в порядке rank статусов, внутри по rank', async () => {
    await db.table('tasks').bulkPut([task(1, { rank: 'a2' }), task(2, { rank: 'a1' })]);
    const cols = await columnsOf('status');
    expect(cols.map((c) => c.key)).toEqual([ids.todo, ids.done]);
    expect(cols[0].tasks.map((t) => t.title)).toEqual(['t2', 't1']);
  });
  it('board:columns по исполнителю', async () => {
    const t = task(1);
    await db.table('tasks').put(t);
    await db.table('taskAssignees').put({ id: 'x', taskId: t.id, userId: ids.ann });
    const cols = await columnsOf('assignee');
    expect(cols.map((c) => c.key)).toEqual([ids.ann, 'none']);
  });
  it('board:columns по приоритету, DOM показывает заголовки и карточки', async () => {
    await db.table('tasks').bulkPut([task(1, { priority: 1 }), task(2, { priority: 3 })]);
    expect((await columnsOf('priority')).map((c) => c.key)).toEqual(['1', '2', '3', '4', '0']);
    const w = mountView('priority');
    await until(() => w.findAll('article').length === 2 || undefined);
    expect(w.findAll('section').map((s) => s.attributes('aria-label'))).toEqual(
      [1, 2, 3, 4, 0].map((p) => appI18n.global.t(`tasks.priority.${p}`)),
    );
  });
});

describe('board:move', () => {
  const setup = async () => {
    await db
      .table('tasks')
      .bulkPut([
        task(1, { rank: 'a1' }),
        task(2, { rank: 'a3' }),
        task(3, { rank: 'a5' }),
        task(4, { statusId: ids.done, rank: 'a2' }),
      ]);
    return columnsOf('status');
  };
  const byTitle = (cols: Awaited<ReturnType<typeof columnsOf>>, t: string) =>
    cols.flatMap((c) => c.tasks).find((x) => x.title === t)!;
  it('board:move внутри колонки — rank строго между соседями', async () => {
    const cols = await setup();
    const p = planMove(
      cols,
      'status',
      byTitle(cols, 't3').id,
      ids.todo,
      ids.todo,
      byTitle(cols, 't2').id,
    )!;
    expect(p).toMatchObject({ after: 'a1', before: 'a3' });
    expect(p.statusId).toBeUndefined();
    await applyMove(p);
    const r = (await db.table('tasks').get(p.id)).rank as string;
    expect(r > 'a1' && r < 'a3').toBe(true);
  });
  it('board:move между соседями с одинаковым rank — встаёт ровно туда, повторы переранжированы', async () => {
    await db
      .table('tasks')
      .bulkPut([
        task(1, { rank: 'a1' }),
        task(2, { rank: 'a2' }),
        task(3, { rank: 'a2' }),
        task(4, { rank: 'a2' }),
        task(5, { rank: 'a3' }),
        task(6, { rank: 'a4' }),
      ]);
    const cols = await columnsOf('status');
    const order = cols.find((c) => c.key === ids.todo)!.tasks.map((x) => x.title);
    // t6 — between the second and third of the equal ones
    const p = planMove(
      cols,
      'status',
      byTitle(cols, 't6').id,
      ids.todo,
      ids.todo,
      byTitle(cols, order[2]!).id,
    )!;
    await applyMove(p);
    const after = (await columnsOf('status'))
      .find((c) => c.key === ids.todo)!
      .tasks.map((x) => x.title);
    expect(after).toEqual([order[0], order[1], 't6', order[2], order[3], order[4]]);
  });
  it('polish: board:move на прежнее место — плана нет', async () => {
    const cols = await setup();
    const t = (n: string) => byTitle(cols, n).id;
    expect(planMove(cols, 'status', t('t2'), ids.todo, ids.todo, t('t3'))).toBeNull();
    expect(planMove(cols, 'status', t('t3'), ids.todo, ids.todo, null)).toBeNull();
    expect(planMove(cols, 'status', t('t2'), ids.todo, ids.todo, t('t2'))).toBeNull();
    expect(planMove(cols, 'status', t('t3'), ids.todo, ids.todo, t('t1'))).not.toBeNull();
  });
  it('board:move в конец колонки', async () => {
    const cols = await setup();
    const p = planMove(cols, 'status', byTitle(cols, 't1').id, ids.todo, ids.todo, null)!;
    expect(p).toMatchObject({ after: 'a5', before: null });
  });
  it('board:move в другой статус — statusId и применение двигает строку', async () => {
    const cols = await setup();
    const t1 = byTitle(cols, 't1');
    const p = planMove(cols, 'status', t1.id, ids.todo, ids.done, null)!;
    expect(p).toMatchObject({ statusId: ids.done, after: 'a2', before: null });
    await applyMove(p);
    const row = await db.table('tasks').get(t1.id);
    expect(row.statusId).toBe(ids.done);
    expect(row.rank > 'a2').toBe(true);
  });
  it('board:move в колонку другого исполнителя — снять и добавить', async () => {
    const t = task(1);
    await db.table('tasks').put(t);
    await db.table('taskAssignees').put({ id: 'x', taskId: t.id, userId: ids.ann });
    const cols = boardColumns(
      [
        {
          ...t,
          key: 'PLN-1',
          assigneeIds: [ids.ann],
          labelIds: [],
          assignedComments: { total: 0, resolved: 0, assignedToMe: false },
        },
      ],
      'assignee',
      {
        ...(await ctx()),
        members: [
          { id: ids.ann, name: 'Ann' },
          { id: ids.bob, name: 'Bob' },
        ] as never,
      },
    );
    const p = planMove(cols, 'assignee', t.id, ids.ann, ids.bob, null)!;
    expect(p.assign).toEqual([ids.bob]);
    expect(planMove(cols, 'assignee', t.id, ids.ann, 'none', null)!.assign).toEqual([]);
    await applyMove(p);
    const rows = await db.table('taskAssignees').where('taskId').equals(t.id).toArray();
    expect(rows.map((r) => r.userId)).toEqual([ids.bob]);
  });
  it('board:move между приоритетами меняет priority', async () => {
    await db.table('tasks').bulkPut([task(1, { priority: 1 }), task(2, { priority: 3 })]);
    const cols = await columnsOf('priority');
    const t = cols[0].tasks[0];
    expect(cols[0].key).toBe('1');
    const p = planMove(cols, 'priority', t.id, '1', '3', null)!;
    expect(p.priority).toBe(3);
    await applyMove(p);
    expect((await db.table('tasks').get(t.id)).priority).toBe(3);
  });
});

describe('board:move многозначные', () => {
  const multi = async (by: 'assignee' | 'label') => {
    const a = by === 'assignee' ? ids.ann : ids.bug;
    const b = by === 'assignee' ? ids.bob : 'l-b';
    const c = by === 'assignee' ? 'u-c' : 'l-c';
    const t = task(1);
    const view = {
      ...t,
      key: 'PLN-1',
      assigneeIds: [] as string[],
      labelIds: [] as string[],
      assignedComments: { total: 0, resolved: 0, assignedToMe: false },
    };
    view[by === 'assignee' ? 'assigneeIds' : 'labelIds'] = [a, b];
    const base = await ctx();
    const cols = boardColumns([view], by, {
      ...base,
      members: [a, b, c].map((id) => ({ id, name: id })) as never,
      labels: [a, b, c].map((id) => ({ id, name: id, color: null })) as never,
    });
    return { cols, t, a, b, c, field: by === 'assignee' ? 'assign' : 'labels' } as const;
  };
  it('board:move перестановка во второй колонке не меняет связи', async () => {
    const { cols, t, b, field } = await multi('assignee');
    expect(planMove(cols, 'assignee', t.id, b, b, null)?.[field]).toBeUndefined();
  });
  it('board:move из A в C снимает A и добавляет C, B остаётся', async () => {
    const { cols, t, a, b, c } = await multi('assignee');
    expect(planMove(cols, 'assignee', t.id, a, c, null)!.assign).toEqual([b, c]);
  });
  it('board:move то же для меток', async () => {
    const { cols, t, a, b, c } = await multi('label');
    expect(planMove(cols, 'label', t.id, b, c, null)!.labels).toEqual([a, c]);
    expect(planMove(cols, 'label', t.id, b, b, null)?.labels).toBeUndefined();
  });
});

describe('board:collapse', () => {
  it('board:collapse состояние сохраняется в localStorage и восстанавливается', async () => {
    await db.table('tasks').put(task(1));
    const w = mountView();
    await until(() => w.findAll('article').length === 1 || undefined);
    await w.get('[data-testid=collapse]').trigger('click');
    expect(JSON.parse(localStorage.getItem(`planar.board.${ids.project}.collapsed`)!)).toEqual([
      ids.todo,
    ]);
    expect(w.findAll('article')).toHaveLength(0);
    expect(mountView().findAll('article')).toHaveLength(0);
  });
});

describe('board:create', () => {
  it('board:create быстрое добавление создаёт задачу в колонке в конец', async () => {
    await db.table('tasks').put(task(1, { rank: 'a1' }));
    const w = mountView();
    await until(() => w.findAll('article').length === 1 || undefined);
    await w.get('[data-column] [data-testid=column-add]').trigger('click');
    await w.get('[data-column] form input').setValue('Новая');
    await w.get('[data-column] form').trigger('submit');
    await flushPromises();
    await until(() => w.findAll('article').length === 2 || undefined);
    const made = (await db.table('tasks').toArray()).find((t) => t.title === 'Новая');
    expect(made.statusId).toBe(ids.todo);
    expect(made.rank > 'a1').toBe(true);
  });
  it('PLNRAPP-922: срок из выбора дат; уход фокуса в выбор не закрывает форму', async () => {
    await db.table('tasks').put(task(1, { rank: 'a1' }));
    const w = mountView();
    await until(() => w.findAll('article').length === 1 || undefined);
    await w.get('[data-column] [data-testid=column-add]').trigger('click');
    await w.get('[data-column] form input').setValue('Со сроком');
    await w.get('[data-column] form [data-testid=task-dates]').trigger('click');
    await until(() => document.querySelector('[data-testid=day-options-tomorrow]') || undefined);
    await w.get('[data-column] form').trigger('focusout');
    await new Promise((r) => setTimeout(r));
    expect(w.find('[data-column] form').exists()).toBe(true);
    document.querySelector<HTMLElement>('[data-testid=day-options-tomorrow]')!.click();
    await flushPromises();
    await w.get('[data-column] form').trigger('submit');
    const made = await until(async () =>
      (await db.table('tasks').toArray()).find((t) => t.title === 'Со сроком'),
    );
    expect(made.dueDate).toBe(localToday(1));
    w.unmount();
  });
});

describe('board:virtual', () => {
  it('board:virtual колонка 5000 карточек — в DOM меньше 100', async () => {
    await db.table('tasks').bulkPut(Array.from({ length: 5000 }, (_, i) => task(i + 1)));
    const w = mountView();
    await until(() => w.findAll('article').length > 0 || undefined, 10000);
    expect(w.findAll('article').length).toBeLessThan(100);
  }, 30000);
});

describe('board:keys (PLNRAPP-163)', () => {
  it('board:keys ↑/↓ — в колонке, ←/→ — в соседнюю колонку, x, Enter, Escape', async () => {
    const { openTask } = await import('../..');
    const { useSelection } = await import('../../selection');
    vi.mocked(openTask).mockClear();
    useSelection().clear();
    await db
      .table('tasks')
      .bulkPut([
        task(1, { rank: 'a1' }),
        task(2, { rank: 'a2' }),
        task(3, { rank: 'a3', statusId: ids.done }),
      ]);
    const w = mountView();
    await until(() => w.findAll('article').length === 3);
    const board = w.get('[role=group][tabindex="0"]');
    const key = (k: string) => board.trigger('keydown', { key: k });
    const ringed = () =>
      w
        .findAll('article')
        .find((a) => a.classes().includes('ring-2'))
        ?.attributes('data-task');
    expect(ringed()).toBeUndefined();
    await key('j');
    expect(ringed()).toBe('PLN-1');
    await key('ArrowDown');
    expect(ringed()).toBe('PLN-2');
    await key('ArrowRight');
    expect(ringed()).toBe('PLN-3');
    await key('ArrowRight');
    expect(ringed()).toBe('PLN-3'); // no column to the right
    await key('ArrowLeft');
    expect(ringed()).toBe('PLN-1');
    await key('k');
    expect(ringed()).toBe('PLN-1');
    await key('x');
    const t1 = (await db.table('tasks').toArray()).find((x) => x.number === 1)!;
    expect(useSelection().selected.value.has(t1.id)).toBe(true);
    await key('Escape');
    expect(useSelection().selected.value.size).toBe(0);
    await key('Enter');
    expect(openTask).toHaveBeenCalledWith('PLN-1');
    // a card focused by Tab/click is the focused one; keys from it move on
    await w.findAll('article')[2].trigger('focusin');
    expect(ringed()).toBe('PLN-3');
    await w.findAll('article')[2].trigger('keydown', { key: 'ArrowLeft' });
    expect(ringed()).toBe('PLN-1');
    w.unmount();
  });
});
