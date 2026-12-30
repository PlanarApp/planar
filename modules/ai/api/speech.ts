// PLNRAPP-937: the server transcription of speech — voice control and phone capture (PLNRAPP-934).
import { createOpenAI } from '@ai-sdk/openai';
import { transcribe } from 'ai';
import { eq, sql } from 'drizzle-orm';
import { SPEECH_SETTING, speechSettings, type SpeechSettings } from '@planar/shared';
import type { Db } from '@planar/server-kit';
import type { LlmConnection } from './llm.js';
import { aiConnections as C } from './schema.js';
import { secretOf } from './connections.js';

/** The instance setting (the synced `settings` row `speech`). */
export async function loadSpeechSettings(db: Pick<Db, 'execute'>): Promise<SpeechSettings> {
  const r = await db.execute(sql`select value from settings where id = ${SPEECH_SETTING}`);
  return speechSettings(r.rows[0]?.value);
}

/**
 * The connection for the transcription: the workspace AI connection of the setting, OpenAI or OpenAI-compatible
 * (Anthropic has no speech-to-text); the model — the setting's. A string — why the server transcription is off.
 */
export async function speechConnection(
  db: Pick<Db, 'execute' | 'select'>,
): Promise<{ conn: LlmConnection } | { off: string }> {
  const s = await loadSpeechSettings(db);
  if (s.mode === 'off' || s.mode === 'browser')
    return { off: 'Серверная расшифровка речи выключена администратором' };
  if (!s.connectionId) return { off: 'Серверная расшифровка речи не настроена' };
  const [row] = await db.select().from(C).where(eq(C.id, s.connectionId));
  if (!row || row.scope !== 'workspace' || row.provider === 'anthropic')
    return { off: 'Подключение для расшифровки речи не найдено — выберите его в настройках ИИ' };
  return { conn: { ...secretOf(row), model: s.model } };
}

/** The audio → text by the provider's `/audio/transcriptions` (Whisper and compatible); nothing is stored. */
export async function transcribeAudio(
  conn: LlmConnection,
  audio: Uint8Array,
  lang: string | null,
): Promise<string> {
  const openai = createOpenAI({ apiKey: conn.apiKey, baseURL: conn.baseUrl ?? undefined });
  const r = await transcribe({
    model: openai.transcription(conn.model),
    audio,
    providerOptions: lang ? { openai: { language: lang } } : undefined,
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(60_000),
  });
  return r.text.trim();
}
