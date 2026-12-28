import {NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {readAuthoritativeSession} from '@/lib/better-auth/auth';
import {isRateLimited} from '@/lib/rate-limit';
import {connectToDatabase} from '@/database/mongoose';
import {getReviewService,ReviewError} from '@/lib/services/trade-reviews';
import {createReviewJobs} from '@/lib/services/trade-review-jobs';
import {reviewMutationSchema,type ReviewAiSnapshot} from '@/lib/trade-review';
import {codexSettings} from '@/lib/services/decision-codex';
import {getChartHistory,type ChartHistory} from '@/lib/services/chart-history';
import {reviewCutoffs,buildReviewMarketContexts} from '@/lib/review-research';
import {analyzeReviewOptions,annotateReviewOptionMarket} from '@/lib/review-option-analysis';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
function sameOrigin(r:NextRequest){
 const site=r.headers.get('sec-fetch-site');if(site==='cross-site'||site==='same-site')return false;
 const origin=r.headers.get('origin');if(!origin)return site==='same-origin'||site===null;
 try{const expected=new Set([r.nextUrl.origin]);if(process.env.BETTER_AUTH_URL)expected.add(new URL(process.env.BETTER_AUTH_URL).origin);const host=r.headers.get('host');if(host){expected.add('https://'+host);if(process.env.NODE_ENV!=='production')expected.add('http://'+host);}return expected.has(new URL(origin).origin);}catch{return false;}
}
async function body(r:Request){
 const max=48*1024;if(Number(r.headers.get('content-length'))>max)throw new ReviewError('body_too_large',413);
 if(!r.body||!r.headers.get('content-type')?.includes('application/json'))throw new ReviewError('invalid_request');
 const reader=r.body.getReader(),parts:Uint8Array[]=[];let size=0;
 try{for(;;){const x=await reader.read();if(x.done)break;size+=x.value.length;if(size>max){await reader.cancel();throw new ReviewError('body_too_large',413);}parts.push(x.value);}}finally{reader.releaseLock();}
 try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new ReviewError('invalid_request');}
}
const safe=(e:unknown)=>e instanceof ReviewError?json({error:e.code},e.status):json({error:'storage_unavailable'},503);
async function jobs(){const db=(await connectToDatabase()).connection.db;if(!db)throw new ReviewError('storage_unavailable',503);return createReviewJobs(db);}
export async function GET(r:NextRequest){
 const user=(await readAuthoritativeSession(r.headers))?.user;if(!user)return json({error:'unauthorized'},401);
 try{if(await isRateLimited('reviews-read:'+user.id,90,60))return json({error:'rate_limited'},429);
   const id=r.nextUrl.searchParams.get('id'),offset=r.nextUrl.searchParams.get('offset')??'0';const svc=await getReviewService();
   if(id){if(!z.uuid().safeParse(id).success)return json({error:'invalid_request'},400);const result=await svc.read(user.id,id);return json({...result,job:await (await jobs()).latest(user.id,id)});}
   if(!/^\d{1,5}$/.test(offset)||Number(offset)>10000)return json({error:'invalid_request'},400);
   return json(await svc.list(user.id,codexSettings()?.owner===user.id,Number(offset)));
 }catch(e){return safe(e);}
}
export async function POST(r:NextRequest){
 const user=(await readAuthoritativeSession(r.headers))?.user;if(!user)return json({error:'unauthorized'},401);if(!sameOrigin(r))return json({error:'forbidden'},403);
 try{if(await isRateLimited('reviews-write:'+user.id,30,60))return json({error:'rate_limited'},429);
 const parsed=reviewMutationSchema.safeParse(await body(r));if(!parsed.success)return json({error:'invalid_request',message:parsed.error.issues[0]?.message},400);
 const x=parsed.data,svc=await getReviewService();
 if(x.action==='create')return json(await svc.create(user.id,x),201);
 if(x.action==='save')return json(await svc.save(user.id,x.id,x.revision,x.memo,x.closedConfirmed));
 if(x.action==='link')return json(await svc.link(user.id,x.id,x.revision,x.keys,x.closedConfirmed));
 if(x.action==='remove')return json(await svc.remove(user.id,x.id,x.revision));
 if(codexSettings()?.owner!==user.id)return json({error:'ai_unavailable'},409);
 if(await isRateLimited('reviews-ai:'+user.id,8,86400))return json({error:'ai_daily_limit'},429);
 const {group,metrics}=await svc.read(user.id,x.id);if(group.revision!==x.revision)throw new ReviewError('revision_conflict',409);
 if(metrics.status==='needs-verification')throw new ReviewError('execution_unavailable',409);
 const first=[...group.fills].sort((a,b)=>a.date.localeCompare(b.date))[0],approval=group.approval?.draft;
 // Public underlying, including listed options; reuse one history fetch for all
 // exact cutoffs, never pass private executions/account IDs to行情服务.
 const cutoffs=reviewCutoffs(group.fills),histories=new Map<string,ChartHistory<string>|null>();
 const symbols=[...new Set(cutoffs.map(c=>c.symbol))].slice(0,8);
 await Promise.all(symbols.map(async symbol=>{
   let timer:ReturnType<typeof setTimeout>|undefined;
   try{const h=await Promise.race([getChartHistory(symbol),new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),7000);})]);histories.set(symbol,h);}catch{histories.set(symbol,null);}finally{if(timer)clearTimeout(timer);}
 }));
 const marketContexts=buildReviewMarketContexts(cutoffs,histories);
 const optionAnalysis=annotateReviewOptionMarket(analyzeReviewOptions(group.fills,group.currency),marketContexts);
 const market:ReviewAiSnapshot['market']=null; // v2 uses separate point-in-time contexts, retained legacy field for old snapshots
 const snapshot:ReviewAiSnapshot={mode:group.mode,asOf:first.date,fills:group.fills,approval:approval?{thesis:approval.thesis,invalidation:approval.invalidation,assumptions:approval.assumptions.map(a=>({...a,sourceUrl:'',...(a.observedOn&&a.observedOn>=first.date?{latest:null,observedOn:'',source:'',status:'unknown' as const}:{})})),valuation:approval.valuation,plan:approval.plan,currency:approval.currency}:null,retrospectiveReason:group.retrospectiveReason,metrics,market,evidenceVersion:2,cutoffs,marketContexts,optionAnalysis};
 return json(await (await jobs()).start(user.id,x.id,x.revision,snapshot),202);
 }catch(e){return safe(e);}
}
