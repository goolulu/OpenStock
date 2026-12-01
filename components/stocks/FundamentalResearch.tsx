'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import Panel from '@/components/Panel';
import type { DatedAnalysis } from '@/lib/chart-fundamentals';
import type { FundamentalAnalysis } from '@/lib/services/fundamental-analyses';

function useResearchState(analyses: FundamentalAnalysis[] | null) {
    const [showEvents, setShowEvents] = useState(true);
    const [eventId, selectEvent] = useState<string>();
    const [historicalId, viewHistory] = useState<string>();
    const events = useMemo(() => analyses?.filter((analysis): analysis is DatedAnalysis => !!analysis.event) ?? [], [analyses]);
    const activeEvent = events.find(({ id }) => id === eventId) ?? events[0];
    const historical = events.find(({ id }) => id === historicalId);
    return {
        analyses, events, showEvents, setShowEvents, activeEvent, selectEvent,
        historical, viewHistory, displayed: historical ?? analyses?.[0],
    };
}

const ResearchContext = createContext<ReturnType<typeof useResearchState> | null>(null);

export function FundamentalResearch({ analyses, children }: { analyses: FundamentalAnalysis[] | null; children: ReactNode }) {
    const state = useResearchState(analyses);
    return <ResearchContext.Provider value={state}>{children}</ResearchContext.Provider>;
}

export function useFundamentals() {
    const research = useContext(ResearchContext);
    if (!research) throw new Error('Fundamental research provider required');
    return research;
}

export function FundamentalEventPreview() {
    const t = useTranslations('Fundamentals');
    const { activeEvent, events, selectEvent, showEvents, viewHistory } = useFundamentals();
    if (!showEvents || !activeEvent) return null;
    const { event } = activeEvent;
    return (
        <section data-fundamental-preview className="border-t border-line bg-card px-4 py-3" aria-live="polite">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <h3 className="min-w-0 break-words text-sm font-semibold">
                    <span className="text-amber-300" aria-hidden>◆ </span>{event.title}{' · '}
                    <time dateTime={event.date} className="text-faint">{event.date}</time>
                </h3>
                <button type="button" className="btn btn-secondary px-2 text-xs" onClick={() => viewHistory(activeEvent.id)}>
                    {t('viewHistorical')}
                </button>
            </div>
            <p className="whitespace-pre-wrap break-words text-sm text-faint" dir="auto">{event.summary}</p>
            {events.length > 1 && <select aria-label={t('chooseEvent')} value={activeEvent.id}
                className="form-input mt-2 max-w-full text-xs"
                onChange={(e) => selectEvent(e.target.value)}>
                {events.map(({ id, event }) => <option key={id} value={id}>{event.date} · {event.title}</option>)}
            </select>}
        </section>
    );
}

export function FundamentalSummary() {
    const t = useTranslations('Fundamentals');
    const format = useFormatter();
    const { analyses, displayed, historical, viewHistory } = useFundamentals();
    if (!displayed) {
        return <Panel title={t('latest')} bodyClassName="p-4">
            <p className="text-sm text-faint">{analyses ? t('empty') : t('loadFailed')}</p>
        </Panel>;
    }
    return (
        <div data-fundamental-summary>
            <Panel title={t(historical ? 'historical' : 'latest')} bodyClassName="space-y-3 p-4"
                sub={<time dateTime={displayed.analyzedAt}>{format.dateTime(new Date(displayed.analyzedAt), {
                    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
                })}</time>}>
                {historical && <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="break-words text-sm text-amber-300" dir="auto">{historical.event.title}</p>
                    <button type="button" className="btn btn-secondary px-2 text-xs" onClick={() => viewHistory(undefined)}>
                        {t('returnLatest')}
                    </button>
                </div>}
                <section>
                    <h3 className="mb-1 text-sm font-semibold">{t('thesis')}</h3>
                    <p className="whitespace-pre-wrap break-words text-sm" dir="auto">{displayed.thesis}</p>
                </section>
                {displayed.metrics.length > 0 && <dl className="grid grid-cols-2 gap-2">
                    {displayed.metrics.map(({ label, value }, index) => (
                        <div key={index} className="min-w-0 rounded-lg border border-line p-2">
                            <dt className="break-words text-xs text-faint" dir="auto">{label}</dt>
                            <dd className="break-words text-sm font-semibold" dir="auto">{value}</dd>
                        </div>
                    ))}
                </dl>}
                {([['risks', displayed.risks], ['watchNext', displayed.watchNext]] as const).map(([key, values]) =>
                    values.length > 0 && <section key={key} className="border-t border-line pt-3">
                        <h3 className="mb-1 text-sm font-semibold">{t(key)}</h3>
                        <ul className="list-disc space-y-1 ps-4 text-sm text-faint">
                            {values.map((value, index) => <li key={index} dir="auto" className="break-words">{value}</li>)}
                        </ul>
                    </section>
                )}
                {displayed.sources.length > 0 && <section className="border-t border-line pt-3">
                    <h3 className="mb-1 text-xs font-semibold">{t('sources')}</h3>
                    <ul className="space-y-1 text-xs text-faint">
                        {displayed.sources.map(({ label, url }, index) => (
                            <li key={index} dir="auto" className="break-words">
                                {url ? <a className="underline underline-offset-2" href={url} target="_blank" rel="noreferrer">{label}</a> : label}
                            </li>
                        ))}
                    </ul>
                </section>}
            </Panel>
        </div>
    );
}
