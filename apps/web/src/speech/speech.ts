// PLNRAPP-937: speech recognition shared by voice control (the palette) and phone capture (PLNRAPP-934).
// Engines: the browser's Web Speech API, or recording (MediaRecorder) + the server transcription of the ai module.
import { computed, getCurrentScope, onScopeDispose, ref, type ComputedRef } from 'vue';
import { SPEECH_SETTING, speechSettings, type SpeechSettings } from '@planar/shared';
import { db, useQuery } from '../sync';
import { api } from '../api/http';

export type SpeechEngine = 'browser' | 'server';
/** unsupported — no engine in this browser; denied — no microphone access; no-speech — nothing heard */
export type SpeechErrorCode = 'unsupported' | 'denied' | 'no-speech' | 'failed';
export class SpeechError extends Error {
  constructor(
    readonly code: SpeechErrorCode,
    message: string = code,
  ) {
    super(message);
  }
}

/** The part of the Web Speech API used here (not in the DOM typings of every TS lib). */
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult:
    | ((e: {
        results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
      }) => void)
    | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

export const recognitionCtor = (): RecognitionCtor | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
export const canRecord = (): boolean =>
  typeof MediaRecorder !== 'undefined' &&
  typeof navigator !== 'undefined' &&
  !!navigator.mediaDevices?.getUserMedia;

/** The engine by the instance setting and what the browser can: null — no voice here. */
export function pickEngine(
  s: SpeechSettings,
  env = { browser: !!recognitionCtor(), record: canRecord() },
): SpeechEngine | null {
  const server = !!s.connectionId && env.record;
  if (s.mode === 'off') return null;
  if (s.mode === 'browser') return env.browser ? 'browser' : null;
  if (s.mode === 'server') return server ? 'server' : null;
  return env.browser ? 'browser' : server ? 'server' : null;
}

/** The instance setting from the replica (the `settings` row `speech`). */
export function useSpeechSettings(): ComputedRef<SpeechSettings> {
  const row = useQuery(() =>
    db.table<{ id: string; value: unknown }>('settings').get(SPEECH_SETTING),
  );
  return computed(() => speechSettings(row.value?.value));
}

/** BCP 47 for the browser: the interface language → its main region. */
export const speechLang = (locale: string) => (locale.startsWith('en') ? 'en-US' : 'ru-RU');

/** The server transcription: the audio is not stored (module ai, POST /api/ai/speech/transcribe). */
export async function transcribeAudio(audio: Blob, locale: string): Promise<string> {
  const fd = new FormData();
  fd.append('lang', locale.slice(0, 2));
  fd.append('audio', audio, 'speech');
  const r = await api<{ text: string }>('POST', '/api/ai/speech/transcribe', fd);
  return r.text;
}

const denied = (e: unknown) =>
  e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError');

/** Microphone recording; `stop` gives the audio, `cancel` drops it. Phone capture keeps the blob as an attachment. */
export async function recordAudio(): Promise<{ stop: () => Promise<Blob>; cancel: () => void }> {
  if (!canRecord()) throw new SpeechError('unsupported');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    throw new SpeechError(denied(e) ? 'denied' : 'failed');
  }
  const rec = new MediaRecorder(stream);
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  const release = () => stream.getTracks().forEach((t) => t.stop());
  rec.start();
  return {
    stop: () =>
      new Promise<Blob>((resolve) => {
        rec.onstop = () => {
          release();
          resolve(new Blob(parts, { type: rec.mimeType || 'audio/webm' }));
        };
        rec.stop();
      }),
    cancel: () => {
      rec.onstop = release;
      if (rec.state !== 'inactive') rec.stop();
      else release();
    },
  };
}

/** a voice command or note longer than this stops by itself */
export const MAX_LISTEN_MS = 60_000;

/**
 * One listening at a time: `start()` resolves with the final text ('' — nothing heard, null — cancelled);
 * `text` shows the words while they are heard (the browser engine). Errors — in `error` (SpeechError).
 */
export function useSpeech(opts: { locale: () => string; settings?: ComputedRef<SpeechSettings> }) {
  const settings = opts.settings ?? useSpeechSettings();
  const engine = computed(() => pickEngine(settings.value));
  const state = ref<'idle' | 'listening' | 'transcribing'>('idle');
  const text = ref('');
  const error = ref<SpeechError | null>(null);
  let stopFn: (() => void) | null = null;
  let cancelFn: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const done = () => {
    clearTimeout(timer);
    stopFn = cancelFn = null;
    state.value = 'idle';
  };

  function viaBrowser(Ctor: RecognitionCtor): Promise<string | null> {
    return new Promise((resolve) => {
      const r = new Ctor();
      r.lang = speechLang(opts.locale());
      r.interimResults = true;
      r.continuous = false;
      r.maxAlternatives = 1;
      let final = '';
      let cancelled = false;
      r.onresult = (e) => {
        let fin = '';
        let all = '';
        for (const res of Array.from(e.results)) {
          const t = res[0]?.transcript ?? '';
          all += t;
          if (res.isFinal) fin += t;
        }
        final = fin.trim();
        text.value = all.trim();
      };
      r.onerror = (e) => {
        if (e.error === 'aborted') return;
        error.value = new SpeechError(
          e.error === 'not-allowed' || e.error === 'service-not-allowed'
            ? 'denied'
            : e.error === 'no-speech'
              ? 'no-speech'
              : 'failed',
          e.error,
        );
      };
      r.onend = () => {
        done();
        // the last words may still be interim when the user stops: they are what was heard
        resolve(cancelled ? null : final || text.value);
      };
      stopFn = () => r.stop();
      cancelFn = () => {
        cancelled = true;
        r.abort();
      };
      r.start();
    });
  }

  async function viaServer(): Promise<string | null> {
    const rec = await recordAudio();
    let cancelled = false;
    const stopped = new Promise<void>((resolve) => {
      stopFn = resolve;
      cancelFn = () => {
        cancelled = true;
        resolve();
      };
    });
    await stopped;
    if (cancelled) {
      rec.cancel();
      return null;
    }
    const audio = await rec.stop();
    state.value = 'transcribing';
    const t = (await transcribeAudio(audio, opts.locale())).trim();
    text.value = t;
    return t;
  }

  async function start(): Promise<string | null> {
    if (state.value !== 'idle') return null;
    error.value = null;
    text.value = '';
    const e = engine.value;
    const Ctor = recognitionCtor();
    if (!e || (e === 'browser' && !Ctor)) {
      error.value = new SpeechError('unsupported');
      return null;
    }
    state.value = 'listening';
    timer = setTimeout(() => stopFn?.(), MAX_LISTEN_MS);
    try {
      return e === 'browser' ? await viaBrowser(Ctor!) : await viaServer();
    } catch (x) {
      error.value = x instanceof SpeechError ? x : new SpeechError('failed', (x as Error).message);
      return null;
    } finally {
      done();
    }
  }

  const stop = () => stopFn?.();
  const cancel = () => cancelFn?.();
  if (getCurrentScope()) onScopeDispose(cancel);
  return { engine, settings, state, text, error, start, stop, cancel };
}
