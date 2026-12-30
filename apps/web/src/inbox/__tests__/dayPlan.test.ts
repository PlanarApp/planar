// PLNRAPP-936: the day plan panel of «My day» — blocks, meetings, overload, pins by drag and ↑/↓, settings
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { createI18n } from 'vue-i18n';
import { TooltipProvider } from 'reka-ui';
import { h } from 'vue';
import en from '../../i18n/en';
import ru from '../../i18n/ru';
import { localToday } from '../../views/filter';

const mutate = vi.fn(async () => {});
const syncState = ref({ status: 'idle', pending: 0 });
vi.mock('../../sync', () => ({ mutate, syncState }));
const openTask = vi.fn();
vi.mock('../../views', () => ({ openTask }));

const DayPlan = (await import('../DayPlan.vue')).default;
const { columns } = await import('../dayPlan');

const i18n = createI18n({
  legacy: false,
  locale: 'ru',
  fallbackLocale: 'ru',
  messages: { ru, en },
});
const today = localToday();
const ref1 = (id: string, o: Record<string, unknown> = {}) => ({
  taskId: id,
  key: `PL-${id}`,
  title: `Задача ${id}`,
  priority: 0,
  dueDate: today,
  minutes: 60,
  estimated: true,
  ...o,
});
const PLAN = {
  date: today,
  timezone: 'UTC',
  workStart: '09:00',
  workEnd: '18:00',
  from: '09:00',
  defaultMinutes: 60,
  capacityMinutes: null,
  plannedMinutes: 120,
  freeMinutes: 360,
  calendar: { connected: true, host: 'calendar.google.com', error: null },
  busy: [{ start: '10:00', end: '11:00', title: 'Созвон' }],
  blocks: [
    { ...ref1('1'), start: '09:00', end: '10:00', pinned: false },
    { ...ref1('2', { estimated: false }), start: '11:00', end: '12:00', pinned: true },
  ],
  overflow: [{ ...ref1('3'), reason: 'time' }],
};
let calls: { method: string; url: string; body?: unknown }[] = [];
const json = (data: unknown) =>
  new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json' } });

enableAutoUnmount(afterEach);
beforeEach(() => {
  mutate.mockClear();
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url === '/api/v1/me/day-plan') return json(PLAN);
      const prefs = {
        workStart: '09:00',
        workEnd: '18:00',
        defaultMinutes: 60,
        calendar: { connected: true, host: 'calendar.google.com' },
      };
      return json(
        method === 'PUT'
          ? { ...prefs, ...(init?.body ? JSON.parse(String(init.body)) : {}) }
          : prefs,
      );
    }),
  );
});

const show = () =>
  mount(
    { render: () => h(TooltipProvider, null, () => h(DayPlan, { tasks: [] })) },
    {
      global: { plugins: [i18n] },
      attachTo: document.body,
    },
  );

describe('PLNRAPP-936 план дня', () => {
  it('блоки, встречи, оценка по умолчанию и перегруз с вариантами переноса', async () => {
    const w = show();
    await vi.waitFor(() => expect(w.findAll('[data-testid=day-plan-block]')).toHaveLength(2));
    expect(w.find('[data-testid=day-plan-summary]').text()).toContain('Запланировано 2 ч');
    expect(w.find('[data-testid=day-plan-busy]').text()).toContain('Созвон');
    expect(w.findAll('[data-testid=day-plan-default-estimate]')).toHaveLength(1);
    const over = w.find('[data-testid=day-plan-overflow]');
    expect(over.text()).toContain('Не помещается: 1');
    expect(over.text()).toContain('нет свободного времени');
    await over.findAll('[data-testid=day-plan-overflow-item] button')[1]!.trigger('click');
    expect(mutate).toHaveBeenCalledWith('task.update', { id: '3', dueDate: localToday(1) });
    await w.find('[data-testid=day-plan-all-tomorrow]').trigger('click');
    expect(mutate).toHaveBeenCalledTimes(2);
  });

  it('↑/↓ и перетаскивание закрепляют блок на новом времени; кнопка открепляет', async () => {
    const w = show();
    await vi.waitFor(() => expect(w.findAll('[data-testid=day-plan-block]')).toHaveLength(2));
    const [first, pinned] = w.findAll('[data-testid=day-plan-block]');
    await first!.trigger('keydown', { key: 'ArrowDown' });
    expect(mutate).toHaveBeenLastCalledWith('task.update', {
      id: '1',
      startDate: today,
      startTime: '09:15',
    });
    // the lane starts at 09:00, 1.2 px a minute: 180 px → 11:30
    const data = new Map([['text/plain', '1']]);
    const dataTransfer = { getData: (k: string) => data.get(k) ?? '', setData: () => {} };
    await w.find('[data-testid=day-plan-lane]').trigger('drop', { clientY: 180, dataTransfer });
    expect(mutate).toHaveBeenLastCalledWith('task.update', {
      id: '1',
      startDate: today,
      startTime: '11:30',
    });
    await pinned!.find('[data-testid=day-plan-pin]').trigger('click');
    expect(mutate).toHaveBeenLastCalledWith('task.update', { id: '2', startTime: null });
  });

  it('свои изменения: план перестраивается, когда они ушли на сервер', async () => {
    const tasks = ref<never[]>([]);
    mount(
      { render: () => h(TooltipProvider, null, () => h(DayPlan, { tasks: tasks.value })) },
      { global: { plugins: [i18n] } },
    );
    await vi.waitFor(() =>
      expect(calls.filter((c) => c.url === '/api/v1/me/day-plan')).toHaveLength(1),
    );
    syncState.value = { status: 'idle', pending: 1 };
    tasks.value = [{ id: 'x', dueDate: today } as never];
    await flushPromises();
    expect(calls.filter((c) => c.url === '/api/v1/me/day-plan')).toHaveLength(1);
    syncState.value = { status: 'idle', pending: 0 };
    await vi.waitFor(() =>
      expect(calls.filter((c) => c.url === '/api/v1/me/day-plan')).toHaveLength(2),
    );
  });

  it('настройки: рабочие часы, оценка по умолчанию и ICS-ссылка', async () => {
    const w = show();
    await vi.waitFor(() => expect(w.find('[data-testid=day-plan-prefs]').exists()).toBe(true));
    await w.find('[data-testid=day-plan-prefs]').trigger('click');
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid=day-plan-prefs-form]')).not.toBeNull(),
    );
    const inputs = [
      ...document.querySelectorAll<HTMLInputElement>('[data-testid=day-plan-prefs-form] input'),
    ];
    const set = (el: HTMLInputElement, v: string) => {
      el.value = v;
      el.dispatchEvent(new Event('input'));
    };
    set(inputs[0]!, '10:00');
    set(inputs[2]!, '30');
    set(inputs[3]!, 'webcal://calendar.google.com/x/basic.ics');
    document
      .querySelector<HTMLFormElement>('[data-testid=day-plan-prefs-form]')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({
      workStart: '10:00',
      workEnd: '18:00',
      defaultMinutes: 30,
      icsUrl: 'webcal://calendar.google.com/x/basic.ics',
    });
  });

  it('пересекающиеся блоки стоят рядом, остальные — во всю ширину', () => {
    expect(
      columns([
        { start: '09:00', end: '10:00' },
        { start: '09:30', end: '10:30' },
        { start: '10:00', end: '11:00' },
        { start: '11:00', end: '12:00' },
      ]),
    ).toEqual([
      { col: 0, cols: 2 },
      { col: 1, cols: 2 },
      { col: 0, cols: 2 },
      { col: 0, cols: 1 },
    ]);
  });
});
