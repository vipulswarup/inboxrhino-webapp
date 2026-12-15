// @vitest-environment node

import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import worker from './mcp';
import { verifyFirebaseIdToken } from './firebase-auth';

vi.mock('cloudflare:workers', () => ({ WorkerEntrypoint: class {} }));
vi.mock('./firebase-auth', () => ({ verifyFirebaseIdToken: vi.fn() }));

const issuer = 'https://mcp.inboxrhino.in';
const appOrigin = 'https://app.inboxrhino.in';
const redirectUri = 'https://client.example.com/callback';
const verifier = 'test-code-verifier-for-inboxrhino-mcp-consent';

function setup() {
  const kv = new Map<string, string>();
  const now = Math.floor(Date.now() / 1_000);
  vi.mocked(verifyFirebaseIdToken).mockResolvedValue({
    sub: 'firebase_user', email: 'user@example.com', email_verified: true,
    auth_time: now, iat: now, exp: now + 3600, iss: 'firebase', aud: 'test',
  });
  const api = vi.fn(async (request: Request) => {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/console/me') {
      return Response.json({ user: { id: 'user_test', email_verified: true }, organisation: { id: 'org_test' } });
    }
    if (pathname === '/health') return Response.json({ status: 'ok', service: 'inboxrhino-api' });
    if (pathname === '/v1/inboxes' && request.method === 'POST') {
      return Response.json({ data: { id: 'inbox_test' } }, { status: 201 });
    }
    if (pathname === '/v1/inboxes/inbox_test' || pathname === '/v1/messages/msg_test') {
      return new Response(null, { status: 204 });
    }
    if (pathname === '/v1/inboxes/inbox_test/messages') {
      return Response.json({ data: [], next_cursor: null });
    }
    return Response.json({ error: { code: 'message_not_found' } }, { status: 404 });
  });
  const env = {
    OAUTH_KV: {
      get: async (key: string, format?: string | { type?: string }) => {
        const value = kv.get(key);
        if (value === undefined) return null;
        return (typeof format === 'string' ? format : format?.type) === 'json' ? JSON.parse(value) : value;
      },
      put: async (key: string, value: string) => { kv.set(key, value); },
      delete: async (key: string) => { kv.delete(key); },
      list: async ({ prefix = '' } = {}) => ({ keys: [...kv.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
    },
    MCP_INTERNAL_SECRET: 'test-service-secret',
    MCP_PUBLIC_URL: issuer,
    AUTHORIZATION_ISSUER: issuer,
    APP_ORIGIN: appOrigin,
    FIREBASE_PROJECT_ID: 'test',
    INBOXRHINO_API: { fetch: api },
  } as unknown as Parameters<typeof worker.fetch>[1];
  const request = (path: string, init?: RequestInit) => worker.fetch(new Request(new URL(path, issuer), init), env, {
    props: {}, waitUntil() {}, passThroughOnException() {},
  } as unknown as ExecutionContext);

  async function authorize({ write, scope }: { write: boolean; scope: string }) {
    const registration = await request('/oauth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [redirectUri], token_endpoint_auth_method: 'none', client_name: 'Test MCP client' }),
    });
    expect(registration.status).toBe(201);
    const { client_id } = await registration.json() as { client_id: string };
    const start = await request(`/authorize?${new URLSearchParams({
      client_id, redirect_uri: redirectUri, response_type: 'code', scope, state: 'test-state',
      resource: `${issuer}/mcp`, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    })}`);
    expect(start.status).toBe(302);
    const handle = new URL(start.headers.get('Location')!).searchParams.get('handle')!;
    const cookie = start.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
    const continued = await request('/firebase/continue', {
      method: 'POST', headers: { Origin: appOrigin, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle, id_token: 'mock-firebase-token' }),
    });
    expect(continued.status).toBe(200);
    const consent = await request(`/authorize/consent?${new URLSearchParams({ handle })}`, { headers: { Cookie: cookie } });
    const page = await consent.text();
    expect(page).toContain('type="checkbox" name="allow_write" value="yes"');
    expect(page).not.toMatch(/<input[^>]*name="allow_write"[^>]*\bchecked\b/);
    const approved = await request('/authorize/consent', {
      method: 'POST', headers: { Cookie: cookie },
      body: new URLSearchParams({ handle, decision: 'approve', ...(write ? { allow_write: 'yes' } : {}) }),
    });
    const next = /href="(https:\/\/client\.example\.com\/callback\?[^"\s]+)"/.exec(await approved.text());
    expect(next).not.toBeNull();
    const code = new URL(next![1].replaceAll('&#38;', '&')).searchParams.get('code')!;
    const tokenResponse = await request('/oauth/token', {
      method: 'POST', body: new URLSearchParams({
        grant_type: 'authorization_code', client_id, redirect_uri: redirectUri, code, code_verifier: verifier, resource: `${issuer}/mcp`,
      }),
    });
    expect(tokenResponse.status).toBe(200);
    api.mockClear();
    return tokenResponse.json() as Promise<{ access_token: string; scope: string }>;
  }

  async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
    const response = await request('/mcp', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    expect(response.status).toBe(200);
    return response.json() as Promise<{
      result?: { tools?: { name: string; annotations: Record<string, boolean> }[]; isError?: boolean; content?: { text: string }[] };
      error?: unknown;
    }>;
  }
  return { api, authorize, rpc };
}

describe('InboxRhino MCP', () => {
  it('keeps a grant read-only without write consent even when the client requests write access', async () => {
    const { api, authorize, rpc } = setup();
    const { access_token, scope } = await authorize({ write: false, scope: 'inbox:read inbox:write' });
    expect(scope).toBe('inbox:read');
    const { result } = await rpc(access_token, 'tools/list');
    expect(result?.tools?.map(({ name }) => name)).toEqual([
      'list_inboxes', 'get_inbox', 'list_emails', 'wait_for_email', 'get_email', 'get_usage', 'get_health',
    ]);
    for (const name of ['create_inbox', 'delete_inbox', 'delete_email']) {
      const call = await rpc(access_token, 'tools/call', { name, arguments: {} });
      expect(call.error ?? call.result?.isError).toBeTruthy();
    }
    expect(api).not.toHaveBeenCalled();
  });

  it('enables writes with explicit consent and forwards them to the signed API', async () => {
    const { api, authorize, rpc } = setup();
    const { access_token, scope } = await authorize({ write: true, scope: 'inbox:read' });
    expect(scope).toBe('inbox:read inbox:write');
    const { result } = await rpc(access_token, 'tools/list');
    expect(result?.tools?.filter(({ annotations }) => annotations.destructiveHint).map(({ name }) => name)).toEqual(['delete_inbox', 'delete_email']);
    const call = async (name: string, args: Record<string, unknown>) => (await rpc(access_token, 'tools/call', { name, arguments: args })).result;
    expect((await call('create_inbox', { prefix: 'Checkout-Sandbox', idempotency_key: 'unique-checkout' }))?.content?.[0].text).toContain('inbox_test');
    const [create] = api.mock.calls[0];
    expect(create.method).toBe('POST');
    expect(create.headers.get('Idempotency-Key')).toBe('unique-checkout');
    expect(create.headers.get('X-InboxRhino-MCP-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(await create.json()).toEqual({ prefix: 'Checkout-Sandbox' });

    expect((await call('delete_email', { message_id: 'msg_test' }))?.content?.[0].text).toBe('{"deleted":true,"message_id":"msg_test"}');
    expect((await call('delete_inbox', { inbox_id: 'inbox_test' }))?.content?.[0].text).toBe('{"deleted":true,"inbox_id":"inbox_test"}');
    expect(api.mock.calls.slice(1).map(([request]) => [request.method, new URL(request.url).pathname])).toEqual([
      ['DELETE', '/v1/messages/msg_test'], ['DELETE', '/v1/inboxes/inbox_test'],
    ]);
    const missing = await call('delete_email', { message_id: 'msg_missing' });
    expect(missing).toMatchObject({ isError: true, content: [{ text: '{"error":{"code":"message_not_found"}}' }] });
  });

  it('exposes health and forwards all message filters with pagination for read-only clients', async () => {
    const { api, authorize, rpc } = setup();
    const { access_token } = await authorize({ write: false, scope: 'inbox:read' });
    const health = await rpc(access_token, 'tools/call', { name: 'get_health', arguments: {} });
    expect(health.result?.content?.[0].text).toContain('"status":"ok"');
    const filters = { cursor: 'cursor-token', subject: 'Order + receipt', sender: 'orders@example.com', sender_domain: 'example.com', received_after: '2026-12-15T10:00:00Z' };
    const page = await rpc(access_token, 'tools/call', { name: 'list_emails', arguments: { inbox_id: 'inbox_test', limit: 5, ...filters } });
    expect(page.result?.content?.[0].text).toContain('"next_cursor":null');
    const url = new URL(api.mock.calls[1][0].url);
    expect(url.pathname).toBe('/v1/inboxes/inbox_test/messages');
    expect(Object.fromEntries(url.searchParams)).toEqual({ limit: '5', wait_seconds: '0', ...filters });
  });
});
