'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { configureMcpOAuthClient } from '@/lib/actions/mcp-oauth.actions';
import type { McpOAuthSetupResult } from '@/lib/mcp/oauth-registration';

export default function McpOAuthSetup() {
    const t = useTranslations('McpOAuthSetup');
    const [pending, startTransition] = useTransition();
    const [status, setStatus] = useState<McpOAuthSetupResult | 'unavailable'>();

    function setup() {
        startTransition(async () => {
            try {
                setStatus(await configureMcpOAuthClient());
            } catch {
                setStatus('unavailable');
            }
        });
    }

    return (
        <div className="space-y-3">
            <Button type="button" variant="outline" onClick={setup} disabled={pending}>
                {t(pending ? 'registering' : 'register')}
            </Button>
            {status && <p role="status" className="text-sm text-faint">{t(status)}</p>}
        </div>
    );
}
