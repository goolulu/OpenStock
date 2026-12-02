import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import McpOAuthConsentButtons from '@/components/forms/McpOAuthConsentButtons';
import { oauthQueryFromSearchParams, readMcpOAuthConsent } from '@/lib/mcp/oauth-flow';
import { MCP_OAUTH_LOGIN_PATH } from '@/lib/mcp/oauth-provider';
import { MCP_SCOPES, MCP_SCOPE_LABELS } from '@/lib/mcp/scopes';

export default async function McpConsentPage({ searchParams }: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const t = await getTranslations('McpOAuth');
    const tScopes = await getTranslations('McpTokens');
    const consent = await readMcpOAuthConsent(oauthQueryFromSearchParams(await searchParams), await headers());
    if (!consent) return <h1 className="form-title">{t('invalidRequest')}</h1>;
    const { account, request } = consent;
    if (!account) redirect(MCP_OAUTH_LOGIN_PATH + '?' + request.signedQuery);
    const tools = MCP_SCOPES.filter((scope) => request.scopes.includes(scope));

    return (
        <>
            <h1 className="form-title mb-2">{t('consentTitle')}</h1>
            <p className="mb-4 text-faint">{t('consentDescription')}</p>
            <p className="mb-4 break-words text-sm">{t('account', { email: account.email })}</p>
            <ul className="list-disc space-y-2 ps-5">
                {tools.map((scope) => <li key={scope}>{tScopes(MCP_SCOPE_LABELS[scope])}</li>)}
                {request.scopes.includes('offline_access') && <li>{t('offlineAccess')}</li>}
            </ul>
            <McpOAuthConsentButtons signedQuery={request.signedQuery} accountId={account.id} />
        </>
    );
}
