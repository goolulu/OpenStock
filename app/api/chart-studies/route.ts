import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/better-auth/auth';
import { EXTERNAL_STUDIES } from '@/lib/chart-external-studies';
import { isRateLimited } from '@/lib/rate-limit';
import { getExternalStudy } from '@/lib/services/chart-external-studies';
import { normalizeSymbol } from '@/lib/watchlist-lists';

export async function GET(request: NextRequest) {
    const session = await getSession();
    if (!session?.user) return NextResponse.json({ error:'Unauthorized' },{status:401});
    const group = EXTERNAL_STUDIES.find(({group}) => group === request.nextUrl.searchParams.get('group'))?.group;
    const symbol = normalizeSymbol(request.nextUrl.searchParams.get('symbol'));
    if (!group || !symbol) return NextResponse.json({ error:'Invalid study or symbol' },{status:400});
    if (await isRateLimited(`chart-studies:user:${session.user.id}`,30,60)) {
        return NextResponse.json({error:'Too many requests'},{status:429});
    }
    try {
        return NextResponse.json(await getExternalStudy(symbol,group),{headers:{'Cache-Control':'private, max-age=120'}});
    } catch {
        return NextResponse.json({series:{},state:'unavailable'},{status:502});
    }
}
