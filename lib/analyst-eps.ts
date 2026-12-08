import { normalizeChartDate } from '@/lib/chart-bars';

export const ANALYST_EPS_PERIODS = ['annual', 'quarter'] as const;
export type AnalystEpsPeriod = (typeof ANALYST_EPS_PERIODS)[number];
export type AnalystEpsEstimate = {
    periodEnd: string;
    consensus: number;
    low?: number;
    high?: number;
    analysts?: number;
};
export type AnalystEpsObservation = { observedOn: string; consensus: number };
export type AnalystEpsData = {
    estimates: AnalystEpsEstimate[];
    selected?: string;
    history: AnalystEpsObservation[];
    historyAvailable: boolean;
};
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;

export function normalizeAnalystEps(rows: unknown[], ticker: string): AnalystEpsEstimate[] {
    const estimates = new Map<string, AnalystEpsEstimate>();
    for (const source of rows) {
        if (!source || typeof source !== 'object') continue;
        const row = source as Record<string,unknown>;
        if (row.symbol !== ticker) continue;
        const periodEnd = normalizeChartDate(row.date);
        const consensus = number(row.epsAvg);
        if (!periodEnd || consensus === undefined || estimates.has(periodEnd)) continue;
        const low = number(row.epsLow);
        const high = number(row.epsHigh);
        const analysts = number(row.numAnalystsEps);
        const rangeValid = low !== undefined && high !== undefined && low <= consensus && high >= consensus;
        estimates.set(periodEnd, {
            periodEnd, consensus,
            ...(rangeValid ? {low,high} : {}),
            ...(analysts !== undefined && Number.isSafeInteger(analysts) && analysts >= 0 ? {analysts} : {}),
        });
    }
    return [...estimates.values()].sort((a,b)=>a.periodEnd.localeCompare(b.periodEnd));
}

export const selectEpsPeriod = (estimates: AnalystEpsEstimate[], today: string, requested?: string) =>
    estimates.find(item=>item.periodEnd === requested)?.periodEnd
    ?? estimates.find(item=>item.periodEnd >= today)?.periodEnd
    ?? estimates.at(-1)?.periodEnd;
