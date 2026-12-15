import type { MiddlewareHandler } from 'hono';
import type { Env, Variables } from './types';
import { jsonError, organisationDisabled, timingSafeEqual } from './utils';
import { consumeApiRateLimit } from './api-rate-limit';

const encoder = new TextEncoder();
const MAX_CLOCK_SKEW_MS = 60_000;

async function sha256Hex(value: ArrayBuffer | string) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function hmac(secret: string, message: string) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function signMcpRequest(request: Request, secret: string, userId: string, organisationId: string) {
  const timestamp = String(Date.now());
  const url = new URL(request.url);
  const bodyHash = await sha256Hex(await request.clone().arrayBuffer());
  const canonical = [timestamp, request.method.toUpperCase(), `${url.pathname}${url.search}`, bodyHash, userId, organisationId].join('\n');
  return {
    timestamp,
    signature: await hmac(secret, canonical),
    bodyHash,
  };
}

export const mcpInternalAuth: MiddlewareHandler<{ Bindings: Env; Variables: Variables }> = async (c, next) => {
  const secret = c.env.MCP_INTERNAL_SECRET;
  const userId = c.req.header('X-InboxRhino-MCP-User') ?? '';
  const organisationId = c.req.header('X-InboxRhino-MCP-Organisation') ?? '';
  const timestamp = c.req.header('X-InboxRhino-MCP-Timestamp') ?? '';
  const signature = c.req.header('X-InboxRhino-MCP-Signature') ?? '';
  if (!secret || !userId || !organisationId || !/^\d{13}$/.test(timestamp) || !/^[a-f0-9]{64}$/.test(signature)) {
    return jsonError(c, 401, 'invalid_api_key', 'A valid Bearer API key is required.');
  }
  const timestampNumber = Number(timestamp);
  if (!Number.isSafeInteger(timestampNumber) || Math.abs(Date.now() - timestampNumber) > MAX_CLOCK_SKEW_MS) {
    return jsonError(c, 401, 'invalid_api_key', 'A valid Bearer API key is required.');
  }
  const rawRequest = c.req.raw.clone();
  const requestUrl = new URL(rawRequest.url);
  const bodyHash = await sha256Hex(await rawRequest.arrayBuffer());
  const canonical = [timestamp, rawRequest.method.toUpperCase(), `${requestUrl.pathname}${requestUrl.search}`, bodyHash, userId, organisationId].join('\n');
  const expected = await hmac(secret, canonical);
  if (!timingSafeEqual(signature, expected)) return jsonError(c, 401, 'invalid_api_key', 'A valid Bearer API key is required.');

  const member = await c.env.DB.prepare(
    `SELECT 1 AS member FROM organisation_members WHERE user_id = ? AND organisation_id = ? LIMIT 1`,
  ).bind(userId, organisationId).first<{ member: number }>();
  if (!member || await organisationDisabled(c.env.DB, organisationId)) {
    return jsonError(c, 403, 'account_disabled', 'This account is disabled or no longer has access.');
  }
  const [keyAllowed, orgAllowed] = await Promise.all([
    consumeApiRateLimit(c.env.DB, `key:mcp:${userId}`, 120),
    consumeApiRateLimit(c.env.DB, `org:${organisationId}`, 600),
  ]);
  if (!keyAllowed || !orgAllowed) {
    c.header('Retry-After', '60');
    return jsonError(c, 429, 'rate_limit_exceeded', 'Request rate limit exceeded.');
  }
  c.set('auth', { keyId: `mcp:${userId}`, organisationId });
  await next();
};

