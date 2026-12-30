import { Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { CORE, HttpError, type CoreServices } from '@planar/server-kit';
import { SPEECH_MAX_BYTES, uuidv7 } from '@planar/shared';
import { providerLog } from './llm.js';
import { blocked } from './run.js';
import { speechConnection, transcribeAudio } from './speech.js';

// a minimum from a fastify request with @fastify/multipart (fastify is not a module dependency)
interface MultipartRequest {
  isMultipart(): boolean;
  parts(o: { limits: { fileSize: number; files: number } }): AsyncIterable<
    | {
        type: 'file';
        fieldname: string;
        file: { resume(): void; truncated?: boolean };
        toBuffer(): Promise<Buffer>;
      }
    | { type: 'field'; fieldname: string; value: unknown }
  >;
}

const bad = (m: string) => new HttpError(400, 'invalid_request', m);
const tooLarge = () => new HttpError(413, 'payload_too_large', 'Запись слишком длинная');

async function readAudio(req: MultipartRequest): Promise<{ audio: Buffer; lang: string | null }> {
  if (!req.isMultipart()) throw bad('Ожидается multipart/form-data');
  let audio: Buffer | null = null;
  let lang: string | null = null;
  try {
    for await (const p of req.parts({ limits: { fileSize: SPEECH_MAX_BYTES, files: 1 } })) {
      if (p.type === 'field') {
        if (p.fieldname === 'lang' && /^[a-z]{2}$/.test(String(p.value))) lang = String(p.value);
        continue;
      }
      if (p.fieldname !== 'audio') {
        p.file.resume();
        throw bad('Запись — в поле audio');
      }
      audio = await p.toBuffer();
      if (p.file.truncated) throw tooLarge();
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    // fastify-multipart throws FST_* with a statusCode (the size limit and the like)
    const code = (e as { statusCode?: number }).statusCode;
    if (code === 413) throw tooLarge();
    if (code && code < 500) throw bad('Некорректный multipart');
    throw e;
  }
  if (!audio?.length) throw bad('Нет записи в поле audio');
  return { audio, lang };
}

/**
 * PLNRAPP-937: `POST /api/ai/speech/transcribe` — speech → text for voice control and phone capture.
 * Multipart: `audio` (≤ 10 MB; webm, ogg, mp4/m4a, wav, mp3) and `lang` (`ru`, `en`). The audio lives only in the
 * memory of this request: it is not written anywhere. Rights — as a text command: a sign-in or a write token.
 */
@Controller('api/ai/speech')
export class SpeechController {
  constructor(@Inject(CORE) private core: CoreServices) {}

  @Post('transcribe')
  @HttpCode(200)
  async transcribe(@Req() req: MultipartRequest): Promise<{ text: string }> {
    const a = this.core.auth(req);
    if (a.tokenId && a.tokenScope !== 'write')
      throw new HttpError(403, 'forbidden', 'Нужен токен с правом записи');
    const db = this.core.db;
    const c = await speechConnection(db);
    if ('off' in c) throw new HttpError(409, 'conflict', c.off);
    // the instance switch and the instance daily limits (no project: as a personal chat)
    const stop = await blocked(db, null);
    if (stop) throw new HttpError(409, 'conflict', stop);
    const { audio, lang } = await readAudio(req);
    const runId = uuidv7();
    const record = (state: string, log: string) =>
      db.execute(
        sql`insert into ai_runs (id, project_id, kind, model, state, chain_id, chain_depth, log, started_at)
            values (${runId}, null, 'speech', ${c.conn.model}, ${state}, ${runId}, 0, ${log}, now())`,
      );
    // the log keeps no words: only who, how much audio and how much text
    const kb = Math.ceil(audio.length / 1024);
    try {
      const text = await transcribeAudio(c.conn, audio, lang);
      await record('done', `расшифровка (${a.userId}): ${kb} КБ → ${text.length} символов`);
      return { text };
    } catch (e) {
      await record('failed', `расшифровка (${a.userId}): ${kb} КБ\n${providerLog(e)}`);
      throw new HttpError(502, 'unavailable', 'Сервис расшифровки не ответил — попробуйте ещё раз');
    }
  }
}
