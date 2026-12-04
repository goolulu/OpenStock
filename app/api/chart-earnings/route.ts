import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/better-auth/auth';
import { normalizeEarningsReports } from '@/lib/chart-earnings';
import { fetchFmp, hasFmpKey } from '@/lib/fmp-client';
import { toFmpSymbol } from '@/lib/fmp';
import { hasFmpCompanyData } from '@/lib/markets';
import { isRateLimited } from '@/lib/rate-limit';
import { normalizeSymbol } from '@/lib/watchlist-lists';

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
        const [earnings, quarters] = await Promise.all([
            fetchFmp<Row>('earnings', { symbol:ticker, limit:'40' }, 3600),
            fetchFmp<Row>('income-statement', { symbol:ticker, period:'quarter', limit:'40' }, 3600).catch(() => []),
        ]);
        const today = new Intl.DateTimeFormat('en-CA', { timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date());
        return NextResponse.json({ events:normalizeEarningsReports(earnings, quarters, ticker, today) }, options);
    } catch {
        return NextResponse.json({ error:'Earnings data unavailable' }, { status:502 });
    }
}
