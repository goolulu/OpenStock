import {NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {explanationService} from '@/lib/services/backtest-explanation';
import {codexSettings} from '@/lib/services/decision-codex';
import {readAuthoritativeSession} from '@/lib/better-auth/auth';
import {connectToDatabase} from '@/database/mongoose';
import {isRateLimited} from '@/lib/rate-limit';
import {mutationSchema} from '@/lib/backtest';
import {BacktestError,createBacktestService} from '@/lib/services/backtest-service';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
const safe=(e:unknown)=>e instanceof BacktestError?json({error:e.code},e.status):json({error:'storage_unavailable'},503);
function sameOrigin(r:NextRequest){const site=r.headers.get('sec-fetch-site');if(site==='cross-site'||site==='same-site')return false;const origin=r.headers.get('origin');if(!origin)return site==='same-origin'||site===null;try{const expected=new Set([r.nextUrl.origin]);if(process.env.BETTER_AUTH_URL)expected.add(new URL(process.env.BETTER_AUTH_URL).origin);const host=r.headers.get('host');if(host){expected.add('https://'+host);if(process.env.NODE_ENV!=='production')expected.add('http://'+host);}return expected.has(new URL(origin).origin);}catch{return false;}}
async function body(r:Request){const max=32*1024;if(Number(r.headers.get('content-length'))>max)throw new BacktestError('body_too_large',413);if(!r.body||!r.headers.get('content-type')?.includes('application/json'))throw new BacktestError('invalid_request');const rd=r.body.getReader(),parts:Uint8Array[]=[];let size=0;try{for(;;){const x=await rd.read();if(x.done)break;size+=x.value.length;if(size>max)throw new BacktestError('body_too_large',413);parts.push(x.value);}}finally{await rd.cancel().catch(()=>{});rd.releaseLock();}try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new BacktestError('invalid_request');}}


async function service(){const db=(await connectToDatabase()).connection.db;if(!db)throw new BacktestError('storage_unavailable',503);return {svc:createBacktestService(db),ai:explanationService(db)};}
export async function GET(r:NextRequest){const user=(await readAuthoritativeSession(r.headers))?.user;if(!user)return json({error:'unauthorized'},401);
try{if(await isRateLimited('backtest-read:'+user.id,90,60))return json({error:'rate_limited'},429);const runId=r.nextUrl.searchParams.get('runId'),validationId=r.nextUrl.searchParams.get('validationId');if(runId&&validationId||runId&&!z.uuid().safeParse(runId).success||validationId&&!z.uuid().safeParse(validationId).success)return json({error:'invalid_request'},400);const {svc,ai}=await service();return json(runId?await ai.decorateRun(user.id,await svc.readRun(user.id,runId)):validationId?await ai.decorateValidation(user.id,await svc.readValidation(user.id,validationId)):{...await svc.list(user.id),aiEnabled:codexSettings()?.owner===user.id});}catch(e){return safe(e);}}
export async function POST(r:NextRequest){const user=(await readAuthoritativeSession(r.headers))?.user;if(!user)return json({error:'unauthorized'},401);if(!sameOrigin(r))return json({error:'forbidden'},403);
try{if(await isRateLimited('backtest-write:'+user.id,30,60))return json({error:'rate_limited'},429);const parsed=mutationSchema.safeParse(await body(r));if(!parsed.success)return json({error:'invalid_request',message:parsed.error.issues[0]?.message},400);const x=parsed.data,{svc,ai}=await service();return json(x.action==='run'?await svc.start(user.id,x.config):x.action==='retry'?await svc.retry(user.id,x.id):x.action==='thesis-evidence'?await svc.recordEvidence(user.id,x):x.action==='explain'?await ai.start(user.id,x.target,x.id,x.window):await svc.requestScan(user.id),202);}catch(e){return safe(e);}}
