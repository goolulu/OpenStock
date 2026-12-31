import {z} from 'zod';
import {NextRequest,NextResponse} from 'next/server';
import {readAuthoritativeSession} from '@/lib/better-auth/auth';
import {isRateLimited} from '@/lib/rate-limit';
import {connectToDatabase} from '@/database/mongoose';
import {codexSettings} from '@/lib/services/decision-codex';
import {getCandles,getJointChartCandles,getJointChartCandlesAsOf,validateChartAnchors} from '@/lib/services/mcp-chart-history';
import {saveChartPattern} from '@/lib/services/chart-patterns';
import {saveTradeSignal} from '@/lib/services/trade-signals';
import {TOOL_SCHEMAS} from '@/lib/mcp/contracts';
import {chartAiSelection,chartAiRequest,checkedChartAi,companionTimeframe,chartAiPatternInput,chartAiSignalInput} from '@/lib/chart-ai';
import {ChartAiError,createChartAiJobs} from '@/lib/services/chart-ai-jobs';
import {DomainError} from '@/lib/services/errors';
import {nyDate,symbolSchema} from '@/lib/backtest';
import {jointV2Snapshots} from '@/lib/chart-ai-v2-snapshot';
import {expectedSession} from '@/lib/backtest-calendar';
export const runtime='nodejs';export const dynamic='force-dynamic';
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
async function service(){const db=(await connectToDatabase()).connection.db;if(!db)throw new ChartAiError('storage_unavailable',503);return createChartAiJobs(db);}
function safe(error:unknown){if(error instanceof ChartAiError)return json({error:error.code},error.status);if(error instanceof DomainError)return json({error:error.code},400);return json({error:'chart_request_failed'},503);}
function sameOrigin(r:NextRequest){const site=r.headers.get('sec-fetch-site');if(site==='cross-site'||site==='same-site')return false;
    const origin=r.headers.get('origin');if(!origin)return site==='same-origin'||site===null;
    try{const origins=new Set([r.nextUrl.origin]);if(process.env.BETTER_AUTH_URL)origins.add(new URL(process.env.BETTER_AUTH_URL).origin);const host=r.headers.get('host');if(host){origins.add('https://'+host);if(process.env.NODE_ENV!=='production')origins.add('http://'+host);}return origins.has(new URL(origin).origin);}catch{return false;}
}
async function body(r:Request){const max=4096;if(!r.body||!r.headers.get('content-type')?.includes('application/json'))throw new ChartAiError('invalid_request');if(Number(r.headers.get('content-length'))>max)throw new ChartAiError('body_too_large',413);
    const reader=r.body.getReader(),parts:Uint8Array[]=[];let size=0;try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>max){await reader.cancel();throw new ChartAiError('body_too_large',413);}parts.push(next.value);}}finally{reader.releaseLock();}
    try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new ChartAiError('invalid_request');}
}
export async function GET(r:NextRequest){
    const owner=(await readAuthoritativeSession(r.headers))?.user?.id;if(!owner)return json({error:'unauthorized'},401);
    if(codexSettings()?.owner!==owner)return json({enabled:false,job:null});
    try{if(await isRateLimited('chart-ai-read:'+owner,90,60))return json({error:'rate_limited'},429);
        const parsed=chartAiSelection.safeParse({symbol:r.nextUrl.searchParams.get('symbol'),timeframe:r.nextUrl.searchParams.get('timeframe')});if(!parsed.success)return json({error:'invalid_request'},400);
        const history=r.nextUrl.searchParams.get('history'),before=r.nextUrl.searchParams.get('before'),mode=r.nextUrl.searchParams.get('mode');
        if(mode!==null&&mode!=='historical')return json({error:'invalid_request'},400);
        if(history!==null&&history!=='1'||before!==null&&(history!=='1'||!z.uuid().safeParse(before).success))return json({error:'invalid_request'},400);
        const svc=await service(),job=mode==='historical'?await svc.latest(owner,parsed.data,mode):await svc.latest(owner,parsed.data);
        if(history==='1')return json({enabled:true,job,...(mode==='historical'?await svc.history(owner,parsed.data,before??undefined,mode):await svc.history(owner,parsed.data,before??undefined))});
        return json({enabled:true,job});
    }catch(e){return safe(e);}
}
export async function POST(r:NextRequest){
    const owner=(await readAuthoritativeSession(r.headers))?.user?.id;if(!owner)return json({error:'unauthorized'},401);
    if(codexSettings()?.owner!==owner||!sameOrigin(r))return json({error:'forbidden'},403);
    try{
        if(await isRateLimited('chart-ai-write:'+owner,20,60))return json({error:'rate_limited'},429);
        const parsed=chartAiRequest.safeParse(await body(r));if(!parsed.success)return json({error:'invalid_request'},400);
        const {symbol,timeframe,action}=parsed.data,s={symbol,timeframe},svc=await service();
        if(action==='generate'||action==='generate-historical'){
            const historical=action==='generate-historical';
            const asOf=parsed.data.action==='generate-historical'?parsed.data.asOf:undefined;
            if(asOf&&(!symbolSchema.safeParse(symbol).success||asOf>=nyDate(new Date())||!expectedSession(asOf)))throw new ChartAiError('chart_invalid_date');
            const latest=historical?await svc.latest(owner,s,'historical'):await svc.latest(owner,s);if(latest&&(latest.status==='queued'||latest.status==='running')&&((historical&&latest.asOf===asOf)||(!historical&&!latest.mode)))return json(latest,202);
            // Codex subscription controls model quota; only the short request limiter and active-job lock remain.
            const data=asOf?await getJointChartCandlesAsOf(symbol,1830,asOf).catch(()=>{throw new ChartAiError('chart_historical_data_unavailable');}):await getJointChartCandles(symbol,1830);
            let snapshot,companion;
            const other=companionTimeframe(timeframe),now=new Date();
            try{
                const v2=jointV2Snapshots(symbol,data.daily,data.weekly,now,asOf);snapshot=timeframe==='1d'?v2.daily:v2.weekly;companion=other==='1d'?v2.daily:v2.weekly;
            }catch{throw new ChartAiError('chart_data_invalid');}
            return json(asOf?await svc.start(owner,snapshot,companion,{mode:'historical',asOf}):await svc.start(owner,snapshot,companion),202);
        }
        const id=parsed.data.jobId,job=await svc.read(owner,id,s);if(job.mode==='historical')throw new ChartAiError('historical_publish_forbidden',409);const result=checkedChartAi(job.snapshot,job.result),saveId=job.isCompanion?id+'-'+timeframe:id;
        if(action==='save-pattern'){
            const requested=parsed.data.action==='save-pattern'?parsed.data.patternId:undefined;
            const patternId=result.schemaVersion===2?(requested??result.patterns?.[0]?.id):undefined;
            if(requested&&!patternId)throw new ChartAiError('no_pattern');
            if(patternId&&job.savedPatterns?.[patternId])return json({pattern:job.savedPatterns[patternId],patternId});
            if(!patternId&&job.savedPattern)return json({pattern:job.savedPattern});
            const proposed=chartAiPatternInput(job.snapshot,result,saveId+(patternId?'-'+patternId:''),patternId);if(!proposed)throw new ChartAiError('no_pattern');
            const {pattern}=await saveChartPattern(owner,TOOL_SCHEMAS.save_chart_pattern.parse(proposed),()=>patternId?validateChartAnchors(proposed,true,job.snapshot.source):validateChartAnchors(proposed));
            await svc.saved(owner,id,{savedPattern:pattern},job.isCompanion,patternId);return json({pattern,...(patternId?{patternId}:{})});
        }
        if(job.savedSignal)return json({signal:job.savedSignal});
        const proposed=chartAiSignalInput(job.snapshot,result,saveId);if(!proposed)throw new ChartAiError('no_signal');
        if(job.comparison){
            const latest=await getJointChartCandles(symbol,1),current=timeframe==='1d'?latest.daily:latest.weekly,other=timeframe==='1d'?latest.weekly:latest.daily;
            if(current.bars.at(-1)?.time!==proposed.barTime||current.currency!==job.snapshot.currency||other.bars.at(-1)?.time!==job.comparison.snapshot.last||other.currency!==job.comparison.snapshot.currency)throw new ChartAiError('stale_chart',409);
        }else{
            const latest=await getCandles({...s,limit:1});
            if(latest.bars.at(-1)?.time!==proposed.barTime||latest.currency!==job.snapshot.currency)throw new ChartAiError('stale_chart',409);
        }
        const {signal}=await saveTradeSignal(owner,TOOL_SCHEMAS.save_trade_signal.parse(proposed));
        await svc.saved(owner,id,{savedSignal:signal},job.isCompanion);return json({signal});
    }catch(e){return safe(e);}
}
