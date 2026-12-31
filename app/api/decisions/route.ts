import { NextRequest,NextResponse } from 'next/server';
import { readAuthoritativeSession } from '@/lib/better-auth/auth';
import { isRateLimited } from '@/lib/rate-limit';
import { decisionMutationSchema,portfolioDecisionContext } from '@/lib/investment-decision';
import { DecisionError,getDecisionService,getApprovedPlan } from '@/lib/services/investment-decisions';
import { getFlexService } from '@/lib/services/ibkr-flex';
import { readFundamentalAnalyses } from '@/lib/services/fundamental-analyses';
import { readTradeSignals,saveTradeSignal } from '@/lib/services/trade-signals';
import { getChartHistory } from '@/lib/services/chart-history';
import { createFixedAlert } from '@/lib/services/alerts';
import { DomainError } from '@/lib/services/errors';
import { hasFmpCompanyData } from '@/lib/markets';
import { z } from 'zod';
import {confirmedExecutions,executionReview} from '@/lib/decision-executions';
import {getCommitteeService} from '@/lib/services/decision-committee';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
function safe(error:unknown){
    if(error instanceof DecisionError)return json({error:error.code,message:error.message},error.status);
    if(error instanceof DomainError)return json({error:error.code,message:error.message},error.code==='FEATURE_DISABLED'?409:error.code==='LIMIT_EXCEEDED'||error.code==='IDEMPOTENCY_CONFLICT'?409:400);
    return json({error:'storage_unavailable'},503);
}
function sameOrigin(r:NextRequest){
    const site=r.headers.get('sec-fetch-site');if(site==='cross-site'||site==='same-site')return false;
    const origin=r.headers.get('origin');if(!origin)return site==='same-origin'||site===null;
    try{const expected=new Set([r.nextUrl.origin]);
        if(process.env.BETTER_AUTH_URL)expected.add(new URL(process.env.BETTER_AUTH_URL).origin);
        const host=r.headers.get('host');if(host){expected.add('https://'+host);if(process.env.NODE_ENV!=='production')expected.add('http://'+host);}
        return expected.has(new URL(origin).origin);
    }catch{return false;}
}
async function boundedJson(r:Request){
    const max=48*1024;if(Number(r.headers.get('content-length'))>max)throw new DecisionError('body_too_large',413);
    if(!r.body||!r.headers.get('content-type')?.includes('application/json'))throw new DecisionError('invalid_request');
    const reader=r.body.getReader(),parts:Uint8Array[]=[];let size=0;
    try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>max){await reader.cancel();throw new DecisionError('body_too_large',413);}parts.push(next.value);}}
    finally{reader.releaseLock();}
    try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new DecisionError('invalid_request');}
}
export async function GET(r:NextRequest){
    const user=(await readAuthoritativeSession(r.headers))?.user;if(!user)return json({error:'unauthorized'},401);
    try{
        if(await isRateLimited('decision-read:'+user.id,90,60))return json({error:'rate_limited'},429);
        const view=r.nextUrl.searchParams.get('view'),id=r.nextUrl.searchParams.get('id');
        if(view==='context'&&!id)return json(portfolioDecisionContext(await (await getFlexService()).snapshot(user.id)));
        if(id&&!z.uuid().safeParse(id).success)return json({error:'invalid_request'},400);
        const svc=await getDecisionService();
        if(view==='executions'&&id){
            const row=await svc.read(user.id,id);
            const stock=await (await getFlexService()).stock(user.id,row.symbol);
            return json(executionReview(row,confirmedExecutions(stock?.trades??[],row.symbol)));
        }
        if(view==='committee'&&id){await svc.read(user.id,id);return json(await (await getCommitteeService()).view(user.id,id));}
        if(view==='evidence'&&id){
            const row=await svc.read(user.id,id);
            const [fundamentals,signals]=await Promise.all([readFundamentalAnalyses(user.id,row.symbol),readTradeSignals(user.id,row.symbol)]);
            return json({fundamentals,signals});
        }
        if(view)return json({error:'invalid_request'},400);
        return json(id?await svc.read(user.id,id):await svc.list(user.id));
    }catch(error){return safe(error);}
}
export async function POST(r:NextRequest){
    const user=(await readAuthoritativeSession(r.headers))?.user;if(!user)return json({error:'unauthorized'},401);
    if(!sameOrigin(r))return json({error:'forbidden'},403);
    try{
        if(await isRateLimited('decision-write:'+user.id,30,60))return json({error:'rate_limited'},429);
        const parsed=decisionMutationSchema.safeParse(await boundedJson(r));
        if(!parsed.success)return json({error:'invalid_request',message:parsed.error.issues[0]?.path.join('.')+': '+parsed.error.issues[0]?.message},400);
        const input=parsed.data,svc=await getDecisionService();
        if(input.action==='create')return json(await svc.create(user.id,input.symbol));
        if(input.action==='delete')return json(await svc.remove(user.id,input.id,input.revision));
        if(input.action==='restore')return json(await svc.restore(user.id,input.id,input.revision));
        if(input.action==='save')return json(await svc.save(user.id,input.id,input.revision,input.draft));
        if(input.action==='approve')return json(await svc.approve(user.id,input.id,input.revision));
        if(input.action==='note')return json(await svc.note(user.id,input.id,input.revision,input.text));
        if(input.action==='risk-limit')return json(await svc.setRiskLimit(user.id,input.percent));
        const row=await svc.expected(user.id,input.id,input.revision);
        if(input.action==='link-execution'){
            const stock=await (await getFlexService()).stock(user.id,row.symbol);
            const selected=confirmedExecutions(stock?.trades??[],row.symbol).find(x=>x.key===input.executionKey);
            return json(await svc.linkExecution(user.id,row,input.approvalRevision,selected,input.leg,input.acknowledgeTiming));
        }
        if(input.action==='unlink-execution')return json(await svc.unlinkExecution(user.id,row,input.executionKey));
        if(input.action==='committee-cancel')return json(await (await getCommitteeService()).cancel(user.id,row.id,input.jobId));
        if(input.action==='committee'||input.action==='committee-retry'){
            const service=await getCommitteeService(),job=input.action==='committee-retry'?await service.retry(user.id,row,input.jobId,input.acknowledgeUnknown===true):input.generateDraft===true?await service.start(user.id,row,true):await service.start(user.id,row);
            return json(job,202);
        }
        const {plan,zones,approval}=getApprovedPlan(row);
        if(!hasFmpCompanyData(row.symbol))throw new DecisionError('unsupported_symbol',400);
        if(input.action==='publish'){
            if(row.published?.approvalRevision===approval.revision)return json(row);
            const history=await getChartHistory(row.symbol);
            const bar=history?.bars.filter(b=>b.time<=approval.at.slice(0,10)).at(-1);
            if(!bar||history?.currency!==plan.currency)throw new DecisionError('chart_unavailable',503);
            const result=await saveTradeSignal(user.id,{symbol:row.symbol,direction:'BUY',timeframe:'1d',barTime:bar.time,analyzedAt:approval.at,rationale:'User-approved decision plan, version '+approval.revision+'. '+plan.thesis,priceZones:zones,currency:plan.currency,idempotencyKey:'decision-'+row.id+'-'+approval.revision});
            return json(await svc.published(user.id,row,result.signal.id));
        }
        const n=Number(input.level.slice(-1));
        const targetPrice=input.level==='stop'?plan.plan.stop:input.level.startsWith('entry')?plan.plan.entries[n]?.high:plan.plan.targets[n]?.price;
        if(targetPrice==null)throw new DecisionError('invalid_level');
        const output=await createFixedAlert(user.id,{symbol:row.symbol,targetPrice,condition:input.level.startsWith('target')?'ABOVE':'BELOW',idempotencyKey:'decision-'+row.id+'-'+approval.revision+'-'+input.level});
        return json(output.replayed?row:await svc.alerted(user.id,row,input.level));
    }catch(error){return safe(error);}
}
