import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { encrypt } from '@planar/server-kit';
import { SPEECH_MAX_BYTES, uuidv7 } from '@planar/shared';
import { aiConnections as C } from '@planar/module-ai/api/schema';
import { settings } from '../../src/db/schema.js';
import { createUser, loginCookie, ORIGIN } from '../auth.js';
import { db, getApp, useApp } from '../auth/harness.js';

useApp();

// PLNRAPP-937: the server transcription — POST /api/ai/speech/transcribe
describe('расшифровка речи: POST /api/ai/speech/transcribe', () => {
  const KEY = randomBytes(32).toString('base64');
  let srv: http.Server;
  let base: string;
  let cookie: string;
  let got: { url: string; auth: string; body: string } | null = null;
  let fail = false;
  const conn = { openai: uuidv7(), anthropic: uuidv7() };

  const multipart = (audio: Buffer | null, lang = 'ru') => {
    const b = `----planar${randomBytes(8).toString('hex')}`;
    const parts: Buffer[] = [
      Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="lang"\r\n\r\n${lang}\r\n`),
    ];
    if (audio)
      parts.push(
        Buffer.from(
          `--${b}\r\nContent-Disposition: form-data; name="audio"; filename="speech"\r\nContent-Type: audio/webm\r\n\r\n`,
        ),
        audio,
        Buffer.from('\r\n'),
      );
    parts.push(Buffer.from(`--${b}--\r\n`));
    return { payload: Buffer.concat(parts), type: `multipart/form-data; boundary=${b}` };
  };
  const call = (o: { audio?: Buffer | null; cookie?: string | null } = {}) => {
    const m = multipart(o.audio === undefined ? Buffer.from('fake-webm-audio') : o.audio);
    return getApp()
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: 'POST',
        url: '/api/ai/speech/transcribe',
        payload: m.payload,
        headers: {
          'content-type': m.type,
          origin: ORIGIN,
          ...(o.cookie !== null && { cookie: o.cookie ?? cookie }),
        },
      });
  };
  const setSpeech = (value: unknown) =>
    db
      .insert(settings)
      .values({ id: 'speech', value, updatedAt: new Date().toISOString() })
      .onConflictDoUpdate({ target: settings.id, set: { value } });

  beforeAll(async () => {
    process.env.PLANAR_SECRET_KEY = KEY;
    process.env.WEBHOOKS_ALLOW_HOSTS = '127.0.0.1';
    cookie = await loginCookie(db, (await createUser(db)).id);
    // ai is a data module with a workspace switch: its routes answer only when the switch is on
    await db
      .insert(settings)
      .values({ id: 'enabled_modules', value: ['ai'], updatedAt: new Date().toISOString() });
    srv = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (x: Buffer) => chunks.push(x));
      req.on('end', () => {
        got = {
          url: req.url ?? '',
          auth: String(req.headers.authorization),
          body: Buffer.concat(chunks).toString('latin1'),
        };
        if (fail) return void res.writeHead(500).end('{"error":{"message":"down"}}');
        res
          .writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ text: ' Покажи мой день ', language: 'russian', duration: 1.5 }));
      });
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const key = Buffer.from(KEY, 'base64');
    const row = (id: string, provider: string) => ({
      id,
      scope: 'workspace',
      scopeId: '00000000-0000-0000-0000-000000000000',
      provider,
      baseUrl: base,
      keyEnc: encrypt('sk-speech', key),
      model: 'chat-model',
    });
    await db
      .insert(C)
      .values([row(conn.openai, 'openai-compatible'), row(conn.anthropic, 'anthropic')]);
  });
  afterAll(() => {
    delete process.env.WEBHOOKS_ALLOW_HOSTS;
    srv.close();
  });
  beforeEach(() => {
    got = null;
    fail = false;
  });

  it('без входа — 401; без настройки, «только браузер», «выключено», Anthropic — 409 без вызова провайдера', async () => {
    expect((await call({ cookie: null })).statusCode).toBe(401);
    expect((await call()).statusCode).toBe(409);
    await setSpeech({ mode: 'browser', connectionId: conn.openai });
    expect((await call()).statusCode).toBe(409);
    await setSpeech({ mode: 'off', connectionId: conn.openai });
    expect((await call()).statusCode).toBe(409);
    await setSpeech({ mode: 'server', connectionId: conn.anthropic });
    const r = await call();
    expect(r.statusCode).toBe(409);
    expect(r.json().message).toContain('Подключение');
    expect(got).toBeNull();
  });

  it('с подключением — текст; ключ, модель и язык уходят провайдеру; в ai_runs — расход без слов', async () => {
    await setSpeech({ mode: 'auto', connectionId: conn.openai, model: 'whisper-large-v3' });
    const r = await call();
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ text: 'Покажи мой день' });
    expect(got!.url).toBe('/audio/transcriptions');
    expect(got!.auth).toBe('Bearer sk-speech');
    expect(got!.body).toContain('whisper-large-v3');
    expect(got!.body).toContain('fake-webm-audio');
    expect(got!.body).toMatch(/name="language"\r\n\r\nru/);
    const runs = (
      await db.execute(sql`select state, model, log from ai_runs where kind = 'speech'`)
    ).rows as { state: string; model: string; log: string }[];
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ state: 'done', model: 'whisper-large-v3' });
    expect(runs[0]!.log).toContain('15 символов');
    expect(runs[0]!.log).not.toContain('день');
  });

  it('провайдер упал — 502 и failed в ai_runs; нет записи — 400; длиннее предела — 413', async () => {
    await setSpeech({ mode: 'server', connectionId: conn.openai });
    fail = true;
    expect((await call()).statusCode).toBe(502);
    const failed = (
      await db.execute(
        sql`select count(*)::int as n from ai_runs where kind = 'speech' and state = 'failed'`,
      )
    ).rows[0]!.n;
    expect(failed).toBe(1);
    fail = false;
    expect((await call({ audio: null })).statusCode).toBe(400);
    got = null;
    expect((await call({ audio: Buffer.alloc(SPEECH_MAX_BYTES + 1) })).statusCode).toBe(413);
    expect(got).toBeNull();
  });
});
