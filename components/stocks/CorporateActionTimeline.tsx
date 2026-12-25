'use client';
import { useId, useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { ChartCorporateAction, ChartCorporateActionGroup } from '@/lib/chart-corporate-actions';

type Position = { group: ChartCorporateActionGroup; x: number };
const icon = (event: ChartCorporateAction) => event.kind === 'dividend' ? 'D'
    : event.kind === 'capitalGain' ? 'C' : event.kind === 'split' && event.numerator < event.denominator ? 'R' : 'S';

export default function CorporateActionTimeline({ positions, width }: { positions: Position[]; width: number }) {
    const t = useTranslations('StockChart.corporateActions');
    const locale = useLocale();
    const id = useId();
    const [hovered, setHovered] = useState<string>();
    const [selected, setSelected] = useState<string>();
    const date = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle:'medium', timeZone:'UTC' }), [locale]);
    const number = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 8 }), [locale]);
    const markers: { key: string; x: number; events: ChartCorporateAction[] }[] = [];
    for (const { group, x } of [...positions].sort((a,b) => a.x - b.x)) {
        const previous = markers.at(-1);
        if (previous && x - previous.x < 34) previous.events.push(...group.events);
        else markers.push({ key: group.time, x, events: [...group.events] });
    }
    const active = selected ?? hovered;
    const actionName = (event: ChartCorporateAction) => event.kind === 'split' && event.numerator < event.denominator ? t('reverseSplit') : t(event.kind);
    return <div aria-label={t('title')} role="group" data-corporate-action-timeline
        className="relative z-[3] h-[26px] shrink-0 border-b border-line bg-[#1f1e1a]">
        <div className="relative h-full max-w-full" style={{ width }}>
            {markers.map(({ key, x, events }) => {
                const icons = new Set(events.map(icon));
                const text = icons.size === 1 ? [...icons][0] : 'CA';
                const label = `${t('title')}: ${events.map(event => `${actionName(event)} · ${date.format(new Date(event.date))}`).join(', ')}`;
                return <div key={key} onBlur={event => {
                    if (!event.currentTarget.contains(event.relatedTarget)) { setHovered(undefined); setSelected(undefined); }
                }} onKeyDown={event => {
                    if (event.key === 'Escape') { setHovered(undefined); setSelected(undefined); }
                }}>
                    <button type="button" aria-label={label} aria-expanded={active === key} aria-controls={active === key ? id : undefined}
                        data-corporate-action-marker={events[0].date}
                        className="absolute top-0.5 flex h-5 min-w-5 -translate-x-1/2 items-center justify-center rounded border border-amber-400/50 bg-amber-950/80 px-1 text-[11px] font-semibold leading-none text-amber-100 hover:border-amber-200 focus-visible:outline focus-visible:outline-amber-200"
                        style={{ left: `clamp(16px, ${x}px, calc(100% - 16px))` }}
                        onMouseEnter={() => setHovered(key)} onMouseLeave={() => setHovered(undefined)} onFocus={() => setHovered(key)}
                        onClick={() => setSelected(value => value === key ? undefined : key)}>
                        {text}{events.length > 1 ? ` ×${events.length}` : ''}
                    </button>
                    {active === key && <div id={id} role="tooltip"
                        className="pointer-events-none absolute bottom-7 w-56 -translate-x-1/2 rounded-md border border-line bg-card/95 px-3 py-2 text-xs text-foreground shadow-lg"
                        style={{ left: `clamp(min(116px, 50%), ${x}px, max(50%, calc(100% - 116px)))`, maxWidth: 'calc(100% - 8px)' }}>
                        <strong className="text-amber-200">{t('title')}</strong>
                        {events.map((event, i) => <div key={`${event.date}-${event.kind}-${i}`} className="mt-1.5">
                            <div>{actionName(event)}</div>
                            <div>{event.kind === 'split' ? t('effectiveDate') : t('exDate')}: <time dateTime={event.date}>{date.format(new Date(event.date))}</time></div>
                            {event.kind === 'split'
                                ? <div>{t('ratio')}: {number.format(event.numerator)}:{number.format(event.denominator)} ({t('newToOld')})</div>
                                : <div>{t('amount')}: {event.currency ? `${event.currency} ` : ''}{number.format(event.amount)}</div>}
                        </div>)}
                        <div className="mt-1.5 text-faint">Yahoo Finance</div>
                    </div>}
                </div>;
            })}
        </div>
    </div>;
}
