'use client';

import { useFormatter, useLocale, useTranslations } from 'next-intl';
import Panel from '@/components/Panel';
import { PLAN_COLORS } from '@/lib/trade-plan';
import { displaySignalPlan } from './trade-plan-display';
import type { TradeSignal } from '@/lib/services/trade-signals';

export function TradeSignalDetails({ signal }: { signal: TradeSignal }) {
    const t = useTranslations('TradeSignals');
    const locale = useLocale();
    const zones = displaySignalPlan(signal, locale, t);
    const chinese = /[\u4e00-\u9fff]/.test(signal.rationale);
    return <>
        {zones.length > 0 && <dl data-trade-plan-legend className="mb-3 flex flex-wrap gap-2 text-xs">
            {zones.map((zone, index) => {
                const colors = PLAN_COLORS[zone.kind];
                return <div key={index} data-plan-zone={zone.kind} data-low={zone.low} data-high={zone.high}
                    className="flex flex-wrap items-baseline gap-1.5 rounded-md border px-2 py-1" style={{ color: colors.color, background: colors.background, borderColor: colors.color }}>
                    <dt dir="auto">{zone.title}</dt>
                    <dd className="font-semibold tabular-nums"><bdi>{zone.priceText} {signal.currency}</bdi></dd>
                    {zone.invalidates && <span className="opacity-80">{chinese ? zone.invalidates === 'below' ? '跌破失效' : '突破失效' : t(zone.invalidates === 'below' ? 'invalidBelow' : 'invalidAbove')}</span>}
                </div>;
            })}
        </dl>}
        <p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm">{signal.rationale}</p>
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
