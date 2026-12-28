import { NextRequest, NextResponse } from 'next/server';
import { readAuthoritativeSession } from '@/lib/better-auth/auth';
import { getFlexService, getPortfolioBenchmark } from '@/lib/services/ibkr-flex';
import { FLEX_MAX_BYTES, FlexError, validateFlexSettings, validateRange } from '@/lib/ibkr-flex-core';
import { normalizeSymbol } from '@/lib/watchlist-lists';
import { isRateLimited } from '@/lib/rate-limit';
import { packPortfolioOverview, parsePortfolioDetailQuery, portfolioDetail } from '@/lib/portfolio-views';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=120;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
const safeError=(error:unknown)=>{const code=error instanceof FlexError?error.code:'storage_unavailable';return json({error:code},code==='busy'||code==='account_mismatch'?409:code==='auth_failed'||code==='report_not_ready'||code==='upstream_error'?502:code==='storage_unavailable'?503:400);};
function sameOrigin(request: NextRequest){
    const site=request.headers.get('sec-fetch-site');
    if(site==='cross-site'||site==='same-site')return false;
    const origin=request.headers.get('origin');
    if(!origin)return site==='same-origin'||site===null; // API clients still require the authoritative session.
    try{
        const parsed=new URL(origin);
        const expected=new Set([request.nextUrl.origin]);
        // Support the canonical configured origin and direct HTTPS reverse proxy host, never arbitrary query input.
        if(process.env.BETTER_AUTH_URL)expected.add(new URL(process.env.BETTER_AUTH_URL).origin);
        const host=request.headers.get('host');
        if(host){expected.add('https://'+host);if(process.env.NODE_ENV!=='production')expected.add('http://'+host);}
        return expected.has(parsed.origin);
    }catch{return false;}
}
async function boundedBody(request:Request,max:number){
    if(!request.body)return new Uint8Array();
    const reader=request.body.getReader();const chunks:Uint8Array[]=[];let length=0;
    try {for(;;){const r=await reader.read();if(r.done)break;length+=r.value.byteLength;if(length>max){await reader.cancel();throw new FlexError('invalid_xml');}chunks.push(r.value);}}
    finally{reader.releaseLock();}
    return new Uint8Array(Buffer.concat(chunks));
}
const isKind=(value:unknown):value is 'activity'|'confirmation'=>value==='activity'||value==='confirmation';
export async function GET(request:NextRequest){
    const user=(await readAuthoritativeSession(request.headers))?.user;if(!user)return json({error:'unauthorized'},401);
    try{
        if(await isRateLimited('ibkr-flex-read:'+user.id,60,60))return json({error:'rate_limited'},429);
        const params=request.nextUrl.searchParams,raw=params.get('symbol'),view=params.get('view');
        // Trade Stats uses symbol as an optional filter, whereas the legacy stock detail endpoint
        // uses symbol without a view. Reject ambiguous combinations for all other views.
        if(raw!==null&&view!==null&&view!=='trade-stats')return json({error:'invalid_view'},400);
        const ticker=params.get('ticker');
        if(view==='benchmark'&&ticker!=='SPY'&&ticker!=='QQQ')return json({error:'invalid_view'},400);
        const detail=view!==null&&view!=='overview'&&view!=='benchmark'?parsePortfolioDetailQuery(params):null;
        if(view!==null&&view!=='overview'&&view!=='benchmark'&&!detail)return json({error:'invalid_view'},400);
        const svc=await getFlexService();
        if(raw!==null&&view===null){const symbol=normalizeSymbol(raw);if(!symbol)return json({error:'invalid_symbol'},400);return json(await svc.stock(user.id,symbol));}
        const snapshot=await svc.snapshot(user.id);
        if(detail)return json(portfolioDetail(snapshot,detail));
        if(view==='benchmark'&&(ticker==='SPY'||ticker==='QQQ'))return json({ticker,benchmark:await getPortfolioBenchmark(snapshot,ticker)??null});
        const benchmark=await getPortfolioBenchmark(snapshot);
        return json(view==='overview'?packPortfolioOverview({...snapshot,benchmark}):{...snapshot,benchmark});
    }catch(e){return safeError(e);}
}
export async function POST(request:NextRequest){
    const user=(await readAuthoritativeSession(request.headers))?.user;if(!user)return json({error:'unauthorized'},401);
    if(!sameOrigin(request))return json({error:'forbidden'},403);
    try{
        if(await isRateLimited('ibkr-flex-write:'+user.id,10,60))return json({error:'rate_limited'},429);
        const svc=await getFlexService();await svc.ensureIndexes();
        const type=request.headers.get('content-type')??'';
        const length=Number(request.headers.get('content-length'));
        if(length>FLEX_MAX_BYTES+64*1024)return json({error:'invalid_xml'},413);
        if(type.includes('multipart/form-data')){
            const bytes=await boundedBody(request,FLEX_MAX_BYTES+64*1024);
            const form=await new Response(bytes,{headers:{'Content-Type':type}}).formData();const file=form.get('report');const kind=form.get('kind');
            if(!isKind(kind)||!(file instanceof File)||file.size>FLEX_MAX_BYTES||file.size===0)return json({error:'invalid_body'},400);
            const summary=await svc.run(user.id,kind,undefined,await file.text());return json({ok:true,...summary});
        }
        if(!type.includes('application/json')||length>64*1024)return json({error:'invalid_body'},400);
        const text=new TextDecoder().decode(await boundedBody(request,64*1024));
        let input:Record<string,unknown>;try{input=JSON.parse(text);}catch{return json({error:'invalid_body'},400);}
        if(!input||typeof input!=='object'||Array.isArray(input))return json({error:'invalid_body'},400);
        if(input.action==='save'){await svc.save(user.id,validateFlexSettings(input));return json({ok:true});}
        if(input.action==='disconnect'){await svc.disconnect(user.id);return json({ok:true});}
        if(input.action==='refresh-trade-metadata'){
            const range=validateRange(input.from,input.to);if(!range)return json({error:'invalid_range'},400);
            return json({ok:true,...await svc.refreshTradeMetadata(user.id,range)});
        }
        if(input.action==='sync'&&isKind(input.kind)){
            const range=validateRange(input.from,input.to);const summary=await svc.run(user.id,input.kind,range);return json({ok:true,...summary});
        }
        return json({error:'invalid_body'},400);
    }catch(e){return safeError(e);}
}
