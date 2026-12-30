import 'fake-indexeddb/auto';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import en from '../../i18n/en';
import ru from '../../i18n/ru';
import { reset } from '../../tasks/__tests__/data';
import { db } from '../../sync';

// PLNRAPP-937: voice in the palette — the heard text goes into the field, its item is chosen, nothing runs by itself
const { router } = vi.hoisted(() => ({ router: { current: undefined as never } }));
vi.mock('../../router', async () => {
  const vr = await import('vue-router');
  const stub = { template: '<div />' };
  const r = vr.createRouter({
    history: vr.createMemoryHistory(),
    routes: ['/my', '/w/work'].map((path) => ({ path, component: stub })),
  });
  router.current = r as never;
  return { router: r };
});

const { registerModules, setEnabledModules } = await import('../../modules/registry');
const { ui } = await import('../hotkeys');
const CommandHost = (await import('../CommandHost.vue')).default;

const queried: (string | undefined)[] = [];
registerModules([
  {
    id: 'voice-cmd',
    commands: [
      {
        id: 'q',
        label: 'Командой',
        withQuery: true,
        run: (ctx) => void queried.push(ctx.query),
      },
    ],
  },
]);

class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = '';
  interimResults = false;
  continuous = true;
  maxAlternatives = 0;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    FakeRecognition.last = this;
  }
  start() {}
  stop() {
    this.onend?.();
  }
  abort() {
    this.onend?.();
  }
  hear(t: string) {
    this.onresult?.({ results: [Object.assign([{ transcript: t }], { isFinal: true })] });
    this.onend?.();
  }
}

const r = () => router.current as unknown as import('vue-router').Router;
const input = () => document.body.querySelector('input')!;
const mic = () => document.body.querySelector<HTMLButtonElement>('[data-testid=palette-mic]');
const selected = () =>
  document.body.querySelector('[role=option][aria-selected=true]')?.textContent;
const enter = () =>
  document.body
    .querySelector('[role=listbox]')!
    .parentElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
let w: ReturnType<typeof mount>;
beforeEach(async () => {
  await reset();
  await setEnabledModules(['voice-cmd']);
  queried.length = 0;
  vi.stubGlobal('webkitSpeechRecognition', FakeRecognition);
  await r().push('/my');
  w = mount(defineComponent({ render: () => h(CommandHost) }), {
    attachTo: document.body,
    global: {
      plugins: [r(), createI18n({ legacy: false, locale: 'ru', messages: { ru, en } })],
    },
  });
});
afterEach(() => {
  w.unmount();
  ui.palette = false;
  vi.unstubAllGlobals();
  FakeRecognition.last = null;
});

describe('голос в палитре (PLNRAPP-937)', () => {
  it('Ctrl+Shift+K — палитра сразу слушает; фраза в поле, выбран пункт команды; Enter — команда с текстом', async () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true }),
    );
    await vi.waitFor(() => expect(FakeRecognition.last).not.toBeNull(), { timeout: 5000 });
    expect(FakeRecognition.last!.lang).toBe('ru-RU');
    FakeRecognition.last!.hear('перенеси мои просроченные на пятницу');
    await vi.waitFor(() => expect(input().value).toBe('перенеси мои просроченные на пятницу'));
    await vi.waitFor(() => expect(selected()).toContain('Командой: «перенеси'));
    expect(queried).toEqual([]);
    enter();
    await flushPromises();
    expect(queried).toEqual(['перенеси мои просроченные на пятницу']);
  });

  it('кнопка микрофона: «покажи мой день» — выбран переход, Enter ведёт в «Мой день»', async () => {
    ui.palette = true;
    await vi.waitFor(() => expect(mic()).not.toBeNull(), { timeout: 5000 });
    mic()!.click();
    await vi.waitFor(() => expect(FakeRecognition.last).not.toBeNull());
    FakeRecognition.last!.hear('покажи мой день');
    await vi.waitFor(() => expect(selected()).toBe('Мой день'));
    enter();
    await flushPromises();
    expect(r().currentRoute.value.fullPath).toBe('/w/work?w=day');
  });

  it('нет распознавания в браузере — понятное сообщение; режим «выключено» — без кнопки', async () => {
    vi.stubGlobal('webkitSpeechRecognition', undefined);
    ui.palette = true;
    await vi.waitFor(() => expect(mic()).not.toBeNull(), { timeout: 5000 });
    mic()!.click();
    await vi.waitFor(() =>
      expect(
        document.body.querySelector('[data-testid=palette-voice-error]')?.textContent,
      ).toContain('серверную расшифровку'),
    );
    await db.table('settings').put({ id: 'speech', value: { mode: 'off' }, updatedAt: '' });
    await vi.waitFor(() => expect(mic()).toBeNull());
  });
});
