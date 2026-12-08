import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/better-auth/auth';
import { normalizeEarningsReports } from '@/lib/chart-earnings';
import { fetchFmp, hasFmpKey } from '@/lib/fmp-client';
import { toFmpSymbol } from '@/lib/fmp';
import { hasFmpCompanyData } from '@/lib/markets';
import { isRateLimited } from '@/lib/rate-limit';
import { earningsFilingUrl, getEdgarCompany } from '@/lib/seo/edgar';
import { findTicker } from '@/lib/seo/tickers';
import { normalizeSymbol } from '@/lib/watchlist-lists';

async function earningsFilings(ticker: string) {
    const known = findTicker(ticker)?.cik;
    const profiles = known ? [] : await fetchFmp<{ symbol?: string; cik?: string | number }>('profile', { symbol:ticker }, 86400).catch(() => []);
    const rawCik = String(known ?? profiles.find(row => row?.symbol === ticker)?.cik ?? '').trim();
    if (!/^\d{1,10}$/.test(rawCik) || !Number(rawCik)) return [];
    return (await getEdgarCompany(rawCik))?.earnings ?? [];
}

export async function GET(request: NextRequest) {
    const session = await getSession();
    if (!session?.user) return NextResponse.json({ error:'Unauthorized' }, { status:401 });
    const symbol = normalizeSymbol(request.nextUrl.searchParams.get('symbol'));
    if (!symbol) return NextResponse.json({ error:'Invalid symbol' }, { status:400 });
    const ticker = hasFmpCompanyData(symbol) ? toFmpSymbol(symbol) : null;
    const options = { headers: { 'Cache-Control':'private, max-age=300' } };
    if (!ticker || !hasFmpKey()) return NextResponse.json({ events:[] }, options);
    if (await isRateLimited(`chart-earnings:user:${session.user.id}`, 30, 60)) {
        return NextResponse.json({ error:'Too many requests' }, { status:429 });
    }
    try {
        type Row = Record<string, unknown>;
        const [earnings, quarters, filings] = await Promise.all([
            fetchFmp<Row>('earnings', { symbol:ticker, limit:'40' }, 3600),
            fetchFmp<Row>('income-statement', { symbol:ticker, period:'quarter', limit:'40' }, 3600).catch(() => []),
            earningsFilings(ticker).catch(() => []),
        ]);
        const today = new Intl.DateTimeFormat('en-CA', { timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date());
        const events = normalizeEarningsReports(earnings, quarters, ticker, today).map(event => ({
            ...event, secFilingUrl:earningsFilingUrl(filings,event.date),
        }));
        return NextResponse.json({ events }, options);
    } catch {
        return NextResponse.json({ error:'Earnings data unavailable' }, { status:502 });
    }
}
