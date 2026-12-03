import { DEFAULT_PUBLIC_CHATGPT_CLIENT_ID } from '@/lib/mcp/oauth-config';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { createServer, get as httpGet, type Server } from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { ObjectId } from 'mongodb';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/database/mongoose', async () => {
    const { default: mongo } = await import('mongoose');
    return { connectToDatabase: async () => mongo, isWorkersRuntime: () => false };
});
vi.mock('@/lib/nodemailer/reset-password', () => ({ sendPasswordResetEmail: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ origin: 'https://openstock.example.test' }) }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));

import { GET as authorizationMetadata } from '@/app/.well-known/oauth-authorization-server/api/auth/route';
import { GET as resourceMetadata } from '@/app/.well-known/oauth-protected-resource/api/mcp/route';
import { GET as authGet, POST as authPost } from '@/app/api/auth/[...all]/route';
import { GET as mcpGet, OPTIONS as mcpOptions, POST as mcpPost } from '@/app/api/mcp/route';
import { getAuth } from '@/lib/better-auth/auth';
import { signInWithEmail, signInWithSocial } from '@/lib/actions/auth.actions';
import { readMcpOAuthConsent, readMcpOAuthRequest, submitMcpOAuthConsent } from '@/lib/mcp/oauth-flow';
import { McpOAuthSetupResult, registerMcpOAuthClient } from '@/lib/mcp/oauth-registration';
import { issueToken, revokeToken } from '@/lib/mcp/tokens';
import { ensureWatchlistItem } from '@/lib/services/watchlist';

const origin = 'https://openstock.example.test';
const issuer = `${origin}/api/auth`;
const resource = `${origin}/api/mcp`;
const redirectUri = 'https://chatgpt.com/connector_platform_oauth_redirect';
const clientId = DEFAULT_PUBLIC_CHATGPT_CLIENT_ID;
const authSecret = 'fixture_better_auth_secret_0000000000000000';
const bogusClientSecret = 'fixture_incorrect_client_secret';
const resourcePath = '/.well-known/oauth-protected-resource/api/mcp';
const metadataPath = '/.well-known/oauth-authorization-server/api/auth';
const verifier = 'fixture_oauth_pkce_verifier_012345678901234567890';
const challenge = createHash('sha256').update(verifier).digest('base64url');

let database: MongoMemoryServer;
let server: Server;
let endpoint: string;
let operator: Awaited<ReturnType<typeof signUp>>;
let member: Awaited<ReturnType<typeof signUp>>;

async function signUp(username: string) {
    const email = `${username}@example.test`;
    const response = await fetch(`${endpoint}/api/auth/sign-up/email`, {
        method: 'POST', headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ name: username, email, password: 'fixture-passphrase-1234' }),
    });
    expect(response.status).toBe(200);
    const result = await response.json() as { user: { id: string } };
    const cookie = responseCookies(response);
    expect(cookie).toContain('session_token=');
    return { email, id: result.user.id, cookie };
}

function responseCookies(response: Response) {
    return response.headers.getSetCookie().map((value) => value.split(';', 1)[0]).join('; ');
}

function navigate(path: string, cookie?: string) {
    return new Promise<Response>((resolve, reject) => {
        // A browser navigation receives a redirect. Fetch itself sends sec-fetch-mode: cors.
        httpGet(endpoint + path, {
            headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate', ...(cookie ? { cookie } : {}) },
        }, (response) => {
            const chunks: Buffer[] = [];
            response.on('data', (chunk: Buffer) => chunks.push(chunk));
            response.on('error', reject);
            response.on('end', () => resolve(new Response(Buffer.concat(chunks).toString('utf8'), {
                status: response.statusCode,
                headers: response.headers as Record<string, string>,
            })));
        }).on('error', reject);
    });
}

function authorize(cookie?: string, changes: Record<string, string> = {}, omit: string[] = []) {
    const query = new URLSearchParams({
        client_id: clientId, redirect_uri: redirectUri, resource, response_type: 'code',
        code_challenge: challenge, code_challenge_method: 'S256', scope: 'watchlist:read offline_access',
        state: randomUUID(), ...changes,
    });
    for (const key of omit) query.delete(key);
    return navigate('/api/auth/oauth2/authorize?' + query, cookie);
}

function consent(url: URL, cookie: string, accept: boolean, query = url.search.slice(1)) {
    return fetch(`${endpoint}/api/auth/oauth2/consent`, {
        method: 'POST', headers: { 'content-type': 'application/json', origin, cookie },
        body: JSON.stringify({ accept, oauth_query: query }), redirect: 'manual',
    });
}

async function authorizeCode(cookie: string, changes: Record<string, string> = {}, omit: string[] = []) {
    const state = changes.state ?? randomUUID();
    const initial = await authorize(cookie, { ...changes, state }, omit);
    expect(initial.status).toBe(302);
    let next = new URL(initial.headers.get('location')!, origin);
    if (next.pathname === '/mcp/consent') {
        const response = await consent(next, cookie, true);
        expect(response.status).toBe(200);
        next = new URL((await response.json()).url, origin);
    }
    expect(`${next.origin}${next.pathname}`).toBe(redirectUri);
    expect(next.searchParams.get('state')).toBe(state);
    expect(next.searchParams.get('iss')).toBe(issuer);
    const code = next.searchParams.get('code');
    expect(code).toBeTruthy();
    return code!;
}

function oauthForm(path: 'token' | 'revoke', values: Record<string, string>) {
    return fetch(`${endpoint}/api/auth/oauth2/${path}`, {
        method: 'POST', body: new URLSearchParams({ client_id: clientId, ...values }),
        redirect: 'manual',
    });
}

function exchange(code: string, changes: Record<string, string> = {}) {
    return oauthForm('token', { grant_type: 'authorization_code', code, resource, redirect_uri: redirectUri, code_verifier: verifier, ...changes });
}

async function issueOAuthTokens(cookie: string, changes: Record<string, string> = {}) {
    const response = await exchange(await authorizeCode(cookie, changes));
    expect(response.status).toBe(200);
    return await response.json() as { access_token: string; refresh_token: string };
}

function mcpRequest(token: string | undefined, method: string, params: unknown, extraHeaders: Record<string, string> = {}) {
    return fetch(endpoint + '/api/mcp', {
        method: 'POST',
        headers: {
            'content-type': 'application/json', accept: 'application/json, text/event-stream',
            ...(token ? { authorization: 'Bearer ' + token } : {}), ...extraHeaders,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
}

function initialize(token?: string) {
    return mcpRequest(token, 'initialize', {
        protocolVersion: '2025-11-25', clientInfo: { name: 'configuration-test', version: '1' }, capabilities: {},
    });
}

async function isActiveAccessToken(token: string) {
    const instance = await getAuth();
    const record = await instance.api.verifyOpenStockMcpAccessToken({ body: { token } });
    return record.active;
}

beforeAll(async () => {
    vi.stubEnv('BETTER_AUTH_URL', origin);
    vi.stubEnv('BETTER_AUTH_SECRET', authSecret);
    vi.stubEnv('MCP_OAUTH_ENABLED', 'true');
    vi.stubEnv('MCP_OAUTH_CLIENT_ID', undefined);
    vi.stubEnv('MCP_OAUTH_CLIENT_SECRET', undefined);
    vi.stubEnv('MCP_OAUTH_REDIRECT_URI', redirectUri);
    vi.stubEnv('MCP_OAUTH_SCOPES', 'watchlist:read alerts:read watchlist:create');
    vi.stubEnv('GOOGLE_CLIENT_ID', 'fixture-google-client');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'fixture-google-secret');
    database = await MongoMemoryServer.create();
    await mongoose.connect(database.getUri(), { dbName: 'openstock-mcp-oauth-test' });
    server = createServer(async (incoming, outgoing) => {
        try {
            const chunks: Buffer[] = [];
            for await (const chunk of incoming) chunks.push(Buffer.from(chunk));
            const url = new URL(incoming.url ?? '/', endpoint);
            const request = new Request(url, {
                method: incoming.method,
                headers: incoming.headers as Record<string, string>,
                body: incoming.method === 'POST' ? Buffer.concat(chunks).toString('utf8') : undefined,
            });
            let response: Response;
            if (url.pathname === resourcePath) response = resourceMetadata();
            else if (url.pathname === metadataPath) response = authorizationMetadata();
            else if (url.pathname === '/api/mcp') {
                response = await (incoming.method === 'POST' ? mcpPost : incoming.method === 'OPTIONS' ? mcpOptions : mcpGet)(request);
            }
            else response = await (incoming.method === 'POST' ? authPost : authGet)(request);

            // Node's HTTP server needs the individual cookies, including Better Auth's signed session.
            for (const [name, value] of response.headers) {
                if (name !== 'set-cookie') outgoing.setHeader(name, value);
            }
            const cookies = response.headers.getSetCookie();
            if (cookies.length) outgoing.setHeader('Set-Cookie', cookies);
            outgoing.writeHead(response.status);
            outgoing.end(Buffer.from(await response.arrayBuffer()));
        } catch {
            outgoing.writeHead(500).end();
        }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    operator = await signUp('operator');
    member = await signUp('member');
    vi.stubEnv('MCP_OAUTH_SETUP_USER_ID', operator.id);
}, 90_000);

afterAll(async () => {
    if (server?.listening) {
        server.close();
        await once(server, 'close');
    }
    await mongoose.disconnect();
    await database?.stop();
    vi.unstubAllEnvs();
});

describe('OpenStock login continuation during MCP OAuth', () => {
    beforeAll(async () => {
        expect(await registerMcpOAuthClient(new Headers({ origin, cookie: operator.cookie })))
            .toBe(McpOAuthSetupResult.Registered);
    });

    it('resumes an OAuth sign-in in the email action and keeps normal sign-in on its dashboard path', async () => {
        const credentials = { email: member.email, password: 'fixture-passphrase-1234' };
        const initial = await authorize(undefined, { prompt: 'consent' });
        expect(initial.status).toBe(302);
        const loginUrl = new URL(initial.headers.get('location')!, origin);
        expect(loginUrl.pathname).toBe('/mcp/sign-in');
        expect(await readMcpOAuthRequest(loginUrl.search.slice(1))).toMatchObject({ scopes: ['watchlist:read', 'offline_access'] });

        const signed = loginUrl.search.slice(1);
        const result = await signInWithEmail(credentials, signed);
        expect(result).toMatchObject({ success: true, redirectTo: expect.stringContaining('/mcp/consent?') });
        const normal = await signInWithEmail(credentials);
        expect(normal.success).toBe(true);
        expect(normal).not.toHaveProperty('redirectTo');
        const altered = new URLSearchParams(signed);
        altered.set('state', 'fixture-modified-state');
        expect(await readMcpOAuthRequest(altered.toString())).toBeNull();
        expect(await signInWithEmail(credentials, altered.toString())).toMatchObject({ success: false });
    });

    it('preserves the request through an enabled Google login callback', async () => {
        const initial = await authorize(undefined, { prompt: 'consent' });
        const login = new URL(initial.headers.get('location')!, origin);
        const signed = login.search.slice(1);
        const action = await signInWithSocial('google', signed);
        expect(action).toMatchObject({ success: true, url: expect.stringContaining('https://accounts.google.com/') });

        const start = await fetch(endpoint + '/api/auth/sign-in/social', {
            method: 'POST', headers: { 'content-type': 'application/json', origin },
            body: JSON.stringify({ provider: 'google', callbackURL: '/dashboard', oauth_query: signed }),
        });
        expect(start.status).toBe(200);
        const target = new URL((await start.json()).url);
        const state = target.searchParams.get('state');
        expect(state).toBeTruthy();

        const context = await (await getAuth()).$context;
        const google = context.socialProviders.find((provider) => provider.id === 'google')!;
        const exchange = vi.spyOn(google, 'validateAuthorizationCode').mockResolvedValue({ accessToken: 'fixture-provider-token' });
        const profile = vi.spyOn(google, 'getUserInfo').mockResolvedValue({
            user: { email: 'google-oauth@example.test', name: 'Google fixture', emailVerified: true },
            data: { sub: '1234567890' },
        });
        try {
            const callback = await navigate('/api/auth/callback/google?' + new URLSearchParams({ state: state!, code: 'fixture-provider-code' }), responseCookies(start));
            expect(callback.status).toBe(302);
            const resumed = new URL(callback.headers.get('location')!, origin);
            expect(resumed.pathname).toBe('/mcp/consent');
            expect(resumed.searchParams.get('state')).toBe(login.searchParams.get('state'));
        } finally {
            exchange.mockRestore();
            profile.mockRestore();
        }
    });

    it('requires a current database session even when a browser still presents its signed session cache', async () => {
        const account = await signUp('revoked-oauth');
        const existing = await fetch(endpoint + '/api/auth/get-session', { headers: { cookie: account.cookie } });
        const cached = responseCookies(existing);
        expect(cached || account.cookie).toContain('session_data=');
        const cookie = [account.cookie, cached].filter(Boolean).join('; ');
        const approved = await authorize(cookie, { prompt: 'consent' });
        const url = new URL(approved.headers.get('location')!, origin);
        expect(url.pathname).toBe('/mcp/consent');
        const instance = await getAuth();
        const session = await instance.api.getSession({ headers: new Headers({ cookie }), query: { disableCookieCache: true } });
        expect(session?.session.token).toBeTruthy();
        await (await instance.$context).internalAdapter.deleteSession(session!.session.token);
        const rejected = await consent(url, cookie, true);
        expect(rejected.status).toBe(401);
        const restart = await authorize(cookie);
        expect(new URL(restart.headers.get('location')!, origin).pathname).toBe('/mcp/sign-in');
    });
});

describe('MCP OAuth registration on a standalone MongoDB', () => {
    const ownerHeaders = () => new Headers({ origin, cookie: operator.cookie });

    it('only allows the setup account and converges on one registration under concurrency', async () => {
        const db = mongoose.connection.db!;
        await db.collection('oauthClientResource').deleteMany({ clientId });
        await db.collection('oauthClient').deleteOne({ clientId });
        expect(await registerMcpOAuthClient(new Headers({ origin, cookie: member.cookie })))
            .toBe(McpOAuthSetupResult.Unauthorized);
        expect(await db.collection('oauthClient').countDocuments()).toBe(0);
        const results = await Promise.all([registerMcpOAuthClient(ownerHeaders()), registerMcpOAuthClient(ownerHeaders())]);
        expect(results).toEqual([McpOAuthSetupResult.Registered, McpOAuthSetupResult.Registered]);
        expect(await db.collection('oauthClient').countDocuments({ clientId })).toBe(1);
        expect(await db.collection('oauthClientResource').countDocuments({ clientId, resourceId: resource })).toBe(1);
        const client = await db.collection('oauthClient').findOne({ clientId });
        expect(client).toMatchObject({ redirectUris: [redirectUri], skipConsent: false, requirePKCE: true });
        expect(client?.clientSecret ?? null).toBeNull();
        expect(client?.tokenEndpointAuthMethod).toBe('none');
        expect(await registerMcpOAuthClient(ownerHeaders())).toBe(McpOAuthSetupResult.Registered);
    });

    it('allows a missing resource link to be retried and blocks conflicting registrations', async () => {
        const db = mongoose.connection.db!;
        await db.collection('oauthClientResource').deleteMany({ clientId });
        const resources = db.collection('oauthResource');
        const savedResource = await resources.findOne({ identifier: resource });
        expect(savedResource).toBeTruthy();
        await resources.deleteOne({ identifier: resource });
        try {
            expect(await registerMcpOAuthClient(ownerHeaders())).toBe(McpOAuthSetupResult.Unavailable);
            expect(await db.collection('oauthClient').countDocuments({ clientId })).toBe(1);
            expect(await db.collection('oauthClientResource').countDocuments({ clientId })).toBe(0);
        } finally {
            await resources.insertOne(savedResource!);
        }
        expect(await registerMcpOAuthClient(ownerHeaders())).toBe(McpOAuthSetupResult.Registered);
        expect(await db.collection('oauthClientResource').countDocuments({ clientId })).toBe(1);

        try {
            vi.stubEnv('MCP_OAUTH_REDIRECT_URI', 'https://chatgpt.com/connector/oauth/different');
            expect(await registerMcpOAuthClient(ownerHeaders())).toBe(McpOAuthSetupResult.ConfigurationMismatch);
            expect((await db.collection('oauthClient').findOne({ clientId }))?.redirectUris).toEqual([redirectUri]);
        } finally {
            vi.stubEnv('MCP_OAUTH_REDIRECT_URI', redirectUri);
        }
    });
});

describe('MCP OAuth discovery and route boundaries', () => {
    it('uses the configured public origin through an HTTP reverse proxy', async () => {
        const headers = { 'x-forwarded-host': 'different.example.test', 'x-forwarded-proto': 'http' };
        const protectedResource = await fetch(`${endpoint}${resourcePath}`, { headers });
        expect(protectedResource.status).toBe(200);
        expect(protectedResource.headers.get('cache-control')).toBe('no-store');
        expect(await protectedResource.json()).toMatchObject({
            resource, authorization_servers: [issuer], scopes_supported: ['watchlist:read', 'watchlist:create', 'alerts:read', 'offline_access'],
        });

        const metadata = await fetch(`${endpoint}${metadataPath}`, { headers });
        expect(metadata.status).toBe(200);
        expect(await metadata.json()).toMatchObject({
            issuer, authorization_endpoint: `${issuer}/oauth2/authorize`, token_endpoint: `${issuer}/oauth2/token`,
            grant_types_supported: ['authorization_code', 'refresh_token'],
            token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'],
            authorization_response_iss_parameter_supported: true,
        });
        const providerMetadata = await (await getAuth()).api.getOAuthServerConfig();
        expect(providerMetadata.issuer).toBe(issuer);
        expect(providerMetadata.code_challenge_methods_supported).toEqual(['S256']);
    });

    it('lets an anonymous GET discover OAuth but does not enable GET tool calls', async () => {
        const anonymous = await fetch(`${endpoint}/api/mcp`);
        expect(anonymous.status).toBe(401);
        expect(anonymous.headers.get('www-authenticate')).toContain(`resource_metadata="${origin}${resourcePath}"`);
        const unsupported = await fetch(`${endpoint}/api/mcp`, { headers: { Authorization: 'Bearer fixture' } });
        expect(unsupported.status).toBe(405);
    });

    it('keeps client administration, registration and introspection off the public router', async () => {
        for (const path of ['oauth2/register', 'oauth2/create-client', 'admin/oauth2/create-client', 'oauth2/introspect', 'oauth2/openstock-verify', 'verifyOpenStockMcpAccessToken']) {
            const result = await fetch(`${endpoint}/api/auth/${path}`, { method: 'POST' });
            expect(result.status).toBe(404);
        }
        expect((await fetch(`${endpoint}/api/auth/get-session`)).status).toBe(200);
        expect((await fetch(`${endpoint}/api/auth/oauth2/token`)).status).toBe(405);
    });

    it('disables discovery and authorization when the switch is off or the origin is HTTP', async () => {
        try {
            for (const enabled of ['false', 'true']) {
                vi.stubEnv('MCP_OAUTH_ENABLED', enabled);
                vi.stubEnv('BETTER_AUTH_URL', `http://${new URL(origin).hostname}`);
                expect((await fetch(`${endpoint}${resourcePath}`)).status).toBe(404);
                expect((await fetch(`${endpoint}${metadataPath}`)).status).toBe(404);
                expect((await fetch(`${endpoint}/api/auth/oauth2/authorize`)).status).toBe(404);
            }
        } finally {
            vi.stubEnv('MCP_OAUTH_ENABLED', 'true');
            vi.stubEnv('BETTER_AUTH_URL', origin);
        }
    });
});

describe('MCP authorization codes and OAuth token lifecycle', () => {
    beforeAll(async () => {
        expect(await registerMcpOAuthClient(new Headers({ origin, cookie: operator.cookie })))
            .toBe(McpOAuthSetupResult.Registered);
    });

    it('rejects unauthorized clients, redirect URLs, resources and non-S256 authorization', async () => {
        for (const [changes, status, error] of [
            [{ client_id: 'unregistered' }, 401, 'invalid_client'],
            [{ redirect_uri: 'https://different.example.test/callback' }, 400, 'invalid_request'],
            [{ resource: 'https://different.example.test/api/mcp' }, 400, 'invalid_target'],
            [{ code_challenge_method: 'plain' }, 400, 'invalid_request'],
        ] as const) {
            const response = await authorize(member.cookie, changes);
            expect(response.status).toBe(status);
            expect(response.headers.get('location')).toBeNull();
            expect(await response.json()).toMatchObject({ error });
        }
    });

    it('checks the callback, resource and S256 verifier and rejects a supplied secret for the public client', async () => {
        const code = await authorizeCode(member.cookie);
        for (const [changes, error] of [
            [{ redirect_uri: 'https://different.example.test/callback' }, 'invalid_grant'],
            [{ resource: 'https://different.example.test/api/mcp' }, 'invalid_target'],
            [{ client_secret: bogusClientSecret }, 'invalid_client'],
            [{ code_verifier: `${verifier}-different` }, 'invalid_grant'],
        ] as const) {
            const response = await exchange(code, changes);
            expect(response.status).toBeGreaterThanOrEqual(400);
            expect(await response.json()).toMatchObject({ error });
        }
    });

    it('binds a manual public-client request without resource or scope to the registered OpenStock resource', async () => {
        const pendingLogin = await authorize(undefined, {}, ['resource', 'scope']);
        expect(pendingLogin.status).toBe(302);
        expect(new URL(pendingLogin.headers.get('location')!, origin).pathname).toBe('/mcp/sign-in');

        const account = await signUp('manual-public-client');
        const code = await authorizeCode(account.cookie, {}, ['resource', 'scope']);
        const reply = await oauthForm('token', {
            grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier,
        });
        expect(reply.status).toBe(200);
        const tokens = await reply.json();
        expect(tokens.scope.split(' ').sort()).toEqual(['alerts:read', 'offline_access', 'watchlist:create', 'watchlist:read']);
        const token = await (await getAuth()).api.verifyOpenStockMcpAccessToken({ body: { token: tokens.access_token } });
        expect(token).toMatchObject({ active: true, aud: resource });
    });

    it('does not default an explicitly empty or repeated resource', async () => {
        const empty = await authorize(undefined, { resource: '' });
        expect(empty.status).toBe(400);
        expect(await empty.json()).toMatchObject({ error: 'invalid_target' });
        const query = new URLSearchParams({ resource });
        query.append('resource', resource);
        const duplicate = await navigate('/api/auth/oauth2/authorize?' + query);
        expect(duplicate.status).toBe(400);
        expect(await duplicate.json()).toMatchObject({ error: 'invalid_target' });
    });

    it('exchanges an unreplayed code and rejects a second redemption', async () => {
        const code = await authorizeCode(member.cookie);
        const accepted = await exchange(code);
        expect(accepted.status).toBe(200);
        expect(accepted.headers.get('cache-control')).toBe('no-store');
        const tokens = await accepted.json();
        expect(tokens).toMatchObject({
            access_token: expect.stringMatching(/^ost_oauth_at_/),
            refresh_token: expect.stringMatching(/^ost_oauth_rt_/),
            token_type: 'Bearer',
        });
        const duplicate = await exchange(code);
        expect(duplicate.status).toBe(400);
        expect(await duplicate.json()).toMatchObject({ error: 'invalid_grant' });
        expect(await isActiveAccessToken(tokens.access_token)).toBe(false);
    });

    it('never issues two token pairs when the same code is redeemed in parallel', async () => {
        const code = await authorizeCode(member.cookie);
        const attempts = await Promise.all([exchange(code), exchange(code)]);
        const rejected = attempts.filter((item) => !item.ok);
        // Replay cleanup can also interrupt the first request's token issuance.
        expect(rejected.length).toBeGreaterThanOrEqual(1);
        for (const response of rejected) {
            expect(response.status).toBe(400);
            const payload = await response.json();
            expect(payload).toMatchObject({ error: 'invalid_grant' });
            expect(payload).not.toHaveProperty('access_token');
        }
    });

    it('rotates refresh tokens and rejects replay with no active access token in that family', async () => {
        const initial = await exchange(await authorizeCode(member.cookie));
        expect(initial.status).toBe(200);
        const { refresh_token: refreshToken } = await initial.json();
        const refresh = { grant_type: 'refresh_token', refresh_token: refreshToken };
        const wrongResource = await oauthForm('token', { ...refresh, resource: 'https://different.example.test/api/mcp' });
        expect(await wrongResource.json()).toMatchObject({ error: 'invalid_target' });
        const expandedScope = await oauthForm('token', { ...refresh, scope: 'watchlist:read alerts:read' });
        expect(await expandedScope.json()).toMatchObject({ error: 'invalid_scope' });

        const rotated = await oauthForm('token', refresh);
        expect(rotated.status).toBe(200);
        const newTokens = await rotated.json();
        expect(newTokens.refresh_token).not.toBe(refreshToken);
        expect(await isActiveAccessToken(newTokens.access_token)).toBe(true);
        const replay = await oauthForm('token', refresh);
        expect(await replay.json()).toMatchObject({ error: 'invalid_grant' });
        expect(await isActiveAccessToken(newTokens.access_token)).toBe(false);
    });

    it('revokes a refresh token and the opaque access token issued with it', async () => {
        const initial = await exchange(await authorizeCode(member.cookie));
        expect(initial.status).toBe(200);
        const tokens = await initial.json();
        expect(await isActiveAccessToken(tokens.access_token)).toBe(true);
        const revoke = await oauthForm('revoke', { token: tokens.refresh_token, token_type_hint: 'refresh_token' });
        expect(revoke.status).toBe(200);
        expect(await isActiveAccessToken(tokens.access_token)).toBe(false);
        const refresh = await oauthForm('token', { grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
        expect(await refresh.json()).toMatchObject({ error: 'invalid_grant' });
    });
});

describe('OpenStock MCP OAuth consent', () => {
    beforeAll(async () => {
        expect(await registerMcpOAuthClient(new Headers({ origin, cookie: operator.cookie })))
            .toBe(McpOAuthSetupResult.Registered);
    });

    it('shows the current account and signed scope list before allowing or denying', async () => {
        const user = await signUp('consent-user');
        const state = randomUUID();
        const prompt = await authorize(user.cookie, { state });
        const detailsUrl = new URL(prompt.headers.get('location')!, origin);
        expect(detailsUrl.pathname).toBe('/mcp/consent');
        const query = detailsUrl.search.slice(1);
        const headers = new Headers({ cookie: user.cookie, origin });
        expect(await readMcpOAuthConsent(query, headers)).toMatchObject({
            account: { id: user.id, email: user.email }, request: { scopes: ['watchlist:read', 'offline_access'] },
        });
        expect(await submitMcpOAuthConsent(query, member.id, true, headers)).toBeUndefined();

        const denied = new URL((await submitMcpOAuthConsent(query, user.id, false, headers))!);
        expect(denied.href.startsWith(redirectUri + '?')).toBe(true);
        expect(denied.searchParams.get('error')).toBe('access_denied');
        expect(denied.searchParams.get('state')).toBe(state);
        expect(denied.searchParams.get('iss')).toBe(issuer);
        expect(denied.searchParams.has('code')).toBe(false);

        const fresh = await authorize(user.cookie, { state });
        const newPrompt = new URL(fresh.headers.get('location')!, origin);
        expect(newPrompt.pathname).toBe('/mcp/consent');
        const allowed = new URL((await submitMcpOAuthConsent(newPrompt.search.slice(1), user.id, true, headers))!);
        expect(allowed.href.startsWith(redirectUri + '?')).toBe(true);
        expect(allowed.searchParams.get('state')).toBe(state);
        expect(allowed.searchParams.get('code')).toBeTruthy();
    });

    it('rejects unregistered scopes and asks again when adding a permitted write scope', async () => {
        const user = await signUp('consent-writer');
        await authorizeCode(user.cookie);
        const invalid = await authorize(user.cookie, { scope: 'watchlist:read signals:create' });
        expect(invalid.status).toBe(400);
        expect(await invalid.json()).toMatchObject({ error: 'invalid_scope' });

        const expanded = await authorize(user.cookie, { scope: 'watchlist:read watchlist:create offline_access' });
        const expandedUrl = new URL(expanded.headers.get('location')!, origin);
        expect(expandedUrl.pathname).toBe('/mcp/consent');
        const headers = new Headers({ cookie: user.cookie, origin });
        expect(await readMcpOAuthConsent(expandedUrl.search.slice(1), headers)).toMatchObject({
            request: { scopes: ['watchlist:read', 'watchlist:create', 'offline_access'] },
        });
    });
});

describe('Bearer credentials on the OpenStock MCP route', () => {
    beforeAll(async () => {
        expect(await registerMcpOAuthClient(new Headers({ origin, cookie: operator.cookie })))
            .toBe(McpOAuthSetupResult.Registered);
    });

    it('challenges for OAuth, accepts a valid access token and keeps personal tokens compatible', async () => {
        const user = await signUp('oauth-credentials');
        const denied = await initialize();
        expect(denied.status).toBe(401);
        expect(denied.headers.get('www-authenticate')).toContain('resource_metadata="' + origin + resourcePath + '"');
        const oauth = await issueOAuthTokens(user.cookie);
        const personal = await issueToken(user.id, { name: 'Fixture', scopes: ['watchlist:read'] });
        expect((await initialize(oauth.access_token)).status).toBe(200);
        expect((await initialize(personal.token)).status).toBe(200);
        expect((await initialize(oauth.refresh_token)).status).toBe(401);
        expect((await initialize('ost_oauth_at_fixture-unknown')).status).toBe(401);
        expect((await mcpRequest(undefined, 'tools/list', {}, { cookie: user.cookie })).status).toBe(401);
        expect((await mcpRequest(undefined, 'tools/list', {}, { 'x-client-id': clientId })).status).toBe(401);

        try {
            vi.stubEnv('MCP_OAUTH_ENABLED', 'false');
            const disabled = await initialize(oauth.access_token);
            expect(disabled.status).toBe(401);
            expect(disabled.headers.get('www-authenticate')).toBe('Bearer realm="OpenStock MCP"');
            expect((await initialize(personal.token)).status).toBe(200);
        } finally {
            vi.stubEnv('MCP_OAUTH_ENABLED', 'true');
        }
        await revokeToken(user.id, personal.metadata.id);
        expect((await initialize(personal.token)).status).toBe(401);
        const revoked = await oauthForm('revoke', { token: oauth.refresh_token, token_type_hint: 'refresh_token' });
        expect(revoked.status).toBe(200);
        expect((await initialize(oauth.access_token)).status).toBe(401);
    });

    it('rejects expired, foreign-resource and foreign-client tokens and tokens for deleted accounts', async () => {
        const user = await signUp('oauth-token-owner');
        const oauth = await issueOAuthTokens(user.cookie);
        const db = mongoose.connection.db!;
        const accessTokens = db.collection('oauthAccessToken');
        const original = await accessTokens.findOne({ userId: new ObjectId(user.id), clientId });
        expect(original).toBeTruthy();
        const filter = { _id: original!._id };
        for (const changed of [
            { expiresAt: new Date(0) },
            { resources: ['https://different.example.test/api/mcp'] },
            { clientId: 'other-oauth-client' },
        ]) {
            await accessTokens.updateOne(filter, { $set: changed });
            expect((await initialize(oauth.access_token)).status).toBe(401);
            await accessTokens.replaceOne(filter, original!);
        }
        await db.collection('user').deleteOne({ _id: new ObjectId(user.id) });
        expect((await initialize(oauth.access_token)).status).toBe(401);
    });

    it('returns a retryable service failure when token verification storage is unavailable', async () => {
        const oauth = await issueOAuthTokens(member.cookie);
        const instance = await getAuth();
        const verify = vi.spyOn(instance.api, 'verifyOpenStockMcpAccessToken').mockRejectedValueOnce(new Error('fixture private storage details'));
        try {
            const response = await initialize(oauth.access_token);
            expect(response.status).toBe(503);
            expect(await response.json()).toEqual({ error: { code: 'SERVICE_UNAVAILABLE' } });
        } finally {
            verify.mockRestore();
        }
    });

    it('limits OAuth discovery and tool calls to the current scopes and account', async () => {
        const reader = await signUp('oauth-reader');
        const other = await signUp('other-reader');
        await ensureWatchlistItem(reader.id, 'AAPL', 'Apple');
        await ensureWatchlistItem(other.id, 'MSFT', 'Microsoft');
        const oauth = await issueOAuthTokens(reader.cookie);
        const personal = await issueToken(reader.id, { name: 'Read-only fixture', scopes: ['watchlist:read'] });
        const list = await mcpRequest(oauth.access_token, 'tools/list', {});
        expect(list.status).toBe(200);
        expect((await list.json()).result.tools.map((tool: { name: string }) => tool.name).sort())
            .toEqual(['get_watchlist', 'list_watchlist_groups']);

        const watchlist = await mcpRequest(oauth.access_token, 'tools/call', { name: 'get_watchlist', arguments: {} });
        expect((await watchlist.json()).result.structuredContent.items).toMatchObject([{ symbol: 'AAPL' }]);
        const deniedTool = { name: 'add_to_watchlist', arguments: { symbol: 'MSFT' } };
        const deniedOAuth = await mcpRequest(oauth.access_token, 'tools/call', deniedTool);
        expect(deniedOAuth.status).toBe(403);
        expect(deniedOAuth.headers.get('www-authenticate')).toContain('error="insufficient_scope"');
        expect(deniedOAuth.headers.get('www-authenticate')).toContain('scope="watchlist:create"');
        expect(deniedOAuth.headers.get('www-authenticate')).toContain('resource_metadata="' + origin + resourcePath + '"');
        const deniedPersonal = await mcpRequest(personal.token, 'tools/call', deniedTool);
        expect(deniedPersonal.status).toBe(200);
        expect((await deniedPersonal.json()).result.structuredContent.error.code).toBe('FORBIDDEN');
        expect((await mcpRequest(oauth.access_token, 'tools/list', {}, { origin: 'https://different.example.test' })).status).toBe(403);
        expect((await mcpRequest(oauth.access_token, 'tools/list', { value: 'x'.repeat(65_537) })).status).toBe(413);
    });

    it('counts OAuth and personal tokens against the same request and write budgets', async () => {
        const member = await signUp('oauth-quota-owner');
        const other = await signUp('oauth-quota-other');
        const oauth = await issueOAuthTokens(member.cookie, { scope: 'watchlist:read watchlist:create offline_access' });
        const personal = await issueToken(member.id, { name: 'Quota fixture', scopes: ['watchlist:read', 'watchlist:create'] });
        const otherToken = await issueToken(other.id, { name: 'Separate quota', scopes: ['watchlist:read'] });
        const now = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
        try {
            const start = Math.floor(now / 60_000) * 60_000;
            const requestId = JSON.stringify([member.id, 'requests', start]);
            const createId = JSON.stringify([member.id, 'creates', start]);
            const quotas = mongoose.connection.db!.collection<{ _id: string; count: number; expiresAt: Date }>('mcp_rate_limits');
            await quotas.insertMany([
                { _id: requestId, count: 119, expiresAt: new Date(start + 120_000) },
                { _id: createId, count: 29, expiresAt: new Date(start + 120_000) },
            ]);
            expect((await initialize(personal.token)).status).toBe(200);
            const tooMany = await initialize(oauth.access_token);
            expect(tooMany.status).toBe(429);
            expect(Number(tooMany.headers.get('retry-after'))).toBeGreaterThan(0);
            expect((await initialize(otherToken.token)).status).toBe(200);

            await quotas.updateOne({ _id: requestId }, { $set: { count: 0 } });
            const added = await mcpRequest(oauth.access_token, 'tools/call', { name: 'add_to_watchlist', arguments: { symbol: 'AAPL' } });
            expect(await added.json()).toMatchObject({ result: { structuredContent: { item: { symbol: 'AAPL' } } } });
            const blocked = await mcpRequest(personal.token, 'tools/call', { name: 'add_to_watchlist', arguments: { symbol: 'MSFT' } });
            expect(blocked.status).toBe(429);
            const watchlist = await mcpRequest(oauth.access_token, 'tools/call', { name: 'get_watchlist', arguments: {} });
            expect((await watchlist.json()).result.structuredContent.items).toMatchObject([{ symbol: 'AAPL' }]);
        } finally {
            clock.mockRestore();
        }
    });

    it('keeps secrets out of diagnostics and returns uncached OAuth responses', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {});
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const code = await authorizeCode(member.cookie);
            const issued = await exchange(code);
            expect(issued.status).toBe(200);
            expect(issued.headers.get('cache-control')).toBe('no-store');
            const tokens = await issued.json() as { access_token: string; refresh_token: string };
            const revoked = await oauthForm('revoke', { token: tokens.refresh_token, token_type_hint: 'refresh_token' });
            expect(revoked.status).toBe(200);
            expect(revoked.headers.get('cache-control')).toBe('no-store');
            expect((await initialize(tokens.access_token)).status).toBe(401);

            const instance = await getAuth();
            const fixturePayload = [code, bogusClientSecret, member.cookie, tokens.access_token, tokens.refresh_token];
            (await instance.$context).logger.error(fixturePayload.join(' '), fixturePayload);
            const handler = vi.spyOn(instance, 'handler')
                .mockResolvedValueOnce(new Response(fixturePayload.join(' '), { status: 500 }));
            try {
                const failure = await exchange(code);
                expect(failure.status).toBe(503);
                expect(failure.headers.get('cache-control')).toBe('no-store');
                expect(await failure.json()).toEqual({ error: 'temporarily_unavailable' });
            } finally {
                handler.mockRestore();
            }
            expect(info.mock.calls).toContainEqual([
                'MCP OAuth request completed', { pathname: '/api/auth/oauth2/revoke', status: 200, clientId },
            ]);
            expect(warn.mock.calls).toContainEqual([
                'MCP OAuth access token rejected', { clientId, reason: 'inactive' },
            ]);
            const diagnostic = JSON.stringify([...info.mock.calls, ...warn.mock.calls, ...error.mock.calls]);
            for (const secret of fixturePayload) expect(diagnostic).not.toContain(secret);
        } finally {
            info.mockRestore();
            warn.mockRestore();
            error.mockRestore();
        }
    });

    it('signs in, grants consent, calls MCP with the official client, refreshes and revokes', async () => {
        const user = await signUp('oauth-end-to-end');
        await ensureWatchlistItem(user.id, 'AAPL', 'Apple');
        const missingSession = await authorize(undefined, { prompt: 'consent' });
        const login = new URL(missingSession.headers.get('location')!, origin);
        expect(login.pathname).toBe('/mcp/sign-in');
        const signIn = await fetch(endpoint + '/api/auth/sign-in/email', {
            method: 'POST', headers: { 'content-type': 'application/json', origin },
            body: JSON.stringify({ email: user.email, password: 'fixture-passphrase-1234', oauth_query: login.search.slice(1) }),
        });
        expect(signIn.status).toBe(200);
        const consentUrl = new URL((await signIn.json()).url, origin);
        expect(consentUrl.pathname).toBe('/mcp/consent');
        const decision = await submitMcpOAuthConsent(
            consentUrl.search.slice(1), user.id, true, new Headers({ origin, cookie: responseCookies(signIn) }),
        );
        const callback = new URL(decision!);
        const issued = await exchange(callback.searchParams.get('code')!);
        expect(issued.status).toBe(200);
        const tokens = await issued.json() as { access_token: string; refresh_token: string };

        const client = new Client({ name: 'openstock-oauth-integration', version: '1.0.0' });
        try {
            await client.connect(new StreamableHTTPClientTransport(new URL(endpoint + '/api/mcp'), {
                requestInit: { headers: { authorization: 'Bearer ' + tokens.access_token } },
            }));
            expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(['get_watchlist', 'list_watchlist_groups']);
            expect((await client.callTool({ name: 'get_watchlist', arguments: {} })).structuredContent)
                .toMatchObject({ items: [{ symbol: 'AAPL' }] });
        } finally {
            await client.close();
        }

        const refresh = await oauthForm('token', { grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
        expect(refresh.status).toBe(200);
        const refreshed = await refresh.json() as { access_token: string; refresh_token: string };
        expect((await initialize(refreshed.access_token)).status).toBe(200);
        const revoke = await oauthForm('revoke', { token: refreshed.refresh_token, token_type_hint: 'refresh_token' });
        expect(revoke.status).toBe(200);
        expect((await initialize(refreshed.access_token)).status).toBe(401);
    });
});
