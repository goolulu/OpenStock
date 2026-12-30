import {NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {STATIC_RISK_WINDOWS,RISK_THEMES,type StaticRiskWindow} from '@/lib/portfolio-risk-v03';
import {readAuthoritativeSession} from '@/lib/better-auth/auth';
import {connectToDatabase} from '@/database/mongoose';
import {isRateLimited} from '@/lib/rate-limit';
import {validateRiskLimits,RISK_WINDOWS,type RiskBenchmark,type RiskWindow} from '@/lib/portfolio-risk';
import {createPortfolioRiskService,RiskServiceError} from '@/lib/services/portfolio-risk';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=30;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
async function service(){const db=(await connectToDatabase()).connection.db;if(!db)throw new RiskServiceError('storage_unavailable',503);return createPortfolioRiskService(db);}
const error=(e:unknown)=>e instanceof RiskServiceError?json({error:e.code},e.status):json({error:'risk_unavailable'},503);
function sameOrigin(r:NextRequest){const site=r.headers.get('sec-fetch-site');if(site==='cross-site'||site==='same-site')return false;
    const origin=r.headers.get('origin');if(!origin)return site==='same-origin'||site===null;
    try{const origins=new Set([r.nextUrl.origin]);if(process.env.BETTER_AUTH_URL)origins.add(new URL(process.env.BETTER_AUTH_URL).origin);const host=r.headers.get('host');if(host){origins.add('https://'+host);if(process.env.NODE_ENV!=='production')origins.add('http://'+host);}return origins.has(new URL(origin).origin);}catch{return false;}
}
async function body(r:Request):Promise<Record<string,unknown>>{
    const max=4096;if(!r.body||!r.headers.get('content-type')?.includes('application/json'))throw new RiskServiceError('invalid_request');
    if(Number(r.headers.get('content-length'))>max)throw new RiskServiceError('body_too_large',413);
    const reader=r.body.getReader(),parts:Uint8Array[]=[];let size=0;try{for(;;){const v=await reader.read();if(v.done)break;size+=v.value.length;if(size>max){await reader.cancel();throw new RiskServiceError('body_too_large',413);}parts.push(v.value);}}finally{reader.releaseLock();}
    try{const parsed=JSON.parse(Buffer.concat(parts).toString('utf8'));if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error();return parsed;}catch{throw new RiskServiceError('invalid_request');}
}
export async function GET(r:NextRequest){
    const owner=(await readAuthoritativeSession(r.headers))?.user?.id;if(!owner)return json({error:'unauthorized'},401);
    try{
        const raw=r.nextUrl.searchParams,benchmark=raw.get('benchmark')??'SPY',window=Number(raw.get('window')??'90'),staticRaw=raw.get('staticWindow'),staticWindow=Number(staticRaw??'252');
        if(!['SPY','QQQ'].includes(benchmark)||!RISK_WINDOWS.includes(window as RiskWindow)||!STATIC_RISK_WINDOWS.includes(staticWindow as StaticRiskWindow))return json({error:'invalid_request'},400);
        if(await isRateLimited('portfolio-risk-read:'+owner,24,60))return json({error:'rate_limited'},429);
        const svc=await service();return json(await (staticRaw===null?svc.dashboard(owner,benchmark as RiskBenchmark,window as RiskWindow):svc.dashboard(owner,benchmark as RiskBenchmark,window as RiskWindow,staticWindow as StaticRiskWindow)));
    }catch(e){return error(e);}
}
export async function POST(r:NextRequest){
    const owner=(await readAuthoritativeSession(r.headers))?.user?.id;if(!owner)return json({error:'unauthorized'},401);
    if(!sameOrigin(r))return json({error:'forbidden'},403);
    try{
        if(await isRateLimited('portfolio-risk-write:'+owner,15,60))return json({error:'rate_limited'},429);
        const input=await body(r);
        if(input.action==='save-limits'){const limits=validateRiskLimits(input.limits);if(!limits)return json({error:'invalid_request'},400);return json(await (await service()).saveLimits(owner,limits));}
        if(input.action==='acknowledge'){if(typeof input.id!=='string'||!/^[a-f0-9-]{36}$/i.test(input.id))return json({error:'invalid_request'},400);return json(await (await service()).acknowledge(owner,input.id));}
        if(input.action==='preview'){
            const {symbol,currency,amount}=input;
            if(typeof symbol!=='string'||!/[A-Z0-9]/.test(symbol)||!/^[A-Z0-9.\-&]{1,25}$/.test(symbol)||typeof currency!=='string'||!/^[A-Z]{3}$/.test(currency)||typeof amount!=='number'||!Number.isFinite(amount)||amount<=0||amount>1e12)return json({error:'invalid_request'},400);
            return json(await (await service()).preview(owner,{symbol,currency,amount}));
        }

        if(input.action==='set-classification'){
            const v=z.strictObject({action:z.literal('set-classification'),instrumentKey:z.string().regex(/^[A-Z0-9][A-Z0-9.\-&]{0,24}\|[A-Z]{3}$/),industry:z.string().trim().min(1).max(100).nullable(),expectedVersion:z.number().int().nonnegative(),themes:z.array(z.enum(RISK_THEMES)).max(RISK_THEMES.length).refine(x=>new Set(x).size===x.length)}).safeParse(input);
            if(!v.success)return json({error:'invalid_request'},400);const {instrumentKey,industry,themes,expectedVersion}=v.data;return json(await (await service()).setClassification(owner,{instrumentKey,industry,themes,expectedVersion}));
        }
        if(input.action==='link-stop'){
            const v=z.strictObject({action:z.literal('link-stop'),positionKey:z.string().min(1).max(500),snapshotDate:z.iso.date(),quantity:z.number().finite().positive().max(1e12),decisionId:z.uuid(),approvalRevision:z.number().int().positive(),validThrough:z.iso.date(),expectedVersion:z.number().int().nonnegative()}).safeParse(input);
            if(!v.success)return json({error:'invalid_request'},400);const {action:_a,...link}=v.data;return json(await (await service()).linkStop(owner,link));
        }
        if(input.action==='approve-short-stop'){
            const v=z.strictObject({action:z.literal('approve-short-stop'),positionKey:z.string().min(1).max(500),scope:z.string().regex(/^[a-f0-9]{64}$/),snapshotDate:z.iso.date(),currency:z.string().regex(/^[A-Z]{3}$/),holdingQuantity:z.number().finite().negative().min(-1e12),quantity:z.number().finite().positive().max(1e12),stop:z.number().finite().positive().max(1e12),validThrough:z.iso.date(),reason:z.string().trim().min(1).max(500),confirmed:z.literal(true),expectedVersion:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER-1)}).safeParse(input);
            if(!v.success)return json({error:'invalid_request'},400);const {action:_a,...approval}=v.data;return json(await (await service()).approveShortStop(owner,approval));
        }
        if(input.action==='unlink-stop'){
            const v=z.strictObject({action:z.literal('unlink-stop'),positionKey:z.string().min(1).max(500),expectedVersion:z.number().int().positive(),scope:z.string().regex(/^[a-f0-9]{64}$/).optional()}).safeParse(input);
            if(!v.success)return json({error:'invalid_request'},400);const svc=await service();return json(await (v.data.scope===undefined?svc.unlinkStop(owner,v.data.positionKey,v.data.expectedVersion):svc.unlinkStop(owner,v.data.positionKey,v.data.expectedVersion,v.data.scope)));
        }
        return json({error:'invalid_request'},400);
    }catch(e){return error(e);}
}
