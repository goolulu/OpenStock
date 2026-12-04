import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/better-auth/auth';
import { normalizeChartDate } from '@/lib/chart-bars';
import { isRateLimited } from '@/lib/rate-limit';
import { getIntradaySession } from '@/lib/services/chart-history';
import { normalizeSymbol } from '@/lib/watchlist-lists';

export async function GET(request: NextRequest) {
    const session = await getSession();
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const params = request.nextUrl.searchParams;
    const symbol = normalizeSymbol(params.get('symbol'));
    const rawDate = params.get('date');
    const date = normalizeChartDate(rawDate);
    if (!symbol || (rawDate !== null && (!date || date < '1900-01-01' || Date.parse(date) > Date.now() + 86_400_000))) {
        return NextResponse.json({ error: 'Invalid symbol or date' }, { status: 400 });
    }
    if (await isRateLimited(`intraday-session:user:${session.user.id}`, 30, 60)) {
        return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }
    try {
        const result = await getIntradaySession(symbol, date);
        if (!result) return NextResponse.json({ error: 'Intraday history unavailable' }, { status: 404 });
        return NextResponse.json(result, { headers: { 'Cache-Control': 'private, max-age=60' } });
    } catch {
        return NextResponse.json({ error: 'Intraday provider request failed' }, { status: 502 });
    }
}
