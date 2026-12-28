import {NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {readAuthoritativeSession} from '@/lib/better-auth/auth';
import {connectToDatabase} from '@/database/mongoose';
import {isRateLimited} from '@/lib/rate-limit';
import {researchMutationSchema} from '@/lib/investment-research';
import {ResearchError,createResearchService} from '@/lib/services/investment-research';
import {createResearchJobs} from '@/lib/services/research-jobs';
import {codexSettings} from '@/lib/services/decision-codex';
import {DecisionError} from '@/lib/services/investment-decisions';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
const safe=(e:unknown)=>e instanceof ResearchError||e instanceof DecisionError?json({error:e.code},e.status):json({error:'storage_unavailable'},503);
function sameOrigin(r:NextRequest){const site=r.headers.get('sec-fetch-site');if(site==='cross-site'||site==='same-site')return false;const origin=r.headers.get('origin');if(!origin)return site==='same-origin'||site===null;try{const expected=new Set([r.nextUrl.origin]);if(process.env.BETTER_AUTH_URL)expected.add(new URL(process.env.BETTER_AUTH_URL).origin);const host=r.headers.get('host');if(host){expected.add('https://'+host);if(process.env.NODE_ENV!=='production')expected.add('http://'+host);}return expected.has(new URL(origin).origin);}catch{return false;}}
async function body(r:Request){const max=512*1024;if(Number(r.headers.get('content-length'))>max)throw new ResearchError('body_too_large',413);if(!r.body||!r.headers.get('content-type')?.includes('application/json'))throw new ResearchError('invalid_request');const rd=r.body.getReader(),parts:Uint8Array[]=[];let size=0;try{for(;;){const x=await rd.read();if(x.done)break;size+=x.value.length;if(size>max)throw new ResearchError('body_too_large',413);parts.push(x.value);}}finally{await rd.cancel().catch(()=>{});rd.releaseLock();}try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new ResearchError('invalid_request');}}
async function services(){const db=(await connectToDatabase()).connection.db;if(!db)throw new ResearchError('storage_unavailable',503);return {svc:createResearchService(db),jobs:createResearchJobs(db)};}
const enabled=(owner:string)=>{const c=codexSettings();return c?.owner===owner&&c.activeResearch===true;};
export async function GET(r:NextRequest){
 const user=(await readAuthoritativeSession(r.headers))?.user;if(!user)return json({error:'unauthorized'},401);
 try{if(await isRateLimited('research-read:'+user.id,90,60))return json({error:'rate_limited'},429);const {svc,jobs}=await services();const id=r.nextUrl.searchParams.get('id'),n=r.nextUrl.searchParams.get('version');
 if(id&&!z.uuid().safeParse(id).success||n&&(!id||!/^\d{1,6}$/.test(n)))return json({error:'invalid_request'},400);
 if(id&&n)return json(await svc.version(user.id,id,Number(n)));
 if(id){const record=await svc.read(user.id,id);return json({record,job:await jobs.latest(user.id,id),enabled:enabled(user.id)});}
 return json({items:await svc.list(user.id),jobs:await jobs.list(user.id),enabled:enabled(user.id)});
 }catch(e){return safe(e);}
}
export async function POST(r:NextRequest){
 const user=(await readAuthoritativeSession(r.headers))?.user;if(!user)return json({error:'unauthorized'},401);if(!sameOrigin(r))return json({error:'forbidden'},403);
 try{if(await isRateLimited('research-write:'+user.id,30,60))return json({error:'rate_limited'},429);
 const parsed=researchMutationSchema.safeParse(await body(r));if(!parsed.success)return json({error:'invalid_request',message:parsed.error.issues[0]?.message},400);
 const x=parsed.data,{svc,jobs}=await services();
 if(x.action==='create')return json(await svc.create(user.id,x.symbol,x.company,x.industry),201);
 if(x.action==='save')return json(await svc.save(user.id,x.id,x.revision,x.draft));
 if(x.action==='review')return json(await svc.review(user.id,x.id,x.revision));
 if(x.action==='link')return json(await svc.link(user.id,x.id,x.version,x.copyThesis));
 if(x.action==='cancel'){await svc.read(user.id,x.id);return json(await jobs.cancel(user.id,x.id,x.jobId));}
 if(x.action==='apply'){const row=await svc.expected(user.id,x.id,x.revision);return json(await svc.apply(user.id,x.id,x.revision,await jobs.proposal(user.id,row,x.jobId)));}
 if(!enabled(user.id))return json({error:'ai_unavailable'},409);
 if(await isRateLimited('research-ai:'+user.id,5,86400))return json({error:'ai_daily_limit'},429);
 if(x.action==='retry')return json(await jobs.retry(user.id,await svc.read(user.id,x.id),x.jobId),202);
 return json(await jobs.start(user.id,await svc.expected(user.id,x.id,x.revision)),202);
 }catch(e){return safe(e);}
}
