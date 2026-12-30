import { flushPromises, mount } from '@vue/test-utils';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n } from '@planar/web/modules';
import SpeechSection from './SpeechSection.vue';

// PLNRAPP-937: «Распознавание речи» of the workspace AI settings — the `settings` row `speech`
const { mutate, saved } = await vi.hoisted(async () => {
  const { ref } = await import('vue');
  return {
    mutate: vi.fn(async () => {}),
    saved: ref({ mode: 'auto', connectionId: null as string | null, model: 'whisper-1' }),
  };
});
vi.mock('@planar/web/modules', async (orig) => ({
  ...(await orig<typeof import('@planar/web/modules')>()),
  mutate,
  useSpeechSettings: () => saved,
}));

const conn = (id: string, provider: string) => ({
  id,
  scope: 'workspace',
  scopeId: '0',
  provider,
  baseUrl: null,
  model: 'm',
  priceIn: null,
  priceOut: null,
  keySet: true,
  updatedAt: '',
});
beforeAll(() => {
  i18n.global.locale.value = 'ru';
});

describe('SpeechSection', () => {
  it('подключения без Anthropic; сохранение — settings.set speech с моделью', async () => {
    const w = mount(SpeechSection, {
      props: { connections: [conn('c1', 'openai'), conn('c2', 'anthropic')] as never },
    });
    const opts = w.findAll('[data-testid=ai-speech-conn] option').map((o) => o.attributes('value'));
    expect(opts).toEqual(['', 'c1']);
    await w.get('[data-testid=ai-speech-conn]').setValue('c1');
    await w.get('[data-testid=ai-speech-model]').setValue(' gpt-4o-transcribe ');
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(mutate).toHaveBeenLastCalledWith('settings.set', {
      id: 'speech',
      value: { mode: 'auto', connectionId: 'c1', model: 'gpt-4o-transcribe' },
    });
    expect(w.find('[data-testid=ai-speech-saved]').exists()).toBe(true);
  });

  it('«только браузер» снимает подключение; «только сервер» без подключения — ошибка без записи', async () => {
    mutate.mockClear();
    const w = mount(SpeechSection, { props: { connections: [conn('c1', 'openai')] as never } });
    await w.get('[data-testid=ai-speech-mode]').setValue('server');
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(mutate).not.toHaveBeenCalled();
    expect(w.get('[data-testid=ai-speech-error]').text()).toContain('выберите подключение');
    await w.get('[data-testid=ai-speech-conn]').setValue('c1');
    await w.get('[data-testid=ai-speech-mode]').setValue('browser');
    expect(w.find('[data-testid=ai-speech-conn]').exists()).toBe(false);
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(mutate).toHaveBeenLastCalledWith('settings.set', {
      id: 'speech',
      value: { mode: 'browser', connectionId: null, model: 'whisper-1' },
    });
  });
});
