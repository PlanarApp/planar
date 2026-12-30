import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import type { CommandPlan } from '../shared/index.js';

// PLNRAPP-932: the palette's command — a small safe plan at once with «Undo», else the preview; one batch via 'command'
const { call, mutateMany, toast } = vi.hoisted(() => ({
  call: vi.fn(),
  mutateMany: vi.fn(async () => {}),
  toast: vi.fn(),
}));
vi.mock('./api', () => ({ call }));
vi.mock('@planar/web/modules', async (orig) => ({
  ...(await orig<object>()),
  mutateMany,
  toast,
}));
const { cmd, runCommand, closeCommand } = await import('./command');
const { i18n } = await import('@planar/web/modules');
i18n.global.locale.value = 'ru';
const CommandHost = (await import('./CommandHost.vue')).default;

const upd = (id: string, dueDate: string) => ({ name: 'task.update', args: { id, dueDate } });
const plan = (over: Partial<CommandPlan> = {}): CommandPlan => ({
  summary: 'Перенести на пятницу',
  items: [
    {
      taskId: 't1',
      ref: 'P-1',
      title: 'Отчёт',
      changes: [{ field: 'dueDate', from: '2026-12-20', to: '2027-01-01' }],
    },
  ],
  mutations: [upd('t1', '2027-01-01')],
  undo: [upd('t1', '2026-12-20')],
  undoable: true,
  confirm: false,
  reasons: [],
  auto: true,
  question: null,
  unknown: [],
  ...over,
});
const req = { text: 'перенеси на пятницу', projectId: 'p1', selectedTaskIds: [] };

beforeEach(() => {
  call.mockReset();
  mutateMany.mockClear();
  toast.mockClear();
  closeCommand();
});
afterEach(() => closeCommand());

describe('команда из палитры', () => {
  it('мелкая безопасная — применяется сразу одной пачкой с пометкой via, «Отменить» откатывает пачку', async () => {
    call.mockResolvedValue({ plan: plan() });
    await runCommand(req);
    expect(call).toHaveBeenCalledWith(
      'POST',
      'commands/plan',
      expect.objectContaining({ text: req.text, projectId: 'p1', today: expect.any(String) }),
    );
    expect(cmd.req).toBeNull();
    expect(mutateMany).toHaveBeenCalledWith(
      [{ name: 'task.update', input: { id: 't1', dueDate: '2027-01-01' } }],
      { via: 'command' },
    );
    const [text, , action] = toast.mock.calls[0]!;
    expect(text).toBe('Перенести на пятницу');
    action.run();
    await flushPromises();
    expect(mutateMany).toHaveBeenLastCalledWith(
      [{ name: 'task.update', input: { id: 't1', dueDate: '2026-12-20' } }],
      { via: 'command' },
    );
  });

  it('опасная — предпросмотр каждого изменения, применение после второго нажатия; без отмены', async () => {
    call.mockResolvedValue({
      plan: plan({
        auto: false,
        confirm: true,
        reasons: ['delete'],
        undoable: false,
        undo: [],
        mutations: [{ name: 'task.delete', args: { id: 't1' } }],
        items: [
          {
            taskId: 't1',
            ref: 'P-1',
            title: 'Отчёт',
            changes: [{ field: 'deleted', from: null, to: null }],
          },
        ],
      }),
    });
    const w = mount(CommandHost, {
      attachTo: document.body,
      global: { plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru: {} } })] },
    });
    await runCommand(req);
    await flushPromises();
    const text = document.body.textContent!;
    expect(text).toContain('Будет изменено задач: 1');
    expect(text).toContain('P-1');
    expect(text).toContain('Удалить');
    expect(text).toContain('безвозвратно');
    expect(mutateMany).not.toHaveBeenCalled();
    const apply = () => document.querySelector<HTMLElement>('[data-testid="command-apply"]')!;
    apply().click();
    await flushPromises();
    expect(mutateMany).not.toHaveBeenCalled();
    expect(apply().textContent).toContain('Подтвердить: 1');
    apply().click();
    await flushPromises();
    expect(mutateMany).toHaveBeenCalledWith([{ name: 'task.delete', input: { id: 't1' } }], {
      via: 'command',
    });
    // no «Undo» for a deletion
    expect(toast.mock.calls[0]![2]).toBeUndefined();
    w.unmount();
  });

  it('вопрос модели и ошибка сервера — показываются, применять нечего', async () => {
    const w = mount(CommandHost, {
      attachTo: document.body,
      global: { plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru: {} } })] },
    });
    call.mockResolvedValue({
      plan: plan({ auto: false, items: [], mutations: [], undo: [], question: 'Какие задачи?' }),
    });
    await runCommand(req);
    await flushPromises();
    expect(document.body.textContent).toContain('Какие задачи?');
    expect(document.querySelector('[data-testid="command-apply"]')).toBeNull();
    call.mockRejectedValue(new Error('Не настроено подключение к ИИ'));
    await runCommand(req);
    await flushPromises();
    expect(document.body.textContent).toContain('Не настроено подключение к ИИ');
    w.unmount();
  });
});
