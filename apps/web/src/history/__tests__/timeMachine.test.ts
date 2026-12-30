import 'fake-indexeddb/auto';
import { mount } from '@vue/test-utils';
import { defineComponent, h, shallowRef } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from 'reka-ui';
import { createI18n } from 'vue-i18n';
import { uuidv7 } from '@planar/shared';
import en from '../../i18n/en';
import ru from '../../i18n/ru';
import { db } from '../../sync';
import { resetBreakpoint } from '../../ui';
import type { TaskView } from '../../tasks';

// PLNRAPP-931: the time machine of the project screen — the bar, the past tasks in the view, read-only, «Сейчас»
const { router } = vi.hoisted(() => ({ router: { current: undefined as never } }));
vi.mock('../../router', async () => {
  const vr = await import('vue-router');
  const stub = { template: '<div />' };
  const r = vr.createRouter({
    history: vr.createMemoryHistory(),
    routes: [
      { path: '/p/:projectId/:view?', name: 'project', component: stub },
      { path: '/t/:key', name: 'task', component: stub },
    ],
  });
  router.current = r as never;
  return { router: r };
});
const live = [{ id: 'live', key: 'PRJ-1', title: 'Сейчас' }] as unknown as TaskView[];
const clicks = vi.fn();
const stubView = (id: string) => async () => {
  const { withPast } = await import('../past');
  return {
    __esModule: true,
    default: defineComponent({
      props: ['projectId', 'options'],
      setup() {
        const tasks = withPast(shallowRef(live));
        return () =>
          h(
            'div',
            { 'data-testid': 'view', 'data-id': id },
            tasks.value === undefined
              ? 'loading'
              : tasks.value.map((t) =>
                  h(
                    'button',
                    { 'data-task': t.key, class: 'task', onClick: () => clicks(t.key) },
                    t.title,
                  ),
                ),
          );
      },
    }),
  };
};
vi.mock('../../views/open', async (orig) => ({
  ...(await orig<typeof import('../../views/open')>()),
  viewLoaders: () => ({
    '../views/list/View.vue': stubView('list'),
    '../views/board/View.vue': stubView('board'),
    '../views/table/View.vue': stubView('table'),
  }),
}));

const ProjectScreen = (await import('../../screens/ProjectScreen.vue')).default;
const { pastAt } = await import('../past');
const r = router.current as import('vue-router').Router;
const project = uuidv7();

const mountScreen = () =>
  mount(defineComponent({ render: () => h(TooltipProvider, null, () => h(ProjectScreen)) }), {
    global: {
      plugins: [r, createI18n({ legacy: false, locale: 'ru', messages: { ru, en } })],
    },
    attachTo: document.body,
  });

beforeEach(async () => {
  resetBreakpoint();
  window.matchMedia = vi.fn().mockImplementation(() => ({
    matches: false,
    addEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  localStorage.clear();
  clicks.mockClear();
  await db.open();
  await Promise.all(db.tables.map((t) => t.clear()));
  await db.table('projects').put({
    id: project,
    spaceId: uuidv7(),
    name: 'Проект',
    key: 'PRJ',
    rank: 'a0',
  });
  await r.push(`/p/${project}`);
});
afterEach(() => {
  vi.unstubAllGlobals();
  pastAt.value = null;
});

describe('машина времени на экране проекта (PLNRAPP-931)', () => {
  it('кнопка открывает полосу прошлого: задачи на момент, клики по виду не доходят, «Сейчас» возвращает', async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        data: { at: '', from: '', tasks: [{ id: 'old', key: 'PRJ-1', title: 'Тогда' }] },
      }),
    );
    vi.stubGlobal('fetch', fetch);
    const w = mountScreen();
    await vi.waitFor(() => expect(w.find('.task').exists()).toBe(true));
    expect(w.get('.task').text()).toBe('Сейчас');
    await w.get('[data-testid=time-toggle]').trigger('click');
    await vi.waitFor(() => expect(w.find('[data-testid=time-bar]').exists()).toBe(true));
    expect(w.get('[data-testid=time-bar]').text()).toContain('только чтение');
    await vi.waitFor(() => expect(w.get('.task').text()).toBe('Тогда'));
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toContain(
      `/api/v1/projects/${project}/history?at=`,
    );
    // read-only: the view's own handlers get nothing; a click on a task opens it
    await w.get('.task').trigger('click');
    expect(clicks).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(r.currentRoute.value.query.task).toBe('PRJ-1'));
    // a moment picked by date
    await w.get('[data-testid=time-input]').setValue('2026-12-29T09:30');
    await w.get('[data-testid=time-input]').trigger('change');
    expect(pastAt.value).toBe(new Date('2026-12-29T09:30').toISOString());
    await w.get('[data-testid=time-now]').trigger('click');
    await vi.waitFor(() => expect(w.find('[data-testid=time-bar]').exists()).toBe(false));
    expect(w.get('.task').text()).toBe('Сейчас');
    await w.get('.task').trigger('click');
    expect(clicks).toHaveBeenCalledWith('PRJ-1');
    w.unmount();
  });

  it('офлайн без локальной истории — сообщение вместо вида; в Таблице кнопки нет', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    const w = mountScreen();
    await vi.waitFor(() => expect(w.find('[data-testid=time-toggle]').exists()).toBe(true));
    await w.get('[data-testid=time-toggle]').trigger('click');
    await vi.waitFor(() => expect(w.find('[data-testid=time-error]').exists()).toBe(true));
    expect(w.get('[data-testid=time-error]').text()).toContain('Офлайн');
    await r.push(`/p/${project}/table`);
    await vi.waitFor(() => expect(w.find('[data-testid=time-toggle]').exists()).toBe(false));
    expect(pastAt.value).toBeNull();
    w.unmount();
  });
});
