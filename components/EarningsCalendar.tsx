'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { fromFmpSymbol } from '@/lib/fmp';
import {
    addCalendarDays, calendarDays, calendarWeek, earningsTickerKey, easternCalendarDate, selectedWeekday, weekInRange,
    type EarningsCalendarEvent,
} from '@/lib/earnings-calendar';

type Result = { week: string; events?: EarningsCalendarEvent[]; partialCoverage?: boolean; error?: 'unavailable' | 'not_synced' };
const PAGE_SIZES = [10, 20, 50] as const;
type PageSize = (typeof PAGE_SIZES)[number];
const DEFAULT_PAGE_SIZE: PageSize = 20;
const PAGE_SIZE_STORAGE_KEY = 'openstock:earnings-calendar-page-size';
const parsePageSize = (value: string | null) => PAGE_SIZES.find((size) => String(size) === value);
const dateForLabel = (date: string) => new Date(`${date}T12:00:00Z`);
export default function EarningsCalendar({ initialToday, watchlist }: { initialToday: string; watchlist: string[] | null }) {
    const t = useTranslations('Dashboard.earningsCalendar');
    const locale = useLocale();
    const headingId = useId();
    const reportViewport = useRef<HTMLDivElement>(null);
    const [today, setToday] = useState(initialToday);
    const [selection, setSelection] = useState(() => ({ week:calendarWeek(initialToday), day:selectedWeekday(initialToday) }));
    const [scope, setScope] = useState<'all' | 'watchlist'>('all');
    const [request, setRequest] = useState(0);
    const [result, setResult] = useState<Result>();
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<PageSize>(DEFAULT_PAGE_SIZE);
    const activeWeek = calendarWeek(today);
    const { week, day } = selection;
    const dates = useMemo(() => calendarDays(week), [week]);
    const activeDate = dates[day];
    const shortlist = useMemo(() => new Set(watchlist), [watchlist]);
    const weekdays = useMemo(() => new Intl.DateTimeFormat(locale, { weekday:'short', day:'numeric', timeZone:'UTC' }), [locale]);
    const fullDate = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle:'full', timeZone:'UTC' }), [locale]);
    const weekDate = useMemo(() => new Intl.DateTimeFormat(locale, { month:'short', day:'numeric', year:'numeric', timeZone:'UTC' }), [locale]);
    const eps = useMemo(() => new Intl.NumberFormat(locale, { style:'currency', currency:'USD', minimumFractionDigits:2, maximumFractionDigits:3 }), [locale]);
    const series = result?.week === week ? result : undefined;
    const rows = useMemo(() => (series?.events ?? []).filter(event => scope === 'all' || shortlist.has(earningsTickerKey(event.symbol))), [series, scope, shortlist]);
    const counts = useMemo(() => rows.reduce((values, event) => values.set(event.date, (values.get(event.date) ?? 0) + 1), new Map<string,number>()), [rows]);
    const daily = useMemo(() => rows.filter(event => event.date === activeDate), [rows, activeDate]);
    const pageCount = Math.max(1, Math.ceil(daily.length / pageSize));
    // A watchlist update can shrink the results while the user is on a later page.
    const currentPage = Math.min(page, pageCount);
    const pageStart = (currentPage - 1) * pageSize;
    const pageRows = daily.slice(pageStart, pageStart + pageSize);
    // Reserve the same space for every page of the selected date, including a short last page.
    const viewportHeight = pageCount > 1 ? `calc(${pageSize + 1} * var(--report-row-height) + 2px)` : undefined;

    useEffect(() => {
        try {
            const savedSize = parsePageSize(localStorage.getItem(PAGE_SIZE_STORAGE_KEY));
            if (savedSize !== undefined) setPageSize(savedSize);
        } catch {
            console.debug('[EarningsCalendar] Could not read the saved report page size');
        }
    }, []);

    useEffect(() => {
        // Show the first row of the new page without scrolling the dashboard itself.
        if (reportViewport.current) reportViewport.current.scrollTop = 0;
    }, [activeDate, currentPage, pageSize, scope]);

    useEffect(() => {
        const controller = new AbortController();
        void (async () => {
            try {
                const response = await fetch(`/api/earnings-calendar?${new URLSearchParams({ week })}`, { signal:controller.signal });
                const payload = await response.json();
                if (controller.signal.aborted) return;
                if (response.ok && payload?.week === week && Array.isArray(payload.events)) setResult({ week, events:payload.events, partialCoverage:payload.partialCoverage === true });
                else setResult({ week, error:payload?.error === 'not_synced' ? 'not_synced' : 'unavailable' });
            } catch {
                if (!controller.signal.aborted) setResult({ week, error:'unavailable' });
            }
        })();
        return () => controller.abort();
    }, [week, request]);

    const move = (direction: -1 | 1) => {
        const target = addCalendarDays(week, 7 * direction);
        if (weekInRange(target, activeWeek)) { setSelection({ week:target, day }); setPage(1); }
    };
    const backToToday = () => {
        const date = easternCalendarDate();
        setToday(date);
        setSelection({ week:calendarWeek(date), day:selectedWeekday(date) });
        setPage(1);
    };
    const movePage = (direction: -1 | 1) => {
        const target = currentPage + direction;
        if (target < 1 || target > pageCount) return;
        setPage(target);
        console.debug('[EarningsCalendar] Changed report page', { date: activeDate, scope, page: target, pageCount, pageSize });
    };
    const changePageSize = (value: string) => {
        const size = parsePageSize(value);
        if (size === undefined || size === pageSize) return;
        setPageSize(size);
        setPage(1);
        try {
            localStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(size));
        } catch {
            console.warn('[EarningsCalendar] Could not save the report page size', { pageSize: size });
        }
        console.debug('[EarningsCalendar] Changed report page size', { date: activeDate, scope, pageSize: size });
    };
    const previous = weekInRange(addCalendarDays(week,-7), activeWeek);
    const next = weekInRange(addCalendarDays(week,7), activeWeek);

    return <section className="hatch border border-brand-ink/35" aria-labelledby={headingId} data-earnings-calendar>
        <div className="section-head flex-wrap gap-2">
            <div className="flex min-w-0 items-center gap-2">
                <CalendarDays className="size-5 shrink-0 text-brand-ink" aria-hidden />
                <div>
                    <h2 className="section-title" id={headingId}>{t('title')}</h2>
                    <p className="section-sub">{t('source')}</p>
                </div>
            </div>
            <div role="group" aria-label={t('filter')} className="flex gap-1 rounded-full border border-line p-0.5">
                {(['all','watchlist'] as const).map(value => <button key={value} type="button" aria-pressed={scope === value}
                    disabled={value === 'watchlist' && watchlist === null}
                    title={value === 'watchlist' && watchlist === null ? t('watchlistUnavailable') : undefined}
                    onClick={() => { setScope(value); setPage(1); }}
                    className="btn btn-ghost h-7 rounded-full px-3 text-xs aria-pressed:bg-brand-soft aria-pressed:text-brand-ink disabled:opacity-50">
                    {t(value)}
                </button>)}
            </div>
        </div>
        <div className="card min-w-0 p-2.5 sm:p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium text-faint" aria-live="polite">
                    {weekDate.formatRange(dateForLabel(week),dateForLabel(dates[4]))}
                </div>
                <div className="flex items-center gap-1">
                    <button type="button" className="btn btn-ghost h-8 px-2 text-xs disabled:opacity-40"
                        disabled={!previous} onClick={() => move(-1)} aria-label={t('previous')}><ChevronLeft className="size-4 rtl:rotate-180" /></button>
                    <button type="button" className="btn btn-ghost h-8 px-2.5 text-xs" onClick={backToToday}>{t('today')}</button>
                    <button type="button" className="btn btn-ghost h-8 px-2 text-xs disabled:opacity-40"
                        disabled={!next} onClick={() => move(1)} aria-label={t('next')}><ChevronRight className="size-4 rtl:rotate-180" /></button>
                </div>
            </div>
            <div role="group" aria-label={t('days')} className="grid grid-cols-5 gap-1 sm:gap-2">
                {dates.map((date, i) => <button key={date} type="button" aria-label={fullDate.format(dateForLabel(date))}
                    aria-pressed={i === day} aria-current={date === today ? 'date' : undefined}
                    onClick={() => { setSelection({ week, day:i }); setPage(1); }}
                    className="min-w-0 rounded-lg border border-line px-1 py-2 text-center hover:bg-brand-soft aria-pressed:border-brand-ink aria-pressed:bg-brand-soft aria-pressed:text-brand-ink">
                    <span className="block text-xs font-semibold sm:text-sm">{weekdays.format(dateForLabel(date))}</span>
                    <span className="block text-[10px] text-faint sm:text-xs">{series?.events ? t('reports', { count:counts.get(date) ?? 0 }) : '—'}</span>
                </button>)}
            </div>
            {series?.partialCoverage && <p role="status" className="mt-2 px-1 text-xs text-faint">{t('partial')}</p>}
            <div className="mt-3 min-h-24" aria-busy={!series}>
                {!series ? <p role="status" className="p-3 text-sm text-faint">{t('loading')}</p>
                    : series.error ? <div role="status" className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm text-faint">
                        <p>{t(series.error)}</p>
                        <button type="button" className="btn btn-ghost h-8 px-2 text-xs"
                            onClick={() => { setResult(undefined); setRequest(value => value+1); }}>{t('retry')}</button>
                    </div> : daily.length === 0 ? <p role="status" className="p-3 text-sm text-faint">
                        {t(series.partialCoverage ? 'emptyPartial' : scope === 'watchlist' ? 'emptyWatchlist' : 'empty')}
                    </p> : <>
                        <div ref={reportViewport}
                            className="max-h-[min(65dvh,34rem)] overflow-auto rounded-md border border-line [--report-row-height:2.25rem] [overflow-anchor:none] [scrollbar-gutter:stable]"
                            style={{ height: viewportHeight }}>
                            <table className="w-full min-w-[500px] table-fixed border-collapse text-start text-xs whitespace-nowrap [&_tr]:h-(--report-row-height)">
                                <colgroup>
                                    <col className="w-[16%]" />
                                    <col />
                                    <col className="w-[21%]" />
                                    <col className="w-[21%]" />
                                    <col className="w-[20%]" />
                                </colgroup>
                                <thead className="sticky top-0 z-10 bg-[color:var(--card-2,var(--card))] text-faint">
                                    <tr>{(['symbol','company','session','eps','status'] as const).map(column =>
                                        <th key={column} scope="col" className="truncate px-2.5 text-start font-medium sm:px-3">{t(column)}</th>)}</tr>
                                </thead>
                                <tbody>{pageRows.map(event => {
                                    const status = event.epsActual !== undefined || event.revenueActual !== undefined ? 'reported'
                                        : event.confirmed && event.date >= today ? 'confirmed' : event.date >= today ? 'upcoming' : 'noActuals';
                                    return <tr key={event.symbol} className="border-t border-line">
                                        <th scope="row" className="truncate px-2.5 text-start sm:px-3"><Link className="font-semibold text-brand-ink hover:underline"
                                            href={`/stocks/${encodeURIComponent(fromFmpSymbol(event.symbol))}`} title={event.symbol}>{event.symbol}</Link></th>
                                        <td className="truncate px-2.5 sm:px-3" title={event.company}>{event.company}</td>
                                        <td className="truncate px-2.5 text-faint sm:px-3">{event.session ? t(event.session) : '—'}</td>
                                        <td className="num truncate px-2.5 sm:px-3">{event.epsEstimated !== undefined ? eps.format(event.epsEstimated) : '—'}</td>
                                        <td className="px-2.5 sm:px-3"><span className={`inline-block max-w-full truncate rounded-full px-2 py-0.5 align-middle ${status === 'reported' || status === 'confirmed' ? 'bg-brand-soft text-brand-ink' : 'border border-line text-faint'}`}>
                                            {t(status)}</span></td>
                                    </tr>;
                                })}</tbody>
                            </table>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                            <label className="flex items-center gap-2 text-xs text-faint">
                                {t('rowsPerPage')}
                                <select className="h-8 rounded-md border border-line bg-card px-2 text-foreground"
                                    value={pageSize} onChange={(event) => changePageSize(event.target.value)}>
                                    {PAGE_SIZES.map((size) => <option key={size} value={size}>{size.toLocaleString(locale)}</option>)}
                                </select>
                            </label>
                            {pageCount > 1 && <nav aria-label={t('reportPages')} className="ms-auto flex flex-wrap items-center gap-2">
                                <p className="min-w-24 text-xs whitespace-nowrap text-faint tabular-nums" aria-live="polite">{t('pageNumber', { page: currentPage, total: pageCount })}</p>
                                <button type="button" className="btn btn-ghost h-8 px-2.5 text-xs"
                                    aria-label={t('previousPage')} disabled={currentPage === 1} onClick={() => movePage(-1)}>
                                    <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden /><span className="hidden sm:inline">{t('previousPage')}</span>
                                </button>
                                <button type="button" className="btn btn-ghost h-8 px-2.5 text-xs"
                                    aria-label={t('nextPage')} disabled={currentPage === pageCount} onClick={() => movePage(1)}>
                                    <span className="hidden sm:inline">{t('nextPage')}</span><ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
                                </button>
                            </nav>}
                        </div>
                    </>}
            </div>
        </div>
    </section>;
}
