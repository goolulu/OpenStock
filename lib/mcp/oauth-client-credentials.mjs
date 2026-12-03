import { createHmac } from 'node:crypto';

export const DEFAULT_CHATGPT_CLIENT_ID = 'openstock-chatgpt-native';

/**
 * Reuse the configured application root secret without sharing it with the OAuth client.
 * The HMAC is domain-separated and bound to the public origin and client ID.
 * @param {string} authSecret
 * @param {string} origin
 * @param {string} clientId
 */
export function deriveMcpClientSecret(authSecret, origin, clientId) {
    return createHmac('sha256', authSecret)
        .update(JSON.stringify(['openstock/mcp-oauth-client/v1', origin, clientId]))
        .digest('base64url');
}
