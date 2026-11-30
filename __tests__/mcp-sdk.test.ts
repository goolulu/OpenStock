import { createServer } from 'node:http';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { McpServer, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { z } from 'zod';

describe('official MCP v2 Web HTTP adapter', () => {
    it('discovers and calls a tool through actual HTTP', async () => {
        const http = createServer(async (req, res) => {
            const server = new McpServer({ name: 'test', version: '1.0.0' });
            server.registerTool('echo', { inputSchema: z.strictObject({ value: z.string() }) }, async ({ value }) => ({
                content: [{ type: 'text', text: value }],
            }));
            const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
            await server.connect(transport);
            try {
                const chunks: Buffer[] = [];
                for await (const chunk of req) chunks.push(Buffer.from(chunk));
                const request = new Request(`http://127.0.0.1${req.url}`, {
                    method: req.method, headers: req.headers as Record<string, string>,
                    ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}),
                });
                const response = await transport.handleRequest(request);
                res.writeHead(response.status, Object.fromEntries(response.headers));
                res.end(Buffer.from(await response.arrayBuffer()));
            } finally { await server.close(); }
        });
        http.listen(0, '127.0.0.1');
        await once(http, 'listening');
        const address = http.address() as { port: number };
        const client = new Client({ name: 'test-client', version: '1.0.0' });
        try {
            await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${address.port}/api/mcp`)));
            expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['echo']);
            expect((await client.callTool({ name: 'echo', arguments: { value: 'works' } })).content).toEqual([{ type: 'text', text: 'works' }]);
        } finally { await client.close(); http.close(); await once(http, 'close'); }
    });
});
