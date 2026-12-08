'use client';

import { useId, useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { ChartEarningsEvent, ChartEarningsGroup } from '@/lib/chart-earnings';

type Position = { group: ChartEarningsGroup; x: number };

export default function EarningsTimeline({ positions, width }: { positions: Position[]; width: number }) {
    const t = useTranslations('StockChart.earnings');
    const locale = useLocale();
    const id = useId();
    const [hovered, setHovered] = useState<string>();
    const [selected, setSelected] = useState<string>();
    const date = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle:'medium', timeZone:'UTC' }), [locale]);
    const number = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }), [locale]);
    const compact = useMemo(() => new Intl.NumberFormat(locale, { notation:'compact', maximumFractionDigits:2 }), [locale]);
    const markers: { key: string; x: number; events: ChartEarningsEvent[] }[] = [];
    for (const { group, x } of [...positions].sort((a,b) => a.x-b.x)) {
        const previous = markers.at(-1);
        if (previous && x-previous.x < 26) previous.events.push(...group.events);
        else markers.push({ key:group.time, x, events:[...group.events] });
    }
    const active = selected ?? hovered;
    return <div aria-label={t('title')} role="group" data-earnings-timeline
        className="relative z-[2] h-[26px] shrink-0 border-b border-line bg-[#1f1e1a]">
        <div className="relative h-full max-w-full" style={{ width }}>
            {markers.map(({ key, x, events }) => {
                const directUrl = events.length === 1 ? events[0].secFilingUrl : undefined;
                const groupLinks = events.length > 1 && events.some(event => !!event.secFilingUrl);
                const showLinks = groupLinks && selected === key;
                const label = `${t('title')}: ${events.map(event => date.format(new Date(event.date))).join(', ')}`;
                const marker = {
                    'data-earnings-marker': events[0].date,
                    className: 'absolute top-0.5 flex h-5 min-w-5 -translate-x-1/2 items-center justify-center rounded border border-sky-400/50 bg-sky-950/80 px-1 text-[11px] font-semibold leading-none text-sky-100 hover:border-sky-200 focus-visible:outline focus-visible:outline-sky-200',
                    style: { left:`clamp(12px, ${x}px, calc(100% - 12px))` },
                    onMouseEnter: () => setHovered(key),
                    onMouseLeave: () => setHovered(undefined),
                    onFocus: () => setHovered(key),
                    children: `E${events.length > 1 ? ` ×${events.length}` : ''}`,
                };
                return <div key={key} onBlur={event => {
                    if (!event.currentTarget.contains(event.relatedTarget)) { setHovered(undefined); setSelected(undefined); }
                }} onKeyDown={event => {
                    if (event.key === 'Escape') { setHovered(undefined); setSelected(undefined); }
                }}>
                    {directUrl ? <a {...marker} href={directUrl} target="_blank" rel="noopener noreferrer"
                        aria-label={`${label} · ${t('openSec')}`} aria-describedby={active === key ? id : undefined} />
                        : <button {...marker} type="button" aria-label={label}
                            aria-expanded={active === key} aria-controls={active === key ? id : undefined}
                            onClick={() => setSelected(value => value === key ? undefined : key)} />}
                    {active === key && <div id={id} role={showLinks ? 'region' : 'tooltip'} aria-label={showLinks ? label : undefined}
                        className={`absolute bottom-7 w-56 -translate-x-1/2 rounded-md border border-line bg-card/95 px-3 py-2 text-xs text-foreground shadow-lg ${showLinks ? '' : 'pointer-events-none'}`}
                        style={{ left:`clamp(min(116px, 50%), ${x}px, max(50%, calc(100% - 116px)))`, maxWidth:'calc(100% - 8px)' }}>
                        <strong className="text-sky-200">{t('title')}</strong>
                        {events.map(event => <div key={event.date} className="mt-1.5">
                            <div><time dateTime={event.date}>{date.format(new Date(event.date))}</time>
                                {event.fiscalQuarter && ` · ${event.fiscalQuarter}`}</div>
                            {event.epsActual !== undefined && <div>{t('epsActual')}: {number.format(event.epsActual)}</div>}
                            {event.epsEstimated !== undefined && <div>{t('epsEstimated')}: {number.format(event.epsEstimated)}</div>}
                            {event.revenueActual !== undefined && <div>{t('revenue')}: {compact.format(event.revenueActual)}</div>}
                            {showLinks && event.secFilingUrl && <a href={event.secFilingUrl} target="_blank" rel="noopener noreferrer"
                                aria-label={`${t('openSec')}: ${date.format(new Date(event.date))}`}
                                className="text-sky-200 underline">{t('openSec')}</a>}
                        </div>)}
                    </div>}
                </div>;
            })}
        </div>
    </div>;
}
