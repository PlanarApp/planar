import { computed } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { speechSettings, type SpeechSettings } from '@planar/shared';
import { pickEngine, speechLang, useSpeech } from './speech';

// PLNRAPP-937: the shared speech recognition — engine choice and both engines on fakes
const S = (o: Partial<SpeechSettings>): SpeechSettings => ({ ...speechSettings(null), ...o });

describe('pickEngine', () => {
  const both = { browser: true, record: true };
  const noBrowser = { browser: false, record: true };
  it('auto: браузер, где умеет; иначе сервер, если он настроен', () => {
    expect(pickEngine(S({}), both)).toBe('browser');
    expect(pickEngine(S({}), noBrowser)).toBeNull();
    expect(pickEngine(S({ connectionId: 'c' }), noBrowser)).toBe('server');
    expect(pickEngine(S({ connectionId: 'c' }), { browser: false, record: false })).toBeNull();
  });
  it('browser / server / off', () => {
    expect(pickEngine(S({ mode: 'browser', connectionId: 'c' }), noBrowser)).toBeNull();
    expect(pickEngine(S({ mode: 'server', connectionId: 'c' }), both)).toBe('server');
    expect(pickEngine(S({ mode: 'server' }), both)).toBeNull();
    expect(pickEngine(S({ mode: 'off', connectionId: 'c' }), both)).toBeNull();
  });
  it('разбор строки настроек: битое — значения по умолчанию', () => {
    expect(speechSettings({ mode: 'x', connectionId: 3, model: ' ' })).toEqual({
      mode: 'auto',
      connectionId: null,
      model: 'whisper-1',
    });
    expect(speechLang('ru')).toBe('ru-RU');
    expect(speechLang('en')).toBe('en-US');
  });
});

/** a fake Web Speech API: the test drives its events */
class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = '';
  interimResults = false;
  continuous = true;
  maxAlternatives = 0;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  constructor() {
    FakeRecognition.last = this;
  }
  start() {
    this.started = true;
  }
  stop() {
    this.onend?.();
  }
  abort() {
    this.onerror?.({ error: 'aborted' });
    this.onend?.();
  }
  say(parts: [string, boolean][]) {
    this.onresult?.({
      results: parts.map(([t, isFinal]) => Object.assign([{ transcript: t }], { isFinal })),
    });
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeRecognition.last = null;
});

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('useSpeech: браузер', () => {
  const settings = computed(() => S({ mode: 'browser' }));
  it('промежуточный текст виден сразу, start() отдаёт итог; язык — по интерфейсу', async () => {
    vi.stubGlobal('webkitSpeechRecognition', FakeRecognition);
    const s = useSpeech({ locale: () => 'ru', settings });
    const p = s.start();
    const r = FakeRecognition.last!;
    expect(r.lang).toBe('ru-RU');
    expect(r.interimResults).toBe(true);
    expect(s.state.value).toBe('listening');
    r.say([['покажи', false]]);
    expect(s.text.value).toBe('покажи');
    r.say([[' покажи мой день', true]]);
    r.onend!();
    expect(await p).toBe('покажи мой день');
    expect(s.state.value).toBe('idle');
  });

  it('отказ в микрофоне — denied; cancel — null', async () => {
    vi.stubGlobal('webkitSpeechRecognition', FakeRecognition);
    const s = useSpeech({ locale: () => 'en', settings });
    const p = s.start();
    FakeRecognition.last!.onerror!({ error: 'not-allowed' });
    FakeRecognition.last!.onend!();
    expect(await p).toBe('');
    expect(s.error.value?.code).toBe('denied');
    const q = s.start();
    expect(FakeRecognition.last!.lang).toBe('en-US');
    s.cancel();
    expect(await q).toBeNull();
    expect(s.error.value).toBeNull();
  });

  it('нет Web Speech API — unsupported, без записи', async () => {
    const s = useSpeech({ locale: () => 'ru', settings });
    expect(s.engine.value).toBeNull();
    expect(await s.start()).toBeNull();
    expect(s.error.value?.code).toBe('unsupported');
  });
});

describe('useSpeech: сервер', () => {
  const settings = computed(() => S({ mode: 'server', connectionId: 'c1' }));
  class FakeRecorder {
    state = 'inactive';
    mimeType = 'audio/mp4';
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob(['abc']) });
      this.onstop?.();
    }
  }
  const track = { stop: vi.fn() };
  const stubMedia = (getUserMedia: () => Promise<unknown>) => {
    vi.stubGlobal('MediaRecorder', FakeRecorder);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  };

  it('запись → POST /api/ai/speech/transcribe (audio, lang) → текст; микрофон освобождается', async () => {
    stubMedia(async () => ({ getTracks: () => [track] }));
    const fetch = vi.fn<(u: string, i: RequestInit) => Promise<Response>>(async () =>
      Response.json({ text: 'Открой задачу 12' }),
    );
    vi.stubGlobal('fetch', fetch);
    const s = useSpeech({ locale: () => 'ru', settings });
    expect(s.engine.value).toBe('server');
    const p = s.start();
    await tick();
    expect(s.state.value).toBe('listening');
    s.stop();
    expect(await p).toBe('Открой задачу 12');
    expect(s.text.value).toBe('Открой задачу 12');
    expect(track.stop).toHaveBeenCalled();
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('/api/ai/speech/transcribe');
    const fd = init.body as FormData;
    expect(fd.get('lang')).toBe('ru');
    expect((fd.get('audio') as Blob).type).toBe('audio/mp4');
  });

  it('ошибка сервера — failed с его текстом; нет доступа к микрофону — denied', async () => {
    stubMedia(async () => ({ getTracks: () => [track] }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ message: 'Серверная расшифровка речи не настроена' }, { status: 409 }),
      ),
    );
    const s = useSpeech({ locale: () => 'ru', settings });
    const p = s.start();
    await tick();
    s.stop();
    expect(await p).toBeNull();
    expect(s.error.value).toMatchObject({
      code: 'failed',
      message: 'Серверная расшифровка речи не настроена',
    });
    stubMedia(async () => {
      throw new DOMException('no', 'NotAllowedError');
    });
    expect(await s.start()).toBeNull();
    expect(s.error.value?.code).toBe('denied');
  });
});
