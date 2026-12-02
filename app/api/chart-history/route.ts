import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/better-auth/auth';
import { isExtraChartInterval } from '@/lib/chart-bars';
import { isRateLimited } from '@/lib/rate-limit';
import {
    getChartHistory, getExtraChartHistory, getOlderChartHistory, isChartHistorySource, parseChartHistoryBefore,
} from '@/lib/services/chart-history';
import { normalizeSymbol } from '@/lib/watchlist-lists';

export async function GET(request: NextRequest) {
    const session = await getSession();
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const params = request.nextUrl.searchParams;
    const symbol = normalizeSymbol(params.get('symbol'));
    const interval = params.get('interval');
    if (!symbol || (interval !== '1d' && !isExtraChartInterval(interval))) {
        return NextResponse.json({ error: 'Invalid symbol or interval' }, { status: 400 });
    }
    const cursor = params.get('before');
    const source = params.get('source');
    const before = cursor !== null ? parseChartHistoryBefore(interval, cursor) : undefined;
    if (cursor !== null && (before === undefined || !isChartHistorySource(source))) {
        return NextResponse.json({ error: 'Invalid history cursor or source' }, { status: 400 });
    }
    if (await isRateLimited(`chart-history:user:${session.user.id}`, 60, 60)) {
        return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    try {
        const history = before !== undefined && isChartHistorySource(source)
            ? await getOlderChartHistory(symbol, interval, before, source)
            : interval === '1d' ? await getChartHistory(symbol) : await getExtraChartHistory(symbol, interval);
        if (!history) return NextResponse.json({ error: 'History unavailable' }, { status: 404 });
        return NextResponse.json(history, { headers: { 'Cache-Control': 'private, max-age=60' } });
    } catch {
        return NextResponse.json({ error: 'History provider request failed' }, { status: 502 });
    }
}
