import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Options,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AUTH_OPTS, getAuth, type AuthOpts } from '../auth/auth.js';
import { HttpError } from '../auth/errors.js';
import { countAttempt } from '../auth/login-limit.js';
import { Public } from '../auth/public.js';
import { hashToken } from '../auth/sessions.js';
import type { Db } from '../db/index.js';
import { apiTokens, oauthClients, oauthCodes, users } from '../db/schema.js';
import { newSecret } from '../tokens/tokens.controller.js';
import { DB } from '../tokens.js';
import {
  ACCESS_TTL_S,
  CHALLENGE_RE,
  CODE_TTL_MS,
  baseUrl,
  cors,
  newCode,
  newRefresh,
  oauthError,
  pickScope,
  pkceOk,
  redirectUriOk,
  resourceMetadata,
  serverMetadata,
  withParams,
  type Scope,
} from './oauth.js';

/** Discovery documents (RFC 9728, RFC 8414). */
@Public()
@Controller('.well-known')
export class OAuthWellKnownController {
  constructor(@Inject(AUTH_OPTS) private readonly opts: AuthOpts) {}

  // the MCP spec asks for the path-suffixed document first, then the root one
  @Get(['oauth-protected-resource', 'oauth-protected-resource/mcp'])
  resource(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    cors(reply);
    void reply.send(resourceMetadata(baseUrl(req, this.opts.publicUrl)));
  }

  @Get(['oauth-authorization-server', 'oauth-authorization-server/mcp'])
  server(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    cors(reply);
    void reply.send(serverMetadata(baseUrl(req, this.opts.publicUrl)));
  }
}

const registerBody = z
  .object({
    client_name: z.string().trim().max(200).optional(),
    redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
  })
  .loose();

const tokenBody = z
  .object({
    grant_type: z.string(),
    code: z.string().max(200).optional(),
    redirect_uri: z.string().max(2000).optional(),
    client_id: z.string().max(100).optional(),
    code_verifier: z.string().max(200).optional(),
    refresh_token: z.string().max(200).optional(),
  })
  .loose();

/** Client-facing endpoints: registration and token (no session, no Bearer). */
@Public()
@Controller('api/oauth')
export class OAuthTokenController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Options(['register', 'token'])
  @HttpCode(204)
  preflight(@Res() reply: FastifyReply) {
    cors(reply);
    void reply.status(204).send();
  }

  @Post('register')
  async register(@Req() req: FastifyRequest, @Body() body: unknown, @Res() reply: FastifyReply) {
    // open registration: no more than 10 clients a minute from one address
    await countAttempt(this.db, `oauth-register:${req.ip}`);
    const b = registerBody.safeParse(body);
    if (!b.success)
      return oauthError(reply, 400, 'invalid_client_metadata', 'redirect_uris: 1–10 адресов');
    const bad = b.data.redirect_uris.find((u) => !redirectUriOk(u));
    if (bad) return oauthError(reply, 400, 'invalid_redirect_uri', `Недопустимый адрес: ${bad}`);
    const name = b.data.client_name || new URL(b.data.redirect_uris[0]!).host || 'MCP client';
    const [c] = await this.db
      .insert(oauthClients)
      .values({ name, redirectUris: b.data.redirect_uris })
      .returning();
    cors(reply);
    void reply
      .status(201)
      .header('cache-control', 'no-store')
      .send({
        client_id: c!.id,
        client_id_issued_at: Math.floor(Date.parse(c!.createdAt) / 1000),
        client_name: c!.name,
        redirect_uris: c!.redirectUris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      });
  }

  @Post('token')
  async token(@Body() body: unknown, @Res() reply: FastifyReply) {
    const b = tokenBody.safeParse(body ?? {});
    if (!b.success) return oauthError(reply, 400, 'invalid_request', 'Неверный запрос');
    const p = b.data;
    if (p.grant_type === 'authorization_code') return this.byCode(reply, p);
    if (p.grant_type === 'refresh_token') return this.byRefresh(reply, p);
    return oauthError(reply, 400, 'unsupported_grant_type', 'authorization_code или refresh_token');
  }

  private async byCode(reply: FastifyReply, p: z.infer<typeof tokenBody>) {
    if (!p.code || !p.code_verifier || !p.client_id || !p.redirect_uri)
      return oauthError(
        reply,
        400,
        'invalid_request',
        'Нужны code, code_verifier, client_id, redirect_uri',
      );
    // single use: the code is deleted whatever the outcome
    const [c] = await this.db
      .delete(oauthCodes)
      .where(eq(oauthCodes.codeSha256, hashToken(p.code)))
      .returning();
    if (
      !c ||
      Date.parse(c.expiresAt) <= Date.now() ||
      c.clientId !== p.client_id ||
      c.redirectUri !== p.redirect_uri ||
      !pkceOk(p.code_verifier, c.codeChallenge)
    )
      return oauthError(reply, 400, 'invalid_grant', 'Код недействителен');
    const [client] = await this.db
      .select({ name: oauthClients.name })
      .from(oauthClients)
      .where(eq(oauthClients.id, c.clientId));
    const secret = newSecret();
    const refresh = newRefresh();
    await this.db.insert(apiTokens).values({
      userId: c.userId,
      name: `OAuth: ${client?.name ?? 'MCP'}`.slice(0, 100),
      scope: c.scope,
      expiresAt: new Date(Date.now() + ACCESS_TTL_S * 1000).toISOString(),
      tokenSha256: hashToken(secret),
      prefix: secret.slice(5, 13),
      oauthClientId: c.clientId,
      refreshSha256: hashToken(refresh),
    });
    return this.issued(reply, secret, refresh, c.scope as Scope);
  }

  /** Refresh rotates both secrets of the same api_tokens row: one row per connection in the profile. */
  private async byRefresh(reply: FastifyReply, p: z.infer<typeof tokenBody>) {
    if (!p.refresh_token) return oauthError(reply, 400, 'invalid_request', 'Нужен refresh_token');
    if (p.client_id && !z.uuid().safeParse(p.client_id).success)
      return oauthError(reply, 400, 'invalid_grant', 'refresh_token недействителен');
    const secret = newSecret();
    const refresh = newRefresh();
    const [row] = await this.db
      .update(apiTokens)
      .set({
        tokenSha256: hashToken(secret),
        prefix: secret.slice(5, 13),
        refreshSha256: hashToken(refresh),
        expiresAt: new Date(Date.now() + ACCESS_TTL_S * 1000).toISOString(),
      })
      .where(
        and(
          eq(apiTokens.refreshSha256, hashToken(p.refresh_token)),
          isNull(apiTokens.revokedAt),
          p.client_id ? eq(apiTokens.oauthClientId, p.client_id) : undefined,
          sql`not exists (select 1 from ${users} where ${users.id} = ${apiTokens.userId} and ${users.deactivatedAt} is not null)`,
        ),
      )
      .returning({ scope: apiTokens.scope });
    if (!row) return oauthError(reply, 400, 'invalid_grant', 'refresh_token недействителен');
    return this.issued(reply, secret, refresh, row.scope as Scope);
  }

  private issued(reply: FastifyReply, access: string, refresh: string, scope: Scope) {
    cors(reply);
    void reply.status(200).header('cache-control', 'no-store').send({
      access_token: access,
      token_type: 'Bearer',
      expires_in: ACCESS_TTL_S,
      refresh_token: refresh,
      scope,
    });
  }
}

const authorizeQuery = z
  .object({
    client_id: z.string().max(100).optional(),
    redirect_uri: z.string().max(2000).optional(),
    response_type: z.string().optional(),
    code_challenge: z.string().optional(),
    code_challenge_method: z.string().optional(),
    scope: z.string().max(500).optional(),
    state: z.string().max(2000).optional(),
    resource: z.string().max(2000).optional(),
  })
  .loose();

const decisionBody = authorizeQuery.extend({
  decision: z.enum(['allow', 'deny']),
  /** the user may narrow write to read on the consent screen */
  grant: z.enum(['read', 'write']).optional(),
});

type Checked =
  | { ok: true; client: { id: string; name: string }; redirectUri: string; scope: Scope }
  | { ok: false; redirect: string };

/** Consent: the signed-in user (session cookie only) allows the client — the SPA screen /oauth/authorize. */
@Controller('api/oauth/authorize')
export class OAuthAuthorizeController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Errors before redirect_uri is trusted are shown on the screen (400), the rest go back to the client. */
  private async check(q: z.infer<typeof authorizeQuery>): Promise<Checked> {
    const id = z.uuid().safeParse(q.client_id);
    const [client] = id.success
      ? await this.db.select().from(oauthClients).where(eq(oauthClients.id, id.data))
      : [];
    if (!client) throw new HttpError(400, 'invalid_request', 'Неизвестное приложение (client_id)');
    const redirectUri =
      q.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
    if (!redirectUri || !client.redirectUris.includes(redirectUri))
      throw new HttpError(400, 'invalid_request', 'redirect_uri не зарегистрирован');
    const fail = (error: string, description: string): Checked => ({
      ok: false,
      redirect: withParams(redirectUri, {
        error,
        error_description: description,
        state: q.state,
      }),
    });
    if (q.response_type !== 'code')
      return fail('unsupported_response_type', 'Поддерживается только response_type=code');
    if (q.code_challenge_method !== 'S256' || !CHALLENGE_RE.test(q.code_challenge ?? ''))
      return fail('invalid_request', 'Нужен PKCE: code_challenge и code_challenge_method=S256');
    return {
      ok: true,
      client: { id: client.id, name: client.name },
      redirectUri,
      scope: pickScope(q.scope),
    };
  }

  @Get()
  async info(@Req() req: object, @Query() query: unknown) {
    this.session(req);
    const q = authorizeQuery.safeParse(query ?? {});
    if (!q.success) throw new HttpError(400, 'invalid_request', 'Неверный запрос');
    const r = await this.check(q.data);
    if (!r.ok) return { redirect: r.redirect };
    return {
      client: { name: r.client.name },
      redirectHost: new URL(r.redirectUri).host,
      scope: r.scope,
    };
  }

  @Post()
  @HttpCode(200)
  async decide(@Req() req: object, @Body() body: unknown) {
    const auth = this.session(req);
    const b = decisionBody.safeParse(body ?? {});
    if (!b.success) throw new HttpError(400, 'invalid_request', 'Неверный запрос');
    const r = await this.check(b.data);
    if (!r.ok) return { redirect: r.redirect };
    if (b.data.decision === 'deny')
      return {
        redirect: withParams(r.redirectUri, {
          error: 'access_denied',
          error_description: 'Доступ отклонён пользователем',
          state: b.data.state,
        }),
      };
    // read was asked — write is not given by the screen either
    const scope: Scope = r.scope === 'read' ? 'read' : (b.data.grant ?? 'write');
    const code = newCode();
    await this.db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, sql`now()`));
    await this.db.insert(oauthCodes).values({
      codeSha256: hashToken(code),
      clientId: r.client.id,
      userId: auth.userId,
      redirectUri: r.redirectUri,
      codeChallenge: b.data.code_challenge!,
      scope,
      expiresAt: new Date(Date.now() + CODE_TTL_MS).toISOString(),
    });
    return { redirect: withParams(r.redirectUri, { code, state: b.data.state }) };
  }

  /** a token must not grant itself new tokens: only a browser session */
  private session(req: object) {
    const auth = getAuth(req);
    if (auth.via !== 'session')
      throw new HttpError(403, 'forbidden', 'Доступ выдают только из сессии');
    return auth;
  }
}
