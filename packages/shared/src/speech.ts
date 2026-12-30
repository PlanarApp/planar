/**
 * PLNRAPP-937: speech recognition of the instance — the `settings` row `speech` (written by an instance admin,
 * synced to everyone). The web module `apps/web/src/speech` picks the engine by it; the server transcription
 * (`POST /api/ai/speech/transcribe`, module ai) uses the workspace AI connection `connectionId`.
 */
export const SPEECH_SETTING = 'speech';

/** auto — the browser's Web Speech API, the server where the browser has none; off — no microphone */
export const SPEECH_MODES = ['auto', 'browser', 'server', 'off'] as const;
export type SpeechMode = (typeof SPEECH_MODES)[number];

export interface SpeechSettings {
  mode: SpeechMode;
  /** a workspace AI connection (OpenAI or OpenAI-compatible); null — no server transcription */
  connectionId: string | null;
  /** the transcription model of that provider */
  model: string;
}

export const SPEECH_DEFAULT_MODEL = 'whisper-1';
/** audio larger than this is refused (a voice command or note is far smaller) */
export const SPEECH_MAX_BYTES = 10 * 1024 * 1024;

/** The row's value → settings; a missing or broken row — the defaults (auto, browser only). */
export function speechSettings(v: unknown): SpeechSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    mode: SPEECH_MODES.includes(o.mode as SpeechMode) ? (o.mode as SpeechMode) : 'auto',
    connectionId: typeof o.connectionId === 'string' && o.connectionId ? o.connectionId : null,
    model: typeof o.model === 'string' && o.model.trim() ? o.model.trim() : SPEECH_DEFAULT_MODEL,
  };
}
