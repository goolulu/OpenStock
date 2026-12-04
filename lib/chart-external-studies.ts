import { normalizeChartDate, type ChartBar } from '@/lib/chart-bars';

export const EXTERNAL_STUDIES = [
    { id:'FUND_EPS_FY', labelKey:'epsFy', group:'fundamentals', unit:'number', plot:'step', aliases:'eps diluted annual 稀释每股收益 年报' },
    { id:'FUND_EPS_Q', labelKey:'epsQ', group:'fundamentals', unit:'number', plot:'step', aliases:'eps diluted quarterly 稀释每股收益 季报' },
    { id:'FUND_PE_STATIC', labelKey:'peStatic', group:'fundamentals', unit:'multiple', plot:'line', aliases:'pe p/e static 静态市盈率' },
    { id:'FUND_PE_TTM', labelKey:'peTtm', group:'fundamentals', unit:'multiple', plot:'line', aliases:'pe p/e ttm rolling 滚动市盈率' },
    { id:'FUND_EARNINGS_YIELD', labelKey:'earningsYield', group:'fundamentals', unit:'percent', plot:'line', aliases:'earnings yield 盈利收益率' },
    { id:'FUND_TOR', labelKey:'turnover', group:'turnover', unit:'percent', plot:'line', aliases:'tor turnover 换手率' },
    { id:'OPT_OIPCR', labelKey:'optOiPcr', group:'options', unit:'multiple', plot:'line', aliases:'options put call open interest 期权 持仓量比' },
    { id:'OPT_OI', labelKey:'optOi', group:'options', unit:'count', plot:'line', aliases:'options open interest 期权总持仓量' },
    { id:'OPT_VOLPCR', labelKey:'optVolPcr', group:'options', unit:'multiple', plot:'line', aliases:'options put call volume 期权 成交量比' },
    { id:'OPT_VOL', labelKey:'optVol', group:'options', unit:'count', plot:'line', aliases:'options volume 期权总成交量' },
    { id:'IV_PERCENTILE', labelKey:'ivPercentile', group:'iv', unit:'percent', plot:'line', aliases:'iv percentile implied volatility 隐含波动率百分位数' },
    { id:'BREADTH_DJI', labelKey:'dowBreadth', group:'dow', unit:'percent', plot:'line', aliases:'dji djia dow ma200 sma200 参与度 道琼斯 道指' },
] as const;

export type ExternalStudy = typeof EXTERNAL_STUDIES[number];
export type ExternalStudyId = ExternalStudy['id'];
export type ExternalStudyGroup = ExternalStudy['group'];
export type StudyPoint = { time: string; value?: number };
export type ExternalStudyResponse = {
    series: Partial<Record<ExternalStudyId, StudyPoint[]>>;
    state?: 'not-configured' | 'unavailable';
};
type InputRow = Record<string, unknown>;

export const finiteNumber = (x: unknown): number | undefined =>
    typeof x === 'number' && Number.isFinite(x) ? x : undefined;
const nonnegative = (x: unknown) => {
    const value = finiteNumber(x);
    return value !== undefined && value >= 0 ? value : undefined;
};
const validDay = (value: unknown) => typeof value === 'string' ? normalizeChartDate(value.slice(0,10)) : undefined;
const addPoint = (values: Map<string, number>, time: string, value: number | undefined) => {
    if (value !== undefined && Number.isFinite(value)) values.set(time,value);
};
const points = (values: Map<string, number>): StudyPoint[] => [...values].sort(([a],[b]) => a.localeCompare(b))
    .map(([time,value]) => ({time,value})).slice(-760);

export function optionStudyPoints(rows: InputRow[]): ExternalStudyResponse['series'] {
    const oi = new Map<string, number>(), oiRatio = new Map<string, number>();
    const volume = new Map<string, number>(), volumeRatio = new Map<string, number>();
    for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const time = validDay(row.tradeDate);
        if (!time) continue;
        const callOi = nonnegative(row.cOi), putOi = nonnegative(row.pOi);
        const callVolume = nonnegative(row.cVolu), putVolume = nonnegative(row.pVolu);
        if (callOi !== undefined && putOi !== undefined) {
            addPoint(oi,time,callOi+putOi);
            if (callOi > 0) addPoint(oiRatio,time,putOi/callOi);
        }
        if (callVolume !== undefined && putVolume !== undefined) {
            addPoint(volume,time,callVolume+putVolume);
            if (callVolume > 0) addPoint(volumeRatio,time,putVolume/callVolume);
        }
    }
    return {OPT_OIPCR:points(oiRatio), OPT_OI:points(oi), OPT_VOLPCR:points(volumeRatio), OPT_VOL:points(volume)};
}

export function ivPercentilePoints(rows: InputRow[]) {
    const result = new Map<string, number>();
    for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const date = validDay(row.tradeDate);
        const value = nonnegative(row.ivPct1y);
        if (date && value !== undefined && value <= 100) addPoint(result,date,value);
    }
    return points(result);
}

type Report = { fiscalEnd: string; available: string; eps: number; quarter?: number; year?: number };
function reports(rows: InputRow[], annual: boolean): Report[] {
    return rows.flatMap<Report>((row) => {
        if (!row || typeof row !== 'object') return [];
        const eps = finiteNumber(row.epsDiluted ?? row.epsdiluted);
        const fiscalEnd = validDay(row.date);
        const accepted = typeof row.acceptedDate === 'string' ? row.acceptedDate : '';
        const date = validDay(accepted) ?? validDay(row.filingDate);
        if (!fiscalEnd || !date || date < fiscalEnd || eps === undefined || row.reportedCurrency !== 'USD') return [];
        // Use the following trading session via strict date comparison unless the filing is
        // explicitly timestamped before the US close. SEC acceptance timestamps are Eastern.
        const minuteOfDay = /[T ](\d\d):(\d\d)/.exec(accepted);
        const beforeClose = minuteOfDay && Number(minuteOfDay[1])*60 + Number(minuteOfDay[2]) < 13 * 60;
        const available = beforeClose ? date : new Date(Date.parse(date)+86_400_000).toISOString().slice(0,10);
        const quarter = /^Q([1-4])$/.exec(String(row.period))?.[1];
        const year = /^\d{4}$/.test(String(row.fiscalYear)) ? Number(row.fiscalYear) : undefined;
        if (annual && row.period !== 'FY') return [];
        if (!annual && !quarter) return [];
        return [{fiscalEnd, available, eps, quarter:quarter ? Number(quarter) : undefined, year}];
    }).sort((a,b) => a.available.localeCompare(b.available) || a.fiscalEnd.localeCompare(b.fiscalEnd));
}

export function fundamentalStudyPoints(
    annualRows: InputRow[], quarterlyRows: InputRow[], bars: readonly ChartBar<string>[],
): ExternalStudyResponse['series'] {
    const annual = reports(annualRows,true), quarterly = reports(quarterlyRows,false);
    const epsFy = new Map<string,number>(), epsQ = new Map<string,number>();
    const peStatic: StudyPoint[] = [], peTtm: StudyPoint[] = [], earningsYield: StudyPoint[] = [];
    let ai = 0, qi = 0, lastAnnual: Report | undefined, lastQuarter: Report | undefined;
    const quarters = new Map<number, Report>();
    for (const bar of bars) {
        while (ai < annual.length && annual[ai].available <= bar.time) {
            const next = annual[ai++];
            if (!lastAnnual || next.fiscalEnd >= lastAnnual.fiscalEnd) lastAnnual = next;
        }
        while (qi < quarterly.length && quarterly[qi].available <= bar.time) {
            const next = quarterly[qi++];
            if (!lastQuarter || next.fiscalEnd >= lastQuarter.fiscalEnd) lastQuarter = next;
            if (next.year !== undefined && next.quarter) quarters.set(next.year*4+next.quarter,next);
        }
        if (lastAnnual) addPoint(epsFy,bar.time,lastAnnual.eps);
        if (lastQuarter) addPoint(epsQ,bar.time,lastQuarter.eps);
        const lastIndex = lastQuarter?.quarter && lastQuarter.year !== undefined ? lastQuarter.year*4+lastQuarter.quarter : undefined;
        const trailing = lastIndex === undefined ? [] : [0,1,2,3].map(i => quarters.get(lastIndex-i)?.eps);
        const ttm = trailing.length === 4 && trailing.every((value) => value !== undefined)
            ? (trailing as number[]).reduce((sum,value)=>sum+value,0) : undefined;
        const close = bar.close > 0 ? bar.close : undefined;
        peStatic.push({time:bar.time,value:close && lastAnnual && lastAnnual.eps > 0 ? close/lastAnnual.eps : undefined});
        peTtm.push({time:bar.time,value:close && ttm !== undefined && ttm > 0 ? close/ttm : undefined});
        earningsYield.push({time:bar.time,value:close && ttm !== undefined ? ttm/close*100 : undefined});
    }
    const publicationPoints = (values: Map<string,number>, rows: Report[]) =>
        bars.length ? points(values) : points(new Map(rows.map(({available,eps})=>[available,eps])));
    return {
        FUND_EPS_FY:publicationPoints(epsFy,annual), FUND_EPS_Q:publicationPoints(epsQ,quarterly),
        FUND_PE_STATIC:peStatic.slice(-760), FUND_PE_TTM:peTtm.slice(-760), FUND_EARNINGS_YIELD:earningsYield.slice(-760),
    };
}

export function turnoverPoints(floatRows: InputRow[], bars: readonly ChartBar<string>[]) {
    const snapshots = new Map<string, number>();
    for (const row of floatRows) {
        if (!row || typeof row !== 'object') continue;
        const date = validDay(row.date);
        const float = finiteNumber(row.floatShares);
        if (date && float !== undefined && float > 0) snapshots.set(date,float);
    }
    const dates = points(snapshots);
    let cursor = 0, latest: StudyPoint | undefined;
    return bars.map(({ time, volume }) => {
        while (cursor < dates.length && dates[cursor].time <= time) latest = dates[cursor++];
        // Do not backfill using a future float, or carry a stale snapshot indefinitely.
        const fresh = latest && Date.parse(time) - Date.parse(latest.time) <= 90 * 86_400_000;
        return { time, value:fresh && latest?.value && volume !== undefined ? volume/latest.value*100 : undefined };
    }).slice(-760);
}

export type DowChange = { date: string; added: string; removed: string };

export function dowBreadthPoints(
    dates: readonly string[], current: readonly string[], changes: readonly DowChange[],
    history: ReadonlyMap<string,readonly ChartBar<string>[]>, expectedMembers = 30,
): StudyPoint[] {
    if (new Set(current).size !== expectedMembers) return [];
    const members = new Set(current);
    const signals = new Map<string,Map<string,boolean>>();
    for (const [symbol,bars] of history) {
        const signal = new Map<string,boolean>();
        let sum = 0;
        for (let i=0;i<bars.length;i++) {
            sum += bars[i].close;
            if (i >= 200) sum -= bars[i-200].close;
            if (i >= 199) signal.set(bars[i].time,bars[i].close > sum/200);
        }
        signals.set(symbol,signal);
    }
    const reversed = [...changes].sort((a,b)=>b.date.localeCompare(a.date));
    let cursor=0;
    const result: StudyPoint[] = [];
    for (let i=dates.length-1;i>=0;i--) {
        const time=dates[i];
        // A replacement effective on Date D belongs to the new roster on D.
        while (cursor < reversed.length && reversed[cursor].date > time) {
            const date = reversed[cursor].date;
            const sameDay: DowChange[] = [];
            while (cursor < reversed.length && reversed[cursor].date === date) sameDay.push(reversed[cursor++]);
            if (sameDay.some(({added}) => !members.has(added))) return result.reverse();
            sameDay.forEach(({added})=>members.delete(added));
            sameDay.forEach(({removed})=>members.add(removed));
        }
        const states=[...members].map(symbol=>signals.get(symbol)?.get(time));
        result.push({time,value:states.length === expectedMembers && states.every(value=>value !== undefined)
            ? states.filter(Boolean).length/expectedMembers*100 : undefined});
    }
    return result.reverse().slice(-760);
}
