import 'fake-indexeddb/auto';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { TooltipProvider } from 'reka-ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import en from '../../i18n/en';
import ru from '../../i18n/ru';
import { ids, reset } from '../../tasks/__tests__/data';

// PLNRAPP-934: the capture screen — what came from «Поделиться» → the preview, edited → one batch; offline → the queue
const m = vi.hoisted(() => ({
  api: vi.fn(),
  upload: vi.fn(),
  mutateMany: vi.fn(),
  router: { current: undefined as never },
}));
vi.mock('../../router', async () => {
  const vr = await import('vue-router');
  const stub = { template: '<div />' };
  const r = vr.createRouter({
    history: vr.createMemoryHistory(),
    routes: [
      { path: '/capture', component: stub },
      { path: '/t/:key', component: stub },
      { path: '/p/:id', component: stub },
    ],
  });
  m.router.current = r as never;
  return { router: r };
});
vi.mock('../../api/http', async (orig) => ({
  ...(await orig<typeof import('../../api/http')>()),
  api: m.api,
}));
vi.mock('../../api/files', () => ({ uploadFile: m.upload }));
vi.mock('../../modules/registry', async (orig) => ({
  ...(await orig<typeof import('../../modules/registry')>()),
  enabledForProject: () => true,
}));
vi.mock('../../sync', async (orig) => ({
  ...(await orig<typeof import('../../sync')>()),
  mutateMany: m.mutateMany,
}));

const q = await import('../queue');
const Screen = (await import('../../screens/CaptureScreen.vue')).default;
const router = () => m.router.current as unknown as import('vue-router').Router;

const plan = {
  summary: 'Задача из заметки',
  question: null,
  unknown: [],
  items: [
    {
      taskId: 't1',
      title: 'Починить вход',
      changes: [
        { field: 'created', from: null, to: 'P' },
        { field: 'status', from: null, to: 'Todo' },
        { field: 'description', from: null, to: 'https://x.example' },
      ],
    },
  ],
  mutations: [
    {
      name: 'task.create',
      args: {
        id: 't1',
        projectId: ids.project,
        statusId: ids.todo,
        title: 'Починить вход',
        rank: 'a0',
      },
    },
  ],
};

let w: ReturnType<typeof mount>;
const $ = (s: string) => w.find(`[data-testid=${s}]`);
async function open(path: string) {
  await router().push(path);
  w = mount(defineComponent({ render: () => h(TooltipProvider, null, () => h(Screen)) }), {
    attachTo: document.body,
    global: {
      plugins: [router(), createI18n({ legacy: false, locale: 'ru', messages: { ru, en } })],
    },
  });
  await vi.waitFor(() => expect($('capture-parse').exists()).toBe(true));
  await flushPromises();
}
beforeEach(async () => {
  await reset();
  for (const x of await q.listCaptures()) await q.deleteCapture(x.id);
  m.api.mockReset();
  m.upload.mockReset();
  m.mutateMany.mockReset();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});
afterEach(() => {
  w?.unmount();
  vi.restoreAllMocks();
});

describe('экран захвата (PLNRAPP-934)', () => {
  it('из «Поделиться»: текст в поле, разбор слоем команд, правка названия, создание одной пачкой; очередь пуста', async () => {
    await q.putCapture({
      id: 's1',
      createdAt: 1,
      text: 'не работает вход https://x.example',
      files: [],
      source: 'share',
    });
    m.api.mockResolvedValue({ plan });
    await open('/capture?shared=s1');
    await vi.waitFor(() =>
      expect(($('capture-text').element as HTMLTextAreaElement).value).toBe(
        'не работает вход https://x.example',
      ),
    );
    await vi.waitFor(() => expect(router().currentRoute.value.fullPath).toBe('/capture'));
    await $('capture-parse').trigger('click');
    await vi.waitFor(() => expect($('capture-preview').exists()).toBe(true));
    expect(m.api).toHaveBeenCalledWith(
      'POST',
      '/api/ai/commands/plan',
      expect.objectContaining({ mode: 'capture', projectId: ids.project }),
    );
    const task = $('capture-task');
    expect(task.text()).toContain('Статус: Todo');
    await task.find('input:not([type=checkbox])').setValue('Починить вход на Android');
    expect((task.find('textarea').element as HTMLTextAreaElement).value).toBe('https://x.example');
    await $('capture-create').trigger('click');
    await vi.waitFor(() => expect(m.mutateMany).toHaveBeenCalled());
    const [list] = m.mutateMany.mock.calls[0]!;
    expect((list as { input: { title: string } }[])[0]!.input.title).toBe(
      'Починить вход на Android',
    );
    await vi.waitFor(async () => expect(await q.listCaptures()).toEqual([]));
  });

  it('офлайн: «Сохранить в очередь» — захват на устройстве, ИИ не вызывается; при появлении сети — разбор', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    m.api.mockResolvedValue({ plan });
    await open('/capture');
    await $('capture-text').setValue('позвонить в банк');
    expect($('capture-parse').text()).toBe('Сохранить в очередь');
    await $('capture-parse').trigger('click');
    await vi.waitFor(async () => expect((await q.listCaptures()).length).toBe(1));
    const [saved] = await q.listCaptures();
    expect(saved).toMatchObject({ text: 'позвонить в банк', projectId: ids.project });
    expect(m.api).not.toHaveBeenCalled();
    expect($('capture-queue').text()).toContain('позвонить в банк');
    online.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect($('capture-preview').exists()).toBe(true));
    expect(m.api).toHaveBeenCalledTimes(1);
  });
});
