import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { allowedOrigins } from '../auth/auth.js';

/**
 * OAuth 2.1 for MCP clients (claude.ai connectors and others), MCP authorization spec:
 * protected resource metadata (RFC 9728), authorization server metadata (RFC 8414),
 * dynamic client registration (RFC 7591), authorization code + PKCE S256, refresh tokens.
 * The access token is an ordinary `plnr_…` API token (api_tokens), so /mcp and /api/v1 accept it as is.
 */

export const ACCESS_TTL_S = 3600;
export const CODE_TTL_MS = 10 * 60_000;
export const SCOPES = ['read', 'write'] as const;
export type Scope = (typeof SCOPES)[number];

/** Origin the client came to: PUBLIC_URL or one of the allowed origins (cloud domains), otherwise PUBLIC_URL. */
export function baseUrl(req: FastifyRequest, publicUrl: string): string {
  const fallback = new URL(publicUrl).origin;
  const host = req.headers.host;
  if (!host) return fallback;
  const origin = `${req.protocol}://${host}`;
  return allowedOrigins(publicUrl).includes(origin) ? origin : fallback;
}

export const resourceMetadata = (base: string) => ({
  resource: `${base}/mcp`,
  authorization_servers: [base],
  scopes_supported: [...SCOPES],
  bearer_methods_supported: ['header'],
  resource_name: 'Planar',
});

export const serverMetadata = (base: string) => ({
  issuer: base,
  authorization_endpoint: `${base}/oauth/authorize`,
  token_endpoint: `${base}/api/oauth/token`,
  registration_endpoint: `${base}/api/oauth/register`,
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none'],
  scopes_supported: [...SCOPES],
});

/** `WWW-Authenticate` of a 401 from /mcp: where the client finds the authorization server. */
export const mcpChallenge = (base: string, invalid: boolean) =>
  `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` +
  (invalid ? ', error="invalid_token"' : '');

/** https; http only for loopback; private-use schemes of native apps; never script-like schemes or a fragment. */
export function redirectUriOk(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash) return false;
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:') return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  return !['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'about:'].includes(u.protocol);
}

/** Requested `scope` → one of ours: write if asked (or nothing asked), read if only read. */
export function pickScope(scope: unknown): Scope {
  const list = typeof scope === 'string' ? scope.split(/\s+/) : [];
  return list.includes('read') && !list.includes('write') ? 'read' : 'write';
}

export const pkceOk = (verifier: string, challenge: string) =>
  /^[A-Za-z0-9._~-]{43,128}$/.test(verifier) &&
  createHash('sha256').update(verifier).digest('base64url') === challenge;

export const CHALLENGE_RE = /^[A-Za-z0-9._~-]{43,128}$/;

export const newCode = () => randomBytes(32).toString('base64url');
export const newRefresh = () => 'plnr_rt_' + randomBytes(32).toString('base64url');

/** redirect_uri + query params (error or code), state passed back as is */
export function withParams(uri: string, params: Record<string, string | undefined>): string {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

/** Public OAuth endpoints are called cross-origin by browser-based MCP clients. */
export function cors(reply: FastifyReply) {
  void reply
    .header('access-control-allow-origin', '*')
    .header('access-control-allow-methods', 'GET, POST, OPTIONS')
    .header('access-control-allow-headers', 'authorization, content-type, mcp-protocol-version');
}

/** RFC 6749 error body: {error, error_description}, no caching. */
export function oauthError(
  reply: FastifyReply,
  status: number,
  error: string,
  description: string,
) {
  cors(reply);
  void reply
    .status(status)
    .header('cache-control', 'no-store')
    .send({ error, error_description: description });
}
