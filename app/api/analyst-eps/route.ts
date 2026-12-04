import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/better-auth/auth';
import { normalizeChartDate } from '@/lib/chart-bars';
import { toFmpSymbol } from '@/lib/fmp';
import { FmpHttpError, hasFmpKey } from '@/lib/fmp-client';
import { hasFmpCompanyData } from '@/lib/markets';
import { isRateLimited } from '@/lib/rate-limit';
import { getAnalystEps } from '@/lib/services/analyst-eps';
import { normalizeSymbol } from '@/lib/watchlist-lists';

export async function GET(request: NextRequest) {
    const user = (await getSession())?.user;
    if (!user) return NextResponse.json({ error:'unauthorized' }, { status:401 });
    const query = request.nextUrl.searchParams;
    const symbol = normalizeSymbol(query.get('symbol'));
    const period = query.get('period');
    const target = query.get('target');
    const ticker = symbol && hasFmpCompanyData(symbol) ? toFmpSymbol(symbol) : null;
    if (!ticker || (period !== 'annual' && period !== 'quarter') || (target !== null && !normalizeChartDate(target))) {
        return NextResponse.json({ error:'invalid_request' }, { status:400 });
    }
    if (!hasFmpKey()) return NextResponse.json({ error:'not_configured' }, { status:503 });
    if (await isRateLimited(`analyst-eps:user:${user.id}`,30,60)) {
        return NextResponse.json({ error:'rate_limited' }, { status:429 });
    }
    try {
        return NextResponse.json(await getAnalystEps(ticker,period,target ?? undefined),{ headers:{ 'Cache-Control':'private, max-age=120' } });
    } catch (error) {
        if (error instanceof FmpHttpError && (error.status === 402 || error.status === 403)) {
            return NextResponse.json({ error:'plan_restricted' }, { status:402 });
        }
        return NextResponse.json({ error:'unavailable' }, { status:502 });
    }
}
