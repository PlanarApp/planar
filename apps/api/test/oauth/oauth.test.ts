import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { ORIGIN, createUser, loginCookie } from '../auth.js';
import { dbUrl, newDb } from '../sync/helpers.js';

const db = newDb();
let app: Awaited<ReturnType<typeof createApp>>;

beforeAll(async () => {
  app = await createApp({ databaseUrl: dbUrl, publicUrl: ORIGIN });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => {
  await app.close();
  await db.$client.end();
});

const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
type Inject = Parameters<ReturnType<typeof app.getHttpAdapter>['getInstance']>[0];
const inject = (o: {
  method: string;
  url: string;
  headers?: Record<string, string>;
  payload?: unknown;
  remoteAddress?: string;
}) =>
  app
    .getHttpAdapter()
    .getInstance()
    .inject(o as Inject);

const form = (url: string, body: Record<string, string>) =>
  inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams(body).toString(),
  });

let ip = 0;
const nextIp = () => `10.0.${Math.floor(++ip / 250)}.${(ip % 250) + 1}`;

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

async function register(redirect_uris = [CALLBACK]) {
  const r = await inject({
    method: 'POST',
    url: '/api/oauth/register',
    remoteAddress: nextIp(),
    payload: { client_name: 'Claude', redirect_uris, token_endpoint_auth_method: 'none' },
  });
  expect(r.statusCode).toBe(201);
  return r.json() as { client_id: string };
}

const mcpInit = (bearer?: string) =>
  inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(bearer && { authorization: `Bearer ${bearer}` }),
    },
    payload: {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 't', version: '1' },
      },
    },
  });

/** register → consent (allow) → code → tokens */
async function connect(o: { scope?: string; grant?: 'read' | 'write' } = {}) {
  const u = await createUser(db);
  const cookie = await loginCookie(db, u.id);
  const { client_id } = await register();
  const { verifier, challenge } = pkce();
  const params = {
    client_id,
    redirect_uri: CALLBACK,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'st-1',
    ...(o.scope && { scope: o.scope }),
  };
  const r = await inject({
    method: 'POST',
    url: '/api/oauth/authorize',
    headers: { cookie, origin: ORIGIN },
    payload: { ...params, decision: 'allow', ...(o.grant && { grant: o.grant }) },
  });
  expect(r.statusCode).toBe(200);
  const back = new URL(r.json().redirect);
  expect(back.origin + back.pathname).toBe(CALLBACK);
  expect(back.searchParams.get('state')).toBe('st-1');
  const code = back.searchParams.get('code')!;
  expect(code).toBeTruthy();
  return { u, cookie, client_id, verifier, code, params };
}

const exchange = (c: { client_id: string; verifier: string; code: string }) =>
  form('/api/oauth/token', {
    grant_type: 'authorization_code',
    code: c.code,
    redirect_uri: CALLBACK,
    client_id: c.client_id,
    code_verifier: c.verifier,
  });

describe('OAuth для MCP: discovery', () => {
  it('/mcp без токена → 401 с WWW-Authenticate resource_metadata', async () => {
    const r = await mcpInit();
    expect(r.statusCode).toBe(401);
    expect(r.headers['www-authenticate']).toBe(
      `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`,
    );
    const bad = await mcpInit('plnr_' + '0'.repeat(43));
    expect(bad.statusCode).toBe(401);
    expect(bad.headers['www-authenticate']).toContain('error="invalid_token"');
  });

  it('protected resource и authorization server metadata', async () => {
    for (const url of [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
    ]) {
      const r = await inject({ method: 'GET', url });
      expect(r.statusCode).toBe(200);
      expect(r.json()).toMatchObject({
        resource: `${ORIGIN}/mcp`,
        authorization_servers: [ORIGIN],
      });
      expect(r.headers['access-control-allow-origin']).toBe('*');
    }
    const r = await inject({ method: 'GET', url: '/.well-known/oauth-authorization-server' });
    expect(r.json()).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/api/oauth/token`,
      registration_endpoint: `${ORIGIN}/api/oauth/register`,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    });
  });

  it('чужой Host не попадает в metadata', async () => {
    const r = await inject({
      method: 'GET',
      url: '/.well-known/oauth-protected-resource/mcp',
      headers: { host: 'evil.example' },
    });
    expect(r.json().resource).toBe(`${ORIGIN}/mcp`);
  });
});

describe('OAuth для MCP: регистрация', () => {
  it('выдаёт public client', async () => {
    const r = await inject({
      method: 'POST',
      url: '/api/oauth/register',
      remoteAddress: nextIp(),
      payload: { client_name: 'Claude', redirect_uris: [CALLBACK] },
    });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({
      client_name: 'Claude',
      redirect_uris: [CALLBACK],
      token_endpoint_auth_method: 'none',
    });
  });

  it('недопустимые redirect_uris → 400', async () => {
    for (const redirect_uris of [
      [],
      ['http://evil.example/cb'],
      ['javascript:alert(1)'],
      ['https://a.example/cb#x'],
    ]) {
      const r = await inject({
        method: 'POST',
        url: '/api/oauth/register',
        remoteAddress: nextIp(),
        payload: { redirect_uris },
      });
      expect(r.statusCode, JSON.stringify(redirect_uris)).toBe(400);
      expect(r.json().error).toMatch(/^invalid_/);
    }
    const local = await inject({
      method: 'POST',
      url: '/api/oauth/register',
      remoteAddress: nextIp(),
      payload: { redirect_uris: ['http://127.0.0.1:33418/callback'] },
    });
    expect(local.statusCode).toBe(201);
  });

  it('не больше 10 регистраций в минуту с одного адреса', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) {
      const r = await inject({
        method: 'POST',
        url: '/api/oauth/register',
        remoteAddress: '192.0.2.7',
        payload: { redirect_uris: [CALLBACK] },
      });
      codes.push(r.statusCode);
    }
    expect(codes.slice(0, 10).every((c) => c === 201)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});

describe('OAuth для MCP: authorize', () => {
  it('экран согласия получает имя клиента; без сессии 401, по токену 403', async () => {
    const u = await createUser(db);
    const cookie = await loginCookie(db, u.id);
    const { client_id } = await register();
    const q = new URLSearchParams({
      client_id,
      redirect_uri: CALLBACK,
      response_type: 'code',
      code_challenge: pkce().challenge,
      code_challenge_method: 'S256',
    });
    const r = await inject({
      method: 'GET',
      url: `/api/oauth/authorize?${q}`,
      headers: { cookie },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({
      client: { name: 'Claude' },
      redirectHost: 'claude.ai',
      scope: 'write',
    });
    const anon = await inject({ method: 'GET', url: `/api/oauth/authorize?${q}` });
    expect(anon.statusCode).toBe(401);
    const { access_token } = (await exchange(await connect())).json();
    const tok = await inject({
      method: 'GET',
      url: `/api/oauth/authorize?${q}`,
      headers: { authorization: `Bearer ${access_token}` },
    });
    expect(tok.statusCode).toBe(403);
  });

  it('неизвестный client_id или чужой redirect_uri → 400 без редиректа', async () => {
    const cookie = await loginCookie(db, (await createUser(db)).id);
    const { client_id } = await register();
    for (const q of [
      { client_id: '00000000-0000-7000-8000-000000000000', redirect_uri: CALLBACK },
      { client_id, redirect_uri: 'https://evil.example/cb' },
    ]) {
      const r = await inject({
        method: 'GET',
        url: `/api/oauth/authorize?${new URLSearchParams({ ...q, response_type: 'code' })}`,
        headers: { cookie },
      });
      expect(r.statusCode).toBe(400);
    }
  });

  it('без PKCE — ошибка уходит клиенту', async () => {
    const cookie = await loginCookie(db, (await createUser(db)).id);
    const { client_id } = await register();
    const q = new URLSearchParams({
      client_id,
      redirect_uri: CALLBACK,
      response_type: 'code',
      state: 's',
    });
    const r = await inject({
      method: 'GET',
      url: `/api/oauth/authorize?${q}`,
      headers: { cookie },
    });
    const back = new URL(r.json().redirect);
    expect(back.searchParams.get('error')).toBe('invalid_request');
    expect(back.searchParams.get('state')).toBe('s');
  });

  it('отказ → access_denied', async () => {
    const cookie = await loginCookie(db, (await createUser(db)).id);
    const { client_id } = await register();
    const r = await inject({
      method: 'POST',
      url: '/api/oauth/authorize',
      headers: { cookie, origin: ORIGIN },
      payload: {
        client_id,
        redirect_uri: CALLBACK,
        response_type: 'code',
        code_challenge: pkce().challenge,
        code_challenge_method: 'S256',
        state: 'x',
        decision: 'deny',
      },
    });
    const back = new URL(r.json().redirect);
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect(back.searchParams.get('code')).toBeNull();
  });

  it('POST без Origin (CSRF) → 403', async () => {
    const cookie = await loginCookie(db, (await createUser(db)).id);
    const r = await inject({
      method: 'POST',
      url: '/api/oauth/authorize',
      headers: { cookie, origin: 'https://evil.example' },
      payload: { decision: 'allow' },
    });
    expect(r.statusCode).toBe(403);
  });
});

describe('OAuth для MCP: token', () => {
  it('код → токены; токен работает в /mcp; код одноразовый', async () => {
    const c = await connect();
    const r = await exchange(c);
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const t = r.json();
    expect(t).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'write' });
    expect(t.access_token).toMatch(/^plnr_[0-9A-Za-z]{43}$/);
    expect((await mcpInit(t.access_token)).statusCode).toBe(200);
    const again = await exchange(c);
    expect(again.statusCode).toBe(400);
    expect(again.json().error).toBe('invalid_grant');
  });

  it('неверный code_verifier, client_id или redirect_uri → invalid_grant', async () => {
    for (const patch of [
      { verifier: pkce().verifier },
      { client_id: '00000000-0000-7000-8000-000000000000' },
    ]) {
      const c = await connect();
      const r = await exchange({ ...c, ...patch });
      expect(r.json().error).toBe('invalid_grant');
    }
    const c = await connect();
    const r = await form('/api/oauth/token', {
      grant_type: 'authorization_code',
      code: c.code,
      redirect_uri: 'https://claude.ai/other',
      client_id: c.client_id,
      code_verifier: c.verifier,
    });
    expect(r.json().error).toBe('invalid_grant');
  });

  it('refresh меняет оба секрета; старые не работают; отзыв в профиле закрывает refresh', async () => {
    const c = await connect();
    const t1 = (await exchange(c)).json();
    const r = await form('/api/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: t1.refresh_token,
      client_id: c.client_id,
    });
    expect(r.statusCode).toBe(200);
    const t2 = r.json();
    expect(t2.access_token).not.toBe(t1.access_token);
    expect((await mcpInit(t1.access_token)).statusCode).toBe(401);
    expect((await mcpInit(t2.access_token)).statusCode).toBe(200);
    const reuse = await form('/api/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: t1.refresh_token,
    });
    expect(reuse.json().error).toBe('invalid_grant');

    // one row per connection in the profile, revocable there
    const list = await inject({ method: 'GET', url: '/api/tokens', headers: { cookie: c.cookie } });
    const tokens = list.json().tokens as { id: string; name: string }[];
    expect(tokens.map((x) => x.name)).toEqual(['OAuth: Claude']);
    const del = await inject({
      method: 'DELETE',
      url: `/api/tokens/${tokens[0]!.id}`,
      headers: { cookie: c.cookie, origin: ORIGIN },
    });
    expect(del.statusCode).toBe(204);
    const after = await form('/api/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: t2.refresh_token,
    });
    expect(after.json().error).toBe('invalid_grant');
    expect((await mcpInit(t2.access_token)).statusCode).toBe(401);
  });

  it('scope read и сужение write → read на экране согласия', async () => {
    const asked = (await exchange(await connect({ scope: 'read' }))).json();
    expect(asked.scope).toBe('read');
    const narrowed = (await exchange(await connect({ grant: 'read' }))).json();
    expect(narrowed.scope).toBe('read');
    // read asked — the screen cannot widen it
    const widened = (await exchange(await connect({ scope: 'read', grant: 'write' }))).json();
    expect(widened.scope).toBe('read');
  });

  it('неизвестный grant_type → unsupported_grant_type', async () => {
    const r = await form('/api/oauth/token', { grant_type: 'password' });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe('unsupported_grant_type');
  });
});
