'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { createMcpToken, getMcpTokens, revokeMcpToken } from '@/lib/actions/mcp-tokens.actions';
import { DEFAULT_MCP_SCOPES, MCP_SCOPES, type McpScope, type TokenMetadata } from '@/lib/mcp/scopes';

const labels = {
    'watchlist:read': 'readWatchlist', 'watchlist:create': 'createWatchlist',
    'alerts:read': 'readAlerts', 'alerts:create': 'createAlerts',
    'signals:create': 'saveSignals',
    'fundamentals:create': 'saveFundamentals',
    'market:read': 'readCandles',
    'patterns:create': 'saveChartPatterns',
} as const satisfies Record<McpScope, string>;

export default function McpTokenPanel({ initialTokens }: { initialTokens: TokenMetadata[] | null }) {
    const t = useTranslations('McpTokens');
    const locale = useLocale();
    const [tokens, setTokens] = useState(initialTokens);
    const [name, setName] = useState('');
    const [scopes, setScopes] = useState<McpScope[]>([...DEFAULT_MCP_SCOPES]);
    const [days, setDays] = useState<30 | 90 | 365>(90);
    const [issued, setIssued] = useState<{ token: string; id: string; expiresAt: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const date = (value: string) => new Date(value).toLocaleDateString(locale);

    async function create(event: React.FormEvent) {
        event.preventDefault();
        setBusy(true);
        setIssued(null);
        try {
            const result = await createMcpToken({ name, scopes, expiresInDays: days });
            if (!result.success) { toast.error(t(result.error === 'INVALID_ARGUMENT' ? 'invalidInput' : 'createFailed')); return; }
            setIssued({ token: result.token, id: result.metadata.id, expiresAt: result.metadata.expiresAt });
            setTokens((previous) => [result.metadata, ...(previous ?? [])]);
            setName('');
        } catch { toast.error(t('createFailed')); }
        finally { setBusy(false); }
    }
    async function revoke(id: string) {
        setBusy(true);
        try {
            const result = await revokeMcpToken(id);
            if (!result.success) { toast.error(t('revokeFailed')); return; }
            setTokens((previous) => previous?.map((token) => token.id === id ? { ...token, revokedAt: new Date().toISOString() } : token) ?? null);
            if (issued?.id === id) setIssued(null);
            toast.success(t('revokedSuccess'));
        } catch { toast.error(t('revokeFailed')); }
        finally { setBusy(false); }
    }
    async function reload() {
        setBusy(true);
        try { setTokens(await getMcpTokens()); } catch { toast.error(t('loadFailed')); }
        finally { setBusy(false); }
    }
    async function copy() {
        if (!issued) return;
        try { await navigator.clipboard.writeText(issued.token); toast.success(t('copied')); }
        catch { toast.error(t('copyFailed')); }
    }

    return (
        <div className="flex min-w-0 flex-col gap-5 p-4">
            <form onSubmit={create} className="flex min-w-0 flex-col gap-4">
                <label className="flex flex-col gap-2">
                    <span className="form-label">{t('name')}</span>
                    <input className="form-input" value={name} onChange={(event) => setName(event.target.value)} required maxLength={60} disabled={busy} />
                </label>
                <fieldset disabled={busy} className="flex min-w-0 flex-col gap-2">
                    <legend className="form-label mb-2">{t('permissions')}</legend>
                    {MCP_SCOPES.map((scope) => (
                        <label key={scope} className="flex items-center gap-2 text-sm">
                            <input type="checkbox" checked={scopes.includes(scope)} onChange={(event) => setScopes((previous) => event.target.checked ? [...previous, scope] : previous.filter((item) => item !== scope))} />
                            {t(labels[scope])}
                        </label>
                    ))}
                </fieldset>
                <label className="flex flex-col gap-2">
                    <span className="form-label">{t('validity')}</span>
                    <select className="form-input" value={days} disabled={busy} onChange={(event) => setDays(Number(event.target.value) as 30 | 90 | 365)}>
                        {[30, 90, 365].map((value) => <option key={value} value={value}>{t('days', { count: value })}</option>)}
                    </select>
                </label>
                <button className="btn btn-primary self-start" type="submit" disabled={busy || !name.trim() || !scopes.length}>{busy ? t('working') : t('create')}</button>
            </form>

            {issued && (
                <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-line p-3" role="status">
                    <p className="text-sm font-semibold">{t('saveOnce')}</p>
                    <code dir="ltr" className="select-all break-all text-left text-sm">{issued.token}</code>
                    <p className="text-xs text-faint">{t('expires', { date: date(issued.expiresAt) })}</p>
                    <button className="btn btn-secondary self-start" type="button" onClick={copy}>{t('copy')}</button>
                </div>
            )}

            <div className="flex min-w-0 flex-col gap-2">
                <h3 className="text-sm font-semibold">{t('yourTokens')}</h3>
                {tokens === null ? (
                    <div role="alert" className="text-sm">
                        <p>{t('loadFailed')}</p>
                        <button className="btn btn-secondary mt-2" type="button" disabled={busy} onClick={reload}>{t('retry')}</button>
                    </div>
                ) : tokens.length === 0 ? <p className="text-sm text-faint">{t('empty')}</p> : (
                    <ul className="flex min-w-0 flex-col divide-y divide-line">
                        {tokens.map((token) => {
                            const valid = !token.revokedAt && new Date(token.expiresAt).getTime() > Date.now();
                            return (
                                <li key={token.id} className="flex min-w-0 flex-wrap items-start gap-3 py-3">
                                    <div className="min-w-0 flex-1 basis-40">
                                        <p className="break-words text-sm font-semibold">{token.name}</p>
                                        <code dir="ltr" className="inline-block text-xs text-faint">{token.prefix}</code>
                                        <p className="text-xs text-faint">{token.scopes.map((scope) => t(labels[scope])).join(' · ')}</p>
                                        <p className="text-xs text-faint">{t('created', { date: date(token.createdAt) })}</p>
                                        <p className="text-xs text-faint">{token.revokedAt ? t('revoked') : valid ? t('expires', { date: date(token.expiresAt) }) : t('expired')}</p>
                                    </div>
                                    {!token.revokedAt && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => revoke(token.id)}>{t('revoke')}</button>}
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        </div>
    );
}
