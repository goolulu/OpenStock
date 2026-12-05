import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/better-auth/auth';
import { isOptionDate, isOptionUnderlying } from '@/lib/option-chain';
import { isRateLimited } from '@/lib/rate-limit';
import { getChartOptionChain, OptionProviderError } from '@/lib/services/option-chain';

export async function GET(req: NextRequest) {
    const user = (await getSession())?.user;
    if (!user) return NextResponse.json({error:'unauthorized'},{status:401});
    const query=req.nextUrl.searchParams;
    const symbol=query.get('symbol') ?? '';
    const expiration=query.get('expiration') ?? undefined;
    const input=query.get('anchor');
    const anchor=input===null ? undefined : Number(input);
    if (!isOptionUnderlying(symbol) || (expiration!==undefined && !isOptionDate(expiration)) ||
        (anchor!==undefined && (!Number.isFinite(anchor)||anchor<=0||anchor>1e7))) {
        return NextResponse.json({error:'invalid_request'},{status:400});
    }
    if (await isRateLimited(`option-chain:user:${user.id}`,24,60)) {
        return NextResponse.json({error:'rate_limited'},{status:429});
    }
    try {
        return NextResponse.json(await getChartOptionChain(symbol,expiration,anchor),{headers:{'Cache-Control':'private, max-age=45'}});
    } catch (error) {
        const kind=error instanceof OptionProviderError ? error.kind : 'unavailable';
        return NextResponse.json({error:kind},{status:kind==='not_configured'?503:502});
    }
}
