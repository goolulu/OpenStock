import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { authenticateMcp, McpHttpError } from '@/lib/mcp/tokens';
import { createMcpServer, canCall, isTool } from '@/lib/mcp/server';
import { TOOL_SCOPES } from '@/lib/mcp/contracts';
import { consumeMcpBudget } from '@/lib/mcp/rate-limit';
import { DomainError, toolFailure } from '@/lib/services/errors';
import { getMcpOAuthConfig, McpOAuthStatus, type McpOAuthConfig } from '@/lib/mcp/oauth-config';
import { authenticateMcpOAuth, readMcpOAuthBearer } from '@/lib/mcp/oauth-token';
import type { McpScope } from '@/lib/mcp/scopes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_BODY_BYTES = 64 * 1024;
const CORS_HEADERS = ['authorization', 'content-type', 'accept', 'mcp-protocol-version', 'mcp-session-id'];

function originAllowed(request: Request) {
    const origin = request.headers.get('origin');
    if (!origin) return true;
    const allowed = [process.env.BETTER_AUTH_URL, ...(process.env.MCP_ALLOWED_ORIGINS ?? '').split(',')];
    return allowed.some((value) => {
        try {
            const parsed = new URL(value?.trim() ?? '');
            return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password && parsed.origin === origin;
        } catch { return false; }
    });
}
function responseHeaders(request: Request) {
    const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' });
    const origin = request.headers.get('origin');
    if (origin && originAllowed(request)) {
        headers.set('Access-Control-Allow-Origin', origin);
        headers.set('Access-Control-Expose-Headers', 'Retry-After, WWW-Authenticate, Mcp-Session-Id, MCP-Protocol-Version');
    }
    return headers;
}
function errorResponse(request: Request, error: McpHttpError, oauth?: McpOAuthConfig, requiredScope?: McpScope) {
    const headers = responseHeaders(request);
    if (error.status === 401 || requiredScope) {
        let challenge = 'Bearer realm="OpenStock MCP"';
        if (oauth?.status === McpOAuthStatus.Enabled) {
            if (requiredScope) challenge += ', error="insufficient_scope"';
            challenge += ', resource_metadata="' + oauth.resourceMetadataUrl
                + '", scope="' + (requiredScope ?? oauth.scopes.join(' ')) + '"';
        }
        headers.set('WWW-Authenticate', challenge);
    }
    if (error.retryAfter) headers.set('Retry-After', String(error.retryAfter));
    return Response.json({ error: { code: error.code } }, { status: error.status, headers });
}
async function readBody(request: Request) {
    if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) throw new McpHttpError(413, 'PAYLOAD_TOO_LARGE');
    if (!request.body) return '';
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > MAX_BODY_BYTES) {
                await reader.cancel();
                throw new McpHttpError(413, 'PAYLOAD_TOO_LARGE');
            }
            chunks.push(value);
        }
    } finally { reader.releaseLock(); }
    return Buffer.concat(chunks).toString('utf8');
}

export async function POST(request: Request) {
    const oauth = getMcpOAuthConfig();
    try {
        if (!originAllowed(request)) throw new McpHttpError(403, 'ORIGIN_NOT_ALLOWED');
        const oauthToken = readMcpOAuthBearer(request);
        // Credentials use disjoint prefixes. A failure in one verifier must never fall back to the other.
        const identity = oauthToken ? await authenticateMcpOAuth(oauthToken, oauth) : await authenticateMcp(request);
        await consumeMcpBudget(identity.userId, 'requests');
        const body = await readBody(request);
        let parsed: unknown;
        try { parsed = JSON.parse(body); } catch {
            return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400, headers: responseHeaders(request) });
        }
        // Batch requests are not supported. Do not let a batch bypass creation budgets.
        if (Array.isArray(parsed)) throw new McpHttpError(400, 'BATCH_NOT_SUPPORTED');
        const message = parsed as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: { name?: unknown } } | null;
        const name = message?.params?.name;
        if (message?.jsonrpc === '2.0' && message.method === 'tools/call' && typeof name === 'string' && isTool(name)
            && (typeof message.id === 'number' || typeof message.id === 'string')) {
            if (!canCall(identity, name)) {
                if (oauthToken) return errorResponse(request, new McpHttpError(403, 'FORBIDDEN'), oauth, TOOL_SCOPES[name]);
                return Response.json({ jsonrpc: '2.0', id: message.id, result: toolFailure(new DomainError('FORBIDDEN', 'This token does not grant the required permission')) }, { headers: responseHeaders(request) });
            }
            if (TOOL_SCOPES[name].endsWith(':create')) {
                await consumeMcpBudget(identity.userId, 'creates');
            }
        }
        const server = createMcpServer(identity);
        const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true, maxRequestBodySize: MAX_BODY_BYTES });
        try {
            await server.connect(transport);
            const response = await transport.handleRequest(request, { parsedBody: parsed });
            const headers = new Headers(response.headers);
            responseHeaders(request).forEach((value, key) => headers.set(key, value));
            const payload = response.body ? await response.arrayBuffer() : null;
            return new Response(payload, { status: response.status, headers });
        } finally { await server.close(); }
    } catch (error) {
        return errorResponse(request, error instanceof McpHttpError ? error : new McpHttpError(503, 'SERVICE_UNAVAILABLE'), oauth);
    }
}
export async function OPTIONS(request: Request) {
    if (!originAllowed(request)) return errorResponse(request, new McpHttpError(403, 'ORIGIN_NOT_ALLOWED'));
    const requested = (request.headers.get('access-control-request-headers') ?? '').toLowerCase().split(',').map((value) => value.trim()).filter(Boolean);
    if (requested.some((header) => !CORS_HEADERS.includes(header)) || (request.headers.get('access-control-request-method') ?? 'POST') !== 'POST') {
        return errorResponse(request, new McpHttpError(403, 'PREFLIGHT_NOT_ALLOWED'));
    }
    const headers = responseHeaders(request);
    headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', CORS_HEADERS.join(', '));
    return new Response(null, { status: 204, headers });
}
export async function GET(request: Request) {
    // Discovery clients can start with GET. Only the anonymous GET changes:
    // the transport remains POST-only and a GET never runs a tool.
    const oauth = getMcpOAuthConfig();
    if (request.method === 'GET' && oauth.status === McpOAuthStatus.Enabled && !request.headers.has('authorization')) {
        if (!originAllowed(request)) return errorResponse(request, new McpHttpError(403, 'ORIGIN_NOT_ALLOWED'));
        return errorResponse(request, new McpHttpError(401, 'UNAUTHORIZED'), oauth);
    }
    const headers = responseHeaders(request);
    headers.set('Allow', 'POST, OPTIONS');
    return Response.json({ error: { code: 'METHOD_NOT_ALLOWED' } }, { status: 405, headers });
}
export const DELETE = GET;
export const PUT = GET;
export const PATCH = GET;
