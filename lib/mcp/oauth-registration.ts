import { isAPIError } from 'better-auth/api';
import { MongoServerError } from 'mongodb';
import { connectToDatabase } from '@/database/mongoose';
import { getAuth, readAuthoritativeSession } from '@/lib/better-auth/auth';
import { getMcpOAuthConfig, McpOAuthStatus, type EnabledMcpOAuthConfig } from './oauth-config';
import { MCP_OAUTH_ACCESS_PREFIX, MCP_OAUTH_GRANT_TYPES } from './oauth-provider';

export enum McpOAuthSetupResult {
    Registered = 'registered',
    Unauthorized = 'unauthorized',
    ConfigurationMismatch = 'configurationMismatch',
    Unavailable = 'unavailable',
}

enum SetupStage {
    Session = 'session',
    Client = 'client',
    Credentials = 'credentials',
    Resource = 'resource',
}

/** Public registration policy fields as stored by Better Auth in MongoDB. */
type StoredClientPolicy = {
    clientId: string;
    disabled?: boolean;
    requirePKCE?: boolean;
    skipConsent?: boolean;
    scopes?: string[];
    grantTypes?: string[];
    redirectUris?: string[];
    tokenEndpointAuthMethod?: string;
    subjectType?: string;
};

function hasSameValues(stored: string[] | undefined, expected: readonly string[]): boolean {
    return stored?.length === expected.length && expected.every((value) => stored.includes(value));
}

function matchesRegistration(client: StoredClientPolicy, config: EnabledMcpOAuthConfig): boolean {
    return !client.disabled && client.requirePKCE === true && client.skipConsent === false
        && client.subjectType === 'public' && client.tokenEndpointAuthMethod === config.tokenAuthMethod
        && hasSameValues(client.scopes, config.scopes) && hasSameValues(client.grantTypes, MCP_OAUTH_GRANT_TYPES)
        && hasSameValues(client.redirectUris, [config.redirectUri]);
}

export async function registerMcpOAuthClient(requestHeaders: Headers): Promise<McpOAuthSetupResult> {
    const config = getMcpOAuthConfig();
    if (config.status !== McpOAuthStatus.Enabled || !config.setupUserId) return McpOAuthSetupResult.Unauthorized;

    let stage = SetupStage.Session;
    try {
        const session = await readAuthoritativeSession(requestHeaders);
        if (session?.user.id !== config.setupUserId) return McpOAuthSetupResult.Unauthorized;

        stage = SetupStage.Client;
        const instance = await getAuth();
        const db = (await connectToDatabase()).connection.db;
        if (!db || !instance.api.adminCreateOAuthClient) return McpOAuthSetupResult.Unavailable;
        const clients = db.collection<StoredClientPolicy>('oauthClient');
        const policyFields = {
            disabled: 1, requirePKCE: 1, skipConsent: 1, scopes: 1, grantTypes: 1,
            redirectUris: 1, tokenEndpointAuthMethod: 1, subjectType: 1,
        };
        const readClient = () => clients.findOne({ clientId: config.clientId }, { projection: policyFields });

        let client = await readClient();
        if (!client) {
            try {
                await instance.api.adminCreateOAuthClient({
                    headers: requestHeaders,
                    body: {
                        client_name: 'ChatGPT',
                        redirect_uris: [config.redirectUri],
                        scope: config.scopes.join(' '),
                        token_endpoint_auth_method: config.tokenAuthMethod,
                        grant_types: [...MCP_OAUTH_GRANT_TYPES],
                        response_types: ['code'],
                        require_pkce: true,
                        skip_consent: false,
                        application_type: 'web',
                        subject_type: 'public',
                    },
                });
            } catch (error) {
                // Another instance may have registered this ID while the first read was in flight.
                client = await readClient();
                if (!client) throw error;
            }
            client ??= await readClient();
        }
        if (!client || !matchesRegistration(client, config)) return McpOAuthSetupResult.ConfigurationMismatch;

        if (config.tokenAuthMethod === 'client_secret_post') {
            // An inactive result confirms the provider accepted the legacy client's credentials.
            stage = SetupStage.Credentials;
            await instance.api.oauth2Introspect({ body: {
                client_id: config.clientId,
                client_secret: config.clientSecret,
                token: `${MCP_OAUTH_ACCESS_PREFIX}registration-check`,
                token_type_hint: 'access_token',
            } });
        }

        // A single-document upsert works on standalone MongoDB and can resume a partial registration.
        stage = SetupStage.Resource;
        const resource = await db.collection('oauthResource').findOne({ identifier: config.resource, disabled: { $ne: true } });
        if (!resource) throw new Error('OAuth resource unavailable');
        const links = db.collection('oauthClientResource');
        const link = { clientId: config.clientId, resourceId: config.resource };
        await links.updateOne(link, { $setOnInsert: { createdAt: new Date() } }, { upsert: true });
        console.info('MCP OAuth client registered', { clientId: config.clientId });
        return McpOAuthSetupResult.Registered;
    } catch (error) {
        if (isAPIError(error) && error.body?.error === 'invalid_client') return McpOAuthSetupResult.ConfigurationMismatch;
        console.error('MCP OAuth registration failed. Check the client policy, MongoDB and resource binding.', {
            clientId: config.clientId, stage, status: isAPIError(error) ? error.statusCode : undefined,
            databaseCode: error instanceof MongoServerError ? error.code : undefined,
        });
        return McpOAuthSetupResult.Unavailable;
    }
}
