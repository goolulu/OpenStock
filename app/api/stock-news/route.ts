import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/better-auth/auth';
import { hasFmpCompanyData } from '@/lib/markets';
import { normalizeSymbol } from '@/lib/watchlist-lists';
import { isRateLimited } from '@/lib/rate-limit';
import { getStockNewsService } from '@/lib/services/stock-news';

const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const validSymbol=(value:unknown)=>{const symbol=normalizeSymbol(value);return symbol&&hasFmpCompanyData(symbol)?symbol:null;};
export async function GET(request:NextRequest){
    const user=(await getSession())?.user;if(!user)return json({error:'unauthorized'},401);
    const symbol=validSymbol(request.nextUrl.searchParams.get('symbol'));if(!symbol)return json({error:'invalid_symbol'},400);
    try{if(await isRateLimited(`stock-news:read:${user.id}`,60,60))return json({error:'rate_limited'},429);
        return json(await (await getStockNewsService()).snapshot(symbol,true));}
    catch{return json({error:'cache_unavailable'},503);}
}
export async function POST(request:NextRequest){
    const user=(await getSession())?.user;if(!user)return json({error:'unauthorized'},401);
    if(request.headers.get('sec-fetch-site')==='cross-site')return json({error:'forbidden'},403);
    let input:unknown;try{input=await request.json();}catch{return json({error:'invalid_body'},400);}
    if(!input||typeof input!=='object'||!('symbol' in input)||!('mode' in input)||(input.mode!=='manual'&&input.mode!=='auto'))return json({error:'invalid_body'},400);
    const symbol=validSymbol(input.symbol);if(!symbol)return json({error:'invalid_symbol'},400);
    try{if(await isRateLimited(`stock-news:refresh:${user.id}`,12,60))return json({error:'rate_limited'},429);
        const service=await getStockNewsService();const outcome=(await service.refresh([symbol],input.mode))[symbol];
        return json({...await service.snapshot(symbol,true),outcome});}
    catch{return json({error:'cache_unavailable'},503);}
}
