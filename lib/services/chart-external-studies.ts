import 'server-only';

import { fmpChartBars, normalizeChartDate } from '@/lib/chart-bars';
import { fetchFmp, hasFmpKey } from '@/lib/fmp-client';
import { toFmpSymbol } from '@/lib/fmp';
import { hasFmpCompanyData } from '@/lib/markets';
import {
    dowBreadthPoints, fundamentalStudyPoints, ivPercentilePoints, optionStudyPoints, turnoverPoints,
    type DowChange, type ExternalStudyGroup, type ExternalStudyResponse,
} from '@/lib/chart-external-studies';

type Row = Record<string,unknown>;
const cachedHour = 3600;
const dayMs = 86_400_000;
const studyStart = () => new Date(Date.now() - 3*365*dayMs).toISOString().slice(0,10);
const latestDay = () => new Date(Date.now()).toISOString().slice(0,10);
const unavailable = (): ExternalStudyResponse => ({series:{},state:'unavailable'});
const configured = (): ExternalStudyResponse => ({series:{},state:'not-configured'});

async function oratsRows(path: 'cores' | 'ivrank', ticker: string, fields: string) {
    const token = process.env.ORATS_API_TOKEN?.trim();
    if (!token) return;
    const query = new URLSearchParams({token,ticker,fields});
    try {
        const response = await fetch(`https://api.orats.io/datav2/hist/${path}?${query}`, {
            signal: AbortSignal.timeout(9000), redirect:'error', next:{revalidate:cachedHour},
        });
        if (!response.ok) return;
        const body = await response.json() as { data?: unknown };
        if (!Array.isArray(body?.data)) return;
        return body.data.filter((row): row is Row => !!row && typeof row === 'object' && row.ticker === ticker && typeof row.tradeDate === 'string');
    } catch {
        // Never propagate a credential-bearing upstream URL to logs or the client.
        return;
    }
}
const dailyBars = async (symbol: string, endpoint: 'full' | 'non-split-adjusted' = 'full', from = studyStart()) =>
    fmpChartBars(await fetchFmp(`historical-price-eod/${endpoint}`,{symbol,from},cachedHour),1900);

const equityTicker = (symbol: unknown) => typeof symbol === 'string' && /^[A-Z][A-Z0-9.-]{0,11}$/.test(symbol) ? symbol : undefined;

let dowCache: { expires: number; pending: Promise<ExternalStudyResponse> } | undefined;
function getDow(): Promise<ExternalStudyResponse> {
    if (dowCache && dowCache.expires > Date.now()) return dowCache.pending;
    const pending = (async (): Promise<ExternalStudyResponse> => {
        const today = latestDay();
        const from = studyStart();
        const [current,events,indexBars]=await Promise.all([
            fetchFmp<Row>('dowjones-constituent',{},cachedHour),
            fetchFmp<Row>('historical-dowjones-constituent',{},cachedHour),
            dailyBars('^DJI','full',from),
        ]);
        const members = current.flatMap(row=>equityTicker(row.symbol) ?? []);
        if (new Set(members).size !== 30 || !events.length || !indexBars.length) return unavailable();
        const changes = new Map<string,DowChange>();
        let cutoff = from;
        for (const row of events) {
            const date=typeof row.date === 'string' ? normalizeChartDate(row.date) : undefined;
            if (!date || date < from || date > today) continue;
            const added=equityTicker(row.symbol), removed=equityTicker(row.removedTicker);
            if (added && removed) {
                if (added !== removed) changes.set(`${date}/${added}/${removed}`,{date,added,removed});
            } else if (date > cutoff) cutoff=date; // no reconstructing through a malformed action
        }
        const actions = [...changes.values()].filter(change=>change.date>cutoff);
        const needed = [...new Set([...members,...actions.map(row=>row.removed)])];
        if (needed.length > 60) return unavailable();
        const warmup = new Date(Date.parse(from)-370*dayMs).toISOString().slice(0,10);
        const rows = await Promise.all(needed.map(async (symbol) => [symbol,await dailyBars(symbol,'full',warmup).catch(()=>[])] as const));
        return {series:{BREADTH_DJI:dowBreadthPoints(indexBars.filter(b=>b.time>=cutoff).map(b=>b.time),members,actions,new Map(rows))}};
    })().catch(()=>unavailable());
    const entry = {expires:Date.now()+cachedHour*1000,pending};
    dowCache = entry;
    void pending.then(result=>{
        if (result.state || !result.series.BREADTH_DJI?.some(point=>point.value !== undefined)) entry.expires=Date.now()+60_000;
    });
    return pending;
}

export async function getExternalStudy(symbol: string, group: ExternalStudyGroup): Promise<ExternalStudyResponse> {
    if (group === 'options' || group === 'iv') {
        if (!equityTicker(symbol) || !hasFmpCompanyData(symbol)) return unavailable();
        if (!process.env.ORATS_API_TOKEN?.trim()) return configured();
        if (group === 'iv') {
            const data = await oratsRows('ivrank',symbol,'ticker,tradeDate,ivPct1y');
            return data?.length ? {series:{IV_PERCENTILE:ivPercentilePoints(data)}} : unavailable();
        }
        const rows=await oratsRows('cores',symbol,'ticker,tradeDate,cVolu,pVolu,cOi,pOi');
        return rows?.length ? {series:optionStudyPoints(rows)} : unavailable();
    }
    if (!hasFmpKey()) return configured();
    if (group === 'dow') return getDow();
    const ticker = hasFmpCompanyData(symbol) ? toFmpSymbol(symbol) : null;
    if (!ticker) return unavailable();
    if (group === 'turnover') {
        const [float,bars] = await Promise.all([
            fetchFmp<Row>('../api/v4/historical/shares_float',{symbol:ticker},cachedHour)
                .catch(()=>[]).then(rows=>rows.length ? rows : fetchFmp<Row>('shares-float',{symbol:ticker},cachedHour)),
            dailyBars(ticker,'non-split-adjusted'),
        ]);
        return {series:{FUND_TOR:turnoverPoints(float,bars)}};
    }
    const [annual,quarterly,bars] = await Promise.all([
        fetchFmp<Row>('income-statement',{symbol:ticker,period:'annual',limit:'8'},cachedHour).catch(()=>[]),
        fetchFmp<Row>('income-statement',{symbol:ticker,period:'quarter',limit:'24'},cachedHour).catch(()=>[]),
        dailyBars(ticker).catch(()=>[]),
    ]);
    return annual.length || quarterly.length ? {series:fundamentalStudyPoints(annual,quarterly,bars)} : unavailable();
}
