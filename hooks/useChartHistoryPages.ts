'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChartBar, ChartHistoryInterval, ChartTime } from '@/lib/chart-bars';
import { mergeCorporateActions, type ChartCorporateAction } from '@/lib/chart-corporate-actions';
import type { ChartHistory, ChartHistoryPage } from '@/lib/services/chart-history';

export enum ChartHistoryStatus { Ready, Loading, Complete, Failed }

/** The accumulated candles and request status for a particular interval and initial history. */
type HistoryProgress<T extends ChartTime> = {
    seed: ChartHistory<T>;
    bars: ChartBar<T>[];
    corporateActions: ChartCorporateAction[];
    status: ChartHistoryStatus;
};

export function useChartHistoryPages<T extends ChartTime>(
    symbol: string, interval: ChartHistoryInterval | undefined, initial: ChartHistory<T> | undefined,
) {
    const [pages, setPages] = useState<Partial<Record<ChartHistoryInterval, HistoryProgress<T>>>>({});
    const pending = useRef(new Map<ChartHistoryInterval, AbortController>());
    const cached = interval === undefined ? undefined : pages[interval];
    const progress = cached?.seed === initial ? cached : undefined;
    const bars = progress?.bars ?? initial?.bars;
    const corporateActions = progress?.corporateActions ?? initial?.corporateActions;
    const status = progress?.status ?? ChartHistoryStatus.Ready;

    useEffect(() => {
        const requests = pending.current;
        return () => {
            for (const controller of requests.values()) controller.abort();
            requests.clear();
        };
    }, [symbol]);

    const loadOlder = useCallback(async () => {
        if (!interval || !initial || !bars?.length || pending.current.has(interval)
            || status === ChartHistoryStatus.Loading || status === ChartHistoryStatus.Complete) return;

        const before = bars[0].time;
        const controller = new AbortController();
        const loading = { seed: initial, bars, corporateActions: corporateActions ?? [], status: ChartHistoryStatus.Loading };
        pending.current.set(interval, controller);
        setPages((previous) => ({ ...previous, [interval]: loading }));
        const finish = (bars: ChartBar<T>[], status: ChartHistoryStatus, actions = corporateActions ?? []) => {
            if (controller.signal.aborted) return;
            setPages((previous) => previous[interval] === loading
                ? { ...previous, [interval]: { seed: initial, bars, corporateActions: actions, status } }
                : previous);
        };

        let httpStatus: number | undefined;
        try {
            const params = new URLSearchParams({ symbol, interval, before: String(before), source: initial.source });
            const response = await fetch(`/api/chart-history?${params}`, { signal: controller.signal });
            httpStatus = response.status;
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const page = await response.json() as ChartHistoryPage<T>;
            if (page.source !== initial.source) throw new Error('History source changed');

            // Keep the cursor exclusive so overlaps or repeated responses cannot insert duplicate candles.
            const older = page.bars.filter(({ time }) => typeof time === typeof before && time < before);
            const boundary = page.boundaryBar?.time === before ? page.boundaryBar : undefined;
            if ((older.length || boundary) && ((page.currency && initial.currency && page.currency !== initial.currency)
                || (page.timeZone && initial.timeZone && page.timeZone !== initial.timeZone))) {
                throw new Error('History currency or time zone changed');
            }
            const existing = boundary ? [boundary, ...bars.slice(1)] : bars;
            finish(older.length ? [...older, ...existing] : existing,
                older.length ? ChartHistoryStatus.Ready : ChartHistoryStatus.Complete,
                mergeCorporateActions(corporateActions ?? [], page.corporateActions ?? []));
        } catch (error) {
            if (!controller.signal.aborted) {
                console.warn('[StockChart] Could not load earlier candles.', {
                    symbol, interval, before, source: initial.source, httpStatus, reason: error instanceof Error ? error.name : undefined,
                });
                finish(bars, ChartHistoryStatus.Failed);
            }
        } finally {
            if (pending.current.get(interval) === controller) pending.current.delete(interval);
        }
    }, [bars, corporateActions, initial, interval, status, symbol]);

    return { bars, corporateActions, status, loadOlder };
}
