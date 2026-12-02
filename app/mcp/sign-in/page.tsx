import { getTranslations } from 'next-intl/server';
import SignInForm from '@/components/forms/SignInForm';
import { SocialProvidersProvider } from '@/components/forms/SocialAuthButtons';
import { getEnabledSocialProviders } from '@/lib/better-auth/auth';
import { oauthQueryFromSearchParams, readMcpOAuthRequest } from '@/lib/mcp/oauth-flow';

export default async function McpSignInPage({ searchParams }: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const request = await readMcpOAuthRequest(oauthQueryFromSearchParams(await searchParams));
    if (!request) {
        const t = await getTranslations('McpOAuth');
        return <h1 className="form-title">{t('invalidRequest')}</h1>;
    }

    return (
        <SocialProvidersProvider enabled={getEnabledSocialProviders()}>
            <SignInForm signedOAuthQuery={request.signedQuery} />
        </SocialProvidersProvider>
    );
}
