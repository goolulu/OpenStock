'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { chooseMcpOAuthConsent } from '@/lib/actions/mcp-oauth.actions';
import { Button } from '@/components/ui/button';

export default function McpOAuthConsentButtons({ signedQuery, accountId }: { signedQuery: string; accountId: string }) {
    const t = useTranslations('McpOAuth');
    const [failed, action, pending] = useActionState(chooseMcpOAuthConsent, false);
    return (
        <form action={action} className="mt-6 space-y-3">
            <input type="hidden" name="signedQuery" value={signedQuery} />
            <input type="hidden" name="accountId" value={accountId} />
            <div className="flex flex-wrap gap-3">
                <Button type="submit" name="choice" value="allow" disabled={pending}>{t('allow')}</Button>
                <Button type="submit" name="choice" value="deny" variant="outline" disabled={pending}>{t('deny')}</Button>
            </div>
            {failed && <p role="alert" className="text-sm text-faint">{t('consentFailed')}</p>}
        </form>
    );
}
