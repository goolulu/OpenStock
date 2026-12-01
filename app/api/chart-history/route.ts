import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/better-auth/auth';
import { isExtraChartInterval } from '@/lib/chart-bars';
import { isRateLimited } from '@/lib/rate-limit';
import { getExtraChartHistory } from '@/lib/services/chart-history';
import { normalizeSymbol } from '@/lib/watchlist-lists';

export async function GET(request: NextRequest) {
    const session = await getSession();
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const symbol = normalizeSymbol(request.nextUrl.searchParams.get('symbol'));
    const interval = request.nextUrl.searchParams.get('interval');
    if (!symbol || !isExtraChartInterval(interval)) {
        return NextResponse.json({ error: 'Invalid symbol or interval' }, { status: 400 });
    }
    if (await isRateLimited(`chart-history:user:${session.user.id}`, 60, 60)) {
        return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const history = await getExtraChartHistory(symbol, interval);
    if (!history) return NextResponse.json({ error: 'History unavailable' }, { status: 404 });
    return NextResponse.json(history, { headers: { 'Cache-Control': 'private, max-age=60' } });
}
