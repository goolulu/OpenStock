import { DEFAULT_CHATGPT_CLIENT_ID, deriveMcpClientSecret } from '../lib/mcp/oauth-client-credentials.mjs';

try {
    const env = process.env;
    if (env.MCP_OAUTH_ENABLED?.trim() !== 'true') throw new Error('MCP OAuth is not enabled.');
    const site = new URL(env.BETTER_AUTH_URL);
    if (site.protocol !== 'https:' || site.username || site.password || site.pathname !== '/' || site.search || site.hash) {
        throw new Error('BETTER_AUTH_URL must be a public HTTPS origin.');
    }
    const clientId = env.MCP_OAUTH_CLIENT_ID || DEFAULT_CHATGPT_CLIENT_ID;
    if (!/^[a-zA-Z0-9._~-]{1,128}$/.test(clientId)) throw new Error('Invalid MCP_OAUTH_CLIENT_ID.');
    const root = env.BETTER_AUTH_SECRET || env.AUTH_SECRET;
    const secret = env.MCP_OAUTH_CLIENT_SECRET ?? (
        root?.trim().length >= 32 ? deriveMcpClientSecret(root, site.origin, clientId) : ''
    );
    if (!/^[a-zA-Z0-9_-]{32,128}$/.test(secret)) throw new Error('No valid OAuth client secret is available.');
    if (!process.stdout.isTTY) throw new Error('Use a private interactive terminal; refusing to print a secret to a pipe or log.');
    process.stdout.write('MCP Server URL: '+site.origin+'/api/mcp\nClient ID: '+clientId+'\nClient Secret: '+secret+'\n');
} catch (error) {
    // URL parser errors may include input. Never echo the environment.
    console.error(error?.code === 'ERR_INVALID_URL' ? 'BETTER_AUTH_URL must be a public HTTPS origin.' : error.message);
    process.exitCode = 1;
}
