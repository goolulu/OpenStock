'use client';

import { useFormatter, useTranslations } from 'next-intl';
import Panel from '@/components/Panel';
import { SIGNAL_LEVELS } from '@/lib/chart-signals';
import type { TradeSignal } from '@/lib/services/trade-signals';

export function TradeSignalDetails({ signal }: { signal: TradeSignal }) {
    const t = useTranslations('TradeSignals');
    const format = useFormatter();
    const currency = signal.currency;

    return <>
        <p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm">{signal.rationale}</p>
        <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm empty:hidden">
            {currency && SIGNAL_LEVELS.map(({ field }) => {
                const value = signal[field];
                return value === undefined ? null : (
                    <div key={field} className="flex items-baseline gap-1.5">
                        <dt className="text-faint">{t(field)}</dt>
                        <dd><bdi>{format.number(value, {
                            style: 'currency', currency, currencyDisplay: 'code',
                            ...(value < 0.01 ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: 6 }),
                        })}</bdi></dd>
                    </div>
                );
            })}
        </dl>
    </>;
}

export default function TradeSignalPanel({ signals }: { signals: TradeSignal[] | null }) {
    const t = useTranslations('TradeSignals');
    const format = useFormatter();
    if (signals?.length === 0) return null;
    if (!signals) return <Panel title={t('title')} bodyClassName="p-4"><p>{t('loadFailed')}</p></Panel>;

    return (
        <Panel title={t('unplotted')} sub={t('unplottedHint')} bodyClassName="divide-y divide-line px-4">
            {signals.map((signal) => (
                <details key={signal.id} className="py-3">
                    <summary className="cursor-pointer text-sm">
                        <strong>{t(signal.direction)}</strong>{' · '}
                        <bdi>{signal.timeframe}</bdi>{' · '}
                        <time dateTime={signal.barTime ?? signal.analyzedAt}>{format.dateTime(
                            new Date(signal.barTime ?? signal.analyzedAt), {
                                year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
                            },
                        )}</time>
                    </summary>
                    <div className="mt-3"><TradeSignalDetails signal={signal} /></div>
                </details>
            ))}
        </Panel>
    );
}
